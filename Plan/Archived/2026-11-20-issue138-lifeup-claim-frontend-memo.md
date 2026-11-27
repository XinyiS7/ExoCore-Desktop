# Issue #138 — LifeUp 发放类链接前端一次性领取备忘录 (Frontend Memo)

- **日期：** 2026-11-20
- **关联 Issue：** `XinyiS7/ExoCore#138`（原含 `area:backend` + `area:desktop`，经 Alicia 拍板改为**纯前端方案**，主仓零改动）
- **仓库与范围：** 仅 `ExoCore-Desktop` / `packages/app`（V4 `exo-app`），不碰 V3、不动后端、零 DB 迁移
- **状态：** 已施工完成，待真机验证

---

## 1. 决策摘要

1. **纯前端本地持久化（`localStorage`）**：人升（LifeUp）仅在手机端使用，无多端同步需求；纯前端方案避免 PC 端误点反锁手机、省去整套后端表/接口/读模型变更，并保证手机 PWA 点击 `lifeup://` 时**同步放行原生跳转**，不因异步请求丢失 User Activation。
2. **明确边界**：领取状态存在当前设备浏览器/PWA 的 `localStorage` 中，刷新、重开 PWA、隔天翻历史均保持一致；换手机、清站点缓存或换浏览器后记录清空、恢复未领取，跨设备不同步。不做设备类型区分。
3. **可重复白名单**：对照主仓 `lifeup/links.py` 的 48 个官方方法，仅纯跳转/提示/查询放行可反复点击，其余 `lifeup://api/<method>` 默认按一次性领取处理，防止 `lifeup_raw` 新玩法漏拦。
4. **保留克制的「重新打开」兜底**：主链接领取后锁死不可点，但旁边提供弱化的次级按钮，需二次确认后才再次跳转，防止 `confirm_dialog` 点取消或手机切 App 卡顿导致永久锁死，同时彻底防滑手误触。

---

## 2. 方案细则

### 2.1 链接分类（`packages/app/src/features/chat/lifeup/lifeupLinks.ts`）

- 解析 `lifeup://api/<method>`（scheme 与方法名大小写不敏感，去掉 query/fragment 与末尾 `/`；如 `lifeup://api/loot_box/v2?...` → `loot_box/v2`）。
- **可重复白名单（不拦截，原样 `<a href>`）**：
  - `goto`（含 `lifeup_checker(action="remind")` 任务详情跳转）
  - `toast`
  - `query`、`query_skill`、`query_skill_group`
  - 非 `lifeup://api/<method>` 形式的裸 `lifeup://` 链接
- **其余所有 `lifeup://api/<method>`**：判定为一次性领取链接（覆盖 `reward`、`add_item`、`add_task`、`complete`、`use_item`、`edit_coin`、`edit_exp`、`penalty`、`purchase_item`、`loot_box`、`loot_box/v2`、`confirm_dialog`、`random` 等）。

### 2.2 链接身份与作用域

- 仅当消息为持久化助手消息（`MessageContent` 收到 `messageId`）时启用领取状态；非助手消息、`ReasoningPanel`、`ToolCallRow` 等无 `messageId` 的渲染保持原样。
- **流式阶段（`streaming` 或 `localFilePending` 且无 `messageId`）**：一次性 `lifeup://` 链接暂不可点，显示轻提示「回复完成后可领取」（与 `LocalFileLink` 的 `pending` 行为一致），落库拿到 `messageId` 后立即可点。
- **稳定 Key**：`${messageId}|${scope}|${occurrence}|${fnv1a32(href)}`
  - `scope`：顶层正文为空串；`<spoiler>` 等通过 `renderBody` 嵌套渲染的 `MessageContent` 传入 `lifeupScope="tag:<tagIndex>"`，防止嵌套区序号撞车。
  - `occurrence`：通过轻量 rehype 插件（位于 `rehypeSanitize` 之后）在同一份正文内对相同 `href` 标注出现序号（`data-lifeup-occ`），纯函数无渲染副作用，兼容 React StrictMode、同消息多条相同链接，以及助手消息原地编辑（#107）修改周边文字。
  - 不同消息（含 regenerate/删后重发）`messageId` 不同，天然隔离。

