# Issue #176 C2 — Desktop Phase B 接入施工方案

> **施工方式**：逐 Task 执行，步骤用 `- [ ]` 跟踪；每个 Task 先声明聚焦验证目标并编写失败测试，再实现，再提交。

- **Issue**：`XinyiS7/ExoCore#176`（沿用单一 Issue，不另开）
- **状态**：`FROZEN / PASS — R3（Solaire 聚焦复审 PASS；Alicia 已授权施工）`
- **Spec**：`../wt-issue176b/Plan/spec/InlineTags_CrossRepo_Contract.md`（`FROZEN / PASS — v2 R2`，下称「契约」，只读；前置 1 行 Erratum 见 §1.3）
- **最高需求源**：`../ExoCore/Plan/需求文档/REQ_20261113_Inline_Action_Tags_and_Ephemera_Spec.md`
- **代码基线**：Desktop `main@bf4b2af54702671a31b360267bc6e62791420bd8`；后端对照 `../wt-issue176b`（Phase B）
- **范围**：仅 `packages/app`（V4）、本仓 `ReactSheet.md` 与 C2 测试；V3 包、后端仓、数据库迁移与真实库均不动
- **部署边界**：C2 验收通过后保持 `DEPLOY-PENDING`；须在 Alicia 授权的同窗停服窗口与后端 Phase B、`memory.0087`、`inline_tags.0008` 同步上线，不得单独暴露给旧后端 Phase A

---

## 1. 目标与边界

### 1.1 用户可见目标

1. **流式与未闭合 `<speak>`**：流式未闭合 `<speak>` 立即遮蔽标签内正文并显示「正在说话…」；流式已闭合待整轮落定时显示「正在合成语音…」；已持久化消息中的未闭合 `<speak>` 撤销占位与遮蔽，按普通 Markdown 展示标签头后已收到的正文，纯空白正文不占可见高度、不残留空消息气泡。
2. **闭合 `<speak>` 状态唯一投影**：按 `presentations[]` 与 `inline_speaks[]` 原位唯一显示音频播放器（`AudioPlayerBubble`）、失败卡片、合成中禁用卡片、按需合成卡片（「语音尚未生成 · 点击合成」）或静态「语音不可用」芯片；原位已展示的语音不重复出现在消息底部媒体排，普通 `send_voice_msg` 语音继续留在底部。
3. **清晰可读且可留存开单的报错**：失败主文案严格对齐契约 §12.1 中文映射，不以机器码作为主文案；在持久失败卡片上于主文案下方常驻一行弱化的客观诊断码（如 `code: artifact_publish_failed`），不依赖桌面悬停、刷新不消失，便于在桌面与触屏设备上直接记录开单，且不输出猜测性修法指导 `[Alicia + gpt-5.6-sol / Solaire]`；过期卡片命中 `404` / 前置 `422` 时按目标会话失效/刷新消息查询以消除死卡。
4. **无前端死锁与有界等待恢复出口**：断网或请求异常在 `finally` 立即释放按钮，不留本地永久锁定态；服务端残留 `retrying` 时按 2s 有界轮询（前端 UX 等待上限 `SPEAK_RETRY_STALE_UI_MS = 65_000ms`，不绑定后端可配置超时环境变量），越界后停止自动轮询并开放「重新合成」恢复按钮；若点击仍返回 `409 speak_retry_in_progress`，立即解锁按钮、展示行内状态并继续刷新，不再重新锁死 65s `[gpt-5.6-sol / Solaire]`。
5. **`human` / `ai` 书同文与过渡读兼容**：便签与骰子在 Inline Tags 域统一使用 `human` / `ai`，并在 Phase D 数据清洗前只读兼容历史 `user` / `assistant`；标准 `Message.role` 保持 `user` / `assistant` 不变。

### 1.2 本次不做

- 不修改后端 Phase B 代码、数据库迁移或后端仓内文档（跨仓契约 Erratum 由后端侧协调补齐）。
- 不修改 V3 包（`chat-core`、`chronicle`、`council`）。
- 不实现 Phase D 历史数据物理改写，也不提前移除 `user` / `assistant` 过渡读兼容。
- 不新增第二份消息缓存 store、独立音频播放器、WebSocket/SSE 事件或前端正文指纹比对算法。
- 不新增本地二阶段 `reconciling` 锁死状态、`epoch` 会话结果丢弃机制、推断式错误修法指导或平行于 `ConversationPage` 既有同步条的第二套页面级顶部报错横幅 `[Gemini Carbon / Alaric]`。
- 不将 inline `<speak>` 失败混入底部 `VoiceToolErrors`（两类错误按 `inline_tag_index` 严格隔离）。

### 1.3 跨仓契约前置协调项（AR-06）

- 后端 Phase B `inline_tags/speak_retry.py:_settle_publish_failure` 在二次写库失败或 claim 失主时真实返回 `500 {"status": "failed", "code": "artifact_publish_failed", "error": "...", "inline_speak": null}`，而冻结契约 §10.1 仅标注 `"inline_speak": <InlineSpeakAttempt>`。
- Desktop C2 在代码层防御 `inline_speak: null`（不伪造 attempt 或播放器，显示保存失败反馈并按目标会话刷新真值）；冻结前同步协调后端侧在 `InlineTags_CrossRepo_Contract.md` §10.1 补录 1 行 Erratum 允许该极端 500 fallback 为 `null`，保持契约与实现一致 `[gpt-5.6-sol / Solaire]`。

---

## 2. 意图契约（Intent Contract）

| 项 | 契约断言 | 来源 |
|---|---|---|
| **预期可见结果** | `<speak>` 按流式/持久、闭合/未闭合及 `presentations[]` + `inline_speaks[]` 四态原位唯一渲染；点击重试或按需合成成功后原位变为 `AudioPlayerBubble`；Pin 与 Roll 识别 `human` / `ai` 并兼容历史 `user` / `assistant` | `Explicit`：REQ §§0, 3.1, 3.5, 3.6；契约 §§9–12 |
| **绝对禁止项** | ① 未闭合正文被永久遮蔽或空未闭合标签留下空白气泡；② 同一语音在原位与底部重复出现；③ 裸露机器码作主文案或 `retryable=false` 仍渲染重试按钮；④ 同消息重试/轮询刷新导致正在播放的 `AudioPlayerBubble` 卸载或已展开 `<spoiler>` 折叠，或 `a()` 读取旧闭包；⑤ 断网或服务端悬挂 `retrying` 在前端留下无法点击恢复的永久死锁；⑥ 跨会话请求返回错误刷新其他会话 | `Explicit`：契约 §§9–12、Alicia 防死锁与报错留痕约束；`Derived`：`CP1-F04`、`CP5-F02`、Solaire R2 审阅 |
| **受控失败表现** | 持久失败主文案严格按契约 §12.1 中文映射，下方常驻弱化客观诊断码（不猜修法）；网络失败或异常响应在 `finally` 立即提交解锁并显示行内中文提示；`404` / 前置 `422` / `409` 显示可读提示并按 `targetConversationId` 触发 canonical 失效/刷新；服务端 `retrying` 满 65s 停止轮询并开放恢复按钮，若点击得 `409 speak_retry_in_progress` 立即恢复可点态不重锁 65s | `Explicit`：契约 §§10, 12.1；`Derived`：后端 `speak_retry.py` 实态与 Solaire R2 审阅 |
| **重启后真值** | 页面刷新或设备休眠唤醒后，完全由 `queryKeys.messages(conversationId)` 的 `content`、`presentations[]`、`inline_speaks[]` 重建界面；不依赖任何本地持久化或残留内存锁 | `Explicit/Derived`：契约 §§9.2, 12.1 |
| **语义等价基准** | 播放器复用 `AudioPlayerBubble`；底部媒体排除复用 `timelineVisibility.ts:shownSpeakIndexes`；标签词法解析与 `tag_index` 计数与后端 `inline_tags/parser.py` 保持一致 | 契约 §§11.1, 11.3, 12.2 |

