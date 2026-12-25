# 暂存消息 `<staged at>` 标签：后端交接 spec

来源：Alicia 2026-12-25 对 `<block>` 暂存体验的调整。后端仓库施工；前端渲染由 Desktop 侧在后端完成后接。

## 1. 目标

- 暂存消息发出时，不再使用「你在 HH:MM:SS 发出的消息被禁言了：…」这类长提示，改为短标签 + 原文。
- 前端按标签把每条暂存消息渲染成独立的用户气泡，气泡外上方显示小字「暂存 · 01:57」。
- 系统标签不进入用户消息向量。

## 2. 标签约定（前后端共用）

```
<staged at="01:57">
第一条原文

<staged at="02:03">
第二条原文
```

- `at`：用户点击发送的本地时间，`HH:MM`。
- 单个标记，**不成对**，没有 `</staged>`。原因：解析器不解析成对标签体内的标签，若包住正文，`apply_user_persisted` 就看不到暂存消息里的 `<pin>` / `<unpin>`。
- 标签独占一行，正文从下一行开始，到下一个 `<staged>` 或消息末尾为止；两条之间空一行。
- `block` 与 `backend_turn` 两种暂存原因使用同一标签。
- 只由后端在发出暂存时写入；入库正文保留标签（模型和前端都需要时间）。

一条 Message 内含多个标签，或每条暂存各存一条 Message、各带一个标签，前端都按同一规则渲染。落库形态由后端决定；现状是前者（`render_batch` 合并为一条）。

## 3. 后端改动

1. `inline_tags/staging.py`：`BLOCK_CAPTION` / `BACKEND_TURN_CAPTION` / `render_batch` 改为 §2 格式。
2. `inline_tags/parser.py`：新增 kind `staged`，params `{"at": "01:57"}`；没有 `at` 时按普通文本处理。`inline_tags/tests/parser_cases.json` 增加用例，Desktop 侧副本由前端同步。
3. `memory/text_cleaner.py`：在 `segment_and_clean` 入口、长度判断和分段**之前**剥离用户侧行内标签，复用 `inline_tags.parser.segments`（自动避开代码块），不另写正则：
   - `staged` / `roll` / `roll_result` / `timer_fired` / `unpin`：整个删除；
   - `pin`：只去外壳，保留正文；
   - 其余内容原样保留。
4. `ReactSheet.md`：更新「暂存（#130 CP4）」一节的拼接格式，两仓副本保持同步。
5. 现有断言旧文案的测试在 `inline_tags/tests/test_staging.py`（262、263、397、496 行附近）。

## 4. 现状数据（2026-12-25 只读查询）

| 内容 | 用户消息 | 向量段 |
|---|---|---|
| 旧禁言提示句 | 9 | 8 |
| `<roll_result>` | 16 | 16 |
| `<timer_fired>` | 20 | 20 |
| `<pin>` | 8 | 8 |
| `<roll=>` | 12 | 12 |

（各行可能重叠。）

## 5. 不在本次范围

- 旧的 9 条消息正文不改写。
- 旧向量重嵌：清洗规则变化后，带标签的旧消息会被 `memory/embedding_reconcile.py` 判为 `stale` / `orphan`。重嵌会调用 embedding API 并改动真实数据，由 Alicia 单独决定是否执行。注意：旧禁言提示句不是标签，新规则不会清掉它。

## 6. 上线顺序

前端接入前，`<staged at="…">` 会在用户气泡里显示为原文，不影响数据；前端接入后，这些消息会自动按新样式显示。

登记：砚（claude-opus-5-6）— 2026-12-25
