import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, vaultApi } from "./client";
import type {
  BatchAction,
  HealthResponse,
  ItemCreateInput,
  ItemPatchInput,
  ItemStatus,
  OverviewResponse,
  SimulateMode,
  VaultItem,
} from "./schema";

export interface VaultFilterState {
  kind: "all" | "parking" | "resource" | "blacklist" | "pitfall";
  status: "all" | ItemStatus;
  q: string;
  sort: "priority_asc" | "updated_desc" | "title_asc";
  simulate: SimulateMode;
}

/** 服务端状态与 UI 彻底解耦：所有加载、错误重试、乐观更新与并发中断均收口在此 Hook */
export function useVaultPulse(filters: VaultFilterState) {
  const [items, setItems] = useState<VaultItem[]>([]);
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [mutatingIds, setMutatingIds] = useState<Set<string>>(() => new Set());
  const [batchBusy, setBatchBusy] = useState<boolean>(false);
  const [syncing, setSyncing] = useState<boolean>(false);
  const [reloadTick, setReloadTick] = useState<number>(0);

  const abortRef = useRef<AbortController | null>(null);

  const refreshMeta = useCallback(async (signal?: AbortSignal) => {
    const [ov, hl] = await Promise.all([vaultApi.overview(signal), vaultApi.health(signal)]);
    setOverview(ov);
    setHealth(hl);
  }, []);

  const refetch = useCallback(() => {
    setReloadTick((n) => n + 1);
  }, []);

  useEffect(() => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    setLoading(true);
    setError(null);

    const timer = window.setTimeout(async () => {
      try {
        const [listRes] = await Promise.all([
          vaultApi.listItems(filters, ctrl.signal),
          refreshMeta(ctrl.signal).catch(() => {
            // 元信息失败不阻断列表展示，主列表异常由下方统一捕获
          }),
        ]);
        if (!ctrl.signal.aborted) {
          setItems(listRes.items);
          setLoading(false);
        }
      } catch (err) {
        if (ctrl.signal.aborted) return;
        const msg =
          err instanceof ApiError
            ? `[HTTP ${err.status}] ${err.message}`
            : err instanceof Error
              ? err.message
              : "数据契约校验或请求失败";
        setError(msg);
        setLoading(false);
      }
    }, filters.q ? 140 : 0);

    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [filters.kind, filters.status, filters.q, filters.sort, filters.simulate, reloadTick, refreshMeta]);

  const setRowBusy = (id: string, busy: boolean) => {
    setMutatingIds((prev) => {
      const next = new Set(prev);
      if (busy) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const toggleStatus = useCallback(
    async (item: VaultItem): Promise<VaultItem> => {
      const nextStatus: ItemStatus =
        item.status === "done" ? (item.kind === "resource" ? "active" : "open") : "done";
      const prevItems = items;

      // 乐观更新 + 失败自动回滚
      setRowBusy(item.id, true);
      setItems((cur) => cur.map((x) => (x.id === item.id ? { ...x, status: nextStatus } : x)));
      try {
        const updated = await vaultApi.patchItem(item.id, { status: nextStatus });
        setItems((cur) => cur.map((x) => (x.id === item.id ? updated : x)));
        await refreshMeta();
        return updated;
      } catch (err) {
        setItems(prevItems);
        throw err;
      } finally {
        setRowBusy(item.id, false);
      }
    },
    [items, refreshMeta],
  );

  const createItem = useCallback(
    async (input: ItemCreateInput): Promise<VaultItem> => {
      const created = await vaultApi.createItem(input);
      await refreshMeta();
      setReloadTick((n) => n + 1);
      return created;
    },
    [refreshMeta],
  );

  const updateItem = useCallback(
    async (id: string, patch: ItemPatchInput): Promise<VaultItem> => {
      setRowBusy(id, true);
      try {
        const updated = await vaultApi.patchItem(id, patch);
        setItems((cur) => cur.map((x) => (x.id === id ? updated : x)));
        await refreshMeta();
        return updated;
      } finally {
        setRowBusy(id, false);
      }
    },
    [refreshMeta],
  );

  const removeItem = useCallback(
    async (id: string): Promise<void> => {
      setRowBusy(id, true);
      try {
        await vaultApi.deleteItem(id);
        setItems((cur) => cur.filter((x) => x.id !== id));
        await refreshMeta();
      } finally {
        setRowBusy(id, false);
      }
    },
    [refreshMeta],
  );

  const runBatch = useCallback(
    async (ids: string[], action: BatchAction): Promise<number> => {
      setBatchBusy(true);
      try {
        const res = await vaultApi.batch(ids, action);
        await refreshMeta();
        setReloadTick((n) => n + 1);
        return res.affected;
      } finally {
        setBatchBusy(false);
      }
    },
    [refreshMeta],
  );

  const syncFromObsidian = useCallback(async () => {
    setSyncing(true);
    try {
      const res = await vaultApi.syncObsidian();
      await refreshMeta();
      setReloadTick((n) => n + 1);
      return res;
    } finally {
      setSyncing(false);
    }
  }, [refreshMeta]);

  /** 无闪烁静默同步与拉取：供后台支线派单轮询使用，不触发骨架屏或禁用手动同步按钮 */
  const silentSyncAndFetch = useCallback(async () => {
    const sync = await vaultApi.syncObsidian();
    const listRes = await vaultApi.listItems({
      kind: filters.kind,
      status: filters.status,
      q: filters.q,
      sort: filters.sort,
      simulate: "none",
    });
    setItems(listRes.items);
    void refreshMeta().catch(() => {});
    return { sync, items: listRes.items };
  }, [filters.kind, filters.status, filters.q, filters.sort, refreshMeta]);

  return {
    items,
    overview,
    health,
    loading,
    error,
    mutatingIds,
    batchBusy,
    syncing,
    refetch,
    toggleStatus,
    createItem,
    updateItem,
    removeItem,
    runBatch,
    syncFromObsidian,
    silentSyncAndFetch,
  };
}
