# Changelog

All notable changes to this plugin are documented here. Format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versioning follows
[SemVer](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.8.0] — 2026-11-18

### Added

- **`/verify-ticket` command + `ticket-verify` workflow** — checks that a ticket was
  implemented exactly. Takes a Jira URL/key (fetched through a Jira/Atlassian MCP tool, the
  Jira REST API via `JIRA_BASE_URL`/`JIRA_EMAIL`/`JIRA_API_TOKEN`, or pasted by the user) or a
  plain-text requirement prompt. Splits the ticket into atomic requirements the owner
  confirms, finds the exec-plan(s), then traces each requirement into the plan, the code and
  the tests — comparing specifics (values, codes, limits, roles), not just presence. Every
  trace is adversarially re-checked, and a parallel scope pass flags plan/code work the
  ticket never asked for. When a plan exists, a **plan-conformance** stage also checks the
  code against every plan item — locked decisions, answered questions, checklist steps,
  file-by-file changes and named tests — in verified batches; differences recorded in the
  plan's Deviations section or a linked ADR count as accepted. Read-only; returns a PASS/FAIL
  verdict with separate ticket and plan sub-verdicts.
- **`## Deviations` section in exec-plans** — `/run-impl-loop` now records every accepted
  deviation in the plan, so later checks can tell an agreed change from drift.

### Changed

- **Exec-plan open questions are multiple-choice** — each question lists 2–4 options
  (recommended first, plus "Other"), a one-line trade-off per option, and a Blocking /
  Non-blocking label. `/exec-plan` asks them interactively, writes the answers back and locks
  them as `D<n>` decisions; sections that depend on an answer are tagged `(assumes Q<n>=…)`.
- **Exec-plans are easier to scan** — an at-a-glance line under the title, OPEN QUESTIONS
  right after the Goal, code samples collapsed in `<details>`, and the ticket key under the
  title when the work comes from a ticket.

## [0.7.0] — 2026-11-18

### Changed

- **`architect-review` return shape (breaking for direct `Workflow` callers)** — returns only
  `real`, `noise`, a new `totals` object (`findings`/`real`/`noise`/`critical`/`high`) and
  `lensSummaries` (`[{ lens, summary }]`). Removed `reviews`, `allFindings` and `verified`,
  which each carried another full copy of every finding into the main agent's context. The
  bundled `/architect-review` command and `run-impl-loop` skill only use `real`/`noise` and are
  unaffected.
- **`architect-review` lenses read only their own rules** — `fullstack` reads
  `backend/api-design.md` + `backend/result-and-errors.md`; `security` reads `security.md` +
  `backend/tenancy.md`; `backend` still reads all of `.claude/rules/**`. Matches each agent's
  own definition and cuts ~28k tokens of rule reading per narrow lens. Custom rule files a
  repo added are now read only by the `backend` lens.
- **Sonnet for mechanical stages** — `docs-standards-sync` audit agents, `exec-plan-build`
  recon agents (`Explore`), and the `eval-runner` agent now run on Sonnet. Planning, review
  and validation stay on the session model / Opus.
- **Compact JSON in workflow prompts** — findings, recon, deviations and issues are passed
  as `JSON.stringify(x)` instead of indented JSON.

### Fixed

- **`architect-review` findings had no lens attribution** — `_lens` was read but never set,
  so every finding carried `_lens: undefined`. Each lens's result is now stamped with its key.
- **`impl-build` revalidator ran without context** — its prompt said "deviations as above",
  which a fresh subagent can't see. It now receives the reported deviations (including those
  added by fix attempts), the previous pass's issues, and the stale-plan guidance explicitly.

## [0.6.0] — 2026-07-11

### Added

