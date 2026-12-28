# Independent Acceptance Report — Issue #176 Desktop C2

- **Mode:** `verify → recheck`
- **Checkpoint:** `C2`
- **Construction baseline:** `bf4b2af54702671a31b360267bc6e62791420bd8`
- **Initial submitted HEAD:** `fe00766869f4e7c933276183beba05b6ba8dbdfb`
- **Accepted HEAD:** `b364cc3`
- **Branch:** `issue176c-desktop-phaseb`
- **Frozen spec:** `Plan/Issue176_C2_Desktop_PhaseB_Acceptance_Spec.md`
- **Acceptance owner:** Solaire（gpt-5.6-sol）
- **Date:** 2026-12-28
- **Verdict:** **PASS / DEPLOY-PENDING**

```text
Cycle: R1 | Checkpoint: C2 | Baseline: fe00766869f4e7c933276183beba05b6ba8dbdfb | Verdict: FAIL
Owners: Construction 2, Acceptance 0, Harness 0, Spec 0, Environment 0
Findings: C2-F01, C2-F02 | Consecutive FAIL Count: 1
```

---

## 1. Baseline and firewall

- Worktree/branch/head 与施工交付一致，工作区在验收探测前后均干净。
- `bf4b2af` 是提交范围祖先；提交链共 8 个提交。
- R3 Plan、R3 Review、Acceptance Spec SHA-256 均与施工放行值完全一致。
- 冻结后没有提交触碰三份冻结文件；ownership firewall 通过。
- Diff 共 28 个文件，范围限于 Desktop `packages/app`、Plan、`ReactSheet.md` 与 `.gitignore`；无 V3、后端、迁移或真实数据改动。

## 2. Independent evidence

### Targeted regression

| Scope | Result |
|---|---:|
| New speak contract/render/retry suites | 111 passed |
| Inline tags parser/render/CP2/CP5 and related suites | 216 passed |
| Assistant edit/voice presentation/timeline suites | 80 passed |
| Route/timeline/optimistic/deferred/foreground suites | 131 passed |
| `send_gate.test.ts` focused follow-up | **40 passed, 1 failed** |
| Total | **578 passed, 1 failed, 0 skipped** |

### Static gates

- `pnpm --filter exo-app lint` — PASS
- `pnpm --filter exo-app typecheck` — PASS
- `pnpm --filter exo-app build` — PASS
- `git diff --check` — PASS
- Build 仅有既存性质的 chunk-size 与 `inlineDynamicImports` deprecation 警告，无构建错误。

### Confirmed passing areas

- `inline_speaks` 四态、严格配对、role gate、排序去重与 `voice_tool_errors` 边界；
- persisted 未闭合 speak 揭罩、纯空白不留气泡、原位 voice 唯一投影；
- retry pending 同 tick 防重、finally 解锁、A→B route isolation、65s/visibility、409 不重锁；
- `500 artifact_publish_failed + inline_speak:null` 不伪造 attempt/player；
- assistant PATCH 全行 canonical projection；
- 模块级稳定 renderer、播放中 audio/已展开 spoiler DOM identity、动态 Context 无旧闭包；
- parser fixture 与后端 Phase B 逐字节一致；
- Pin legacy 映射本身正确；
- `ReactSheet.md`、部署边界和范围控制正确。

---

## 3. Blocking findings

### C2-F01 — P1 / new — unknown roll owner is converted to a known human owner

**Observed evidence**

`packages/app/src/features/chat/inlineTags/InlineTagViews.tsx` 的 `roll_result` 分支：

```ts
const byAi = normalizeInlineAuthor(tag.by) === 'ai';
...
by: byAi ? 'assistant' : 'user'
```

任何未知 `tag.by` 都进入 false 分支，并在重播 payload 中成为 `user`。施工测试也将 `ghost` 固化为 human replay。

**Violated invariant**

- Frozen Gate `C2-A11`：unknown `roll_result.by` 不得成为已知 owner。
- `I-11`：`human/ai` 仅限 Inline Tags 域且不得伪造标准 Message role/owner 语义。

**Root cause**

`confirmed`：实现用二值布尔判断表示三态 `ai / human / unknown`，unknown 被 false 分支吞并。

