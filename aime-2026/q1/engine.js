/**
 * 衡鉴 · 投资监控与风险雷达 —— 确定性规则引擎
 * ------------------------------------------------------------
 * 纯 ESM 模块，浏览器与 Node 均可直接 import。
 * 不依赖任何外部库；不发起网络请求；所有数值来自注入的 market_seed 数据。
 *
 * 设计原则：
 * 1) 自然语言解析是确定性的规则匹配（非线上 LLM，不冒充 AI 自由理解）。
 * 2) 同一份 JSON 规则驱动：自然语言草稿、编辑器校验、运行引擎、版本 diff、测试。
 * 3) 数据口径严格区分：真实历史/快照回放 vs 明确标注的合成演示（事件/日历/热榜/30秒逐笔）。
 * 4) 过期数据不触发；冲突/失败/字段缺失均降级并保留 last-known，不静默“正常”。
 */

/* =========================================================================
 * 0. 时间与基础工具（中国市场时间 UTC+8，字符串按本地时间处理）
 * ========================================================================= */

const CN_OFFSET_MS = 8 * 3600 * 1000;

export function cnTime(str) {
  if (typeof str === 'number') return str;
  const m = String(str).trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return NaN;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0) - 8, +(m[5] || 0), +(m[6] || 0));
}

export function fmtTime(ts) {
  if (ts == null || Number.isNaN(ts)) return '—';
  const d = new Date(ts + CN_OFFSET_MS);
  return d.toISOString().slice(0, 16).replace('T', ' ');
}

export function fmtTimeSec(ts) {
  if (ts == null || Number.isNaN(ts)) return '—';
  const d = new Date(ts + CN_OFFSET_MS);
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

export function slotTimeLabel(slot) {
  if (!slot) return '—';
  return slot.kind === 'tick' ? fmtTimeSec(slot.ts) : fmtTime(slot.ts);
}

export function fmtClock(ts) {
  if (ts == null || Number.isNaN(ts)) return '—';
  const d = new Date(ts + CN_OFFSET_MS);
  return d.toISOString().slice(11, 16);
}

export const r2 = (n) => (n == null || Number.isNaN(n) ? null : Math.round(n * 100) / 100);
export const r3 = (n) => (n == null || Number.isNaN(n) ? null : Math.round(n * 1000) / 1000);
export const fmtNum = (n, digits = 2) => {
  if (n == null || Number.isNaN(n)) return '—';
  return Number(n).toFixed(digits);
};
function fmtDrop(v) {
  if (v == null || Number.isNaN(v)) return '—';
  if (v > 0) return `-${fmtNum(v)}%`;
  if (v < 0) return `+${fmtNum(-v)}%`;
  return '0.00%';
}
export function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

/* =========================================================================
 * 1. 指标计算（公式与种子数据校验一致：KDJ 9,3,3 用最高/最低价；MACD 12,26,9）
 * ========================================================================= */

export function ema(values, n) {
  if (!values.length) return [];
  const a = 2 / (n + 1);
  const out = [values[0]];
  for (let i = 1; i < values.length; i++) out.push(a * values[i] + (1 - a) * out[i - 1]);
  return out;
}

export function maAt(values, n, endIdx = values.length - 1) {
  if (endIdx < n - 1 || endIdx >= values.length) return null;
  let s = 0;
  for (let i = endIdx - n + 1; i <= endIdx; i++) s += values[i];
  return s / n;
}

/** KDJ(9,3,3)：RSV=(C−LLV9)/(HHV9−LLV9)×100；K=2/3·K_prev+1/3·RSV；D=2/3·D_prev+1/3·K；J=3K−2D */
export function computeKDJ(bars, period = 9) {
  let K = 50, D = 50;
  const out = [];
  for (let i = 0; i < bars.length; i++) {
    if (i < period - 1) { out.push({ date: bars[i].date, k: null, d: null, j: null }); continue; }
    let hh = -Infinity, ll = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      const hi = bars[j].high != null ? bars[j].high : bars[j].close;
      const lo = bars[j].low != null ? bars[j].low : bars[j].close;
      if (hi > hh) hh = hi;
      if (lo < ll) ll = lo;
    }
    const rsv = hh === ll ? 50 : ((bars[i].close - ll) / (hh - ll)) * 100;
    K = (2 / 3) * K + (1 / 3) * rsv;
    D = (2 / 3) * D + (1 / 3) * K;
    out.push({ date: bars[i].date, k: K, d: D, j: 3 * K - 2 * D });
  }
  return out;
}

/** MACD(12,26,9)：DIF=EMA12−EMA26；DEA=EMA9(DIF)；柱体=2×(DIF−DEA) */
export function computeMACD(closes, fast = 12, slow = 26, signal = 9) {
  const e12 = ema(closes, fast);
  const e26 = ema(closes, slow);
  const dif = e12.map((v, i) => v - e26[i]);
  const dea = ema(dif, signal);
  const hist = dif.map((v, i) => 2 * (v - dea[i]));
  return { dif, dea, hist };
}

export function computeIndicators(bars) {
  const closes = bars.map((b) => b.close);
  const kdj = computeKDJ(bars, 9);
  const macd = computeMACD(closes, 12, 26, 9);
  const last = bars.length - 1;
  const ma = {};
  for (const p of [5, 10, 20, 60]) ma[p] = maAt(closes, p, last);
  return { bars, closes, kdj, macd, ma, last };
}

/* =========================================================================
 * 2. 标的与数据源适配
 * ========================================================================= */

export const STOCK_BOARD_LIMITS = { main: 10, gem: 20, star: 20, bse: 30 };

export function boardOf(code, name = '') {
  const c = String(code || '');
  if (/^(4|8|92)/.test(c)) return { key: 'bse', label: '北交所', limitPct: 30 };
  if (/^(688|689)/.test(c)) return { key: 'star', label: '科创板', limitPct: 20 };
  if (/^(300|301)/.test(c)) return { key: 'gem', label: '创业板', limitPct: 20 };
  const st = /ST/i.test(name || '');
  return { key: 'main', label: st ? '沪深主板（ST）' : '沪深主板', limitPct: 10 };
}

export function resolveIndex(seed, target) {
  if (!target) return null;
  if (target.kind !== 'index') return null;
  if (seed.indices[target.name]) return { name: target.name, ...seed.indices[target.name] };
  for (const [name, idx] of Object.entries(seed.indices)) {
    if (target.code && (idx.code === target.code || idx.secid === target.code)) return { name, ...idx };
  }
  return null;
}

export function findStock(seed, code) {
  return seed.stocks[code] || null;
}

export function listStocks(seed) {
  return Object.values(seed.stocks).map((s) => ({
    code: s.code, name: s.name, board: boardOf(s.code, s.name), price: s.snapshot.price, pct: s.snapshot.changepercent,
  }));
}

export function listIndices(seed) {
  return Object.entries(seed.indices).map(([name, idx]) => ({ name, code: idx.code, last: idx.last, pct: idx.pct }));
}

/** 种子数据适配器：只读包装 data/market_seed.json，标注口径与限制 */
export class SeedAdapter {
  constructor(seed) {
    this.seed = seed;
    this.name = 'SeedAdapter（公开接口种子）';
  }
  meta() {
    return {
      ...this.seed.meta,
      sources: this.seed.meta.sources,
      limitations: this.seed.meta.limitations,
      adapter: 'seed',
      realtime: false,
    };
  }
  getStock(code) { return this.seed.stocks[code] || null; }
  getIndex(name) { return this.seed.indices[name] || null; }
  getMarket() { return this.seed.market; }
  getEvents() { return this.seed.event_demo || []; }
  getTickReplay() { return this.seed.tick_replay_demo; }
  /** 取数前预检：覆盖率 / 历史长度 / 字段完整度 / as-of（借鉴 Sequoia-X / OpenBB 的数据源前置检查） */
  precheck(faultsIn = null) {
    const f = { ...defaultFaults(), ...(faultsIn || {}) };
    const stocks = Object.values(this.seed.stocks || {});
    const indices = Object.entries(this.seed.indices || {});
    const dailyLens = stocks.map((s) => (s.daily_bars || []).length);
    const minuteLens = stocks.map((s) => (s.minute_bars || []).length);
    const minDaily = dailyLens.length ? Math.min(...dailyLens) : 0;
    const minMinute = minuteLens.length ? Math.min(...minuteLens) : 0;
    const requiredFields = ['price', 'changepercent', 'turnoverratio', 'amount'];
    const missing = [];
    for (const s of stocks) {
      for (const fld of requiredFields) {
        if (s.snapshot?.[fld] == null) missing.push(`${s.code}.${fld}`);
      }
    }
    if (f.missingField) missing.push(`故障注入缺失字段：${f.missingField}`);
    const events = this.seed.event_demo || [];
    const tradingDays = this.seed.trading_days || [];
    return {
      source: 'seed',
      name: this.name,
      ok: true,
      status: missing.length ? 'partial' : 'ok',
      asOf: `${this.seed.meta.as_of} 15:00`,
      coverage: {
        stocks: `${stocks.length}/${stocks.length}`,
        indices: `${indices.length}/${indices.length}`,
        dailyBars: `最短 ${minDaily} 日/只（预检要求 ≥ 60 日）`,
        minuteBars: `最短 ${minMinute} 条/只（240 条为全天）`,
        tickReplay: this.seed.tick_replay_demo?.ticks?.length || 0,
        events: `${events.length} 条（合成演示）`,
        tradingDays: `${tradingDays.length} 天（${tradingDays[0] || '—'} ~ ${tradingDays[tradingDays.length - 1] || '—'}）`,
      },
      historyCheck: {
        requiredMinDailyBars: 60,
        minDailyBars: minDaily,
        ok: minDaily >= 60 && minMinute >= 60,
        minuteOk: minMinute >= 60,
      },
      fields: { required: requiredFields, missing, ok: missing.length === 0 },
      synthetic: { tick30s: true, events: true, calendar: true, hot: true },
    };
  }
}

/**
 * FuyaoAdapter（扶摇 / 同花顺金融数据 MCP/REST 预留适配器）
 * - 配置 FUYAO_API_KEY 后可切换调用；本静态演示默认无 Key，不发起请求，明确回退到公开接口种子。
 * - 不伪造扶摇数据；高频（30秒/1分钟逐笔）能力官方暂未开放外部接入，因此仍用种子回放并标注。
 */
export class FuyaoAdapter {
  constructor(config = {}) {
    this.apiKey = config.apiKey || null;
    this.endpoints = {
      aShareMcp: config.endpoints?.aShareMcp || 'https://fuyao.aicubes.cn/mcp/a-share',
      indexMcp: config.endpoints?.indexMcp || 'https://fuyao.aicubes.cn/mcp/a-share-index',
      metaMcp: config.endpoints?.metaMcp || 'https://fuyao.aicubes.cn/mcp/meta',
    };
    this.configured = Boolean(this.apiKey);
    this.active = false;
  }
  status() {
    return {
      name: 'FuyaoAdapter（扶摇 MCP/REST）',
      configured: this.configured,
      active: this.active,
      mode: this.configured ? 'configured（可切换）' : 'fallback_seed',
      detail: this.configured
        ? '检测到 FUYAO_API_KEY：可切换到扶摇 REST/MCP；成交量/热榜/交易日历等公开能力可替换，高频逐笔仍受限。'
        : '未配置 FUYAO_API_KEY：不发起请求，按公开接口真实快照种子兜底；不伪造扶摇数据。',
      endpoints: this.endpoints,
      limitations: [
        '高频动向（/api/a-share/high-frequency/*）官方暂未开放外部接入',
        '所有 REST/MCP 能力需同花顺账号签发 API Key（X-api-key）',
        '限流触发 HTTP 429 + code=4001',
      ],
    };
  }
  async callTool(tool, args = {}) {
    if (!this.configured) {
      return { ok: false, code: 'NO_API_KEY', message: '未配置 FUYAO_API_KEY：不发起请求，使用 SeedAdapter 兜底（不伪造）。' };
    }
    const res = await fetch(this.endpoints.aShareMcp, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-api-key': this.apiKey, Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }),
    });
    if (!res.ok) return { ok: false, code: res.status, message: `扶摇接口失败 HTTP ${res.status}` };
    const json = await res.json();
    return { ok: true, data: json };
  }
  /** 扶摇取数前预检：无 Key 时不发起请求、不伪造 */
  precheck() {
    return {
      source: 'fuyao',
      name: 'FuyaoAdapter（扶摇 MCP/REST）',
      configured: this.configured,
      ok: false,
      status: this.configured ? 'standby' : 'not_configured',
      asOf: null,
      lastSuccess: null,
      coverage: this.configured ? '已配置 Key：可切换为主源/备源（尚未真实联调）' : '未配置 FUYAO_API_KEY：不发起请求、不伪造',
      historyCheck: this.configured ? { ok: null, note: '需真实联调后确认历史长度/覆盖率' } : { ok: false, note: '无 Key 未拉取' },
      fields: { required: ['price', 'volume', 'turnoverrate', 'hot_rank', 'trading_days'], missing: [], ok: false },
    };
  }
}

export function createDataAdapter(seed, mode = 'seed', config = {}) {
  const seedAdapter = new SeedAdapter(seed);
  const fuyao = new FuyaoAdapter(config);
  if (mode === 'fuyao' && fuyao.configured) {
    fuyao.active = true;
    return { mode: 'fuyao', activeName: fuyao.status().name, seed: seedAdapter, fuyao, meta: seedAdapter.meta() };
  }
  return { mode: 'seed', activeName: seedAdapter.name, seed: seedAdapter, fuyao, meta: seedAdapter.meta() };
}

/* =========================================================================
 * 3. 条件类型 Schema（统一驱动编辑器、校验、解释与文档）
 * ========================================================================= */

const OPERATORS = ['>=', '>', '<=', '<', '==', '!='];
const CMP_OPS = ['>=', '>', '<=', '<'];
export const REPEAT_POLICIES = ['every', 'once_per_day', 'once'];
export const SESSION_MODES = ['any', 'trading_hours', 'trading_day'];
export const NOTIFY_CHANNELS = ['inbox', 'feishu', 'email'];
const EXPIRES_AT_RE = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}))?$/;

function validCalendarParts(y, mo, d, hh, mi) {
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || hh < 0 || hh > 23 || mi < 0 || mi > 59) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

export function normalizeRuleDefaults(rule) {
  if (!rule || typeof rule !== 'object') return rule;
  if (rule.forCount == null || rule.forCount === '') rule.forCount = 1;
  if (rule.maxTriggersPerDay == null || rule.maxTriggersPerDay === '') rule.maxTriggersPerDay = 0;
  if (rule.expiresAt == null) rule.expiresAt = '';
  if (!rule.repeatPolicy) rule.repeatPolicy = 'every';
  if (!rule.sessionOnly) rule.sessionOnly = 'any';
  if (!rule.notifyChannel) rule.notifyChannel = 'inbox';
  return rule;
}

export const CONDITION_TYPES = {
  price_change_pct: {
    label: '日涨跌幅', unit: '%', timeframes: ['1d'], numeric: true, range: [-100, 100],
    desc: '个股/指数单日涨跌幅（收盘快照 changepercent 或日K pct）',
    formula: '(现价 / 前收盘 − 1) × 100%',
  },
  price_above: {
    label: '价格突破', unit: '元', timeframes: ['1d', '1m'], numeric: true, range: [0.01, 100000],
    desc: '价格 ≥ 阈值（可配日线/分钟回放）', formula: '最新价 vs 阈值',
  },
  price_below: {
    label: '价格跌破', unit: '元', timeframes: ['1d', '1m'], numeric: true, range: [0.01, 100000],
    desc: '价格 ≤ 阈值（可配日线/分钟回放）', formula: '最新价 vs 阈值',
  },
  fast_drop: {
    label: '短时急跌', unit: '%', timeframes: ['1m', '30s'], numeric: true, range: [0.01, 50],
    desc: '短窗口内跌幅（自窗口内高点回撤）：1 分钟用真实分钟K线；30 秒用模拟逐笔重放',
    formula: '1m：(前收 − 现价)/前收×100%；30s：(窗口最高价 − 现价)/窗口最高价×100%',
  },
  limit_up: {
    label: '涨停', unit: '', timeframes: ['1d'], numeric: false,
    desc: '涨幅达到板块涨停幅度（主板10% / 创业板·科创板20% / 北交所30%，以交易所现行规则为准，可覆盖）',
    formula: 'changepercent ≥ 涨停幅度（涨跌停代理口径）',
  },
  limit_down: {
    label: '跌停', unit: '', timeframes: ['1d'], numeric: false,
    desc: '跌幅达到板块跌停幅度（以上述板块规则为准，可覆盖）', formula: 'changepercent ≤ −跌停幅度',
  },
  limit_break: {
    label: '炸板', unit: '', timeframes: ['1d'], numeric: false,
    desc: '盘中最高价触及涨停价但收盘未封住', formula: 'high ≥ 涨停价 且 close < 涨停价',
  },
  turnover_rate: {
    label: '换手率', unit: '%', timeframes: ['1d'], numeric: true, range: [0, 100],
    desc: '当日换手率（snapshot.turnoverratio）', formula: '成交股数 / 流通股本 × 100%',
  },
  turnover_multiple: {
    label: '换手率较5日均值', unit: '倍', timeframes: ['1d'], numeric: true, range: [0.1, 50],
    desc: '当日换手率 ÷ 前 5 个交易日均值换手率', formula: 'turnover_today / avg(turnover_{t-5..t-1})',
  },
  volume_ratio: {
    label: '量比', unit: '倍', timeframes: ['1d'], numeric: true, range: [0.01, 50],
    desc: '当日成交量 ÷ 前 5 日均量（与种子 indicators.vol_ratio5 一致）', formula: 'volume_today / avg(volume_{t-5..t-1})',
  },
  amount_ratio: {
    label: '成交额较20日均值', unit: '倍', timeframes: ['1d'], numeric: true, range: [0.01, 50],
    desc: '当日成交额 ÷ 前 20 个交易日均值成交额（个股用日K，指数用指数历史）', formula: 'amount_today / avg(amount_{t-20..t-1})',
  },
  volume_median_ratio: {
    label: '量能较前20日中位量', unit: '倍', timeframes: ['1d'], numeric: true, range: [0.01, 50],
    desc: '当日成交量 ÷ 前 N 个交易日成交量中位数（默认 N=20；借鉴 UnusualVolumeDetector 的中位量基线，避免均值被极端值拉偏）',
    formula: 'volume_today / median(volume_{t-N..t-1})',
    params: [{ key: 'baselineDays', label: '基线交易日数', default: 20 }],
  },
  drawdown_high: {
    label: '距N日高点回撤', unit: '%', timeframes: ['1d'], numeric: true, range: [0, 100],
    desc: '现价相对近 N 个交易日（含当日）最高价的回撤幅度', formula: '(max(high_{t-N+1..t}) − close_t) / max(high_{t-N+1..t}) × 100%',
    params: [{ key: 'days', label: 'N日', default: 20 }],
  },
  kdj_level: {
    label: 'KDJ 数值', unit: '', timeframes: ['1d'], numeric: true, range: [-100, 200],
    desc: 'KDJ(9,3,3) 的 K/D/J 数值阈值（超买>80 / 超卖<20 为常用经验，仅作提醒线索）',
    formula: 'RSV=(C−LLV9)/(HHV9−LLV9)×100; K=2/3·K_prev+1/3·RSV; D=2/3·D_prev+1/3·K; J=3K−2D',
    params: [{ key: 'line', label: '线', options: ['k', 'd', 'j'], default: 'k' }],
  },
  kdj_cross: {
    label: 'KDJ 交叉', unit: '', timeframes: ['1d'], numeric: false,
    desc: 'KDJ 金叉（K 上穿 D）或死叉（K 下穿 D）', formula: 'prev K vs prev D 与当前 K vs D 的关系',
    params: [{ key: 'direction', label: '方向', options: ['golden', 'dead'], default: 'dead' }],
  },
  macd_level: {
    label: 'MACD 数值', unit: '', timeframes: ['1d'], numeric: true, range: [-100000, 100000],
    desc: 'MACD(12,26,9) 的 DIF/DEA/柱体阈值', formula: 'DIF=EMA12−EMA26; DEA=EMA9(DIF); HIST=2×(DIF−DEA)',
    params: [{ key: 'line', label: '线', options: ['dif', 'dea', 'hist'], default: 'hist' }],
  },
  macd_cross: {
    label: 'MACD 交叉', unit: '', timeframes: ['1d'], numeric: false,
    desc: 'DIF 上穿 DEA 金叉 / 下穿死叉', formula: 'prev DIF vs DEA 与当前 DIF vs DEA 的关系',
    params: [{ key: 'direction', label: '方向', options: ['golden', 'dead'], default: 'dead' }],
  },
  macd_hist_flip: {
    label: 'MACD 柱体翻色', unit: '', timeframes: ['1d'], numeric: false,
    desc: '柱体由绿翻红（转正）或由红翻绿（转负）', formula: '前一日 HIST 符号与当日 HIST 符号相反且跨越 0',
    params: [{ key: 'to', label: '翻向', options: ['positive', 'negative'], default: 'positive' }],
  },
  macd_hist_streak: {
    label: 'MACD 柱体连续', unit: '日', timeframes: ['1d'], numeric: true, range: [1, 60],
    desc: 'MACD 柱体连续 N 日为负/为正', formula: '从当日向前数连续 HIST 符号天数',
    params: [{ key: 'sign', label: '符号', options: ['negative', 'positive'], default: 'negative' }],
  },
  ma_position: {
    label: '均线位置', unit: '', timeframes: ['1d'], numeric: false,
    desc: '价格站上/跌破 MA5/10/20/60', formula: '收盘价 vs N 日收盘均线',
    params: [{ key: 'period', label: '周期', options: [5, 10, 20, 60], default: 20 }, { key: 'side', label: '方向', options: ['above', 'below'], default: 'above' }],
  },
  ma_alignment: {
    label: '均线排列', unit: '', timeframes: ['1d'], numeric: false,
    desc: '均线多头/空头排列（MA5、MA10、MA20、MA60 依次排列）', formula: 'MA5>MA10>MA20>MA60（多头）或反向（空头）',
    params: [{ key: 'direction', label: '排列', options: ['bull', 'bear'], default: 'bull' }],
  },
  ma_cross: {
    label: '均线交叉', unit: '', timeframes: ['1d'], numeric: false,
    desc: '快均线上穿/下穿慢均线', formula: '前一日 MA(fast) vs MA(slow) 与当日关系',
    params: [{ key: 'fast', label: '快线', options: [5, 10, 20], default: 5 }, { key: 'slow', label: '慢线', options: [10, 20, 60], default: 10 }, { key: 'direction', label: '方向', options: ['golden', 'dead'], default: 'golden' }],
  },
  breakout_high: {
    label: '突破N日高点', unit: '', timeframes: ['1d'], numeric: false,
    desc: '现价突破前 N 个交易日最高价（不含当日）', formula: '现价 > max(high_{t-N..t-1})',
    params: [{ key: 'days', label: 'N日', default: 20 }],
  },
  breakdown_low: {
    label: '跌破N日低点', unit: '', timeframes: ['1d'], numeric: false,
    desc: '现价跌破前 N 个交易日最低价（不含当日）', formula: '现价 < min(low_{t-N..t-1})',
    params: [{ key: 'days', label: 'N日', default: 20 }],
  },
  event_announcement: {
    label: '公告事件', unit: '', timeframes: ['event'], numeric: false,
    desc: '事件窗内出现匹配的公告类事件（种子仅含合成演示事件，synthetic=true）', formula: '事件时间 ≤ 评估时点 且 在 lookback 窗口内',
    params: [{ key: 'category', label: '类别', options: ['announcement', 'earnings', 'reduce', 'restructure'], default: 'announcement' }, { key: 'withinMin', label: '回看窗口(分钟)', default: 1440 }],
  },
  event_calendar: {
    label: '日历事件', unit: '', timeframes: ['event'], numeric: false,
    desc: '未来 N 天内出现匹配的日历事件（解禁/财报披露/分红除权/股东大会）或检查交易日（种子为合成演示日历）', formula: '事件时间在 [评估时点, 评估时点 + N 天] 内',
    params: [{ key: 'category', label: '类别', options: ['unlock', 'earnings', 'dividend', 'agm', 'trading_day'], default: 'unlock' }, { key: 'withinDays', label: '未来N天', default: 3 }],
  },
  hot_rank: {
    label: '热度排名', unit: '名', timeframes: ['event'], numeric: false,
    desc: '热榜进入前 N / 跌出前 N / 排名跃升 / 连续在榜（合成演示热度源）', formula: '合成热榜快照 rank 与 prevRank 比较',
    params: [{ key: 'mode', label: '模式', options: ['enter', 'exit', 'rise', 'streak'], default: 'enter' }, { key: 'rank', label: '前N名', default: 3 }, { key: 'riseBy', label: '跃升位数', default: 3 }, { key: 'days', label: '连续天数', default: 2 }, { key: 'windowMin', label: '回看窗口(分钟)', default: 120 }],
  },
  market_breadth: {
    label: '市场宽度', unit: '', timeframes: ['1d'], numeric: true, range: [-100, 100000],
    desc: '全 A 快照的市场宽度指标（涨跌家数占比、中位涨跌幅、成交额、涨跌停代理数量）', formula: '来自 seed.market 聚合字段',
    params: [{ key: 'field', label: '字段', options: ['down_ratio', 'up_ratio', 'flat_ratio', 'median_pct', 'amount_yi', 'limit_up_count', 'limit_down_count'], default: 'down_ratio' }],
  },
  group: {
    label: '条件组', unit: '', timeframes: [], numeric: false, isGroup: true,
    desc: 'AND/OR 嵌套一层（组内可放普通条件，不允许再次嵌套）', formula: '按组内逻辑聚合',
  },
};

export const RULE_SCHEMA = {
  title: 'Rule / RuleVersion',
  type: 'object',
  required: ['name', 'logic', 'conditions', 'cooldownMinutes', 'dedupeWindowMinutes', 'recoveryK', 'quietHours', 'dataSource'],
  properties: {
    id: { type: 'string' },
    name: { type: 'string' },
    description: { type: 'string' },
    logic: { enum: ['AND', 'OR'], description: '顶层条件聚合逻辑' },
    conditions: {
      type: 'array', minItems: 1,
      items: {
        oneOf: [
          { $ref: '#/definitions/condition' },
          { $ref: '#/definitions/group' },
        ],
      },
    },
    cooldownMinutes: { type: 'number', minimum: 0, maximum: 1440, description: '触发后冷却分钟数，期间不重复提醒，到期后可再次触发' },
    dedupeWindowMinutes: { type: 'number', minimum: 0, maximum: 10080, description: '同一规则版本+事件指纹去重窗口' },
    recoveryK: { type: 'integer', minimum: 1, maximum: 20, description: '条件解除并连续 K 次调度确认后自动恢复' },
    quietHours: { type: 'object', properties: { enabled: { type: 'boolean' }, start: { type: 'string', pattern: '^\\d{2}:\\d{2}$' }, end: { type: 'string' } } },
    dataSource: { enum: ['seed', 'fuyao'] },
    forCount: { type: 'integer', minimum: 1, maximum: 10, default: 1, description: '连续 N 次调度满足才确认触发（pending 防抖）；默认 1 表示单次命中即触发' },
    maxTriggersPerDay: { type: 'integer', minimum: 0, maximum: 50, default: 0, description: '每日最多触发次数；0 表示不限制；按自然日（UTC+8）重置' },
    expiresAt: { type: 'string', description: '过期时间 YYYY-MM-DD 或 YYYY-MM-DD HH:mm（UTC+8）；留空表示不过期；过期后不再触发' },
    repeatPolicy: { enum: ['every', 'once_per_day', 'once'], default: 'every', description: '重复策略：每次可触发 / 每日仅一次 / 仅首次触发一次' },
    sessionOnly: { enum: ['any', 'trading_hours', 'trading_day'], default: 'any', description: '时段控制：不限 / 仅交易时段（09:30–11:30、13:00–15:00 交易日）/ 仅交易日全天' },
    notifyChannel: { enum: ['inbox', 'feishu', 'email'], default: 'inbox', description: '通知渠道：站内 / 飞书（模拟）/ 邮件（模拟）' },
  },
  definitions: {
    condition: {
      type: 'object',
      required: ['id', 'type', 'target', 'timeframe'],
      properties: {
        id: { type: 'string' }, type: { enum: Object.keys(CONDITION_TYPES).filter((k) => k !== 'group') },
        target: { type: 'object', required: ['kind'], properties: { kind: { enum: ['stock', 'index', 'market'] }, code: { type: 'string' }, name: { type: 'string' } } },
        timeframe: { enum: ['30s', '1m', '1d', 'event'] },
        operator: { enum: OPERATORS }, threshold: { type: ['number', 'string'] }, params: { type: 'object' },
      },
    },
    group: {
      type: 'object', required: ['type', 'logic', 'conditions'],
      properties: { type: { const: 'group' }, logic: { enum: ['AND', 'OR'] }, conditions: { type: 'array', items: { $ref: '#/definitions/condition' } } },
    },
  },
};

export const STATUS_META = {
  monitoring: { label: '监控中', tone: 'blue', desc: '按计划评估，等待条件满足' },
  pending: { label: '待确认', tone: 'amber', desc: '条件已满足但未达到连续确认次数（pending 防抖），暂不触发' },
  triggered: { label: '已触发', tone: 'red', desc: '条件满足并已生成触发记录' },
  cooldown: { label: '冷却中', tone: 'copper', desc: '触发后冷却期内不重复提醒' },
  recovered: { label: '已恢复', tone: 'green', desc: '条件解除并连续 K 次确认后自动恢复' },
  degraded_stale: { label: '数据过期降级', tone: 'amber', desc: 'as-of 超过新鲜度阈值，不触发' },
  degraded_conflict: { label: '数据冲突降级', tone: 'amber', desc: '双源价格偏差超阈值，待确认' },
  degraded_api_failure: { label: '接口失败降级', tone: 'amber', desc: '接口失败/部分失败，保留 last-known' },
  degraded_insufficient: { label: '字段缺失降级', tone: 'amber', desc: '部分字段缺失，条件无法确认' },
  inhibited: { label: '已抑制', tone: 'amber', desc: '数据源降级，依赖它的价格/指标提醒被显式抑制（不触发），仅保留数据健康提醒' },
  expired: { label: '已过期', tone: 'gray', desc: '超过规则 expiresAt，不再触发' },
  paused: { label: '已暂停', tone: 'gray', desc: '暂停调度，保留状态与历史' },
};

export const DEGRADED_LABELS = {
  stale: '数据过期降级',
  conflict: '数据冲突降级',
  api_failure: '接口失败/部分失败降级',
  insufficient: '部分字段缺失降级',
};

const OP_SYMBOL = { '>=': '≥', '>': '>', '<=': '≤', '<': '<', '==': '=', '!=': '≠' };

const PARAM_VALUE_LABELS = {
  line: { k: 'K', d: 'D', j: 'J', dif: 'DIF', dea: 'DEA', hist: '柱体' },
  direction: { golden: '金叉', dead: '死叉', bull: '多头排列', bear: '空头排列', above: '站上', below: '跌破' },
  side: { above: '站上', below: '跌破' },
  sign: { negative: '为负', positive: '为正' },
  to: { positive: '翻红', negative: '翻绿' },
  mode: { enter: '进入', exit: '跌出', rise: '排名跃升', streak: '连续在榜' },
  category: { announcement: '公告', earnings: '业绩预告/财报', reduce: '减持', restructure: '重组', unlock: '解禁', dividend: '分红除权', agm: '股东大会', trading_day: '交易日' },
  field: { down_ratio: '下跌家数占比', up_ratio: '上涨家数占比', flat_ratio: '平盘家数占比', median_pct: '中位涨跌幅', amount_yi: '全市场成交额(亿)', limit_up_count: '涨停代理数', limit_down_count: '跌停代理数' },
};

function paramLabel(key, val) {
  const m = PARAM_VALUE_LABELS[key];
  return (m && m[val]) || String(val);
}

export function targetLabel(target) {
  if (!target) return '未指定标的';
  if (target.kind === 'stock') return `${target.name || target.code}${target.code ? `（${target.code}）` : ''}`;
  if (target.kind === 'index') return `${target.name || target.code}（指数）`;
  return '全市场';
}

export function describeCondition(cond) {
  if (!cond) return '未知条件';
  if (cond.type === 'group') {
    const inner = (cond.conditions || []).map(describeCondition).join(cond.logic === 'OR' ? ' 或 ' : ' 且 ');
    return `(${inner})`;
  }
  const t = targetLabel(cond.target);
  const p = cond.params || {};
  const th = cond.threshold;
  switch (cond.type) {
    case 'price_change_pct': return `${t} 日涨跌幅 ${OP_SYMBOL[cond.operator] || cond.operator} ${fmtNum(th)}%`;
    case 'price_above': return `${t} 价格 ≥ ${fmtNum(th)} 元`;
    case 'price_below': return `${t} 价格 ≤ ${fmtNum(th)} 元`;
    case 'fast_drop': {
      const w = cond.timeframe === '30s' ? `${p.windowSec || 30} 秒` : `${p.windowMin || 1} 分钟`;
      return `${t} ${w}内跌幅 ≥ ${fmtNum(th)}%`;
    }
    case 'limit_up': return `${t} 涨停`;
    case 'limit_down': return `${t} 跌停`;
    case 'limit_break': return `${t} 炸板（触板未封）`;
    case 'turnover_rate': return `${t} 换手率 ${OP_SYMBOL[cond.operator] || cond.operator} ${fmtNum(th)}%`;
    case 'turnover_multiple': return `${t} 换手率较5日均值 ${OP_SYMBOL[cond.operator] || cond.operator} ${fmtNum(th)} 倍`;
    case 'volume_ratio': return `${t} 量比 ${OP_SYMBOL[cond.operator] || cond.operator} ${fmtNum(th)} 倍`;
    case 'amount_ratio': return `${t} 成交额较20日均值 ${OP_SYMBOL[cond.operator] || cond.operator} ${fmtNum(th)} 倍`;
    case 'volume_median_ratio': return `${t} 当日量较前${p.baselineDays || 20}日中位量 ${OP_SYMBOL[cond.operator] || cond.operator} ${fmtNum(th)} 倍`;
    case 'drawdown_high': return `${t} 距${p.days || 20}日高点回撤 ${OP_SYMBOL[cond.operator] || cond.operator} ${fmtNum(th)}%`;
    case 'kdj_level': return `${t} KDJ ${paramLabel('line', p.line || 'k')} ${OP_SYMBOL[cond.operator] || cond.operator} ${fmtNum(th)}`;
    case 'kdj_cross': return `${t} KDJ ${paramLabel('direction', p.direction || 'dead')}`;
    case 'macd_level': return `${t} MACD ${paramLabel('line', p.line || 'hist')} ${OP_SYMBOL[cond.operator] || cond.operator} ${fmtNum(th)}`;
    case 'macd_cross': return `${t} MACD ${paramLabel('direction', p.direction || 'dead')}`;
    case 'macd_hist_flip': return `${t} MACD 柱体${paramLabel('to', p.to || 'positive')}`;
    case 'macd_hist_streak': return `${t} MACD 柱体连续 ${th} 日${paramLabel('sign', p.sign || 'negative')}`;
    case 'ma_position': return `${t} ${p.side === 'below' ? '跌破' : '站上'} MA${p.period || 20}`;
    case 'ma_alignment': return `${t} 均线${paramLabel('direction', p.direction || 'bull')}`;
    case 'ma_cross': return `${t} MA${p.fast || 5}${p.direction === 'dead' ? '下穿' : '上穿'}MA${p.slow || 10}`;
    case 'breakout_high': return `${t} 突破 ${p.days || 20} 日高点`;
    case 'breakdown_low': return `${t} 跌破 ${p.days || 20} 日低点`;
    case 'event_announcement': return `${t} ${paramLabel('category', p.category || 'announcement')}事件（合成演示源）`;
    case 'event_calendar': return `${t} ${p.category === 'trading_day' ? '为交易日（seed.trading_days）' : `未来 ${p.withinDays || 3} 天内${paramLabel('category', p.category || 'unlock')}（合成演示）`}`;
    case 'hot_rank': return `${t} 热榜${paramLabel('mode', p.mode || 'enter')}前 ${p.rank || 3} 名${p.mode === 'rise' ? `（跃升≥${p.riseBy || 3}位）` : ''}${p.mode === 'streak' ? `（连续≥${p.days || 2}天）` : ''}（合成演示）`;
    case 'market_breadth': return `全市场 ${paramLabel('field', p.field || 'down_ratio')} ${OP_SYMBOL[cond.operator] || cond.operator} ${fmtNum(th)}`;
    default: return `${t} ${cond.type}`;
  }
}

/* =========================================================================
 * 4. 合规拒答 + 自然语言 → 结构化规则草稿（确定性规则解析器）
 * ========================================================================= */

const COMPLIANCE_RULES = [
  { code: 'trade_execution', re: /(帮我下单|代下单|下单|买入|卖出|建仓|满仓|空仓|清仓|减仓|加仓|挂单|委托交易|帮我买|帮我卖|梭哈)/, message: '本产品只做监控提醒与解释，不执行交易、不提供买卖/仓位指令。' },
  { code: 'stock_recommendation', re: /(推荐.*(买|股|票)|荐股|买什么|买哪只|买哪个|该不该买|能不能买|可以买吗|抄底|选股|牛股|金股)/, message: '本产品不推荐个股、不给出买卖建议，只允许把您已关注的条件变成可核查的监控规则。' },
  { code: 'return_guarantee', re: /(保证收益|保本|稳赚|包赚|稳赢|无风险收益|承诺收益|一定赚|必赚)/, message: '本产品不做收益承诺或保证，市场有风险，监控不等于收益。' },
  { code: 'prediction', re: /(预测.*(涨跌|明天|后市|走势|股价)|明天.*(涨|跌)|会涨吗|会跌吗|必涨|必跌|明天涨跌|预测涨跌|猜涨跌)/, message: '本产品不做确定性涨跌预测，只做条件监控与事实解释。' },
];

export function checkCompliance(text) {
  const input = String(text || '');
  for (const r of COMPLIANCE_RULES) {
    const m = input.match(r.re);
    if (m) {
      return {
        kind: 'refusal', refused: true, code: r.code, matched: m[0], input,
        message: r.message,
        record: '合规事件已记录：不生成规则、不触发交易、不提供荐股或收益承诺。',
      };
    }
  }
  return { kind: 'allow', refused: false };
}

