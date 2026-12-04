use analytics::{Book, Level};
use axum::{
    Json, Router,
    extract::{Path, Query},
    http::StatusCode,
    response::IntoResponse,
    routing::{get, post},
};
use duckdb::{Connection, params};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{path::PathBuf, str::FromStr, time::Duration};
use tower_http::{
    compression::CompressionLayer, cors::CorsLayer, timeout::TimeoutLayer, trace::TraceLayer,
};

const SOURCE: &str = "Hydromancer/hyperliquid-reservoir";
const REVISION_PATH: &str = "data/manifest.json";

#[derive(Deserialize)]
struct OrderQuery {
    at: Option<String>,
    from: Option<String>,
}
#[derive(Deserialize)]
struct SimulationRequest {
    market: String,
    at: Option<String>,
    side: String,
    size: String,
    denomination: Option<String>,
    from: Option<String>,
}
#[derive(Deserialize)]
struct CurveRequest {
    market: String,
    from: String,
    to: String,
    side: String,
    quote_sizes: Vec<String>,
    max_snapshots: Option<usize>,
}
#[derive(Deserialize)]
struct CompareRequest {
    markets: Vec<String>,
    from: String,
    to: String,
    quote_size: String,
    max_snapshots: Option<usize>,
}
#[derive(Serialize)]
struct ApiError {
    code: &'static str,
    message: String,
}
fn data_files() -> Vec<PathBuf> {
    std::fs::read_dir("data/raw/orderbooks_perps")
        .map(|x| {
            x.filter_map(Result::ok)
                .map(|e| e.path())
                .filter(|p| p.extension().is_some_and(|x| x == "parquet"))
                .collect()
        })
        .unwrap_or_default()
}
fn revision() -> String {
    std::fs::read_to_string(REVISION_PATH)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .and_then(|v| v["revision"].as_str().map(str::to_owned))
        .unwrap_or_else(|| "not-ingested".into())
}
fn db() -> Result<Connection, String> {
    Connection::open_in_memory().map_err(|e| e.to_string())
}
fn source_sql() -> String {
    "read_parquet('data/raw/orderbooks_perps/*.parquet', union_by_name=true)".into()
}
fn empty() -> impl IntoResponse {
    (StatusCode::SERVICE_UNAVAILABLE,Json(ApiError{code:"dataset_unavailable",message:"No local order-book shards are ingested. Run `pnpm data:sample` to acquire a real historical shard.".into()}))
}
fn parse_book(bids: &str, asks: &str) -> Result<Book, String> {
    fn side(raw: &str) -> Result<Vec<Level>, String> {
        let items: Vec<Value> = serde_json::from_str(raw).map_err(|e| e.to_string())?;
        items
            .into_iter()
            .map(|v| {
                Ok(Level {
                    price: Decimal::from_str(v["px"].as_str().ok_or("missing px")?)
                        .map_err(|e| e.to_string())?,
                    size: Decimal::from_str(v["sz"].as_str().ok_or("missing sz")?)
                        .map_err(|e| e.to_string())?,
                    orders: v["n"].as_u64().unwrap_or(0) as u32,
                })
            })
            .collect()
    }
    Ok(Book {
        bids: side(bids)?,
        asks: side(asks)?,
    })
}
fn market_predicate(id: &str) -> Result<(String, String), String> {
    let (venue, coin) = id.split_once(':').ok_or("Market ID must be venue:coin")?;
    if venue.is_empty() || coin.is_empty() || venue.len() > 40 || coin.len() > 80 {
        return Err("Invalid market ID".into());
    }
    Ok((venue.into(), coin.into()))
}
async fn health() -> Json<Value> {
    Json(json!({"status":"ok","dataset_ready":!data_files().is_empty(),"revision":revision()}))
}
async fn dataset() -> Json<Value> {
    let files = data_files();
    let bytes: u64 = files
        .iter()
        .filter_map(|p| p.metadata().ok().map(|m| m.len()))
        .sum();
    Json(
        json!({"source":SOURCE,"subset":"orderbooks_perps","revision":revision(),"files":files.len(),"storage_bytes":bytes,"schema":{"coin":"string","dex":"string","time":"timestamp[us, UTC]","block_time_ms":"int64","block_number":"uint64","bids":"list<struct<px:string,sz:string,n:uint32>>","asks":"list<struct<px:string,sz:string,n:uint32>>"},"sampling":"source observations; expected about one minute, gaps are preserved","status":if files.is_empty(){"not_ingested"}else{"ready"}}),
    )
}
async fn coverage() -> Json<Value> {
    let files = data_files();
    let dates: Vec<String> = files
        .iter()
        .filter_map(|p| {
            p.file_stem()?
                .to_str()?
                .strip_prefix("orderbooks_perps_")
                .map(str::to_owned)
        })
        .collect();
    Json(json!({"source_revision":revision(),"ingested_dates":dates,"ingested_files":files.len()}))
}
async fn markets() -> impl IntoResponse {
    let values: Vec<Value> = std::fs::read("data/market_catalog.json")
        .ok()
        .and_then(|raw| serde_json::from_slice(&raw).ok())
        .unwrap_or_default();
    Json(json!({"markets":values,"count":values.len(),"revision":revision()}))
}
async fn venues() -> Json<Value> {
    let markets = std::fs::read("data/market_catalog.json")
        .ok()
        .and_then(|raw| serde_json::from_slice::<Vec<Value>>(&raw).ok())
        .unwrap_or_default();
    let venues: std::collections::BTreeSet<String> = markets
        .iter()
        .filter_map(|m| m["venue"].as_str().map(str::to_owned))
        .collect();
    Json(json!({"venues":venues,"count":venues.len(),"revision":revision()}))
}
fn latest_book(id: &str, from: &str, at: &str) -> Result<(String, Book), String> {
    let (venue, coin) = market_predicate(id)?;
    let c = db()?;
    let sql = format!(
        "SELECT CAST(time AS VARCHAR), to_json(bids), to_json(asks) FROM {} WHERE dex=? AND coin=? AND time >= CAST(? AS TIMESTAMP) AND time <= CAST(? AS TIMESTAMP) ORDER BY time DESC LIMIT 1",
        source_sql()
    );
    let mut stmt = c.prepare(&sql).map_err(|e| e.to_string())?;
    let row = stmt
        .query_row(params![venue, coin, from, at], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
            ))
        })
        .map_err(|e| e.to_string())?;
    let book = parse_book(&row.1, &row.2)?;
    book.validate()
        .map_err(|e| format!("invalid source snapshot: {e:?}"))?;
    Ok((row.0, book))
}
fn validate_range(from: &str, to: &str) -> Result<(), String> {
    let parse = |s: &str| {
        chrono::NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M:%S")
            .map_err(|_| "from/to must use UTC YYYY-MM-DDTHH:MM:SS".to_string())
    };
    let start = parse(from)?;
    let end = parse(to)?;
    if start > end {
        return Err("from must be before or equal to to".into());
    }
    if (end - start).num_days() > 90 {
        return Err("query windows are limited to 90 days".into());
    }
    Ok(())
}
async fn orderbook(Path(id): Path<String>, Query(q): Query<OrderQuery>) -> impl IntoResponse {
    if data_files().is_empty() {
        return empty().into_response();
    }
    let (Some(from), Some(at)) = (q.from, q.at) else {
        return (
            StatusCode::BAD_REQUEST,
            Json(ApiError {
                code: "range_required",
                message: "Provide from and at UTC timestamps to bound snapshot lookup".into(),
            }),
        )
            .into_response();
    };
    if let Err(e) = validate_range(&from, &at) {
        return (
            StatusCode::BAD_REQUEST,
            Json(ApiError {
                code: "invalid_range",
                message: e,
            }),
        )
            .into_response();
    }
    let query_id = id.clone();
    let requested_at = at.clone();
    let result =
        tokio::task::spawn_blocking(move || latest_book(&query_id, &from, &requested_at)).await;
    match result {
        Ok(Ok((observed, book))) => {
            let depth_bands: Vec<Value> = [5, 10, 25, 50, 100, 200]
                .into_iter()
                .filter_map(|bps| book.depth_band(Decimal::from(bps)).map(|band| json!(band)))
                .collect();
            Json(json!({"market":id,"observed_at":observed,"requested_at":at,"bids":book.bids,"asks":book.asks,"metrics":book.metrics(),"depth_bands":depth_bands,"concentration":book.concentration(),"levels_per_side_max":20,"source_revision":revision()})).into_response()
        }
        Ok(Err(e)) => (
            StatusCode::NOT_FOUND,
            Json(ApiError {
                code: "snapshot_unavailable",
                message: e,
            }),
        )
            .into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(ApiError {
                code: "worker_error",
                message: e.to_string(),
            }),
        )
            .into_response(),
    }
}
async fn summary(Path(id): Path<String>, Query(q): Query<SeriesQuery>) -> impl IntoResponse {
    if data_files().is_empty() {
        return empty().into_response();
    }
    let (Some(from), Some(to)) = (q.from, q.to) else {
        return (
            StatusCode::BAD_REQUEST,
            Json(ApiError {
                code: "range_required",
                message: "Provide from and to UTC timestamps".into(),
            }),
        )
            .into_response();
    };
    if let Err(e) = validate_range(&from, &to) {
        return (
            StatusCode::BAD_REQUEST,
            Json(ApiError {
                code: "invalid_range",
                message: e,
            }),
        )
            .into_response();
    }
    let query_id = id.clone();
    let at = to.clone();
    let result = tokio::task::spawn_blocking(move || latest_book(&query_id, &from, &at)).await;
    match result {
        Ok(Ok((observed, book))) => {
            let bands: Vec<Value> = [5, 10, 25, 50, 100, 200]
                .into_iter()
                .filter_map(|bps| book.depth_band(Decimal::from(bps)).map(|band| json!(band)))
                .collect();
            let concentration = book.concentration();
            Json(json!({"market":id,"observed_at":observed,"requested_at":to,"metrics":book.metrics(),"depth_bands":bands,"imbalance_by_levels":{"top_1_quantity":book.imbalance_by_levels(1,false),"top_5_quantity":book.imbalance_by_levels(5,false),"top_10_quantity":book.imbalance_by_levels(10,false),"top_20_quantity":book.imbalance_by_levels(20,false),"top_1_notional":book.imbalance_by_levels(1,true),"top_5_notional":book.imbalance_by_levels(5,true),"top_10_notional":book.imbalance_by_levels(10,true),"top_20_notional":book.imbalance_by_levels(20,true)},"concentration":concentration,"sampled_levels":{"bids":book.bids.len(),"asks":book.asks.len()},"source_revision":revision(),"methodology":"latest backward as-of observation within the requested range"})).into_response()
        }
        Ok(Err(e)) => (
            StatusCode::NOT_FOUND,
            Json(ApiError {
                code: "market_unavailable",
                message: e,
            }),
        )
            .into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(ApiError {
                code: "worker_error",
                message: e.to_string(),
            }),
        )
            .into_response(),
    }
}
async fn depth(Path(id): Path<String>, Query(q): Query<SeriesQuery>) -> impl IntoResponse {
    if data_files().is_empty() {
        return empty().into_response();
    }
    let (Some(from), Some(to)) = (q.from, q.to) else {
        return (
            StatusCode::BAD_REQUEST,
            Json(ApiError {
                code: "range_required",
                message: "Provide from and to UTC timestamps".into(),
            }),
        )
            .into_response();
    };
    if let Err(message) = validate_range(&from, &to) {
        return (
            StatusCode::BAD_REQUEST,
            Json(ApiError {
                code: "invalid_range",
                message,
            }),
        )
            .into_response();
    }
    let query_id = id.clone();
    match tokio::task::spawn_blocking(move || latest_book(&query_id, &from, &to)).await {
        Ok(Ok((observed, book))) => {
            let bands: Vec<Value> = [5, 10, 25, 50, 100, 200]
                .into_iter()
                .filter_map(|bps| book.depth_band(Decimal::from(bps)).map(|x| json!(x)))
                .collect();
            Json(json!({"market":id,"observed_at":observed,"bands":bands,"source_revision":revision()})).into_response()
        }
        Ok(Err(e)) => (
            StatusCode::NOT_FOUND,
            Json(ApiError {
                code: "snapshot_unavailable",
                message: e,
            }),
        )
            .into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(ApiError {
                code: "worker_error",
                message: e.to_string(),
            }),
        )
            .into_response(),
    }
}
async fn concentration(Path(id): Path<String>, Query(q): Query<SeriesQuery>) -> impl IntoResponse {
    if data_files().is_empty() {
        return empty().into_response();
    }
    let (Some(from), Some(to)) = (q.from, q.to) else {
        return (
            StatusCode::BAD_REQUEST,
            Json(ApiError {
                code: "range_required",
                message: "Provide from and to UTC timestamps".into(),
            }),
        )
            .into_response();
    };
    if let Err(message) = validate_range(&from, &to) {
        return (
            StatusCode::BAD_REQUEST,
            Json(ApiError {
                code: "invalid_range",
                message,
            }),
        )
            .into_response();
    }
    let query_id = id.clone();
    match tokio::task::spawn_blocking(move||latest_book(&query_id,&from,&to)).await {
        Ok(Ok((observed,book)))=>Json(json!({"market":id,"observed_at":observed,"concentration":book.concentration(),"source_revision":revision()})).into_response(),
        Ok(Err(e))=>(StatusCode::NOT_FOUND,Json(ApiError{code:"snapshot_unavailable",message:e})).into_response(),
        Err(e)=>(StatusCode::INTERNAL_SERVER_ERROR,Json(ApiError{code:"worker_error",message:e.to_string()})).into_response(),
    }
}
#[derive(Deserialize)]
struct SeriesQuery {
    from: Option<String>,
    to: Option<String>,
    limit: Option<usize>,
}
async fn heatmap(Path(id): Path<String>, Query(q): Query<SeriesQuery>) -> impl IntoResponse {
    if data_files().is_empty() {
        return empty().into_response();
    }
    let (Some(from), Some(to)) = (q.from, q.to) else {
        return (
            StatusCode::BAD_REQUEST,
            Json(ApiError {
                code: "range_required",
                message: "Provide from and to UTC timestamps".into(),
            }),
        )
            .into_response();
    };
    if let Err(e) = validate_range(&from, &to) {
        return (
            StatusCode::BAD_REQUEST,
            Json(ApiError {
                code: "invalid_range",
                message: e,
            }),
        )
            .into_response();
    }
    let query_id = id.clone();
    let cap = q.limit.unwrap_or(1000).clamp(1, 5000);
    let result=tokio::task::spawn_blocking(move||{
        let (venue,coin)=market_predicate(&query_id)?;let c=db()?;
        let sql=format!("WITH ranked AS (SELECT time, to_json(bids) AS bids, to_json(asks) AS asks, row_number() OVER (ORDER BY time) AS rn, count(*) OVER () AS total FROM {} WHERE dex=? AND coin=? AND time >= CAST(? AS TIMESTAMP) AND time <= CAST(? AS TIMESTAMP)), sampled AS (SELECT *, row_number() OVER (PARTITION BY floor((rn-1)*{}*1.0/total) ORDER BY rn) AS bucket_row FROM ranked) SELECT CAST(time AS VARCHAR), bids, asks, CAST(total AS BIGINT) FROM sampled WHERE bucket_row=1 ORDER BY time DESC LIMIT {}",source_sql(),cap,cap);
        let mut stmt=c.prepare(&sql).map_err(|e|e.to_string())?;
        let rows=stmt.query_map(params![venue,coin,from,to],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?,r.get::<_,i64>(3)?))).map_err(|e|e.to_string())?;
        let sampled:Vec<(String,String,String,i64)>=rows.collect::<Result<_,_>>().map_err(|e|e.to_string())?;
        let source_observations=sampled.first().map(|r|r.3).unwrap_or(0);
        let mut points:Vec<Value>=sampled.into_iter().filter_map(|(time,bids,asks,_)|parse_book(&bids,&asks).ok().filter(|book|book.validate().is_ok()).map(|b|json!({"time":time,"midpoint":b.metrics().midpoint,"spread_bps":b.metrics().spread_bps,"imbalance":b.metrics().imbalance,"bids":b.bids.iter().map(|l|json!({"price":l.price,"notional":l.price*l.size})).collect::<Vec<_>>(),"asks":b.asks.iter().map(|l|json!({"price":l.price,"notional":l.price*l.size})).collect::<Vec<_>>()}))).collect();
        points.reverse();Ok::<Value,String>(json!({"market":query_id,"points":points,"observations":points.len(),"source_observations":source_observations,"source_revision":revision(),"cells":"observed snapshot levels only; missing intervals are not interpolated"}))
    }).await;
    match result {
        Ok(Ok(value)) => Json(value).into_response(),
        Ok(Err(e)) => (
            StatusCode::BAD_REQUEST,
            Json(ApiError {
                code: "query_error",
                message: e,
            }),
        )
            .into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(ApiError {
                code: "worker_error",
                message: e.to_string(),
            }),
        )
            .into_response(),
    }
}
async fn simulate(Json(req): Json<SimulationRequest>) -> impl IntoResponse {
    if data_files().is_empty() {
        return empty().into_response();
    }
    let (Some(from), Some(at)) = (req.from.clone(), req.at.clone()) else {
        return (
            StatusCode::BAD_REQUEST,
            Json(ApiError {
                code: "range_required",
                message: "Provide from and at UTC timestamps to bound simulation lookup".into(),
            }),
        )
            .into_response();
    };
    if let Err(e) = validate_range(&from, &at) {
        return (
            StatusCode::BAD_REQUEST,
            Json(ApiError {
                code: "invalid_range",
                message: e,
            }),
        )
            .into_response();
    }
    let market = req.market.clone();
    let lookup = tokio::task::spawn_blocking(move || latest_book(&market, &from, &at)).await;
    let (observed, book) = match lookup {
        Ok(Ok(value)) => value,
        Ok(Err(e)) => {
            return (
                StatusCode::NOT_FOUND,
                Json(ApiError {
                    code: "snapshot_unavailable",
                    message: e,
                }),
            )
                .into_response();
        }
        Err(e) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(ApiError {
                    code: "worker_error",
                    message: e.to_string(),
                }),
            )
                .into_response();
        }
    };
    let size = match Decimal::from_str(&req.size) {
        Ok(x) => x,
        Err(_) => {
            return (
                StatusCode::BAD_REQUEST,
                Json(ApiError {
                    code: "invalid_size",
                    message: "size must be a positive decimal string".into(),
                }),
            )
                .into_response();
        }
    };
    let quote = req.denomination.as_deref() == Some("quote");
    match book.simulate(&req.side,size,quote){Some(result)=>Json(json!({"market":req.market,"observed_at":observed,"units":if quote{"quote notional input; filled quantity in base units"}else{"base quantity"},"result":result,"source_revision":revision(),"caveat":"Static historical snapshot estimate; observed levels only. Not a guarantee of executable liquidity."})).into_response(),None=>(StatusCode::BAD_REQUEST,Json(ApiError{code:"invalid_simulation",message:"side must be buy or sell and size must be positive".into()})).into_response()}
}
async fn simulation_curve(Json(req): Json<CurveRequest>) -> impl IntoResponse {
    if data_files().is_empty() {
        return empty().into_response();
    }
    if let Err(message) = validate_range(&req.from, &req.to) {
        return (
            StatusCode::BAD_REQUEST,
            Json(ApiError {
                code: "invalid_range",
                message,
            }),
        )
            .into_response();
    }
    if !["buy", "sell"].contains(&req.side.as_str())
        || req.quote_sizes.is_empty()
        || req.quote_sizes.len() > 8
    {
        return (
            StatusCode::BAD_REQUEST,
            Json(ApiError {
                code: "invalid_curve",
                message: "side must be buy or sell and quote_sizes must contain 1–8 values".into(),
            }),
        )
            .into_response();
    }
    let sizes: Result<Vec<Decimal>, _> = req
        .quote_sizes
        .iter()
        .map(|s| Decimal::from_str(s))
        .collect();
    let sizes = match sizes {
        Ok(values)
            if values
                .iter()
                .all(|v| *v > Decimal::ZERO && *v <= Decimal::from(1_000_000_000_000u64)) =>
        {
            values
        }
        _ => {
            return (
                StatusCode::BAD_REQUEST,
                Json(ApiError {
                    code: "invalid_curve_sizes",
                    message: "all quote sizes must be positive decimals no larger than 1e12".into(),
                }),
            )
                .into_response();
        }
    };
    let cap = req.max_snapshots.unwrap_or(500).clamp(1, 2000);
    let market = req.market.clone();
    let side = req.side.clone();
    let from = req.from;
    let to = req.to;
    let result = tokio::task::spawn_blocking(move || {
        let (venue, coin) = market_predicate(&market)?;
        let conn = db()?;
        let sql = format!("WITH ranked AS (SELECT time,to_json(bids) AS bids,to_json(asks) AS asks,row_number() OVER(ORDER BY time) AS rn,count(*) OVER() AS total FROM {} WHERE dex=? AND coin=? AND time>=CAST(? AS TIMESTAMP) AND time<=CAST(? AS TIMESTAMP)), sampled AS (SELECT *,row_number() OVER(PARTITION BY floor((rn-1)*{}*1.0/total) ORDER BY rn) AS bucket_row FROM ranked) SELECT CAST(time AS VARCHAR),bids,asks,CAST(total AS BIGINT) FROM sampled WHERE bucket_row=1 ORDER BY time LIMIT {}", source_sql(), cap, cap);
        let mut stmt = conn.prepare(&sql).map_err(|e|e.to_string())?;
        let rows = stmt.query_map(params![venue,coin,from,to], |r| Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?,r.get::<_,i64>(3)?))).map_err(|e|e.to_string())?;
        let rows: Vec<(String,String,String,i64)> = rows.collect::<Result<_,_>>().map_err(|e|e.to_string())?;
        let source_observations = rows.first().map(|r|r.3).unwrap_or(0);
        let sampled_snapshots = rows.len();
        let mut cells = Vec::new();
        let mut by_size: Vec<Vec<(Decimal, bool)>> = vec![Vec::new(); sizes.len()];
        let mut skipped_invalid = 0usize;
        for (time,bids,asks,_) in rows {
            let book = match parse_book(&bids,&asks) {
                Ok(book) if book.validate().is_ok() && book.metrics().midpoint.is_some() => book,
                _ => { skipped_invalid += 1; continue; }
            };
            for (index,size) in sizes.iter().enumerate() {
                let simulation = match book.simulate(&side,*size,true) { Some(x) => x, None => continue };
                if let Some(slip) = simulation.slippage_bps_mid {
                    by_size[index].push((slip, !simulation.partial));
                    cells.push(json!({"time":time.clone(),"quote_size":size,"slippage_bps":slip,"fill_pct":simulation.fill_pct,"partial":simulation.partial,"filled":simulation.filled,"remaining_quote":simulation.remaining}));
                }
            }
        }
        let percentile = |values: &mut Vec<Decimal>, p: usize| -> Option<Decimal> {
            if values.is_empty() { return None; }
            values.sort();
            Some(values[(values.len()-1)*p/100])
        };
        let mut summaries = Vec::new();
        for (index, observations) in by_size.into_iter().enumerate() {
            let mut complete: Vec<Decimal> = observations.iter().filter(|(_,full)|*full).map(|(slip,_)|*slip).collect();
            let valid = observations.len();
            let full = observations.iter().filter(|(_,full)|*full).count();
            let median = percentile(&mut complete,50);
            let p90 = percentile(&mut complete,90);
            let p95 = percentile(&mut complete,95);
            let worst = complete.last().copied();
            summaries.push(json!({"quote_size":sizes[index],"valid_snapshots":valid,"complete_snapshots":full,"incomplete_snapshots":valid-full,"full_fill_pct":if valid==0 {None} else {Some(Decimal::from(full)*Decimal::from(100)/Decimal::from(valid))},"median_slippage_bps":median,"p90_slippage_bps":p90,"p95_slippage_bps":p95,"worst_complete_slippage_bps":worst}));
        }
        Ok::<Value,String>(json!({"market":market,"side":side,"quote_sizes":sizes,"source_observations":source_observations,"sampled_snapshots":sampled_snapshots,"invalid_or_one_sided_skipped":skipped_invalid,"summaries":summaries,"cells":cells,"sampling":"uniformly sampled source observations; gaps remain absent","complete_case_statistics":true,"source_revision":revision()}))
    }).await;
    match result {
        Ok(Ok(value)) => Json(value).into_response(),
        Ok(Err(message)) => (
            StatusCode::NOT_FOUND,
            Json(ApiError {
                code: "curve_unavailable",
                message,
            }),
        )
            .into_response(),
        Err(error) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(ApiError {
                code: "worker_error",
                message: error.to_string(),
            }),
        )
            .into_response(),
    }
}
async fn compare(Json(req): Json<CompareRequest>) -> impl IntoResponse {
    if data_files().is_empty() {
        return empty().into_response();
    }
    if let Err(message) = validate_range(&req.from, &req.to) {
        return (
            StatusCode::BAD_REQUEST,
            Json(ApiError {
                code: "invalid_range",
                message,
            }),
        )
            .into_response();
    }
    let markets: Vec<String> = req
        .markets
        .into_iter()
        .collect::<std::collections::BTreeSet<_>>()
        .into_iter()
        .collect();
    if markets.is_empty() || markets.len() > 5 {
        return (
            StatusCode::BAD_REQUEST,
            Json(ApiError {
                code: "invalid_markets",
                message: "Select between one and five venue-prefixed markets".into(),
            }),
        )
            .into_response();
    }
    let quote_size = match Decimal::from_str(&req.quote_size) {
        Ok(v) if v > Decimal::ZERO && v <= Decimal::from(1_000_000_000_000u64) => v,
        _ => {
            return (
                StatusCode::BAD_REQUEST,
                Json(ApiError {
                    code: "invalid_quote_size",
                    message: "quote_size must be positive and no larger than 1e12".into(),
                }),
            )
                .into_response();
        }
    };
    let cap = req.max_snapshots.unwrap_or(500).clamp(1, 1000);
    let from = req.from;
    let to = req.to;
    let result = tokio::task::spawn_blocking(move || {
        let conn = db()?;
        let mut reports = Vec::new();
        let mut common: Option<std::collections::BTreeSet<String>> = None;
        for market in &markets {
            let (venue, coin) = market_predicate(market)?;
            let sql = format!("WITH ranked AS (SELECT time,to_json(bids) AS bids,to_json(asks) AS asks,row_number() OVER(ORDER BY time) AS rn,count(*) OVER() AS total FROM {} WHERE dex=? AND coin=? AND time>=CAST(? AS TIMESTAMP) AND time<=CAST(? AS TIMESTAMP)), sampled AS (SELECT *,row_number() OVER(PARTITION BY floor((rn-1)*{}*1.0/total) ORDER BY rn) AS bucket_row FROM ranked) SELECT CAST(time AS VARCHAR),bids,asks,CAST(total AS BIGINT) FROM sampled WHERE bucket_row=1 ORDER BY time", source_sql(), cap);
            let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
            let rows = stmt.query_map(params![venue,coin,from,to], |r| Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?,r.get::<_,i64>(3)?))).map_err(|e|e.to_string())?;
            let rows: Vec<(String,String,String,i64)> = rows.collect::<Result<_,_>>().map_err(|e|e.to_string())?;
            let source_observations = rows.first().map(|x| x.3).unwrap_or(0);
            let mut spreads=Vec::new(); let mut bids=Vec::new(); let mut asks=Vec::new(); let mut imbalances=Vec::new(); let mut bid_hhi=Vec::new(); let mut ask_hhi=Vec::new(); let mut buy_slips=Vec::new(); let mut sell_slips=Vec::new(); let mut buy_full=0usize; let mut sell_full=0usize;
            let mut timestamps=std::collections::BTreeSet::new();
            for (time,bids_json,asks_json,_) in rows {
                let book=match parse_book(&bids_json,&asks_json) {Ok(b) if b.validate().is_ok()&&b.metrics().midpoint.is_some()=>b,_=>continue};
                let m=book.metrics(); timestamps.insert(time);
                if let Some(v)=m.spread_bps{spreads.push(v)} bids.push(m.bid_notional); asks.push(m.ask_notional); if let Some(v)=m.imbalance{imbalances.push(v)}
                let c=book.concentration();
                if let Some(v)=c.bids.hhi{bid_hhi.push(v)}
                if let Some(v)=c.asks.hhi{ask_hhi.push(v)}
                if let Some(s)=book.simulate("buy",quote_size,true){
                    if !s.partial{buy_full+=1}
                    if let Some(v)=s.slippage_bps_mid{buy_slips.push(v)}
                }
                if let Some(s)=book.simulate("sell",quote_size,true){
                    if !s.partial{sell_full+=1}
                    if let Some(v)=s.slippage_bps_mid{sell_slips.push(v)}
                }
            }
            common=Some(match common {None=>timestamps,Some(previous)=>previous.intersection(&timestamps).cloned().collect()});
            let observations=spreads.len();
            let median=|values:&mut Vec<Decimal>|->Option<Decimal>{if values.is_empty(){return None}values.sort();Some(values[(values.len()-1)/2])};
            let median_spread=median(&mut spreads);
            let center=median_spread.unwrap_or(Decimal::ZERO);
            let mut deviations:Vec<Decimal>=spreads.iter().map(|v|(*v-center).abs()).collect();
            let spread_mad=median(&mut deviations);
            reports.push(json!({"market":market,"source_observations":source_observations,"observations":observations,"median_spread_bps":median_spread,"spread_mad_bps":spread_mad,"median_bid_notional":median(&mut bids),"median_ask_notional":median(&mut asks),"median_imbalance":median(&mut imbalances),"median_buy_slippage_bps":median(&mut buy_slips),"median_sell_slippage_bps":median(&mut sell_slips),"buy_full_fill_pct":if observations==0{None}else{Some(Decimal::from(buy_full)*Decimal::from(100)/Decimal::from(observations))},"sell_full_fill_pct":if observations==0{None}else{Some(Decimal::from(sell_full)*Decimal::from(100)/Decimal::from(observations))},"median_bid_hhi":median(&mut bid_hhi),"median_ask_hhi":median(&mut ask_hhi),"aligned_observations":common.as_ref().map_or(0,|v|v.len()),"quote_size":quote_size,"quote_units":"source quote units; no FX conversion"}));
        }
        Ok::<Value,String>(json!({"reports":reports,"aligned_observations":common.map_or(0,|v|v.len()),"alignment":"exact overlapping valid source timestamps","sampling":"uniformly sampled source observations per market","source_revision":revision()}))
    }).await;
    match result {
        Ok(Ok(value)) => Json(value).into_response(),
        Ok(Err(message)) => (
            StatusCode::NOT_FOUND,
            Json(ApiError {
                code: "comparison_unavailable",
                message,
            }),
        )
            .into_response(),
        Err(error) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(ApiError {
                code: "worker_error",
                message: error.to_string(),
            }),
        )
            .into_response(),
    }
}
async fn openapi() -> Json<Value> {
    Json(
        json!({"openapi":"3.1.0","info":{"title":"DepthLens API","version":"1.0.0"},"servers":[{"url":"/api/v1"}],"paths":{"/health":{"get":{"summary":"Service readiness"}},"/dataset":{"get":{"summary":"Dataset revision and schema"}},"/dataset/coverage":{"get":{"summary":"Local partition coverage"}},"/venues":{"get":{"summary":"Discover venues present in the local market catalog"}},"/markets":{"get":{"summary":"Discover venue:coin markets"}},"/markets/{id}/summary":{"get":{"summary":"Snapshot metrics, depth bands and concentration"}},"/markets/{id}/depth":{"get":{"summary":"Observed quantity and notional in midpoint basis-point bands"}},"/markets/{id}/concentration":{"get":{"summary":"Top-level observed liquidity concentration"}},"/markets/{id}/orderbook":{"get":{"summary":"Backward as-of order book; bounded by requested dates"}},"/markets/{id}/heatmap":{"get":{"summary":"Bounded observed snapshot series"}},"/simulation/market-order":{"post":{"summary":"Deterministic static-book market order estimate"}},"/simulation/curve":{"post":{"summary":"Historical slippage surface across bounded snapshots and quote sizes"}},"/compare":{"post":{"summary":"Compare bounded observed metrics and exact overlapping timestamps across markets"}}}}),
    )
}
#[tokio::main]
async fn main() {
    tracing_subscriber::fmt().with_env_filter("info").init();
    let app = Router::new()
        .route("/api/v1/health", get(health))
        .route("/api/v1/dataset", get(dataset))
        .route("/api/v1/dataset/coverage", get(coverage))
        .route("/api/v1/markets", get(markets))
        .route("/api/v1/venues", get(venues))
        .route("/api/v1/markets/{id}/summary", get(summary))
        .route("/api/v1/markets/{id}/depth", get(depth))
        .route("/api/v1/markets/{id}/concentration", get(concentration))
        .route("/api/v1/markets/{id}/orderbook", get(orderbook))
        .route("/api/v1/markets/{id}/heatmap", get(heatmap))
        .route("/api/v1/simulation/market-order", post(simulate))
        .route("/api/v1/simulation/curve", post(simulation_curve))
        .route("/api/v1/compare", post(compare))
        .route("/openapi.json", get(openapi))
        .layer(CompressionLayer::new())
        .layer(CorsLayer::permissive())
        .layer(TimeoutLayer::with_status_code(
            StatusCode::REQUEST_TIMEOUT,
            Duration::from_secs(30),
        ))
        .layer(TraceLayer::new_for_http());
    let addr = std::env::var("API_ADDR").unwrap_or_else(|_| "127.0.0.1:8080".into());
    let listener = tokio::net::TcpListener::bind(&addr)
        .await
        .expect("API bind");
    println!("DepthLens API listening on http://{addr}");
    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await
        .expect("API server");
}