- **CI: `plugin-validate` GitHub Actions workflow** — runs `claude plugin validate --strict`
  on every PR to `main`, checking both the marketplace manifest (`.`) and the plugin manifest
  (`.claude-plugin/plugin.json`, which recurses into every skill/command/agent's frontmatter).
  Local manifest check — no API key, so it runs on fork PRs too.
- **`scripts/upgrade-repo.sh`** — idempotent, non-clobbering upgrade for repos bootstrapped
  from an earlier harness version, to pick up the per-repo half of isolated dev environments
  (v0.5.0). Copies missing files (`compose.dev.yaml`, `scripts/worktree.sh`), adds only the
  missing `Makefile` lines (`-include .env`/`export`, `DB_URL` fallback, `env`/`env-up`/`env-down`
  targets) and `.gitignore` entries, and preserves the repo's existing `DB_URL` default. Refuses
  to run on a dirty git tree (so the result is one reviewable diff), supports `--dry-run` and
  `--force`, and re-running converges (no double-apply). Never edits Go code — detects and warns
  if `cmd/api` doesn't read `PORT`/`DATABASE_URL` from the environment. Documented in `FAQ.md`
  and the README.

### Fixed

- **Broken YAML frontmatter in 4 skills/commands** (`record-adr` skill + command,
  `bootstrap-go-gin-harness` skill, `architect-review` command) — `argument-hint` values
  starting with `"` or `[` were misparsed by YAML, so at runtime those files loaded with
  **empty metadata** (name/description/allowed-tools silently dropped). Quoted the values.
  Surfaced by `claude plugin validate`.
- **Marketplace/plugin manifests now pass `--strict`** — removed unknown fields the runtime
  ignores (`metadata.homepage`, `metadata.repository` in marketplace.json; `bugs` in
  plugin.json). Contact/URL info remains in the plugin entry, `plugin.json` `homepage`, and README.

### Documentation

- **`FAQ.md`** — humanised Q&A covering isolated dev environments, `/add-endpoint`, ADRs vs.
  exec-plans, upgrading an older repo, and context-window efficiency.

## [0.5.0] — 2026-07-07

### Added

- **Dynamic isolated dev environments** — develop features/bugs/improvements in parallel,
  each in its own git worktree + isolated runtime (per-worktree Docker Compose Postgres,
  deterministic collision-free ports, generated `.env`).
  - New `dev-worktree` skill + `/worktree` command (`new`/`ls`/`env`/`up`/`down`/`rm`/`doctor`),
    driven by a repo-local `scripts/worktree.sh`. Registry-based lowest-free-index port
    allocation under an atomic lock; push-style safety gates (refuses a dirty worktree or an
    unmerged branch without `--yes`). Runtime-aware — worktree-only in repos without
    `compose.dev.yaml` (e.g. this plugin repo itself).
  - Bootstrap template gains `compose.dev.yaml` (parameterized Postgres 16-alpine),
    `scripts/worktree.sh`, `Makefile` `.env` include + `env`/`env-up`/`env-down` targets, and
    a `PORT`/`DATABASE_URL`-from-env config contract (`gin-conventions.md`, `build-config.md`,
    `CLAUDE.md`). Integration tests are untouched (they use testcontainers).
  - `/exec-plan <topic> --isolate` provisions a worktree for the plan before running the
    `exec-plan-build` workflow (workflow unchanged — isolation happens in the command layer).

## [0.4.0] — 2026-07-06

### Added

- **Automated CLAUDE.md maintenance pipeline** (bootstrap template) — a new per-repo
  `SessionStart` hook, `.claude/hooks/claude-md-maintenance.sh`, fingerprints the repo
  state that CLAUDE.md's derived sections are generated from (directory layout,
  `.golangci.yml`, `Makefile`, `docs/projectStandards/`, `.claude/rules/`, `go.mod`
  module, tenancy signal). When any tracked input drifts from the committed baseline
  (`.claude/hooks/context/.claude-md.fingerprint`), it injects a passive `additionalContext`
  nudge to run `/refresh-claude-md`. The hook detects; the `/refresh-claude-md` command
  regenerates CLAUDE.md and re-baselines the fingerprint (`--update-fingerprint`), clearing
  the nudge. Fails open; wired into `template/.claude/settings.json` alongside the existing
  session-start context hook.

## [0.3.0] — 2026-07-05

### Added