**Affected sibling paths**

- roll result chip label；
- accessible replay label；
- `onReplayRoll` payload；
- 对应 `inline_tags_cp2.test.tsx` unknown-author case。

**Required outcome**

- `human|user` 与 `ai|assistant` 继续保持现有映射；
- 未知 `by` 保持中立、不得在可见标签、ARIA 或 replay payload 中被归属为 human/ai；
- unknown 仍可被 parser 接受，后续 `tag_index` 不漂移；
- 已知 owner 的现有重播行为不得回归。

**Suggested direction（non-binding）**

用显式三态 owner；若现有 replay API 必须接收已知 owner，unknown chip 可不提供 replay，而不是编造 human owner。

**Chained effects**

可能需要同时调整 `InlineTagViews.tsx` 与 `inline_tags_cp2.test.tsx` 的 unknown case；不得改 parser fixture。

**Verification targets**

- known human/ai/legacy owner cases保持通过；
- unknown case 的 UI、ARIA、click side effect 均不产生 human/ai attribution；
- parser fixture hash保持不变。

**Preserve recommendations**

保留现有 Chip 结构、known-owner replay 动画、assistant display name 与 parser 投影。

---

### C2-F02 — P1 / new — affected resident regression remains red

**Observed evidence**

Command:

```bash
pnpm --filter exo-app test:run src/test/send_gate.test.ts
```

Result: `40 passed, 1 failed, 0 skipped`, exit `1`。

Decisive diff:

```diff
- "author": "user"
+ "author": "human"
```

Failure location: `packages/app/src/test/send_gate.test.ts:28`，case `inline_state v1 normalization > reads the contract example field by field`。

**Violated invariant**

- Frozen Gate `C2-A12` / PASS condition：受影响常驻回归必须通过。
- Frozen Gate `C2-A11`：legacy `user` 读取后应映射为 canonical `human`。

**Root cause**

`confirmed`：生产 normalization 已正确改变，但受影响的既有 full-object expectation 未同步 canonical 输出。

**Affected sibling paths**

其他对 `normalizeInlineState()` full-object 输出做精确断言的测试。

**Required outcome**

- 常驻测试按冻结契约断言 canonical `human`；
- 继续以 legacy fixture 输入 `user`，证明读兼容仍存在，而不是把 fixture 改成新值规避兼容测试；
- 相关 affected regressions 全绿。

**Suggested direction（non-binding）**

只修正该 expectation，并搜索同类 legacy-input/canonical-output 精确断言；不要改生产 normalization。

**Chained effects**

测试文件变更后只需重跑 `send_gate.test.ts`、Pin/Roll focused tests及最终 typecheck/diff check；无需全量回归。

**Verification targets**

- `send_gate.test.ts` 41/41 PASS；
- fixture 仍含 legacy `author: "user"`；
- normalization 输出为 `author: "human"`。

**Preserve recommendations**

保留当前 `normalizePins` 映射、unknown pin drop 与 Message role 语义。

---

## 4. Accepted non-blocking observations

These are not promoted into new gates and do not block R1 repair:

1. `isRefetchError` 现在保留 stale timeline 并显示非阻塞 banner，范围广于 speak，但它是 A08/I-10 在真实后端热重载时成立所需的合理统一策略；首次加载失败和加载更早失败路径未改变。
2. `readSpeakRefusal` 对部分畸形结构化 body 会显示通用网络文案，但仍释放 pending、失效目标 Query、不伪造成功；现有冻结 MUST 已满足。
3. 500 null fallback 与旧 canonical failed attempt 同时存在时可能显示两行客观诊断码。信息略显冗余但未替代主文案，也未伪造 attempt。
4. runtime overlay 的 `voicePending` 在 canonical reconcile 长时间失败时可能持续显示合成中；这是 pre-canonical UX 风险，当前没有足够事实证明形成不可恢复终态，保留观察，不扩张本轮修复。
5. own-turn 期间暂停读取但 65s 时钟继续推进是施工方明确偏差；恢复入口仍可用且 409 会立即解锁，未违反 frozen outcome。

## 5. Recheck boundary

