# ExoCore API Reference (ReactSheet)

> Generated from live Django URL config + serializer fields. P1-11 commit 1-5 shape.

---

## 第一篇  会话 & 聊天 (Agents)

### 1.1 Read/Update `/api/agents/presets/` — 固定 Agent 人设卡片

**GET /api/agents/presets/**

```json
[{
  "id": 1, "name": "Alicia", "description": "主助手",
  "agent_type": "g045", "default_model": "deepseek-v4-pro",
  "system_prompt": "You are...", "is_visible": true
}]
```

**GET /api/agents/presets/<id>/** — 单条详情

**PUT /api/agents/presets/<id>/** / **PATCH /api/agents/presets/<id>/** — 更新现有字段，response shape 同上。

唯一 G045 写入不变量：`agent_type` 不接受「其它 preset → g045」，也不接受「唯一 g045 → 其它 tier」，违反返回 `400`（admin 表单同规则）。数据库层另有 backstop：partial unique index `uniq_g045_agentpreset`（至多一个 g045 行）+ demotion trigger `exocore_protect_g045_singleton`，ORM `save()` / `QuerySet.update()` 同样被拒绝；不相关的 preset 字段更新不受影响。

**POST /api/agents/presets/** / **DELETE /api/agents/presets/<id>/** — `405 Method Not Allowed`。生产与开发真实库的 preset 行集合固定；创建/删除只在 Django test DB fixture 中允许。

### 1.2 Conversation CRUD — 对话管理

**GET /api/agents/conversations/**

```json
[{
  "id": 1, "name": "Chat with Alicia",
  "project": 1, "project_name": "My Project",
  "agent_preset_id": 1, "agent_type": "g045",
  "temperature": 1.0, "thinking_level": "medium",
  "frozen_project_ids": [1], "created_at": "2026-01-01T00:00:00Z",
  "is_prime": true,
  "tags": ["theater", "雨夜"], "session_prompt": ""
}]
```

**Session tags & session prompt（#96 小剧场 V1，additive）**
- 列表 / 详情 additive 返回 `tags: string[]`（规范名，按名排序）与 `session_prompt: string`（默认 `""`）。
- tag 写入规则（会话与 project 通用）：去前导 `#`；普通 tag 沿用 Memo 规则、保持大小写；特殊 tag `chat` / `code` / `story` / `theater` 大小写不敏感，统一存小写并去重；同一对象至多一个特殊 tag。
- 错误：特殊 tag 冲突 → `400 {"tags": {"code": "special_tag_conflict", "message": "不可同时存在 #a 和 #b。请至少删除一个。", "tags": ["a", "b"]}}`；非法输入（非数组、非字符串项、空名、超长）→ `400 {"tags": {"code": "invalid_tags", "message": "..."}}`。冲突时整个请求不落库。
- **剧场封闭档**：`tags` 含 `theater` 且 `is_prime=false` 的会话不自动注入现实背景（Evolution / 简报 / 日记 / Register / go_to / sub-agent），并限制部分 ExoCore 工具；Prime 会话带 `theater` 不受影响（主会话覆盖）。每轮按当前状态判定，前端无需额外字段。
- `session_prompt` 非空时追加在 project prompt 之后，作为 system prompt 的 `## 会话设定` 段。

**Prime Conversation（唯一 G045 主会话）**
- ExoCore 内 G045 必定且只存在一个；该 preset 只要有 Conversation，就必须且只能有一条 `is_prime=true`。
- `POST /api/agents/sessions/init/` 创建唯一 G045 的第一个 Conversation 时，在同一创建事务内自动成为 Prime；后续新会话默认 `is_prime=false`，不抢现有 Prime（不按时间戳猜、不在读取时修补）。
- `GET /api/agents/conversations/` 与 `GET /api/agents/conversations/<pk>/` additive 返回 strict boolean `is_prime`；DB 条件唯一约束（同一 preset 至多一条 `is_prime=true`）是 backstop。

**POST /api/agents/conversations/** — name + project (必填) / agent_preset (可选)

**会话便签（#130 CP2）**
- 便签在 `GET /api/agents/conversations/<pk>/` 的 `inline_state.pins`（`InlinePin[]`；列表端点不返回 `inline_state`，完整结构与重读节奏见下文 #176）。`InlinePin = { id: number; content: string; author: "human" | "ai" /* #176；行内标签域，与 Message.role 无关 */; color: "butter" | "mint" | "blush" | "sky" | "lavender" | "crimson"; created_at: string /* ISO-8601 */ }`，按创建顺序；只含未取消的便签。前端把它渲染为独立于消息流、常驻可见的纸质便利贴区。
- `author` 过渡读兼容（#176）：前端仍把旧值 `"user"` / `"assistant"` 读作 `"human"` / `"ai"`，其它值丢弃该条；Phase D 历史数据改写验收 PASS 后移除。
- 便签由消息正文中的有效 `<pin>…</pin>` 创建、由 `<unpin id=N>` 取消（user 与 assistant 均可）；消息正文原样保留标签，前端不再把 pin/unpin 渲染为卡片。

**行内标签状态（#176，Phase A / Desktop C1；wire 权威：后端仓 `Plan/spec/InlineTags_CrossRepo_Contract.md` 的 v1 部分）**
- detail 的 `inline_state` 恒有 7 个键；旧键 `staged` 已移除：

```ts
type InlineState = {
  block: { unblock_at: string /* ISO-8601 */ } | null;   // 仅禁言生效中非空
  pending_queue_count: number;                            // 本会话 delivery_state="queued" 的消息数
  backend_turn_running: boolean;                          // 有任何生成在跑（前台、解禁回复、timer、热重载遗留的 Runtime turn）
  runtime_recovery_pending: boolean;                      // 上一轮 Runtime 结果不明；与上一项互斥
  pins: InlinePin[];
  timers: { id: number; title: string; fire_at: string; created_at: string }[];   // 仅 pending，按 fire_at
  failed_timers: { id: number; title: string; fire_at: string; failed_at: string; failure_code: string }[]; // 未关闭的失败定时
};
```

- `backend_turn_running` 为 true 时禁止发送。`runtime_recovery_pending` 为 true 且没有 block、没有排队时，普通发送保持可用，它就是恢复入口。
- 发送门禁：从上到下取第一条符合的（契约 §7.1）。

| 优先级 | 条件 | 发送区 | STOP |
|---|---|---|---|
| 1 | `backend_turn_running` | 全部禁止 | 可用；404 不算故障，重新读取 detail |
| 2 | `runtime_recovery_pending` 且 `block` 非空 | 全部禁止，提示恢复待处理 | 无 |
| 3 | `block` 为空且 `pending_queue_count > 0` | 全部禁止，等待排队消息放行 | 无 |
| 4 | `runtime_recovery_pending`（无 `block`、无排队） | 可普通发送；编辑 / 重新生成禁止 | 无 |
| 5 | `block` 非空 | 只能发纯文字，进入排队；附件、录音、藏品、编辑 / 重新生成禁止 | 无 |
| 6 | 以上都不符合 | 全部可用 | 无 |

- `inline_state` 缺失、关键字段残缺或 detail 读取失败时，前端一律禁止发送，直到成功读到完整的 detail；只返回部分字段的接口不能解除。
- `failed_timers` 的显示与关闭不受发送门禁影响。
- 会话页可见时持续重新读取 detail：后台回复中、禁言中、有排队消息或读取失败时每 2s 一次，其余每 5s 一次。

**DELETE /api/agents/conversations/<pk>/timers/<timer_id>/** — 关闭一条失败定时的提示（#176）
- `204 No Content`：之后不再出现在 `inline_state.failed_timers`。
- `404`：`{"code": "not_found", "error": "失败的定时不存在或已关闭"}`（不属于该会话、不是 failed 或已关闭）。

**DELETE /api/agents/conversations/<pk>/pins/<pin_id>/** — 便利贴 × 关闭
- `204 No Content`：软删除（之后不再出现在 `inline_state.pins` 与模型侧注入中）。
- `404`：`{"code": "not_found", "error": "便签不存在或已取消"}`（不属于该会话或已取消）。

**PATCH /api/agents/conversations/<pk>/** — name / project / archive / `is_prime` / `tags` / `session_prompt`
- `tags` 为整体替换（`[]` 清空）；冲突 400 时原 tag 保持不变。
- `{"is_prime": true}`：仅接受唯一 G045 所属 Conversation；旧 Prime 清除与目标设置是一个原子结果（排他转移）；重复设置当前 Prime 幂等；成功响应目标 `is_prime=true`。
- `{"is_prime": false}`：`400`（Prime 不能清空，只能转移）；非 JSON boolean 同样 `400`。

**Session prompt revision & session reload（#122 CP4a，additive，仅 detail）**
- `PATCH` 的 `session_prompt` 原样保存（不 trim、保留换行与空白，`""` 清空）；内容有变化时记一条 revision，修改人固定 `"Alicia"`（请求体里的 `modified_by` / `actor` 等键不被读取）。内容未变不记 revision。
- `GET` / `PATCH /api/agents/conversations/<pk>/` 响应 additive 返回（列表端点不返回）：

```json
{
  "session_prompt": "<当前全文>",
  "session_prompt_revision": null,
  "session_reload": null
}
```

  - `session_prompt_revision`: `null | { id: number; modified_by: "Alicia" | "Alessandro"; modified_at: string /* ISO-8601 */; before: string /* 本次修改前全文 */ }`——最新一条 revision；无 revision（包括创建时自带的 prompt）为 `null`。前端以 `id` 维护本机已读状态：`modified_by !== "Alicia"` 且 `id` 未读 → 挂牌红点；高亮 = `before` 与当前 `session_prompt` 的前端 diff。PATCH 响应里即是新 revision，可直接记为已读。
  - `session_reload`: `null | ReloadRequest`——只有 pending 时非 `null`。

`ReloadRequest`（detail 与下方 reload 端点同一形状）：

```json
{
  "id": 7, "version": 2, "status": "pending",
  "reason": "manual", "requested_by": "Alicia",
  "requested_at": "2026-12-01T10:00:00Z", "created_at": "2026-12-01T09:58:00Z",
  "cancelled_at": null, "consumed_at": null, "consumed_path": "",
  "old_generation": null, "new_generation": null, "instructions_changed": null,
  "last_failure_code": "", "last_failed_at": null
}
```

- `status`: `"pending" | "cancelled" | "consumed"`；`requested_by`: `"Alicia" | "Alessandro"`（网页 / exo CLI）。
- `version`: 同一 pending 每次被重复预约 +1（幂等：同一会话至多一个 pending，重复预约只刷新 `requested_at` / `reason` / `requested_by`）。
- `consumed_path`: `"" | "direct" | "runtime_rebase" | "runtime_new_generation"`；`old_generation` / `new_generation` 只有 Runtime 消费时有值（新建首代时 `old_generation=null`）；`instructions_changed`: `boolean | null`（`null` = 无法判断）。
- `last_failure_code` / `last_failed_at`: 最近一次消费失败（仍是 pending，下次发送重试）；无失败为 `""` / `null`。

**GET / POST / DELETE /api/agents/conversations/<pk>/session-reload/** — 预约 / 查询 / 撤回“下轮刷新上下文”（#122 CP4a）
- 预约不会打断当前生成：只写一条 pending，在**下一次用户消息落库之前**消费——Direct 会话丢弃旧 context cache 后按最新数据重建；Subscription Runtime 会话换代（retire 旧 generation，以最新数据库事实和 canonical history 建新 generation）。canonical 消息、摘要与 ToolNote 均保留。生成中点击也可以。
- 不传 actor：网页预约 / 撤回一律记为 `"Alicia"`；与 `exo` CLI 共用同一套规则（CLI 预约可在网页撤回，反之亦然）。
- `GET` → `200 { "pending": ReloadRequest | null, "history": ReloadRequest[] /* 最近 10 条，按 requested_at 倒序 */ }`
- `POST` body `{}` 或 `{ "reason": "<短标签>" }`（其它键忽略；缺省 / 空 → `"manual"`） → `200 { "reload": ReloadRequest, "created": boolean }`（`created=false` = 更新了已有 pending，`version` 已 +1）。`reason` 非字符串、超过 64 字符或含换行 / 控制字符 → `400 {"code": "invalid_reason", "message": "..."}`，不写入。
- `DELETE` → `200 { "cancelled": ReloadRequest }`；没有 pending（包括刚被下一轮消费掉）→ `409 {"code": "no_pending_reload", "message": "没有可撤回的刷新预约"}`，前端重新读取 detail 即可。
- 会话不存在或为 Bridge 会话 → `404 {"code": "conversation_not_found", "message": "会话不存在"}`（三个方法相同）。
- Desktop 接线（独立前端 CP）：只放在现有 `SessionSettingTag` 展开面板内——`session_reload == null` 显示“下轮刷新上下文”（POST）；非 `null` 时同一位置显示“已预约，将在下次发送前刷新”，操作原位变为“撤回”（DELETE）。收起态可做轻量 pending 提示（与未读红点区分）；不在 Chat 顶栏加常驻按钮。

**DELETE /api/agents/conversations/<pk>/**
- `204 No Content`: 物理删除成功（空响应体）。Django CASCADE 处理 Message/HistoryChunk/SessionAttachment 元数据；MemoryPlasmid SET_NULL 脱钩保留；物理附件文件留存。
- `400 Bad Request`: `{"code": "conversation_protected", "message": "受保护的会话（Council / Bridge）不可通过普通会话接口删除"}`。
- `404 Not Found`: `{"code": "conversation_not_found", "message": "会话不存在"}`。
- `409 Conflict`: `{"code": "conversation_busy", "message": "该会话正在生成回复或处于活动运行时状态，无法删除"}`。
- `409 Conflict`: `{"code": "conversation_prime_transfer_required", "message": "当前主会话不能直接删除，请先将主会话转移到其它会话"}`（当前 Prime 必须先排他转移；其它删除生命周期不变）。
- `500 Internal Server Error`: `{"code": "safety_check_failed", "message": "无法验证会话安全状态，已中止删除"}`（Fail-closed 安全熔断，保护在查询异常或安全状态不可确证时的会话不被误删）。

### 1.2.1 Theater Documents — 会话剧本文档（#128，additive）

会话级 `.md` / `.txt` 文档库。上传时提取 UTF-8 正文落库，之后只依赖库内正文。仅当会话有效 sealed（非 Prime 且带 `theater` tag）时，正文按 `position` 顺序进入 Part 3 fake-user 的 `<Theater_background>`；手写 `session_prompt` 不受影响。任何会话都可上传 / 删除，`injected` 告诉前端当前是否被读取。

**GET /api/agents/conversations/<pk>/theater-documents/**

```json
{
  "documents": [
    {"id": 12, "filename": "世界观.md", "char_count": 5200, "position": 1, "created_at": "2026-11-11T10:00:00Z"},
    {"id": 13, "filename": "人物设定.txt", "char_count": 3100, "position": 2, "created_at": "2026-11-11T10:00:00Z"}
  ],
  "total_chars": 8300,
  "limit": 15000,
  "injected": true
}
```

- `documents` 按 `position` 升序；正文不回传（不提供在线查看 / 编辑）。
- `position` = 上传时当前有效行 `max+1`；删除不重排剩余行，只表达追加顺序。
- `injected` = 后端 `is_sealed(conversation)`；`false` 时文档仍保留，前端显示“不被读取”。

**POST /api/agents/conversations/<pk>/theater-documents/** — `multipart/form-data`，字段 `files`（可多个，按接收顺序追加到末尾）

- `201`：返回与 GET 相同 shape 的完整新状态。
- `400`：整批拒绝，数据库零变化。`{"code", "message", "filename"?}`：

| code | 触发 |
|---|---|
| `theater_document_no_files` | 未选择文件 |
| `theater_document_unsupported_type` | 非 `.md` / `.txt`（大小写不敏感）或文件名超 255 |
| `theater_document_decode_failed` | 不是 UTF-8（BOM 可有可无） |
| `theater_document_empty` | 规范化后正文为空 |
| `theater_document_duplicate_name` | 批内重名，或与现存文档同名（须先删旧文档） |
| `theater_document_budget_exceeded` | `现有合计 + 本批合计 > 15000`；额外字段 `current_chars` / `batch_chars` / `limit` |

- 规范化：去 BOM、`\r\n` / `\r` → `\n`、整体去首尾空白；`char_count` 为规范化后的字符数，文件名与分隔标记不计额度。

**DELETE /api/agents/conversations/<pk>/theater-documents/<doc_id>/**

- `200`：返回与 GET 相同 shape 的完整新状态（额度即时释放，之后可同名重传，排到末尾）。
- `404`：`{"code": "theater_document_not_found", "message": "剧本文档不存在。"}`（含不属于该会话的 id）。

三个端点对不存在 / Bridge 会话统一 `404 {"code": "conversation_not_found", "message": "会话不存在"}`。sealed 会话上传 / 删除成功后，后端在提交后失效本地 snapshot 与全部远端 cache slot；下一轮 Runtime 会先 rebase（`rebase_pre_context_changed`）。

### 1.3 Chat SSE — 实时对话

**POST /api/agents/chat/<session_id>/** — SSE 流式响应

`galatea_mcp` 已移除：后端不再识别该字段，收到也直接忽略（不保存、不传入 chat pipeline）；主会话从不拼入 MCP declarations。所有二级工具统一放入中继型抽屉：前台 `live_chat`（G045 与 standard 一致）与后台面（Wakeup / go_to / 群聊广播，#154，`tool_activate` 已删除）均只暴露恒定 `use_drawer` 中继器，并在 `<ExoCore>`（或后台初始背景）中列出当前 preset 已授权且 credential-ready 的 Drawer/短工具名（G045 另合并 `integrations` 抽屉，且额外保有一条 CLI 路径，严禁能力倒挂）；模型先 `describe` 获取 schema，再 `call`。前端不应再发送该字段。

event types: `delta` / `tool_call` / `tool_result` / `error` / `done`

error payload (commit 6 shape):

```json
{
  "code": "auth_error",
  "message": "API key invalid or expired.",
  "provider": "gemini", "model": "gemini-2.5-flash",
  "endpoint_id": 1, "retryable": false
}
```

在 SSE `200` 或 async acknowledgement 之前，聊天 POST 会同步完成 runtime/direct 目标解析、runtime 当前轮附件预检与 direct 音频预检。拒绝时返回：

```http
422 Unprocessable Entity
Content-Type: application/json

{"code": "runtime_attachment_type_unsupported", "message": "..."}
```

稳定 code 包括 `runtime_attachments_unsupported`、`runtime_session_type_unsupported`、`runtime_retry_target_invalid`、`runtime_target_invalid`、`runtime_config_error`、`runtime_attachment_{invalid_request,not_found,wrong_conversation,type_unsupported,capability_unavailable,unreadable,too_large}`、目标解析器返回的稳定 code，以及 `audio_model_unsupported`、`audio_mime_unsupported`、`attachment_not_found`。同步拒绝不创建 Message、附件、运行状态、SSE/async buffer 或生成线程，并在响应前释放 generation reserve，也不改动会话保存的任何发送配置（#176）。客户端应把这些 4xx 视为安全拒绝并保留 composer 输入。

**发送门禁与禁言期排队（#176，契约 §4）**：SSE 与 `?mode=async` 一致，都在回合开始前以 JSON 返回；以下每一行都不写会话配置。客户端只按 `code` / `status` 分支，不匹配 `error` 文案。

| 场景 | 响应 |
|---|---|
| 会话有生成在跑 | `409 {"code": "conversation_turn_in_progress", "error"}` |
| 禁言已结束、排队消息尚未放行 | `409 {"code": "deferred_queue_flushing", "error"}`，同时唤醒放行 |
| 禁言中，且上一轮 Runtime 结果不明 | `409 {"code": "runtime_recovery_required", "error"}` |
| 禁言中带附件、录音或藏品 | `400 {"code": "blocked_no_attachments", "error"}` |
| 禁言中 edit / regenerate | `400 {"code": "blocked_edit_unavailable", "error"}` |
| 禁言中的纯文本 | `200 {"status": "staged", "message_id": 123, "unblock_at": "2026-12-26T16:00:00+00:00"}` |

`200 staged` 的消息已是时间线中的一条 user 消息（`delivery_state="queued"`）。禁言到期或 `<block=0s>` 后，后端一次放行全部排队消息，并用一轮后台回复统一回答；回复失败不会重发。上一轮 Runtime 结果不明时只放行、不自动回复，由下一次普通发送恢复。

模型看到放行消息时，前面带一行 `<staged at="HH:MM">`（本地发送时间）；它只在出站时派生，不写入 `content`。旧记录的正文可能已内嵌该标签（一条里可有多个），客户端仍要能渲染。

**发送配置的缺省与校验（#176，契约 §4.3）**：`thinking_level` / `api_key_alias` / `session_type` / `cache_enabled` / `memory_injection_enabled` 不传即沿用会话上次被接纳的值；显式非法值 `400 {"code": "invalid_<字段名>", "error"}`。`thinking_level` 传 `null` / `""` 等于 `"off"`；`api_key_alias` 传 `null` / `""` 为清除；其余三项不接受 `null` / `""`。新值只随普通发送的 user 消息同事务保存。

**GET /api/agents/chat/<session_id>/status/** — `{status: "running" | "completed" | "error"}`

**POST /api/agents/chat/<session_id>/stop/** — 中断流
- 不带 `message_id`：停止该会话当前的 SSE 流或后台回合（解禁回复、timer）。命中 `200 {"status": "stop_requested"}`；没有本地可停的流 `404 {"error": "no active generation found for this session"}`。`backend_turn_running` 为 true 时仍可能 404（如热重载遗留的 Runtime turn），客户端应刷新 `inline_state`，不当作故障。
- 带 `?message_id=<token>`：只停该 async token，不回落到会话级。
- 停止只中止回复：半截回复照常保留，已获准的消息与已触发的定时都不回退。

### 1.3.1 assistant_trace — 助手运行轨迹（P1D，additive）

**SSE 事件**：既有事件不变，新增一个事件类型 `assistant_trace`（TS 名 `AssistantTraceEvent`，`version: 1`）：

```ts
type AssistantTraceEvent =
  | {
      version: 1;
      run_id: string;
      sequence: number;
      item_id: string;
      kind: "thinking";
      lifecycle: "delta";
      text_delta: string;
    }
  | {
      version: 1;
      run_id: string;
      sequence: number;
      item_id: string;
      kind: "tool";
      call_id: string;
      lifecycle: "started" | "succeeded" | "failed";
      tool_name: string;
      argument_preview?: string | null;
      result_summary?: string | null;
      error_summary?: string | null;
      duration_ms?: number | null;
    };
