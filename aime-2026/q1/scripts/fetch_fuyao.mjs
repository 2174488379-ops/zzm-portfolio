#!/usr/bin/env node
/**
 * 扶摇（同花顺金融数据）MCP/REST 适配脚本（可选）
 * ------------------------------------------------------------------
 * 用法：
 *   FUYAO_API_KEY=你的Key node scripts/fetch_fuyao.mjs --tool get_a_share_prices_snapshot --args '{"thscode":"000158.SZ"}'
 *   node scripts/fetch_fuyao.mjs --status
 *
 * 安全与边界：
 * - 不落明文 Key，只从环境变量 FUYAO_API_KEY 读取；
 * - 没有 Key 时明确提示并且不发起任何请求（退出码 2）；
 * - 不伪造响应、不修改 data/market_seed.json；仅把结果打印到 stdout（可用 --out 保存）；
 * - 高频动向（30秒/1分钟逐笔）官方暂未开放外部接入，本脚本不调用该类能力；
 * - 限流返回 HTTP 429 / code=4001 时明确报错。
 */
import fs from 'node:fs';

const args = process.argv.slice(2);
function flag(name, def = null) {
  const i = args.indexOf(name);
  if (i < 0) return def;
  return args[i + 1] != null && !args[i + 1].startsWith('--') ? args[i + 1] : true;
}
const ENDPOINTS = {
  aShareMcp: 'https://fuyao.aicubes.cn/mcp/a-share',
  indexMcp: 'https://fuyao.aicubes.cn/mcp/a-share-index',
  metaMcp: 'https://fuyao.aicubes.cn/mcp/meta',
};
const apiKey = process.env.FUYAO_API_KEY || '';

if (args.includes('--status')) {
  console.log(JSON.stringify({
    adapter: 'FuyaoAdapter',
    configured: Boolean(apiKey),
    mode: apiKey ? 'configured（可切换调用）' : 'fallback_seed',
    detail: apiKey
      ? '检测到 FUYAO_API_KEY：可按 --tool 调用扶摇 MCP（X-api-key）；不打印 Key。'
      : '未配置 FUYAO_API_KEY：不发起请求，使用 data/market_seed.json 公开接口种子兜底（不伪造）。',
    endpoints: ENDPOINTS,
    capabilitiesNote: [
      '高频动向（/api/a-share/high-frequency/*）官方暂未开放外部接入',
      '所有 REST/MCP 能力需同花顺账号签发 API Key（X-api-key）',
      '限流触发 HTTP 429 + code=4001（rate_limited / daily_limited）',
    ],
  }, null, 2));
  process.exit(apiKey ? 0 : 2);
}

if (!apiKey) {
  console.error('[FuyaoAdapter] 未配置 FUYAO_API_KEY：不发起请求。');
  console.error('请在同花顺开放平台登录后签发 API Key，然后通过环境变量传入（不要写进仓库）：');
  console.error('  export FUYAO_API_KEY="<your-key>"');
  console.error('无 Key 时产品自动回退到 data/market_seed.json（公开接口真实快照 + 明确标注的合成演示项），不伪造扶摇数据。');
  process.exit(2);
}

const tool = flag('--tool', 'get_a_share_prices_snapshot');
const rawArgs = flag('--args', '{}');
let toolArgs;
try { toolArgs = JSON.parse(rawArgs); } catch (e) {
  console.error('[FuyaoAdapter] --args 必须是合法 JSON：' + e.message);
  process.exit(1);
}
const endpointKey = flag('--endpoint', 'aShareMcp');
const endpoint = ENDPOINTS[endpointKey];
if (!endpoint) {
  console.error(`[FuyaoAdapter] 未知 --endpoint：${endpointKey}（可用：${Object.keys(ENDPOINTS).join(' / ')}）`);
  process.exit(1);
}
console.error(`[FuyaoAdapter] 正在调用 ${endpoint} · tool=${tool}（Key 不输出）…`);
try {
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-api-key': apiKey,
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: toolArgs } }),
  });
  const text = await res.text();
  if (res.status === 429) {
    console.error('[FuyaoAdapter] HTTP 429：触发扶摇限流（code=4001 rate_limited / daily_limited）。请降低频率或等待限额恢复。');
  }
  if (!res.ok) {
    console.error(`[FuyaoAdapter] 请求失败 HTTP ${res.status}：${text.slice(0, 400)}`);
    process.exit(1);
  }
  let data;
  try { data = JSON.parse(text); } catch { data = { raw: text }; }
  if (data && data.error) {
    console.error(`[FuyaoAdapter] 扶摇返回错误：${JSON.stringify(data.error).slice(0, 400)}（无可用 Key 时通常为 code=2001）`);
    process.exit(1);
  }
  const outFile = flag('--out');
  const outText = JSON.stringify({ tool, endpoint: endpointKey, fetchedAt: new Date().toISOString(), data }, null, 2);
  if (outFile) {
    fs.writeFileSync(String(outFile), outText);
    console.error(`[FuyaoAdapter] 已保存响应到 ${outFile}（不修改 data/market_seed.json）`);
  } else {
    process.stdout.write(outText + '\n');
  }
} catch (e) {
  console.error('[FuyaoAdapter] 调用异常：' + e.message);
  process.exit(1);
}
