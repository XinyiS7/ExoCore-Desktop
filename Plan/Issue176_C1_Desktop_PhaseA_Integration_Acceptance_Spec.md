# Acceptance Spec: Issue #176 C1 — Desktop Phase A Integration

**Source plan/spec:**
- `Plan/Issue176_C1_Desktop_PhaseA_Integration_Plan.md` (`FROZEN / PASS — R5 + Acceptance Test-Scope Amendment A1`)
- `../ExoCore/Plan/spec/InlineTags_CrossRepo_Contract.md` (`FROZEN / PASS — v1 R2`)

**Acceptance owner:** Solaire / GPT-5.6 Sol
**Frozen on:** 2026-12-26
**Status:** `FROZEN — construction must not modify; Amendments A2 (2026-12-26) and A3 (2026-12-27) recorded`

---

## 1. Authority and ownership

- 本文是 Desktop C1 的独立验收合同，不是实现指南。
- Construction 可新增施工测试，但不得修改本文、降低 MUST 条件或占用下列冻结验收测试名称。
- 冻结测试必须进入 `packages/app/src/test/` 的常驻 Vitest 套件；禁止建立独立验收目录。
- Acceptance 在施工完成后优先复用可信施工测试，仅为未覆盖门禁补写 resident probes。
- 任何冻结基线变更均须 Alicia 显式批准并记录原因。

### Amendment A3 — timeline snapshot ownership（Alicia 裁定，2026-12-27）

后台消息窗口对账是低优先级快照读取，不按 assistant edit、附件删除、Message Jump、控制保存或录音上传逐入口维护门禁。它只认三项通用资格：

1. 请求发出后，当前 canonical messages Query 未被改写、扩展、失效或由其他读取更新；
2. 没有本地流式/Runtime owner 正在以 Query 外覆盖时间线；
3. 用户仍处于允许替换最新窗口的位置。

任一资格不成立时，响应必须被丢弃并保留一笔同步债务，稳定后重新读取。单纯控制保存或尚未派发的录音上传不会改变消息窗口，不因其本身失去资格。本修订取代 D05 原“任何 local operation 开始即失效”的过宽口径，避免按业务入口补丁式扩张。

### Frozen resident test names

以下名称保留给 Acceptance；Construction 不得删除、改名或预先占用：

```text
packages/app/src/test/send_gate.test.ts::acceptance C1-G03 exact send gate matrix
packages/app/src/test/deferred_delivery.test.tsx::acceptance C1-G12 unavailable fail closed UI
packages/app/src/test/deferred_delivery.test.tsx::acceptance C1-G01/G02 canonical queued bubble identity
packages/app/src/test/deferred_delivery.test.tsx::acceptance C1-G04 rejected request preserves compose truth
packages/app/src/test/deferred_delivery.test.tsx::acceptance C1-G05/G06 deferred timeline convergence debt
packages/app/src/test/deferred_delivery.test.tsx::acceptance C1-G07/G13/G14 background discovery and STOP observation
packages/app/src/test/failed_timers.test.tsx::acceptance C1-G08 failed timer durable dismissal matrix
packages/app/src/test/voice_as_attachment.test.tsx::acceptance C1-G15 recording upload ownership and persistence outcomes
packages/app/src/test/voice_as_attachment.test.tsx::acceptance C1-G16 confirming refetch supersedes stale poll
packages/app/src/test/runtime_client.test.ts::acceptance C1 staged wire contract exactness
```

---

## 2. Scope

### Covered

- Spec v1 的详情/列表归一化、`delivery_state` 与七键 `inline_state`。
- 主时间线内 queued/admitted 消息的单气泡展示与说明行。
- 六级发送门禁、恢复入口、后台轮次发现与 STOP。
- queued 放行、后台回复结束及 admit-only 后的时间线自动收敛。
- 失败 Timer 的展示、关闭及失败恢复。
- 录音作为普通附件发送，旧音频恢复状态机退役。
- SSE 与 async 两种发送 transport 的等价行为。

### Excluded

- Phase B：`<speak>`、spoiler、roll/pin `ai/human`。
- Phase D：后端旧表/旧列删除。
- V3 包、后端业务代码、真实数据库迁移。
- 真实付费模型/TTS 调用。
- Issue #176 整体关闭；C1 PASS 后 Issue 仍等待 Phase B/C2/D。

---

## 3. Non-negotiable invariants