---

## 3. 既有接缝排查（防平行造轮子自证）

| 能力需求 | 既有接缝（`packages/app/src/` 下） | 复用结论与源码依据 |
|---|---|---|
| `<speak>` / `<roll_result>` 词法解析与 `tag_index` | `features/chat/inlineTags/parse.ts:parseInlineTags`、`parseHead` | **保持与后端 `parser.py` 同构复用**；不在 `parseHead` 中收窄 `roll_result.by` 词法集合，避免非四值 `by` 导致后续标签 `tag_index` 与后端错位 `[Gemini Carbon / Alaric]` |
| 未闭合 `<speak>` 持久揭罩与空行可见性 | `features/chat/inlineTags/placeholders.ts:projectInlineTags`、`hasVisibleBody`、`shownSpeakIndexes` | **直接扩展 `projectInlineTags`**：在 `!streaming` 下将未闭合 `speak` 还原为 `text` 段，使 `hasVisibleBody`、`withTagPlaceholders` 与 `shownSpeakIndexes` 遵守单一投影不变量 `CP1-F04`；`timelineVisibility.ts` 无需修改 |
| 行内标签组件树稳定性（防重挂且无旧闭包） | `features/chat/MessageContent.tsx:MessageContent`（L338 `components` `useMemo`，内含 `pre`/`div`/`figure`/`span`/`a`） | **将全部动态 renderer 移至模块级稳定组件并读取 `MessageRenderContext`**：`components` 成为模块级常量，`div`/`span` 与 `a`/`pre` 均从 Context 读取最新 `conversationId`、`messageId`、`localFilePending`、`streaming`、`lifeupScope` 与标签投影，无旧闭包且组件类型恒定，保证播放器与剧透实例不卸载 `[gpt-5.6-sol / Solaire]` |
| 标签原位视图与播放器 | `features/chat/inlineTags/InlineTagViews.tsx:InlineTagView`、`SpeakCard`；`audio/AudioPlayerBubble.tsx:AudioPlayerBubble` | **原地扩展 `SpeakCard`** 状态矩阵（含 rendered 无合法 presentation 的 fail-closed 兜底）；成功态直接渲染 `AudioPlayerBubble` |
| Message / Pin wire 归一化与错误读取 | `features/chat/api.ts:normalizeMessageRow`、`normalizePins`、`toAppApiError` | **原地扩展**：`normalizeMessageRow` 增加 `inlineSpeaks`；`toAppApiError`（L81–96）不自动提取 `body.code`，retry 调用须显式解析 `err.body` |
| 跨页消息缓存精确替换与按会话失效 | `features/chat/queries.ts:useEditAssistantMessageMutation`（L363–379）、`useMessagePagesQuery`（L138–160） | **抽出共享 helper `patchMessageAcrossPages` 与 `invalidateMessagePages`**：供助手编辑 `PATCH` 与 `<speak>` retry 共用；当前会话 `retrying` 轮询调用当前 observer `pagesQuery.refetch()` 以保留已加载历史页，POST 结束对账按 `targetConversationId` 调用 `invalidateMessagePages` |
| 单段 `<speak>` 请求防重入与 `retrying` 观察 | 无现成按 `messageId:tagIndex` 粒度的同步 POST + 有界轮询接缝 | **新增轻量 `useInlineSpeakController`**：ref 负责同 tick 防重入，React state snapshot 负责 UI 更新，维护 `pendingKeys`、`transientErrors`、`staleRetryingKeys` 与 65s 有界观察计时（`useEditAssistantMessageMutation` 仅管整行编辑，`useTimelineSync` 会用 `applyFreshWindow` 折叠历史分页） |

---

## 4. 状态归属与闭环表

本次**不新增任何前端持久化状态**。持久事实唯一归属后端 `Message`、`VoiceMessageAttempt`、`AssistantArtifact` 与 `MessageAttachment`。

