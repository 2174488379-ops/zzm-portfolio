#!/usr/bin/env node
// 拉取真实数据快照：扶摇 REST（12 股行情+估值+热榜+涨跌停池+异动解读）+ iFinD MCP（12 股公告/资讯+热榜）。
// 输出：out/live_snapshot_<as_of>.json（给产品接入） + out/ifind_events_raw_<as_of>.json（完整原文）。
import fs from 'node:fs';
import path from 'node:path';
import { loadRuntimeCredentials } from '../src/credentials.mjs';
import { FuyaoClient } from '../src/fuyao.mjs';
import { IfindClient } from '../src/ifind.mjs';
import { loadSeed, getWatchlist, seedMeta, PACKAGE_ROOT, WORK_ROOT } from '../src/watchlist.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const OUT_DIR = path.join(PACKAGE_ROOT, 'out');
fs.mkdirSync(OUT_DIR, { recursive: true });

const seed = loadSeed();
const meta = seedMeta(seed);
const watch = getWatchlist(seed);
const codes = watch.map((w) => w.thscode);
const codeToWatch = new Map(watch.map((w) => [w.thscode, w]));
const asOf = meta.as_of || new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date());

function shiftDate(ymd, deltaDays) {
  const ms = Date.parse(`${ymd}T00:00:00+08:00`) + deltaDays * 86400000;
  return new Date(ms + 8 * 3600000).toISOString().slice(0, 10);
}
const startDate = shiftDate(asOf, -7); // 约 5 个交易日窗口

const creds = loadRuntimeCredentials();
if (!creds.fuyao || !creds.ifind) {
  console.error('缺少凭证：需要 FUYAO_API_KEY / IFIND_MCP_TOKEN（或 ~/.dsh/secrets 下两文件）');
  process.exit(2);
}

const fuyao = new FuyaoClient({ apiKey: creds.fuyao.value, timeoutMs: 25000, maxRetries: 2 });
const ifind = new IfindClient({ token: creds.ifind.value, timeoutMs: 45000, maxRetries: 3, retryDelayMs: 5000 });
const diagnostics = { fuyao: {}, ifind: {} };

async function step(bucket, key, fn) {
  const t = Date.now();
  try {
    const value = await fn();
    diagnostics[bucket][key] = { ok: true, durationMs: Date.now() - t };
    return value;
  } catch (e) {
    diagnostics[bucket][key] = { ok: false, durationMs: Date.now() - t, error: String(e.message).slice(0, 300) };
    console.warn(`⚠️ ${bucket}.${key} 失败：${e.message}`);
    return null;
  }
}

const clip = (s, n = 280) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

// ---------- 1. 扶摇 REST ----------
const t0 = Date.now();
const snap = await step('fuyao', 'prices_snapshot', () => fuyao.snapshot(codes));
const vals = await step('fuyao', 'valuations_snapshot', () => fuyao.valuations(codes));
const hot = await step('fuyao', 'hot_stock_list', () => fuyao.hotStockList({ limit: 100 }));
const dateMs = Date.parse(`${asOf}T00:00:00+08:00`);
const upPool = await step('fuyao', 'limit_up_pool', () => fuyao.limitUpPool({ dateMs, size: 200 }));
const downPool = await step('fuyao', 'limit_down_pool', () => fuyao.limitDownPool({ dateMs, size: 200 }));
const anom = await step('fuyao', 'anomaly_analysis_list', () => fuyao.anomalyAnalysisList());
diagnostics.fuyao.totalMs = Date.now() - t0;

const snapBy = new Map((snap?.data?.item ?? []).map((x) => [x.thscode, x]));
const valBy = new Map((vals?.data?.item ?? []).map((x) => [x.thscode, x]));

