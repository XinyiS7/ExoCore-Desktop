# Issue #176 C1 — Desktop Phase A 接入施工方案

> **施工方式**：逐 Task 执行，步骤用 `- [ ]` 跟踪；每个 Task 先写失败测试，再实现，再提交。

- **Issue**：`XinyiS7/ExoCore#176`（单一 Issue，不另开）
- **状态**：`FROZEN / PASS — R5 + Acceptance Test-Scope Amendment A1`（Solaire focused recheck，2026-12-26）。R2 已先行 PASS；R3 按 Alicia 决定并入 §5.6「语音复用普通附件」，R4 按 AR-C1-R3-01…04 补全该节，R5 按 AR-C1-R4-01 只改派发前确认的读取方式。A1 仅按独立验收协议校准回归责任：Builder 跑聚焦测试，Acceptance 按实际 diff 选择受影响回归。验收规格冻结后仍须 Alicia 明确授权才可改业务代码
- **Spec**：`../ExoCore/Plan/spec/InlineTags_CrossRepo_Contract.md` v1 R2（下称「契约」，只读）
- **代码基线**：Desktop `main@5a087c4`；测试 158 文件 / 2004 用例全过，lint 与 typecheck 通过（2026-12-26 实跑）
- **范围**：仅 `packages/app`（V4）与本仓 `ReactSheet.md`；V3 包冻结不动，后端不动

**目标**：排队消息只以主时间线里的 canonical `Message` 出现一次；发送区严格按契约 §7.1 六级矩阵工作；失败定时可见、可关闭。

**做法**：不新增任何队列 store。消息事实只来自 `['messages', id]` 查询，会话运行态只来自 `['conversation', id]` 查询，其余全部是对二者的纯派生。

## 1. 全局约束

- **不做**（等 Phase B + Spec v2）：`<speak>` 三态与重试、spoiler、roll/pin 的 `ai`/`human`、历史迁移、后端修改。
- 放行后的说明行文案为「暂存于 HH:MM」（Alicia 2026-12-26 定，取代契约 §7.1-1 的「暂存 · HH:MM」）；历史内嵌标记的消息用同一文案。只改显示，不涉及 wire。
- 只按 `status` / `code` 分支，不匹配 `error` 中文文案。
- 409 / 400 拒单都是零写入：草稿、附件、藏品、玩具一律留在输入区。
- Commit 写 `refs XinyiS7/ExoCore#176`，不写 `fixes` / `closes`。工作区已有的 `.agents/skills/commit/SKILL.md` 删除与 `scratch/` 不属于本任务，不得带入提交。

## 2. 意图契约

| 项 | 内容 | 来源 |
|---|---|---|
| 可见结果 | 禁言期发出的话立刻出现在时间线，标「等待发送」；放行后同一气泡变为「暂存于 HH:MM」 | 契约 §7.1-1 |
| 绝对禁止 | 同一条消息出现两个气泡；运行中/冲刷中/禁言且恢复待处理时能发送；会话状态读不到或残缺时仍能发送；把恢复入口（优先级 4）封死；把 STOP 的 404 报成故障 | 契约 §7.1-2、§5 |
| 受控失败 | 拒单保留输入并说明未发送；同步失败可见且自动重试；关闭失败定时出错时该条仍在 | 契约 §4.2、§6 |
| 重启后真值 | 刷新页面后只靠两个查询即可重建全部状态；本次不新增持久化 | Derived：§4 状态表 |

## 3. 既有接缝排查

| 需要的能力 | 最接近的既有接缝（`packages/app/src/` 下） | 结论 |
|---|---|---|
| 排队消息展示 | `features/chat/MessageTimeline.tsx:MessageRowItem`，已能画 `app-msg-staged-meta` 说明行 | 直接扩展，删除 `StagedMessages` |
| 发送后乐观行换成正式行 | `MessageTimeline.tsx:hasExactCanonicalUser`（按 `clientTurnId` 精确匹配）；后端 `queue_user_message` 会写入 `client_turn_id` | 直接复用 |
| 入队后的历史同步与失败重试 | `runtime/useChatRuntime.ts:runReconcileStages`（取窗口 → 应用 → 释放，失败进 `reconcile_failed`） | 复用，加一个 `staged` 结局 |
| 会话状态轮询 | `queries.ts:useConversationQuery` 的 `refetchInterval`（2s） | 复用，只换判定函数 |
| 消息窗口写缓存 | `queries.ts:applyFreshWindow`（唯一写入者） | 复用 |
| 后台 STOP 的 HTTP | `runtime/client.ts:postChatStop`（404 已映射为 `not_found`） | 复用 |
| 后台 STOP 的状态 | `useChatRuntime.ts:stopGeneration` 要求本地 `OperationState` 为 live | **不能复用**：后台轮次没有本地流、token、epoch。伪造一个 live 状态会触发 EOF、对齐和恢复草稿等错误路径。改用一个无状态 mutation |
| 小提示的删除 | `queries.ts:useDeletePinMutation` + `api.ts:deleteConversationPin` | 同模式新增 |

唯一新增的「行为型」代码是 `useTimelineSync`（§5.3）。它不保存消息，只决定何时调用既有的取窗口与应用函数。现有的到达通知 effect 不能替代它：`queued → admitted` 不产生 arrival，STOP 后的半截回复也不能假定有 arrival。

## 4. 状态归属与闭环

本次**零持久化新增**。内存状态如下：

