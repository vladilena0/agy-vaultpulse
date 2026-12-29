import { useEffect, useRef, useState } from "react";
import { ExternalLink, FileText, Loader2, Paperclip, Trash2, X } from "lucide-react";
import {
  ItemPatchSchema,
  type ItemPatchInput,
  type ItemPriority,
  type ItemStatus,
  type VaultItem,
} from "../api/schema";
import { EnvelopeSprite, POST_ROLE_META, type SceneTheme } from "./EnvelopeSprites";
import {
  GhibliVehicleSprite,
  VEHICLE_META,
  inferVehicleRole,
  type VehicleRole,
} from "./PixelVehicles";

interface DetailSheetProps {
  item: VaultItem | null;
  busy: boolean;
  isMcpApp: boolean;
  canMessage: boolean;
  canAttachContext: boolean;
  sceneTheme?: SceneTheme;
  onClose: () => void;
  onSave: (id: string, patch: ItemPatchInput) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onSendToChat?: (item: VaultItem) => Promise<void>;
  onAttachToComposer?: (item: VaultItem) => Promise<void>;
  onOpenUrl?: (url: string) => void;
  onOpenSourceNote?: (relPath: string) => Promise<void>;
}

const ROLES: VehicleRole[] = ["frontend", "backend", "learning", "urgent"];

