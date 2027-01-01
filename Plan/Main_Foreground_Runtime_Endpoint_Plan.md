# 主模型前台对话端点支持订阅 Runtime，聊天页模型优先切换 — Desktop 施工方案

- **Issue**：`XinyiS7/ExoCore#192`
- **状态**：Alicia 2027-01-01 定稿（含 §聊天页模型优先切换），施工中
- **后端前置**：`Plan/spec/Main_Foreground_Runtime_Endpoint_Backend_Spec.md`（必须先上线，否则保存会 400）
- **代码基线**：Desktop `main@7470818`

## 目标

在「模型角色」里，主模型的**前台对话端点**可以选择订阅端点（Antigravity / Pi）；没有手动选过端点的会话，打开后默认就用它。本体后台已由 #191 支持，本次不改其规则。

## 取舍

- **不新增「网页对话端点」字段**：默认端点的其他读取方（群聊、桌面扩展、WezTerm Bridge）已停用，直接放开默认端点即可。
- **自动选择仍优先直连**：新增主模型，或换模型后原端点不兼容时，先自动选直连，没有直连才选订阅。订阅端点由 Alicia 主动选，不会被悄悄换上。

## 改动范围

1. `packages/app/src/features/settings/modelRunLanes.ts`
   - 新增 `getEligibleForegroundEndpoints`：兼容该模型、已启用、已配置的直连端点，加上 `managed_runtime + subscription_runtime` 端点；**直连排在前面**，所以取第一项就是上述自动选择规则。
   - 更新 `getEligibleIdentityBackgroundEndpoints` 注释里「Foreground … stay direct-only」一句。
2. `packages/app/src/features/settings/ModelRolesPanel.tsx`，主模型的四处改用新函数：
   - 抽屉候选 `eligibleMainEps`
   - `handleModelChange`
   - `handleAddMainRole`
   - `handleSave` 的主模型校验

   专职角色和影子线路继续用 `getEligibleDirectEndpoints`。
3. `ReactSheet.md`：同步后端 §3.7 的说明。

读取默认端点这一步聊天页不用改：`resolveInitialSessionTarget` 已读取 `default_endpoint`，`getCompatibleEndpoints` 也不排除订阅端点。

## 聊天页模型优先切换（Alicia 2027-01-01 补充）

**现象**：选着 neon + AGY 时想换成 ds，再换端点，做不到，只能先切到两边都有的模型当跳板。

**原因**
1. 端点为空时，HUD 端点下拉没有空选项，浏览器显示成第一个端点；再点它不触发变更，实际仍为空。
2. 端点为空时，会话或目录一刷新，`useConversationControls` 的初始化 effect 会把模型重置回 preset 默认。

**规则**：模型总能先换，端点随后匹配：
1. 当前端点也支持新模型 → 保持不变；
2. 否则用新模型的前台默认端点；
3. 默认端点不存在、已禁用或不兼容 → 端点为空，显示 `-`，不替 Alicia 猜。

端点为空时，所选模型不被刷新或重开页面冲掉；若此时默认端点已可用，就自动补上。

**空端点发送**：点发送或按 Enter 都弹出提示，输入内容保留，不发任何请求。

**改动**
- 新增 `packages/app/src/features/chat/controls/target.ts`：`switchTargetModel`。不改 `exo-shared` 的 `changeTargetModel`，它还供冻结的 V3 使用。
- `useConversationControls.ts`：换模型与恢复选择都走它。
- `hud/TacticalHud.tsx`：空端点显示 `-`。
- `ChatComposer.tsx`：空目标时发送按钮可点，点击后提示并终止。

## 测试（`packages/app/src/test/model_run_lanes.test.tsx`）

- 前台下拉列出兼容的订阅端点，选中后保存，PUT 带上它的 id。
- 不兼容该模型的订阅端点不出现。
- 换模型导致原端点失效时，有直连就选直连。
- 专职角色和影子事务的下拉里仍没有订阅端点。
- 现有 #191 用例 `offers only the admitted endpoint, only for background` 断言前台没有订阅端点，按新规则修改。

在 `ExoCore-Desktop/` 下运行：

```bash
pnpm --filter ./packages/app test:run src/test/model_run_lanes.test.tsx  # 只跑这组测试
pnpm --filter ./packages/app typecheck                                   # 检查类型
pnpm --filter ./packages/app lint                                        # 检查代码规范
```

## 实测

1. 把 `gemini-4-neon` 的前台对话端点改为 Antigravity，保存并刷新，选择仍在。
2. 打开一个没有手选过端点的阿莱会话，HUD 显示 Antigravity，发送一条并收到回复。
3. 打开一个手选过端点的旧会话，仍是原来的选择。

起草：Claude（claude-opus-5-6）— 2027-01-01