| 状态 | 单一事实源 / 兄弟入口如何感知 | 提交点 | 提交前失败 | 提交后失败 | 重试归属 | 清理 | 终态 |
|---|---|---|---|---|---|---|---|
| 排队/已放行 | 后端 `Message.delivery_state` → `['messages', id]`。所有入口读同一 `SendGate` | 后端落库 | 4xx：草稿保留；网络不明：既有 `uncertain_write` 锁 | 入队后首次取窗口失败：运行时 `reconcile_failed` 横幅；此后的不同步：`useTimelineSync` 提示 | 前者由用户点横幅触发运行时 `retrySync`；后者自动重试。两者互不调用 | 查询缓存自然替换 | `admitted` |
| 会话运行态 | `inline_state` → `['conversation', id]` | 每次 GET | — | 读取失败或契约残缺：门禁为 `unavailable`，锁住发送并显示提示 | `refetchInterval`（§5.3 节奏）或用户点「立即刷新」 | 切会话换 key；页面卸载即停 | 无终态，前台可见时持续观察 |
| `SendGate` | 纯派生，不进 state | — | — | — | — | — | — |
| `runEndOwed`（`useTimelineSync` 内 ref） | 观察到后台轮次由运行变为结束 | 窗口应用成功后清除 | 取窗口失败则保留 | 不适用 | 仅本 hook 自动重试，间隔 ≥ 2s；不用运行时的 `retrySync` | 切会话/卸载清除；重新进入会全量读取 | 已同步 |
| 后台 STOP 请求 | mutation 的 `isPending`，只覆盖 POST | 收到 200 或 404，副作用即告终结 | 网络/5xx/`STOP_CONTRACT`：提示可重试，按钮恢复 | 随后的详情 GET 失败：转 `unavailable` 提示，不报停止失败，不重发 STOP | POST 只由用户点击发起；观察由详情轮询负责 | 卸载即弃 | 200 / 404 |
| 关闭失败定时 | 后端 `dismissed_at` | 204 | 行保留 + 错误文案 | 404：等同已消失 | 用户 | 缓存移除 | 不再返回 |

## 5. 关键设计决定

### 5.1 类型与归一化

`types.ts`：

```ts
export type DeliveryState = '' | 'queued' | 'admitted';
export interface FailedTimerView { id: number; title: string; fireAt: string; failedAt: string; failureCode: string }
export interface InlineStateView {
  block: ConversationBlockView | null;
  pendingQueueCount: number;
  backendTurnRunning: boolean;
  runtimeRecoveryPending: boolean;
  pins: ConversationPinView[];
  timers: ConversationTimerView[];
  failedTimers: FailedTimerView[];
}
// ConversationSummary（列表行）：删除 pins / block / staged / timers 四个可选字段，不含 inlineState
export interface ConversationDetail extends ConversationSummary { inlineState: InlineStateView }
// MessageRow: delivery_state?: unknown；MessageView: deliveryState?: DeliveryState
```

- 列表与详情分开归一化：
  - `normalizeConversationRow(raw): ConversationSummary`：供列表用，`inline_state` 缺席合法，也不读取它。`setPrimeConversation` 的结果不写详情缓存，继续用它。
  - `normalizeConversationDetail(raw): ConversationDetail`：供 `getConversation` 与 `updateConversationSettings` 用（后者会写详情缓存）。`inline_state` 缺席即抛 `contractError`。
- `normalizeInlineState(raw: unknown): InlineStateView` 对以下情况一律抛 `contractError`：
  - `block` 既非 `null` 也非 `{ unblock_at: 可解析的时间字符串 }`；
  - `pending_queue_count` 不是非负整数；
  - 两个布尔缺失、类型错误或同时为真；
  - `failed_timers` 不是数组，或**任一行**字段缺失/类型错误（`id` 整数，`title`、`fire_at`、`failed_at` 字符串，`failure_code` 非空字符串）。需要用户处理的失败不能被悄悄丢掉。
  - `pins` / `timers` 键缺失或不是数组。数组内的坏行沿用既有的逐条丢弃：它们只影响展示，不参与门禁。
- `normalizeDeliveryState(raw: unknown): DeliveryState`：`undefined` → `''`；其他未知值 → `contractError`。
- 测试夹具：所有返回会话**详情**的测试改用 `inlineState()` 构造器（涉及文件最多约 70 个，含 `src/acceptance`，机械修改）。不在 `installFetch` 里全局自动补键，否则会掩盖「详情缺键」这一契约错误。

### 5.2 发送门禁（六级矩阵的唯一实现）

新文件 `features/chat/inlineTags/sendGate.ts`：

```ts
export type SendGatePhase = 'unavailable' | 'running' | 'recovery_blocked' | 'flushing' | 'recovery_open' | 'blocked' | 'open';
export interface SendGate {
  phase: SendGatePhase;
  /** 普通发送（不带 edit_message_id）。 */
  send: 'none' | 'text' | 'all';
  /** 带 edit_message_id 的请求：编辑、重生成。 */
  rewrite: boolean;
}
/** null = 详情尚未读到，或最近一次读取失败。 */
export function resolveSendGate(state: InlineStateView | null): SendGate;
export function isStateActive(state: InlineStateView): boolean;
```

| 优先级 | phase | send | rewrite | 提示行（输入区上方，`role="status"`） | STOP |
|---|---|---|---|---|---|
| — | `unavailable` | `none` | 否 | 会话状态读取失败，暂时不能发送，正在自动重试 +「立即刷新」按钮；错误为 `CONTRACT` 时首句改为「会话状态数据异常」 | 无 |
| 1 | `running` | `none` | 否 | 后台回复进行中，结束后可继续发送 | 有 |
| 2 | `recovery_blocked` | `none` | 否 | 恢复待处理（禁言生效中）· 剩余 M:SS · 暂时不能发送 | 无 |
| 3 | `flushing` | `none` | 否 | 正在发出暂存的消息… | 无 |
| 4 | `recovery_open` | `all` | **否** | 上一轮回复结果未确认，发送下一条消息即可恢复 | 无 |
| 5 | `blocked` | `text` | 否 | 沿用现有禁言倒计时文案 | 无 |
| 6 | `open` | `all` | 是 | 无 | 无 |

