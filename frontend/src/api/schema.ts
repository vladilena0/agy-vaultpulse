import { z } from "zod";

/** 与 FastAPI backend/app/models.py 逐字段对齐的共享契约 */
export const ItemKindSchema = z.enum(["parking", "resource", "blacklist", "pitfall"]);
export const ItemStatusSchema = z.enum(["open", "active", "done", "guarded"]);
export const ItemPrioritySchema = z.enum(["P0", "P1", "P2"]);
export const BatchActionSchema = z.enum(["mark_done", "mark_open", "delete"]);
export const SimulateModeSchema = z.enum(["none", "slow", "error", "empty"]);

export const VaultItemSchema = z.object({
  id: z.string().min(1),
  code: z.string().min(1),
  kind: ItemKindSchema,
  title: z.string().min(1),
  subtitle: z.string(),
  status: ItemStatusSchema,
  priority: ItemPrioritySchema,
  category: z.string(),
  summary: z.string(),
  url: z.string().url().nullable(),
  source_note: z.string().nullable(),
  updated_at: z.string(),
});

export const ItemListResponseSchema = z.object({
  items: z.array(VaultItemSchema),
  total: z.number().int().nonnegative(),
});

export const OverviewResponseSchema = z.object({
  total: z.number().int().nonnegative(),
  by_kind: z.object({
    parking: z.number().int().nonnegative(),
    resource: z.number().int().nonnegative(),
    blacklist: z.number().int().nonnegative(),
    pitfall: z.number().int().nonnegative(),
  }),
  open_parking: z.number().int().nonnegative(),
  guarded_pitfalls: z.number().int().nonnegative(),
  last_synced_at: z.string(),
});

export const SceneThemePrefSchema = z.enum(["garage", "postoffice"]);
export const ColorThemePrefSchema = z.enum(["", "light", "dark"]);

export const UiPrefsResponseSchema = z.object({
  scene_theme: SceneThemePrefSchema,
  color_theme: ColorThemePrefSchema,
});

export const HealthResponseSchema = z.object({
  ok: z.boolean(),
  db_path: z.string(),
  total_items: z.number().int().nonnegative(),
  obsidian_connected: z.boolean(),
  vault_dir: z.string().optional(),
  settings_path: z.string().optional(),
  scene_theme: SceneThemePrefSchema.optional(),
  color_theme: ColorThemePrefSchema.optional(),
});

export const SeedSyncResponseSchema = z.object({
  imported: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  synced_at: z.string(),
  revision: z.string().optional().default(""),
  open_parking_ids: z.array(z.string()).optional().default([]),
});

export const BatchResponseSchema = z.object({
  affected: z.number().int().nonnegative(),
});

const optionalHttpUrl = z
  .string()
  .trim()
  .transform((v) => (v === "" ? null : v))
  .refine(
    (v) => v === null || /^https?:\/\/\S+$/.test(v),
    "链接须以 http:// 或 https:// 开头",
  );

export const ItemCreateSchema = z.object({
  kind: ItemKindSchema,
  title: z.string().trim().min(2, "标题至少 2 个字").max(120, "标题不超过 120 字"),
  subtitle: z.string().trim().max(80, "副标题不超过 80 字").default(""),
  status: ItemStatusSchema.default("open"),
  priority: ItemPrioritySchema.default("P1"),
  category: z.string().trim().min(1, "分类不能为空").max(40, "分类不超过 40 字"),
  summary: z.string().trim().max(600, "说明不超过 600 字").default(""),
  url: optionalHttpUrl.default(""),
});

export const ItemPatchSchema = z.object({
  title: z.string().trim().min(2, "标题至少 2 个字").max(120).optional(),
  subtitle: z.string().trim().max(80).optional(),
  status: ItemStatusSchema.optional(),
  priority: ItemPrioritySchema.optional(),
  category: z.string().trim().min(1).max(40).optional(),
  summary: z.string().trim().max(600).optional(),
  url: optionalHttpUrl.optional(),
});

export type ItemKind = z.infer<typeof ItemKindSchema>;
export type ItemStatus = z.infer<typeof ItemStatusSchema>;
export type ItemPriority = z.infer<typeof ItemPrioritySchema>;
export type BatchAction = z.infer<typeof BatchActionSchema>;
export type SimulateMode = z.infer<typeof SimulateModeSchema>;
export type VaultItem = z.infer<typeof VaultItemSchema>;
export type OverviewResponse = z.infer<typeof OverviewResponseSchema>;
export type HealthResponse = z.infer<typeof HealthResponseSchema>;
export type ItemCreateInput = z.input<typeof ItemCreateSchema>;
export type ItemPatchInput = z.input<typeof ItemPatchSchema>;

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

/* ---------------- 工程模式与 Skill / 插件工坊契约 ---------------- */

export const WorkbenchSkillSchema = z.object({
  id: z.string(),
  name: z.string(),
  domain: z.string(),
  kit_id: z.string(),
  skill_path: z.string(),
  summary: z.string(),
});

export const WorkbenchKitSchema = z.object({
  id: z.string(),
  label: z.string(),
  domain: z.string(),
  summary: z.string(),
  enabled: z.boolean(),
  locked: z.boolean(),
  skills: z.array(WorkbenchSkillSchema),
});

export const WorkbenchUnitSchema = z.object({
  id: z.string(),
  label: z.string(),
  domain: z.string(),
  kind: z.enum(["plugin", "mcp"]),
  summary: z.string(),
  enabled: z.boolean(),
});

export const EngineeringModeSchema = z.object({
  id: z.string(),
  label: z.string(),
  summary: z.string(),
  kits: z.array(z.string()),
  plugins: z.array(z.string()),
  mcps: z.array(z.string()),
});

export const WorkflowRecipeSchema = z.object({
  id: z.string(),
  title: z.string(),
  tag: z.string(),
  domain: z.string(),
  summary: z.string(),
  prompt: z.string(),
});

export const WorkbenchStateSchema = z.object({
  active_mode: z.string(),
  modes: z.array(EngineeringModeSchema),
  kits: z.array(WorkbenchKitSchema),
  units: z.array(WorkbenchUnitSchema),
  recipes: z.array(WorkflowRecipeSchema).optional(),
  config_dir: z.string(),
  settings_path: z.string().optional(),
  changed: z.array(z.string()).optional(),
  message: z.string().optional(),
});

export type WorkbenchSkill = z.infer<typeof WorkbenchSkillSchema>;
export type WorkbenchKit = z.infer<typeof WorkbenchKitSchema>;
export type WorkbenchUnit = z.infer<typeof WorkbenchUnitSchema>;
export type EngineeringMode = z.infer<typeof EngineeringModeSchema>;
export type WorkflowRecipe = z.infer<typeof WorkflowRecipeSchema>;
export type WorkbenchState = z.infer<typeof WorkbenchStateSchema>;