```

async 轮询携带同一对象：`{"event_type":"assistant_trace","delta":{...}}`（streaming_buffer 原样透传，两传输顺序严格一致）。

规则：
- `sequence` 从 0 开始、单次 run 内严格递增，是 SSE 与 async 的唯一服务端顺序。`assistant_trace` 对 P1D 排序具备权威性；既有 `thinking` 事件继续保留（V3 兼容）且文本一致。
- 连续 Thinking delta 共享同一 `item_id`；ToolCall 之后恢复的 Thinking 使用新 `item_id`。
- ToolCall 有两类来源：direct-tool 的 `started` 在 ExoCore execute 前、且仅在声明授权后发出；managed-runtime provider tool 则只投影 Runtime 已验证并持久观察到的 bounded lifecycle，ExoCore 不重新执行、也不声称重新授权该工具。两类都至多一次 terminal（`succeeded`/`failed`），`call_id`/`item_id` 全程稳定；managed-runtime 以 provider `step_index` 仅作本轮内部配对，同一 ACTIVE/terminal 重复帧幂等，terminal-only 不伪造 started，terminal 名称退化时仍保留 started 名称。未收到 terminal 的 tool 在历史投影中为 `incomplete`，后端不伪造成功。
- managed-runtime provider tool 只接收 `tool_name`、状态和可选 provider duration；`argument_preview` / `result_summary` / `error_summary` 恒为 `null`，raw args/result/error body 不进入该 trace。客户端仍只接收既有 `assistant_trace`，不存在 `lifecycle` SSE 事件。
- 安全（frozen §3，后端不负责任何用户侧 redaction）：
  - `run_id`/`item_id`/`call_id`/`tool_name` ≤ 128 字符；`tool_name` 还会做控制字符剥离/空白折叠，超长以 `…` 限长（identity 靠 `call_id`）；
  - `argument_preview` ≤ 500 字符，且只由**封闭 enum/boolean 词表**字段构造——free-form/路径/指令字段（query、content、target、message、skill_name、drawer/tool_name 等）以及词表外值（即使出现在 enum 位置）一律省略；
  - `result_summary` / `error_summary` 仅在 `CONTENT_SUMMARY_ALLOWLIST` 内产出（后端审计通过的工具；当前为空 → 恒 `null`）。原始 result/error 文本绝不外发；
  - 所有字符串控制字符规范化；超限以显式 marker `…` 截断（或整体省略），不返回 raw args/results，不泄漏被裁内容。

**历史只读字段**：assistant Message 行新增可选只读 `assistant_run_trace`：

```ts
type AssistantRunTraceProjection =
  | {
      version: 1;
      availability: "available";
      items: Array<
        | {
            item_id: string;
            order: number;
            kind: "thinking";
            text: string;
          }
        | {
            item_id: string;
            order: number;
            kind: "tool";
            call_id: string;
            lifecycle: "started" | "succeeded" | "failed" | "incomplete";
            tool_name: string;
            argument_preview?: string | null;
            result_summary?: string | null;
            error_summary?: string | null;
            duration_ms?: number | null;
          }
      >;
    }
  | {
      version: 1;
      availability: "legacy_unavailable";
      reason: "ordering_unavailable";
    };
