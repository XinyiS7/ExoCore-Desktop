# V4 Library 来源跳转定位到具体消息 — 施工方案（refs XinyiS7/ExoCore#90）

- **日期**：2026-12-03
- **负责**：Alaric（施工，Alicia 授权免 Reviewer 直推）
- **范围**：纯前端（`packages/app`，不改动后端 API，不触碰冻结的 V3 包）

## 1. 目标与边界

解决 `XinyiS7/ExoCore#90`：从 Library 详情的「打开来源会话」跳转进 V4 Chat 时，从仅打开会话升级为**消息级定位**：

1. **链接形状**：`PolaroidExpanded.tsx` 对所有具备 `detail.source.message` 且 `detail.source.available === true` 的来源（`message` / `attachment` / `assistant_artifact`），统一生成 `/chat/<conversation_id>?message=<message_id>`。
2. **定位与预估大步长翻页**：
   - `PolaroidExpanded` 跳转时附带路由 `state={{ targetMessageIndex: message.index_in_session }}`（URL 仍保持干净的 `/chat/<cid>?message=<id>`）。
   - `ConversationPage` 解析 `?message=<id>`（仅接受正整数；非法值忽略，走默认滚到底部逻辑）。
   - 若目标消息已在当前加载页中且存在对应 DOM（`[data-message-id="<id>"]`），瞬间滚动居中（`behavior: 'auto'`）并触发 `.app-msg--flash` 高亮（与 `useMessageMinimap` 共用同一套定位/闪烁 helper，Minimap 仍保留 `smooth`）。
   - 若目标消息不在首屏且 `merged.hasOlder === true`，用 `首屏最早消息的 index_in_session - targetMessageIndex + 25` 估算单次批量 `limit`（范围 `[50, 500]`；无提示或索引重排时降级为大步长 `250`），在内存中连续拉取并一次性原子写入 React Query 无限分页缓存，避免逐屏 50 条反复重排与疯狂回滚。
3. **退化与打断**：
   - 翻页耗尽仍未找到目标消息（或该行被 `isHiddenTimelineRow` 过滤无法渲染），停留在会话顶部（`scrollTop = 0`），同步 `isAwayFromBottom`，并通过现有 `controlNotice`（`.app-runtime-notice`）展示可关闭提示：「来源消息已删除，已停留在会话顶部」。
   - 定位过程中若用户通过滚轮/触摸/指针主动交互，或切换会话，立即中止自动翻页与自动滚动。
   - 若翻页请求报错，立即中止自动翻页，避免死循环重试。
4. **首屏滚动互斥与一次性消费**：
   - URL 带有有效 `?message=` 时，抑制 `ConversationPage` 首次进入时的“滚到底部”逻辑以及自动贴底/到达刷新重置分页。
   - 定位完成、判定缺失或用户打断后，通过 `navigate(..., { replace: true, state: location.state })` 仅清除 URL 中的 `message` 参数（保留其余 query 与 `location.state`），避免后续发消息或重渲染再次跳转；高亮计时器在同会话内保留至 1.6s 自然结束，切会话或卸载时清理。

## 2. 改动文件清单

1. **新增** `packages/app/src/features/chat/messageFocus.ts`
   - 共享 DOM 定位与闪烁工具：`FLASH_CLASS`、`FLASH_MS`、`findMessageElement`、`flashMessageElement`、`clearFlashState`、`scrollAndFlashMessage`、`parseTargetMessageId`、`stripMessageParam`。
2. **更新** `packages/app/src/features/chat/minimap/useMessageMinimap.ts`
   - 复用 `messageFocus.ts` 中的 DOM 查找与闪烁实现，消除重复代码。
3. **新增** `packages/app/src/features/chat/useMessageJump.ts`
   - 封装 `?message=` 解析、按需翻页定位、DOM 滚动高亮、已删除退化（停顶部 + 提示）、用户打断与 URL 参数清理。
4. **更新** `packages/app/src/features/chat/ConversationPage.tsx`
   - 接入 `useMessageJump`，在有效跳转激活期间抑制首屏滚底与自动贴底。
5. **更新** `packages/app/src/features/collection/PolaroidExpanded.tsx`
   - 「打开来源会话」链接改为 `/chat/${message.conversation_id}?message=${message.message_id}`。
6. **测试**
   - 更新既有链接断言：`collection_expanded.test.tsx`、`collection_source_collect.test.tsx`。
   - 新增专项测试：`packages/app/src/test/conversation_message_jump.test.tsx`，覆盖首屏命中、跨多页自动加载命中、消息已删除退化停顶部+提示、非法 `?message=` 忽略、用户交互打断、以及定位后消费 URL 参数不重复跳转。

## 3. 验证命令

```bash
pnpm --filter exo-app lint
pnpm --filter exo-app test:run
pnpm --filter exo-app build
```
