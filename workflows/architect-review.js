export const meta = {
  name: 'architect-review',
  description: 'Run relevant reviewers (backend / fullstack / security) in parallel for rule adherence, security (OWASP API Top 10 / tenancy / residency), and bug hunt; then adversarially verify each finding. Returns the REAL findings with confidence + evidence.',
  phases: [
    { title: 'Review' },
    { title: 'Verify' },
  ],
}

// args: { scope?: string[], changedPaths?: string, planPath?: string }
const SCOPE_DEFAULT = ['backend']
const scope = (args && Array.isArray(args.scope) && args.scope.length > 0)
  ? args.scope
  : SCOPE_DEFAULT
const changedPaths = (args && args.changedPaths) || 'the current git diff (`git diff` / `git diff --staged`)'
const planPath = (args && args.planPath) || null

// `rules` scopes each lens to the rule files it actually judges against, mirroring the
// scoping already stated in each agent's own definition. Reading all of .claude/rules/**
// is ~28k tokens; only the backend lens genuinely needs the full set (architect-backend.md:28-30),
// so the narrower lenses read 2 files instead of 15.
const LENSES = {
  backend: {
    agentType: 'go-gin-harness:architect-backend',
    label: 'review:backend',
    description: 'Go/Gin backend — rule adherence + real bugs (tenancy, domain model, Result/error, CQRS, layering, persistence, observability, concurrency).',
    rules: '.claude/rules/** (this lens judges against the full rule set)',
  },
  fullstack: {
    agentType: 'go-gin-harness:architect-fullstack',
    label: 'review:fullstack',
    description: 'API ↔ consumer seam — contract parity, ProblemDetails fidelity, SSE/streaming, auth/tenancy across boundary, BFF discipline.',
    rules: '.claude/rules/backend/api-design.md and .claude/rules/backend/result-and-errors.md',
  },
  security: {
    agentType: 'go-gin-harness:security-auditor-backend',
    label: 'review:security',
    description: 'OWASP API Top 10 mapped to Go/Gin/pgx, tenant isolation, secrets, residency.',
    rules: '.claude/rules/security.md and .claude/rules/backend/tenancy.md',
  },
}

const lenses = scope.filter(s => LENSES[s])
if (lenses.length === 0) {
  return { error: `architect-review: no valid scope. Pass one or more of: ${Object.keys(LENSES).join(', ')}` }
}

const FINDINGS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    findings: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          file: { type: 'string' },
          symbol: { type: 'string' },
          line: { type: 'integer' },
          severity: { type: 'string', enum: ['critical', 'high', 'medium', 'low'] },
          kind: { type: 'string' },           // e.g. 'tenancy', 'concurrency', 'A01-BOLA'
          title: { type: 'string' },
          detail: { type: 'string' },
          fix: { type: 'string' },
        },
        required: ['file', 'severity', 'kind', 'title', 'detail'],
      },
    },
    summary: { type: 'string' },
  },
  required: ['findings', 'summary'],
}

const VERDICT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    real: { type: 'boolean' },
    confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
    evidence: { type: 'string' },
    reason: { type: 'string' },
  },
  required: ['real', 'confidence', 'evidence', 'reason'],
}

phase('Review')
log(`Reviewing ${changedPaths} from ${lenses.length} lens(es): ${lenses.join(', ')}`)

const reviews = await parallel(
  lenses.map(s => () =>
    agent(
      `Review ${changedPaths} from the ${s} lens (${LENSES[s].description}). ${planPath ? `Plan for context: \`${planPath}\`.` : ''}
Read ${LENSES[s].rules} before judging — those are the rules this lens is responsible for; don't read the rest of the rule tree. Cite file:line for every finding. Report real bugs / rule violations / security gaps only — style nits are NOT findings. If the diff is small and clean, return findings=[] with a one-sentence summary per checked dimension.`,
      { agentType: LENSES[s].agentType, label: LENSES[s].label, phase: 'Review', schema: FINDINGS_SCHEMA }
    ).then(r => (r ? { ...r, _lens: s } : r))
  )
)

// _lens is stamped above from the lens key — the schema is additionalProperties:false, so the
// reviewer cannot return it itself. It is the only lens attribution that survives the trimmed
// return below, so it has to be set here.
const allFindings = reviews
  .filter(Boolean)
  .flatMap(r => (r.findings || []).map(f => ({ ...f, _lens: r._lens })))

if (allFindings.length === 0) {
  log('All lenses returned 0 findings.')
  return {
    scope, changedPaths, planPath,
    real: [],
    noise: [],
    totals: { findings: 0, real: 0, noise: 0, critical: 0, high: 0 },
    lensSummaries: reviews.filter(Boolean).map(r => ({ lens: r._lens, summary: r.summary })),
    summary: 'Architect-review clean: no findings across all lenses.',
  }
}

phase('Verify')
log(`Verifying ${allFindings.length} finding(s) adversarially`)

const verified = await parallel(
  allFindings.map((f, i) => () =>
    agent(
      `Adversarially verify this finding. Default to NOISE if you cannot prove it from source. Quote the actual code (file:line). Findings to verify:
${JSON.stringify(f)}`,
      { agentType: 'go-gin-harness:findings-verifier', label: `verify-${i}-${f.severity}`, phase: 'Verify', schema: VERDICT_SCHEMA }
    ).then(v => ({ finding: f, verdict: v }))
  )
)

const real = verified
  .filter(Boolean)
  .filter(v => v.verdict && v.verdict.real === true)

const noise = verified
  .filter(Boolean)
  .filter(v => v.verdict && v.verdict.real !== true)

log(`Verified: ${real.length} REAL · ${noise.length} NOISE (of ${allFindings.length})`)

// Return only the results, not the intermediate state. `reviews`, `allFindings` and `verified`
// each carried a full copy of every finding — four copies total flowing into the main agent's
// context. `real` and `noise` already pair each finding with its verdict.
return {
  scope, changedPaths, planPath,
  real,
  noise,
  totals: {
    findings: allFindings.length,
    real: real.length,
    noise: noise.length,
    critical: real.filter(v => v.finding.severity === 'critical').length,
    high: real.filter(v => v.finding.severity === 'high').length,
  },
  lensSummaries: reviews.filter(Boolean).map(r => ({ lens: r._lens, summary: r.summary })),
  summary: `${real.length} real finding(s) (${real.filter(v => v.finding.severity === 'critical').length} critical, ${real.filter(v => v.finding.severity === 'high').length} high) · ${noise.length} dismissed as noise.`,
}
