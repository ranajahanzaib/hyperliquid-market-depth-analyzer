export type OrderBookLevel = {
  price: string;
  size: string;
  orders: number;
};

export type OrderBookMetrics = {
  midpoint: string | null;
  spread: string | null;
  spread_bps: string | null;
  bid_notional: string;
  ask_notional: string;
  imbalance: string | null;
  microprice: string | null;
  bid_levels_observed: number;
  ask_levels_observed: number;
  bid_quantity: string;
  ask_quantity: string;
  combined_notional: string;
  average_order_size: string | null;
  outermost_bid_distance_bps: string | null;
  outermost_ask_distance_bps: string | null;
  microprice_minus_midpoint: string | null;
};

export type OrderBookSnapshot = {
  market: string;
  observed_at: string;
  requested_at?: string | null;
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
  metrics: OrderBookMetrics;
};

export type LadderMode = "compact" | "standard" | "expanded";
export type LadderSortKey =
  | "default"
  | "price"
  | "qty"
  | "orders"
  | "quote"
  | "cumQty"
  | "cumQuote"
  | "distance";
export type SortDirection = "asc" | "desc";

export type EnrichedLadderLevel = OrderBookLevel & {
  qty: number;
  priceNum: number;
  quote: number;
  cumQty: number;
  cumQuote: number;
  distance: number | null;
  isLargest: boolean;
  isBest: boolean;
};

export type BookLevelChange = {
  price: string;
  size: string;
  orders: number;
  notional: number;
};

export type BookDiff = {
  baselineAt: string;
  targetAt: string;
  bestBidDelta: number | null;
  bestAskDelta: number | null;
  midpointDelta: number | null;
  spreadAbsDelta: number | null;
  spreadBpsDelta: number | null;
  spreadDirection: "expanded" | "contracted" | "unchanged" | "unavailable";
  bidQtyDelta: number;
  askQtyDelta: number;
  bidNotionalDelta: number;
  askNotionalDelta: number;
  imbalanceDelta: number | null;
  slippageDeltaBps: number | null;
  newBids: BookLevelChange[];
  disappearedBids: BookLevelChange[];
  newAsks: BookLevelChange[];
  disappearedAsks: BookLevelChange[];
};

