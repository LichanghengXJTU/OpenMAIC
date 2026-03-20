# Sprint 0 Baseline SOP

This folder defines the reproducible baseline for the unmodified upstream import:

- Local baseline commit: `d69fac4`
- Upstream commit: `fc8b737cbbb42623bda0324d32a667103570e85a`
- Baseline target date: March 19, 2026

## Preconditions

1. Authenticate GitHub locally:
   `gh auth login`
2. Add your personal fork as `origin`:
   `pnpm fork:setup`
3. Create an isolated baseline worktree from the upstream import:
   `pnpm baseline:worktree`
4. Copy the provider template:
   `cp server-providers.example.yml server-providers.yml`
5. Set `DEFAULT_MODEL` in `.env.local` or your shell environment.
6. Set `BASE_URL` explicitly before any automated baseline step.

Recommended baseline v1 defaults:

- `generationMode=lesson`
- `generationBudgetLevel=low`
- web search disabled
- PDF provider `unpdf`
- one LLM provider + one model only
- provider route stays `openai:gpt-5-mini`, but the backing `baseUrl` should be a reachable OpenAI-compatible gateway on this machine, not necessarily `api.openai.com`

## Initialize a Run

Create a run scaffold before manual execution:

```bash
pnpm baseline:init --run-id 2026-03-19-upstream-baseline --commit d69fac4 --provider openai --model gpt-5-mini --baseline-ref fc8b737cbbb42623bda0324d32a667103570e85a
```

This creates:

- `artifacts/baseline/runs/<run-id>/run-metadata.json`
- `artifacts/baseline/runs/<run-id>/preflight.json` after preflight or sample execution
- `artifacts/baseline/runs/<run-id>/samples.lock.yml`
- `artifacts/baseline/runs/<run-id>/scores.csv`
- `artifacts/baseline/runs/<run-id>/issues.md`
- per-sample `result.json`, `screenshots/`, `exports/`, `notes.md`

## Preflight Before Sample Execution

The runner now requires an explicit `BASE_URL` and performs a provider preflight before any
browser automation starts.

```bash
export BASE_URL=http://127.0.0.1:3000
export RUN_DIR=artifacts/baseline/runs/2026-03-19-upstream-baseline
pnpm baseline:preflight
```

The preflight checks:

- home page reachability
- `/api/health`
- `/api/verify-model` with the server-side provider configuration

If preflight fails, the run exits before Playwright starts, writes `preflight.json`, updates
`issues.md`, and marks all selected samples as `blocked`.

When preflight later passes, treat the latest `preflight.json` plus the latest failed sample
`result.json` as the source of truth. Do not keep older `authentication_failed` wording in
`issues.md` by hand; rerun aggregation so stale blocked samples are marked as stale and new
`outline_sse` diagnostics become authoritative.

Common Sprint 0 failure categories:

- `placeholder_api_key`: `server-providers.yml` still contains a placeholder value such as `sk-replace-me`
- `missing_api_key`: no usable provider key is available from `.env.local`, process env, or `server-providers.yml`
- `authentication_failed`: a real-looking key is configured, but `/api/verify-model` is rejected by the provider as invalid or unauthorized

Additional preflight categories such as `model_not_found` and `gateway_unreachable` still mean the run is blocked before browser automation starts. Always check `preflight.json` first and fix the provider/runtime issue before rerunning samples.

Once preflight passes, the next blocker is usually in the generation chain, not provider auth.
For `outline_sse` failures, inspect the sample `result.json` and the structured `outlineSseDiagnostics`
fields (`attemptCount`, `failureKind`, `rawPreview`, `fallbackUsed`) before editing summaries or
writing a new blocker statement.

## Execution Rules

- Run the 10 samples from `samples.yml` against the isolated upstream worktree.
- Keep screenshots and exports under the generated run directory.
- Record one score row and one issue note for every sample.
- If a PDF sample has parsing issues with `unpdf`, note the failure first; use `mineru` only as an explicit comparison run, not as the baseline default.
- Always pass `BASE_URL` explicitly; the baseline runner no longer falls back to `http://127.0.0.1:3000`.

Example execution:

```bash
export BASE_URL=http://127.0.0.1:3000
export RUN_DIR=artifacts/baseline/runs/2026-03-19-upstream-baseline
node data/baseline/automation/run-samples.mjs
```

## Smoke Regression After Baseline

After the upstream baseline is captured, rerun 2-3 representative samples on the teacher-control branch to verify:

- topic generation still works
- PDF upload generation still works
- paper-reading flow still works
- `mode + toolPolicy` does not change the allowed tools unexpectedly

Suggested Sprint 0 smoke set:

- `topic-01`
- `paper-01`
- `paper-04`
