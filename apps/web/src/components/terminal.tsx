"use client";

import { fmt, money, stamp } from "@/lib/format";
import {
  computeBookDiff,
  computeSimulatedConsumedPrices,
  enrichLadderLevels,
  sortLadderLevels,
  type LadderMode,
  type LadderSortKey,
  type OrderBookSnapshot,
  type SortDirection,
} from "@/lib/orderbook-utils";
import {
  buildReplayStateExport,
  detectObservationGaps,
  type ReplayBookmark,
} from "@/lib/replay-utils";
import { useQuery } from "@tanstack/react-query";
import { tableFeatures, useTable, type ColumnDef } from "@tanstack/react-table";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Bookmark,
  BookOpen,
  ChartNoAxesCombined,
  ChevronDown,
  CircleHelp,
  Command,
  Database,
  Download,
  Expand,
  Gauge,
  GitCompareArrows,
  Layers3,
  Menu,
  Moon,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  Search,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Waves,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

const API = (
  process.env.NEXT_PUBLIC_API_URL ?? "http://127.0.0.1:8080/api/v1"
).replace(/\/$/, "");
const sections = [
  {
    id: "overview",
    label: "Market overview",
    icon: ChartNoAxesCombined,
    href: "/",
  },
  { id: "heatmap", label: "Liquidity heatmap", icon: Waves, href: "/heatmap" },
  { id: "orderbook", label: "Order book", icon: BookOpen, href: "/orderbook" },
  {
    id: "simulator",
    label: "Slippage simulator",
    icon: Gauge,
    href: "/simulator",
  },
  {
    id: "compare",
    label: "Market comparison",
    icon: GitCompareArrows,
    href: "/compare",
  },
  {
    id: "intelligence",
    label: "Liquidity intelligence",
    icon: Sparkles,
    href: "/intelligence",
  },
  { id: "replay", label: "Historical replay", icon: Play, href: "/replay" },
  { id: "data", label: "Dataset explorer", icon: Database, href: "/data" },
];
const infoSections = [
  {
    id: "methodology",
    label: "Methodology",
    icon: CircleHelp,
    href: "/methodology",
  },
  { id: "settings", label: "Settings", icon: Settings2, href: "/settings" },
];
type Market = { id: string; venue: string; coin: string };
type Level = { price: string; size: string; orders: number };
type Metrics = {
  midpoint: string | null;
  spread: string | null;
  spread_bps: string | null;
  bid_notional: string;
  ask_notional: string;
  imbalance: string | null;
  microprice: string | null;
  bid_levels_observed: number;
  ask_levels_observed: number;
  bid_quantity: string;
  ask_quantity: string;
  combined_notional: string;
  average_order_size: string | null;
  outermost_bid_distance_bps: string | null;
  outermost_ask_distance_bps: string | null;
  microprice_minus_midpoint: string | null;
};
type DepthBand = {
  bps: string;
  bid_quantity: string;
  ask_quantity: string;
  bid_notional: string;
  ask_notional: string;
  bid_boundary_beyond_observed: boolean;
  ask_boundary_beyond_observed: boolean;
};
type SideConcentration = {
  levels_observed: number;
  total_notional: string;
  largest_level_share: string | null;
  top_three_share: string | null;
  top_five_share: string | null;
  hhi: string | null;
  notional_weighted_distance_bps: string | null;
};
type BookData = {
  market: string;
  observed_at: string;
  requested_at?: string | null;
  bids: Level[];
  asks: Level[];
  metrics: Metrics;
  depth_bands: DepthBand[];
  concentration: {
    midpoint: string | null;
    bids: SideConcentration;
    asks: SideConcentration;
    scope: string;
  };
};
type Point = {
  time: string;
  midpoint: string | null;
  spread_bps: string | null;
  imbalance: string | null;
  bids: { price: string; notional: string }[];
  asks: { price: string; notional: string }[];
};
type CurveSummary = {
  quote_size: string;
  valid_snapshots: number;
  complete_snapshots: number;
  incomplete_snapshots: number;
  full_fill_pct: string | null;
  median_slippage_bps: string | null;
  p90_slippage_bps: string | null;
  p95_slippage_bps: string | null;
  worst_complete_slippage_bps: string | null;
};
type CurveCell = {
  time: string;
  quote_size: string;
  slippage_bps: string;
  fill_pct: string;
  partial: boolean;
};
type Dataset = {
  source: string;
  subset: string;
  revision: string;
  files: number;
  storage_bytes: number;
  status: string;
  schema: Record<string, string>;
};
async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const r = await fetch(url, { signal, cache: "no-store" });
  if (!r.ok)
    throw new Error(
      (await r.json().catch(() => null))?.message ?? `API returned ${r.status}`,
    );
  return r.json() as Promise<T>;
}

function Heatmap({
  points,
  onSelect,
  compact = false,
  intensityScale = "log",
  palette = "standard",
}: {
  points: Point[];
  onSelect?: (p: Point) => void;
  compact?: boolean;
  intensityScale?: string;
  palette?: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{
    x: number;
    y: number;
    point: Point;
  } | null>(null);
  const [viewportScale, setViewportScale] = useState(1);
  const draw = useCallback(() => {
    const el = canvas.current;
    const box = wrap.current;
    if (!el || !box) return;
    const rect = box.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    el.width = Math.max(1, rect.width * dpr);
    el.height = Math.max(1, rect.height * dpr);
    el.style.width = `${rect.width}px`;
    el.style.height = `${rect.height}px`;
    const ctx = el.getContext("2d");
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, rect.width, rect.height);
    const left = 58,
      right = 14,
      top = 14,
      bottom = 28,
      width = rect.width - left - right,
      height = rect.height - top - bottom;
    const valid = points.filter((p) => Number(p.midpoint));
    if (!valid.length) {
      ctx.fillStyle = "#818c9a";
      ctx.font = "13px sans-serif";
      ctx.fillText(
        "No observed snapshots in this window",
        left,
        rect.height / 2,
      );
      return;
    }
    const prices = valid
      .flatMap((p) => [
        ...p.bids.map((x) => Number(x.price)),
        ...p.asks.map((x) => Number(x.price)),
      ])
      .filter(Number.isFinite);
    let lo = Math.min(...prices),
      hi = Math.max(...prices);
    if (lo === hi) {
      lo *= 0.999;
      hi *= 1.001;
    }
    const pad = (hi - lo) * 0.14;
    lo -= pad;
    hi += pad;
    const max =
      valid
        .flatMap((p) => [...p.bids, ...p.asks].map((x) => Number(x.notional)))
        .filter(Number.isFinite)
        .sort((a, b) => a - b)[Math.floor(valid.length * 4)] || 1;
    ctx.strokeStyle = "#26303c";
    ctx.lineWidth = 1;
    ctx.fillStyle = "#748192";
    ctx.font = "11px ui-monospace, monospace";
    for (let i = 0; i <= 4; i++) {
      const y = top + (height * i) / 4;
      ctx.beginPath();
      ctx.moveTo(left, y);
      ctx.lineTo(rect.width - right, y);
      ctx.stroke();
      ctx.fillText(fmt(hi - ((hi - lo) * i) / 4, 4), 4, y + 4);
    }
    const cellW = Math.max(1, (width / valid.length) * viewportScale);
    valid.forEach((p, i) => {
      const x = left + (i * width) / valid.length;
      [
        ...p.bids.map((v) => ({ ...v, side: "bid" })),
        ...p.asks.map((v) => ({ ...v, side: "ask" })),
      ].forEach((v) => {
        const price = Number(v.price),
          qty = Number(v.notional),
          y = top + ((hi - price) / (hi - lo)) * height;
        const intensity =
          intensityScale === "linear"
            ? qty / max
            : Math.log1p(qty) / Math.log1p(max);
        const alpha = Math.max(0.12, Math.min(0.92, intensity * 0.9));
        ctx.fillStyle =
          palette === "accessible"
            ? v.side === "bid"
              ? `rgba(90,220,190,${alpha})`
              : `rgba(255,190,70,${alpha})`
            : v.side === "bid"
              ? `rgba(45,212,191,${alpha})`
              : `rgba(248,113,113,${alpha})`;
        ctx.fillRect(x, y - 2, cellW + 1, 4);
      });
    });
    ctx.beginPath();
    ctx.strokeStyle = "#e9edf4";
    ctx.lineWidth = 1.7;
    valid.forEach((p, i) => {
      const x = left + ((i + 0.5) * width) / valid.length,
        y = top + ((hi - Number(p.midpoint)) / (hi - lo)) * height;
      if (i) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
    });
    ctx.stroke();
    ctx.fillStyle = "#7f8b9b";
    for (let i = 0; i < 3; i++) {
      const p = valid[Math.floor(((valid.length - 1) * i) / 2)];
      if (p)
        ctx.fillText(
          new Date(
            p.time.endsWith("Z") ? p.time : `${p.time}Z`,
          ).toLocaleTimeString("en-GB", {
            timeZone: "UTC",
            hour: "2-digit",
            minute: "2-digit",
          }),
          left + (width * i) / 2,
          rect.height - 6,
        );
    }
  }, [points, intensityScale, palette, viewportScale]);
  useEffect(() => {
    draw();
    const ro = new ResizeObserver(draw);
    if (wrap.current) ro.observe(wrap.current);
    return () => ro.disconnect();
  }, [draw]);
  const move = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const valid = points.filter((p) => Number(p.midpoint));
    if (!valid.length) return;
    const i = Math.min(
      valid.length - 1,
      Math.max(
        0,
        Math.floor(((e.clientX - r.left - 58) / (r.width - 72)) * valid.length),
      ),
    );
    setHover({ x: e.clientX - r.left, y: e.clientY - r.top, point: valid[i] });
  };
  return (
    <div className={`heat-wrap ${compact ? "heat-compact" : ""}`} ref={wrap}>
      <canvas
        ref={canvas}
        aria-label="Historical observed order-book liquidity heatmap"
        role="img"
        onMouseMove={move}
        onMouseLeave={() => setHover(null)}
        onClick={() => hover && onSelect?.(hover.point)}
        onWheel={(e) => {
          if (e.deltaY < 0) setViewportScale((v) => Math.min(4, v * 1.12));
          else setViewportScale((v) => Math.max(0.5, v / 1.12));
        }}
      />
      {hover && (
        <div
          className="chart-tooltip"
          style={{
            left: Math.min(hover.x + 12, window.innerWidth - 190),
            top: Math.max(hover.y - 66, 8),
          }}
        >
          <b>{stamp(hover.point.time)}</b>
          <span>
            Midpoint <strong>{money(hover.point.midpoint)}</strong>
          </span>
          <span>
            Spread <strong>{fmt(hover.point.spread_bps, 3)} bps</strong>
          </span>
          <small>Click to inspect this observed snapshot</small>
        </div>
      )}
    </div>
  );
}

