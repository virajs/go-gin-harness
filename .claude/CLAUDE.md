# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this repo is

A **Claude Code plugin** (`go-gin-harness`) for Go / Gin HTTP API projects, published as a
single-plugin marketplace (`.claude-plugin/marketplace.json` lists one plugin with
`source: "."`). There is no Go application code here — the "code" is agent/skill/command
markdown, workflow scripts (JS), shell hooks, and a project template.

The plugin has two halves, and most design decisions follow from the split:

| Half | Lives in | Reaches users via |
|---|---|---|
| **System-wide**: `agents/`, `workflows/`, `commands/`, `skills/` | the installed plugin | `claude plugin update` |
| **Per-repo**: `skills/bootstrap-go-gin-harness/template/` (CLAUDE.md, `.claude/rules`, `.claude/hooks`, `.claude/settings.json`, Makefile, `.golangci.yml`, sqlc.yaml, docs, scripts) | copied **into** a target repo by `/bootstrap-go-gin-harness` | only at bootstrap time, or via `scripts/upgrade-repo.sh` |

Consequences:
- Paths inside agents, skills and workflow prompts (`.claude/rules/**`,
  `docs/projectStandards/...`, `docs/exec-plans/...`) refer to the **target repo**, not to
  this one. Their source lives under `skills/bootstrap-go-gin-harness/template/`.
- Editing a template file does **not** change already-bootstrapped repos. Either extend
  `scripts/upgrade-repo.sh` (idempotent, non-clobbering, adds only missing pieces), or put
  the new behaviour in the plugin-side prompt and tell it to apply "even if the repo's
  `<doc>` predates it" (the pattern used for the exec-plan format).
- Template files use `{{ProjectName}}` (Go module path) and `{{ProductName}}` placeholders
  that bootstrap substitutes. Keep them intact.

## Commands

```bash
# Validate manifests — exactly what CI runs on every PR (.github/workflows/plugin-validate.yml).
# The second one recurses into every agent/skill/command's frontmatter.
claude plugin validate . --strict
claude plugin validate .claude-plugin/plugin.json --strict

# Try the plugin locally from this checkout
claude plugin marketplace add ~/path/to/go-gin-harness
claude plugin install go-gin-harness@go-gin-harness

# Preview the per-repo upgrade against a bootstrapped repo (run from inside it)
bash <this-repo>/scripts/upgrade-repo.sh . --dry-run
```

There is no test suite. `node --check` can't parse workflow scripts (top-level `return` and
`await`). To exercise a workflow's control flow, strip `export` from `meta`, wrap the body in
an async function, and stub `agent()`, `pipeline()`, `parallel()`, `phase()` and `log()` in
a scratch `.mjs` file. Real behaviour can only be checked by running the command in a
bootstrapped Go repo.

## How the pieces fit

**Commands → workflows → agents → skills.**
- `commands/*.md` are slash commands. Each one handles the interactive parts (parsing args,
  `AskUserQuestion`, MCP lookups) in the main agent and then calls a workflow with
  `Workflow({ name: "<workflow>", args })`.
- `workflows/*.js` are deterministic orchestration scripts. They call
  `agent(prompt, { agentType: 'go-gin-harness:<agent>', schema, phase, label, model })`.
- `agents/*.md` are subagents. A frontmatter `skills:` list preloads skills, and `model:`
  pins a model (architect-backend, architect-fullstack and security-auditor-backend → `opus`;
  eval-runner → `sonnet`; the rest inherit the session model).
- `skills/*/SKILL.md` are on-demand procedures, used both by agents and directly by the
  main agent.

Main flows:
- `/exec-plan` → `exec-plan-build` (recon → planner → architect review → revise) → plan file in
  `docs/exec-plans/`, then open questions asked as multiple-choice.
- `/run-impl-loop <plan>` → `impl-build` (implement → validate → bounded fix loop → test) →
  `architect-review` (parallel lenses → per-finding adversarial verification) → main agent
  triages.
- `/verify-ticket` → `ticket-verify` (requirement trace + plan conformance + scope check, each
  adversarially verified).

**Workflow script rules** (the runtime enforces these):
- `export const meta = {...}` must be a pure literal. `meta.phases` titles must match the
  `phase()` / `opts.phase` strings exactly.
- No `Date.now()`, `Math.random()` or argless `new Date()`; they break resume.
- Schemas use `additionalProperties: false`, and `required` must be a subset of
  `properties`. A field the script adds itself (like `_lens` in architect-review) must be
  stamped in code after `agent()` returns.
- `parallel()` and `pipeline()` turn failed items into `null`. Handle that explicitly, and
  keep the item in the output as "unknown" rather than dropping it.
- Each `agent()` call is a fresh subagent with no shared history. Pass everything it needs in
  its prompt; never write "as above".
- The return value goes straight into the main agent's context. Return results, not
  intermediate copies, and pass JSON as `JSON.stringify(x)` without indentation.

## Things that must stay in sync

- **Exec-plan format** is specified in four places:
  `skills/bootstrap-go-gin-harness/template/docs/projectStandards/implementation-plan-format.md`,
  `agents/exec-planner.md`, `skills/exec-plan/SKILL.md`, and the draft and review prompts in
  `workflows/exec-plan-build.js`. `skills/run-impl-loop/SKILL.md` and `ticket-verify.js`
  depend on its sections (OPEN QUESTIONS, Locked decisions `D<n>`, `## Deviations`,
  `> **Ticket:**`).
- **Rule scoping**: the `rules` field per lens in `workflows/architect-review.js` mirrors the
  "Read before reviewing" list in each reviewer agent's definition.
- **Counts and lists in `README.md`** (agents, workflows, skills, commands; the slash-command
  table; the directory tree) must change whenever one is added or removed.
- **Version** lives in `.claude-plugin/plugin.json`, in **two** places in
  `.claude-plugin/marketplace.json`, and in the README badge, the `claude plugin list` example
  and the pinned-install example.

## Conventions

- **This file lives at `.claude/CLAUDE.md`, not the repo root.** The repo root is the plugin
  root, and `claude plugin validate --strict` fails on a root `CLAUDE.md` because plugins
  don't load it.
- **Frontmatter**: quote `argument-hint` values that start with `"` or `[`. Unquoted, YAML
  misparses them and the file loads with empty metadata; `--strict` validation catches this.
- **CHANGELOG.md** follows Keep a Changelog. Add entries under `## [Unreleased]` as you go.
- **Releases** are cut directly on `main`: bump the version everywhere listed above, move
  Unreleased into `## [X.Y.Z] — YYYY-MM-DD`, commit as `Release vX.Y.Z: <summary>`, then
  create an annotated tag `vX.Y.Z` with the message `go-gin-harness vX.Y.Z`. On 0.x, bump the
  minor version for changes that alter a workflow's return value or a command's behaviour.
- **Workflow and agent prompts** say "read-only" explicitly for review and verify stages,
  ask for `file:line` citations, and default to the lower or "NOISE" verdict when the
  evidence is ambiguous. Keep that adversarial default when adding stages.
