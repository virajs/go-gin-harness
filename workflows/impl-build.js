export const meta = {
  name: 'impl-build',
  description: 'Implement an approved plan (or a focused slice / fix-list), validate in a loop until clean, then write the plan\'s exact tests. Reconciles a stale plan to real code (bounded), surfaces every deviation, stops on material divergence. Returns implementation + deviations + validation verdict + test results.',
  phases: [
    { title: 'Implement' },
    { title: 'Validate' },
    { title: 'Test' },
  ],
}

// args: { planPath: string, focus?: string, maxFixes?: number, skipTests?: boolean }
// (a bare string is treated as the plan path)
const planPath = (args && args.planPath) || (typeof args === 'string' ? args : null)
const focus    = (args && args.focus) || 'the entire plan'
const maxFixes = (args && args.maxFixes) || 3
const skipTests = Boolean(args && args.skipTests)

if (!planPath) {
  return { error: 'impl-build requires a plan path (args.planPath or a bare string).' }
}

const IMPL_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    status: { type: 'string', enum: ['completed', 'blocked'] },
    buildClean: { type: 'boolean' },
    filesChanged: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: { path: { type: 'string' }, change: { type: 'string' } },
        required: ['path', 'change'],
      },
    },
    deviations: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          planAssumed: { type: 'string' },
          reality: { type: 'string' },
          action: { type: 'string' },
          rationale: { type: 'string' },
          severity: { type: 'string', enum: ['minor', 'notable', 'blocking'] },
        },
        required: ['planAssumed', 'reality', 'action', 'severity'],
      },
    },
    blocker: { type: 'string' },
    recommendedOptions: { type: 'array', items: { type: 'string' } },
    summary: { type: 'string' },
  },
  required: ['status', 'buildClean', 'filesChanged', 'deviations', 'summary'],
}

const VERDICT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    pass: { type: 'boolean' },
    buildClean: { type: 'boolean' },
    issues: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          file: { type: 'string' },
          symbol: { type: 'string' },
          problem: { type: 'string' },
          severity: { type: 'string', enum: ['critical', 'high', 'medium'] },
        },
        required: ['file', 'problem', 'severity'],
      },
    },
    summary: { type: 'string' },
  },
  required: ['pass', 'buildClean', 'issues', 'summary'],
}

const ADAPT = `The plan may be STALE (written earlier; symbols may have been renamed/re-signatured/moved). Do not blindly follow stale plan text and do not stop on the first mismatch: reconcile to the ACTUAL code (verify with Glob/Grep/Read), preserving the plan's intent, with the SMALLEST change. If the gap is material — a locked decision is invalidated, the approach no longer works, the fix is large/ambiguous, or a new module would be needed — set status="blocked", do only what is safe, and return the blocker + recommended options. REPORT every off-plan change in deviations (planAssumed → reality → action → why).`

const BUILD_CMDS = `Build pipeline (run after each cohesive unit; ALL must be clean before status=completed):
  gofumpt -w .
  goimports -w -local {{ProjectName}} .
  go vet ./...
  go build ./...
  golangci-lint run
  go test -race -count=1 ./<touched packages>
Race detector is non-negotiable. Linter warnings are errors. No suppressions without a one-line //nolint:LINTER // reason justification.`

const deviations = []

phase('Implement')
log(`Implementing ${focus} from ${planPath}`)
const implemented = await agent(
  `You are implementing an APPROVED implementation plan. Read the plan at \`${planPath}\` in full, then implement: ${focus}.
Follow the plan's code samples, file paths, and locked decisions; obey every rule in .claude/rules/**. Use the matching task skills (add-endpoint, add-domain-entity, add-command, sqlc-patterns, write-unit-tests, etc.) for specialized areas. No new third-party Go module without explicit approval — use the standard library or hand-rolled. Stay in scope.

${BUILD_CMDS}

${ADAPT}`,
  { agentType: 'go-gin-harness:implementer', label: 'implement', phase: 'Implement', schema: IMPL_SCHEMA },
)
if (implemented && Array.isArray(implemented.deviations)) deviations.push(...implemented.deviations)

