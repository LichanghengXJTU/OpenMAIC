# Engineering Log

## 2026-03-19 23:10 CST

### Goal

Implement the first OpenMAIC product change from the upgrade plan:

- establish a local upstream baseline from `THU-MAIC/OpenMAIC` `main`
- add the minimum teacher-control protocol
- wire `mode + toolPolicy` through the real homepage -> generation-preview -> outline route path

### Environment Status

- Workspace: `/Users/enhuili/Desktop/02_openmaic_upgrade_plan_cn/OpenMAIC`
- Upstream baseline SHA: `fc8b737cbbb42623bda0324d32a667103570e85a`
- Local baseline import commit: `d69fac4`
- Active branch: `feature/teacher-control-protocol`
- GitHub CLI auth: not logged in at implementation time
- `github.com` direct git/HTTP connectivity was unreliable from this machine, but `api.github.com`, `raw.githubusercontent.com`, and `codeload.github.com` were reachable
- Node installed locally: `v25.8.1`
- pnpm installed locally: `10.28.0`

### Commands Run

- Imported upstream source from codeload tarball and initialized a local git baseline
- `brew install node pnpm`
- `pnpm install --frozen-lockfile`
- `pnpm exec prettier --write ...`
- `pnpm exec eslint ...`
- `pnpm exec tsc --noEmit`
- `pnpm build`
- `pnpm start`
- `curl -I http://127.0.0.1:3000`

### Key Decisions

- Used the actual product path for the first change: homepage -> `generation-preview` -> `/api/generate/scene-outlines-stream`
- Did not modify `app/api/generate-classroom/route.ts` in this round
- Stored teacher-control state in the persisted settings store so Teacher Control, Search, and Media share one source of truth
- Kept `requirements.webSearch` for backward compatibility, but made `requirements.toolPolicy` the authoritative policy object
- Froze the current run's `toolPolicy` into `generationSession` / `generationParams` so the classroom continuation path uses the same policy as the homepage run
- Left future tools (`academic search`, `repo read`, `derivation check`, `sandbox`) fixed to `false` and prompt-only guarded

### Files Modified

- `app/page.tsx`
- `app/generation-preview/page.tsx`
- `app/generation-preview/types.ts`
- `app/api/generate/scene-outlines-stream/route.ts`
- `app/classroom/[id]/page.tsx`
- `components/generation/generation-toolbar.tsx`
- `components/generation/teacher-control-popover.tsx`
- `lib/types/generation.ts`
- `lib/generation/tool-policy.ts`
- `lib/generation/outline-generator.ts`
- `lib/generation/prompts/templates/requirements-to-outlines/user.md`
- `lib/store/settings.ts`
- `lib/hooks/use-scene-generator.ts`
- `lib/media/media-orchestrator.ts`
- `lib/i18n/common.ts`

### What Changed

- Added shared `GenerationMode` and `ToolPolicy` types
- Added a teacher-control helper module for presets, normalization, prompt policy text, and web-search gating
- Added persisted settings for:
  - `generationMode`
  - `generationWebSearchEnabled`
  - `generationBudgetLevel`
- Added a visible teacher-control popover to the homepage toolbar
- Switched Search pill to the shared generation control state
- Serialized `mode + toolPolicy` into the generation session payload
- Made `generation-preview` use the run-scoped policy for:
  - web search execution
  - outline-route media headers
  - first-scene TTS
  - classroom continuation params
- Made classroom continuation use the same run-scoped policy for:
  - remaining-scene TTS
  - media generation filtering
- Injected teacher-control policy text into the outline prompt

### Verification

- `pnpm exec eslint ...` passed
- `pnpm exec tsc --noEmit` passed
- `pnpm build` passed
- local runtime check passed: `curl -I http://127.0.0.1:3000` returned `HTTP/1.1 200 OK`

### Open Issues / Blockers

- Personal fork is not created yet because `gh auth login` was not completed
- `origin` is not configured to a personal fork yet; only `upstream` is configured
- Functional baseline generation against real model providers was not completed in this session because no authenticated GitHub fork flow and no provider-specific baseline test matrix were configured here
- The 10-sample baseline set, screenshots, exports, and scoring sheet still need to be produced as the next execution step

## 2026-03-19 23:55 CST

### Goal

Implement Sprint 0 scaffolding without widening the feature surface:

- add tracked baseline docs, templates, and local artifact layout
- add helper scripts for fork setup, baseline worktree creation, and run initialization
- tighten `mode + toolPolicy` consistency when resuming classroom generation

### What Changed

- Added `server-providers.example.yml` as the tracked provider template
- Added `docs/baseline/` with:
  - baseline SOP
  - 10-sample manifest template
  - scoring CSV header
  - rubric
  - issue template
- Added `artifacts/baseline/` scaffold with local-only run output rules
- Added helper scripts:
  - `scripts/setup-fork.sh`
  - `scripts/setup-baseline-worktree.sh`
  - `scripts/init-baseline-run.mjs`
- Added package scripts:
  - `pnpm fork:setup`
  - `pnpm baseline:worktree`
  - `pnpm baseline:init`