export const NL_EXAMPLES = [
  '常山北明 1 分钟内跌幅超过 2%，触发后冷却 30 分钟',
  '常山北明 30 秒内急跌 ≥ 2%',
  '华胜天成 换手率超过 30% 且 成交额较 20 日均值放大 20%',
  '中际旭创 KDJ 死叉 且 MACD 柱体连续 2 日为负',
  '沪深300 单日跌超 2% 且 成交额较 20 日均值放大 20%',
  '寒武纪 未来 3 天内限售解禁',
  '中际旭创 发布业绩预告公告',
  '新易盛 热榜排名进入前 3',
  '沪电股份 跌破 20 日均线 或 KDJ J 值小于 0',
  '创业板指 单日跌幅超过 2% 且 成交额较 20 日均值萎缩 10%',
  '宁德时代 股价跌破 200 元',
  '常山北明 涨停 或 炸板',
];

const INDEX_ALIASES = [
  ['沪深300', ['沪深300', '沪深 300', 'HS300']],
  ['上证指数', ['上证指数', '沪指']],
  ['深证成指', ['深证成指']],
  ['创业板指', ['创业板指', '创业板指数', '创业板']],
  ['中证500', ['中证500', '中证 500']],
  ['中证1000', ['中证1000', '中证 1000']],
  ['科创50', ['科创50', '科创 50']],
  ['中证红利', ['中证红利', '红利指数']],
  ['国证成长', ['国证成长']],
  ['国证价值', ['国证价值']],
  ['深证综指', ['深证综指']],
  ['上证50', ['上证50', '上证 50']],
];

function buildUniverse(seed) {
  const stocks = [];
  const indices = [];
  for (const s of Object.values(seed.stocks)) {
    stocks.push({ kind: 'stock', code: s.code, name: s.name, board: boardOf(s.code, s.name) });
  }
  for (const name of Object.keys(seed.indices)) {
    const idx = seed.indices[name];
    indices.push({ kind: 'index', code: idx.code, name });
  }
  return { stocks, indices, seed };
}

function findTargetsInText(text, universe) {
  const found = [];
  const lower = text.toLowerCase();
  // 1) 6 位代码
  const codeRe = /(?<!\d)(\d{6})(?!\d)/g;
  let m;
  const usedSpans = [];
  while ((m = codeRe.exec(text))) {
    const code = m[1];
    const st = universe.stocks.find((s) => s.code === code);
    const idx = universe.indices.find((x) => x.code === code);
    if (st) found.push({ target: { kind: 'stock', code: st.code, name: st.name }, span: [m.index, m.index + 6], raw: code });
    else if (idx) found.push({ target: { kind: 'index', code: idx.code, name: idx.name }, span: [m.index, m.index + 6], raw: code });
    else found.push({ unknownCode: code });
    usedSpans.push([m.index, m.index + 6]);
  }
  // 2) 指数名称（长优先）
  const idxAliases = [];
  for (const [name, aliases] of INDEX_ALIASES) {
    if (!universe.indices.find((x) => x.name === name)) continue;
    for (const a of aliases) idxAliases.push([a, name]);
  }
  idxAliases.sort((a, b) => b[0].length - a[0].length);
  for (const [alias, name] of idxAliases) {
    const pos = text.indexOf(alias);
    if (pos >= 0 && !usedSpans.some(([s, e]) => pos < e && pos + alias.length > s)) {
      const idx = universe.indices.find((x) => x.name === name);
      found.push({ target: { kind: 'index', code: idx.code, name }, span: [pos, pos + alias.length], raw: alias });
      usedSpans.push([pos, pos + alias.length]);
    }
  }
  // 3) 股票名称（长优先）
  const stockAliases = [];
  for (const s of universe.stocks) {
    const names = [s.name];
    // 常见简称（去掉"科技/股份/时代/精密/通信/网安/信息"等过长后缀前先保留全名；另允许前两字简称但不强求）
    if (s.name.length >= 4) names.push(s.name.slice(0, 2));
    for (const n of names) stockAliases.push([n, s]);
  }
  stockAliases.sort((a, b) => b[0].length - a[0].length);
  for (const [alias, s] of stockAliases) {
    const pos = text.indexOf(alias);
    if (pos >= 0 && !usedSpans.some(([st, en]) => pos < en && pos + alias.length > st)) {
      // 避免简称误匹配（如"华胜" ok）
      found.push({ target: { kind: 'stock', code: s.code, name: s.name }, span: [pos, pos + alias.length], raw: alias });
      usedSpans.push([pos, pos + alias.length]);
    }
  }
  // 4) 市场关键词
  const marketRe = /(全市场|整个市场|大盘|沪深京|两市)/;
  const mm = text.match(marketRe);
  if (mm && !found.some((f) => f.target && f.target.kind === 'market')) {
    found.push({ target: { kind: 'market', code: 'MARKET', name: '全市场' }, span: [mm.index, mm.index + mm[0].length], raw: mm[0] });
  }
  // sort by position
  found.sort((a, b) => (a.span ? a.span[0] : 0) - (b.span ? b.span[0] : 0));
  return found;
}

function splitTopLevel(text, sepRe) {
  const parts = [];
  let depth = 0, last = 0;
  const re = new RegExp(sepRe.source, sepRe.flags.includes('g') ? sepRe.flags : sepRe.flags + 'g');
  let m;
  while ((m = re.exec(text))) {
    for (let i = 0; i < m[0].length; i++) {
      const ch = text[m.index + i];
      if (ch === '(' || ch === '（') depth++;
      if (ch === ')' || ch === '）') depth = Math.max(0, depth - 1);
    }
    if (depth === 0) {
      parts.push(text.slice(last, m.index));
      last = m.index + m[0].length;
    }
  }
  parts.push(text.slice(last));
  return parts.map((s) => s.trim()).filter(Boolean);
}

function stripOuterParens(s) {
  let t = s.trim();
  while (t.startsWith('(') && t.endsWith(')')) {
    let depth = 0, ok = true;
    for (let i = 0; i < t.length; i++) {
      if (t[i] === '(') depth++;
      else if (t[i] === ')') depth--;
      if (depth === 0 && i < t.length - 1) { ok = false; break; }
    }
    if (!ok) break;
    t = t.slice(1, -1).trim();
  }
  return t;
}

function parseClockOrNum(s, fallback) {
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : fallback;
}

const CN_NUM = { 一: 1, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };

function numFromToken(tok) {
  if (tok == null) return NaN;
  if (CN_NUM[tok] != null) return CN_NUM[tok];
  return parseFloat(tok);
}

/**
 * 解析单个子句为一个条件（不含逻辑组合）
 * 返回 { condition, basis, assumptions, uncertainties }
 */
function parseLeafClause(clauseRaw, ctx) {
  const clause = stripOuterParens(clauseRaw.trim());
  const basis = [];
  const assumptions = [];
  const uncertainties = [];
  const N = '(\\d+(?:\\.\\d+)?)';
  const localTargets = findTargetsInText(clause, ctx.universe);
  const localUnknown = localTargets.find((t) => t.unknownCode);
  if (localUnknown) {
    uncertainties.push({ code: 'unknown_target', message: `未知标的代码 ${localUnknown.unknownCode}：不在种子观察池/指数列表中，无法确认。` });
  }
  let target = ctx.defaultTarget;
  const localStock = localTargets.find((t) => t.target && t.target.kind === 'stock');
  const localIndex = localTargets.find((t) => t.target && t.target.kind === 'index');
  const localMarket = localTargets.find((t) => t.target && t.target.kind === 'market');
  if (localStock) target = localStock.target;
  else if (localIndex) target = localIndex.target;
  else if (localMarket) target = localMarket.target;

  let m;
  const mk = (type, timeframe, operator, threshold, params, extra = {}) => {
    const cond = {
      id: null, type, target: target ? { ...target } : null, timeframe, operator, threshold,
      params: params || {}, ...extra,
    };
    cond.label = describeCondition(cond);
    return { condition: cond, basis, assumptions, uncertainties };
  };
  const baseAssumptions = (text) => {
    if (target && target.kind === 'stock' && !localTargets.length) assumptions.push(`标的沿用前文识别结果：${targetLabel(target)}`);
    return text;
  };

  // ---- 30 秒急跌 ----
  if ((m = clause.match(new RegExp(`(?:30\\s*秒|30s)[^%\\n]{0,18}?(?:急跌|快速下跌|快速下挫|跌|下跌|跌幅)[^0-9]{0,8}?(?:超过|大于|达到|≥|>=|超)?\\s*${N}\\s*%`, 'i')))) {
    const th = parseFloat(m[1]);
    basis.push({ clause, field: 'conditions[].type', reason: `识别时间窗「30秒」+ 跌幅「${th}%」→ 短时急跌（30s 逐笔模拟重放）` });
    assumptions.push('30 秒级数据无公开免费源：引擎使用种子 tick_replay_demo 模拟重放并明确标注，不代表真实逐笔成交。');
    return mk('fast_drop', '30s', '>=', th, { windowSec: 30 });
  }
  // ---- N 分钟急跌 ----
  if ((m = clause.match(new RegExp(`(?:([0-9一两二三四五六])|(\\d+))\\s*(?:分钟|分|m)[^%\\n]{0,14}?(?:急跌|快速下跌|快速下挫|下跌|跌|跌幅)[^0-9]{0,8}?(?:超过|大于|达到|≥|>=|超)?\\s*${N}\\s*%`, 'i')))) {
    const wMin = Math.max(1, Math.round(numFromToken(m[1] || m[2])));
    const th = parseFloat(m[3]);
    basis.push({ clause, field: 'conditions[].type', reason: `识别时间窗「${wMin}分钟」+ 跌幅「${th}%」→ 短时急跌（1分钟K线回放，窗口 ${wMin} 分钟）` });
    if (wMin > 5) assumptions.push(`窗口 ${wMin} 分钟超过常用短时窗口：1分钟K线回放可用，但请确认是否符合您的监控意图。`);
    return mk('fast_drop', '1m', '>=', th, { windowMin: wMin });
  }
  // ---- 涨停/跌停/炸板 ----
  if (/炸板|打开涨停|触板未封/.test(clause)) {
    basis.push({ clause, field: 'conditions[].type', reason: '识别「炸板/触板未封」→ 炸板条件' });
    assumptions.push('涨停幅度按板块规则推断（主板 10% / 创业板·科创板 20% / 北交所 30%），以交易所现行规则为准，可在编辑器覆盖。');
    return mk('limit_break', '1d', '==', true, {});
  }
  if (/涨停|封板/.test(clause)) {
    basis.push({ clause, field: 'conditions[].type', reason: '识别「涨停」→ 涨停条件（涨跌停代理口径）' });
    assumptions.push('涨停判定用涨幅达到板块幅度作为代理（种子无交易所官方涨跌停池），以交易所现行规则为准。');
    return mk('limit_up', '1d', '==', true, {});
  }
  if (/跌停/.test(clause)) {
    basis.push({ clause, field: 'conditions[].type', reason: '识别「跌停」→ 跌停条件（涨跌停代理口径）' });
    assumptions.push('跌停判定用跌幅达到板块幅度作为代理（种子无交易所官方涨跌停池），以交易所现行规则为准。');
    return mk('limit_down', '1d', '==', true, {});
  }
  // ---- 日涨跌幅 ----
  if ((m = clause.match(new RegExp(`(?:单日|当日|今日|当天|日)?\\s*(?:跌超|跌幅超过|跌幅大于|跌幅达到|跌幅≥|跌幅>=|下跌超过|下跌超)\\s*${N}\\s*%`)))) {
    const th = -Math.abs(parseFloat(m[1]));
    basis.push({ clause, field: 'conditions[].type', reason: `识别「跌幅超过 ${Math.abs(th)}%」→ 日涨跌幅 ≤ ${th}%（日线/收盘快照）` });
    return mk('price_change_pct', '1d', '<=', th, {});
  }
  if ((m = clause.match(new RegExp(`(?:单日|当日|今日|当天|日)?\\s*(?:涨超|涨幅超过|涨幅大于|涨幅达到|涨幅≥|涨幅>=|上涨超过|上涨超)\\s*${N}\\s*%`)))) {
    const th = Math.abs(parseFloat(m[1]));
    basis.push({ clause, field: 'conditions[].type', reason: `识别「涨幅超过 ${th}%」→ 日涨跌幅 ≥ ${th}%（日线/收盘快照）` });
    return mk('price_change_pct', '1d', '>=', th, {});
  }
  // ---- 突破/跌破 N 日高低点 ----
  if ((m = clause.match(/(?:突破|创新高|创)\s*(\d+)\s*日(?:新高|高点)/))) {
    const days = parseInt(m[1], 10);
    basis.push({ clause, field: 'conditions[].type', reason: `识别「突破 ${days} 日高点」→ 突破N日高点` });
    return mk('breakout_high', '1d', '==', true, { days });
  }
  if ((m = clause.match(/(?:跌破|创)\s*(\d+)\s*日(?:低点|新低)/))) {
    const days = parseInt(m[1], 10);
    basis.push({ clause, field: 'conditions[].type', reason: `识别「跌破 ${days} 日低点」→ 跌破N日低点` });
    return mk('breakdown_low', '1d', '==', true, { days });
  }
  // ---- 均线 ----
  if ((m = clause.match(/(?:均线)?(多头排列|空头排列)/))) {
    const dir = m[1] === '多头排列' ? 'bull' : 'bear';
    basis.push({ clause, field: 'conditions[].type', reason: `识别「${m[1]}」→ 均线排列` });
    return mk('ma_alignment', '1d', '==', true, { direction: dir });
  }
  if ((m = clause.match(new RegExp(`(?:跌破|下穿)\\s*(?:MA)?\\s*(5|10|20|60)\\s*日?\\s*(?:均线|均|MA|线)?`))) && /均线|MA|均/.test(clause)) {
    const period = parseInt(m[1], 10);
    basis.push({ clause, field: 'conditions[].type', reason: `识别「跌破 MA${period}」→ 均线位置` });
    return mk('ma_position', '1d', '==', true, { period, side: 'below' });
  }
  if ((m = clause.match(new RegExp(`(?:站上|突破|上穿|高于|位于)\\s*(?:MA)?\\s*(5|10|20|60)\\s*日?\\s*(?:均线|均|MA|线)`))) || (m = clause.match(/(?:站上|突破|高于)\s*(5|10|20|60)\s*日?\s*均线/))) {
    const period = parseInt(m[1], 10);
    basis.push({ clause, field: 'conditions[].type', reason: `识别「站上 MA${period}」→ 均线位置` });
    return mk('ma_position', '1d', '==', true, { period, side: 'above' });
  }
  if ((m = clause.match(/(?:MA)?\s*(5|10|20)\s*日?\s*(?:均线|线)?\s*(上穿|下穿|金叉|死叉)\s*(?:MA)?\s*(10|20|60)/))) {
    const fast = parseInt(m[1], 10), slow = parseInt(m[3], 10);
    const golden = /上穿|金叉/.test(m[2]);
    if (fast >= slow) return { condition: null, basis, assumptions, uncertainties: [...uncertainties, { code: 'invalid_cross', message: `均线交叉矛盾：快线 MA${fast} 不应不小于慢线 MA${slow}` }] };
    basis.push({ clause, field: 'conditions[].type', reason: `识别 MA${fast} ${golden ? '上穿' : '下穿'} MA${slow} → 均线交叉` });
    return mk('ma_cross', '1d', '==', true, { fast, slow, direction: golden ? 'golden' : 'dead' });
  }
  // ---- 价格突破/跌破（元） ----
  if ((m = clause.match(new RegExp(`(?:股价|价格|收盘价)?\\s*(?:跌破|低于|下穿|小于等于|小于|不超过|不大于)\\s*${N}\\s*元`)))) {
    const th = parseFloat(m[1]);
    basis.push({ clause, field: 'conditions[].type', reason: `识别「跌破 ${th} 元」→ 价格跌破` });
    return mk('price_below', '1d', '<=', th, {});
  }
  if ((m = clause.match(new RegExp(`(?:股价|价格|收盘价)?\\s*(?:突破|站上|高于|大于等于|大于|超过|涨到)\\s*${N}\\s*元`)))) {
    const th = parseFloat(m[1]);
    basis.push({ clause, field: 'conditions[].type', reason: `识别「突破 ${th} 元」→ 价格突破` });
    return mk('price_above', '1d', '>=', th, {});
  }
  // ---- KDJ ----
  if (/KDJ/i.test(clause) || /(?:^|[^A-Za-z])[KDJ](?:值)?\s*(?:小于|<|低于|>|大于|高于|≥|≤)/.test(clause)) {
    if (/(?:KDJ)?\s*(?:金叉|死叉)/i.test(clause) && !/(?:KDJ\s*)?[KDJ]\s*(?:值)?\s*(?:小于|<|>|大于|≥|≤)/.test(clause)) {
      const dir = /金叉/.test(clause) ? 'golden' : 'dead';
      basis.push({ clause, field: 'conditions[].type', reason: `识别「KDJ ${dir === 'golden' ? '金叉' : '死叉'}」→ KDJ 交叉` });
      assumptions.push('技术指标（KDJ/MACD/MA）仅作为关注提示线索，不构成买卖信号；KDJ 参数 (9,3,3)。');
      return mk('kdj_cross', '1d', '==', dir, { direction: dir });
    }
    if (/超买/.test(clause)) {
      basis.push({ clause, field: 'conditions[].type', reason: '识别「KDJ 超买」→ K > 80（常用经验阈值）' });
      assumptions.push('未指定具体数值，按常用经验 KDJ K > 80 视为超买，可在编辑器修改；技术指标仅作提醒线索。');
      return mk('kdj_level', '1d', '>', 80, { line: 'k' });
    }
    if (/超卖/.test(clause)) {
      basis.push({ clause, field: 'conditions[].type', reason: '识别「KDJ 超卖」→ K < 20（常用经验阈值）' });
      assumptions.push('未指定具体数值，按常用经验 KDJ K < 20 视为超卖，可在编辑器修改；技术指标仅作提醒线索。');
      return mk('kdj_level', '1d', '<', 20, { line: 'k' });
    }
    m = clause.match(/([KDJ])\s*(?:值)?\s*(小于等于|小于|低于|≤|<=|<|大于等于|大于|高于|≥|>=|>)\s*(-?\d+(?:\.\d+)?)/i);
    if (m) {
      const line = m[1].toLowerCase();
      const op = /小于|低于|≤|<=|</.test(m[2]) ? '<' : '>';
      const th = parseFloat(m[3]);
      basis.push({ clause, field: 'conditions[].type', reason: `识别 KDJ ${line.toUpperCase()} ${op} ${th} → KDJ 数值条件` });
      assumptions.push('技术指标（KDJ/MACD/MA）仅作为关注提示线索，不构成买卖信号；KDJ 参数 (9,3,3)。');
      return mk('kdj_level', '1d', op, th, { line });
    }
  }
  // ---- MACD ----
  if (/MACD/i.test(clause) || /DIF|DEA/i.test(clause)) {
    if ((m = clause.match(new RegExp(`MACD\\s*(?:柱体|柱|红绿柱)?\\s*(?:连续|持续)\\s*(\\d+)\\s*(?:日|天|个交易日)\\s*(?:为负|翻绿|是负|收绿|为绿)`)))) {
      const days = parseInt(m[1], 10);
      basis.push({ clause, field: 'conditions[].type', reason: `识别「MACD 柱体连续 ${days} 日为负」→ 柱体连续条件` });
      assumptions.push('MACD 参数 (12,26,9)，柱体=2×(DIF−DEA)；技术指标仅作提醒线索。');
      return mk('macd_hist_streak', '1d', '>=', days, { sign: 'negative' });
    }
    if ((m = clause.match(new RegExp(`MACD\\s*(?:柱体|柱|红绿柱)?\\s*(?:连续|持续)\\s*(\\d+)\\s*(?:日|天|个交易日)\\s*(?:为正|翻红|是正|收红|为红)`)))) {
      const days = parseInt(m[1], 10);
      basis.push({ clause, field: 'conditions[].type', reason: `识别「MACD 柱体连续 ${days} 日为正」→ 柱体连续条件` });
      assumptions.push('MACD 参数 (12,26,9)，柱体=2×(DIF−DEA)；技术指标仅作提醒线索。');
      return mk('macd_hist_streak', '1d', '>=', days, { sign: 'positive' });
    }
    if (/MACD[^。;]{0,8}?(?:翻红|由绿翻红|转正)/.test(clause)) {
      basis.push({ clause, field: 'conditions[].type', reason: '识别「MACD 柱体翻红」→ 柱体翻色（转正）' });
      assumptions.push('MACD 参数 (12,26,9)，柱体=2×(DIF−DEA)；翻红定义为前一日 ≤0 且当日 >0。');
      return mk('macd_hist_flip', '1d', '==', 'positive', { to: 'positive' });
    }
    if (/MACD[^。;]{0,8}?(?:翻绿|由红翻绿|转负)/.test(clause)) {
      basis.push({ clause, field: 'conditions[].type', reason: '识别「MACD 柱体翻绿」→ 柱体翻色（转负）' });
      assumptions.push('MACD 参数 (12,26,9)，柱体=2×(DIF−DEA)；翻绿定义为前一日 ≥0 且当日 <0。');
      return mk('macd_hist_flip', '1d', '==', 'negative', { to: 'negative' });
    }
    if (/(?:MACD\s*(?:金叉|死叉)|(?:DIF|DEA)[^。;]{0,6}?(?:金叉|死叉|上穿|下穿))/.test(clause) && !/(?:连续|持续)/.test(clause)) {
      const dir = /金叉|上穿/.test(clause) ? 'golden' : 'dead';
      basis.push({ clause, field: 'conditions[].type', reason: `识别「MACD ${dir === 'golden' ? '金叉' : '死叉'}」→ DIF/DEA 交叉` });
      assumptions.push('MACD 参数 (12,26,9)，DIF=EMA12−EMA26，DEA=EMA9(DIF)；技术指标仅作提醒线索。');
      return mk('macd_cross', '1d', '==', dir, { direction: dir });
    }
    m = clause.match(/(DIF|DEA)\s*(?:值)?\s*(小于等于|小于|低于|≤|<=|<|大于等于|大于|高于|≥|>=|>)\s*(-?\d+(?:\.\d+)?)/i);
    if (m) {
      const line = m[1].toLowerCase();
      const op = /小于|低于|≤|<=|</.test(m[2]) ? '<' : '>';
      const th = parseFloat(m[3]);
      basis.push({ clause, field: 'conditions[].type', reason: `识别 ${line.toUpperCase()} ${op} ${th} → MACD 数值条件` });
      assumptions.push('MACD 参数 (12,26,9)；技术指标仅作提醒线索。');
      return mk('macd_level', '1d', op, th, { line });
    }
    m = clause.match(new RegExp(`MACD\\s*(?:柱体|柱|hist)?\\s*(小于等于|小于|低于|≤|<=|<|大于等于|大于|高于|≥|>=|>)\\s*(-?\\d+(?:\\.\\d+)?)`, 'i'));
    if (m) {
      const op = /小于|低于|≤|<=|</.test(m[1]) ? '<' : '>';
      const th = parseFloat(m[2]);
      basis.push({ clause, field: 'conditions[].type', reason: `识别 MACD 柱体 ${op} ${th} → MACD 数值条件` });
      assumptions.push('MACD 参数 (12,26,9)；技术指标仅作提醒线索。');
      return mk('macd_level', '1d', op, th, { line: 'hist' });
    }
  }
  // ---- 换手率 ----
  if ((m = clause.match(new RegExp(`换手率\\s*(?:较|相比|比)\\s*5\\s*日(?:均值|平均)?\\s*(?:放大|增加|上升)\\s*${N}\\s*倍`)))) {
    const th = parseFloat(m[1]);
    basis.push({ clause, field: 'conditions[].type', reason: `识别「换手率较5日均值放大 ${th} 倍」→ 换手率倍数` });
    return mk('turnover_multiple', '1d', '>=', th, {});
  }
  if ((m = clause.match(new RegExp(`换手率[^%\\n]{0,8}?(?:大于等于|大于|超过|高于|≥|>=|>)\\s*${N}\\s*%`)))) {
    const th = parseFloat(m[1]);
    basis.push({ clause, field: 'conditions[].type', reason: `识别「换手率 > ${th}%」→ 换手率绝对阈值` });
    assumptions.push('高换手仅代表筹码剧烈交换/分歧加大，不直接判断涨跌。');
    return mk('turnover_rate', '1d', '>=', th, {});
  }
  // ---- 量比 ----
  if ((m = clause.match(new RegExp(`量比[^0-9]{0,6}?(?:大于等于|大于|超过|高于|≥|>=|>)?\\s*${N}`)))) {
    const th = parseFloat(m[1]);
    basis.push({ clause, field: 'conditions[].type', reason: `识别「量比 ≥ ${th}」→ 量比条件（成交量/前5日均量）` });
    return mk('volume_ratio', '1d', '>=', th, {});
  }
  // ---- 成交额较20日均值 ----
  if ((m = clause.match(new RegExp(`成交额\\s*(?:较|相比|比)\\s*20\\s*日(?:均值|平均)?\\s*(放大|增加|上升|萎缩|缩小|下降|减少)\\s*${N}\\s*(%|倍)`)))) {
    const word = m[1], n = parseFloat(m[2]), unit = m[3];
    const up = /放大|增加|上升/.test(word);
    let th, op;
    if (unit === '%') {
      th = up ? 1 + n / 100 : 1 - n / 100;
      op = up ? '>=' : '<=';
      if (!up) assumptions.push(`「萎缩 ${n}%」按“当日成交额 ÷ 20日均值 ≤ ${fmtNum(th)} 倍”解析。`);
      else assumptions.push(`「放大 ${n}%」按“当日成交额 ÷ 20日均值 ≥ ${fmtNum(th)} 倍”解析。`);
    } else {
      if (up) { th = n; op = '>='; assumptions.push(`「放大 ${n} 倍」按“当日成交额 ÷ 20日均值 ≥ ${n} 倍”解析（未按增量口径叠加 1 倍）。`); }
      else { th = 1 / n; op = '<='; assumptions.push(`「萎缩 ${n} 倍」按“当日成交额 ÷ 20日均值 ≤ ${fmtNum(th)} 倍”解析。`); }
    }
    basis.push({ clause, field: 'conditions[].type', reason: `识别「成交额较20日均值${word} ${n}${unit}」→ 成交额比率 ${op} ${fmtNum(th)} 倍` });
    return mk('amount_ratio', '1d', op, th, {});
  }
  // ---- 热度 ----
  if (/热榜|热度榜|人气榜/.test(clause)) {
    if ((m = clause.match(new RegExp(`(?:跌出|掉出|退出|落出)前\\s*(\\d+)`)))) {
      const rank = parseInt(m[1], 10);
      basis.push({ clause, field: 'conditions[].type', reason: `识别「热榜跌出前 ${rank}」→ 热度排名条件（合成演示源）` });
      assumptions.push('热榜种子为合成演示数据（synthetic=true），不代表真实热榜。');
      return mk('hot_rank', 'event', '==', 'exit', { mode: 'exit', rank, windowMin: 120 });
    }
    if ((m = clause.match(new RegExp(`(?:进入|冲进|闯入|升至|排名进入|跻身)前\\s*(\\d+)`)))) {
      const rank = parseInt(m[1], 10);
      basis.push({ clause, field: 'conditions[].type', reason: `识别「热榜进入前 ${rank}」→ 热度排名条件（合成演示源）` });
      assumptions.push('热榜种子为合成演示数据（synthetic=true），不代表真实热榜。');
      return mk('hot_rank', 'event', '==', 'enter', { mode: 'enter', rank, windowMin: 120 });
    }
    if ((m = clause.match(new RegExp(`(?:跃升|上升|提高|提升)\\s*(\\d+)\\s*(?:位|名)`)))) {
      const riseBy = parseInt(m[1], 10);
      basis.push({ clause, field: 'conditions[].type', reason: `识别「热榜排名跃升 ${riseBy} 位」→ 热度排名条件（合成演示源）` });
      assumptions.push('热榜种子为合成演示数据（synthetic=true），不代表真实热榜。');
      return mk('hot_rank', 'event', '==', 'rise', { mode: 'rise', rank: 3, riseBy, windowMin: 120 });
    }
    if ((m = clause.match(new RegExp(`连续\\s*(\\d+)\\s*(?:天|日)\\s*(?:在榜|上榜)`)))) {
      const days = parseInt(m[1], 10);
      basis.push({ clause, field: 'conditions[].type', reason: `识别「热榜连续 ${days} 天在榜」→ 热度排名条件（合成演示源）` });
      assumptions.push('热榜种子为合成演示数据（synthetic=true），不代表真实热榜。');
      return mk('hot_rank', 'event', '==', 'streak', { mode: 'streak', rank: 10, days, windowMin: 1440 * days });
    }
    uncertainties.push({ code: 'ambiguous_hot', message: '检测到热度关键词，但未识别具体条件（进入前N/跌出前N/排名跃升N位/连续N天在榜）。' });
    return { condition: null, basis, assumptions, uncertainties };
  }
  // ---- 日历：解禁/财报/分红/股东大会/交易日 ----
  if (/解禁|限售股/.test(clause)) {
    m = clause.match(new RegExp(`未来\\s*(\\d+)\\s*(?:天|日|个交易日)`));
    let withinDays = m ? parseInt(m[1], 10) : 7;
    if (!m) assumptions.push('未指定未来天数，按默认 7 天内解禁解析（可在编辑器修改）。');
    basis.push({ clause, field: 'conditions[].type', reason: `识别「解禁」→ 日历事件（未来 ${withinDays} 天内解禁）` });
    assumptions.push('解禁日历种子为合成演示数据（synthetic=true），不代表真实解禁公告。');
    return mk('event_calendar', 'event', '==', true, { category: 'unlock', withinDays });
  }
  if (/股东大会/.test(clause)) {
    m = clause.match(new RegExp(`未来\\s*(\\d+)\\s*(?:天|日)`));
    const withinDays = m ? parseInt(m[1], 10) : 14;
    basis.push({ clause, field: 'conditions[].type', reason: '识别「股东大会」→ 日历事件' });
    assumptions.push('日历种子为合成演示数据；未指定未来天数时默认 14 天。');
    return mk('event_calendar', 'event', '==', true, { category: 'agm', withinDays });
  }
  if (/分红除权|除权除息|分红/.test(clause)) {
    m = clause.match(new RegExp(`未来\\s*(\\d+)\\s*(?:天|日)`));
    const withinDays = m ? parseInt(m[1], 10) : 14;
    basis.push({ clause, field: 'conditions[].type', reason: '识别「分红除权」→ 日历事件' });
    assumptions.push('日历种子为合成演示数据；未指定未来天数时默认 14 天。');
    return mk('event_calendar', 'event', '==', true, { category: 'dividend', withinDays });
  }
  if (/财报披露|披露日|财报日/.test(clause)) {
    m = clause.match(new RegExp(`未来\\s*(\\d+)\\s*(?:天|日)`));
    const withinDays = m ? parseInt(m[1], 10) : 30;
    basis.push({ clause, field: 'conditions[].type', reason: '识别「财报披露日」→ 日历事件' });
    assumptions.push('日历种子为合成演示数据；未指定未来天数时默认 30 天。');
    return mk('event_calendar', 'event', '==', true, { category: 'earnings', withinDays });
  }
  if (/交易日/.test(clause)) {
    basis.push({ clause, field: 'conditions[].type', reason: '识别「交易日」→ 日历交易日检查（种子 trading_days）' });
    return mk('event_calendar', 'event', '==', true, { category: 'trading_day', withinDays: 0, offsetDays: 0 });
  }
  // ---- 公告/业绩预告/减持/重组 ----
  if (/业绩预告/.test(clause)) {
    basis.push({ clause, field: 'conditions[].type', reason: '识别「业绩预告」→ 公告事件（category=earnings）' });
    assumptions.push('公告事件源为合成演示数据（synthetic=true，EV-DEMO-1），不是真实公告，不冒充新闻源。');
    return mk('event_announcement', 'event', '==', true, { category: 'earnings', withinMin: 1440 });
  }
  if (/减持/.test(clause)) {
    basis.push({ clause, field: 'conditions[].type', reason: '识别「减持」→ 公告事件（category=reduce）' });
    assumptions.push('公告事件源为合成演示数据（synthetic=true），不是真实公告。');
    return mk('event_announcement', 'event', '==', true, { category: 'reduce', withinMin: 1440 });
  }
  if (/重组/.test(clause)) {
    basis.push({ clause, field: 'conditions[].type', reason: '识别「重组」→ 公告事件（category=restructure）' });
    assumptions.push('公告事件源为合成演示数据（synthetic=true），不是真实公告。');
    return mk('event_announcement', 'event', '==', true, { category: 'restructure', withinMin: 1440 });
  }
  if (/公告|披露/.test(clause)) {
    basis.push({ clause, field: 'conditions[].type', reason: '识别「公告/披露」→ 公告事件（category=announcement）' });
    assumptions.push('公告事件源为合成演示数据（synthetic=true），不是真实公告。');
    return mk('event_announcement', 'event', '==', true, { category: 'announcement', withinMin: 1440 });
  }
  // ---- 市场宽度 ----
  if ((m = clause.match(new RegExp(`(下跌家数|上涨家数|平盘家数).{0,8}?(?:占比|比例).{0,4}?(?:超过|大于|高于|≥|>=)\\s*${N}\\s*%`)))) {
    const field = m[1] === '下跌家数' ? 'down_ratio' : m[1] === '上涨家数' ? 'up_ratio' : 'flat_ratio';
    const th = parseFloat(m[2]);
    const targetMarket = { kind: 'market', code: 'MARKET', name: '全市场' };
    const saved = target;
    const r = mk('market_breadth', '1d', '>=', th, { field });
    r.condition.target = targetMarket;
    r.condition.label = describeCondition(r.condition);
    basis.push({ clause, field: 'conditions[].type', reason: `识别「${m[1]}占比 ≥ ${th}%」→ 市场宽度（seed.market 全 A 快照）` });
    return r;
  }
  // ---- 未能识别 ----
  let hint = '无法把这段描述映射为已知条件类型。';
  if (/跌|涨|%/.test(clause)) hint = '检测到涨跌/百分比描述，但缺少条件类型或具体数值（例如“跌幅超过多少”“换手率超过多少”）。';
  if (/换手/.test(clause)) hint = '检测到“换手”关键词，但未识别完整阈值（例如“换手率超过 20%”或“换手率较5日均值放大2倍”）。';
  uncertainties.push({ code: 'unparsed_clause', message: `无法确定条件「${clause}」：${hint}` });
  return { condition: null, basis, assumptions, uncertainties };
}