| 状态结构与归属模块 | 单一事实源与兄弟入口门禁 | 提交点（主事实落定处） | 提交前失败处理 | 提交后失败处理 | 唤醒/重试归属 | 清理归属（取消/删除/失败/重启） | 终态集合与收敛方式 |
|---|---|---|---|---|---|---|---|
| `MessageView.inlineSpeaks` + `presentations`（`queries.ts` `queryKeys.messages(id)`） | 后端 `MessageSerializer` 单一事实源；历史分页读取、助手消息 `PATCH`、`<speak>` retry 均写同一 Query 缓存 | 后端响应经 `normalizeMessageRow` 或 `patchMessageAcrossPages` 写入 Query | 请求失败保留既有缓存，不伪造空音频 | malformed 单项在归一化层丢弃；`rendered` 但无合法 voice `presentation` 按 fail-closed 渲染静态「语音不可用」；`500` 且 `inline_speak: null` 按 `body.code` 展示失败反馈并按目标会话失效/刷新 | 用户点击重试、编辑保存或 Query 刷新 | TanStack Query 缓存生命周期 | `rendered` / `failed` / `unrendered` / 静态不可用；`retrying` 由下行观察器收敛 |
| `pendingKeys`（`useInlineSpeakController`：`pendingKeysRef` 同步防重入 + React state snapshot 驱动 UI） | 仅标记当前标签页尚未 settle 的同步 HTTP `POST .../retry/`；同复合键 `"${convId}:${msgId}:${tagIdx}"` 在飞时同步拒重入并提交 React state 禁用该卡 `[gpt-5.6-sol / Solaire]` | HTTP `POST` 派发前同步置位并提交 state；settle 后于 `finally` 移除并提交 state | 同步异常或网络断连在 `finally` 立即移除该键并更新 state，不进入二次锁定态 | 响应按捕获的 `targetConvId` 精确 patch 或 `invalidateMessagePages(queryClient, targetConvId)`，不污染其他会话，随后 `finally` 移除并提交 state | 仅由用户显式点击发起，不自动重发 TTS `POST` | Promise `finally` 无条件移除并更新 state；组件卸载清理本地订阅与定时器 | 空集合（全部请求 settle 后归零；刷新页面后天然为空） |
| `transientErrors`（`useInlineSpeakController` React state `Record<key, string>`） | 承载未改写后端 `inline_speaks` 的瞬时行内反馈（断网、`404`、前置 `422`、`409`、`500` 空 `inline_speak`、轮询读取异常） | 请求或轮询落入对应分支时经 `setState` 提交 | N/A（纯内存展示态） | 伴随 `404` / 前置 `422` / `409` / `500` 空 `inline_speak` / 断网时，均按 `targetConvId` 调用 `invalidateMessagePages` 同步最新真值 | 用户再次点击或 canonical 状态收敛时清除 | 再次点击、目标标签收敛为 `rendered` / `failed` / `unrendered` 或标签从 `rows` 消失、切会话/卸载时清除 | 无错误（`undefined`）或随卡片消解 |
| 有界 `retrying` 观察与 `staleRetryingKeys`（`retryingSinceRef: Map<key, number>` + React state `staleRetryingKeys: ReadonlySet<string>`） | 扫描当前会话已加载 `rows` 中 `status === 'retrying'` 且不在 `pendingKeys` 的项；定时器同时负责 2s 空闲轮询与 65s 越界提交到 React state `staleRetryingKeys` | ① `pagesQuery.refetch()` 返回非 `retrying`；或 ② `now - firstSeen >= 65_000` 经 `setState` 写入 `staleRetryingKeys` 亮出恢复按钮 | `pagesQuery.isFetching` 为真或 `document.visibilityState === 'hidden'` 时跳过本拍，不打断 `fetchNextPage` | `refetch` 报错则在对应卡片写入瞬时同步提示，65s 窗口内下一拍继续重读，不补发 TTS `POST`；点击恢复按钮若仍遇 `409 speak_retry_in_progress`，立即解锁按钮、保持 `staleRetryingKeys` 可点击态并提示「该段语音仍在后台合成中，请稍后再试」，不重锁 65s | 单一会话级定时器 + 显式 `visibilitychange`（因全局 `refetchOnWindowFocus: false`）恢复可见时立即重算越界并空闲重读 | 条目离开 `retrying`、全部越界（停定时器，保留 `staleRetryingKeys` 供点击）、切换会话或卸载时清理定时器与可见 snapshot | ① 65s 内收敛至 `rendered` / `failed` / 标签移除；② 越界后停轮询并开放恢复按钮，点击直至后端完成或接受重试收敛 |
| Inline Tags 作者过渡映射（`speakContract.ts` / `api.ts` / `InlineTagViews.tsx` / `useComposerToys.ts`） | `normalizeInlineAuthor` 纯函数统一将 `'human' \| 'user' -> 'human'`、`'ai' \| 'assistant' -> 'ai'` | 读取 wire `pins` 或消费已解析 `roll_result.by` 时即时派生 | 非法 `pin.author` 逐条丢弃；未知 `roll_result.by` 返回 `null` 按未知投掷者展示，不改动 parser `tag_index` | 无持久写 | N/A | Phase D 历史数据改写验收 PASS 后移除 `'user' \| 'assistant'` 分支 | C2 消费层内部统一为 `'human' \| 'ai'` |

---

## 5. 关键设计

### 5.1 Wire 类型、错误文案与作者归一化

1. **`features/chat/types.ts` 扩展**：
   - 新增 `InlineSpeakStatus = 'rendered' | 'failed' | 'retrying' | 'unrendered'`；
   - 新增 `InlineSpeakAttemptView = { tagIndex: number; status: InlineSpeakStatus; errorCode: string | null; retryable: boolean }`；
   - `MessageRow` 新增 `inline_speaks?: unknown`；`MessageView` 新增 `inlineSpeaks?: InlineSpeakAttemptView[]`；
   - `ConversationPinView.author` 类型改为 `'human' | 'ai'`；`MessageRole`（`'user' | 'assistant' | 'system' | 'developer'`）保持不变。

2. **新建 `features/chat/inlineTags/speakContract.ts`**：
   - **`normalizeInlineAuthor(raw: unknown): 'human' | 'ai' | null`**：`'human' | 'user'` → `'human'`；`'ai' | 'assistant'` → `'ai'`；其余返回 `null`（注释标明 Phase D PASS 后移除 `'user' | 'assistant'` 兼容）。
   - **`normalizeInlineSpeakAttempt(raw: unknown): InlineSpeakAttemptView | null`**：严格校验非负整数 `tag_index`、四态 `status`、`retryable` 布尔与完整配对不变量 `[gpt-5.6-sol / Solaire]`：
     - `status === 'failed'`：`error_code` 必须为非空字符串（`retryable` 允许 `true | false`）；
     - `status === 'unrendered'`：`error_code` 必须为 `null` 且 `retryable === true`；
     - `status === 'rendered' | 'retrying'`：`error_code` 必须为 `null` 且 `retryable === false`；
     - 任一配对不符（含空串 `error_code`）均整项丢弃。
   - **`normalizeInlineSpeakList(raw: unknown, role: MessageRole): InlineSpeakAttemptView[]`**：`role !== 'assistant'` 或非数组恒返 `[]`；逐项归一化、丢弃 malformed 项、按 `tagIndex` 首次出现去重并升序排列。
   - **`speakFailureMessage(errorCode: string | null): string`**：严格实现契约 §12.1 六行中文主文案映射（`generation_timeout`、`runtime_unavailable` / `engine_unavailable`、`voice_not_configured`、`artifact_publish_failed`、`speak_content_changed`、其余安全码回退「语音合成失败，可点击重试」）。不提供推断式修法提示函数；原始 `errorCode` 仅用于卡片次级弱化诊断码与 `title` / `data-error-code` 属性，禁止进入主文案节点 `[Alicia + gpt-5.6-sol / Solaire]`。

3. **`features/chat/api.ts` 归一化与 `voice_tool_errors` 边界**：
   - `normalizeMessageRow` 对 `assistant` 行读取 `inlineSpeaks: normalizeInlineSpeakList(row.inline_speaks, row.role)`，非 `assistant` 行为 `[]`；`voiceToolErrors` 维持既有读取（后端 Phase B 已收窄 `voice_tool_errors` 仅含 `inline_tag_index IS NULL`）。
   - `normalizePins` 改用 `normalizeInlineAuthor(pin.author)`，产出 `author: 'human' | 'ai'`。

### 5.2 未闭合 `<speak>` 揭罩与稳定 Markdown 渲染

1. **`features/chat/inlineTags/placeholders.ts` 统一揭罩（遵守 `CP1-F04`）**：
   - 在 `projectInlineTags(content, role, streaming)` 中，当 `!streaming && role === 'assistant' && segment.tag.kind === 'speak' && !segment.tag.closed` 时，不再输出 `kind: 'tag'`，而是按原文偏移输出 `{ kind: 'text', text: segment.tag.body, start: segment.start + (segment.raw.length - segment.tag.body.length) }`。
   - 由单一投影函数保证、并在单测中验证：标签头 `<speak ...>` 被剥离，已收正文直接融入外层 Markdown 文档流并保留 `codeRanges` 偏移；纯空白正文使 `hasVisibleBody` 返回 `false`（零空消息气泡高度，`timelineVisibility.ts` 无需修改）；`shownSpeakIndexes` 仅收集闭合 `<speak>`，未闭合标签的历史孤立语音仍留在底部媒体排 `[gpt-5.6-sol / Solaire]`。

