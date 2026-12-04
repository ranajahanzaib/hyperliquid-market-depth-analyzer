# Data model

## Source snapshot

| Column          | Logical type            | Notes                                                        |
| --------------- | ----------------------- | ------------------------------------------------------------ |
| `coin`          | string                  | Market identifier; retain venue prefix in canonical identity |
| `dex`           | string                  | Venue identifier                                             |
| `time`          | timestamp, microseconds | Source observation time, interpreted as UTC                  |
| `block_time_ms` | int64                   | Source block time in milliseconds                            |
| `block_number`  | uint64                  | Source block metadata                                        |
| `bids`, `asks`  | list of level structs   | `px` and `sz` are decimal strings; `n` is uint32             |

Canonical market identity is `{dex}:{coin}`. Preserve the source strings and retain source provenance. Parsed prices and quantities use `rust_decimal::Decimal`. No contract multiplier or quote conversion is inferred.

## Quality states

An absent row, an invalid snapshot, a failed source download, and a market outside its active period have different meanings. Never convert an absent observation to a zero-liquidity row. Reject malformed, unsorted or crossed snapshots for metrics rather than silently repairing them. Current API responses carry source revision and actual observation timestamp; a backward as-of lookup does not select a later row.

## Storage and query behavior

The API queries original daily Parquet shards on demand through DuckDB. The current workspace does not create normalized snapshot tables, periodic metric rollups, or anomaly materializations. See [performance characteristics](performance.md) for the limits of on-demand scans.
