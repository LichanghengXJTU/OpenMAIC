# OpenMAIC 当前施工总控

更新时间：2026-03-21

适用范围：`/Users/enhuili/Desktop/02_openmaic_upgrade_plan_cn/OpenMAIC` 当前工作区

文档定位：
- `main.tex`：长文愿景与路线图，不作为逐轮状态面板。
- `docs/current_plan.md`：当前唯一施工总控，以后默认先更新这里。
- `docs/engineering-log.md`：历史实施记录，保留时间线，但不再优先承载当前状态。

## 1. 事实基线

### 当前 blocker

- `P0 baseline` 仍未收口。现在已经不能再把 blocker 写成 provider 认证失败。
- 最新 `preflight` 已通过：`artifacts/baseline/runs/2026-03-20-upstream-baseline/preflight.json` 显示 `status=passed`。
- 当前仍可复查的失败点在生成主链路：
- `artifacts/baseline/runs/2026-03-20-topic01-diagnosis/topic-01/result.json` 指向 `lastUiPhase=outline_sse`，错误为 `LLM returned empty response`。
- `artifacts/baseline/runs/2026-03-20-upstream-baseline-openai-gpt-5-mini/topic-01/result.json` 记录了 `generation-preview` 超时。
- 因此，当前 blocker 的准确表述应是：`outline_sse` 空响应与 `generation-preview` 超时仍未稳定复现并收口，10 样例 baseline 尚未闭环。
- 本轮把 compare/background-job 研究支线提交到当前施工分支，但这不构成 `P0 baseline` blocker 的解除。

### 本轮完成

- 已将 compare/background-job 研究支线收口到当前施工分支，范围覆盖 `run-plan-service`、research job store / runner、OpenAI Responses compare bootstrap、knowledge base store 与 `GET/POST /api/research/jobs/[jobId]`。
- 已把 `POST /api/research/run-plan`、`POST /api/research/run`、`POST /api/citation-verify` 收口到同一 research plan orchestration，并保留 compare 场景的 `background`、轮询、取消与本地 fallback 语义。
- 已让 `generation-preview` 与 `paper workbench` 能发起后台 compare bootstrap、轮询 job 状态，并把 `workspacePatch` / `job` 写回 `ResearchWorkspace`。
- 已让 `research notes` 导出记录 knowledge base 与 background job provenance，避免 compare notes 与后台研究元数据脱节。
- 已补最小回归测试，覆盖 provider / executionMode 选择、后台 job 元数据、job 终态持久化与 compare bootstrap 缺失 OpenAI 凭证时的本地 fallback。
- 本地验证：
- `pnpm exec tsc --noEmit` 通过。
- `pnpm preflight:test` 通过。
- `pnpm build` 通过。

### 下一步

- 优先做 `P0 baseline` 收口：刷新 10 样例 baseline、统一 `preflight.json` / `issues.md` / `scores.csv` 结论，并复现 `outline_sse` 空响应与 `generation-preview` 超时。
- 继续把本轮已提交的 compare/background-job 能力维持在“已提交试验态”口径，直到补齐 baseline 样例、课堂回归和稳定降级策略，再考虑升格。
- 在 `P0` 收口后，再把已存在的 `claim-level citation verify`、多论文 compare、repo read、derivation check 从“可编译的试验能力”推进到“可回归的正式能力”。
- 所有后续施工默认先改本文件的 `当前 blocker`、`本轮完成`、`下一步` 三处，再进入代码改动。

### 工作区硬事实

- 上游导入基线 commit：`d69fac4`。
- 当前施工分支：`feature/teacher-control-protocol`。
- `docs/engineering-log.md` 记录的上游来源是 `THU-MAIC/OpenMAIC` `main`，对应上游 SHA `fc8b737cbbb42623bda0324d32a667103570e85a`。
- 本轮已将 compare bootstrap background job / file-search 能力提交到当前施工分支，但状态仍记为 `试验态`。
- `P0 baseline` 仍是当前第一优先级，不因本轮试验态提交而后移。

## 2. 相对原始 OpenMAIC 的增强

以下评估相对于基线 `d69fac4`，按子系统分组，不按文件流水账分组。

