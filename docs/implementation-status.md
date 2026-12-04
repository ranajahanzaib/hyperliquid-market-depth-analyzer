# Implementation status

This summary describes the current local implementation. “Implemented” means a working local path exists; it does not imply full-archive validation or production deployment.

## Implemented in this workspace

- Cargo and pnpm workspaces; Next.js terminal; Axum API; DuckDB queries over original Parquet shards; actual source data only.
- Dataset discovery and daily selective downloads, resume of partial transfer, byte budget, SHA-256/source object checks, footer schema validation, revision and ingestion manifest.
- Venue-prefixed market catalog and observed snapshot, bounded historical series, order-book lookup, Canvas heatmap, replay, static book-walk simulation, CSV export and API OpenAPI JSON.
- Decimal order-book analytics: midpoint, spread, quantity/notional totals, imbalance, microprice, level-scope imbalance, midpoint-relative depth bands, boundary flags, concentration shares and HHI.
- Deterministic simulation output distinguishes requested/fill/remainder, midpoint and best-quote slippage, best executable and worst consumed prices, and terminal consumed-price displacement.
- Bounded historical execution curve across quote sizes with complete-case percentiles, fill rates and sampled snapshot cells; the web simulator renders the results.
- Bounded multi-market comparison with per-market spread/depth/imbalance/slippage/concentration summaries and exact timestamp intersection of the sampled valid observations.
- Intelligence uses a descriptive median + 3 scaled-MAD spread outlier threshold. The order-book ladder shows aggregate quantity, notional, cumulative depth, and midpoint distance.

## Partially implemented

- **Acquisition and coverage:** date-range whole-shard downloads and a manifest work. The interface discovers local dates and markets, but there is no robust per-market/day coverage matrix, failed-download recovery dashboard, or configurable RAM budget. Market filtering is query-time and does not reduce source shard bytes.
- **Order-book workspace:** current historical book and cumulative depth are available. Two-snapshot change analysis, selected/consumed-level overlays, compact/expanded modes, and the full set of ladder sorting controls are absent.
- **Visualization:** Canvas handles the heatmap, hover, wheel zoom and fullscreen. Server-side binning, tile cache, pan/range selection, crosshair, screenshot export, tunable bins/clipping, side/change modes, and midpoint OHLC are absent. The existing heatmap displays sampled observed levels, not a fully aggregated time-price surface.
- **API and statistics:** depth, concentration, curve, compare, market, dataset, book and series paths exist. Rolling baselines, anomaly/quality scoring, aggregate endpoints, persistent aggregate tables, complete per-resource metrics and complete OpenAPI request/response schemas are absent.
- **Engineering/deployment:** Docker and CI configuration exist. The test suite is focused rather than broad, there is no hosted deployment, and no performance claim has been measured on the full archive.

## Not implemented

- Arrow RecordBatch normalization/interchange; the API scans original nested Parquet through DuckDB.
- Precomputed daily/hourly aggregates, persistent analytical catalog, benchmark command output, or full archive ingestion.
- Market/venue filtering during acquisition where the upstream file contains multiple markets (this is correctly applied after download).
- All planned advanced heatmap modes, two-snapshot book diff, richer API routes for each planned resource, and complete operational budget controls.

## Available data and validation limits

The available local sample is one real daily `orderbooks_perps` shard dated 2026-11-17 (76,646,805 bytes), with 351 catalog markets. It supports functional checks but does not establish multi-day coverage, full-archive scale, historical regime robustness, or full-archive performance. Archive acquisition is opt-in; the application does not download the full dataset automatically.
