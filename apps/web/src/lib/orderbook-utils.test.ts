import { describe, expect, it } from "vitest";
import {
  computeBookDiff,
  computeSimulatedConsumedPrices,
  enrichLadderLevels,
  sortLadderLevels,
  type OrderBookSnapshot,
} from "./orderbook-utils";

const sampleBookA: OrderBookSnapshot = {
  market: "hl:ETH",
  observed_at: "2026-11-17T00:00:00Z",
  bids: [
    { price: "3000", size: "2", orders: 3 },
    { price: "2999", size: "5", orders: 4 },
  ],
  asks: [
    { price: "3002", size: "1", orders: 2 },
    { price: "3004", size: "4", orders: 6 },
  ],
  metrics: {
    midpoint: "3001",
    spread: "2",
    spread_bps: "6.6644",
    bid_notional: "20995",
    ask_notional: "15018",
    imbalance: "0.1659",
    microprice: "3001.333",
    bid_levels_observed: 2,
    ask_levels_observed: 2,
    bid_quantity: "7",
    ask_quantity: "5",
    combined_notional: "36013",
    average_order_size: "0.8",
    outermost_bid_distance_bps: "6.66",
    outermost_ask_distance_bps: "9.99",
    microprice_minus_midpoint: "0.333",
  },
};

const sampleBookB: OrderBookSnapshot = {
  market: "hl:ETH",
  observed_at: "2026-11-17T00:01:00Z",
  bids: [
    { price: "3000", size: "3", orders: 4 },
    { price: "2998", size: "4", orders: 2 },
  ],
  asks: [
    { price: "3003", size: "2", orders: 3 },
    { price: "3004", size: "4", orders: 5 },
  ],
  metrics: {
    midpoint: "3001.5",
    spread: "3",
    spread_bps: "9.995",
    bid_notional: "20992",
    ask_notional: "18022",
    imbalance: "0.0761",
    microprice: "3001.8",
    bid_levels_observed: 2,
    ask_levels_observed: 2,
    bid_quantity: "7",
    ask_quantity: "6",
    combined_notional: "39014",
    average_order_size: "0.9",
    outermost_bid_distance_bps: "11.66",
    outermost_ask_distance_bps: "8.33",
    microprice_minus_midpoint: "0.3",
  },
};

describe("orderbook-utils", () => {
  it("enriches ladder levels with cumulative depth, distance, and largest flags", () => {
    const bids = enrichLadderLevels(sampleBookA.bids, "3001", "bid");
    expect(bids).toHaveLength(2);
    expect(bids[0].isBest).toBe(true);
    expect(bids[0].isLargest).toBe(false);
    expect(bids[1].isLargest).toBe(true);
    expect(bids[1].cumQty).toBe(7);
    expect(bids[1].cumQuote).toBe(20995);
    expect(bids[0].distance).toBeCloseTo((1 / 3001) * 10000, 4);
  });

  it("sorts ladder levels by quantity and orders", () => {
    const asks = enrichLadderLevels(sampleBookA.asks, "3001", "ask");
    const byQtyDesc = sortLadderLevels(asks, "qty", "desc");
    expect(byQtyDesc.map((l) => l.price)).toEqual(["3004", "3002"]);

    const byOrdersAsc = sortLadderLevels(asks, "orders", "asc");
    expect(byOrdersAsc.map((l) => l.orders)).toEqual([2, 6]);
  });

  it("identifies levels consumed by a hypothetical market order", () => {
    const buyConsumed = computeSimulatedConsumedPrices(sampleBookA, "buy", 5000);
    expect(Array.from(buyConsumed)).toEqual(["3002", "3004"]);

    const smallBuy = computeSimulatedConsumedPrices(sampleBookA, "buy", 2000);
    expect(Array.from(smallBuy)).toEqual(["3002"]);
  });

  it("computes two-snapshot diff including spread direction and level turnover", () => {
    const diff = computeBookDiff(sampleBookA, sampleBookB, 3.5, 5.2);
    expect(diff.bestBidDelta).toBe(0);
    expect(diff.bestAskDelta).toBe(1);
    expect(diff.spreadDirection).toBe("expanded");
    expect(diff.spreadBpsDelta).toBeCloseTo(3.3306, 3);
    expect(diff.slippageDeltaBps).toBeCloseTo(1.7, 4);
    expect(diff.newBids.map((l) => l.price)).toEqual(["2998"]);
    expect(diff.disappearedBids.map((l) => l.price)).toEqual(["2999"]);
    expect(diff.newAsks.map((l) => l.price)).toEqual(["3003"]);
    expect(diff.disappearedAsks.map((l) => l.price)).toEqual(["3002"]);
  });
});