function Metric({
  label,
  value,
  unit,
  tone,
  note,
}: {
  label: string;
  value: string;
  unit?: string;
  tone?: string;
  note?: string;
}) {
  return (
    <div className="metric">
      <div className="metric-label">
        {label}
        <span className="info-dot" title={note ?? label}>
          i
        </span>
      </div>
      <div className={`metric-value mono ${tone ?? ""}`}>
        {value}
        <small>{unit}</small>
      </div>
      {note && <div className="metric-note">{note}</div>}
    </div>
  );
}
function Panel({
  title,
  kicker,
  action,
  children,
  className = "",
}: {
  title: string;
  kicker?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`panel ${className}`}>
      <div className="panel-head">
        <div>
          <div className="panel-title">{title}</div>
          {kicker && <div className="panel-kicker">{kicker}</div>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

export default function Terminal({ section }: { section: string }) {
  const path = usePathname();
  const router = useRouter();
  const search = useSearchParams();
  const active = section === "" ? "overview" : section;
  const title =
    sections.find((x) => x.id === active)?.label ??
    infoSections.find((x) => x.id === active)?.label ??
    "Market overview";
  const [market, setMarket] = useState(search.get("market") ?? "");
  const [book, setBook] = useState<BookData | null>(null);
  const [points, setPoints] = useState<Point[]>([]);
  const [from, setFrom] = useState(search.get("from") ?? "2026-11-01");
  const [to, setTo] = useState(search.get("to") ?? "2026-11-17");
  const [apiError, setApiError] = useState("");
  const [query, setQuery] = useState("");
  const [side, setSide] = useState("buy");
  const [size, setSize] = useState("10000");
  const [denom, setDenom] = useState("quote");
  const [simulation, setSimulation] = useState<Record<string, unknown> | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [selectedAt, setSelectedAt] = useState("");
  const [playing, setPlaying] = useState(false);
  const [replaySpeed, setReplaySpeed] = useState(1);
  const [replayIndex, setReplayIndex] = useState(0);
  const [heatScale, setHeatScale] = useState("log");
  const [palette, setPalette] = useState("standard");
  const [fullscreen, setFullscreen] = useState(false);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const metaQuery = useQuery({
    queryKey: ["dataset", "markets"],
    queryFn: async () =>
      Promise.all([
        getJson<Dataset>(`${API}/dataset`),
        getJson<{ markets: Market[] }>(`${API}/markets`),
      ]),
  });
  const dataset = metaQuery.data?.[0] ?? null;
  const markets = useMemo(
    () => metaQuery.data?.[1].markets ?? [],
    [metaQuery.data],
  );
  const loading = metaQuery.isLoading;
  const venue = market.split(":")[0] ?? "";
  const picked = markets.find((m) => m.id === market);
  const venues = [...new Set(markets.map((m) => m.venue))];
  const loadMeta = () => {
    void metaQuery.refetch();
  };
  useEffect(() => {
    if (!market && markets.length) {
      const id = markets.find((x) => x.coin === "ETH")?.id ?? markets[0].id;
      setMarket(id);
    }
  }, [markets, market]);
  useEffect(() => {
    if (metaQuery.error)
      setApiError(
        metaQuery.error instanceof Error
          ? metaQuery.error.message
          : "Unable to reach research API",
      );
    else if (metaQuery.data) setApiError("");
  }, [metaQuery.error, metaQuery.data]);
  const loadBook = useCallback(
    async (at?: string) => {
      if (!market) return;
      try {
        const requested = at
          ? (() => {
              const iso = at.replace(" ", "T").replace(/Z$/, "");
              const ms = Date.parse(`${iso}Z`);
              return Number.isFinite(ms)
                ? new Date(Math.ceil(ms / 1000) * 1000)
                    .toISOString()
                    .slice(0, 19)
                : iso.slice(0, 19);
            })()
          : `${to}T23:59:59`;
        const q = `?from=${encodeURIComponent(`${from}T00:00:00`)}&at=${encodeURIComponent(requested)}`;
        const b = await getJson<BookData>(
          `${API}/markets/${encodeURIComponent(market)}/orderbook${q}`,
        );
        setBook(b);
        setApiError("");
      } catch (e) {
        setApiError(e instanceof Error ? e.message : "Unable to load snapshot");
      }
    },
    [market, from, to],
  );
  const loadSeries = useCallback(
    async (signal?: AbortSignal) => {
      if (!market) return;
      try {
        const p = await getJson<{ points: Point[] }>(
          `${API}/markets/${encodeURIComponent(market)}/heatmap?from=${from}T00:00:00&to=${to}T23:59:59&limit=1500`,
          signal,
        );
        setPoints(p.points);
        setApiError("");
      } catch (e) {
        if (!signal?.aborted)
          setApiError(
            e instanceof Error ? e.message : "Unable to load historical data",
          );
      }
    },
    [market, from, to],
  );
  useEffect(() => {
    if (!market) return;
    const c = new AbortController();
    void loadBook();
    void loadSeries(c.signal);
    const params = new URLSearchParams(window.location.search);
    params.set("market", market);
    params.set("from", from);
    params.set("to", to);
    window.history.replaceState(null, "", `${path}?${params}`);
    return () => c.abort();
  }, [market, from, to, path, loadBook, loadSeries]);
  useEffect(() => {
    if (points.length) setReplayIndex((i) => Math.min(i, points.length - 1));
  }, [points.length]);
  useEffect(() => {
    const point = active === "replay" ? points[replayIndex] : null;
    if (point) {
      setSelectedAt(point.time);
      void loadBook(point.time);
    }
  }, [active, loadBook, points, replayIndex]);
  useEffect(() => {
    if (!playing || !points.length) return;
    if (replayIndex >= points.length - 1) {
      setPlaying(false);
      return;
    }
    const timer = window.setInterval(
      () => setReplayIndex((i) => Math.min(points.length - 1, i + 1)),
      400 / replaySpeed,
    );
    return () => window.clearInterval(timer);
  }, [playing, points.length, replayIndex, replaySpeed]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandOpen((v) => !v);
      }
      if (active === "replay" && e.code === "Space") {
        e.preventDefault();
        setPlaying((v) => !v);
      }
      if (e.key === "Escape") {
        setCommandOpen(false);
        setFullscreen(false);
        setMobileOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active]);
  const filtered = useMemo(
    () =>
      markets.filter((m) =>
        `${m.coin} ${m.venue}`.toLowerCase().includes(query.toLowerCase()),
      ),
    [markets, query],
  );
  const metrics = book?.metrics;
  const runSimulation = async () => {
    if (!market) return;
    setBusy(true);
    setSimulation(null);
    try {
      const r = await fetch(`${API}/simulation/market-order`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          market,
          from: `${from}T00:00:00`,
          at: selectedAt
            ? (() => {
                const iso = selectedAt.replace(" ", "T").replace(/Z$/, "");
                const ms = Date.parse(`${iso}Z`);
                return Number.isFinite(ms)
                  ? new Date(Math.ceil(ms / 1000) * 1000)
                      .toISOString()
                      .slice(0, 19)
                  : iso.slice(0, 19);
              })()
            : `${to}T23:59:59`,
          side,
          size,
          denomination: denom,
        }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.message ?? "Simulation failed");
      setSimulation(j);
    } catch (e) {
      setApiError(e instanceof Error ? e.message : "Simulation unavailable");
    } finally {
      setBusy(false);
    }
  };
  const nav = (href: string) => {
    router.push(href);
    setMobileOpen(false);
    setCommandOpen(false);
  };
  const updateMarket = (id: string) => {
    setMarket(id);
    setQuery("");
    setSelectedAt("");
    setBook(null);
  };
  const makeCsv = () => {
    if (!points.length) return;
    const lines = [
      "time,midpoint,spread_bps,imbalance",
      ...points.map((p) =>
        [p.time, p.midpoint ?? "", p.spread_bps ?? "", p.imbalance ?? ""].join(
          ",",
        ),
      ),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `depthlens-${picked?.coin ?? "market"}-observations.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const navlist = (items: typeof sections) =>
    items.map((item) => {
      const Icon = item.icon;
      const isActive =
        active === item.id || (item.id === "overview" && active === "overview");
      return (
        <button
          key={item.id}
          onClick={() => nav(item.href)}
          className={`nav-item ${isActive ? "active" : ""}`}
          aria-current={isActive ? "page" : undefined}
        >
          <Icon size={17} />
          <span>{item.label}</span>
          {item.id === "heatmap" && <span className="nav-badge">CORE</span>}
        </button>
      );
    });

  return (
    <main className={`app-shell ${fullscreen ? "fullscreen-mode" : ""}`}>
      <aside className={`sidebar ${mobileOpen ? "open" : ""}`}>
        <div className="brand">
          <div className="brand-mark">
            <Layers3 size={19} />
          </div>
          <div>
            <b>
              depth<span>lens</span>
            </b>
            <small>LIQUIDITY RESEARCH</small>
          </div>
          <button
            className="icon-btn mobile-close"
            aria-label="Close navigation"
            onClick={() => setMobileOpen(false)}
          >
            <X size={18} />
          </button>
        </div>
        <button className="workspace-switch">
          <span className="workspace-glyph">H</span>
          <span>
            <strong>Hyperliquid</strong>
            <small>Historical markets</small>
          </span>
          <ChevronDown size={14} />
        </button>
        <div className="nav-section-label">RESEARCH</div>
        <nav className="nav-list" aria-label="Research">
          {navlist(sections)}
        </nav>
        <div className="nav-section-label tools-label">TOOLS</div>
        <nav className="nav-list">{navlist(infoSections)}</nav>
        <div className="sidebar-bottom">
          <div className="source-health">
            <span
              className={`status-dot ${dataset?.status === "ready" ? "good" : ""}`}
            />
            <div>
              <strong>
                {dataset?.status === "ready"
                  ? "Archive connected"
                  : "Archive not loaded"}
              </strong>
              <small>{dataset?.files ?? 0} daily partitions</small>
            </div>
            <ShieldCheck size={15} />
          </div>
          <button className="profile-row" onClick={() => nav("/settings")}>
            <div className="avatar">DL</div>
            <span>
              <b>Research workspace</b>
              <small>Local dataset mode</small>
            </span>
            <ChevronDown size={14} />
          </button>
        </div>
      </aside>
      {mobileOpen && (
        <button
          className="mobile-scrim"
          onClick={() => setMobileOpen(false)}
          aria-label="Close menu"
        />
      )}
      <div className="main-column">
        <header className="topbar">
          <button
            className="icon-btn mobile-menu"
            onClick={() => setMobileOpen(true)}
            aria-label="Open navigation"
          >
            <Menu size={19} />
          </button>
          <div className="breadcrumb">
            Workspace <span>/</span> <b>{title}</b>
          </div>
          <div className="topbar-right">
            <div className="connection">
              <span
                className={`status-dot ${dataset?.status === "ready" ? "good" : ""}`}
              />
              {dataset?.status === "ready"
                ? "Historical source ready"
                : "Awaiting source data"}
            </div>
            <button
              className="icon-btn command-trigger"
              onClick={() => setCommandOpen(true)}
              aria-label="Open command menu"
            >
              <Command size={15} />
              <kbd>⌘ K</kbd>
            </button>
            <button
              className="icon-btn theme-btn"
              onClick={() =>
                document.documentElement.classList.toggle("light-mode")
              }
              aria-label="Toggle theme"
            >
              <Moon size={17} />
            </button>
          </div>
        </header>
        <div className="content-area">
          <div className="page-title-row">
            <div>
              <div className="eyebrow">
                HYPERLIQUID PERPETUALS <span className="eyebrow-line" />
              </div>
              <h1>{active === "overview" ? "Market overview" : title}</h1>
              <p className="subtitle">
                Historical order-book observations · sampled at source cadence
              </p>
            </div>
            <div className="page-actions">
              <button
                className="button subtle"
                onClick={makeCsv}
                disabled={!points.length}
              >
                <Download size={15} /> Export data
              </button>
              {active === "heatmap" && (
                <button
                  className="button subtle"
                  onClick={() => setFullscreen((v) => !v)}
                >
                  <Expand size={15} />
                  {fullscreen ? "Exit fullscreen" : "Expand chart"}
                </button>
              )}
            </div>
          </div>
          <div className="global-controls">
            <div className="market-control">
              <label htmlFor="market-select">MARKET</label>
              <select
                id="market-select"
                value={market}
                onChange={(e) => updateMarket(e.target.value)}
                disabled={!markets.length}
              >
                <option value="">
                  {loading
                    ? "Loading markets…"
                    : markets.length
                      ? "Select market"
                      : "No markets ingested"}
                </option>
                {markets.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.coin} <span>· {m.venue}</span>
                  </option>
                ))}
              </select>
              <span className="select-caret">
                <ChevronDown size={15} />
              </span>
            </div>
            <div className="venue-control">
              <label htmlFor="venue-select">VENUE</label>
              <select
                id="venue-select"
                value={venue}
                onChange={(e) => {
                  const next = markets.find(
                    (m) => m.venue === e.target.value,
                  )?.id;
                  if (next) updateMarket(next);
                }}
                disabled={!venues.length}
              >
                <option value="">All venues</option>
                {venues.map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
              <span className="select-caret">
                <ChevronDown size={15} />
              </span>
            </div>
            <div className="date-control">
              <label htmlFor="from-date">UTC WINDOW</label>
              <div className="date-inputs">
                <input
                  id="from-date"
                  type="date"
                  value={from}
                  max={to}
                  onChange={(e) => setFrom(e.target.value)}
                />
                <span>to</span>
                <input
                  aria-label="End date"
                  type="date"
                  value={to}
                  min={from}
                  onChange={(e) => setTo(e.target.value)}
                />
              </div>
            </div>
            <div className="coverage-control">
              <label>COVERAGE</label>
              <span className="coverage-value">
                <Activity size={14} />
                {dataset?.files
                  ? `${points.length.toLocaleString()} obs.`
                  : "—"}
              </span>
            </div>
            <button
              className="filter-button"
              aria-label="Display options"
              onClick={() => nav("/settings")}
            >
              <SlidersHorizontal size={17} />
            </button>
          </div>
          {(apiError || dataset?.status !== "ready") && (
            <div className="alert-bar">
              <Database size={16} />
              <div>
                <b>
                  {apiError
                    ? "Research API unavailable"
                    : "No local dataset is loaded"}
                </b>
                <span>
                  {apiError ||
                    "Acquire one real historical Parquet shard to load observed markets, depth and historical analytics."}
                </span>
              </div>
              <code>pnpm data:sample</code>
            </div>
          )}
          {active === "methodology" ? (
            <Methodology />
          ) : active === "settings" ? (
            <Settings
              palette={palette}
              setPalette={setPalette}
              heatScale={heatScale}
              setHeatScale={setHeatScale}
            />
          ) : active === "data" ? (
            <DataExplorer
              dataset={dataset}
              markets={markets}
              points={points}
              selectedMarket={market}
              onRefresh={loadMeta}
            />
          ) : active === "simulator" ? (
            <Simulator
              book={book}
              market={market}
              from={from}
              to={to}
              side={side}
              setSide={setSide}
              size={size}
              setSize={setSize}
              denom={denom}
              setDenom={setDenom}
              run={runSimulation}
              busy={busy}
              result={simulation}
              error={apiError}
            />
          ) : active === "replay" ? (
            <Replay
              marketId={market}
              venue={picked?.venue ?? ""}
              points={points}
              book={book}
              index={replayIndex}
              setIndex={setReplayIndex}
              playing={playing}
              setPlaying={setPlaying}
              selectedAt={selectedAt}
              onSelect={(p) => {
                setSelectedAt(p.time);
                void loadBook(p.time);
              }}
              onNext={() => {
                const i = Math.min(points.length - 1, replayIndex + 1);
                setReplayIndex(i);
              }}
              speed={replaySpeed}
              setSpeed={setReplaySpeed}
            />
          ) : active === "compare" ? (
            <Compare
              markets={markets}
              ids={compareIds}
              setIds={setCompareIds}
              selectedMarket={market}
              from={from}
              to={to}
            />
          ) : active === "intelligence" ? (
            <Intelligence points={points} metrics={metrics} />
          ) : (
            <ResearchWorkspace
              active={active}
              market={picked}
              book={book}
              points={points}
              selectedAt={selectedAt}
              onSelect={(p) => {
                setSelectedAt(p.time);
                void loadBook(p.time);
              }}
              heatScale={heatScale}
              setHeatScale={setHeatScale}
              palette={palette}
              setFullscreen={setFullscreen}
              fullscreen={fullscreen}
              setSide={setSide}
              setDenom={setDenom}
              onSimulate={() => nav("/simulator")}
              onCsv={makeCsv}
            />
          )}
          <footer className="global-foot">
            <span>
              <ShieldCheck size={14} /> Historical snapshots · no live feed
            </span>
            <span>
              Execution estimates use observed levels only; depth ends at the
              recorded book boundary.
            </span>
            <Link href="/methodology">
              Methodology <ArrowUpRight size={12} />
            </Link>
          </footer>
        </div>
      </div>
      {commandOpen && (
        <div
          className="modal-scrim"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setCommandOpen(false);
          }}
        >
          <div className="command-modal">
            <div className="command-search">
              <Search size={18} />
              <input
                autoFocus
                placeholder="Jump to research view or market…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setCommandOpen(false);
                  if (e.key === "Enter" && filtered[0]) {
                    updateMarket(filtered[0].id);
                    setCommandOpen(false);
                  }
                }}
              />
              <kbd>ESC</kbd>
            </div>
            <div className="command-label">RESEARCH VIEWS</div>
            {[...sections, ...infoSections].map((s) => {
              const Icon = s.icon;
              return (
                <button
                  className="command-row"
                  key={s.id}
                  onClick={() => nav(s.href)}
                >
                  <Icon size={16} />
                  {s.label}
                  <span>↵</span>
                </button>
              );
            })}
            <div className="command-label">MARKETS</div>
            {filtered.slice(0, 6).map((m) => (
              <button
                className="command-row"
                key={m.id}
                onClick={() => {
                  updateMarket(m.id);
                  setCommandOpen(false);
                }}
              >
                <span className="market-dot">{m.coin.slice(0, 1)}</span>
                {m.coin}
                <small>{m.venue}</small>
                <span>↵</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </main>
  );
}

function ResearchWorkspace({
  active,
  market,
  book,
  points,
  selectedAt,
  onSelect,
  heatScale,
  setHeatScale,
  palette,
  setFullscreen,
  fullscreen,
  setSide,
  setDenom,
  onSimulate,
  onCsv,
}: {
  active: string;
  market?: Market;
  book: BookData | null;
  points: Point[];
  selectedAt: string;
  onSelect: (p: Point) => void;
  heatScale: string;
  setHeatScale: (s: string) => void;
  palette: string;
  setFullscreen: (v: boolean) => void;
  fullscreen: boolean;
  setSide: (s: string) => void;
  setDenom: (s: string) => void;
  onSimulate: () => void;
  onCsv: () => void;
}) {
  const metrics = book?.metrics;
  const title =
    active === "heatmap"
      ? "Historical liquidity map"
      : active === "orderbook"
        ? "Order book explorer"
        : "Historical liquidity map";
  const band10 = book?.depth_bands.find((b) => Number(b.bps) === 10);
  return (
    <>
      <div className="metric-grid">
        <Metric
          label="MIDPOINT"
          value={money(metrics?.midpoint)}
          note="Latest observed midpoint in the selected period"
        />
        <Metric
          label="SPREAD"
          value={fmt(metrics?.spread_bps, 3)}
          unit="bps"
          tone="neutral"
          note="Absolute spread divided by midpoint × 10,000"
        />
        <Metric
          label="BID DEPTH"
          value={money(metrics?.bid_notional)}
          tone="bid"
          note="Observed quote notional across sampled bid levels"
        />
        <Metric
          label="ASK DEPTH"
          value={money(metrics?.ask_notional)}
          tone="ask"
          note="Observed quote notional across sampled ask levels"
        />
        <Metric
          label="IMBALANCE"
          value={fmt(metrics?.imbalance, 3)}
          unit="notional"
          tone={Number(metrics?.imbalance) >= 0 ? "bid" : "ask"}
          note="(bid notional − ask notional) / combined notional"
        />
        <Metric
          label="10 BPS OBSERVED DEPTH"
          value={
            band10
              ? `${money(band10.bid_notional)} / ${money(band10.ask_notional)}`
              : "—"
          }
          note={`Bid and ask quote notional within 10 bps. Boundary incomplete: bid ${band10?.bid_boundary_beyond_observed ?? "—"}, ask ${band10?.ask_boundary_beyond_observed ?? "—"}.`}
        />
        <Metric
          label="TOP-20 BID HHI"
          value={fmt(book?.concentration.bids.hhi, 4)}
          note="Concentration of recorded bid-level quote notional; 0 is diffuse, 1 is concentrated."
        />
        <Metric
          label="SNAPSHOT"
          value={book ? stamp(selectedAt || book.observed_at) : "—"}
          note="Source observation timestamp in UTC"
        />
      </div>
      {(active === "overview" || active === "heatmap") && (
        <Panel
          title={title}
          kicker={`${market?.coin ?? "Market"} · quote notional by observed level · midpoint overlay`}
          className={`heat-panel ${fullscreen ? "chart-fullscreen" : ""}`}
          action={
            <div className="chart-controls">
              <span className="legend-chip">
                <i className="legend-bid" />
                Bid levels
              </span>
              <span className="legend-chip">
                <i className="legend-ask" />
                Ask levels
              </span>
              <span className="legend-chip">
                <i className="legend-mid" />
                Midpoint
              </span>
              <label className="compact-select">
                <span className="sr-only">Liquidity intensity scale</span>
                <select
                  value={heatScale}
                  onChange={(e) => setHeatScale(e.target.value)}
                >
                  <option value="log">Log intensity</option>
                  <option value="linear">Linear intensity</option>
                </select>
              </label>
              <button
                className="mini-icon"
                onClick={() => setFullscreen(!fullscreen)}
                aria-label="Toggle fullscreen"
              >
                <Expand size={15} />
              </button>
            </div>
          }
        >
          <div className="chart-note">
            <span>
              <span className="live-dot" /> OBSERVED LIQUIDITY
            </span>
            <span>
              Unobserved intervals remain blank ·{" "}
              {points.length.toLocaleString()} snapshots
            </span>
          </div>
          <Heatmap
            points={points}
            onSelect={onSelect}
            intensityScale={heatScale}
            palette={palette}
          />
          <div className="heat-legend">
            <span>LOW</span>
            <div
              className={`heat-gradient ${palette === "accessible" ? "accessible-gradient" : ""}`}
            />
            <span>HIGH · QUOTE NOTIONAL</span>
            <button onClick={onCsv}>
              Export observations <Download size={12} />
            </button>
          </div>
        </Panel>
      )}
      {active === "orderbook" && (
        <div className="work-grid">
          <Panel
            title="Observed order book"
            kicker={`Snapshot · ${stamp(selectedAt || book?.observed_at)}`}
            action={<span className="pill">UP TO 20 LEVELS</span>}
          >
            <OrderLadder book={book} showControls />
          </Panel>
          <Panel
            title="Cumulative depth"
            kicker="Observed price levels · no extrapolation"
          >
            <DepthChart book={book} />
          </Panel>
          <Panel
            title="Snapshot comparison"
            kicker="Compare two historical snapshots · no cancellation inference"
          >
            <SnapshotComparison
              marketId={market?.id ?? ""}
              points={points}
              currentBook={book}
              selectedAt={selectedAt}
            />
          </Panel>
        </div>
      )}
      {active === "overview" && (
        <div className="lower-grid">
          <Panel
            title="Cumulative depth"
            kicker="Quote notional · observed levels"
          >
            <DepthChart book={book} />
          </Panel>
          <Panel
            title="Snapshot ladder"
            kicker={
              book
                ? stamp(selectedAt || book.observed_at)
                : "No snapshot selected"
            }
          >
            <OrderLadder book={book} />
          </Panel>
          <Panel
            title="Spread context"
            kicker="Observed spread history · not an execution estimate"
            action={
              <button className="text-action" onClick={onSimulate}>
                Open simulator <ArrowUpRight size={13} />
              </button>
            }
          >
            <div className="quick-sim">
              <div className="sim-quick-controls">
                <button onClick={() => setSide("buy")} className="side-buy">
                  BUY
                </button>
                <button onClick={() => setSide("sell")} className="side-sell">
                  SELL
                </button>
                <button
                  onClick={() => setDenom("quote")}
                  className="denom-select"
                >
                  Quote notional
                </button>
                <span className="mono">$10,000</span>
              </div>
              <SlippageCurve points={points} />
              <div className="mini-footnote">
                Spread profile only · run a market-order simulation for a
                snapshot estimate
              </div>
            </div>
          </Panel>
        </div>
      )}
      {active === "heatmap" && (
        <Panel
          title="Observed midpoint series"
          kicker="Derived from order-book quotes · not trade candles"
          className="below-panel"
        >
          <Midline points={points} />
        </Panel>
      )}
    </>
  );
}
function OrderLadder({
  book,
  showControls = false,
}: {
  book: BookData | null;
  showControls?: boolean;
}) {
  const [mode, setMode] = useState<LadderMode>("standard");
  const [sortKey, setSortKey] = useState<LadderSortKey>("default");
  const [sortDir, setSortDir] = useState<SortDirection>("asc");
  const [selectedPrice, setSelectedPrice] = useState<string | null>(null);
  const [overlayEnabled, setOverlayEnabled] = useState(false);
  const [overlaySide, setOverlaySide] = useState<"buy" | "sell">("buy");
  const [overlaySize, setOverlaySize] = useState(25000);

  const consumedPrices = useMemo(
    () =>
      overlayEnabled
        ? computeSimulatedConsumedPrices(book, overlaySide, overlaySize)
        : new Set<string>(),
    [book, overlayEnabled, overlaySide, overlaySize],
  );

  if (!book)
    return (
      <EmptyInline text="Load a historical dataset to inspect a snapshot." />
    );

  const enrichedBids = enrichLadderLevels(
    book.bids,
    book.metrics.midpoint,
    "bid",
  );
  const enrichedAsks = enrichLadderLevels(
    book.asks,
    book.metrics.midpoint,
    "ask",
  );
  const bids = sortLadderLevels(enrichedBids, sortKey, sortDir);
  const asks = sortLadderLevels(enrichedAsks, sortKey, sortDir);
  const rows = Math.max(bids.length, asks.length);
  const max = Math.max(...[...bids, ...asks].map((l) => l.qty), 1);

  return (
    <div className={`ladder-wrap ladder-mode-${mode}`}>
      {showControls && (
        <div className="ladder-toolbar">
          <div
            className="ladder-mode-group"
            role="group"
            aria-label="Display density"
          >
            {(["compact", "standard", "expanded"] as const).map((m) => (
              <button
                key={m}
                type="button"
                className={mode === m ? "active" : ""}
                onClick={() => setMode(m)}
              >
                {m[0].toUpperCase() + m.slice(1)}
              </button>
            ))}
          </div>
          <div className="ladder-sort-group">
            <select
              aria-label="Sort ladder column"
              value={sortKey}
              onChange={(e) => setSortKey(e.target.value as LadderSortKey)}
            >
              <option value="default">Order: Book</option>
              <option value="price">Sort: Price</option>
              <option value="qty">Sort: Quantity</option>
              <option value="orders">Sort: Orders</option>
              <option value="quote">Sort: Notional</option>
              <option value="cumQty">Sort: Cum Qty</option>
              <option value="cumQuote">Sort: Cum Notional</option>
              <option value="distance">Sort: Midpoint bps</option>
            </select>
            {sortKey !== "default" && (
              <button
                type="button"
                onClick={() =>
                  setSortDir((d) => (d === "asc" ? "desc" : "asc"))
                }
                aria-label="Toggle sort direction"
              >
                {sortDir === "asc" ? "↑" : "↓"}
              </button>
            )}
          </div>
          <div className="ladder-overlay-group">
            <button
              type="button"
              className={overlayEnabled ? "active" : ""}
              onClick={() => setOverlayEnabled((v) => !v)}
            >
              Sim overlay
            </button>
            {overlayEnabled && (
              <>
                <select
                  aria-label="Simulated order side"
                  value={overlaySide}
                  onChange={(e) =>
                    setOverlaySide(e.target.value as "buy" | "sell")
                  }
                >
                  <option value="buy">Buy</option>
                  <option value="sell">Sell</option>
                </select>
                <input
                  type="number"
                  min={100}
                  step={1000}
                  aria-label="Simulated quote size"
                  value={overlaySize}
                  onChange={(e) =>
                    setOverlaySize(Math.max(100, Number(e.target.value) || 100))
                  }
                />
              </>
            )}
          </div>
        </div>
      )}
      <div className="ladder-scroll">
        <div className="ladder">
          <div className="ladder-header">
            <span>BID QTY · CUM</span>
            <span>BID PRICE</span>
            <span>ASK PRICE</span>
            <span>ASK QTY · CUM</span>
          </div>
          <div className="ladder-spread">
            <span>
              Best bid{" "}
              <b className="bid-text mono">
                {book.bids[0] ? fmt(book.bids[0].price, 6) : "—"}
              </b>
            </span>
            <span>
              Mid <b className="mono">{fmt(book.metrics.midpoint, 6)}</b> ·
              Spread <b className="mono">{fmt(book.metrics.spread_bps, 3)} bps</b>
            </span>
            <span>
              Best ask{" "}
              <b className="ask-text mono">
                {book.asks[0] ? fmt(book.asks[0].price, 6) : "—"}
              </b>
            </span>
          </div>
          <div className="ladder-rows">
            {Array.from({ length: rows }, (_, i) => {
              const bid = bids[i],
                ask = asks[i];
              const bidSelected = bid && selectedPrice === bid.price;
              const askSelected = ask && selectedPrice === ask.price;
              const bidConsumed =
                bid && overlaySide === "sell" && consumedPrices.has(bid.price);
              const askConsumed =
                ask && overlaySide === "buy" && consumedPrices.has(ask.price);
              return (
                <div
                  className={`ladder-row ${bidSelected || askSelected ? "is-selected" : ""}`}
                  key={i}
                >
                  <div
                    className={`ladder-side ladder-bid ${bid?.isLargest ? "is-largest" : ""} ${bidConsumed ? "is-consumed" : ""}`}
                    onClick={() => bid && setSelectedPrice(bid.price)}
                  >
                    {bid && (
                      <i
                        style={{
                          width: `${Math.max(2, (bid.qty / max) * 100)}%`,
                        }}
                      />
                    )}
                    <span className="mono">
                      {bid ? `${fmt(bid.qty, 5)} · ${fmt(bid.cumQty, 4)}` : ""}
                      {mode !== "compact" && (
                        <small>
                          {bid
                            ? mode === "expanded"
                              ? `${bid.orders} ord · ${money(bid.quote)} · ${money(bid.cumQuote)} · ${fmt(bid.distance, 2)} bps`
                              : `${money(bid.quote)} · ${money(bid.cumQuote)} · ${fmt(bid.distance, 2)} bps`
                            : ""}
                        </small>
                      )}
                    </span>
                  </div>
                  <span
                    className={`ladder-price mono ${bid?.isBest ? "best-price" : ""} ${bidConsumed ? "is-consumed" : ""}`}
                    onClick={() => bid && setSelectedPrice(bid.price)}
                  >
                    {bid ? fmt(bid.price, 6) : ""}
                  </span>
                  <span
                    className={`ladder-price mono ${ask?.isBest ? "best-price" : ""} ${askConsumed ? "is-consumed" : ""}`}
                    onClick={() => ask && setSelectedPrice(ask.price)}
                  >
                    {ask ? fmt(ask.price, 6) : ""}
                  </span>
                  <div
                    className={`ladder-side ladder-ask ${ask?.isLargest ? "is-largest" : ""} ${askConsumed ? "is-consumed" : ""}`}
                    onClick={() => ask && setSelectedPrice(ask.price)}
                  >
                    {ask && (
                      <i
                        style={{
                          width: `${Math.max(2, (ask.qty / max) * 100)}%`,
                        }}
                      />
                    )}
                    <span className="mono">
                      {ask ? `${fmt(ask.qty, 5)} · ${fmt(ask.cumQty, 4)}` : ""}
                      {mode !== "compact" && (
                        <small>
                          {ask
                            ? mode === "expanded"
                              ? `${ask.orders} ord · ${money(ask.quote)} · ${money(ask.cumQuote)} · ${fmt(ask.distance, 2)} bps`
                              : `${money(ask.quote)} · ${money(ask.cumQuote)} · ${fmt(ask.distance, 2)} bps`
                            : ""}
                        </small>
                      )}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="ladder-caption">
            Aggregated price levels · {book.metrics.bid_levels_observed} bid /{" "}
            {book.metrics.ask_levels_observed} ask levels observed
            {selectedPrice ? ` · Selected level: ${fmt(selectedPrice, 6)}` : ""}
            {overlayEnabled
              ? ` · Highlighting ${overlaySide.toUpperCase()} ${money(overlaySize)} walk`
              : ""}
          </div>
        </div>
      </div>
    </div>
  );
}

function SnapshotComparison({
  marketId,
  points,
  currentBook,
  selectedAt,
}: {
  marketId: string;
  points: Point[];
  currentBook: BookData | null;
  selectedAt: string;
}) {
  const [baselineAt, setBaselineAt] = useState("");
  const [targetAt, setTargetAt] = useState("");
  const [refOrderSize, setRefOrderSize] = useState(10000);
  const [baseBook, setBaseBook] = useState<OrderBookSnapshot | null>(null);
  const [targetBook, setTargetBook] = useState<OrderBookSnapshot | null>(null);
  const [baseSlip, setBaseSlip] = useState<number | null>(null);
  const [targetSlip, setTargetSlip] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!points.length) return;
    const target = selectedAt || points[points.length - 1]?.time || "";
    const targetIdx = points.findIndex((p) => p.time === target);
    const baseIdx =
      targetIdx > 0 ? targetIdx - 1 : Math.max(0, points.length - 2);
    setTargetAt((prev) => prev || target);
    setBaselineAt((prev) => prev || points[baseIdx]?.time || "");
  }, [points, selectedAt]);

  useEffect(() => {
    if (!marketId || !baselineAt || !targetAt) return;
    let cancelled = false;
    setLoading(true);
    Promise.all([
      getJson<BookData>(
        `${API}/markets/${encodeURIComponent(marketId)}/orderbook?at=${encodeURIComponent(baselineAt)}`,
      ),
      targetAt === currentBook?.observed_at && currentBook
        ? Promise.resolve(currentBook)
        : getJson<BookData>(
            `${API}/markets/${encodeURIComponent(marketId)}/orderbook?at=${encodeURIComponent(targetAt)}`,
          ),
      fetch(`${API}/simulation/market-order`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          market: marketId,
          at: baselineAt,
          side: "buy",
          size: String(refOrderSize),
          denomination: "quote",
          fee_bps: "0",
        }),
      }).then((r) => (r.ok ? r.json() : null)),
      fetch(`${API}/simulation/market-order`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          market: marketId,
          at: targetAt,
          side: "buy",
          size: String(refOrderSize),
          denomination: "quote",
          fee_bps: "0",
        }),
      }).then((r) => (r.ok ? r.json() : null)),
    ])
      .then(([b, t, sb, st]) => {
        if (cancelled) return;
        setBaseBook(b);
        setTargetBook(t);
        setBaseSlip(
          sb?.slippage_vs_midpoint_bps
            ? Number(sb.slippage_vs_midpoint_bps)
            : null,
        );
        setTargetSlip(
          st?.slippage_vs_midpoint_bps
            ? Number(st.slippage_vs_midpoint_bps)
            : null,
        );
      })
      .catch(() => {
        if (!cancelled) {
          setBaseBook(null);
          setTargetBook(null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [marketId, baselineAt, targetAt, refOrderSize, currentBook]);

  if (!points.length) {
    return (
      <div className="compare-empty">
        <Layers3 size={22} />
        <b>No historical observations loaded</b>
        <span>Select a market and date range to compare two snapshots.</span>
      </div>
    );
  }

  const diff =
    baseBook && targetBook
      ? computeBookDiff(baseBook, targetBook, baseSlip, targetSlip)
      : null;

  return (
    <div className="snapshot-diff">
      <div className="diff-controls">
        <label>
          <span>Baseline (A)</span>
          <select
            aria-label="Baseline snapshot"
            value={baselineAt}
            onChange={(e) => setBaselineAt(e.target.value)}
          >
            {points.map((p) => (
              <option key={`a-${p.time}`} value={p.time}>
                {stamp(p.time)}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Target (B)</span>
          <select
            aria-label="Target snapshot"
            value={targetAt}
            onChange={(e) => setTargetAt(e.target.value)}
          >
            {points.map((p) => (
              <option key={`b-${p.time}`} value={p.time}>
                {stamp(p.time)}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Ref order ($)</span>
          <input
            type="number"
            min={100}
            step={1000}
            value={refOrderSize}
            onChange={(e) =>
              setRefOrderSize(Math.max(100, Number(e.target.value) || 10000))
            }
          />
        </label>
      </div>
      {loading && <div className="diff-loading">Comparing snapshots…</div>}
      {diff && (
        <>
          <div className="diff-grid">
            <div>
              <small>BEST BID Δ</small>
              <b className="mono">{fmt(diff.bestBidDelta, 4)}</b>
            </div>
            <div>
              <small>BEST ASK Δ</small>
              <b className="mono">{fmt(diff.bestAskDelta, 4)}</b>
            </div>
            <div>
              <small>SPREAD ({diff.spreadDirection.toUpperCase()})</small>
              <b className="mono">{fmt(diff.spreadBpsDelta, 3)} bps</b>
            </div>
            <div>
              <small>IMBALANCE Δ</small>
              <b className="mono">{fmt(diff.imbalanceDelta, 4)}</b>
            </div>
            <div>
              <small>BID DEPTH Δ</small>
              <b className="mono">{money(diff.bidNotionalDelta)}</b>
            </div>
            <div>
              <small>ASK DEPTH Δ</small>
              <b className="mono">{money(diff.askNotionalDelta)}</b>
            </div>
            <div>
              <small>SLIPPAGE Δ ({money(refOrderSize)})</small>
              <b className="mono">
                {diff.slippageDeltaBps != null
                  ? `${fmt(diff.slippageDeltaBps, 3)} bps`
                  : "—"}
              </b>
            </div>
            <div>
              <small>LEVEL TURNOVER</small>
              <b className="mono">
                +{diff.newBids.length + diff.newAsks.length} / −
                {diff.disappearedBids.length + diff.disappearedAsks.length}
              </b>
            </div>
          </div>
          <div className="diff-levels">
            <div>
              <span>
                New levels (B only): {diff.newBids.length} bids,{" "}
                {diff.newAsks.length} asks
              </span>
              <span>
                No longer in top 20: {diff.disappearedBids.length} bids,{" "}
                {diff.disappearedAsks.length} asks
              </span>
            </div>
            <p className="mini-footnote">
              Disappeared levels reflect the observed top-20 boundary only; do
              not infer whether liquidity was canceled, executed, or moved
              deeper.
            </p>
          </div>
        </>
      )}
    </div>
  );
}
function DepthChart({ book }: { book: BookData | null }) {
  if (!book)
    return <EmptyInline text="Depth curve requires an observed snapshot." />;
  const bids = [...book.bids].reverse(),
    asks = book.asks;
  const prices = [...bids, ...asks]
    .map((l) => Number(l.price))
    .filter(Number.isFinite);
  const max = prices.length ? Math.max(...prices) : 0;
  const min = prices.length ? Math.min(...prices) : 0;
  const totalB =
    bids.reduce((a, l) => a + Number(l.price) * Number(l.size), 0) || 1;
  const totalA =
    asks.reduce((a, l) => a + Number(l.price) * Number(l.size), 0) || 1;
  const bp = bids
    .reduce<{ total: number; points: string[] }>(
      (acc, l, i) => {
        const total = acc.total + Number(l.price) * Number(l.size);
        return {
          total,
          points: [
            ...acc.points,
            `${10 + (i * 80) / Math.max(1, bids.length - 1)},${90 - (total / totalB) * 65}`,
          ],
        };
      },
      { total: 0, points: [] },
    )
    .points.join(" ");
  const ap = asks
    .reduce<{ total: number; points: string[] }>(
      (acc, l, i) => {
        const total = acc.total + Number(l.price) * Number(l.size);
        return {
          total,
          points: [
            ...acc.points,
            `${50 + (i * 40) / Math.max(1, asks.length - 1)},${90 - (total / totalA) * 65}`,
          ],
        };
      },
      { total: 0, points: [] },
    )
    .points.join(" ");
  return (
    <>
      <svg
        className="depth-svg"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        role="img"
        aria-label="Cumulative bid and ask quote notional"
      >
        <path
          d={`M10 90 L${bp} L50 25`}
          fill="rgba(45,212,191,.12)"
          stroke="#2dd4bf"
          strokeWidth="1.5"
          vectorEffect="non-scaling-stroke"
        />
        <path
          d={`M50 25 L${ap} L90 90`}
          fill="rgba(248,113,113,.12)"
          stroke="#f87171"
          strokeWidth="1.5"
          vectorEffect="non-scaling-stroke"
        />
        <path
          d="M50 12v78"
          stroke="#728093"
          strokeDasharray="3 4"
          strokeWidth="1"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <div className="depth-side-labels mono">
        <span className="bid-text">BIDS · {book.bids.length} LEVELS</span>
        <span className="ask-text">ASKS · {book.asks.length} LEVELS</span>
      </div>
      <div className="depth-stats">
        <span>
          <small>Observed price range</small>
          <b className="mono">
            {fmt(min, 4)} — {fmt(max, 4)}
          </b>
        </span>
        <span>
          <small>Bid / ask quote notional</small>
          <b className="mono">
            <i className="bid-text">{money(book.metrics.bid_notional)}</i> /{" "}
            <i className="ask-text">{money(book.metrics.ask_notional)}</i>
          </b>
        </span>
      </div>
    </>
  );
}
function SlippageCurve({ points }: { points: Point[] }) {
  const vals = points.map((p) => Number(p.spread_bps)).filter(Number.isFinite);
  if (!vals.length)
    return (
      <EmptyInline text="Historical estimates appear after snapshots are ingested." />
    );
  const max = Math.max(...vals, 1);
  const coords = vals
    .map(
      (v, i) =>
        `${(i / Math.max(vals.length - 1, 1)) * 100},${90 - (v / max) * 76}`,
    )
    .join(" ");
  return (
    <svg
      className="spark-chart"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      role="img"
      aria-label="Observed spread history"
    >
      <path d={`M0 90 L${coords} L100 90`} fill="rgba(129,140,248,.12)" />
      <polyline
        points={coords}
        fill="none"
        stroke="#818cf8"
        strokeWidth="1.6"
        vectorEffect="non-scaling-stroke"
      />
      <line
        x1="0"
        y1="80"
        x2="100"
        y2="80"
        stroke="#323b48"
        strokeDasharray="2 3"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
function Midline({ points }: { points: Point[] }) {
  const vals = points.map((p) => Number(p.midpoint)).filter(Number.isFinite);
  if (!vals.length)
    return (
      <EmptyInline text="No midpoint observations in the selected window." />
    );
  const min = Math.min(...vals),
    max = Math.max(...vals);
  const coords = vals
    .map(
      (v, i) =>
        `${(i / Math.max(vals.length - 1, 1)) * 100},${88 - ((v - min) / (max - min || 1)) * 68}`,
    )
    .join(" ");
  return (
    <div className="midline-wrap">
      <svg
        className="midline-chart"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        role="img"
        aria-label="Observed midpoint history"
      >
        <path d={`M0 90 L${coords} L100 90`} fill="rgba(114,227,193,.08)" />
        <polyline
          points={coords}
          fill="none"
          stroke="#72e3c1"
          strokeWidth="1.5"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <div className="midline-foot">
        <span>LOW {money(min)}</span>
        <span>OBSERVED MIDPOINT · {vals.length} SNAPSHOTS</span>
        <span>HIGH {money(max)}</span>
      </div>
    </div>
  );
}
function EmptyInline({ text }: { text: string }) {
  return (
    <div className="empty-inline">
      <Activity size={17} />
      <span>{text}</span>
    </div>
  );
}
function Simulator({
  book,
  market,
  side,
  setSide,
  size,
  setSize,
  denom,
  setDenom,
  run,
  busy,
  result,
  error,
  from,
  to,
}: {
  book: BookData | null;
  market: string;
  side: string;
  setSide: (s: string) => void;
  size: string;
  setSize: (s: string) => void;
  denom: string;
  setDenom: (s: string) => void;
  run: () => void;
  busy: boolean;
  result: Record<string, unknown> | null;
  error: string;
  from: string;
  to: string;
}) {
  const r = (result?.result ?? {}) as Record<string, unknown>;
  const [curve, setCurve] = useState<{
    summaries: CurveSummary[];
    cells: CurveCell[];
    sampled_snapshots: number;
    source_observations: number;
    invalid_or_one_sided_skipped: number;
  } | null>(null);
  const [curveError, setCurveError] = useState("");
  const [curveLoading, setCurveLoading] = useState(false);
  useEffect(() => {
    if (!market) {
      setCurve(null);
      return;
    }
    const controller = new AbortController();
    setCurveLoading(true);
    setCurveError("");
    void fetch(`${API}/simulation/curve`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        market,
        from: `${from}T00:00:00`,
        to: `${to}T23:59:59`,
        side,
        quote_sizes: ["1000", "10000", "50000", "100000"],
        max_snapshots: 300,
      }),
    })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok)
          throw new Error(data.message ?? "Historical curve unavailable");
        setCurve(data);
      })
      .catch((e) => {
        if (!controller.signal.aborted)
          setCurveError(
            e instanceof Error ? e.message : "Historical curve unavailable",
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setCurveLoading(false);
      });
    return () => controller.abort();
  }, [market, from, to, side]);
  return (
    <>
      <div className="sim-banner">
        <ShieldCheck size={17} />
        <span>
          Estimates assume static liquidity in the selected historical snapshot.
          Only observed levels are consumed; results are not guaranteed
          execution.
        </span>
      </div>
      <div className="sim-layout">
        <Panel
          title="Execution assumptions"
          kicker="Historical order-book walk"
        >
          <div className="sim-form">
            <div className="sim-meta">
              <span>Selected market</span>
              <b>{market || "Select a market above"}</b>
              <small>Snapshot {stamp(book?.observed_at)}</small>
            </div>
            <label>
              Direction
              <div className="segmented">
                <button
                  className={side === "buy" ? "selected buy" : ""}
                  onClick={() => setSide("buy")}
                >
                  <ArrowUpRight size={15} /> Buy market
                </button>
                <button
                  className={side === "sell" ? "selected sell" : ""}
                  onClick={() => setSide("sell")}
                >
                  <ArrowDownRight size={15} /> Sell market
                </button>
              </div>
            </label>
            <label>
              Order size denomination
              <select value={denom} onChange={(e) => setDenom(e.target.value)}>
                <option value="quote">Quote notional (USDC)</option>
                <option value="base">Base quantity</option>
              </select>
            </label>
            <label>
              Requested {denom === "quote" ? "quote notional" : "base quantity"}
              <div className="input-unit">
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={size}
                  onChange={(e) => setSize(e.target.value)}
                />
                <span>{denom === "quote" ? "USDC" : "base"}</span>
              </div>
            </label>
            <div className="preset-row">
              {["1000", "10000", "50000", "100000", "500000", "1000000"].map(
                (x) => (
                  <button
                    key={x}
                    onClick={() => setSize(x)}
                    className={size === x ? "chosen" : ""}
                  >
                    {Number(x) >= 1000000
                      ? `${Number(x) / 1000000}m`
                      : Number(x) >= 1000
                        ? `${Number(x) / 1000}k`
                        : x}
                  </button>
                ),
              )}
            </div>
            <input
              aria-label="Order size logarithmic control"
              type="range"
              min="3"
              max="6"
              step=".01"
              value={Math.log10(Math.max(Number(size) || 1000, 1000))}
              onChange={(e) =>
                setSize(String(Math.round(10 ** Number(e.target.value))))
              }
              className="range"
            />
            <button
              className="button primary run-button"
              onClick={run}
              disabled={busy || !book}
            >
              {busy ? "Walking observed levels…" : "Run snapshot simulation"}
              <ArrowUpRight size={15} />
            </button>
            <div className="sim-reference">
              Reference price: observed midpoint{" "}
              <b className="mono">{money(book?.metrics.midpoint)}</b>
            </div>
          </div>
        </Panel>
        <Panel
          title="Execution estimate"
          kicker="Complete and partial fills are distinguished"
        >
          <div className="sim-results">
            {result ? (
              <>
                <div className="fill-status">
                  <span
                    className={`status-dot ${r.partial ? "warning" : "good"}`}
                  />
                  <b>
                    {r.partial
                      ? "PARTIAL · OBSERVED DEPTH EXHAUSTED"
                      : "FULL FILL WITHIN OBSERVED DEPTH"}
                  </b>
                </div>
                <div className="result-grid">
                  <Metric
                    label="AVERAGE PRICE"
                    value={money(r.average_price as string)}
                  />
                  <Metric
                    label="MIDPOINT SLIPPAGE"
                    value={fmt(r.slippage_bps_mid as string, 3)}
                    unit="bps"
                  />
                  <Metric
                    label="BEST-QUOTE SLIPPAGE"
                    value={fmt(r.slippage_bps_best as string, 3)}
                    unit="bps"
                  />
                  <Metric
                    label="FILL %"
                    value={fmt(r.fill_pct as string, 2)}
                    unit="%"
                  />
                  <Metric
                    label="FILLED QUANTITY"
                    value={fmt(r.filled as string, 6)}
                  />
                  <Metric
                    label="EXECUTED NOTIONAL"
                    value={money(r.executed_notional as string)}
                  />
                  <Metric
                    label="REMAINDER"
                    value={fmt(r.remaining as string, 4)}
                  />
                </div>
                <div className="result-detail">
                  Levels consumed <b>{String(r.levels_consumed)}</b>
                  <span>
                    Best quote {money(r.best_executable_price as string)} ·
                    worst consumed {money(r.worst_consumed_price as string)} ·
                    terminal displacement{" "}
                    {fmt(r.terminal_displacement_bps as string, 3)} bps.
                    Snapshot-specific only.
                  </span>
                </div>
              </>
            ) : (
              <div className="result-placeholder">
                <div className="result-icon">
                  <Gauge size={24} />
                </div>
                <b>Set an order size and direction</b>
                <span>
                  The simulator walks actual recorded levels from the selected
                  snapshot. Results are not extrapolated beyond the observed
                  book.
                </span>
              </div>
            )}
            {error && <p className="inline-error">{error}</p>}
          </div>
        </Panel>
      </div>
      <Panel
        title="Historical execution cost"
        kicker={`${side === "buy" ? "Buy" : "Sell"} quote orders walked against each sampled observed book`}
      >
        {curveLoading && (
          <EmptyInline text="Walking sampled historical snapshots…" />
        )}
        {curveError && <p className="inline-error">{curveError}</p>}
        {curve && (
          <>
            <div className="metric-grid curve-metrics">
              <Metric
                label="SOURCE OBSERVATIONS"
                value={curve.source_observations.toLocaleString()}
              />
              <Metric
                label="SAMPLED BOOKS"
                value={curve.sampled_snapshots.toLocaleString()}
                note="Uniform sample; this is not every source snapshot."
              />
              <Metric
                label="QUOTE SIZES"
                value={String(curve.summaries.length)}
              />
              <Metric
                label="INVALID / ONE-SIDED"
                value={String(curve.invalid_or_one_sided_skipped)}
              />
            </div>
            <div className="compare-table-wrap">
              <table className="compare-table curve-table">
                <thead>
                  <tr>
                    <th>QUOTE ORDER</th>
                    <th>VALID / COMPLETE</th>
                    <th>MEDIAN SLIPPAGE</th>
                    <th>P90 / P95</th>
                    <th>WORST COMPLETE</th>
                    <th>FULL-FILL RATE</th>
                  </tr>
                </thead>
                <tbody>
                  {curve.summaries.map((row) => (
                    <tr key={row.quote_size}>
                      <td>{money(row.quote_size)}</td>
                      <td>
                        {row.valid_snapshots} / {row.complete_snapshots}
                      </td>
                      <td>{fmt(row.median_slippage_bps, 3)} bps</td>
                      <td>
                        {fmt(row.p90_slippage_bps, 3)} /{" "}
                        {fmt(row.p95_slippage_bps, 3)} bps
                      </td>
                      <td>{fmt(row.worst_complete_slippage_bps, 3)} bps</td>
                      <td>{fmt(row.full_fill_pct, 1)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div
              className="curve-strip"
              aria-label="Historical slippage observations"
            >
              {curve.cells
                .filter(
                  (_, i) =>
                    i % Math.max(1, Math.floor(curve.cells.length / 800)) === 0,
                )
                .map((cell, i) => (
                  <i
                    key={`${cell.time}-${cell.quote_size}-${i}`}
                    className={cell.partial ? "partial" : ""}
                    title={`${stamp(cell.time)} · ${money(cell.quote_size)} · ${fmt(cell.slippage_bps, 3)} bps · fill ${fmt(cell.fill_pct, 2)}%`}
                    style={{
                      left: `${Math.max(0, Math.min(100, ((Date.parse(cell.time) - Date.parse(`${from}T00:00:00Z`)) / (Date.parse(`${to}T23:59:59Z`) - Date.parse(`${from}T00:00:00Z`))) * 100))}%`,
                      bottom: `${Math.min(90, Math.max(4, Number(cell.quote_size) == 1000 ? 12 : Number(cell.quote_size) == 10000 ? 32 : Number(cell.quote_size) == 50000 ? 56 : 78))}%`,
                    }}
                  />
                ))}
            </div>
            <div className="curve-legend">
              <span>
                <i /> Full observed fill
              </span>
              <span>
                <i className="partial" /> Partial observed fill
              </span>
              <small>
                Each mark is a sampled source snapshot. Tooltip gives timestamp,
                quote size, slippage and fill. No interpolation.
              </small>
            </div>
          </>
        )}
        {!curveLoading && !curveError && !curve && (
          <EmptyInline text="Load a market and date window to calculate historical execution costs." />
        )}
      </Panel>
    </>
  );
}
function Replay({
  marketId,
  venue,
  points,
  book,
  index,
  setIndex,
  playing,
  setPlaying,
  selectedAt,
  onSelect,
  onNext,
  speed,
  setSpeed,
}: {
  marketId: string;
  venue: string;
  points: Point[];
  book: BookData | null;
  index: number;
  setIndex: (i: number) => void;
  playing: boolean;
  setPlaying: (p: boolean) => void;
  selectedAt: string;
  onSelect: (p: Point) => void;
  onNext: () => void;
  speed: number;
  setSpeed: (n: number) => void;
}) {
  const [bookmarks, setBookmarks] = useState<ReplayBookmark[]>([]);
  const [loopRange, setLoopRange] = useState(false);

  const gaps = useMemo(() => detectObservationGaps(points), [points]);
  const p = points[index];
  const currentGap = gaps.find((g) => g.afterIndex === index);

  useEffect(() => {
    if (!loopRange || !playing || points.length === 0) return;
    if (index >= points.length - 1) {
      setIndex(0);
      if (points[0]) onSelect(points[0]);
    }
  }, [loopRange, playing, index, points, setIndex, onSelect]);

  const addBookmark = () => {
    const time = selectedAt || p?.time || book?.observed_at;
    if (!time || bookmarks.some((b) => b.time === time)) return;
    setBookmarks((prev) => [
      ...prev,
      {
        time,
        label: `Snapshot #${index + 1}`,
        midpoint: p?.midpoint ?? book?.metrics.midpoint ?? null,
        spread_bps: p?.spread_bps ?? book?.metrics.spread_bps ?? null,
      },
    ]);
  };

  const exportState = () => {
    const payload = buildReplayStateExport({
      market: marketId,
      venue,
      selectedAt,
      point: p ?? null,
      book,
      bookmarks,
      gaps,
    });
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `depthlens-replay-${marketId || "market"}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <>
      <div className="replay-banner">
        <div className="replay-stamp">
          <span>OBSERVED SNAPSHOT</span>
          <b className="mono">
            {stamp(selectedAt || p?.time || book?.observed_at)}
          </b>
        </div>
        <div className="replay-stat">
          <small>MIDPOINT</small>
          <b className="mono">{money(p?.midpoint ?? book?.metrics.midpoint)}</b>
        </div>
        <div className="replay-stat">
          <small>SPREAD</small>
          <b className="mono">
            {fmt(p?.spread_bps ?? book?.metrics.spread_bps, 3)} bps
          </b>
        </div>
        <div className="replay-stat">
          <small>IMBALANCE</small>
          <b className="mono">
            {fmt(p?.imbalance ?? book?.metrics.imbalance, 3)}
          </b>
        </div>
        <div className="replay-stat">
          <small>GAPS DETECTED</small>
          <b className="mono">
            {gaps.length}
            {currentGap ? ` (${currentGap.missingIntervals}m gap next)` : ""}
          </b>
        </div>
      </div>
      {currentGap && (
        <div className="replay-gap-alert" role="status">
          <AlertTriangle size={14} />
          <span>
            Missing observation gap after this snapshot:{" "}
            {currentGap.missingIntervals} minute(s) unobserved between{" "}
            {stamp(currentGap.fromTime)} and {stamp(currentGap.toTime)}. No
            artificial ticks are interpolated.
          </span>
        </div>
      )}
      <Panel
        title="Historical replay"
        kicker="Playback changes the display rate of recorded observations"
        action={
          <div className="replay-header-actions">
            <button
              type="button"
              className="text-action"
              onClick={addBookmark}
              title="Bookmark current timestamp"
            >
              <Bookmark size={13} /> Bookmark
            </button>
            <button
              type="button"
              className="text-action"
              onClick={exportState}
              title="Export synchronized replay state"
            >
              <Download size={13} /> Export JSON
            </button>
            <span className="pill">NO INTERPOLATION</span>
          </div>
        }
      >
        <Heatmap points={points} onSelect={onSelect} />
        <div className="replay-controls">
          <button
            className="mini-icon"
            onClick={() => {
              setIndex(Math.max(0, index - 1));
              if (points[index - 1]) onSelect(points[index - 1]);
            }}
            aria-label="Previous observation"
          >
            <ArrowDownRight className="rotate-icon" size={16} />
          </button>
          <button
            className="play-button"
            onClick={() => setPlaying(!playing)}
            aria-label={playing ? "Pause" : "Play"}
          >
            {playing ? <Pause size={16} /> : <Play size={16} />}
          </button>
          <button
            className="mini-icon"
            onClick={onNext}
            aria-label="Next observation"
          >
            <ArrowUpRight size={16} />
          </button>
          <div className="replay-scrubber-wrap">
            <input
              type="range"
              min="0"
              max={Math.max(0, points.length - 1)}
              value={index}
              onChange={(e) => {
                const i = Number(e.target.value);
                setIndex(i);
                if (points[i]) onSelect(points[i]);
              }}
              className="range replay-range"
            />
            {points.length > 1 &&
              gaps.map((g) => (
                <span
                  key={g.afterIndex}
                  className="replay-gap-marker"
                  style={{
                    left: `${((g.afterIndex + 0.5) / (points.length - 1)) * 100}%`,
                  }}
                  title={`Missing ${g.missingIntervals}m between ${stamp(g.fromTime)} and ${stamp(g.toTime)}`}
                />
              ))}
          </div>
          <span className="mono replay-count">
            {points.length ? index + 1 : 0} / {points.length}
          </span>
          <select
            aria-label="Jump to timestamp"
            value={index}
            onChange={(e) => {
              const i = Number(e.target.value);
              setIndex(i);
              if (points[i]) onSelect(points[i]);
            }}
          >
            {points.map((pt, i) => (
              <option key={pt.time} value={i}>
                {stamp(pt.time)}
              </option>
            ))}
          </select>
          <button
            type="button"
            className={`mini-icon ${loopRange ? "active" : ""}`}
            onClick={() => setLoopRange((v) => !v)}
            aria-label="Loop selected range"
            title="Loop selected range"
          >
            <Repeat size={14} />
          </button>
          <select
            aria-label="Playback rate"
            value={speed}
            onChange={(e) => setSpeed(Number(e.target.value))}
          >
            <option value={1}>1×</option>
            <option value={2}>2×</option>
            <option value={5}>5×</option>
            <option value={10}>10×</option>
          </select>
        </div>
        {bookmarks.length > 0 && (
          <div className="replay-bookmarks">
            <span className="bookmarks-title">
              BOOKMARKS ({bookmarks.length})
            </span>
            <div className="bookmarks-list">
              {bookmarks.map((bm) => (
                <div key={bm.time} className="bookmark-chip">
                  <button
                    type="button"
                    onClick={() => {
                      const idx = points.findIndex((pt) => pt.time === bm.time);
                      if (idx >= 0) {
                        setIndex(idx);
                        onSelect(points[idx]);
                      }
                    }}
                  >
                    <Bookmark size={11} />
                    <span className="mono">{stamp(bm.time)}</span>
                    <small className="mono">{money(bm.midpoint)}</small>
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove bookmark ${bm.time}`}
                    onClick={() =>
                      setBookmarks((prev) =>
                        prev.filter((item) => item.time !== bm.time),
                      )
                    }
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </Panel>
      <div className="lower-grid replay-lower">
        <Panel
          title="Order-book ladder"
          kicker={
            book
              ? stamp(selectedAt || book.observed_at)
              : "Select a timestamp above"
          }
        >
          <OrderLadder book={book} showControls />
        </Panel>
        <Panel title="Cumulative depth" kicker="Observed sampled levels">
          <DepthChart book={book} />
        </Panel>
      </div>
    </>
  );
}
type ComparisonReport = {
  market: string;
  observations: number;
  aligned_observations: number;
  median_spread_bps: string | null;
  spread_mad_bps: string | null;
  median_bid_notional: string | null;
  median_ask_notional: string | null;
  median_imbalance: string | null;
  median_buy_slippage_bps: string | null;
  median_sell_slippage_bps: string | null;
  buy_full_fill_pct: string | null;
  sell_full_fill_pct: string | null;
  median_bid_hhi: string | null;
  median_ask_hhi: string | null;
};
function Compare({
  markets,
  ids,
  setIds,
  selectedMarket,
  from,
  to,
}: {
  markets: Market[];
  ids: string[];
  setIds: (x: string[]) => void;
  selectedMarket: string;
  from: string;
  to: string;
}) {
  const selected = ids.length ? ids : [selectedMarket].filter(Boolean);
  const selectedKey = selected.join(",");
  const [quoteSize, setQuoteSize] = useState("10000");
  const [reports, setReports] = useState<ComparisonReport[]>([]);
  const [aligned, setAligned] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const toggle = (id: string) =>
    setIds(
      selected.includes(id)
        ? selected.filter((x) => x !== id)
        : [...selected, id].slice(0, 5),
    );
  useEffect(() => {
    if (!selectedKey) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    void fetch(`${API}/compare`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        markets: selectedKey.split(","),
        from: `${from}T00:00:00`,
        to: `${to}T23:59:59`,
        quote_size: quoteSize,
        max_snapshots: 1000,
      }),
    })
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.message ?? "Comparison unavailable");
        setReports(j.reports ?? []);
        setAligned(j.aligned_observations ?? 0);
      })
      .catch((e) => {
        if (!controller.signal.aborted)
          setError(e instanceof Error ? e.message : "Comparison unavailable");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [selectedKey, from, to, quoteSize]);
  return (
    <>
      <Panel
        title="Select markets"
        kicker="Compare up to five venue-prefixed markets"
      >
        <div className="compare-selector">
          {markets.slice(0, 60).map((m) => (
            <button
              key={m.id}
              onClick={() => toggle(m.id)}
              className={selected.includes(m.id) ? "chosen" : ""}
            >
              <span className="market-dot">{m.coin.slice(0, 1)}</span>
              <b>{m.coin}</b>
              <small>{m.venue}</small>
            </button>
          ))}
        </div>
        <label className="compare-size">
          Fixed quote notional
          <select
            value={quoteSize}
            onChange={(e) => setQuoteSize(e.target.value)}
          >
            <option value="1000">1,000</option>
            <option value="10000">10,000</option>
            <option value="50000">50,000</option>
            <option value="100000">100,000</option>
            <option value="500000">500,000</option>
          </select>
        </label>
      </Panel>
      <div className="metric-grid compare-metrics">
        <Metric label="MARKETS SELECTED" value={String(selected.length)} />
        <Metric
          label="ALIGNED OBSERVATIONS"
          value={String(aligned)}
          note="Intersection of exact UTC timestamps across the bounded samples, not full-interval coverage."
        />
        <Metric label="TIME ALIGNMENT" value="UTC exact timestamps" />
        <Metric label="REFERENCE ORDER" value={money(quoteSize)} />
      </div>
      <Panel
        title="Observed market comparison"
        kicker="Each market is sampled independently; all metrics retain their venue identity"
      >
        <div className="compare-table-wrap">
          <table className="compare-table">
            <thead>
              <tr>
                <th>MARKET</th>
                <th>OBS.</th>
                <th>MEDIAN SPREAD / MAD</th>
                <th>BID / ASK DEPTH</th>
                <th>IMBALANCE</th>
                <th>BUY / SELL SLIPPAGE</th>
                <th>FULL-FILL RATE</th>
                <th>BID / ASK HHI</th>
              </tr>
            </thead>
            <tbody>
              {reports.map((r) => (
                <tr key={r.market}>
                  <td>{r.market}</td>
                  <td>{r.observations}</td>
                  <td>
                    {fmt(r.median_spread_bps, 3)} / {fmt(r.spread_mad_bps, 3)}{" "}
                    bps
                    <br />
                    <small>median / median absolute deviation</small>
                  </td>
                  <td>
                    {money(r.median_bid_notional)} /{" "}
                    {money(r.median_ask_notional)}
                  </td>
                  <td>{fmt(r.median_imbalance, 3)}</td>
                  <td>
                    {fmt(r.median_buy_slippage_bps, 3)} /{" "}
                    {fmt(r.median_sell_slippage_bps, 3)} bps
                  </td>
                  <td>
                    {fmt(r.buy_full_fill_pct, 1)}% /{" "}
                    {fmt(r.sell_full_fill_pct, 1)}%
                  </td>
                  <td>
                    {fmt(r.median_bid_hhi, 4)} / {fmt(r.median_ask_hhi, 4)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {loading && (
            <EmptyInline text="Comparing bounded source observations…" />
          )}
          {error && <p className="inline-error">{error}</p>}
          {!loading && !error && !reports.length && (
            <EmptyInline text="Select one or more markets with overlapping data in this date range." />
          )}
        </div>
      </Panel>
      <Panel
        title="Comparative depth and execution coverage"
        kicker="No incompatible base quantities or unobserved depth are summed"
      >
        <div className="compare-rows">
          {reports.map((r) => {
            const m = markets.find((x) => x.id === r.market);
            return (
              <div className="compare-row" key={r.market}>
                <span className="market-dot">{m?.coin.slice(0, 1)}</span>
                <b>{m?.coin ?? r.market}</b>
                <small>{m?.venue}</small>
                <div className="compare-track">
                  <i
                    style={{
                      width: `${Math.max(0, Math.min(100, Number(r.buy_full_fill_pct ?? 0)))}%`,
                    }}
                  />
                </div>
                <span className="mono">
                  {r.aligned_observations} aligned · {r.observations} sampled
                </span>
              </div>
            );
          })}
        </div>
        <p className="subtle-note">
          Statistics use complete fills where indicated. Quotes remain in source
          units; cross-quote conversion is not applied.
        </p>
      </Panel>
    </>
  );
}
function Intelligence({
  points,
  metrics,
}: {
  points: Point[];
  metrics?: Metrics;
}) {
  const values = points
    .map((p) => Number(p.spread_bps))
    .filter(Number.isFinite);
  const sorted = [...values].sort((a, b) => a - b);
  const median = (xs: number[]) =>
    xs.length ? xs[Math.floor(xs.length * 0.5)] : null;
  const med = median(sorted);
  const p90 = sorted.length
    ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))]
    : null;
  const mad =
    med === null
      ? 0
      : (median(sorted.map((x) => Math.abs(x - med)) ?? []) ?? 0);
  const threshold = med === null ? Infinity : med + 3 * 1.4826 * mad;
  const unusual = points.filter((p) => Number(p.spread_bps) > threshold);
  return (
    <>
      <div className="metric-grid">
        <Metric label="OBSERVATIONS" value={String(values.length)} />
        <Metric label="MEDIAN SPREAD" value={fmt(med, 3)} unit="bps" />
        <Metric label="P90 SPREAD" value={fmt(p90, 3)} unit="bps" />
        <Metric label="CURRENT IMBALANCE" value={fmt(metrics?.imbalance, 3)} />
        <Metric
          label="WIDE-SPREAD OUTLIERS"
          value={String(unusual.length)}
          note="Descriptive observations above median + 3 scaled MAD; no predictive label."
        />
        <Metric label="BASELINE METHOD" value="Median + 3 scaled MAD" />
      </div>
      <Panel
        title="Liquidity regime timeline"
        kicker="Robust spread outliers · descriptive, with no predictive labels"
      >
        <div className="regime-strip">
          {points.map((p, i) => {
            const wide = Number(p.spread_bps) > threshold;
            return (
              <span
                key={`${p.time}-${i}`}
                title={`${stamp(p.time)} · ${fmt(p.spread_bps, 3)} bps${wide ? " · wide-spread outlier" : ""}`}
                className={wide ? "regime-wide" : "regime-normal"}
              />
            );
          })}
        </div>
        <div className="regime-legend">
          <span>
            <i className="regime-normal" /> Within selected sample baseline
          </span>
          <span>
            <i className="regime-wide" /> Above median + 3 scaled MAD
          </span>
        </div>
      </Panel>
      <Panel
        title="Interpretation and scope"
        kicker="Quality of data is independent from market liquidity"
      >
        <p className="method-copy">
          The flags describe observed spread distributions in the selected
          snapshots. Liquidity concentrations reflect aggregated displayed
          levels; they do not reveal order-level persistence, cancellations,
          hidden liquidity, or execution intent.
        </p>
        <div className="scope-tags">
          <span>Observed book only</span>
          <span>Gaps preserved</span>
          <span>No prediction</span>
        </div>
      </Panel>
    </>
  );
}
function DataExplorer({
  dataset,
  markets,
  points,
  selectedMarket,
  onRefresh,
}: {
  dataset: Dataset | null;
  markets: Market[];
  points: Point[];
  selectedMarket: string;
  onRefresh: () => void;
}) {
  return (
    <>
      <div className="dataset-state">
        <div className="state-icon">
          <Database size={23} />
        </div>
        <div>
          <span className="eyebrow">SOURCE STATUS</span>
          <h2>
            {dataset?.status === "ready"
              ? "Historical archive indexed"
              : "No local shards found"}
          </h2>
          <p>
            {dataset?.status === "ready"
              ? "The API reads local Parquet partitions and preserves source timestamps and schema."
              : "A real upstream daily Parquet file is required before market values or visualizations can appear."}
          </p>
        </div>
        <div className="state-action">
          <button className="button subtle" onClick={onRefresh}>
            <RotateCcw size={14} /> Refresh status
          </button>
          <code>pnpm data:sample</code>
        </div>
      </div>
      <div className="metric-grid">
        <Metric label="SOURCE PARTITIONS" value={String(dataset?.files ?? 0)} />
        <Metric label="DISCOVERED MARKETS" value={String(markets.length)} />
        <Metric label="OBSERVATIONS LOADED" value={String(points.length)} />
        <Metric
          label="LOCAL STORAGE"
          value={
            dataset?.storage_bytes
              ? `${(dataset.storage_bytes / 1024 ** 3).toFixed(2)} GB`
              : "—"
          }
        />
      </div>
      <div className="data-grid">
        <Panel
          title="Dataset source"
          kicker="Dataset revision is recorded in the ingestion manifest"
        >
          <div className="data-kv">
            <span>Provider</span>
            <b>{dataset?.source ?? "Hydromancer/hyperliquid-reservoir"}</b>
            <span>Subset</span>
            <b>{dataset?.subset ?? "orderbooks_perps"}</b>
            <span>Revision</span>
            <b className="mono">{dataset?.revision ?? "Not ingested"}</b>
            <span>Ingested partitions</span>
            <b>{dataset?.files ?? 0}</b>
            <span>Storage footprint</span>
            <b>
              {dataset?.storage_bytes
                ? `${(dataset.storage_bytes / 1024 ** 2).toFixed(1)} MB`
                : "—"}
            </b>
          </div>
        </Panel>
        <Panel
          title="Parquet feature schema"
          kicker="Verified from Hugging Face dataset viewer"
        >
          <div className="schema-table">
            {Object.entries(
              dataset?.schema ?? {
                coin: "string",
                dex: "string",
                time: "timestamp[us, UTC]",
                block_time_ms: "int64",
                block_number: "uint64",
                bids: "list<struct<px:string,sz:string,n:uint32>>",
                asks: "list<struct<px:string,sz:string,n:uint32>>",
              },
            ).map(([k, v]) => (
              <div key={k}>
                <code>{k}</code>
                <span>{v}</span>
              </div>
            ))}
          </div>
        </Panel>
      </div>
      <Panel
        title="Market catalog"
        kicker={`${markets.length} venue-prefixed market identities`}
      >
        <MarketCatalog
          markets={markets}
          points={points}
          selectedMarket={selectedMarket}
        />
      </Panel>
    </>
  );
}
const marketTableFeatures = tableFeatures({});
function MarketCatalog({
  markets,
  points,
  selectedMarket,
}: {
  markets: Market[];
  points: Point[];
  selectedMarket: string;
}) {
  const columns: ColumnDef<typeof marketTableFeatures, Market>[] = [
    {
      accessorKey: "coin",
      header: "MARKET",
      cell: (info) => <b>{info.getValue<string>()}</b>,
    },
    { accessorKey: "venue", header: "VENUE" },
    {
      accessorKey: "id",
      header: "CANONICAL ID",
      cell: (info) => <code>{info.getValue<string>()}</code>,
    },
    {
      accessorFn: (row) =>
        row.id === selectedMarket ? `${points.length} loaded` : "—",
      id: "coverage",
      header: "COVERAGE",
    },
  ];
  const table = useTable({
    features: marketTableFeatures,
    columns,
    data: markets,
  });
  const parent = useRef<HTMLDivElement>(null);
  const rows = table.getRowModel().rows;
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => parent.current,
    estimateSize: () => 34,
    overscan: 10,
    useFlushSync: false,
  });
  return (
    <div className="catalog-table catalog-scroll" ref={parent}>
      <table className="catalog-native">
        <thead>
          {table.getHeaderGroups().map((group) => (
            <tr key={group.id}>
              {group.headers.map((header) => (
                <th key={header.id}>
                  {header.isPlaceholder ? null : (
                    <table.FlexRender header={header} />
                  )}
                </th>
              ))}
            </tr>
          ))}
        </thead>
        <tbody style={{ height: `${virtualizer.getTotalSize()}px` }}>
          {virtualizer.getVirtualItems().map((v) => {
            const row = rows[v.index];
            return (
              <tr
                key={row.id}
                style={{
                  height: `${v.size}px`,
                  transform: `translateY(${v.start}px)`,
                }}
              >
                {row.getAllCells().map((cell) => (
                  <td key={cell.id}>
                    <table.FlexRender cell={cell} />
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Methodology() {
  return (
    <>
      <div className="method-alert">
        <ShieldCheck size={18} />
        <b>
          Execution estimates use historical snapshots containing up to 20 bid
          and 20 ask price levels. They do not guarantee executable liquidity or
          actual market-order outcomes.
        </b>
      </div>
      <div className="method-grid">
        {[
          {
            t: "Data provenance",
            p: "DepthLens reads the orderbooks_perps subset from Hydromancer/hyperliquid-reservoir. Each source record has venue (dex), market (coin), UTC microsecond time, block metadata, and aggregated bid and ask levels.",
          },
          {
            t: "Midpoint and spread",
            p: "Midpoint is (best bid + best ask) / 2. Absolute spread is best ask − best bid. Relative spread is spread / midpoint × 10,000, in basis points. A valid two-sided book is required.",
          },
          {
            t: "Depth and imbalance",
            p: "Level quote notional is price × aggregate size. Observed bid and ask totals cover only the levels present in that snapshot. Imbalance is (bid notional − ask notional) / combined observed notional.",
          },
          {
            t: "Market order simulation",
            p: "A buy consumes asks in ascending price order; a sell consumes bids in descending order. The snapshot is held static. Partial fills are returned when recorded depth runs out, with remainder preserved.",
          },
          {
            t: "Historical aggregation",
            p: "Time series use actual source observations. Missing intervals are not interpolated, zero-filled, or presented as resting liquidity. The source cadence is approximately one minute, not a tick stream.",
          },
          {
            t: "Coverage and boundaries",
            p: "The source provides aggregated top-of-book depth and can omit hidden liquidity, levels beyond the observed boundary, changes between samples, queue position, latency, and realized outcomes.",
          },
        ].map((x) => (
          <Panel key={x.t} title={x.t}>
            <p className="method-copy">{x.p}</p>
          </Panel>
        ))}
      </div>
      <Panel
        title="Not observable from this dataset"
        kicker="These limits apply to every visualization and estimate"
      >
        <div className="scope-tags">
          <span>Individual orders</span>
          <span>Hidden liquidity</span>
          <span>Depth beyond recorded levels</span>
          <span>Between-snapshot changes</span>
          <span>Queue position</span>
          <span>Actual traded volume</span>
          <span>Realized executions</span>
          <span>Cancellation vs execution</span>
        </div>
      </Panel>
    </>
  );
}
function Settings({
  palette,
  setPalette,
  heatScale,
  setHeatScale,
}: {
  palette: string;
  setPalette: (x: string) => void;
  heatScale: string;
  setHeatScale: (x: string) => void;
}) {
  return (
    <>
      <Panel title="Visualization preferences" kicker="Saved in this workspace">
        <div className="settings-form">
          <label>
            Heatmap intensity
            <select
              value={heatScale}
              onChange={(e) => setHeatScale(e.target.value)}
            >
              <option value="log">Logarithmic</option>
              <option value="linear">Linear</option>
            </select>
            <small>
              Controls the display transform; cell values remain observed quote
              notional.
            </small>
          </label>
          <label>
            Color palette
            <select
              value={palette}
              onChange={(e) => setPalette(e.target.value)}
            >
              <option value="standard">Bid / ask distinction</option>
              <option value="accessible">High-contrast accessible</option>
            </select>
            <small>
              Side identity remains encoded by labels and spatial position.
            </small>
          </label>
          <label>
            Appearance
            <button
              className="button subtle"
              onClick={() =>
                document.documentElement.classList.toggle("light-mode")
              }
            >
              <Moon size={15} /> Toggle dark / light
            </button>
          </label>
        </div>
      </Panel>
      <Panel title="Keyboard shortcuts">
        <div className="shortcut-list">
          <span>Open view and market search</span>
          <kbd>⌘ K</kbd>
          <span>Pause or play historical replay</span>
          <kbd>Space</kbd>
          <span>Close dialogs and fullscreen</span>
          <kbd>Esc</kbd>
        </div>
      </Panel>
      <Panel title="Shareable research state">
        <p className="method-copy">
          The selected market and UTC date range are encoded in this page URL.
          Copy the address bar to share the same research scope.
        </p>
      </Panel>
    </>
  );
}
