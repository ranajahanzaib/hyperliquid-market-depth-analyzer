use clap::{Parser, Subcommand};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    path::{Path, PathBuf},
    time::SystemTime,
};

const API: &str = "https://huggingface.co/api/datasets/Hydromancer/hyperliquid-reservoir/tree/main/orderbooks_perps?recursive=true&expand=false&limit=1000";
const RAW: &str = "data/raw/orderbooks_perps";

#[derive(Parser)]
#[command(
    name = "depthlens-data",
    about = "Selective Hyperliquid order-book archive acquisition"
)]
struct Args {
    #[command(subcommand)]
    command: Command,
}
#[derive(Subcommand)]
enum Command {
    Discover,
    /// Download a single real daily Parquet shard for an immediate local quickstart.
    Sample {
        #[arg(long, default_value = "2026-11-17")]
        date: String,
        #[arg(long, default_value_t = 100_000_000)]
        max_bytes: u64,
    },
    /// Download only daily source shards within this inclusive date range.
    Ingest {
        #[arg(long)]
        from: String,
        #[arg(long)]
        to: String,
        #[arg(long, default_value_t = 2_000_000_000)]
        max_bytes: u64,
    },
    /// Inspect and validate the actual local Parquet footer schema.
    Inspect {
        #[arg(long)]
        file: Option<PathBuf>,
    },
    Aggregate,
    Benchmark,
}
#[derive(Debug, Deserialize, Serialize, Clone)]
struct Entry {
    path: String,
    size: u64,
    oid: String,
    #[serde(default)]
    lfs: Option<Lfs>,
}
#[derive(Debug, Deserialize, Serialize, Clone)]
struct Lfs {
    oid: String,
    size: u64,
}
#[derive(Debug, Serialize, Deserialize)]
struct Manifest {
    source: String,
    revision: String,
    ingested_at_utc: String,
    files: Vec<FileRecord>,
}
#[derive(Debug, Serialize, Deserialize)]
struct FileRecord {
    path: String,
    size: u64,
    sha256: String,
    source_oid: String,
    schema_fingerprint: String,
    status: String,
}

