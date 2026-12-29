/**
 * VaultPulse 前后端共享数据契约（纯 TypeScript 零依赖运行时校验器）。
 * 消除与 `@modelcontextprotocol/ext-apps/app-with-deps` 内置 Zod 的双份运行时打包开销，
 * 同时保持完全一致的 `.parse()` / `.safeParse()` 校验契约与精确中文错误提示。
 */

export interface ValidationIssue {
  message: string;
}

export type SafeParseResult<T> =
  | { success: true; data: T }
  | { success: false; error: { issues: ValidationIssue[] } };

export interface SchemaValidator<T> {
  parse(raw: unknown): T;
  safeParse(raw: unknown): SafeParseResult<T>;
}

export class SchemaValidationError extends Error {
  public readonly issues: ValidationIssue[];
  constructor(message: string) {
    super(message);
    this.name = "SchemaValidationError";
    this.issues = [{ message }];
  }
}

function makeValidator<T>(fn: (raw: unknown) => T): SchemaValidator<T> {
  return {
    parse: fn,
    safeParse(raw: unknown): SafeParseResult<T> {
      try {
        return { success: true, data: fn(raw) };
      } catch (err) {
        const message = err instanceof Error ? err.message : "数据契约校验失败";
        return { success: false, error: { issues: [{ message }] } };
      }
    },
  };
}

function asRecord(raw: unknown, label: string): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new SchemaValidationError(`${label} 格式非法`);
  }
  return raw as Record<string, unknown>;
}

function asString(val: unknown, field: string, minLen = 0): string {
  if (typeof val !== "string") {
    throw new SchemaValidationError(`${field} 必须为字符串`);
  }
  if (val.length < minLen) {
    throw new SchemaValidationError(`${field} 不能为空`);
  }
  return val;
}

function asNonNegInt(val: unknown, field: string): number {
  if (typeof val !== "number" || !Number.isInteger(val) || val < 0) {
    throw new SchemaValidationError(`${field} 必须为非负整数`);
  }
  return val;
}

function asBool(val: unknown, field: string): boolean {
  if (typeof val !== "boolean") {
    throw new SchemaValidationError(`${field} 必须为布尔值`);
  }
  return val;
}

function asEnum<T extends string>(val: unknown, allowed: readonly T[], field: string): T {
  if (typeof val !== "string" || !(allowed as readonly string[]).includes(val)) {
    throw new SchemaValidationError(`${field} 取值非法`);
  }
  return val as T;
}

function asStringArray(val: unknown, field: string): string[] {
  if (!Array.isArray(val) || !val.every((x) => typeof x === "string")) {
    throw new SchemaValidationError(`${field} 必须为字符串数组`);
  }
  return val as string[];
}

function parseOptionalHttpUrl(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") {
    throw new SchemaValidationError("链接格式非法");
  }
  const s = raw.trim();
  if (!s) return null;
  if (!/^https?:\/\/\S+$/.test(s)) {
    throw new SchemaValidationError("链接须以 http:// 或 https:// 开头");
  }
  return s;
}

function parseStoredUrl(raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw !== "string") {
    throw new SchemaValidationError("url 必须为字符串或 null");
  }
  try {
    new URL(raw);
    return raw;
  } catch {
    throw new SchemaValidationError("url 格式非法");
  }
}

export const ITEM_KINDS = ["parking", "resource", "blacklist", "pitfall"] as const;
export const ITEM_STATUSES = ["open", "active", "done", "guarded"] as const;
export const ITEM_PRIORITIES = ["P0", "P1", "P2"] as const;
export const BATCH_ACTIONS = ["mark_done", "mark_open", "delete"] as const;
export const SIMULATE_MODES = ["none", "slow", "error", "empty"] as const;
export const SCENE_THEMES = ["garage", "postoffice"] as const;
export const COLOR_THEMES = ["", "light", "dark"] as const;

export type ItemKind = (typeof ITEM_KINDS)[number];
export type ItemStatus = (typeof ITEM_STATUSES)[number];
export type ItemPriority = (typeof ITEM_PRIORITIES)[number];
export type BatchAction = (typeof BATCH_ACTIONS)[number];
export type SimulateMode = (typeof SIMULATE_MODES)[number];
export type SceneThemePref = (typeof SCENE_THEMES)[number];
export type ColorThemePref = (typeof COLOR_THEMES)[number];

export interface VaultItem {
  id: string;
  code: string;
  kind: ItemKind;
  title: string;
  subtitle: string;
  status: ItemStatus;
  priority: ItemPriority;
  category: string;
  summary: string;
  url: string | null;
  source_note: string | null;
  updated_at: string;
}

export interface ItemListResponse {
  items: VaultItem[];
  total: number;
}

