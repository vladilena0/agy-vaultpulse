import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  HelpCircle,
  Loader2,
  Paperclip,
  Play,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { vaultApi } from "../api/client";
import type { WorkbenchKit, WorkbenchSkill, WorkbenchState, WorkflowRecipe } from "../api/schema";

interface WorkbenchDeckProps {
  canMessage: boolean;
  canAttachContext: boolean;
  onLaunchPrompt: (prompt: string, title: string) => Promise<void>;
  onAttachPrompt: (label: string, description: string, prompt: string) => Promise<void>;
  onNotify: (msg: string) => void;
}

const FALLBACK_RECIPES: WorkflowRecipe[] = [
  {
    id: "wf-tdd",
    domain: "backend",
    title: "测试驱动实现",
    summary: "先写失败用例（红-绿-重构），再最小化实现功能或修 Bug",
    tag: "工程",
    prompt:
      "Please follow a strict Test-Driven Development (red-green-refactor) loop for the upcoming task: write a failing test first, implement the minimal fix/feature, and verify all tests pass. Ask me what feature or bug we are tackling first:",
  },
  {
    id: "wf-debug",
    domain: "core",
    title: "根因排障",
    summary: "先定位真实根因与复现路径，再给出最小安全修复与回归护栏",
    tag: "排障",
    prompt:
      "Help me perform systematic root-cause debugging for the upcoming issue: reproduce first, isolate the exact root cause before editing, apply the minimal fix, and state how we verify it. Ask me for the failing test, error log, or unexpected behavior:",
  },
  {
    id: "wf-review",
    domain: "frontend",
    title: "代码质量审查",
    summary: "从正确性、边界条件、性能与安全四个维度审阅改动或 Diff",
    tag: "审查",
    prompt:
      "Conduct a concise multi-axis code review (correctness, edge cases, security, performance, maintainability) for the upcoming diff or module, categorizing real findings by severity. Ask me which files, commit, or diff to review:",
  },
];

const WORKBENCH_SETTINGS_SNIPPET = `{
  "workbench": {
    "protected_plugins": ["vaultpulse"],
    "modes": [
      { "id": "minimal", "label": "极简", "summary": "仅保留核心底座", "kits": [], "plugins": [], "mcps": [] },
      { "id": "frontend", "label": "前端", "summary": "开启前端插件与实测 MCP", "kits": ["kit-frontend"], "plugins": [], "mcps": ["chrome-devtools"] }
    ],
    "recipes": [
      { "id": "wf-custom", "title": "我的工作流", "tag": "自定义", "domain": "frontend", "summary": "一键发车模板", "prompt": "请先读取指定 SKILL.md 并协助我完成：" }
    ]
  }
}`;

function buildSingleSkillPrompt(skill: WorkbenchSkill): string {
  return [
    `请先读取 ${skill.skill_path}，接下来严格只按「${skill.name}」这一项 Skill 的规范协助我（不要额外加载其他无关 Skill）。`,
    "请先简短确认已就绪，然后等我输入具体任务。",
  ].join("\n");
}

function buildSkillsJsonSnippet(kit: WorkbenchKit): string {
  const pathStr = kit.id === "core" ? "~/.gemini/config/skills" : `~/.gemini/config/plugins/${kit.id}/skills`;
  return JSON.stringify(
    {
      entries: [
        {
          path: pathStr,
          include_only: kit.skills.slice(0, 3).map((s) => s.id),
        },
      ],
    },
    null,
    2,
  );
}

/**
 * VaultPulse · 动态工坊控制面板
 * - 自动发现当前用户本机全局 Skill、技能插件包、普通插件与 MCP 服务
 * - 支持通过 ${PLUGIN_DATA}/settings.json 自由定制工程模式与一键工作流发车卡
 */
