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
  ENVELOPE_SPRITES,
  EnvelopeSprite,
  POST_ASSETS,
  POST_CUBBIES,
  PostmanCatBadge,
} from "./EnvelopeSprites";
import { inferVehicleRole, shortPlateTitle } from "./PixelVehicles";

interface PostOfficeStageProps {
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

const BASKET_SLOTS = [
  { left: 6, tilt: -6, lift: 2 },
  { left: 25, tilt: -2, lift: 0 },
  { left: 44, tilt: 2, lift: 1 },
  { left: 62, tilt: 6, lift: 3 },
] as const;

const STACK_ANGLES = [-9, 6, -4, 7, -2] as const;

/**
 * VaultPulse v10 · 单画布 16:9 手绘木质邮局（三层满载体系）
 * - 1–6 件：中央 6 格雕木分拣柜
 * - 7–10 件：右台面双层藤编信封框（信件真实插于编织前檐后，悬停上浮并泛暖金轮廓光）
 * - 11+ 件：左前台面忙碌信封堆（配火漆计数章，点击后平滑平铺展开所有堆叠信件）
 */
export function PostOfficeStage({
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
}: PostOfficeStageProps) {
  const { isWide, canvasRef } = useCameraDolly();
  const [draft, setDraft] = useState("");
  const [submittingDraft, setSubmittingDraft] = useState(false);
  const [completingIds, setCompletingIds] = useState<Set<string>>(() => new Set());
  const [exitingIds, setExitingIds] = useState<Set<string>>(() => new Set());
  const [dispatchingId, setDispatchingId] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [hoveredBasketId, setHoveredBasketId] = useState<string | null>(null);
  const [spreadOpen, setSpreadOpen] = useState(false);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [localSlotOpen, setLocalSlotOpen] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);

  const isNight = theme === "dark";
  const parkedItems = items.filter((x) => x.status !== "done");
  const archivedItems = items.filter((x) => x.status === "done");
  const cubbyItems = parkedItems.slice(0, POST_CUBBIES.length);
  const basketItems = parkedItems.slice(POST_CUBBIES.length, POST_CUBBIES.length + 4);
  const stackItems = parkedItems.slice(POST_CUBBIES.length + 4);
  const overflowItems = parkedItems.slice(POST_CUBBIES.length);
  const effectiveSlotOpen = gateOpen || localSlotOpen;

