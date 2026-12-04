# Dataset acquisition

## Source facts verified

- Dataset: `Hydromancer/hyperliquid-reservoir`, subset `orderbooks_perps`, split `train`.
- Dataset card lists CC BY 4.0.
- Dataset server reports a single train split for this subset, with daily files at `orderbooks_perps/orderbooks_perps_YYYY-MM-DD.parquet`.
- The dataset server feature schema is seven top-level fields: `coin` and `dex` strings; `time` microsecond timestamp; `block_time_ms` int64; `block_number` uint64; `bids` and `asks` lists of `{px:string, sz:string, n:uint32}`.
- The downloaded 2026-11-17 shard's physical Parquet footer was inspected locally. DuckDB reports `coin VARCHAR`, `dex VARCHAR`, `time TIMESTAMP`, `block_time_ms BIGINT`, `block_number UBIGINT`, `bids STRUCT(px VARCHAR, sz VARCHAR, n UINTEGER)[]`, and the matching `asks` type. The physical timestamp has no timezone annotation; the app interprets it as UTC because the dataset card specifies UTC timestamps.
- A direct Hugging Face tree API inspection on 2026-12-04 showed file sizes around 45–55 MB for early daily shards and returned upstream LFS SHA-256 identifiers. The downloaded latest shard was 76,646,805 bytes and its SHA-256 matched the source LFS object ID.

The `datasets-server` feature metadata is not itself a Parquet footer dump. The Rust CLI validates the physical footer of each downloaded shard and records its schema fingerprint; only downloaded shards have been validated locally. Acquisition records include the source revision, logical schema fingerprint, byte size, and LFS checksum.

## Acquisition behavior

`discover` enumerates daily files and source object IDs. `sample` fetches one date. `ingest` requires inclusive `--from` and `--to` dates plus a byte budget. Downloads are cached by date, use a `.part` file and HTTP Range when resuming, validate expected size and SHA-256 against the LFS OID, inspect the physical footer, and write `data/manifest.json` plus a venue-prefixed `data/market_catalog.json`. A market or venue filter does not reduce the daily source download size; filtering happens after local acquisition.

## Modes

- Quickstart: one complete daily source shard.
- Research: bounded dates; extend CLI filters after download or add partition selection when upstream adds finer partitions.
- Full archive: explicit broad range plus a deliberately raised budget; not the default.

The CLI enforces a configurable total download-byte budget. It does not enforce a separate free-disk quota. Interrupted transfers retain a partial file for HTTP Range resumption; size or checksum mismatches are reported as errors.
