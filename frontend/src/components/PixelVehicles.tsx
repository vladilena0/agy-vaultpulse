import type { VaultItem } from "../api/schema";
import courtyardWideDayUrl from "../assets/ghibli/courtyard-wide-day.webp";
import courtyardWideNightUrl from "../assets/ghibli/courtyard-wide-night.webp";
import barrierArmUrl from "../assets/ghibli/barrier-arm.webp";
import catAttendantUrl from "../assets/ghibli/cat-attendant.webp";
import carEngineeringUrl from "../assets/ghibli/car-engineering.webp";
import carDesignUrl from "../assets/ghibli/car-design.webp";
import carUrgentUrl from "../assets/ghibli/car-urgent.webp";
import carLearningUrl from "../assets/ghibli/car-learning.webp";

export type VehicleRole = "frontend" | "backend" | "learning" | "urgent";

export const GHIBLI_ASSETS = {
  courtyardWideDay: courtyardWideDayUrl,
  courtyardWideNight: courtyardWideNightUrl,
  barrierArm: barrierArmUrl,
  catAttendant: catAttendantUrl,
} as const;

export const VEHICLE_SPRITES: Record<VehicleRole, string> = {
  backend: carEngineeringUrl,
  frontend: carDesignUrl,
  urgent: carUrgentUrl,
  learning: carLearningUrl,
};

/** 实测像素校准的 16:9 单向双车道海湾庭院 7 车位坐标（上排 01–04 + 下排 05–07，全平行对齐车位斜线） */
export interface BayCoord {
  slot: string;
  cx: number;
  cy: number;
  plateX: number;
  plateY: number;
  zIndex: number;
  scale: number;
  flipX?: boolean;
}

export const GHIBLI_WIDE_BAYS: readonly BayCoord[] = [
  // 上排 4 个车位 01–04（沿 ↘ 车位线正向停放）
  { slot: "01", cx: 34.4, cy: 50.6, plateX: 37.8, plateY: 56.6, zIndex: 14, scale: 0.90, flipX: false },
  { slot: "02", cx: 41.2, cy: 47.8, plateX: 44.4, plateY: 53.6, zIndex: 13, scale: 0.87, flipX: false },
  { slot: "03", cx: 47.4, cy: 45.2, plateX: 50.4, plateY: 50.6, zIndex: 12, scale: 0.84, flipX: false },
  { slot: "04", cx: 53.2, cy: 42.8, plateX: 55.8, plateY: 47.8, zIndex: 11, scale: 0.80, flipX: false },
  // 下排 3 个车位 05–07（与车位线完全平行 ↘ 顺向泊入，不横停）
  { slot: "05", cx: 43.4, cy: 74.2, plateX: 39.8, plateY: 70.6, zIndex: 18, scale: 0.94, flipX: false },
  { slot: "06", cx: 49.8, cy: 70.0, plateX: 46.2, plateY: 66.4, zIndex: 17, scale: 0.90, flipX: false },
  { slot: "07", cx: 56.0, cy: 65.8, plateX: 52.4, plateY: 62.4, zIndex: 16, scale: 0.86, flipX: false },
] as const;

/** 右侧门外山坡入场道 3 个排队候车位（车满 7 辆后第 8-10 辆在此顺坡排队） */
export interface QueueSlotCoord {
  slot: string;
  cx: number;
  cy: number;
  scale: number;
  zIndex: number;
}

export const COURTYARD_QUEUE_SLOTS: readonly QueueSlotCoord[] = [
  { slot: "Q1", cx: 81.0, cy: 65.4, scale: 0.92, zIndex: 21 },
  { slot: "Q2", cx: 88.2, cy: 55.4, scale: 0.82, zIndex: 20 },
  { slot: "Q3", cx: 90.4, cy: 45.0, scale: 0.72, zIndex: 19 },
] as const;

/** 宽/窄共用 16:9 七车位庭院底图匹配车宽百分比 */
export const VEHICLE_WIDE_WIDTH_PCT: Record<VehicleRole, number> = {
  backend: 10.2,
  frontend: 10.5,
  urgent: 10.8,
  learning: 9.6,
};

export const VEHICLE_META: Record<
  VehicleRole,
  { label: string; category: string; accent: string; soft: string }
> = {
  frontend: {
    label: "前端",
    category: "前端设计",
    accent: "var(--pg-car-front)",
    soft: "var(--pg-car-front-soft)",
  },
  backend: {
    label: "基建",
    category: "后端基建",
    accent: "var(--pg-car-back)",
    soft: "var(--pg-car-back-soft)",
  },
  learning: {
    label: "研学",
    category: "学习研读",
    accent: "var(--pg-car-learn)",
    soft: "var(--pg-car-learn-soft)",
  },
  urgent: {
    label: "急修",
    category: "紧急抢修",
    accent: "var(--pg-car-urgent)",
    soft: "var(--pg-car-urgent-soft)",
  },
};

