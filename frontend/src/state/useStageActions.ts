import { useCallback, useState } from "react";
import type { VaultItem } from "../api/schema";
import { useSafeTimers } from "./useSafeTimers";

interface UseStageActionsOptions {
  /** 车场存在门外候车或邮局寄出时，是否在动作期间抬起道闸/打开投递口 */
  shouldOpenGateOnComplete: boolean;
  shouldOpenGateOnDispatch: boolean;
  onCompleteItem: (item: VaultItem) => Promise<void>;
  onDispatchItem: (item: VaultItem) => Promise<void>;
  onItemExited?: (itemId: string) => void;
}

const EXIT_ANIM_MS = 420;
const DISPATCH_NUDGE_MS = 260;

/**
 * 车场与邮局共享的交互动作编排 Hook：
 * - 完成条目时并行播放 420ms 驶离/飞出动画与后端持久化，并通过 exitingIds 保持节点留在画布直到退场动画播完
 * - 后端持久化失败时立刻清除 exitingIds，条目安全回弹留在原地
 */
export function useStageActions({
  shouldOpenGateOnComplete,
  shouldOpenGateOnDispatch,
  onCompleteItem,
  onDispatchItem,
  onItemExited,
}: UseStageActionsOptions) {
  const { schedule, wait } = useSafeTimers();
  const [completingIds, setCompletingIds] = useState<Set<string>>(() => new Set());
  const [exitingIds, setExitingIds] = useState<Set<string>>(() => new Set());
  const [dispatchingId, setDispatchingId] = useState<string | null>(null);
  const [localGateOpen, setLocalGateOpen] = useState(false);

  const handleCompleteWithMotion = useCallback(
    async (item: VaultItem) => {
      if (shouldOpenGateOnComplete) setLocalGateOpen(true);
      setCompletingIds((prev) => new Set(prev).add(item.id));
      setExitingIds((prev) => new Set(prev).add(item.id));
      try {
        await Promise.all([onCompleteItem(item), wait(EXIT_ANIM_MS)]);
      } catch {
        setLocalGateOpen(false);
        return;
      } finally {
        setCompletingIds((prev) => {
          const next = new Set(prev);
          next.delete(item.id);
          return next;
        });
        setExitingIds((prev) => {
          const next = new Set(prev);
          next.delete(item.id);
          return next;
        });
        onItemExited?.(item.id);
        if (shouldOpenGateOnComplete) {
          schedule(() => setLocalGateOpen(false), 320);
        }
      }
    },
    [onCompleteItem, onItemExited, schedule, shouldOpenGateOnComplete, wait],
  );

  const handleDispatch = useCallback(
    async (item: VaultItem) => {
      if (shouldOpenGateOnDispatch) setLocalGateOpen(true);
      setDispatchingId(item.id);
      try {
        await onDispatchItem(item);
        await wait(DISPATCH_NUDGE_MS);
      } finally {
        setDispatchingId(null);
        if (shouldOpenGateOnDispatch) {
          schedule(() => setLocalGateOpen(false), 300);
        }
      }
    },
    [onDispatchItem, schedule, shouldOpenGateOnDispatch, wait],
  );

  return {
    completingIds,
    exitingIds,
    dispatchingId,
    localGateOpen,
    handleCompleteWithMotion,
    handleDispatch,
  };
}