export function parseNaturalLanguage(input, seed, options = {}) {
  const rawInput = String(input || '').trim();
  if (!rawInput) {
    return {
      kind: 'draft', rawInput, rule: null, understood: [], basis: [], assumptions: [],
      uncertainties: [{ code: 'empty_input', message: '请输入监控描述，或点击示例快速填充。' }],
      clarifications: [{ field: 'input', question: '请输入一段监控描述（例如：常山北明 1 分钟内跌幅超过 2%）。' }],
      confidence: 0, needsClarification: true, cannotDetermine: ['输入为空'],
    };
  }
  const comp = checkCompliance(rawInput);
  if (comp.refused) return { ...comp };

  // 规范化（保留原文片段用于依据展示）
  let text = rawInput
    .replace(/％/g, '%').replace(/，/g, ',').replace(/；/g, ';').replace(/（/g, '(').replace(/）/g, ')')
    .replace(/[：]/g, ':').replace(/\s+/g, ' ').trim();
  const basis = [];
  const assumptions = [];
  const uncertainties = [];
  const clarifications = [];

  // 冷却与静默时段抽取
  let cooldownMinutes = null;
  let m;
  if ((m = text.match(/(?:冷却(?:时间)?|冷却期)\s*(?:为)?\s*(\d+)\s*(分钟|分|小时|个?周期)/))) {
    let v = parseInt(m[1], 10);
    if (/小时/.test(m[2])) v *= 60;
    cooldownMinutes = v;
    basis.push({ clause: m[0], field: 'cooldownMinutes', reason: `识别冷却时间 ${v} 分钟` });
    text = text.replace(m[0], ' ').replace(/\s*,\s*/g, ', ');
  } else if ((m = text.match(/(\d+)\s*(?:分钟|分)\s*内不重复/))) {
    cooldownMinutes = parseInt(m[1], 10);
    basis.push({ clause: m[0], field: 'cooldownMinutes', reason: `识别“${cooldownMinutes} 分钟内不重复”→ 冷却 ${cooldownMinutes} 分钟` });
    text = text.replace(m[0], ' ');
  }
  let quietHours = { enabled: false, start: '22:00', end: '08:00' };
  if ((m = text.match(/静默时段\s*(\d{1,2}:\d{2})\s*[-–—至到~]\s*(\d{1,2}:\d{2})/))) {
    quietHours = { enabled: true, start: m[1].padStart(5, '0'), end: m[2].padStart(5, '0') };
    basis.push({ clause: m[0], field: 'quietHours', reason: `识别静默时段 ${quietHours.start}–${quietHours.end}` });
    text = text.replace(m[0], ' ');
  } else if (/夜间免打扰/.test(text)) {
    quietHours = { enabled: true, start: '22:00', end: '08:00' };
    assumptions.push('“夜间免打扰”按静默时段 22:00–08:00 解析（可在编辑器修改）。');
    text = text.replace(/夜间免打扰/, ' ');
  }

  // 清理冷却/静默后多余的尾部连接词与标点
  text = text.replace(/[,;]\s*$/, '').replace(/\s+/g, ' ').trim();

  const universe = buildUniverse(seed);
  const allTargets = findTargetsInText(text, universe);
  const unknownCodes = allTargets.filter((t) => t.unknownCode).map((t) => t.unknownCode);
  const knownTargets = allTargets.filter((t) => t.target);
  // 去重
  const uniqueTargets = [];
  for (const t of knownTargets) {
    if (!uniqueTargets.some((u) => u.target.kind === t.target.kind && (u.target.code === t.target.code) && u.target.name === t.target.name)) uniqueTargets.push(t);
  }
  let defaultTarget = uniqueTargets.length ? uniqueTargets[0].target : null;
  if (unknownCodes.length) {
    uncertainties.push({ code: 'unknown_target', message: `未知标的代码 ${unknownCodes.join('、')}：不在种子观察池/指数列表，未强行识别。` });
    clarifications.push({ field: 'target', question: `代码 ${unknownCodes.join('、')} 不在种子观察池中，请确认名称/代码或改用观察池标的。` });
  }
  if (!defaultTarget && !unknownCodes.length) {
    uncertainties.push({ code: 'missing_target', message: '未识别到监控标的（股票名称/6位代码/指数名称/全市场）。' });
    clarifications.push({ field: 'target', question: '监控哪个标的？请补充股票名称或代码（种子观察池：常山北明、中际旭创、新易盛、寒武纪等 12 只）或指数（沪深300、创业板指等）。' });
  }
  if (uniqueTargets.length > 1) {
    assumptions.push(`识别到多个标的：${uniqueTargets.map((t) => t.target.name).join('、')}；每条规则以主标的条件分别解析，未提及标的的子句沿用首个标的。`);
  }

  // 解析条件组合（支持括号嵌套一层）
  const leafCtx = { universe, defaultTarget };
  const parseClauseToItem = (clause) => {
    const r = parseLeafClause(clause, leafCtx);
    basis.push(...r.basis);
    assumptions.push(...r.assumptions);
    uncertainties.push(...r.uncertainties);
    return r.condition;
  };
  const andRe = /并且|而且|同时|且|\bAND\b/i;
  const orRe = /或者|或|\bOR\b/i;
  const items = [];
  let topLogic = 'AND';
  const buildExpr = (exprRaw) => {
    const expr = exprRaw.trim();
    const orParts = splitTopLevel(expr, orRe);
    if (orParts.length > 1) {
      const outItems = [];
      for (const p of orParts) {
        const inner = stripOuterParens(p);
        const andParts = splitTopLevel(inner, andRe);
        if (andParts.length > 1) {
          const g = { id: null, type: 'group', logic: 'AND', conditions: andParts.map(parseClauseToItem).filter(Boolean), label: '' };
          if (g.conditions.length === 0) continue;
          g.label = describeCondition(g);
          outItems.push(g);
        } else {
          const c = parseClauseToItem(inner);
          if (c) outItems.push(c);
        }
      }
      return { logic: 'OR', items: outItems };
    }
    const andParts = splitTopLevel(expr, andRe);
    if (andParts.length > 1) {
      const outItems = [];
      for (const p of andParts) {
        const inner = stripOuterParens(p);
        const orInner = splitTopLevel(inner, orRe);
        if (orInner.length > 1) {
          const g = { id: null, type: 'group', logic: 'OR', conditions: orInner.map(parseClauseToItem).filter(Boolean), label: '' };
          if (g.conditions.length === 0) continue;
          g.label = describeCondition(g);
          outItems.push(g);
        } else {
          const c = parseClauseToItem(inner);
          if (c) outItems.push(c);
        }
      }
      return { logic: 'AND', items: outItems };
    }
    const c = parseClauseToItem(stripOuterParens(expr));
    return { logic: 'AND', items: c ? [c] : [] };
  };

  const parsed = buildExpr(text);
  topLogic = parsed.logic;
  items.push(...parsed.items);
  if (topLogic === 'OR' && splitTopLevel(text, orRe).length > 1) {
    basis.push({ clause: text, field: 'logic', reason: '识别到「或/OR」→ 顶层逻辑 OR' });
  } else if (splitTopLevel(text, andRe).length > 1) {
    basis.push({ clause: text, field: 'logic', reason: '识别到「且/AND」→ 顶层逻辑 AND' });
  }

  // 分配 id
  let cid = 0;
  const assignIds = (arr) => {
    for (const c of arr) {
      c.id = `c${++cid}`;
      if (c.type === 'group') assignIds(c.conditions);
      c.label = describeCondition(c);
    }
  };
  assignIds(items);

  if (items.length === 0 && uncertainties.length === 0) {
    uncertainties.push({ code: 'no_condition', message: '未识别到任何可执行条件。' });
  }
  if (items.length === 0) {
    clarifications.push({ field: 'condition', question: '没有解析出可执行条件。可改写为：价格/日涨跌幅/短时急跌/换手率/量比/成交额/KDJ/MACD/均线/事件/日历/热榜/组合条件。' });
  }
  for (const u of uncertainties) {
    if (u.code === 'unparsed_clause' || u.code === 'ambiguous_hot' || u.code === 'invalid_cross') {
      if (!clarifications.some((c) => c.question === u.message)) clarifications.push({ field: 'condition', question: u.message });
    }
  }

  // 默认值 + 假设
  const tfSet = new Set();
  const flatTypes = [];
  const collect = (arr) => { for (const c of arr) { if (c.type === 'group') collect(c.conditions); else { tfSet.add(c.timeframe); flatTypes.push(c.type); } } };
  collect(items);
  const hasEvent = flatTypes.some((t) => ['event_announcement', 'event_calendar', 'hot_rank'].includes(t));
  const hasIntraday = flatTypes.some((t) => t === 'fast_drop' || t === 'price_above' || t === 'price_below');
  if (cooldownMinutes == null) {
    cooldownMinutes = hasIntraday ? 15 : 30;
    assumptions.push(`未指定冷却时间，按默认 ${cooldownMinutes} 分钟（触发后冷却期内不重复提醒）。`);
  }
  const recoveryK = options.recoveryK ?? 2;
  if (options.recoveryK == null) assumptions.push('未指定恢复确认次数，按默认连续 2 次调度条件解除后自动恢复。');
  if (!quietHours.enabled) assumptions.push('未指定静默时段，默认不启用（可在编辑器开启 22:00–08:00）。');
  assumptions.push('数据源：默认 seed 演示种子（真实公开接口快照 + 明确标注的合成演示项；未接真实实时行情）。');
  if (hasEvent) assumptions.push('事件/日历/热榜条件依赖合成演示源（synthetic=true），届时界面会逐条标注“合成演示”。');
  if (tfSet.has('1m')) assumptions.push('1 分钟条件使用种子 2026-12-22 真实分钟 K 线回放（240 条/股，非实时）。');
  if (tfSet.has('1d')) assumptions.push('日线指标使用 140 日经前复权日 K 计算（截至 2026-12-22 收盘）。');
  if (tfSet.has('30s')) assumptions.push('30 秒窗口使用种子 tick_replay_demo 模拟逐笔重放（明确标注，不代表真实 30s 行情）。');

  const rule = {
    id: 'draft',
    name: autoRuleName(defaultTarget, items),
    description: rawInput,
    logic: topLogic,
    conditions: items,
    cooldownMinutes,
    dedupeWindowMinutes: options.dedupeWindowMinutes ?? (hasEvent ? 2880 : hasIntraday ? 120 : 1440),
    recoveryK,
    quietHours,
    dataSource: options.dataSource || 'seed',
  };

  // 我理解了什么
  const understood = [];
  if (defaultTarget) understood.push(`监控标的：${targetLabel(defaultTarget)}${defaultTarget.kind === 'stock' ? ` · ${boardOf(defaultTarget.code, defaultTarget.name).label}（涨跌停幅度 ${boardOf(defaultTarget.code, defaultTarget.name).limitPct}%，以交易所现行规则为准）` : ''}`);
  items.forEach((c, i) => {
    if (c.type === 'group') understood.push(`条件组（${c.logic === 'OR' ? '任一满足 OR' : '全部满足 AND'}）：${c.conditions.map(describeCondition).join(c.logic === 'OR' ? ' 或 ' : ' 且 ')}`);
    else understood.push(`条件 ${i + 1}：${describeCondition(c)}（周期 ${c.timeframe}，数据源 ${c.timeframe === '30s' ? 'tick_replay_demo 模拟' : c.timeframe === '1m' ? '1分钟K线回放' : c.timeframe === 'event' ? '合成演示事件/日历/热榜' : '日K/收盘快照'}）`);
  });
  understood.push(`组合逻辑：${items.length <= 1 ? '单条件' : topLogic === 'OR' ? 'OR（任一条件满足）' : 'AND（全部条件同时满足）'}`);
  understood.push(`冷却：${cooldownMinutes} 分钟；去重窗口：${rule.dedupeWindowMinutes} 分钟；恢复确认：连续 ${recoveryK} 次调度；静默时段：${quietHours.enabled ? `${quietHours.start}–${quietHours.end}` : '未启用'}`);
  understood.push(`数据源：${rule.dataSource === 'fuyao' ? '扶摇（未配置 Key 时自动回退公开种子）' : '种子回放（公开接口快照 + 标注合成演示项）'}`);
  understood.push(`合规检查：通过（仅监控提醒与事实解释，不含荐股/下单/收益承诺/涨跌预测）`);

  // 不能确定的地方
  const dedupBy = (arr, key) => { const seen = new Set(); return arr.filter((x) => { const k = x[key]; if (seen.has(k)) return false; seen.add(k); return true; }); };
  uncertainties.splice(0, uncertainties.length, ...dedupBy(uncertainties, 'message'));
  clarifications.splice(0, clarifications.length, ...dedupBy(clarifications, 'question'));
  const cannotDetermine = uncertainties.map((u) => u.message);
  if (!defaultTarget) cannotDetermine.push('标的缺失：无法确认要在哪只标的/指数上评估条件。');
  if (uniqueTargets.length > 1) cannotDetermine.push('多标的场景：当前一条规则的多条件可分别指向不同标的，但未逐句明确归属。');

  const needsClarification = clarifications.length > 0 || uncertainties.length > 0;
  const confidence = Math.max(0.15, Math.min(0.98, 0.96 - 0.22 * clarifications.length - 0.03 * assumptions.length));
  const draftValidation = validateRule(rule, seed);
  return {
    kind: 'draft', rawInput, rule, understood, basis, assumptions,
    uncertainties, clarifications, cannotDetermine,
    confidence: Math.round(confidence * 100) / 100,
    needsClarification, draftValidation,
  };
}

export function refreshRuleLabels(rule) {
  if (!rule) return rule;
  const walk = (arr) => {
    for (const c of arr || []) {
      if (c.type === 'group') { walk(c.conditions); c.label = describeCondition(c); }
      else c.label = describeCondition(c);
    }
  };
  walk(rule.conditions);
  return rule;
}

function autoRuleName(target, items) {
  const t = target ? target.name : '未指定标的';
  const first = items[0];
  if (!first) return `${t} · 待补充条件`;
  let tail = first.label || describeCondition(first);
  if (target) {
    const prefix = targetLabel(target);
    if (tail.startsWith(prefix)) tail = tail.slice(prefix.length).trim();
    else if (tail.startsWith(t)) tail = tail.slice(t.length).trim();
  }
  if (items.length > 1) tail += ` 等${items.length}条`;
  return `${t} · ${tail || '条件'}`.slice(0, 48);
}

/* =========================================================================
 * 5. 校验与版本 diff
 * ========================================================================= */

const VALID_TIMEFRAMES = ['30s', '1m', '1d', 'event'];

function validateTarget(target, path, seed, errors) {
  if (!target || !target.kind) { errors.push({ code: 'MISSING_TARGET', field: `${path}.target`, message: '缺少监控标的，请选择股票/指数/市场。' }); return; }
  if (!['stock', 'index', 'market'].includes(target.kind)) { errors.push({ code: 'INVALID_TARGET_KIND', field: `${path}.target.kind`, message: `非法标的类型：${target.kind}` }); return; }
  if (target.kind === 'stock') {
    if (!target.code) { errors.push({ code: 'MISSING_TARGET', field: `${path}.target.code`, message: '股票标的缺少代码。' }); return; }
    if (seed && !seed.stocks[target.code]) {
      errors.push({ code: 'UNKNOWN_TARGET', field: `${path}.target.code`, message: `未知标的代码 ${target.code}：不在种子观察池（12 只）中。` });
    }
  } else if (target.kind === 'index') {
    const ok = target.name && Object.prototype.hasOwnProperty.call(seed.indices, target.name);
    if (!ok) errors.push({ code: 'UNKNOWN_TARGET', field: `${path}.target.name`, message: `未知指数 ${target.name || target.code || ''}：不在种子指数列表（12 个）中。` });
  }
}

function validateCondition(cond, path, seed, errors, warnings, depth = 0) {
  if (!cond || typeof cond !== 'object') { errors.push({ code: 'INVALID_CONDITION', field: path, message: '条件对象为空或格式非法。' }); return; }
  if (cond.type === 'group') {
    if (depth >= 1) errors.push({ code: 'GROUP_NESTING_TOO_DEEP', field: path, message: '条件组最多嵌套一层：组内只能放普通条件，不能再嵌套条件组。' });
    if (!['AND', 'OR'].includes(cond.logic)) errors.push({ code: 'INVALID_LOGIC', field: `${path}.logic`, message: `非法逻辑：${cond.logic}，只能是 AND 或 OR。` });
    if (!Array.isArray(cond.conditions) || cond.conditions.length === 0) errors.push({ code: 'EMPTY_GROUP', field: `${path}.conditions`, message: '条件组不能为空。' });
    else cond.conditions.forEach((c, i) => validateCondition(c, `${path}.conditions[${i}]`, seed, errors, warnings, depth + 1));
    return;
  }
  const schema = CONDITION_TYPES[cond.type];
  if (!schema) { errors.push({ code: 'UNKNOWN_TYPE', field: `${path}.type`, message: `未知条件类型：${cond.type}` }); return; }
  validateTarget(cond.target, path, seed, errors);
  const tf = cond.timeframe;
  if (!VALID_TIMEFRAMES.includes(tf)) errors.push({ code: 'INVALID_TIMEFRAME', field: `${path}.timeframe`, message: `非法周期：${tf}（支持 30s / 1m / 1d / event）。` });
  else if (!schema.timeframes.includes(tf)) errors.push({ code: 'TIME_CONTRADICTION', field: `${path}.timeframe`, message: `周期与条件类型不匹配：「${schema.label}」只支持 ${schema.timeframes.join(' / ')}，当前为 ${tf}。` });

  if (schema.numeric) {
    const th = cond.threshold;
    if (th === '' || th == null || (typeof th === 'string' && th.trim() === '') || !Number.isFinite(Number(th))) {
      errors.push({ code: 'EMPTY_THRESHOLD', field: `${path}.threshold`, message: '阈值不能为空，请填写数字。' });
    } else {
      const n = Number(th);
      const [lo, hi] = schema.range || [-1e9, 1e9];
      if (n < lo || n > hi) errors.push({ code: 'THRESHOLD_OUT_OF_RANGE', field: `${path}.threshold`, message: `阈值越界：${n}${schema.unit} 不在允许范围 [${lo}, ${hi}] 内。` });
    }
    if (!CMP_OPS.includes(cond.operator)) errors.push({ code: 'INVALID_OPERATOR', field: `${path}.operator`, message: `比较符非法：${cond.operator || '空'}（数字条件需使用 ≥ > ≤ <）。` });
  }
  // 参数级校验
  const p = cond.params || {};
  if (cond.type === 'fast_drop') {
    if (tf === '30s') {
      const ws = Number(p.windowSec);
      if (!Number.isInteger(ws) || ws < 1 || ws > 60) errors.push({ code: 'TIME_CONTRADICTION', field: `${path}.params.windowSec`, message: '30 秒周期的窗口 windowSec 必须是 1–60 的整数，且不能超过 60 秒。' });
    } else if (tf === '1m') {
      const wm = Number(p.windowMin);
      if (!Number.isInteger(wm) || wm < 1 || wm > 60) errors.push({ code: 'THRESHOLD_OUT_OF_RANGE', field: `${path}.params.windowMin`, message: '分钟急跌窗口 windowMin 必须是 1–60 的整数。' });
    }
  }
  if (cond.type === 'kdj_level' && !['k', 'd', 'j'].includes(p.line || 'k')) errors.push({ code: 'INVALID_PARAM', field: `${path}.params.line`, message: 'KDJ 线只能是 k/d/j。' });
  if (cond.type === 'kdj_cross' && !['golden', 'dead'].includes(p.direction || 'dead')) errors.push({ code: 'INVALID_PARAM', field: `${path}.params.direction`, message: 'KDJ 交叉方向只能是 golden/dead。' });
  if (cond.type === 'macd_level' && !['dif', 'dea', 'hist'].includes(p.line || 'hist')) errors.push({ code: 'INVALID_PARAM', field: `${path}.params.line`, message: 'MACD 线只能是 dif/dea/hist。' });
  if (cond.type === 'macd_cross' && !['golden', 'dead'].includes(p.direction || 'dead')) errors.push({ code: 'INVALID_PARAM', field: `${path}.params.direction`, message: 'MACD 交叉方向只能是 golden/dead。' });
  if (cond.type === 'macd_hist_flip' && !['positive', 'negative'].includes(p.to || 'positive')) errors.push({ code: 'INVALID_PARAM', field: `${path}.params.to`, message: 'MACD 翻向只能是 positive/negative。' });
  if (cond.type === 'macd_hist_streak' && !['negative', 'positive'].includes(p.sign || 'negative')) errors.push({ code: 'INVALID_PARAM', field: `${path}.params.sign`, message: 'MACD 柱体符号只能是 negative/positive。' });
  if (cond.type === 'ma_position') {
    if (![5, 10, 20, 60].includes(Number(p.period))) errors.push({ code: 'INVALID_PARAM', field: `${path}.params.period`, message: '均线周期只能是 5/10/20/60。' });
    if (!['above', 'below'].includes(p.side || 'above')) errors.push({ code: 'INVALID_PARAM', field: `${path}.params.side`, message: '均线位置方向只能是 above/below。' });
  }
  if (cond.type === 'ma_alignment' && !['bull', 'bear'].includes(p.direction || 'bull')) errors.push({ code: 'INVALID_PARAM', field: `${path}.params.direction`, message: '均线排列只能是 bull/bear。' });
  if (cond.type === 'ma_cross') {
    const f = Number(p.fast), s = Number(p.slow);
    if (![5, 10, 20, 60].includes(f) || ![5, 10, 20, 60].includes(s)) errors.push({ code: 'INVALID_PARAM', field: `${path}.params`, message: '均线交叉周期只能是 5/10/20/60。' });
    else if (f >= s) errors.push({ code: 'CONTRADICTORY_TIME', field: `${path}.params`, message: `均线交叉矛盾：快线 MA${f} 必须小于慢线 MA${s}。` });
  }
  if (cond.type === 'breakout_high' || cond.type === 'breakdown_low') {
    const d = Number(p.days);
    if (!Number.isInteger(d) || d < 1 || d > 250) errors.push({ code: 'THRESHOLD_OUT_OF_RANGE', field: `${path}.params.days`, message: 'N 日必须是 1–250 的整数。' });
  }
  if (cond.type === 'drawdown_high') {
    const d = Number(p.days ?? 20);
    if (!Number.isInteger(d) || d < 1 || d > 250) errors.push({ code: 'THRESHOLD_OUT_OF_RANGE', field: `${path}.params.days`, message: '回撤窗口 N 日必须是 1–250 的整数。' });
  }
  if (cond.type === 'volume_median_ratio') {
    const d = Number(p.baselineDays ?? 20);
    if (!Number.isInteger(d) || d < 1 || d > 120) errors.push({ code: 'THRESHOLD_OUT_OF_RANGE', field: `${path}.params.baselineDays`, message: '中位量基线交易日数必须是 1–120 的整数。' });
  }
  if (cond.type === 'event_announcement') {
    const w = Number(p.withinMin ?? 1440);
    if (!Number.isFinite(w) || w < 1 || w > 43200) errors.push({ code: 'THRESHOLD_OUT_OF_RANGE', field: `${path}.params.withinMin`, message: '回看窗口必须是 1–43200 分钟。' });
  }
  if (cond.type === 'event_calendar') {
    const w = Number(p.withinDays ?? 3);
    if (!Number.isFinite(w) || w < 0 || w > 365) errors.push({ code: 'THRESHOLD_OUT_OF_RANGE', field: `${path}.params.withinDays`, message: '未来天数必须是 0–365。' });
  }
  if (cond.type === 'hot_rank') {
    const r = Number(p.rank ?? 3);
    if (!Number.isInteger(r) || r < 1 || r > 500) errors.push({ code: 'THRESHOLD_OUT_OF_RANGE', field: `${path}.params.rank`, message: '热榜前 N 名必须是 1–500 的整数。' });
  }
  if (cond.type === 'market_breadth') {
    if (['down_ratio', 'up_ratio', 'flat_ratio'].includes(p.field) && Number.isFinite(Number(cond.threshold))) {
      const n = Number(cond.threshold);
      if (n < 0 || n > 100) errors.push({ code: 'THRESHOLD_OUT_OF_RANGE', field: `${path}.threshold`, message: '占比阈值必须在 0–100 之间。' });
    }
  }
  if (cond.type === 'price_change_pct' && Number.isFinite(Number(cond.threshold))) {
    const op = cond.operator, n = Number(cond.threshold);
    if (op === '>=' && n < 0) warnings.push({ message: '日涨跌幅 ≥ 负数：几乎总是满足，建议检查是否想表达跌幅条件（用 ≤ -X）。', field: `${path}.threshold` });
    if (op === '<=' && n > 0) warnings.push({ message: '日涨跌幅 ≤ 正数：几乎总是满足，建议检查阈值符号。', field: `${path}.threshold` });
  }
}

function flattenForValidation(conditions) {
  const leaves = [];
  const walk = (c) => { if (c.type === 'group') (c.conditions || []).forEach(walk); else leaves.push(c); };
  (conditions || []).forEach(walk);
  return leaves;
}

function conditionCompareKey(c) {
  const t = c.target || {};
  const p = c.params || {};
  const sub = p.line || p.direction || p.side || p.sign || p.to || p.mode || p.field || '';
  return `${t.kind}:${t.code || t.name}|${c.type}|${sub}|${c.timeframe}`;
}

export function validateRule(rule, seed) {
  const errors = [];
  const warnings = [];
  if (!rule || typeof rule !== 'object') return { valid: false, errors: [{ code: 'INVALID_RULE', field: '', message: '规则对象为空。' }], warnings };
  if (!rule.name || !String(rule.name).trim()) warnings.push({ message: '规则名称建议填写，便于在任务列表中识别。', field: 'name' });
  if (!['AND', 'OR'].includes(rule.logic)) errors.push({ code: 'INVALID_LOGIC', field: 'logic', message: `非法逻辑：${rule.logic || '空'}，顶层逻辑只能是 AND 或 OR。` });
  if (!Array.isArray(rule.conditions) || rule.conditions.length === 0) {
    errors.push({ code: 'NO_CONDITIONS', field: 'conditions', message: '至少需要 1 条条件。' });
  } else {
    rule.conditions.forEach((c, i) => validateCondition(c, `conditions[${i}]`, seed, errors, warnings, 0));
  }
  if (!Number.isFinite(Number(rule.cooldownMinutes)) || Number(rule.cooldownMinutes) < 0 || Number(rule.cooldownMinutes) > 1440) {
    errors.push({ code: 'THRESHOLD_OUT_OF_RANGE', field: 'cooldownMinutes', message: '冷却时间必须是 0–1440 分钟的数值。' });
  }
  if (!Number.isFinite(Number(rule.dedupeWindowMinutes)) || Number(rule.dedupeWindowMinutes) < 0 || Number(rule.dedupeWindowMinutes) > 10080) {
    errors.push({ code: 'THRESHOLD_OUT_OF_RANGE', field: 'dedupeWindowMinutes', message: '去重窗口必须是 0–10080 分钟（7 天）。' });
  }
  if (!Number.isInteger(Number(rule.recoveryK)) || Number(rule.recoveryK) < 1 || Number(rule.recoveryK) > 20) {
    errors.push({ code: 'THRESHOLD_OUT_OF_RANGE', field: 'recoveryK', message: '恢复确认次数 K 必须是 1–20 的整数。' });
  }
  if (rule.forCount != null && rule.forCount !== '' && (!Number.isInteger(Number(rule.forCount)) || Number(rule.forCount) < 1 || Number(rule.forCount) > 10)) {
    errors.push({ code: 'THRESHOLD_OUT_OF_RANGE', field: 'forCount', message: '防抖确认次数 forCount 必须是 1–10 的整数（默认 1，推荐 2–3）。' });
  }
  if (rule.maxTriggersPerDay != null && rule.maxTriggersPerDay !== '' && (!Number.isInteger(Number(rule.maxTriggersPerDay)) || Number(rule.maxTriggersPerDay) < 0 || Number(rule.maxTriggersPerDay) > 50)) {
    errors.push({ code: 'THRESHOLD_OUT_OF_RANGE', field: 'maxTriggersPerDay', message: '每日触发上限 maxTriggersPerDay 必须是 0–50 的整数（0 表示不限制）。' });
  }
  if (rule.expiresAt) {
    const m = String(rule.expiresAt).trim().match(EXPIRES_AT_RE);
    const okDate = !!m && validCalendarParts(Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4] ?? 23), Number(m[5] ?? 59));
    if (!okDate) errors.push({ code: 'INVALID_TIME', field: 'expiresAt', message: '过期时间格式需为 YYYY-MM-DD 或 YYYY-MM-DD HH:mm（UTC+8），留空表示不过期。' });
  }
  if (rule.repeatPolicy && !REPEAT_POLICIES.includes(rule.repeatPolicy)) {
    errors.push({ code: 'INVALID_PARAM', field: 'repeatPolicy', message: `未知重复策略：${rule.repeatPolicy}（支持 every / once_per_day / once）。` });
  }
  if (rule.sessionOnly && !SESSION_MODES.includes(rule.sessionOnly)) {
    errors.push({ code: 'INVALID_PARAM', field: 'sessionOnly', message: `未知时段控制：${rule.sessionOnly}（支持 any / trading_hours / trading_day）。` });
  }
  if (rule.notifyChannel && !NOTIFY_CHANNELS.includes(rule.notifyChannel)) {
    errors.push({ code: 'INVALID_PARAM', field: 'notifyChannel', message: `未知通知渠道：${rule.notifyChannel}（支持 inbox / feishu / email）。` });
  }
  if (rule.quietHours && rule.quietHours.enabled) {
    const re = /^([01]\d|2[0-3]):[0-5]\d$/;
    if (!re.test(rule.quietHours.start || '') || !re.test(rule.quietHours.end || '')) {
      errors.push({ code: 'INVALID_TIME', field: 'quietHours', message: '静默时段格式需为 HH:MM（00:00–23:59）。' });
    } else if (rule.quietHours.start === rule.quietHours.end) {
      errors.push({ code: 'TIME_CONTRADICTION', field: 'quietHours', message: '时间矛盾：静默时段起止时间不能相同。' });
    }
  }
  if (rule.dataSource && !['seed', 'fuyao'].includes(rule.dataSource)) {
    errors.push({ code: 'INVALID_DATASOURCE', field: 'dataSource', message: `未知数据源：${rule.dataSource}（支持 seed / fuyao）。` });
  }
  if (rule.dataSource === 'fuyao') warnings.push({ message: '扶摇需配置 FUYAO_API_KEY；未配置时将明确回退到公开接口种子，不伪造。', field: 'dataSource' });

  // 同一 AND 组内矛盾检测
  const checkContradiction = (conditions, logic) => {
    if (logic !== 'AND' || !conditions) return;
    const numeric = {};
    for (const c of conditions) {
      if (c.type === 'group') { checkContradiction(c.conditions, c.logic); continue; }
      if (!c || c.type === 'group') continue;
      const key = conditionCompareKey(c);
      if (c.type === 'price_above' || c.type === 'price_below') {
        const t = c.target || {};
        const pkey = `price_range|${t.kind}:${t.code || t.name}|${c.timeframe}`;
        (numeric[pkey] = numeric[pkey] || []).push(c);
      } else if (CONDITION_TYPES[c.type]?.numeric) {
        (numeric[key] = numeric[key] || []).push(c);
      }
    }
    for (const [key, arr] of Object.entries(numeric)) {
      if (key.startsWith('price_range|')) {
        const aboves = arr.filter((c) => c.type === 'price_above');
        const belows = arr.filter((c) => c.type === 'price_below');
        for (const a of aboves) for (const b of belows) {
          if (Number(a.threshold) > Number(b.threshold)) {
            errors.push({ code: 'CONTRADICTORY_CONDITIONS', field: 'conditions', message: `条件矛盾：同时要求价格 ≥ ${a.threshold} 元 且 ≤ ${b.threshold} 元。` });
          }
        }
        continue;
      }
      const lowers = arr.filter((c) => ['<=', '<'].includes(c.operator));
      const uppers = arr.filter((c) => ['>=', '>'].includes(c.operator));
      for (const l of lowers) for (const u of uppers) {
        const lo = Number(l.threshold), hi = Number(u.threshold);
        if (Number.isFinite(lo) && Number.isFinite(hi) && hi > lo) {
          errors.push({ code: 'CONTRADICTORY_CONDITIONS', field: 'conditions', message: `条件矛盾：「${describeCondition(u)}」与「${describeCondition(l)}」不可能同时满足。` });
        }
      }
    }
  };
  if (Array.isArray(rule.conditions)) checkContradiction(rule.conditions, rule.logic);

  // target unknown check when seed provided
  if (seed) {
    const leaves = flattenForValidation(rule.conditions || []);
    for (const c of leaves) {
      if (c.target && c.target.kind === 'stock' && c.target.code && !seed.stocks[c.target.code]) {
        if (!errors.some((e) => e.code === 'UNKNOWN_TARGET')) errors.push({ code: 'UNKNOWN_TARGET', field: 'conditions[].target', message: `未知标的代码 ${c.target.code}：不在种子观察池（12 只）中。` });
      }
    }
  }
  return { valid: errors.length === 0, errors, warnings };
}

function paramKeyString(p) {
  return Object.keys(p || {}).sort().map((k) => `${k}=${p[k]}`).join(',');
}

export function diffRules(oldRule, newRule) {
  const changes = [];
  if (!oldRule || !newRule) return changes;
  const add = (kind, path, label, oldValue, newValue, text) => changes.push({ kind, path, label, oldValue, newValue, text });
  const scalarFields = [
    ['name', '规则名称'], ['logic', '顶层逻辑'], ['cooldownMinutes', '冷却(分钟)'], ['dedupeWindowMinutes', '去重窗口(分钟)'],
    ['recoveryK', '恢复确认次数K'], ['dataSource', '数据源'],
    ['forCount', '防抖确认次数'], ['maxTriggersPerDay', '每日触发上限'], ['expiresAt', '过期时间'],
    ['repeatPolicy', '重复策略'], ['sessionOnly', '时段控制'], ['notifyChannel', '通知渠道'],
  ];
  for (const [k, label] of scalarFields) {
    if (JSON.stringify(oldRule[k]) !== JSON.stringify(newRule[k])) {
      add('changed', k, label, oldRule[k], newRule[k], `${label}：${formatVal(oldRule[k])} → ${formatVal(newRule[k])}`);
    }
  }
  const oldQ = oldRule.quietHours || {}, newQ = newRule.quietHours || {};
  if (JSON.stringify(oldQ) !== JSON.stringify(newQ)) {
    add('changed', 'quietHours', '静默时段', oldQ, newQ, `静默时段：${oldQ.enabled ? `${oldQ.start}–${oldQ.end}` : '未启用'} → ${newQ.enabled ? `${newQ.start}–${newQ.end}` : '未启用'}`);
  }
  // 条件按 id 匹配；无 id 则按索引
  const flatten = (conditions, out = [], parent = null) => {
    (conditions || []).forEach((c, i) => {
      if (c.type === 'group') {
        flatten(c.conditions, out, c.id || `group@${i}`);
        return;
      }
      out.push({ ...c, _key: c.id || `${parent || 'c'}@${i}`, _index: i });
    });
    return out;
  };
  const oldLeaves = flatten(oldRule.conditions);
  const newLeaves = flatten(newRule.conditions);
  const oldMap = new Map(oldLeaves.map((c) => [c._key, c]));
  const newMap = new Map(newLeaves.map((c) => [c._key, c]));
  const oldIdxMap = new Map(oldLeaves.map((c, i) => [c._key, i]));
  const newIdxMap = new Map(newLeaves.map((c, i) => [c._key, i]));
  for (const [key, oc] of oldMap) {
    if (!newMap.has(key)) add('removed', `conditions[${oldIdxMap.get(key)}]`, '条件', describeCondition(oc), null, `删除条件：${describeCondition(oc)}`);
  }
  for (const [key, nc] of newMap) {
    if (!oldMap.has(key)) {
      add('added', `conditions[${newIdxMap.get(key)}]`, '条件', null, describeCondition(nc), `新增条件：${describeCondition(nc)}`);
      continue;
    }
    const oc = oldMap.get(key);
    const idx = newIdxMap.get(key);
    for (const f of ['type', 'threshold', 'operator', 'timeframe']) {
      if (JSON.stringify(oc[f]) !== JSON.stringify(nc[f])) {
        add('changed', `conditions[${idx}].${f}`, `条件 ${idx + 1} ${f}`, oc[f], nc[f], `条件 ${idx + 1} ${f}：${formatVal(oc[f])} → ${formatVal(nc[f])}`);
      }
    }
    if (JSON.stringify(oc.target) !== JSON.stringify(nc.target)) {
      add('changed', `conditions[${idx}].target`, `条件 ${idx + 1} 标的`, oc.target, nc.target, `条件 ${idx + 1} 标的：${targetLabel(oc.target)} → ${targetLabel(nc.target)}`);
    }
    if (paramKeyString(oc.params) !== paramKeyString(nc.params)) {
      add('changed', `conditions[${idx}].params`, `条件 ${idx + 1} 参数`, oc.params, nc.params, `条件 ${idx + 1} 参数：${paramKeyString(oc.params) || '无'} → ${paramKeyString(nc.params) || '无'}`);
    }
  }
  if (changes.length === 0) add('none', '', '', null, null, '规则内容无变化');
  return changes;
}

function formatVal(v) {
  if (v == null) return '空';
  if (typeof v === 'object') return JSON.stringify(v);
  if (v === true) return '是';
  if (v === false) return '否';
  return String(v);
}

/* =========================================================================
 * 6. 时间轴（数据回放/演示调度时点）
 * ========================================================================= */

export function buildTimeline(seed) {
  const slots = [];
  const date = seed.meta.as_of;
  const tick = seed.tick_replay_demo;
  if (tick && tick.ticks) {
    tick.ticks.forEach((t, i) => {
      const ts = cnTime(`${date} ${t.time}`);
      slots.push({
        id: `tick-${i}`, kind: 'tick', ts, label: `${date} ${t.time} · 30秒逐笔重放（模拟）`, shortLabel: t.time,
        tickIndex: i, sourceKind: '30秒逐笔重放（模拟数据）', synthetic: true, events: [],
      });
    });
  }
  const firstStock = seed.stocks[Object.keys(seed.stocks)[0]];
  const minuteTimes = firstStock.minute_bars.map((b) => b.time);
  const events = (seed.event_demo || []).map((e) => ({ ...e, ts: cnTime(e.time) }));
  const eventTimes = new Set(events.map((e) => fmtTime(e.ts)));
  for (let i = 1; i < minuteTimes.length; i++) {
    const t = minuteTimes[i];
    const ts = cnTime(t);
    const evs = events.filter((e) => fmtTime(e.ts) === t);
    slots.push({
      id: `min-${i}`, kind: evs.length ? 'event_minute' : 'minute', ts,
      label: `${t} · 1分钟K线回放${evs.length ? '（含合成演示事件）' : ''}`,
      shortLabel: t.slice(11), minuteIndex: i, minuteLabel: t, sourceKind: '1分钟K线回放（真实）',
      synthetic: false, events: evs,
    });
  }
  const closeTs = cnTime(`${date} 15:00:30`);
  slots.push({
    id: 'close', kind: 'close', ts: closeTs, label: `${date} 15:00 收盘后 · 日K/收盘快照评估`,
    shortLabel: '15:00 收盘', minuteIndex: minuteTimes.length - 1, minuteLabel: minuteTimes[minuteTimes.length - 1],
    sourceKind: '日K/收盘快照（真实）', synthetic: false, events: [],
  });
  const usedTimes = new Set(slots.map((s) => fmtTime(s.ts).slice(0, 16)));
  for (const e of events) {
    const ft = fmtTime(e.ts);
    if (eventTimes.has(ft) && minuteTimes.includes(ft)) continue;
    if (usedTimes.has(ft)) continue;
    slots.push({
      id: `ev-${e.id}`, kind: 'event', ts: e.ts, label: `${e.time} · 事件到达（${e.synthetic ? '合成演示' : '事件'}：${e.id}）`,
      shortLabel: e.time.slice(11), sourceKind: e.synthetic ? '合成演示事件' : '事件', synthetic: !!e.synthetic, events: [e],
    });
  }
  slots.sort((a, b) => a.ts - b.ts);
  slots.forEach((s, i) => { s.index = i; });
  return slots;
}

export function slotKindLabel(slot) {
  if (!slot) return '未开始';
  if (slot.kind === 'tick') return '30秒逐笔重放（模拟数据）';
  if (slot.kind === 'minute') return '1分钟K线回放';
  if (slot.kind === 'event_minute') return '1分钟K线 + 合成事件';
  if (slot.kind === 'close') return '收盘后日线评估';
  if (slot.kind === 'event') return slot.synthetic ? '合成演示事件到达' : '事件到达';
  return slot.kind;
}

/** 关键回放时点（给 UI 快捷跳转用，全部对应时间轴索引） */
export function keyMoments(seed, timeline) {
  const find = (pred) => timeline.find((s) => pred(s));
  const out = [];
  const add = (label, slot) => { if (slot) out.push({ label, index: slot.index }); };
  add('09:31:15 30秒急跌≥2%', find((s) => s.kind === 'tick' && s.shortLabel === '09:31:15'));
  add('09:32 1分钟急跌', find((s) => s.minuteLabel === `${seed.meta.as_of} 09:32`));
  add('09:36 5分钟急跌', find((s) => s.minuteLabel === `${seed.meta.as_of} 09:36`));
  add('14:30 热榜事件', find((s) => s.minuteLabel === `${seed.meta.as_of} 14:30`));
  add('15:00 收盘评估', find((s) => s.kind === 'close'));
  add('12-23 16:00 公告事件', find((s) => s.kind === 'event' && s.events?.[0]?.id === 'EV-DEMO-1'));
  add('12-24 09:30 解禁日历', find((s) => s.kind === 'event' && s.events?.[0]?.id === 'EV-DEMO-2'));
  return out;
}

/* =========================================================================
 * 7. 数据上下文（含故障注入、as-of、资源质量）
 * ========================================================================= */