```

- `items[].order` 唯一非负整数，数组升序；连续 Thinking delta 可合并为单个历史 Thinking item（相对 Tool 位置不变）。
- 非 assistant 行：`assistant_run_trace` 恒为 `null`（统一行为）。
- assistant 行无存储投影（旧行 / wezterm bridge / 非 chat 执行等未记录 trace 的路径）→ `legacy_unavailable`（不根据 `reasoning_content` + `tool_calls` 推断交错）。
- 新 trace-capable run 即使空（无 thinking/工具）也返回 `available` 且 `items: []`。
- managed-runtime 仅在 `completed` 时随 canonical assistant Message 持久化该投影；`stopped` / `failed` 不创建或持久化 assistant Message，也不新增后端持久化字段。Desktop 只在当前页面保留 stopped 的已发生轨迹作为 noncanonical trace-only 投影，并清除 partial content/thinking；刷新或重新进入会话后该投影丢失，不由 backend/localStorage 重建，无 trace 时不保留空行。此行为不改变 API shape。
- 投影上限：200 items；序列化 JSON ≤ 64 KiB（按含 `"truncated": true` 指示位的**最终负载**计量，指示位本身计入预算）；超限截尾并附加安全指示符 `"truncated": true`（frozen §3.5 要求的显式截断指示，为 DTO 的唯一 additive 可选字段；前端需归一化）。
- 读取兼容：合法 Recorder 输出经 MessageSerializer 原样回传（round-trip 不变，不解析/不重写/不重新授权历史工具）；仅做根级 fail-closed 兼容检查——非 dict / `version != 1` / `availability` 不符 / `items` 非 list 的存储值回落 `legacy_unavailable`。
- `reasoning_content` 与 `tool_calls` 字段语义不变。

### 1.3.2 client_turn_id — ordinary send 的乐观行相关性（V4，additive）

**请求字段：** `POST /api/agents/chat/<session_id>/` 可选 body 字段 `client_turn_id`（UUID 字符串）。前端在每次 ordinary send 派发前生成一个（每次 POST attempt 一个值），与本地乐观临时行共享同一值。

- 缺省保持兼容：不带该字段的 POST 行为不变，本次创建的 user 行 `client_turn_id = null`。
- present-but-empty / 非字符串 / 非法 UUID → `400 {"code": "invalid_client_turn_id", "error": "..."}`，发生在会话偏好写入、Message 落盘、runtime 预留、附件 finalization 与 generation 之前。
- 与 `edit_message_id` 同时出现 → `400 {"code": "client_turn_id_not_allowed_for_edit", "error": "..."}`：edit/regenerate 不创建新的 ordinary optimistic user 行，因此不接受该字段。
- 同一 UUID 已绑定过其他消息 → `409 {"code": "client_turn_id_conflict", "error": "..."}`，不重放为幂等成功、不静默改派；数据库层非 NULL 唯一约束是并发下的最终兜底（任何情况下都不会出现第二条绑定行）。

**持久语义：** 合法 ordinary send 把该 UUID 绑定到本次真正创建的 canonical user `Message`：direct/provider 的文本行与附件（audio）锚点行、以及 managed/subscription-runtime 在原子 user-message创建 seam 内的 user 行同规则。assistant/system/developer 行、历史行、edit/regenerate 与其他 Message 生产者（bridge / groupchat / background / push 等）恒为 `null`（由数据库 check 约束强制，不是前端约定）。

**读取字段：** history `GET /api/agents/chat/<session_id>/`（分页与 legacy 全量数组共用 `MessageSerializer`）的消息行新增只读字段：

```ts
client_turn_id: string | null
```

已绑定 user 行返回该 UUID 的 canonical 字符串；未绑定/旧行/非 user 行返回 `null`。前端只在 `role === "user"` 且该值与本轮乐观行精确相等时抑制乐观行；不得用正文/时间戳/附件/`index_in_session` 推断对应关系。

**明确不包含：** 不新增 SSE/poll 事件、响应头或 async ACK；async `message_id` 仍是 opaque token，不是消息身份；不引入幂等重放协议、history gate 或发送前历史就绪门。

### 1.3.3 Managed Runtime regenerate — 用户确认放弃旧执行

V4 重新生成仍使用现有 Chat POST 形状：选择 managed/subscription-runtime endpoint，并传入持久化 user Message 的 `edit_message_id`；纯 redo 的 `content` 可为空，编辑后重试则传新正文。不新增请求字段。

该动作表示用户明确放弃该 user Message 的旧回复或未决执行，只接受当前 canonical 上下文下的新执行。后端保留并复用同一条 canonical user Message，不创建重复 user 行；旧 RuntimeTurn 保留为审计历史。若旧请求可能已抵达 provider（包括 `indeterminate` / `recovery_required`），后端须先验证退役旧 generation，再创建 N+1 generation：replacement bootstrap 严格结束于目标 user Message 之前，目标正文仅作为新 TurnRequest 的 current input 发送一次。退役失败或结果不确定时不得 supersede 旧 turn、不得创建 replacement、不得发送重试。

Runtime regenerate 当前仅支持 text-only 目标；目标 Message 自带附件时在 canonical edit/truncate 之前显式拒绝。Direct/API edit/regenerate 语义不变。

### 1.3.4 voice_tool_error — `send_voice_msg` 失败投影（CP-C，additive）

**SSE 事件**：既有事件不变，新增一个事件类型 `voice_tool_error`：

```json
{
  "position": 0,
  "error_code": "generation_timeout"
}
```

- 只承载 bounded、frontend-safe 的 `error_code`（snake_case 安全词表，例如 `generation_timeout` / `synthesis_failed`）；**不含** `content` / `style` / provider 原文 / key / 路径。
- `position` 只在同一 assistant turn 已通过参数/权限校验、实际进入 render 的 `send_voice_msg` attempts 内从 0 递增；failed synthesis 在 direct 路径立即发出、Runtime 路径在 terminal 收口前发出；同一 turn + position 的重复帧幂等（客户端保留首个 code，不重复显示）。参数 validation failure 只返回 bounded FR，不分配 attempt position，不发本事件，也不产生 durable row。
- 失败合成**不产生** audio attachment / transcript：Desktop 在 assistant 行只渲染安全失败文案（`send_voice_msg 调用失败` + code），不创建 audio player、不显示任何被截断的 tool 参数；completed Message 存在时改由 durable `voice_tool_errors[]` 提供同值，live 与 durable 按 turn/position 去重。render 成功后的本地 artifact publish/transaction failure 走 terminal generic system error 并整体回滚，不伪造 positioned `voice_tool_error` 或 durable failed outcome；内部安全码 `artifact_publish_failed` 不进入这两个 positioned 投影。
- 只承载 `send_voice_msg` 的失败（#176）：inline `<speak>` 失败不发本事件，也不进 `voice_tool_errors[]`，见 §1.5.0 `inline_speaks[]`。
- 完整 voice player、播放结束后的 transcript 展示与通知行为不属于本事件，留给后续 checkpoint；本事件不扩张既有 `assistant_trace` DTO。

### 1.3.5 collection_items — 人侧带回藏品（#61 CP-B2，additive）

**请求字段：** `POST /api/agents/chat/<session_id>/` 可选 body 字段 `collection_items`（正整数藏品 id 列表）。缺省或 `[]` 行为不变。

- 形状：必须是 JSON list，元素为正整数；bool、0、负数、字符串、对象、非整数一律非法。重复 id 按首次出现折叠，折叠后的顺序即卡片顺序；去重后最多 5 个。
- 形状校验先于通用空请求门：合法非空列表本身即可发送（`content` 可为空，即 card-only 回合）。
- 仅 G045 会话可带；`edit_message_id`（edit/regenerate）不得携带新卡。
- 整请求错误：在偏好写入、Message 落盘与任何预留之前返回 `400 {"code","error"}`，不含 `item_id`：
  - `collection_bring_invalid`（形状非法或非 G045 会话）；
  - `collection_bring_too_many`；
  - `collection_bring_unsupported_with_edit`。
- 逐项错误：预检阶段返回 `422 {"code","message","item_id"}`，零写入（原件损坏/缺失时仅如实把 StoredAsset 标为 missing）：
  - `collection_bring_item_not_found`；
  - `collection_bring_original_unavailable`；
  - `collection_bring_empty_text`。
- 接受后（HTTP 已返回流）才发现的同三种逐项失败，以 SSE `error` 事件 `{code, message, item_id}` 报出，绝不表现为 `internal_error`；该回合整体回滚，不留半成功的消息、卡片、附件或计数。
- 成功：新 user Message 与其全部卡片（`presentations[]` 的 `collection_card` 项，见 §1.5.1）、图片/音频/文档原件副本（各卡认领的 `media`，`source="collection_item"`）以及每张卡一次 `show_count` 同时落地；`Message.content` 只存正文，永不含藏品文本或标签。STOP 或生成失败不撤销已接受的 user 行与卡片。
- 重新生成（`edit_message_id` 指向已带卡的 user 行）原样重放已持久化的卡，不新建卡/附件/副本，不再计数。

### 1.4 Superior Session — Agent 自主调度

**POST /api/agents/sessions/init/** — 创建 Conversation（Standard / Superior(g045) 通用）

可选 additive 字段：`tags: string[]`、`session_prompt: string`（规则见 §1.2）。不从 project 自动继承 tag（预填由前端完成）；tag 冲突 / 非法 → 400 且不创建会话。

201 成功响应（P1A-B0 frozen contract）：

```json
{
  "msg": "会话已建立，权限已锁定。",
  "data": {
    "conversation_id": 88,
    "session_id": 88,
    "session_name": "新会话"
  }
}
```

| 字段 | 类型 | 说明 |
|---|---|---|
| data.conversation_id | int | **canonical**：新建 Conversation 的唯一持久本地容器身份（= Conversation.id）；新消费端必须使用此字段 |
| data.session_id | int | **已废弃兼容别名**（= conversation_id）；仅为既有 V3 消费端保留，无独立持久语义，新代码禁止使用 |
| data.session_name | string | 会话名称 |

**GET /api/agents/chronicle/** — Superior Chronicle 日志列表

| 字段 | 类型 | 说明 |
|---|---|---|
| id | int | |
| preset | int | AgentPreset ID |
| preset_name | string | |
| event_time | datetime | |
| content | string | 自然语言摘要 |
| scope | string | public / private |
| kind | string | 日志类型 |
| message | int \| null | 关联消息 ID（highlight 等路径写入） |
| keywords | [string] | |
| modified_at | datetime | 只读，最后修改时间 |

**POST /api/agents/registers/<pk>/ack/** — 标记 Register 通知已读

### 1.5 Conversation Attachments — 会话附件

**POST /api/agents/conversations/<pk>/attachments/** — 上传文件/图片（multipart `files`）

部分或全部成功返回 201；全部失败返回 422。两种状态都返回与输入文件同序、等长的
`results`。`attachments` / `failures` 是兼容字段，由 `results` 派生。

```json
{
  "attachments": [{"id": 12, "display_name": "ok.jpg", "mime_type": "image/jpeg"}],
  "failures": [{
    "input_index": 1,
    "display_name": "failed.jpg",
    "mime_type": "image/jpeg",
    "stage": "upload",
    "code": "attachment_upload_failed",
    "message": "图片上传失败",
    "reason": "图片上传失败",
    "diagnostics": [{
      "stage": "upload",
      "code": "attachment_upload_failed",
      "level": "error",
      "message": "图片上传失败",
      "input_variant": "preprocessed"
    }]
  }],
  "results": [
    {
      "input_index": 0,
      "status": "ok",
      "attachment": {"id": 12, "display_name": "ok.jpg", "mime_type": "image/jpeg"},
      "diagnostics": []
    },
    {
      "input_index": 1,
      "status": "failed",
      "attachment": null,
      "diagnostics": [{
        "stage": "upload",
        "code": "attachment_upload_failed",
        "level": "error",
        "message": "图片上传失败",
        "input_variant": "preprocessed"
      }]
    }
  ]
}
```

- `status`: `ok | ok_degraded | failed`
- `diagnostics`: 按处理顺序排列；可同时含 preprocess warning 与 upload error
- `input_variant`: `preprocessed | original`
- `detail` 是服务端诊断字段，HTTP 响应永不输出
- 422 额外包含 `"error": "all attachments failed"`，同时保留完整
  `attachments: []`、`failures` 与 `results`

**音频上传（PWA 录音）**：multipart 含 `audio/*` 时，请求必须携带 `model`（当前 main model name）与 `endpoint`（Endpoint ID），后端经 `resolve_chat_execution_target()` 解析 main target。direct target 保持 provider audio ability/transport 预检；managed subscription Runtime target 按 Runtime 当前轮附件表预检，Phase 1 接受 WAV（`audio/wav` / `audio/x-wav` / `audio/wave`）与 WebM audio（含 `audio/webm;codecs=opus` 参数形式），单文件上限 20 MiB。audio preflight 稳定 diagnostics：

- `audio_target_required` — 缺 model/endpoint 或 target 解析失败
- `audio_model_unsupported` — target 缺 `audio` ability 或可用 audio transport（普通发送与 compose upload 均只要求 `inline_audio`，`file_uri` 不计入一般音频能力；cache_reuse / 显式 Cache Send 需 cache-compatible `file_uri` + `remote_reference`；不会因文件大自动改走 `file_uri`，超 provider inline 上限显式拒绝。前端录音 gate 同口径：direct Endpoint 需 `inline_audio`，managed_runtime 走自有握手，#134）
- `audio_mime_unsupported` — direct target 的 MIME 不在 provider audio allowlist（支持 WebM/Opus、MP3、WAV、AAC、FLAC、OGG、M4A 等主流音频格式）
- `runtime_attachment_type_unsupported` — managed Runtime target 的 MIME 不在 Phase 1 表
- `runtime_attachment_too_large` — managed Runtime target 的单个音频超过 20 MiB

*注：已移除旧有的 10 MiB 大小门禁，统一采用临时文件分块落盘；文件大小不作为降级到 Files API 的触发条件。*

**多模态传输策略与 Explicit Cache Promotion**：
- **普通发送（Ordinary Send）**：所有受支持模态附件（文本/代码、PDF 二进制文档、图片、音频等）严格走请求级内联传输（`inline_text`、`inline_document`、`inline_image`、`inline_audio`），任何文件大小均不触发 Provider Files API。
- **显式 🧊 Cache Send（`force_cache_rebuild`）**：仅在用户显式触发 Cache Send 时，附件提升为 Provider File 引用（如 Gemini `file_uri`），并连同历史上下文冻结进 Remote Context Cache。Cache 命中轮次中，已被 Cache 覆盖的附件 Part 在发送时自动从当前轮 Part 5 剔除；已冻结在活跃 Cache 中的附件禁止单体物理删除。
- **Managed Runtime 当前轮附件（握手声明）**：订阅 Runtime 的当前轮附件能力由 Runtime 握手声明——`GET /v2/health` 的 `capabilities` 必须包含 `turn_attachments`（exact-list 校验即握手，mixed-version 不受支持）；`Endpoint.attachment_transports` 保持 `()`，不得据 transport 表或静态配置假定 managed endpoint 支持附件。Phase 1 接受 PNG/JPEG/WebP、`text/plain`（`text/markdown` 规范化为纯文本）、WAV 与 audio WebM；PDF/GIF/HEIC/MP3/M4A/OGG/CSV/JSON/HTML、`application/octet-stream` 与 `video/webm` 仍拒绝。只有本轮存在图片时才要求所选 model 具备 `vision`，否则以 `runtime_attachment_capability_unavailable` 同步拒绝、不创建 provider 输入。

成功/失败响应均不暴露 `storage_path`（HTTP formatter 仅输出前端契约字段，不输出 PC 路径）。

**客户端字段收口（2026-10-01）**：`GET /api/agents/conversations/<pk>/attachments/` 列表行与 legacy
JSON mount（`POST` 携带 `{"storage_path": ..., "display_name": ...}`）的**成功响应**同步移除
`storage_path` 回显；`SessionAttachment.storage_path` 仅作服务端内部字段保留（DB 字段不变），
客户端删除 / 预览 / 上传 / 发送给模型一律使用 opaque `id`，不依赖浏览器拿到路径。

**GET /api/agents/conversations/<pk>/attachments/<id>/content/** — 流式返回本地原件（audio / allowlist 图片）

- 可服务 MIME 由后端 `session_content_mime_servable` 统一判定：`audio/*`（历史行为不变）与图片 allowlist
  `image/png` / `image/jpeg` / `image/gif` / `image/webp`；`image/svg+xml`（active content）及其它 MIME 一律不可服务
- attachment 必须属于该 conversation；文件存在时 200（存储 MIME + `inline` disposition + `Cache-Control: private`）；
  图片响应额外携带 `X-Content-Type-Options: nosniff`
- missing / 已软移除（#83）/ 非可服务 MIME / 跨会话 / 文件缺失 → 稳定 404 `{"error": "附件不存在"}`，响应不出现 `storage_path`
- canonical `MessageSerializer.attachments[]`：session 行中 audio 与 allowlisted 图片给出上述同源 `content_url`，
  其余（SVG/PDF/文本等）为 `null`；前端渲染/播放使用 `content_url`，不使用 provider `file_uri`
- `MessageSerializer.attachments_meta[].content_url`：audio 附件为上述同源 URL，其余附件为 `null`（legacy audio-only 语义不变）
- **canonical `attachments[]` 图片 `content_url`（V4，additive）**：canonical ready 展示行（`kind="image"`）可提供同源 `content_url` 供缩略图/灯箱渲染；前端对 canonical `content_url` 仅接受同源 `http/https`（跨源、协议相对与 `file:`/`data:` 等一律拒绝），拒绝或加载失败时按顺序回退到已验证的 legacy `file_uri`（每个候选至多尝试一次），两者均不可用/失败时呈现文件名失败卡片且绝不生成 `<img src>`。legacy `file_uri` 维持既有校验（`http/https`，允许 HTTPS 远端源）；同源限制只适用于 canonical `content_url`。本项不改变上一行 `attachments_meta[].content_url` 的 audio-only 语义。**（后端已交付，2026-10-01）** session 用户图片（PNG/JPEG/GIF/WebP）现在在 canonical `attachments[]` 行输出上述同源 `content_url`，由 `GET /api/agents/conversations/<pk>/attachments/<id>/content/` 以 `inline` + `nosniff` 提供；`image/svg+xml` 与其它 MIME 仍投影 `null` 且 content 端点稳定 404。

**DELETE /api/agents/conversations/<pk>/attachments/delete/** — 单个附件移除（body `{source, id}`）

**软移除（#83）**：`source: "user"` 的删除是软移除——写 `removed_at`，`SessionAttachment` 行与 `Message.attachment_ids` 保留留痕，不删原件、不级联藏品 provenance。
- 首次移除成功 → `204`；行不存在、或已移除再次 DELETE → `404 {"error": "附件不存在"}`（不做幂等成功）。
- 附件冻结在活跃 context cache 中 → `409`（`frozen_in_cache: true`），零副作用：数据库与 tool_collection 注册表均不变。
- 移除后：输入附件列表 GET 不再返回该行；内容端点 404；任何端点 / 引擎不再读取其字节；不可恢复。
- 消息读模型：canonical `attachments[]` 与 legacy `attachments_meta[]` 中该附件仍按原位置出现，带 `removed: true`，`content_url` 为 `null`（`attachments_meta` 的 `file_uri` 亦为 `null`，canonical `provenance_id` 为 `null`）；未移除行 `removed: false`。前端渲染「类型 + 文件名 + 已移除」提示，无打开 / 播放 / 下载入口。
- 模型侧：后续请求在原消息正文后看到 `<type> <name> removed` 文本标记，不再收到附件内容。

### 1.5.0a delivery_state — 消息送达状态（#176，additive）

`MessageSerializer` 每条消息只读返回 `delivery_state: "" | "queued" | "admitted"`：

- `""`：普通消息、全部非 user 消息与历史消息。
- `"queued"`：禁言期内发出、已在时间线中、模型尚不可见的 user 消息。
- `"admitted"`：曾经排队、解禁后进入历史的 user 消息；单向，不会退回 `"queued"`。

### 1.5.0 inline_rolls[] — assistant 骰点结果（#130 CP2）

`GET /api/agents/conversations/<cid>/messages/` 与单条消息读模型每条消息 additive 返回 `inline_rolls`：

```ts
type InlineRoll = { tag_index: number; expression: string; dice: number[]; total: number };
```

- 只有 assistant 消息有值（user 消息恒为 `[]`），按 `tag_index` 升序。`tag_index` 是该条正文中被接受的顶层行内标签的序号（与共享解析器用例表 `inline_tags/tests/parser_cases.json` 的 `index` 同义），前端按它把结果对到第 N 个 `<roll=…>` 骰子 chip；找不到对应结果时 chip 显示未出结果态。
- user 发出的 `<roll=…>` 在发送时由后端就地写成 `<roll=…><roll_result expr by="human" dice total>` 存入正文；assistant 未固化的骰点在下一次普通发送时以 `<roll_result by="ai" …>` 按源序拼接到 user 正文**开头**，空一行后接用户原文（重生成 / 编辑不触发）。#176 前落库的正文仍是 `by="user"` / `by="assistant"` 且位于末尾，前端同样识别；未知 `by` 仍算一个标签（不影响后续 `tag_index`），只是不归到任何一方名下。

### 1.5.0b inline_speaks[] — 行内 `<speak>` 语音状态与重试（#176 Phase B / Desktop C2，additive）

wire 权威：后端仓 `Plan/spec/InlineTags_CrossRepo_Contract.md` v2 §9–12。消息读模型每条消息有 `inline_speaks[]`（非 assistant 行恒为 `[]`，按 `tag_index` 升序）：

```ts
type InlineSpeakAttempt = {
  tag_index: number;               // 与 presentations[].inline_tag_index、inline_rolls[].tag_index 同一计数
  status: "rendered" | "failed" | "retrying" | "unrendered";
  error_code: string | null;       // 仅 failed 非空
  retryable: boolean;              // unrendered 恒 true；rendered / retrying 恒 false
};
```

- 只有 `rendered` 在 `presentations[]` 里有对应 `voice` 项。`unrendered` 是读时派生（闭合且可合成、但既无尝试也无语音），不落库。不符合上述配对的项前端逐条丢弃。
- 未闭合、空白或超长、嵌在**已闭合** `<spoiler>` 内的 `<speak>` 与非 G045 会话没有对应项。

**POST /api/agents/conversations/<pk>/messages/<message_pk>/speak/<tag_index>/retry/** — 空请求体；合成该段持久化正文，不开模型轮次、不改正文。

| 状态 | 响应 |
|---|---|
| 200 | `{status: "rendered", inline_speak, presentation}`；已有语音时同样返回，不重复合成 |
| 422 / 500 / 502 / 503 / 504 | `{status: "failed", code, error, inline_speak}`，失败已落库 |
| 500 `artifact_publish_failed` | `inline_speak` 可为 `null`：失败未能落库，前端不得自造状态，须重新读取消息 |
| 422 `voice_not_eligible` / `speak_tag_not_closed` / `invalid_speak_content` | `{code, error}`，零写入 |
| 409 `speak_retry_in_progress` / `speak_retry_superseded` / `conversation_deleting` | `{code, error}` |
| 409 `speak_content_changed` | `{code, error, inline_speak}`，`inline_speak` 可为 `null` |
| 404 `not_found` | `{code, error}` |

**前端呈现**（原位，不进底部媒体排）：

| 条件 | 显示 |
|---|---|
| 流式未闭合 / 流式已闭合 | “正在说话…”（正文遮蔽）/ “正在合成语音…” |
| 持久未闭合 | 去掉标签头，已收正文按普通 Markdown 显示；纯空白不占位 |
| 有对应 `voice` | `AudioPlayerBubble` |
| `failed` | 中文主文案（契约 §12.1）+ 弱化的 `code: <error_code>` 行；`retryable` 时有“重试” |
| `retrying` | “正在重新合成…”；可见且空闲时每 2s 重读消息，满 65s 停止并提供“重新合成” |
| `unrendered` | “语音尚未生成 · 点击合成” |
| 其它 | 静态“语音不可用” |

前端从不自动重发合成请求。

### 1.5.1 presentations[] — 消息呈现管理门（#84，替换旧 assistant_artifacts[] / collection_shows[]）

`GET /api/agents/conversations/<cid>/messages/` 与单条消息读模型的每条消息有 `presentations[]`：后端管理门按 owner 登记的 **surface** 决定这条消息下呈现什么，前端按 surface 选组件。旧字段 `assistant_artifacts[]`、`collection_shows[]` 已移出契约（无兼容双字段）；`attachments[]` / `attachments_meta[]` 只保留 **user 输入附件**语义（`SessionAttachment`），不再含任何 `message_attachment` 行。

```json
[
  {
    "key": "assistant_artifact:31",
    "surface": "image",
    "owner": "agy_generate_image",
    "position": 0,
    "label": "生成的图片",
    "card": null,
    "media": {
      "ref": { "type": "message_attachment", "id": 88 },
      "kind": "image", "source": "agy_image", "status": "ready", "position": 0,
      "display_name": "image-0.png", "mime_type": "image/png", "file_size": 2048,
      "content_url": "/api/agents/conversations/95/message-attachments/88/content/",
      "duration_ms": null, "error_code": null
    },
    "collectible": true,
    "inline_tag_index": null
  },
  {
    "key": "user_collection_show:12",
    "surface": "collection_card",
    "owner": "user_collection_show",
    "position": 0,
    "label": "从藏品馆带回 · 文本 #34",
    "card": { "item_id": 34, "item_kind": "text", "title": "从藏品馆带回 · 文本 #34", "detail": "收藏理由：……", "text": "完整文本快照" },
    "media": null,
    "collectible": false,
    "inline_tag_index": null
  }
]
```

- **字段**（每项固定 9 键）
  - `key`：稳定去重键，`assistant_artifact:<id>` 或 `user_collection_show:<id>`。
  - `surface`：`image | voice | collection_card`。未知 surface 前端丢弃该项，不影响同消息其它项。
  - `owner`：assistant 侧为 registry producer（`agy_generate_image`、`send_voice_msg`、`collection_bring_back`、`collection_wakeup_bring_back`）；user 侧恒为 `user_collection_show`。
  - `position`：owner 内序号（从 0 起）。
  - `label`：image 为 `生成的图片`、voice 为 `语音消息`、collection_card 为卡片 `title`；用作 alt / 收藏菜单名。
  - `card`：**恒在**；仅 `collection_card` 为 `{item_id, item_kind, title, detail|null, text|null}`，其余 surface 为 `null`。`title` 恒为 `从藏品馆带回 · <文本|图片|音频|文档> #<item_id>`（按 descriptor `item_kind`）；`detail` 仅非空的 `收藏理由：…`（不截断）；`text` 仅 text 卡为完整快照。两侧同一份共享渲染（`show_descriptors.project_human_card`）。
  - `media`：owner 认领的挂载附件，形状与原 canonical 附件行相同（`ref / kind / source / status / position / display_name / mime_type / file_size / content_url / duration_ms / error_code`），只在 ready 且 kind 属于该 surface 时内联。
  - `collectible`：Alicia 可否从收藏菜单收藏此项（#74）。取自 producer registry：`send_voice_msg`、`agy_generate_image` 为 `true`；带回卡（`collection_bring_back*`）与 user 侧 `user_collection_show` 恒为 `false`。`true` 时以 `{"type":"assistant_artifact","artifact_id":<key 中的 id>}` 收藏（§13.3）。
  - `inline_tag_index`（#130 CP5，additive）：`voice` 项若由该 assistant 正文中的 inline `<speak>` 产出，为该标签的 `tag_index`（非负整数，与 `inline_rolls[].tag_index` 同一计数）；`send_voice_msg` 语音与其它 surface 恒为 `null`。前端：正文里同 index 的闭合 `<speak>` 卡用这条语音的播放器替换占位，并从底部媒体排移除；正文中没有该 index 的闭合 speak 则仍留在底部媒体排（#176 起编辑会同时移除失效语音）。非法值按 `null` 处理。
- **fail closed**：`image` / `voice` 的媒体不 ready 或缺失 → 整项不出；`collection_card` 无 ready 媒体仍出卡，`media=null`（text 卡恒为 `null`）。未登记 producer 的 Artifact、无 owner 的历史挂载附件（早于 Artifact 建设的 `voice_msg` / `agy_image` 等）留在库里但**不投影**，不追溯。
- **每个媒体恰好出现一次**：只在认领它的那一项 `media` 里；不再从 `attachments[]` 渲染。
- **排序**：assistant 行按 `(position, producer, id)`；user 行按 `position`。非 assistant/user 行恒为 `[]`。
- **descriptor 不给人看**：图片描述、语音正文、藏品来源/原时间/客观描述等只留在 descriptor 与模型 continuity，备作续写与日后收藏描述；image 无任何描述文本框。
- **批量**：列表投影至多两次查询（assistant / user 各一），与历史长度无关。
- **各 surface 的前端呈现**
  - `image`：只显示图片（复用附件缩略图/灯箱与同源 `content_url` 规则）。
  - `voice`：复用语音播放器 `AudioPlayerBubble`（底部媒体排由 `MessagePresentations` 渲染；带 `inline_tag_index` 且正文显示该 speak 卡时，同一播放器改由 speak 卡 `InlineTagView` 内联渲染，替换占位）；自然播放结束后按需拉 transcript（见 §12「voice attachment transcript」），资格由 voice surface 显式给出。
  - `collection_card`：沿用藏品卡渲染；有 `media` 时原件（图片/音频播放器/文件卡）只渲染一次，与同条消息其它媒体同排于卡片之上（沿旧布局）。藏品音频不是语音：不拉 transcript，也不进 `voice_tool_errors[]`。超出媒体白名单的图片/音频（如 HEIC、M4A）为 `kind="file"`，经 content 端点以 `attachment` 下载；document 恒为 `file`。
  - 只有 `presentations[]` 而正文为空的消息（如唤醒带回的 Prime assistant 消息，`platform="PushService"`）不得显示“空消息”。
- **端点**：媒体字节仍由 `GET /api/agents/conversations/<cid>/message-attachments/<id>/content/` 与 `.../transcript/` 服务；旧 `GET /api/agents/conversations/<cid>/messages/<message_pk>/attachments/`（D3）已删除，404。
- **AGY 生成图**（`agy_generate_image`）：图片与 `pending` Artifact 在 assistant finalize 同一事务内落地；提交后后台单 worker 调 `vision_helper` 一次（60 秒，不重试）写 descriptor 描述，仅供模型 continuity；进程中断留下的 `pending` 永久保持。
- **语音**（`send_voice_msg`）：failed 合成不建 Artifact，继续由 `voice_tool_errors[]` 投影失败。回合 stopped / failed 时已生成的语音随 assistant 行保留（Direct 与 AGY 一致，#130 D-D）。inline `<speak>` 的语音同为 `send_voice_msg` owner，`position` 排在同轮 `send_voice_msg` 之后，带 `inline_tag_index`；嵌在闭合 spoiler 内以及未闭合的 `<speak>` 不产语音；未闭合 `<spoiler>` / `<pin>` 之后的闭合 `<speak>` 照常合成（#176）。其失败只进 `inline_speaks[]`（§1.5.0b）。
- **藏品带回**：`collection_bring_back`（live Direct / AGY，随该轮 assistant 回复落地；stopped / failed 时已生效的卡同样保留，只有零产出的回合不建行，#130 D-D）；`collection_wakeup_bring_back`（唤醒当场投递正文为空的 Prime assistant 消息）；人侧带回（§1.3.5）为 user 行的 `UserCollectionShow` 快照：藏品之后被编辑或删除，已发送的卡与原件副本不变。人侧带回只增加 `show_count`，从不增加 `view_count`；每张卡在发送当轮模型输入中恰好一次，之后每条历史投影（raw/hot、cache buffer、Runtime bootstrap/rebase、continuity delta）恰好一次；重新生成原样重放，不再计数。
- **模型历史契约**（后端内部，不改 API shape）
  - API 自管历史（Direct Gemini/DeepSeek 等，含消费 AGY 历史的会话）：在产物之前最近的 user 消息下附加 `<assistant_artifact>` 第二名单。voice 携带原始 spoken content；image 携带描述或“画面描述暂不可用”，按装配时的当前状态读取。有 Artifact 的 voice 不再重复输出 legacy `<voice_message>`。
  - Runtime（AGY）bootstrap/rebase/continuity delta：不输出 Artifact 第二名单；`<voice_message>` 新旧语音照常投影。Runtime wire、manifest、`RuntimePresentation` schema 与 prefix digest 都不变。
  - `collection_bring_back` 属 user 锚第二名单（同 voice/image 规则）。`collection_wakeup_bring_back` 例外：anchor 为空，continuity 投影在它自己的 assistant 消息上（`<voice_message>` 之后），API 自管历史（raw/hot 或 cache buffer，二者之一）与 Runtime 新 session bootstrap/rebase 的长首条历史都恰好出现一次；continuity delta 不接；canonical `Message.content` 不写。
- **推送预览**（§8）：正文优先；无正文时任一 `voice` 项 → `<Agent 名> 给你发来了一条语音消息`；否则第一项：`image` → `生成了图片`，`collection_card` → 卡片 `title`。无正文且无可见项的回复不可见、不入推送。

### 1.6 Conversation Cache — 上下文缓存

**GET /api/agents/conversations/<pk>/cache/** — 查看缓存状态

**POST /api/agents/conversations/<pk>/cache/renew/** — 重建缓存

**POST /api/agents/cache/invalidate/** — 手动失效缓存

### 1.7 Branch — 对话分支

**POST /api/agents/conversations/<pk>/branch/** — 从指定 HistoryChunk 分支

---

## 第二篇  记忆 (Memory)

### 2.1 Knowledge Fragments — 知识片段

**GET /api/memory/knowledge/** — 支持 `?topic=<value>` 与 `?project=<id>` 过滤；反序列化为裸数组（后端视图的 `page_size` 声明未激活，无分页）

```json
[{
  "id": 1, "uid": "note-123", "title": "My Note",
  "topic": "scope", "status": "active", "source_type": "obsidian_md",
  "tags": ["deep", "note"], "keywords": ["k1", "k2"],
  "abstract": "...", "project": 1,
  "created_at": "...", "updated_at": "..."
}]
```

**GET /api/memory/knowledge/<pk>/** — 单个片段

**PATCH /api/memory/knowledge/<pk>/** — 仅 `abstract`(string) 与/或 `keywords`(string[])

- 返回 `{"msg": string, "updated": string[]}`；`updated` 列出实际落库字段
- **abstract 会先 `strip()`**：strip 后与当前存储值相同 → 不入库、`updated` 不含 abstract、**不启动后台线程**；仅当 strip 后仍有差异才写入并**异步触发重向量化**（后台线程调用 embedding provider）
- 前端只能呈现「已保存 + 后台索引刷新已启动」当 `updated` 实际含 abstract 时；不得声称重向量化已完成
- keywords 非数组 → 400 `{"error": "keywords 必须是数组"}`；不存在 → 404 `{"error": ...}`

### 2.2 Memory Plasmids — 记忆质粒

**GET /api/memory/plasmids/**

Query: `preset_id`（必填），可选 `scope` / `type` / `tacit` / `inside_joke` / `is_processed`。`is_processed`
为兼容筛选：`true` 等价于 `processing_status=ready`。
`type` 取 `protocol | fiction | experience | trait | fact`，或 `null`（筛未标注）；`tacit` / `inside_joke`
只接受 `true` / `false`（不区分大小写）。非法值 → 400；已退役的 `source` 参数出现即 400（#131）。

```json
[{
  "id": 1,
  "preset": 6,
  "conversation": 1,
  "message": null,
  "type": "fact",
  "tacit": false,
  "inside_joke": false,
  "content": "Always use dark mode",
  "scope": "global",
  "tags": ["preference"],
  "trigger_words": ["dark mode"],
  "weight": 1.0,
  "processing_status": "ready",
  "processing_error": "",
  "processing_attempts": 0,
  "last_processed_at": "...",
  "is_processed": true,
  "created_at": "...",
  "updated_at": "..."
}]
```

`processing_status`: `pending | processing | ready | failed`。只有 `ready` 会进入召回；
`is_processed` 是只读兼容字段。embedding 与正文 hash 不对前端暴露。

**POST /api/memory/plasmids/** — 手动创建：
`{preset_id, content, scope?, tags?, trigger_words?, weight?, type?, tacit?, inside_joke?}`。即使提供 scope，创建后也先
进入 pending，embedding 成功后转为 ready。`type` 为 null / `""`（存为 null）或五个合法值之一；`tacit` / `inside_joke`
必须是 JSON 布尔，缺省 `false`。请求体含 `source`、非法 `type` 或非布尔先验 → 400。
`trigger_words` 写入规则：逐项 trim 后按顺序去重；任一项为空白或超过 30 字符 → 400；去重后须为 `[]` 或 1–5 项（> 5 → 400）。
请求体含旧键 `trigger_keywords` → 400 `{"error": "trigger_keywords 字段已改名，请改用 trigger_words"}`（不是别名，不做映射）。

**PATCH /api/memory/plasmids/<pk>/** —
可修改 `content`（沿用现有全局条目权限）、`scope`、`tags`、`trigger_words`、`weight`、`type`、`tacit`、`inside_joke`。
`type` 传 null / `""` 清空；`tacit` / `inside_joke` 必须是 JSON 布尔（null → 400）；含 `source` → 400；旧键规则同 POST。
`trigger_words` 同 POST 规则；例外：清洗后与修改前库中值逐项同序相同时原样接受（存量 > 5 项的条目可原样回传），不传该字段时不校验已存值。
先验元数据与 scope/tags 同口径，任意 preset 的条目都可改；只有 `content` 限 preset 2（否则 403）。
修改正文会触发重新索引；只改先验或权重不会；processing 字段只读。

**DELETE /api/memory/plasmids/<pk>/**

**GET /api/memory/plasmids/tags/** — 所有标签列表

### 2.3 History Chunks — 对话压缩块

**GET /api/memory/history_chunks/?conversation_id=<id>** — 按 conversation 过滤，只返回正式父块（`is_subchunk=False, is_provisional=False`；`/api/agents/conversations/<pk>/history_chunks/` 同口径）

**GET /api/memory/history_chunks/<pk>/** / **PATCH** — `PATCH` 仅接受 `keywords`（`string[]`，非数组 → 400）

### 2.4 Memory Compaction

**POST /api/memory/compact/<session_id>/** — 触发对话压缩

### 2.5 Scope Keywords / Stop Words

**GET /api/memory/scope-keywords/** — RAG 范围关键词

**GET /api/memory/stop-words/** — 停用词列表

---

## 第三篇  核心配置 (Core)

### 3.1 GET/PATCH `/api/core/config/` — SystemConfig 单例

**GET 返回：** API key 已 masking ("****&lt;last4&gt;")、调度参数、json 字段

| 字段 | 类型 | 说明 |
|---|---|---|
| gemini_api_key / deepseek_api_key | string | masked or "" |
| maintenance_preset_ids / deep_maintenance_preset_ids | [int] | |
| active_start / active_end | time | "HH:MM" |
| deep_maintenance_weekday | int | 0=Mon |
| deep_maintenance_hour | int | 0-23（深度自检窗口起始小时） |
| deep_maintenance_end_hour | int | 0-23（深度自检窗口结束小时，必须 `> deep_maintenance_hour`，否则 400） |
| model_generate_abstract | string | |
| updated_at | datetime | |

### 3.2 GET `/api/core/models/` — 旧模型列表（兼容）

```json
[{"provider": "gemini", "id": "gemini-2.5-flash", "roles": ["main"]}]
```

**[废弃接口]** — 使用 §3.3 model-catalog。

### 3.3 GET `/api/core/model-catalog/` — 统一模型 & 端点 & Provider 目录

```json
{
  "models": [{
    "name": "gemini-2.5-flash", "family": "gemini",
    "abilities": ["fc", "vision", "grounding", "context_cache"],
    "compatible_endpoint_ids": [1, 2]
  }],
  "endpoints": [{
    "id": 1, "name": "Gemini 官方", "provider": "gemini",
    "execution_type": "direct_api", "execution_adapter": "internal_http",
    "payload_format": "gemini", "cache_transport": "remote_reference",
    "attachment_transports": ["file_uri", "inline_text", "inline_image"],
    "supports_identity_background": false,
    "runtime_attachment_mimes": [],
    "configured": true, "enabled": true, "api_key_alias": "gemini-main"
  }],
  "roles": {
    "main": [
      {"model": "deepseek-v4-pro", "default_endpoint": 1,
       "style_shadow": null, "position": 0,
       "background_endpoint": 9, "style_shadow_endpoint": null, "issues": []}
    ],
    "support": {
      "general_sub_agent": {"model": "deepseek-v4-flash", "default_endpoint": 1,
                            "background_endpoint": null, "issues": []},
      "vision_helper": {"model": "gemini-2.5-flash-lite", "default_endpoint": 2,
                        "background_endpoint": null, "issues": []},
      "grounding":     {"model": "gemini-2.5-flash", "default_endpoint": 2,
                        "background_endpoint": null, "issues": []},
      "image_gen":     {"model": "gemini-3-pro-image", "default_endpoint": 2,
                        "background_endpoint": null, "issues": []}
    }
  },
  "providers": [{
    "id": "antigravity",
    "display_name": "Antigravity Subscription",
    "execution_type": "managed_runtime",
    "execution_adapter": "subscription_runtime",
    "requires_endpoint_api_key": false,
    "base_url": "",
    "payload_format": "runtime",
    "cache_transport": "runtime_managed",
    "attachment_transports": [],
    "supports_identity_background": true,
    "runtime_attachment_mimes": ["image/png", "image/jpeg", "image/webp", "text/plain", "audio/wav", "audio/webm"],
    "supported_families": [],
    "supported_models": ["gemini-4-carbon", "gemini-helium", "gemini-4-neon"],
    "model_name_overrides": {}
  }]
}
```

`endpoints[].api_key_alias`（#149）：绑定的 ApiKey alias，未绑定为 null；只返回 alias，从不返回 Key 原文。
`supports_identity_background`（#191，`endpoints[]` 与 `providers[]`）：订阅 Runtime 是否已准入
主模型的本体后台。它只对 `managed_runtime` 有意义；直连端点恒为 false，仍可照常选作后台。
`roles` 中的线路字段与 §3.7 GET 同义；`issues` 是该 binding 自身线路配置的问题码列表
（`background_endpoint_*` / `shadow_endpoint_*` / `shadow_model_disabled` / `shadow_model_missing_fc`），
空数组表示线路合法。auto 影子（`style_shadow: null`）不展开 general_sub_agent 的问题。

`compatible_endpoint_ids` 是 backend 逐个执行 `Endpoint.configured` 与
`Endpoint.supports_model(model)` 得出的反向 projection；同一 logical model 可同时列出
多个 direct/managed Endpoint。它不是 Model-owned 关系事实，前端提交 pair 后 backend
仍会重新加载并验证。`providers` 是 Endpoint 配置 UI 的唯一 ProviderProfile 事实源，
只含非敏感 metadata，不含 Endpoint API key 正文或 Subscription Runtime token。

### 3.4 CRUD `/api/core/model-entries/` — 模型条目

**POST /api/core/model-entries/**

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| name | string | yes | 唯一 |
| family | string | yes | gemini / deepseek / openrouter / glm |
| abilities | [string] | yes | fc / vision / grounding / image_gen / thinking / context_cache |
| enabled | bool | yes | |

**thinking 边界的稳定 4xx（#112）**

`thinking_profile` 是 backend 内部的 provider 契约，不出现在任何响应字段，也不接受客户端写入：

| 触发条件 | status | code |
|---|---|---|
| 请求体出现 `thinking_profile` | 400 | `thinking_profile_not_writable` |
| POST 的 `abilities` 含 `thinking`；或 PATCH 新增/删除 `thinking` | 400 | `thinking_ability_managed_by_registry` |

`thinking` 能力与对应 profile 只能经模型注册流程（`register_model`）维护；
该接口只允许在不改变 `thinking` 存在性的前提下修改其余 abilities 与 `enabled`。
响应体形如 `{"code": ["<code>"], "message": ["<说明>"]}`。

**PATCH** / **DELETE** — 被 role binding 引用返回 409 (code: `model_in_use`)

### 3.5 CRUD `/api/core/endpoints/` — 通道端点

**POST /api/core/endpoints/** — 写字段仅 4 个：

| 字段 | 类型 | 必填 |
|---|---|---|
| name | string | yes |
| provider | string | yes | gemini / vertex / deepseek / openrouter / glm / antigravity |
| api_key_alias | string/null | no | 需要 Key 的 direct profile 使用匹配的 ApiKey alias；`requires_endpoint_api_key=false` 的 profile（managed runtime；vertex 用本机 ADC，#134）必须为 null，否则 400 |
| enabled | bool | no | default true |

以下字段由 ProviderProfile 派生，**只读**：
`base_url` / `payload_format` / `cache_transport` / `attachment_transports` /
`execution_type` / `execution_adapter`。Provider 级模型能力目录（`supported_families` /
`supported_models` / `model_name_overrides`）不再复制到每行 Endpoint 响应，统一由
§3.3 `GET /api/core/model-catalog/` 的 `providers[]` 唯一提供。Endpoint 的旧 `processor` 字段已删除；
`engines.model_registry.ProviderConfig.processor` 仅表示 legacy CLI bridge route，属于另一命名空间。

`configured` 只表示 Endpoint 本地完整性：`direct_api + internal_http` 按所属
ProviderProfile 的 `requires_endpoint_api_key` 检查是否绑定 Endpoint ApiKey（需要 key 时必须有，无需 key 时必须为 null）；
`antigravity + managed_runtime + subscription_runtime` 必须匹配 backend
ProviderProfile 传输/执行策略且不得有 Endpoint ApiKey。`enabled` 是独立开关；disabled Endpoint 即使
configured 也不会被 resolver 调用。

provider change 触发事务校验：所有引用此 Endpoint 的 role binding + shadow model
必须兼容新 profile；任一不兼容 → 400 回滚。

**DELETE** — 被引用返回 409 (code: `endpoint_in_use`)。被 binding 线路引用时（#149）body 为
`{"code": "endpoint_in_use", "detail": "该端点正作为〈deepseek-v4-pro 的本体后台〉端点使用，请先更换",
"lane_references": [{"role": "main", "model": "deepseek-v4-pro", "lane": "background_endpoint",
"owner": "deepseek-v4-pro", "lane_label": "本体后台"}]}`；`lane` 取 `background_endpoint` /
`style_shadow_endpoint`，support role 的 `lane_label` 为“后台”。`detail` 可直接展示。

### 3.6 CRUD `/api/core/apikeys/` — API Key

**POST /api/core/apikeys/**

```json
{"alias": "my-key", "platform": "deepseek",
 "key_value": "sk-xxxxxxxxxxxxxxxxxxxxxxxxxxxxa1b2"}
```

key_value write-only，响应不返回。last_four 自动提取。

**PATCH /api/core/apikeys/<alias>/** — 仅改 alias

**PUT /api/core/apikeys/<alias>/overwrite/** — 改 key_value

**DELETE /api/core/apikeys/<alias>/** — 级联删除同 key_value 所有行 + 清 SystemConfig 兜底字段

### 3.7 GET/PUT `/api/core/config/roles/` — 角色模型绑定

**GET：**

```json
{
  "main": [
    {"model": "deepseek-v4-pro", "default_endpoint": 1,
     "style_shadow": "deepseek-v4-flash", "position": 0,
     "background_endpoint": 9, "style_shadow_endpoint": 9, "issues": []}
  ],
  "support": {
    "general_sub_agent": {"model": "deepseek-v4-flash", "default_endpoint": 1,
                          "background_endpoint": null, "issues": []},
    "vision_helper":     {"model": "gemini-2.5-flash-lite", "default_endpoint": 2,
                          "background_endpoint": null, "issues": []},
    "grounding":         {"model": "gemini-2.5-flash", "default_endpoint": 2,
                          "background_endpoint": null, "issues": []},
    "image_gen":         {"model": "gemini-3-pro-image", "default_endpoint": 2,
                          "background_endpoint": null, "issues": []}
  }
}
```

`issues`（只读，main 与 support 每项都有）：该 binding 显式线路配置的问题码，顺序固定为
后台在前、影子在后，与 catalog `roles[].issues` 同源（`lane_issues`）；只含 code，不含 Key。
PUT 成功响应与 GET 同形，前端可直接用它替换缓存。

运行线路（#149）：每个 main binding 有三条线路——聊天（`model @ default_endpoint`）、
本体后台（`model @ background_endpoint`，null = 跟随前台）、影子事务
（`style_shadow @ style_shadow_endpoint`；两者皆 null = auto，走 general_sub_agent 的后台线路）。
support role 有前台（`default_endpoint`）与后台（`background_endpoint`，null = 跟随前台）两条。
main 的聊天线路（`default_endpoint`）可用直连或订阅 Runtime Endpoint（#192）；本体后台可用直连或已准入的 Runtime（#191）；影子事务与 support role 只接受直连。
各线路 Endpoint 可以是不同 provider，都要求启用、已配置且支持该模型。

**PUT** — 全量替换。全部 binding 先规划并校验，通过后才进入事务写入；任一非法 → 400，零写入。

- main 至少 1 条；4 个 support role 必须齐全
- `background_endpoint`（main 与 support 相同）：缺省 = 保留 DB 现值（新建 binding 为 null）；
  `null` = 清空（跟随前台）；有值 = 按线路规则校验
- 影子成对规则（main）：

| # | 请求 | 结果 |
|---|---|---|
| 1 | `style_shadow` 与 `style_shadow_endpoint` 都缺省 | 两列都保留（新建 binding 为 auto） |
| 2 | `style_shadow` 等于 DB 现值，`style_shadow_endpoint` 缺省 | 旧前端幂等保存，两列都保留 |
| 3 | `style_shadow: null`（或空串） | 两列一起清空（auto）；同时带非 null `style_shadow_endpoint` → 400 `shadow_endpoint_without_model` |
| 4 | `style_shadow` 是新值（与 DB 不同，或新建 binding），或同值但 `style_shadow_endpoint: null` | 必须同时给出非 null `style_shadow_endpoint`，否则 400 `shadow_endpoint_required` |
| 5 | 只给 `style_shadow_endpoint`，`style_shadow` 缺省 | 400 `shadow_model_required` |

- 影子模型必须 enabled + fc ability，且被 `style_shadow_endpoint` 支持（`shadow_endpoint_incompatible`）
- 线路错误码：`background_endpoint_{disabled|not_direct|runtime_not_supported|incompatible|not_configured}`
  （`runtime_not_supported` 只出现在 main：所选订阅 Runtime 尚未准入后台，#191）、
  `shadow_endpoint_{disabled|not_direct|incompatible|not_configured}`；另有 `endpoint_not_found`、
  `shadow_model_not_found`
- 400 body：DRF 校验错误，形如 `{"code": ["background_endpoint_disabled"], "role": ["main"],
  "model": ["deepseek-v4-pro"], "endpoint": ["9"], "message": ["..."]}`
- 旧前端（不发送新字段）保存时，后台与影子事务线路保持不变

### 3.8 Projects — 项目管理

**GET /api/core/projects/** — 裸数组，字段 `{id, name, description, prompt, work_dir, tags, created_at}`（name 为唯一必填）；列表不返回 Archived 项目

**POST /api/core/projects/** — body `{name, description?, prompt?, work_dir?, tags?}`，仅这五个受支持字段；返回 201 + 完整行

**PATCH /api/core/projects/<pk>/** — 同上五个字段（work_dir 为空字符串 = 未绑定；`tags` 整体替换）；返回完整行。project tag 只是新建会话时的预填来源，不影响会话判定；tag 规则与错误形状同 §1.2。

**GET /api/core/tags/suggest/?q=<prefix>** — tag 联想：`{"tags": ["chat", "雨夜", ...]}`。返回被会话或 project 用过、且前缀匹配（大小写不敏感，忽略前导 `#`）的 tag，并入前缀匹配的特殊 tag 候选；按名排序，至多 20 个。

**GET /api/core/projects/<pk>/delete-preview/** — 删除确认预览：

```json
{
  "conversations_to_archive": 2,
  "files": [{"id": 11, "name": "notes.txt", "size": 1024}],
  "files_total_size": 1024
}
```

预览只统计直接关联 Conversation 与上传的 `ProjectFile`，不枚举全部 Knowledge 或文件系统状况；`files[].id` 均为正整数上传文件 ID。

**DELETE /api/core/projects/<pk>/** — body `{ "keep_file_ids": [11] }`（要恢复的上传文件 ID；后端省略时按 `[]` 处理，Desktop 始终显式发送）；非整数数组或含非本项目文件 ID → `invalid_keep_file_ids`。
- `DELETE` 在项目仍拥有当前 Prime 会话时拒绝：`409` `{"error": "Project owns the current Prime conversation; transfer Prime to another conversation before deleting the project.", "code": "prime_conversation_transfer_required"}`；拒绝发生在任何文件移动或所有权变更之前，用户必须先将 Prime 转移至其他会话，项目、Conversation 归属与 Prime 状态均保持不变。同一保护也作用于 admin 删除与 ORM 删除（含 queryset，`pre_delete` 守卫）。
- 成功 204（无 JSON body）：所有 `ProjectFile` 数据行删除，选中的物理文件移入后端 `SavedFiles` 作为脱离项目的恢复文件（名称可能调整），直接 Conversation 归档到 `Archived Project` 并改由 `Archived Chat` 持有，仍存活的 Knowledge 归档到 `Archived Project`。
- 失败返回 `{error, code}`；`file_rollback_failed` 表示文件回滚不完整，不能声称文件系统未改变。

### 3.9 Project Files — 项目文件

**GET /api/core/projects/<project_pk>/files/** — 裸数组，混排两类行：

- Web 上传：`{id: int, name, file_type, type, size, file, url, preview_url, source: "web_upload", created_at}`
- Obsidian 同步：`{id: "kf_<int>", name: "<title>.md", file_type: "text/markdown", size: 0, file: null, source: "obsidian_sync", created_at}`（无 url/preview_url）

> id 仅两种已验证形态：正整数 或 `kf_<正整数>`；未知/ID 不一致的 `source` 只是展示元数据，不允许因此拒绝整行

**POST /api/core/projects/<project_pk>/files/** — multipart 上传，字段名 `file`；201 返回上传行（`source` 仅在列表接口标记）

**DELETE /api/core/projects/<project_pk>/files/<pk>/** — `<pk>` 原样透传（正整数上传 id 或 `kf_<int>` 同步 id）；成功 204（无 JSON body）；失败 `{error, code}`（如 `file_required` / `project_file_not_found` / `file_operation_failed`）

### 3.10 Tweets — 时间线推文

**GET /api/core/tweets/** — 列表（支持回复嵌套）

**POST /api/core/tweets/** — `{author: "agent:1", content: "..."}`

**POST /api/core/tweets/<pk>/reply/** — 回复推文

### 3.11 Memo — Tweet 的兼容投影（B2）

Memo 保留 Tweet 主键、历史与回复关系；旧 `/tweets/`、`/reply/`、TimelineService 和 `read_by` 不变。不新增内容编辑/删除或独立 Tag 管理 API。

Memo 对象：`{id: number, author: string, content: string, parent_id: number|null, created_at: string, tags: string[]}`。`tags` 按名称排序；创建/回复的作者由服务端固定为当前用户编码 `agent:2`，不接受客户端指定作者。

| 接口 | 请求 / 响应 |
|---|---|
| `GET /api/core/memos/?before_id=<id>` | roots-only，id 降序，每页20条；`{memos: Memo[], has_more: boolean, next_before_id: number|null}` |
| `POST /api/core/memos/` | `{content: string}` → 201 Memo root；content trim 后不得为空 |
| `GET /api/core/memos/<root_id>/` | `{memo: Memo, replies: Memo[]}`；replies 为全部后代平铺列表，每项 parent_id 可重建任意深度关系；非 root/不存在 → 404 |
| `POST /api/core/memos/<parent_id>/replies/` | `{content: string}` → 201 Memo reply；parent 可为任意层级；不存在 → 404 |
| `PATCH /api/core/memos/<id>/tags/` | `{tags: string[]}` → 200 Memo；名称 trim/去重，非空且最多50字符；`[]` 清除关联但不删除全局 Tag |

Memo 参数/正文/Tags 校验失败返回400 `{error: string}`；不存在的目标返回404（沿 DRF detail 响应），不承诺 River 的 code 形状。

### 3.12 Canonical Diary — 日期身份只读（B2）

**GET `/api/memory/diaries/<preset_id>/<YYYY-MM-DD>/`**

```json
{"preset_id": 1, "day": "2026-10-01", "occurred_at": "2026-10-01T01:00:00Z", "time_precision": "day", "content": "# 2026-10-01\n\nDiary 原文", "imprints": [{"text": "事件印记", "refs": ["chunk:842"]}], "time_span": {"start": "2026-10-01T08:12:00+02:00", "end": "2026-10-02T01:40:00+02:00"}, "chunks": [{"id": "chunk:842", "conv_id": 52, "msg_range": [120, 145], "start": "2026-10-01T08:12:00+02:00", "end": "2026-10-01T11:30:00+02:00"}]}
```

示例时刻采用 Europe/Berlin。`occurred_at` 是该 diary day 本地03:00转 UTC 的排序锚点，非真实发生瞬间；day 严格合法 `YYYY-MM-DD`。`content` 为剥离 YAML frontmatter 后的 canonical UTF-8 正文（含原换行），不生成 AI 摘要；`imprints` / `time_span` / `chunks` 为 frontmatter 结构化元数据（历史无 frontmatter 日记返回 `imprints: []`、`time_span: null`、`chunks: []`）。

只读取当前 canonical 日文件，非递归、非 symlink 普通文件；忽略但不删除 legacy hourly/range/temp。不是历史 DiaryEntry 表，HTTP 全文读取不继承聊天 prompt 的 3+11 窗口筛选策略或 g045 资格策略。不存在的 preset/文件 → 404 `diary_not_found`；非法 day → 400 `invalid_day`；真实读取失败 → 503 `source_unavailable`。错误体 `{error: string, code: string}`，响应不含服务器路径。

### 3.13 River — 五源只读聚合（B2）

**GET `/api/core/river/`** — 后端完成合并，前端不自行多源 merge；所有写动作仍走来源 API。

| Query | 规则 |
|---|---|
| `limit` | 十进制正整数，默认20，范围1–100 |
| `cursor` | 可空；服务端生成的 opaque 签名游标，客户端原样 URL 编码传回，不解包/拼接 |
| `sources` | 逗号分隔 `memo,task,diary,wakeup,chronicle` 子集；缺省/空串为全部；trim/去重，不接受未知项或空子项 |
| `preset_id` | 可空或正整数，仅过滤 Diary/Wakeup/Chronicle；Memo/Task 仍为全局域、preset_id 为 null |

响应：`{items: RiverItem[], next_cursor: string|null}`；空流是200 `{items: [], next_cursor: null}`，没有更多条目时 next_cursor 为 null。

```ts
type RiverItem = {
  source_type: "memo" | "task" | "diary" | "wakeup" | "chronicle";
  source_id: string;
  occurred_at: string; // UTC ISO，Z
  time_precision: "day" | "instant";
  preset_id: number | null;
  preview: string; // 来源原文展示截断，最多280字符后可附 …，不是AI摘要
  capabilities: string[];
  target: RiverTarget;
  source_specific: Record<string, unknown>; // 下表精确白名单
};
type RiverTarget =
  | {type: "memo"; memo_id: number}
  | {type: "task"; entry_id: number}
  | {type: "diary"; preset_id: number; day: string}
  | {type: "wakeup"; session_uuid: string}
  | {type: "chronicle"; id: number};
```

| 来源 | 纳入、source_id / 时间 | capabilities / source_specific |
|---|---|---|
| Memo | root-only；`"<Tweet.id>"` / created_at，instant；reply不占主轴 | `read_thread, reply, edit_tags`；`author, tags, reply_count`（直接子回复数量，非全线程总数） |
| Task-created | `"created:<entry.id>"` / created_at，instant | 基础 `edit_date, archive`；active/escalated 另含 `complete, suspend`，suspended 另含 `resume`；`event_kind, title, entry_type, status, is_pinned, start_date, due_date, cycle_start, cycle_due` |
| Task-completed | `"completed:<record.id>"` / completed_at，instant；每次完成独立，同属task | 同 Task-created；额外 `completion_id, completion_note, completion_cycle_start` |
| Diary | `"<preset_id>:<day>"` / 本地03:00转UTC，day | `read_full`；`day`；preview/full来自同一 canonical 原文 |
| Wakeup | succeeded且摘要非空白；session_uuid / completed_at，缺失才取 started_at/created_at，instant | `open_ledger`；`launch_source, domain, status`；preview仅最终摘要，不含seed/context/tool/error或纸条内容 |
| Chronicle | milestone/moment，排除highlight；`"<id>"` / event_time本地午夜转UTC，day | `read, edit, delete`；`event_time, kind, scope, keywords` |

日期字段为 ISO date 或 null；capabilities 声明来源真实动作，不是授权凭证。typed target 不是前端 URL；Wakeup ledger/mailbox 导航由后续 P3 根据已有页面路由接入，不新增纸条消费历史读接口。River GET 不 ack、不消费纸条、不唤醒 Agent。

**排序与 G1：** `(occurred_at, source_type, source_key)` 降序；source_key 是内部稳定文本 tie-break（整数20位补零、UUID hex），不作为公共字段。cursor 版本化并绑定规范化 sources/preset_id 与完整排序边界；limit 不是绑定过滤器。签名仅保护完整性、不是加密，payload 无秘密/路径。

续页只取 cursor 后区间：该区间新增可在本轮出现；已翻过区间新增需首页刷新。未变化数据集同 cursor 重放同序，存量不重不漏。内容/Tags/状态更新读取最新且不移动排序；删除跳过失效项；Diary同日覆盖保身份/排序。Chronicle event_time 编辑会移动排序，须刷新开始新遍历；迟到补录依 G1。没有 cursor session/seen-set/outbox，不承诺任意时间编辑下的历史 snapshot 或 DB/文件跨介质全局原子性。

River 错误：400 `{error, code}`，code 为 `invalid_limit / invalid_sources / invalid_preset_id / malformed_cursor`（含篡改、版本不符、过滤器混用）；选中来源真实失败 → 503 `{error, code: "source_unavailable", source_type}`，不返回假完整页。继承现有 BasicAuthentication/AllowAny；preset_id 是过滤而非 per-preset 鉴权，不能用自报头代替认证；实际权限拒绝沿既有认证/权限机制，不虚构私密域保护。

**GET `/api/core/river/open-tasks/`** — `{items: ScheduleEntry[]}`（来源 `ScheduleEntrySerializer` 完整形状，不是 RiverItem）；同 ScheduleEntry 事实源，只取 active/escalated，排除 suspended/archived；当前来源无 completed 状态，普通任务完成后归档。顺序 `-is_pinned, due_date, cycle_due, start_date, id`，复用 pinned/date 优先级。

**G2 日期编辑：** “延期”沿 `PATCH /api/tasks/entries/<id>/` 明确更新适用日期（如普通任务 due_date，当前周期日期由客户端明确选择），保留其他字段与既有校验/GCal同步；不新增 `/defer/`，不等同 suspend、不新增延期事件、不自动推算周期。complete/suspend/resume 仍走现有来源 POST 动作；archive 沿 `DELETE /api/tasks/entries/<id>/`（来源软归档，非物理删除）。已关联 GCal 的 PATCH 沿既有更新链；未关联者不自动创建事件，同步失败仍沿原日志处理，不新增成功保证。ScheduleEntry 当前 serializer 字段为：`id, title, description, entry_type, status, is_pinned, start_date, tags, owner, due_at, due_date, interval_unit, interval_value, end_type, end_count, end_date, occurrences_done, goal_count, goal_period, cycle_start, cycle_due, gcal_event_id, gcal_event_link, current_cycle_completions, next_periodic_due, created_at, updated_at`。**#100 新增**：`owner`（AgentPreset id，可空；可空仅为兼容存量，读取时 NULL 回落为 Alicia，没有公共语义；前端新建默认传 Alicia 的 preset id）；`due_at`（UTC ISO datetime，可空 = 全天；带时刻 todo 为到期时刻，periodic 为首次发生时刻并按本地钟点重复；全天的 `due_date`/`start_date` 仍是本地日期，不换算 UTC）。PATCH 只改 `due_date`/`start_date` 而不传 `due_at` 时，后端按原本地钟点重算 `due_at`，换算失败返回 `400 {"due_at": ...}`。POST/PATCH 保存后带时刻条目必须满足：`due_at` 的本地日期等于基准日期（todo 为 `due_date`，缺省 `start_date`；periodic 为 `start_date`），不一致则整笔 `400 {"due_at": ...}` 不落库；改到别的日期请同时传一致的日期与 `due_at`，或只传日期由后端沿用原钟点重算；第四篇旧示意字段不作为 B2 shelf shape。

---

### 3.14 GET/PATCH `/api/core/ui-prefs/` — 前端 chrome 偏好（composer 占位符）

单字段、单用户本地部署。值不进 Prompt、不进 telemetry、不进任何 cache block；桌面、Pixel 与 `exo ui placeholder` 读同一份。

```json
{"composer_placeholder": "今天想写点什么？"}
```

| 行为 | 规则 |
|---|---|
| `GET` | 恒返回一个对象；从未设过则是 `{"composer_placeholder": ""}` |
| `PATCH {"composer_placeholder": "..."}` | 只裁首尾空白，内部空格原样保留；上限 120 字符，超限 `400`（不落库） |
| `PATCH {"composer_placeholder": ""}` 或 `null` | 清除，回到前端默认文案 |
| `PATCH {}` | 无该字段 → 不改动，原值返回（不会误清） |

`""` 表示“用前端默认占位符”。存储是 `SystemConfig` 单例上的 `composer_placeholder` 列（`core/migrations/0038`）。

**CLI 等价入口：**

```bash
exo ui                       # 列出全部 ui 偏好（当前只 composer_placeholder）
exo ui placeholder           # 读当前值；未设过显示 (默认)
exo ui placeholder "文案"     # 写；首尾空白被裁，内部空格保留
exo ui placeholder --clear   # 清除，回到前端默认
exo --json ui placeholder    # {"composer_placeholder": "..."}
```

因此 `composer_placeholder` **不在** `/api/core/config/` 的字段表里：那边是带 API key 的操作员配置，玩具面板不需要也没必要拿。

---

## 第四篇  日程 (Tasks)

### 4.1 CRUD `/api/tasks/entries/` — 日程条目

**POST /api/tasks/entries/**

| 字段 | 类型 | 说明 |
|---|---|---|
| title | string | yes |
| type | string | task / habit / memo / appointment / one_time / deadline |
| status | string | active / completed / suspended |
| scheduled_date | date | |
| recurrence | string | daily / weekly / monthly / yearly / none |
| priority | int | 0-3 |
| gcal_event_id | string | Google Calendar 同步 ID |

### 4.2 条目状态操作

- **POST /api/tasks/entries/<pk>/complete/** — 标记完成
- **POST /api/tasks/entries/<pk>/suspend/** — 暂停
- **POST /api/tasks/entries/<pk>/resume/** — 恢复
- **POST /api/tasks/entries/<pk>/gcal/** — 同步到 Google Calendar

### 4.3 Calendar — 日历视图

- **GET /api/tasks/calendar/** — 月/周 snapshot
- **GET /api/tasks/calendar/today/** — 今日 snapshot

### 4.4 Completions — 完成记录

**GET /api/tasks/completions/** — 已完成条目历史

---

## 第五篇  用量统计 (Telemetry)

### 5.0 `telemetry` 事件 — canonical token 字段与 `context_count`（additive）

每轮结束的 `telemetry` SSE 事件（async 轮询同一 payload）新增若干可选字段：

```json
{ "platform": "deepseek", "model_name": "deepseek-v4-pro",
  "input_chars": 120, "output_chars": 30, "tool_calls": 2, "cached_input_chars": 10,
  "input_tokens": 27402, "cache_read_tokens": 25086, "output_tokens": 233,
  "thinking_tokens": 118, "total_tokens": 27635,
  "context_count": 23,
  "recorded_at": "2026-12-13T21:01:49.036392+00:00" }
```

**`recorded_at` 与会话末轮快照持久化（#164）**

- `recorded_at`：ISO-8601 时间戳字符串，在 `log_llm_turn` 文件 I/O `try` 之前生成，无论 CSV/summary 写入是否成功都随 SSE `telemetry` 与持久化的 `Conversation.last_turn_telemetry` 一起返回（不进入 `raw_usage.csv` 或三份 summary）。
- `GET /api/agents/conversations/<pk>/`（详情接口 `ConversationDetailSerializer`）以只读字段暴露 `last_turn_telemetry`（历史未记录时为 `null`；列表接口不暴露；`PATCH` 不可写）。
- Direct 路径发射顺序严格保持在 canonical assistant 落库之后、推送分发与 `_finalize_persisted_turn` 之前；快照写入失败采用 fail-open（记录日志、保留旧快照，仍发射本轮 live `telemetry`）。
- 前端以 `Date.parse(recordedAt)` 比较 live 与 persisted 时间戳，取更新者展示（相等时 live 胜出）；持久化 hydration 不计入本次页面访问 `totals`。

**canonical token 字段（优先消费）**

| 字段 | 含义 | 来源 |
|---|---|---|
| `input_tokens` | 本轮 prompt 的 token 数 | provider `usageMetadata.prompt_token_count`（非 Gemini 平台为 `0`） |
| `cache_read_tokens` | 命中缓存的 token 数 | `cachedContentTokenCount` |
| `output_tokens` | 输出 token | `candidates_token_count` |
| `thinking_tokens` | 思考 token | `thoughts_token_count` |
| `total_tokens` | 总 token | `total_token_count` |

⚠️ **单位与口径**：`cached_input_chars` 名字带 chars，但它的值一直是 **tokens**（历史命名遗留，为 wire 兼容保留）；`input_chars` 在拿到真实 token 时也可能是 token 数，否则是字符估算。所以**不能拿两者相除算缓存命中率**（会混单位，偏小若干倍）——要算比例用 `cache_read_tokens / input_tokens`。前端规则：`input_tokens > 0 || output_tokens > 0` 时一律用 token 字段，否则才回退到 char 字段。

**`context_count`（顶栏 msg 计数）**

- 语义：**本轮发送那一刻，模型上下文里真实消息的条数**。含本轮刚发出的 user，不含尚未产生的本轮回复；不含合成记忆同步对（`fake_user`/`fake_ai`）与 🧊 Cache Send 的 adapter 合成轮。
- 直连 = buffer 区（full / lite 均计入）+ raw/hot 区 + 本轮 user；managed runtime（`agy`/`pi`）= bootstrap 冻结的 `historical_flow` + boot anchor 之后的行（不含本轮回复）。两者同一量纲（实消息条数，非轮数）。
- 无法确定时为 `null`（如后台会话轮次）。字段缺失或为 `null` 时客户端应隐藏数字、只留左标签，**不回退到 DB 消息总数**（那不等于本轮上下文条数）。

**两个字段集的共同约束**：只出现在事件 payload 与 `log_llm_turn` 返回值中：不写入 `raw_usage.csv`，不改三份 summary 结构（CSV 表头与行宽不变，无迁移、无回填）。

### 5.1 Usage Stats

- **GET /api/telemetry/daily/** — `{date, total_tokens, total_calls, by_model: {...}}`
- **GET /api/telemetry/usage/** — 累计统计
- **GET /api/telemetry/weekly/** — 按周统计
- **GET /api/telemetry/monthly/** — 按月统计

---

## 第六篇  Council (多人协作)

### 6.1 Sessions

**POST /api/council/sessions/** — 创建 Council session

**GET /api/council/sessions/<pk>/** — 查看状态

### 6.2 Dispatch / Cross-Exam / Synthesize

- **POST /api/council/sessions/<pk>/dispatch/** — 分派议程给 Agent
- **POST /api/council/sessions/<pk>/cross_exam/** — 交叉审查
- **POST /api/council/sessions/<pk>/synthesize/** — 综合结论
- **POST /api/council/sessions/<pk>/finish/** — 结束 session

---

## 第七篇  群聊 (GroupChat)

> **停用中（2027-01-01）**：群聊基本停用，短期内不会重做；接口仍保留。见 `ExoCore/AGENTS.md` §0。

### 7.1 Group Chat CRUD

**GET /api/groupchat/** — 群聊列表

**POST /api/groupchat/** — 创建群聊：`{title, participants, prompt}`

**GET /api/groupchat/<pk>/** — 群聊详情 + 消息

### 7.2 Messages

**POST /api/groupchat/<pk>/send/** — 推送消息给群聊 Agent

---

## 第八篇  推送通知 (Push)

> **B6 冻结契约（后端已交付）。** 每个 eligible 且已提交的 canonical assistant Message 恰好对应一个 durable `AssistantMessageArrival`，逻辑 dedupe key 恒为 `assistant-message:<message_id>`。前台 reconciliation 与 Web Push 都是该 arrival 的派生传输：两者都不决定 Message 是否存在，Push 失败也不回滚 Message。
>
> **Eligible producer 边界（两条分支）**：分支 A = ordinary Chat 的 direct 完成轮次（live SSE 与 async 视图消费同一个 `process_chat()` generator，因此 async 不是独立 producer）与 live managed-runtime 完成轮次；分支 B = `send_message` 工具，它从 `create_send_message()` 起步，不经过分支 A 的任何步骤。**排除判定按 Conversation ownership，不按客户端或 processor 名称**：`is_bridge=True` 或非空 `external_session_id`（由 WezTerm/agy pane 路径与 external-context injection 写入），以及 Council（phase0 / participant / synthesis）归属的会话不产生 arrival。所以 agy（wezterm processor）轮次被排除，而 opencode-/codex-（mcp-stdio processor，`_run_mcp_stdio`）的会话不带这些 flag，会与普通 direct 轮次一样正常产生 arrival。另外 replay/reconcile 复用底层 finalizer、从不调用 `record()`；failed/stopped 由调用方的完成门禁挡住（`record()` 自身不感知 run status，只校验正文与 ownership）；空正文与 tool-only 轮次则不过 `record()` 的内容门禁——这些同样不产生 arrival，但都不是「按客户端类型」屏蔽。排除生产者只跳过 arrival，不改变其既有 Message/trace/done 行为。

### 8.1 Subscription — **POST /api/push/subscribe/**

```ts
type SubscribeRequest = {
  subscription: {
    endpoint: string;                        // 必填；DB 列上限 500
    keys: { p256dh: string; auth: string };  // 必填；DB 列上限 255
  };
  device_name?: string;      // serializer 校验上限 200；仅显示标签，不作 identity
  installation_id?: string;   // UUID；V4/P2D 必填，旧客户端缺省 null
};
```

**201 Created**（仅在落库完成后返回）：

```json
{
  "id": 15,
  "endpoint": "https://push.example/...",
  "p256dh": "B...",
  "auth": "k...",
  "user_agent": "...",
  "device_name": "iPhone",
  "installation_id": "9f0c1e2a-....",
  "is_active": true,
  "persisted": true,
  "created_at": "2026-09-14T08:00:00Z",
  "updated_at": "2026-09-14T08:00:00Z"
}
```

规则：

- `persisted: true` 是「后端已持久化」的唯一事实。前端必须把「浏览器存在 PushSubscription」与「后端 persisted=true」显示为两个不同状态；校验或 DB 失败绝不返回健康成功。
- `endpoint` 仍全局唯一。**仅当 `installation_id` 是非 null UUID** 时才执行 installation 轮换：同一事务内先停用该 installation 的其它 active endpoint，再按 endpoint upsert 并显式恢复 `is_active=True`，使安装身份收敛、换 endpoint 不产生双推。显式传 `null` 只清空该 endpoint 自身的 `installation_id`，不触发兄弟 endpoint 停用。DB 侧另有条件唯一约束——非 null `installation_id` 同时至多一个 active 行。
- 省略 `installation_id`：保留数据库现值；显式传 `null`：清空。不按 User-Agent / `device_name` 猜测合并设备；legacy `installation_id=null` 的历史多 endpoint 不做批量归并。
- 长度归属：`device_name<=200` 由 serializer 校验（超长得到 400 字段错误）；`endpoint<=500` 与 `p256dh`/`auth<=255` 是 DB 列与客户端约束，不是 serializer 的 400 保证，不要假设任何超长请求都会得到下面的 DRF 400 示例。
- **400**：DRF 字段错误对象，例如 `{"subscription": ["subscription.endpoint is required"]}`。

**POST /api/push/unsubscribe/** — `{"endpoint": "..."}`，按 endpoint 幂等返回 **204**（未命中同样 204）。

### 8.2 前台 reconciliation — **GET /api/push/assistant-arrivals/**

有界 cursor 轮询，不新增 WebSocket / SSE fan-out，也不复用 chat SSE。该端点不依赖 Notification permission 或 PushSubscription：Push 被拒或过期不影响前台最终新鲜度。

| 参数 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `after` | 十进制非负整数 | 否 | arrival cursor；缺省 = bootstrap |
| `limit` | 整数 | 否 | 默认 50；必须落在 `1..100` |

```ts
type AssistantArrivalPage = {
  events: AssistantMessageArrivedV1[];  // 按 event_id ASC
  next_cursor: number;
  has_more: boolean;
};
```

- **bootstrap（缺省 `after`）**：`{"events": [], "next_cursor": <当前可访问 arrival 的 high-water id，无记录时为 0>, "has_more": false}`。不回放历史，前端以该 cursor 起步。
- **增量**：返回 `id > after` 且按 `id ASC` 排序；`has_more=true` 表示应立即再取一页。有结果时 `next_cursor` 等于该页最后一个 `event_id`；空页保持请求 cursor 原值。
- **可见性过滤在数据库完成**：queryset 先限定「assistant 角色 + Conversation 有可见 AgentPreset + 非 bridge-owned（`is_bridge=False` 且 `external_session_id` 为空）+ 非 Council」，再做 ordering 与 `limit + 1` 切片；不会先切片再在 Python 丢弃，因此 cursor 不会永久卡在被过滤 id 之前。Conversation/Message 删除（CASCADE）造成的 id 空洞天然被 `id > after` 跨越。
- 目标不可访问时不猜「最近会话」、不返回替代目标。
- **错误（禁止静默 clamp）**：
  - `after` 为空串 / 非十进制 / 负数 → **400** `{"error": "after must be a non-negative integer", "code": "invalid_after"}`；超出运行时整数转换能力的超长值 → **400** `{"error": "after exceeds the supported integer representation", "code": "invalid_after"}`。
  - `limit` 不是十进制语法（空串 / 负数 / 含非数字字符）→ **400** `{"error": "limit must be an integer", "code": "invalid_limit"}`。
  - `limit` 是十进制数字但数值越界（`0` 或 `>100`，含任意长度的数字）→ **400** `{"error": "limit must be between 1 and 100", "code": "invalid_limit"}`。前导零不改变判定，例如 `000100` 合法、`000` 属越界。

P2D 消费约束（前端侧，不在本仓施工）：visible 时有界轮询（建议 15s），并在 `visibilitychange -> visible`、`online` 与 app mount 时立即 reconcile；hidden 时停止普通轮询，交给 Push。打开精确 Conversation 才消费该 installation 的 unread，停留在其它页面不消费。

### 8.3 `assistant-message-arrived.v1` canonical event

`/api/push/assistant-arrivals/` 的 `events[]` 与 Web Push `data.event` 使用同一 serializer：

```ts
type AssistantMessageArrivedV1 = {
  kind: "assistant-message-arrived";
  version: 1;
  event_id: number;
  dedupe_key: string;
  conversation_id: number;
  message_id: number;
  agent: { id: number; name: string };
  preview: { policy: "bounded_text"; text: string; truncated: boolean };
  target: {
    kind: "conversation_message";
    conversation_id: number;
    message_id: number;
  };
  ignore: { allowed: boolean };
  register_ack: { register_id: number; preset_id: number } | null;
  title_hint: string | null;
  committed_at: string;
};
```

- `dedupe_key` 恒为 `assistant-message:<message_id>`，与 DB OneToOne 一致。前端以 `event_id` 推进 cursor、以 `dedupe_key` 去重（例如同一 arrival 已由 Push 处理）。
- **`preview` 只从 canonical `Message.content` 派生**：内容过滤后折叠空白，最多 **160** 个 Unicode code point；`truncated` 表示过滤后文本超限。不读取 reasoning、`tool_calls`、私有语音指令或附件正文。锁屏沿用该 bounded preview。
- **行内标签（#130）**：`preview.text` 先用后端行内标签解析器剥掉有效的 `<pin>…</pin>` / `<unpin id=N>` 段（代码区与无效写法保持原文），再把 spoiler 改写为 `[剧透]` / `[剧透：cover]`；剥离后无可见文本且无可见 presentation 的 assistant 消息（纯 pin/unpin 回复）不产生 arrival。
- **presentation-only arrival（#54 / #84）**：正文为空、但管理门有可见 `presentations[]` 项的 assistant 消息（唤醒藏品带回、只带回卡片或只生成图片的 Direct/AGY 回复）同样 eligible；无 voice 时 `preview.text` 为第一项的 surface 预览：`image` → `生成了图片`，`collection_card` → 卡片 `title`（如 `从藏品馆带回 · 图片 #12`），policy 仍为 `bounded_text`。未登记 producer、无 owner 的历史附件或媒体未 ready 的 image/voice 不使消息 eligible。唤醒带回走 `send_message` 同一 Prime 投递路径（`source=send_message`，`ignore.allowed=true`）。
- **voice-only arrival（CP-C / #84）**：正文为空且管理门有任一 `voice` 项（`send_voice_msg` owner 认领的 ready audio，与 image 等并存时亦然）时，`preview.policy` 仍为 `bounded_text`，`preview.text` 由服务端固定生成 `<agent display name> 给你发来了一条语音消息`；不新增 preview policy、不读取 transcript、不从 content 构造 preview。text + voice 仍走正文 preview。点击沿既有 conversation/message target 清除提醒，不记录也不推断用户是否播放。
- `title_hint`：`send_message` 的 title 过滤后 <=200 字符；为 `null` 时前端以 `agent.name` 作标题。
- `ignore`：typed、封闭的显式忽略许可指示，恒存在。仅 `source=send_message` 的 arrival 为 `{"allowed": true}`；ordinary Chat 恒为 `{"allowed": false}`。前端必须以该字段决定是否提供「忽略」affordance，禁止从 title/agent/`register_ack` 推断。该字段不随是否已忽略而变化（重复忽略幂等）。
- `register_ack` 为 **legacy-only** 字段：仅当该 arrival 仍链接一个可解码的 v1 通知信封 Register（旧 `send_message` 流程遗留）且至少一台设备 `sent` 时给出 `{register_id, preset_id}`。新 `send_message` 不再预建 Register，两种传输均为 `null`；显式忽略产生的固定文案 Register **不是** ACK 目标（同样为 `null`）。
- `committed_at`：arrival 行与 canonical Message 已作为同一次 DB commit 对外可见的 UTC ISO-8601（`Z` 结尾），不是 provider 完成时间。
- 连续多条 assistant Message 各自保留独立事件，不用 latest 覆盖 sibling。

### 8.4 Web Push 载荷与 at-most-once 投递

顶层载荷保留旧 service worker 可解析的 `title` / `body` / `data`：

```ts
type AssistantArrivalPush = {
  title: string;   // title_hint ?? agent.name
  body: string;    // preview.text
  data: {
    url: "/";      // 恒为安全 root，仅作兼容 fallback
    event: AssistantMessageArrivedV1;
    register_id: number | null;
    preset_id: number;
    sender_type: "agent";
    sender_name: string;
  };
  tag: string;             // = dedupe_key
  renotify: false;
  requireInteraction: true;
};
```

- **canonical identity 只在 `data.event`**。前端由 `target` 经 route adapter 映射前台地址；`data.url` 不得写死任何前台路由。
- `tag = dedupe_key` 且 `renotify: false`：同一次投递重放不产生第二个系统弹窗。
- **逐订阅至多一次**：`AssistantArrivalDelivery` 以 DB 唯一 `(arrival, subscription)` 作为 claim。已存在 claim 的订阅不再调用 provider；同一 installation 已有其它 endpoint 的投递时同样跳过（installation 级去重）。
- 状态机 `claimed -> sent | failed | expired`：`410` 记为 `expired` 并软停用该订阅（`is_active=false`）。投递结果只统计真实 provider 结果，Push 成败不混入 Message 持久化事实。
- **claim-before-send 的 at-most-once 取舍**：进程在 claim 之后、provider call 之前崩溃可能漏一条系统 Push（不重试、不双弹），前台 reconciliation 仍保证 Message 可见；provider 已接受但终结更新前崩溃时 delivery 保守保持 `claimed`，不重试也不猜 `sent`。
- 派发只发生在 arrival 事务提交之后。投递事实的边界是 **durable claim**：只有取得 `AssistantArrivalDelivery` claim 之后的 provider 结果才终结为 `sent`/`failed`/`expired`；pre-claim、payload 构建、DB 与其它基础设施错误只被记录日志（ordinary 路径不产生投递事实，`send_message` 路径以工具层 `status=failed` 上抛），绝不伪造成功、不回滚 Message/arrival，也不把已完成的 chat 改成 error。

### 8.5 Register ACK 兼容（legacy）与显式忽略

**POST /api/agents/registers/&lt;pk&gt;/ack/?preset_id=&lt;int&gt;** — 旧通知 Register 的导航/忽略回执（legacy-only）。

```ts
type RegisterAckRequest = {
  action?: "navigate" | "dismiss";  // 默认 "navigate"
  subscription_endpoint?: string;   // 可选，仅用于显示设备名
};
type RegisterAckResponse = { id: number; content: string };  // 200
```

- **200** `{id, content}`；**400** preset_id 缺失或非整数、action 非枚举，或**带 v1 marker 的通知数据自身损坏**；**404** 该 preset 下不存在此 Register。
- 400 的边界：只有 malformed **versioned v1** 信封才是 400。不带 v1 marker 的其它/无法识别的 legacy 文本不会被当成错误：它保持 `content` 不变并仍返回 200（仅刷新 TTL），不猜测改写。
- **幂等**：ACK 后 Register 转为「用户已处理」，并把 `expires_at` 刷新为 **now + 1 小时**（初始 claimed Register 的保留期是 12 小时）；重复 ACK 不覆盖既有已处理状态，稍后的投递摘要更新也不会把用户已点击改回未处理。
- 兼容解析同时接受「投递状态待确认」与「已发送」两种信封。历史上 `send_message` 在派发前写入的 Register 已完整、可解析、可 ACK；显式忽略修订后此流程不再产生新行。
- 与 arrival 的衔接（历史数据）：旧 Register 保持原样、自然过期，不迁移、不删除；投递摘要与已处理状态均只属 legacy 行。
- ordinary Chat 的 arrival `register_ack` 恒为 `null`，绝不伪造 Register。

**POST /api/push/assistant-arrivals/&lt;event_id&gt;/ignore/** — 显式「忽略」动作，唯一会创建 Register 的新路径。

```ts
type AssistantArrivalIgnoreResponse = {
  action: "ignore";
  event_id: number;       // = arrival id
  message_id: number;
  conversation_id: number;
  created: boolean;       // 本次调用是否新建了 Register 行
};  // 200
```

- 仅对 `source=send_message` 的 arrival 有效；请求 body 不参与身份判定，也不接受任何 Register 文本（客户端提交的 content/title/body 一律忽略）。
- 事务 + arrival 行锁：首个有效调用创建并链接**一条** short Register（preset = 发送 preset，固定 server-owned 文本 `Alicia 已忽略你的消息`，`expires_at = now + 1 小时`）；重复/并发（多设备）返回同一逻辑结果，不产生 siblings。已链接行仅两类可处理：canonical 忽略 Register（short）→ 幂等仅刷新 TTL；可解码的 legacy v1 通知信封（short）→ 就地规范化（content/TTL/modified_at），不新建第二行。其余链接行（任意同 preset 文本、malformed 信封、非 short 生命周期、异 preset）一律 409 且零变更。
- 忽略不导航、不清除 installation-local unread，不产生服务端 unread/seen 状态。
- **404** `{"error": "assistant arrival not found", "code": "arrival_not_found"}`（不存在/非法 id）；**409** `{"error": "explicit ignore is only available for send_message arrivals", "code": "ignore_not_allowed"}`（ordinary Chat arrival，或 linked register 不是 canonical 忽略 Register / 可解码 legacy 短信封——含异 preset、任意同 preset 文本、malformed 信封、非 short 生命周期，一律零变更）。
- 离线/无 client 的 OS 动作回执仍是 best-effort（stateless SW 无持久重试队列）；前台 shell 忽略失败可见且可重试。

---

## 第九篇  Wakeup (唤醒会话)

### 9.1 Event 只读账本 — 列表

**GET /api/wakeup/events/?preset_id=<int>&limit=<int>&offset=<int>** — 按 preset 分页读取唤醒 Event 列表

Query 参数：

| 参数 | 类型 | 必填 | 说明 |
|---|---|---|---|
| preset_id | int | 是 | 必须存在；缺失 / 非整数 / 不存在 → 400 |
| limit | int | 否 | 默认 20，最大 50；越界或非整数 → 400 |
| offset | int | 否 | 默认 0，非负；负数或非整数 → 400 |

排序稳定为 `started_at DESC, session_uuid DESC`（session_uuid 决胜，构成全序）；
`total_count` 是过滤后总数，`has_more` 与分页事实一致；只返回该 preset 的 Event，不泄漏其他 preset。

成功响应（含空列表）恒为 200 + 固定 envelope：

```json
{
  "events": [{
    "session_uuid": "8f2a4c1e-9b3d-4a5e-8c7f-1d2e3f4a5b6c",
    "preset_id": 1,
    "preset_name": "Alicia",
    "launch_source": "auto",
    "domain": "",
    "status": "succeeded",
    "content": "…",
    "note_status": "written",
    "started_at": "2026-08-13T10:00:00Z",
    "completed_at": "2026-08-13T10:15:00Z"
  }],
  "total_count": 1,
  "has_more": false
}
```

无 Event 的合法 preset 返回 `events=[]`、`total_count=0`、`has_more=false`。

列表项字段（精确 allowlist，不包含 seed_message / tool_history / error_summary 等详情字段）：

| 字段 | 类型 | 说明 |
|---|---|---|
| session_uuid | string (uuid) | Event 唯一 ID |
| preset_id | int | 归属 preset |
| preset_name | string | 归属 preset 名称 |
| launch_source | string | auto / agent / notification / user |
| domain | string | trusted domain：唤醒时预载 tool schema 的 Drawer（可为空字符串） |
| status | string | pending / running / succeeded / failed |
| content | string | 最终摘要正文（失败或「手记未成」时为空字符串） |
| note_status | string | 衍生：pending（未结束）/ written / missing（succeeded 但手记未成，行动记录仍完整）/ failed |
| started_at | datetime | aware UTC ISO-8601；可为 null |
| completed_at | datetime | aware UTC ISO-8601；可为 null |

### 9.2 Event 只读账本 — 详情

**GET /api/wakeup/events/<session_uuid>/** — 读取单个 Event 详情

详情在列表字段之外额外返回（精确 allowlist）：

| 字段 | 类型 | 说明 |
|---|---|---|
| seed_message | string | 交给 Actor 的种子消息 |
| tool_history | array | 安全 tool 执行记录（不含 raw 参数 / reasoning） |
| error_summary | string | 安全错误摘要（≤500 字符，不含 traceback / raw payload） |
| finalization_reason | string | explicit / max_segments；可为 null |
| attempt_number | int | 实际执行序号（首次 attempt=1，每次 retry 递增；每次 retry 是独立新 Event 与新 UUID） |
| wake_up_task_id | int | 关联 WakeUpTask；可为 null |
| source_conversation_id | int | 可信来源会话；可为 null |
| acknowledged_at | datetime | 用户确认时间；可为 null |

非法 / 格式错误 UUID → 400；不存在 → 404。

### 9.3 契约与责任

- **无写方法**：本阶段没有 Event 的 POST / PATCH / DELETE 接口；其他方法一律 405。
- **时间责任**：后端只返回 timezone-aware 的 UTC ISO-8601 时间；浏览器负责转换为用户本地时区（含 DST）。
- **只读语义**：GET 不会 acknowledge，也不修改任何 Event 字段。
- **历史完整性**：failed、中断收敛的 failed 与后续 succeeded 全部保留为独立 Event；前端不得按 WakeUpTask 去重或只显示最新成功。

### 9.4 错误信封

参数校验与查找失败统一为 `{"error": <message>, "code": <code>}` 信封（HTTP 400 / 404）：

| 场景 | HTTP | code |
|---|---|---|
| preset_id 缺失 | 400 | preset_id_required |
| preset_id 非整数 | 400 | invalid_preset_id |
| preset_id 不存在 | 400 | preset_not_found |
| limit 非法 | 400 | invalid_limit |
| offset 非法 | 400 | invalid_offset |
| session_uuid 非法 | 400 | invalid_event_uuid |
| Event 不存在 | 404 | event_not_found |

### 9.5 `go_to` 前台提醒归属（冻结，后端待施工）

`go_to` Event 的领取归属是 `AgentPreset`，不是发起 Conversation。任意属于同一
preset 的 live main Conversation 都可显示和领取结果。最新 user 请求的
`<ExoCore>` 顶部最多注入 5 个 `acknowledged_at=null` 的 `go_to` Event；更多旧项只显示
剩余数量，并提示通过 `trace_self` 查找。

- pending / running：`go_to(action="get")` 只返回状态，不 acknowledge；
- succeeded / failed：成功读取后写 `acknowledged_at`；
- Wakeup Event API、`trace_self` 与前端 GET 永不 acknowledge；
- 普通 auto / scheduled wakeup / notification Event 不进入该提醒。

---

## 第十篇  Tool Drawer 与 MCP 凭证管理（Frozen）

> 本篇是前后端施工契约，后端接口已在 ExoCore 交付可用（参见 `agents/tests/test_drawer_mcp_api.py`）。

### 10.1 Drawer Catalog

**GET /api/agents/drawers/** — 返回本地代码登记的全部合法 Drawer；前端不能创建或提交任意名称。

```json
{
  "drawers": [{
    "name": "moonlight_garden",
    "display_name": "Moonlight Garden",
    "description": "Moonlight Garden 工具抽屉",
    "server_name": "moonlight_garden",
    "available": true,
    "credential_strategy": "per_preset",
    "credential_required": true
  }]
}
```

`credential_strategy` 枚举：

| 值 | 语义 |
|---|---|
| none | server 不使用凭证；不允许配置 alias |
| shared | 只使用 server 公共 alias |
| per_preset | 每个 visitor preset 必须配置自己的 alias；禁止公共 fallback |
| shared_or_per_preset | preset 可显式继承公共 alias，或选择自己的 alias |

`available=false` 表示后端 adapter/server 尚不可运行；它与 preset visitor 授权是两个事实。

### 10.2 Preset Drawer visitor 授权

**GET /api/agents/presets/<preset_id>/drawers/**

```json
{
  "preset_id": 6,
  "drawers": [{
    "name": "moonlight_garden",
    "display_name": "Moonlight Garden",
    "server_name": "moonlight_garden",
    "available": true,
    "enabled": true,
    "credential_strategy": "per_preset",
    "credential_required": true,
    "credential_mode": "dedicated",
    "credential_alias": "moonlight-agent-6",
    "credential_ready": true
  }]
}
```

**PUT /api/agents/presets/<preset_id>/drawers/<drawer_name>/**

```json
{"enabled": true}
```

成功返回更新后的单个 Drawer 配置对象。规则：

- `enabled` 必须是 JSON boolean；
- 未知 Drawer / preset 显式失败；
- visitor 授权不创建、复制或删除凭证；
- 取消 visitor 不删除已存 alias/binding；
- 配置变化只影响后续前台 `live_chat` 请求（G045 与 standard）与后续后台会话（WakeupActor / 群聊广播）；已开始的请求/Actor 保留 run-scoped 快照；
- `合法 catalog ∩ 当前 preset enabled visitor` 是 visitor 授权事实：`go_to.domain` 直接使用该集合；后台 drawer session 与前台 `live_chat`（G045 与 standard）的 `use_drawer` runtime 再交集 credential-ready scope（G045 另合并 `integrations` 抽屉）；
- 真实 `mcp_*` declarations 永不进入模型顶层工具面；恒定 `use_drawer` + 当轮 manifest 保持 context-cache tools hash 不随 Drawer 授权变化。

### 10.3 MCP Credential alias CRUD

MCP 凭证与现有 Provider API key 一样按 alias 管理，但使用独立资源；凭证值是 opaque
key/token 字符串，不复用 `ApiKey.platform` 或 Endpoint 绑定。

**GET /api/agents/mcp-credentials/?server_name=<name>**

```json
{
  "credentials": [{
    "alias": "moonlight-agent-6",
    "server_name": "moonlight_garden",
    "last_four": "a1b2",
    "created_at": "2026-08-13T10:00:00Z",
    "updated_at": "2026-08-13T10:00:00Z"
  }]
}
```

**POST /api/agents/mcp-credentials/**

```json
{
  "alias": "moonlight-agent-6",
  "server_name": "moonlight_garden",
  "credential_value": "opaque-secret-value"
}
```

**PATCH /api/agents/mcp-credentials/<alias>/** — 仅允许修改 alias。

**PUT /api/agents/mcp-credentials/<alias>/overwrite/**

```json
{"credential_value": "replacement-secret-value"}
```

**DELETE /api/agents/mcp-credentials/<alias>/** — 被公共或 preset binding 引用时返回 409，
不做隐式解绑。

所有成功响应都不得返回 `credential_value`；前端不得缓存、回显、记录或尝试读取明文。
`last_four` 仅是不可恢复的确认提示。alias 全局唯一且不得包含 `/`。

### 10.4 MCP server 公共凭证绑定

**GET /api/agents/mcp-servers/**

```json
{
  "servers": [{
    "name": "moonlight_garden",
    "display_name": "Moonlight Garden",
    "available": true,
    "credential_strategy": "per_preset",
    "credential_required": true,
    "public_credential_alias": null,
    "public_credential_configured": false
  }]
}
```

**PUT /api/agents/mcp-servers/<server_name>/credential/**

```json
{"credential_alias": "<same-server-alias-or-null>"}
```

`credential_alias=null` 清除公共绑定但不删除 alias。仅 `shared` /
`shared_or_per_preset` server 接受公共绑定；alias 必须属于同一 server。当前 Moonlight 是
`per_preset`，因此对它调用本 PUT 必须返回 `credential_strategy_mismatch`；该接口为未来合法
shared server 冻结。

### 10.5 Preset MCP 凭证选择

**GET /api/agents/presets/<preset_id>/mcp-credentials/**

```json
{
  "preset_id": 6,
  "servers": [{
    "server_name": "moonlight_garden",
    "credential_strategy": "per_preset",
    "credential_required": true,
    "mode": "dedicated",
    "credential_alias": "moonlight-agent-6",
    "resolved_source": "preset",
    "resolved_alias": "moonlight-agent-6",
    "credential_ready": true
  }]
}
```

**PUT /api/agents/presets/<preset_id>/mcp-credentials/<server_name>/**

继承公共凭证：

```json
{"mode": "inherit_public", "credential_alias": null}
```

使用一对一凭证：

```json
{"mode": "dedicated", "credential_alias": "moonlight-agent-6"}
```

规则：

- `mode` 仅为 `inherit_public | dedicated`；
- `dedicated` 必须提交同 server 的 alias；`inherit_public` 必须提交 null；
- `per_preset` server 只接受 `dedicated`；`shared` server 只接受 `inherit_public`；
- `none` server 不接受 binding；
- `resolved_source` 为 `public | preset | none`；
- required server 无有效解析结果时 `credential_ready=false`，Drawer visitor 可以保存，
  但 `go_to`/`use_drawer`/MCP dispatch 必须在网络调用前 fail closed；
- resolver 只使用 server-owned caller preset identity，不接受 tool args 中的 preset、alias、token。

### 10.6 稳定错误信封

本篇端点错误统一为：

```json
{"error": "安全、可操作的说明", "code": "stable_code"}
```

| HTTP | code | 场景 |
|---|---|---|
| 400 | invalid_request | 字段类型、组合或 enum 非法 |
| 400 | credential_strategy_mismatch | mode/公共绑定违反 server strategy |
| 400 | credential_server_mismatch | alias 不属于目标 server |
| 404 | preset_not_found | preset 不存在 |
| 404 | drawer_not_found | Drawer 不在本地合法 catalog |
| 404 | mcp_server_not_found | server 不在本地合法 catalog |
| 404 | credential_alias_not_found | alias 不存在 |
| 409 | credential_in_use | 删除仍被 binding 引用的 alias |
| 503 | drawer_unavailable | Drawer/server adapter 当前不可用 |

---

## 第十一篇 唤醒节律、信箱与指定唤醒 (Wakeup & Mailbox)

### 11.1 队列与全景信箱查询

**GET /api/wakeup/queue/?preset_id=<int>**

返回目标 Agent 当前的全景待触发状态、待送达小纸条（信箱）及预约唤醒：

```json
{
  "preset_id": 1,
  "auto_enabled": true,
  "cadence_mode": "normal",
  "paused_until_utc": null,
  "paused_until_local": null,
  "next_auto": {
    "task_id": 12,
    "target_utc": "2026-09-09T11:30:00Z",
    "effective_utc": "2026-09-09T11:30:00Z",
    "effective_local": "2026-09-09 13:30:00",
    "message": "",
    "silent": false,
    "resume_check": false,
    "status": "pending"
  },
  "pending_notes": [
    {
      "id": 5,
      "message": "记得吃药哦",
      "created_at": "2026-09-09T08:15:00Z",
      "created_local": "2026-09-09 10:15:00"
    }
  ],
  "explicit_wakeups": [
    {
      "task_id": 98,
      "target_utc": "2026-09-09T13:00:00Z",
      "effective_utc": "2026-09-09T13:00:00Z",
      "effective_local": "2026-09-09 15:00:00",
      "message": "下午三点记得看论文",
      "silent": false,
    "resume_check": false,
      "status": "pending"
    }
  ],
  "unshown_explicit_count": 0
}
```

### 11.2 投递小纸条 (User Zettelchen)

**POST /api/wakeup/notes/**

- 请求体：
  ```json
  {"preset_id": 1, "message": "中午去热早饭，下午我们看文档~"}
  ```
- 响应：`201 Created`
  ```json
  {
    "id": 7,
    "preset_id": 1,
    "message": "中午去热早饭，下午我们看文档~",
    "created_at": "2026-09-09T10:00:00Z",
    "created_local": "2026-09-09 12:00:00",
    "consumed_at": null,
    "consumed_by_event_id": null
  }
  ```

### 11.3 撤回小纸条

**DELETE /api/wakeup/notes/<int:note_id>/**

- 规则：仅当纸条未被唤醒拆封消费（`consumed_at is null`）时允许撤回。
- 成功：`204 No Content`
- 若已被消费：`409 Conflict`，返回 `{"error": "纸条已被拆封消费，无法撤回", "code": "already_consumed"}`
- 若不存在：`404 Not Found`

### 11.4 预约定时唤醒

**POST /api/wakeup/wakeups/**

- 请求体：
  ```json
  {
    "preset_id": 1,
    "wake_up_at": "+30min", // 支持 "+30min"、"+2h" 或 "2026-09-09 15:00"
    "message": "指定唤醒提醒内容",
    "resume_check": false
  }
  ```
- 响应：`201 Created`
  ```json
  {
    "task_id": 99,
    "preset_id": 1,
    "target_utc": "2026-09-09T11:00:00Z",
    "target_local": "2026-09-09 13:00:00",
    "message": "指定唤醒提醒内容",
    "silent": false,
    "resume_check": false,
    "source": "user",
    "status": "pending"
  }
  ```

### 11.5 取消定时唤醒

**DELETE /api/wakeup/wakeups/<int:task_id>/**

- 成功取消返回：`204 No Content`
- 若不存在返回 `404`；若已执行/非 pending 返回 `409`。

---

## 第十二篇  消息语音合成与点播 (Message TTS)

### 12.1 Message 读模型扩展

在 `GET /api/agents/chat/<id>/` 返回的原子消息体中新增 `voice` 字段：

- **非 assistant 消息**（`user` / `system`）：恒为 `null`；
- **assistant 消息**：
  ```json
  {
    "id": 4201,
    "role": "assistant",
    "content": "台词正文...",
    "voice": {
      "available": true,
      "cached": false
    }
  }
  ```
  - `available`: 该会话所属 AgentPreset 是否绑定了活跃声线（`active_voice_profile`）且本消息包含非空可朗读台词（剥离单星号动作 `*...*` 后）；
  - `cached`: 后端是否已成功生成并持久化音频文件（true 时客户端点击秒播）。
  - CP-B 收口：旧 `directed` 字段已随后端读模型删除；客户端必须把该键视为惰性未知字段（既不要求存在、也不影响任何渲染），不得恢复旧字段或据其推导盲盒语义。

**CP-C `voice_tool_errors`（additive）**：assistant Message 行新增 `voice_tool_errors`：

```json
[
  { "position": 0, "error_code": "generation_timeout" }
]
```

- 仅在 `send_voice_msg` 同步合成失败时为非空（inline `<speak>` 失败见 §1.5.0b `inline_speaks[]`，#176）；`(message, position)` 唯一，是 live SSE `voice_tool_error` 的 durable 同值投影；无失败时为 `[]`；非 assistant 行恒为 `[]`。
- 失败合成不建立 attachment / transcript，因此前端不得据该字段创建 audio player、附件占位或显示原文；assistant 行只展示 bounded safe code（`send_voice_msg 调用失败` + code）。
- live 与 durable 按 turn/position 去重；completed Message 的 code 不重复显示。

**CP-C/CP-E voice attachment transcript（additive）**：成功语音在 `presentations[]` 的 `voice` 项中内联 ready audio `media`（#84，不再出现在 `attachments[]`），不携带 transcript。按需读取：

`GET /api/agents/conversations/<conversation_id>/message-attachments/<attachment_id>/transcript/`

```json
{ "transcript": "exact archived spoken_content" }
```

- **服务端约束**：仅当前 conversation 内 `source="voice_msg"`、ready audio且存在 rendered attempt时返回 200；其它附件、跨 conversation或缺失 outcome一律 scoped 404。该 API 无 playback-complete写入，不建立已播放状态。
- **V4 前端消费规范（CP-E）**：
  - 仅 `voice` surface 的播放器在自然播放结束（`ended` 事件）后发起请求（资格由 surface 显式给出，藏品音频不请求）；
  - 每个组件挂载周期内至多请求一次（once per mount），成功后在气泡下方展示 exact archived transcript；
  - 严禁在 mount、play、pause、全局互斥强制暂停、媒体加载错误或 unmount 时发起请求；
  - 遇到 404、格式异常或网络错误时静默 fail-closed，绝不泄漏响应原文，绝不打断音频播放；
  - 页面刷新或组件 remount 后 transcript 初始隐藏，直至新播放器自然播毕；
  - voice player 与文本朗读点播（Read-Aloud）及其他附件音频统一受 `globalAudioPlaybackManager` 互斥调度（起播一方自动暂停另一方）。

### 12.2 点播触发与状态轮询

**PATCH /api/agents/conversations/<pk>/messages/<message_pk>/**

替换一条助手消息的正文（#107）。不截断后续消息，也不重新生成；后端不检查会话运行状态。

- 请求：`{"content": "<新正文>"}`，写入前经过 `filter_content`
- 成功：`200`，返回该行的 `Message` 投影；过滤后与原文相同时不写库
- 会话或消息不存在、消息不属于该会话：`404 {"code": "not_found", "error": "..."}`
- 消息不是 assistant：`400 {"code": "message_not_editable", "error": "..."}`
- `content` 缺失、不是字符串，或过滤后为空白：`400 {"code": "content_required", "error": "..."}`
- 语音（#176）：正文、情绪或 `tag_index` 任一改变的 `<speak>` 同事务失去旧语音与尝试，未变的保留；响应中的 `presentations[]` / `inline_speaks[]` 即为最新状态（改过或补全闭合的为 `unrendered`）。编辑从不自动合成；前端整行替换，不自行比对正文
- 下游：Runtime 下一轮因历史分叉自动 rebase；Direct 编辑落在 Buffer 区时，提交后丢弃本地 snapshot 和远端 cache

**POST /api/agents/conversations/<pk>/messages/<message_pk>/local-file/**

只读预览 assistant 消息正文中 Markdown 本机文件链接指向的文本 / 代码文件（#91）。不落盘、不建表，每次读取文件当前内容。

- 请求：`{"href": "<正文里的完整原始链接目标，含 #L 片段>"}`；支持 `file:///D:/...`（URL 解码）与盘符绝对路径 `D:\...` / `D:/...`
- 来源一致性：`href` 必须逐字出现在该 assistant 消息 `content` 中，再拆 fragment、解析路径
- 成功：`200 {"name": "<文件名>", "content": "<UTF-8 文本，最多 1 MiB>", "size": <返回字节数>, "truncated": <bool>}`
- 扩展名白名单（大小写不敏感）：`.py .pyi .ts .tsx .js .jsx .mjs .cjs .json .jsonl .md .markdown .txt .log .yaml .yml .toml .ini .cfg .conf .csv .tsv .html .htm .xml .svg .css .scss .sql .sh .bash .ps1 .bat .cmd .rs .go .java .c .h .cpp .hpp .cs .vue`；HTML / XML / SVG 仅作源码文本
- 失败统一 `{"error_code": ...}`：`href_required`（400）、`message_not_found`（404，含跨会话 / 非 assistant / href 不在正文）、`file_not_found`（404，含目录）、`unsupported_path` / `unsupported_type`（422）、`read_failed`（500）
- `#L21` / `#L21-L40` 行号由前端解析定位，后端只忽略 fragment

**POST /api/agents/conversations/<pk>/messages/<message_pk>/tts/**

客户端以消息身份发起点播请求，请求体为 `{}`（禁止携带文本、情绪或配置，全由后端推导）。

- **Cache Hit**（HTTP 200 OK）：已存在有效音频缓存，直接返回可播放资源：
  ```json
  {
    "status": "playable",
    "content_url": "/api/agents/conversations/1/messages/4201/tts/content/",
    "duration_ms": 3200
  }
  ```
- **Cache Miss / In-Flight**（HTTP 202 Accepted）：后台线程池已排队或正在生成：
  ```json
  {
    "status": "warming" | "generating",
    "retry_after_ms": 1500
  }
  ```
  - `warming`：TTS 引擎冷启动/加载中（真机冷加载约 54 秒）；客户端展示“启动中”（`aria-busy`，aria-label“声音正在启动”）并继续按 `retry_after_ms` 观测；
  - `generating`：引擎已就绪、正在渲染；客户端展示“生成中”；
  - 两个状态都必须携带正有限 `retry_after_ms`；缺失或畸形按契约失败处理，客户端不得发明轮询间隔。
- **不可用**（HTTP 503，`status: "unavailable"`）：
  ```json
  {
    "status": "unavailable",
    "code": "runtime_unavailable" | "engine_unavailable" | "unauthorized",
    "message": "TTS service is temporarily unavailable."
  }
  ```
- **失败可重试**（HTTP 504 / 500，`status: "failed_retryable"`）：
  ```json
  {
    "status": "failed_retryable",
    "code": "generation_timeout" | "generation_failed" | "synthesis_failed",
    "message": "Voice generation failed. Please retry."
  }
  ```

**GET /api/agents/conversations/<pk>/messages/<message_pk>/tts/**

只读状态查询接口（客户端按 `retry_after_ms` 间隔轮询，不触发新任务）。

- 未触发点播时：`200 {"status": "idle"}`
- 物理文件缺失/过期/损坏时：`GET /tts/` 状态查询自动检测并稳定幂等返回 `200 {"status": "idle"}`，支持客户端重新发起 `POST` 生成；
- 渲染中：`202 {"status": "warming" | "generating", "retry_after_ms": 1500}`
- 已就绪：`200 {"status": "playable", "content_url": "...", "duration_ms": 3200}`
- 假死超时（超过后端 job 预算未完成；`TTS_JOB_TIMEOUT_SECONDS` 默认 900 秒）：`504 {"status": "failed_retryable", "code": "generation_timeout", "message": "Voice generation timed out. Please retry."}`
- 不可用：`503 {"status": "unavailable", "code": "runtime_unavailable" | "engine_unavailable" | "unauthorized", "message": "..."}`（白名单公网安全文案）
- 失败状态：`500 {"status": "failed_retryable", "code": "generation_failed" | "synthesis_failed", "message": "..."}`（消息使用白名单公网安全文案，绝不泄露内部私有指令或异常堆栈）

### 12.3 音频流式分发（含单段 Range）

**GET /api/agents/conversations/<pk>/messages/<message_pk>/tts/content/**

流式返回本地渲染就绪的音频文件（同源、受会话约束），支持单段字节 Range（RFC 9110），使 `<audio>` 可原生 seek。会话隔离 / 工件有效性 404 门禁先于 Range 判定，携带 `Range` 也不会越过门禁进入 206/416 分支。该能力对前端透明，无需新增错误映射。

- 无 `Range`、非法写法（非 `bytes` 单位、空 spec、非数字段）与多段 range：整段 `200`（`FileResponse`），响应头含 `Accept-Ranges: bytes`；
- 语法有效且可满足的单段 range（`bytes=start-end` / `bytes=start-` / `bytes=-suffix`）：`206`，精确 `Content-Range: bytes <start>-<end>/<size>` 与 `Content-Length`，仅流式读取该段字节；`end` 超出资源长度按 `size-1` 收敛，`bytes=-suffix` 的 suffix ≥ 资源长度时返回覆盖整段的 `206`，`last < first` 视为非法写法按整段 `200` 处理；
- 语法有效但不可满足（`start >= size`、suffix 长度为 0、资源为空）：`416` + `Content-Range: bytes */<size>`，响应体为有界 JSON 错误（`error: range_not_satisfiable`）；该分支不打开分发流、不回传任何音频字节（此前的有效性门禁可能已校验工件元信息，但不进入字节分发）；
- `Accept-Ranges: bytes` 与 `Cache-Control: private, no-cache, max-age=0` 适用于全部媒体响应（`200` / `206` / `416`）；其中 `Cache-Control` 的目的仍是非版本化稳定 URL 杜绝长缓存，确保消息编辑或重新生成后客户端立即获得最新音频；
- `Content-Disposition: inline; filename="msg_<id>.wav"` 仅适用于 `200` 与 `206`（`416` 不带该头）；
- 渲染 MIME 取渲染工件实际类型，缺失时回退 `audio/wav`；
- 鉴权严格按会话隔离：跨会话 / 消息不存在返回 `404`（`error: not_found`）；未渲染就绪、哈希/版本过期或物理文件缺失返回 `404` 并附加 `code: audio_artifact_missing`。

### 12.4 前端 5 态生命周期映射与错误矩阵

前端状态机统一收敛为 6 态（CP-B 增加 `warming`）：
```text
unavailable       -> 控件不展示或禁用（role!=assistant / 无声线或非激活 / 空台词 / 权限不足）
idle              -> 控件就绪待播放（available=true, cached=false）
warming           -> 引擎冷启动中（展示“启动中” + `aria-busy`，aria-label“声音正在启动”，无取消/百分比）
generating        -> 渲染生成中（展示局部 loading / pulse 动画）
playable          -> 渲染完成可播放（挂载 content_url，支持播放进度条）
failed_retryable  -> 生成失败可重试（保留播放控件，展示重试按钮）
```

观测窗口：客户端点击后最长观测 960 秒（后端 job 预算 900 秒 + 60 秒余量；`MESSAGE_VOICE_OBSERVATION_LIMIT_MS`），到期按“生成超时/可重试”收口，不发明状态；观测间隔由后端 `retry_after_ms` 驱动（当前为 1.5 秒），客户端不得自造轮询节奏。

**错误分类与客户端行为矩阵 (Error / Action Matrix)**：

| 错误代码 (`code`) | HTTP 状态码 | 前端映射状态 | 客户端行为与 UX 处置指导 |
|---|---|---|---|
| `ineligible_message` | 422 | `unavailable` | 隐藏或禁用播放控件；不可重试 |
| `no_active_profile` | 422 | `unavailable` | 声线未绑定或非激活状态；隐藏或禁用播放控件；不可重试 |
| `not_found` / `audio_artifact_missing` | 404 | `unavailable` | 会话/消息不存在或音频文件丢失/过期；content 端点返回 404；status 轮询自动降级为 idle |
| `runtime_unavailable` | 503 | `failed_retryable` | 保留控件，显示重试入口；提示“语音服务未就绪” |
| `engine_unavailable` | 503 | `failed_retryable` | 保留控件，显示重试入口；提示“语音引擎未就绪” |
| `unauthorized` | 503 | `failed_retryable` | 保留控件，显示重试入口；提示“语音服务未授权” |
| `generation_timeout` | 504 | `failed_retryable` | 保留控件，显示重试入口；提示“生成超时，点击重试” |
| `generation_failed` / `synthesis_failed` | 500 | `failed_retryable` | 保留控件，显示重试入口；提示“生成异常，点击重试” |

---

## 第十三篇：V4 Collection / Library 后端契约（B1）

> 本篇记录已实现的后端事实，供 Desktop P4 消费；它不代表 Library 前端已施工或
> 后端已部署。统一前缀为 `/api/collection/`。

### 13.1 身份与领域边界

- 人类 Library HTTP CRUD / 浏览沿用当前产品 HTTP 边界，B1 不扩大全站认证。
- Agent/tool/runtime 读取必须在后端 service 内传入真实 `ToolCallerIdentity`，且
  `agent_type == "g045"`；header、query、body 自报 agent type 或 preset id 均无效。
- `StoredAsset` 表示 exact bytes；`AttachmentProvenance` 表示一次新上传；
  `CollectionItem` 表示一个已收藏的来源。同一来源身份（attachment provenance、
  Chronicle highlight、整条 Message 文本或同一 Message 中的同一摘录）只对应一个
  Item；重复收藏不新建 Item，只为该收藏者 `collect_count` +1（§13.3）。`type=text`
  自由文本无来源身份，每次提交各建一个 Item。
- 一个 `StoredAsset`（同一份字节）最多对应一个 Item（#89）：另一次上传或另一个
  Artifact 带来相同字节时，归并到既有 Item（按重复收藏处理），原 Item 的 kind、
  原件、来源、`collected_at`、标题与 Tags 不变。
- 只有新 multipart 上传确认成功后才有 `provenance_id`。旧附件与 JSON
  `storage_path` 草稿不能冒充可收藏原件。
- 已软移除的聊天附件（#83）不能再新收藏（`409 source_provenance_unavailable`）；移除前已存在的藏品保留 provenance 与原件，不受影响。

### 13.2 路由与状态码

路径中的 `<id>` 与响应里的 `id`、`target.id` 都是 CollectionItem 的整数主键。

| Method / path | 成功响应 | 用途 |
|---|---:|---|
| `GET /items/` | 200 | cursor 浏览与筛选 |
| `POST /items/` | 201/200 | 按 discriminated `source` 收藏：新建 201，同一来源已收藏 200（返回既有 Item） |
| `GET /items/<id>/` | 200 | 详情、来源快照、派生表示、capabilities、评论与各 viewer 统计（不计 view） |
| `POST /items/<id>/view/` | 200/404 | Alicia 显式浏览一次：`{"view_count": int, "last_viewed_at": "<ISO>"}`；不存在 → 404 `collection_item_not_found`，不计数 |
| `PATCH /items/<id>/` | 200 | 更新元数据、Tags 或人工 canonical text |
| `DELETE /items/<id>/` | 204 | 删除 Item occurrence；不在请求中 unlink 原件 |
| `POST /items/<id>/comments/` | 201 | Alicia 发表评论：`{"body": "<text>"}`，trim 后 1–2000 个码点；返回完整详情形状（#92） |
| `DELETE /items/<id>/comments/<comment_id>/` | 200 | 删除 Alicia 自己（`author_type=human`）的一条评论；返回完整详情形状（#92） |
| `GET /items/<id>/original/` | 200/404 | 读取原件 bytes |
| `GET /items/<id>/representations/<kind>/content/` | 200/404 | 读取派生 artifact |
| `POST /items/<id>/representations/<kind>/retry/` | 200 | 重试真实 failed + retryable 自动派生 |
| `GET /tags/` | 200 | 当前非空 Tag 及 Item 数量 |

`GET /items/` query：

- `limit`：默认 24，范围 1–100；
- `kind`：`text | image | audio | document`；
- `tag`：按服务端 normalized Tag 精确筛选；
- `q`：title / description / context / text / Tags / succeeded canonical text 的
  lexical substring 搜索，不是 semantic/vector search；
- `recent=1|true|0|false`：true 表示最近 30 天；
- `month=YYYY-MM`：本地自然月（`LOCAL_TIME_ZONE`），严格格式，非法 → 400 `invalid_request`；与 `recent` 同传取交集；
- `link=1|true|0|false`：true 只留 `text_content` 含 `http://` / `https://` 的藏品（标题、描述、Tags、提取文本不算）；
- `recent` 与 `link` 共用一个布尔解析：大小写不敏感，空值为 false，其他值 → 400 `invalid_request`；
- `cursor`：签名、filter-bound 的 `(collected_at, id)` 降序游标。