/** 按分工关键词与优先级映射车型 */
export function inferVehicleRole(
  item: Pick<VaultItem, "kind" | "priority" | "category" | "title" | "summary">,
): VehicleRole {
  const cat = item.category || "";
  if (cat.includes("前端") || cat.includes("视觉")) return "frontend";
  if (cat.includes("后端") || cat.includes("基建") || cat.includes("工具") || cat.includes("插件"))
    return "backend";
  if (cat.includes("学习") || cat.includes("研读") || cat.includes("词典")) return "learning";
  if (cat.includes("紧急") || cat.includes("抢修") || cat.includes("避雷")) return "urgent";

  const text = `${item.title} ${item.summary}`.toLowerCase();
  if (
    /(急修|抢修|bug|报错|崩|避雷|安全|红线|漏洞|全流程实测|压测)/.test(text) ||
    item.kind === "blacklist"
  ) {
    return "urgent";
  }
  if (/(notebooklm|studio|学习|基础课|词典|研读|拆站|oklch)/.test(text)) {
    return "learning";
  }
  if (
    /(插件|预设|skill|mcp|管理员|支线|后端|fastapi|go|rust|sqlite|脚本|备份|同步|左移|门禁|hooks|规则|api|schema|docker|ci)/.test(
      text,
    )
  ) {
    return "backend";
  }
  if (/(ui|像素|动效|配色|重设计|界面|视觉|前端|css|m3|卡片|排版|停车场|跑车)/.test(text)) {
    return "frontend";
  }
  if (item.priority === "P0") return "urgent";
  return "frontend";
}

/** 按中英文视觉宽度提炼车牌级极短主标 */
export function shortPlateTitle(raw: string): string {
  const cleaned = raw
    .replace(/^[`"'《【]+/, "")
    .replace(/[`"'》】]+$/, "")
    .replace(/新开干净会话学习\s*/g, "")
    .replace(/当前插件真实使用场景模拟与全流程实测/g, "插件全流程实测")
    .replace(/梳理开发经验并落地/g, "")
    .replace(/场景化插件预设与\s*Skill\s*协调机制设计/g, "插件预设")
    .replace(/实机摸底评估/g, "摸底")
    .trim();

  let width = 0;
  let cut = cleaned.length;
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned.charCodeAt(i);
    width += ch <= 0x7f ? 0.55 : 1;
    if (width > 6.2) {
      cut = i;
      break;
    }
  }
  return cut < cleaned.length ? `${cleaned.slice(0, cut).trim()}…` : cleaned;
}

interface GhibliVehicleSpriteProps {
  role: VehicleRole | "pending";
  night?: boolean;
  flipX?: boolean;
  className?: string;
}

/** 手绘吉卜力水粉独立车辆精灵图（支持水平镜像以适配前排与右侧山坡排队朝向） */
export function GhibliVehicleSprite({
  role,
  night = false,
  flipX = false,
  className = "w-full h-auto",
}: GhibliVehicleSpriteProps) {
  const src = role === "pending" ? carEngineeringUrl : VEHICLE_SPRITES[role];
  return (
    <img
      src={src}
      alt=""
      aria-hidden="true"
      draggable={false}
      className={`select-none pointer-events-none block ${className}`}
      style={{
        transform: flipX ? "scaleX(-1)" : undefined,
        filter: night
          ? "brightness(0.76) contrast(1.06) saturate(0.84) hue-rotate(-6deg) drop-shadow(0 8px 12px rgba(6, 12, 26, 0.62))"
          : "drop-shadow(0 6px 7px rgba(48, 37, 26, 0.34))",
        opacity: role === "pending" ? 0.72 : 1,
      }}
    />
  );
}

/** 戴帽猫咪车场管理员圆标 */
export function slotNumber(code: string): string {
  const m = code.match(/(\d+)$/);
  return m ? m[1].padStart(2, "0") : code;
}

export function CatAttendantBadge({
  active,
  busy = false,
}: {
  active: boolean;
  busy?: boolean;
}) {
  return (
    <span className={`gh-cat-badge ${busy ? "gh-cat-bounce" : ""}`} aria-hidden="true">
      <img
        src={catAttendantUrl}
        alt=""
        draggable={false}
        className="w-full h-full object-cover rounded-full block select-none"
      />
      {active && <span className="gh-cat-dot" />}
    </span>
  );
}
