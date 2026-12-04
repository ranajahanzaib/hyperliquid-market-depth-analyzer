# DepthLens

DepthLens is a historical order-book research workspace for Hyperliquid perpetual markets. It examines observed resting depth, spread, imbalance and static-snapshot market-order costs. It does not connect to an exchange or submit orders.

![DepthLens Market Overview](docs/screenshots/overview.png)
*Market overview for `hyperliquid:ETH` across 1,440 observed snapshots, showing midpoint, spread, bid/ask depth, imbalance, and the Canvas liquidity map.*

## Current scope

- Next.js research terminal with market and venue discovery, UTC date filters, shareable URL state, overview, Canvas liquidity heatmap, order-book ladder, depth curve, replay controls, simulator, comparison, intelligence, data explorer, methodology and settings views.
- Axum API over local Parquet partitions, DuckDB query engine and OpenAPI JSON at `/openapi.json`.
- Rust decimal analytics for book metrics and deterministic base-size or quote-notional book walking.
- Hugging Face discovery and selective, resumable daily shard acquisition with dataset revision, SHA-256, byte-budget checks and a manifest.
- All displayed observations come from ingested source shards. Empty states remain explicit until source data is available.

Feature coverage and known limitations are summarized in [the implementation status](docs/implementation-status.md). The application supports a local research workflow; advanced visualization, Arrow interchange, precomputed aggregates, and full-archive validation remain out of scope for the current implementation.

## Showcase

### Order book & cumulative depth

Inspects up to 20 observed bid and ask price levels with per-level quantity, cumulative notional, midpoint distance in basis points, and a cumulative depth curve.

![DepthLens Order Book and Cumulative Depth](docs/screenshots/orderbook.png)

### Liquidity heatmap & midpoint series

Canvas-rendered historical liquidity map over observed price levels alongside the derived midpoint series.

![DepthLens Liquidity Heatmap](docs/screenshots/heatmap.png)

### Market-order slippage simulator

Deterministic decimal book-walk simulation for base-quantity or quote-notional market orders, reporting fill percentage, average execution price, midpoint/best-quote slippage, and levels consumed.

![DepthLens Slippage Simulator](docs/screenshots/simulator.png)

### Multi-market comparison

Side-by-side comparison across venue-prefixed markets using exact UTC timestamp intersection (`hyperliquid:BTC` vs. `hyperliquid:ETH` over 1,000 aligned observations).

![DepthLens Market Comparison](docs/screenshots/compare.png)

### Liquidity intelligence & historical replay

Descriptive spread-outlier regime timeline (median + 3 scaled MAD baseline) and timestamp-accurate historical snapshot replay without interpolation.

![DepthLens Liquidity Intelligence](docs/screenshots/intelligence.png)

![DepthLens Historical Replay](docs/screenshots/replay.png)

## Quickstart

Requirements: Rust/Cargo, Node.js 22 or later, pnpm 10, several GB of free disk for dependency and build caches, and approximately 100 MB for the default single-shard quickstart.

```bash
pnpm setup
pnpm data:discover
pnpm data:sample
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000). The sample command downloads one real daily partition (76.6 MB for the latest published date, 2026-11-17) and verifies its size and SHA-256. It can be rerun safely. The API listens at `http://127.0.0.1:8080`; configure `NEXT_PUBLIC_API_URL` to use another address.

## Run with Docker Compose

```bash
docker compose up --build
```

The web application is available at `http://localhost:3000` and the API at `http://127.0.0.1:8080`. Both services bind to loopback by default. To use another API origin, set `NEXT_PUBLIC_API_URL` before building the web image.

## Research ingestion

```bash
# Choose a bounded UTC date interval. Downloads whole daily source shards.
cargo run -p ingestion -- ingest --from 2026-11-01 --to 2026-11-03 --max-bytes 200000000
```

The source partitions are daily files under `orderbooks_perps/orderbooks_perps_YYYY-MM-DD.parquet`. Venue and market filters are applied by the analytical query after download because each daily source file contains multiple markets. The full archive is not downloaded by default. Raw shards are excluded from version control.

Commands:

| Command                                                  | Purpose                                                         |
| -------------------------------------------------------- | --------------------------------------------------------------- |
| `pnpm data:discover`                                     | Print upstream partition names, byte sizes and checksums        |
| `pnpm data:sample`                                       | Fetch one real daily Parquet shard                              |
| `pnpm data:ingest`                                       | Run the bounded-range ingestion CLI                             |
| `pnpm data:aggregate`                                    | Reports that offline aggregate materialization is not available |
| `pnpm setup`                                             | Install locked frontend dependencies and fetch Rust crates      |
| `pnpm dev`                                               | Start the API and Next.js app together                          |
| `pnpm dev:api`, `pnpm dev:web`                           | Start one service independently                                 |
| `cargo run -p api`                                       | Start the Axum API                                              |
| `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build` | Frontend and workspace checks                                   |