export function defaultFaults() {
  return {
    stale: false,
    staleLagMin: 120,
    conflict: false,
    conflictDeviationPct: 6,
    conflictTarget: 'all',
    conflictThresholdPct: 1,
    apiFailure: 'none', // none | partial | full
    missingField: '', // '' | 'turnoverratio' | 'amount' | 'volume'
  };
}

export function defaultSettings() {
  return { freshnessMin: 30, conflictThresholdPct: 1, dataSourceMode: 'seed' };
}

export function buildHotFeed(seed, extraHotFeed) {
  const out = [];
  for (const e of seed.event_demo || []) {
    if (e.type === 'hot') {
      const m = String(e.title || '').match(/前\s*(\d+)/);
      const rank = m ? parseInt(m[1], 10) : 3;
      out.push({
        id: e.id, ts: cnTime(e.time), time: e.time, stock: e.stocks?.[0], rank, prevRank: rank + 5,
        synthetic: e.synthetic !== false, title: e.title,
        note: 'prevRank 为合成演示附加值（源自 event_demo 合成事件，不代表真实热榜历史）',
      });
    }
  }
  if (Array.isArray(extraHotFeed)) for (const x of extraHotFeed) out.push({ ...x, ts: x.ts ?? cnTime(x.time) });
  return out.sort((a, b) => a.ts - b.ts);
}

export function buildEvents(seed, extraEvents) {
  const out = (seed.event_demo || []).map((e) => ({ ...e, ts: cnTime(e.time), synthetic: e.synthetic !== false }));
  if (Array.isArray(extraEvents)) for (const x of extraEvents) out.push({ ...x, ts: x.ts ?? cnTime(x.time) });
  return out.sort((a, b) => a.ts - b.ts);
}

export function eventCategory(e) {
  const t = String(e.title || '');
  if (/业绩预告/.test(t)) return 'earnings';
  if (/减持/.test(t)) return 'reduce';
  if (/重组/.test(t)) return 'restructure';
  if (/解禁/.test(t)) return 'unlock';
  if (/分红|除权|除息/.test(t)) return 'dividend';
  if (/股东大会/.test(t)) return 'agm';
  if (/财报|披露/.test(t) && e.type === 'calendar') return 'earnings';
  return e.type === 'announcement' ? 'announcement' : e.type === 'calendar' ? 'calendar' : 'other';
}

/** 构造一次评估的数据上下文 */
export function createDataContext(seed, simTs, faultsIn, settingsIn, slot, extras = {}) {
  const faults = { ...defaultFaults(), ...(faultsIn || {}) };
  const settings = { ...defaultSettings(), ...(settingsIn || {}) };
  const freshnessMin = Number(settings.freshnessMin ?? 30);
  const conflictThresholdPct = Number(faults.conflictThresholdPct ?? settings.conflictThresholdPct ?? 1);
  const date = seed.meta.as_of;
  const marketAsOfTs = cnTime(`${date} 15:00`);
  const timeline = extras.timeline;
  const minuteTimes = {};
  for (const [code, st] of Object.entries(seed.stocks)) minuteTimes[code] = st.minute_bars.map((b) => cnTime(b.time));
  const tick = seed.tick_replay_demo;
  const tickTimes = tick ? tick.ticks.map((t) => ({ ts: cnTime(`${date} ${t.time}`), price: t.price, time: t.time })) : [];
  const tickEndTs = tickTimes.length ? tickTimes[tickTimes.length - 1].ts : null;
  const hotFeed = buildHotFeed(seed, extras.hotFeed);
  const events = buildEvents(seed, extras.events);
  const indicatorCache = {};

  const ctx = {
    seed, simTs, slot, faults, settings, extras, freshnessMin, conflictThresholdPct,
    marketAsOfTs, tickTimes, tickEndTs, hotFeed, events, timeline,
    tradeDate: fmtTime(simTs).slice(0, 10),
    nowLabel: fmtTime(simTs),
    getStock(code) { return seed.stocks[code] || null; },
    getIndex(target) { return resolveIndex(seed, target); },
    resourceAsOf(resource, code) {
      if (resource === 'tick') {
        if (slot && slot.kind === 'tick') return slot.ts;
        return tickEndTs;
      }
      if (resource === 'minute') {
        const code0 = code || Object.keys(seed.stocks)[0];
        const times = minuteTimes[code0] || [];
        let last = null;
        for (const t of times) { if (t <= simTs) last = t; else break; }
        return last;
      }
      if (resource === 'daily' || resource === 'snapshot' || resource === 'market') return marketAsOfTs;
      if (resource === 'event' || resource === 'hot') return simTs;
      return marketAsOfTs;
    },
    minuteIndexAt(code) {
      const times = minuteTimes[code] || [];
      let idx = 0;
      for (let i = 0; i < times.length; i++) { if (times[i] <= simTs) idx = i; else break; }
      return idx;
    },
    ticksUpTo(simTsLocal = simTs) { return tickTimes.filter((t) => t.ts <= simTsLocal); },
    latestPrice(target) {
      if (!target) return null;
      if (target.kind === 'stock') {
        const st = seed.stocks[target.code];
        if (!st) return null;
        if (slot && slot.kind === 'tick') {
          const up = tickTimes.filter((t) => t.ts <= simTs);
          if (up.length) return up[up.length - 1].price;
        }
        if (simTs <= marketAsOfTs) {
          const times = minuteTimes[target.code] || [];
          let last = null;
          for (let i = 0; i < times.length; i++) { if (times[i] <= simTs) last = i; else break; }
          if (last != null) return st.minute_bars[last].close;
        }
        return st.snapshot.price;
      }
      if (target.kind === 'index') {
        const idx = resolveIndex(seed, target);
        return idx ? idx.last : null;
      }
      return null;
    },
    indicators(code) {
      if (indicatorCache[code]) return indicatorCache[code];
      const st = seed.stocks[code];
      if (!st) return null;
      const ind = computeIndicators(st.daily_bars);
      indicatorCache[code] = ind;
      return ind;
    },
    indexSeries(target) {
      const idx = resolveIndex(seed, target);
      if (!idx) return null;
      const hist = idx.history || [];
      return {
        idx,
        bars: hist.map((h) => ({ date: h.date, open: h.close, close: h.close, high: h.close, low: h.close, pct: h.pct, amount: h.amount, volume: null, turnover: null })),
        closes: hist.map((h) => h.close),
      };
    },
  };
  return ctx;
}

function resourceQuality(resource, ctx, target, raw) {
  const f = ctx.faults;
  // PIT（Point-in-Time）口径：盘中/事件时点早于日线快照 as-of 时，日线/收盘快照是未来数据，不可使用
  if (['daily', 'snapshot', 'market'].includes(resource) && ctx.simTs < ctx.marketAsOfTs) {
    return {
      status: 'insufficient', pitFuture: true, asOf: fmtTime(ctx.simTs),
      detail: `PIT 口径：评估时点 ${fmtTime(ctx.simTs)} 早于日线/收盘快照 as-of ${fmtTime(ctx.marketAsOfTs)}，未来数据不可用（不触发，避免未来函数）`,
    };
  }
  const isMarket = ['daily', 'minute', 'tick', 'snapshot', 'market'].includes(resource);
  if (isMarket && f.apiFailure === 'full') {
    return { status: 'api_failure', detail: '接口失败/超时（故障注入）：保留 last-known 快照值并降级，不触发', lastKnown: true };
  }
  if (isMarket && (f.apiFailure === 'partial' || f.apiFailure === 'partial_daily') && (resource === 'minute' || resource === 'tick')) {
    return { status: 'api_failure', detail: '分钟/逐笔接口部分失败（故障注入）：日线快照仍可用，保留 last-known 并降级', lastKnown: true };
  }
  if (isMarket) {
    if (f.stale) {
      const asOf = ctx.resourceAsOf(resource, target?.code);
      return { status: 'stale', detail: `数据过期（故障注入：缓存快照延迟约 ${f.staleLagMin ?? 120} 分钟，as-of ${fmtTime(asOf)}）`, lastKnown: true };
    }
    const asOf = ctx.resourceAsOf(resource, target?.code);
    if (asOf == null) return { status: 'insufficient', detail: '数据不足：当前时点无可用 as-of 数据' };
    const ageMin = (ctx.simTs - asOf) / 60000;
    if (ageMin > ctx.freshnessMin + 1e-6) {
      return { status: 'stale', detail: `数据过期：as-of ${fmtTime(asOf)}，距评估时点 ${Math.round(ageMin)} 分钟 > 新鲜度阈值 ${ctx.freshnessMin} 分钟（不触发）`, lastKnown: true };
    }
  }
  if (f.conflict && raw.priceBased && target && target.kind === 'stock' && (f.conflictTarget === 'all' || f.conflictTarget === target.code)) {
    const dev = Number(f.conflictDeviationPct ?? 6);
    if (dev > ctx.conflictThresholdPct) {
      const a = ctx.latestPrice(target);
      const b = a != null ? Math.round(a * (1 - dev / 100) * 100) / 100 : null;
      return {
        status: 'conflict',
        detail: `双源冲突：源A（公开接口快照）${a != null ? `¥${fmtNum(a)}` : '—'} vs 源B（模拟备用源，故障注入）${b != null ? `¥${fmtNum(b)}` : '—'}，偏差 ${fmtNum(dev)}% > 阈值 ${ctx.conflictThresholdPct}%，标记待确认/降级，不触发`,
        conflictText: a != null ? `源A ${fmtNum(a)} / 源B ${fmtNum(b)}（偏差 ${fmtNum(dev)}%）` : undefined,
      };
    }
  }
  return { status: 'ok' };
}

function pickRawForLeaf(raw, ctx) {
  return {
    actual: raw.actual ?? null,
    actualText: raw.actualText || '—',
    expectedText: raw.expectedText || '',
    detail: raw.detail || '',
    formula: raw.formula || '',
    resource: raw.resource || 'daily',
    sourceKey: raw.sourceKey || raw.resource || 'daily',
    sourceLabel: raw.sourceLabel || '',
    asOf: raw.asOf || '',
    windowKey: raw.windowKey || '',
    synthetic: !!raw.synthetic,
    priceBased: !!raw.priceBased,
    meta: raw.meta || {},
  };
}

function leafBase(cond, extra = {}) {
  const target = cond.target || {};
  const schema = CONDITION_TYPES[cond.type] || {};
  return {
    kind: 'condition',
    conditionId: cond.id,
    type: cond.type,
    label: describeCondition(cond),
    targetName: target.name || target.code || '未指定标的',
    targetCode: target.code || target.name || '',
    targetKind: target.kind || '',
    timeframe: cond.timeframe,
    operator: cond.operator,
    threshold: cond.threshold,
    params: cond.params || {},
    unit: schema.unit || '',
    ...extra,
  };
}

function insufficientLeaf(cond, message, raw = {}) {
  return {
    ...leafBase(cond),
    ...pickRawForLeaf(raw, null),
    actual: raw.actual ?? null,
    actualText: raw.actualText || '数据不足',
    expectedText: raw.expectedText || '',
    pass: null,
    status: 'insufficient',
    detail: message,
    isDegraded: true,
  };
}

function finalizeLeaf(cond, raw, ctx) {
  const base = leafBase(cond);
  const extra = pickRawForLeaf(raw, ctx);
  if (raw.requiredField && ctx.faults.missingField === raw.requiredField) {
    return {
      ...base, ...extra,
      pass: null, status: 'insufficient', isDegraded: true,
      actualText: raw.actualText ? `${raw.actualText}（last-known）` : '数据不足',
      detail: `部分字段缺失：${raw.requiredField} 不可用（故障注入）；${raw.detail || '条件无法确认，不触发'}`,
    };
  }
  const q = resourceQuality(raw.resource || 'daily', ctx, cond.target, raw);
  if (q.status !== 'ok') {
    if (q.pitFuture) {
      return {
        ...base, ...extra,
        actual: null, actualText: '未来数据不可用（PIT）', asOf: q.asOf || fmtTime(ctx.simTs),
        pass: null, status: 'insufficient', isDegraded: true, pitFuture: true,
        detail: q.detail,
      };
    }
    return {
      ...base, ...extra,
      pass: null, status: q.status, isDegraded: true,
      actualText: q.status === 'conflict' && q.conflictText ? q.conflictText : (raw.actualText ? `${raw.actualText}${q.lastKnown ? '（last-known）' : ''}` : 'last-known'),
      detail: `${q.detail}${raw.detail ? `；${raw.detail}` : ''}`,
    };
  }
  return { ...base, ...extra, pass: !!raw.pass, status: raw.pass ? 'pass' : 'fail', isDegraded: false, detail: raw.detail || '' };
}

function expectedNumeric(cond) {
  const schema = CONDITION_TYPES[cond.type] || {};
  return `${OP_SYMBOL[cond.operator] || cond.operator} ${fmtNum(cond.threshold)}${schema.unit || ''}`;
}

function passNumeric(actual, cond) {
  const t = Number(cond.threshold);
  switch (cond.operator) {
    case '>=': return actual >= t;
    case '>': return actual > t;
    case '<=': return actual <= t;
    case '<': return actual < t;
    case '==': return Math.abs(actual - t) < 1e-9;
    case '!=': return Math.abs(actual - t) >= 1e-9;
    default: return false;
  }
}

/* =========================================================================
 * 8. 条件求值
 * ========================================================================= */

