# Acceptance Spec — Issue #176 Desktop C2 Phase B Integration

- **Source Plan:** `Plan/Issue176_C2_Desktop_PhaseB_Integration_Plan.md`
- **Source Plan SHA-256:** `6784433790492b09b98a99ab968a53b31f305928556197915c09c5483d472413`
- **Adversarial Review:** `Plan/Issue176_C2_Desktop_PhaseB_Adversarial_Review_R3.md` — `PASS`
- **Cross-repo Contract:** `wt-issue176b/Plan/spec/InlineTags_CrossRepo_Contract.md` at Phase B commit `8d170f42` (`v2 R2 Erratum E1`)
- **Construction Baseline:** Desktop `main@bf4b2af54702671a31b360267bc6e62791420bd8`
- **Acceptance Owner:** Solaire（gpt-5.6-sol）
- **Frozen On:** 2026-12-28
- **Status:** `FROZEN — Construction MUST NOT modify`

---

## 1. Authority and ownership

- 本文是 Desktop C2 的外部验收合同，不规定内部类名或强制照抄 Plan 示例实现。
- Construction 可以新增和维护施工测试，但不得修改本文、R3 Plan、R3 对抗审阅报告或后端冻结 Contract。
- 当前没有预写 acceptance-owned 测试。施工交付后，Acceptance 先复用可信常驻测试，仅为未覆盖 Gate 增补 resident tests；不存在独立 acceptance 测试目录。
- Builder 的测试通过只能作为施工证据，不能替代独立验收判断。
- 任何冻结基线修订必须得到 Alicia 明确授权并记录原因。

## 2. Scope

### Covered

1. `Message.inline_speaks[]` 的四态读取、严格配对归一化及与 `presentations[]`、`voice_tool_errors[]` 的边界。
2. `<speak>` 流式、持久、成功、失败、retrying、unrendered、异常投影的唯一原位渲染。
3. speak retry/按需合成 POST、精确 Query patch、target-aware invalidation、断网解锁与 65s 有界恢复出口。
4. 助手消息 PATCH 后 `inline_speaks` / `presentations` 整行 canonical 更新。
5. Pin/Roll `human|ai` 新值及 Phase D 前 `user|assistant` 历史读兼容。
6. parser fixture 同步、动态 Markdown renderer 稳定性、播放器/剧透实例保持。
7. Desktop `ReactSheet.md` 的 v2 wire 同步。

### Excluded

- 后端 Phase B 业务代码、迁移执行、真实数据库与服务部署。
- V3 packages。
- spoiler 通知预览实现。
- Phase D 历史数据改写和旧作者值兼容删除。
- TTS 引擎、声线配置 UI、额外的错误修法建议。

## 3. Non-negotiable invariants

```text
I-01  canonical Message Query 是 speak 状态与语音 presentation 的唯一服务端事实源；不得新增第二份消息 store。
I-02  未闭合 speak：流式阶段遮蔽正文；持久阶段揭罩正文；纯空白持久正文不得留下可见气泡高度。
I-03  同一 inline voice 只能在 speak 原位出现一次；普通 send_voice_msg voice 继续位于底部媒体排。
I-04  失败主文案严格按冻结 Contract 映射；诊断码只能是弱化次级留痕，不得替代主文案；retryable=false 无按钮。
I-05  本地同 key POST 在飞时至多一个 owner；任何 settle 路径都必须释放本地 pending，不得永久锁死。
I-06  单次 POST 的 patch/invalidation 必须绑定发起时 targetConversationId；A 的结果不得刷新或改写 B。
I-07  自动恢复只允许刷新 canonical Message，不得自动补发 TTS POST。
I-08  retrying 越过 65s 前端 UX 上限后必须出现可恢复入口；后端仍返 in_progress 时立即解锁且不得重新等待 65s。
I-09  rendered 缺合法 presentation、malformed additive 项或未知组合必须 fail-closed，不得空卡、伪播放器或永久旋转。
I-10  Query 更新不得卸载同消息内正在播放的 AudioPlayerBubble 或折叠已展开 SpoilerBlock；动态链接不得读取旧 conversation/message/scope。
I-11  Message.role 保持 user/assistant 标准协议；human/ai 仅限 Inline Tags 域。
I-12  500 artifact_publish_failed + inline_speak:null 不得伪造 attempt/player，必须安全提示并重新读取 canonical Message。
```

## 4. Deterministic isolation fixture