export interface OverviewResponse {
  total: number;
  by_kind: Record<ItemKind, number>;
  open_parking: number;
  guarded_pitfalls: number;
  last_synced_at: string;
}

export interface UiPrefsResponse {
  scene_theme: SceneThemePref;
  color_theme: ColorThemePref;
}

export interface HealthResponse {
  ok: boolean;
  db_path: string;
  total_items: number;
  obsidian_connected: boolean;
  vault_dir?: string;
  settings_path?: string;
  scene_theme?: SceneThemePref;
  color_theme?: ColorThemePref;
}

export interface SeedSyncResponse {
  imported: number;
  total: number;
  synced_at: string;
  revision: string;
  open_parking_ids: string[];
  skipped?: boolean;
}

export interface BatchResponse {
  affected: number;
}

export interface ItemCreateInput {
  kind: ItemKind;
  title: string;
  subtitle?: string;
  status?: ItemStatus;
  priority?: ItemPriority;
  category: string;
  summary?: string;
  url?: string;
}

export interface ItemCreateValidated {
  kind: ItemKind;
  title: string;
  subtitle: string;
  status: ItemStatus;
  priority: ItemPriority;
  category: string;
  summary: string;
  url: string | null;
}

export interface ItemPatchInput {
  title?: string;
  subtitle?: string;
  status?: ItemStatus;
  priority?: ItemPriority;
  category?: string;
  summary?: string;
  url?: string;
}

export interface ItemPatchValidated {
  title?: string;
  subtitle?: string;
  status?: ItemStatus;
  priority?: ItemPriority;
  category?: string;
  summary?: string;
  url?: string | null;
}

export interface WorkbenchSkill {
  id: string;
  name: string;
  domain: string;
  kit_id: string;
  skill_path: string;
  summary: string;
}

export interface WorkbenchKit {
  id: string;
  label: string;
  domain: string;
  summary: string;
  enabled: boolean;
  locked: boolean;
  skills: WorkbenchSkill[];
}

export interface WorkbenchUnit {
  id: string;
  label: string;
  domain: string;
  kind: "plugin" | "mcp";
  summary: string;
  enabled: boolean;
}

export interface EngineeringMode {
  id: string;
  label: string;
  summary: string;
  kits: string[];
  plugins: string[];
  mcps: string[];
}

export interface WorkflowRecipe {
  id: string;
  title: string;
  tag: string;
  domain: string;
  summary: string;
  prompt: string;
}

export interface WorkbenchState {
  active_mode: string;
  modes: EngineeringMode[];
  kits: WorkbenchKit[];
  units: WorkbenchUnit[];
  recipes?: WorkflowRecipe[];
  config_dir: string;
  settings_path?: string;
  changed?: string[];
  message?: string;
}

function parseVaultItem(raw: unknown): VaultItem {
  const r = asRecord(raw, "VaultItem");
  const sourceNote = r.source_note === null || r.source_note === undefined ? null : asString(r.source_note, "source_note");
  return {
    id: asString(r.id, "id", 1),
    code: asString(r.code, "code", 1),
    kind: asEnum(r.kind, ITEM_KINDS, "kind"),
    title: asString(r.title, "title", 1),
    subtitle: asString(r.subtitle, "subtitle"),
    status: asEnum(r.status, ITEM_STATUSES, "status"),
    priority: asEnum(r.priority, ITEM_PRIORITIES, "priority"),
    category: asString(r.category, "category"),
    summary: asString(r.summary, "summary"),
    url: parseStoredUrl(r.url),
    source_note: sourceNote,
    updated_at: asString(r.updated_at, "updated_at"),
  };
}

export const VaultItemSchema = makeValidator<VaultItem>(parseVaultItem);

export const ItemListResponseSchema = makeValidator<ItemListResponse>((raw) => {
  const r = asRecord(raw, "ItemListResponse");
  if (!Array.isArray(r.items)) throw new SchemaValidationError("items 必须为数组");
  return {
    items: r.items.map(parseVaultItem),
    total: asNonNegInt(r.total, "total"),
  };
});

export const OverviewResponseSchema = makeValidator<OverviewResponse>((raw) => {
  const r = asRecord(raw, "OverviewResponse");
  const bk = asRecord(r.by_kind, "by_kind");
  return {
    total: asNonNegInt(r.total, "total"),
    by_kind: {
      parking: asNonNegInt(bk.parking, "by_kind.parking"),
      resource: asNonNegInt(bk.resource, "by_kind.resource"),
      blacklist: asNonNegInt(bk.blacklist, "by_kind.blacklist"),
      pitfall: asNonNegInt(bk.pitfall, "by_kind.pitfall"),
    },
    open_parking: asNonNegInt(r.open_parking, "open_parking"),
    guarded_pitfalls: asNonNegInt(r.guarded_pitfalls, "guarded_pitfalls"),
    last_synced_at: asString(r.last_synced_at, "last_synced_at"),
  };
});