| 子系统 | 状态 | 当前增强 | 备注 |
| --- | --- | --- | --- |
| 教师控制与 `ToolPolicy` | 已落地 | 已把 `generationMode`、预算、Web search、academic search、repo read、derivation check、`evidenceDiscipline` 串进首页、preview、课堂链路。 | 当前 `allowSandbox` 仍固定关闭。 |
| baseline / preflight 工件体系 | 已落地 | 已有 baseline 脚本、样例清单、评分表、provider verification、preflight 分类与诊断。 | 工件体系有了，但 baseline 结果尚未闭环。 |
| `paper mode` 与 `paper workbench` | 已落地 | 已支持论文模式完整产品路径、课堂内 `Paper` 工作台、论文结构化 sections、scene-linked evidence。 | 这是当前工作区最成熟的研究增强面。 |
| 结构化 `evidence refs` 与 `research notes` | 部分完成 | 已有 evidence refs、scene evidence summary、claim 状态分组、citation appendix、compare notes、repo/derivation appendix。 | 导出能力强，但仍缺真实课堂回归与稳定基线。 |
| 多论文 `paperInputs[]` / compare context | 部分完成 | 已支持多 PDF 输入、compare context、comparison matrix、compare notes 导出。 | compare 课堂已成形，但 background compare bootstrap 仍属试验态。 |
| 研究工作流与只读任务编排 | 试验态 | 已存在 `ResearchWorkspace`、`/api/research/run-plan`、`/api/research/run`、claim verify、academic search、repo read、derivation check 的统一编排。 | 能编译、能测通，但还不是稳定公共契约。 |
| OpenAI Responses compare bootstrap + background job / file search | 试验态 | 已有 background job、job store/runner、knowledge base store、OpenAI file search compare bootstrap 链路。 | 已提交到当前施工分支，但仍只有最小回归与构件级验证，不能写成正式落地。 |

### 当前 canonical surface

以下接口和数据结构可视为当前正式施工面，后续优先围绕它们演进：

- `paperInputs[]`
- `ToolPolicy`
- `ResearchWorkspace`
- `POST /api/research/run-plan`
- `POST /api/research/run`
- `POST /api/citation-verify`

### 当前工作区已提交但仍属试验态的接口

以下能力虽已进入当前施工分支，但仍应标记为“试验态接口”，不能误写成稳定公共契约：

- background compare bootstrap
- `GET/POST /api/research/jobs/[jobId]`
- OpenAI file-search knowledge base
- research job store / runner
- compare bootstrap 的 OpenAI Responses 后台轮询链路

## 3. 相对 main.tex 的缺口

### 构想完成度判断

| `main.tex` 构想项 | 状态 | 当前已有 | 仍缺 |
| --- | --- | --- | --- |
| `P0` 基线稳定 | 未完成 | preflight、baseline scaffolding、provider verification 已有。 | 10 样例 baseline 未闭环；`outline_sse` 空响应与 preview 超时仍未收口。 |
| `P1` claim-level citation verify | 部分完成 | `POST /api/citation-verify` 已存在；状态已区分 `verified` / `needs_review` / `not_found`；工作台可展示 claim sources。 | 还缺正式回归、失败样例验证、与课堂主链路的稳定验收。 |
| `P1` 双论文 / 多论文比较 | 部分完成且接近可用 | `paperInputs[]`、compare context、comparison matrix、compare notes、后台 compare bootstrap 已初具形态。 | 还缺稳定产品化、compare 课堂回归和 baseline 样例。 |
| `P1` 反例 / 边界条件 / 局限页增强 | 部分完成 | limitations、discussion prompts、claim-gap、guarded evidence 已有。 | 还缺明确的“反例页 / 未证实假设页”产品化表达。 |
| `P2` repo read | 试验态 | 本地 workspace 只读扫描、目录树、entry/module 摘要、工作台展示已存在。 | 还缺专门公共路由、GitHub 远端仓库读取、稳定安全边界。 |
| `P2` derivation check | 试验态 | 已有推导检查任务、符号表、步骤、可疑跳步、artifact 展示。 | 还缺专门公共路由、CAS 或 Code Interpreter 级能力、正式验收。 |
| `P2` research notes v2 | 大体完成 | compare notes、citation appendix、repo walkthrough summary、derivation appendix 都已进入导出。 | 还缺真实课堂回归和导出物质量基线。 |
| `P3` sandbox / reproduce gated track | 未开始 | 只有 `ToolPolicy.allowSandbox=false` 的治理占位。 | 没有 `code-run` / `reproduce` 路由，没有审批、审计、白名单执行层。 |

### 仍明确缺失的项

- 专门的 `POST /api/repo-fetch` 公共路由。
- 专门的 `POST /api/derivation-check` 公共路由。
- GitHub 远端仓库读取与只读解释链路。
- CAS / Code Interpreter 级推导与轻计算能力。
- 研究型课堂角色，例如论文助教、实验工程师、审稿人、怀疑论学生。
- 完整的 10 样例 baseline 与可复查评分工件。
- `sandbox / reproduce` gated track。
- Datasets / Prompt optimizer / eval / trace 闭环。

### 规划接口但尚未正式存在

以下接口在 `main.tex` 中有明确目标，但当前仓库不应写成已实现：

- `POST /api/repo-fetch`
- `POST /api/derivation-check`
- `POST /api/code-run`
- `POST /api/reproduce`

后续若实现，优先复用现有 `ResearchWorkspace`、artifact、job、tool-policy 结构，不再新造平行协议。

## 4. 当前施工队列

### 1. `P0 baseline` 稳定