列表信封：

```json
{
  "items": [
    {
      "id": <int>,
      "kind": "image",
      "title": "...",
      "description": "...",
      "collection_context": "...",
      "preview": "...",
      "tags": ["reference"],
      "source": {"type": "attachment", "key": "<opaque-key>"},
      "target": {"type": "collection_item", "id": <int>},
      "search_target": "collection",
      "collected_at": "<ISO-8601>",
      "updated_at": "<ISO-8601>"
    }
  ],
  "next_cursor": "<opaque-or-null>"
}
```

### 13.3 创建与更新

通用创建字段：`title?`、`description?`、`collection_context?`、`tags?`（最多
32 个、每个最多 50 字符）以及下列一种 `source`。`description` 是藏品唯一的客观
描述，strip 后最多 500 字符；新建、重复收藏和 `PATCH` 三处同一上限，超出返回
`400 invalid_request`：

```json
{"source":{"type":"attachment","provenance_id":"<uuid>"}}
{"source":{"type":"text","text":"明确提交的文本"}}
{"source":{"type":"message","message_id":123,"text":"消息中的明确摘录"}}
{"source":{"type":"chronicle_highlight","highlight_id":456}}
{"source":{"type":"assistant_artifact","artifact_id":31}}
```

- attachment / highlight / message 来源均由服务端核验；message 的 `text` 必须真实
  出现在该 Message；promotion 不修改或删除原 Chronicle highlight。
