# Backend Handoff: Chat Composer Placeholder & `exo` CLI Toy

- **Date**: 2026-12-13
- **Requester**: Alicia (via ExoCore-Desktop)
- **Target Repo**: `../ExoCore` (Django backend + `bin/exo` CLI)
- **Scope**: Minimal, additive UI preference toy — lets Alicia or Alessandro change the Chat composer's placeholder text from either the frontend `Session Setting -> Toys` panel or `exo` CLI, syncing across desktop & mobile (Pixel) clients.

---

## 1. Desired End-State

1. **CLI entry (`exo`)**:
   - Read current placeholder:
     ```bash
     exo ui placeholder
     ```
   - Set custom placeholder (UTF-8, preserves internal spaces; trim only outer whitespace or keep exact string, max ~120 chars):
     ```bash
     exo ui placeholder "今天想写点什么？"
     ```
   - Clear back to frontend default:
     ```bash
     exo ui placeholder --clear
     ```
   - *(Subcommand name is flexible — e.g. `exo ui placeholder` or `exo toy placeholder`, whichever fits `core/management/commands/exo.py` best.)*

2. **HTTP API (for ExoCore-Desktop V4 frontend)**:
   - A lightweight read/write endpoint (either a small dedicated JSON endpoint such as `GET/PATCH /api/core/ui-prefs/` or an additive field on an existing lightweight settings/shell endpoint — backend owner decides the cleanest home).
   - **Response shape**:
     ```json
     {
       "composer_placeholder": "今天想写点什么？"
     }
     ```
     - Empty string `""` (or `null`) means "use frontend default (`输入消息… (Enter 换行, Shift+Enter 发送)`)".
   - **PATCH request shape**:
     ```json
     {
       "composer_placeholder": "新的占位符文案"
     }
     ```
     - Sending `""` or `null` clears the custom placeholder.
     - Single-user local deployment; standard existing CSRF/auth convention applies.

3. **Storage**:
   - Lightweight persisted single value (e.g., existing key-value `SystemState` / JSON preference file / DB preference row — no heavy model proliferation needed).
   - Not part of LLM prompt injection and not logged to telemetry CSVs.

---

## 2. Frontend Readiness (`ExoCore-Desktop`)

- Frontend already has the single storage/hook owner at `packages/app/src/features/chat/composerPlaceholder.ts` wired to:
  - `ChatComposer.tsx` (textarea `placeholder`, preserving `'修改消息内容…'` during edit mode)
  - `TacticalHud.tsx` (`Session Setting -> Toys -> 占位符` input + `重置` button)
- Once the backend endpoint URL and response field name are confirmed in `ReactSheet.md`, frontend will hydrate from the API on load and `PATCH` changes on commit/blur (retaining `localStorage['exo_composer_placeholder']` as instant optimistic cache).
