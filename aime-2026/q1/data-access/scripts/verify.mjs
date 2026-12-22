#!/usr/bin/env node
// 真实验收：两大数据源逐一打通，报告写入 reports/verification.json（不含任何密钥）。
import fs from 'node:fs';
import path from 'node:path';
import { loadRuntimeCredentials, credentialMeta } from '../src/credentials.mjs';
import { FuyaoClient } from '../src/fuyao.mjs';
import { IfindClient } from '../src/ifind.mjs';
import { loadSeed, getWatchlist, seedMeta, PACKAGE_ROOT, WORK_ROOT } from '../src/watchlist.mjs';

const checks = [];
function check(name, ok, detail = {}) { checks.push({ name, ok: !!ok, ...detail }); }
async function timed(fn) { const t = Date.now(); try { const v = await fn(); return { v, ms: Date.now() - t }; } catch (e) { e.__ms = Date.now() - t; throw e; } }

const seed = loadSeed();
const meta = seedMeta(seed);
const watch = getWatchlist(seed);
const codes = watch.map((w) => w.thscode);
const creds = loadRuntimeCredentials();
const credentialReport = { fuyao: credentialMeta(creds.fuyao), ifind: credentialMeta(creds.ifind) };

if (!creds.fuyao || !creds.ifind) {
  console.log('缺少凭证，未执行真实验收：', JSON.stringify(credentialReport));
  console.log('需要 env FUYAO_API_KEY / IFIND_MCP_TOKEN，或 ~/.dsh/secrets/{fuyao_api_key,ifind_mcp_token}.txt');
  process.exit(2);
}

const fuyao = new FuyaoClient({ apiKey: creds.fuyao.value, timeoutMs: 25000, maxRetries: 2 });
const ifind = new IfindClient({ token: creds.ifind.value, timeoutMs: 45000, maxRetries: 2 });

let restItems = [];

// 1. 扶摇 REST：12 只观察股收盘快照
try {
  const { v: res, ms } = await timed(() => fuyao.snapshot(codes));
  restItems = res.data?.item ?? [];
  const got = new Set(restItems.map((x) => x.thscode));
  const missing = codes.filter((c) => !got.has(c));
  check('扶摇 REST：价格快照（12 只观察股）', restItems.length === codes.length && missing.length === 0, {
    durationMs: ms, requested: codes.length, returned: restItems.length, missing,
    sample: restItems.find((x) => x.ticker === '300750') ?? restItems[0] ?? null,
    dataTimestamp: res.data?.timestamp ?? null,
  });
} catch (e) {
  check('扶摇 REST：价格快照（12 只观察股）', false, { error: e.message, durationMs: e.__ms });
}

// 2. 扶摇 REST：估值快照
try {
  const { v: res, ms } = await timed(() => fuyao.valuations(codes));
  const items = res.data?.item ?? [];
  check('扶摇 REST：估值快照（PE/PB/PS/PCF）', items.length > 0, {
    durationMs: ms, returned: items.length,
    sample: items.find((x) => x.ticker === '300750') ?? items[0] ?? null,
  });
} catch (e) {
  check('扶摇 REST：估值快照（PE/PB/PS/PCF）', false, { error: e.message, durationMs: e.__ms });
}

// 3. 扶摇 REST：热股榜 / 涨停池（真实官方口径）
try {
  const { v: hot, ms: m1 } = await timed(() => fuyao.hotStockList({ limit: 100 }));
  const { v: up } = await timed(() => fuyao.limitUpPool({ size: 5 }));
  const { v: down } = await timed(() => fuyao.limitDownPool({ size: 5 }));
  const hit = (hot.data?.item ?? []).filter((x) => codes.includes(x.thscode));
  check('扶摇 REST：热股榜 / 涨停池 / 跌停池', (hot.data?.item?.length ?? 0) > 0 && up.data?.item !== undefined && down.data?.item !== undefined, {
    durationMs: m1, hotCount: hot.data?.item?.length ?? 0, hotWatchHits: hit.length,
    hotTop: (hot.data?.item ?? []).slice(0, 3).map((x) => `${x.name}#${x.rank}`),
    limitUpTotal: up.data?.pagination?.total ?? null, limitDownTotal: down.data?.pagination?.total ?? null,
  });
} catch (e) {
  check('扶摇 REST：热股榜 / 涨停池 / 跌停池', false, { error: e.message, durationMs: e.__ms });
}