- **assistant_artifact**（#74）：仅 `presentations[].collectible=true` 的 Artifact 可收；按其
  ready 呈现附件新建 `image` / `audio` 藏品，字节复制为独立 Collection 原件（同 hash 复用 Asset），
  不产生 `provenance_id`；之后删除聊天附件不影响藏品。Artifact 不存在 → `404 source_not_found`；
  不可收藏 → `400 source_type_mismatch`；呈现附件缺失 / 非 ready / 原件不可读 → `409 source_unavailable`。
  未传 `description` 时新建藏品预填：语音为口播正文，图片仅在描述已就绪时为其描述，否则为空；
  超 500 字截为 499 字 + `…`。显式传 `""` 保持空；重复收藏不重新预填。
- **collect-or-increment**：来源身份为 `(source.type, 实体, scope)`，message 来源中
  `text` 等于整条 `Message.content` 与摘录各自算不同 scope。来源尚未收藏 → 新建
  Item 并返回 `201`；已收藏（含 §13.1 的同字节归并）→ 返回既有 Item 与 `200`，本次的
  `title` / `tags` 不改写既有 Item；非空 `description` **只在既有描述为空时补全**，既有
  非空描述永不被覆盖（#89 D4-A；改描述请用 `PATCH`）。两种响应正文均为 §13.4 详情，并额外带
  `"collect_outcome": "created" | "already_collected"`。