export const UiPrefsResponseSchema = makeValidator<UiPrefsResponse>((raw) => {
  const r = asRecord(raw, "UiPrefsResponse");
  return {
    scene_theme: asEnum(r.scene_theme, SCENE_THEMES, "scene_theme"),
    color_theme: asEnum(r.color_theme, COLOR_THEMES, "color_theme"),
  };
});

export const HealthResponseSchema = makeValidator<HealthResponse>((raw) => {
  const r = asRecord(raw, "HealthResponse");
  return {
    ok: asBool(r.ok, "ok"),
    db_path: asString(r.db_path, "db_path"),
    total_items: asNonNegInt(r.total_items, "total_items"),
    obsidian_connected: asBool(r.obsidian_connected, "obsidian_connected"),
    vault_dir: r.vault_dir !== undefined ? asString(r.vault_dir, "vault_dir") : undefined,
    settings_path: r.settings_path !== undefined ? asString(r.settings_path, "settings_path") : undefined,
    scene_theme: r.scene_theme !== undefined ? asEnum(r.scene_theme, SCENE_THEMES, "scene_theme") : undefined,
    color_theme: r.color_theme !== undefined ? asEnum(r.color_theme, COLOR_THEMES, "color_theme") : undefined,
  };
});

export const SeedSyncResponseSchema = makeValidator<SeedSyncResponse>((raw) => {
  const r = asRecord(raw, "SeedSyncResponse");
  return {
    imported: asNonNegInt(r.imported, "imported"),
    total: asNonNegInt(r.total, "total"),
    synced_at: asString(r.synced_at, "synced_at"),
    revision: r.revision !== undefined ? asString(r.revision, "revision") : "",
    open_parking_ids: r.open_parking_ids !== undefined ? asStringArray(r.open_parking_ids, "open_parking_ids") : [],
    skipped: r.skipped !== undefined ? asBool(r.skipped, "skipped") : undefined,
  };
});

export const BatchResponseSchema = makeValidator<BatchResponse>((raw) => {
  const r = asRecord(raw, "BatchResponse");
  return { affected: asNonNegInt(r.affected, "affected") };
});

export const ItemCreateSchema = makeValidator<ItemCreateValidated>((raw) => {
  const r = asRecord(raw, "ItemCreateInput");
  const kind = asEnum(r.kind, ITEM_KINDS, "kind");
  const title = asString(r.title ?? "", "标题").trim();
  if (title.length < 2) throw new SchemaValidationError("标题至少 2 个字");
  if (title.length > 120) throw new SchemaValidationError("标题不超过 120 字");

  const subtitle = asString(r.subtitle ?? "", "副标题").trim();
  if (subtitle.length > 80) throw new SchemaValidationError("副标题不超过 80 字");

  const status = r.status !== undefined ? asEnum(r.status, ITEM_STATUSES, "status") : "open";
  const priority = r.priority !== undefined ? asEnum(r.priority, ITEM_PRIORITIES, "priority") : "P1";

  const category = asString(r.category ?? "", "分类").trim();
  if (category.length < 1) throw new SchemaValidationError("分类不能为空");
  if (category.length > 40) throw new SchemaValidationError("分类不超过 40 字");

  const summary = asString(r.summary ?? "", "说明").trim();
  if (summary.length > 600) throw new SchemaValidationError("说明不超过 600 字");

  const url = parseOptionalHttpUrl(r.url ?? "");
  return { kind, title, subtitle, status, priority, category, summary, url };
});

export const ItemPatchSchema = makeValidator<ItemPatchValidated>((raw) => {
  const r = asRecord(raw, "ItemPatchInput");
  const out: ItemPatchValidated = {};
  if (r.title !== undefined) {
    const title = asString(r.title, "标题").trim();
    if (title.length < 2) throw new SchemaValidationError("标题至少 2 个字");
    if (title.length > 120) throw new SchemaValidationError("标题不超过 120 字");
    out.title = title;
  }
  if (r.subtitle !== undefined) {
    const subtitle = asString(r.subtitle, "副标题").trim();
    if (subtitle.length > 80) throw new SchemaValidationError("副标题不超过 80 字");
    out.subtitle = subtitle;
  }
  if (r.status !== undefined) out.status = asEnum(r.status, ITEM_STATUSES, "status");
  if (r.priority !== undefined) out.priority = asEnum(r.priority, ITEM_PRIORITIES, "priority");
  if (r.category !== undefined) {
    const category = asString(r.category, "分类").trim();
    if (category.length < 1) throw new SchemaValidationError("分类不能为空");
    if (category.length > 40) throw new SchemaValidationError("分类不超过 40 字");
    out.category = category;
  }
  if (r.summary !== undefined) {
    const summary = asString(r.summary, "说明").trim();
    if (summary.length > 600) throw new SchemaValidationError("说明不超过 600 字");
    out.summary = summary;
  }
  if (r.url !== undefined) out.url = parseOptionalHttpUrl(r.url);
  return out;
});