  useEffect(() => {
    if (!spreadOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSpreadOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [spreadOpen]);

  useEffect(() => {
    if (stackItems.length === 0 && spreadOpen) setSpreadOpen(false);
  }, [stackItems.length, spreadOpen]);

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
    setLocalSlotOpen(true);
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
      setLocalSlotOpen(false);
      return;
    } finally {
      setExitingIds((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
      setActiveId((cur) => (cur === item.id ? null : cur));
      setHoveredBasketId((cur) => (cur === item.id ? null : cur));
      window.setTimeout(() => setLocalSlotOpen(false), 320);
    }
  };

  const handleDispatch = async (item: VaultItem) => {
    setLocalSlotOpen(true);
    setDispatchingId(item.id);
    try {
      await onDispatchItem(item);
      await new Promise((r) => window.setTimeout(r, 260));
    } finally {
      setDispatchingId(null);
      window.setTimeout(() => setLocalSlotOpen(false), 300);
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
      data-scene-kind="postoffice"
      data-wide={isWide}
      data-night={isNight}
    >
      {/* 常驻单一 16:9 邮局画布：展开拉远露出拱窗、藤编信封框与桌面信堆 */}
      <section
        aria-label="吉卜力手绘邮局"
        className="vp-camera-frame"
        data-scene-kind="postoffice"
        data-wide={isWide}
      >
        <div
          ref={canvasRef}
          className="vp-camera-dolly"
          data-scene-kind="postoffice"
          data-wide={isWide}
        >
          <img
            src={POST_ASSETS.wideDay}
            alt=""
            aria-hidden="true"
            draggable={false}
            className="gh-bg-img"
          />
          <img
            src={POST_ASSETS.wideNight}
            alt=""
            aria-hidden="true"
            draggable={false}
            className="gh-bg-img gh-bg-night"
            data-visible={isNight}
          />

          <span aria-hidden="true" className="po-lamp-glow" data-night={isNight} />

          <div className="po-slot-overlay" data-open={effectiveSlotOpen} aria-hidden="true">
            <div className="po-slot-chute" />
            <div className="po-slot-flap" />
          </div>

          {/* 第 1 层：6 格雕木分拣柜 (1–6) */}
          {POST_CUBBIES.map((cubby, idx) => {
            const item = !loading || items.length > 0 ? cubbyItems[idx] : undefined;

            if (!item) {
              return (
                <button
                  key={cubby.slot}
                  type="button"
                  onClick={onManualAdd}
                  aria-label={`在 ${cubby.slot} 号木格新增信件`}
                  className="po-cubby-slot po-cubby-slot-empty"
                  style={{
                    left: `${cubby.left}%`,
                    top: `${cubby.top}%`,
                    width: `${cubby.width}%`,
                    height: `${cubby.height}%`,
                  }}
                >
                  <span className="po-empty-stamp" aria-hidden="true">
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
            const isFocused = activeId === item.id;

            const motionClass = [
              isNew ? "po-envelope-drop" : "",
              isExiting ? "po-envelope-deliver" : "",
              isDispatching ? "po-envelope-dispatch" : "",
              isCompleting ? "po-envelope-stamping" : "",
            ]
              .filter(Boolean)
              .join(" ");

            return (
              <div
                key={item.id}
                className="po-cubby-slot po-cubby-slot-filled"
                data-active={isFocused}
                onMouseEnter={() => setActiveId(item.id)}
                onMouseLeave={() => setActiveId((cur) => (cur === item.id ? null : cur))}
                style={{
                  left: `${cubby.left}%`,
                  top: `${cubby.top}%`,
                  width: `${cubby.width}%`,
                  height: `${cubby.height}%`,
                  zIndex: isFocused ? 24 : 12 + idx,
                }}
              >
                <div className="po-cubby-actions" data-visible={isFocused || isBusy}>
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
                    aria-label={`寄出 ${item.title}`}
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
                      派送
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => onOpenDetail(item)}
                  aria-label={item.title}
                  className={`po-envelope-hit ${motionClass}`}
                >
                  <EnvelopeSprite
                    role={role}
                    night={isNight}
                    stamped={isNew || isExiting || isCompleting}
                    className="po-envelope-img"
                  />
                </button>

                <button
                  type="button"
                  onClick={() => onOpenDetail(item)}
                  className="po-cubby-tag"
                  data-urgent={isUrgent}
                  title={item.title}
                >
                  {isUrgent && <span aria-hidden="true" className="gh-urgent-dot" />}
                  <span className="truncate">{shortPlateTitle(item.title)}</span>
                </button>
              </div>
            );
          })}

          {/* 第 2 层（全屏展开可见）：右前台面双层藤编信封框 (7–10) */}
          {isWide && basketItems.length > 0 && (
            <div className="po-basket-zone" aria-label="桌面待分拣信封框">
              <img
                src={POST_ASSETS.basketBack}
                alt=""
                aria-hidden="true"
                draggable={false}
                className="po-basket-back"
                style={{
                  filter: isNight
                    ? "brightness(0.84) saturate(0.92) drop-shadow(0 10px 14px rgba(8, 10, 18, 0.58))"
                    : "drop-shadow(0 8px 12px rgba(42, 26, 12, 0.34))",
                }}
              />

              {basketItems.map((item, idx) => {
                const role = inferVehicleRole(item);
                const slot = BASKET_SLOTS[idx] ?? BASKET_SLOTS[0];
                const isHovered = hoveredBasketId === item.id;
                const isUrgent = role === "urgent" || item.priority === "P0";
                const isBusy =
                  mutatingIds.has(item.id) ||
                  completingIds.has(item.id) ||
                  exitingIds.has(item.id) ||
                  dispatchingId === item.id;

                return (
                  <div
                    key={item.id}
                    className="po-basket-env-slot"
                    data-hovered={isHovered}
                    onMouseEnter={() => setHoveredBasketId(item.id)}
                    onMouseLeave={() => setHoveredBasketId((c) => (c === item.id ? null : c))}
                    style={{
                      left: `${slot.left}%`,
                      bottom: `${30 + slot.lift}%`,
                      zIndex: isHovered ? 7 : 2 + idx,
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => onOpenDetail(item)}
                      aria-label={`信封框：${item.title}`}
                      className="po-basket-env-btn"
                      data-hovered={isHovered}
                      style={{
                        transform: isHovered
                          ? "translateY(-26%) scale(1.09) rotate(0deg)"
                          : `rotate(${slot.tilt}deg)`,
                      }}
                    >
                      <img
                        src={ENVELOPE_SPRITES[role]}
                        alt=""
                        draggable={false}
                        className="po-basket-env-img"
                        data-hovered={isHovered}
                        data-night={isNight}
                      />
                    </button>

                    {/* 悬停单封信件时浮出标题与一键寄出/派送 */}
                    <div className="po-basket-hover-card" data-visible={isHovered || isBusy}>
                      <span className="truncate max-w-[108px] text-[10.5px] font-semibold text-[var(--pg-ink)]">
                        {shortPlateTitle(item.title)}
                      </span>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleCompleteWithMotion(item);
                        }}
                        aria-label={`寄出 ${item.title}`}
                        className="gh-mini-icon gh-mini-icon-ok"
                      >
                        <Check className="w-3 h-3" />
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
                          派送
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}

              {/* 前编织唇遮罩：真把信封下半截收进篮框内 */}
              <img
                src={POST_ASSETS.basketFront}
                alt=""
                aria-hidden="true"
                draggable={false}
                className="po-basket-front"
                style={{
                  filter: isNight ? "brightness(0.84) saturate(0.92)" : undefined,
                }}
              />
            </div>
          )}

          {/* 第 3 层（全屏展开可见）：左前台面「忙碌信封堆」 (11+)，点击平铺展开 */}
          {isWide && stackItems.length > 0 && (
            <button
              type="button"
              onClick={() => setSpreadOpen(true)}
              aria-label={`展开桌面堆叠的 ${stackItems.length} 封待办信件`}
              className="po-desk-stack-btn"
            >
              {stackItems.slice(0, 5).map((item, idx) => {
                const role = inferVehicleRole(item);
                const angle = STACK_ANGLES[idx % STACK_ANGLES.length];
                return (
                  <img
                    key={item.id}
                    src={ENVELOPE_SPRITES[role]}
                    alt=""
                    aria-hidden="true"
                    draggable={false}
                    className="po-stack-layer"
                    style={{
                      transform: `translate(-50%, ${-idx * 5}px) rotate(${angle}deg)`,
                      zIndex: idx + 1,
                      filter: isNight
                        ? "brightness(0.84) drop-shadow(0 5px 8px rgba(6, 8, 16, 0.56))"
                        : "drop-shadow(0 4px 6px rgba(42, 26, 12, 0.34))",
                    }}
                  />
                );
              })}
              <span className="po-stack-seal font-tabular" aria-hidden="true">
                +{stackItems.length}
              </span>
            </button>
          )}
        </div>

        <div
          aria-hidden="true"
          className="gh-stage-feather gh-stage-feather-post"
          data-visible={!isWide}
          data-night={isNight}
        />
      </section>

      {/* 点击左桌信封堆后触发的「平铺桌面」交互展开层 */}
      {isWide && spreadOpen && stackItems.length > 0 && (
        <div
          className="vp-spread-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="桌面堆叠信件平铺视图"
          onClick={() => setSpreadOpen(false)}
        >
          <div className="vp-spread-board" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-2 pb-3 mb-3 border-b border-[var(--pg-border)]">
              <div className="flex items-center gap-2">
                <span className="text-[13.5px] font-semibold text-[var(--pg-ink)]">
                  桌面待拆信堆
                </span>
                <span className="gh-tray-bay-pill">{stackItems.length}</span>
              </div>
              <button
                type="button"
                onClick={() => setSpreadOpen(false)}
                aria-label="收拢回桌面"
                className="pg-icon-btn pg-icon-btn-framed w-7 h-7"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="vp-spread-grid">
              {stackItems.map((item, idx) => {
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
                        setSpreadOpen(false);
                        onOpenDetail(item);
                      }}
                      className="w-full flex flex-col items-center gap-2 bg-transparent border-0 p-0 cursor-pointer text-left"
                    >
                      <EnvelopeSprite role={role} night={isNight} className="w-[106px] h-auto" />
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
                        aria-label={`寄出 ${item.title}`}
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
                          派送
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

      {!isWide && (
        <div className="gh-lower-tray gh-tray-enter" aria-label="待寄信件速览" data-night={isNight}>
          <div className="gh-tray-inner">
            <div className="flex items-center justify-between gap-2 pb-2.5 px-0.5">
              <span className="text-[12px] font-semibold tracking-wide text-[var(--pg-muted)]">
                在格 <span className="font-tabular text-[var(--pg-ink)] ml-1">{parkedItems.length}</span>
                {overflowItems.length > 0 && (
                  <span className="ml-1.5 text-[11px] font-normal">· 待分拣 {overflowItems.length}</span>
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
                <span>投递第一封信</span>
              </button>
            ) : (
              <div className="space-y-2">
                {parkedItems.map((item, idx) => {
                  const role = inferVehicleRole(item);
                  const cubbyBadge =
                    idx < POST_CUBBIES.length
                      ? POST_CUBBIES[idx].slot
                      : idx < POST_CUBBIES.length + 4
                        ? "框"
                        : "堆";
                  const isBusy =
                    mutatingIds.has(item.id) ||
                    completingIds.has(item.id) ||
                    exitingIds.has(item.id);
                  return (
                    <div
                      key={`po-tray-${item.id}`}
                      className="gh-tray-row gh-tray-row-enter"
                      style={{ animationDelay: `${Math.min(idx, 5) * 35}ms` }}
                    >
                      <button
                        type="button"
                        onClick={() => onOpenDetail(item)}
                        className="flex items-center gap-2.5 min-w-0 flex-1 text-left bg-transparent border-0 p-0 cursor-pointer"
                      >
                        <EnvelopeSprite
                          role={role}
                          night={isNight}
                          className="w-[38px] h-auto shrink-0"
                        />
                        <span className="gh-tray-bay-pill">{cubbyBadge}</span>
                        <span className="text-[13px] font-medium text-[var(--pg-ink)] truncate">
                          {item.title}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleCompleteWithMotion(item)}
                        aria-label={`寄出 ${item.title}`}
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
          aria-label="已寄出邮戳档案"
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
                {dispatchJob.phase === "submitting" && "正在投入邮筒…"}
                {dispatchJob.phase === "processing" && `邮差猫分拣中 · ${elapsedSec}s`}
                {dispatchJob.phase === "arriving" && `投递口开启，${dispatchJob.arrivedCode ?? "新信件"} 入格中`}
                {dispatchJob.phase === "parked" && `已盖戳入格 ${dispatchJob.arrivedCode ?? ""}`}
                {dispatchJob.phase === "timeout" && "等待超时，保留原内容"}
                {dispatchJob.phase === "error" && (dispatchJob.error || "投递失败")}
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
                    直接入格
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
                    直接入格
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
          <PostmanCatBadge
            active={canMessage}
            busy={
              submittingDraft ||
              dispatchJob?.phase === "processing" ||
              dispatchJob?.phase === "submitting"
            }
          />
          <label htmlFor="po-manager-input" className="sr-only">
            跟邮差猫咪投递一封想法
          </label>
          <input
            id="po-manager-input"
            name="postDraft"
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="跟邮差猫咪投递一封想法…"
            className="gh-dock-input"
            autoComplete="off"
          />
          <button
            type="submit"
            disabled={!draft.trim() || submittingDraft}
            aria-label="投递"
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
        <div className="gh-archive-popover" role="region" aria-label="已寄出档案">
          <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-[var(--pg-border)]">
            <span className="text-[12.5px] font-semibold text-[var(--pg-ink)]">
              已寄出 · <span className="font-tabular">{archivedItems.length}</span>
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
                    <EnvelopeSprite
                      role={role}
                      night={isNight}
                      stamped
                      className="w-[36px] h-auto shrink-0 opacity-80"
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
                    aria-label={`退回重拣 ${item.title}`}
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