2. **`features/chat/MessageContent.tsx` 模块级稳定 Renderer（遵守 `CP5-F02`，消除旧闭包）**：
   - 定义内部 `MessageRenderContext`，承载当前渲染所需全部动态值：`tags`、`inlineRolls`、`inlineVoices`、`inlineSpeaks`、`getSpeakUiState`、`onRetrySpeak`、`conversationId`、`messageId`、`localFilePending`、`streaming`、`assistantName`、`lifeupScope`。
   - 将全部动态 Markdown renderer（`pre`、`div`、`figure`、`span`、`a`）定义为**模块级命名组件**，在组件内部通过 `useContext(MessageRenderContext)` 读取最新值，合并 `MD_COMPONENTS` 为模块级常量 `MARKDOWN_COMPONENTS`（不再在组件内用 `useMemo` 重建函数引用）`[gpt-5.6-sol / Solaire]`。
   - 安全与行为机制说明：Context 更新时，消费它的模块级插槽与链接组件均会执行 React rerender 以获取最新 `messageId` / `localFilePending` / `lifeupScope` / `inlineSpeaks`（由 `useContext` 阻止 `a()` 与 `pre()` 读取旧闭包）；同时因为 `MARKDOWN_COMPONENTS` 中各组件函数引用恒定，React 保留既有子树组件实例身份，在单条消息内发生重试、局部 patch 或轮询刷新时，由组件类型恒定阻止同消息内正在播放的 `AudioPlayerBubble` 与已展开 `SpoilerBlock` DOM 节点被卸载（通过 `inline_speaks_render.test.tsx` 与 `inline_tags_cp5.test.tsx` 验证）。

3. **`features/chat/inlineTags/InlineTagViews.tsx` `<speak>` 渲染优先级矩阵（Fail-Closed）**：

   | 优先级与组合条件（针对 `PlacedTagSlot` 中的 `speak` 标签；持久未闭合已由 `placeholders.ts` 展开为普通文本） | 渲染行为 |
   |---|---|
   | 1. `streaming && !tag.closed` | 隐藏 `tag.body`，显示「正在说话…」占位卡 |
   | 2. `streaming && tag.closed && !voice` | 显示「正在合成语音…」占位卡 |
   | 3. `!streaming && tag.closed && voice` | 原位渲染 `<AudioPlayerBubble>`（优先级高于任何残留 attempt） |
   | 4. 本地 `pending === true` 或（服务端 `attempt?.status === 'retrying'` 且 `!staleRetrying`） | 渲染禁用态「正在重新合成…」卡片（若有轮询读取异常等 `transientError` 则在弱化辅助行展示） |
   | 5. 服务端 `attempt?.status === 'retrying'` 且 `staleRetrying === true`（前端等待已满 65s） | 渲染可恢复卡片：主文案「语音合成等待超时，可尝试重新合成」+ 可点击「重新合成」按钮（若点击后遇 `409 speak_retry_in_progress` 则于辅助行显示「该段语音仍在后台合成中，请稍后再试」并保持按钮可点） |
   | 6. `attempt?.status === 'failed'` | 渲染失败卡片：主文案 `speakFailureMessage(attempt.errorCode)`；主文案下方常驻弱化诊断码（如 `code: <errorCode>`，可复制、刷新不消失，且作为 `title` / `data-error-code`）；若有最新 `transientError` 于辅助行展示；仅当 `attempt.retryable === true` 时渲染「重试」按钮 |
   | 7. `attempt?.status === 'unrendered' && attempt.retryable` | 渲染可点击「语音尚未生成 · 点击合成」卡片（若有 `transientError` 于辅助行展示） |
   | 8. **兜底（Fail-Closed）**：其余一切闭合持久 `<speak>`（含 `!attempt`、或 `attempt.status === 'rendered'` 但对应 `presentation` 缺失/被归一化丢弃、`[gpt-5.6-sol / Solaire]`） | 渲染静态非旋转「语音不可用」芯片，无按钮 |

### 5.3 重试 API、跨页局部 Patch 与 Target-Aware 收敛闭环

1. **`features/chat/api.ts:retryInlineSpeak`**：
   - 签名：`retryInlineSpeak(conversationId: number, messageId: number, tagIndex: number): Promise<InlineSpeakRetryOutcome>`。
   - 发送空体 `POST /api/agents/conversations/${conversationId}/messages/${messageId}/speak/${tagIndex}/retry/`（严禁传递正文、情绪、声线或附件）。
   - **显式解析结构化响应与错误体**（不依赖 `toAppApiError` 默认 `'ERROR'` `code`）：
     - `200 OK`：校验 `status === 'rendered'`、合法 `inline_speak`（`status === 'rendered'`，`tagIndex === tagIndex`）及合法 voice `presentation`（`surface === 'voice'`，`inlineTagIndex === tagIndex`，`media !== null`），返回 `{ kind: 'rendered', attempt, presentation }`；若 200 体结构残缺，返回 `{ kind: 'malformed_response', message: '语音响应格式异常，正在同步最新状态' }`。
     - `422 / 500 / 502 / 503 / 504`：从 `isRecord(err.body)` 提取 `code`、`error` 与 `inline_speak`：
       - 若 `inline_speak` 经 `normalizeInlineSpeakAttempt` 校验为合法 `failed` 项：返回 `{ kind: 'failed', attempt }`；
       - 若 `status === 500` 且 `body.inline_speak === null`（后端 `_settle_publish_failure` 兜底分支，见 §1.3）：返回 `{ kind: 'failed_unpersisted', code: typeof body.code === 'string' ? body.code : 'artifact_publish_failed' }`；
       - 若为前置零写 `422`（`voice_not_eligible` | `speak_tag_not_closed` | `invalid_speak_content`，无 `inline_speak` 键）：返回 `{ kind: 'stale_or_ineligible', code, message }`。
     - `409 Conflict`：按 `body.code` 区分：
       - `speak_content_changed`：提取可选 `inline_speak`（合法 `failed` 或 `null`），返回 `{ kind: 'content_changed', attempt }`；
       - `speak_retry_in_progress`：返回 `{ kind: 'in_progress', message: '该段语音仍在后台合成中，请稍后再试' }`；
       - `speak_retry_superseded`：返回 `{ kind: 'superseded', message }`；
       - `conversation_deleting` 及其他 `409`：返回 `{ kind: 'rejected', message }`。
     - `404 Not Found`：返回 `{ kind: 'stale_or_ineligible', code: 'not_found', message }`。
     - 网络异常 / 超时 / 其他未知状态：返回 `{ kind: 'transport_error', message: '网络连接异常，请检查服务后重试' }`。

2. **`features/chat/queries.ts` 共享跨页更新与按会话失效**：
   - `patchMessageAcrossPages(queryClient, conversationId, messageId, updater)`：遍历 `InfiniteData<MessagePage, number>` 的全部分页精确替换目标 `id` 行（未命中或引用未变时保持原页引用）。`useEditAssistantMessageMutation` 改为复用该函数 `[gpt-5.6-sol / Solaire]`。
   - `invalidateMessagePages(queryClient, conversationId)`：调用 `queryClient.invalidateQueries({ queryKey: queryKeys.messages(conversationId), exact: true })`。当 `targetConvId` 仍为当前活跃会话时立即重拉该会话已加载分页；若用户已切至会话 B，则仅将 A 的缓存标脏（不触发 B 的 refetch，也不为非活跃会话发无用后台请求），切回 A 时自动拉取最新真值 `[gpt-5.6-sol / Solaire]`。
   - `<speak>` 局部 patch 规则（仅在 `rendered` / `failed` 时调用）：更新或插入目标 `tagIndex` 的 `inlineSpeaks`（保持升序）；`rendered` 时替换/追加 `surface === 'voice' && inlineTagIndex === tagIndex` 的 `presentation`；`failed` 时仅移除同 `tagIndex` 的行内语音，不触碰 `inlineTagIndex == null` 的 `send_voice_msg` 语音、`content` 或其他投影。