- 每次被接受的收藏（首次、重复、同字节归并；Alicia 或 Agent）都追加一条只增不改的
  收藏经历 `collect_events[]`（§13.4），与 Item 写入同一事务。
- 每次被接受的 POST 都为 Alicia 计一次 `collect_count`（含首次）；不承诺调用级幂等，
  客户端重试即算再收藏一次。
- 首次收藏的 `collection_context` 保留在 Item 上。重复收藏时的非空
  `collection_context`：既有 context 为空则填为 context；既有 context 非空则不覆盖，
  追加为一条只增不改的收藏评论。评论与各 viewer 的计数只在详情里读取（§13.4）。
- `PATCH` 只接受 `title`、`description`、`collection_context`、`tags`，以及：

```json
{
  "manual_representation": {
    "kind": "document_extracted_text",
    "canonical_text": "人工校准文本"
  }
}
```

`manual_representation` 只接受 document Item 的 `document_extracted_text`，其他
kind 或其他 Item 返回 `400 invalid_request`；图片/音频"在说什么"一律改 `description`。
producer 投影为 `human` / `manual-v1`。不可变 source、kind、asset 与来源身份不能通过 PATCH 改写。

### 13.4 详情与派生状态

详情包含列表 card 的全部字段，并增加：

```json
{
  "source": {"type":"attachment","key":"...","snapshot":{"message":{}},"available":true},
  "text_content": "",
  "asset": {"sha256":"...","file_size":123,"mime_type":"image/png","status":"ready"},
  "representations": [
    {
      "kind": "image_preview",
      "state": "succeeded",
      "canonical_text": "",
      "content_url": "/api/collection/items/<id>/representations/image_preview/content/",
      "artifact_mime_type": "image/png",
      "producer_type": "deterministic_preview",
      "producer_version": "collection-cp4-v1",
      "model_identity": "",
      "attempt_count": 1,
      "retryable": false,
      "retry_url": null,
      "error_code": "",
      "updated_at": "<ISO-8601>"
    }
  ],
  "capabilities": ["update","delete","read_original"],
  "original_content_url": "/api/collection/items/<id>/original/",
  "comments": [
    {"id": <int>, "author_type": "human", "author_label": "Alicia", "body": "...", "created_at": "<ISO-8601>", "can_delete": true}
  ],
  "collect_events": [
    {
      "id": <int>, "collector_type": "human", "collector_label": "Alicia",
      "source_type": "attachment",
      "source_message": {"message_id": 123, "conversation_id": 7, "index_in_session": 4, "role": "user", "created_at": "<ISO-8601>"},
      "note": "", "collected_at": "<ISO-8601>"
    }
  ],
  "viewer_stats": [
    {
      "viewer_type": "human", "viewer_key": "alicia", "label": "Alicia",
      "view_count": 4, "show_count": 1, "collect_count": 1,
      "last_viewed_at": "<ISO-8601-or-null>"
    }
  ]
}
```