`isStateActive` = `backendTurnRunning || block !== null || pendingQueueCount > 0`，只决定轮询快慢（§5.3）。

`unavailable` 不属于契约矩阵，是「读不到真值时不放行」：`ConversationPage` 在 `conversationQuery.isError` 时传 `null`，即使缓存里还有旧数据。query-core 在有旧数据时，重读期间仍保持 error 状态，直到读取成功，所以不会中途误解锁。首次加载未完成时输入区本就不渲染。已有旧数据时不再叠加整块 `ErrorState`，只用提示行（404 仍走「会话不存在」），避免一次 502 让整页跳动。

页面派生（`ConversationPage`）：

- `localPending = busy || controlsPending`（既有）。**本地操作优先**：`localPending` 时不显示门禁提示行，也不显示后台 STOP，由既有运行时负责。
- `sendLocked = localPending || gate.send === 'none'` → 传给 `ChatComposer.busy`。Composer 已用 `busy` 锁住按钮、快捷键、附件、录音和玩具，无需再加一套锁；正文仍可编辑。
- `textOnly = gate.send === 'text'` → 沿用 `ChatComposer.textOnly`。
- `runLocked = localPending || gate.phase === 'running'` → `MessageTimeline.isRunActive`（分支、编辑 AI 正文）。
- `rewriteLocked = runLocked || !gate.rewrite`，覆盖全部会带 `edit_message_id` 的入口：
  - `MessageTimeline.rewriteLocked`（新 prop）：用户消息的编辑/重生成按钮；
  - `handleEditMessage`、`handleRegenerateMessage`、`handleConfirmTruncate`；
  - `ChatComposer.rewriteLocked`（新 prop）：已打开的编辑框保留文字，但按钮和快捷键都不能提交；
- 分支与编辑 AI 正文不受 `rewriteLocked` 影响，仍只看 `runLocked`。

### 5.3 刷新与收敛

**会话状态**：没有「后台轮次开始」的推送事件，所以打开的会话页必须持续观察详情。`useConversationQuery(id, { live: true })` 仅由 `ConversationPage` 使用，设定对话框保持不轮询。

| 情况 | 间隔 |
|---|---|
| 最近一次读取失败（非 404） | `STAGING_REFRESH_MS` = 2s |
| `isStateActive` | 2s |
| 其余（含 `open`、`recovery_open`） | `IDLE_STATE_REFRESH_MS` = 5s |
| 404（会话已删除） | 停止 |

- **发现上限**：页面可见时，后台轮次开始后最迟 5s + 一次请求耗时内禁用发送并出现 STOP。页面隐藏时暂停，重新可见立即读一次（既有 `refetchOnWindowFocus`）。
- 倒计时归零、定时到点沿用既有的立即重读。
- 详情轮询与滚动位置无关；读旧消息时照常进行。
- 短于一个间隔就结束的后台轮次可能不被看见，其回复仍由既有 arrival 送达。
- `SessionSettingTag` 的「同步中…」改为只反映打开面板触发的那次重读，避免随轮询闪烁。

**时间线**：新文件 `features/chat/useTimelineSync.ts`。

```ts
export function useTimelineSync(options: {
  conversationId: number;
  /** 门禁为 unavailable 时传 null：不据旧状态同步，欠账保留。 */
  inlineState: InlineStateView | null;
  rows: readonly MessageView[] | undefined;
  localPending: boolean;
  isOperationPending: () => boolean;
  atBottom: boolean;
}): { syncFailed: boolean };
```

需要同步的条件只有两个：

1. `rows` 中 `deliveryState === 'queued'` 的条数 ≠ `pendingQueueCount`。这是比较两个事实，不是监听事件，所以漏看一次轮询或一次失败都能补上。
2. `runEndOwed`：非本地操作期间看到 `backendTurnRunning` 由真变假。中间隔着 `null`（读取失败）时保留失败前的值再比较，所以 STOP 后遇到 502 也不会漏掉半截回复。

规则：

- `localPending` 或读者不在底部时不同步，回到底部后立即补。`applyFreshWindow` 只保留最新一页，读旧消息时应用会让阅读位置跳走；排队消息都在尾部，此时本来就看不见。
- 同时最多一个请求；两次尝试间隔 ≥ `STAGING_REFRESH_MS`，避免两端短暂不一致时打成紧循环。
- 请求返回后若 `isOperationPending()` 或会话已切换，丢弃结果并保留欠账，避免正式回复与流式气泡重影。
- 失败 → `syncFailed = true`，提示行显示「消息记录同步失败，正在自动重试」，按间隔**自动**重试，成功后清除。不提供手动按钮，也不调用运行时 `retrySync`：后者属于本地轮次的状态机，与本 hook 无关。

`applyFreshWindow` 会使详情失效重读。这正好覆盖后端「放行已提交、回复尚未登记运行」之间的短窗口：看到队列归零后同步一次，随即重读到 `backend_turn_running = true`。

**入队成功（`200 staged`）**：`acceptStaged` 保持同步返回 `accepted`、清草稿、清 marker、调用 `onTurnStaged`，之后：

- 读者在底部：清掉助手占位，进入 `reconciling`（`outcome: 'staged'`，`waitForLatest: false`），走 `runReconcileStages`。乐观行保留到正式行到位，中间不闪空。
- 读者不在底部：直接 `releaseUi` 并使详情失效，由 `useTimelineSync` 在回到底部时补上。否则操作锁会一直占着，无法继续追加文字。
- `staged` 结局不调用 `onTurnReconciled`：没有轮次结束，不应触发骰子/便签的结算。

