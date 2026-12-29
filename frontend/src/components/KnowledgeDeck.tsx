import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, ExternalLink, HelpCircle, Paperclip, Plus, Search, X } from "lucide-react";
import type { HealthResponse, ItemKind, VaultItem } from "../api/schema";
import { useDialogLightDismiss } from "../state/useDialogLightDismiss";
import { useSafeTimers } from "../state/useSafeTimers";

interface KnowledgeDeckProps {
  kind: Exclude<ItemKind, "parking">;
  items: VaultItem[];
  query: string;
  loading: boolean;
  error: string | null;
  health: HealthResponse | null;
  canAttachContext: boolean;
  onQueryChange: (q: string) => void;
  onOpenDetail: (item: VaultItem) => void;
  onAttachItem: (item: VaultItem) => Promise<void>;
  onManualAdd: () => void;
  onNotify: (msg: string) => void;
  onOpenUrl?: (url: string) => void;
  onRetry: () => void;
}

const CAT_TONE: Record<string, { fg: string; bg: string }> = {
  组件动效: { fg: "var(--pg-car-front)", bg: "var(--pg-car-front-soft)" },
  "AI 工程": { fg: "var(--pg-car-back)", bg: "var(--pg-car-back-soft)" },
  配色字体: { fg: "var(--pg-car-learn)", bg: "var(--pg-car-learn-soft)" },
  "UI 参考": { fg: "var(--pg-car-front)", bg: "var(--pg-car-front-soft)" },
  付费红线: { fg: "var(--pg-car-urgent)", bg: "var(--pg-car-urgent-soft)" },
};

const FALLBACK_TONE: Record<Exclude<ItemKind, "parking">, { fg: string; bg: string }> = {
  resource: { fg: "var(--pg-car-back)", bg: "var(--pg-car-back-soft)" },
  blacklist: { fg: "var(--pg-car-urgent)", bg: "var(--pg-car-urgent-soft)" },
  pitfall: { fg: "var(--pg-car-learn)", bg: "var(--pg-car-learn-soft)" },
};

const OBSIDIAN_SETTINGS_SNIPPET = `{
  "vault_dir": "/path/to/your/ObsidianVault",
  "paths": {
    "parking": "00-Dashboard/Parking-Lot.md",
    "resources": "Toolbox/Resources",
    "blacklist": "Toolbox/Blacklist",
    "pitfalls": "Pitfalls"
  }
}`;