const quotes = watch.map((w) => {
  const s = snapBy.get(w.thscode) ?? {};
  const v = valBy.get(w.thscode) ?? {};
  return {
    code: w.code,
    name: w.name,
    thscode: w.thscode,
    last_price: s.last_price ?? null,
    price_change: s.price_change ?? null,
    price_change_ratio_pct: s.price_change_ratio_pct ?? null,
    open_price: s.open_price ?? null,
    high_price: s.high_price ?? null,
    low_price: s.low_price ?? null,
    prev_price: s.prev_price ?? null,
    volume: s.volume ?? null,
    turnover_yuan: s.turnover ?? null,
    pe_ttm: v.pe_ttm ?? null,
    pe_mrq: v.pe_mrq ?? null,
    pb_mrq: v.pb_mrq ?? null,
    ps_ttm: v.ps_ttm ?? null,
    pcf_ttm: v.pcf_ttm ?? null,
    source: 'fuyao',
  };
});
diagnostics.fuyao.missingQuotes = codes.filter((c) => !snapBy.has(c));
diagnostics.fuyao.missingValuations = codes.filter((c) => !valBy.has(c));
const snapTs = snap?.data?.timestamp ?? null;

const hotItems = (hot?.data?.item ?? []).map((x) => ({
  thscode: x.thscode, ticker: x.ticker, name: x.name, rank: x.rank,
  heat: x.heat, rank_change: x.rank_change, rank_trend: x.rank_trend,
}));
const hotWatch = hotItems.filter((x) => codeToWatch.has(x.thscode));

const upRows = upPool?.data?.item ?? [];
const downRows = downPool?.data?.item ?? [];
const upWatch = upRows.filter((x) => codeToWatch.has(x.thscode));
const downWatch = downRows.filter((x) => codeToWatch.has(x.thscode));

const anomalies = (anom?.data?.item ?? []).filter((x) => codeToWatch.has(x.thscode)).map((x) => ({
  thscode: x.thscode,
  stock_name: x.stock_name,
  tag_name: x.tag_name,
  keyword_list: x.keyword_list ?? [],
  analysis_content: x.analysis_content,
  source: 'fuyao',
}));

// ---------- 2. 扶摇 MCP 交叉验证 ----------
const mcpCheck = await step('fuyao', 'mcp_snapshot_crosscheck', async () => {
  const tools = await fuyao.mcpTools('a-share');
  const tool = tools.find((t) => t.name === 'get_a_share_prices_snapshot');
  const r = await fuyao.mcpJson('a-share', tool.name, { thscodes: '300750.SZ,300308.SZ' });
  return { toolCount: tools.length, itemCount: r?.data?.item?.length ?? 0, server: fuyao.mcp('a-share').serverInfo };
});

// ---------- 3. iFinD MCP：每只观察股的公告、资讯 ----------
const rawEvents = [];
const announcements = [];
const news = [];
const ifindFailures = [];
const t1 = Date.now();

await ifind.connect();
const ifindTools = await step('ifind', 'tools_list', () => ifind.listTools());

const NOTICE_QUERY_VARIANTS = (name) => [`${name} 最新公告`, `${name} 近期重大事项公告`, `${name} 公告`];
const IFIND_PACE_MS = 2200; // 实测：密集调用会 429「请求过于频繁」，留足间隔