### 5.4 拒单与 STOP

`useChatRuntime.handleDispatchFailure` 在既有 `safe` 分支内增加：

| code | 表现 | 刷新 |
|---|---|---|
| `conversation_turn_in_progress`、`deferred_queue_flushing`、`runtime_recovery_required` | `runtimeNotice`：`未发送，内容已保留：<后端 error>`；不进错误横幅 | 详情失效重读 |
| `blocked_no_attachments`、`blocked_edit_unavailable` | 沿用错误横幅 | 详情失效重读 |
| 其他 4xx | 不变 | 不变 |

后台 STOP：`queries.ts:useStopBackendTurnMutation(conversationId)`，调用 `postChatStop(conversationId)`（不带 token）。

- mutation 只包住 POST。收到 200 或 404 后，停止请求即告终结，`isPending` 立刻结束，然后另行触发一次详情重读。
- 重读失败：进入 `unavailable`，由其提示行说明状态读取失败并提供「立即刷新」。不显示「停止失败」，不重发 STOP；§5.3 的轮询恢复后自动收敛。
- 200 且重读后仍在运行：保持 `running`，每 2s 观察到结束；是否再点一次由用户决定，代码从不自动重发。
- 404 且重读成功后仍在运行：提示「这一轮暂时无法中断，正在等待它结束」（`role="status"`，不是错误）。404 且已结束：无提示。
- 网络失败、5xx、`STOP_CONTRACT`：提示「停止请求失败：…（可重试）」，按钮恢复可点。

Composer 新增 prop `backgroundStop?: { pending: boolean; onStop: () => void } | null`，复用现有停止按钮外观；有本地运行时仍走 `onStop`。

### 5.5 失败定时

新组件 `features/chat/inlineTags/FailedTimerNotices.tsx`，置于门禁提示行上方，与发送状态无关。每条显示标题、`failedAt` 的本地时间、`failureCode` 原文和关闭按钮；不自动消失，不存本地「已读」。

**不做提前移除**：2s 轮询可能在 DELETE 途中返回旧列表，提前移除会造成闪回，断网时还要回滚。采用：

- 请求中：该行按钮禁用。
- 204：先 `cancelQueries` 详情（丢掉在途旧响应），从缓存移除该 id，再失效重读。
- 404：同样移除并重读，不报错。
- 其他错误：该行保留，行内显示「关闭失败，请重试」（`role="alert"`）。

### 5.6 语音复用普通附件（R3 并入，R4 / R5 补全；Alicia 2026-12-26 定）

语音在后端就是一个附件，不再保留独立的「语音发送恢复」状态机。录音先上传成输入区里的普通附件条目，再用同一个 `onSend` 发出。

**提交锁**（新文件 `features/chat/audio/useRecordingSubmitLock.ts`）：

```ts
export interface RecordingSubmitLock {
  pending: boolean;                   // 供渲染
  isPending: () => boolean;           // ref，同一 tick 可读
  acquire: () => number | null;       // 已占用返回 null；否则返回 token
  release: (token: number) => void;   // token 不匹配则无操作
}
```

- 由 `ConversationPage` 创建，**只有 `ChatComposer` 获取和释放**；页面只读，用来代替现有 `audioRecovery.isUploading()` 的全部用途（附件删除、模型/思考档位/缓存控制、HUD、`isExternalOperationPending`）。
- 在第一个 `await` 之前同步获取，`finally` 释放。切换会话或卸载时作废当前 token，旧会话的 `finally` 不会释放新会话的锁。
- 占用期间：发送按钮、`Shift+Enter`、正文、附件增删、录音、玩具全部冻结；编辑/重生成/分支由既有的 `isExternalOperationPending` 与页面锁挡住。
- **交接**：`executeTurn` 会因 `isExternalOperationPending` 拒绝发送，所以放行后须先 `release(token)`，紧接着**同步**调用 `onSend`，中间没有 `await`；`executeTurn` 在首个 `await` 前已占用运行时，不留空隙。`finally` 的再次释放为无操作。

**上传结果**（`useComposeAttachments.addFiles`）：

```ts
export type UploadBatchResult =
  | { kind: 'stale' }                 // 会话/epoch 已变，或已卸载
  | {
      kind: 'settled';
      succeeded: ComposeAttachmentEntry[];   // 仍归输入区所有，按输入顺序
      failed: { clientId: number; diagnostics: AttachmentDiagnostic[] }[];
    };
addFiles: (files: File[]) => Promise<UploadBatchResult>;
getSuccessfulEntries: () => ComposeAttachmentEntry[];   // 与 getSuccessfulIds 同规则的同步读取
```

- `succeeded` 不含：中途移除的 `clientId`、已 purge 的附件编号、契约无效的结果。移除与 purge 用同步 ref 判定，不依赖 `setEntries` 的更新函数何时执行。
- 结果先算好再写入 state，返回值与界面来自同一次计算。普通附件调用方忽略返回值，行为不变。
- POST 的附件编号与 stash 都取「`getSuccessfulEntries()` 去掉本批」+「本批 `succeeded`」：既有附件在前，语音在后。不读 `await` 之前闭包里的 `entries`。

**派发前确认**（`ConversationPage` → `ChatComposer` 新 prop）：

```ts
onConfirmRecordingDispatch: () => Promise<'open' | 'closed' | 'stale'>;
```