## Dataset and attribution

Source: [Hydromancer/hyperliquid-reservoir](https://huggingface.co/datasets/Hydromancer/hyperliquid-reservoir), licensed CC BY 4.0 on the dataset card. This repository's software license is MIT; the upstream data retains its own attribution and license requirements. The requested subset is `orderbooks_perps`.

The Hugging Face dataset viewer reports `coin:string`, `dex:string`, `time:timestamp[us]`, `block_time_ms:int64`, `block_number:uint64`, `bids:list<struct<px:string,sz:string,n:uint32>>`, and `asks` of the same nested level type. The dataset card specifies UTC observation time. The downloader inspects each actual Parquet footer with DuckDB and checks the seven required fields and nested level shape before accepting the file. Canonical market IDs use `dex:coin`.

## API

Base path: `/api/v1`.

- `GET /health`
- `GET /dataset`, `GET /dataset/coverage`
- `GET /venues`, `GET /markets`
- `GET /markets/{venue:coin}/summary`, `/depth`, and `/concentration`
- `GET /markets/{venue:coin}/orderbook?at=<UTC timestamp>`
- `GET /markets/{venue:coin}/heatmap?from=<UTC>&to=<UTC>&limit=1000`
- `POST /simulation/market-order`, `POST /simulation/curve`, and `POST /compare`

OpenAPI document: `/openapi.json`. The application reads only locally ingested files. Date filters bound each request, and series and historical curve requests are capped.

## Methodology and limitations

Midpoint is `(best bid + best ask) / 2`; spread basis points are `(best ask - best bid) / midpoint × 10,000`. Level notional is `price × size`. Notional imbalance is `(bid depth - ask depth) / (bid depth + ask depth)`. The simulator walks asks from low to high for buys and bids from high to low for sells. Decimal arithmetic is used for execution calculations. Quote-denominated orders consume quote notional level by level.

> Execution estimates use historical snapshots containing up to 20 bid and 20 ask price levels. They do not guarantee executable liquidity or actual market-order outcomes.

The dataset cannot show individual orders within aggregated price levels, hidden liquidity, depth beyond recorded levels, changes between snapshots, actual arrival latency, queue position, realized executions, market response, trade volume, or whether disappearing liquidity was canceled, executed or moved. Snapshot cadence is not a live feed. Missing observations remain gaps, not zero liquidity.

## Architecture and operations

See [docs/implementation-status.md](docs/implementation-status.md), [docs/architecture.md](docs/architecture.md), [docs/dataset.md](docs/dataset.md), [docs/data-model.md](docs/data-model.md), [docs/analytics.md](docs/analytics.md), [docs/slippage-methodology.md](docs/slippage-methodology.md), [docs/visualization.md](docs/visualization.md), [docs/performance.md](docs/performance.md), and [docs/deployment.md](docs/deployment.md).

Docker Compose builds an API and web service; the API mounts local data read-only. CI covers formatting, lint, typecheck, tests and production build. There is no hosted benchmark claim until a representative full dataset and hardware profile have been measured.

## Development

```bash
pnpm install
cargo fmt --all
cargo test --workspace
pnpm lint
pnpm typecheck
pnpm build
```

## Attribution

Order-book data is a separate work by Hydromancer and remains subject to the dataset's [CC BY 4.0 terms](https://huggingface.co/datasets/Hydromancer/hyperliquid-reservoir). No dataset files are included in this repository.

## License & Custom Work

[![Hire me](https://img.shields.io/badge/Open%20to%20work-work%40withrana.com-brightgreen)](mailto:work@withrana.com) [![LinkedIn](https://img.shields.io/badge/LinkedIn-workwithrana-0A66C2?style=flat&logo=linkedin&logoColor=white)](https://www.linkedin.com/in/workwithrana)
[![Upwork](https://img.shields.io/badge/Upwork-Hire%20Me-14A800?style=flat&logo=upwork&logoColor=white)](https://www.upwork.com/freelancers/~01bbcf6edb91a8df5f)
[![Contra](https://img.shields.io/badge/Contra-Hire%20Me-000000?style=flat)](https://contra.com/ranajahanzaib/)

**License:** MIT, see [LICENSE](LICENSE). Free for personal, academic, and commercial use.

**Author:** Rana Jahanzaib

**Need this built for your stack?** Email me what you're working on: work@withrana.com
