import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  Bug,
  CarFront,
  Ellipsis,
  Library,
  Mail,
  Moon,
  Plus,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
  Sun,
  Wrench,
  X,
} from "lucide-react";
import {
  attachItemsToComposer,
  attachWorkflowPromptToComposer,
  dispatchToGarageManager,
  isMcpAppMode,
  openExternalUrl,
  openObsidianNoteInPane,
  sendItemToChat,
  sendWorkflowPromptToChat,
  subscribeMcpBridge,
  type McpCapabilitiesState,
} from "./api/mcpBridge";
import { vaultApi } from "./api/client";
import type { ItemCreateInput, ItemKind, ItemPatchInput, VaultItem } from "./api/schema";
import { useVaultPulse, type VaultFilterState } from "./api/useVaultPulse";
import { DetailSheet } from "./components/DetailSheet";
import type { SceneTheme } from "./components/EnvelopeSprites";
import { KnowledgeDeck } from "./components/KnowledgeDeck";
import { ParkVehicleDialog } from "./components/ParkVehicleDialog";
import { ParkingGarage } from "./components/ParkingGarage";
import { PostOfficeStage } from "./components/PostOfficeStage";
import { VEHICLE_META, inferVehicleRole } from "./components/PixelVehicles";
import { WorkbenchDeck } from "./components/WorkbenchDeck";
import { useSafeTimers } from "./state/useSafeTimers";
import {
  POLL_TIMEOUT_MS,
  TIMING_GATE_CLOSE_MS,
  TIMING_GATE_LEAD_MS,
  TIMING_PARKED_MS,
  TIMING_RESET_IDLE_MS,
  detectNewlyArrivedId,
  dispatchReducer,
  nextPollDelay,
} from "./state/dispatchMachine";

type KnowledgeKind = Exclude<ItemKind, "parking">;

interface ToastState {
  text: string;
  action?: { label: string; onClick: () => void };
}

const SCENE_STORAGE_KEY = "vaultpulse:sceneTheme";
const COLOR_STORAGE_KEY = "vaultpulse:colorTheme";

function loadSavedSceneFromStorage(): SceneTheme | null {
  try {
    const saved = window.localStorage.getItem(SCENE_STORAGE_KEY);
    if (saved === "postoffice" || saved === "garage") return saved;
  } catch {
    // 宿主沙箱可能禁用 localStorage
  }
  return null;
}

function loadSavedColorFromStorage(): "light" | "dark" | null {
  try {
    const saved = window.localStorage.getItem(COLOR_STORAGE_KEY);
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // 宿主沙箱可能禁用 localStorage
  }
  return null;
}

const KNOWLEDGE_TABS: {
  id: KnowledgeKind;
  label: string;
  Icon: typeof Wrench;
}[] = [
  { id: "resource", label: "工具", Icon: Wrench },
  { id: "blacklist", label: "避雷", Icon: ShieldAlert },
  { id: "pitfall", label: "踩坑", Icon: Bug },
];