- `comments` 按 `created_at, id` 正序，不暴露作者 key；`can_delete` 只在 `author_type=human` 时为 true，前端据此显示删除入口，不自行推断（#92；Library 展示时倒序为新到旧）；`viewer_stats` 每个 viewer 一行，human 在前。
  `label` / `author_label`：human → `Alicia`；`preset:N` → 该 `AgentPreset.name`，preset 已不存在 → `preset:N`。
  两个字段只出现在详情形状（GET / PATCH / POST 创建 / retry 的响应），列表 item 没有。
- `collect_events`（#89）按 `collected_at, id` 正序，每次被接受的收藏一条，只在详情形状里出现。
  `collector_type` ∈ `human` / `agent` / `legacy`（`legacy` 仅为 migration 0010 回填的历史收藏）；
  `collector_label` 规则同 `author_label`，`legacy` 固定为 `早期记录`。
  `source_type` 是这一次收藏的来源类型，同字节归并时可与 Item 自身的 `source.type` 不同。`source_message` 与 `source.snapshot.message` 同形，
  无法确定时为 `null`。`note` 是本次附言原文；附言既有的 reason / comment 落点不变。
  Library 的「收藏经历」展示尚未施工，现有 Desktop 不读取该字段。

`source.snapshot.message` 是来源 Message 的 canonical 快照，attachment 与 message
两类来源同形：`{message_id, conversation_id, index_in_session, role, created_at}`；
无法确定唯一来源 Message 时为 `null`。message 来源快照中同名的顶层键仅为兼容保留，
新消费者只读嵌套 `message`。
assistant_artifact 来源快照只记来源关联：`{artifact_id, producer, filename, mime_type, file_size,
conversation_id, message}`；Artifact 删除后 `source.available=false`，快照与藏品原件保留。