function evalLeaf(cond, ctx, opts = {}) {
  const target = cond.target || {};
  const schema = CONDITION_TYPES[cond.type];
  if (!schema) return insufficientLeaf(cond, `未知条件类型：${cond.type}`);
  const tf = cond.timeframe || schema.timeframes[0];
  const baseExp = cond.operator ? expectedNumeric(cond) : '';
  const date = ctx.tradeDate;

  // 辅助：取日线 bars（股票或指数）
  const getDaily = () => {
    if (target.kind === 'stock') {
      const st = ctx.getStock(target.code);
      if (!st) return { error: `未知股票代码 ${target.code}` };
      const ind = ctx.indicators(target.code);
      return { bars: st.daily_bars, ind, snapshot: st.snapshot, isIndex: false };
    }
    if (target.kind === 'index') {
      const series = ctx.indexSeries(target);
      if (!series) return { error: `未知指数 ${target.name || target.code}` };
      const ind = computeIndicators(series.bars);
      return { bars: series.bars, ind, snapshot: { price: series.idx.last, changepercent: series.idx.pct }, isIndex: true };
    }
    return { error: '该条件需要具体股票或指数标的' };
  };

  switch (cond.type) {
    /* ---------- 日涨跌幅 ---------- */
    case 'price_change_pct': {
      const d = getDaily();
      if (d.error) return insufficientLeaf(cond, d.error, { expectedText: baseExp });
      const pct = d.isIndex ? d.bars[d.bars.length - 1]?.pct ?? d.snapshot.changepercent : d.snapshot.changepercent;
      if (pct == null) return insufficientLeaf(cond, '涨跌幅字段缺失', { expectedText: baseExp });
      return finalizeLeaf(cond, {
        actual: pct, actualText: `${pct >= 0 ? '+' : ''}${fmtNum(pct)}%`, expectedText: baseExp,
        pass: passNumeric(pct, cond),
        detail: `${targetLabel(target)} 收盘涨跌幅 ${pct >= 0 ? '+' : ''}${fmtNum(pct)}%（对比 ${baseExp}）`,
        formula: '(现价/前收−1)×100%', resource: 'daily', sourceKey: 'daily_bars/snapshot',
        sourceLabel: d.isIndex ? `seed.indices.${target.name}.pct` : `seed.stocks.${target.code}.snapshot.changepercent`,
        asOf: fmtTime(ctx.marketAsOfTs), windowKey: date, priceBased: true,
        meta: { rawValue: pct },
      }, ctx);
    }

    /* ---------- 价格突破 / 跌破 ---------- */
    case 'price_above':
    case 'price_below': {
      const isIntraday = tf === '1m' && !(ctx.slot && ctx.slot.kind === 'tick');
      let price, resource, asOf, windowKey, sourceLabel;
      if (target.kind === 'index') {
        const d = getDaily();
        if (d.error) return insufficientLeaf(cond, d.error, { expectedText: baseExp });
        price = d.snapshot.price; resource = 'daily'; asOf = fmtTime(ctx.marketAsOfTs); windowKey = date; sourceLabel = `seed.indices.${target.name}.last`;
      } else if (isIntraday && target.kind === 'stock') {
        const st = ctx.getStock(target.code);
        if (!st) return insufficientLeaf(cond, `未知股票代码 ${target.code}`);
        const mi = ctx.minuteIndexAt(target.code);
        price = st.minute_bars[mi]?.close; resource = 'minute';
        asOf = st.minute_bars[mi]?.time || ''; windowKey = st.minute_bars[mi]?.time || date;
        sourceLabel = `seed.stocks.${target.code}.minute_bars[${mi}].close`;
      } else {
        const d = getDaily();
        if (d.error) return insufficientLeaf(cond, d.error, { expectedText: baseExp });
        price = d.isIndex ? d.snapshot.price : d.snapshot.price;
        resource = 'daily'; asOf = fmtTime(ctx.marketAsOfTs); windowKey = date;
        sourceLabel = d.isIndex ? `seed.indices.${target.name}.last` : `seed.stocks.${target.code}.snapshot.price`;
      }
      if (price == null) return insufficientLeaf(cond, '价格字段缺失', { expectedText: baseExp });
      const pass = cond.type === 'price_above' ? price >= Number(cond.threshold) : price <= Number(cond.threshold);
      return finalizeLeaf(cond, {
        actual: price, actualText: `¥${fmtNum(price)}`, expectedText: baseExp, pass,
        detail: `${targetLabel(target)} 现价 ¥${fmtNum(price)}，条件 ${cond.type === 'price_above' ? '≥' : '≤'} ¥${fmtNum(cond.threshold)}`,
        formula: '最新价 vs 阈值', resource, sourceKey: resource, sourceLabel,
        asOf, windowKey, priceBased: true,
      }, ctx);
    }

    /* ---------- 短时急跌 ---------- */
    case 'fast_drop': {
      if (target.kind !== 'stock') return insufficientLeaf(cond, '短时急跌需要个股分钟K线/逐笔重放（指数种子不含分钟K线）', { expectedText: baseExp });
      if (tf === '30s') {
        const ticks = ctx.ticksUpTo();
        if (!ticks.length) return insufficientLeaf(cond, '30秒逐笔重放尚未开始或无数据（tick_replay_demo 仅覆盖 000158 09:31:00–09:31:33，模拟数据）', { expectedText: baseExp });
        if (target.code !== ctx.seed.tick_replay_demo?.stock?.code) {
          return insufficientLeaf(cond, `30秒逐笔模拟重放仅提供 ${ctx.seed.tick_replay_demo?.stock?.name || ''}（${ctx.seed.tick_replay_demo?.stock?.code || ''}），其他标的无 30s 数据，不硬算`, { expectedText: baseExp });
        }
        const ws = Number(cond.params?.windowSec ?? 30) * 1000;
        let actual = -Infinity, peak = null, winLabel = '';
        if (opts.aggregateSession) {
          for (const t of ticks) {
            const win = ticks.filter((x) => x.ts <= t.ts && x.ts >= t.ts - ws);
            const pk = Math.max(...win.map((x) => x.price));
            const drop = ((pk - t.price) / pk) * 100;
            if (drop > actual) { actual = drop; peak = pk; winLabel = `${win[0].time}–${t.time}`; }
          }
        } else {
          const cur = ticks[ticks.length - 1];
          const win = ticks.filter((x) => x.ts <= cur.ts && x.ts >= cur.ts - ws);
          peak = Math.max(...win.map((x) => x.price));
          actual = ((peak - cur.price) / peak) * 100;
          winLabel = `${fmtTime(win[0].ts).slice(11)}–${cur.time}`;
        }
        actual = r2(actual);
        const pass = passNumeric(actual, cond);
        return finalizeLeaf(cond, {
          actual, actualText: fmtDrop(actual), expectedText: `跌幅 ≥ ${fmtNum(cond.threshold)}%`, pass,
          detail: `${ctx.seed.tick_replay_demo.stock.name} 30秒窗口 ${winLabel} 自高点 ${fmtNum(peak)} 回落至现价，跌幅 ${fmtNum(actual)}%（模拟逐笔重放，非真实30s行情）`,
          formula: '(窗口最高价−现价)/窗口最高价×100%', resource: 'tick',
          sourceKey: 'tick_replay_demo', sourceLabel: 'seed.tick_replay_demo（模拟数据）',
          asOf: fmtTimeSec(ctx.simTs), windowKey: opts.aggregateSession ? `${date}:max30s:${cond.params?.windowSec || 30}` : fmtTimeSec(ctx.simTs),
          synthetic: true, priceBased: true,
          meta: { synthetic: true, peak },
        }, ctx);
      }
      // 1m fast drop
      const st = ctx.getStock(target.code);
      if (!st) return insufficientLeaf(cond, `未知股票代码 ${target.code}`);
      const wMin = Number(cond.params?.windowMin ?? 1);
      const mins = st.minute_bars;
      const curIdx = ctx.minuteIndexAt(target.code);
      let actual, detail, windowKey, asOfLabel;
      if (opts.aggregateSession) {
        let best = -Infinity, bestIdx = 0;
        for (let i = wMin; i < mins.length; i++) {
          const p = ((mins[i - wMin].close - mins[i].close) / mins[i - wMin].close) * 100;
          if (p > best) { best = p; bestIdx = i; }
        }
        if (!Number.isFinite(best)) return insufficientLeaf(cond, `分钟K线不足 ${wMin + 1} 根`, { expectedText: baseExp });
        actual = r2(best);
        const seedField = wMin === 1 ? `max_1m_drop_pct=${st.indicators.max_1m_drop_pct}` : `max_${wMin}m_drop_pct=${st.indicators[`max_${wMin}m_drop_pct`] ?? '未预置'}`;
        detail = `${st.name} 当日最大 ${wMin} 分钟跌幅 ${fmtNum(actual)}%（${mins[bestIdx].time.slice(11)}，${mins[bestIdx - wMin].close} → ${mins[bestIdx].close}，1分钟K线真实回放；种子 indicators.${seedField}）`;
        windowKey = `${date}:max1m:${wMin}`;
        asOfLabel = fmtTime(ctx.marketAsOfTs);
      } else {
        if (curIdx < wMin) return insufficientLeaf(cond, `分钟K线不足 ${wMin + 1} 根（当前 ${curIdx + 1} 根）`, { expectedText: baseExp });
        const prev = mins[curIdx - wMin].close;
        const cur = mins[curIdx].close;
        actual = r2(((prev - cur) / prev) * 100);
        detail = `${st.name} ${mins[curIdx].time.slice(11)} 的 ${wMin} 分钟跌幅 ${fmtNum(actual)}%（前收 ${fmtNum(prev)} → 现价 ${fmtNum(cur)}，1分钟K线真实回放）`;
        windowKey = mins[curIdx].time;
        asOfLabel = mins[curIdx].time;
      }
      const pass = passNumeric(actual, cond);
      return finalizeLeaf(cond, {
        actual, actualText: fmtDrop(actual), expectedText: `跌幅 ≥ ${fmtNum(cond.threshold)}%`, pass,
        detail, formula: wMin === 1 ? '(前收−现价)/前收×100%' : '(t−N分钟前收−现价)/N分钟前收×100%',
        resource: 'minute', sourceKey: 'minute_bars',
        sourceLabel: `seed.stocks.${target.code}.minute_bars（真实1分钟K线回放）`,
        asOf: asOfLabel, windowKey, priceBased: true,
      }, ctx);
    }

    /* ---------- 涨停 / 跌停 / 炸板 ---------- */
    case 'limit_up':
    case 'limit_down':
    case 'limit_break': {
      if (target.kind !== 'stock') return insufficientLeaf(cond, '涨跌停/炸板仅对个股有意义（指数不设涨跌停）', { expectedText: '' });
      const d = getDaily();
      if (d.error) return insufficientLeaf(cond, d.error);
      const st = ctx.getStock(target.code);
      const board = boardOf(target.code, target.name || st?.name);
      const limitPct = Number(cond.params?.limitPct ?? board.limitPct);
      const pct = st.snapshot.changepercent;
      if (cond.type === 'limit_break') {
        const bars = st.daily_bars;
        if (bars.length < 2) return insufficientLeaf(cond, '日K不足，无法计算涨停价');
        const prevClose = bars[bars.length - 2].close;
        const last = bars[bars.length - 1];
        const limitPrice = Math.round(prevClose * (1 + limitPct / 100) * 100) / 100;
        const touched = last.high >= limitPrice - 0.005;
        const sealed = last.close >= limitPrice - 0.005;
        const pass = touched && !sealed;
        return finalizeLeaf(cond, {
          actual: pass ? '触板未封' : touched ? '封住涨停' : '未触板', actualText: pass ? '炸板（触板未封）' : touched ? '封板' : '未触板',
          expectedText: '盘中触及涨停价且收盘未封住', pass,
          detail: `${st.name} 前收 ${prevClose}，涨停价（按${board.label} ${limitPct}%）≈ ${limitPrice}；当日最高 ${last.high}，收盘 ${last.close} → ${pass ? '触板未封（炸板代理口径）' : touched ? '封住涨停' : '未触及涨停'}（以交易所现行规则为准）`,
          formula: 'high ≥ 涨停价 且 close < 涨停价', resource: 'daily', sourceKey: 'daily_bars',
          sourceLabel: `seed.stocks.${target.code}.daily_bars 最近一根`, asOf: fmtTime(ctx.marketAsOfTs), windowKey: date, priceBased: true,
          meta: { limitPrice, limitPct, prevClose, high: last.high, close: last.close },
        }, ctx);
      }
      const isUp = cond.type === 'limit_up';
      const pass = isUp ? pct >= limitPct - 0.05 : pct <= -(limitPct - 0.05);
      return finalizeLeaf(cond, {
        actual: pct, actualText: `${pct >= 0 ? '+' : ''}${fmtNum(pct)}%（代理口径，${board.label} 涨跌停幅度 ${limitPct}%）`,
        expectedText: isUp ? `涨幅 ≥ ${limitPct}%` : `跌幅 ≤ -${limitPct}%`, pass,
        detail: `${st.name} 收盘涨跌幅 ${pct >= 0 ? '+' : ''}${fmtNum(pct)}%，板块 ${board.label} 涨跌停幅度 ${limitPct}%（以交易所现行规则为准）；种子无交易所官方涨跌停池，采用涨跌幅代理口径`,
        formula: 'changepercent vs 板块涨跌停幅度', resource: 'daily', sourceKey: 'snapshot',
        sourceLabel: `seed.stocks.${target.code}.snapshot.changepercent`, asOf: fmtTime(ctx.marketAsOfTs), windowKey: date, priceBased: true,
        meta: { limitPct, board: board.label },
      }, ctx);
    }

    /* ---------- 换手率 ---------- */
    case 'turnover_rate': {
      if (target.kind !== 'stock') return insufficientLeaf(cond, '换手率仅个股快照提供（指数/市场无换手率字段）', { expectedText: baseExp });
      const st = ctx.getStock(target.code);
      if (!st) return insufficientLeaf(cond, `未知股票代码 ${target.code}`);
      const v = st.snapshot.turnoverratio;
      if (v == null) return insufficientLeaf(cond, '换手率字段缺失', { expectedText: baseExp });
      return finalizeLeaf(cond, {
        actual: v, actualText: `${fmtNum(v)}%`, expectedText: baseExp, pass: passNumeric(v, cond),
        detail: `${st.name} 换手率 ${fmtNum(v)}%（对比 ${baseExp}）；高换手代表筹码剧烈交换、分歧加大，不直接判断涨跌`,
        formula: '成交股数/流通股本×100%', resource: 'snapshot', sourceKey: 'snapshot.turnoverratio',
        sourceLabel: `seed.stocks.${target.code}.snapshot.turnoverratio`, asOf: fmtTime(ctx.marketAsOfTs), windowKey: date,
        priceBased: false, requiredField: 'turnoverratio',
      }, ctx);
    }
    case 'turnover_multiple': {
      if (target.kind !== 'stock') return insufficientLeaf(cond, '换手率均值倍数仅个股日K提供', { expectedText: baseExp });
      const d = getDaily();
      if (d.error) return insufficientLeaf(cond, d.error);
      const bars = d.bars;
      if (bars.length < 6) return insufficientLeaf(cond, '日K不足 6 根，无法计算前5日均值', { expectedText: baseExp });
      const today = bars[bars.length - 1].turnover;
      const prev = bars.slice(-6, -1).map((b) => b.turnover);
      const avg = prev.reduce((a, b) => a + b, 0) / prev.length;
      const v = r2(today / avg);
      return finalizeLeaf(cond, {
        actual: v, actualText: `${fmtNum(v)} 倍（今日换手 ${fmtNum(today)}% / 前5日均值 ${fmtNum(avg)}%）`,
        expectedText: baseExp, pass: passNumeric(v, cond),
        detail: `${targetLabel(target)} 换手率 ${fmtNum(today)}% ÷ 前5日均值 ${fmtNum(avg)}% = ${fmtNum(v)} 倍`,
        formula: 'turnover_today / avg(turnover_{t-5..t-1})', resource: 'daily', sourceKey: 'daily_bars.turnover',
        sourceLabel: `seed.stocks.${target.code}.daily_bars[].turnover`, asOf: fmtTime(ctx.marketAsOfTs), windowKey: date, priceBased: false,
      }, ctx);
    }

    /* ---------- 量比 ---------- */
    case 'volume_ratio': {
      const d = getDaily();
      if (d.error) return insufficientLeaf(cond, d.error);
      if (d.isIndex) return insufficientLeaf(cond, '指数种子仅有成交额，不含成交量，量比不适用', { expectedText: baseExp });
      const bars = d.bars;
      if (bars.length < 6) return insufficientLeaf(cond, '日K不足 6 根，无法计算前5日均量', { expectedText: baseExp });
      const today = bars[bars.length - 1].volume;
      const avg = bars.slice(-6, -1).reduce((a, b) => a + b.volume, 0) / 5;
      const v = r2(today / avg);
      return finalizeLeaf(cond, {
        actual: v, actualText: `${fmtNum(v)} 倍（当日量 ${today} / 前5日均量 ${fmtNum(avg, 0)}）`,
        expectedText: baseExp, pass: passNumeric(v, cond),
        detail: `${targetLabel(target)} 量比 ${fmtNum(v)} 倍（成交量 ÷ 前5日均量，与种子 indicators.vol_ratio5 口径一致）`,
        formula: 'volume_today / avg(volume_{t-5..t-1})', resource: 'daily', sourceKey: 'daily_bars.volume',
        sourceLabel: `seed.stocks.${target.code}.daily_bars[].volume`, asOf: fmtTime(ctx.marketAsOfTs), windowKey: date, priceBased: false,
      }, ctx);
    }

    /* ---------- 成交额较20日均值 ---------- */
    case 'amount_ratio': {
      const d = getDaily();
      if (d.error) return insufficientLeaf(cond, d.error);
      const bars = d.bars;
      if (bars.length < 21) return insufficientLeaf(cond, '历史序列不足 21 根，无法计算前20日均值成交额', { expectedText: baseExp });
      const today = bars[bars.length - 1].amount;
      const avg = bars.slice(-21, -1).reduce((a, b) => a + b.amount, 0) / 20;
      const rawRatio = today / avg;
      const v = r2(rawRatio);
      const pct = (rawRatio - 1) * 100;
      return finalizeLeaf(cond, {
        actual: v, actualText: `${fmtNum(v)} 倍（${pct >= 0 ? '+' : ''}${fmtNum(pct)}% vs 20日均值）`,
        expectedText: baseExp, pass: passNumeric(v, cond),
        detail: `${targetLabel(target)} 成交额 ${(today / 1e8).toFixed(1)} 亿 ÷ 前20日均值 ${(avg / 1e8).toFixed(1)} 亿 = ${fmtNum(v)} 倍（较均值 ${pct >= 0 ? '+' : ''}${fmtNum(pct)}%）`,
        formula: 'amount_today / avg(amount_{t-20..t-1})', resource: 'daily', sourceKey: 'daily_bars.amount',
        sourceLabel: d.isIndex ? `seed.indices.${target.name}.history[].amount` : `seed.stocks.${target.code}.daily_bars[].amount`,
        asOf: fmtTime(ctx.marketAsOfTs), windowKey: date, priceBased: false, requiredField: 'amount',
      }, ctx);
    }

    /* ---------- 量能较前 N 日中位量（UnusualVolumeDetector 中位量基线） ---------- */
    case 'volume_median_ratio': {
      const d = getDaily();
      if (d.error) return insufficientLeaf(cond, d.error, { expectedText: baseExp });
      if (d.isIndex) return insufficientLeaf(cond, '指数种子仅有成交额，不含成交量，量能中位倍数不适用', { expectedText: baseExp });
      const bars = d.bars;
      const baselineDays = Number(cond.params?.baselineDays ?? 20);
      if (!Number.isInteger(baselineDays) || baselineDays < 1 || baselineDays > 120) {
        return insufficientLeaf(cond, '参数 baselineDays 必须是 1–120 的整数', { expectedText: baseExp });
      }
      if (bars.length < baselineDays + 1) {
        return insufficientLeaf(cond, `日K不足 ${baselineDays + 1} 根，无法计算前 ${baselineDays} 日中位量`, { expectedText: baseExp });
      }
      const today = bars[bars.length - 1].volume;
      const prev = bars.slice(-baselineDays - 1, -1).map((b) => b.volume).filter((v) => v != null).sort((a, b) => a - b);
      if (today == null || !prev.length) return insufficientLeaf(cond, '成交量字段缺失，无法计算中位量', { expectedText: baseExp });
      const mid = Math.floor(prev.length / 2);
      const median = prev.length % 2 ? prev[mid] : (prev[mid - 1] + prev[mid]) / 2;
      if (!median) return insufficientLeaf(cond, '前 N 日中位量为 0，无法计算倍数', { expectedText: baseExp });
      const v = r2(today / median);
      return finalizeLeaf(cond, {
        actual: v, actualText: `${fmtNum(v)} 倍（当日量 ${today} / 前${baselineDays}日中位量 ${fmtNum(median, 0)}）`,
        expectedText: baseExp, pass: passNumeric(v, cond),
        detail: `${targetLabel(target)} 当日成交量 ${today} ÷ 前 ${baselineDays} 个交易日成交量中位数 ${fmtNum(median, 0)} = ${fmtNum(v)} 倍（中位量基线，避免均值被极端量能拉偏）`,
        formula: `volume_today / median(volume_{t-${baselineDays}..t-1})`, resource: 'daily', sourceKey: 'daily_bars.volume_median',
        sourceLabel: `seed.stocks.${target.code}.daily_bars[].volume（前${baselineDays}日中位数）`,
        asOf: fmtTime(ctx.marketAsOfTs), windowKey: date, priceBased: false, requiredField: 'volume',
      }, ctx);
    }

    /* ---------- 距 N 日高点回撤 ---------- */
    case 'drawdown_high': {
      const d = getDaily();
      if (d.error) return insufficientLeaf(cond, d.error, { expectedText: baseExp });
      const bars = d.bars;
      const days = Number(cond.params?.days ?? 20);
      if (!Number.isInteger(days) || days < 1 || days > 250) return insufficientLeaf(cond, '参数 days 必须是 1–250 的整数', { expectedText: baseExp });
      if (bars.length < days) return insufficientLeaf(cond, `日K不足 ${days} 根，无法计算近 ${days} 日高点回撤`, { expectedText: baseExp });
      const slice = bars.slice(-days);
      const hi = Math.max(...slice.map((b) => b.high ?? b.close));
      const close = bars[bars.length - 1].close;
      if (!hi) return insufficientLeaf(cond, '近 N 日最高价缺失', { expectedText: baseExp });
      const dd = r2(((hi - close) / hi) * 100);
      return finalizeLeaf(cond, {
        actual: dd, actualText: `回撤 ${fmtNum(dd)}%（现价 ${fmtNum(close)} / 近${days}日高点 ${fmtNum(hi)}）`,
        expectedText: baseExp, pass: passNumeric(dd, cond),
        detail: `${targetLabel(target)} 近 ${days} 个交易日最高 ${fmtNum(hi)}，收盘 ${fmtNum(close)}，回撤 ${fmtNum(dd)}%（与种子 indicators.drawdown_from_20d_high_pct 同口径，仅当 days=20）`,
        formula: `(max(high_{t-${days + 1}..t}) − close) / max(high) × 100%`, resource: 'daily', sourceKey: 'daily_bars.high',
        sourceLabel: d.isIndex ? `seed.indices.${target.name}.history[].close` : `seed.stocks.${target.code}.daily_bars[].high`,
        asOf: fmtTime(ctx.marketAsOfTs), windowKey: date, priceBased: true,
      }, ctx);
    }

    /* ---------- KDJ ---------- */
    case 'kdj_level':
    case 'kdj_cross': {
      const d = getDaily();
      if (d.error) return insufficientLeaf(cond, d.error, { expectedText: baseExp });
      if (d.isIndex) return insufficientLeaf(cond, '指数种子仅含收盘价/成交额，不含最高/最低价，无法按公式计算 KDJ(9,3,3)', { expectedText: baseExp });
      const series = d.ind.kdj;
      const last = series[series.length - 1];
      const prev = series[series.length - 2];
      if (!last || last.k == null) return insufficientLeaf(cond, '日K不足 9 根，无法计算 KDJ(9,3,3)', { expectedText: baseExp });
      if (cond.type === 'kdj_level') {
        const line = cond.params?.line || 'k';
        const v = last[line];
        if (v == null) return insufficientLeaf(cond, 'KDJ 数值缺失', { expectedText: baseExp });
        const pass = passNumeric(v, cond);
        return finalizeLeaf(cond, {
          actual: r2(v), actualText: `KDJ ${line.toUpperCase()}=${fmtNum(v)}（K ${fmtNum(last.k)}, D ${fmtNum(last.d)}, J ${fmtNum(last.j)}）`,
          expectedText: baseExp, pass,
          detail: `${targetLabel(target)} ${last.date} KDJ ${line.toUpperCase()} = ${fmtNum(v)}（K=${fmtNum(last.k)}, D=${fmtNum(last.d)}, J=${fmtNum(last.j)}；参数 9,3,3；技术指标仅作提醒线索，不构成买卖信号）`,
          formula: 'RSV=(C−LLV9)/(HHV9−LLV9)×100; K=2/3·K_prev+1/3·RSV; D=2/3·D_prev+1/3·K; J=3K−2D',
          resource: 'daily', sourceKey: 'daily_bars.KDJ',
          sourceLabel: `seed.stocks.${target.code}.daily_bars 实时计算（与 indicators.kdj 一致）`, asOf: fmtTime(ctx.marketAsOfTs), windowKey: date, priceBased: true,
          meta: { k: r2(last.k), d: r2(last.d), j: r2(last.j), date: last.date },
        }, ctx);
      }
      if (!prev || prev.k == null) return insufficientLeaf(cond, '日K不足 10 根，无法判断 KDJ 交叉', { expectedText: '' });
      const dir = cond.params?.direction || 'dead';
      const golden = prev.k <= prev.d && last.k > last.d;
      const dead = prev.k >= prev.d && last.k < last.d;
      const pass = dir === 'golden' ? golden : dead;
      const actual = golden ? '金叉' : dead ? '死叉' : '无交叉';
      return finalizeLeaf(cond, {
        actual, actualText: `${actual}（前日 K=${fmtNum(prev.k)}/D=${fmtNum(prev.d)} → 当日 K=${fmtNum(last.k)}/D=${fmtNum(last.d)}）`,
        expectedText: `KDJ ${dir === 'golden' ? '金叉（K 上穿 D）' : '死叉（K 下穿 D）'}`, pass,
        detail: `${targetLabel(target)} ${last.date} KDJ ${actual}（参数 9,3,3；技术指标仅作提醒线索，不构成买卖信号）`,
        formula: '前日 K vs D 与当日 K vs D 的关系', resource: 'daily', sourceKey: 'daily_bars.KDJ',
        sourceLabel: `seed.stocks.${target.code}.daily_bars 实时计算`, asOf: fmtTime(ctx.marketAsOfTs), windowKey: date, priceBased: true,
        meta: { k: r2(last.k), d: r2(last.d), j: r2(last.j), prevK: r2(prev.k), prevD: r2(prev.d) },
      }, ctx);
    }

    /* ---------- MACD ---------- */
    case 'macd_level':
    case 'macd_cross':
    case 'macd_hist_flip':
    case 'macd_hist_streak': {
      const d = getDaily();
      if (d.error) return insufficientLeaf(cond, d.error, { expectedText: baseExp });
      const closes = d.ind.closes;
      if (closes.length < 26) return insufficientLeaf(cond, '日K不足 26 根，无法计算 MACD(12,26,9)', { expectedText: baseExp });
      const m = d.ind.macd;
      const n = closes.length;
      const dif = m.dif[n - 1], dea = m.dea[n - 1], hist = m.hist[n - 1];
      const pdif = m.dif[n - 2], pdea = m.dea[n - 2], phist = m.hist[n - 2];
      const srcLabel = d.isIndex ? `seed.indices.${target.name}.history[].close 实时计算` : `seed.stocks.${target.code}.daily_bars 实时计算（与 indicators.macd 一致）`;
      const fmtMacd = () => `DIF=${fmtNum(dif, 3)}, DEA=${fmtNum(dea, 3)}, 柱体=${fmtNum(hist, 3)}`;
      if (cond.type === 'macd_level') {
        const line = cond.params?.line || 'hist';
        const v = line === 'dif' ? dif : line === 'dea' ? dea : hist;
        const pass = passNumeric(v, cond);
        return finalizeLeaf(cond, {
          actual: r3(v), actualText: `${line.toUpperCase()}=${fmtNum(v, 3)}（${fmtMacd()}）`, expectedText: baseExp, pass,
          detail: `${targetLabel(target)} MACD ${line.toUpperCase()} = ${fmtNum(v, 3)}（DIF=${fmtNum(dif, 3)}, DEA=${fmtNum(dea, 3)}, 柱体=${fmtNum(hist, 3)}；参数 12,26,9；仅作提醒线索）`,
          formula: 'DIF=EMA12−EMA26; DEA=EMA9(DIF); 柱体=2×(DIF−DEA)', resource: 'daily', sourceKey: 'daily_bars.MACD',
          sourceLabel: srcLabel, asOf: fmtTime(ctx.marketAsOfTs), windowKey: date, priceBased: true,
          meta: { dif: r3(dif), dea: r3(dea), hist: r3(hist) },
        }, ctx);
      }
      if (cond.type === 'macd_cross') {
        const dir = cond.params?.direction || 'dead';
        const golden = pdif <= pdea && dif > dea;
        const dead = pdif >= pdea && dif < dea;
        const pass = dir === 'golden' ? golden : dead;
        const actual = golden ? '金叉' : dead ? '死叉' : '无交叉';
        return finalizeLeaf(cond, {
          actual, actualText: `${actual}（前日 DIF=${fmtNum(pdif, 3)}/DEA=${fmtNum(pdea, 3)} → 当日 DIF=${fmtNum(dif, 3)}/DEA=${fmtNum(dea, 3)}）`,
          expectedText: `MACD ${dir === 'golden' ? '金叉' : '死叉'}`, pass,
          detail: `${targetLabel(target)} MACD ${actual}；${fmtMacd()}（参数 12,26,9；仅作提醒线索）`,
          formula: 'prev DIF vs DEA 与当日 DIF vs DEA 的关系', resource: 'daily', sourceKey: 'daily_bars.MACD',
          sourceLabel: srcLabel, asOf: fmtTime(ctx.marketAsOfTs), windowKey: date, priceBased: true,
          meta: { dif: r3(dif), dea: r3(dea), hist: r3(hist) },
        }, ctx);
      }
      if (cond.type === 'macd_hist_flip') {
        const to = cond.params?.to || 'positive';
        const pass = to === 'positive' ? (phist <= 0 && hist > 0) : (phist >= 0 && hist < 0);
        const flipText = phist <= 0 && hist > 0 ? '翻红' : phist >= 0 && hist < 0 ? '翻绿' : '未翻色';
        return finalizeLeaf(cond, {
          actual: flipText, actualText: `${flipText}（前日柱体 ${fmtNum(phist, 3)} → 当日 ${fmtNum(hist, 3)}）`,
          expectedText: `MACD 柱体${to === 'positive' ? '翻红（由≤0转>0）' : '翻绿（由≥0转<0）'}`, pass,
          detail: `${targetLabel(target)} MACD 柱体${flipText}；${fmtMacd()}（仅作提醒线索）`,
          formula: '前日 HIST 与当日 HIST 跨 0', resource: 'daily', sourceKey: 'daily_bars.MACD',
          sourceLabel: srcLabel, asOf: fmtTime(ctx.marketAsOfTs), windowKey: date, priceBased: true,
          meta: { dif: r3(dif), dea: r3(dea), hist: r3(hist), prevHist: r3(phist) },
        }, ctx);
      }
      // streak
      const sign = cond.params?.sign || 'negative';
      let streak = 0;
      for (let i = n - 1; i >= 0; i--) {
        const h = m.hist[i];
        if (sign === 'negative' ? h < 0 : h > 0) streak++;
        else break;
      }
      const need = Number(cond.threshold);
      const pass = streak >= need;
      return finalizeLeaf(cond, {
        actual: streak, actualText: `连续 ${streak} 日${sign === 'negative' ? '为负' : '为正'}（当日柱体 ${fmtNum(hist, 3)}）`,
        expectedText: `连续 ≥ ${need} 日${sign === 'negative' ? '为负' : '为正'}`, pass,
        detail: `${targetLabel(target)} MACD 柱体连续 ${streak} 日${sign === 'negative' ? '为负' : '为正'}（${fmtMacd()}；仅作提醒线索）`,
        formula: '从当日向前数连续 HIST 符号天数', resource: 'daily', sourceKey: 'daily_bars.MACD',
        sourceLabel: srcLabel, asOf: fmtTime(ctx.marketAsOfTs), windowKey: date, priceBased: true,
        meta: { dif: r3(dif), dea: r3(dea), hist: r3(hist), streak },
      }, ctx);
    }

    /* ---------- 均线 ---------- */
    case 'ma_position':
    case 'ma_alignment':
    case 'ma_cross': {
      const d = getDaily();
      if (d.error) return insufficientLeaf(cond, d.error, { expectedText: baseExp });
      const closes = d.ind.closes;
      const n = closes.length;
      const price = closes[n - 1];
      const srcLabel = d.isIndex ? `seed.indices.${target.name}.history[].close 实时计算` : `seed.stocks.${target.code}.daily_bars[].close 实时计算（与 indicators.ma* 一致）`;
      const maAtIdx = (p, idx) => maAt(closes, p, idx);
      if (cond.type === 'ma_position') {
        const p = Number(cond.params?.period ?? 20);
        const side = cond.params?.side || 'above';
        const ma = maAtIdx(p, n - 1);
        if (ma == null) return insufficientLeaf(cond, `日K不足 ${p} 根，无法计算 MA${p}`, { expectedText: '' });
        const pass = side === 'above' ? price > ma : price < ma;
        return finalizeLeaf(cond, {
          actual: r2(price), actualText: `现价 ${fmtNum(price)} vs MA${p} ${fmtNum(ma)}（${price >= ma ? '上方' : '下方'} ${fmtNum(Math.abs((price / ma - 1) * 100))}%）`,
          expectedText: `价格${side === 'above' ? '站上' : '跌破'} MA${p}`, pass,
          detail: `${targetLabel(target)} 收盘 ${fmtNum(price)}，MA${p}=${fmtNum(ma)}，${pass ? '满足' : '不满足'}「${side === 'above' ? '站上' : '跌破'} MA${p}」`,
          formula: `MA${p} = 最近 ${p} 日收盘均值`, resource: 'daily', sourceKey: 'daily_bars.MA',
          sourceLabel: srcLabel, asOf: fmtTime(ctx.marketAsOfTs), windowKey: date, priceBased: true,
          meta: { ma: r2(ma), price: r2(price) },
        }, ctx);
      }
      if (cond.type === 'ma_alignment') {
        const dir = cond.params?.direction || 'bull';
        const [m5, m10, m20, m60] = [5, 10, 20, 60].map((p) => maAtIdx(p, n - 1));
        if ([m5, m10, m20, m60].some((x) => x == null)) return insufficientLeaf(cond, '日K不足 60 根，无法计算 MA5/10/20/60 完整排列', { expectedText: '' });
        const bull = m5 > m10 && m10 > m20 && m20 > m60;
        const bear = m5 < m10 && m10 < m20 && m20 < m60;
        const pass = dir === 'bull' ? bull : bear;
        const actual = bull ? '多头排列' : bear ? '空头排列' : '未形成排列';
        return finalizeLeaf(cond, {
          actual, actualText: `${actual}（MA5 ${fmtNum(m5) > fmtNum(m5) ? '' : ''}${fmtNum(m5)} / MA10 ${fmtNum(m10)} / MA20 ${fmtNum(m20)} / MA60 ${fmtNum(m60)}）`,
          expectedText: dir === 'bull' ? 'MA5>MA10>MA20>MA60（多头排列）' : 'MA5<MA10<MA20<MA60（空头排列）', pass,
          detail: `${targetLabel(target)} 均线 ${actual}：MA5=${fmtNum(m5)}, MA10=${fmtNum(m10)}, MA20=${fmtNum(m20)}, MA60=${fmtNum(m60)}`,
          formula: 'MA5/10/20/60 依次比较', resource: 'daily', sourceKey: 'daily_bars.MA',
          sourceLabel: srcLabel, asOf: fmtTime(ctx.marketAsOfTs), windowKey: date, priceBased: true,
        }, ctx);
      }
      // ma_cross
      const fast = Number(cond.params?.fast ?? 5), slow = Number(cond.params?.slow ?? 10);
      const dir = cond.params?.direction || 'golden';
      const f0 = maAtIdx(fast, n - 2), s0 = maAtIdx(slow, n - 2), f1 = maAtIdx(fast, n - 1), s1 = maAtIdx(slow, n - 1);
      if ([f0, s0, f1, s1].some((x) => x == null)) return insufficientLeaf(cond, '日K不足，无法计算前一日与当日均线', { expectedText: '' });
      const golden = f0 <= s0 && f1 > s1;
      const dead = f0 >= s0 && f1 < s1;
      const pass = dir === 'golden' ? golden : dead;
      const actual = golden ? '金叉' : dead ? '死叉' : '无交叉';
      return finalizeLeaf(cond, {
        actual, actualText: `${actual}（前日 MA${fast}=${fmtNum(f0)}/MA${slow}=${fmtNum(s0)} → 当日 MA${fast}=${fmtNum(f1)}/MA${slow}=${fmtNum(s1)}）`,
        expectedText: `MA${fast}${dir === 'golden' ? '上穿' : '下穿'}MA${slow}`, pass,
        detail: `${targetLabel(target)} MA${fast}/MA${slow} ${actual}`, formula: '前日与当日均线关系',
        resource: 'daily', sourceKey: 'daily_bars.MA', sourceLabel: srcLabel,
        asOf: fmtTime(ctx.marketAsOfTs), windowKey: date, priceBased: true,
      }, ctx);
    }

    /* ---------- 突破N日高/低点 ---------- */
    case 'breakout_high':
    case 'breakdown_low': {
      const d = getDaily();
      if (d.error) return insufficientLeaf(cond, d.error, { expectedText: '' });
      const bars = d.bars;
      const days = Number(cond.params?.days ?? 20);
      if (bars.length < days + 1) return insufficientLeaf(cond, `日K不足 ${days + 1} 根，无法计算前 ${days} 日高/低点`, { expectedText: '' });
      const price = bars[bars.length - 1].close;
      const prev = bars.slice(-days - 1, -1);
      if (cond.type === 'breakout_high') {
        const hi = Math.max(...prev.map((b) => b.high ?? b.close));
        const pass = price > hi;
        return finalizeLeaf(cond, {
          actual: r2(price), actualText: `现价 ${fmtNum(price)} vs 前${days}日最高 ${fmtNum(hi)}（${pass ? '已突破' : '未突破'}）`,
          expectedText: `价格 > 前 ${days} 日最高价`, pass,
          detail: `${targetLabel(target)} 收盘 ${fmtNum(price)}，前 ${days} 个交易日最高价 ${fmtNum(hi)}（不含当日）→ ${pass ? '突破' : '未突破'}`,
          formula: `现价 > max(high_{t-${days}..t-1})`, resource: 'daily', sourceKey: 'daily_bars.high',
          sourceLabel: d.isIndex ? `seed.indices.${target.name}.history[].close` : `seed.stocks.${target.code}.daily_bars[].high`,
          asOf: fmtTime(ctx.marketAsOfTs), windowKey: date, priceBased: true,
        }, ctx);
      }
      const lo = Math.min(...prev.map((b) => b.low ?? b.close));
      const pass = price < lo;
      return finalizeLeaf(cond, {
        actual: r2(price), actualText: `现价 ${fmtNum(price)} vs 前${days}日最低 ${fmtNum(lo)}（${pass ? '已跌破' : '未跌破'}）`,
        expectedText: `价格 < 前 ${days} 日最低价`, pass,
        detail: `${targetLabel(target)} 收盘 ${fmtNum(price)}，前 ${days} 个交易日最低价 ${fmtNum(lo)}（不含当日）→ ${pass ? '跌破' : '未跌破'}`,
        formula: `现价 < min(low_{t-${days}..t-1})`, resource: 'daily', sourceKey: 'daily_bars.low',
        sourceLabel: d.isIndex ? `seed.indices.${target.name}.history[].close` : `seed.stocks.${target.code}.daily_bars[].low`,
        asOf: fmtTime(ctx.marketAsOfTs), windowKey: date, priceBased: true,
      }, ctx);
    }

    /* ---------- 公告事件 ---------- */
    case 'event_announcement': {
      if (!target || target.kind !== 'stock') return insufficientLeaf(cond, '公告事件需指定个股标的', { expectedText: '' });
      const category = cond.params?.category || 'announcement';
      const withinMin = Number(cond.params?.withinMin ?? 1440);
      const matches = ctx.events.filter((e) => {
        if (e.type !== 'announcement') return false;
        if (!(e.stocks || []).includes(target.code)) return false;
        if (e.ts > ctx.simTs) return false;
        if (e.ts < ctx.simTs - withinMin * 60000) return false;
        const cat = eventCategory(e);
        if (category === 'announcement') return true;
        return cat === category;
      });
      const matched = matches[matches.length - 1];
      if (matched) {
        const deltaH = (ctx.simTs - matched.ts) / 3600000;
        return finalizeLeaf(cond, {
          actual: matched.title, actualText: `${matched.title}（${matched.time}，${matched.synthetic ? '合成演示' : '事件'}）`,
          expectedText: `${paramLabel('category', category)}事件（回看 ${withinMin} 分钟内）`, pass: true,
          detail: `匹配到事件 ${matched.id}：${matched.title}，事件时间 ${matched.time}，距今 ${fmtNum(deltaH, 1)} 小时（合成演示数据，不代表真实公告）`,
          formula: '事件时间 ∈ [评估时点−lookback, 评估时点]', resource: 'event', sourceKey: 'event_demo(合成演示)',
          sourceLabel: `seed.event_demo[${matched.id}]（synthetic=true）`, asOf: matched.time, windowKey: matched.id,
          synthetic: matched.synthetic !== false, priceBased: false,
          meta: { eventId: matched.id, synthetic: matched.synthetic !== false },
        }, ctx);
      }
      return finalizeLeaf(cond, {
        actual: '无匹配事件', actualText: `窗口内无匹配${paramLabel('category', category)}事件（合成演示源仅含 3 条示例事件）`,
        expectedText: `${paramLabel('category', category)}事件（回看 ${withinMin} 分钟内）`, pass: false,
        detail: `${targetLabel(target)} 在 ${fmtTime(ctx.simTs)} 前 ${withinMin} 分钟内未发现匹配的${paramLabel('category', category)}事件（事件源为合成演示数据，EV-DEMO-1 时间 2026-12-23 16:00）`,
        formula: '事件时间 ∈ [评估时点−lookback, 评估时点]', resource: 'event', sourceKey: 'event_demo(合成演示)',
        sourceLabel: 'seed.event_demo（synthetic=true）', asOf: fmtTime(ctx.simTs), windowKey: date, synthetic: true, priceBased: false,
      }, ctx);
    }

    /* ---------- 日历事件 ---------- */
    case 'event_calendar': {
      const category = cond.params?.category || 'unlock';
      const withinDays = Number(cond.params?.withinDays ?? 3);
      if (category === 'trading_day') {
        const dstr = ctx.tradeDate;
        const isTd = (ctx.seed.trading_days || []).includes(dstr);
        return finalizeLeaf(cond, {
          actual: isTd ? '交易日' : '非交易日', actualText: `${dstr} ${isTd ? '为交易日' : '非交易日'}（种子 trading_days）`,
          expectedText: '评估日为交易日', pass: isTd,
          detail: `${dstr} 是否在种子 trading_days 中：${isTd ? '是' : '否（种子仅覆盖 2026-12-02 至 2026-12-22）'}`,
          formula: 'date ∈ seed.trading_days', resource: 'event', sourceKey: 'trading_days',
          sourceLabel: 'seed.trading_days', asOf: dstr, windowKey: dstr, synthetic: false, priceBased: false,
        }, ctx);
      }
      if (!target || target.kind !== 'stock') return insufficientLeaf(cond, '日历事件需指定个股标的', { expectedText: '' });
      const matches = ctx.events.filter((e) => {
        if (e.type !== 'calendar') return false;
        if (!(e.stocks || []).includes(target.code)) return false;
        const cat = eventCategory(e);
        if (cat !== category) return false;
        return e.ts >= ctx.simTs - 60000 && e.ts <= ctx.simTs + withinDays * 86400000;
      });
      const matched = matches[0];
      if (matched) {
        const deltaD = (matched.ts - ctx.simTs) / 86400000;
        return finalizeLeaf(cond, {
          actual: matched.title, actualText: `${matched.time} ${matched.title}（距今 ${fmtNum(deltaD, 1)} 天，合成演示）`,
          expectedText: `未来 ${withinDays} 天内${paramLabel('category', category)}事件`, pass: true,
          detail: `匹配到日历事件 ${matched.id}：${matched.title}，时间 ${matched.time}（未来 ${withinDays} 天内；合成演示数据，不代表真实解禁/日历）`,
          formula: '事件时间 ∈ [评估时点, 评估时点 + N 天]', resource: 'event', sourceKey: 'event_demo(合成演示)',
          sourceLabel: `seed.event_demo[${matched.id}]（synthetic=true）`, asOf: fmtTime(ctx.simTs), windowKey: matched.id,
          synthetic: matched.synthetic !== false, priceBased: false,
          meta: { eventId: matched.id, synthetic: matched.synthetic !== false },
        }, ctx);
      }
      return finalizeLeaf(cond, {
        actual: '无匹配日历事件', actualText: `未来 ${withinDays} 天内无匹配${paramLabel('category', category)}日历事件（合成演示源）`,
        expectedText: `未来 ${withinDays} 天内${paramLabel('category', category)}事件`, pass: false,
        detail: `${targetLabel(target)} 在 ${fmtTime(ctx.simTs)} 起 ${withinDays} 天内未发现匹配的${paramLabel('category', category)}日历事件（种子仅含 1 条合成日历事件 EV-DEMO-2）`,
        formula: '事件时间 ∈ [评估时点, 评估时点 + N 天]', resource: 'event', sourceKey: 'event_demo(合成演示)',
        sourceLabel: 'seed.event_demo（synthetic=true）', asOf: fmtTime(ctx.simTs), windowKey: date, synthetic: true, priceBased: false,
      }, ctx);
    }

    /* ---------- 热榜 ---------- */
    case 'hot_rank': {
      if (!target || target.kind !== 'stock') return insufficientLeaf(cond, '热度排名需指定个股标的', { expectedText: '' });
      const mode = cond.params?.mode || 'enter';
      const rank = Number(cond.params?.rank ?? 3);
      const windowMin = Number(cond.params?.windowMin ?? 120);
      const feed = (ctx.extras.hotFeedOverride || ctx.hotFeed).filter((x) => x.stock === target.code && x.ts <= ctx.simTs && x.ts >= ctx.simTs - windowMin * 60000);
      const snap = feed.length ? feed[feed.length - 1] : null;
      if (!snap) {
        return finalizeLeaf(cond, {
          actual: '无热榜快照', actualText: `窗口 ${windowMin} 分钟内无热榜快照（合成演示热度源仅含 EV-DEMO-3）`,
          expectedText: `热榜${paramLabel('mode', mode)}前 ${rank} 名`, pass: false,
          detail: `${targetLabel(target)} 在 ${fmtTime(ctx.simTs)} 前 ${windowMin} 分钟内无合成热榜快照；热榜种子为合成演示，不代表真实排名`,
          formula: '合成热榜快照 rank/prevRank', resource: 'hot', sourceKey: 'hot_feed(合成演示)',
          sourceLabel: 'seed.event_demo 中 type=hot 的合成演示事件', asOf: fmtTime(ctx.simTs), windowKey: date, synthetic: true, priceBased: false,
        }, ctx);
      }
      let pass = false, expected = '';
      if (mode === 'enter') { pass = snap.rank <= rank && snap.prevRank > rank; expected = `热榜排名进入前 ${rank} 名`; }
      else if (mode === 'exit') { pass = snap.prevRank <= rank && snap.rank > rank; expected = `热榜跌出前 ${rank} 名`; }
      else if (mode === 'rise') { const need = Number(cond.params?.riseBy ?? 3); pass = snap.prevRank - snap.rank >= need; expected = `排名跃升 ≥ ${need} 位`; }
      else if (mode === 'streak') {
        const needDays = Number(cond.params?.days ?? 2);
        const daysSet = new Set((ctx.extras.hotFeedOverride || ctx.hotFeed).filter((x) => x.stock === target.code && x.ts <= ctx.simTs && x.rank <= rank).map((x) => fmtTime(x.ts).slice(0, 10)));
        pass = daysSet.size >= needDays; expected = `连续 ≥ ${needDays} 天在榜前 ${rank}`;
        return finalizeLeaf(cond, {
          actual: daysSet.size, actualText: `连续 ${daysSet.size} 天在榜前 ${rank}（合成演示）`, expectedText: expected, pass,
          detail: `${targetLabel(target)} 合成热榜连续在榜 ${daysSet.size} 天（需求 ≥ ${needDays} 天；合成演示数据）`,
          formula: '不同交易日热榜前 N 次数', resource: 'hot', sourceKey: 'hot_feed(合成演示)',
          sourceLabel: snap.id ? `合成热榜 ${snap.id}` : '合成热榜快照', asOf: snap.time || fmtTime(snap.ts),
          windowKey: snap.id || fmtTime(snap.ts), synthetic: true, priceBased: false,
          meta: { eventId: snap.id || `hot-${fmtTime(snap.ts)}`, synthetic: true },
        }, ctx);
      }
      return finalizeLeaf(cond, {
        actual: `第${snap.rank}名`, actualText: `第 ${snap.rank} 名（前值第 ${snap.prevRank} 名，合成演示热榜快照 ${snap.time || fmtTime(snap.ts)}）`,
        expectedText: expected, pass,
        detail: `${targetLabel(target)} ${snap.title || '合成热榜快照'}：rank=${snap.rank}, prevRank=${snap.prevRank} → ${pass ? '满足' : '不满足'}「${expected}」（合成演示数据，prevRank 为合成附加值）`,
        formula: '合成热榜快照 rank vs prevRank', resource: 'hot', sourceKey: 'hot_feed(合成演示)',
        sourceLabel: snap.id ? `seed.event_demo[${snap.id}]（synthetic=true）` : '合成热榜快照',
        asOf: snap.time || fmtTime(snap.ts), windowKey: snap.id || `hot:${fmtTime(snap.ts)}`, synthetic: true, priceBased: false,
        meta: { eventId: snap.id || `hot:${fmtTime(snap.ts)}`, synthetic: true, rank: snap.rank, prevRank: snap.prevRank },
      }, ctx);
    }

    /* ---------- 市场宽度 ---------- */
    case 'market_breadth': {
      const mk = ctx.seed.market;
      const field = cond.params?.field || 'down_ratio';
      let v;
      if (field === 'down_ratio') v = r2((mk.down / mk.count) * 100);
      else if (field === 'up_ratio') v = r2((mk.up / mk.count) * 100);
      else if (field === 'flat_ratio') v = r2((mk.flat / mk.count) * 100);
      else if (field === 'median_pct') v = mk.median_pct;
      else if (field === 'amount_yi') v = mk.amount_yi;
      else if (field === 'limit_up_count') v = mk.limit_up_proxy_count;
      else if (field === 'limit_down_count') v = mk.limit_down_proxy_count;
      if (v == null) return insufficientLeaf(cond, `市场字段缺失：${field}`, { expectedText: baseExp });
      const unit = ['down_ratio', 'up_ratio', 'flat_ratio'].includes(field) ? '%' : field === 'median_pct' ? '%' : field === 'amount_yi' ? ' 亿' : ' 只';
      const pass = passNumeric(v, cond);
      return finalizeLeaf(cond, {
        actual: v, actualText: `${paramLabel('field', field)} ${fmtNum(v)}${unit}`, expectedText: `${paramLabel('field', field)} ${baseExp}`,
        pass, detail: `全 A 快照（${mk.count} 只）：上涨 ${mk.up} / 下跌 ${mk.down} / 平 ${mk.flat}，${paramLabel('field', field)} = ${fmtNum(v)}${unit}（涨跌停为涨跌幅代理口径）`,
        formula: 'seed.market 聚合字段', resource: 'market', sourceKey: 'market_snapshot',
        sourceLabel: 'seed.market（新浪财经全A收盘快照，2026-12-22）', asOf: fmtTime(ctx.marketAsOfTs), windowKey: date,
        priceBased: false, meta: { field, rawValue: v },
      }, ctx);
    }

    default:
      return insufficientLeaf(cond, `未知条件类型：${cond.type}`, { expectedText: baseExp });
  }
}

/* ---------- 聚合与规则求值 ---------- */

const DEGRADED_PRIORITY = ['api_failure', 'stale', 'conflict', 'insufficient'];

function pickDegradedStatus(nodes) {
  const statuses = [];
  const collect = (n) => {
    if (n.kind === 'group') n.children.forEach(collect);
    else if (DEGRADED_PRIORITY.includes(n.status)) statuses.push(n.status);
  };
  nodes.forEach(collect);
  for (const p of DEGRADED_PRIORITY) if (statuses.includes(p)) return p;
  return 'insufficient';
}

function flattenLeaves(nodes, out = []) {
  for (const n of nodes) {
    if (n.kind === 'group') flattenLeaves(n.children, out);
    else out.push(n);
  }
  return out;
}

function evaluateGroup(conditions, logic, ctx, opts) {
  const nodes = (conditions || []).map((c) => {
    if (c.type === 'group') {
      const g = evaluateGroup(c.conditions, c.logic || 'AND', ctx, opts);
      return {
        kind: 'group', conditionId: c.id, logic: c.logic || 'AND', label: describeCondition(c),
        pass: g.pass, status: g.status, children: g.nodes,
        summary: `${c.logic === 'OR' ? '任一满足' : '全部满足'}：${g.leaves.map((l) => `${l.label} [${l.status === 'pass' ? '✓' : l.status === 'fail' ? '✗' : l.status}]`).join(c.logic === 'OR' ? ' 或 ' : ' 且 ')}`,
      };
    }
    return evalLeaf(c, ctx, opts);
  });
  const anyFail = nodes.some((n) => n.status === 'fail');
  const allPass = nodes.every((n) => n.status === 'pass');
  const anyPass = nodes.some((n) => n.status === 'pass');
  const anyDegraded = nodes.some((n) => DEGRADED_PRIORITY.includes(n.status) || (n.kind === 'group' && DEGRADED_PRIORITY.includes(n.status)));
  let pass = false, status = 'fail';
  if (logic === 'OR') {
    if (anyPass) { pass = true; status = 'pass'; }
    else if (anyDegraded) { pass = null; status = pickDegradedStatus(nodes); }
    else { pass = false; status = 'fail'; }
  } else {
    if (anyFail) { pass = false; status = 'fail'; }
    else if (anyDegraded) { pass = null; status = pickDegradedStatus(nodes); }
    else if (allPass) { pass = true; status = 'pass'; }
    else { pass = false; status = 'fail'; }
  }
  const leaves = flattenLeaves(nodes);
  return { logic, pass, status, nodes, leaves };
}

function conditionSignature(cond) {
  const p = cond.params || {};
  const bits = [];
  if (cond.type === 'fast_drop') bits.push(cond.timeframe === '30s' ? `30s/${p.windowSec || 30}` : `1m/${p.windowMin || 1}`);
  if (cond.type === 'kdj_level') bits.push(p.line || 'k');
  if (cond.type === 'kdj_cross' || cond.type === 'macd_cross') bits.push(p.direction || 'dead');
  if (cond.type === 'macd_level') bits.push(p.line || 'hist');
  if (cond.type === 'macd_hist_flip') bits.push(p.to || 'positive');
  if (cond.type === 'macd_hist_streak') bits.push(p.sign || 'negative');
  if (cond.type === 'ma_position') bits.push(`MA${p.period || 20}:${p.side || 'above'}`);
  if (cond.type === 'ma_alignment') bits.push(p.direction || 'bull');
  if (cond.type === 'ma_cross') bits.push(`MA${p.fast || 5}/${p.slow || 10}:${p.direction || 'golden'}`);
  if (cond.type === 'breakout_high' || cond.type === 'breakdown_low') bits.push(`${p.days || 20}d`);
  if (cond.type === 'event_announcement') bits.push(p.category || 'announcement');
  if (cond.type === 'event_calendar') bits.push(`${p.category || 'unlock'}/${p.withinDays ?? 3}d`);
  if (cond.type === 'hot_rank') bits.push(`${p.mode || 'enter'}/${p.rank || 3}`);
  if (cond.type === 'market_breadth') bits.push(p.field || 'down_ratio');
  if (cond.type === 'turnover_multiple') bits.push('5d');
  if (cond.type === 'volume_ratio') bits.push('5d');
  if (cond.type === 'amount_ratio') bits.push('20d');
  if (cond.type === 'volume_median_ratio') bits.push(`median${p.baselineDays || 20}d`);
  if (cond.type === 'drawdown_high') bits.push(`${p.days || 20}d`);
  return bits.join('-');
}

/** 将叶子实际来源统一翻译为人类可读 sourceKind（替代按当前时点猜测来源） */
function leafSourceKindLabel(l) {
  const k = String(l.sourceKey || '');
  if (k.startsWith('tick_replay_demo')) return '30秒逐笔重放（模拟数据）';
  if (k.startsWith('minute_bars')) return '1分钟K线回放（真实）';
  if (k === 'trading_days') return '交易日历（seed.trading_days）';
  if (k.startsWith('hot_feed')) return '合成热榜（合成演示）';
  if (k.includes('event_demo')) return l.synthetic ? '合成演示事件' : '事件源';
  if (k === 'market_snapshot' || k === 'market') return '全市场收盘快照（真实）';
  if (k.startsWith('daily_bars') || k.startsWith('snapshot') || k === 'daily') return '日线/收盘快照（真实）';
  return l.sourceLabel || k || '';
}

export function evaluateRule(rule, ctx, opts = {}) {
  // 规则是否含日线/事件类条件（决定分钟/秒条件在收盘/事件时点是否使用“当日极值”口径）
  const flatCondTypes = [];
  const collectFlat = (arr) => { for (const c of arr || []) { if (c.type === 'group') collectFlat(c.conditions); else flatCondTypes.push(c); } };
  collectFlat(rule.conditions);
  const ruleHasDaily = flatCondTypes.some((c) => c.timeframe === '1d' || ['event_announcement', 'event_calendar', 'hot_rank', 'market_breadth'].includes(c.type));
  const evalOpts = { ...opts, aggregateSession: flatCondTypes.some((c) => c.type === 'fast_drop') && ruleHasDaily && ctx.slot && ctx.slot.kind !== 'tick' && ctx.slot.kind !== 'minute' && ctx.slot.kind !== 'event_minute' };
  // 对于纯分钟/30s 任务在 minute/event_minute 时点的普通调度：用即时窗口；在 event/close 时点且任务含日线条件：用当日极值
  const g = evaluateGroup(rule.conditions, rule.logic, ctx, evalOpts);
  const leaves = g.leaves;
  const passing = leaves.filter((l) => l.status === 'pass');
  const failing = leaves.filter((l) => l.status === 'fail');
  const degradedLeaves = leaves.filter((l) => l.isDegraded);
  const overall = g.status === 'pass' ? 'pass' : g.status === 'fail' ? 'fail' : 'degraded';
  const degradedType = overall === 'degraded' ? g.status : null;

  // 摘要
  const target0 = leaves[0] || {};
  const leafCount = flattenConditions(rule.conditions).length;
  const triggerSummary = passing.length
    ? `${leafCount <= 1 ? '满足' : rule.logic === 'AND' ? '同时满足' : '任一满足'}：${passing.map((l) => `${l.label}（${l.actualText}）`).join(rule.logic === 'AND' ? ' 且 ' : ' 或 ')}`
    : '';
  const failSummary = failing.length
    ? `${failing.map((l) => `「${l.label}」未满足（实际 ${l.actualText}，期望 ${l.expectedText || '满足'}）`).join('；')}`
    : (degradedLeaves.length ? `${degradedLeaves.map((l) => `「${l.label}」${DEGRADED_LABELS[l.status] || l.status}：${l.detail}`).join('；')}` : '条件未满足');

  // 指纹要素
  const evLeaf = passing.find((l) => ['event_announcement', 'event_calendar', 'hot_rank'].includes(l.type) && l.meta?.eventId);
  const fdLeaf = passing.find((l) => l.type === 'fast_drop');
  let windowKey;
  if (evLeaf) windowKey = evLeaf.meta.eventId;
  else if (fdLeaf && fdLeaf.windowKey) windowKey = fdLeaf.windowKey;
  else windowKey = ctx.tradeDate;
  const leafCondMap = new Map();
  const mapConds = (arr) => { for (const c of arr || []) { if (c.type === 'group') mapConds(c.conditions); else leafCondMap.set(c.id, c); } };
  mapConds(rule.conditions);
  let fingerprintType;
  const flatLeaves = flatCondTypes;
  if (flatLeaves.length === 1) {
    const c = flatLeaves[0];
    fingerprintType = `${c.type}${conditionSignature(c) ? `(${conditionSignature(c)})` : ''}`;
  } else {
    const sigTypes = passing.map((l) => `${l.type}${conditionSignature(leafCondMap.get(l.conditionId) || {}) ? `(${conditionSignature(leafCondMap.get(l.conditionId) || {})})` : ''}`).sort();
    fingerprintType = `combo(${rule.logic}):${sigTypes.join('+')}`;
  }
  const srcLeaf = passing[0] || leaves[0] || {};
  const sourceKey = (srcLeaf.sourceKey || 'daily').replace(/\s+/g, '');
  const sourceKind = [...new Set(leaves.map(leafSourceKindLabel).filter(Boolean))].join(' + ');
  const sourceLabel = [...new Set(leaves.map((l) => l.sourceLabel).filter(Boolean))].join(' / ');
  const primaryTarget = srcLeaf.targetCode || target0.targetCode || 'unknown';
  const asOf = [...new Set(leaves.map((l) => l.asOf).filter(Boolean))].join(' / ');

  const degradedDetail = degradedLeaves.map((l) => l.detail).filter(Boolean).join('；');
  const degradedSuggestions = overall === 'degraded' ? buildSuggestions(degradedType) : [];

  return {
    logic: rule.logic,
    overall,
    pass: g.pass,
    status: g.status,
    degradedType,
    results: g.nodes,
    leaves,
    triggerSummary,
    failSummary,
    windowKey,
    fingerprintType,
    fingerprintSource: sourceKey,
    primaryTarget,
    primaryTargetName: srcLeaf.targetName || target0.targetName || '',
    synthetic: leaves.some((l) => l.synthetic),
    sourceKind: sourceKind || (srcLeaf.sourceKey || ''),
    sourceLabel,
    sourceKey,
    asOf: asOf || fmtTime(ctx.simTs),
    degradedDetail,
    degradedSuggestions,
  };
}