for (const w of watch) {
  // 公告：不同证券适合的检索词不同，逐词兜底；iFinD 无结果时 data 可能是提示文本而非数组。
  const noticeTried = [];
  try {
    let rows = [];
    let chosenQuery = null;
    for (const q of NOTICE_QUERY_VARIANTS(w.name)) {
      let r;
      try {
        r = await ifind.searchNotice({ query: q, start: startDate, end: asOf, size: 4 });
      } catch (e) {
        noticeTried.push({ query: q, error: String(e.message).slice(0, 120) });
        await sleep(IFIND_PACE_MS);
        continue;
      }
      if (Array.isArray(r.data)) {
        const rr = r.data.filter((x) => x && x['公告标题']);
        noticeTried.push({ query: q, count: rr.length });
        if (rr.length) { rows = rr.slice(0, 4); chosenQuery = q; break; }
      } else {
        noticeTried.push({ query: q, count: 0, note: String(r.data ?? '').replace(/\s+/g, ' ').slice(0, 60) });
      }
      await sleep(IFIND_PACE_MS);
    }
    diagnostics.ifind[`notice_${w.code}`] = { ok: rows.length > 0, count: rows.length, chosenQuery, tried: noticeTried };
    for (const x of rows) {
      const rec = {
        kind: 'announcement', code: w.code, name: w.name, thscode: w.thscode,
        date: x['日期'] ?? null, title: x['公告标题'], snippet: clip(x['公告片段内容'], 280),
        content: x['公告片段内容'] ?? '', source: 'iFinD MCP · search_notice',
      };
      rawEvents.push(rec);
      announcements.push({ ...rec, snippet: clip(rec.snippet, 200) });
    }
  } catch (e) {
    diagnostics.ifind[`notice_${w.code}`] = { ok: false, error: String(e.message).slice(0, 200), tried: noticeTried };
    ifindFailures.push(`notice ${w.code}: ${e.message.slice(0, 120)}`);
  }
  await sleep(IFIND_PACE_MS);

  // 资讯
  try {
    const r = await ifind.searchNews({ query: `${w.name} 最新消息`, start: startDate, end: asOf, size: 4 });
    const rows = (Array.isArray(r.data) ? r.data : []).filter((x) => x && x['资讯标题']);
    diagnostics.ifind[`news_${w.code}`] = { ok: rows.length > 0, count: rows.length };
    for (const x of rows) {
      const rec = {
        kind: 'news', code: w.code, name: w.name, thscode: w.thscode,
        date: x['日期'] ?? null, title: x['资讯标题'], snippet: clip(x['资讯内容'], 280),
        content: x['资讯内容'] ?? '', sourceName: x['新闻来源'] ?? '', url: x['URL'] ?? '',
        source: 'iFinD MCP · search_news',
      };
      rawEvents.push(rec);
      news.push({ ...rec, snippet: clip(rec.snippet, 200) });
    }
  } catch (e) {
    diagnostics.ifind[`news_${w.code}`] = { ok: false, error: String(e.message).slice(0, 200) };
    ifindFailures.push(`news ${w.code}: ${e.message.slice(0, 120)}`);
  }
  await sleep(IFIND_PACE_MS);
}

// 去重（同股同标题同日期）
function dedupeBy(arr, keyFn) {
  const seen = new Set();
  return arr.filter((x) => { const k = keyFn(x); if (seen.has(k)) return false; seen.add(k); return true; });
}
const announcementsU = dedupeBy(announcements, (x) => `${x.code}|${x.date}|${x.title}`);
const newsU = dedupeBy(news, (x) => `${x.code}|${x.url || x.title}`);
const rawEventsU = dedupeBy(rawEvents, (x) => `${x.kind}|${x.code}|${x.date}|${x.title}|${x.url ?? ''}`);
const byDateDesc = (a, b) => String(b.date ?? '').localeCompare(String(a.date ?? ''));
announcementsU.sort(byDateDesc);
newsU.sort(byDateDesc);

const trending = await step('ifind', 'search_trending_news', async () => {
  const r = await ifind.searchTrendingNews({ size: 10 });
  const rows = (Array.isArray(r.data?.result) ? r.data.result : [])
    .filter((x) => x && String(x['资讯标题'] ?? '').trim())
    .map((x, i) => ({
      rank: i + 1, title: x['资讯标题'], heat: x['资讯热度'] ?? null,
      sourceName: x['信息来源'] ?? '', url: x['URL'] ?? '', snippet: clip(x['资讯内容'], 200),
    }));
  return rows;
}) ?? [];
diagnostics.ifind.totalMs = Date.now() - t1;
diagnostics.ifind.failures = ifindFailures;