- 记录会话 id 与 `pageEpochRef`，再调用 `conversationQuery.refetch({ cancelRefetch: true })`。详情 Query 始终是唯一的观察者，不旁路读取，也不另存一份「确认失败」状态。
- `cancelRefetch` 会作废上传完成前发出的旧轮询，其结果不再写入缓存。若本次确认又被更新的重读取代，query-core 会让它等待那次更新的结果。
- 按以下顺序判定返回结果：
  1. 会话 id 或 epoch 已变，或 `data.id` 不是记录的会话 → `stale`，不使用该结果；
  2. `isError`（含 502 与 `CONTRACT`）→ `closed`。必须先于 `data` 判断，因为出错时 `data` 仍是旧值。错误已记在 Query 上，门禁自然进入 `unavailable`：提示可见，再点发送仍被锁住，轮询恢复后解锁；
  3. `resolveSendGate(data.inlineState).send === 'all'`，且运行时、缓存、思考档位均无进行中操作 → `open`，否则 `closed`。
- 这只是一次观察，不是原子保证；其后的竞争由后端 409 兜底，同样保留输入且不重复上传。
- 只有带新录音的发送走这一步；普通发送不变。

**结果对照**：

| 情况 | 输入区 | 后续 |
|---|---|---|
| 上传失败 | 移除本批失败条目并显示原因；录音与文字保留 | 再点发送会重新上传 |
| 上传成功 | 录音清除，语音成为附件条目 | 之后任何重发都不再上传 |
| 确认结果 `closed` | 文字与语音条目保留，不发 POST | 用户稍后再发 |
| 确认结果 `stale` / 切换会话 / 卸载 | 上传中止，不发 POST | — |
| 受理前的安全 4xx / 409 | 原样保留 | 用户再发 |
| 已受理，确定性失败，且正式历史中**证实没有**该用户消息 | 用上传后的 stash 恢复文字与条目 | 用户再发 |
| 正式历史中已有该用户消息 | 不恢复 | 气泡「重生成」 |
| 是否入库不明、中断、凭据失效、网络不明 | 不自动恢复 | 既有锁定、对齐与确认流程 |
| STOP | 不自动恢复 | 与普通附件发送完全相同 |

- 恢复判定 `shouldRestoreFailedTurn` 只删除 `!inFlight.isAudioTurn` 一项，其余条件不放宽。
- **重生成**：请求只带 `edit_message_id` 与当前模型设置，不带新附件；后端以该行的正文和 `attachment_ids` 为准。后面已有新消息时走既有截断确认，并受 `rewriteLocked` 管理。
- **两类模型的差别**（后端既有行为，本次不改）：Direct 会从该行重新装配附件；订阅 Runtime 接受重生成，但按既有规则只投影附件痕迹或「附件已省略」说明，**不重发原始语音**。
- 10 MiB 与空录音检查、音频目标门禁、藏品与录音不能同发的既有限制保留。

## 6. 文件清单

| 文件（`packages/app/src/`） | 动作 | 职责 |
|---|---|---|
| `features/chat/types.ts` | 改 | §5.1 类型 |
| `features/chat/api.ts` | 改 | 列表/详情分开归一化；`dismissFailedTimer(conversationId, timerId): Promise<void>` |
| `features/chat/queries.ts` | 改 | 详情轮询节奏；`useStopBackendTurnMutation`、`useDismissFailedTimerMutation` |
| `features/chat/inlineTags/sendGate.ts` | 新 | 矩阵纯函数 |
| `features/chat/useTimelineSync.ts` | 新 | 时间线收敛 |
| `features/chat/inlineTags/SendGateLine.tsx` | 新 | 提示行；从 `StagingArea.tsx` 移入倒计时 |
| `features/chat/inlineTags/FailedTimerNotices.tsx` | 新 | 失败定时提示 |
| `features/chat/inlineTags/StagingArea.tsx` | **删** | — |
| `features/chat/inlineTags/inlineTags.css`、`styles/shell.css` | 改 | 删旧样式；排队气泡虚线、失败提示样式 |
| `features/chat/MessageTimeline.tsx` | 改 | 说明行；`rewriteLocked` |
| `features/chat/ConversationPage.tsx` | 改 | 接线；`onConfirmRecordingDispatch`；净减少暂存逻辑 |
| `features/chat/ChatComposer.tsx` | 改 | `backgroundStop`、`rewriteLocked`；录音走附件条目；`textOnly` 注释更新 |
| `features/chat/attachments/useComposeAttachments.ts` | 改 | `addFiles` 返回 `UploadBatchResult`；`getSuccessfulEntries` |
| `features/chat/audio/useRecordingSubmitLock.ts` | 新 | 录音提交锁 |
| `features/chat/audio/audioRecoveryMachine.ts`、`audio/AudioRecoveryBar.tsx`、`runtime/attemptPersistence.ts` | **删** | — |
| `features/chat/runtime/types.ts`、`client.ts`、`useChatRuntime.ts` | 改 | `staged` 结局、`StagedAck`、拒单分类 |
| `test/fixtures/inline_tags_contract_v1.json`、`test/inlineStateFixture.ts` | 新 | 契约夹具；`inlineState(overrides)` 构造器 |
| `test/send_gate.test.ts`、`test/deferred_delivery.test.tsx`、`test/failed_timers.test.tsx` | 新 | 见各 Task |
| `test/voice_as_attachment.test.tsx` | 新 | §5.6 |
| `p1c_audio_recovery`、`p1c_runtime_attachment_integration`、`p1d_force_cache_composer`、`p1d_force_cache_runtime`、`v4_send_failure_recovery`、`collection_bring`、`home_and_session_ui`、`acceptance/wav_upload_drop` | 改/删 | 删除恢复状态机用例；仍成立的行为迁移到新路径 |
| `test/inline_tags_staged.test.tsx` | 改 | 说明行文案改为「暂存于 HH:MM」 |
| `test/inline_tags_cp4.test.tsx`、`inline_tags_cp2`、`inline_tags_timer_float`、`composer_toys_timer`、`runtime_client` | 改 | 换成 v1 形状；保留 composer 纯文本门禁用例 |
| `src/test` 与 `src/acceptance` 中返回会话详情的其余测试 | 改 | 仅补 `inlineState()` 夹具，不改断言；因轮询节奏必须改断言的逐个列入交付说明 |
| `ReactSheet.md`（仓根） | 改 | 移植后端版本中的 #176 段落 |