/** 极简高可读知识卡片视图：支持纯 SQLite 独立使用 + 可选 Obsidian 单向只读同步（按需点 ? 查配置） */
export function KnowledgeDeck({
  kind,
  items,
  query,
  loading,
  error,
  health,
  canAttachContext,
  onQueryChange,
  onOpenDetail,
  onAttachItem,
  onManualAdd,
  onNotify,
  onOpenUrl,
  onRetry,
}: KnowledgeDeckProps) {
  const [selectedCat, setSelectedCat] = useState<string>("全部");
  const [guideOpen, setGuideOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const { schedule } = useSafeTimers();
  const guideDialogRef = useRef<HTMLDialogElement | null>(null);
  useDialogLightDismiss(guideDialogRef);

  useEffect(() => {
    setSelectedCat("全部");
  }, [kind]);

  useEffect(() => {
    const dlg = guideDialogRef.current;
    if (!dlg) return;
    if (guideOpen && !dlg.open) dlg.showModal();
    else if (!guideOpen && dlg.open) dlg.close();
  }, [guideOpen]);

  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const it of items) {
      const c = it.category.trim() || "其他";
      counts.set(c, (counts.get(c) ?? 0) + 1);
    }
    return ["全部", ...[...counts.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k)];
  }, [items]);

  const activeCat = categories.includes(selectedCat) ? selectedCat : "全部";

  const visibleItems = useMemo(() => {
    if (activeCat === "全部") return items;
    return items.filter((it) => (it.category.trim() || "其他") === activeCat);
  }, [items, activeCat]);

  const fallbackTone = FALLBACK_TONE[kind];

  const handleCopySnippet = async () => {
    try {
      await navigator.clipboard.writeText(OBSIDIAN_SETTINGS_SNIPPET);
      setCopied(true);
      onNotify("已复制 Obsidian 同步配置模板");
      schedule(() => setCopied(false), 1800);
    } catch {
      onNotify("剪贴板不可用，请手动复制");
    }
  };

  if (error) {
    return (
      <div className="px-4 sm:px-6 py-10 max-w-[1040px] mx-auto">
        <div role="alert" className="pg-empty-box text-center py-10 px-6">
          <p className="text-[14px] font-medium text-[var(--pg-danger)]">{error}</p>
          <button type="button" onClick={onRetry} className="pg-btn pg-btn-primary mt-4">
            重试
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="px-4 sm:px-6 py-4 pb-10 max-w-[1040px] w-full mx-auto space-y-4">
      {/* 与下方卡片网格轨道对齐的单行搜索 + 分类胶囊 + 轻量使用说明按钮 */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-center">
        <div className="flex items-center gap-2 min-w-0">
          <div className="relative flex-1 min-w-0">
            <label htmlFor="pg-knowledge-search" className="sr-only">
              搜索
            </label>
            <Search
              aria-hidden="true"
              className="w-4 h-4 text-[var(--pg-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            />
            <input
              id="pg-knowledge-search"
              name="knowledgeSearch"
              type="search"
              value={query}
              onChange={(e) => onQueryChange(e.target.value)}
              placeholder="搜索…"
              className="pg-input pl-9 pr-8"
            />
            {query && (
              <button
                type="button"
                onClick={() => onQueryChange("")}
                aria-label="清空搜索"
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[var(--pg-muted)] hover:text-[var(--pg-ink)] bg-transparent border-0 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => setGuideOpen(true)}
            aria-label="知识库使用说明"
            className="pg-icon-btn pg-icon-btn-framed shrink-0"
          >
            <HelpCircle className="w-4 h-4" />
          </button>
        </div>

        {categories.length > 2 && (
          <div className="md:col-span-2 flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {categories.map((cat) => {
              const active = activeCat === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCat(cat)}
                  className="pg-chip shrink-0"
                  data-active={active}
                >
                  {cat}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {loading && items.length === 0 ? (
        <div className="pg-deck-grid">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="pg-deck-card p-4 space-y-2.5">
              <div className="h-4 w-2/3 pg-skeleton" />
              <div className="h-3.5 w-full pg-skeleton" />
              <div className="h-3.5 w-4/5 pg-skeleton" />
            </div>
          ))}
        </div>
      ) : visibleItems.length === 0 ? (
        <div className="pg-empty-box text-center py-12 px-6 space-y-3">
          <p className="text-[14px] text-[var(--pg-muted)] m-0">
            {query ? "暂无匹配项" : "当前分类还没有条目"}
          </p>
          {!query && (
            <div className="flex items-center justify-center gap-2 flex-wrap pt-1">
              <button type="button" onClick={onManualAdd} className="pg-btn pg-btn-primary pg-btn-compact">
                <Plus className="w-3.5 h-3.5" />
                <span>新增第一条</span>
              </button>
              {!health?.obsidian_connected && (
                <button
                  type="button"
                  onClick={() => setGuideOpen(true)}
                  className="pg-btn pg-btn-compact"
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                  <span>关联 Obsidian 笔记库</span>
                </button>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="pg-deck-grid">
          {visibleItems.map((item) => {
            const tone = CAT_TONE[item.category] ?? fallbackTone;
            return (
              <article key={item.id} className="pg-deck-card p-4 justify-between gap-3">
                <button
                  type="button"
                  onClick={() => onOpenDetail(item)}
                  className="text-left bg-transparent border-0 p-0 cursor-pointer space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="pg-title-pretty text-[15px] font-semibold leading-snug text-[var(--pg-ink)] truncate">
                      {item.title}
                    </h2>
                    {item.priority === "P0" && <span className="pg-p0-pip shrink-0">P0</span>}
                  </div>
                  {(item.summary || item.subtitle) && (
                    <p className="text-[13px] leading-[1.52] text-[var(--pg-muted)] line-clamp-2 m-0">
                      {item.summary || item.subtitle}
                    </p>
                  )}
                </button>

                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <span
                    className="pg-role-dot truncate"
                    style={{ color: tone.fg, backgroundColor: tone.bg }}
                  >
                    {item.category}
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    {canAttachContext && (
                      <button
                        type="button"
                        onClick={() => void onAttachItem(item)}
                        aria-label={`附入 ${item.title}`}
                        className="pg-icon-btn pg-icon-btn-framed"
                      >
                        <Paperclip className="w-3.5 h-3.5" />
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
                        aria-label={`打开 ${item.title}`}
                        className="pg-icon-btn pg-icon-btn-framed"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* 知识库与 Obsidian 接入说明弹窗 */}
      <dialog
        ref={guideDialogRef}
        className="pg-dialog"
        aria-label="知识库使用说明"
        {...({ closedby: "any" } as Record<string, string>)}
        onClose={() => setGuideOpen(false)}
      >
        <div className="p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="m-0 text-[15px] font-semibold text-[var(--pg-ink)]">知识库使用与同步说明</h3>
            <button
              type="button"
              onClick={() => setGuideOpen(false)}
              aria-label="关闭说明"
              className="pg-icon-btn w-7 h-7"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="space-y-3 text-[12.5px] leading-[1.6] text-[var(--pg-muted)]">
            <div>
              <p className="m-0 font-semibold text-[var(--pg-ink)]">1. 零配置开箱即用（本地 SQLite）</p>
              <p className="m-0 mt-1">
                无需安装 Obsidian，直接点右上角 <b>+</b> 即可录入「工具 / 避雷 / 踩坑」条目，点卡片上的回形针图标可一键附入当前对话上下文。
              </p>
            </div>
            <div>
              <div className="flex items-center justify-between gap-2">
                <p className="m-0 font-semibold text-[var(--pg-ink)]">
                  2. 可选挂载 Obsidian（当前：{health?.obsidian_connected ? "已连通" : "未配置"}）
                </p>
                <button type="button" onClick={() => void handleCopySnippet()} className="wb-copy-btn">
                  {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  <span>复制配置</span>
                </button>
              </div>
              <p className="m-0 mt-1">
                在 <code className="font-tabular text-[11px] break-all">{health?.settings_path || "${PLUGIN_DATA}/settings.json"}</code> 写入下方配置即可同步（停车位双向原子写回，工具/避雷/踩坑保持只读不改原文）：
              </p>
              <pre className="mt-2 p-2.5 rounded-[10px] bg-[var(--pg-surface-soft)] border border-[var(--pg-border)] text-[11px] leading-[1.45] overflow-x-auto font-tabular text-[var(--pg-ink)] m-0">
                {OBSIDIAN_SETTINGS_SNIPPET}
              </pre>
            </div>
          </div>
        </div>
      </dialog>
    </div>
  );
}
