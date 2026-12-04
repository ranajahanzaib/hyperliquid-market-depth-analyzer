# Architecture

```mermaid
flowchart LR
  HF[Hugging Face daily Parquet shards] --> CLI[Rust discovery and bounded acquisition]
  CLI --> Raw[data/raw/orderbooks_perps]
  Raw --> Duck[DuckDB Parquet scans]
  Duck --> API[Axum REST API]
  API --> Web[Next.js research workspace]
  CLI --> Manifest[data/manifest.json]
```

The Rust workspace separates decimal book analytics, API service and data acquisition. DuckDB reads the original partitioned Parquet files directly; this avoids duplicating nested price levels into an oversized exploded table. The browser receives bounded JSON observations, uses Canvas for dense depth marks and SVG for secondary depth curves. Data is local and read-only to the API. Ingestion is an offline operator command.

The quickstart path is implemented end to end. The API includes bounded depth, concentration, historical execution-curve and multi-market comparison endpoints. Full Arrow RecordBatch normalization, persistent DuckDB catalog tables, precomputed rollups, richer heatmap surfaces and several advanced comparisons are not present; see [implementation status](implementation-status.md) for feature coverage and limitations.