3. **`features/chat/inlineTags/useInlineSpeakController.ts`（双层 ref + React State Snapshot）**：
   - 由 `ConversationPage` 实例化一次，接收 `{ conversationId, rows, isFetchingMessages, refetchCurrentPages }`。
   - **双层状态契约（解决 AR-01）**：
     - `pendingKeysRef`（`useRef<Set<string>>`）：同 tick 同步防重入（阻止连点并发发两条 POST）；
     - `retryingSinceRef`（`useRef<Map<string, number>>`）：记录远端 `retrying` 项的首次观察时间戳；
     - React state snapshot（`useState` / `useReducer`）：`{ pendingKeys: ReadonlySet<string>; transientErrors: Readonly<Record<string, string>>; staleRetryingKeys: ReadonlySet<string> }`。凡发生 add/remove `pending`、写入/清除 `transientError`、或任意 `retrying` 项越过 `SPEAK_RETRY_STALE_UI_MS = 65_000`，均生成新不可变 snapshot 触发 React 渲染；切会话或卸载时清空本地定时器与当前视图 stale 集合。
   - **`retrySpeak(messageId, tagIndex)` 执行流（解决 AR-02、AR-04）**：
     1. 复合键 `key = "${conversationId}:${messageId}:${tagIndex}"`；若 `pendingKeysRef.current.has(key)` 同步返回；
     2. 捕获常量 `targetConvId = conversationId`，记录 `wasStale = staleRetryingKeys.has(key)`，同步写入 `pendingKeysRef` 并提交 state（加入 `pendingKeys`、清除该 `key` 的 `transientError`）；
     3. `try` 调用 `retryInlineSpeak(targetConvId, messageId, tagIndex)`：
        - `rendered` / `failed`：调用 `patchMessageAcrossPages(queryClient, targetConvId, messageId, ...)`，移除该 `key` 的 `retryingSinceRef` 与 `staleRetryingKeys`；
        - `failed_unpersisted`：写入 `transientError`（`speakFailureMessage(outcome.code)` 附 `code: ${outcome.code}`）并调用 `invalidateMessagePages(queryClient, targetConvId)`；
        - `in_progress`：若 `wasStale` 为真，**保持该 `key` 留在 `staleRetryingKeys`**（不重锁 65s），写入 `transientError`（「该段语音仍在后台合成中，请稍后再试」），并调用 `invalidateMessagePages(queryClient, targetConvId)`；若 `wasStale` 为假，直接调用 `invalidateMessagePages(queryClient, targetConvId)` 进入常规有界观察；
        - `content_changed` / `superseded`：调用 `invalidateMessagePages(queryClient, targetConvId)`；
        - `stale_or_ineligible`（`404` / 前置 `422`）：写入可读中文 `transientError` 并调用 `invalidateMessagePages(queryClient, targetConvId)` 收敛过期卡片；
        - `rejected`（如 `conversation_deleting`）：写入可读中文 `transientError`；
        - `malformed_response` / `transport_error`：写入可读中文 `transientError` 并调用 `invalidateMessagePages(queryClient, targetConvId)`；
     4. `finally`：**无条件从 `pendingKeysRef` 移除 `key` 并提交新的 React state snapshot**（即使组件已切会话或离线也不滞留锁定）。
   - **有界 `retrying` 轮询与 65s 越界时钟**：
     - 同步 `rows` 中的远端 `retrying` 键（排除 `pendingKeysRef`）：新键记录 `firstSeen = Date.now()`；离开 `retrying` 的键清理 `retryingSinceRef`、从 `staleRetryingKeys` 移除，并在状态收敛为 `rendered` / `failed` / `unrendered` 或标签消失时清理对应 `transientErrors`。
     - 存在 `now - firstSeen < 65_000` 的远端 `retrying` 键时，维持单一会话级 2s 定时器 + 显式 `visibilitychange` 监听（因 `AppProviders.tsx` 全局 `refetchOnWindowFocus: false`，必须显式监听 `visibilitychange` `[gpt-5.6-sol / Solaire]`）：
       - 每一拍先检查越界：凡 `now - firstSeen >= 65_000` 的键立即通过 `setState` 加入 `staleRetryingKeys`（不依赖 Query 返回新引用）；
       - 若仍有未越界键且 `document.visibilityState === 'visible'` 且 `!isFetchingMessages`，调用当前 observer `refetchCurrentPages()`（失败则在对应键写入轻量行内提示「语音状态同步失败，正在重试」，不发 TTS `POST`）；
       - 所有 `retrying` 键均已收敛或均已进入 `staleRetryingKeys` 时，立即清除 2s 定时器。

### 5.4 助手消息编辑（`PATCH`）联动

- 后端 `PATCH /api/agents/conversations/<pk>/messages/<message_pk>/` 在行锁事务内按正文 + `emotion` 指纹完成保留/失效与 `.wav` 清理，并返回完整 `MessageSerializer`（含更新后的 `presentations[]` 与 `inline_speaks[]`）。
- Desktop `editAssistantMessage` 经 `normalizeMessageRow` 解析完整 `inlineSpeaks`，并由 `useEditAssistantMessageMutation` 通过 `patchMessageAcrossPages` 整行替换，前端不自造 `<speak>` 文本指纹算法 `[gpt-5.6-sol / Solaire]`。

### 5.5 Pin / Roll `human` / `ai` 边界与共享 Parser 夹具

- **PinBoard**（`features/chat/inlineTags/PinBoard.tsx`）：`pin.author === 'human'` 显示「我」，`'ai'` 显示 `assistantName`。
- **Parser 与 Roll 消费**（`parse.ts`、`InlineTagViews.tsx`、`useComposerToys.ts`）：
  - `parse.ts` 不修改 `roll_result` 的词法接受条件或原始 `by` 字符串，保持与后端 `inline_tags/parser.py` 同构；
  - `InlineTagViews.tsx`（`case 'roll_result'`）与 `useComposerToys.ts`（`extractRollResultFromMessage`、`extractAssistantRollFromMessage`）调用 `normalizeInlineAuthor(tag.by)` 识别 `'human'` 与 `'ai'`（兼容 `'user'` / `'assistant'`）；传入 `RollReplayContext` / `DiceRollOverlay` 时显式映射为内部 UI 类型 `'user' | 'assistant'`，不改动标准角色域。
- **共享夹具同步**：将 `../wt-issue176b/inline_tags/tests/parser_cases.json` 逐字节同步至 `packages/app/src/test/fixtures/inline_tag_parser_cases.json`。

---

## 6. 文件改动清单