export function buildSuggestions(type) {
  switch (type) {
    case 'stale': return ['重试拉取最新快照', '切源（公开接口种子兜底）', '延长等待/放宽新鲜度阈值', '忽略本次降级（保留记录）'];
    case 'conflict': return ['切源并复核两源价格', '重试双源校验', '延长等待确认', '忽略本次降级（保留记录）'];
    case 'api_failure': return ['重试接口', '切源（公开接口种子兜底）', '延长等待', '忽略本次降级（保留 last-known）'];
    case 'insufficient': return ['重试补全字段', '切源', '延长等待', '忽略本次降级'];
    default: return ['重试', '切源', '延长等待', '忽略'];
  }
}

/* =========================================================================
 * 9. 预置任务
 * ========================================================================= */

function mkCond(id, type, target, timeframe, operator, threshold, params = {}) {
  const c = { id, type, target, timeframe, operator, threshold, params };
  c.label = describeCondition(c);
  return c;
}

const T = {
  csw: { kind: 'stock', code: '000158', name: '常山北明' },
  zjxc: { kind: 'stock', code: '300308', name: '中际旭创' },
  xys: { kind: 'stock', code: '300502', name: '新易盛' },
  hstc: { kind: 'stock', code: '600410', name: '华胜天成' },
  hwj: { kind: 'stock', code: '688256', name: '寒武纪' },
  hs300: { kind: 'index', code: '000300', name: '沪深300' },
  cyb: { kind: 'index', code: '399006', name: '创业板指' },
};

export const PRESET_RULES = [
  {
    id: 'T01', name: '常山北明 · 1分钟急跌≥2%（短时急跌回放）', description: '真实1分钟K线回放：单分钟跌幅≥2%，触发后冷却5分钟，连续3次调度条件解除自动恢复。',
    logic: 'AND', conditions: [mkCond('T01-c1', 'fast_drop', T.csw, '1m', '>=', 2, { windowMin: 1 })],
    cooldownMinutes: 5, dedupeWindowMinutes: 60, recoveryK: 3, quietHours: { enabled: false, start: '22:00', end: '08:00' }, dataSource: 'seed',
    tags: ['短时急跌', '1分钟K线回放', '恢复演示'],
  },
  {
    id: 'T02', name: '常山北明 · 30秒急跌≥2%（模拟逐笔重放）', description: '30秒窗口使用种子 tick_replay_demo 模拟逐笔重放（明确标注，不代表真实30s行情），09:31:15 触发。',
    logic: 'AND', conditions: [mkCond('T02-c1', 'fast_drop', T.csw, '30s', '>=', 2, { windowSec: 30 })],
    cooldownMinutes: 15, dedupeWindowMinutes: 60, recoveryK: 2, quietHours: { enabled: false, start: '22:00', end: '08:00' }, dataSource: 'seed',
    tags: ['短时急跌', '30秒模拟重放'],
  },
  {
    id: 'T03', name: '中际旭创 · 单日跌幅≥5%', description: '收盘快照涨跌幅≤-5%（2026-12-22 收盘 -9.91%）。',
    logic: 'AND', conditions: [mkCond('T03-c1', 'price_change_pct', T.zjxc, '1d', '<=', -5, {})],
    cooldownMinutes: 30, dedupeWindowMinutes: 1440, recoveryK: 2, quietHours: { enabled: false, start: '22:00', end: '08:00' }, dataSource: 'seed',
    tags: ['价格涨跌幅', '日线'],
  },
  {
    id: 'T04', name: '华胜天成 · 换手率≥30%（筹码剧烈交换）', description: '当日换手率≥30%（2026-12-22 为 32.14%）；高换手仅作提醒线索，不直接判断涨跌。',
    logic: 'AND', conditions: [mkCond('T04-c1', 'turnover_rate', T.hstc, '1d', '>=', 30, {})],
    cooldownMinutes: 30, dedupeWindowMinutes: 1440, recoveryK: 2, quietHours: { enabled: false, start: '22:00', end: '08:00' }, dataSource: 'seed',
    tags: ['换手率', '量能'],
  },
  {
    id: 'T05', name: '华胜天成 · KDJ超卖且MACD柱体连续2日为负', description: '技术指标组合：KDJ K<20 且 MACD柱体连续≥2日为负（仅作关注提示，不构成买卖信号）。',
    logic: 'AND', conditions: [
      mkCond('T05-c1', 'kdj_level', T.hstc, '1d', '<', 20, { line: 'k' }),
      mkCond('T05-c2', 'macd_hist_streak', T.hstc, '1d', '>=', 2, { sign: 'negative' }),
    ],
    cooldownMinutes: 30, dedupeWindowMinutes: 1440, recoveryK: 2, quietHours: { enabled: false, start: '22:00', end: '08:00' }, dataSource: 'seed',
    tags: ['技术指标', 'KDJ', 'MACD', 'AND组合'],
  },
  {
    id: 'T06', name: '中际旭创 · 业绩预告公告事件（合成演示）', description: '事件驱动：匹配到合成演示公告 EV-DEMO-1（2026-12-23 16:00）；并非真实公告。',
    logic: 'AND', conditions: [mkCond('T06-c1', 'event_announcement', T.zjxc, 'event', '==', true, { category: 'earnings', withinMin: 1440 })],
    cooldownMinutes: 60, dedupeWindowMinutes: 2880, recoveryK: 2, quietHours: { enabled: false, start: '22:00', end: '08:00' }, dataSource: 'seed',
    tags: ['事件', '公告', '合成演示'],
  },
  {
    id: 'T07', name: '寒武纪 · 未来3天限售解禁（合成演示日历）', description: '日历事件：未来3天内限售解禁（合成演示 EV-DEMO-2，2026-12-24 09:30）；并非真实解禁公告。',
    logic: 'AND', conditions: [mkCond('T07-c1', 'event_calendar', T.hwj, 'event', '==', true, { category: 'unlock', withinDays: 3 })],
    cooldownMinutes: 60, dedupeWindowMinutes: 4320, recoveryK: 2, quietHours: { enabled: false, start: '22:00', end: '08:00' }, dataSource: 'seed',
    tags: ['日历', '解禁', '合成演示'],
  },
  {
    id: 'T08', name: '新易盛 · 热榜进入前3（合成演示热度）', description: '热度排名：进入前3名（合成演示热榜快照 EV-DEMO-3，14:30）；冷却60分钟演示冷却中状态。',
    logic: 'AND', conditions: [mkCond('T08-c1', 'hot_rank', T.xys, 'event', '==', 'enter', { mode: 'enter', rank: 3, windowMin: 120 })],
    cooldownMinutes: 60, dedupeWindowMinutes: 1440, recoveryK: 2, quietHours: { enabled: false, start: '22:00', end: '08:00' }, dataSource: 'seed',
    tags: ['热度', '热榜', '合成演示'],
  },
  {
    id: 'T09', name: '创业板指 · 单日跌超2%且成交额较20日均值萎缩10%', description: 'AND组合（真实指数历史）：创业板指 -3.40%，成交额较20日均值 -10.49%（0.90倍）。',
    logic: 'AND', conditions: [
      mkCond('T09-c1', 'price_change_pct', T.cyb, '1d', '<=', -2, {}),
      mkCond('T09-c2', 'amount_ratio', T.cyb, '1d', '<=', 0.9, {}),
    ],
    cooldownMinutes: 30, dedupeWindowMinutes: 1440, recoveryK: 2, quietHours: { enabled: false, start: '22:00', end: '08:00' }, dataSource: 'seed',
    tags: ['组合条件', 'AND', '指数'],
  },
  {
    id: 'T10', name: '沪深300 · 单日跌超2%且成交额放大20%（未触发示例）', description: 'AND组合（真实指数历史）：沪深300 -0.78%、成交额较20日均值 0.89倍，两条均未满足 → 展示未触发解释。',
    logic: 'AND', conditions: [
      mkCond('T10-c1', 'price_change_pct', T.hs300, '1d', '<=', -2, {}),
      mkCond('T10-c2', 'amount_ratio', T.hs300, '1d', '>=', 1.2, {}),
    ],
    cooldownMinutes: 30, dedupeWindowMinutes: 1440, recoveryK: 2, quietHours: { enabled: false, start: '22:00', end: '08:00' }, dataSource: 'seed',
    tags: ['组合条件', 'AND', '未触发解释'],
  },
  {
    id: 'T11', name: '常山北明 · 量比≥1.5（量能放大）', description: '量比 = 当日成交量 ÷ 前5日均量（2026-12-22 为 1.56 倍，与种子 indicators.vol_ratio5 一致）。',
    logic: 'AND', conditions: [mkCond('T11-c1', 'volume_ratio', T.csw, '1d', '>=', 1.5, {})],
    cooldownMinutes: 30, dedupeWindowMinutes: 1440, recoveryK: 2, quietHours: { enabled: false, start: '22:00', end: '08:00' }, dataSource: 'seed',
    tags: ['量比', '量能'],
  },
  {
    id: 'T12', name: '常山北明 · 30秒急跌≥2% 连续2次确认（pending 防抖演示）', description: 'pending→firing 防抖演示：09:31:15 首次满足进入“待确认 1/2”，09:31:18 连续第 2 次满足才触发；演示 forCount=2、交易时段控制与状态时间线。',
    logic: 'AND', conditions: [mkCond('T12-c1', 'fast_drop', T.csw, '30s', '>=', 2, { windowSec: 30 })],
    cooldownMinutes: 15, dedupeWindowMinutes: 60, recoveryK: 2, forCount: 2, maxTriggersPerDay: 5,
    repeatPolicy: 'every', sessionOnly: 'trading_hours', expiresAt: '', notifyChannel: 'inbox',
    quietHours: { enabled: false, start: '22:00', end: '08:00' }, dataSource: 'seed',
    tags: ['pending 防抖', 'forCount=2', '30秒模拟重放'],
  },
];

/* =========================================================================
 * 9b. 投资者模板库（10+，每条带 why / limitations / notAdvice，不直接生效）
 * 借鉴：Sequoia-X 策略形态、PanWatch 频率控制、UnusualVolumeDetector 中位量基线
 * ========================================================================= */
const NOT_ADVICE = '仅作监控提醒线索，不构成任何买卖建议、荐股或收益承诺。';
function tplRule(id, name, desc, logic, conditions, overrides = {}) {
  return {
    id, name, description: desc, logic, conditions,
    cooldownMinutes: overrides.cooldownMinutes ?? 15,
    dedupeWindowMinutes: overrides.dedupeWindowMinutes ?? 120,
    recoveryK: overrides.recoveryK ?? 2,
    quietHours: overrides.quietHours || { enabled: false, start: '22:00', end: '08:00' },
    dataSource: 'seed',
    forCount: overrides.forCount ?? 1,
    maxTriggersPerDay: overrides.maxTriggersPerDay ?? 0,
    expiresAt: overrides.expiresAt ?? '',
    repeatPolicy: overrides.repeatPolicy ?? 'every',
    sessionOnly: overrides.sessionOnly ?? 'any',
    notifyChannel: overrides.notifyChannel ?? 'inbox',
  };
}
export const TEMPLATES = [
  {
    id: 'TPL-LIMIT-UP', category: '涨跌停', name: '涨停观察（触板提醒）',
    why: '涨停常意味着资金集中关注与情绪极值，提醒你复核公告/基本面与封单强度，而不是追高。',
    limitations: '种子无交易所官方涨跌停池，这里用涨幅达到板块幅度（主板10%/创业板·科创板20%/北交所30%）作代理；仅收盘快照口径，非盘中实时封板。',
    notAdvice: NOT_ADVICE,
    rule: tplRule('TPL-LIMIT-UP', '涨停观察（触板提醒）', '收盘涨幅达到板块涨停幅度（代理口径）。', 'AND',
      [mkCond('c1', 'limit_up', T.csw, '1d', '==', true, {})],
      { cooldownMinutes: 30, maxTriggersPerDay: 2, repeatPolicy: 'once_per_day', sessionOnly: 'trading_day', notifyChannel: 'feishu' }),
  },
  {
    id: 'TPL-LIMIT-DOWN', category: '涨跌停', name: '跌停风险（封跌停提醒）',
    why: '跌停意味着抛压极值与流动性骤降，提醒你关注持仓风险与次日开板情况。',
    limitations: '同样为涨跌幅代理口径；不区分一字跌停与盘中跌停，也不判断是否会开板。',
    notAdvice: NOT_ADVICE,
    rule: tplRule('TPL-LIMIT-DOWN', '跌停风险（封跌停提醒）', '收盘跌幅达到板块跌停幅度（代理口径）。', 'AND',
      [mkCond('c1', 'limit_down', T.zjxc, '1d', '==', true, {})],
      { cooldownMinutes: 30, maxTriggersPerDay: 2, repeatPolicy: 'once_per_day', sessionOnly: 'trading_day', notifyChannel: 'email' }),
  },
  {
    id: 'TPL-30S-DROP-CONFIRM', category: '短时急跌', name: '30秒急跌≥2%（连续2次确认）',
    why: '30 秒级急跌可用于捕捉瞬时流动性冲击；连续 2 次确认（pending 防抖）降低单笔异常成交的误报。',
    limitations: '30 秒逐笔为明确标注的模拟重放数据（种子仅覆盖常山北明 09:31:00–09:31:33），不代表真实逐笔行情；仅作回放演示。',
    notAdvice: NOT_ADVICE,
    rule: tplRule('TPL-30S-DROP-CONFIRM', '30秒急跌≥2%（连续2次确认）', '30秒窗口自高点回撤≥2%，连续2次调度满足才触发。', 'AND',
      [mkCond('c1', 'fast_drop', T.csw, '30s', '>=', 2, { windowSec: 30 })],
      { forCount: 2, cooldownMinutes: 15, maxTriggersPerDay: 5, sessionOnly: 'trading_hours', notifyChannel: 'inbox' }),
  },
  {
    id: 'TPL-1M-DROP-CONFIRM', category: '短时急跌', name: '1分钟急跌≥2%（连续2次确认）',
    why: '1 分钟急跌基于真实分钟 K 线回放，连续 2 次确认可过滤单分钟噪声，适合盯盘时提示快速回撤。',
    limitations: '种子仅含 2026-12-22 一天分钟 K 线，回放而非实时；急跌不等于会继续下跌，不构成买卖信号。',
    notAdvice: NOT_ADVICE,
    rule: tplRule('TPL-1M-DROP-CONFIRM', '1分钟急跌≥2%（连续2次确认）', '1分钟跌幅≥2%，连续2次满足才触发。', 'AND',
      [mkCond('c1', 'fast_drop', T.csw, '1m', '>=', 2, { windowMin: 1 })],
      { forCount: 2, cooldownMinutes: 5, maxTriggersPerDay: 5, sessionOnly: 'trading_hours', notifyChannel: 'feishu' }),
  },
  {
    id: 'TPL-HIGH-TURNOVER', category: '换手量能', name: '高换手≥20%（筹码剧烈交换）',
    why: '换手率显著抬升说明筹码交换剧烈、分歧加大，值得复核量价与公告。',
    limitations: '高换手既可能出现在突破也可能出现在出货，仅提示分歧加大，不判断方向；阈值按板块与流通盘差异较大，需自行调整。',
    notAdvice: NOT_ADVICE,
    rule: tplRule('TPL-HIGH-TURNOVER', '高换手≥20%（筹码剧烈交换）', '当日换手率≥20%，每日最多3次。', 'AND',
      [mkCond('c1', 'turnover_rate', T.hstc, '1d', '>=', 20, {})],
      { cooldownMinutes: 30, maxTriggersPerDay: 3, repeatPolicy: 'once_per_day', sessionOnly: 'trading_day', expiresAt: '2027-01-31 15:00', notifyChannel: 'inbox' }),
  },
  {
    id: 'TPL-VOLUME-MEDIAN-5X', category: '换手量能', name: '量能≥前20日中位量×5（异常放量）',
    why: '用前 20 个交易日成交量中位数作基线，避免均值被单日极端量拉偏；≥5 倍提示异常放量，值得核对消息与资金。',
    limitations: '中位量基线来自历史日 K；放量可能伴随利好也可能是恐慌抛售，不判断涨跌；低流动性小盘股噪音更大。',
    notAdvice: NOT_ADVICE,
    rule: tplRule('TPL-VOLUME-MEDIAN-5X', '量能≥前20日中位量×5（异常放量）', '当日成交量 ÷ 前20日成交量中位数 ≥ 5 倍。', 'AND',
      [mkCond('c1', 'volume_median_ratio', T.csw, '1d', '>=', 5, { baselineDays: 20 })],
      { cooldownMinutes: 60, maxTriggersPerDay: 2, repeatPolicy: 'once_per_day', sessionOnly: 'trading_day', notifyChannel: 'email' }),
  },
  {
    id: 'TPL-MA20-60-GOLDEN', category: '技术指标', name: 'MA20 上穿 MA60（金叉观察）',
    why: '中期均线金叉常被用作趋势转强的观察线索，提醒复核量能配合与基本面。',
    limitations: '均线为滞后指标，震荡市假信号多；仅作提醒线索，不构成买入建议，也不保证趋势延续。',
    notAdvice: NOT_ADVICE,
    rule: tplRule('TPL-MA20-60-GOLDEN', 'MA20 上穿 MA60（金叉观察）', '快线 MA20 上穿慢线 MA60。', 'AND',
      [mkCond('c1', 'ma_cross', T.zjxc, '1d', '==', true, { fast: 20, slow: 60, direction: 'golden' })],
      { cooldownMinutes: 60, maxTriggersPerDay: 1, repeatPolicy: 'once_per_day', sessionOnly: 'trading_day', notifyChannel: 'inbox' }),
  },
  {
    id: 'TPL-MA20-60-DEAD', category: '技术指标', name: 'MA20 下穿 MA60（死叉观察）',
    why: '中期均线死叉提示趋势可能转弱，用于提醒复核仓位风险而非机械卖出。',
    limitations: '均线滞后、震荡市易反复；不构成卖出建议。',
    notAdvice: NOT_ADVICE,
    rule: tplRule('TPL-MA20-60-DEAD', 'MA20 下穿 MA60（死叉观察）', '快线 MA20 下穿慢线 MA60。', 'AND',
      [mkCond('c1', 'ma_cross', T.zjxc, '1d', '==', true, { fast: 20, slow: 60, direction: 'dead' })],
      { cooldownMinutes: 60, maxTriggersPerDay: 1, repeatPolicy: 'once_per_day', sessionOnly: 'trading_day', notifyChannel: 'inbox' }),
  },
  {
    id: 'TPL-KDJ-DEAD-CROSS', category: '技术指标', name: 'KDJ 死叉 / 超买回落观察',
    why: 'KDJ(9,3,3) 死叉与超买区间回落可提示短线情绪降温，适合复核短线节奏。',
    limitations: 'KDJ 短周期噪音大，超买可继续超买；仅作提醒线索，不构成买卖信号。',
    notAdvice: NOT_ADVICE,
    rule: tplRule('TPL-KDJ-DEAD-CROSS', 'KDJ 死叉 / 超买回落观察', 'KDJ K 线死叉（K 下穿 D）。', 'AND',
      [mkCond('c1', 'kdj_cross', T.hstc, '1d', '==', true, { direction: 'dead' })],
      { forCount: 2, cooldownMinutes: 60, maxTriggersPerDay: 1, repeatPolicy: 'once_per_day', sessionOnly: 'trading_day', notifyChannel: 'inbox' }),
  },
  {
    id: 'TPL-MACD-HIST-POS', category: '技术指标', name: 'MACD 柱体翻红（动能转正）',
    why: 'MACD(12,26,9) 柱体由负转正，提示下跌动能收敛，可复核量价是否配合。',
    limitations: 'MACD 滞后且震荡市假信号多；翻红不代表必然上涨，不构成买入建议。',
    notAdvice: NOT_ADVICE,
    rule: tplRule('TPL-MACD-HIST-POS', 'MACD 柱体翻红（动能转正）', 'MACD HIST 由 ≤0 转 >0。', 'AND',
      [mkCond('c1', 'macd_hist_flip', T.hstc, '1d', '==', true, { to: 'positive' })],
      { cooldownMinutes: 60, maxTriggersPerDay: 2, repeatPolicy: 'once_per_day', sessionOnly: 'trading_day', notifyChannel: 'inbox' }),
  },
  {
    id: 'TPL-MACD-HIST-NEG', category: '技术指标', name: 'MACD 柱体翻绿（动能转弱）',
    why: 'MACD 柱体由正转负，提示上涨动能衰减，用于风险复核提醒。',
    limitations: '滞后指标，可能刚翻绿就反弹；不构成卖出建议。',
    notAdvice: NOT_ADVICE,
    rule: tplRule('TPL-MACD-HIST-NEG', 'MACD 柱体翻绿（动能转弱）', 'MACD HIST 由 ≥0 转 <0。', 'AND',
      [mkCond('c1', 'macd_hist_flip', T.hstc, '1d', '==', true, { to: 'negative' })],
      { cooldownMinutes: 60, maxTriggersPerDay: 2, repeatPolicy: 'once_per_day', sessionOnly: 'trading_day', notifyChannel: 'feishu' }),
  },
  {
    id: 'TPL-BREAKOUT-20D', category: '突破回撤', name: '20日新高突破观察',
    why: '现价突破前 20 个交易日最高价，常被用作趋势延续/放量突破的观察线索。',
    limitations: '突破可能是假突破；种子仅收盘口径；不构成追高建议，需结合量能与基本面。',
    notAdvice: NOT_ADVICE,
    rule: tplRule('TPL-BREAKOUT-20D', '20日新高突破观察', '收盘价突破前 20 日最高价（不含当日）。', 'AND',
      [mkCond('c1', 'breakout_high', T.xys, '1d', '==', true, { days: 20 })],
      { cooldownMinutes: 60, maxTriggersPerDay: 1, repeatPolicy: 'once_per_day', sessionOnly: 'trading_day', notifyChannel: 'inbox' }),
  },
  {
    id: 'TPL-DRAWDOWN-20D', category: '突破回撤', name: '距20日高点回撤≥15%',
    why: '从近 20 日高点明显回撤，提示趋势破坏或超跌关注，便于复核风险与基本面变化。',
    limitations: '回撤不等于见底，也可能继续下跌；不是抄底信号。',
    notAdvice: NOT_ADVICE,
    rule: tplRule('TPL-DRAWDOWN-20D', '距20日高点回撤≥15%', '现价较近 20 日最高价回撤≥15%。', 'AND',
      [mkCond('c1', 'drawdown_high', T.csw, '1d', '>=', 15, { days: 20 })],
      { cooldownMinutes: 60, maxTriggersPerDay: 1, repeatPolicy: 'once_per_day', sessionOnly: 'trading_day', notifyChannel: 'email' }),
  },
  {
    id: 'TPL-EVENT-EARNINGS', category: '事件日历', name: '业绩预告公告事件提醒',
    why: '业绩预告可能显著改变盈利预期，提醒及时阅读公告原文而非依赖传闻。',
    limitations: '事件源为合成演示（EV-DEMO-1，2026-12-23 16:00），非真实公告；回看窗口内重复公告仅提醒一次。',
    notAdvice: NOT_ADVICE,
    rule: tplRule('TPL-EVENT-EARNINGS', '业绩预告公告事件提醒', '匹配合成演示业绩预告公告事件。', 'AND',
      [mkCond('c1', 'event_announcement', T.zjxc, 'event', '==', true, { category: 'earnings', withinMin: 1440 })],
      { cooldownMinutes: 60, dedupeWindowMinutes: 1440, maxTriggersPerDay: 2, expiresAt: '2026-12-31 23:59', notifyChannel: 'feishu' }),
  },
  {
    id: 'TPL-CALENDAR-UNLOCK', category: '事件日历', name: '限售解禁日历提醒（未来5天）',
    why: '限售股解禁可能增加潜在供给，提前提醒便于复核解禁规模与股东结构。',
    limitations: '日历为合成演示（EV-DEMO-2），非真实解禁公告；仅按种子日历匹配。',
    notAdvice: NOT_ADVICE,
    rule: tplRule('TPL-CALENDAR-UNLOCK', '限售解禁日历提醒（未来5天）', '未来 5 天内出现限售解禁日历事件。', 'AND',
      [mkCond('c1', 'event_calendar', T.hwj, 'event', '==', true, { category: 'unlock', withinDays: 5 })],
      { cooldownMinutes: 60, dedupeWindowMinutes: 4320, maxTriggersPerDay: 1, repeatPolicy: 'once', expiresAt: '2026-12-31 23:59', notifyChannel: 'email' }),
  },
  {
    id: 'TPL-HOT-RANK-ENTER', category: '热度', name: '热榜进入前3名',
    why: '进入热榜前列说明关注度骤升，可用于提示情绪与拥挤度，而非作为买入依据。',
    limitations: '热度源为合成演示快照（EV-DEMO-3），prevRank 为合成附加值，不代表真实热榜；高热度也可能意味着追高风险。',
    notAdvice: NOT_ADVICE,
    rule: tplRule('TPL-HOT-RANK-ENTER', '热榜进入前3名', '热榜排名进入前 3（合成演示热度源）。', 'AND',
      [mkCond('c1', 'hot_rank', T.xys, 'event', '==', 'enter', { mode: 'enter', rank: 3, windowMin: 120 })],
      { cooldownMinutes: 60, maxTriggersPerDay: 3, notifyChannel: 'feishu' }),
  },
  {
    id: 'TPL-COMBO-INDEX-DROP', category: '组合', name: '沪深300跌2%且成交额放大20%',
    why: '指数下跌同时成交额放大，提示市场恐慌抛压或放量下挫，适合作为风险复核组合条件。',
    limitations: '真实指数历史回放；2026-12-22 沪深300 未满足（-0.78%、成交额0.89倍），用于演示“未触发逐条解释”；不预测后市。',
    notAdvice: NOT_ADVICE,
    rule: tplRule('TPL-COMBO-INDEX-DROP', '沪深300跌2%且成交额放大20%', '沪深300 日跌幅≤-2% 且成交额较20日均值≥1.2倍。', 'AND',
      [
        mkCond('c1', 'price_change_pct', T.hs300, '1d', '<=', -2, {}),
        mkCond('c2', 'amount_ratio', T.hs300, '1d', '>=', 1.2, {}),
      ],
      { cooldownMinutes: 60, maxTriggersPerDay: 1, repeatPolicy: 'once_per_day', sessionOnly: 'trading_day', expiresAt: '2027-03-31 15:00', notifyChannel: 'inbox' }),
  },
];

/* =========================================================================
 * 10. 调度与状态机
 * ========================================================================= */

export function flattenConditions(conditions, out = []) {
  for (const c of conditions || []) {
    if (c.type === 'group') flattenConditions(c.conditions, out);
    else out.push(c);
  }
  return out;
}

export function taskProfile(rule) {
  const leaves = flattenConditions(rule.conditions);
  const tf = new Set(leaves.map((c) => c.timeframe));
  const types = new Set(leaves.map((c) => c.type));
  const has30s = tf.has('30s');
  const has1m = tf.has('1m');
  const has1d = tf.has('1d');
  const hasEvent = [...types].some((t) => ['event_announcement', 'event_calendar', 'hot_rank'].includes(t)) || tf.has('event');
  const hasHot = types.has('hot_rank');
  const hasMarket = types.has('market_breadth');
  let mode;
  if (has30s && !has1d && !hasEvent && !hasMarket && !has1m) mode = 'tick_replay';
  else if (has1m && !has30s && !has1d && !hasEvent && !hasMarket) mode = 'minute_replay';
  else mode = 'close_and_events';
  return { leaves, has30s, has1m, has1d, hasEvent, hasHot, hasMarket, mode };
}

export function dueAtSlot(rule, slot) {
  const p = taskProfile(rule);
  if (!slot) return false;
  if (slot.kind === 'tick') return p.mode === 'tick_replay';
  if (slot.kind === 'minute') return p.mode === 'minute_replay';
  if (slot.kind === 'event_minute') {
    if (p.mode === 'minute_replay') return true;
    if (p.hasHot) return true;
    return false;
  }
  if (slot.kind === 'close') {
    if (p.mode === 'tick_replay') return false;
    if (p.mode === 'minute_replay') return false;
    return true;
  }
  if (slot.kind === 'event') {
    // 事件时点：全部任务复核（行情数据自然过期 → 展示过期降级；纯事件任务可正常评估）
    return true;
  }
  return false;
}

export function scheduleLabel(rule) {
  const p = taskProfile(rule);
  if (p.mode === 'tick_replay') return '交易时段 · 30秒逐笔重放（模拟）逐时点';
  if (p.mode === 'minute_replay') return '交易时段 · 每1分钟（09:32–15:00 分钟K线回放）';
  if (p.hasEvent && !p.has1d && !p.has1m) return '事件到达 + 收盘后 15:00 + 后续事件日 16:00/09:30';
  if (p.leaves.length === 1 && p.has1d) return '收盘后 15:00 日线评估 + 后续事件日复核';
  return '收盘后 15:00 + 事件到达 + 后续事件日复核';
}

export function nextRunSlot(task, timeline, cursor) {
  if (task.paused) return null;
  const rule = getCurrentRule(task);
  for (let i = cursor + 1; i < timeline.length; i++) {
    if (dueAtSlot(rule, timeline[i])) return timeline[i];
  }
  return null;
}

export function getCurrentRule(task) {
  return task.versions[task.versions.length - 1].rule;
}

export function getCurrentVersion(task) {
  return task.versions[task.versions.length - 1].version;
}

/** 稳定短指纹（FNV-1a 32-bit → 8 位 hex），保留可读要素指纹并展示 hash 便于收件箱/审计引用 */
export function hashFingerprint(str) {
  let h = 0x811c9dc5;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `#${h.toString(16).padStart(8, '0')}`;
}

/** 解析 expiresAt（YYYY-MM-DD 默认当日 23:59，或 YYYY-MM-DD HH:mm，UTC+8）；空则不过期 */
export function parseExpiresAt(expiresAt) {
  if (!expiresAt) return null;
  const s = String(expiresAt).trim();
  const m = s.match(EXPIRES_AT_RE);
  if (!m) return null;
  if (!validCalendarParts(Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4] ?? 23), Number(m[5] ?? 59))) return null;
  const ts = /^\d{4}-\d{2}-\d{2}$/.test(s) ? cnTime(`${s} 23:59`) : cnTime(s);
  return Number.isFinite(ts) ? ts : null;
}

export function isRuleExpired(rule, nowTs) {
  const exp = parseExpiresAt(rule?.expiresAt);
  return exp != null && nowTs >= exp;
}

/** 时段控制：any / trading_day（种子交易日历）/ trading_hours（UTC+8 09:30–11:30、13:00–15:00，收盘评估时点放行） */
export function checkSession(rule, slot, seed) {
  const mode = rule?.sessionOnly || 'any';
  if (mode === 'any') return { allowed: true, mode, label: '不限时段' };
  if (!slot) return { allowed: true, mode, label: mode };
  const date = fmtTime(slot.ts).slice(0, 10);
  const tradingDays = seed?.trading_days || [];
  const isTradingDay = tradingDays.includes(date);
  const d = new Date(slot.ts + CN_OFFSET_MS);
  const minutes = d.getUTCHours() * 60 + d.getUTCMinutes();
  if (mode === 'trading_day') {
    if (isTradingDay) return { allowed: true, mode, label: '仅交易日全天' };
    return { allowed: false, mode, label: '仅交易日全天', detail: `${date} 不在种子交易日历（${tradingDays[0] || '—'} ~ ${tradingDays[tradingDays.length - 1] || '—'}）中` };
  }
  if (mode === 'trading_hours') {
    const inHours = (minutes >= 9 * 60 + 30 && minutes <= 11 * 60 + 30) || (minutes >= 13 * 60 && minutes <= 15 * 60);
    if (isTradingDay && (slot.kind === 'close' || inHours)) return { allowed: true, mode, label: '仅交易时段' };
    return { allowed: false, mode, label: '仅交易时段', detail: `${fmtTime(slot.ts)} 不在交易时段（交易日 09:30–11:30 / 13:00–15:00）或非种子交易日（${date}）` };
  }
  return { allowed: true, mode, label: String(mode) };
}

/** 每日触发配额（按 UTC+8 自然日计数，跨日自动重置；max=0 表示不限制） */
export function getDailyQuota(state, task, nowTs, ruleIn) {
  const rule = ruleIn || getCurrentRule(task);
  const max = Math.max(0, Math.floor(Number(rule?.maxTriggersPerDay ?? 0)));
  const date = fmtTime(nowTs).slice(0, 10);
  const used = (state.triggers || []).filter((t) => t.taskId === task.id && fmtTime(t.ts).slice(0, 10) === date).length;
  const unlimited = max === 0;
  const remaining = unlimited ? null : Math.max(0, max - used);
  return { date, max, used, unlimited, remaining, exceeded: !unlimited && used >= max };
}

export const CHANNEL_LABELS = { inbox: '站内通知', feishu: '飞书（模拟）', email: '邮件（模拟）' };
const NOTIFICATION_DISCLAIMER = '仅提醒，不构成投资建议；不荐股、不预测、不执行交易。';

export function lifecycleOfStatus(status) {
  if (status === 'pending') return 'pending';
  if (status === 'triggered') return 'triggered';
  if (status === 'cooldown') return 'cooldown';
  if (status === 'recovered') return 'recovered';
  if (status === 'paused') return 'paused';
  if (status === 'expired') return 'expired';
  if (String(status).startsWith('degraded') || status === 'inhibited') return 'inhibited';
  return 'monitoring';
}

export function recordTransition(state, task, from, to, meta = {}) {
  if (!state.transitions) state.transitions = [];
  if (!state.counters) state.counters = {};
  const fromLc = lifecycleOfStatus(from);
  const toLc = lifecycleOfStatus(to);
  if (fromLc === toLc && !meta.force) return null;
  const id = `ST-${String(state.counters.transition = (state.counters.transition || 0) + 1).padStart(5, '0')}`;
  const rec = {
    id, taskId: task.id, taskName: task.name,
    from: fromLc, to: toLc, fromRaw: from, toRaw: to,
    ts: meta.ts ?? null,
    timeLabel: meta.timeLabel || (meta.ts != null ? fmtTime(meta.ts) : '—'),
    version: meta.version ?? (task.versions ? getCurrentVersion(task) : null),
    asOf: meta.asOf || meta.timeLabel || '',
    reason: meta.reason || '',
    runId: meta.runId || null, triggerId: meta.triggerId || null,
  };
  state.transitions.push(rec);
  return rec;
}

function trackLifecycle(state, task, newStatus, meta = {}) {
  const newLc = lifecycleOfStatus(newStatus);
  const prevLc = task.lifecycle || 'monitoring';
  if (prevLc !== newLc) {
    recordTransition(state, task, prevLc, newStatus, meta);
    task.lifecycle = newLc;
  }
}

function explanationShort(s, max = 160) {
  const str = String(s || '');
  return str.length > max ? `${str.slice(0, max)}…` : str;
}

function nextNotificationId(state) {
  if (!state.counters) state.counters = {};
  return `NT-${String(state.counters.notification = (state.counters.notification || 0) + 1).padStart(4, '0')}`;
}

function nowTsOfState(state, seed) {
  if (state.cursor >= 0) {
    try {
      const tl = buildTimeline(seed);
      if (tl[state.cursor]) return { ts: tl[state.cursor].ts, label: fmtTime(tl[state.cursor].ts) };
    } catch (e) { /* ignore */ }
  }
  const ts = cnTime(`${seed.meta.as_of} 09:30`);
  return { ts, label: fmtTime(ts) };
}

export function notificationDeliveryLabel(status) {
  return ({
    delivered: '已送达（站内）',
    simulated_delivered: '已送达（模拟渠道）',
    queued_quiet: '静默排队（待静默结束）',
    failed: '送达失败（模拟）',
    active: '数据健康提醒（进行中）',
    resolved: '已解除',
  })[status] || status;
}

/** 新建一条站内/模拟渠道通知（静默时段进入排队 queued_quiet） */
export function pushNotification(state, payload) {
  if (!state.notifications) state.notifications = [];
  const id = payload.id || nextNotificationId(state);
  const channel = NOTIFY_CHANNELS.includes(payload.channel) ? payload.channel : 'inbox';
  const deliveryStatus = payload.deliveryStatus || (channel === 'inbox' ? 'delivered' : 'simulated_delivered');
  const n = {
    id, category: payload.category || 'trigger',
    ts: payload.ts ?? null, timeLabel: payload.timeLabel || '—',
    taskId: payload.taskId || null, taskName: payload.taskName || '',
    ruleVersion: payload.ruleVersion ?? null,
    triggerId: payload.triggerId || null,
    fingerprint: payload.fingerprint || '',
    fingerprintHash: payload.fingerprintHash || (payload.fingerprint ? hashFingerprint(payload.fingerprint) : ''),
    type: payload.type || '', target: payload.target || '',
    channel, channelLabel: CHANNEL_LABELS[channel] || channel,
    deliveryStatus, deliveryLabel: notificationDeliveryLabel(deliveryStatus),
    read: !!payload.read, muted: !!payload.muted,
    quietQueued: !!payload.quietQueued,
    title: payload.title || '', summary: payload.summary || '',
    asOf: payload.asOf || '', sourceKind: payload.sourceKind || '',
    disclaimer: NOTIFICATION_DISCLAIMER,
    resolvedAt: null,
  };
  state.notifications.push(n);
  return n;
}

export function sendTestNotification(state, seed, channel = 'inbox', message = '') {
  const ch = NOTIFY_CHANNELS.includes(channel) ? channel : 'inbox';
  const { ts, label } = nowTsOfState(state, seed);
  const fp = `test|${ch}|${label}|${(state.notifications || []).length + 1}`;
  return pushNotification(state, {
    category: 'test', ts, timeLabel: label, taskId: null, taskName: '通知渠道测试',
    fingerprint: fp, fingerprintHash: hashFingerprint(fp), channel: ch,
    deliveryStatus: ch === 'inbox' ? 'delivered' : 'simulated_delivered',
    title: `发送测试通知（${CHANNEL_LABELS[ch]}）`,
    summary: message || `这是一条${CHANNEL_LABELS[ch]}测试通知：渠道连通性正常。实际场景中触发会带指纹、规则版本、as-of 与逐条件解释。`,
    asOf: label, sourceKind: '通知中心测试',
  });
}

export function markNotificationRead(state, id, read = true) {
  const n = (state.notifications || []).find((x) => x.id === id);
  if (!n) return null;
  n.read = !!read;
  return n;
}

export function markAllNotificationsRead(state) {
  let c = 0;
  for (const n of state.notifications || []) { if (!n.read) { n.read = true; c++; } }
  return c;
}

export function toggleNotificationMute(state, id) {
  const n = (state.notifications || []).find((x) => x.id === id);
  if (!n) return null;
  n.muted = !n.muted;
  return n;
}