```text
network: mocked HTTP only; no真实 TTS、付费 API 或后端服务调用
clock: fake timer for 2s polling and 64,999ms/65,000ms boundary
query cache: isolated QueryClient per case, retry=false
conversations: fixed A=41, B=42
messages: fixed assistant message ids and at least two loaded infinite pages
filesystem/database: no production writes
visibility: deterministic visible/hidden transitions
```

Required recorders:

- HTTP method/path/body recorder；
- Query key patch/invalidation/refetch recorder；
- stable DOM node identity references for `<audio>` and opened spoiler；
- timer and visibility listener cleanup observations。

## 5. Frozen Gate Matrix

| Gate | MUST requirement | Primary evidence |
|---|---|---|
| `C2-A01` | Wire 四态、配对、role、排序去重与 author 兼容准确 | unit tests |
| `C2-A02` | 完整 speak 渲染矩阵及持久未闭合揭罩 | component tests |
| `C2-A03` | inline voice 原位唯一；send_voice_msg 底部保留 | timeline integration |
| `C2-A04` | 主文案/诊断码分层及 retryable 门禁 | component tests |
| `C2-A05` | 空体 POST 与目标 tag 精确 patch | mutation/query integration |
| `C2-A06` | pending 解锁、异常收敛、null fallback | fault injection |
| `C2-A07` | target-aware A→B→A 隔离 | router/query integration |
| `C2-A08` | retrying polling、隐藏恢复、65s 出口、409 不重锁 | fake timer + visibility |
| `C2-A09` | PATCH 整行 canonical projection | query integration |
| `C2-A10` | renderer 实例稳定且动态值无旧闭包 | DOM identity integration |
| `C2-A11` | Pin/Roll human/ai + legacy read；parser fixture 一致 | parser/component tests |
| `C2-A12` | 文档、范围、构建与部署边界 | static/build/diff inspection |

## 6. Acceptance cases

### C2-A01 — Wire normalization

**Given** assistant/user rows containing valid and malformed `inline_speaks`, duplicate tag indexes, all four statuses, and all four transitional author values.

**When** rows are normalized.

**Then — MUST**

- assistant output is sorted and deduplicated by `tagIndex`; user/system/developer output is `[]`；
- failed requires non-empty error code；unrendered requires `errorCode=null,retryable=true`；rendered/retrying require `errorCode=null,retryable=false`；
- malformed entries are dropped without dropping canonical message content；
- `human|user → human`、`ai|assistant → ai`；unknown pin author is dropped；
- `voice_tool_errors` remains independent from inline speak failures。

### C2-A02 — Speak rendering matrix

The exact matrix MUST cover:

1. streaming open → “正在说话…” and hidden body；
2. streaming closed without voice → “正在合成语音…”；
3. persisted open → body rendered as ordinary Markdown, tag head absent；
4. persisted open whitespace-only → no visible body height；
5. valid voice → `AudioPlayerBubble`；
6. retrying/local pending → disabled card；
7. stale retrying → recover button；
8. failed retryable → mapped main text + weak persistent `code:` line + button；
9. failed non-retryable → same readable failure, no button；
10. unrendered retryable → click-to-synthesize；
11. no attempt or rendered without valid presentation → static “语音不可用”。

### C2-A03 — Presentation uniqueness

**Given** one inline voice with `inlineTagIndex=N` and one ordinary `send_voice_msg` voice with `inlineTagIndex=null`.

**Then — MUST** inline voice appears only in tag slot and ordinary voice only in bottom media row; neither is lost or duplicated.

### C2-A04 — Error presentation

- Contract main text must match the six frozen mapping rows.
- Machine code must not be the main accessible message.
- Persisted failed attempt must expose a visible secondary diagnostic code usable without hover.
- No speculative “edit message/check key” repair instruction is permitted.

### C2-A05 — Retry success and structured failure

**Given** a click on message/tag key.

**Then — MUST**

- exactly one empty-body POST goes to the frozen endpoint；
- same-key rapid second click produces no second POST；
- rendered response updates only target attempt/presentation；
- failed response updates only target attempt and removes only matching inline voice；
- content, other tags, ordinary voice, attachments and other messages remain unchanged。

### C2-A06 — Transport, malformed and null fallback

For network error, malformed 200, 404, preflight 422, all defined 409 branches, and 500 `inline_speak:null`:

- local pending must settle and button must become usable according to canonical state；
- no player/attempt may be invented；
- no automatic second TTS POST；
- target Query is invalidated when canonical truth is required；
- the user receives safe readable feedback；
- null publish fallback exposes `artifact_publish_failed` as secondary diagnostic evidence when available。

