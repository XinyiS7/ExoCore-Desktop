# Issue #176 C1 — Desktop Phase A 接入独立验收报告

- **Mode**：Independent Acceptance `verify`
- **Construction baseline**：`ea3b6e9`（A3 final repair）
- **Frozen Plan baseline**：`aea7761`；Plan blob `26d96a3b09c9ef8b6659b6e755f7f1efbfc1fec7`
- **Authorized Acceptance amendment**：`f242848`（A2 additive wire compatibility）
- **Cycle**：L01 deployed live smoke
- **Verdict**：`PASS / DEPLOYED`
- **DEPLOY_STEP**：completed — Desktop main `10ebc6b`; V4 `/app/` production build live; no database migration

## 1. Scope and independent evidence

本轮针对 `aea7761..09e36bc` 的实际 diff 选择回归范围。24 个生产文件同时触及 `ConversationPage`、`ChatComposer`、Runtime、Query、时间线与录音附件，并删除旧语音恢复设施；52 个测试文件被施工修改，因此仅复跑 Builder 的 600 条聚焦用例不足以排除未修改消费者的回归。Acceptance 独立执行一次完整 `exo-app` resident suite，不与 Builder 的聚焦范围重复。

| Evidence | Result |
|---|---|
| `pnpm --filter exo-app test:run` | PASS — 162 files / 2170 tests |
| typecheck | PASS |
| lint | PASS |
| isolated Vite/PWA build | PASS — `scratch/issue176_c1/acceptance-build` |
| `git diff --check aea7761..09e36bc` | PASS |
| G09 staged parallel-path retirement | PASS — zero hits |
| G17 audio recovery retirement | PASS — zero hits |
| frozen Plan integrity | PASS |
| Acceptance spec firewall | PASS — only authorized `f242848`; unchanged afterward |
| scope firewall | PASS — no backend, V3, Phase B/C2, secret, tracked build output or deployment diff |

Working tree contains pre-existing/uncommitted `D .agents/skills/commit/SKILL.md` and `scratch/`; neither is in the committed construction diff.

## 2. Passing gates to preserve

- D01 detail/list normalization, additive non-gating compatibility and unreadable fail-closed behavior.
- D02 canonical queued/admitted single-bubble rendering and non-duplicated historical `<staged>` caption.
- D03 six-level send/rewrite matrix.
- D04 staged/rejected wire validation and compose-truth preservation.
- D06 background discovery, local/background STOP distinction and route-scoped STOP ownership.
- D07 failed Timer ordering, per-row dismissal, 204/404/500/network behavior and read-error preservation, except F-C1-02 cross-feature interaction.
- D08 recording-as-ordinary-attachment ownership, upload/retry/route behavior, except F-C1-02 confirmation cancellation.
- D09 partial detail-cache writes preserve read trust, except F-C1-02.
- S01 old staged bubble and audio recovery infrastructure retired; required historical parser, staged animation counter, upload error, dispatch settings and stale target behavior retained.

## 3. Blocking findings

### F-C1-01 — P1 / new — timeline fetch lacks “operation began” ownership

**Violated invariant**：D05 / I-06 — a local operation beginning during a window fetch makes that result ineligible; no live/canonical overlap may be applied.

**Observed evidence**：`useTimelineSync.ts` checks only current `isOperationPending()` and bottom position when the fetch resolves. It records no local-operation epoch and does not invalidate the attempt when an operation begins. `localPending` includes controls, but the live guard callback covers only Runtime phase.

**Real path**：a convergence window GET starts; a local send begins and finishes before that old GET resolves; current pending state is false again, so the pre-send page can overwrite the newer canonical window. A control/recording submission pending at resolution is also not fully represented by the Runtime-only callback.

**Required outcome**：a result applies only if no local operation began after that request started, no operation is currently pending, the reader is still eligible, and the request remains the current debt owner. An ineligible result retains/recreates debt and converges later.

**Verification targets**：
1. send begins and finishes while the window GET is pending; old page never applies and a later fresh page converges;
2. control/recording-owned operation is pending when the page arrives; result is not applied;
3. existing away-from-bottom and retry behavior remains unchanged.

### F-C1-02 — P1 / new — Timer dismissal can make a cancelled recording confirmation accept stale `open`

**Violated invariant**：D08/D09 / I-10 — only a successful current confirmation read may authorize the recording chat POST.

**Observed evidence**：recording confirmation calls `conversationQuery.refetch({ cancelRefetch: true })`. A simultaneous successful failed-Timer dismissal calls `cancelQueries()` on the same detail key. TanStack cancellation with revert restores the pre-confirm cached data and can resolve the confirmation call with that old `open` state rather than a new read.

