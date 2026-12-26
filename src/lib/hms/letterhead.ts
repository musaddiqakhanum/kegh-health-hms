import type { Settings } from "./types";

/** Built-in letterhead, used unless this device has chosen another picture. */
export const DEFAULT_LETTERHEAD = "/letterhead.jpg";

/** Header size on paper from the device settings, clamped to sane limits. */
export function letterheadStyle(s: Pick<Settings, "letterheadWidthPct" | "letterheadHeightMm">): {
  width: string;
  height: string;
} {
  const pct = Number.isFinite(s.letterheadWidthPct)
    ? Math.min(100, Math.max(40, s.letterheadWidthPct))
    : 100;
  const mm =
    Number.isFinite(s.letterheadHeightMm) && s.letterheadHeightMm > 0
      ? Math.min(120, s.letterheadHeightMm)
      : 0;
  return { width: `${pct}%`, height: mm ? `${mm}mm` : "auto" };
}