// 4. 扶摇托管 MCP：tools/list + get_a_share_prices_snapshot，与 REST 数值比对
try {
  const { v: tools, ms: tList } = await timed(() => fuyao.mcpTools('a-share'));
  const tool = tools.find((t) => t.name === 'get_a_share_prices_snapshot');
  const { v: mcpRes, ms: tCall } = await timed(() => fuyao.mcpJson('a-share', tool.name, { thscodes: '300750.SZ,300308.SZ' }));
  const mItem = (mcpRes?.data?.item ?? []).find((x) => x.thscode === '300750.SZ');
  const rItem = restItems.find((x) => x.thscode === '300750.SZ');
  const equal = !!mItem && !!rItem && Math.abs(mItem.last_price - rItem.last_price) < 1e-6;
  check('扶摇托管 MCP：initialize + tools/list + snapshot', tools.length >= 20 && mItem && equal, {
    toolCount: tools.length, toolsListMs: tList, callMs: tCall,
    serverInfo: fuyao.mcp('a-share').serverInfo, sample: mItem ?? null, matchesRest: equal,
  });
} catch (e) {
  check('扶摇托管 MCP：initialize + tools/list + snapshot', false, { error: e.message, durationMs: e.__ms });
}

// 5. iFinD MCP：tools/list + 公告搜索
try {
  const { v: tools, ms: tList } = await timed(() => ifind.listTools());
  const { v: nres, ms: tNotice } = await timed(() => ifind.searchNotice({ query: '宁德时代 近期重大事项公告', start: '2026-12-15', end: '2026-12-22', size: 2 }));
  const rows = Array.isArray(nres.data) ? nres.data : [];
  check('iFinD MCP：initialize + tools/list + search_notice', tools.length >= 14 && rows.length > 0, {
    toolCount: tools.length, toolsListMs: tList, callMs: tNotice,
    serverInfo: ifind.client.serverInfo,
    sample: rows[0] ? { 公告标题: rows[0]['公告标题'], 日期: rows[0]['日期'] } : null,
  });
} catch (e) {
  check('iFinD MCP：initialize + tools/list + search_notice', false, { error: e.message, durationMs: e.__ms });
}

// 6. iFinD MCP：资讯搜索 + 热榜
try {
  const { v: nres, ms: m1 } = await timed(() => ifind.searchNews({ query: '宁德时代 最新消息', start: '2026-12-15', end: '2026-12-22', size: 2 }));
  const { v: tres, ms: m2 } = await timed(() => ifind.searchTrendingNews({ size: 3 }));
  const rows = Array.isArray(nres.data) ? nres.data : [];
  const tr = Array.isArray(tres.data?.result) ? tres.data.result : [];
  check('iFinD MCP：search_news + search_trending_news', rows.length > 0 && tr.length > 0, {
    newsMs: m1, trendingMs: m2, newsReturned: rows.length, trendingReturned: tr.length,
    newsSample: rows[0] ? { 资讯标题: rows[0]['资讯标题'], 日期: rows[0]['日期'], URL: rows[0].URL } : null,
    trendingSample: tr[0] ? { 资讯标题: tr[0]['资讯标题'], 资讯热度: tr[0]['资讯热度'] } : null,
  });
} catch (e) {
  check('iFinD MCP：search_news + search_trending_news', false, { error: e.message, durationMs: e.__ms });
}

const report = {
  generated_at: new Date().toISOString(),
  seed_as_of: meta.as_of,
  credential_presence: credentialReport,
  passed: checks.filter((c) => c.ok).length,
  total: checks.length,
  checks,
};
const outPath = path.join(PACKAGE_ROOT, 'reports', 'verification.json');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(report, null, 2));

// 最终交付布局：01_风险雷达/data-access → 同时发布到 01_风险雷达/data/，供产品「数据接入」页展示。
const bundleDataDir = path.join(WORK_ROOT, 'data');
if (fs.existsSync(bundleDataDir)) {
  fs.writeFileSync(path.join(bundleDataDir, 'data_access_verification.json'), JSON.stringify(report, null, 2));
  console.log(`已发布到产品数据目录：${path.join(bundleDataDir, 'data_access_verification.json')}`);
}

console.log(`\n=== 两大数据源真实验收：${report.passed}/${report.total} 通过 ===`);
for (const c of checks) {
  const brief = c.ok
    ? (c.durationMs ? `${c.durationMs}ms` : `${c.callMs ?? c.newsMs ?? ''}ms`)
    : String(c.error ?? '').slice(0, 120);
  console.log(`${c.ok ? '✅' : '❌'} ${c.name} (${brief})`);
}
console.log(`报告：${outPath}`);
process.exit(report.passed === report.total ? 0 : 1);