function toNum(value: string | number | null | undefined): number | null {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * Enrich raw order-book levels with cumulative quantities, quote notionals,
 * midpoint distance in bps, and best/largest-level flags.
 */
export function enrichLadderLevels(
  levels: OrderBookLevel[],
  midpoint: string | null | undefined,
  side: "bid" | "ask",
): EnrichedLadderLevel[] {
  const mid = toNum(midpoint);
  let maxQty = 0;
  for (const l of levels) {
    const q = Number(l.size);
    if (Number.isFinite(q) && q > maxQty) maxQty = q;
  }

  return levels.reduce<EnrichedLadderLevel[]>((acc, level, idx) => {
    const qty = Number(level.size);
    const priceNum = Number(level.price);
    const prev = acc.at(-1);
    const quote = Number.isFinite(qty * priceNum) ? qty * priceNum : 0;
    const distance =
      mid && mid > 0 && Number.isFinite(priceNum)
        ? ((side === "bid" ? mid - priceNum : priceNum - mid) / mid) * 10000
        : null;
    acc.push({
      ...level,
      qty: Number.isFinite(qty) ? qty : 0,
      priceNum: Number.isFinite(priceNum) ? priceNum : 0,
      quote,
      cumQty: (prev?.cumQty ?? 0) + (Number.isFinite(qty) ? qty : 0),
      cumQuote: (prev?.cumQuote ?? 0) + quote,
      distance,
      isLargest: maxQty > 0 && qty === maxQty,
      isBest: idx === 0,
    });
    return acc;
  }, []);
}

/**
 * Sort enriched ladder levels by a chosen column and direction.
 * Preserves the input order when sortKey is "default".
 */
export function sortLadderLevels(
  levels: EnrichedLadderLevel[],
  sortKey: LadderSortKey,
  direction: SortDirection,
): EnrichedLadderLevel[] {
  if (sortKey === "default") return levels;
  const factor = direction === "asc" ? 1 : -1;
  return [...levels].sort((a, b) => {
    const val = (item: EnrichedLadderLevel): number => {
      switch (sortKey) {
        case "price":
          return item.priceNum;
        case "qty":
          return item.qty;
        case "orders":
          return item.orders;
        case "quote":
          return item.quote;
        case "cumQty":
          return item.cumQty;
        case "cumQuote":
          return item.cumQuote;
        case "distance":
          return item.distance ?? Number.POSITIVE_INFINITY;
      }
    };
    return (val(a) - val(b)) * factor;
  });
}

/**
 * Compute price levels consumed by a hypothetical market order of `quoteSize`
 * on the given side against observed levels.
 */
export function computeSimulatedConsumedPrices(
  book: OrderBookSnapshot | null,
  side: "buy" | "sell",
  quoteSize: number,
): Set<string> {
  const consumed = new Set<string>();
  if (!book || !Number.isFinite(quoteSize) || quoteSize <= 0) return consumed;
  const levels = side === "buy" ? book.asks : book.bids;
  let remainingQuote = quoteSize;
  for (const level of levels) {
    if (remainingQuote <= 0) break;
    const px = Number(level.price);
    const sz = Number(level.size);
    if (!Number.isFinite(px) || !Number.isFinite(sz) || px <= 0 || sz <= 0) {
      continue;
    }
    consumed.add(level.price);
    remainingQuote -= px * sz;
  }
  return consumed;
}

function diffLevels(
  baselineLevels: OrderBookLevel[],
  targetLevels: OrderBookLevel[],
): { added: BookLevelChange[]; removed: BookLevelChange[] } {
  const baseMap = new Map(baselineLevels.map((l) => [l.price, l]));
  const targetMap = new Map(targetLevels.map((l) => [l.price, l]));

  const added: BookLevelChange[] = [];
  for (const l of targetLevels) {
    if (!baseMap.has(l.price)) {
      const notional = Number(l.price) * Number(l.size);
      added.push({
        price: l.price,
        size: l.size,
        orders: l.orders,
        notional: Number.isFinite(notional) ? notional : 0,
      });
    }
  }

  const removed: BookLevelChange[] = [];
  for (const l of baselineLevels) {
    if (!targetMap.has(l.price)) {
      const notional = Number(l.price) * Number(l.size);
      removed.push({
        price: l.price,
        size: l.size,
        orders: l.orders,
        notional: Number.isFinite(notional) ? notional : 0,
      });
    }
  }

  return { added, removed };
}

/**
 * Compare two historical order-book snapshots (baseline -> target).
 * Reports deltas without inferring why disappeared levels left the top-20 book.
 */
export function computeBookDiff(
  baseline: OrderBookSnapshot,
  target: OrderBookSnapshot,
  baselineSlippageBps?: number | null,
  targetSlippageBps?: number | null,
): BookDiff {
  const baseBestBid = toNum(baseline.bids[0]?.price);
  const targetBestBid = toNum(target.bids[0]?.price);
  const baseBestAsk = toNum(baseline.asks[0]?.price);
  const targetBestAsk = toNum(target.asks[0]?.price);

  const baseMid = toNum(baseline.metrics.midpoint);
  const targetMid = toNum(target.metrics.midpoint);
  const baseSpread = toNum(baseline.metrics.spread);
  const targetSpread = toNum(target.metrics.spread);
  const baseSpreadBps = toNum(baseline.metrics.spread_bps);
  const targetSpreadBps = toNum(target.metrics.spread_bps);
  const baseImb = toNum(baseline.metrics.imbalance);
  const targetImb = toNum(target.metrics.imbalance);

  const spreadBpsDelta =
    baseSpreadBps != null && targetSpreadBps != null
      ? targetSpreadBps - baseSpreadBps
      : null;

  let spreadDirection: BookDiff["spreadDirection"] = "unavailable";
  if (spreadBpsDelta != null) {
    if (Math.abs(spreadBpsDelta) < 1e-6) spreadDirection = "unchanged";
    else if (spreadBpsDelta > 0) spreadDirection = "expanded";
    else spreadDirection = "contracted";
  }

  const bidDiff = diffLevels(baseline.bids, target.bids);
  const askDiff = diffLevels(baseline.asks, target.asks);

  return {
    baselineAt: baseline.observed_at,
    targetAt: target.observed_at,
    bestBidDelta:
      baseBestBid != null && targetBestBid != null
        ? targetBestBid - baseBestBid
        : null,
    bestAskDelta:
      baseBestAsk != null && targetBestAsk != null
        ? targetBestAsk - baseBestAsk
        : null,
    midpointDelta:
      baseMid != null && targetMid != null ? targetMid - baseMid : null,
    spreadAbsDelta:
      baseSpread != null && targetSpread != null
        ? targetSpread - baseSpread
        : null,
    spreadBpsDelta,
    spreadDirection,
    bidQtyDelta:
      Number(target.metrics.bid_quantity) -
      Number(baseline.metrics.bid_quantity),
    askQtyDelta:
      Number(target.metrics.ask_quantity) -
      Number(baseline.metrics.ask_quantity),
    bidNotionalDelta:
      Number(target.metrics.bid_notional) -
      Number(baseline.metrics.bid_notional),
    askNotionalDelta:
      Number(target.metrics.ask_notional) -
      Number(baseline.metrics.ask_notional),
    imbalanceDelta:
      baseImb != null && targetImb != null ? targetImb - baseImb : null,
    slippageDeltaBps:
      baselineSlippageBps != null && targetSlippageBps != null
        ? targetSlippageBps - baselineSlippageBps
        : null,
    newBids: bidDiff.added,
    disappearedBids: bidDiff.removed,
    newAsks: askDiff.added,
    disappearedAsks: askDiff.removed,
  };
}
