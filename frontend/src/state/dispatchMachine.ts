/**
 * VaultPulse 派单入库全链路状态机（车场与邮局共用）。
 *
 * 状态流转：
 * idle -> submitting -> processing (MCP 后台支线) -> arriving -> parked -> idle
 *      \-> submitting -> arriving (直接入库) -> parked -> idle
 *      \-> timeout (超过轮询上限，保留原文支持一键直接入库/继续等待)
 *      \-> error (请求失败，保留原文不丢输入)
 *
 * 严格时序约束：未检测到后端真实落盘前，禁止播放入库/入格动画。
 */

export type DispatchPhase =
  | "idle"
  | "submitting"
  | "processing"
  | "arriving"
  | "parked"
  | "timeout"
  | "error";

export type DispatchMode = "side-thread" | "direct";

export interface DispatchJob {
  id: string;
  rawText: string;
  phase: DispatchPhase;
  mode: DispatchMode;
  baselineIds: string[];
  conversationId?: string;
  arrivedItemId?: string;
  arrivedCode?: string;
  startedAt: number;
  error?: string;
}

export type DispatchAction =
  | { type: "SUBMIT_START"; id: string; rawText: string; mode: DispatchMode; baselineIds: string[]; startedAt: number }
  | { type: "ENTER_PROCESSING"; conversationId?: string }
  | { type: "ARRIVED"; itemId: string; code: string }
  | { type: "MARK_PARKED" }
  | { type: "TIMEOUT" }
  | { type: "RESUME_POLLING"; startedAt: number }
  | { type: "FAIL"; error: string }
  | { type: "RESET" };

export const POLL_INTERVALS_MS = [1200, 1500, 2000, 2500, 2500, 3000] as const;
export const POLL_TIMEOUT_MS = 40_000;

/** 严格对齐：t=0 抬杆/开投递口 -> t=140ms 车辆/信封入位动画开始 -> t=620ms 确认落位 -> t=900ms 落杆/合盖 -> t=1800ms 归零 */
export const TIMING_GATE_LEAD_MS = 140;
export const TIMING_ARRIVE_ANIM_MS = 440;
export const TIMING_PARKED_MS = 620;
export const TIMING_GATE_CLOSE_MS = 900;
export const TIMING_RESET_IDLE_MS = 1800;

export function nextPollDelay(attempt: number): number {
  const idx = Math.min(Math.max(0, attempt), POLL_INTERVALS_MS.length - 1);
  return POLL_INTERVALS_MS[idx];
}

export function detectNewlyArrivedId(
  baselineIds: readonly string[],
  items: ReadonlyArray<{ id: string; code: string; status: string }>,
): { id: string; code: string } | null {
  const known = new Set(baselineIds);
  for (const item of items) {
    if (item.status !== "done" && !known.has(item.id)) {
      return { id: item.id, code: item.code };
    }
  }
  return null;
}

export function dispatchReducer(state: DispatchJob | null, action: DispatchAction): DispatchJob | null {
  switch (action.type) {
    case "SUBMIT_START":
      return {
        id: action.id,
        rawText: action.rawText,
        phase: "submitting",
        mode: action.mode,
        baselineIds: action.baselineIds,
        startedAt: action.startedAt,
      };
    case "ENTER_PROCESSING":
      if (!state) return null;
      return {
        ...state,
        phase: "processing",
        mode: "side-thread",
        conversationId: action.conversationId,
        error: undefined,
      };
    case "ARRIVED":
      if (!state) return null;
      return {
        ...state,
        phase: "arriving",
        arrivedItemId: action.itemId,
        arrivedCode: action.code,
        error: undefined,
      };
    case "MARK_PARKED":
      if (!state || state.phase !== "arriving") return state;
      return { ...state, phase: "parked" };
    case "TIMEOUT":
      if (!state || state.phase !== "processing") return state;
      return { ...state, phase: "timeout" };
    case "RESUME_POLLING":
      if (!state || state.phase !== "timeout") return state;
      return { ...state, phase: "processing", startedAt: action.startedAt, error: undefined };
    case "FAIL":
      if (!state) return null;
      return { ...state, phase: "error", error: action.error };
    case "RESET":
      return null;
  }
}
