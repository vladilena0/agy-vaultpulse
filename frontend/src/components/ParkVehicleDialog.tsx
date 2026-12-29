import { useEffect, useRef, useState } from "react";
import { Loader2, X } from "lucide-react";
import {
  ItemCreateSchema,
  type ItemCreateInput,
  type ItemKind,
  type ItemPriority,
} from "../api/schema";
import { EnvelopeSprite, POST_ROLE_META, type SceneTheme } from "./EnvelopeSprites";
import { GhibliVehicleSprite, VEHICLE_META, type VehicleRole } from "./PixelVehicles";
import { useDialogLightDismiss } from "../state/useDialogLightDismiss";

interface ParkVehicleDialogProps {
  open: boolean;
  defaultKind: ItemKind;
  sceneTheme?: SceneTheme;
  onClose: () => void;
  onSubmit: (input: ItemCreateInput) => Promise<void>;
}

const ROLES: VehicleRole[] = ["frontend", "backend", "learning", "urgent"];

export function ParkVehicleDialog({
  open,
  defaultKind,
  sceneTheme = "garage",
  onClose,
  onSubmit,
}: ParkVehicleDialogProps) {
  const isPost = sceneTheme === "postoffice";
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleRef = useRef<HTMLInputElement | null>(null);
  useDialogLightDismiss(dialogRef);

  const [kind, setKind] = useState<ItemKind>(defaultKind);
  const [role, setRole] = useState<VehicleRole>("frontend");
  const [title, setTitle] = useState("");
  const [priority, setPriority] = useState<ItemPriority>("P1");
  const [summary, setSummary] = useState("");
  const [url, setUrl] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open) {
      setKind(defaultKind);
      setRole("frontend");
      setTitle("");
      setPriority(defaultKind === "blacklist" ? "P0" : "P1");
      setSummary("");
      setUrl("");
      setErrMsg(null);
      if (!el.open) el.showModal();
      titleRef.current?.focus();
    } else if (el.open) {
      el.close();
    }
  }, [open, defaultKind]);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    const handleClose = () => {
      el.returnValue = "";
      onClose();
    };
    el.addEventListener("close", handleClose);
    return () => el.removeEventListener("close", handleClose);
  }, [onClose]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrMsg(null);
    const category =
      kind === "parking"
        ? VEHICLE_META[role].category
        : kind === "resource"
          ? "开源工具"
          : kind === "blacklist"
            ? "付费红线"
            : "工程踩坑";

    const input: ItemCreateInput = {
      kind,
      title,
      priority: kind === "parking" && role === "urgent" ? "P0" : priority,
      category,
      summary,
      url,
      status: kind === "blacklist" ? "guarded" : kind === "resource" ? "active" : "open",
    };

    const parsed = ItemCreateSchema.safeParse(input);
    if (!parsed.success) {
      setErrMsg(parsed.error.issues[0]?.message ?? "请补全标题");
      return;
    }

    setSubmitting(true);
    try {
      await onSubmit(input);
      dialogRef.current?.close();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "提交失败");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="park-dialog-title"
      {...({ closedby: "any" } as Record<string, string>)}
      className="pg-dialog"
    >
      <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--pg-border)]">
        <h2 id="park-dialog-title" className="text-[15px] font-semibold text-[var(--pg-ink)]">
          {kind === "parking" ? (isPost ? "新信入格" : "新车入位") : "新增条目"}
        </h2>
        <button
          type="button"
          onClick={() => dialogRef.current?.close()}
          aria-label="关闭"
          className="pg-icon-btn"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <form onSubmit={handleSubmit} noValidate className="p-5 space-y-4">
        {errMsg && (
          <div role="alert" className="px-3 py-2 text-[12px] rounded-[7px] bg-[var(--pg-danger-soft)] text-[var(--pg-danger)]">
            {errMsg}
          </div>
        )}

        {/* 4 种车型/信封直观选配 */}
        {kind === "parking" && (
          <div className="grid grid-cols-4 gap-2">
            {ROLES.map((r) => {
              const meta = isPost ? POST_ROLE_META[r] : VEHICLE_META[r];
              const active = role === r;
              return (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRole(r)}
                  className="pg-vehicle-pick"
                  data-active={active}
                >
                  {isPost ? (
                    <EnvelopeSprite role={r} className="w-[54px] h-auto" />
                  ) : (
                    <GhibliVehicleSprite role={r} className="w-[54px] h-auto" />
                  )}
                  <span className="text-[12px] font-medium">{meta.label}</span>
                </button>
              );
            })}
          </div>
        )}

        <div>
          <label htmlFor="park-title" className="pg-label">
            标题
          </label>
          <input
            ref={titleRef}
            id="park-title"
            name="parkTitle"
            type="text"
            placeholder={kind === "parking" ? "简短任务名…" : "条目名称…"}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="pg-input"
          />
        </div>

        <div>
          <label htmlFor="park-summary" className="pg-label">
            备注
          </label>
          <textarea
            id="park-summary"
            name="parkSummary"
            rows={3}
            placeholder="补充范围或要点…"
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            className="pg-input resize-y"
          />
        </div>

        {kind !== "parking" && (
          <div>
            <label htmlFor="park-url" className="pg-label">
              链接
            </label>
            <input
              id="park-url"
              name="parkUrl"
              type="url"
              placeholder="https://..."
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              className="pg-input"
            />
          </div>
        )}

        <div className="pt-2 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={submitting}
            onClick={() => dialogRef.current?.close()}
            className="pg-btn"
          >
            取消
          </button>
          <button type="submit" disabled={submitting} className="pg-btn pg-btn-primary">
            {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>{kind === "parking" && isPost ? "投递入格" : "入库"}</span>
          </button>
        </div>
      </form>
    </dialog>
  );
}
