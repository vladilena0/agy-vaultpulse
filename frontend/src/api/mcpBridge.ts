import {
  App,
  McpUiOpenLinkResultSchema,
  applyDocumentTheme,
  applyHostStyleVariables,
  type McpUiHostContext,
  type McpUiMessageRequest,
} from "@modelcontextprotocol/ext-apps/app-with-deps";
import { KIND_META, STATUS_META, type ItemKind, type SchemaValidator, type VaultItem } from "./schema";

export interface McpCapabilitiesState {
  connected: boolean;
  canMessage: boolean;
  canAttachContext: boolean;
  canOpenLinks: boolean;
}

export interface McpToolInitState {
  initialKind?: "all" | ItemKind;
  initialQuery?: string;
  vaultDir?: string;
  sceneTheme?: "garage" | "postoffice";
  colorTheme?: "" | "light" | "dark";
  revision: number;
}

export interface McpBridgeSnapshot {
  isMcpApp: boolean;
  theme: "light" | "dark" | null;
  caps: McpCapabilitiesState;
  toolInit: McpToolInitState;
}

const VALID_INIT_KINDS = new Set(["all", "parking", "resource", "blacklist", "pitfall"]);

export function isMcpAppMode(): boolean {
  try {
    return typeof window !== "undefined" && window.parent !== window;
  } catch {
    return true;
  }
}

let appInstance: App | null = null;
let connectPromise: Promise<App> | null = null;

const state: McpBridgeSnapshot = {
  isMcpApp: isMcpAppMode(),
  theme: null,
  caps: {
    connected: false,
    canMessage: false,
    canAttachContext: false,
    canOpenLinks: false,
  },
  toolInit: {
    revision: 0,
  },
};

type Listener = (snapshot: McpBridgeSnapshot) => void;
const listeners = new Set<Listener>();

function emit(): void {
  const snap: McpBridgeSnapshot = {
    isMcpApp: state.isMcpApp,
    theme: state.theme,
    caps: { ...state.caps },
    toolInit: { ...state.toolInit },
  };
  for (const fn of listeners) fn(snap);
}

function applyContext(ctx?: McpUiHostContext): void {
  if (!ctx) return;
  if (ctx.theme === "light" || ctx.theme === "dark") {
    state.theme = ctx.theme;
    applyDocumentTheme(ctx.theme);
  }
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
  emit();
}

function consumeToolPayload(raw: unknown): void {
  if (!raw || typeof raw !== "object") return;
  const rec = raw as Record<string, unknown>;
  let changed = false;

  const maybeKind = typeof rec.initialKind === "string" ? rec.initialKind : typeof rec.kind === "string" ? rec.kind : undefined;
  if (maybeKind && VALID_INIT_KINDS.has(maybeKind)) {
    state.toolInit.initialKind = maybeKind as "all" | ItemKind;
    changed = true;
  }

  const maybeQuery =
    typeof rec.initialQuery === "string"
      ? rec.initialQuery
      : typeof rec.q === "string"
        ? rec.q
        : undefined;
  if (maybeQuery !== undefined) {
    state.toolInit.initialQuery = maybeQuery;
    changed = true;
  }

  if (typeof rec.vaultDir === "string" && rec.vaultDir.trim()) {
    state.toolInit.vaultDir = rec.vaultDir.trim();
    changed = true;
  }

  if (rec.scene_theme === "garage" || rec.scene_theme === "postoffice") {
    state.toolInit.sceneTheme = rec.scene_theme;
    changed = true;
  }

  if (rec.color_theme === "" || rec.color_theme === "light" || rec.color_theme === "dark") {
    state.toolInit.colorTheme = rec.color_theme;
    changed = true;
  }

  if (changed) {
    state.toolInit.revision += 1;
    emit();
  }
}

/** 单例连接 MCP App Host：所有 on* 监听器严格在 connect() 前注册，防止漏掉首帧通知 */
export function ensureMcpConnected(): Promise<App> {
  if (!isMcpAppMode()) {
    return Promise.reject(new Error("当前并非 MCP App 宿主环境"));
  }
  if (connectPromise) return connectPromise;

  const app = new App({ name: "VaultPulse", version: "0.1.0" }, {});
  appInstance = app;

  app.ontoolinput = ({ arguments: args }) => {
    consumeToolPayload(args);
  };

  app.ontoolresult = (result) => {
    consumeToolPayload(result.structuredContent);
  };

  app.onhostcontextchanged = (ctx) => {
    applyContext(ctx);
  };

  connectPromise = app
    .connect()
    .then(() => {
      const hostCaps = app.getHostCapabilities();
      state.caps = {
        connected: true,
        canMessage: Boolean(hostCaps?.message),
        canAttachContext: Boolean(hostCaps?.updateModelContext),
        canOpenLinks: Boolean(hostCaps?.openLinks),
      };
      applyContext(app.getHostContext());
      emit();
      return app;
    })
    .catch((err) => {
      connectPromise = null;
      appInstance = null;
      throw err;
    });

  return connectPromise;
}