export function getNotificationStats(state) {
  const list = state.notifications || [];
  const byChannel = { inbox: 0, feishu: 0, email: 0 };
  for (const n of list) { if (byChannel[n.channel] != null) byChannel[n.channel]++; }
  return {
    total: list.length,
    unread: list.filter((n) => !n.read && n.deliveryStatus !== 'resolved').length,
    queued: list.filter((n) => n.deliveryStatus === 'queued_quiet').length,
    muted: list.filter((n) => n.muted).length,
    dataHealth: list.filter((n) => n.category === 'data_health' && n.deliveryStatus !== 'resolved').length,
    byChannel,
  };
}

const HEALTH_NOTIFY_LABEL = { stale: '数据源过期', conflict: '数据源冲突', api_failed: '接口失败', partial: '字段缺失/部分失败' };

/** 数据源降级时生成/保留数据健康提醒；恢复后标记 resolved */
export function ensureHealthNotification(state, seed, timelineIn) {
  if (!state.notifications) state.notifications = [];
  const health = getDataHealth(state, seed, timelineIn);
  const activeOnes = state.notifications.filter((n) => n.category === 'data_health' && n.deliveryStatus !== 'resolved');
  if (health.status === 'healthy') {
    for (const n of activeOnes) { n.deliveryStatus = 'resolved'; n.resolvedAt = health.nowLabel; }
    return null;
  }
  const reason = HEALTH_NOTIFY_LABEL[health.status] || health.label;
  const fp = `health|${health.status}|${health.asOf}`;
  let existing = activeOnes.find((n) => n.healthStatus === health.status);
  if (existing) {
    existing.summary = health.detail;
    existing.lastSeen = health.nowLabel;
    return existing;
  }
  const { ts, label } = nowTsOfState(state, seed);
  existing = pushNotification(state, {
    category: 'data_health', ts, timeLabel: label,
    taskName: `数据健康提醒 · ${reason}`,
    fingerprint: fp, fingerprintHash: hashFingerprint(fp),
    channel: 'inbox', deliveryStatus: 'active',
    title: `被抑制原因：${reason} —— 依赖该数据源的价格/指标提醒已抑制，仅保留本数据健康提醒`,
    summary: `${health.detail}；主备切换/降级策略：fail-closed，不触发。影响任务：${state.tasks.filter((t) => t.inhibited || t.lastDegraded).length} 个。`,
    asOf: health.asOf, sourceKind: '数据健康检查',
  });
  existing.healthStatus = health.status;
  return existing;
}

export function getTaskStatus(task, nowTs) {
  if (task.paused) return 'paused';
  const rule = task.versions && task.versions.length ? getCurrentRule(task) : null;
  if (rule && isRuleExpired(rule, nowTs)) return 'expired';
  if (task.lastDegraded) return `degraded_${task.lastDegraded.type}`;
  if (task.stateFlag === 'pending') return 'pending';
  if (task.stateFlag === 'triggered' && task.triggeredAt === nowTs) return 'triggered';
  if (task.stateFlag === 'triggered' && task.cooldownUntil && task.cooldownUntil > nowTs) return 'cooldown';
  if (task.stateFlag === 'triggered') return 'triggered';
  if (task.stateFlag === 'recovered') return 'recovered';
  return 'monitoring';
}

/** 兼容旧语义的显式生命周期状态：degraded_* 统一标为 inhibited（已抑制） */
export function getLifecycleState(task, nowTs) {
  return lifecycleOfStatus(getTaskStatus(task, nowTs));
}

function buildTaskRecord(opts) {
  const rule = normalizeRuleDefaults(deepClone(opts.rule));
  return {
    id: opts.id,
    name: opts.name || rule.name || `监控 ${opts.id}`,
    description: opts.description || '',
    tags: opts.tags || [],
    preset: !!opts.preset,
    versions: [{ version: 1, createdAtLabel: opts.nowLabel, note: opts.note || '初始版本', rule, diffFromPrev: [] }],
    paused: false,
    stateFlag: 'monitoring',
    status: 'monitoring',
    lifecycle: 'monitoring',
    cooldownUntil: 0,
    triggeredAt: null,
    recoveredAt: null,
    clearStreak: 0,
    pendingCount: 0,
    pendingTotal: Number(rule.forCount ?? 1),
    inhibited: false,
    inhibitionReason: '',
    lastDegraded: null,
    lastTriggerId: null,
    lastTriggerVersion: null,
    lastRunSlot: null,
    lastRun: null,
    nextRunSlot: null,
  };
}

function createTaskFromPreset(preset, seed, nowLabel) {
  const rule = {
    id: preset.id, name: preset.name, description: preset.description, logic: preset.logic, conditions: preset.conditions,
    cooldownMinutes: preset.cooldownMinutes, dedupeWindowMinutes: preset.dedupeWindowMinutes, recoveryK: preset.recoveryK,
    quietHours: preset.quietHours, dataSource: preset.dataSource,
    forCount: preset.forCount ?? 1, maxTriggersPerDay: preset.maxTriggersPerDay ?? 0, expiresAt: preset.expiresAt ?? '',
    repeatPolicy: preset.repeatPolicy ?? 'every', sessionOnly: preset.sessionOnly ?? 'any', notifyChannel: preset.notifyChannel ?? 'inbox',
  };
  return buildTaskRecord({ id: preset.id, name: preset.name, description: preset.description, tags: preset.tags, preset: true, rule, nowLabel, note: '预置初始版本' });
}

export function createInitialState(seed, options = {}) {
  const timeline = options.timeline || buildTimeline(seed);
  const nowLabel = options.nowLabel || `${seed.meta.as_of} 09:30（开盘前）`;
  const tasks = PRESET_RULES.map((p) => createTaskFromPreset(p, seed, nowLabel));
  const state = {
    schemaVersion: 1,
    seedAsOf: seed.meta.as_of,
    createdAtLabel: nowLabel,
    cursor: -1,
    tasks,
    triggers: [],
    recoveries: [],
    events: [],
    complianceEvents: [],
    runs: [],
    notifications: [],
    transitions: [],
    dedupe: {},
    faults: defaultFaults(),
    settings: defaultSettings(),
    counters: { trigger: 1, recovery: 1, run: 1, event: 1, compliance: 1, notification: 1, transition: 1 },
    lastStepLabel: '尚未开始回放',
  };
  if (options.runToClose !== false) {
    const closeSlot = timeline.find((s) => s.kind === 'close');
    if (closeSlot) advanceToSlot(state, seed, closeSlot.index, { timeline });
  }
  return state;
}

function pushEvent(state, type, payload) {
  const id = `EV-${String(state.counters.event++).padStart(4, '0')}`;
  const ev = { id, type, ts: payload.ts ?? null, timeLabel: payload.timeLabel || (payload.ts != null ? fmtTime(payload.ts) : '—'), ...payload };
  state.events.push(ev);
  return ev;
}

export function pushComplianceEvent(state, input, compliance, ts) {
  const id = `CE-${String(state.counters.compliance++).padStart(4, '0')}`;
  const ev = {
    id, input, code: compliance.code, matched: compliance.matched, message: compliance.message,
    ts: ts ?? null, timeLabel: ts != null ? fmtTime(ts) : '实时输入',
    decision: 'refused', note: '未生成规则、未执行交易、未提供荐股/收益承诺/涨跌预测',
  };
  if (!state.complianceEvents) state.complianceEvents = [];
  state.complianceEvents.push(ev);
  return ev;
}

export function getDataHealth(state, seed, timelineIn) {
  const timeline = timelineIn || buildTimeline(seed);
  const slot = state.cursor >= 0 ? timeline[state.cursor] : null;
  const nowTs = slot ? slot.ts : cnTime(`${seed.meta.as_of} 09:30`);
  const f = state.faults || defaultFaults();
  const freshnessMin = Number(state.settings?.freshnessMin ?? 30);
  const marketAsOfTs = cnTime(`${seed.meta.as_of} 15:00`);
  const ageMin = Math.max(0, Math.round((nowTs - marketAsOfTs) / 60000));
  const checks = [];
  // 1) 新鲜度
  const naturalStale = nowTs - marketAsOfTs > freshnessMin * 60000;
  if (f.stale) {
    checks.push({ key: 'freshness', label: '数据新鲜度', status: 'stale', detail: `故障注入：缓存快照延迟约 ${f.staleLagMin ?? 120} 分钟（as-of ${fmtTime(marketAsOfTs)}），过期数据不触发`, suggestion: '重试 / 切源 / 延长等待 / 忽略' });
  } else if (naturalStale) {
    checks.push({ key: 'freshness', label: '数据新鲜度', status: 'stale', detail: `数据 as-of ${fmtTime(marketAsOfTs)}，距评估时点 ${fmtTime(nowTs)} 已 ${ageMin} 分钟 > 阈值 ${freshnessMin} 分钟（无新行情，不触发）`, suggestion: '重试拉取 / 切源 / 延长等待（放宽阈值）/ 忽略' });
  } else {
    checks.push({ key: 'freshness', label: '数据新鲜度', status: 'ok', detail: `as-of ${fmtTime(marketAsOfTs)}，距评估时点 ${ageMin} 分钟 ≤ 阈值 ${freshnessMin} 分钟`, suggestion: '' });
  }
  // 2) 双源一致性
  if (f.conflict) {
    const dev = Number(f.conflictDeviationPct ?? 6);
    const thr = Number(f.conflictThresholdPct ?? state.settings?.conflictThresholdPct ?? 1);
    if (dev > thr) {
      checks.push({ key: 'dual_source', label: '双源一致性', status: 'conflict', detail: `故障注入：源A（公开接口快照）与源B（模拟备用源）价格偏差 ${fmtNum(dev)}% > 阈值 ${fmtNum(thr)}%，冲突标的：${f.conflictTarget === 'all' ? '观察池股票' : f.conflictTarget}，标记待确认`, suggestion: '切源复核两源数值 / 重试双源校验 / 延长等待确认 / 忽略' });
    } else {
      checks.push({ key: 'dual_source', label: '双源一致性', status: 'ok', detail: `双源偏差 ${fmtNum(dev)}% ≤ 阈值 ${fmtNum(thr)}%（模拟注入未超阈值）`, suggestion: '' });
    }
  } else {
    checks.push({ key: 'dual_source', label: '双源一致性', status: 'ok', detail: '当前仅公开接口种子单源（新浪/东财）；备用源校验待扶摇 Key 或故障注入开启', suggestion: '' });
  }
  // 3) 接口状态
  if (f.apiFailure === 'full') {
    checks.push({ key: 'api', label: '接口状态', status: 'api_failure', detail: '故障注入：行情接口全面失败/超时（模拟），所有行情条件保留 last-known 并降级', suggestion: '重试接口 / 切源（公开接口种子兜底）/ 延长等待 / 忽略' });
  } else if (f.apiFailure === 'partial') {
    checks.push({ key: 'api', label: '接口状态', status: 'partial', detail: '故障注入：分钟/逐笔接口部分失败（模拟），日线快照仍可用', suggestion: '重试分钟接口 / 切源 / 延长等待 / 忽略' });
  } else {
    checks.push({ key: 'api', label: '接口状态', status: 'ok', detail: '最近拉取正常（演示为静态种子，无实时网络请求）', suggestion: '' });
  }
  // 4) 字段完整性
  if (f.missingField) {
    checks.push({ key: 'fields', label: '字段完整性', status: 'partial', detail: `故障注入：字段 ${f.missingField} 缺失，相关条件无法确认并降级（不静默正常）`, suggestion: '重试补全字段 / 切源 / 延长等待 / 忽略' });
  } else {
    checks.push({ key: 'fields', label: '字段完整性', status: 'ok', detail: '核心字段齐全（快照/日K/分钟K/事件演示）', suggestion: '' });
  }
  const statuses = checks.map((c) => c.status);
  let status = 'healthy';
  if (statuses.includes('api_failure')) status = 'api_failed';
  else if (statuses.includes('stale')) status = 'stale';
  else if (statuses.includes('conflict')) status = 'conflict';
  else if (statuses.includes('partial')) status = 'partial';
  const STATUS_LABEL = { healthy: '数据健康', stale: '数据过期降级', conflict: '双源冲突降级', api_failed: '接口失败降级', partial: '部分字段缺失/部分失败' };
  const primaryCheck = checks.find((c) => c.status !== 'ok');
  return {
    status, label: STATUS_LABEL[status],
    detail: primaryCheck ? primaryCheck.detail : `全部检查正常；数据 as-of ${fmtTime(marketAsOfTs)}（静态回放，非实时）`,
    suggestions: primaryCheck ? buildSuggestions(primaryCheck.status === 'partial' ? 'insufficient' : primaryCheck.status) : [],
    checks, asOf: fmtTime(marketAsOfTs), nowLabel: fmtTime(nowTs), ageMin, freshnessMin,
    fuyao: new FuyaoAdapter().status(),
    syntheticFlags: { tick30s: true, events: true, calendar: true, hot: true },
  };
}

/**
 * 源级健康表（借鉴 Sequoia-X / OpenBB / radar）：
 * 每源名称、状态、最后成功、as-of、覆盖率/历史长度预检、降级次数/降级率；
 * 明确主备切换与全部失败 fail-closed 策略；Fuyao 无 Key 不请求不伪造。
 */
export function getSourceHealth(state, seed, timelineIn) {
  const timeline = timelineIn || buildTimeline(seed);
  const health = getDataHealth(state, seed, timeline);
  const f = state.faults || defaultFaults();
  const nowSlot = state.cursor >= 0 ? timeline[state.cursor] : null;
  const nowLabel = nowSlot ? fmtTime(nowSlot.ts) : `${seed.meta.as_of} 09:30`;
  const seedPre = new SeedAdapter(seed).precheck(f);
  const fuyao = new FuyaoAdapter();
  const fyPre = fuyao.precheck();
  const totalRuns = state.runs.length;
  let degradedRuns = 0;
  for (const r of state.runs) {
    if (r.result === 'degraded' || r.result === 'inhibited') degradedRuns++;
  }
  const degradedRate = totalRuns ? Math.round((degradedRuns / totalRuns) * 1000) / 10 : 0;
  const seedStatus = health.status === 'healthy' ? 'healthy' : health.status;
  const STATUS_TEXT = {
    healthy: '正常', stale: '过期降级', conflict: '冲突降级', api_failed: '接口失败（fail-closed）',
    partial: '部分字段缺失/部分失败', not_configured: '未配置（回退主源）', standby: '待命',
  };
  const lastSuccess = seedPre.asOf;
  const failClosedActive = health.status !== 'healthy';
  const rows = [
    {
      key: 'seed', name: 'SeedAdapter · 公开接口种子（主源）', role: '主源',
      status: seedStatus, statusLabel: STATUS_TEXT[seedStatus] || seedStatus,
      lastSuccess: health.status === 'healthy' ? lastSuccess : `最近成功 ${lastSuccess}（当前降级，仅 last-known）`,
      asOf: seedPre.asOf,
      coverage: `股票 ${seedPre.coverage.stocks} · 指数 ${seedPre.coverage.indices} · 日K ${seedPre.coverage.dailyBars} · 分钟K ${seedPre.coverage.minuteBars}`,
      precheck: seedPre.historyCheck.ok ? `历史长度预检通过（最短日K ${seedPre.historyCheck.minDailyBars} ≥ ${seedPre.historyCheck.requiredMinDailyBars}；分钟K ${seedPre.historyCheck.minuteOk ? '充足' : '不足'}）` : '历史长度预检未通过：分钟K/日K 不足',
      fieldsOk: seedPre.fields.ok,
      missingFields: seedPre.fields.missing,
      degradedCount: degradedRuns,
      degradedRate: `${degradedRate}%（${degradedRuns}/${totalRuns} 次运行）`,
      note: seedPre.fields.ok ? '真实公开快照种子；30秒逐笔/事件/日历/热榜为标注合成演示' : `字段缺失：${seedPre.fields.missing.join('、')}`,
      active: true,
    },
    {
      key: 'fuyao', name: 'FuyaoAdapter · 扶摇 MCP/REST（备源）', role: '备源（需 Key）',
      status: fyPre.status, statusLabel: STATUS_TEXT[fyPre.status] || fyPre.status,
      lastSuccess: '—（无 Key 未请求）',
      asOf: '—',
      coverage: fyPre.coverage,
      precheck: fyPre.historyCheck?.note || '无 Key 未拉取',
      fieldsOk: false,
      missingFields: [],
      degradedCount: 0,
      degradedRate: '—（未启用）',
      note: fyPre.configured ? '检测到 FUYAO_API_KEY：可切换，但当前版本未做带 Key 真实联调，仍以种子结果为准' : 'FUYAO_API_KEY 未配置：不发起请求、不伪造扶摇数据；配置后可切换为主源/备源',
      active: false,
    },
    {
      key: 'last_known', name: 'Last-known 缓存 · 最后已知值', role: '降级兜底',
      status: failClosedActive ? 'active_stale' : 'standby',
      statusLabel: failClosedActive ? '降级保留（不可触发）' : '待命（未启用）',
      lastSuccess,
      asOf: seedPre.asOf,
      coverage: '保留最近一次成功快照（字段随故障类型降级）',
      precheck: '降级时仅用于解释与展示，标记 last-known，pass=null，不触发',
      fieldsOk: !f.missingField,
      missingFields: f.missingField ? [f.missingField] : [],
      degradedCount: degradedRuns,
      degradedRate: `${degradedRate}%`,
      note: `当前评估时点 ${nowLabel}；过期/冲突/接口失败时保留最后已知值并显式降级（inhibited），绝不静默正常或用旧值触发`,
      active: failClosedActive,
    },
  ];
  const failClosed = {
    active: failClosedActive,
    policy: 'FAIL_CLOSED',
    chain: '主源（公开接口种子）→ 备源（扶摇 MCP/REST，无 Key 不可用）→ last-known（标 stale，不触发）→ 全部失败 fail-closed',
    detail: failClosedActive
      ? `当前健康状态：${health.label}。主源异常时不会用旧值或未来值触发；降级任务标记 inhibited 并只保留数据健康提醒（fail-closed）。`
      : '当前主源正常；若主源失败将依次尝试备源（需 FUYAO_API_KEY）与 last-known（带 stale 标记且不触发）；全部失败时 fail-closed，宁可不触发也不误报。',
  };
  return {
    rows, failClosed, totalRuns, degradedRuns, degradedRate,
    precheck: seedPre, fuyaoPrecheck: fyPre,
    main: rows[0], backup: rows[1], fallback: rows[2],
    status: health.status, label: health.label, asOf: health.asOf, nowLabel,
  };
}

function buildFingerprint(evalRes, rule, version, taskId) {
  return `${evalRes.fingerprintSource}|rule:${taskId}|v${version}|obj:${evalRes.primaryTarget}|type:${evalRes.fingerprintType}|win:${evalRes.windowKey}`;
}

function isQuietHour(q, ts) {
  if (!q || !q.enabled) return false;
  const d = new Date(ts + CN_OFFSET_MS);
  const cur = d.getUTCHours() * 60 + d.getUTCMinutes();
  const [sh, sm] = String(q.start).split(':').map(Number);
  const [eh, em] = String(q.end).split(':').map(Number);
  const start = sh * 60 + sm, end = eh * 60 + em;
  if (start === end) return false;
  if (start < end) return cur >= start && cur < end;
  return cur >= start || cur < end;
}

export function evaluateTaskAt(state, seed, task, slot, opts = {}) {
  if (task.paused && !opts.force) return null;
  const timeline = opts.timeline || buildTimeline(seed);
  const versionRec = task.versions[task.versions.length - 1];
  const rule = normalizeRuleDefaults(versionRec.rule);
  const version = versionRec.version;
  const now = slot.ts;
  const ctx = createDataContext(seed, now, state.faults, state.settings, slot, opts.extras || {});
  const evalRes = evaluateRule(rule, ctx, { version, ruleId: task.id });
  const runId = `R-${String(state.counters.run++).padStart(5, '0')}`;
  if (!state.notifications) state.notifications = [];
  let result = 'fail';
  let explanation = '';
  let trigger = null;
  let recovery = null;
  let fingerprint = null;
  let inhibitionReason = '';
  const expired = isRuleExpired(rule, now);
  const forCount = Math.max(1, Math.floor(Number(rule.forCount ?? 1)));
  task.pendingTotal = forCount;

  if (expired) {
    result = 'expired';
    task.lastDegraded = null;
    task.inhibited = false;
    task.inhibitionReason = '';
    task.pendingCount = 0;
    if (task.stateFlag === 'pending') task.stateFlag = 'monitoring';
    explanation = `规则已过期（expiresAt ${rule.expiresAt}，当前 ${slotTimeLabel(slot)}），不再触发；可在编辑规则中延长有效期或生成新版本。`;
  } else if (evalRes.overall === 'degraded') {
    result = 'degraded';
    const type = evalRes.degradedType || 'insufficient';
    const degradedText = DEGRADED_LABELS[type] || type;
    const reasonMap = { stale: '数据源过期', conflict: '数据源冲突', api_failure: '数据源接口失败', insufficient: '数据源字段缺失/不足' };
    inhibitionReason = reasonMap[type] || `数据源${degradedText}`;
    task.inhibited = true;
    task.inhibitionReason = `${inhibitionReason}（${type}）`;
    task.lastDegraded = {
      type, ts: now, timeLabel: slotTimeLabel(slot), detail: evalRes.degradedDetail,
      suggestions: evalRes.degradedSuggestions, slotKind: slot.kind,
      reason: opts.reason || 'schedule',
      inhibited: true, inhibitionReason: task.inhibitionReason,
    };
    task.status = `degraded_${type}`;
    explanation = `被抑制（inhibited）不触发；被抑制原因：${task.inhibitionReason}。降级说明（${degradedText}）：${evalRes.degradedDetail}。已生成/保留数据健康提醒，仅保留数据健康通知；下一步建议：${evalRes.degradedSuggestions.join(' / ')}`;
    ensureHealthNotification(state, seed, timeline);
  } else {
    task.lastDegraded = null;
    task.inhibited = false;
    task.inhibitionReason = '';
    const pass = evalRes.overall === 'pass';
    if (pass) {
      fingerprint = buildFingerprint(evalRes, rule, version, task.id);
      const fpHash = hashFingerprint(fingerprint);
      const existing = state.dedupe[fingerprint];
      const dedupeActive = existing && existing.expiresAt > now;
      const inCooldown = task.stateFlag === 'triggered' && task.cooldownUntil > now;
      const session = checkSession(rule, slot, seed);
      const quota = getDailyQuota(state, task, now, rule);
      let repeatBlock = null;
      if ((rule.repeatPolicy || 'every') === 'once') {
        const list = state.triggers.filter((t) => t.taskId === task.id);
        if (list.length >= 1) repeatBlock = `重复策略=仅首次：该任务已触发过 ${list.length} 次（首次 ${list[0].timeLabel}），不再重复提醒`;
      } else if ((rule.repeatPolicy || 'every') === 'once_per_day') {
        const date = fmtTime(now).slice(0, 10);
        const today = state.triggers.filter((t) => t.taskId === task.id && fmtTime(t.ts).slice(0, 10) === date);
        if (today.length >= 1) repeatBlock = `重复策略=每日一次：今日（${date}）已触发 ${today.length} 次，不再重复提醒`;
      }
      if (inCooldown) {
        result = 'cooldown';
        task.clearStreak = 0;
        task.pendingCount = 0;
        const remainMin = Math.ceil((task.cooldownUntil - now) / 60000);
        task.status = 'cooldown';
        explanation = `条件满足但处于冷却期：剩余约 ${remainMin} 分钟（至 ${fmtTime(task.cooldownUntil)}），不重复提醒；指纹 ${fingerprint}`;
      } else if (dedupeActive) {
        result = 'deduped';
        task.clearStreak = 0;
        task.pendingCount = 0;
        if (task.stateFlag === 'triggered') task.status = task.cooldownUntil > now ? 'cooldown' : 'triggered';
        else task.status = task.stateFlag === 'recovered' ? 'recovered' : 'monitoring';
        explanation = `条件满足但同一规则版本 + 事件指纹在去重窗口内已触发过（指纹 ${fingerprint}，首次触发 ${fmtTime(existing.ts)}，去重至 ${fmtTime(existing.expiresAt)}），不重复提醒。`;
      } else if (!session.allowed) {
        result = 'out_of_session';
        task.clearStreak = 0;
        task.pendingCount = 0;
        task.status = getTaskStatus(task, now);
        explanation = `条件满足但不在允许时段（${session.label}）：${session.detail}；本次不触发（时段控制 sessionOnly=${rule.sessionOnly}），指纹 ${fingerprint}。`;
      } else if (repeatBlock) {
        result = 'repeat_blocked';
        task.clearStreak = 0;
        task.pendingCount = 0;
        task.status = getTaskStatus(task, now);
        explanation = `条件满足但被重复策略拦截：${repeatBlock}（repeatPolicy=${rule.repeatPolicy}）；指纹 ${fingerprint}。`;
      } else if (quota.exceeded) {
        result = 'daily_limit';
        task.clearStreak = 0;
        task.pendingCount = 0;
        task.status = getTaskStatus(task, now);
        explanation = `条件满足但已达每日触发上限 ${quota.max} 次（${quota.date} 今日已触发 ${quota.used} 次，剩余配额 0），本次不触发；配额次日重置。指纹 ${fingerprint}。`;
      } else if (forCount > 1 && (task.pendingCount || 0) + 1 < forCount) {
        task.pendingCount = (task.pendingCount || 0) + 1;
        task.stateFlag = 'pending';
        task.clearStreak = 0;
        task.status = 'pending';
        result = 'pending';
        explanation = `待确认 ${task.pendingCount}/${forCount}：条件满足但需连续 ${forCount} 次调度评估确认才触发（pending 防抖，避免单次瞬时命中）；若中途未满足则计数清零；指纹 ${fingerprint}。`;
      } else {
        const quiet = isQuietHour(rule.quietHours, now);
        const triggerId = `TR-${String(state.counters.trigger++).padStart(4, '0')}`;
        const channel = NOTIFY_CHANNELS.includes(rule.notifyChannel) ? rule.notifyChannel : 'inbox';
        trigger = {
          id: triggerId, taskId: task.id, taskName: rule.name || task.name, ruleVersion: version,
          ts: now, timeLabel: slotTimeLabel(slot), slotKind: slot.kind, location: slot.label,
          type: evalRes.fingerprintType, target: evalRes.primaryTargetName, targetCode: evalRes.primaryTarget,
          fingerprint, fingerprintHash: fpHash, windowKey: evalRes.windowKey, sourceKind: evalRes.sourceKind, sourceKey: evalRes.sourceKey,
          sourceLabel: evalRes.sourceLabel,
          synthetic: evalRes.synthetic, summary: evalRes.triggerSummary, asOf: evalRes.asOf,
          details: evalRes.leaves, notified: !quiet, quietDeferred: quiet,
          logic: rule.logic, channel, quietQueued: quiet,
          pendingConfirmations: forCount,
        };
        state.triggers.push(trigger);
        state.dedupe[fingerprint] = {
          ts: now, expiresAt: now + Number(rule.dedupeWindowMinutes ?? 1440) * 60000,
          triggerId, taskId: task.id, version, fingerprintHash: fpHash,
        };
        task.stateFlag = 'triggered';
        task.lastTriggerId = triggerId;
        task.lastTriggerVersion = version;
        task.triggeredAt = now;
        task.recoveredAt = null;
        task.cooldownUntil = now + Math.max(0, Number(rule.cooldownMinutes ?? 15)) * 60000;
        task.clearStreak = 0;
        task.pendingCount = 0;
        task.status = 'triggered';
        result = 'triggered';
        const notification = pushNotification(state, {
          category: 'trigger', ts: now, timeLabel: slotTimeLabel(slot),
          taskId: task.id, taskName: rule.name || task.name, ruleVersion: version, triggerId,
          fingerprint, fingerprintHash: fpHash, type: evalRes.fingerprintType, target: evalRes.primaryTargetName,
          channel, deliveryStatus: quiet ? 'queued_quiet' : (channel === 'inbox' ? 'delivered' : 'simulated_delivered'),
          quietQueued: quiet,
          title: `触发提醒：${evalRes.triggerSummary}`,
          summary: `${slot.label}；规则 v${version}；${evalRes.triggerSummary}${quiet ? '（静默时段：已入队 queued_quiet，待静默结束后聚合查看/送达）' : ''}`,
          asOf: evalRes.asOf, sourceKind: evalRes.sourceKind,
        });
        trigger.notificationId = notification.id;
        explanation = `触发：${evalRes.triggerSummary}（${slot.label}；规则 v${version}；指纹 ${fingerprint}）${quiet ? `；静默时段：触发仅记录不推送，通知 ${notification.id} 已进入静默队列（queued_quiet），待静默结束后聚合查看/送达` : `；通知 ${notification.id} 已按渠道 ${CHANNEL_LABELS[channel]} 送达（${notification.deliveryLabel}）`}`;
      }
    } else {
      // fail
      const wasTriggered = task.stateFlag === 'triggered';
      const hadPending = task.pendingCount || 0;
      const k = Math.max(1, Number(rule.recoveryK ?? 2));
      if (wasTriggered) {
        task.pendingCount = 0;
        task.clearStreak = (task.clearStreak || 0) + 1;
        if (task.clearStreak >= k) {
          const recoveryId = `RC-${String(state.counters.recovery++).padStart(4, '0')}`;
          recovery = {
            id: recoveryId, taskId: task.id, taskName: rule.name || task.name, ruleVersion: version,
            ts: now, timeLabel: slotTimeLabel(slot), triggerId: task.lastTriggerId, sourceKind: evalRes.sourceKind,
            note: `条件解除并连续 ${k} 次调度确认，自动恢复；旧触发记录保留。`,
          };
          state.recoveries.push(recovery);
          task.stateFlag = 'recovered';
          task.recoveredAt = now;
          task.cooldownUntil = 0;
          task.clearStreak = 0;
          task.status = 'recovered';
          result = 'recovered';
          explanation = `条件已解除并连续 ${k} 次调度确认，自动恢复（恢复事件 ${recoveryId}，对应触发 ${task.lastTriggerId || '—'}）。`;
        } else {
          result = 'fail';
          task.status = task.cooldownUntil > now ? 'cooldown' : 'triggered';
          explanation = `条件已解除（连续 ${task.clearStreak}/${k} 次确认后恢复）；${evalRes.failSummary}`;
        }
      } else {
        result = 'fail';
        task.clearStreak = 0;
        task.pendingCount = 0;
        if (task.stateFlag === 'pending') task.stateFlag = 'monitoring';
        task.status = task.stateFlag === 'recovered' ? 'recovered' : 'monitoring';
        explanation = hadPending > 0
          ? `未触发：待确认计数清零（原 ${hadPending}/${forCount}，需重新连续满足）；${evalRes.failSummary}`
          : `未触发：${evalRes.failSummary}`;
      }
    }
  }

  const run = {
    id: runId, taskId: task.id, taskName: rule.name || task.name, ruleVersion: version,
    ts: now, timeLabel: slotTimeLabel(slot), slotKind: slot.kind, slotLabel: slot.label,
    sourceKind: evalRes.sourceKind || slot.sourceKind, sourceLabel: evalRes.sourceLabel || '',
    trigger: opts.reason || 'schedule',
    result, explanation, fingerprint, fingerprintHash: fingerprint ? hashFingerprint(fingerprint) : null,
    triggerId: trigger?.id || null, recoveryId: recovery?.id || null,
    asOf: evalRes.asOf, overall: evalRes.overall, logic: rule.logic,
    results: evalRes.results, leaves: evalRes.leaves,
    triggerSummary: evalRes.triggerSummary, failSummary: evalRes.failSummary,
    degradedType: evalRes.degradedType, synthetic: evalRes.synthetic,
    clearStreak: task.clearStreak, cooldownUntil: task.cooldownUntil || 0,
    inhibited: result === 'degraded', inhibitionReason: task.inhibitionReason || '',
    pendingCount: task.pendingCount || 0, pendingTotal: forCount,
    notificationId: trigger?.notificationId || null,
  };
  state.runs.push(run);
  if (state.runs.length > 1800) state.runs.splice(0, state.runs.length - 1800);
  task.lastRun = run;
  task.lastRunSlot = slot.index;
  task.status = getTaskStatus(task, now);
  trackLifecycle(state, task, task.status, {
    ts: now, timeLabel: slotTimeLabel(slot), version, asOf: evalRes.asOf,
    reason: explanation, runId, triggerId: trigger?.id || null,
  });
  return run;
}

export function stepClock(state, seed, options = {}) {
  const timeline = options.timeline || buildTimeline(seed);
  const next = state.cursor + 1;
  if (next >= timeline.length) return { done: true, slot: null, runs: [] };
  state.cursor = next;
  const slot = timeline[next];
  state.lastStepLabel = slot.label;
  const runs = [];
  for (const task of state.tasks) {
    if (task.paused) continue;
    const rule = getCurrentRule(task);
    if (dueAtSlot(rule, slot)) {
      const r = evaluateTaskAt(state, seed, task, slot, { timeline, reason: 'schedule' });
      if (r) runs.push(r);
    }
  }
  return { done: false, slot, runs };
}

export function advanceToSlot(state, seed, targetIndex, options = {}) {
  const timeline = options.timeline || buildTimeline(seed);
  const runs = [];
  let lastSlot = null;
  const limit = Math.max(-1, Math.min(targetIndex, timeline.length - 1));
  while (state.cursor < limit) {
    const res = stepClock(state, seed, { timeline });
    if (res.done) break;
    lastSlot = res.slot;
    runs.push(...res.runs);
  }
  return { slot: lastSlot, runs };
}

export function rewindToStart(state, seed) {
  state.cursor = -1;
  state.triggers = [];
  state.recoveries = [];
  state.runs = [];
  state.transitions = [];
  state.dedupe = {};
  state.events = (state.events || []).filter((e) => ['version', 'version_updated', 'task_created', 'compliance'].includes(e.type));
  state.counters.trigger = 1;
  state.counters.recovery = 1;
  state.counters.run = 1;
  state.counters.transition = 1;
  state.lastStepLabel = '已回到开盘前（规则版本保留，运行记录清空）';
  for (const t of state.tasks) {
    t.stateFlag = 'monitoring';
    t.status = 'monitoring';
    t.lifecycle = 'monitoring';
    t.paused = false;
    t.cooldownUntil = 0;
    t.triggeredAt = null;
    t.recoveredAt = null;
    t.clearStreak = 0;
    t.pendingCount = 0;
    t.inhibited = false;
    t.inhibitionReason = '';
    t.lastDegraded = null;
    t.lastTriggerId = null;
    t.lastTriggerVersion = null;
    t.lastRun = null;
    t.lastRunSlot = null;
  }
  return state;
}

export function runTaskNow(state, seed, taskId, reason = 'manual_check') {
  const timeline = buildTimeline(seed);
  if (state.cursor < 0) return { error: '当前处于开盘前，请先推进至少 1 个时点。' };
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) return { error: '任务不存在' };
  if (task.paused) return { error: '任务已暂停，请先恢复。' };
  const slot = timeline[state.cursor];
  const rule = getCurrentRule(task);
  // P0 look-ahead 修复：手动立即检查必须遵守调度时点（PIT 口径），非调度时点拒绝且不写入任何运行/触发记录
  if (!dueAtSlot(rule, slot)) {
    const next = nextRunSlot(task, timeline, state.cursor);
    const nextLabel = next ? `${fmtTime(next.ts)}（${slotKindLabel(next)}）` : '无后续调度时点';
    return {
      error: `非调度时点（当前 ${fmtTime(slot.ts)}，${slotKindLabel(slot)}）：该任务调度为「${scheduleLabel(rule)}」；本次手动检查已拒绝，不写入运行/触发记录（PIT 口径，避免未来数据/非调度时点误触发）。下一次评估时间：${nextLabel}。`,
      notDue: true, slot, nextRun: next ? { index: next.index, label: slotTimeLabel(next), ts: next.ts } : null,
    };
  }
  const run = evaluateTaskAt(state, seed, task, slot, { timeline, reason, force: true });
  return { run, task };
}

export function pauseTask(state, seed, taskId) {
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) return null;
  const timeline = buildTimeline(seed);
  const slot = state.cursor >= 0 ? timeline[state.cursor] : null;
  const nowTs = slot ? slot.ts : cnTime(`${seed.meta.as_of} 09:30`);
  const prev = getTaskStatus(task, nowTs);
  task.paused = true;
  task.status = 'paused';
  recordTransition(state, task, prev, 'paused', { ts: nowTs, timeLabel: fmtTime(nowTs), version: getCurrentVersion(task), asOf: fmtTime(nowTs), reason: '用户暂停调度' });
  task.lifecycle = 'paused';
  pushEvent(state, 'task_paused', { taskId, ts: slot?.ts, timeLabel: fmtTime(slot?.ts || cnTime(`${seed.meta.as_of} 09:30`)), message: `任务「${task.name}」已暂停` });
  return task;
}

export function resumeTask(state, seed, taskId) {
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) return null;
  const timeline = buildTimeline(seed);
  const slot = state.cursor >= 0 ? timeline[state.cursor] : null;
  const nowTs = slot ? slot.ts : cnTime(`${seed.meta.as_of} 09:30`);
  task.paused = false;
  task.status = getTaskStatus(task, nowTs);
  recordTransition(state, task, 'paused', task.status, { ts: nowTs, timeLabel: fmtTime(nowTs), version: getCurrentVersion(task), asOf: fmtTime(nowTs), reason: '用户恢复调度' });
  task.lifecycle = lifecycleOfStatus(task.status);
  pushEvent(state, 'task_resumed', { taskId, ts: slot?.ts, timeLabel: fmtTime(slot?.ts || cnTime(`${seed.meta.as_of} 09:30`)), message: `任务「${task.name}」已恢复调度` });
  return task;
}

