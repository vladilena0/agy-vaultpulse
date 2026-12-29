import { callMcpTool, isMcpAppMode } from "./mcpBridge";
import {
  BatchResponseSchema,
  HealthResponseSchema,
  ItemCreateSchema,
  ItemListResponseSchema,
  ItemPatchSchema,
  OverviewResponseSchema,
  SeedSyncResponseSchema,
  UiPrefsResponseSchema,
  VaultItemSchema,
  WorkbenchStateSchema,
  type BatchAction,
  type HealthResponse,
  type ItemCreateInput,
  type ItemPatchInput,
  type OverviewResponse,
  type SchemaValidator,
  type SimulateMode,
  type VaultItem,
  type WorkbenchState,
} from "./schema";

export class ApiError extends Error {
  public readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function requestJson<T>(
  url: string,
  schema: SchemaValidator<T>,
  init?: RequestInit,
): Promise<T> {
  let resp: Response;
  try {
    resp = await fetch(url, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(init?.headers ?? {}),
      },
    });
  } catch (err) {
    throw new ApiError(0, err instanceof Error ? `网络无法连接后端: ${err.message}` : "网络无法连接后端");
  }

  if (!resp.ok) {
    let detail = `请求失败 (HTTP ${resp.status})`;
    try {
      const body = (await resp.json()) as { detail?: unknown };
      if (typeof body.detail === "string") detail = body.detail;
      else if (Array.isArray(body.detail) && body.detail[0]?.msg) {
        detail = String(body.detail[0].msg);
      }
    } catch {
      // 非 JSON 错误体保留默认文案
    }
    throw new ApiError(resp.status, detail);
  }

  const raw: unknown = await resp.json();
  return schema.parse(raw);
}

async function callMcpWrapped<T>(
  tool: string,
  args: Record<string, unknown> | undefined,
  schema: SchemaValidator<T> | null,
  signal?: AbortSignal,
): Promise<T> {
  try {
    return await callMcpTool(tool, args, schema, signal);
  } catch (err) {
    if (err instanceof ApiError) throw err;
    const status =
      typeof err === "object" && err !== null && "status" in err && typeof (err as { status?: unknown }).status === "number"
        ? (err as { status: number }).status
        : 500;
    throw new ApiError(status, err instanceof Error ? err.message : `MCP 工具调用失败: ${tool}`);
  }
}

/** 双模传输层：在 Antigravity MCP App iframe 内走 JSON-RPC tools/call，独立部署时直连 FastAPI REST */
export const vaultApi = {
  health(signal?: AbortSignal): Promise<HealthResponse> {
    if (isMcpAppMode()) {
      return callMcpWrapped("vp_health", {}, HealthResponseSchema, signal);
    }
    return requestJson("/api/health", HealthResponseSchema, { signal });
  },

  overview(signal?: AbortSignal): Promise<OverviewResponse> {
    if (isMcpAppMode()) {
      return callMcpWrapped("vp_overview", {}, OverviewResponseSchema, signal);
    }
    return requestJson("/api/overview", OverviewResponseSchema, { signal });
  },

  listItems(
    params: {
      kind: string;
      status: string;
      q: string;
      sort: string;
      simulate: SimulateMode;
    },
    signal?: AbortSignal,
  ) {
    if (isMcpAppMode()) {
      return callMcpWrapped(
        "vp_list_items",
        {
          kind: params.kind,
          status: params.status,
          q: params.q.trim() || undefined,
          sort: params.sort,
          simulate: params.simulate !== "none" ? params.simulate : undefined,
        },
        ItemListResponseSchema,
        signal,
      );
    }
    const qs = new URLSearchParams();
    qs.set("kind", params.kind);
    qs.set("status", params.status);
    if (params.q.trim()) qs.set("q", params.q.trim());
    qs.set("sort", params.sort);
    if (params.simulate !== "none") qs.set("simulate", params.simulate);
    return requestJson(`/api/items?${qs.toString()}`, ItemListResponseSchema, { signal });
  },

  createItem(input: ItemCreateInput): Promise<VaultItem> {
    const validated = ItemCreateSchema.parse(input);
    if (isMcpAppMode()) {
      return callMcpWrapped("vp_create_item", { ...validated }, VaultItemSchema);
    }
    return requestJson("/api/items", VaultItemSchema, {
      method: "POST",
      body: JSON.stringify(validated),
    });
  },

  patchItem(id: string, input: ItemPatchInput): Promise<VaultItem> {
    const validated = ItemPatchSchema.parse(input);
    if (isMcpAppMode()) {
      return callMcpWrapped("vp_patch_item", { id, ...validated }, VaultItemSchema);
    }
    return requestJson(`/api/items/${encodeURIComponent(id)}`, VaultItemSchema, {
      method: "PATCH",
      body: JSON.stringify(validated),
    });
  },

  async deleteItem(id: string): Promise<void> {
    if (isMcpAppMode()) {
      await callMcpWrapped("vp_delete_item", { id }, null);
      return;
    }
    const resp = await fetch(`/api/items/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (!resp.ok && resp.status !== 204) {
      throw new ApiError(resp.status, `删除失败 (HTTP ${resp.status})`);
    }
  },

  batch(ids: string[], action: BatchAction) {
    if (isMcpAppMode()) {
      return callMcpWrapped("vp_batch", { ids, action }, BatchResponseSchema);
    }
    return requestJson("/api/items/batch", BatchResponseSchema, {
      method: "POST",
      body: JSON.stringify({ ids, action }),
    });
  },

  syncObsidian(force = false) {
    if (isMcpAppMode()) {
      return callMcpWrapped("vp_sync_obsidian", force ? { force: true } : {}, SeedSyncResponseSchema);
    }
    return requestJson(force ? "/api/seed/obsidian?force=1" : "/api/seed/obsidian", SeedSyncResponseSchema, {
      method: "POST",
    });
  },

  workbenchState(signal?: AbortSignal): Promise<WorkbenchState> {
    if (isMcpAppMode()) {
      return callMcpWrapped("vp_workbench_state", {}, WorkbenchStateSchema, signal);
    }
    return requestJson("/api/workbench/state", WorkbenchStateSchema, { signal });
  },

  applyMode(mode: string): Promise<WorkbenchState> {
    if (isMcpAppMode()) {
      return callMcpWrapped("vp_apply_mode", { mode }, WorkbenchStateSchema);
    }
    return requestJson("/api/workbench/mode", WorkbenchStateSchema, {
      method: "POST",
      body: JSON.stringify({ mode }),
    });
  },

  toggleUnit(id: string, kind: "kit" | "plugin" | "mcp", enabled: boolean): Promise<WorkbenchState> {
    if (isMcpAppMode()) {
      return callMcpWrapped("vp_toggle_unit", { id, kind, enabled }, WorkbenchStateSchema);
    }
    return requestJson("/api/workbench/toggle", WorkbenchStateSchema, {
      method: "POST",
      body: JSON.stringify({ id, kind, enabled }),
    });
  },

  setPrefs(prefs: { scene_theme?: "garage" | "postoffice"; color_theme?: "" | "light" | "dark" }) {
    if (isMcpAppMode()) {
      return callMcpWrapped("vp_set_prefs", prefs, UiPrefsResponseSchema);
    }
    return requestJson("/api/prefs", UiPrefsResponseSchema, {
      method: "POST",
      body: JSON.stringify(prefs),
    });
  },
};