export function subscribeMcpBridge(listener: Listener): () => void {
  listeners.add(listener);
  listener({
    isMcpApp: state.isMcpApp,
    theme: state.theme,
    caps: { ...state.caps },
    toolInit: { ...state.toolInit },
  });
  if (state.isMcpApp) {
    void ensureMcpConnected().catch(() => {
      // 握手错误会由后续数据请求向界面反馈
    });
  }
  return () => {
    listeners.delete(listener);
  };
}

function stripUndefined(obj?: Record<string, unknown>): Record<string, unknown> {
  if (!obj) return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}

function extractTextFromContent(content: unknown): string {
  if (!Array.isArray(content)) return "";
  return content
    .filter(
      (b): b is { type: string; text: string } =>
        Boolean(b && typeof b === "object" && (b as { type?: unknown }).type === "text" && typeof (b as { text?: unknown }).text === "string"),
    )
    .map((b) => b.text)
    .join("\n")
    .trim();
}

export async function callMcpTool<T>(
  name: string,
  args: Record<string, unknown> | undefined,
  schema: SchemaValidator<T> | null,
  signal?: AbortSignal,
): Promise<T> {
  const app = await ensureMcpConnected();
  const res = await app.callServerTool(
    { name, arguments: stripUndefined(args) },
    signal ? { signal } : undefined,
  );
  if (res.isError) {
    const msg = extractTextFromContent(res.content) || `工具调用失败: ${name}`;
    const err = new Error(msg) as Error & { status?: number };
    err.status = msg.includes("503") ? 503 : 500;
    throw err;
  }
  if (!schema) {
    return undefined as T;
  }
  let raw: unknown = res.structuredContent;
  if (raw === undefined) {
    const text = extractTextFromContent(res.content);
    raw = text ? JSON.parse(text) : {};
  }
  return schema.parse(raw);
}

function formatItemContext(item: VaultItem): string {
  const lines = [
    `[${item.code}] ${item.title}`,
    `- 分类：${KIND_META[item.kind].label} / ${item.category}`,
    `- 状态：${STATUS_META[item.status].label} · 优先级：${item.priority}`,
  ];
  if (item.summary) lines.push(`- 摘要：${item.summary}`);
  if (item.url) lines.push(`- 链接：${item.url}`);
  if (item.source_note) lines.push(`- Obsidian 来源：${item.source_note}`);
  return lines.join("\n");
}

export async function attachItemsToComposer(items: VaultItem[]): Promise<void> {
  const app = appInstance ?? (await ensureMcpConnected());
  if (!app.getHostCapabilities()?.updateModelContext || items.length === 0) {
    throw new Error("当前视图不支持附加到对话输入框");
  }
  const groupLabel =
    items.length > 1 ? `VaultPulse (${items.length} 条资产)` : undefined;
  const content = items.map((item) => ({
    type: "text" as const,
    text: formatItemContext(item),
    _meta: {
      "com.google.antigravity/ui": {
        label: `VaultPulse · ${item.code}`,
        description: item.title,
        ...(groupLabel ? { group: { label: groupLabel } } : {}),
      },
    },
  }));
  await app.updateModelContext({ content });
}

export async function sendItemToChat(item: VaultItem): Promise<void> {
  const app = appInstance ?? (await ensureMcpConnected());
  if (!app.getHostCapabilities()?.message) {
    throw new Error("当前视图未绑定对话");
  }
  const prompt = [
    `请帮我推进这条任务，直接给出方案或开始执行：`,
    "",
    formatItemContext(item),
  ].join("\n");
  const result = await app.sendMessage({
    role: "user",
    content: [{ type: "text", text: prompt }],
  });
  if (result.isError) {
    throw new Error("宿主拒绝发送该消息");
  }
}

/** 将单个 Skill 或标准工作流指令直接发送到当前对话（解决换新对话不知如何触发） */
export async function sendWorkflowPromptToChat(prompt: string): Promise<void> {
  const app = appInstance ?? (await ensureMcpConnected());
  if (!app.getHostCapabilities()?.message) {
    throw new Error("当前视图未绑定对话");
  }
  const result = await app.sendMessage({
    role: "user",
    content: [{ type: "text", text: prompt }],
  });
  if (result.isError) {
    throw new Error("宿主拒绝发送该指令");
  }
}