export function App() {
  const mcpAppMode = isMcpAppMode();
  const initialStoredSceneRef = useRef<SceneTheme | null>(loadSavedSceneFromStorage());
  const initialStoredColorRef = useRef<"light" | "dark" | null>(loadSavedColorFromStorage());
  const [theme, setTheme] = useState<"light" | "dark">(initialStoredColorRef.current ?? "light");
  const [sceneTheme, setSceneTheme] = useState<SceneTheme>(initialStoredSceneRef.current ?? "garage");
  const sceneTouchedRef = useRef(false);
  const themeTouchedRef = useRef(Boolean(initialStoredColorRef.current));
  const prefsHydratedRef = useRef(false);
  const [mcpCaps, setMcpCaps] = useState<McpCapabilitiesState>({
    connected: false,
    canMessage: false,
    canAttachContext: false,
    canOpenLinks: false,
  });
  const [mainView, setMainView] = useState<"parking" | "workbench" | "knowledge">("parking");
  const [knowledgeKind, setKnowledgeKind] = useState<KnowledgeKind>("resource");
  const [searchQuery, setSearchQuery] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [toolsExpanded, setToolsExpanded] = useState(false);
  const [activeItem, setActiveItem] = useState<VaultItem | null>(null);
  const toolsWrapRef = useRef<HTMLDivElement | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const { schedule, clearTimer } = useSafeTimers();
  const [recentlyParkedIds, setRecentlyParkedIds] = useState<Set<string>>(() => new Set());
  const [gateOpen, setGateOpen] = useState(false);
  const [dispatchJob, dispatch] = useReducer(dispatchReducer, null);

  const lastToolRevRef = useRef(0);
  const pollTimerRef = useRef<number | null>(null);
  const pollAttemptRef = useRef(0);
  const stageTimersRef = useRef<number[]>([]);
  const jobRef = useRef(dispatchJob);
  jobRef.current = dispatchJob;

  const isPost = sceneTheme === "postoffice";
  const activeKind: ItemKind = mainView === "parking" ? "parking" : knowledgeKind;

  const filters = useMemo<VaultFilterState>(
    () => ({
      kind: activeKind,
      status: "all",
      q: mainView === "parking" ? "" : searchQuery,
      sort: "priority_asc",
      simulate: "none",
    }),
    [activeKind, mainView, searchQuery],
  );

  const {
    items,
    overview,
    health,
    loading,
    error,
    mutatingIds,
    syncing,
    refetch,
    toggleStatus,
    createItem,
    updateItem,
    removeItem,
    syncFromObsidian,
    silentSyncAndFetch,
  } = useVaultPulse(filters, { paused: mainView === "workbench" });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
    if (meta) meta.content = theme;
  }, [theme]);

  useEffect(() => {
    document.documentElement.dataset.scene = sceneTheme;
    try {
      window.localStorage.setItem(SCENE_STORAGE_KEY, sceneTheme);
    } catch {
      // 忽略受限宿主存储异常
    }
  }, [sceneTheme]);

  // MCP App 沙箱 iframe 重开时 localStorage 会重置：优先从后端 SQLite(vp_health) 回读已保存的场景与昼夜偏好
  useEffect(() => {
    if (!health || prefsHydratedRef.current) return;
    prefsHydratedRef.current = true;
    if (!sceneTouchedRef.current && (health.scene_theme === "garage" || health.scene_theme === "postoffice")) {
      setSceneTheme(health.scene_theme);
    }
    if (!themeTouchedRef.current && (health.color_theme === "light" || health.color_theme === "dark")) {
      themeTouchedRef.current = true;
      setTheme(health.color_theme);
    }
  }, [health]);

  useEffect(() => {
    if (!mcpAppMode) return;
    return subscribeMcpBridge((snap) => {
      setMcpCaps(snap.caps);
      if (snap.theme && !themeTouchedRef.current) setTheme(snap.theme);
      if (snap.toolInit.revision > lastToolRevRef.current) {
        lastToolRevRef.current = snap.toolInit.revision;
        const initKind = snap.toolInit.initialKind;
        if (initKind === "resource" || initKind === "blacklist" || initKind === "pitfall") {
          setMainView("knowledge");
          setKnowledgeKind(initKind);
        } else if (initKind === "parking") {
          setMainView("parking");
        }
        if (snap.toolInit.initialQuery) {
          setSearchQuery(snap.toolInit.initialQuery);
        }
        if (!prefsHydratedRef.current) {
          if (!sceneTouchedRef.current && snap.toolInit.sceneTheme) {
            setSceneTheme(snap.toolInit.sceneTheme);
            prefsHydratedRef.current = true;
          }
          if (
            !themeTouchedRef.current &&
            (snap.toolInit.colorTheme === "light" || snap.toolInit.colorTheme === "dark")
          ) {
            themeTouchedRef.current = true;
            setTheme(snap.toolInit.colorTheme);
          }
        }
      }
    });
  }, [mcpAppMode]);

  const clearPollTimer = useCallback(() => {
    clearTimer(pollTimerRef.current);
    pollTimerRef.current = null;
  }, [clearTimer]);

  const clearStageTimers = useCallback(() => {
    for (const id of stageTimersRef.current) clearTimer(id);
    stageTimersRef.current = [];
  }, [clearTimer]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      const target = e.target as HTMLElement | null;
      const isEditing = Boolean(
        target &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.tagName === "SELECT" ||
            target.isContentEditable),
      );
      if (e.key === "Escape") {
        if (activeItem) setActiveItem(null);
        else if (toolsExpanded) setToolsExpanded(false);
        else if (isEditing && target) target.blur();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || activeItem || createOpen || isEditing) return;
      if (e.key === "1") {
        setMainView("parking");
        setSearchQuery("");
        setToolsExpanded(false);
      } else if (e.key === "2") {
        setMainView("workbench");
        setSearchQuery("");
        setToolsExpanded(false);
      } else if (e.key === "3") {
        setMainView("knowledge");
        setSearchQuery("");
        setToolsExpanded(false);
      } else if (e.key === "/") {
        const input = document.querySelector<HTMLInputElement>(
          'main input[type="search"], main input[type="text"]',
        );
        if (input) {
          e.preventDefault();
          input.focus();
        }
      }
    };
    const onPointerDown = (e: MouseEvent) => {
      if (
        toolsExpanded &&
        toolsWrapRef.current &&
        !toolsWrapRef.current.contains(e.target as Node)
      ) {
        setToolsExpanded(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mousedown", onPointerDown);
    };
  }, [activeItem, createOpen, toolsExpanded]);

  useEffect(() => {
    return () => {
      clearPollTimer();
      clearStageTimers();
    };
  }, [clearPollTimer, clearStageTimers]);

  const showToast = useCallback(
    (msg: string, action?: { label: string; onClick: () => void }) => {
      clearTimer(toastTimerRef.current);
      setToast({ text: msg, action });
      const ttl = action ? 4500 : 2200;
      toastTimerRef.current = schedule(() => {
        toastTimerRef.current = null;
        setToast(null);
      }, ttl);
    },
    [clearTimer, schedule],
  );

  /**
   * 统一编排「后端真实落盘后」的入库/入格时序：
   * t=0 抬杆/开投递口 -> t=140ms 车辆驶入/信封落格 -> t=620ms 确认落位 -> t=900ms 落杆/合盖 -> t=1800ms 归零
   */
  const playArrivalSequence = useCallback(
    (itemId: string, code: string) => {
      clearPollTimer();
      clearStageTimers();
      dispatch({ type: "ARRIVED", itemId, code });
      setGateOpen(true);

      const tLead = schedule(() => {
        setRecentlyParkedIds((prev) => new Set(prev).add(itemId));
      }, TIMING_GATE_LEAD_MS);

      const tParked = schedule(() => {
        dispatch({ type: "MARK_PARKED" });
        showToast(isPost ? `已盖戳入格 ${code}` : `已入库 ${code}`);
      }, TIMING_PARKED_MS);

      const tClose = schedule(() => {
        setGateOpen(false);
        setRecentlyParkedIds((prev) => {
          const next = new Set(prev);
          next.delete(itemId);
          return next;
        });
      }, TIMING_GATE_CLOSE_MS);

      const tReset = schedule(() => {
        dispatch({ type: "RESET" });
      }, TIMING_RESET_IDLE_MS);

      stageTimersRef.current = [tLead, tParked, tClose, tReset];
    },
    [clearPollTimer, clearStageTimers, isPost, schedule, showToast],
  );

  const pollOnce = useCallback(
    async (baselineIds: string[], startedAt: number): Promise<boolean> => {
      try {
        const { items: latest } = await silentSyncAndFetch();
        const found = detectNewlyArrivedId(baselineIds, latest);
        if (found) {
          playArrivalSequence(found.id, found.code);
          return true;
        }
      } catch {
        // 单次轮询网络抖动不中断后续退避重试
      }
      if (Date.now() - startedAt >= POLL_TIMEOUT_MS) {
        clearPollTimer();
        dispatch({ type: "TIMEOUT" });
        return false;
      }
      return false;
    },
    [silentSyncAndFetch, playArrivalSequence, clearPollTimer],
  );

  const scheduleNextPoll = useCallback(
    (baselineIds: string[], startedAt: number) => {
      clearPollTimer();
      const delay = nextPollDelay(pollAttemptRef.current);
      pollAttemptRef.current += 1;
      pollTimerRef.current = schedule(() => {
        void pollOnce(baselineIds, startedAt).then((done) => {
          const cur = jobRef.current;
          if (!done && cur && cur.phase === "processing") {
            scheduleNextPoll(baselineIds, startedAt);
          }
        });
      }, delay);
    },
    [clearPollTimer, pollOnce, schedule],
  );

  const knowledgeTotal = overview
    ? overview.by_kind.resource + overview.by_kind.blacklist + overview.by_kind.pitfall
    : null;

  const handleSync = async () => {
    try {
      await syncFromObsidian();
      showToast("已同步");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "同步失败");
    }
  };

  const handleCreate = async (input: ItemCreateInput) => {
    const created = await createItem(input);
    if (created.kind === "parking") {
      const now = Date.now();
      dispatch({
        type: "SUBMIT_START",
        id: `direct-${now}`,
        rawText: created.title,
        mode: "direct",
        baselineIds: items.filter((x) => x.status !== "done").map((x) => x.id),
        startedAt: now,
      });
      playArrivalSequence(created.id, created.code);
    } else {
      showToast(`已新增 ${created.code}`);
    }
  };

  const createDirectFromRawText = async (rawText: string) => {
    const role = inferVehicleRole({
      kind: "parking",
      priority: "P1",
      category: "",
      title: rawText,
      summary: "",
    });
    const cleanTitle = rawText.length > 48 ? `${rawText.slice(0, 48)}…` : rawText;
    const created = await createItem({
      kind: "parking",
      title: cleanTitle,
      summary: rawText.length > 48 ? rawText : "",
      category: VEHICLE_META[role].category,
      priority: role === "urgent" ? "P0" : "P1",
      status: "open",
      url: "",
    });
    playArrivalSequence(created.id, created.code);
  };

  const handleManagerSubmit = async (rawText: string) => {
    clearPollTimer();
    clearStageTimers();
    const baselineIds = items.filter((x) => x.status !== "done").map((x) => x.id);
    const now = Date.now();
    const jobId = `job-${now}`;

    dispatch({
      type: "SUBMIT_START",
      id: jobId,
      rawText,
      mode: mcpCaps.canMessage ? "side-thread" : "direct",
      baselineIds,
      startedAt: now,
    });

    if (mcpCaps.canMessage) {
      try {
        const res = await dispatchToGarageManager(rawText);
        if (res.mode === "side-thread") {
          pollAttemptRef.current = 0;
          dispatch({ type: "ENTER_PROCESSING", conversationId: res.conversationId });
          scheduleNextPoll(baselineIds, now);
          return;
        }
      } catch {
        // 支线不可用时平滑回退为直接入库
      }
    }

    try {
      await createDirectFromRawText(rawText);
    } catch (err) {
      dispatch({ type: "FAIL", error: err instanceof Error ? err.message : "入库失败" });
      throw err;
    }
  };

  const handleForceDirectInsert = async () => {
    const cur = jobRef.current;
    if (!cur) return;
    clearPollTimer();
    dispatch({
      type: "SUBMIT_START",
      id: `direct-${Date.now()}`,
      rawText: cur.rawText,
      mode: "direct",
      baselineIds: cur.baselineIds,
      startedAt: Date.now(),
    });
    try {
      await createDirectFromRawText(cur.rawText);
    } catch (err) {
      dispatch({ type: "FAIL", error: err instanceof Error ? err.message : "入库失败" });
    }
  };

  const handleResumePolling = () => {
    const cur = jobRef.current;
    if (!cur || cur.phase !== "timeout") return;
    const restartedAt = Date.now();
    pollAttemptRef.current = 0;
    dispatch({ type: "RESUME_POLLING", startedAt: restartedAt });
    scheduleNextPoll(cur.baselineIds, restartedAt);
  };

  const handleDismissJob = () => {
    clearPollTimer();
    clearStageTimers();
    dispatch({ type: "RESET" });
  };

  const handleSaveDetail = async (id: string, patch: ItemPatchInput) => {
    const updated = await updateItem(id, patch);
    setActiveItem(updated);
    showToast("已保存");
  };

  const handleDeleteDetail = async (id: string) => {
    const snapshot = activeItem?.id === id ? activeItem : items.find((x) => x.id === id) ?? null;
    await removeItem(id);
    setActiveItem(null);
    if (snapshot) {
      showToast(`已删除 ${snapshot.code}`, {
        label: "撤销",
        onClick: () => {
          void createItem({
            kind: snapshot.kind,
            title: snapshot.title,
            summary: snapshot.summary,
            category: snapshot.category,
            priority: snapshot.priority,
            status: snapshot.status,
            url: snapshot.url ?? "",
          }).then(() => showToast(`已恢复 ${snapshot.title}`)).catch(() => showToast("恢复失败"));
        },
      });
    } else {
      showToast("已删除");
    }
  };

  const handleComplete = async (item: VaultItem) => {
    const updated = await toggleStatus(item);
    if (activeItem?.id === updated.id) setActiveItem(updated);
    showToast(isPost ? `${updated.code} 已寄出` : `${updated.code} 已驶离`, {
      label: "撤销",
      onClick: () => {
        void handleReopen(updated).catch(() => showToast("撤销失败"));
      },
    });
  };

  const handleReopen = async (item: VaultItem) => {
    const updated = await toggleStatus(item);
    if (activeItem?.id === updated.id) setActiveItem(updated);
    setGateOpen(true);
    setRecentlyParkedIds((prev) => new Set(prev).add(updated.id));
    schedule(() => {
      setGateOpen(false);
      setRecentlyParkedIds((prev) => {
        const next = new Set(prev);
        next.delete(updated.id);
        return next;
      });
    }, TIMING_GATE_CLOSE_MS);
    showToast(isPost ? `${updated.code} 已重新入格` : `${updated.code} 已泊回`);
  };

  const handleDispatch = async (item: VaultItem) => {
    try {
      await sendItemToChat(item);
      showToast(isPost ? `${item.code} 已派送` : `${item.code} 已发车`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : isPost ? "派送失败" : "发车失败");
    }
  };

  const handleAttach = async (item: VaultItem) => {
    try {
      await attachItemsToComposer([item]);
      showToast(`已附入 ${item.code}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "附入失败");
    }
  };

  const handleLaunchWorkflow = async (prompt: string, title: string) => {
    try {
      await sendWorkflowPromptToChat(prompt);
      showToast(`已启动 · ${title}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "发送失败");
    }
  };

  const handleAttachWorkflow = async (label: string, description: string, prompt: string) => {
    try {
      await attachWorkflowPromptToComposer(label, description, prompt);
      showToast(`已附入 · ${label}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "附入失败");
    }
  };

  const handleOpenUrl = (url: string) => {
    void openExternalUrl(url).catch(() => showToast("无法打开外链"));
  };

  const handleOpenSourceNote = async (relPath: string) => {
    const ok = await openObsidianNoteInPane(relPath);
    if (!ok) showToast("请在侧栏视图中打开笔记");
  };

  return (
    <div
      data-theme={theme}
      data-scene={sceneTheme}
      className="min-h-dvh flex flex-col text-[var(--pg-ink)]"
    >
      {/* 顶部悬浮奶霜玻璃药丸导航：全图标化主导航 + 右侧纯圆功能钮 */}
      <header className="gh-topbar-wrap">
        <div className="gh-topbar-pill">
          <nav aria-label="主视图" className="flex items-center gap-1">
            <button
              type="button"
              data-active={mainView === "parking"}
              data-tip={isPost ? "邮局" : "车场"}
              aria-label={isPost ? "邮局" : "车场"}
              aria-current={mainView === "parking" ? "page" : undefined}
              onClick={() => {
                setMainView("parking");
                setSearchQuery("");
              }}
              className="gh-nav-icon-btn"
            >
              {isPost ? (
                <Mail className="w-4 h-4 shrink-0" aria-hidden="true" />
              ) : (
                <CarFront className="w-4 h-4 shrink-0" aria-hidden="true" />
              )}
              {overview && overview.open_parking > 0 && (
                <span className="gh-nav-count font-tabular">{overview.open_parking}</span>
              )}
            </button>
            <button
              type="button"
              data-active={mainView === "workbench"}
              data-tip="工坊"
              aria-label="工坊"
              aria-current={mainView === "workbench" ? "page" : undefined}
              onClick={() => {
                setMainView("workbench");
                setSearchQuery("");
                setToolsExpanded(false);
              }}
              className="gh-nav-icon-btn"
            >
              <SlidersHorizontal className="w-4 h-4 shrink-0" aria-hidden="true" />
            </button>
            <button
              type="button"
              data-active={mainView === "knowledge"}
              data-tip="知识库"
              aria-label="知识库"
              aria-current={mainView === "knowledge" ? "page" : undefined}
              onClick={() => {
                setMainView("knowledge");
                setSearchQuery("");
                setToolsExpanded(false);
              }}
              className="gh-nav-icon-btn"
            >
              <Library className="w-4 h-4 shrink-0" aria-hidden="true" />
              {knowledgeTotal !== null && (
                <span className="gh-nav-count font-tabular">{knowledgeTotal}</span>
              )}
            </button>
          </nav>

          {/* 右侧极简 2 钮（收起/展开折叠菜单 + 居中主加号），窄侧栏零拥挤 */}
          <div ref={toolsWrapRef} className="gh-topbar-actions">
            <span aria-hidden="true" className="gh-topbar-divider hidden sm:inline-block" />
            <button
              type="button"
              onClick={() => setToolsExpanded((v) => !v)}
              aria-expanded={toolsExpanded}
              data-active={toolsExpanded}
              data-tip={toolsExpanded ? "收起" : "更多"}
              aria-label={toolsExpanded ? "收起工具" : "展开工具"}
              className="gh-circle-btn"
            >
              {toolsExpanded ? (
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <Ellipsis className="w-4 h-4" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setToolsExpanded(false);
                setActiveItem(null);
                setCreateOpen(true);
              }}
              data-tip={isPost ? "新信入格" : "新增"}
              aria-label={isPost ? "新信入格" : "新增"}
              className="gh-circle-btn gh-circle-btn-add"
            >
              <Plus className="w-4 h-4" strokeWidth={2.25} aria-hidden="true" />
            </button>

            {toolsExpanded && (
              <div role="toolbar" aria-label="快捷工具" className="gh-tools-popover">
                <button
                  type="button"
                  data-tip={isPost ? "切换车场" : "切换邮局"}
                  aria-label={isPost ? "切换为车场主题" : "切换为邮局主题"}
                  onClick={() => {
                    setToolsExpanded(false);
                    const nextScene: SceneTheme = sceneTheme === "garage" ? "postoffice" : "garage";
                    sceneTouchedRef.current = true;
                    void vaultApi.setPrefs({ scene_theme: nextScene }).catch(() => {
                      // 独立静默容错：前端状态与 localStorage 已生效
                    });
                    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
                    const doc = document as Document & { startViewTransition?: (cb: () => void) => void };
                    if (!reduce && typeof doc.startViewTransition === "function") {
                      doc.startViewTransition(() => {
                        flushSync(() => setSceneTheme(nextScene));
                      });
                    } else {
                      setSceneTheme(nextScene);
                    }
                  }}
                  className="gh-circle-btn"
                >
                  {isPost ? (
                    <CarFront className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void handleSync();
                    setToolsExpanded(false);
                  }}
                  disabled={syncing || health?.obsidian_connected === false}
                  data-tip="同步"
                  aria-label="同步"
                  className="gh-circle-btn"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${syncing ? "animate-spin" : ""}`}
                    aria-hidden="true"
                  />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const nextTheme: "light" | "dark" = theme === "light" ? "dark" : "light";
                    themeTouchedRef.current = true;
                    setTheme(nextTheme);
                    try {
                      window.localStorage.setItem(COLOR_STORAGE_KEY, nextTheme);
                    } catch {
                      // 忽略受限宿主存储异常
                    }
                    void vaultApi.setPrefs({ color_theme: nextTheme }).catch(() => {
                      // 忽略独立预览后端无 /api/prefs 时的容错
                    });
                    setToolsExpanded(false);
                  }}
                  data-tip={theme === "light" ? "夜间" : "昼间"}
                  aria-label="切换昼夜"
                  className="gh-circle-btn"
                >
                  {theme === "light" ? (
                    <Moon className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <Sun className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 min-w-0">
        {mainView === "parking" ? (
          mcpAppMode && !health && !error && !initialStoredSceneRef.current && !sceneTouchedRef.current ? (
            <div className="min-h-[320px]" aria-busy="true" />
          ) : isPost ? (
            <PostOfficeStage
              items={items}
              theme={theme}
              loading={loading}
              error={error}
              mutatingIds={mutatingIds}
              canMessage={mcpCaps.canMessage}
              canAttachContext={mcpCaps.canAttachContext}
              dispatchJob={dispatchJob}
              recentlyParkedIds={recentlyParkedIds}
              gateOpen={gateOpen}
              onOpenDetail={(item) => setActiveItem(item)}
              onCompleteItem={handleComplete}
              onReopenItem={handleReopen}
              onDispatchItem={handleDispatch}
              onAttachItem={handleAttach}
              onManualAdd={() => setCreateOpen(true)}
              onManagerSubmit={handleManagerSubmit}
              onForceDirectInsert={handleForceDirectInsert}
              onResumePolling={handleResumePolling}
              onDismissJob={handleDismissJob}
              onRetry={refetch}
            />
          ) : (
            <ParkingGarage
              items={items}
              theme={theme}
              loading={loading}
              error={error}
              mutatingIds={mutatingIds}
              canMessage={mcpCaps.canMessage}
              canAttachContext={mcpCaps.canAttachContext}
              dispatchJob={dispatchJob}
              recentlyParkedIds={recentlyParkedIds}
              gateOpen={gateOpen}
              onOpenDetail={(item) => setActiveItem(item)}
              onCompleteItem={handleComplete}
              onReopenItem={handleReopen}
              onDispatchItem={handleDispatch}
              onAttachItem={handleAttach}
              onManualAdd={() => setCreateOpen(true)}
              onManagerSubmit={handleManagerSubmit}
              onForceDirectInsert={handleForceDirectInsert}
              onResumePolling={handleResumePolling}
              onDismissJob={handleDismissJob}
              onRetry={refetch}
            />
          )
        ) : mainView === "workbench" ? (
          <WorkbenchDeck
            canMessage={mcpCaps.canMessage}
            canAttachContext={mcpCaps.canAttachContext}
            onLaunchPrompt={handleLaunchWorkflow}
            onAttachPrompt={handleAttachWorkflow}
            onNotify={showToast}
          />
        ) : (
          <div className="vp-knowledge-shell">
            {/* 知识库二级全图标分段切换：工具 / 避雷 / 踩坑 */}
            <div className="max-w-[1040px] mx-auto px-4 sm:px-6 pb-1 flex items-center gap-1.5">
              {KNOWLEDGE_TABS.map(({ id, label, Icon }) => {
                const active = knowledgeKind === id;
                const cnt = overview ? overview.by_kind[id] : null;
                return (
                  <button
                    key={id}
                    type="button"
                    data-active={active}
                    data-tip={label}
                    aria-label={label}
                    aria-pressed={active}
                    onClick={() => {
                      setKnowledgeKind(id);
                      setSearchQuery("");
                    }}
                    className="vp-subnav-icon-btn"
                  >
                    <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                    {cnt !== null && <span className="font-tabular text-[11.5px] opacity-80">{cnt}</span>}
                  </button>
                );
              })}
            </div>

            <KnowledgeDeck
              kind={knowledgeKind}
              items={items}
              query={searchQuery}
              loading={loading}
              error={error}
              health={health}
              canAttachContext={mcpCaps.canAttachContext}
              onQueryChange={setSearchQuery}
              onOpenDetail={(item) => setActiveItem(item)}
              onAttachItem={handleAttach}
              onManualAdd={() => setCreateOpen(true)}
              onNotify={showToast}
              onOpenUrl={mcpAppMode ? handleOpenUrl : undefined}
              onRetry={refetch}
            />
          </div>
        )}
      </main>

      <DetailSheet
        item={activeItem}
        busy={activeItem ? mutatingIds.has(activeItem.id) : false}
        isMcpApp={mcpAppMode}
        canMessage={mcpCaps.canMessage}
        canAttachContext={mcpCaps.canAttachContext}
        sceneTheme={sceneTheme}
        onClose={() => setActiveItem(null)}
        onSave={handleSaveDetail}
        onDelete={handleDeleteDetail}
        onSendToChat={handleDispatch}
        onAttachToComposer={handleAttach}
        onOpenUrl={mcpAppMode ? handleOpenUrl : undefined}
        onOpenSourceNote={mcpAppMode ? handleOpenSourceNote : undefined}
      />

      <ParkVehicleDialog
        open={createOpen}
        defaultKind={activeKind}
        sceneTheme={sceneTheme}
        onClose={() => setCreateOpen(false)}
        onSubmit={handleCreate}
      />

      {toast && (
        <div role="status" aria-live="polite" className="pg-toast">
          <span>{toast.text}</span>
          {toast.action && (
            <button
              type="button"
              onClick={() => {
                const act = toast.action;
                clearTimer(toastTimerRef.current);
                setToast(null);
                act?.onClick();
              }}
              className="pg-toast-undo"
            >
              {toast.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
