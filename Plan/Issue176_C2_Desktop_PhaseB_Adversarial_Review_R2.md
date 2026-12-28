# Adversarial Review Report — Issue #176 Desktop C2 Plan R2

- **Mode:** `plan`
- **Tier:** `Full`（命中：外部网络副作用、重试/恢复、计时器、Query 投影与失效机制）
- **Target Baseline:** `Plan/Issue176_C2_Desktop_PhaseB_Integration_Plan.md` — `DRAFT R2`；Desktop `main@bf4b2af54702671a31b360267bc6e62791420bd8`
- **Reviewer / Lens:** Solaire（gpt-5.6-sol，Single：状态闭环 + 基建契合）— 2026-12-28
- **Verdict:** `REVISE`

## 1. 总评

R2 主体方向成立，不需要推倒重写。以下设计经源码核对可保留：

1. 未闭合持久 `<speak>` 在 `projectInlineTags()` 统一降为 text，使渲染、`hasVisibleBody()` 与 `shownSpeakIndexes()` 共用同一投影事实源；
2. speak 成功态复用 `AudioPlayerBubble`，媒体排除继续复用 `shownSpeakIndexes`，未另造播放器；
3. 助手编辑和 speak retry 复用 `queryKeys.messages(conversationId)`，没有另建消息 store；
4. parser 保留任意 `roll_result.by` 的词法接受能力，再在消费边界归一化，能够避免未知历史值导致后续 `tag_index` 漂移；
5. 网络异常后不维持第二层永久 `reconciling` 锁，重复请求由后端 `retrying` owner 门禁裁决，符合个人单用户项目的实际风险等级；
6. `500 artifact_publish_failed + inline_speak:null` 确为后端真实 fallback，Desktop 防御该响应有现实依据。

当前阻塞冻结的是 7 个可在原架构内修补的问题：React 可观察状态缺失、跨会话 refetch 归属、渲染矩阵漏态、65s 与隐藏后端配置的错误绑定、稳定 components 的动态闭包未交代、冻结 wire 文档与真实 500 响应漂移、以及未获需求授权的辅助提示被提升为验收 MUST。

## 2. 意图契约核验

- **预期可见结果：** `[Explicit]` speak 成功、失败、retrying、unrendered、持久未闭合揭罩均有唯一原位结果；Pin/Roll 使用 `human/ai` 并兼容旧值。R2 对齐。
- **绝对禁止项：** `[Explicit/Derived]` 不永久转圈、不重复音频、不裸露机器码、不因 Query 更新重挂播放器/折叠 spoiler、不改标准 `Message.role`。R2 方向对齐，但 65s stale UI 缺少 React render 提交点，尚不能保证兑现。
- **受控失败表现：** `[Explicit]` 持久失败按冻结中文映射展示；`retryable=false` 无按钮。`[Derived]` transport error 可立即释放本地按钮，由后端 owner 防重复外部 TTS。成立。
- **重启后真值：** `[Explicit/Derived]` 仅依赖 messages Query 的 canonical 投影；服务端 retrying 由启动恢复或后续 retry takeover 收敛。成立。
- **语义等价基准：** 复用 `AudioPlayerBubble`、messages Query、既有 parser/tag_index 与 presentation 投影。成立。
- **待用户裁决：** 无。辅助提示不是必须提出产品选择，可直接从冻结门禁中撤下，避免 C2 扩范围。

## 3. 造轮子举证核验

| 新增结构 | 最接近既有接缝 | 结论 |
|---|---|---|
| `useInlineSpeakController` | `queries.ts:useEditAssistantMessageMutation`、`useTimelineSync` | 新增理由成立：前者无 per-tag owner/轮询，后者只重建最新窗口，不能安全刷新任意历史页 |
| `InlineTagRenderContext` + stable slot | `MessageContent.tsx:components useMemo` | 防止 `tags/inlineVoices` 更新制造新 `div/span` renderer 类型而重挂子树，理由成立；但动态 `a()` 等 renderer 的读取方式尚未闭环，见 AR-05 |
| 65s 客户端观察时钟 | 后端 `speak_retry.py:SPEAK_RETRY_STALE_SECONDS` | “给用户恢复出口”的需求成立；将 65s 声称为与后端配置稳定对齐不成立，见 AR-04 |

## 4. 状态闭环核验

