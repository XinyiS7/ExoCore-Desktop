# Focused Adversarial Re-review — Issue #176 Desktop C2 Plan R3

- **Mode:** `plan`（focused recheck）
- **Tier:** `Full`
- **Target:** `Plan/Issue176_C2_Desktop_PhaseB_Integration_Plan.md` — `DRAFT R3`
- **Prior Report:** `Plan/Issue176_C2_Desktop_PhaseB_Adversarial_Review_R2.md`
- **Contract Erratum:** backend Phase B commit `8d170f42` — `v2 R2 Erratum E1`
- **Reviewer:** Solaire（gpt-5.6-sol）— 2026-12-28
- **Verdict:** `PASS`

## 1. 聚焦复审结论

R2 报告的 7 项 `REVISE` 已全部闭环；未发现新的阻塞项。R3 可以移交 `independent-acceptance (prepare)` 冻结验收规格。仍未授权施工。

## 2. R2 Finding 核销

| Finding | R3 处置 | 复审结论 |
|---|---|---|
| `AR-01` ref/Map 不触发 React render | `pendingKeysRef` 只负责同 tick 防重入；新增不可变 React snapshot 承载 `pendingKeys`、`transientErrors`、`staleRetryingKeys`；65s 越界显式 `setState`，并有 64,999/65,000ms fake-timer 门禁 | `CLOSED` |
| `AR-02` 请求结果可能 refetch 错会话 | 当前会话 polling 使用 observer `refetchCurrentPages()`；单次 POST 结果使用 `invalidateMessagePages(queryClient, targetConvId)` exact 失效目标 Query；A→B→A 有明确测试 | `CLOSED` |
| `AR-03` rendered 无 presentation 漏态 | 最终 fail-closed 分支覆盖任何无合法 voice 的闭合持久 speak；`unrendered.retryable === true`、`rendered/retrying.retryable === false` 已写入归一化不变量 | `CLOSED` |
| `AR-04` 65s 错绑后端隐藏配置 | 已明确定义为前端 UX 上限；不再承诺一次点击必然 takeover；stale 点击仍返 `409 in_progress` 时立即解锁、保持可点且不重锁 65s | `CLOSED` |
| `AR-05` stable renderer 旧闭包 | `pre/div/figure/span/a` 全部改为模块级命名组件并读取 `MessageRenderContext`；Plan 正确表述为 Context consumers rerender，但组件实例身份不卸载；补本地文件/LifeUp 最新值测试 | `CLOSED` |
| `AR-06` 500 null 与冻结 contract 漂移 | `wt-issue176b/Plan/spec/InlineTags_CrossRepo_Contract.md` 已由 commit `8d170f42` 增补 Erratum E1：§10.1 允许 `InlineSpeakAttempt | null`，定义 null 语义，并同步 §13.1 | `CLOSED` |
| `AR-07` 推断式 action hints 被提升为 MUST | 四条猜测性修法提示及门禁已删除；按 Alicia 新裁决改为“冻结主文案 + 持久弱化客观诊断码”，不猜修法且适配触屏 | `CLOSED` |

## 3. 状态闭环复核

| 状态 | 单一事实源 / 提交点 | 异常与清理 | 结论 |
|---|---|---|---|
| speak canonical projection | 后端 MessageSerializer → messages Query | malformed fail-closed；rendered 无 voice 显示静态不可用 | 闭环 |
| local pending owner | ref 同步门禁 + React snapshot | `finally` 无条件移除并发布 snapshot；不自动重发 POST | 闭环 |
| transient error | React state，按 conversation/message/tag key | 重试、canonical 终态、标签消失、会话清理时移除 | 闭环 |
| retrying observation | `retryingSinceRef` + `staleRetryingKeys` snapshot | 可见空闲时 2s refetch；65s 后停止轮询并开放恢复；409 不重锁 | 闭环 |
| cross-conversation completion | 捕获 `targetConvId` | patch/invalidate 仅作用目标 Query；当前 observer 只用于当前会话 polling | 闭环 |
| persistent diagnostic code | canonical failed attempt `errorCode` | 主文案仍由冻结映射生成；诊断码仅为弱化次级留痕 | 闭环 |

## 4. 真实故障复核

- **断网/超时：** 本地 pending 在 Promise settle 后立即释放；后端 owner 继续防重复 TTS；无永久前端锁。
- **刷新/热重载：** canonical retrying 由启动恢复或前端观察重建；无本地持久状态依赖。
- **休眠：** 显式 `visibilitychange` 弥补全局 `refetchOnWindowFocus:false`；恢复时先重算 65s 边界。
- **编辑竞态：** PATCH 整行替换；409 content_changed 按原会话失效，不使用前端正文指纹。
- **跨会话导航：** A 请求 settle 不误刷 B；A inactive 时只标脏，返回 A 自动读真值。
- **DB/文件发布失败：** null fallback 不伪造 attempt/player，显示安全失败并重新读取 canonical Message。
- **半截标签：** 持久未闭合正文揭罩；纯空白零高度；异常 rendered 投影 fail-closed。

## 5. Candidate Gates 评估

R3 `C2-G01`–`C2-G10` 已覆盖：

- wire 四态与 author 兼容；
- 完整 speak 渲染矩阵与未闭合揭罩；
- 播放器/spoiler 实例稳定及动态链接无旧闭包；
- 主文案与持久诊断码分层；
- target-aware Query patch/invalidation；
- ref + state snapshot 防重与解锁；
- 65s 有界恢复及 409 不重锁；
- PATCH 整行投影；
- parser 夹具与 human/ai；
- 构建、文档、范围和协同部署门禁。

可原样作为 `independent-acceptance (prepare)` 的输入；最终验收方可合并命名，但不应削弱 `C2-G05`–`C2-G07` 的跨会话与恢复断言。

## 6. 非阻塞备注

- 后端 worktree 的 `ReactSheet.md` 尚未补 `500 inline_speak:null`，不阻塞 Desktop C2 Plan：冻结跨仓契约已由 Erratum E1 修正，且 R3 Task 5 已要求 Desktop 本仓 `ReactSheet.md` 同步该 fallback。若后端 API Sheet 也要求零漂移，应由后端仓另行获得文档修改授权后补齐，不应让 Desktop Builder 越界修改。
- R3 当前仍标记 `DRAFT R3 — 待复审`。本报告 PASS 后可由 Plan 作者仅更新状态为 `FROZEN / PASS — R3`；不得借状态收口继续改设计正文。

## 7. 放行边界

- **Plan Review:** `PASS`
- **下一阶段:** `independent-acceptance (prepare)`
- **施工授权:** 尚无
- **部署状态:** `DEPLOY-PENDING`
- **禁止事项:** 不合并后端 Phase B、不应用迁移、不启动 Desktop C2 施工，直至验收规格冻结且 Alicia 明确授权。