**删除清单**：`StagedMessages`、`StagedMessageView`、`normalizeStaged`、`stagingUnsettled`、`ConversationSummary.staged`、`ConversationPage` 的 `NO_STAGED` / `stagedMessages` / `shownStaged` 两个 effect、`.app-itag-staged-body`、`StagedAck.unblockAt` 的 `null` 分支、对应旧测试；`useAudioRecovery` 及其类型、`retryRecoveredTurn`、`onAttemptOutcome`、`AttemptPersistence`、`RuntimeAttemptOutcome`、`attemptKey`、`isAudioTurn`、`classifyAudioAttemptPage` / `classifyAudioAttemptPersistence`、`activeAttemptRef`、`emitAttemptOutcome`、`persistenceAfterNoWrite`、`predispatchPersistence`、`onRetryAudio` / `handleRetryAudio`、`retryBlockedReason`、`sendRecorded`、`.app-audio-recovery*` 样式。

**必须保留**：`audioUploadErrorMessage`（录音上传失败的提示）；`ChatTurnInput.dispatchSettings` 与 `staleReplayTarget`（普通发送也传入该值）；`inlineTags/staged.ts` 与 parser 的 `staged` 标签（历史消息正文仍内嵌它）；`noteStagedTurn` / `getStagedCounter`（决定入队时不播放骰子动画）。

## 7. 施工步骤

在分支 `issue176-c1-desktop` 上施工，全部 Task 完成并验收后才整体合入：Task 1 与 Task 3 之间入队消息不会自动刷新，中间提交不可单独上线。提交信息末尾均加 `refs XinyiS7/ExoCore#176`。

测试命令均在仓根执行：`pnpm --filter exo-app exec vitest run <文件名片段>`。

### Task 1：契约类型、归一化与门禁矩阵

**产出**：§5.1 与 §5.2 的全部类型和函数；后续 Task 只用这些名字。

- [ ] 建 `inline_tags_contract_v1.json`：逐字抄录契约 §3.2 示例、§4.2 的 1 个 `200` / 3 个 `409` / 2 个 `400`、§5 的 STOP 200/404、§6 的 404；顶部写 `"source"` 与 `"version": "v1 R2"`。
- [ ] 写失败测试 `send_gate.test.ts`：
  - 夹具 `inline_state` 的键集合恰为契约 7 键，归一化后逐字段相等；
  - 列表行没有 `inline_state` 正常归一化；详情没有则抛 `code: 'CONTRACT'`；
  - 详情的 7 个键逐个缺失、四个门禁字段类型错误、`pending_queue_count` 为 `-1` / `1.5`、两布尔同真、`failed_timers` 中一行缺 `failure_code`，均抛 `CONTRACT`；
  - `pins` / `timers` 中的坏行仍只丢弃该行；
  - **穷举** `running × recovery × block × (count 0/2)` 中合法的 12 种组合，逐一写明期望 `phase`、`send`、`rewrite`；`null` → `unavailable`；
  - `delivery_state` 三值与 `undefined` 正确，`'sent'` 抛 `CONTRACT`。
- [ ] 确认失败后实现；引入 `ConversationDetail` 并更新消费点；`refetchInterval` 按 §5.3 节奏表实现。
- [ ] 详情夹具改用 `inlineState(overrides)`；同一提交删除 `StagedMessages` 及其 effect、样式、旧用例，不留空渲染过渡。
- [ ] 跑 Task 1 直接受影响的聚焦测试、lint、typecheck；更广回归由 Acceptance 按最终 diff 选择；提交 `refactor(chat): read inline_state v1 and drop the staged bubble path`。

### Task 2：时间线徽标

- [ ] 写失败测试 `deferred_delivery.test.tsx`（渲染组）：
  - `queued` 行：一个 `article`，说明行为「等待发送」；
  - `admitted` 行：说明行为「暂存于 」+ `createdAt` 的本地 HH:MM；
  - `admitted` 且正文内嵌 `<staged at="16:58">`：只有「暂存于 16:58」一条说明，不重复；
  - `''`：无说明行；
  - `rewriteLocked` 时编辑/重生成禁用，分支与编辑 AI 正文仍可用。
- [ ] 实现：`bubbles` 仍由 `splitStagedSections` 决定；无内嵌标记时才按 `deliveryState` 给说明。
- [ ] 提交 `feat(chat): caption queued and admitted sends on the timeline`。

### Task 3：入队、拒单与收敛

