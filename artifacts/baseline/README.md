# Baseline Artifacts

Generated baseline outputs live under `artifacts/baseline/runs/<run-id>/`.

Expected per-sample layout:

- `artifacts/baseline/runs/<run-id>/preflight.json`
- `artifacts/baseline/runs/<run-id>/<sample-id>/result.json`
- `artifacts/baseline/runs/<run-id>/<sample-id>/screenshots/`
- `artifacts/baseline/runs/<run-id>/<sample-id>/exports/`
- `artifacts/baseline/runs/<run-id>/<sample-id>/notes.md`

Run directories stay local by default. Track the templates in `docs/baseline/`; keep bulky screenshots and export bundles out of git unless a specific review needs them.

When a run has both a passed `preflight.json` and older blocked sample artifacts, treat those
sample artifacts as stale until the sample is rerun. For current generation blockers, prefer the
latest failed sample `result.json` and its `outlineSseDiagnostics` over older hand-written issue
summaries.
