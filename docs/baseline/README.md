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

Recommended baseline v1 defaults:

- `generationMode=lesson`
- `generationBudgetLevel=low`
- web search disabled
- PDF provider `unpdf`
- one LLM provider + one model only

## Initialize a Run

Create a run scaffold before manual execution:

```bash
pnpm baseline:init --run-id 2026-03-19-upstream-baseline --commit d69fac4 --provider openai --model gpt-5-mini --baseline-ref fc8b737cbbb42623bda0324d32a667103570e85a
```

This creates:

- `artifacts/baseline/runs/<run-id>/run-metadata.json`
- `artifacts/baseline/runs/<run-id>/samples.lock.yml`
- `artifacts/baseline/runs/<run-id>/scores.csv`
- `artifacts/baseline/runs/<run-id>/issues.md`
- per-sample `screenshots/`, `exports/`, `notes.md`

## Execution Rules

- Run the 10 samples from `samples.yml` against the isolated upstream worktree.
- Keep screenshots and exports under the generated run directory.
- Record one score row and one issue note for every sample.
- If a PDF sample has parsing issues with `unpdf`, note the failure first; use `mineru` only as an explicit comparison run, not as the baseline default.

## Smoke Regression After Baseline

After the upstream baseline is captured, rerun 2-3 representative samples on the teacher-control branch to verify:

- topic generation still works
- PDF upload generation still works
- paper-reading flow still works
- `mode + toolPolicy` does not change the allowed tools unexpectedly
