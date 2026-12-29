import { useEffect, useState } from "react";
import {
  Archive,
  Check,
  Loader2,
  Paperclip,
  Plus,
  RotateCcw,
  SendHorizontal,
  X,
} from "lucide-react";
import type { VaultItem } from "../api/schema";
import type { DispatchJob } from "../state/dispatchMachine";
import { useCameraDolly } from "../state/useCameraDolly";
import {
  COURTYARD_QUEUE_SLOTS,
  CatAttendantBadge,
  GHIBLI_ASSETS,
  GHIBLI_WIDE_BAYS,
  GhibliVehicleSprite,
  VEHICLE_WIDE_WIDTH_PCT,
  inferVehicleRole,
  shortPlateTitle,
} from "./PixelVehicles";

interface ParkingGarageProps {
  items: VaultItem[];
  theme: "light" | "dark";
  loading: boolean;
  error: string | null;
  mutatingIds: Set<string>;
  canMessage: boolean;
  canAttachContext: boolean;
  dispatchJob: DispatchJob | null;
  recentlyParkedIds: Set<string>;
  gateOpen: boolean;
  onOpenDetail: (item: VaultItem) => void;
  onCompleteItem: (item: VaultItem) => Promise<void>;
  onReopenItem: (item: VaultItem) => Promise<void>;
  onDispatchItem: (item: VaultItem) => Promise<void>;
  onAttachItem: (item: VaultItem) => Promise<void>;
  onManualAdd: () => void;
  onManagerSubmit: (rawText: string) => Promise<void>;
  onForceDirectInsert: () => Promise<void>;
  onCheckNow: () => Promise<void>;
  onResumePolling: () => void;
  onDismissJob: () => void;
  onRetry: () => void;
}

function slotNumber(code: string): string {
  const m = code.match(/(\d+)$/);
  return m ? m[1].padStart(2, "0") : code;
}

/** 16:9 单向双车道庭院夜间萤火虫坐标 */
const LOOP_FIREFLIES = [
  { left: "14%", top: "48%", delay: "0s", dur: "4.6s" },
  { left: "24%", top: "74%", delay: "1.4s", dur: "5.2s" },
  { left: "40%", top: "82%", delay: "0.7s", dur: "5.5s" },
  { left: "64%", top: "46%", delay: "1.9s", dur: "4.8s" },
  { left: "86%", top: "82%", delay: "2.4s", dur: "4.4s" },
  { left: "94%", top: "70%", delay: "1.1s", dur: "5.3s" },
] as const;

/**
 * VaultPulse v10 · 单向双车道海湾庭院车场（右进排队 + 左下独立石拱出车道）
 * - 1–6 辆：中央面对面双排车位（01–03 后排 / 04–06 前排），完成/发车沿左下石拱独立出口驶离
 * - 7–9 辆：右侧山坡石板路门外顺坡排队候车
 * - 10+ 辆：路边木质候车牌 `+N` 点击平滑平铺展开全部候车队列
 */
