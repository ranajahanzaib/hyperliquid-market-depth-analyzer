import type { OrderBookSnapshot } from "./orderbook-utils";

export type ReplayPoint = {
  time: string;
  midpoint: string | null;
  spread_bps: string | null;
  imbalance: string | null;
};

export type ObservationGap = {
  afterIndex: number;
  fromTime: string;
  toTime: string;
  durationMs: number;
  missingIntervals: number;
};

export type ReplayBookmark = {
  time: string;
  label: string;
  midpoint: string | null;
  spread_bps: string | null;
};

export type ReplayStateExport = {
  exportedAt: string;
  market: string;
  venue: string;
  observedAt: string | null;
  point: ReplayPoint | null;
  book: OrderBookSnapshot | null;
  bookmarks: ReplayBookmark[];
  gapsDetected: number;
  gaps: ObservationGap[];
  limitations: string;
};

function parseUtcMs(value: string): number {
  const normalized = value.endsWith("Z") ? value : `${value}Z`;
  return new Date(normalized).getTime();
}

/**
 * Identify gaps between consecutive recorded observations without fabricating
 * intermediate snapshots.
 */
export function detectObservationGaps(
  points: ReplayPoint[],
  expectedIntervalMs = 60_000,
  gapThresholdMs = 90_000,
): ObservationGap[] {
  const gaps: ObservationGap[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const t0 = parseUtcMs(points[i].time);
    const t1 = parseUtcMs(points[i + 1].time);
    if (!Number.isFinite(t0) || !Number.isFinite(t1)) continue;
    const durationMs = t1 - t0;
    if (durationMs > gapThresholdMs) {
      const missingIntervals = Math.max(
        1,
        Math.round(durationMs / expectedIntervalMs) - 1,
      );
      gaps.push({
        afterIndex: i,
        fromTime: points[i].time,
        toTime: points[i + 1].time,
        durationMs,
        missingIntervals,
      });
    }
  }
  return gaps;
}

/**
 * Build a deterministic JSON export payload for the active historical replay state.
 */
export function buildReplayStateExport(input: {
  market: string;
  venue: string;
  selectedAt: string;
  point: ReplayPoint | null;
  book: OrderBookSnapshot | null;
  bookmarks: ReplayBookmark[];
  gaps: ObservationGap[];
}): ReplayStateExport {
  return {
    exportedAt: new Date().toISOString(),
    market: input.market,
    venue: input.venue,
    observedAt:
      input.book?.observed_at ??
      input.point?.time ??
      (input.selectedAt || null),
    point: input.point,
    book: input.book,
    bookmarks: input.bookmarks,
    gapsDetected: input.gaps.length,
    gaps: input.gaps,
    limitations:
      "Observed historical snapshots contain up to 20 bid and 20 ask levels per minute; missing intervals are not interpolated.",
  };
}