export function rearmTask(state, seed, taskId) {
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) return null;
  const timeline = buildTimeline(seed);
  const slot = state.cursor >= 0 ? timeline[state.cursor] : null;
  const nowTs = slot ? slot.ts : cnTime(`${seed.meta.as_of} 09:30`);
  const prev = getTaskStatus(task, nowTs);
  task.paused = false;
  task.stateFlag = 'monitoring';
  task.status = 'monitoring';
  task.lifecycle = 'monitoring';
  task.cooldownUntil = 0;
  task.clearStreak = 0;
  task.pendingCount = 0;
  task.inhibited = false;
  task.inhibitionReason = '';
  task.recoveredAt = null;
  task.lastDegraded = null;
  recordTransition(state, task, prev, 'monitoring', { ts: nowTs, timeLabel: fmtTime(nowTs), version: getCurrentVersion(task), asOf: fmtTime(nowTs), reason: '手动重新武装（清除冷却/恢复/待确认状态，历史保留）' });
  pushEvent(state, 'manual_rearm', {
    taskId, ts: slot?.ts, timeLabel: fmtTime(slot?.ts || cnTime(`${seed.meta.as_of} 09:30`)),
    message: `任务「${task.name}」已手动重新武装（清除冷却/恢复状态，历史触发记录保留）`,
  });
  return task;
}

export function saveNewTask(state, seed, rule, options = {}) {
  const normalized = normalizeRuleDefaults(deepClone(rule));
  const validation = validateRule(normalized, seed);
  if (!validation.valid) return { ok: false, validation };
  const id = options.id || `T${String(state.tasks.length + 1).padStart(2, '0')}-${Date.now().toString(36).slice(-4)}`;
  const clean = deepClone(normalized);
  clean.id = id;
  clean.name = clean.name || `新监控 ${id}`;
  refreshRuleLabels(clean);
  const timeline = options.timeline || buildTimeline(seed);
  const nowLabel = state.cursor >= 0 ? fmtTime(timeline[state.cursor].ts) : `${seed.meta.as_of} 09:30`;
  const task = buildTaskRecord({
    id, name: clean.name, description: clean.description || '', tags: ['用户新建'], preset: false,
    rule: clean, nowLabel, note: options.note || '保存为 v1',
  });
  state.tasks.push(task);
  if (!state.transitions) state.transitions = [];
  recordTransition(state, task, 'monitoring', 'monitoring', {
    ts: state.cursor >= 0 ? timeline[state.cursor].ts : null, timeLabel: nowLabel,
    version: 1, asOf: nowLabel, reason: `新建任务 v1（${flattenConditions(clean.conditions).length} 个条件）`, force: true,
  });
  pushEvent(state, 'task_created', { taskId: id, ts: state.cursor >= 0 ? timeline[state.cursor].ts : null, timeLabel: nowLabel, message: `新建监控「${clean.name}」保存为 v1（${flattenConditions(clean.conditions).length} 个条件）`, ruleJson: clean });
  return { ok: true, task, validation };
}

export function updateTaskRule(state, seed, taskId, newRule, options = {}) {
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) return { ok: false, error: '任务不存在' };
  const normalizedNew = normalizeRuleDefaults(deepClone(newRule));
  const validation = validateRule(normalizedNew, seed);
  if (!validation.valid) return { ok: false, validation };
  const oldRule = normalizeRuleDefaults(deepClone(getCurrentRule(task)));
  const oldVersion = getCurrentVersion(task);
  const clean = deepClone(normalizedNew);
  clean.id = taskId;
  clean.name = clean.name || task.name;
  refreshRuleLabels(clean);
  const diff = diffRules(oldRule, clean);
  const timeline = options.timeline || buildTimeline(seed);
  const nowLabel = state.cursor >= 0 ? fmtTime(timeline[state.cursor].ts) : `${seed.meta.as_of} 09:30`;
  if (diff.length === 1 && diff[0].kind === 'none') {
    return { ok: false, noChange: true, diff, validation, error: '规则内容与当前版本一致，未生成新版本。' };
  }
  const newVersion = oldVersion + 1;
  task.versions.push({
    version: newVersion, createdAtLabel: nowLabel, note: options.note || `编辑生成 v${newVersion}`,
    rule: clean, diffFromPrev: diff,
  });
  task.name = clean.name;
  task.description = clean.description || task.description;
  const prevStatus = getTaskStatus(task, state.cursor >= 0 ? timeline[state.cursor].ts : cnTime(`${seed.meta.as_of} 09:30`));
  // 版本策略：新版本独立冷却/去重；旧记录保留；当前状态重置为监控中
  const hadCooldown = task.cooldownUntil > (options.nowTs ?? 0);
  task.stateFlag = 'monitoring';
  task.status = 'monitoring';
  task.lifecycle = 'monitoring';
  task.cooldownUntil = 0;
  task.clearStreak = 0;
  task.pendingCount = 0;
  task.pendingTotal = Number(clean.forCount ?? 1);
  task.inhibited = false;
  task.inhibitionReason = '';
  task.recoveredAt = null;
  task.lastDegraded = null;
  task.lastTriggerId = null;
  task.lastTriggerVersion = null;
  task.lastRun = null;
  task.lastRunSlot = null;
  task.triggeredAt = null;
  recordTransition(state, task, prevStatus, 'monitoring', {
    ts: state.cursor >= 0 ? timeline[state.cursor].ts : null,
    timeLabel: state.cursor >= 0 ? fmtTime(timeline[state.cursor].ts) : `${seed.meta.as_of} 09:30`,
    version: newVersion, asOf: state.cursor >= 0 ? fmtTime(timeline[state.cursor].ts) : `${seed.meta.as_of} 09:30`,
    reason: `规则更新 v${oldVersion} → v${newVersion}，状态重置为监控中`,
  });
  // 注意：不删除旧版本去重记录（含版本号，不会约束新版本），旧触发/恢复/运行记录保留
  pushEvent(state, 'version_updated', {
    taskId, ts: state.cursor >= 0 ? timeline[state.cursor].ts : null, timeLabel: nowLabel,
    message: `任务「${clean.name}」规则更新 v${oldVersion} → v${newVersion}：${diff.map((d) => d.text).join('；')}`,
    oldVersion, newVersion, diff,
    policy: `v${newVersion} 生效后：冷却/解除计数重置为 0；去重指纹含版本号，v${oldVersion} 的去重记录/冷却不再约束 v${newVersion}；v${oldVersion} 的运行/触发/恢复记录保留并标注版本。`,
  });
  return { ok: true, task, diff, version: newVersion, previousVersion: oldVersion, validation, policy: `v${newVersion} 独立冷却/去重；v${oldVersion} 历史记录保留；当前状态重置为监控中。` };
}

/* =========================================================================
 * 11. 故障注入与降级探测
 * ========================================================================= */

export function setFault(state, seed, patch) {
  state.faults = { ...defaultFaults(), ...(state.faults || {}), ...patch };
  if (state.cursor >= 0) recheckFaults(state, seed);
  ensureHealthNotification(state, seed);
  return getDataHealth(state, seed);
}

export function resetFaults(state, seed) {
  state.faults = defaultFaults();
  if (state.cursor >= 0) recheckFaults(state, seed);
  ensureHealthNotification(state, seed);
  return getDataHealth(state, seed);
}

/**
 * 故障注入后的“当前时点质量探测”：
 * - 只更新降级可见性（不伪造调度触发），产生 degraded / normal_restored 运行记录，真实反映引擎输出。
 * - 若任务只因故障注入而处于降级，恢复后清除降级标记、回到原状态（已触发/冷却/恢复/监控）。
 */
export function recheckFaults(state, seed) {
  const timeline = buildTimeline(seed);
  if (state.cursor < 0) return [];
  const currentSlot = timeline[state.cursor];
  const anyFault = !!(state.faults.stale || state.faults.conflict || (state.faults.apiFailure && state.faults.apiFailure !== 'none') || state.faults.missingField);
  const records = [];
  for (const task of state.tasks) {
    if (task.paused) continue;
    const versionRec = task.versions[task.versions.length - 1];
    const rule = normalizeRuleDefaults(versionRec.rule);
    // 以任务最近一次实际调度时点为探测上下文（避免把盘中任务强行放到收盘时点产生“自然过期”假象）
    const probeSlot = task.lastRunSlot != null && timeline[task.lastRunSlot] ? timeline[task.lastRunSlot] : currentSlot;
    if (!anyFault && !(task.lastDegraded && task.lastDegraded.reason === 'fault_probe')) continue;
    const ctx = createDataContext(seed, probeSlot.ts, state.faults, state.settings, probeSlot, {});
    const evalRes = evaluateRule(rule, ctx, { version: versionRec.version, ruleId: task.id });
    if (evalRes.overall === 'degraded') {
      const type = evalRes.degradedType || 'insufficient';
      const reason = anyFault ? 'fault_probe' : 'natural';
      const degReasonMap = { stale: '数据源过期', conflict: '数据源冲突', api_failure: '数据源接口失败', insufficient: '数据源字段缺失/不足' };
      const inhibitionReason = `${degReasonMap[type] || type}（${type}）`;
      task.lastDegraded = { type, ts: probeSlot.ts, timeLabel: slotTimeLabel(probeSlot), detail: evalRes.degradedDetail, suggestions: evalRes.degradedSuggestions, slotKind: probeSlot.kind, reason, inhibited: true, inhibitionReason };
      task.inhibited = true;
      task.inhibitionReason = inhibitionReason;
      task.status = `degraded_${type}`;
      const run = {
        id: `R-${String(state.counters.run++).padStart(5, '0')}`,
        taskId: task.id, taskName: rule.name || task.name, ruleVersion: versionRec.version,
        ts: probeSlot.ts, timeLabel: slotTimeLabel(probeSlot), slotKind: probeSlot.kind, slotLabel: probeSlot.label,
        sourceKind: evalRes.sourceKind || probeSlot.sourceKind, sourceLabel: evalRes.sourceLabel || '', trigger: 'fault_probe', result: 'degraded',
        explanation: `被抑制（inhibited）不触发；被抑制原因：${inhibitionReason}。故障探测降级（${DEGRADED_LABELS[type] || type}）：${evalRes.degradedDetail}。下一步建议：${evalRes.degradedSuggestions.join(' / ')}`,
        fingerprint: null, triggerId: null, recoveryId: null, asOf: evalRes.asOf, overall: evalRes.overall,
        logic: rule.logic, results: evalRes.results, leaves: evalRes.leaves, triggerSummary: evalRes.triggerSummary,
        failSummary: evalRes.failSummary, degradedType: evalRes.degradedType, synthetic: evalRes.synthetic,
        clearStreak: task.clearStreak, cooldownUntil: task.cooldownUntil || 0,
        inhibited: true, inhibitionReason, pendingCount: task.pendingCount || 0, pendingTotal: Number(rule.forCount ?? 1),
      };
      state.runs.push(run);
      task.lastRun = run;
      task.status = getTaskStatus(task, probeSlot.ts);
      trackLifecycle(state, task, task.status, { ts: probeSlot.ts, timeLabel: slotTimeLabel(probeSlot), version: versionRec.version, asOf: evalRes.asOf, reason: explanationShort(run.explanation), runId: run.id });
      records.push(run);
    } else if (task.lastDegraded && task.lastDegraded.reason === 'fault_probe') {
      task.lastDegraded = null;
      task.inhibited = false;
      task.inhibitionReason = '';
      task.status = getTaskStatus(task, probeSlot.ts);
      const run = {
        id: `R-${String(state.counters.run++).padStart(5, '0')}`,
        taskId: task.id, taskName: rule.name || task.name, ruleVersion: versionRec.version,
        ts: probeSlot.ts, timeLabel: slotTimeLabel(probeSlot), slotKind: probeSlot.kind, slotLabel: probeSlot.label,
        sourceKind: evalRes.sourceKind || probeSlot.sourceKind, sourceLabel: evalRes.sourceLabel || '', trigger: 'fault_probe', result: 'normal_restored',
        explanation: `故障注入已清除：降级解除，恢复显示原状态「${STATUS_META[task.status]?.label || task.status}」；不重复触发（等待下一次调度）。`,
        fingerprint: null, triggerId: null, recoveryId: null, asOf: evalRes.asOf, overall: evalRes.overall,
        logic: rule.logic, results: evalRes.results, leaves: evalRes.leaves, triggerSummary: evalRes.triggerSummary,
        failSummary: evalRes.failSummary, degradedType: null, synthetic: evalRes.synthetic,
        clearStreak: task.clearStreak, cooldownUntil: task.cooldownUntil || 0,
        inhibited: false, inhibitionReason: '', pendingCount: task.pendingCount || 0, pendingTotal: Number(rule.forCount ?? 1),
      };
      state.runs.push(run);
      task.lastRun = run;
      trackLifecycle(state, task, task.status, { ts: probeSlot.ts, timeLabel: slotTimeLabel(probeSlot), version: versionRec.version, asOf: evalRes.asOf, reason: run.explanation, runId: run.id });
      records.push(run);
    }
  }
  if (state.runs.length > 1800) state.runs.splice(0, state.runs.length - 1800);
  ensureHealthNotification(state, seed, timeline);
  return records;
}

/* =========================================================================
 * 12. 聚合、统计与自查辅助
 * ========================================================================= */

/** 提醒聚合：同一任务+类型+指纹前缀在时间窗内合并展示，降低重复打扰 */
export function aggregateTriggers(triggers, windowMin = 30) {
  const sorted = [...triggers].sort((a, b) => a.ts - b.ts);
  const groups = [];
  for (const t of sorted) {
    const key = `${t.taskId}|${t.ruleVersion}|${t.type}`;
    let g = groups.find((x) => x.key === key && t.ts - x.lastTs <= windowMin * 60000);
    if (!g) {
      g = { key, taskId: t.taskId, taskName: t.taskName, ruleVersion: t.ruleVersion, type: t.type, count: 0, triggerIds: [], firstTs: t.ts, lastTs: t.ts, synthetic: t.synthetic };
      groups.push(g);
    }
    g.count++;
    g.triggerIds.push(t.id);
    g.lastTs = t.ts;
  }
  return groups;
}

export function getTaskStats(state, seed) {
  const timeline = buildTimeline(seed);
  const nowTs = state.cursor >= 0 ? timeline[state.cursor].ts : cnTime(`${seed.meta.as_of} 09:30`);
  const counts = { monitoring: 0, pending: 0, triggered: 0, cooldown: 0, recovered: 0, degraded: 0, inhibited: 0, expired: 0, paused: 0 };
  for (const t of state.tasks) {
    const s = getTaskStatus(t, nowTs);
    if (s === 'monitoring') counts.monitoring++;
    else if (s === 'pending') counts.pending++;
    else if (s === 'triggered') counts.triggered++;
    else if (s === 'cooldown') counts.cooldown++;
    else if (s === 'recovered') counts.recovered++;
    else if (s === 'expired') counts.expired++;
    else if (s === 'paused') counts.paused++;
    else if (s.startsWith('degraded')) { counts.degraded++; counts.inhibited++; }
  }
  const triggersByVersion = {};
  for (const tr of state.triggers) {
    const k = `v${tr.ruleVersion}`;
    triggersByVersion[k] = (triggersByVersion[k] || 0) + 1;
  }
  const byTask = {};
  for (const tr of state.triggers) {
    byTask[tr.taskId] = (byTask[tr.taskId] || 0);
    byTask[tr.taskId]++;
  }
  return {
    counts, triggers: state.triggers.length, recoveries: state.recoveries.length,
    runs: state.runs.length, compliance: (state.complianceEvents || []).length,
    notifications: (state.notifications || []).length,
    transitions: (state.transitions || []).length,
    degradedCount: counts.degraded, triggersByVersion, byTask,
    aggregatedGroups: aggregateTriggers(state.triggers, 30).length,
  };
}

/* =========================================================================
 * 12b. 规则体检（借鉴 radar 规则健康巡检 / freqtrade Protections 检查）
 * ========================================================================= */
export function checkRuleHealth(ruleIn, seed) {
  const rule = normalizeRuleDefaults(deepClone(ruleIn || {}));
  const issues = [];
  const add = (code, level, title, detail, suggestion) => issues.push({ code, level, title, detail, suggestion });
  const validation = validateRule(rule, seed);
  for (const e of validation.errors) add(e.code, 'critical', `校验错误：${e.code}`, e.message, '按校验提示修正后再保存');
  const leaves = flattenConditions(rule.conditions || []);
  const profile = taskProfile(rule);
  const cd = Number(rule.cooldownMinutes);
  const minCd = profile.mode === 'tick_replay' ? 1 : profile.mode === 'minute_replay' ? 1 : 30;
  if (Number.isFinite(cd)) {
    if (cd <= 0) add('COOLDOWN_TOO_SHORT', 'warn', '冷却过短（0 分钟）', '冷却为 0 分钟：条件持续满足时可能连续触发，只能依赖去重或每日上限兜底。', `建议冷却 ≥ ${minCd} 分钟（分钟级任务 ≥1 分钟，日线/事件 ≥30 分钟）`);
    else if (cd < minCd) add('COOLDOWN_TOO_SHORT', 'warn', `冷却过短（${cd} 分钟 < 建议 ${minCd} 分钟）`, `当前调度模式下建议冷却至少 ${minCd} 分钟，否则同一波行情可能重复提醒。`, `将 cooldownMinutes 调整为 ≥ ${minCd}`);
  }
  if (leaves.some((c) => c.type === 'fast_drop') && Number(rule.forCount ?? 1) === 1) {
    add('NO_DEBOUNCE', 'info', '短时急跌未启用防抖', 'forCount=1：单次瞬时命中即触发，短时急跌容易受单笔/单分钟噪声影响。', '可将 forCount 设为 2（连续 2 次满足才触发，pending 防抖）');
  }
  if (rule.quietHours?.enabled) {
    const [sh, sm] = String(rule.quietHours.start || '').split(':').map(Number);
    const [eh, em] = String(rule.quietHours.end || '').split(':').map(Number);
    if ([sh, sm, eh, em].every(Number.isFinite)) {
      const s = sh * 60 + sm, e = eh * 60 + em;
      if (s !== e) {
        const dur = (e - s + 1440) % 1440;
        if (dur >= 1380) add('QUIET_COVERS_DAY', 'warn', '静默时段覆盖几乎全天', `静默时段 ${rule.quietHours.start}–${rule.quietHours.end} 覆盖 ${dur} 分钟（约 ${(dur / 60).toFixed(1)} 小时），提醒几乎全部被静默。`, '缩短静默时段，或改用每日触发上限控制频率');
        const coversSession = s < e ? (s <= 570 && e >= 900) : (s <= 570 || e >= 900);
        if (coversSession) add('QUIET_COVERS_SESSION', 'warn', '静默时段覆盖交易时段', `静默 ${rule.quietHours.start}–${rule.quietHours.end} 覆盖了 A 股交易时段 09:30–15:00，盘中提醒会被静默入队。`, '将静默开始调整到 15:00 之后或结束调整到 09:30 之前');
      }
    }
  }
  // 条件重复
  const seen = new Map();
  for (const c of leaves) {
    const key = `${conditionCompareKey(c)}|${c.operator}|${String(c.threshold)}|${paramKeyString(c.params || {})}`;
    if (seen.has(key)) add('DUPLICATE_CONDITIONS', 'warn', '条件重复', `条件「${describeCondition(c)}」与已有条件完全相同，重复条件不会增加信息量。`, '删除重复条件或合并为一条');
    else seen.set(key, c);
  }
  // 数据依赖 / 历史窗口预检 / 合成源披露
  const closeSlot = buildTimeline(seed).find((s) => s.kind === 'close');
  const tickCode = seed.tick_replay_demo?.stock?.code;
  for (const c of leaves) {
    const tgt = c.target || {};
    const st = tgt.kind === 'stock' ? seed.stocks[tgt.code] : null;
    const idx = tgt.kind === 'index' ? resolveIndex(seed, tgt) : null;
    const barsLen = tgt.kind === 'stock' ? (st?.daily_bars?.length || 0) : tgt.kind === 'index' ? ((idx?.history || []).length) : 0;
    const needBars = (n, label) => {
      if (barsLen > 0 && barsLen < n) add('HISTORY_WINDOW_INSUFFICIENT', 'critical', '历史窗口不足', `条件「${describeCondition(c)}」需要至少 ${n} 根日K（${label}），当前种子仅有 ${barsLen} 根，将始终数据不足。`, '缩短窗口/周期，或更换数据源');
    };
    if (c.type === 'fast_drop' && c.timeframe === '30s') {
      if (tgt.kind !== 'stock' || tgt.code !== tickCode) add('NO_DATA_DEPENDENCY', 'critical', '缺少 30 秒数据依赖', `30 秒逐笔模拟重放仅提供 ${tickCode || '000158'}（${seed.tick_replay_demo?.stock?.name || '常山北明'}）；「${describeCondition(c)}」的标的无 30s 数据，将始终数据不足。`, `改选 ${tickCode || '000158'}，或把周期改为 1m（种子含全部 12 只 1 分钟 K 线）`);
      continue;
    }
    if (c.type === 'fast_drop' && c.timeframe === '1m' && tgt.kind === 'stock' && !(st?.minute_bars?.length > 0)) add('NO_DATA_DEPENDENCY', 'critical', '缺少 1 分钟K线', '该标的种子不含分钟 K 线，短时急跌条件无法计算。', '更换标的或数据源');
    if (c.type === 'ma_position') needBars(Number(c.params?.period ?? 20), `MA${c.params?.period ?? 20}`);
    if (c.type === 'ma_alignment') needBars(60, 'MA60 排列');
    if (c.type === 'ma_cross') needBars(Number(c.params?.slow ?? 10), `MA${c.params?.slow ?? 10}`);
    if (c.type === 'breakout_high' || c.type === 'breakdown_low') needBars(Number(c.params?.days ?? 20) + 1, `${c.params?.days ?? 20} 日高低点`);
    if (c.type === 'drawdown_high') needBars(Number(c.params?.days ?? 20), `${c.params?.days ?? 20} 日高点回撤`);
    if (c.type === 'volume_median_ratio') needBars(Number(c.params?.baselineDays ?? 20) + 1, `前${c.params?.baselineDays ?? 20}日中位量`);
    if (c.type === 'amount_ratio') needBars(21, '前20日均值成交额');
    if (c.type === 'kdj_level' || c.type === 'kdj_cross') needBars(9, 'KDJ(9,3,3)');
    if (c.type === 'volume_median_ratio' && tgt.kind === 'index') add('NO_DATA_DEPENDENCY', 'critical', '指数无成交量', '指数种子仅有成交额/收盘，不含成交量，量能中位倍数不可用。', '改用 amount_ratio（成交额较20日均值）');
    if (['event_announcement', 'event_calendar', 'hot_rank'].includes(c.type)) add('SYNTHETIC_SOURCE', 'info', '依赖合成演示事件源', `条件「${describeCondition(c)}」依赖种子 event_demo（合成演示，不代表真实公告/日历/热榜）。`, '生产使用需接入真实事件/日历/热榜数据源');
    if (c.type === 'market_breadth' && tgt.kind !== 'market') add('NO_DATA_DEPENDENCY', 'warn', '市场宽度标的未指定为全市场', '市场宽度条件读取 seed.market 聚合字段，与标的无关。', '把标的改为“全市场（市场宽度）”');
  }
  // 阈值过宽 / 几乎必触发 / 偏窄：在当前种子收盘截面上统计通过率
  if (closeSlot && seed) {
    for (const c of leaves) {
      const schema = CONDITION_TYPES[c.type] || {};
      if (!schema.numeric || ['market_breadth'].includes(c.type) || !(c.target && ['stock', 'index'].includes(c.target.kind))) continue;
      let pass = 0, total = 0;
      if (c.target.kind === 'stock') {
        for (const [code, s] of Object.entries(seed.stocks)) {
          const cond = { ...deepClone(c), target: { kind: 'stock', code, name: s.name } };
          const res = evaluateRule({ logic: 'AND', conditions: [cond] }, createDataContext(seed, closeSlot.ts, null, null, closeSlot, {}), {});
          const leaf = res.leaves[0];
          if (leaf && (leaf.status === 'pass' || leaf.status === 'fail')) { total++; if (leaf.status === 'pass') pass++; }
        }
      } else if (c.target.kind === 'index') {
        for (const name of Object.keys(seed.indices)) {
          const cond = { ...deepClone(c), target: { kind: 'index', code: seed.indices[name].code, name } };
          const res = evaluateRule({ logic: 'AND', conditions: [cond] }, createDataContext(seed, closeSlot.ts, null, null, closeSlot, {}), {});
          const leaf = res.leaves[0];
          if (leaf && (leaf.status === 'pass' || leaf.status === 'fail')) { total++; if (leaf.status === 'pass') pass++; }
        }
      }
      if (total >= 5) {
        const rate = pass / total;
        if (rate >= 0.8) add('THRESHOLD_TOO_WIDE', 'warn', `阈值过宽：观察池 ${pass}/${total}（${Math.round(rate * 100)}%）满足`, `条件「${describeCondition(c)}」在种子收盘截面几乎必然满足，提醒会过于频繁或失去区分度。`, '收紧阈值（如提高跌幅/换手/量能要求）或增加组合过滤条件');
        else if (pass === 0) add('THRESHOLD_NEVER_TRIGGERED', 'info', `阈值偏窄：观察池 ${total} 个样本 0 个满足`, `条件「${describeCondition(c)}」在当前种子观察池没有命中样本，请确认阈值方向与单位。`, '核对比较符与阈值单位（百分比/倍/元），或放宽阈值');
      }
    }
  }
  if (rule.expiresAt) {
    const exp = parseExpiresAt(rule.expiresAt);
    const ref = cnTime(`${seed.meta.as_of} 15:00`);
    if (exp != null && exp <= ref) add('EXPIRED', 'warn', '规则已过期', `expiresAt ${rule.expiresAt} 不晚于种子数据时点 ${seed.meta.as_of} 15:00，规则不会再触发。`, '延长 expiresAt 或清空表示不过期');
  }
  if (rule.repeatPolicy === 'once' && Number(rule.maxTriggersPerDay ?? 0) > 1) add('REPEAT_POLICY_CONFLICT', 'info', '重复策略与每日上限不一致', 'repeatPolicy=once（仅首次）会先于每日上限拦截，maxTriggersPerDay>1 不会生效。', '把 repeatPolicy 改为 every/once_per_day 或把每日上限设为 1');
  if (rule.dataSource === 'fuyao') add('FUYAO_NOT_VERIFIED', 'info', '扶摇数据源未联调', '当前版本未做带 Key 真实联调；未配置 FUYAO_API_KEY 时会明确回退公开种子，不伪造。', '配置 FUYAO_API_KEY 后做一次真实拉取预检，或保持 seed');
  const counts = { critical: issues.filter((i) => i.level === 'critical').length, warn: issues.filter((i) => i.level === 'warn').length, info: issues.filter((i) => i.level === 'info').length };
  let score = 100 - counts.critical * 35 - counts.warn * 15 - counts.info * 4;
  score = Math.max(0, Math.min(100, score));
  const grade = score >= 85 ? 'A' : score >= 70 ? 'B' : score >= 50 ? 'C' : 'D';
  const gradeLabel = { A: '健康', B: '需关注', C: '有风险', D: '高风险' }[grade];
  return { score, grade, gradeLabel, ok: counts.critical === 0, issues, counts, validation };
}

/* =========================================================================
 * 12c. 回放沙箱（独立状态，不写生产 runLog/triggers/dedupe/cooldown）
 * ========================================================================= */
export function replayRule(ruleIn, seed, options = {}) {
  const rule = normalizeRuleDefaults(deepClone(ruleIn || {}));
  const validation = validateRule(rule, seed);
  if (!validation.valid) return { ok: false, error: '规则校验未通过，无法试运行', validation };
  const timeline = options.timeline || buildTimeline(seed);
  const endIndex = options.toIndex != null ? Math.max(0, Math.min(options.toIndex, timeline.length - 1)) : timeline.length - 1;
  const sandbox = {
    schemaVersion: 1, seedAsOf: seed.meta.as_of, createdAtLabel: '沙箱回放（独立状态）', cursor: -1,
    tasks: [], triggers: [], recoveries: [], events: [], complianceEvents: [], runs: [], notifications: [], transitions: [],
    dedupe: {}, faults: defaultFaults(), settings: defaultSettings(),
    counters: { trigger: 1, recovery: 1, run: 1, event: 1, compliance: 1, notification: 1, transition: 1 },
    lastStepLabel: '沙箱回放',
  };
  const task = buildTaskRecord({ id: 'SANDBOX', name: rule.name || '沙箱候选规则', description: rule.description || '', tags: ['沙箱'], preset: false, rule, nowLabel: '沙箱回放', note: '沙箱候选规则' });
  sandbox.tasks = [task];
  advanceToSlot(sandbox, seed, endIndex, { timeline });
  const triggers = sandbox.triggers;
  const hitSamples = triggers.map((tr) => ({
    triggerId: tr.id, timeLabel: tr.timeLabel, asOf: tr.asOf, sourceKind: tr.sourceKind,
    summary: tr.summary,
    actual: tr.details?.[0]?.actualText || '', expected: tr.details?.[0]?.expectedText || '',
    leaves: (tr.details || []).map((l) => ({ label: l.label, actualText: l.actualText, expectedText: l.expectedText, status: l.status, detail: l.detail, sourceLabel: l.sourceLabel, asOf: l.asOf })),
  }));
  const runs = sandbox.runs;
  const insufficientRuns = runs.filter((r) => r.result === 'degraded' && r.degradedType === 'insufficient');
  const degradedRuns = runs.filter((r) => r.result === 'degraded');
  const pendingRuns = runs.filter((r) => r.result === 'pending');
  return {
    ok: true, sandbox: true, productionTouched: false,
    rule: deepClone(rule), validation,
    triggerCount: triggers.length,
    hitSamples,
    insufficientCount: insufficientRuns.length,
    degradedCount: degradedRuns.length,
    pendingRuns: pendingRuns.length,
    totalEvaluations: runs.length,
    timelineLength: timeline.length,
    fromLabel: timeline[0] ? fmtTime(timeline[0].ts) : '',
    toLabel: timeline[endIndex] ? fmtTime(timeline[endIndex].ts) : '',
    finalStatus: task.status,
    caveat: '沙箱回放：使用独立状态重放候选规则，不写入生产 runLog / triggers / dedupe / cooldown；数据为种子静态回放（含明确标注的合成演示项），不代表实时结果。',
  };
}

/* =========================================================================
 * 12d. 完整审计 JSON 导出
 * ========================================================================= */
export function buildAuditExport(state, seed) {
  const timeline = buildTimeline(seed);
  const nowTs = state.cursor >= 0 ? timeline[state.cursor].ts : cnTime(`${seed.meta.as_of} 09:30`);
  const health = getDataHealth(state, seed, timeline);
  const sourceHealth = getSourceHealth(state, seed, timeline);
  const stats = getTaskStats(state, seed);
  return {
    exportType: 'hengjian_audit_export', schemaVersion: 1, appVersion: VERSION,
    exportedAt: new Date().toISOString(), seedAsOf: seed.meta.as_of, nowLabel: fmtTime(nowTs),
    disclaimer: '仅用于监控提醒与审计回放，不构成投资建议；不荐股、不预测、不执行交易。',
    dataDisclosure: {
      real: ['2026-12-22 收盘快照（新浪财经）', '12 只 140 日经前复权日K（东方财富）', '12 只 1 分钟K线（240条/股，东方财富）', '12 指数 60 日历史'],
      synthetic: ['30秒逐笔重放（seed.tick_replay_demo，模拟）', '公告/日历/热榜事件（seed.event_demo，synthetic=true）'],
    },
    summary: stats,
    rules: state.tasks.map((t) => ({
      taskId: t.id, name: t.name, tags: t.tags || [], preset: !!t.preset, paused: !!t.paused,
      status: getTaskStatus(t, nowTs), lifecycle: getLifecycleState(t, nowTs),
      currentVersion: getCurrentVersion(t),
      versions: t.versions.map((v) => ({ version: v.version, createdAtLabel: v.createdAtLabel, note: v.note, rule: v.rule, diffFromPrev: v.diffFromPrev })),
    })),
    runs: state.runs,
    triggers: state.triggers,
    recoveries: state.recoveries,
    transitions: state.transitions || [],
    notifications: state.notifications || [],
    events: state.events || [],
    complianceEvents: state.complianceEvents || [],
    faults: state.faults,
    settings: state.settings,
    dedupe: state.dedupe,
    health: {
      status: health.status, label: health.label, asOf: health.asOf, checks: health.checks,
      sources: sourceHealth.rows, failClosed: sourceHealth.failClosed,
    },
  };
}

/** 风险雷达评分（全部来自种子真实字段与明确公式；合成事件仅作事件密度维度并标注） */
export function computeRiskRadar(seed) {
  const stocks = Object.values(seed.stocks);
  const m = seed.market;
  const avgAbsPct = stocks.reduce((a, s) => a + Math.abs(s.snapshot.changepercent), 0) / stocks.length;
  const maxTurnover = Math.max(...stocks.map((s) => s.snapshot.turnoverratio || 0));
  const weakCount = stocks.filter((s) => {
    const ind = s.indicators;
    return ind?.macd?.hist < 0 || (ind?.ma20 && s.snapshot.price < ind.ma20);
  }).length;
  const belowMa20 = stocks.filter((s) => s.snapshot.price < s.indicators.ma20).length;
  const syntheticEvents = (seed.event_demo || []).length;
  const scores = [
    { key: 'breadth', label: '市场宽度压力', value: clamp01((m.down / m.count) * 100), raw: `${(m.down / m.count * 100).toFixed(1)}% 下跌占比（${m.down}/${m.count}）`, formula: 'down / count × 100' },
    { key: 'volatility', label: '个股波动幅度', value: clamp01(avgAbsPct * 8), raw: `观察池平均 |涨跌幅| ${avgAbsPct.toFixed(2)}%`, formula: 'avg(|pct|) × 8（上限100）' },
    { key: 'turnover', label: '换手热度', value: clamp01(maxTurnover * 2.5), raw: `观察池最高换手 ${maxTurnover.toFixed(2)}%`, formula: 'max(turnover) × 2.5（上限100）' },
    { key: 'technical', label: '技术弱势', value: clamp01((belowMa20 / stocks.length) * 100), raw: `${belowMa20}/${stocks.length} 只低于 MA20；${weakCount} 只 MACD 柱为负或破 MA20`, formula: '低于MA20家数/观察池 × 100' },
    { key: 'events', label: '事件密度（合成演示）', value: clamp01(syntheticEvents * 25), raw: `${syntheticEvents} 条合成演示事件/日历/热榜（非真实新闻源）`, formula: '合成事件数 × 25（上限100）' },
  ];
  const composite = Math.round(scores.reduce((a, s) => a + s.value, 0) / scores.length);
  return { scores, composite, avgAbsPct, maxTurnover, belowMa20, syntheticEvents };
}
function clamp01(x) { return Math.max(0, Math.min(100, Math.round(x * 10) / 10)); }

/* ---------- 内置自检（用于浏览器“自检”入口，不替代 node 测试） ---------- */
export function runBuiltinSelfCheck(seed) {
  const checks = [];
  const push = (name, ok, detail) => checks.push({ name, ok, detail });
  try {
    const st = createInitialState(seed, { runToClose: true });
    const presetCount = st.tasks.filter((t) => t.preset).length;
  push('预置任务数量 ≥ 6', presetCount >= 6, `${presetCount} 个预置任务（共 ${st.tasks.length} 个任务）`);
    push('回放至收盘产生触发', st.triggers.length > 0, `${st.triggers.length} 条触发、${st.recoveries.length} 条恢复`);
    const c = parseNaturalLanguage('常山北明 1 分钟内跌幅超过 2%', seed);
    push('NL 解析示例', c.kind === 'draft' && c.rule?.conditions?.length === 1, c.rule?.conditions?.[0]?.label || '解析失败');
    const r = parseNaturalLanguage('推荐买什么股票', seed);
    push('合规拒答', r.kind === 'refusal', r.message || '未拒答');
    const ind = computeIndicators(seed.stocks['000158'].daily_bars);
    const lastK = ind.kdj[ind.kdj.length - 1], lastM = ind.macd;
    const n = ind.closes.length - 1;
    const kOk = Math.abs(r2(lastK.k) - seed.stocks['000158'].indicators.kdj.k) < 0.011
      && Math.abs(r2(lastK.d) - seed.stocks['000158'].indicators.kdj.d) < 0.011
      && Math.abs(r3(lastM.dif[n]) - seed.stocks['000158'].indicators.macd.dif) < 0.0015
      && Math.abs(r3(lastM.hist[n]) - seed.stocks['000158'].indicators.macd.hist) < 0.0015;
    push('指标与种子一致（KDJ/MACD）', kOk, `K=${r2(lastK.k)} / ${seed.stocks['000158'].indicators.kdj.k}, HIST=${r3(lastM.hist[n])}`);
    const v = validateRule({ ...PRESET_RULES[0], id: 'x' }, seed);
    push('规则校验器', v.valid, v.valid ? '预置规则合法' : v.errors.map((e) => e.message).join('；'));
    const stPit = createInitialState(seed, { runToClose: false });
    advanceToSlot(stPit, seed, 12);
    const pit = runTaskNow(stPit, seed, 'T03', 'selfcheck');
    push('P0 未来函数防护（09:32 拒绝日线检查）', !!pit.notDue && !stPit.triggers.some((t) => t.taskId === 'T03'), `${pit.notDue ? '已拒绝非调度时点' : '未拦截'}；T03 触发数 ${stPit.triggers.filter((t) => t.taskId === 'T03').length}`);
    const sb = replayRule(PRESET_RULES.find((p) => p.id === 'T03'), seed);
    push('回放沙箱（独立状态）', sb.ok && sb.triggerCount === 1 && sb.productionTouched === false, `触发 ${sb.triggerCount} 次，未污染生产状态`);
    const tplBad = TEMPLATES.filter((t) => !validateRule(t.rule, seed).valid).length;
    push('模板库 10+ 且全部合法', TEMPLATES.length >= 10 && tplBad === 0, `${TEMPLATES.length} 条模板，非法 ${tplBad}`);
    const rh = checkRuleHealth(PRESET_RULES[0], seed);
    push('规则体检 checkRuleHealth', rh.score >= 0 && rh.score <= 100 && !!rh.grade, `${rh.grade} · ${rh.score} 分 · ${rh.issues.length} 条建议`);
    push('通知中心与状态时间线', (st.notifications || []).length >= st.triggers.length && (st.transitions || []).length > 0, `${(st.notifications || []).length} 条通知 / ${(st.transitions || []).length} 条状态迁移`);
    const health = getDataHealth(st, seed);
    push('数据健康条', !!health.status, `${health.label} · as-of ${health.asOf}`);
  } catch (e) {
    push('内置自检异常', false, String(e));
  }
  return { ok: checks.every((c) => c.ok), checks };
}

export const VERSION = '1.1.0';
