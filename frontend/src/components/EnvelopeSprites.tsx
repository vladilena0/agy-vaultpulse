import type { VehicleRole } from "./PixelVehicles";
import postOfficeWideDayUrl from "../assets/ghibli/postoffice-wide-day.webp";
import postOfficeWideNightUrl from "../assets/ghibli/postoffice-wide-night.webp";
import postBasketBackUrl from "../assets/ghibli/post-basket-back.webp";
import postBasketFrontUrl from "../assets/ghibli/post-basket-front.webp";
import envDesignUrl from "../assets/ghibli/env-design.webp";
import envEngineeringUrl from "../assets/ghibli/env-engineering.webp";
import envLearningUrl from "../assets/ghibli/env-learning.webp";
import envUrgentUrl from "../assets/ghibli/env-urgent.webp";
import catPostmanUrl from "../assets/ghibli/cat-postman.webp";

export type SceneTheme = "garage" | "postoffice";

export const POST_ASSETS = {
  wideDay: postOfficeWideDayUrl,
  wideNight: postOfficeWideNightUrl,
  basketBack: postBasketBackUrl,
  basketFront: postBasketFrontUrl,
  catPostman: catPostmanUrl,
} as const;

export const ENVELOPE_SPRITES: Record<VehicleRole, string> = {
  frontend: envDesignUrl,
  backend: envEngineeringUrl,
  learning: envLearningUrl,
  urgent: envUrgentUrl,
};

/** 实测像素校准的 16:9 吉卜力手绘邮局 6 格木柜内腔百分比矩形 */
export interface PostCubbyRect {
  slot: string;
  left: number;
  top: number;
  width: number;
  height: number;
}

export const POST_CUBBIES: readonly PostCubbyRect[] = [
  { slot: "01", left: 31.6, top: 34.0, width: 11.7, height: 18.0 },
  { slot: "02", left: 44.1, top: 34.0, width: 11.7, height: 18.0 },
  { slot: "03", left: 56.6, top: 34.0, width: 11.7, height: 18.0 },
  { slot: "04", left: 31.6, top: 55.0, width: 11.7, height: 18.0 },
  { slot: "05", left: 44.1, top: 55.0, width: 11.7, height: 18.0 },
  { slot: "06", left: 56.6, top: 55.0, width: 11.7, height: 18.0 },
] as const;

export const POST_ROLE_META: Record<
  VehicleRole,
  { label: string; category: string; accent: string; soft: string; stamp: string }
> = {
  frontend: {
    label: "设计信",
    category: "前端设计",
    accent: "var(--pg-car-front)",
    soft: "var(--pg-car-front-soft)",
    stamp: "AIR",
  },
  backend: {
    label: "基建函",
    category: "后端基建",
    accent: "var(--pg-car-back)",
    soft: "var(--pg-car-back-soft)",
    stamp: "SYS",
  },
  learning: {
    label: "研学笺",
    category: "学习研读",
    accent: "var(--pg-car-learn)",
    soft: "var(--pg-car-learn-soft)",
    stamp: "DOC",
  },
  urgent: {
    label: "加急件",
    category: "紧急抢修",
    accent: "var(--pg-car-urgent)",
    soft: "var(--pg-car-urgent-soft)",
    stamp: "EXP",
  },
};

interface EnvelopeSpriteProps {
  role: VehicleRole;
  night?: boolean;
  stamped?: boolean;
  className?: string;
}

/** 4 种手绘吉卜力水粉透明火漆信封精灵图（与木质邮局底图同画风零色偏） */
export function EnvelopeSprite({
  role,
  night = false,
  stamped = false,
  className = "w-full h-auto",
}: EnvelopeSpriteProps) {
  return (
    <span className={`relative block leading-none select-none pointer-events-none ${className}`}>
      <img
        src={ENVELOPE_SPRITES[role]}
        alt=""
        aria-hidden="true"
        draggable={false}
        className="w-full h-auto block select-none pointer-events-none"
        style={{
          filter: night
            ? "brightness(0.9) saturate(0.95) drop-shadow(0 8px 12px rgba(8, 10, 18, 0.62))"
            : "drop-shadow(0 6px 9px rgba(42, 26, 12, 0.36))",
        }}
      />
      {stamped && (
        <span aria-hidden="true" className="po-postmark-ring">
          POST
        </span>
      )}
    </span>
  );
}

/** 戴复古海军蓝邮差帽的橘猫管理员头像 */
export function PostmanCatBadge({
  active,
  busy = false,
}: {
  active: boolean;
  busy?: boolean;
}) {
  return (
    <span className={`gh-cat-badge ${busy ? "gh-cat-bounce" : ""}`} aria-hidden="true">
      <img
        src={catPostmanUrl}
        alt=""
        draggable={false}
        className="w-full h-full object-cover rounded-full block select-none"
      />
      {active && <span className="gh-cat-dot" />}
    </span>
  );
}
