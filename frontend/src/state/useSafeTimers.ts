import { useCallback, useEffect, useRef } from "react";

/**
 * 统一托管组件内的 setTimeout，组件卸载或显式清理时自动取消全部未触发定时器，
 * 杜绝快速切场景/关弹窗后的状态竞态与内存泄漏。
 */
export function useSafeTimers() {
  const timersRef = useRef<Set<number>>(new Set());

  const clearTimer = useCallback((id: number | null | undefined) => {
    if (id == null) return;
    window.clearTimeout(id);
    timersRef.current.delete(id);
  }, []);

  const clearAll = useCallback(() => {
    for (const id of timersRef.current) {
      window.clearTimeout(id);
    }
    timersRef.current.clear();
  }, []);

  const schedule = useCallback((fn: () => void, ms: number): number => {
    const id = window.setTimeout(() => {
      timersRef.current.delete(id);
      fn();
    }, ms);
    timersRef.current.add(id);
    return id;
  }, []);

  const wait = useCallback(
    (ms: number): Promise<boolean> =>
      new Promise((resolve) => {
        const id = window.setTimeout(() => {
          timersRef.current.delete(id);
          resolve(true);
        }, ms);
        timersRef.current.add(id);
      }),
    [],
  );

  useEffect(() => clearAll, [clearAll]);

  return { schedule, wait, clearTimer, clearAll };
}