### 2.3 本地存储（`exo:v4:lifeup-claims`）

- 单一 `localStorage` key：`exo:v4:lifeup-claims`，结构 `{ v: 1, items: Record<string, string> }`（value 为 ISO-8601 `claimedAt`）。
- 上限 `2000` 条；超出时按时间戳淘汰最旧记录。
- 沿用 `features/chat/runtime/storage.ts` 惯例：全部读写 `try/catch` 兜底，损坏数据安全忽略、存储不可用时降级为当前页内存态，**绝不阻塞用户跳转 `lifeup://`**。

### 2.4 交互与视觉（`LifeUpLink.tsx` + `lifeup.css`）

- **未领取态**：原生 `<a href={href}>`（verbatim URL、无 `target="_blank"`）。普通主键点击（非右键/修饰键）时**同步**写入 `localStorage`、更新状态为已领取，**不调用 `preventDefault()`**，立即触发系统唤起人升。
- **已领取态**：
  - 主体渲染为置灰不可点 `<span>`：勾选图标 + 原链接文字 + `已领取 · ${formatDateTime(claimedAt)}`（复用 `features/chat/time.ts`）。
  - 右侧附极克制的次级按钮「重新打开」（弱化视觉、小号触发器）。
  - 点击「重新打开」不直接跳转，而是在行内展开二次确认：「重新打开？」`[打开]` `[取消]`；其中 `[打开]` 为原生 `<a href={href}>`，点击时同步刷新 `claimedAt`、收起确认态并原生唤起人升；`[取消]` 直接收起。

---

## 3. 涉及文件

- **新增**：
  - `packages/app/src/features/chat/lifeup/lifeupLinks.ts`（方法分类、rehype 序号插件、短哈希 key、`localStorage` 读写与淘汰）
  - `packages/app/src/features/chat/lifeup/LifeUpLink.tsx`（未领取 / 流式等待 / 已领取 / 二次确认重开 UI）
  - `packages/app/src/features/chat/lifeup/lifeup.css`（行内领取态与确认态样式）
- **修改**：
  - `packages/app/src/features/chat/MessageContent.tsx`（接入 rehype 插件、`lifeupScope` 透传、在 `a` 渲染分支委托 `LifeUpLink`）
  - `packages/app/src/test/lifeup_links.test.tsx`（保持现有 #136 用例不变，补充 #138 全场景单测）
  - `ReactSheet.md` §14.2（补充两行说明：前端本地领取态与可重复白名单，无后端接口变化）

---

## 4. 验收与验证

- **自动化**：
  - `pnpm --filter exo-app test:run`（覆盖：可重复白名单 `goto`/`toast`/`query*` 不拦截；发放类 `reward`/`add_task`/`add_item`/`complete`/`confirm_dialog`/`loot_box/v2` 点击后变已领取且重挂载持久；同消息重复 URL 独立计数；跨消息相同 URL 独立；`<spoiler>` 嵌套不冲突；流式阶段禁点提示；二次确认「重新打开」更新时间戳且取消不触发；损坏 `localStorage` 降级与超限淘汰）
  - `pnpm --filter exo-app lint` 0 错误/警告
  - `pnpm --filter exo-app build` 通过
- **真机确认（手机 PWA）**：
  - 发放类链接首次点击秒跳人升，切回 PWA 已显示「已领取 · 时间」；刷新/重开 PWA 保持已领取；
  - 点「重新打开」→ 二次确认 `[打开]` 可再次唤起人升；
  - `remind`（`goto`）类跳转链接可反复点击不受影响。