| 结构与归属 | 已成立部分 | 缺口 |
|---|---|---|
| canonical `MessageView.inlineSpeaks/presentations` | 后端 serializer → messages Query 单一事实源成立 | `rendered` attempt 但 presentation 被归一化丢弃时无渲染终态（AR-03） |
| `pendingKeys` | per conversation/message/tag key 与 `finally` 释放成立 | Plan 只写 `pendingKeysRef/Set`，未规定通知 React render 的 snapshot/reducer；按钮可能不进入 pending 或不解锁（AR-01） |
| `transientErrors` | 纯内存行内反馈合理 | 同样未规定 React state 提交点；canonical 进入 failed/unrendered 或标签消失后的清理条件不完整（AR-01） |
| `retryingSinceRef` | 单一会话定时器、隐藏暂停、空闲 refetch 方向成立 | Map/ref 的时间流逝不会自行 render；65s 按钮可能永不出现（AR-01）；阈值与后端配置绑定错误（AR-04） |
| 请求结束后的 canonical refetch | 当前会话 polling 可用 observer `pagesQuery.refetch()` | A 会话请求完成时若已导航 B，旧闭包中的 observer refetch 可能读取 B；请求结果必须使用 targetConvId 定位 Query（AR-02） |

## 5. 真实故障扫雷

| # | 场景 | 判定 | 证据与缺口 |
|---|---|---|---|
| 1 | 断网 / 429 / 503 / 超时 | 部分闭环 | `finally` 解锁方向合理；但没有 React snapshot 时 UI 不一定反映 Set/ref 变化（AR-01） |
| 2 | 页面刷新 / 后端热重载 | 部分闭环 | 后端 `reconcile_retrying_voice_attempts()` 已接启动；前端 stale 出口缺 render tick（AR-01） |
| 3 | 设备休眠 | 部分闭环 | visibilitychange 设计成立；恢复后 65s 计算需显式发布 render snapshot |
| 4 | STOP | N/A 成立 | speak retry 不占 LLM generation slot；半截 speak 由持久揭罩处理 |
| 5 | 编辑 / 重生成 / 截断 | 部分闭环 | PATCH 整行替换与 409 refetch 正确；导航后 target query refetch 尚未定位（AR-02） |
| 6 | 前置拒单 | 部分闭环 | 404/422 解锁合理；过期卡消解仍依赖正确 target query refetch（AR-02） |
| 7 | 外部 TTS 与 DB/文件脑裂 | 闭环但契约漂移 | 后端真实存在 `inline_speak:null` fallback；冻结契约未声明（AR-06） |
| 8 | 运行中对象删改 | 基本闭环 | 409/404 可读失败 + refetch；仍受 AR-02 影响 |
| 9 | Direct / Runtime | 闭环 | 均消费同一 MessageSerializer，无 platform 分支 |
| 10 | 半截标签 / 半成品音频 | 闭环 | `projectInlineTags` 单一投影方向正确；ready presentation 才播放 |

## 6. 缺陷与修订要求

### AR-01 — `REVISE` / verified：ref-only controller 状态没有 React 可见提交点

- **位置：** Plan §§4、5.3（行 69–71、159–173）
- **真实触发路径：** 用户点击重试 → `pendingKeysRef.add()`；或页面持续读到 retrying → `Date.now() - firstSeen` 越过 65s。
- **源码事实：** 当前 `MessageContent` 渲染输入来自 props/Query；修改 `useRef(Set/Map)` 不触发 React render。TanStack Query 对相同数据可结构共享，也不能充当可靠的 65s 时钟 tick。
- **后果：** 卡片可能不显示 pending、`finally` 后不解锁，或永远不出现 staleRetrying 按钮；直接违反 R2 的“零前端死锁”。
- **闭环要求：** Plan 明确 controller 的双层实现：
  1. ref 负责同 tick 防重入；
  2. reducer/state snapshot 负责发布 `pendingKeys`、`transientErrors`、`staleRetryingKeys` 给 UI。
  每次 add/remove/error/清理与越过 65s 都必须 bump snapshot；会话切换/卸载清理 timer 与可见 snapshot。补 fake-timer 测试证明 64,999ms 禁用、65,000ms 可点击且无需依赖 Query 数据引用变化。

### AR-02 — `REVISE` / verified：请求结果的 refetch 未绑定原会话