```text
I-01 queued/admitted 的 canonical Message 在时间线始终恰好一个气泡；不得另建 staged 消息源。
I-02 会话详情读不到或 inline_state 残缺时必须 fail closed；旧缓存不得放行发送。
I-03 六级 SendGate 是普通发送与 edit_message_id 改写入口的唯一门禁事实。
I-04 recovery_open 只开放普通发送；编辑、重生成和已打开编辑框不得绕过恢复入口。
I-05 queued 数量变化与后台轮次结束最终必须同步时间线；后台快照仅在 messages Query revision 未变化、无本地流式 owner 且阅读位置允许时落地，否则保留欠账重读。
I-06 后台 STOP 的 POST 结果与后续详情观察分离；观察失败不得伪报 STOP 失败或自动重复 POST。
I-07 failed timer 在服务端确认 204/404 前不得提前消失；失败时必须保留且可重试。
I-08 录音上传只有一个提交所有者；一次点击链最多一次上传和一次 chat POST。
I-09 录音上传后即为普通附件；只有确定性失败且证实 user 未入库时才恢复输入区，未知结果不得自动重发。
I-10 录音派发前必须通过同一详情 Query 的确认重读；旧轮询、切会话和错误结果不得放行。
I-11 已入库语音消息只通过普通气泡重生成；使用当前模型设置且不提交新附件。
I-12 C1 不得修改后端、V3 或 Phase B 行为。
```

---

## 4. Deterministic fixtures and isolation

```text
clock: fake timers with explicit local timestamps
network: MSW/fetch fakes only; no paid or external calls
storage: temporary browser/query state only
backend: exact Spec v1 JSON fixtures
transports: every send-critical case exercised for SSE and async where Plan requires parity
visibility: explicit visible/hidden document state
conversation identity: fixed A/B ids plus A -> B -> A route sequence
```

Required fixture facts:

- One `open`, one `blocked`, one `running`, one `flushing`, one `recovery_blocked`, and one `recovery_open` detail response.
- Detail failures for 502, 404 and `CONTRACT`; list response without `inline_state`.
- Two queued Messages with fixed `client_turn_id`, order and timestamps; admitted variants with and without historical `<staged>`.
- Failed timers from two ids and at least one unrelated active timer.
- Recording file, existing ordinary attachment, upload success/failure/late-result responses.
- A stale detail poll held behind a deterministic barrier while a confirming refetch returns newer truth.

---

## 5. Gate matrix

| Gate | Requirement | Evidence type |
|---|---|---|
| `D01` | exact wire normalization and contract failure | unit/fixture + component integration |
| `D02` | canonical single-bubble timeline | component integration |
| `D03` | six-level send/rewrite matrix | exhaustive pure function + UI |
| `D04` | reject/staged handling and input preservation | transport integration |
| `D05` | timeline convergence and scroll safety | fake-timer integration |
| `D06` | background discovery and STOP | query/mutation integration |
| `D07` | failed timer visibility/dismissal | component/API integration |
| `D08` | recording-as-attachment lifecycle | upload/runtime integration |
| `D09` | stale query and route ownership | deterministic race |
| `S01` | old path retirement and scope safety | static/diff gates |
| `L01` | authorized live backend smoke | one-off observation |

---

## 6. Acceptance cases

### D01. Wire normalization and unavailable state

**MUST**

- List rows without `inline_state` normalize normally and never populate detail cache.
- Detail responses require all seven frozen keys and valid gate-critical types. Additional non-gating keys are ignored for forward compatibility; their presence must not alter the derived gate. The retired `staged` key is enforced as absent by the backend wire contract/static fixture, not by making Desktop reject every future additive field.
- Missing/malformed detail truth produces visible `unavailable`, locks send/shortcuts/attachments/rewrite, and preserves draft.
- A cached old success plus failed refetch remains unavailable until a successful read.
- Unknown `delivery_state` is `CONTRACT`; `undefined` normalizes to `""`.
- 404 retains the existing “conversation absent” path rather than generic unavailable retry.

### D02. Canonical queued/admitted timeline

**MUST**

- queued renders one canonical article with `等待发送`.
- admitted renders the same message identity with `暂存于 HH:MM`.
- admitted content containing historical `<staged at="HH:MM">` displays one caption, never two.
- Two queued messages remain in canonical index order.
- SSE and async staged acceptance clear the compose draft and leave exactly one visible user message per send.

### D03. SendGate and rewrite boundary

Exhaust all 12 legal combinations of:

```text
backendTurnRunning × runtimeRecoveryPending × block × pendingQueueCount(0/>0)
```

**MUST**

