# Backend Handoff: Include Canonical Token Fields in `telemetry` SSE Payload

- **Date**: 2026-12-13
- **Requester**: Alicia (via ExoCore-Desktop)
- **Target Repo**: `../ExoCore` (`telemetry/services.py` `log_llm_turn()` return dict + `ReactSheet.md` §5.0)
- **Scope**: 4-line additive fix to expose the token counts `log_llm_turn()` already prints to console.

---

## Root Cause

In `../ExoCore/telemetry/services.py` (`log_llm_turn()`, lines 196–260):
- Console output prints real token usage: `prompt_token_count` (`input_tokens`), `cached_input_chars` (`cache_read_tokens`), `candidates_token_count` (`output_tokens`), `thoughts_token_count` (`thinking_tokens`), `total_token_count` (`total_tokens`).
- However, the returned dict sent to the SSE `telemetry` event only includes `input_chars`, `output_chars`, `cached_input_chars`, `tool_calls`, and `context_count`.
- Because `cached_input_chars` carries `cache_read_tokens` (tokens) while `input_chars` carries characters, dividing `cached_input_chars / input_chars` mixes units (e.g. `25086 / 155006 = 0.16` instead of `25086 / 27402 = 0.92`).

## Requested Additive Fields on `telemetry` Event Payload

Include the already-available canonical token fields in `log_llm_turn()`'s return dict (SSE-only; no CSV or summary schema changes):

```python
return {
    "platform": platform,
    "model_name": model_name,
    "input_chars": input_count,
    "output_chars": output_count,
    "tool_calls": tool_calls_in_turn,
    "cached_input_chars": cached_input_chars,
    "input_tokens": prompt_token_count,
    "cache_read_tokens": cached_input_chars,
    "output_tokens": candidates_token_count,
    "thinking_tokens": thoughts_token_count,
    "total_tokens": total_token_count,
    "context_count": context_count,
}
```

## Frontend Readiness (`ExoCore-Desktop`)

`packages/app/src/features/chat/runtime/events.ts` and `headerTelemetry.ts` already accept `input_tokens`, `cache_read_tokens`, `output_tokens`, `thinking_tokens`, and `total_tokens`, and automatically prefer token counts over char fallbacks whenever `input_tokens > 0 || output_tokens > 0`. Once backend adds these fields, the Chat header immediately displays e.g. `in:27k/hit:25k(0.92)/out:233` with zero further frontend changes.