function parseWorkbenchSkill(raw: unknown): WorkbenchSkill {
  const r = asRecord(raw, "WorkbenchSkill");
  return {
    id: asString(r.id, "skill.id"),
    name: asString(r.name, "skill.name"),
    domain: asString(r.domain, "skill.domain"),
    kit_id: asString(r.kit_id, "skill.kit_id"),
    skill_path: asString(r.skill_path, "skill.skill_path"),
    summary: asString(r.summary, "skill.summary"),
  };
}

function parseWorkbenchKit(raw: unknown): WorkbenchKit {
  const r = asRecord(raw, "WorkbenchKit");
  if (!Array.isArray(r.skills)) throw new SchemaValidationError("kit.skills 必须为数组");
  return {
    id: asString(r.id, "kit.id"),
    label: asString(r.label, "kit.label"),
    domain: asString(r.domain, "kit.domain"),
    summary: asString(r.summary, "kit.summary"),
    enabled: asBool(r.enabled, "kit.enabled"),
    locked: asBool(r.locked, "kit.locked"),
    skills: r.skills.map(parseWorkbenchSkill),
  };
}

function parseWorkbenchUnit(raw: unknown): WorkbenchUnit {
  const r = asRecord(raw, "WorkbenchUnit");
  return {
    id: asString(r.id, "unit.id"),
    label: asString(r.label, "unit.label"),
    domain: asString(r.domain, "unit.domain"),
    kind: asEnum(r.kind, ["plugin", "mcp"] as const, "unit.kind"),
    summary: asString(r.summary, "unit.summary"),
    enabled: asBool(r.enabled, "unit.enabled"),
  };
}

function parseEngineeringMode(raw: unknown): EngineeringMode {
  const r = asRecord(raw, "EngineeringMode");
  return {
    id: asString(r.id, "mode.id"),
    label: asString(r.label, "mode.label"),
    summary: asString(r.summary, "mode.summary"),
    kits: asStringArray(r.kits, "mode.kits"),
    plugins: asStringArray(r.plugins, "mode.plugins"),
    mcps: asStringArray(r.mcps, "mode.mcps"),
  };
}

function parseWorkflowRecipe(raw: unknown): WorkflowRecipe {
  const r = asRecord(raw, "WorkflowRecipe");
  return {
    id: asString(r.id, "recipe.id"),
    title: asString(r.title, "recipe.title"),
    tag: asString(r.tag, "recipe.tag"),
    domain: asString(r.domain, "recipe.domain"),
    summary: asString(r.summary, "recipe.summary"),
    prompt: asString(r.prompt, "recipe.prompt"),
  };
}

export const WorkbenchStateSchema = makeValidator<WorkbenchState>((raw) => {
  const r = asRecord(raw, "WorkbenchState");
  if (!Array.isArray(r.modes)) throw new SchemaValidationError("modes 必须为数组");
  if (!Array.isArray(r.kits)) throw new SchemaValidationError("kits 必须为数组");
  if (!Array.isArray(r.units)) throw new SchemaValidationError("units 必须为数组");
  return {
    active_mode: asString(r.active_mode, "active_mode"),
    modes: r.modes.map(parseEngineeringMode),
    kits: r.kits.map(parseWorkbenchKit),
    units: r.units.map(parseWorkbenchUnit),
    recipes: r.recipes !== undefined ? (Array.isArray(r.recipes) ? r.recipes.map(parseWorkflowRecipe) : []) : undefined,
    config_dir: asString(r.config_dir, "config_dir"),
    settings_path: r.settings_path !== undefined ? asString(r.settings_path, "settings_path") : undefined,
    changed: r.changed !== undefined ? asStringArray(r.changed, "changed") : undefined,
    message: r.message !== undefined ? asString(r.message, "message") : undefined,
  };
});

export const KIND_META: Record<ItemKind, { label: string; short: string }> = {
  parking: { label: "灵感停车位", short: "停车位" },
  resource: { label: "工具军火库", short: "工具" },
  blacklist: { label: "避雷红线", short: "避雷" },
  pitfall: { label: "踩坑记录", short: "踩坑" },
};

export const STATUS_META: Record<ItemStatus, { label: string }> = {
  open: { label: "待处理" },
  active: { label: "可用中" },
  guarded: { label: "已设防" },
  done: { label: "已完成" },
};