- `asset` 对 text 为 `null`；`original_content_url` / `read_original` 仅在 Asset ready
  时出现。
- representation `state` 仅为 `pending | succeeded | failed | unavailable`。
  `content_url` 仅在 succeeded 且有 artifact 时出现；`retry_url` 仅在 failed 且
  retryable 时出现。
- representation `kind` 只有三种原件的确定性派生：image `image_preview`、audio
  `audio_playback`、document `document_extracted_text`。藏品的客观描述只在
  `description`，不再有描述、转写或摘要类 representation（migration 0007 已删除
  `image_neutral_description` / `image_subjective_reserved` / `audio_transcript` /
  `document_summary`）。
- representation 的 granular `error_code`（例如 `image_preview_failed`、
  `document_extraction_unavailable`）是可展示的派生状态，
  不是独立 HTTP 错误信封。

### 13.5 原件与派生内容

- 原件/派生内容以 `FileResponse` 返回，并带
  `Cache-Control: private, max-age=0` 与 `X-Content-Type-Options: nosniff`。
- 内容不存在、Asset 不可读或 trusted-agent 未授权统一映射为：
  `404 {"error":"Collection content not found","code":"collection_item_not_found"}`；
  客户端不得据此推断隐藏资源是否存在。

### 13.6 实际公共错误词表

普通 JSON 错误信封统一为 `{"error":"<safe message>","code":"<stable code>"}`：

| code | HTTP | 公开触发面 |
|---|---:|---|
| `invalid_request` | 400 | body/query、source 字段、mutable field 或手工 representation 非法 |
| `malformed_cursor` | 400 | cursor 签名、版本或 filter binding 非法 |
| `collection_item_not_found` | 404 | Item/representation 不存在；亦为内容读取统一 404 code |
| `source_not_found` | 404 | Message、Chronicle 或 assistant_artifact source 不存在 |
| `source_type_mismatch` | 400 | source type/kind/selection 不匹配 |
| `source_unavailable` | 409 | assistant_artifact 的呈现附件缺失、非 ready 或原件不可读 |
| `source_provenance_unavailable` | 409 | provenance 不存在或不是已确认新上传 occurrence |
| `asset_missing` | 409 | 创建收藏时 managed original 已不可用 |
| `asset_verification_failed` | 409 | Collection 原件 hash/size 校验失败（`CollectionAssetError`）；chat 附件原件确认失败（SSE；本轮附件均未绑定，未调用模型） |
| `derivation_not_retryable` | 409 | representation 不在 failed + retryable 自动派生状态 |
| `invalid_comment` | 400 | 评论 `body` 非字符串、trim 后为空或超过 2000 个码点（#92）；请求体非对象或缺 `body` 仍是 `invalid_request` |
| `comment_not_found` | 404 | 该 Item 下没有这条评论（#92） |
| `comment_not_deletable` | 403 | 试图删除 Agent 评论（#92），评论保留 |

`collection_agent_unauthorized` 是 trusted-agent service 的授权 code；HTTP 内容读取故意
将它掩蔽为上述统一 404，不直接发给前端。当前没有公开 Asset 删除 API，因此不公开
`asset_still_referenced`；当前也没有通用 `derivation_failed` HTTP code，派生失败使用
representation 自身的 granular `error_code`。客户端不得为这两个未实现 code 写必需分支。

### 13.7 部署与可用性门禁

Collection migration `0001–0007` 必须在 **Django 后端与 Runtime 任一服务启动前**
应用并通过 `python.exe manage.py migrate --check --noinput`。共享 APScheduler 的
Collection GC / recovery jobs 会直接查询这些表；缺表必须阻止启动/显式失败，禁止吞错后
伪装服务可用。部署时按项目规范同步显式重启 `run-exocore` 与 `run-runtime`；不得只重启
一端。本契约落盘不等于真实库已 migrate，也不等于 Desktop P4 已发布。

---

## 第十四篇  LifeUp 人升接入（#136）

### 14.1 `POST /api/lifeup/events/` — Tasker 完成回报（设备通道，非前端）

手机上的 Tasker 收到人升完成广播 `app.lifeup.task.complete` 后调用。前端 SPA 不调用本接口，这里只为协议完整而列出。

- **认证**：Cloudflare Access Service Token（隧道侧，仅覆盖 `/api/lifeup/*`）+ `Authorization: Bearer <LIFEUP_TOKEN>`。
- **请求体**（JSON；Tasker 变量是字符串，id 与时间戳接受整数或十进制数字字符串）：

| 字段 | 必填 | 说明 |
|---|---|---|
| `task_id` | 是 | 人升任务 id |
| `task_gid` | 是 | 人升任务组 id |
| `name` | 是 | 任务名，非空，≤500 字 |
| `category_id` | 否 | 清单 id，可为 null |
| `completed_at_ms` | 是 | 完成时刻，Unix 毫秒（Tasker `%TIMEMS`） |

- **幂等**：`(task_id, completed_at)` 相同视为同一事件；Tasker 重发同一 body 不会重复记录。
- **响应**：200，`Content-Type: text/plain; charset=utf-8`。正文每行一条待派发的 `lifeup://` 链接，没有待派发指令时为空正文。Tasker 只在 200 且正文非空时逐条打开。
- **派发语义（at-most-once）**：链接写进某次响应即标记已派发，之后不再重发；响应丢失就丢，由阿莱重新派。

| 场景 | HTTP | code |
|---|---|---|
| 服务端未配置 `LIFEUP_TOKEN` | 503 | `lifeup_not_configured` |
| 缺 token / scheme 不是 `Bearer` / token 错 | 401 | `lifeup_unauthorized` |
| 请求体校验失败（`details` 为字段错误） | 400 | `lifeup_invalid_payload` |

错误信封为 `{"error": <message>, "code": <code>}`，400 额外带 `details`。

### 14.1b `POST /api/lifeup/sync/` 与 `POST /api/lifeup/open/` — 清单同步 / 打开人升（设备通道，非前端，#136 阶段 1.6）

认证与错误码同 14.1。请求体是手机从人升 Cloud 拉到的快照，四个分段都可选，但至少给一个；只给出的分段会被更新（partial sync）：

| 分段 | 形状 | 说明 |
|---|---|---|
| `tasks` | 行数组 | 每行 `gid`（必需，正整数）、`name`（必需）、`id`、`frequency`、`category_id`/`categoryId`、`is_frozen`/`isFrozen`（`true`/`false`/`null`，`null` 表示未知） |
| `items` | 行数组 | 每行 `id`（必需）、`name`（必需）、`price`、`own_number`/`ownNumber`、`category_id`/`categoryId`、`unlist`（为真的不入清单） |
| `skills` | 行数组 | 每行 `id`（必需）、`name`（必需）、`level`、`exp` |
| `coin` | 整数 / 数字字符串 / `{"value": int}` | `api_result: false` 拒收 |

- 每个分段也可以是 Cloud 原始信封 `{"code": 200, "message": ..., "data": [...]}`，`code` 不是 200 时整笔 400。
- 分段不是列表、金币不合法、请求体为空对象（`/sync/`）→ 400 `lifeup_invalid_payload`；单行无效（非对象、空名、缺正整数 id）跳过并计入 `skipped`。
- **`/sync/`**：只写清单，**绝不派发** queue。响应 200 JSON：`{"ok": true, "synced_at": "<UTC ISO>", "counts": {"tasks": N, "items": N, "skills": N}, "skipped": N, "coin": int|null}`。
- **`/open/`**：body 非空时先按上表校验并同步（校验失败 400，既不同步也不派发），然后派发全部待派发指令；body 为 `{}` 时只派发。响应与 14.1 相同（`text/plain`，每行一条链接），不写完成记录。

### 14.2 `lifeup:` 链接协议（Desktop 渲染约定）

阿莱的 `lifeup_checker` / `lifeup_gift` / `lifeup_raw` 工具在 `link` 模式下，会在助手回复里写 Markdown 链接 `[文字](lifeup://api/<api>?k=v&...)`。

- 前端必须把它渲染为 **href 原样保留**的 `<a>`，点击交给系统唤起人升 App。
- 只额外放行 `lifeup` 协议，其余协议的过滤行为不变。
- 常见端点：`goto`（`page=task_detail`）、`complete`、`add_task`、`reward`、`add_item`，`lifeup_raw` 可出现官方任意方法。参数值已按 RFC 3986 百分号编码（空格为 `%20`），`callback` 参数里嵌套的 `lifeup://` 链接是二次编码的，前端不要二次编码或解码。

## 第十五篇  自检事件与归档 Register（#145）

每趟自检（ordinary / deep）对应一条 `MaintenanceEvent`，`run_id` 与自检日志 / run-state 一致。错误信封同第九篇：`{"error": "...", "code": "..."}`。

### 15.1 自检事件 — 列表

**GET /api/agents/maintenance/events/?preset_id=<int>&limit=<int>&offset=<int>**

参数校验与第九篇 9.1 相同（`preset_id` 必填且存在；`limit` 默认 20、最大 50；`offset` 非负；违规 → 400，code 为 `preset_id_required` / `invalid_preset_id` / `preset_not_found` / `invalid_limit` / `invalid_offset`）。排序 `started_at DESC, id DESC`。

```json
{
  "events": [{
    "run_id": "a1b2c3d4",
    "preset_id": 1,
    "mode": "ordinary",
    "status": "succeeded",
    "note_status": "written",
    "molt_note": "…",
    "operation_counts": {"Register": {"edit": 1, "archive": 2}, "recent_alicia": {"edit": 1}},
    "started_at": "2026-12-03T02:00:00+00:00",
    "completed_at": "2026-12-03T02:20:00+00:00"
  }],
  "total_count": 1,
  "has_more": false
}
```

| 字段 | 类型 | 说明 |
|---|---|---|
| run_id | string | 8 位小写 hex |
| preset_id | int | |
| mode | string | ordinary / deep |
| status | string | running / succeeded / failed |
| note_status | string | pending / written / missing（Molt Note 是否写成） |
| molt_note | string | 本体亲笔整理手记；未写成为空字符串 |
| operation_counts | object | `{table: {action: n}}`，由 `diff_records` 派生；失败 run 同样给出已落库改动 |
| started_at / completed_at | datetime | ISO-8601；`completed_at` 运行中为 null |

### 15.2 自检事件 — 详情

**GET /api/agents/maintenance/events/<run_id>/** — 非 8 位 hex → 400 `invalid_run_id`；不存在 → 404 `event_not_found`。

在列表字段之外返回：

| 字段 | 类型 | 说明 |
|---|---|---|
| diff_records | array | 确定性变更账本，见下 |
| register_before / register_after | array | active long Register 快照 `[{id, content, modified_at}]`（`register_after` 仅成功收口时写入，否则 `[]`） |
| error_summary | string | 失败原因码；成功为空字符串 |
| curation_window_start | datetime | 可为 null（首次 / force） |
| window_end | datetime | 本趟冻结窗口上界 |

`diff_records` 每项：

```json
{"seq": 0, "phase": "phase1|branch1|branch2|archive|molt",
 "table": "Register|PrivateLog|MemoryPlasmid|ChronicleEntry|recent_alicia",
 "target": null, "action": "add|edit|delete|archive", "id": 12,
 "before": {"content": "…"}, "after": {"content": "…"}, "at": "2026-12-03T02:05:00+00:00"}
```

- `add` 时 `before=null`；`delete` 时 `after=null`；只记录实际成功的改动。
- 快照字段：Register `content, lifespan, modified_at`；PrivateLog `content, vibe`；MemoryPlasmid `content, scope, tags, trigger_words, weight, type, tacit, inside_joke`；ChronicleEntry `content, event_time, scope, kind, keywords`；recent_alicia `{"text": 全文}`（此时 `id=null`，`target="CacheContext/20_recent_alicia.md"`）。
- 所有时间值均为 ISO-8601 字符串（`event_time` 为 `YYYY-MM-DD`）。

### 15.3 归档 Register — 列表

**GET /api/agents/registers/archived/?preset_id=<int>** — `preset_id` 校验同 15.1。按 `last_modified_at` 升序。

```json
{"registers": [{"id": 42, "content": "…", "last_modified_at": "2026-11-20T02:00:00+00:00"}]}
```

`last_modified_at` 是条目最后一次被编辑的时间（系统归档本身不刷新它）；不提供 `archived_at`。

### 15.4 归档 Register — 恢复

**POST /api/agents/registers/<pk>/restore/** — 无请求体。archived → long（`expires_at=null`，刷新 `last_modified_at`），200 返回与 15.3 同形的单项。目标不是 archived → 409 `not_archived`；不存在 → 404 `register_not_found`。

## 附录 A — Typed Error Shape (§P1-11 commit 6)

SSE 和 async polling 共用的稳定 error payload：

```json
{
  "code": "auth_error",
  "message": "API key invalid or expired.",
  "provider": "gemini", "model": "gemini-2.5-flash",
  "endpoint_id": 1, "retryable": false
}
```

### Error Codes

| code | 触发条件 | retryable |
|---|---|---|
| `auth_error` | HTTP 401/403。vertex（#134）：`message` 为固定中文——本机 ADC 凭据失效时提示重新 `gcloud auth application-default login`；Vertex 返回 401/403 时提示检查 ADC 账号的 Vertex AI 权限与 API 启用状态。不透出 provider 原文 | false |
| `config_error` | 本地配置缺失，请求未发出。vertex（#134）：未设置 `EXOCORE_VERTEX_PROJECT_ID`，或本机没有 ADC（未运行 `gcloud auth application-default login`）；`message` 为固定中文操作提示 | false |
| `rate_limited` | HTTP 429 | true |
| `service_unavailable` | HTTP 5xx | true |
| `transient_error` | 可重试的临时故障（如流式超时）。vertex（#134）：刷新 ADC token 时连不上 Google 认证服务，`message` 为固定中文 | true |
| `target_resolution_error` | resolver 失败 | false |
| `request_too_large` | 发送前校验：请求超过 Endpoint provider 声明的体积上限（目前仅 vertex：单个 inline 附件原始字节 > 256 MB，或整个请求 > 500 MiB）。请求未发出；`message` 说明是单个附件还是整个请求、实际大小与上限 | false |
| `protocol_error` | provider 返回违反 gateway 契约的数据 | false |
| `model_not_found` | direct API provider 不提供该模型：HTTP 404、"model not found"，或 DeepSeek HTTP 400 "The supported API model names are…"；`message` 为 `<Endpoint 名> 不提供模型 <model>（可能已下线或改名），请切换模型。` | false |
| `frozen_execution_unavailable` | Subscription Runtime（AGY）路径：请求模型不在 Runtime 启动预检得到的 `agy models` 列表中，在发往 AGY 之前即拒绝。payload 仅 `{code, message}`，`message` 为 `<Endpoint 名> 当前不提供模型 <model>，请切换模型。` | false |
| `runtime_turn_in_progress` | AGY 路径：同会话仍有另一条活跃请求，本轮不触发自动恢复。payload 仅 `{code, message}`，`message` 为 `上一轮 AGY 仍在处理中，请稍后再试。系统会自动继续恢复。` | true |
| `runtime_recovery_retryable` | AGY 路径：自动恢复暂时无法完成（Runtime 不可达、client 不可用或暂时状态冲突），已持久化的恢复进度保留。payload 仅 `{code, message}`，`message` 为 `AGY 会话暂时无法完成恢复，请稍后再试。` | true |
| `runtime_continuity_integrity_error` | AGY 路径：会话 continuity 存在身份/完整性矛盾，为避免重复执行停止发送。payload 仅 `{code, message}`，`message` 为 `AGY 会话状态异常，已停止发送以避免重复执行。` | false |

AGY continuity 恢复是后端自动行为（#118）：普通发送遇到未决/中断的旧 generation 时，后端在写本轮 user Message 前自动结算或退役旧 generation 并以下一 generation 继续，无需用户确认；上述三码仅在无法安全自动完成时出现，作为普通 SSE / async `error` 处理。不新增事件类型、字段或 UI；不再出现 `Known runtime continuity requires explicit recovery`。

### target_resolution_error 子 code

`model_not_found` / `endpoint_not_found` / `model_disabled` / `endpoint_disabled` /
`incompatible_pair` / `ambiguous_endpoint` / `model_not_in_main_pool` /
`main_not_resolvable_here` / `alias_not_found` / `alias_provider_mismatch` /
`managed_runtime_requires_chat_resolver` / `runtime_preset_not_allowed` /
`runtime_rejects_api_key_alias` / `unknown_execution_pair`

## 附录 B — ProviderProfile 参考值

| id | display_name | base_url | payload | cache | attachments | execution_type | execution_adapter | requires_endpoint_api_key | supported_models / mapping |
|---|---|---|---|---|---|---|---|---|---|
| gemini | Gemini 官方 | "" | gemini | remote_reference | file_uri, inline_text, inline_image, inline_audio, inline_document | direct_api | internal_http | true | 按 `supported_families` 放行 |
| vertex | Vertex AI | "" | gemini | inline_chunk | inline_text, inline_image, inline_audio, inline_document | direct_api | internal_http | false | exact allowlist（唯一真源：`engines/provider_profiles.py` 的 `vertex`）。标准 Vertex，本机 ADC 认证（不绑 Endpoint Key，Key 页不提供 vertex 平台），后端 `.env` 的 `EXOCORE_VERTEX_PROJECT_ID`（必填）/ `EXOCORE_VERTEX_LOCATION`（默认 global），API v1，`aiplatform.googleapis.com`；无 Files API / provider cache / inline batch；发送前按 profile 上限校验体积（`request_too_large`），#134 |
| deepseek | DeepSeek 官方 | https://api.deepseek.com/v1 | openai | inline_chunk | inline_text, inline_image | direct_api | internal_http | true | 按 `supported_families` 放行 |
| openrouter | OpenRouter | https://openrouter.ai/api/v1 | openai | inline_chunk | inline_text, inline_image | direct_api | internal_http | true | 按 `supported_families` 放行 |
| glm | GLM 官方 | https://open.bigmodel.cn/api/paas/v4 | openai | inline_chunk | inline_text | direct_api | internal_http | true | 按 `supported_families` 放行 |
| antigravity | Antigravity Subscription | "" | runtime | runtime_managed | —（`runtime_attachment_mimes`: png/jpeg/webp/text/wav/webm） | managed_runtime | subscription_runtime | false | exact allowlist（唯一真源：`engines/agy_execution_map.py` 的 key 集；slug 与档位归 ExoCore，#51） |
| pi | Pi Subscription | "" | runtime | runtime_managed | —（`runtime_attachment_mimes`: png/jpeg/webp/text，不含 audio） | managed_runtime | subscription_runtime | false | exact allowlist（唯一真源：`engines/pi_execution_map.py` 的 key 集，#153） |

supported_families:
- gemini: (gemini)  
- vertex: (gemini)
- deepseek: (deepseek)  
- openrouter: (openrouter, gemini, deepseek)  
- glm: (glm)
- antigravity: ()
- pi: ()

antigravity 的 requested model → AGY slug 映射只在 ExoCore 一处：
`engines/agy_execution_map.py` 维护 `(model, thinking level) → 完整 AGY slug`，
其结果随 `TurnRequest.requested_provider_model_slug` **原样**发给 Subscription Runtime；
Runtime 收到后逐字应用，不再自己推算档位（仅当字段缺省时保留旧推导路径）。
档位差异按模型各写各的：4 Carbon 只有 `-low/-medium/-high`（`auto` → `-medium`，`max` → `-high`）；
Helium / 4 Neon 多一档 `-xhigh`（`max` → `-xhigh`，`auto` → `-high`）；
`off` 一律落该模型最低档（AGY 无法关闭 thinking）。
档位只由 slug 承载，**不发送 `--effort`**（`gemini-4-argon-low` 明确拒绝该 flag）。
slug 是否真的可卖由 Runtime 侧 `agy models` 目录门回答（`frozen_execution_unavailable`）；缺档直接拒绝，不降级。
ExoCore 不维护 AGY 名单：可配对模型 = 上述映射表的 key（派生到 `ProviderProfile.supported_models`，
运行期由 `Endpoint.supports_model()` 直读，不再往 DB `Endpoint` 行复印快照，#139）。
backend Endpoint 不保存 tier 映射或独立模型筛选名单。同一会话内换模型或换档位沿用同一 Runtime binding 并续接原 AGY conversation
（dispose + 以新 `--model` 重新 spawn，等于一次 prompt cache 冷启动）。