export function ParkingGarage({
  items,
  theme,
  loading,
  error,
  mutatingIds,
  canMessage,
  canAttachContext,
  dispatchJob,
  recentlyParkedIds,
  gateOpen,
  onOpenDetail,
  onCompleteItem,
  onReopenItem,
  onDispatchItem,
  onAttachItem,
  onManualAdd,
  onManagerSubmit,
  onForceDirectInsert,
  onCheckNow,
  onResumePolling,
  onDismissJob,
  onRetry,
}: ParkingGarageProps) {
  const { isWide, canvasRef } = useCameraDolly();
  const [draft, setDraft] = useState("");
  const [submittingDraft, setSubmittingDraft] = useState(false);
  const [completingIds, setCompletingIds] = useState<Set<string>>(() => new Set());
  const [exitingIds, setExitingIds] = useState<Set<string>>(() => new Set());
  const [dispatchingId, setDispatchingId] = useState<string | null>(null);
  const [activeVehicleId, setActiveVehicleId] = useState<string | null>(null);
  const [queueSpreadOpen, setQueueSpreadOpen] = useState(false);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [localGateOpen, setLocalGateOpen] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);

  const isNight = theme === "dark";
  const parkedItems = items.filter((x) => x.status !== "done");
  const archivedItems = items.filter((x) => x.status === "done");

  const bayItems = parkedItems.slice(0, GHIBLI_WIDE_BAYS.length);
  const visibleQueueItems = parkedItems.slice(
    GHIBLI_WIDE_BAYS.length,
    GHIBLI_WIDE_BAYS.length + COURTYARD_QUEUE_SLOTS.length,
  );
  const extraQueueItems = parkedItems.slice(
    GHIBLI_WIDE_BAYS.length + COURTYARD_QUEUE_SLOTS.length,
  );
  const overflowItems = parkedItems.slice(GHIBLI_WIDE_BAYS.length);
  const effectiveGateOpen = gateOpen || localGateOpen;

  useEffect(() => {
    if (!queueSpreadOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setQueueSpreadOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [queueSpreadOpen]);

  useEffect(() => {
    if (overflowItems.length === 0 && queueSpreadOpen) setQueueSpreadOpen(false);
  }, [overflowItems.length, queueSpreadOpen]);

  useEffect(() => {
    if (!dispatchJob || dispatchJob.phase !== "processing") {
      setElapsedSec(0);
      return;
    }
    const tick = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - dispatchJob.startedAt) / 1000)));
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [dispatchJob]);

  const handleCompleteWithMotion = async (item: VaultItem) => {
    // 若门外有候车排队，场内驶离同步抬起入口道闸迎接 1 号候车补位
    if (overflowItems.length > 0) setLocalGateOpen(true);
    setCompletingIds((prev) => new Set(prev).add(item.id));
    try {
      await onCompleteItem(item);
      setCompletingIds((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
      setExitingIds((prev) => new Set(prev).add(item.id));
      await new Promise((r) => window.setTimeout(r, 420));
    } catch {
      setCompletingIds((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
      setLocalGateOpen(false);
      return;
    } finally {
      setExitingIds((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
      setActiveVehicleId((cur) => (cur === item.id ? null : cur));
      window.setTimeout(() => setLocalGateOpen(false), 380);
    }
  };

  const handleDispatch = async (item: VaultItem) => {
    setDispatchingId(item.id);
    try {
      await onDispatchItem(item);
      await new Promise((r) => window.setTimeout(r, 260));
    } finally {
      setDispatchingId(null);
    }
  };

  const handleDockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text || submittingDraft) return;
    setSubmittingDraft(true);
    setDraft("");
    try {
      await onManagerSubmit(text);
    } catch {
      setDraft(text);
    } finally {
      setSubmittingDraft(false);
    }
  };

  if (error) {
    return (
      <div className="gh-courtyard-shell justify-center px-4">
        <div role="alert" className="pg-empty-box relative z-10 text-center py-10 px-6 max-w-[460px] w-full">
          <p className="text-[14px] font-medium text-[var(--pg-danger)]">{error}</p>
          <button type="button" onClick={onRetry} className="pg-btn pg-btn-primary mt-4">
            重试
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className="gh-courtyard-shell"
      data-scene-kind="courtyard"
      data-wide={isWide}
      data-night={isNight}
    >
      {/* 常驻单一 16:9 单向环路庭院画布 */}
      <section
        aria-label="吉卜力单向环路停车场"
        className="vp-camera-frame"
        data-scene-kind="courtyard"
        data-wide={isWide}
      >
        <div
          ref={canvasRef}
          className="vp-camera-dolly"
          data-scene-kind="courtyard"
          data-wide={isWide}
        >
          <img
            src={GHIBLI_ASSETS.courtyardWideDay}
            alt=""
            aria-hidden="true"
            draggable={false}
            className="gh-bg-img"
          />
          <img
            src={GHIBLI_ASSETS.courtyardWideNight}
            alt=""
            aria-hidden="true"
            draggable={false}
            className="gh-bg-img gh-bg-night"
            data-visible={isNight}
          />

          {/* 右侧紫藤木花架灯笼暖光 + 夜间萤火虫 */}
          <span aria-hidden="true" className="gh-lantern-glow gh-lantern-glow-loop" data-night={isNight} />
          {isNight && (
            <div aria-hidden="true" className="gh-fireflies">
              {LOOP_FIREFLIES.map((f, idx) => (
                <span
                  key={idx}
                  className="gh-firefly"
                  style={{
                    left: f.left,
                    top: f.top,
                    animationDelay: f.delay,
                    animationDuration: f.dur,
                  }}
                />
              ))}
            </div>
          )}

          {/* 中央双排 6 个车位（01-03 后排 / 04-06 前排） */}
          {!loading || items.length > 0
            ? GHIBLI_WIDE_BAYS.map((bay, idx) => {
                const item = bayItems[idx];

                if (!item) {
                  return (
                    <button
                      key={bay.slot}
                      type="button"
                      onClick={onManualAdd}
                      aria-label={`在 ${bay.slot} 号车位新增任务`}
                      className="gh-empty-bay gh-empty-bay-wide"
                      style={{
                        left: `${bay.cx}%`,
                        top: `${bay.cy}%`,
                        zIndex: bay.zIndex - 5,
                      }}
                    >
                      <span className="gh-empty-plus" aria-hidden="true">
                        <Plus className="w-4 h-4" />
                      </span>
                    </button>
                  );
                }

                const role = inferVehicleRole(item);
                const isUrgent = role === "urgent" || item.priority === "P0";
                const isCompleting = completingIds.has(item.id);
                const isExiting = exitingIds.has(item.id);
                const isDispatching = dispatchingId === item.id;
                const isBusy = mutatingIds.has(item.id) || isCompleting || isExiting || isDispatching;
                const isNew = recentlyParkedIds.has(item.id);
                const isFocused = activeVehicleId === item.id;
                const widthPct = VEHICLE_WIDE_WIDTH_PCT[role] * bay.scale;

                const motionClass = [
                  isNew ? "gh-drive-in" : "",
                  isExiting ? "gh-drive-out-left" : "",
                  isDispatching ? "gh-dispatch-nudge-left" : "",
                  isCompleting ? "gh-ignition-prep" : "",
                ]
                  .filter(Boolean)
                  .join(" ");

                return (
                  <div
                    key={item.id}
                    data-active={isFocused}
                    onMouseEnter={() => setActiveVehicleId(item.id)}
                    onMouseLeave={() => setActiveVehicleId((cur) => (cur === item.id ? null : cur))}
                    className={`gh-vehicle-slot ${motionClass}`}
                    style={{
                      left: `${bay.cx}%`,
                      top: `${bay.cy}%`,
                      width: `${widthPct}%`,
                      zIndex: isFocused ? 28 : bay.zIndex,
                    }}
                  >
                    {(isNight || isFocused || isDispatching || isCompleting) && (
                      <span aria-hidden="true" className="gh-headlight-cone" />
                    )}

                    <button
                      type="button"
                      onClick={() => onOpenDetail(item)}
                      aria-label={item.title}
                      className="gh-vehicle-hit"
                    >
                      <GhibliVehicleSprite role={role} night={isNight} flipX={bay.flipX} />
                    </button>

                    <div className="gh-car-actions" data-visible={isFocused || isBusy}>
                      {canAttachContext && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={(e) => {
                            e.stopPropagation();
                            void onAttachItem(item);
                          }}
                          aria-label={`附入 ${item.title}`}
                          className="gh-mini-icon"
                        >
                          <Paperclip className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleCompleteWithMotion(item);
                        }}
                        aria-label={`完成 ${item.title}`}
                        className="gh-mini-icon gh-mini-icon-ok"
                      >
                        {isBusy && !isDispatching ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Check className="w-3.5 h-3.5" />
                        )}
                      </button>
                      {canMessage && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleDispatch(item);
                          }}
                          className="gh-mini-dispatch"
                          data-urgent={isUrgent}
                        >
                          发车
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            : null}

          {/* 车位短车牌层 */}
          {(!loading || items.length > 0) &&
            GHIBLI_WIDE_BAYS.map((bay, idx) => {
              const item = bayItems[idx];
              if (!item) return null;
              const role = inferVehicleRole(item);
              const isUrgent = role === "urgent" || item.priority === "P0";
              const isExiting = exitingIds.has(item.id);
              const isNew = recentlyParkedIds.has(item.id);
              return (
                <button
                  key={`plate-${item.id}`}
                  type="button"
                  onClick={() => onOpenDetail(item)}
                  onMouseEnter={() => setActiveVehicleId(item.id)}
                  onMouseLeave={() => setActiveVehicleId((cur) => (cur === item.id ? null : cur))}
                  className={`gh-curb-plate ${isNew ? "gh-plate-confirm" : ""}`}
                  data-urgent={isUrgent}
                  data-exiting={isExiting}
                  title={item.title}
                  style={{ left: `${bay.plateX}%`, top: `${bay.plateY}%` }}
                >
                  {isUrgent && <span aria-hidden="true" className="gh-urgent-dot" />}
                  <span className="truncate">{shortPlateTitle(item.title)}</span>
                </button>
              );
            })}

          {/* 右侧门外山坡排队候车（7–9 辆，仅宽屏展示完整入场道） */}
          {isWide &&
            visibleQueueItems.map((item, idx) => {
              const qslot = COURTYARD_QUEUE_SLOTS[idx];
              if (!qslot) return null;
              const role = inferVehicleRole(item);
              const isUrgent = role === "urgent" || item.priority === "P0";
              const isFocused = activeVehicleId === item.id;
              const isBusy =
                mutatingIds.has(item.id) ||
                completingIds.has(item.id) ||
                exitingIds.has(item.id) ||
                dispatchingId === item.id;
              const widthPct = VEHICLE_WIDE_WIDTH_PCT[role] * qslot.scale;

              return (
                <div
                  key={`queue-${item.id}`}
                  data-active={isFocused}
                  onMouseEnter={() => setActiveVehicleId(item.id)}
                  onMouseLeave={() => setActiveVehicleId((cur) => (cur === item.id ? null : cur))}
                  className="gh-vehicle-slot gh-queue-vehicle"
                  style={{
                    left: `${qslot.cx}%`,
                    top: `${qslot.cy}%`,
                    width: `${widthPct}%`,
                    zIndex: isFocused ? 28 : qslot.zIndex,
                  }}
                >
                  <button
                    type="button"
                    onClick={() => onOpenDetail(item)}
                    aria-label={`门外候车 ${idx + 1}：${item.title}`}
                    className="gh-vehicle-hit"
                  >
                    <GhibliVehicleSprite role={role} night={isNight} flipX />
                  </button>

                  <div className="gh-car-actions" data-visible={isFocused || isBusy}>
                    <span className="text-[10px] font-semibold text-[var(--pg-ink)] px-1.5 max-w-[84px] truncate">
                      {shortPlateTitle(item.title)}
                    </span>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleCompleteWithMotion(item);
                      }}
                      aria-label={`完成 ${item.title}`}
                      className="gh-mini-icon gh-mini-icon-ok"
                    >
                      <Check className="w-3.5 h-3.5" />
                    </button>
                    {canMessage && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDispatch(item);
                        }}
                        className="gh-mini-dispatch"
                        data-urgent={isUrgent}
                      >
                        发车
                      </button>
                    )}
                  </div>
                </div>
              );
            })}

          {/* 门外超出 3 辆候车时（10+）的路边木牌：点击平铺展开全部候车队列 */}
          {isWide && extraQueueItems.length > 0 && (
            <button
              type="button"
              onClick={() => setQueueSpreadOpen(true)}
              aria-label={`展开门外全部 ${overflowItems.length} 辆候车队列`}
              className="gh-queue-sign"
            >
              <span className="font-tabular">+{extraQueueItems.length}</span>
              <span>候车</span>
            </button>
          )}

          {/* 右侧入场木花架红白道闸杆 */}
          <img
            src={GHIBLI_ASSETS.barrierArm}
            alt=""
            aria-hidden="true"
            draggable={false}
            className="gh-barrier-arm gh-barrier-arm-loop"
            data-open={effectiveGateOpen}
            style={{
              filter: isNight ? "brightness(0.74) saturate(0.84)" : undefined,
            }}
          />
        </div>

        <div
          aria-hidden="true"
          className="gh-stage-feather"
          data-visible={!isWide}
          data-night={isNight}
        />
      </section>

      {/* 点击门外候车木牌后平铺展示全部候车队列 */}
      {isWide && queueSpreadOpen && overflowItems.length > 0 && (
        <div
          className="vp-spread-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="门外候车队列平铺视图"
          onClick={() => setQueueSpreadOpen(false)}
        >
          <div className="vp-spread-board" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-2 pb-3 mb-3 border-b border-[var(--pg-border)]">
              <div className="flex items-center gap-2">
                <span className="text-[13.5px] font-semibold text-[var(--pg-ink)]">
                  门外排队候车
                </span>
                <span className="gh-tray-bay-pill">{overflowItems.length}</span>
              </div>
              <button
                type="button"
                onClick={() => setQueueSpreadOpen(false)}
                aria-label="关闭候车队列"
                className="pg-icon-btn pg-icon-btn-framed w-7 h-7"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="vp-spread-grid">
              {overflowItems.map((item, idx) => {
                const role = inferVehicleRole(item);
                const isUrgent = role === "urgent" || item.priority === "P0";
                const isBusy =
                  mutatingIds.has(item.id) ||
                  completingIds.has(item.id) ||
                  exitingIds.has(item.id) ||
                  dispatchingId === item.id;
                return (
                  <div
                    key={item.id}
                    className="vp-spread-card"
                    style={{ animationDelay: `${Math.min(idx, 10) * 32}ms` }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setQueueSpreadOpen(false);
                        onOpenDetail(item);
                      }}
                      className="w-full flex flex-col items-center gap-2 bg-transparent border-0 p-0 cursor-pointer text-left"
                    >
                      <GhibliVehicleSprite role={role} night={isNight} className="w-[88px] h-auto" />
                      <span className="text-[12.5px] font-medium text-[var(--pg-ink)] line-clamp-2 text-center w-full">
                        {item.title}
                      </span>
                    </button>

                    <div className="flex items-center justify-center gap-1.5 pt-1">
                      {canAttachContext && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void onAttachItem(item)}
                          aria-label={`附入 ${item.title}`}
                          className="gh-mini-icon"
                        >
                          <Paperclip className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleCompleteWithMotion(item)}
                        aria-label={`完成 ${item.title}`}
                        className="gh-mini-icon gh-mini-icon-ok"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      {canMessage && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDispatch(item)}
                          className="gh-mini-dispatch"
                          data-urgent={isUrgent}
                        >
                          发车
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* 窄侧栏下部手工米纸任务区 */}
      {!isWide && (
        <div className="gh-lower-tray gh-tray-enter" aria-label="在场任务速览" data-night={isNight}>
          <div className="gh-tray-inner">
            <div className="flex items-center justify-between gap-2 pb-2.5 px-0.5">
              <span className="text-[12px] font-semibold tracking-wide text-[var(--pg-muted)]">
                在场 <span className="font-tabular text-[var(--pg-ink)] ml-1">{parkedItems.length}</span>
                {overflowItems.length > 0 && (
                  <span className="ml-1.5 text-[11px] font-normal">· 门外排队 {overflowItems.length}</span>
                )}
              </span>
              {archivedItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => setArchivedOpen((v) => !v)}
                  className="gh-tray-archive-btn"
                >
                  <Archive className="w-3 h-3" />
                  <span className="font-tabular">{archivedItems.length}</span>
                </button>
              )}
            </div>

            {parkedItems.length === 0 ? (
              <button type="button" onClick={onManualAdd} className="gh-tray-empty-btn">
                <Plus className="w-3.5 h-3.5" />
                <span>新增第一辆车</span>
              </button>
            ) : (
              <div className="space-y-2">
                {parkedItems.map((item, idx) => {
                  const role = inferVehicleRole(item);
                  const bayBadge =
                    idx < GHIBLI_WIDE_BAYS.length
                      ? GHIBLI_WIDE_BAYS[idx].slot
                      : `候${idx - GHIBLI_WIDE_BAYS.length + 1}`;
                  const isBusy =
                    mutatingIds.has(item.id) ||
                    completingIds.has(item.id) ||
                    exitingIds.has(item.id);
                  return (
                    <div
                      key={`tray-${item.id}`}
                      className="gh-tray-row gh-tray-row-enter"
                      style={{ animationDelay: `${Math.min(idx, 5) * 35}ms` }}
                    >
                      <button
                        type="button"
                        onClick={() => onOpenDetail(item)}
                        className="flex items-center gap-2.5 min-w-0 flex-1 text-left bg-transparent border-0 p-0 cursor-pointer"
                      >
                        <GhibliVehicleSprite
                          role={role}
                          night={isNight}
                          className="w-[38px] h-auto shrink-0"
                        />
                        <span className="gh-tray-bay-pill">{bayBadge}</span>
                        <span className="text-[13px] font-medium text-[var(--pg-ink)] truncate">
                          {item.title}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleCompleteWithMotion(item)}
                        aria-label={`完成 ${item.title}`}
                        className="pg-icon-btn pg-icon-btn-framed w-7 h-7 shrink-0"
                      >
                        {isBusy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Check className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {isWide && archivedItems.length > 0 && (
        <button
          type="button"
          onClick={() => setArchivedOpen((v) => !v)}
          aria-expanded={archivedOpen}
          aria-label="已驶离档案"
          className="gh-archive-fab gh-archive-fab-wide gh-fab-enter"
          data-active={archivedOpen}
        >
          <Archive className="w-3.5 h-3.5" />
          <span className="font-tabular">{archivedItems.length}</span>
        </button>
      )}

      <div className="gh-dock-wrap">
        {dispatchJob && dispatchJob.phase !== "idle" && (
          <div className="gh-dispatch-banner" role="status" aria-live="polite" data-phase={dispatchJob.phase}>
            <div className="flex items-center gap-2 min-w-0">
              {(dispatchJob.phase === "submitting" ||
                dispatchJob.phase === "processing" ||
                dispatchJob.phase === "arriving") && (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0 text-[var(--pg-gate-yellow)]" />
              )}
              <span className="truncate">
                {dispatchJob.phase === "submitting" && "正在派单…"}
                {dispatchJob.phase === "processing" && `猫咪整理泊车中 · ${elapsedSec}s`}
                {dispatchJob.phase === "arriving" && `抬杆放行，${dispatchJob.arrivedCode ?? "新车"} 入库中`}
                {dispatchJob.phase === "parked" && `已入库 ${dispatchJob.arrivedCode ?? ""}`}
                {dispatchJob.phase === "timeout" && "等待超时，保留原内容"}
                {dispatchJob.phase === "error" && (dispatchJob.error || "派单失败")}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {dispatchJob.phase === "processing" && (
                <>
                  <button type="button" onClick={() => void onCheckNow()} className="gh-banner-btn">
                    检查
                  </button>
                  <button
                    type="button"
                    onClick={() => void onForceDirectInsert()}
                    className="gh-banner-btn gh-banner-btn-accent"
                  >
                    直接入库
                  </button>
                </>
              )}
              {dispatchJob.phase === "timeout" && (
                <>
                  <button type="button" onClick={onResumePolling} className="gh-banner-btn">
                    继续等
                  </button>
                  <button
                    type="button"
                    onClick={() => void onForceDirectInsert()}
                    className="gh-banner-btn gh-banner-btn-accent"
                  >
                    直接入库
                  </button>
                </>
              )}
              {dispatchJob.phase === "error" && (
                <button type="button" onClick={onDismissJob} className="gh-banner-btn" aria-label="关闭提示">
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>
        )}

        <form onSubmit={handleDockSubmit} className="gh-dock-pill">
          <CatAttendantBadge
            active={canMessage}
            busy={
              submittingDraft ||
              dispatchJob?.phase === "processing" ||
              dispatchJob?.phase === "submitting"
            }
          />
          <label htmlFor="pg-manager-input" className="sr-only">
            跟猫咪管理员说个想法
          </label>
          <input
            id="pg-manager-input"
            name="managerDraft"
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="跟猫咪管理员说个想法…"
            className="gh-dock-input"
            autoComplete="off"
          />
          <button
            type="submit"
            disabled={!draft.trim() || submittingDraft}
            aria-label="发送"
            className="gh-dock-send"
          >
            {submittingDraft ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <SendHorizontal className="w-4 h-4" />
            )}
          </button>
        </form>
      </div>

      {archivedOpen && archivedItems.length > 0 && (
        <div className="gh-archive-popover" role="region" aria-label="已驶离档案">
          <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-[var(--pg-border)]">
            <span className="text-[12.5px] font-semibold text-[var(--pg-ink)]">
              已驶离 · <span className="font-tabular">{archivedItems.length}</span>
            </span>
            <button
              type="button"
              onClick={() => setArchivedOpen(false)}
              aria-label="关闭归档"
              className="pg-icon-btn w-6 h-6"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="max-h-[220px] overflow-y-auto p-2 space-y-1.5">
            {archivedItems.map((item) => {
              const role = inferVehicleRole(item);
              return (
                <div key={item.id} className="gh-archived-item">
                  <button
                    type="button"
                    onClick={() => {
                      setArchivedOpen(false);
                      onOpenDetail(item);
                    }}
                    className="flex items-center gap-2.5 min-w-0 flex-1 text-left bg-transparent border-0 p-0 cursor-pointer"
                  >
                    <GhibliVehicleSprite
                      role={role}
                      night={isNight}
                      className="w-[34px] h-auto shrink-0 opacity-75"
                    />
                    <span className="font-tabular text-[11px] text-[var(--pg-muted)] shrink-0">
                      {slotNumber(item.code)}
                    </span>
                    <span className="text-[12.5px] text-[var(--pg-muted)] line-through truncate">
                      {item.title}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={mutatingIds.has(item.id)}
                    onClick={() => void onReopenItem(item)}
                    aria-label={`重新泊入 ${item.title}`}
                    className="pg-icon-btn pg-icon-btn-framed w-7 h-7 shrink-0"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