- **`/refresh-claude-md` slash command** — on-demand refresh of the repo's CLAUDE.md
  against the actual code: regenerates the derived sections (status banner, "Where things
  live" tree, build gates, doc-pointer links) from ground truth, preserves the
  human-authored "Ways of working" governance and product vision, flags dead links, and
  asks before rewriting or dropping any governance rule / design non-negotiable. Supports
  `--dry-run` (propose-only, like `docs-standards-sync`).

## [0.2.0] — 2026-07-01

### Added

- **`/gen-launch-json` slash command** — generates a VS Code `.vscode/launch.json` for
  debugging the project with Delve: one `launch`/`debug` config per `cmd/` entrypoint,
  plus debug-current-file, debug-package-tests, and attach-to-process. Detects
  entrypoints and `.env` from the real repo layout and merges into an existing
  `launch.json` rather than clobbering it.

## [0.1.0] — 2026-06-29

Initial public release.

### Added

- **Plugin manifest + single-plugin marketplace** (`.claude-plugin/plugin.json`,
  `.claude-plugin/marketplace.json`) — install via
  `claude plugin marketplace add https://github.com/virajs/go-gin-harness` then
  `claude plugin install go-gin-harness@go-gin-harness`.
- **10 specialized agents** — architect-backend, architect-fullstack, implementer,
  validator, testing-expert, rca-investigator, security-auditor-backend,
  findings-verifier, eval-runner, exec-planner.
- **5 deterministic workflows** — impl-build, architect-review, docs-standards-sync,
  eval-run, exec-plan-build.
- **29 on-demand skills** — including bootstrap-go-gin-harness (scaffolds per-repo
  governance), add-endpoint, add-command, add-query, add-domain-entity, sqlc-patterns,
  result-pattern, validation-scopes, write-unit-tests, write-integration-tests,
  otel-instrumentation, race-detector, govulncheck, pprof-profiling, benchmarking,
  go-performance-review, query-postgres, query-telemetry, security-backend, go-ai-stack,
  mcp-go, run-impl-loop, run-evals, exec-plan, record-adr, openapi-spec, onboard, push,
  explain-codebase, pgx-query-performance.
- **8 slash commands** — `/bootstrap-go-gin-harness`, `/onboard`, `/exec-plan`,
  `/run-impl-loop`, `/architect-review`, `/record-adr`, `/run-evals`,
  `/docs-standards-sync`.
- **Per-repo template** installed by the bootstrap skill — 44 files covering:
  CLAUDE.md (project law), 14 path-globbed rules (`.claude/rules/`), 3 hooks
  (protect-commands, enforce-formatting, session-start-context), build pipeline
  (`Makefile`, `.golangci.yml`, `sqlc.yaml`, `.air.toml`), 8 standards docs
  (`docs/projectStandards/`), ADR convention (`docs/decisions/` with template +
  meta-ADR + pre-accepted defaults for API versioning and OpenAPI generation), plan
  format (`docs/exec-plans/`), coverage-gate script.
- **OpenAPI 3.0 mandate** as a first-class harness concern — auto-loaded rule, CI gate
  (`make openapi-validate`), `/openapi.{json,yaml}` serving endpoints, dedicated
  `openapi-spec` skill, ADR-locked generator choice (default: code-first via
  swaggest/rest).
- **ADR convention** — `docs/decisions/` with `0000-template.md`, meta-ADR
  `0001-record-adrs.md`, pre-accepted defaults for `0002-api-versioning` and
  `0003-openapi-generation`. `/record-adr` skill + slash command for recording new
  decisions.
- **Multi-agent operating model documentation** — README sections covering install,
  bootstrap, implementing features (three-phase loop), handling human-written code,
  customization, uninstall.

### Notes

This is the first public release. Expect minor breaking changes through v0.x as the
operating model stabilizes. v1.0 will lock the slash command surface + per-repo
template + agent contracts.

[Unreleased]: https://github.com/virajs/go-gin-harness/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/virajs/go-gin-harness/releases/tag/v0.1.0