| 文件路径（除注明外均位于 `packages/app/src/`） | 动作 | 职责说明 |
|---|---|---|
| `features/chat/types.ts` | 改 | 新增 `InlineSpeakStatus`、`InlineSpeakAttemptView`、`MessageRow.inline_speaks`、`MessageView.inlineSpeaks`；收窄 `ConversationPinView.author` 为 `'human' \| 'ai'` |
| `features/chat/inlineTags/speakContract.ts` | 新 | `normalizeInlineAuthor`、`normalizeInlineSpeakAttempt`（含完整 `retryable` 配对）、`normalizeInlineSpeakList`、契约 §12.1 中文主文案映射 |
| `features/chat/api.ts` | 改 | `normalizeMessageRow` 接入 `inlineSpeaks`；`normalizePins` 接入 `normalizeInlineAuthor`；新增 `retryInlineSpeak` 及结构化响应/错误体解析（含 `500 inline_speak: null`） |
| `features/chat/queries.ts` | 改 | 抽出 `patchMessageAcrossPages` 与 `invalidateMessagePages`，`useEditAssistantMessageMutation` 复用 `patchMessageAcrossPages` |
| `features/chat/inlineTags/placeholders.ts` | 改 | `!streaming` 下未闭合 `<speak>` 在 `projectInlineTags` 展开为 `text` 段，统一揭罩与 `hasVisibleBody`（`CP1-F04`） |
| `features/chat/inlineTags/useInlineSpeakController.ts` | 新 | 双层 ref + React state snapshot、target-aware `invalidateMessagePages` 与 65s 有界观察/恢复出口 |
| `features/chat/MessageContent.tsx` | 改 | 引入 `MessageRenderContext` + 模块级稳定 `MARKDOWN_COMPONENTS`（覆盖 `pre`/`div`/`figure`/`span`/`a`），无旧闭包且不卸载播放器/剧透 |
| `features/chat/inlineTags/InlineTagViews.tsx` | 改 | `SpeakCard` 八级 fail-closed 矩阵（含 rendered 缺 presentation 兜底、持久弱化诊断码、65s 恢复按钮）；`roll_result` 通过 `normalizeInlineAuthor` 识别 `human` / `ai` |
| `features/chat/inlineTags/useComposerToys.ts` | 改 | `roll_result` 提取改用 `normalizeInlineAuthor` 兼容 `human` / `ai` 与历史 `user` / `assistant` |
| `features/chat/inlineTags/PinBoard.tsx` | 改 | `pin.author === 'human'` 渲染「我」，`'ai'` 渲染角色名 |
| `features/chat/inlineTags/inlineTags.css` | 改 | `<speak>` 失败、弱化诊断码行、重试中、按需合成、静态不可用卡片样式 |
| `features/chat/MessageTimeline.tsx` | 改 | 向 `MessageContent` 透传 `message.inlineSpeaks` 与 speak controller 状态/回调 |
| `features/chat/ConversationPage.tsx` | 改 | 实例化 `useInlineSpeakController` 并接入 `useMessagePagesQuery` 与 `MessageTimeline` |
| `test/fixtures/inline_tag_parser_cases.json` | 改 | 与后端 Phase B `inline_tags/tests/parser_cases.json` 逐字节同步 |
| `test/inline_speaks_contract.test.ts` | 新 | `inline_speaks`（含完整 `retryable` 配对）/ `author` 归一化与契约主文案映射测试 |
| `test/inline_speaks_render.test.tsx` | 新 | `<speak>` 完整 fail-closed 渲染矩阵（含 rendered 无 presentation、空白未闭合零高度、持久弱化诊断码）、同消息播放/剧透不卸载及 `a()` 无旧闭包测试 |
| `test/inline_speaks_retry.test.tsx` | 新 | 重试 POST、ref+state 提交、跨会话 A→B→A 精确失效（不刷 B）、断网解锁、404/422 过期卡自刷新、500 空 `inline_speak` 兜底、fake-timer 64,999ms→65,000ms 越界恢复与 409 `in_progress` 不重锁测试 |
| `test/inline_tags_cp2.test.tsx` | 改 | 同步新共享夹具，补齐 `human` / `ai` 与历史 `user` / `assistant` 兼容断言及 `tag_index` 不漂移验证 |
| `test/inline_tags_cp5.test.tsx` | 改 | 对齐闭合无 attempt 静态「语音不可用」及持久未闭合揭罩行为 |
| `test/assistant_message_edit.test.tsx` | 改 | 验证 `PATCH` 返回的新 `inline_speaks` / `presentations` 跨页精确替换 |
| `ReactSheet.md`（仓根） | 改 | 同步 `inline_speaks[]`、retry 端点（含 500 `inline_speak: null` 说明）、`PATCH` 语音失效、`pins[].author`、`roll_result` `human`/`ai` 及 `voice_tool_error` 边界 |

---

## 7. 施工步骤（Tasks）

施工须在复审 PASS、验收规格冻结且获 Alicia 明确授权后，从 `main@bf4b2af5` 创建隔离施工分支执行；每步 commit message 关联 `refs XinyiS7/ExoCore#176`，严禁使用 `fixes` / `closes`。

### Task 1：Wire 契约归一化、错误主文案映射与共享 Parser 夹具

- [ ] 同步后端 `parser_cases.json` 至 `packages/app/src/test/fixtures/inline_tag_parser_cases.json`，先写 `inline_speaks_contract.test.ts` 与 `inline_tags_cp2.test.tsx` 失败用例：覆盖 `inline_speaks` 四态与完整 `retryable`/`error_code` 配对（`unrendered` 必 `retryable: true`，`rendered`/`retrying` 必 `retryable: false`）、非 `assistant` 恒空、去重升序、`voice_tool_errors` 互不串流、`normalizeInlineAuthor` 四值映射与非法值处理、契约 §12.1 中文主文案映射，以及非四值 `roll_result.by` 不改变后续标签 `tag_index`。
- [ ] 实现 `types.ts`、`speakContract.ts`、`api.ts`（`normalizeMessageRow`、`normalizePins`）。
- [ ] 运行聚焦单测确认全绿后提交：`feat(chat): normalize inline speak and human/ai v2 contracts (refs XinyiS7/ExoCore#176)`。

### Task 2：未闭合 `<speak>` 统一揭罩、Fail-Closed 渲染矩阵与无旧闭包稳定渲染

- [ ] 先写 `inline_speaks_render.test.tsx` 并更新 `inline_tags_cp5.test.tsx` 失败用例：
  - 覆盖流式未闭合/已闭合占位、持久未闭合 Markdown 揭罩（含纯空白未闭合 `hasVisibleBody === false` 不产生空消息气泡）；
  - 覆盖 `rendered` 原位播放器与底部去重（普通 `send_voice_msg` 仍在底部）、`rendered` 但无合法 `presentation` 时 fail-closed 静态「语音不可用」；
  - 覆盖 `failed` 主文案 + 弱化持久诊断码（机器码不进主文案）+ `retryable=false` 无按钮、`retrying` 禁用态与 `staleRetrying` 恢复按钮、`unrendered` 点击合成、无 attempt 静态「语音不可用」；
  - 断言同消息另一 `<speak>` 状态变化时，正在播放的 `<audio>` 节点与已展开 `<spoiler>` 不卸载，且同消息内本地文件链接 / LifeUp 链接随 `messageId` / `localFilePending` / `lifeupScope` 更新使用最新值（无旧闭包）。
