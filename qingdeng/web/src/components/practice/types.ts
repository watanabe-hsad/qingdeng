import type { DeliveryStage, ErrorType, MasteryLabel } from "../../types";

export interface SubmissionRecord {
  picked: string | null;
  selfRating: MasteryLabel | null;
  isCorrect: boolean | null;
  expectedAnswer: string | null;
  revealed: boolean;
  errorType: ErrorType;
  intervalDays?: number;
  stability?: number;
  followupTitle?: string | null;
}

export const STAGE_LABEL: Record<DeliveryStage, string> = {
  first_learn: "新题",
  reinforce_sibling: "同类巩固",
  review: "到期复习",
  transfer_verify: "熟练复验",
  interleave: "跨章交错",
};

export const ERROR_CAUSES: Array<{ key: ErrorType; label: string }> = [
  { key: "concept", label: "概念不清" },
  { key: "approach", label: "思路卡壳" },
  { key: "calculation", label: "计算失误" },
  { key: "careless", label: "审题粗心" },
];

export function formatTimer(sec: number): string {
  const safe = Math.max(0, sec);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function formatInterval(days?: number): string {
  if (!days || days <= 0) return "今日再复查";
  if (days < 1) return "数小时后";
  if (days < 30) return `${Math.round(days)} 天后`;
  return `${(days / 30).toFixed(1)} 个月后`;
}