- **位置：** Plan §5.3 行 157、163–167；Candidate `C2-G05`
- **真实触发路径：** 在会话 A 点击重试 → 请求未返回时导航会话 B → A 请求返回 `409 content_changed`、404、422 或 transport error。
- **缺陷本质：** Plan 虽捕获 `targetConvId` 用于 cache patch，却调用无参数的 observer `refetchMessages()`。同一个 `ConversationPage` 路由实例更新后，observer 已可能指向 B；结果是错误刷新 B，而 A 的 stale 卡片没有被同步。
- **闭环要求：** 分开两种刷新所有权：
  - 当前会话 polling 可调用当前 observer `pagesQuery.refetch()`；
  - 某次 POST 的结果必须调用 target-aware helper，例如 `refetchMessagePages(queryClient, targetConvId)` / exact query refetch，绝不能借当前 route observer 猜目标。
  测试 A 发起 → B settle → 回 A，断言只刷新/更新 A，B 不被无故 refetch。

### AR-03 — `REVISE` / verified：渲染矩阵遗漏 `rendered` attempt 无合法 presentation

- **位置：** Plan §5.2 行 118–128；§5.1 normalization
- **真实触发路径：** 后端返回合法 `inline_speaks[{status:"rendered"}]`，但对应 presentation 因 malformed media/wire 漂移被 `normalizePresentations()` 逐项丢弃。
- **源码事实：** `presentations/projection.ts:normalizePresentations` 对 malformed 项 fail-closed 丢弃；Plan 的矩阵既不满足 `voice`，也不满足 failed/retrying/unrendered/`!attempt`。
- **后果：** 纯 speak 消息可留下空插槽或无明确状态。
- **闭环要求：** 增加最终 fail-closed 分支：任何闭合持久 speak 在无合法 voice 且未命中可操作状态时显示静态「语音不可用」。同时把 normalization 配对写完整：`unrendered.retryable` 必须为 `true`，`rendered/retrying.retryable` 必须为 `false`。补 rendered-without-presentation 测试。

### AR-04 — `REVISE` / verified：65s 被错误描述为后端稳定配置

- **位置：** Plan 行 22、71、125、169–173、265；Candidate `C2-G07`
- **源码事实：** `inline_tags/speak_retry.py:45` 为 `settings.VOICE_MESSAGE_SYNC_TIMEOUT_SECONDS + 15`；`ExoCore/settings.py:145–167` 允许环境覆盖，默认才是 `45 + 15 = 60s`。该阈值没有暴露在 wire 中。
- **真实触发路径：** 本机调整 TTS timeout 后，Desktop 仍固定 65s。
- **后果：** 65s 点击不一定已经具备 takeover 资格，可能得到 `409 speak_retry_in_progress`；Plan 与门禁当前却承诺“直接触发超时夺权”。
- **闭环要求：** 保留 65s 作为**前端有界等待 UX 常量**可以接受，但不得声称与后端隐藏配置稳定对齐或保证一次点击夺权。明确：若点击仍得 `409 in_progress`，按钮立即恢复为可控提示并继续 canonical refresh；不得再锁 65s。Candidate Gate 改为“提供恢复入口且 409 后仍可恢复”，不验证隐藏后端秒数。

### AR-05 — `REVISE` / verified：stable components 方案未闭环动态 Markdown renderer

- **位置：** Plan 行 54、113–115
- **源码事实：** 当前 `MessageContent.tsx:374–503` 的 components 不只有 `div/span`；`a()` 还读取 `conversationId`、`messageId`、`localFilePending`、`lifeupScope`，`pre()` 读取 `streaming`。若 components 仅依赖 `[streaming]`，但 `a()` 继续闭包读取旧 props，会产生 stale target/pending/scope。
- **另一个事实：** Context 更新会令所有消费该 Context 的 slot rerender，不是“仅对应 slot rerender”；需要保证的是实例不卸载，而非只有一个组件执行 render。
- **闭环要求：** Plan 明确动态 renderer 的结构：`div/span/a` 使用模块级稳定组件并从 Context 读取最新值，或提供等价无 stale closure 的实现；`pre` 可继续随 streaming 更新。把断言改为“slot 实例身份稳定、播放器/spoiler DOM 不卸载”，不要承诺只有目标 slot rerender。

### AR-06 — `REVISE` / verified：真实 500 fallback 与冻结 wire contract 冲突

