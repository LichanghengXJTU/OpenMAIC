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
- `server-providers.yml` still contains a placeholder key only; provider-backed generation was intentionally not run
- the 10-sample baseline capture and the 2-3 sample smoke regression remain pending until a real provider key is configured