async fn listing() -> Result<Vec<Entry>, Box<dyn std::error::Error>> {
    let client = reqwest::Client::new();
    let response = client.get(API).send().await?;
    if !response.status().is_success() {
        return Err(format!("Hugging Face discovery failed: {}", response.status()).into());
    }
    Ok(response
        .json::<Vec<Entry>>()
        .await?
        .into_iter()
        .filter(|e| e.path.ends_with(".parquet"))
        .collect())
}
async fn run() -> Result<(), Box<dyn std::error::Error>> {
    let args = Args::parse();
    match args.command {
        Command::Discover => {
            let entries = listing().await?;
            println!(
                "{{\"dataset\":\"Hydromancer/hyperliquid-reservoir\",\"subset\":\"orderbooks_perps\",\"files\":{},\"schema\":\"coin:string,dex:string,time:timestamp[us,UTC],block_time_ms:int64,block_number:uint64,bids:list<struct<px:string,sz:string,n:uint32>>,asks:list<struct<px:string,sz:string,n:uint32>>\"}}",
                entries.len()
            );
            for e in entries {
                println!(
                    "{}\t{}\t{}",
                    e.path,
                    e.size,
                    e.lfs.map(|x| x.oid).unwrap_or(e.oid)
                );
            }
        }
        Command::Sample { date, max_bytes } => {
            download(vec![date], max_bytes).await?;
        }
        Command::Ingest {
            from,
            to,
            max_bytes,
        } => {
            let start = chrono::NaiveDate::parse_from_str(&from, "%Y-%m-%d")?;
            let end = chrono::NaiveDate::parse_from_str(&to, "%Y-%m-%d")?;
            if start > end {
                return Err("--from must be on or before --to".into());
            }
            let mut dates = Vec::new();
            let mut date = start;
            while date <= end {
                dates.push(date.to_string());
                date = date.succ_opt().ok_or("date range overflow")?;
            }
            download(dates, max_bytes).await?;
        }
        Command::Inspect { file } => {
            let path = match file {
                Some(p) => p,
                None => std::fs::read_dir(RAW)?
                    .filter_map(Result::ok)
                    .map(|e| e.path())
                    .filter(|p| p.extension().is_some_and(|x| x == "parquet"))
                    .max()
                    .ok_or("no local Parquet shard; run data:sample first")?,
            };
            let schema = inspect_parquet(&path)?;
            for (name, kind) in &schema {
                println!("{name}\t{kind}");
            }
            println!(
                "schema_fingerprint\t{}",
                hex::encode(Sha256::digest(serde_json::to_vec(&schema)?))
            );
        }
        Command::Aggregate => println!(
            "No aggregates are produced until Parquet shards are available; the API computes snapshot metrics on demand."
        ),
        Command::Benchmark => println!(
            "No benchmark run: ingest a representative shard first. Query timing is exposed by the API when data is present."
        ),
    }
    Ok(())
}
async fn download(dates: Vec<String>, max_bytes: u64) -> Result<(), Box<dyn std::error::Error>> {
    let entries = listing().await?;
    let selected: Vec<Entry> = dates
        .iter()
        .map(|d| format!("orderbooks_perps_{d}.parquet"))
        .filter_map(|filename| {
            entries
                .iter()
                .find(|e| e.path.ends_with(&filename))
                .cloned()
        })
        .collect();
    if selected.len() != dates.len() {
        return Err("One or more dates are absent from the published source listing".into());
    }
    let estimate: u64 = selected.iter().map(|e| e.size).sum();
    if estimate > max_bytes {
        return Err(format!(
            "Selected download is {estimate} bytes, above the configured {max_bytes}-byte budget"
        )
        .into());
    }
    std::fs::create_dir_all(RAW)?;
    let revision =
        reqwest::get("https://huggingface.co/api/datasets/Hydromancer/hyperliquid-reservoir")
            .await?
            .json::<serde_json::Value>()
            .await?["sha"]
            .as_str()
            .unwrap_or("unknown")
            .to_string();
    let mut manifest = Manifest {
        source: "https://huggingface.co/datasets/Hydromancer/hyperliquid-reservoir".into(),
        revision,
        ingested_at_utc: chrono::DateTime::<chrono::Utc>::from(SystemTime::now()).to_rfc3339(),
        files: vec![],
    };
    let client = reqwest::Client::new();
    let mut catalog_files = Vec::new();
    for entry in selected {
        let filename = entry.path.rsplit('/').next().ok_or("invalid source path")?;
        let target = PathBuf::from(RAW).join(filename);
        let part = target.with_extension("parquet.part");
        let expected = entry.lfs.as_ref().map(|l| l.size).unwrap_or(entry.size);
        if target.exists() && target.metadata()?.len() == expected {
            let hash = hash_file(&target)?;
            if entry.lfs.as_ref().is_some_and(|l| l.oid != hash) {
                return Err(format!("Cached SHA-256 mismatch for {}", entry.path).into());
            }
            let schema = inspect_parquet(&target)?;
            let fingerprint = hex::encode(Sha256::digest(serde_json::to_vec(&schema)?));
            manifest.files.push(FileRecord {
                path: entry.path,
                size: expected,
                sha256: hash,
                source_oid: entry.lfs.map(|l| l.oid).unwrap_or(entry.oid),
                schema_fingerprint: fingerprint,
                status: "cached_verified".into(),
            });
            catalog_files.push(target.clone());
            continue;
        }
        let mut existing = part.metadata().map(|m| m.len()).unwrap_or(0);
        if existing == expected {
            let hash = hash_file(&part)?;
            if entry.lfs.as_ref().is_some_and(|l| l.oid != hash) {
                return Err(format!("Cached partial SHA-256 mismatch for {}", entry.path).into());
            }
            let schema = inspect_parquet(&part)?;
            let fingerprint = hex::encode(Sha256::digest(serde_json::to_vec(&schema)?));
            std::fs::rename(&part, &target)?;
            manifest.files.push(FileRecord {
                path: entry.path,
                size: expected,
                sha256: hash,
                source_oid: entry.lfs.map(|l| l.oid).unwrap_or(entry.oid),
                schema_fingerprint: fingerprint,
                status: "resumed_partial_and_validated".into(),
            });
            catalog_files.push(target);
            continue;
        }
        if existing > expected {
            std::fs::remove_file(&part)?;
            existing = 0;
        }
        let url = format!(
            "https://huggingface.co/datasets/Hydromancer/hyperliquid-reservoir/resolve/{}/{}",
            manifest.revision, entry.path
        );
        let mut req = client.get(url);
        if existing > 0 {
            req = req.header(reqwest::header::RANGE, format!("bytes={existing}-"));
        }
        let mut response = req.send().await?;
        if !response.status().is_success() {
            return Err(
                format!("Download failed for {}: {}", entry.path, response.status()).into(),
            );
        }
        let append = existing > 0 && response.status() == reqwest::StatusCode::PARTIAL_CONTENT;
        if existing > 0 && !append {
            std::fs::remove_file(&part)?;
        }
        let mut file = if append {
            std::fs::OpenOptions::new().append(true).open(&part)?
        } else {
            std::fs::File::create(&part)?
        };
        while let Some(chunk) = response.chunk().await? {
            use std::io::Write;
            file.write_all(&chunk)?;
        }
        drop(file);
        let actual = part.metadata()?.len();
        if actual != expected {
            return Err(format!("Integrity size mismatch for {}: expected {expected}, received {actual}; partial is retained for resume",entry.path).into());
        }
        let sha = hash_file(&part)?;
        if let Some(lfs) = &entry.lfs
            && sha != lfs.oid
        {
            return Err(format!("SHA-256 mismatch for {}", entry.path).into());
        }
        let schema = inspect_parquet(&part)?;
        let fingerprint = hex::encode(Sha256::digest(serde_json::to_vec(&schema)?));
        std::fs::rename(&part, &target)?;
        manifest.files.push(FileRecord {
            path: entry.path,
            size: actual,
            sha256: sha,
            source_oid: entry.lfs.map(|l| l.oid).unwrap_or(entry.oid),
            schema_fingerprint: fingerprint,
            status: "downloaded_and_validated".into(),
        });
        catalog_files.push(target);
    }
    update_market_catalog(&catalog_files)?;
    std::fs::write("data/manifest.json", serde_json::to_vec_pretty(&manifest)?)?;
    println!(
        "Downloaded or verified {} source shard(s); source revision {}",
        manifest.files.len(),
        manifest.revision
    );
    Ok(())
}
#[derive(Debug, Serialize, Deserialize)]
struct MarketRecord {
    id: String,
    venue: String,
    coin: String,
}
fn update_market_catalog(files: &[PathBuf]) -> Result<(), Box<dyn std::error::Error>> {
    let mut catalog = std::collections::BTreeMap::<String, MarketRecord>::new();
    if let Ok(existing) = std::fs::read("data/market_catalog.json") {
        for row in serde_json::from_slice::<Vec<MarketRecord>>(&existing)? {
            catalog.insert(row.id.clone(), row);
        }
    }
    let conn = duckdb::Connection::open_in_memory()?;
    for file in files {
        let mut stmt = conn.prepare("SELECT DISTINCT dex, coin FROM read_parquet(?)")?;
        let path = file.to_string_lossy().to_string();
        let rows = stmt.query_map(duckdb::params![path], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })?;
        for row in rows {
            let (venue, coin) = row?;
            let id = format!("{venue}:{coin}");
            catalog.insert(id.clone(), MarketRecord { id, venue, coin });
        }
    }
    std::fs::write(
        "data/market_catalog.json",
        serde_json::to_vec_pretty(&catalog.into_values().collect::<Vec<_>>())?,
    )?;
    Ok(())
}
fn inspect_parquet(path: &Path) -> Result<Vec<(String, String)>, Box<dyn std::error::Error>> {
    let c = duckdb::Connection::open_in_memory()?;
    let mut s = c.prepare("DESCRIBE SELECT * FROM read_parquet(?)")?;
    let p = path.to_string_lossy().to_string();
    let rows = s.query_map(duckdb::params![p], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
    })?;
    let schema: Vec<(String, String)> = rows.collect::<Result<_, _>>()?;
    let expected = [
        "coin",
        "dex",
        "time",
        "block_time_ms",
        "block_number",
        "bids",
        "asks",
    ];
    let actual: Vec<&str> = schema.iter().map(|x| x.0.as_str()).collect();
    if actual != expected {
        return Err(format!("Unexpected order-book fields: {actual:?}").into());
    }
    for name in ["bids", "asks"] {
        let kind = schema
            .iter()
            .find(|x| x.0 == name)
            .map(|x| x.1.to_uppercase())
            .unwrap_or_default();
        if !kind.contains("STRUCT") || !["PX", "SZ", "N"].iter().all(|field| kind.contains(field)) {
            return Err(format!("Invalid nested {name} level schema: {kind}").into());
        }
    }
    Ok(schema)
}
fn hash_file(path: &PathBuf) -> Result<String, Box<dyn std::error::Error>> {
    use std::io::Read;
    let mut f = std::fs::File::open(path)?;
    let mut h = Sha256::new();
    let mut buf = [0u8; 1024 * 1024];
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(hex::encode(h.finalize()))
}
#[tokio::main]
async fn main() {
    if let Err(e) = run().await {
        eprintln!("error: {e}");
        std::process::exit(1);
    }
}
