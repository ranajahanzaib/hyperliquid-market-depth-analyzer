# Analytics methodology

For a valid two-sided snapshot, midpoint is `(best bid + best ask) / 2`, spread is `best ask - best bid`, and relative spread is `10,000 × spread / midpoint`. Level notional is price multiplied by aggregate size. Depth and notional imbalance apply only to recorded levels. A zero combined-depth denominator has no imbalance value.

The Rust analytics crate uses decimal values. It validates positive prices, nonnegative sizes, side ordering and crossed books. Microprice uses top-of-book prices and opposite-side top sizes. It is a descriptive quote statistic, not a price forecast.

Depth bands use midpoint-relative bounds in basis points. Quantity and quote notional are summed only across recorded levels within each band. A boundary flag indicates when the requested band extends beyond the outermost recorded level; this is incomplete observed coverage, not zero liquidity. Level-scope imbalance sums the first N levels on each side. Concentration is computed from recorded per-price-level quote notional: largest-level, top-three and top-five shares, HHI (sum of squared shares), and notional-weighted distance from midpoint.

The historical curve walks each sampled valid snapshot independently for a fixed quote order size. Buys consume asks from best to worse; sells consume bids. It reports midpoint slippage, fill fraction and partial status. Percentiles are calculated on complete fills only, with valid, complete and incomplete counts alongside them. The endpoint uniformly samples no more than the requested cap (maximum 2,000); it is not an all-snapshot guarantee. Quote units remain in the source quote currency and are never converted across venues.

The intelligence view marks spread observations above `median + 3 × 1.4826 × MAD`, where MAD is the median absolute deviation from the sample median. This robust threshold is descriptive and does not imply causation or predict a future regime. The comparison API reports per-market summaries and exact timestamps shared by the bounded samples; the aligned count is the intersection of sampled observations, not the complete source interval.

See [slippage methodology](slippage-methodology.md) and [implementation status](implementation-status.md) for limitations and remaining requirements.