**Real path**：last detail is `open`; recording upload succeeds and confirmation GET starts; user closes a failed Timer while that GET is pending; DELETE 204/404 cancels the GET; confirmation accepts reverted cached `open` and sends the chat POST without observing current server truth. Backend rejection limits damage but does not satisfy the zero-POST confirmation contract.

**Required outcome**：a cancelled/reverted/stale confirmation is `closed` or `stale`, never `open`; text and uploaded recording remain available without re-upload. Timer dismissal remains usable during local operations and retains its D07 behavior.

**Verification targets**：Timer DELETE 204 and 404 during pending recording confirmation produce zero chat POST; a later successful current read permits one send using the existing uploaded attachment.

### F-C1-03 — P1 documentation / acceptance-miss — `ReactSheet.md` contradicts the v1 seven-key contract

**Violated gate**：C1-G10 / C6 documentation closure.

**Observed evidence**：`ReactSheet.md:60` still states `inline_state: { pins: InlinePin[] }` and “每轮回复结束后重新读取 detail”, while the adjacent #176 section correctly states mandatory seven-key `inline_state` and continuous 2s/5s polling.

**Required outcome**：remove or update the obsolete pins-only/turn-end-read statement so the Desktop authority document has one coherent Phase A/C1 contract. Do not copy Phase B/v2 content or unrelated backend/Desktop drift.

## 4. Deferred live gate

L01 has not been authorized or executed. After all code blockers pass, the maximum verdict before that observation is `PASS / LIVE-SMOKE-PENDING`. The smoke requires Alicia present or explicit authorization and a disposable conversation; no live service or personal-data mutation is permitted during repair.

## 5. Ledger

`Cycle: R1 | Checkpoint: C1-final | Baseline: 09e36bc | Verdict: FAIL`

`Owners: Construction 2 | Acceptance 1 | Harness 0 | Spec 0 | Environment 0`

`Findings: F-C1-01, F-C1-02, F-C1-03 | Consecutive FAIL Count: 1`

验收：Solaire（gpt-5.6-sol）— 2026-12-27

---

## 6. Recheck R2 — `9929baf`

- **Verdict**：`FAIL`
- **F-C1-02**：PASS。`dataUpdateCount` 能区分成功全量详情读取与 Timer DELETE 引发的 cancel/revert；204/404 均零 chat POST，附件不重传。
- **F-C1-03**：PASS。Desktop `ReactSheet.md` 已删除 pins-only 与“每轮结束读取”矛盾表述，未引入 v2 内容。
- **F-C1-01**：`residual`。Runtime、控制保存与录音提交已经进入 timeline ownership barrier，但仍有三条真实消息缓存写路径未参与：
  1. assistant 正文 PATCH 成功后局部改写 `queryKeys.messages`；
  2. user attachment DELETE 成功后 invalidates `queryKeys.messages`；
  3. message jump 完成后向 `queryKeys.messages` 追加页。

三者都可能在旧 convergence window GET 发出后开始并结束；旧 GET 随后通过当前空闲/回到底部检查并以 `pages:[page]` 覆盖较新的编辑、附件刷新或 jump 页。此项仍违反 D05 的“任何本地消息操作开始后，旧结果失去资格”。

独立聚焦证据：233/233 tests、typecheck、lint、isolated build、G09/G17、diff-check 均通过；绿色套件未覆盖上述三个兄弟入口。

`Cycle: R2 | Checkpoint: C1-final-recheck | Baseline: 9929baf | Verdict: FAIL`

`Owners: Construction 2 | Acceptance 1 | Harness 0 | Spec 0 | Environment 0`

`Findings: F-C1-01 residual; F-C1-02 PASS; F-C1-03 PASS | Consecutive FAIL Count: 2`

---

## 7. User re-baseline — Amendment A3

Alicia 于 2026-12-27 明确裁定时间线终态：系统保持当前正在显示的 canonical 消息窗口；后台对账只是候选最新账本，不追究具体业务操作。只有在请求期间 messages Query 未发生改写、扩展、失效或其他读取更新，且没有本地流式 owner、阅读位置仍允许时才可落地。否则丢弃候选响应、保留一笔债务并在稳定后重读。

因此，R2 以“枚举所有 local operation”为目标的过宽要求被正式撤销，F-C1-01 的修复判据改为一个共享的 messages Query revision barrier + 流式 owner + 阅读位置。思考档位保存、单纯控制操作和未派发录音上传不会改变消息窗口，不应单独阻断对账。

此裁定已写入 Acceptance Spec Amendment A3，并构成显式 user re-baseline；consecutive FAIL count 重置。后续只检查通用 revision 机制及其可见终态，不要求 per-entry flags。

