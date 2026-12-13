# Spec Handoff：Chat 顶栏上下文条数 / Runtime 轮数统计字段（ExoCore Backend）

> **来源**：V4 Chat 统一顶栏与「博物手稿」主题改造（前端 `packages/app`）  
> **目标实施仓**：`ExoCore`（`agents` / `telemetry` / `runtime` 相关模块）  
> **兼容性**：**完全向后兼容、非阻塞**。前端对缺失字段自动降级（直连回落 DB `total_count`，runtime 仅展示标签），双方可独立推进。

---

## 1. 业务展示目标

Chat 顶栏统计条统一展示为：

```text
msg: 23 | in:23k/hit:12k(0.49)/out:1k
```

- **左侧标签**：前端根据当前选中的 `endpoint.execution_type` 与 `endpoint.provider` 自行判定：
  - `direct_api` → `msg`
  - `managed_runtime` + `antigravity` → `agy`
  - `managed_runtime` + `pi` → `pi`
- **右侧上轮统计（`in / hit(ratio) / out`）**：**已就绪**。前端直接消费 `telemetry` 事件里的 `input_chars` / `cached_input_chars` / `output_chars`（单页内存态，刷新页面后无上轮记录则不显示）。
- **左侧数字 `<N>`（本次需要后端对齐的唯一缺口）**：
  - **直连模式（`msg`）**：按当前 `session_type`（`full` / `lite`）实际装入上下文发送给模型的**消息条数**（而非仅 DB 全部历史 `total_count`）。
  - **Managed Runtime 模式（`agy` / `pi`）**：对应 runtime 活会话侧当前累计的**轮数（turns）**（因 runtime 上下文可能与本地 DB 历史不一致）。

---

## 2. 建议接口形状（供后端核实最小改动方案）

### A. 每轮 `telemetry` 事件（SSE & Polling）追加精确值

在现有 `usage_data`（已有 `platform`、`model_name`、`input_chars`、`output_chars`、`tool_calls`、`cached_input_chars`）中可选追加：

```json
{
  "context_count": 23,
  "context_count_source": "direct_full"
}
```

- `context_count`: `int | null` — 本轮实际进入上下文的消息条数（直连）或 runtime 当前轮数（`agy` / `pi`）；无法确定时为 `null`。
- `context_count_source`（可选）: `"direct_full" | "direct_lite" | "runtime_agy" | "runtime_pi"`。

### B. 首次加载 / 切模式 / 切端点时的当前读数（避免首屏必须发一轮才有数字）

因 `session_type`（`full` / `lite`）与端点切换都在前端即时发生，建议在 `GET /api/agents/conversations/<id>/`（或现有 `/cache/` 状态接口）附带一个轻量只读摘要（具体挂载点以后端成本最低为准）：

```json
{
  "context_counts": {
    "direct_full": 23,
    "direct_lite": 12,
    "runtime_turns": {
      "antigravity": 8,
      "pi": null
    }
  }
}
```

- 若 `direct_full` / `direct_lite` 在会话详情读取时计算过重，也可改为单独轻量只读字段或按需在 `cache/` 接口返回；
- 若某 runtime 当前无绑定活会话，对应值为 `null`（前端仅展示 `agy` / `pi` 标签，不造假数字）。

---

## 3. 待后端确认项

1. 直连 `full` / `lite` 的精确消息条数是否容易从现有 `HistoryChunk` / `cache_chunk` 状态直接算出，或在拼 prompt 阶段产出并随 `telemetry` 下发？
2. `antigravity`（`agy`）与 `pi` 两个 managed runtime 侧目前是否已落库或可查到当前绑定会话的轮数（turns）？
3. 最终确认的字段名与挂载位置（以便前端同步接入并更新 `ReactSheet.md`）。

登记：Alaric（pane 4）— 2026-12-13