- running, recovery_blocked and flushing: all sending/rewrite disabled.
- recovery_open: ordinary send enabled; edit/regenerate/open edit submit disabled.
- blocked: pure text only; attachments/collection/edit rejected by UI.
- open: full send and rewrite enabled.
- local runtime/control/recording operation ownership outranks remote status display.
- branch and assistant-body edit remain governed only by their existing run lock.

### D04. Staged and rejected requests

**MUST**

- exact staged response requires `status`, positive `message_id`, and `unblock_at`; malformed accepted-looking responses are ambiguous contract failures.
- all three lifecycle 409s preserve text, attachments, collections and toys, show a non-alert “not sent” notice, and trigger detail reread.
- two Block-specific 400s preserve input and remain visible errors.
- no rejected path creates duplicate optimistic/canonical rows or `/status/` polling.

### D05. Timeline convergence

**MUST**

- queued count mismatch, running true→false, and admit-only count→0 each converge through the canonical message-window writer.
- first staged reconciliation failure uses existing runtime `reconcile_failed` and its manual retry.
- later observation-sync failure shows an automatic-retry status with no manual retry button and never calls runtime `retrySync`.
- while reader is away from bottom no message-window replacement occurs; returning to bottom immediately pays the debt.
- 请求发出后，若 canonical messages Query 被改写、扩展、失效或由其他读取更新，旧窗口结果失去资格；assistant edit、附件删除、Message Jump 及未来同类入口均由同一 revision 规则覆盖，不逐入口加状态。
- 本地流式/Runtime owner 仍在 Query 外拥有时间线时不得应用；单纯控制保存或尚未派发的录音上传不因其本身阻断对账。
- 失去资格的响应静默丢弃并保留一笔同步债务；仅网络/读取失败显示自动重试状态。
- after convergence, idle detail polling returns to 5s and message-window fetching stops.

### D06. Background discovery and STOP

**MUST**

- a server-only idle→running change is discovered on a visible page within 5s plus request duration and exposes background STOP.
- hidden pages do not poll; focus triggers reread.
- local async STOP keeps its token path; DB-only/background STOP omits token.
- STOP 200 and 404 end mutation pending state before observation reread.
- 200/404 followed by 502 enters unavailable without “STOP failed” and without a second STOP POST.
- 404 while still running shows a non-error waiting notice; 500/network/contract failure shows a retryable STOP error.

### D07. Failed timers

**MUST**

- all failed timers render in server order with title, local failed time and exact failure code.
- DELETE pending disables only that row.
- 204 or 404 removes only the target after canceling stale detail fetches; a late old detail cannot flash it back.
- 500/network keeps the row with an alert and retry action.
- running state does not hide or disable timer dismissal.
- remount reconstructs undismissed failures from server truth.

### D08. Recording as ordinary attachment

**MUST**

- before the first await, a token owner blocks duplicate click/Shift+Enter and all compose mutations.
- successful upload produces one ordinary attachment entry; existing ids precede the recording id; upload is never repeated on later send retry.
- failed upload removes its temporary failed entry, preserves recording/text/existing attachments, and sends no chat POST.
- returned upload successes exclude removed, purged, invalid-ownership and stale entries.
- A→B→A, unmount and stale epoch produce zero POST; an old finally cannot release a newer token.
- token release followed by synchronous `onSend` successfully transfers ownership to Runtime without a user-observable unlocked gap.
- safe pre-accept 4xx/409 preserves the uploaded ordinary attachment.
- accepted deterministic failure restores the post-upload stash only when canonical history proves no user row.
- persisted row, interrupted/uncertain result, credential failure and STOP never auto-restore-and-resend.
- persisted Direct/Runtime rows regenerate with `edit_message_id` and current settings, no new pending attachments; Runtime retains its existing attachment trace/omission behavior.

### D09. Confirming detail read ownership

**MUST**

- recording dispatch calls the canonical detail Query refetch with replacement/cancel semantics.
- identity/epoch mismatch is evaluated before using data and returns stale.
- Query error is evaluated before cached data and yields closed/unavailable.
- only same-conversation, non-error, `send === "all"`, sibling-idle truth yields open.
- an older in-flight poll resolving after a newer running result cannot overwrite cache or unlock sending.
- 502 and CONTRACT leave unavailable visible; a second click and shortcut issue zero POST.
- backend 409 after an open observation remains the final race guard and preserves input without re-upload.

### S01. Retirement and scope

**MUST**

- Plan G09 and G17 static commands return zero legacy hits in production source.
- historical `inlineTags/staged.ts`, parser support, `noteStagedTurn`, `getStagedCounter`, `audioUploadErrorMessage`, ordinary `dispatchSettings` and `staleReplayTarget` remain functional.
- no backend, V3, Phase B, token/secret or unrelated workspace file appears in the diff.
- no silent catch converts a failed Query/upload/STOP/timer operation into success.

