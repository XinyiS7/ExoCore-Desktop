# 主模型前台默认端点放开订阅 Runtime — 后端需求

- **Issue**：`XinyiS7/ExoCore#192`
- **状态**：Alicia 2027-01-01 定稿，待 ExoCore 窗格施工
- **对应前端 Plan**：`ExoCore-Desktop/Plan/Main_Foreground_Runtime_Endpoint_Plan.md`
- **源码基线**：ExoCore `main@54158348`

## 要改什么

`PUT /api/core/config/roles/` 的 `main[].default_endpoint` 接受订阅 Runtime 端点。

唯一的拦截点是 `core/serializers.py:MainRoleBindingSerializer.validate_default_endpoint`：它只放行 `direct_api + internal_http`。改为同时放行 `managed_runtime + subscription_runtime`，其他组合照旧拒绝。

- 启用与模型兼容性已由 `ModelRoleBindingService.validate_binding` 校验，不重复写。
- `SupportRoleBindingSerializer` 不动：专职角色仍只接受直连。
- 影子线路不动；无新列、无 migration。

## 为什么解析层不用改

- **网页聊天**：Desktop 每次发送都带明确的 `endpoint`，由 `resolve_runtime_request_target` → `resolve_chat_execution_target` 走 Runtime，与在 HUD 里手选订阅端点是同一条路。
- **本体后台**：`background_endpoint` 为 null 时跟随前台，`_background_lane_endpoint(allow_runtime=True)` 已支持准入的 Runtime。Antigravity 与 Pi 都已准入（#191）。
- **`Lane.CHAT` 与不带 endpoint 的请求**：遇到 Runtime 默认端点会抛 `managed_runtime_requires_chat_resolver`。`Lane.CHAT` 的生产调用方只有群聊、桌面扩展外部对话和 WezTerm Bridge，均已停用（`ExoCore/AGENTS.md` §0），**不为它们加回落或兼容分支**。

## 已知的表面现象（接受，不处理）

`validate_model_registry` 打印线路时，这类模型的 `chat` 行会显示 `ERROR managed_runtime_requires_chat_resolver`。它只是打印，不计入校验失败。

## 验收

1. PUT：main 的默认端点为兼容的订阅端点 → 成功，GET 原样返回。
2. PUT：main 的默认端点为不兼容该模型的订阅端点 → 仍返回 400。
3. PUT：support role 的默认端点为订阅端点 → 仍返回 400。
4. 同步 `ReactSheet.md` §3.7「运行线路」：main 的聊天线路可用直连或订阅 Runtime；support 与影子仍只限直连。