if (implemented && implemented.status === 'blocked') {
  log('Implementer is BLOCKED on a material divergence — returning for the main agent to resolve.')
  return {
    planPath, focus,
    blocked: true,
    blocker: implemented.blocker || implemented.summary,
    recommendedOptions: implemented.recommendedOptions || [],
    deviations, implemented, validated: false, tests: null,
  }
}

phase('Validate')
let verdict = await agent(
  `Validate the implementation of "${focus}" against the plan at \`${planPath}\` and the rules in .claude/rules/**.
Confirm every planned file/symbol exists with the right signature, all rules are honored, and the build is clean:
  go build ./...    — no errors/warnings
  go vet ./...      — clean
  golangci-lint run — clean (no new suppressions without justification)
  go test -race ./<touched packages> — passing
  govulncheck ./... — no new findings
The plan may be stale: where the implementation reconciles to real code and the implementer REPORTED the deviation, that is acceptable — judge against intent + reality, not stale text. FAIL unreported deviations, locked-decision changes, or scope creep.
Reported deviations to account for:
${JSON.stringify(deviations)}
Report only — do not edit.`,
  { agentType: 'go-gin-harness:validator', label: 'validate', phase: 'Validate', schema: VERDICT_SCHEMA },
)

let fixAttempts = 0
while (verdict && verdict.pass !== true && fixAttempts < maxFixes) {
  fixAttempts++
  log(`Validation failed — fix attempt ${fixAttempts}/${maxFixes} (${verdict.issues.length} issue(s))`)
  const fix = await agent(
    `The validator rejected the implementation of "${focus}". Fix EXACTLY these issues and rebuild — no unrelated changes:
${JSON.stringify(verdict.issues)}
Plan: \`${planPath}\`. ${BUILD_CMDS}
${ADAPT}`,
    { agentType: 'go-gin-harness:implementer', label: `fix-${fixAttempts}`, phase: 'Validate', schema: IMPL_SCHEMA },
  )
  if (fix && Array.isArray(fix.deviations)) deviations.push(...fix.deviations)
  if (fix && fix.status === 'blocked') {
    log('Fix attempt hit a material divergence — returning for the main agent to resolve.')
    return {
      planPath, focus, blocked: true,
      blocker: fix.blocker || fix.summary,
      recommendedOptions: fix.recommendedOptions || [],
      deviations, implemented, validation: verdict, fixAttempts,
      validated: false, tests: null,
    }
  }
  // Each agent() call is a fresh subagent with no shared history, so "as above" referred to
  // nothing — the revalidator ran blind to the deviations the first validator was given.
  // Pass them explicitly; this call gates the fix loop.
  verdict = await agent(
    `Re-validate "${focus}" against the plan at \`${planPath}\` and the rules in .claude/rules/**.
The plan may be stale: where the implementation reconciles to real code and the deviation was REPORTED, that is acceptable — judge against intent + reality, not stale plan text. FAIL unreported deviations, locked-decision changes, or scope creep.
Reported deviations to account for:
${JSON.stringify(deviations)}
Issues from the previous validation pass, which the last fix attempt was asked to resolve:
${JSON.stringify(verdict.issues)}
Report only — do not edit.`,
    { agentType: 'go-gin-harness:validator', label: `revalidate-${fixAttempts}`, phase: 'Validate', schema: VERDICT_SCHEMA },
  )
}

let tests = null
if (!skipTests) {
  phase('Test')
  tests = await agent(
    `Write the tests for "${focus}" exactly as specified in the plan's "Exact test list" at \`${planPath}\`, using the project's approved test stack (stdlib testing + testify; testcontainers-go for integration). Do not introduce a new test library without approval. Run with the race detector:
  go test -race -count=1 -shuffle=on ./<touched packages>
  go test -race -tags=integration ./test/integration/... (if integration tests are part of the plan)
Report EXACT pass/fail/skip counts. If a test reveals a real defect, report it — never weaken or skip a test to get green. Confirm the coverage gate (\`make cover\`) still passes.`,
    { agentType: 'go-gin-harness:testing-expert', label: 'tests', phase: 'Test' },
  )
}

return {
  planPath, focus,
  blocked: false,
  implemented, deviations,
  validated: verdict ? verdict.pass === true : false,
  validation: verdict,
  fixAttempts,
  exhaustedFixBudget: verdict ? verdict.pass !== true : false,
  tests,
}