/** 将单个 Skill 或工作流卡附入当前对话输入框，方便用户补充具体需求后再发送 */
export async function attachWorkflowPromptToComposer(
  label: string,
  description: string,
  prompt: string,
): Promise<void> {
  const app = appInstance ?? (await ensureMcpConnected());
  if (!app.getHostCapabilities()?.updateModelContext) {
    throw new Error("当前视图不支持附加到对话输入框");
  }
  await app.updateModelContext({
    content: [
      {
        type: "text" as const,
        text: prompt,
        _meta: {
          "com.google.antigravity/ui": {
            label,
            description,
          },
        },
      },
    ],
  });
}

export interface ManagerDispatchResult {
  mode: "side-thread" | "unavailable";
  conversationId?: string;
}

/** 呼叫 Antigravity 后台支线对话充当「车场管理员」：不打断当前主线，把用户大白话整理成规范车位并写回 Obsidian */
export async function dispatchToGarageManager(rawNote: string): Promise<ManagerDispatchResult> {
  if (!isMcpAppMode()) return { mode: "unavailable" };
  const app = appInstance ?? (await ensureMcpConnected());
  if (!app.getHostCapabilities()?.message) {
    return { mode: "unavailable" };
  }
  const vaultDir = state.toolInit.vaultDir?.trim() || "";
  if (!vaultDir) {
    // 纯 SQLite 独立模式：未挂载 Obsidian 目录时退回本地直接入库，不强依赖外部笔记路径
    return { mode: "unavailable" };
  }
  const prompt = [
    "你是 VaultPulse 后台管理员（支线整理任务，无需闲聊，完成后简短汇报 1 句即可）。",
    `请定位 ${vaultDir} 下的停车位待办 Markdown 文件，把下面这条用户口语需求提炼为 1 条精炼、可执行的任务，按文件现有编号递增追加到待推进列表末尾：`,
    "- 格式严格保持：`- [ ] **#NN** <12~24字清晰标题>（<一句精炼范围与分工关键词，如 前端/后端/学习/急修>）`",
    "- 同步更新 frontmatter 的 `updated` 为今日日期，不要改写其他已有条目。",
    "",
    `用户口语需求：${rawNote.trim()}`,
  ].join("\n");

  const params = {
    role: "user" as const,
    content: [{ type: "text" as const, text: prompt }],
    _meta: {
      "com.google.antigravity/message": {
        target: "new",
      },
    },
  } as McpUiMessageRequest["params"];

  const result = await app.sendMessage(params);
  if (result.isError) {
    return { mode: "unavailable" };
  }
  const meta = result._meta as
    | { "com.google.antigravity/message"?: { conversationId?: string } }
    | undefined;
  return {
    mode: "side-thread",
    conversationId: meta?.["com.google.antigravity/message"]?.conversationId,
  };
}

export async function openExternalUrl(url: string): Promise<void> {
  if (!isMcpAppMode()) {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  const app = appInstance ?? (await ensureMcpConnected());
  const { isError } = await app.openLink({ url });
  if (isError) {
    throw new Error("宿主未允许打开该外部链接");
  }
}

function buildFileUri(vaultDir: string, relPath: string): string {
  const joined = `${vaultDir.replace(/\/+$/, "")}/${relPath.replace(/^\/+/, "")}`;
  const encoded = joined
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
  return `file://${encoded.startsWith("/") ? encoded : `/${encoded}`}`;
}

export async function openObsidianNoteInPane(relPath: string): Promise<boolean> {
  if (!isMcpAppMode()) return false;
  const app = appInstance ?? (await ensureMcpConnected());
  const vaultDir = state.toolInit.vaultDir?.trim() || "";
  if (!vaultDir) return false;
  const uri = buildFileUri(vaultDir, relPath);
  try {
    const reqFn = (
      app as unknown as {
        request?: (
          req: { method: string; params: Record<string, unknown> },
          schema: typeof McpUiOpenLinkResultSchema,
        ) => Promise<{ isError?: boolean }>;
      }
    ).request;
    if (typeof reqFn !== "function") return false;
    const res = await reqFn.call(
      app,
      {
        method: "com.google.antigravity/toggle-aux-pane",
        params: { tabType: "fileView", uri },
      },
      McpUiOpenLinkResultSchema,
    );
    return !res.isError;
  } catch {
    return false;
  }
}