Construction 只需修复 `C2-F01`、`C2-F02`，不得顺手重构 retry controller、renderer、timeline 或 error model。

Acceptance recheck will verify:

1. 两项 finding 的原始失败目标；
2. known/unknown roll owner 邻接负路径；
3. legacy Pin input → canonical human output；
4. changed test files、inline tags CP2、send gate、typecheck、diff check；
5. frozen artifact hashes和范围边界。

无需重跑 538 项完整 targeted sweep，除非修复越过上述边界。

## 6. R2 focused recheck

```text
Cycle: R2 | Checkpoint: C2 | Baseline: b364cc3 | Verdict: PASS / DEPLOY-PENDING
Owners: Construction 0, Acceptance 0, Harness 0, Spec 0, Environment 0
Findings: C2-F01 CLOSED, C2-F02 CLOSED | Consecutive FAIL Count: 0
```

### Repair integrity

- `b364cc3` 的父提交精确为 `fe00766`；repair commit 仅修改 `InlineTagViews.tsx`、`inline_tags_cp2.test.tsx`、`send_gate.test.ts`。
- 三份冻结文件 hash 继续与放行值一致；Acceptance Report 未被 Construction 编辑或 stage。
- unknown roll owner 现在进入显式中立分支：非按钮、无 ARIA owner、无 replay payload、无 assistant name；known `human|user` 与 `ai|assistant` 行为保持。
- legacy fixture 仍输入 `author: "user"`，常驻回归现在断言 canonical `author: "human"`；生产 normalization 未被改动。
- parser fixture 未变，且与后端 Phase B fixture SHA-256 `a3dd78de0fe3a5ccf30d2dfd19431dfbd7b3c56562fc146f7656f53b4991f589` 逐字节一致。

### Focused evidence

| Check | Result |
|---|---:|
| `send_gate.test.ts` | 41 passed |
| `inline_tags_cp2.test.tsx` + `inline_tags_render.test.tsx` | 107 passed |
| `inline_speaks_contract.test.ts` | 42 passed |
| Focused recheck total | **190 passed, 0 failed, 0 skipped** |
| Typecheck | PASS |
| Repair-scope ESLint | PASS |
| `git diff --check` | PASS |

No new P0/P1 findings. The R1 accepted non-blocking observations remain recorded without scope promotion.

## 7. Deployment handoff

```text
DEPLOY_STEP: DEPLOY-PENDING — Alicia-authorized stopped-service coordinated window only.

Preconditions:
1. Create a real-DB snapshot using Alicia's normal local backup procedure.
2. Stop `run-exocore`.
3. Run `bash /d/Alicia/ExoCore_Project/ExoCore/.agent/check_real_db_baseline.sh` and require `OK: AgentPreset baseline 6 rows`.
4. Ensure the command is executed from the accepted Phase B backend checkout/merged equivalent containing commit 8d170f42 or descendant.

Apply:
python.exe manage.py migrate memory 0087
python.exe manage.py migrate inline_tags 0008

Targets and operation types:
- `memory_voicemessageattempt`: add four columns (`inline_tag_index`, `retry_token`, `source_tag_hash`, `updated_at`), alter status migration state, replace outcome check constraint, add conditional unique constraint. This is non-whitelisted because `updated_at` populates existing rows and the check constraint is drop-and-replace; explicit Alicia authorization is required.
- `inline_tags_conversationpin.author`: metadata-only AlterField choices to `human|ai`; no historical row rewrite.

Then switch/merge the accepted backend and Desktop C2 together, restart `run-exocore`, and verify:
bash /d/Alicia/ExoCore_Project/ExoCore/.agent/check_migration_state.sh
bash /d/Alicia/ExoCore_Project/ExoCore/.agent/check_real_db_baseline.sh

Rollback limitation:
- Reversing `memory.0087` drops the four new columns and can fail if any `retrying` rows exist under the new constraint. Restore the pre-window DB snapshot rather than treating reverse migration as a lossless rollback.
- `inline_tags.0008` is metadata-only and mechanically reversible.
```

Desktop C2 has no migration. Until Alicia authorizes the coordinated window, do not merge, push or deploy either side.

---

最终验收：Solaire（gpt-5.6-sol）— 2026-12-28
