import { describe, expect, it } from "vitest";
import { buildReplayStateExport, detectObservationGaps } from "./replay-utils";

describe("replay-utils", () => {
  it("detects missing-observation gaps between minute snapshots", () => {
    const gaps = detectObservationGaps([
      {
        time: "2026-11-17T00:00:00Z",
        midpoint: "3000",
        spread_bps: "5",
        imbalance: "0.1",
      },
      {
        time: "2026-11-17T00:01:00Z",
        midpoint: "3001",
        spread_bps: "5.2",
        imbalance: "0.0",
      },
      {
        time: "2026-11-17T00:05:00Z",
        midpoint: "3005",
        spread_bps: "6.0",
        imbalance: "-0.2",
      },
    ]);

    expect(gaps).toHaveLength(1);
    expect(gaps[0].afterIndex).toBe(1);
    expect(gaps[0].missingIntervals).toBe(3);
  });

  it("builds a replay state export with bookmarks, gaps, and limitation notice", () => {
    const payload = buildReplayStateExport({
      market: "hl:ETH",
      venue: "hl",
      selectedAt: "2026-11-17T00:01:00Z",
      point: {
        time: "2026-11-17T00:01:00Z",
        midpoint: "3001",
        spread_bps: "5.2",
        imbalance: "0.0",
      },
      book: null,
      bookmarks: [
        {
          time: "2026-11-17T00:01:00Z",
          label: "Snapshot #2",
          midpoint: "3001",
          spread_bps: "5.2",
        },
      ],
      gaps: [],
    });

    expect(payload.market).toBe("hl:ETH");
    expect(payload.observedAt).toBe("2026-11-17T00:01:00Z");
    expect(payload.bookmarks).toHaveLength(1);
    expect(payload.limitations).toContain("not interpolated");
  });
});
