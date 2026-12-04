# Slippage methodology

The simulator evaluates a selected historical order book as a static snapshot. A buy consumes asks from lowest to highest; a sell consumes bids from highest to lowest. At each level, the fill is limited by the lesser of remaining base quantity and observed size. Quote-notional requests consume `min(level size, remaining quote / level price)`. Calculations use Rust decimal arithmetic.

Average execution price is executed quote notional divided by filled base quantity. Slippage versus midpoint is `10,000 × (average - midpoint) / midpoint` for buys; the sign is reversed for sells. Best-quote slippage measures the average fill relative to the first executable price. If observed depth is insufficient, the result includes the partial fill, fill percentage, and unfilled remainder. All price-impact values apply to the filled portion.

The historical curve evaluates a bounded, uniformly sampled set of valid source observations for several quote sizes and one side at a time. It reports median, P90, P95, worst complete-fill slippage, and full-fill rate. Percentiles use complete fills only; valid and incomplete counts remain visible. This sample cap makes the curve responsive but does not describe every observation in the requested interval.

The model does not include fees, latency, queue position, market response, hidden liquidity, or depth beyond the recorded levels. It does not predict future prices or guarantee executable liquidity or realized outcomes. Quote units remain in the source denomination; the application does not infer contract multipliers or convert between quote assets.