- [ ] 更新 `runtime_client.test.ts`：`StagedAck` 为 `{ kind, messageId: number, unblockAt: string }`；`status: "staged"` 但缺 `message_id` 或 `unblock_at` → `code: 'CONTRACT'`、`ambiguousWrite: true`，不当作成功。
- [ ] 写失败测试 `deferred_delivery.test.tsx`（流程组，SSE 与 async 各跑一遍前三项）：
  - 入队：全程该文字恰好出现一次，草稿清空，无停止按钮，无 marker，无 `/status/` 请求；
  - 禁言期连续入队两条：两条都在，顺序与 `index_in_session` 一致；
  - 三个 409：草稿保留、无 `role="alert"`、详情被重读；
  - 入队后**首次**取窗口失败（运行时 `reconcile_failed`）：出现既有横幅按钮「重试同步历史」，点击后恢复；
  - 放行：详情 `count 2 → 0` 且窗口变为 `admitted` + AI 回复，每条恰好一个气泡，随后详情轮询降为 5s、不再取消息窗口；
  - 后台轮次结束：`running true → false` 后出现回复，不依赖 arrival；
  - `useTimelineSync` 首次失败：出现失败提示且**没有**重试按钮，2s 后自动成功并消失；
  - 读者不在底部：期间不取窗口，但详情轮询照常；回到底部后立即取一次；
  - 取窗口期间用户开始本地发送：旧结果不应用；
  - 恢复待处理下放行：`count → 0`、无回复、门禁变 `recovery_open`，发送可用，详情轮询降为 5s。
- [ ] 实现 `staged` 结局、拒单分类、`useTimelineSync`。
- [ ] 提交 `feat(chat): converge queued sends through the canonical window`。

### Task 3A：语音复用普通附件

- [ ] 写失败测试 `voice_as_attachment.test.tsx`：
  - 录音与已有附件一起发送：上传一次，附件编号既有在前、语音在后；强制缓存标记照常传递；
  - 上传期间连点发送并按 `Shift+Enter`：上传与 POST 各一次；正文与附件控件冻结；
  - 上传失败：无 POST，失败条目被移除，既有附件、录音与文字仍在，可再次发送；
  - 上传中途切换会话、A→B→A、卸载：无 POST；旧提交结束后不释放新会话的锁；
  - `addFiles` 结果：移除的条目、已 purge 的编号、归属异常的结果均不在 `succeeded`；
  - 派发前确认：详情变为 `running` / `blocked`（仅文字）/ 502 / 缺 `inline_state` 时均无 POST，文字与语音条目保留；恢复后再发不重新上传；
  - 其中 502 与缺 `inline_state` 两例另断言：`unavailable` 提示可见，再次点击发送和 `Shift+Enter` 仍无 POST；
  - 旧轮询在上传期间发出、确认完成后才返回（内容为旧的 `open`，确认结果为 `running`）：缓存与门禁仍为 `running`，无 POST；
  - 确认为 `open` 时 POST 真正发出（覆盖提交锁交接，防止自己挡住自己）；确认之后仍收到 409：输入保留，再发不重新上传；
  - 已受理的确定性失败且无用户行：恢复上传后的条目；已有用户行：不恢复；中断、网络不明、STOP：不自动恢复，走既有流程；
  - 重生成：Direct 与 Runtime 会话的请求都只带 `edit_message_id` 与当前模型设置，不带 `pending_attachments`。
- [ ] 实现 §5.6 并删除旧状态机及相关符号。
- [ ] 核对后端既有测试仍覆盖 Runtime 重生成的附件投影，只引用不修改；缺少覆盖则写入交接，由后端仓处理。
- [ ] 提交 `refactor(chat): send recordings as ordinary attachments`。

### Task 4：门禁接线与后台 STOP

- [ ] 写失败测试 `deferred_delivery.test.tsx`（门禁组），`unavailable` 与六级各一例，断言发送按钮、`Shift+Enter`、附件、编辑/重生成与提示行，另加：
  - `running` 且本地空闲：显示停止按钮，POST `/stop/` 不带 `message_id`；
  - STOP 404 后仍运行：无 `role="alert"`，有等待提示，详情被重读；404 后已结束：无提示、可发送；
  - STOP 500：有可重试提示，按钮恢复；
  - STOP 200 后详情 GET 返回 502：按钮不再处于请求中，无「停止请求失败」，显示状态读取失败；轮询恢复后收敛到可发送；全程 `/stop/` 只有一次 POST。404 分支同样断言；
  - 空闲页面，仅服务端 `running` 由假变真，无 arrival、无用户操作：5s 间隔内发送禁用并出现停止按钮；
  - 已加载的详情在后续读取中失败或缺 `inline_state`：提示可见、发送与快捷键锁定、草稿保留；恢复后自动解锁；
  - 本地 async 运行期间详情为 `running`：停止仍带 `?message_id=<token>`，不出现后台提示行；
  - `running` 时输入的文字保留，结束后可直接发送；
  - `recovery_open`：普通发送真正发出不带 `edit_message_id` 的 POST；编辑、重生成和已打开的编辑框均不能发出请求；分支与编辑 AI 正文可用。
- [ ] 实现 `SendGateLine`、`backgroundStop`、页面派生值；删除 `StagingArea.tsx`。
- [ ] 提交 `feat(chat): gate sending by the six inline_state phases`。

### Task 5：失败定时

- [ ] 写失败测试 `failed_timers.test.tsx`：多条按序显示标题/时间/原因码；204 只移除目标行；DELETE 途中返回的旧详情不会让该行闪回；404 移除且无错误；500 与断网时该行保留并可重试；`running` 状态下仍可关闭；重新挂载后未关闭的仍在。
- [ ] 实现 api、mutation、组件与样式。
- [ ] 提交 `feat(chat): show and dismiss failed timers`。

### Task 6：文档与收口

- [ ] `ReactSheet.md` 仅移植 #176 段落：`inline_state` 7 键、定时关闭端点、发送门禁表、配置缺省、STOP、§1.5.0a `delivery_state`。两份文件另有与 #176 无关的漂移，不在本次处理，交付时告知 Alicia。
- [ ] 跑全部 C1 聚焦测试、lint、typecheck、build；更广回归由 Acceptance 按最终 diff 选择；提交 `docs(api): sync the inline tags v1 contract`。