### C2-A07 — Route isolation

**Given** A starts a retry, route changes to B before settle.

**When** A settles as rendered, 404, 409, 422, malformed, transport error or null fallback.

**Then — MUST** only A is patched/invalidated; B receives no unrelated refetch or state; returning to A reads canonical truth.

### C2-A08 — Retrying convergence

- visible, idle page refreshes canonical messages at 2s cadence while non-stale retrying exists；
- hidden page performs no polling request；visibility restoration immediately reevaluates elapsed time and canonical state；
- `64,999ms` remains disabled；at `65,000ms` state changes without requiring a new Query data reference, timer stops when all keys are stale；
- stale retry click receiving `speak_retry_in_progress` immediately releases pending, keeps recovery available and does not restart the 65s wait；
- polling failures display non-blocking status and never POST TTS。

### C2-A09 — Assistant PATCH

PATCH success replaces the exact message across loaded pages with the full normalized row. Preserved/invalidated/unrendered voice state must be whatever the returned serializer says; frontend performs no fingerprint inference.

### C2-A10 — Stable renderer

**Given** an audio is playing and spoiler is open in the same message.

**When** another speak state, Query projection, pending snapshot, local-file pending value, message id or LifeUp scope changes.

**Then — MUST** audio/spoiler DOM instances remain mounted when their own branch is unchanged, while links and pending behavior read the latest Context values.

### C2-A11 — Pin/Roll/parser

- Pin labels and roll owner/replay behavior are equivalent for new and mapped legacy values；
- unknown `roll_result.by` does not become a known owner but remains lexically accepted, so later `tag_index` values do not drift；
- Desktop parser fixture is byte-identical to backend Phase B fixture；
- standard Message roles remain unchanged。

### C2-A12 — Scope and static gates

- No V3, backend business code, migration or real DB change in Desktop C2 diff；
- Desktop `ReactSheet.md` records `inline_speaks`, retry endpoint including 500 null fallback, PATCH invalidation and human/ai wire；
- lint, typecheck, build and diff check pass；
- deployment remains `DEPLOY-PENDING` and cannot expose C2 against old Phase A backend。

## 7. Fault-injection matrix

| Injection | Required outcome |
|---|---|
| POST rejects before response | pending released; readable transport error; target invalidated; no auto POST |
| 2xx malformed body | no local success fabrication; pending released; canonical reread |
| structured failed response | exact attempt patch; matching inline voice removed only |
| publish fallback returns null | no attempt/player fabrication; diagnostic feedback; canonical reread |
| route changes during POST | outcome remains bound to origin conversation |
| Query refetch fails during retrying | card remains recoverable; no TTS POST from poller |
| page hidden across 65s | no hidden poll request; restore recomputes stale immediately |
| stale retry returns 409 in-progress | immediate unlock; recovery remains available; no 65s reset |
| rendered attempt lacks valid media | static unavailable, never empty/spinning/player |

## 8. Regression and safety policy

### Builder focused evidence

Construction should run only the focused tests and static gates for files it changes, as listed in the frozen Plan §10. Builder must report exact commands and results.

### Acceptance-selected verification after handoff

Acceptance will select from:

- new inline speak contract/render/retry tests；
- existing inline tags CP2/CP5 tests；
- assistant message edit tests；
- voice tool error boundary tests；
- timeline visibility/presentation tests；
- route-switch/query paging regressions if the actual diff touches those paths；
- `lint`、`typecheck`、`build`、`git diff --check`。

A full V3 or full monorepo regression is not pre-required. Acceptance may broaden only if the submitted diff creates a concrete unresolved blast-radius uncertainty.

## 9. PASS condition

PASS only when:

1. Every `C2-A01`–`C2-A12` MUST assertion has independent evidence；
2. no frozen artifact was modified by Construction；
3. no test is skipped/xfail；
4. affected regressions and static gates pass；
5. no real paid network, real DB write or destructive operation occurred；
6. the final report records Desktop C2 as `PASS / DEPLOY-PENDING` with coordinated backend Phase B deployment instructions。

Any other result is `FAIL`.

## 10. Deployment handoff

```text
DEPLOY_STEP: DEPLOY-PENDING

Desktop C2 has no migration. It must deploy only in Alicia's authorized stop window together with:
- backend Phase B branch containing commit 8d170f42 or descendant;
- migrations memory.0087 and inline_tags.0008;
- the coordinated Desktop C2 build.

Acceptance does not merge or apply migrations.
```

---

Frozen by Solaire（gpt-5.6-sol）— 2026-12-28