- **位置：** Plan 行 68、138、238、270、285；冻结契约 §10.1
- **源码事实：** `inline_tags/speak_retry.py:_settle_publish_failure` 在 DB settle 失败或 claim 已失去所有权时真实返回 `500 {status:"failed", code:"artifact_publish_failed", inline_speak:null}`；冻结契约表只声明 500 返回 `<InlineSpeakAttempt>`。
- **判定：** R2 防御 null 是正确的，但不能让 Desktop Plan 静默成为修补冻结跨仓契约的旁路事实源。
- **闭环要求：** 在 C2 冻结前为 v2 contract 增加明确 erratum/addendum，允许该极端 500 fallback 为 null，并注明 Desktop 必须 refetch canonical truth；或者修正后端使其满足原 contract。鉴于 Phase B 已验收，建议采用最小 contract erratum。

### AR-07 — `REVISE` / verified：辅助提示被无依据提升为验收 MUST

- **位置：** Plan 行 21、90–97、126、224、230；Candidate `C2-G04`
- **真实触发路径：** `invalid_request` 或 `unauthorized` 可能源于服务配置/协议，而不一定能靠编辑消息解决；用户会看到确定性的“编辑消息/检查密钥”指导。
- **缺陷本质：** 冻结契约只规定主文案映射，未规定四条辅助提示；R2 将 Alaric 的 UX 推断提升为必须验收的新产品语义。部分提示并非由错误码唯一推出。
- **闭环要求：** 从 Candidate Gate 和 MUST 范围移除这四条专用 hint。可以保留一个不误导的通用辅助区展示 transport/refetch 状态；若未来确需配置引导，另以真实设置入口为依据设计。

## 7. 非阻塞事实备注与范围外

- **P2：** Plan 标题状态写“待验收规格准备”、末尾写“重写定稿”，与当前仍待 adversarial review 的 DRAFT 状态不一致；R3 统一为 `DRAFT R3 — 待复审`。
- **P2：** 当前 QueryClient 全局 `refetchOnWindowFocus:false`（`app/AppProviders.tsx`），因此 R2 显式 `visibilitychange` 恢复读取是必要设计，不应删掉。
- **Out of Scope：** 不审后端 Phase B 业务实现是否应改动；本轮只要求 wire contract 对真实 fallback 留痕。
- **Out of Scope：** 不要求 Desktop C2 实现 spoiler 通知预览。

## 8. 修订后候选门禁增补

- `CG-R2-01`：Given speak POST pending 或 65s 时钟越界，When controller 仅发生 ref/Map 变化，Then reducer/state snapshot 必须立即驱动卡片进入 pending、解锁或 stale 可恢复态，不依赖 Query 返回新引用。
- `CG-R2-02`：Given A 会话发起重试后导航 B，When A 请求以 404/409/422/transport outcome settle，Then 仅 A 的 messages Query 被 refetch/patch，B 不被错误刷新；返回 A 可见 canonical 结果。
- `CG-R2-03`：Given `inline_speak.status=rendered` 但 presentation 被 normalization 丢弃，Then 原位显示静态「语音不可用」，不出现空卡或永久 spinner。
- `CG-R2-04`：Given 前端 65s 恢复按钮点击后后端仍返回 `speak_retry_in_progress`，Then UI 立即显示可读状态并保持可恢复，不宣称已完成 takeover，不自动补发 TTS。
- `CG-R2-05`：Given同消息其他 speak/query 状态变化，Then播放器与 spoiler DOM 实例不卸载；同时 local-file/LifeUp anchor 使用最新 conversation/message/scope，不读取旧闭包。
- `CG-R2-06`：Given publish failure fallback 返回 `inline_speak:null`，Then Desktop 不伪造 attempt/player，显示安全失败并 target-aware refetch；跨仓 contract 已明确允许该 fallback。

## 9. 复审入口

Alaric 只需在原 Plan 上完成以下 7 项，不需要再次重写整体结构：

1. 给 controller 增加明确的 React snapshot/reducer 提交机制；
2. 区分 current observer polling 与 targetConvId refetch；
3. 补 rendered-without-presentation fail-closed 分支及完整 retryable 配对；
4. 将 65s 改为前端 UX 上限，不再假称绑定后端隐藏配置；
5. 闭环 stable Markdown renderer 的 Context 读取，修正“仅一个 slot rerender”表述；
6. 处理 `inline_speak:null` 的冻结 contract erratum；
7. 从验收 MUST 移除四条推断式 action hint。

上述修订完成后可进行一次聚焦复审；无需重新调查整体架构。
