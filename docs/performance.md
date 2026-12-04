# Performance characteristics

The API reads local Parquet data through DuckDB and bounds requests by market, date interval, and row limits. Historical curve requests sample at most 2,000 observations; heatmap requests are capped by the API, and the web client requests no more than 1,500 observations per window. Larger datasets may increase scan latency because the service currently queries source shards on demand.

No throughput, latency, memory, or browser frame-rate benchmark has been published. The included `benchmark` CLI command currently reports that no benchmark was run. The available one-day sample is useful for functional checks but does not represent full-archive performance. Do not use the current application limits as a capacity guarantee for a public multi-user deployment.