`Cycle: A3 | Checkpoint: C1-final-rebaseline | Baseline: c5081c0 + uncommitted repair paused | Verdict: RE-BASELINED`

`Findings: F-C1-01 reframed by A3; F-C1-02 PASS; F-C1-03 PASS | Consecutive FAIL Count: 0`

---

## 8. Recheck R3 — Amendment A3 implementation `ea3b6e9`

- **Verdict**：`PASS / LIVE-SMOKE-PENDING`
- **A3 shared revision barrier**：PASS。`trackHistory()` 使用 exact messages Query 实例、`dataUpdateCount`、`isInvalidated` 与 `fetchStatus` 判断候选窗口资格；没有按 assistant edit、附件删除、Message Jump 等入口增加业务标志或第二套状态。
- **Single candidate writer**：PASS。到达通知只登记 `oweSync()`；`useTimelineSync` 统一负责低优先候选读取、revision/Runtime owner/阅读位置校验、静默丢弃和单债务重试。本页 Runtime 的 canonical reconcile 仍保持权威写入者。
- **A3 narrowing**：PASS。控制保存和未派发录音上传不再单独阻断候选窗口；Runtime/live owner 继续阻断 Query 外覆盖。
- **F-C1-02 / F-C1-03**：保持 PASS。

独立聚焦证据：203/203 tests；typecheck、lint、G09/G17、diff-check 通过。生产改动后再次执行隔离 Vite/PWA build，输出至 `scratch/issue176_c1/final-build-a3`，正式 `packages/app/dist` 未变化。R1 已执行一次全量 162 files / 2170 tests；A3 只触及 timeline candidate seam，按独立验收协议未重复全量。

### Accepted limitation / out-of-scope issue

普通 messages Query 的较早 refetch 仍可能在 assistant PATCH 成功后覆盖本地编辑显示。该问题早于 A3，且不经过低优先 candidate writer，因此不阻断本次修订；已单独登记 `XinyiS7/ExoCore#187`，要求后续统一 mutation/query ownership。服务端编辑结果不受影响。

### Remaining live gate

L01 尚未获得 Alicia 的实机授权。代码、静态、测试与隔离 build 门禁均已通过；在 L01 完成前保持 `PASS / LIVE-SMOKE-PENDING`，不得宣称 Desktop C1 完全部署验收。

`DEPLOY_STEP: none`（无数据库迁移；未合并、未生成或覆盖线上构建）

`Cycle: R3 | Checkpoint: C1-final-A3 | Baseline: ea3b6e9 | Verdict: PASS / LIVE-SMOKE-PENDING`

`Owners: Construction 2 | Acceptance 1 | Harness 0 | Spec 0 | Environment 0`

`Findings: F-C1-01 PASS under A3; F-C1-02 PASS; F-C1-03 PASS | Consecutive FAIL Count: 0`

---

## 9. Deployment and authorized live smoke

- **Merged/pushed Desktop main**：`10ebc6b605a0973f28e23361c776d39804658bc6`
- **Production build**：`pnpm --filter exo-app build` PASS；live bind-mounted `packages/app/dist` 已更新；nginx `/app/` 200，index/SW no-store；nginx 与后端均未重启。
- **Rollback asset**：`scratch/issue176_c1/deploy-backup-pre-C1`，169 files；pre-build manifest SHA256 `bccda17eb70305daf75c38073adb12d859efe6900f537cbdb5676e7226b8fa37`。

Alicia 实机确认：

1. Block 期间 canonical 暂存气泡显示正确；
2. 解禁后原消息正常发送并收敛，无 staged 第二消息源；
3. 后台回复 STOP 成功，partial 正常入库并结束运行态；
4. 真实库当前没有可丢弃的 failed Timer，不人为制造失败数据；D07 使用 204/404/500、迟到详情与重挂载 resident integration evidence。

STOP 后观察到“canonical 回复入库后 live/runtime overlay 仍显示，滚动回底部出现两个最新回复；F5 后消失”。Alicia 明确确认这是 C1 上线前已存在的 V4 老问题；隐私安全的只读 DB 检查未发现相同 assistant Message 双写，故不归因于 Phase A canonical queue/timer/STOP 实现。该 P2 UI 缺陷已独立登记 `XinyiS7/ExoCore#188`，不阻断 C1；期望后续按 turn/message identity 完成 overlay→canonical 交接，不得按正文去重。

`DEPLOY_STEP: completed — Desktop main 10ebc6b; V4 /app build live; no database migration`

`Cycle: L01 | Checkpoint: C1-live | Baseline: 10ebc6b | Verdict: PASS / DEPLOYED`

`Owners: Construction 2 | Acceptance 1 | Harness 0 | Spec 0 | Environment 0`

验收完成：Solaire（gpt-5.6-sol）— 2026-12-27
