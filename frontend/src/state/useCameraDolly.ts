import { useLayoutEffect, useRef, useState } from "react";

const WIDE_QUERY = "(min-width: 760px) and (min-aspect-ratio: 1/1)";
const MODE_STORAGE_KEY = "vaultpulse:lastViewportMode";
const EASE_DRAWER = "cubic-bezier(0.32, 0.72, 0, 1)";

type ViewportMode = "wide" | "narrow";

function readLastMode(): ViewportMode | null {
  try {
    const raw = window.localStorage.getItem(MODE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { mode?: string; ts?: number };
    // 10 分钟内跨 aux_pane / global 切换才触发轻推拉定帧，冷启动不播放无意义过场
    if (
      (parsed.mode === "wide" || parsed.mode === "narrow") &&
      typeof parsed.ts === "number" &&
      Date.now() - parsed.ts < 10 * 60 * 1000
    ) {
      return parsed.mode;
    }
  } catch {
    // 宿主沙箱受限时静默降级
  }
  return null;
}

function writeLastMode(mode: ViewportMode): void {
  try {
    window.localStorage.setItem(MODE_STORAGE_KEY, JSON.stringify({ mode, ts: Date.now() }));
  } catch {
    // 忽略存储限制
  }
}

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * 纯原生 WAAPI FLIP 摄影机推拉转场（0 新依赖，仅驱动 transform/opacity 合成层）：
 * 1. 同实例跨窄/宽断点：在模式切换前抓取画布实测矩形，切换后由旧视口平滑推拉到新视口（340ms）
 * 2. 跨实例（aux_pane ↔ global）切换：依据上次视口形态执行 240ms 轻推拉定帧，衔接镜头连续性
 */
export function useCameraDolly() {
  const [isWide, setIsWide] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.matchMedia(WIDE_QUERY).matches : false,
  );
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const prevRectRef = useRef<DOMRect | null>(null);
  const prevWideRef = useRef<boolean>(isWide);
  const activeAnimRef = useRef<Animation | null>(null);
  const didMountRef = useRef<boolean>(false);

  // 监听断点切换：在触发 React 重渲染前锁存切换前的真实画布几何矩形
  useLayoutEffect(() => {
    const mq = window.matchMedia(WIDE_QUERY);
    const onChange = () => {
      const next = mq.matches;
      if (next !== prevWideRef.current && canvasRef.current) {
        prevRectRef.current = canvasRef.current.getBoundingClientRect();
      }
      setIsWide(next);
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  // 执行跨实例入场定帧或同实例 FLIP 推拉镜头
  useLayoutEffect(() => {
    const el = canvasRef.current;
    const curMode: ViewportMode = isWide ? "wide" : "narrow";
    const reduce = prefersReducedMotion();

    if (!didMountRef.current) {
      didMountRef.current = true;
      const lastMode = readLastMode();
      writeLastMode(curMode);
      if (el && lastMode && lastMode !== curMode) {
        activeAnimRef.current?.cancel();
        const fromScale = curMode === "wide" ? 1.055 : 0.945;
        activeAnimRef.current = el.animate(
          reduce
            ? [{ opacity: 0.72 }, { opacity: 1 }]
            : [
                { opacity: 0.86, transform: `scale(${fromScale})` },
                { opacity: 1, transform: "scale(1)" },
              ],
          { duration: reduce ? 120 : 260, easing: EASE_DRAWER },
        );
      }
      prevWideRef.current = isWide;
      return;
    }

    if (prevWideRef.current === isWide) return;
    prevWideRef.current = isWide;
    writeLastMode(curMode);

    const prevRect = prevRectRef.current;
    prevRectRef.current = null;
    if (!el || !prevRect || prevRect.width < 40 || prevRect.height < 40) return;

    const nextRect = el.getBoundingClientRect();
    if (nextRect.width < 40 || nextRect.height < 40) return;

    activeAnimRef.current?.cancel();
    if (reduce) {
      activeAnimRef.current = el.animate([{ opacity: 0.72 }, { opacity: 1 }], {
        duration: 120,
        easing: "ease-out",
      });
      return;
    }

    const prevCx = prevRect.left + prevRect.width / 2;
    const prevCy = prevRect.top + prevRect.height / 2;
    const nextCx = nextRect.left + nextRect.width / 2;
    const nextCy = nextRect.top + nextRect.height / 2;
    const dx = prevCx - nextCx;
    const dy = prevCy - nextCy;
    const scale = Math.min(2.2, Math.max(0.45, prevRect.width / nextRect.width));

    activeAnimRef.current = el.animate(
      [
        { transform: `translate3d(${dx}px, ${dy}px, 0) scale(${scale})` },
        { transform: "translate3d(0, 0, 0) scale(1)" },
      ],
      {
        duration: 340,
        easing: EASE_DRAWER,
      },
    );
  }, [isWide]);

  return { isWide, canvasRef };
}