## 8. 真实故障核对

| 场景 | 结果 |
|---|---|
| 断网：发送 / 轮询 / STOP / 关闭定时 | 既有 `uncertain_write` 锁 / `unavailable` 锁定并自愈 / 可重试提示 / 行保留 |
| `run-exocore` 热重载 | 进程内运行丢失；遗留 `SENT` 轮次仍使 `running` 为真，STOP 得 404 并提示等待；短暂 502 时锁住发送并提示，2s 一次重读，恢复后自动解锁 |
| 休眠唤醒跨过解禁时刻 | 后台标签页暂停轮询，聚焦时重读详情；队列数不一致触发时间线同步 |
| 用户 STOP | 前台走既有路径；后台按 §5.4；已放行消息不回退 |
| 编辑/重生成/截断 | 只有优先级 6 允许；禁言到来前已打开的编辑框保留文字，但不能提交 |
| 本地轮次刚结束、后端尚未释放 | 详情可能短暂为 `running`，最多一个轮询周期后解锁；此时发送本来也会得到 409 |
| 页面空闲时其他来源启动后台轮次 | 5s 轮询发现，最迟 5s + 一次请求耗时；此间误发得到 409，内容保留 |
| STOP 已受理，随后详情读取失败 | 不报停止失败、不重发；轮询恢复后收敛 |

不适用：文件与数据库脑裂（前端无持久写入）、半截标签（Phase B）。

## 9. 验收门禁

| ID | 门禁 |
|---|---|
| C1-G01 | 任意时刻同一条入队消息在 DOM 中恰好一个气泡（SSE / async） |
| C1-G02 | `queued` / `admitted` / 历史内嵌标记三种说明行正确且不重复 |
| C1-G03 | 六级矩阵 12 种合法组合全覆盖；1/2/3 不可发送，5 仅纯文本，4 可普通发送但不可编辑/重生成，6 全部可用 |
| C1-G04 | 3 个 409 与 2 个 400 均保留输入并重读状态；409 不进错误横幅 |
| C1-G05 | 放行、后台回复完成、admit-only 三条路径均自动收敛；收敛后详情轮询降为 5s，消息窗口不再重取 |
| C1-G06 | `useTimelineSync` 失败可见、只自动重试、不调用运行时 `retrySync`；读旧消息时阅读位置不跳，回到底部立即补 |
| C1-G07 | 后台 STOP 200 / 404 / 失败三种结果符合 §5.4；本地 async STOP 仍带 token |
| C1-G08 | 失败定时持久显示；204 / 404 / 失败三种结果符合 §5.5 |
| C1-G09 | `rg -e StagedMessages -e StagedMessageView -e normalizeStaged -e stagingUnsettled -e app-itag-staged-body packages/app/src` 零命中 |
| C1-G10 | C1 聚焦测试、Acceptance 按实际 diff 选择的受影响回归、lint、typecheck、build 通过；diff 不含后端、V3 包与 Phase B 内容 |
| C1-G11 | 对已部署后端实测一次：禁言中入队两条 → 解禁 → 回复；后台回复中 STOP；关闭一条失败定时。使用测试会话，须 Alicia 在场或授权 |
| C1-G12 | 详情缺 `inline_state` 或关键字段残缺：可见契约错误且发送锁定；列表响应仍正常 |
| C1-G13 | 仅服务端发生的空闲 → 运行，在 5s 间隔 + 一次请求内禁用发送并出现 STOP，不依赖 arrival 或失败的发送 |
| C1-G14 | STOP 得到 200 / 404 后详情读取失败：不重发 STOP、不报停止失败，观察恢复后收敛 |
| C1-G15 | 语音按普通附件发送，结果逐行符合 §5.6 对照表：一次提交至多一次上传和一次 POST；上传成功后不重复上传；只有「确定性失败且证实未入库」才自动恢复；已入库用「重生成」 |
| C1-G16 | 语音派发前经详情 Query 重读，会话未变且门禁为 `all` 才发 POST；读取失败或残缺时进入 `unavailable` 并保持锁定；门禁关闭时零 POST 且内容保留；迟到的旧轮询不能覆盖确认结果 |
| C1-G17 | 旧接缝清零：`rg -i -e 'audio-?recovery' -e retryRecoveredTurn -e attemptPersistence -e classifyAudioAttempt -e RuntimeAttemptOutcome -e attemptKey -e activeAttemptRef -e emitAttemptOutcome -e persistenceAfterNoWrite -e predispatchPersistence -e isAudioTurn -e onAttemptOutcome -e RetryAudio -e retryBlockedReason -e sendRecorded packages/app/src` 零命中 |

## 10. 审阅裁定（Solaire，2026-12-26：R1 REVISE → R2 PASS；R3 / R4 REVISE → R5 PASS；A1 校准验收测试责任）

| 项 | 裁定 | 落点 |
|---|---|---|
| 详情缺席 `inline_state` 视为可发送 | 驳回，改为锁定 | §5.1、§5.2、G12（AR-C1-01） |
| 不在底部时推迟时间线同步 | 接受 | §5.3 |
| 关闭失败定时等 204 / 404 后移除 | 接受 | §5.5 |
| 恢复入口只放行普通发送 | 采纳 | §5.2、G03（AR-C1-02） |
| 空闲页面发现后台轮次 | 采纳，5s 可见页轮询 | §5.3、G13（AR-C1-03） |
| STOP 与其后的观察分开 | 采纳 | §4、§5.4、G14（AR-C1-04） |
| 时间线同步的重试归属 | 只自动重试 | §4、§5.3、G06（AR-C1-05） |

---

起草：Claude（claude-opus-5-6）— 2026-12-26
