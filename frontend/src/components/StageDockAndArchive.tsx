import { useEffect, useState } from "react";
import { Archive, Loader2, RotateCcw, SendHorizontal, X } from "lucide-react";
import type { VaultItem } from "../api/schema";
import type { DispatchJob } from "../state/dispatchMachine";
import { EnvelopeSprite, PostmanCatBadge, type SceneTheme } from "./EnvelopeSprites";
import { CatAttendantBadge, GhibliVehicleSprite, inferVehicleRole, slotNumber } from "./PixelVehicles";

interface StageDockAndArchiveProps {
  scene: SceneTheme;
  isWide: boolean;
  isNight: boolean;
  canMessage: boolean;
  dispatchJob: DispatchJob | null;
  archivedItems: VaultItem[];
  archivedOpen: boolean;
  mutatingIds: Set<string>;
  onToggleArchive: () => void;
  onCloseArchive: () => void;
  onOpenDetail: (item: VaultItem) => void;
  onReopenItem: (item: VaultItem) => Promise<void>;
  onManagerSubmit: (rawText: string) => Promise<void>;
  onForceDirectInsert: () => Promise<void>;
  onResumePolling: () => void;
  onDismissJob: () => void;
}

/**
 * 车场与邮局共享的底部输入胶囊、猫咪分拣横幅及归档浮层，
 * 避免双场景各写一份交互与文案时序导致的行为漂移。
 */
export function StageDockAndArchive({
  scene,
  isWide,
  isNight,
  canMessage,
  dispatchJob,
  archivedItems,
  archivedOpen,
  mutatingIds,
  onToggleArchive,
  onCloseArchive,
  onOpenDetail,
  onReopenItem,
  onManagerSubmit,
  onForceDirectInsert,
  onResumePolling,
  onDismissJob,
}: StageDockAndArchiveProps) {
  const [draft, setDraft] = useState("");
  const [submittingDraft, setSubmittingDraft] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);

  const isPost = scene === "postoffice";
  const inputId = isPost ? "po-manager-input" : "pg-manager-input";
  const placeholder = isPost ? "跟邮差猫咪投递一封想法…" : "跟猫咪管理员说个想法…";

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

  const catBusy =
    submittingDraft ||
    dispatchJob?.phase === "processing" ||
    dispatchJob?.phase === "submitting";

  return (
    <>
      {isWide && archivedItems.length > 0 && (
        <button
          type="button"
          onClick={onToggleArchive}
          aria-expanded={archivedOpen}
          aria-label={isPost ? "已寄出邮戳档案" : "已驶离档案"}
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
                {dispatchJob.phase === "submitting" && (isPost ? "正在投入邮筒…" : "正在派单…")}
                {dispatchJob.phase === "processing" &&
                  (isPost ? `邮差猫分拣中 · ${elapsedSec}s` : `猫咪整理泊车中 · ${elapsedSec}s`)}
                {dispatchJob.phase === "arriving" &&
                  (isPost
                    ? `投递口开启，${dispatchJob.arrivedCode ?? "新信件"} 入格中`
                    : `抬杆放行，${dispatchJob.arrivedCode ?? "新车"} 入库中`)}
                {dispatchJob.phase === "parked" &&
                  (isPost ? `已盖戳入格 ${dispatchJob.arrivedCode ?? ""}` : `已入库 ${dispatchJob.arrivedCode ?? ""}`)}
                {dispatchJob.phase === "timeout" && "等待超时，保留原内容"}
                {dispatchJob.phase === "error" && (dispatchJob.error || (isPost ? "投递失败" : "派单失败"))}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {dispatchJob.phase === "processing" && (
                <button
                  type="button"
                  onClick={() => void onForceDirectInsert()}
                  className="gh-banner-btn gh-banner-btn-accent"
                >
                  {isPost ? "直接入格" : "直接入库"}
                </button>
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
                    {isPost ? "直接入格" : "直接入库"}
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
          {isPost ? (
            <PostmanCatBadge active={canMessage} busy={catBusy} />
          ) : (
            <CatAttendantBadge active={canMessage} busy={catBusy} />
          )}
          <label htmlFor={inputId} className="sr-only">
            {placeholder}
          </label>
          <input
            id={inputId}
            name={isPost ? "postDraft" : "managerDraft"}
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={placeholder}
            className="gh-dock-input"
            autoComplete="off"
          />
          <button
            type="submit"
            disabled={!draft.trim() || submittingDraft}
            aria-label={isPost ? "投递" : "发送"}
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
        <div className="gh-archive-popover" role="region" aria-label={isPost ? "已寄出档案" : "已驶离档案"}>
          <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-[var(--pg-border)]">
            <span className="text-[12.5px] font-semibold text-[var(--pg-ink)]">
              {isPost ? "已寄出" : "已驶离"} · <span className="font-tabular">{archivedItems.length}</span>
            </span>
            <button
              type="button"
              onClick={onCloseArchive}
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
                      onCloseArchive();
                      onOpenDetail(item);
                    }}
                    className="flex items-center gap-2.5 min-w-0 flex-1 text-left bg-transparent border-0 p-0 cursor-pointer"
                  >
                    {isPost ? (
                      <EnvelopeSprite
                        role={role}
                        night={isNight}
                        stamped
                        className="w-[36px] h-auto shrink-0 opacity-80"
                      />
                    ) : (
                      <GhibliVehicleSprite
                        role={role}
                        night={isNight}
                        className="w-[34px] h-auto shrink-0 opacity-75"
                      />
                    )}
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
                    aria-label={`${isPost ? "退回重拣" : "重新泊入"} ${item.title}`}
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
    </>
  );
}