- Added `lib/generation/session-resume.ts` to normalize stored resume params
- Stored `mode` alongside `toolPolicy` in `generationParams`
- Fixed classroom media-resume path to reuse the run-scoped `toolPolicy` instead of falling back to current global settings

### Verification

- `pnpm lint`
- `pnpm exec tsc --noEmit`
- `pnpm build`

### Remaining External Blockers

- `gh auth login` is still required before a personal fork can be created and `origin` can be configured
- Real `server-providers.yml` values are still required before the upstream baseline run can be captured
- The 10-sample baseline execution itself remains pending until provider credentials are available

## 2026-03-20 00:29 CST

### Goal

Close out Sprint 0 without widening the feature surface:

- create the minimum local runtime config for the working branch and the detached baseline worktree
- initialize a dated upstream baseline run directory
- verify the working branch and the upstream baseline worktree still install/build cleanly
- record the remaining blockers for fork, push, and provider-backed sample capture

### What Changed

- Created local-only `.env.local` in the working branch and `.worktrees/upstream-baseline` with:
  - `DEFAULT_MODEL=openai:gpt-5-mini`
- Created local-only `server-providers.yml` in the working branch and `.worktrees/upstream-baseline` with a placeholder OpenAI entry for Sprint 0 setup
- Initialized baseline run:
  - `artifacts/baseline/runs/2026-03-20-upstream-baseline`
- Marked the initialized baseline run as blocked in local artifact files:
  - added blocked rows to `scores.csv`
  - added blocker summary to `issues.md`
  - marked all per-sample `notes.md` files as blocked pending real credentials
- Updated `eslint.config.mjs` to ignore `.worktrees/**` so detached baseline copies do not pollute the active branch lint result

### Verification

- `gh auth status` failed as expected because no GitHub login is configured on this machine
- environment probe showed:
  - `OPENAI_API_KEY` unset
  - `TAVILY_API_KEY` unset
  - `DEFAULT_MODEL` unset before local `.env.local` creation
  - `GH_TOKEN` unset
  - `GITHUB_TOKEN` unset
- working branch:
  - `pnpm install --frozen-lockfile` passed
  - `pnpm lint` passed after ignoring `.worktrees/**`
  - `pnpm exec tsc --noEmit` passed
  - `pnpm build` passed
  - `pnpm start` served `/` and `/api/health`
- detached upstream baseline worktree:
  - `pnpm install --frozen-lockfile` passed
  - `pnpm build` passed

### Remaining External Blockers

- `gh auth login` still needs to be completed before `pnpm fork:setup` can create/configure `origin`
- no personal fork remote exists yet, so this branch cannot be pushed in this session
- `server-providers.yml` is no longer placeholder-only, but the currently configured provider credentials still fail `/api/verify-model` with an invalid/unauthorized response
- the 10-sample baseline capture and the 2-3 sample smoke regression remain pending until a real provider key is configured

## 2026-03-20 Preflight Diagnostics Follow-up

### Goal

Tighten Sprint 0 baseline diagnostics so the remaining blocker is reported correctly:

- normalize `/api/verify-model` errors into stable, redacted messages
- make baseline preflight classify invalid credentials as `authentication_failed`
- document the difference between placeholder, missing, and invalid provider keys

### What Changed

- Added shared provider-verification helpers for:
  - secret redaction in provider verification errors
  - stable `/api/verify-model` error normalization
  - reusable baseline preflight failure classification and summary text
- Updated `app/api/verify-model/route.ts` to return normalized, redacted error messages instead of surfacing raw upstream text
- Updated `data/baseline/automation/run-samples.mjs` to import the shared preflight classification helpers and pass through HTTP status context from `/api/verify-model`
- Added a Node-native `preflight:test` script and test coverage for placeholder, missing, invalid credential, model-not-found, gateway-unreachable, and unknown fallback cases
- Updated the Sprint 0 baseline SOP to explain the common preflight failure categories explicitly

### Verification

- `pnpm preflight:test`
- `pnpm lint`
- `pnpm exec tsc --noEmit`
- `curl http://127.0.0.1:3000/api/health`
- `curl http://127.0.0.1:3000/api/server-providers`
- `curl -X POST http://127.0.0.1:3000/api/verify-model ...`
- `BASE_URL=http://127.0.0.1:3000 RUN_DIR=$(mktemp -d ...) pnpm baseline:preflight`

### Current Blocker

- Sprint 0 is no longer blocked by placeholder-only provider config
- the current blocker is an invalid or unauthorized provider credential during `/api/verify-model`
- the upstream baseline run and smoke samples remain blocked until a valid provider key is configured locally

## 2026-03-20 Gateway Preflight Recheck

### Goal

Re-run the documented preflight with emphasis on confirming whether the gateway is reachable from this machine.

### Verification