// ---------- 4. 输出 ----------
const snapshot = {
  schema_version: '1.0',
  title: '可配置投资监控与风险雷达 · 真实数据快照',
  generated_at: new Date().toISOString(),
  as_of: asOf,
  title_date: asOf,
  source_window: { start: startDate, end: asOf },
  sources: [
    {
      id: 'fuyao', name: '扶摇金融数据（同花顺）', base_url: 'https://fuyao.aicubes.cn',
      methods: ['REST: /api/a-share/prices/snapshot', 'REST: /api/a-share/valuations/snapshot',
        'REST: /api/a-share/special-data/hot-stock-list', 'REST: /api/a-share/special-data/limit-up-pool',
        'REST: /api/a-share/special-data/limit-down-pool', 'REST: /api/a-share/special-data/anomaly-analysis-list',
        'MCP: /mcp/a-share get_a_share_prices_snapshot（交叉验证）'],
      auth: 'X-api-key（从本机 secrets/env 读取，不写入本文件）',
      snapshot_timestamp_ms: snapTs,
      mcp_crosscheck: mcpCheck,
    },
    {
      id: 'ifind_mcp', name: '同花顺 iFinD MCP',
      endpoint: 'https://api-mcp.51ifind.com:8643/ds-mcp-servers/hexin-ifind-ds-mcp',
      auth_masked: true,
      tool_count: ifindTools?.length ?? null,
      used_tools: ['search_notice', 'search_news', 'search_trending_news'],
    },
  ],
  watchlist: watch.map((w) => ({ code: w.code, name: w.name, thscode: w.thscode })),
  quotes,
  hot_stocks: { period: 'day', total: hotItems.length, top: hotItems.slice(0, 30), watchlist_hits: hotWatch },
  limit_up_pool: { total: upPool?.data?.pagination?.total ?? upRows.length, watchlist_hits: upWatch, sample: upRows.slice(0, 20) },
  limit_down_pool: { total: downPool?.data?.pagination?.total ?? downRows.length, watchlist_hits: downWatch, sample: downRows.slice(0, 10) },
  anomalies,
  announcements: announcementsU,
  news: newsU,
  trending,
  counts: {
    quotes: quotes.filter((q) => q.last_price !== null).length,
    hotWatchHits: hotWatch.length,
    anomalies: anomalies.length,
    announcements: announcementsU.length,
    news: newsU.length,
    trending: trending.length,
  },
  diagnostics,
  notes: [
    '行情/估值/热榜/涨跌停池/异动解读：扶摇金融数据；公告/资讯/热榜资讯：同花顺 iFinD MCP。均为 2026-12-22 收盘后的真实接口返回。',
    '公告片段为 iFinD 返回的“正文节选”，非公告全文；资讯链接指向原文。',
    '本快照仅供作业/研究演示，不构成投资建议。',
  ],
};

const outFile = path.join(OUT_DIR, `live_snapshot_${asOf}.json`);
fs.writeFileSync(outFile, JSON.stringify(snapshot, null, 2));
const rawFile = path.join(OUT_DIR, `ifind_events_raw_${asOf}.json`);
fs.writeFileSync(rawFile, JSON.stringify({ generated_at: snapshot.generated_at, as_of: asOf, window: snapshot.source_window, events: rawEventsU }, null, 2));

// 最终交付布局：同步给产品页面（01_风险雷达/data/live_snapshot.json）与原文留存。
const bundleDataDir = path.join(WORK_ROOT, 'data');
if (fs.existsSync(bundleDataDir)) {
  fs.writeFileSync(path.join(bundleDataDir, 'live_snapshot.json'), JSON.stringify(snapshot, null, 2));
  fs.writeFileSync(path.join(bundleDataDir, `ifind_events_raw_${asOf}.json`), JSON.stringify({ generated_at: snapshot.generated_at, as_of: asOf, window: snapshot.source_window, events: rawEventsU }, null, 2));
  console.log('📦 已发布到产品数据目录:', path.join(bundleDataDir, 'live_snapshot.json'));
}

console.log('✅ 真实数据快照已生成:', outFile);
console.log('   quotes:', snapshot.counts.quotes, '/ 12', '| anomalies:', snapshot.counts.anomalies,
  '| announcements:', snapshot.counts.announcements, '| news:', snapshot.counts.news, '| trending:', snapshot.counts.trending);
console.log('   hot watch hits:', hotWatch.map((x) => `${x.name}#${x.rank}`).join(', ') || '无');
console.log('   limitUp total:', snapshot.limit_up_pool.total, 'limitDown total:', snapshot.limit_down_pool.total);
if (ifindFailures.length) console.log('   iFinD failures:', ifindFailures.length, ifindFailures.slice(0, 3));
console.log('   raw events:', rawFile);