- 统一刷新 `docs/baseline/*`、`data/baseline/automation/*`、`artifacts/baseline/runs/*`。
- 针对 `outline_sse` 空响应建立最小复现路径。
- 针对 `generation-preview` 超时建立最小复现路径。
- 补齐 10 样例 baseline，并让 `preflight.json`、`issues.md`、`scores.csv` 结论一致。
- 在 `P0` 完成前，不把系统写成“已稳定，可继续扩高风险能力”。

### 2. `P1` 证据链收口

- 把现有 `claim verify` 从“能跑通”推进为“可回归、可验收、可在课堂稳定展示”。
- 补课堂端和导出端回归，避免 `claim verify` 结果与 `research notes` 脱节。
- 固化 `verified / needs_review / not_found` 的验收语义，不再只依赖 prompt 约定。

### 3. `P1` 多论文比较收口

- 把 compare 路径从“已有上下文与实验链路”推进到“稳定课堂路径”。
- 为 compare 课堂增加固定样例、导出回归和后台 bootstrap 验收。
- 明确 compare 背景任务失败时的降级策略，避免把 fallback 误判成正式完成。

### 4. `P2` 只读研究能力硬化

- 将 repo read 与 derivation check 从内部 workflow 任务拆出为清晰公共能力面。
- 增加 GitHub 远端只读仓库支持，但严格保持只读。
- 为推导检查补更稳定的解释协议和更强的计算后端预留。
- 在 baseline 稳定后，再决定哪些能力可以从 `paper workbench` 提升为首页或课堂主路径。

### 5. `P3` 仅保留接口草案

- 只写清 `sandbox / reproduce` 的接口草案、审批模型、白名单、网络策略、审计要求。
- 不在当前阶段进入真实执行实现。

## 5. 试验态 / 已提交清单

本节专门记录“本轮已提交到当前施工分支，但仍不能误写成正式落地”的内容。

### 本轮已提交的主修改文件

- `app/api/citation-verify/route.ts`
- `app/api/research/run-plan/route.ts`
- `app/api/research/run/route.ts`
- `app/generation-preview/page.tsx`
- `components/chat/paper-workbench.tsx`
- `lib/export/research-notes.test.ts`
- `lib/export/research-notes.ts`
- `lib/research/workflow.test.ts`
- `lib/research/workflow.ts`
- `lib/research/workspace.test.ts`
- `lib/research/workspace.ts`
- `lib/types/generation.ts`

### 本轮已提交的新文件

- `app/api/research/jobs/[jobId]/route.ts`
- `lib/research/knowledge-base-store.ts`
- `lib/research/openai-responses.ts`
- `lib/research/run-plan-service.ts`
- `lib/server/research-job-runner.ts`
- `lib/server/research-job-store.ts`

### 对这些试验态能力的默认表述规则

- 即使它们已经提交到当前施工分支，也一律写成“已提交试验态”，不写成“已落地”。
- 即使代码能通过 `tsc`、测试和 `build`，也不等于它已经完成产品化、课堂回归与 baseline 回归。
- 以后只有在以下条件同时满足时，才允许从“试验态”升格：
- 有最小回归测试或 baseline 样例。
- 有真实课堂路径或导出回归，不再只依赖 fallback 与工件级验证。
- 在 `current_plan.md` 中明确更新状态与验收结果。

## 6. 更新规则与决策记录

### 状态词典

- `已落地`：已进入真实产品路径，且当前分支已有稳定代码与基本验证。
- `部分完成`：核心结构已存在，但验收、回归或产品化仍未收口。
- `试验态`：当前工作区已有实现，可能已提交，但还不能视为稳定公共能力。
- `未开始`：只有规划、占位或愿景，没有实装能力面。

### 以后更新本文件的顺序

每次施工默认按下面顺序更新本文件：

1. 先改第 1 节中的 `当前 blocker`。
2. 再改第 1 节中的 `本轮完成`。
3. 再改第 1 节中的 `下一步`。
4. 若状态发生变化，再同步改第 2 至第 5 节。
5. `docs/engineering-log.md` 只在需要保留历史过程时补记，不再作为当前状态源。

### 已锁定决策

- 评估口径固定为“当前工作区”，不是只看已提交分支，也不是只看 `main.tex` 愿景。
- `main.tex` 继续承担“目标蓝图”角色，不承担逐轮状态更新。
- 当前优先级固定为：`P0 baseline 稳定` -> `P1 证据链收口` -> `P1 多论文比较收口` -> `P2 只读研究能力硬化` -> `P3 仅保留接口草案`。
- 不因为当前工作区已经出现试验态 `P2` 能力，就跳过 `P0` 和 `P1` 的收口。

### 本文件的使用约定

- 以后提到“当前计划”时，默认指本文件。
- 以后如果 `engineering-log`、旧 baseline 摘要和本文件冲突，以本文件中引用的最新工件和当前工作区事实为准。