export function DetailSheet({
  item,
  busy,
  isMcpApp,
  canMessage,
  canAttachContext,
  sceneTheme = "garage",
  onClose,
  onSave,
  onDelete,
  onSendToChat,
  onAttachToComposer,
  onOpenUrl,
  onOpenSourceNote,
}: DetailSheetProps) {
  const isPost = sceneTheme === "postoffice";
  const [title, setTitle] = useState("");
  const [status, setStatus] = useState<ItemStatus>("open");
  const [priority, setPriority] = useState<ItemPriority>("P1");
  const [category, setCategory] = useState("");
  const [summary, setSummary] = useState("");
  const [url, setUrl] = useState("");
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [confirmDel, setConfirmDel] = useState(false);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!item) {
      prevFocusRef.current?.focus?.();
      prevFocusRef.current = null;
      return;
    }
    if (!prevFocusRef.current && document.activeElement instanceof HTMLElement) {
      prevFocusRef.current = document.activeElement;
    }
    setTitle(item.title);
    setStatus(item.status);
    setPriority(item.priority);
    setCategory(item.category);
    setSummary(item.summary);
    setUrl(item.url ?? "");
    setErrMsg(null);
    setConfirmDel(false);
    titleInputRef.current?.focus({ preventScroll: true });
  }, [item]);

  if (!item) return null;

  const isParking = item.kind === "parking";
  const currentRole = inferVehicleRole({
    kind: item.kind,
    priority,
    category,
    title,
    summary,
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrMsg(null);
    const parsed = ItemPatchSchema.safeParse({
      title,
      status,
      priority,
      category,
      summary,
      url,
    });
    if (!parsed.success) {
      setErrMsg(parsed.error.issues[0]?.message ?? "输入有误");
      return;
    }
    try {
      await onSave(item.id, { title, status, priority, category, summary, url });
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "保存失败");
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      <div aria-hidden="true" onClick={onClose} className="fixed inset-0 bg-black/35 overscroll-contain" />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="详情"
        className="pg-sheet relative z-10 w-full sm:w-[380px] h-full flex flex-col overscroll-contain"
      >
        <div className="flex items-center justify-between gap-2 px-5 py-3.5 border-b border-[var(--pg-border)]">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="font-tabular text-[12px] font-semibold text-[var(--pg-muted)]">
              {item.code}
            </span>
            {item.source_note && isMcpApp && onOpenSourceNote && (
              <button
                type="button"
                onClick={() => void onOpenSourceNote(item.source_note!)}
                title={item.source_note}
                aria-label="打开来源笔记"
                className="pg-icon-btn"
              >
                <FileText className="w-3.5 h-3.5" />
              </button>
            )}
            {item.url && (
              <a
                href={item.url}
                target="_blank"
                rel="noreferrer"
                onClick={(e) => {
                  if (onOpenUrl && item.url) {
                    e.preventDefault();
                    onOpenUrl(item.url);
                  }
                }}
                aria-label="打开外链"
                className="pg-icon-btn"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {canAttachContext && onAttachToComposer && (
              <button
                type="button"
                onClick={() => void onAttachToComposer(item)}
                aria-label="附入输入框"
                className="pg-icon-btn"
              >
                <Paperclip className="w-3.5 h-3.5" />
              </button>
            )}
            {canMessage && onSendToChat && (
              <button
                type="button"
                onClick={() => void onSendToChat(item)}
                className="pg-btn pg-btn-primary pg-btn-compact"
              >
                {isPost ? "派送" : "发车"}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭"
              className="pg-icon-btn"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-4">
          {isParking && (
            <div className="space-y-2.5">
              <div className="pg-sheet-bay">
                <span className="pg-stall-num">{item.code.replace(/\D+/g, "")}</span>
                {isPost ? (
                  <EnvelopeSprite
                    role={currentRole}
                    stamped={status === "done"}
                    className="w-[126px] h-auto"
                  />
                ) : (
                  <GhibliVehicleSprite role={currentRole} className="w-[104px] h-auto" />
                )}
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {ROLES.map((r) => {
                  const meta = isPost ? POST_ROLE_META[r] : VEHICLE_META[r];
                  const active = currentRole === r;
                  return (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setCategory(meta.category)}
                      className="pg-chip justify-center"
                      data-active={active}
                    >
                      {meta.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {errMsg && (
            <div role="alert" className="px-3 py-2 text-[12px] rounded-[7px] bg-[var(--pg-danger-soft)] text-[var(--pg-danger)]">
              {errMsg}
            </div>
          )}

          <div>
            <label htmlFor="sheet-title" className="pg-label">
              标题
            </label>
            <input
              ref={titleInputRef}
              id="sheet-title"
              name="sheetTitle"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="pg-input"
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="sheet-status" className="pg-label">
                状态
              </label>
              <select
                id="sheet-status"
                name="sheetStatus"
                value={status}
                onChange={(e) => setStatus(e.target.value as ItemStatus)}
                className="pg-input"
              >
                {item.kind === "parking" ? (
                  <>
                    <option value="open">{isPost ? "待寄" : "在场"}</option>
                    <option value="done">{isPost ? "已寄出" : "已驶离"}</option>
                    {status === "active" && <option value="active">可用</option>}
                    {status === "guarded" && <option value="guarded">警戒</option>}
                  </>
                ) : (
                  <>
                    <option value="active">可用</option>
                    <option value="guarded">警戒</option>
                    <option value="done">已归档</option>
                    {status === "open" && <option value="open">待处理</option>}
                  </>
                )}
              </select>
            </div>
            <div>
              <label htmlFor="sheet-priority" className="pg-label">
                级别
              </label>
              <select
                id="sheet-priority"
                name="sheetPriority"
                value={priority}
                onChange={(e) => setPriority(e.target.value as ItemPriority)}
                className="pg-input"
              >
                <option value="P0">P0</option>
                <option value="P1">P1</option>
                <option value="P2">P2</option>
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="sheet-summary" className="pg-label">
              备注
            </label>
            <textarea
              id="sheet-summary"
              name="sheetSummary"
              rows={4}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              className="pg-input resize-y"
            />
          </div>

          {!isParking && (
            <div>
              <label htmlFor="sheet-cat" className="pg-label">
                分类
              </label>
              <input
                id="sheet-cat"
                name="sheetCategory"
                type="text"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="pg-input"
              />
            </div>
          )}

          <div>
            <label htmlFor="sheet-url" className="pg-label">
              链接
            </label>
            <input
              id="sheet-url"
              name="sheetUrl"
              type="url"
              placeholder="https://..."
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              className="pg-input"
            />
          </div>

          <div className="pt-3 border-t border-[var(--pg-border)] flex items-center justify-between gap-2">
            {!confirmDel ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmDel(true)}
                aria-label="删除"
                className="pg-icon-btn pg-icon-btn-danger"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => void onDelete(item.id)}
                className="pg-btn pg-btn-danger"
              >
                确认删除
              </button>
            )}

            <button type="submit" disabled={busy} className="pg-btn pg-btn-primary">
              {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>保存</span>
            </button>
          </div>
        </form>
      </aside>
    </div>
  );
}