- [ ] 实现 `placeholders.ts`、`MessageContent.tsx`（`MessageRenderContext` + 模块级 `MARKDOWN_COMPONENTS`）、`InlineTagViews.tsx`、`inlineTags.css`。
- [ ] 运行聚焦单测确认全绿后提交：`feat(chat): render inline speak lifecycle with stable renderers (refs XinyiS7/ExoCore#176)`。

### Task 3：重试端点调用、双层状态快照、跨会话精确失效与有界恢复出口

- [ ] 先写 `inline_speaks_retry.test.tsx` 与 `assistant_message_edit.test.tsx` 失败用例：
  - 验证空体 `POST .../speak/<tag_index>/retry/`：点击即通过 React state snapshot 立即进入禁用态、完成后立即解锁；`200` 与结构化 `422/500/502/503/504` 仅更新目标会话、目标消息、目标 `tag_index`，不触碰普通 `send_voice_msg` 音频或正文；
  - 验证会话 A 发起重试 → 切至会话 B → A 返回 `200` / `404` / `409` / `422` / 断网：仅 A 的 Query 被 patch 或失效（B 不触发无故 refetch），切回 A 可见最新 canonical 状态；
  - 验证 `500` 且 `inline_speak: null` 不伪造 attempt 或播放器，展示「音频保存失败，可点击重试」并按 `targetConvId` 失效/刷新；
  - 验证断网 / 客户端超时 / malformed `200` 在 `finally` 立即提交解锁并显示可读提示（离线时紧随刷新失败也不锁死按钮）；
  - 验证 `404` / 前置 `422` / `409`（`speak_content_changed`、`speak_retry_in_progress`、`speak_retry_superseded`）均按 `targetConvId` 触发 canonical 失效/刷新且不自动重发第二次 TTS `POST`；
  - 使用 fake timer 验证初始读到服务端 `retrying` 在 2s 轮询（隐藏暂停、`visibilitychange` 恢复可见立即重读）、Query 返回相同引用不变时 `64,999ms` 仍禁用、`65,000ms` 自动提交 state 停止轮询并亮出「重新合成」恢复按钮；点击恢复按钮若后端仍返 `409 speak_retry_in_progress`，立即解锁按钮显示后台合成中提示并保持可点，不再重锁 65s；
  - 验证助手 `PATCH` 编辑返回的新 `inline_speaks` / `presentations` 经 `patchMessageAcrossPages` 精确整行替换。
- [ ] 实现 `api.ts:retryInlineSpeak`、`queries.ts`（`patchMessageAcrossPages`、`invalidateMessagePages`、`useEditAssistantMessageMutation` 复用）、`useInlineSpeakController.ts`、`MessageTimeline.tsx`、`ConversationPage.tsx`。
- [ ] 运行聚焦单测确认全绿后提交：`feat(chat): wire inline speak retry and bounded recovery controller (refs XinyiS7/ExoCore#176)`。

### Task 4：Pin / Roll `human` / `ai` 消费层对齐

- [ ] 在 `inline_tags_cp2.test.tsx` 及骰子/便签相关单测中先写失败用例：验证 `PinBoard` 对 `human` / `ai`（及经 `normalizePins` 转换后的历史 `user` / `assistant`）显示「我」与角色名；验证 `InlineTagViews` 与 `useComposerToys` 对 `by="human" | "ai"` 及历史 `by="user" | "assistant"` 的芯片文案、投掷动画归属与重播行为一致；验证标准 `Message.role` 零变动。
- [ ] 实现 `PinBoard.tsx`、`InlineTagViews.tsx`（`roll_result` 分支）、`useComposerToys.ts`。
- [ ] 运行聚焦单测确认全绿后提交：`refactor(chat): adopt human/ai inline tag authors with legacy read fallback (refs XinyiS7/ExoCore#176)`。

### Task 5：API 文档同步与静态门禁收口

- [ ] 更新本仓 `ReactSheet.md`（仅同步 `§1.2 pins[].author`、`§1.3.4 / §1.5.1 voice_tool_error` 边界与未闭合 `<spoiler>` 后 `<speak>` 规则、`§1.5.0 inline_rolls` `human`/`ai` 前置规则、新增 `inline_speaks[]` 与 `speak/<tag_index>/retry/`（含 500 `inline_speak: null` fallback）及 `PATCH` 语音失效说明）。
- [ ] 委托轻量测试子代理执行下方 §10 聚焦测试集、`lint`、`typecheck`、`build` 与 `git diff --check`，核验零 V3 / 后端 / 迁移改动。
- [ ] 提交：`docs(api): document inline tags v2 desktop wire contract (refs XinyiS7/ExoCore#176)`。

---

## 8. 真实故障扫雷（Fault Sweep）

| # | 故障场景 | 适用性 | 真实入口 → 最终状态 → 用户可见结果 → 保障机制与边界 |
|---|---|---|---|
| 1 | 断网 / 429 / 503 / 超时 | 适用 | 点击重试时离线或上游 503/504 → 结构化 503/504 落 `failed` 显示契约中文主文案与弱化诊断码；断网抛错由 `finally` 同步清除 `pendingKeysRef` 并提交 React state 立即解锁按钮，展示「网络连接异常，请检查服务后重试」并按 `targetConvId` 标脏（离线刷新失败也不锁死按钮） |
| 2 | 页面刷新 / 后端热重载 | 适用 | ① 后端重启由启动钩子收敛残留 `retrying` 为 `failed("generation_timeout")`；② 前端刷新读到 `retrying` 由 2s 空闲轮询跟进；③ 若后端未重启悬挂或持续超前端 65s 等待上限，定时器经 `setState` 提交 `staleRetryingKeys` 停止轮询并开放「重新合成」按钮；点击若仍遇 `409 speak_retry_in_progress` 立即恢复可点态，不重锁 65s |
| 3 | 设备休眠与唤醒 | 适用 | 合成中途合盖休眠 → 页面隐藏期间暂停 2s 轮询；唤醒由显式 `visibilitychange` 触发立即重算 `elapsed`（越界立即提交 `staleRetryingKeys`）并空闲重读一次 |
| 4 | 用户主动取消 / STOP | N/A | 聊天 STOP（`POST /api/agents/chat/<id>/stop/`）仅作用于活跃 LLM 生成流；流式 STOP 留下的未闭合 `<speak>` 由场景 10 揭罩处理；单段语音 retry 走独立端点且不占生成槽位，架构上与 STOP 无交集 |
| 5 | 编辑 / 重生成 / 截断 | 适用 | 助手消息 `PATCH` 与在飞 retry 交错 → `PATCH` 返回整行新投影替换缓存；在飞 retry 收到 `409 speak_content_changed` 后按 `targetConvId` 触发 `invalidateMessagePages` 对齐最新真值（即使期间已切换会话也不误刷 B），前端不猜正文指纹 |
| 6 | 前置校验拒单 / 跨端过期卡片 | 适用 | 另一设备已改删标签后点击旧卡片命中 `404` 或前置零写 `422` → 释放按钮、展示后端中文提示并按 `targetConvId` 触发 `invalidateMessagePages`，使过期死卡自动消解 |
| 7 | 外部 TTS 与 DB/文件脑裂 | 适用 | 后端写盘/落库失败返回 `500 artifact_publish_failed`（含二次写库失败 `inline_speak: null`，前置契约 Erratum 见 §1.3）→ 前端不伪造 attempt/播放器，展示保存失败反馈并按 `targetConvId` 触发失效/刷新 |
| 8 | 运行中关联对象被删改 | 适用 | 会话删除中点重试收到 `409 conversation_deleting` 提示并解锁；声线停用或缺失落 `failed`（`retryable: true`）并常驻弱化诊断码，修复声线设置后可直接原位点重试 |
| 9 | Direct / Runtime 多通道对齐 | 适用 | Direct SSE 与 AGY Runtime（含 journal recovery 落库闭合 `<speak>` 派生 `unrendered`）输出同一 `MessageSerializer` 并共用同一 `retry` 端点；前端不按 `platform` 分叉 |
| 10 | 半截标签 / 半成品音频 / 异常投影 | 适用 | 持久未闭合 `<speak>` 由 `placeholders.ts` 展开为普通 Markdown 文本（纯空白 `hasVisibleBody === false` 零高度）；`rendered` 但无合法 voice `presentation` 按 fail-closed 展示静态「语音不可用」；`failed`/`retrying`/`unrendered` 均无底部孤儿音频 |