export function WorkbenchDeck({
  canMessage,
  canAttachContext,
  onLaunchPrompt,
  onAttachPrompt,
  onNotify,
}: WorkbenchDeckProps) {
  const [state, setState] = useState<WorkbenchState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [activeKitId, setActiveKitId] = useState<string>("core");
  const [skillQuery, setSkillQuery] = useState("");
  const [switchesOpen, setSwitchesOpen] = useState(false);
  const [extraOpen, setExtraOpen] = useState(false);
  const [extraQuery, setExtraQuery] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const guideDialogRef = useRef<HTMLDialogElement | null>(null);

  const loadState = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const st = await vaultApi.workbenchState();
      setState(st);
      if (st.kits.length > 0) {
        setActiveKitId((prev) => (st.kits.some((k) => k.id === prev) ? prev : st.kits[0].id));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "无法读取工程模式配置");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  useEffect(() => {
    const dlg = guideDialogRef.current;
    if (!dlg) return;
    if (guideOpen && !dlg.open) dlg.showModal();
    else if (!guideOpen && dlg.open) dlg.close();
  }, [guideOpen]);

  const handleApplyMode = async (modeId: string) => {
    if (busyKey) return;
    setBusyKey(`mode:${modeId}`);
    try {
      const next = await vaultApi.applyMode(modeId);
      setState(next);
      onNotify(next.message || "已切换工程模式（新开对话生效）");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "切换失败");
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleUnit = async (id: string, kind: "kit" | "plugin" | "mcp", enabled: boolean) => {
    if (busyKey) return;
    setBusyKey(`unit:${kind}:${id}`);
    try {
      const next = await vaultApi.toggleUnit(id, kind, enabled);
      setState(next);
      onNotify(next.message || `${enabled ? "已开启" : "已休眠"} ${id}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "操作失败");
    } finally {
      setBusyKey(null);
    }
  };

  const currentKit = useMemo(
    () => state?.kits.find((k) => k.id === activeKitId) ?? state?.kits[0] ?? null,
    [state, activeKitId],
  );

  const activeModeObj = useMemo(
    () => state?.modes.find((m) => m.id === state.active_mode) ?? null,
    [state],
  );

  const recipes = state?.recipes && state.recipes.length > 0 ? state.recipes : FALLBACK_RECIPES;

  const copyText = async (text: string, key: string, toastMsg: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(key);
      onNotify(toastMsg);
      window.setTimeout(() => setCopiedId((c) => (c === key ? null : c)), 1800);
    } catch {
      onNotify("剪贴板不可用，请手动复制");
    }
  };

  return (
    <div className="wb-shell">
      {/* 1. 工程模式切换条 */}
      <section aria-label="工程模式" className="wb-card">
        <div className="wb-card-head">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="wb-section-title">工程模式</h2>
            <span className="wb-status-pill" data-custom={state?.active_mode === "custom" || Boolean(error)}>
              {error
                ? "待重载插件"
                : state
                  ? activeModeObj
                    ? `${activeModeObj.label} · 新对话生效`
                    : "自定义 · 新对话生效"
                  : "读取中…"}
            </span>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setGuideOpen(true)}
              aria-label="工坊使用说明"
              className="pg-icon-btn w-7 h-7"
            >
              <HelpCircle className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void loadState()}
              disabled={loading}
              aria-label="刷新配置"
              className="pg-icon-btn w-7 h-7"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
          </div>
        </div>

        {error ? (
          <div role="alert" className="flex items-center justify-between gap-2 text-[12px] text-[var(--pg-danger)] bg-[var(--pg-danger-soft)] px-3 py-2 rounded-[9px]">
            <span className="truncate">{error}</span>
            <button type="button" onClick={() => void loadState()} className="wb-mini-btn shrink-0">
              重试
            </button>
          </div>
        ) : (
          <>
            <div className="wb-mode-row">
              {(state?.modes ?? []).map((mode) => {
                const active = state?.active_mode === mode.id;
                const busy = busyKey === `mode:${mode.id}`;
                return (
                  <button
                    key={mode.id}
                    type="button"
                    disabled={Boolean(busyKey)}
                    data-active={active}
                    onClick={() => void handleApplyMode(mode.id)}
                    className="wb-mode-btn"
                  >
                    {busy && <Loader2 className="w-3 h-3 animate-spin shrink-0" />}
                    <span>{mode.label}</span>
                  </button>
                );
              })}
            </div>

            {activeModeObj && <p className="wb-mode-desc">{activeModeObj.summary}</p>}
          </>
        )}
      </section>

      {/* 2. 工作流 */}
      <section aria-label="工作流" className="wb-card">
        <div className="wb-card-head">
          <h2 className="wb-section-title">工作流</h2>
          <span className="wb-hint-chip">新对话一键启动</span>
        </div>

        <div className="wb-recipe-grid">
          {recipes.map((rec) => (
            <div key={rec.id} className="wb-recipe-item">
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-1.5">
                  <span className="wb-domain-badge" data-domain={rec.domain}>
                    {rec.tag}
                  </span>
                  <h3 className="text-[13.5px] font-semibold text-[var(--pg-ink)] truncate m-0">
                    {rec.title}
                  </h3>
                </div>
                <p className="text-[12px] leading-[1.45] text-[var(--pg-muted)] m-0">
                  {rec.summary}
                </p>
              </div>

              <div className="flex items-center justify-end gap-1.5 pt-1">
                {canAttachContext && (
                  <button
                    type="button"
                    onClick={() => void onAttachPrompt(`工作流 · ${rec.title}`, rec.summary, rec.prompt)}
                    aria-label={`附入 ${rec.title}`}
                    className="pg-icon-btn pg-icon-btn-framed w-7 h-7"
                  >
                    <Paperclip className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  disabled={!canMessage}
                  onClick={() => void onLaunchPrompt(rec.prompt, rec.title)}
                  aria-label={`启动 ${rec.title}`}
                  className="wb-mini-btn wb-mini-btn-primary wb-icon-launch"
                >
                  <Play className="w-3.5 h-3.5 translate-x-[0.5px]" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* 3. 按套件/目录单挑单个 Skill */}
      <section aria-label="Skill" className="wb-card">
        <div className="wb-card-head">
          <h2 className="wb-section-title">Skill</h2>
          {currentKit && currentKit.id !== "extra-skills" && currentKit.skills.length > 0 && (
            <button
              type="button"
              onClick={() =>
                void copyText(buildSkillsJsonSnippet(currentKit), currentKit.id, "已复制 .agents/skills.json 片段")
              }
              className="wb-copy-btn"
              title="复制当前分类的项目级 .agents/skills.json 配置片段"
            >
              {copiedId === currentKit.id ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              <span>.agents/skills.json</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {(state?.kits ?? []).map((kit) => {
            const active = currentKit?.id === kit.id;
            return (
              <button
                key={kit.id}
                type="button"
                data-active={active}
                onClick={() => {
                  setActiveKitId(kit.id);
                  setSkillQuery("");
                }}
                className="pg-chip shrink-0 gap-1.5"
              >
                <span aria-hidden="true" className="wb-dot" data-on={kit.enabled ? "true" : "false"} />
                <span>{kit.label}</span>
                <span className="font-tabular opacity-70">{kit.skills.length}</span>
              </button>
            );
          })}
        </div>

        {(currentKit?.skills.length ?? 0) > 10 && (
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[var(--pg-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={skillQuery}
              onChange={(e) => setSkillQuery(e.target.value)}
              placeholder={`筛选 ${currentKit?.skills.length ?? 0} 个 Skill…`}
              aria-label="筛选 Skill"
              className="pg-input pl-8 py-1 text-[12px]"
            />
          </div>
        )}

        <div className="wb-skill-list">
          {loading && !state ? (
            Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="wb-skill-row">
                <div className="h-3.5 w-1/3 pg-skeleton" />
                <div className="h-3 w-1/2 pg-skeleton" />
              </div>
            ))
          ) : (() => {
            const q = skillQuery.trim().toLowerCase();
            const filtered = (currentKit?.skills ?? []).filter(
              (sk) => !q || sk.name.toLowerCase().includes(q) || sk.summary.toLowerCase().includes(q),
            );
            if (filtered.length === 0) {
              return (
                <div className="text-[12.5px] text-[var(--pg-muted)] py-4 text-center">
                  {q ? "没有匹配的 Skill" : "当前目录暂无 Skill（将 SKILL.md 放入 ~/.gemini/config/skills/ 即可自动识别）"}
                </div>
              );
            }
            return filtered.map((sk) => {
              const prompt = buildSingleSkillPrompt(sk);
              return (
                <div key={sk.id} className="wb-skill-row">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="font-tabular text-[12.5px] font-semibold text-[var(--pg-ink)] truncate">
                        {sk.name}
                      </span>
                    </div>
                    <p className="text-[11.5px] text-[var(--pg-muted)] truncate m-0 mt-0.5">
                      {sk.summary}
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {canAttachContext && (
                      <button
                        type="button"
                        onClick={() => void onAttachPrompt(`Skill · ${sk.name}`, sk.summary, prompt)}
                        aria-label={`附入 ${sk.name}`}
                        className="pg-icon-btn pg-icon-btn-framed w-7 h-7"
                      >
                        <Paperclip className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={!canMessage}
                      onClick={() => void onLaunchPrompt(prompt, sk.name)}
                      aria-label={`启动 ${sk.name}`}
                      className="wb-mini-btn wb-mini-btn-primary wb-icon-launch"
                    >
                      <Play className="w-3.5 h-3.5 translate-x-[0.5px]" />
                    </button>
                  </div>
                </div>
              );
            });
          })()}
        </div>
      </section>

      {/* 4. 技能包与插件 / MCP 精准开关 */}
      <section aria-label="技能包与插件开关" className="wb-card">
        <button
          type="button"
          onClick={() => setSwitchesOpen((v) => !v)}
          aria-expanded={switchesOpen}
          className="wb-card-head w-full bg-transparent border-0 p-0 cursor-pointer text-left"
        >
          <div className="flex items-center gap-2">
            <h2 className="wb-section-title">技能包与插件开关</h2>
            <span className="wb-hint-chip">按需启停省上下文</span>
          </div>
          {switchesOpen ? (
            <ChevronUp className="w-4 h-4 text-[var(--pg-muted)]" />
          ) : (
            <ChevronDown className="w-4 h-4 text-[var(--pg-muted)]" />
          )}
        </button>

        {switchesOpen && state && (
          <div className="space-y-3 pt-1">
            {state.kits.some((k) => !k.locked) && (
              <div className="space-y-1.5">
                <div className="wb-group-label">技能插件包（Skill Kits）</div>
                <div className="wb-toggle-grid">
                  {state.kits
                    .filter((k) => !k.locked)
                    .map((kit) => {
                      const busy = busyKey === `unit:kit:${kit.id}`;
                      return (
                        <button
                          key={kit.id}
                          type="button"
                          disabled={Boolean(busyKey)}
                          data-on={kit.enabled}
                          onClick={() => void handleToggleUnit(kit.id, "kit", !kit.enabled)}
                          className="wb-toggle-pill"
                        >
                          <span className="wb-dot" data-on={kit.enabled ? "true" : "false"} />
                          <span className="truncate font-medium">{kit.label}</span>
                          <span className="font-tabular text-[11px] opacity-65 ml-auto">
                            {busy ? "…" : kit.skills.length}
                          </span>
                        </button>
                      );
                    })}
                </div>
              </div>
            )}

            {(() => {
              const primaryUnits = state.units.filter((u) => u.domain !== "extra");
              const extraUnits = state.units.filter((u) => u.domain === "extra");
              const eq = extraQuery.trim().toLowerCase();
              const filteredExtra = extraUnits.filter(
                (u) => !eq || u.label.toLowerCase().includes(eq) || u.id.toLowerCase().includes(eq) || u.summary.toLowerCase().includes(eq),
              );
              const extraOnCount = extraUnits.filter((u) => u.enabled).length;
              return (
                <>
                  {primaryUnits.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="wb-group-label">插件与 MCP 服务</div>
                      <div className="wb-toggle-grid">
                        {primaryUnits.map((u) => {
                          const busy = busyKey === `unit:${u.kind}:${u.id}`;
                          return (
                            <button
                              key={`${u.kind}-${u.id}`}
                              type="button"
                              disabled={Boolean(busyKey)}
                              data-on={u.enabled}
                              title={u.summary}
                              onClick={() => void handleToggleUnit(u.id, u.kind, !u.enabled)}
                              className="wb-toggle-pill"
                            >
                              <span className="wb-dot" data-on={u.enabled ? "true" : "false"} />
                              <span className="truncate font-medium">{u.label}</span>
                              <span className="font-tabular text-[10px] opacity-60 ml-auto uppercase">
                                {busy ? "…" : u.kind === "mcp" ? "MCP" : ""}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {extraUnits.length > 0 && (
                    <div className="space-y-2 pt-1 border-t border-[var(--pg-border)]">
                      <button
                        type="button"
                        onClick={() => setExtraOpen((v) => !v)}
                        aria-expanded={extraOpen}
                        className="w-full flex items-center justify-between bg-transparent border-0 p-0 cursor-pointer text-left"
                      >
                        <div className="wb-group-label">
                          其他已装插件与 MCP（{extraUnits.length}
                          {extraOnCount > 0 ? ` · 已开 ${extraOnCount}` : ""}）
                        </div>
                        {extraOpen ? (
                          <ChevronUp className="w-3.5 h-3.5 text-[var(--pg-muted)]" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5 text-[var(--pg-muted)]" />
                        )}
                      </button>

                      {extraOpen && (
                        <div className="space-y-2">
                          <div className="relative">
                            <Search className="w-3.5 h-3.5 text-[var(--pg-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              type="search"
                              value={extraQuery}
                              onChange={(e) => setExtraQuery(e.target.value)}
                              placeholder={`筛选 ${extraUnits.length} 个插件 / MCP…`}
                              aria-label="筛选其他已装插件"
                              className="pg-input pl-8 py-1 text-[12px]"
                            />
                          </div>
                          <div className="wb-toggle-grid">
                            {filteredExtra.map((u) => {
                              const busy = busyKey === `unit:${u.kind}:${u.id}`;
                              return (
                                <button
                                  key={`${u.kind}-${u.id}`}
                                  type="button"
                                  disabled={Boolean(busyKey)}
                                  data-on={u.enabled}
                                  title={u.summary}
                                  onClick={() => void handleToggleUnit(u.id, u.kind, !u.enabled)}
                                  className="wb-toggle-pill"
                                >
                                  <span className="wb-dot" data-on={u.enabled ? "true" : "false"} />
                                  <span className="truncate font-medium">{u.label}</span>
                                  <span className="font-tabular text-[10px] opacity-60 ml-auto uppercase">
                                    {busy ? "…" : u.kind === "mcp" ? "MCP" : ""}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        )}
      </section>

      {/* 轻量工坊使用说明弹窗（平时零文字干扰，按需点击 ? 查阅） */}
      <dialog
        ref={guideDialogRef}
        className="pg-dialog"
        aria-label="工坊与分工使用说明"
        onClose={() => setGuideOpen(false)}
        onClick={(e) => {
          if (e.target === guideDialogRef.current) setGuideOpen(false);
        }}
      >
        <div className="p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="m-0 text-[15px] font-semibold text-[var(--pg-ink)]">工坊与角色分工说明</h3>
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
              <p className="m-0 font-semibold text-[var(--pg-ink)]">1. 四类任务分工（车场 & 邮局自动映射）</p>
              <p className="m-0 mt-1">
                新建任务时可自选或靠关键词自动识别为 <b>前端设计 / 后端基建 / 学习研读 / 紧急抢修</b> 四类，分别对应 4 款手绘车辆与 4 款火漆信封。
              </p>
            </div>
            <div>
              <p className="m-0 font-semibold text-[var(--pg-ink)]">2. 动态发现本机 Skill 与插件</p>
              <p className="m-0 mt-1">
                工坊自动扫描 <code className="font-tabular text-[11.5px]">{state?.config_dir || "~/.gemini/config"}</code> 下的全部全局 Skill、含 <code>skills/</code> 的插件包与 MCP，支持零冗余「单唤」或一键休眠（MCP 休眠配置自动安全归档至 <code>mcp_vault.json</code>）。
              </p>
            </div>
            <div>
              <div className="flex items-center justify-between gap-2">
                <p className="m-0 font-semibold text-[var(--pg-ink)]">3. 定制自己的工程模式与发车卡</p>
                <button
                  type="button"
                  onClick={() => void copyText(WORKBENCH_SETTINGS_SNIPPET, "wb-tpl", "已复制工坊配置模板")}
                  className="wb-copy-btn"
                >
                  {copiedId === "wb-tpl" ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  <span>复制模板</span>
                </button>
              </div>
              <p className="m-0 mt-1">
                编辑 <code className="font-tabular text-[11px] break-all">{state?.settings_path || "${PLUGIN_DATA}/settings.json"}</code> 即可自由增删工程模式预设与快捷工作流卡片。
              </p>
              <pre className="mt-2 p-2.5 rounded-[10px] bg-[var(--pg-surface-soft)] border border-[var(--pg-border)] text-[11px] leading-[1.45] overflow-x-auto font-tabular text-[var(--pg-ink)] m-0">
                {WORKBENCH_SETTINGS_SNIPPET}
              </pre>
            </div>
          </div>
        </div>
      </dialog>
    </div>
  );
}