### L01. Authorized live smoke

With Alicia present or explicitly authorizing a disposable test conversation:

1. During Block, send two text messages; observe two canonical `等待发送` bubbles.
2. Allow release; observe the same bubbles become admitted and one reply arrives without duplication.
3. During a background reply, invoke STOP and observe eventual state convergence.
4. Dismiss one failed timer and confirm it remains gone after reread.

No real personal conversation may be edited or deleted for this gate.

---

## 7. Fault-injection matrix

| Injection point | Failure | Required outcome |
|---|---|---|
| detail poll | 502 / malformed detail | unavailable, zero send, auto recovery |
| staged response parsing | missing id/time | ambiguous contract failure, no false success |
| first/late timeline fetch | network error | correct manual/automatic debt owner |
| STOP post-observation | 502 after 200/404 | no repeated STOP, unavailable observation |
| timer DELETE | 404/500/late stale GET | remove on 404; retain on 500; no flashback |
| recording upload | reject/partial/removed/purged | zero chat POST; only owned success survives |
| recording confirm | running/blocked/502/CONTRACT | zero POST; content preserved |
| query race | older poll resolves last | newer confirmation remains authoritative |
| accepted turn reconciliation | absent/persisted/unknown | restore / regenerate / lock respectively |
| route switch | A→B→A during upload | stale owner cannot dispatch or unlock B/A owner |

---

## 8. Regression and safety gates

Builder evidence is limited to changed files, changed entry paths and static/type/build checks. Acceptance selects broader affected regressions after inspecting the actual diff.

### Required Builder-focused evidence

```bash
pnpm --filter exo-app exec vitest run src/test/send_gate.test.ts src/test/deferred_delivery.test.tsx src/test/failed_timers.test.tsx src/test/voice_as_attachment.test.tsx src/test/runtime_client.test.ts
pnpm --filter exo-app lint
pnpm --filter exo-app typecheck
pnpm --filter exo-app build
```

Construction should additionally run directly changed pre-existing audio/runtime/composer suites, but Acceptance—not Construction—owns the final affected-regression selection.

### Acceptance-selected affected regressions

After diff inspection, Acceptance will select resident suites covering these concrete downstream paths:

```text
ConversationPage / ChatComposer interaction
useChatRuntime send, staged, restore, STOP and regenerate
useComposeAttachments ownership and purge
message timeline staged parsing/rendering
cache/thinking/force-cache sibling locks
collection/attachment incompatibility
conversation list/detail/settings normalization
query polling and timer UI
```

The likely suite family includes the Plan-listed `p1c_*`, `p1d_*`, `v4_send_failure_recovery`, `collection_bring`, `home_and_session_ui`, `inline_tags_*`, `composer_toys_timer`, `runtime_client`, and `wav_upload_drop`, but the exact command is fixed from the submitted diff. A full 2000+ test run is not pre-authorized; Acceptance may run it only if the final diff leaves a concrete cross-suite uncertainty that targeted suites cannot resolve.

### Static gates

```bash
rg -e StagedMessages -e StagedMessageView -e normalizeStaged -e stagingUnsettled -e app-itag-staged-body packages/app/src
rg -i -e 'audio-?recovery' -e retryRecoveredTurn -e attemptPersistence -e classifyAudioAttempt -e RuntimeAttemptOutcome -e attemptKey -e activeAttemptRef -e emitAttemptOutcome -e persistenceAfterNoWrite -e predispatchPersistence -e isAudioTurn -e onAttemptOutcome -e RetryAudio -e retryBlockedReason -e sendRecorded packages/app/src
git diff --check
```

Both `rg` commands must return no matches from production source.

### Deploy handoff

```text
DEPLOY_STEP: none — Desktop C1 has no database migration. Merge/deploy only after C1 PASS; keep Issue #176 open for Phase B/C2/D.
```

---

## 9. PASS condition

PASS only when:

1. Every MUST assertion above passes with no skip/xfail.
2. Frozen Plan, contract and this acceptance spec remain unchanged by Construction.
3. Acceptance-selected affected regressions pass.
4. No paid network, real personal-data mutation or out-of-scope repository change occurred.
5. Static retirement and diff-scope gates pass.
6. L01 is completed with Alicia authorization, or the verdict remains `PASS / LIVE-SMOKE-PENDING` until it is completed.

Any other result is `FAIL` with an actionable repair packet.
