/**
 * Day or week buckets for the Overview chart, decided in one place so the panel title ("Day by day" /
 * "Week by week") and the chart's unit always agree. Long ranges arrive in weeks from the server; a short
 * range with under three decisions a day is folded into weeks too (otherwise it reads as a barcode of 0s and 1s).
 */
export interface BucketPoint {
  day: string;
  saved: number;
  canceled: number;
  recovered: number;
}

export function chartWeekly(raw: BucketPoint[], longRange: boolean): { weekly: boolean; fold: boolean } {
  if (longRange) return { weekly: true, fold: false };
  const decided = raw.reduce((n, p) => n + p.saved + p.canceled, 0);
  const fold = raw.length > 14 && decided / raw.length < 3;
  return { weekly: fold, fold };
}