- `pnpm preflight:test`
- `curl http://127.0.0.1:3000/api/health`
- `curl http://127.0.0.1:3000/api/server-providers`
- `curl -X POST http://127.0.0.1:3000/api/verify-model ...`
- direct upstream gateway probe to `https://api.openai.com/v1/models` with the configured provider key
- upstream baseline worktree runtime check on `http://127.0.0.1:3100` for `/api/health`, `/api/server-providers`, and `/api/verify-model`
- `BASE_URL=http://127.0.0.1:3000 RUN_DIR=artifacts/baseline/runs/2026-03-20-upstream-baseline pnpm baseline:preflight`

### Result

- Gateway reachability is no longer the blocker:
  - direct gateway probe returned `401 Unauthorized` within the timeout window
  - `/api/verify-model` returned quickly with an invalid-credential response instead of timing out
- refreshed baseline preflight artifact now reports `authentication_failed` instead of `gateway_unreachable`
- current run artifact path: `artifacts/baseline/runs/2026-03-20-upstream-baseline/preflight.json`

### Current Blocker

- the configured gateway is reachable from this machine
- the configured OpenAI credential is invalid or unauthorized for model verification
- baseline samples remain blocked until a valid provider key is configured locally

## 2026-03-20 Bold Sprint 1 Paper Workbench

### Goal

Implement the bold Sprint 1 paper-reading slice from the upgrade plan without opening high-risk tool surfaces:

- make `paper mode` a complete product path instead of a prompt-only branch
- add structured paper sections and scene-linked evidence refs
- add an in-classroom `Paper` workspace tab and richer research-notes export
- persist `paperContext`, `researchSources`, and `generationMode` through the real local workflow

### What Changed

- Extended the shared paper data model with:
  - `PaperSection`
  - `PaperEvidenceRef`
  - `discussionPrompts`
  - `readingChecklist`
  - `evidenceRefs`
- Upgraded paper-context generation to produce:
  - fixed scene sections for overview / problem / method / formula-or-reasoning / experiment / limitations / quiz
  - evidence refs from formulas, figures/tables, and claim-gap placeholders
  - search-source enrichment for paper mode when web search is enabled
- Wired paper metadata through persistence:
  - scene-level `paperSection` and `evidenceRefs`
  - stage-level `paperContext`, `researchSources`, and `generationMode`
- Added a classroom `Paper` tab inside the existing chat area that shows:
  - paper map
  - contributions
  - method flow
  - reading checklist
  - limitations
  - discussion prompts
  - evidence cards with scene jump links
  - background sources
- Upgraded research-notes export to include:
  - discussion prompts
  - reading checklist
  - background sources
  - evidence appendix
- Updated paper-mode UI copy so generation-preview steps read like a paper walkthrough instead of a generic lesson flow
- Added a paper-mode badge in the classroom header

### Verification

- `pnpm lint`
- `pnpm exec tsc --noEmit`
- `pnpm build`

### Remaining Scope for Later Sprints

- no standalone `citation-verify` route yet; evidence is still a structured explainability layer, not claim-level verification
- no multi-paper comparison flow yet
- no repo read / derivation check / sandbox execution yet

## 2026-03-21 Experimental Compare Bootstrap Background Jobs

### Goal

Land the current compare/background-job research branch as a single tracked change without changing the global execution priority:

- keep `P0 baseline` as the top blocker
- submit the experimental compare bootstrap orchestration to the working branch
- keep the documentation wording conservative so the new surface remains explicitly experimental

### What Changed

- Added a shared research plan orchestration layer in `lib/research/run-plan-service.ts` and routed:
  - `POST /api/research/run-plan`
  - `POST /api/research/run`
  - `POST /api/citation-verify`
  through the same execution-preparation path
- Added background research job infrastructure:
  - `GET/POST /api/research/jobs/[jobId]`
  - `lib/server/research-job-store.ts`
  - `lib/server/research-job-runner.ts`
- Added the experimental OpenAI Responses compare bootstrap path with:
  - OpenAI File Search knowledge-base persistence
  - compare bootstrap background polling
  - best-effort cancellation
  - local workflow fallback when OpenAI compare bootstrap is unavailable or fails
- Extended research types/workspace state so `provider`, `executionMode`, `jobs`, `knowledgeBase`, and retrieval evidence refs round-trip through the product flow
- Updated `generation-preview` and `paper-workbench` to:
  - start background compare bootstrap runs
  - poll/cancel jobs
  - merge background results back into `ResearchWorkspace`
- Updated `research-notes` export to include knowledge-base and background-job provenance
- Added regression coverage for:
  - compare bootstrap provider/execution-mode selection
  - queued job metadata persistence
  - local fallback when OpenAI compare bootstrap cannot run
  - queued/running/succeeded/failed/cancelled research job persistence

### Verification

- `pnpm exec tsc --noEmit`
- `pnpm preflight:test`
- `pnpm build`

### Remaining Scope / Status

- The compare bootstrap background path is now committed to the working branch, but it remains explicitly experimental
- `P0 baseline` is still the real blocker: `outline_sse` empty response and `generation-preview` timeout are still not closed
- compare classroom regression, baseline samples, and more stable failure acceptance still need to be added before this surface can be described as stable
