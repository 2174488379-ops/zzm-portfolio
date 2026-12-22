// 「数据接入」页 + 真实快照的浏览器/文件校验（2026-12-22）。
// 用法：node tests/live_check.cjs http://127.0.0.1:8765/
const fs = require('fs');
const path = require('path');
let playwright;
try { playwright = require('playwright'); } catch (e) { playwright = require('/tmp/aime-tools/node_modules/playwright'); }
const { chromium } = playwright;

const URL = process.argv[2] || 'http://127.0.0.1:8765/';
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'screenshots');
const steps = [];
const step = (name, ok, detail = '') => {
  steps.push({ name, ok: !!ok, detail: String(detail).slice(0, 200) });
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ' — ' + String(detail).slice(0, 140) : ''}`);
};

(async () => {
  // 1) 静态文件校验：快照真实计数、验收 6/6、无密钥泄漏。
  const snapText = fs.readFileSync(path.join(ROOT, 'data', 'live_snapshot.json'), 'utf8');
  const snap = JSON.parse(snapText);
  const ver = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'data_access_verification.json'), 'utf8'));
  step('快照 as_of=2026-12-22', snap.as_of === '2026-12-22', snap.as_of);
  step('真实计数：12 行情 / 10 异动 / 20 公告 / 48 资讯 / 10 热榜',
    snap.counts.quotes === 12 && snap.counts.anomalies === 10 && snap.counts.announcements === 20 && snap.counts.news === 48 && snap.counts.trending === 10,
    JSON.stringify(snap.counts));
  step('官方涨停池/跌停池：36 / 27', snap.limit_up_pool?.total === 36 && snap.limit_down_pool?.total === 27,
    `${snap.limit_up_pool?.total} / ${snap.limit_down_pool?.total}`);
  step('扶摇托管 MCP 交叉验证 21 工具 / 2 条快照', snap.sources?.[0]?.mcp_crosscheck?.toolCount === 21 && snap.sources?.[0]?.mcp_crosscheck?.itemCount === 2,
    JSON.stringify(snap.sources?.[0]?.mcp_crosscheck || {}).slice(0, 120));
  step('真实验收 6/6 通过', ver.passed === 6 && ver.total === 6, `${ver.passed}/${ver.total}`);
  step('快照/验收文件不含明文密钥', !/\bsk-[A-Za-z0-9_-]{20,}/.test(snapText) && !/eyJ[A-Za-z0-9_-]{120,}/.test(snapText),
    '无 sk- 长串 / 无 JWT 形状');

  // 2) 浏览器校验：页面正常渲染，无 console error / pageerror，桌面+移动不横向溢出。
  const browser = await chromium.launch({ headless: true, executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--no-sandbox'] });
  const errors = [];
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) errors.push(`[${m.type()}] ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
  await page.goto(URL + '#/live', { waitUntil: 'networkidle', timeout: 45000 });
  await page.waitForTimeout(700);
  step('标题含「数据接入」', (await page.title()).includes('数据接入'), await page.title());
  step('h1 含「扶摇 + iFinD」', (await page.locator('h1').first().innerText()).includes('扶摇 + iFinD'));
  step('8 个 KPI 卡', (await page.locator('.kpi-card').count()) === 8, await page.locator('.kpi-card').count());
  step('12 股行情表含 300750', (await page.locator('text=300750.SZ').count()) > 0);
  step('显示真实验收 6/6', (await page.locator('text=6/6').count()) > 0);
  step('显示公告 20 条 / 资讯 48 条 / 热榜 10 条', (await page.locator('text=20 条').count()) > 0 && (await page.locator('text=48 条').count()) > 0 && (await page.locator('text=10 条').count()) > 0);
  step('页面安全：无 console error / pageerror', errors.length === 0, errors.slice(0, 2).join(' | '));
  const over = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  step('桌面 1440 无横向溢出', !over);
  await page.screenshot({ path: path.join(OUT, 'desktop_data_access.png'), fullPage: true });

  const mp = await browser.newPage({ viewport: { width: 375, height: 812 } });
  await mp.goto(URL + '#/live', { waitUntil: 'networkidle', timeout: 45000 });
  await mp.waitForTimeout(600);
  const mOver = await mp.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  step('移动 375 无横向溢出', !mOver);
  step('移动端数据页标题可见', (await mp.locator('h1').first().innerText()).includes('扶摇 + iFinD'));
  await mp.screenshot({ path: path.join(OUT, 'mobile_data_access.png'), fullPage: false });
  await browser.close();

  const failed = steps.filter((s) => !s.ok).length;
  fs.writeFileSync(path.join(ROOT, 'tests', 'live_check_report.json'), JSON.stringify({ checked_at: new Date().toISOString(), url: URL, total: steps.length, failed, steps }, null, 2));
  console.log(`\nSUMMARY live steps=${steps.length} failed=${failed}`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
