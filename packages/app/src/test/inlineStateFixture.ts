/** Wire-shaped idle `inline_state` (#176, all 7 keys); every conversation DETAIL fixture needs one. */
export function inlineState(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    block: null,
    pending_queue_count: 0,
    backend_turn_running: false,
    runtime_recovery_pending: false,
    pins: [],
    timers: [],
    failed_timers: [],
    ...overrides,
  };
}