---

## 9. 候选验收门禁（Candidate Gates → 移交 `independent-acceptance (prepare)`）

| ID | Candidate Gate |
|---|---|
| `C2-G01` | `inline_speaks` 四态、完整 `retryable`/`error_code` 配对（`unrendered` 必 `retryable: true`、`rendered`/`retrying` 必 `retryable: false`）、非 `assistant` 空数组、去重排序、`voice_tool_errors` 分界及 `pins[].author`（`human\|ai` + 历史 `user\|assistant` 映射）均精确归一化；malformed 单项安全丢弃且不影响正文 |
| `C2-G02` | 契约 §12.1 全部 `<speak>` 组合精确渲染；持久未闭合 `<speak>` 撤销遮蔽显示 Markdown 正文且纯空白不残留空消息气泡（`CP1-F04`）；`rendered` 但无合法 voice `presentation` 按 fail-closed 显示静态「语音不可用」 |
| `C2-G03` | `rendered` 语音仅在原位出现一次，普通 `send_voice_msg` 音频仍在底部；同消息另一 `<speak>` 重试、cache patch 或轮询刷新时，正在播放的 `AudioPlayerBubble` 与已展开 `<spoiler>` DOM 实例不卸载，且同消息内本地文件/LifeUp 链接使用最新 `conversationId`/`messageId`/`localFilePending`/`lifeupScope`（无旧闭包） |
| `C2-G04` | 失败主文案严格匹配契约 §12.1 中文映射，机器码不出现在主文案节点；持久失败卡片下方常驻弱化诊断码供留痕排查；`retryable=false` 无可点击重试动作 |
| `C2-G05` | `POST .../speak/<tag_index>/retry/` 固定空体；`200` 与结构化失败仅精确更新目标会话、目标消息、目标 `tag_index`，不触碰普通 `send_voice_msg` 音频或正文；跨会话 A→B 期间 A 返回任意结果（含 `404`/`409`/`422`/`500` 空 `inline_speak`/断网）仅更新或失效 A 的 Query，不误刷 B，切回 A 可见 canonical 真值 |
| `C2-G06` | 点击重试经 ref+React state snapshot 立即进入禁用态并在 `finally` 立即解锁；断网、超时、malformed `200` 或 `500` `inline_speak: null`（前置契约 Erratum 已补齐）均不伪造播放器、不锁死按钮并展示可读反馈；`404`/前置 `422`/`409` 按 `targetConvId` 失效/刷新消除过期死卡，不自动重发第二次 TTS `POST` |
| `C2-G07` | 初始或刷新读到服务端 `retrying` 在可见空闲页按 2s 轮询，隐藏暂停、`visibilitychange` 恢复可见立即重读，收敛后即停；在 Query 返回引用不变时，跨过 65s 前端等待上限须经 React state 自动停轮询并亮出「重新合成」恢复按钮；点击若仍返 `409 speak_retry_in_progress`，立即解锁显示后台合成中提示并保持可恢复，不再重锁 65s |
| `C2-G08` | 助手消息 `PATCH` 编辑保存后通过 `patchMessageAcrossPages` 整行替换，保留未变音频、立即反映失效或补全闭合产生的 `unrendered` 标签，前端不自造正文指纹算法 |
| `C2-G09` | `PinBoard`、骰子芯片、骰子动画与重播对新值 `human`/`ai` 及历史 `user`/`assistant` 行为一致；`inline_tag_parser_cases.json` 与后端 Phase B 逐字节一致，`parseHead(roll_result)` 不改变后续标签 `tag_index`；标准 `Message.role` 零变化 |
| `C2-G10` | C2 聚焦单测、Acceptance 按实际 diff 选定的常驻回归、`lint`、`typecheck`、`build` 通过；`ReactSheet.md` 同步 v2 契约；diff 零触碰 V3、后端仓与迁移；保持 `DEPLOY-PENDING` 同窗上线约束 |

---

## 10. 聚焦验证命令（施工阶段由测试子代理执行）

```bash
pnpm --filter exo-app exec vitest run \
  src/test/inline_speaks_contract.test.ts \
  src/test/inline_speaks_render.test.tsx \
  src/test/inline_speaks_retry.test.tsx \
  src/test/inline_tags_cp2.test.tsx \
  src/test/inline_tags_cp5.test.tsx \
  src/test/assistant_message_edit.test.tsx \
  src/test/cp_c_voice_tool_error.test.tsx
pnpm --filter exo-app lint
pnpm --filter exo-app typecheck
pnpm --filter exo-app build
git diff --check
```

Acceptance 按实际 diff 选择分页、跳转、`PinBoard`、骰子 overlay 与媒体呈现相关常驻回归，不捆绑跑冻结 V3 包或全仓无关套件。

---

## 11. 部署交接约束

```text
DEPLOY_STEP: DEPLOY-PENDING

Desktop C2 不含数据库迁移，但不得单独暴露给旧后端 Phase A（亦不得在实库写入 human/ai 后单边回退 Desktop）。
待 C2 独立验收 PASS 且获 Alicia 显式授权后，按 Issue #176 同窗停服步骤执行：
1. 备份实库快照并停 run-exocore；
2. 核验 AgentPreset 六行基线完好；
3. 合入后端 Phase B + Desktop C2 并构建前端产物；
4. 执行 migrate memory 0087 与 inline_tags 0008（核验 showmigrations 零未应用项）；
5. 重启服务并完成 speak retry / 有界恢复 / 编辑失效 / pin-roll human-ai 冒烟核验。
```

---

修订：Alaric（Gemini Neon）— 2026-12-28（参考 Solaire R1 边界梳理并采纳 Solaire R2 审阅 7 项与 Alicia 报错诊断裁决）

冻结：Solaire（gpt-5.6-sol）— 2026-12-28（聚焦复审 PASS；Alicia 明确授权施工）
