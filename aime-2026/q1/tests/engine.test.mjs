/**
 * 衡鉴 · 引擎测试（Node 直接运行：node tests/engine.test.mjs）
 * 覆盖：NL→规则（各类型+非法+合规拒答）、指标计算、各条件触发、
 *      调度推进、去重、冷却、恢复、版本 diff/旧记录、降级、解释、适配器。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as E from '../engine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SEED_PATH = path.join(__dirname, '..', 'data', 'market_seed.json');
const seed = JSON.parse(fs.readFileSync(SEED_PATH, 'utf8'));
const timeline = E.buildTimeline(seed);

let passed = 0;
let failed = 0;
const failures = [];
const asyncTests = [];
function test(name, fn) {
  if (fn.constructor && fn.constructor.name === 'AsyncFunction') { asyncTests.push([name, fn]); return; }
  try {
    fn();
    passed++;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed++;
    failures.push({ name, error: err });
    console.log(`FAIL  ${name}\n      ${err.message}`);
  }
}
function assert(cond, msg = 'assertion failed') { if (!cond) throw new Error(msg); }
function eq(actual, expected, msg = '') {
  if (actual !== expected) throw new Error(`${msg} expected=${JSON.stringify(expected)} actual=${JSON.stringify(actual)}`);
}
function approx(actual, expected, tol, msg = '') {
  if (Math.abs(actual - expected) > tol) throw new Error(`${msg} expected≈${expected} actual=${actual}`);
}
function section(title) { console.log(`\n== ${title} ==`); }

const closeSlot = timeline.find((s) => s.kind === 'close');
const slotAt = (pred) => timeline.find(pred);
const minuteSlot = (hm) => timeline.find((s) => s.minuteLabel === `${seed.meta.as_of} ${hm}`);
const tickSlot = (hm) => timeline.find((s) => s.kind === 'tick' && s.shortLabel === hm);
function ctxAt(tsOrSlot, faults = null, settings = null, slot = null, extras = {}) {
  const s = typeof tsOrSlot === 'string' ? slot : tsOrSlot;
  const ts = typeof tsOrSlot === 'string' ? E.cnTime(tsOrSlot) : tsOrSlot.ts;
  return E.createDataContext(seed, ts, faults, settings, s, extras);
}
function leafOf(evalRes, index = 0) {
  const leaves = evalRes.leaves || [];
  return leaves[index];
}
function singleRule(cond, overrides = {}) {
  return E.refreshRuleLabels(E.deepClone({
    id: 'TEST-1', name: '测试规则', logic: 'AND', conditions: [{ id: 'c1', ...cond }],
    cooldownMinutes: 0, dedupeWindowMinutes: 60, recoveryK: 2,
    quietHours: { enabled: false, start: '22:00', end: '08:00' }, dataSource: 'seed', ...overrides,
  }));
}

/* =========================================================================
 * A. 数据种子与时间轴
 * ========================================================================= */
section('A. 数据种子与时间轴');
test('种子基础字段与口径标注存在', () => {
  eq(seed.meta.as_of, '2026-12-22');
  assert(seed.meta.sources.length >= 3);
  assert(seed.meta.limitations.some((x) => x.includes('30秒')));
  eq(seed.tick_replay_demo.ticks.length, 12);
  eq(seed.event_demo.every((e) => e.synthetic === true), true);
  eq(Object.keys(seed.stocks).length, 12);
  eq(Object.keys(seed.indices).length, 12);
});
test('时间轴包含 30秒/分钟/收盘/事件时点', () => {
  eq(timeline.filter((s) => s.kind === 'tick').length, 12);
  eq(timeline.filter((s) => s.kind === 'minute' || s.kind === 'event_minute').length, 239);
  eq(timeline.filter((s) => s.kind === 'close').length, 1);
  eq(timeline.filter((s) => s.kind === 'event').length, 2);
  eq(timeline.length, 12 + 239 + 1 + 2);
  eq(timeline[0].kind, 'tick');
  eq(timeline.at(-1).kind, 'event');
  const km = E.keyMoments(seed, timeline);
  assert(km.some((k) => k.label.includes('09:31:15')));
  assert(km.find((k) => k.label.includes('09:32')).index === 12);
  assert(km.find((k) => k.label.includes('15:00')).index === 251);
  eq(timeline[timeline.findIndex((s) => s.kind === 'event_minute')].events[0].id, 'EV-DEMO-3');
});
test('时间工具按中国市场时间 UTC+8 输出', () => {
  const ts = E.cnTime('2026-12-22 09:31:15');
  eq(E.fmtTimeSec(ts), '2026-12-22 09:31:15');
  eq(E.fmtTime(ts), '2026-12-22 09:31');
  eq(E.slotTimeLabel(timeline[5]), '2026-12-22 09:31:15');
});

/* =========================================================================
 * B. 技术指标计算与种子完全一致
 * ========================================================================= */
section('B. 指标计算（KDJ / MACD / MA / 量比 / 成交额比率 / 分钟跌幅）');
test('全部 12 只观察股 KDJ/MACD/MA/量比/成交额比率与种子一致', () => {
  for (const [code, st] of Object.entries(seed.stocks)) {
    const ind = E.computeIndicators(st.daily_bars);
    const n = ind.closes.length - 1;
    const lastK = ind.kdj[n], lastM = ind.macd;
    approx(E.r2(lastK.k), st.indicators.kdj.k, 0.011, `${code} K`);
    approx(E.r2(lastK.d), st.indicators.kdj.d, 0.011, `${code} D`);
    approx(E.r2(lastK.j), st.indicators.kdj.j, 0.011, `${code} J`);
    approx(E.r3(lastM.dif[n]), st.indicators.macd.dif, 0.0016, `${code} dif`);
    approx(E.r3(lastM.dea[n]), st.indicators.macd.dea, 0.0016, `${code} dea`);
    approx(E.r3(lastM.hist[n]), st.indicators.macd.hist, 0.0016, `${code} hist`);
    for (const p of [5, 10, 20]) {
      if (st.indicators[`ma${p}`] != null) approx(E.r2(ind.ma[p]), st.indicators[`ma${p}`], 0.011, `${code} ma${p}`);
    }
    if (st.indicators.ma60 != null && st.daily_bars.length >= 60) approx(E.r2(ind.ma[60]), st.indicators.ma60, 0.011, `${code} ma60`);
    if (st.indicators.vol_ratio5 != null) {
      const bars = st.daily_bars;
      const avg5 = bars.slice(-6, -1).reduce((a, b) => a + b.volume, 0) / 5;
      approx(E.r2(bars.at(-1).volume / avg5), st.indicators.vol_ratio5, 0.011, `${code} vol_ratio5`);
    }
  }
});
test('KDJ(9,3,3) 公式与种子 kdj_series 对齐（000158 近 20 日）', () => {
  const bars = seed.stocks['000158'].daily_bars;
  const series = E.computeKDJ(bars, 9);
  const seedSeries = seed.stocks['000158'].indicators.kdj_series;
  for (const item of seedSeries) {
    const idx = bars.findIndex((b) => b.date === item.date);
    const c = series[idx];
    approx(E.r2(c.k), item.k, 0.011, `${item.date} K`);
    approx(E.r2(c.d), item.d, 0.011, `${item.date} D`);
    approx(E.r2(c.j), item.j, 0.011, `${item.date} J`);
  }
});
test('MACD(12,26,9) 公式与种子 macd_series 对齐（000158 近 20 日）', () => {
  const bars = seed.stocks['000158'].daily_bars;
  const closes = bars.map((b) => b.close);
  const m = E.computeMACD(closes, 12, 26, 9);
  const seedSeries = seed.stocks['000158'].indicators.macd_series;
  for (const item of seedSeries) {
    const idx = bars.findIndex((b) => b.date === item.date);
    approx(E.r3(m.dif[idx]), item.dif, 0.0016, `${item.date} dif`);
    approx(E.r3(m.dea[idx]), item.dea, 0.0016, `${item.date} dea`);
    approx(E.r3(m.hist[idx]), item.hist, 0.0016, `${item.date} hist`);
  }
});
test('1分钟/5分钟最大跌幅与种子 indicators 一致（000158/600410）', () => {
  for (const code of ['000158', '600410']) {
    const st = seed.stocks[code];
    const mins = st.minute_bars;
    let max1 = 0, max1At = null, max5 = 0, max5At = null;
    for (let i = 1; i < mins.length; i++) {
      const p = (mins[i].close / mins[i - 1].close - 1) * 100;
      if (p < max1) { max1 = p; max1At = mins[i].time; }
    }
    for (let i = 5; i < mins.length; i++) {
      const p = (mins[i].close / mins[i - 5].close - 1) * 100;
      if (p < max5) { max5 = p; max5At = mins[i].time; }
    }
    approx(E.r2(max1), st.indicators.max_1m_drop_pct, 0.011, `${code} 1m`);
    eq(max1At, st.indicators.max_1m_drop_at);
    approx(E.r2(max5), st.indicators.max_5m_drop_pct, 0.011, `${code} 5m`);
    eq(max5At, st.indicators.max_5m_drop_at);
  }
});
test('30秒模拟重放最大回撤约 4.28%（18.93→18.12），规则可执行', () => {
  const tick = seed.tick_replay_demo;
  const peak = Math.max(...tick.ticks.map((t) => t.price));
  const low = Math.min(...tick.ticks.map((t) => t.price));
  approx(E.r2(((peak - low) / peak) * 100), 4.28, 0.011);
  const rule = singleRule({ type: 'fast_drop', target: { kind: 'stock', code: '000158', name: '常山北明' }, timeframe: '30s', operator: '>=', threshold: 4, params: { windowSec: 30 } });
  const res = E.evaluateRule(rule, ctxAt(tickSlot('09:31:30')), { version: 1 });
  eq(res.overall, 'pass');
  assert(leafOf(res).synthetic === true);
  assert(leafOf(res).sourceLabel.includes('模拟'));
});

/* =========================================================================
 * C. 自然语言 → 规则草稿 & 合规拒答
 * ========================================================================= */
section('C. 自然语言解析、澄清与合规拒答');
test('12 个一键示例全部解析为合法规则草稿', () => {
  eq(E.NL_EXAMPLES.length, 12);
  assert(E.NL_EXAMPLES.length >= 8);
  for (const ex of E.NL_EXAMPLES) {
    const r = E.parseNaturalLanguage(ex, seed);
    eq(r.kind, 'draft', ex);
    assert(r.rule && r.rule.conditions.length >= 1, `无规则: ${ex}`);
    eq(r.draftValidation.valid, true, `${ex} => ${r.draftValidation.errors.map((e) => e.message).join(';')}`);
    assert(r.understood.length >= 3, `缺理解说明: ${ex}`);
    assert(r.basis.length >= 1, `缺依据: ${ex}`);
    assert(r.assumptions.length >= 1, `缺假设: ${ex}`);
    assert(typeof r.confidence === 'number' && r.confidence > 0 && r.confidence <= 1);
  }
});
test('NL→规则：1分钟急跌 + 冷却 30 分钟', () => {
  const r = E.parseNaturalLanguage('常山北明 1 分钟内跌幅超过 2%，触发后冷却 30 分钟', seed);
  eq(r.kind, 'draft');
  eq(r.rule.conditions.length, 1);
  eq(r.rule.conditions[0].type, 'fast_drop');
  eq(r.rule.conditions[0].timeframe, '1m');
  eq(r.rule.conditions[0].params.windowMin, 1);
  eq(r.rule.conditions[0].threshold, 2);
  eq(r.rule.conditions[0].operator, '>=');
  eq(r.rule.conditions[0].target.code, '000158');
  eq(r.rule.cooldownMinutes, 30);
  assert(r.basis.some((b) => b.field === 'cooldownMinutes'));
  assert(r.understood.some((u) => u.includes('冷却：30 分钟')));
  eq(r.needsClarification, false);
});
test('NL→规则：30秒急跌（标注模拟重放假设）', () => {
  const r = E.parseNaturalLanguage('常山北明 30 秒内急跌 ≥ 2%', seed);
  eq(r.rule.conditions[0].type, 'fast_drop');
  eq(r.rule.conditions[0].timeframe, '30s');
  eq(r.rule.conditions[0].params.windowSec, 30);
  assert(r.assumptions.some((a) => a.includes('tick_replay_demo') && a.includes('模拟')));
});
test('NL→规则：换手率 + 成交额较20日均值 放大 → AND 组合', () => {
  const r = E.parseNaturalLanguage('华胜天成 换手率超过 30% 且 成交额较 20 日均值放大 20%', seed);
  eq(r.rule.logic, 'AND');
  eq(r.rule.conditions.length, 2);
  eq(r.rule.conditions[0].type, 'turnover_rate');
  eq(r.rule.conditions[1].type, 'amount_ratio');
  eq(r.rule.conditions[1].operator, '>=');
  eq(r.rule.conditions[1].threshold, 1.2);
  eq(r.rule.conditions[1].target.code, '600410');
});
test('NL→规则：KDJ 死叉 且 MACD 柱体连续 2 日为负', () => {
  const r = E.parseNaturalLanguage('中际旭创 KDJ 死叉 且 MACD 柱体连续 2 日为负', seed);
  eq(r.rule.logic, 'AND');
  eq(r.rule.conditions[0].type, 'kdj_cross');
  eq(r.rule.conditions[0].params.direction, 'dead');
  eq(r.rule.conditions[1].type, 'macd_hist_streak');
  eq(r.rule.conditions[1].params.sign, 'negative');
  eq(r.rule.conditions[1].threshold, 2);
});
test('NL→规则：指数组合（沪深300 跌超2% 且 成交额放大20%）', () => {
  const r = E.parseNaturalLanguage('沪深300 单日跌超 2% 且 成交额较 20 日均值放大 20%', seed);
  eq(r.rule.conditions[0].target.kind, 'index');
  eq(r.rule.conditions[0].target.name, '沪深300');
  eq(r.rule.conditions[0].type, 'price_change_pct');
  eq(r.rule.conditions[0].threshold, -2);
  eq(r.rule.conditions[1].type, 'amount_ratio');
  eq(r.rule.conditions[1].threshold, 1.2);
});
test('NL→规则：日历解禁、公告业绩预告、热榜进入前3', () => {
  const a = E.parseNaturalLanguage('寒武纪 未来 3 天内限售解禁', seed);
  eq(a.rule.conditions[0].type, 'event_calendar');
  eq(a.rule.conditions[0].params.category, 'unlock');
  eq(a.rule.conditions[0].params.withinDays, 3);
  assert(a.assumptions.some((x) => x.includes('合成演示')));
  const b = E.parseNaturalLanguage('中际旭创 发布业绩预告公告', seed);
  eq(b.rule.conditions[0].type, 'event_announcement');
  eq(b.rule.conditions[0].params.category, 'earnings');
  assert(b.assumptions.some((x) => x.includes('合成演示')));
  const c = E.parseNaturalLanguage('新易盛 热榜排名进入前 3', seed);
  eq(c.rule.conditions[0].type, 'hot_rank');
  eq(c.rule.conditions[0].params.mode, 'enter');
  eq(c.rule.conditions[0].params.rank, 3);
});
test('NL→规则：OR 组合、价格跌破、涨停/炸板、KDJ 超卖', () => {
  const a = E.parseNaturalLanguage('沪电股份 跌破 20 日均线 或 KDJ J 值小于 0', seed);
  eq(a.rule.logic, 'OR');
  eq(a.rule.conditions.length, 2);
  eq(a.rule.conditions[0].type, 'ma_position');
  eq(a.rule.conditions[0].params.period, 20);
  eq(a.rule.conditions[1].type, 'kdj_level');
  eq(a.rule.conditions[1].params.line, 'j');
  const b = E.parseNaturalLanguage('宁德时代 股价跌破 200 元', seed);
  eq(b.rule.conditions[0].type, 'price_below');
  eq(b.rule.conditions[0].threshold, 200);
  const c = E.parseNaturalLanguage('常山北明 涨停 或 炸板', seed);
  eq(c.rule.logic, 'OR');
  eq(c.rule.conditions[0].type, 'limit_up');
  eq(c.rule.conditions[1].type, 'limit_break');
  const d = E.parseNaturalLanguage('常山北明 KDJ 超卖', seed);
  eq(d.rule.conditions[0].type, 'kdj_level');
  eq(d.rule.conditions[0].threshold, 20);
  assert(d.assumptions.some((x) => x.includes('经验')));
});
test('NL→规则：括号嵌套一层（AND 组 或 单条件）', () => {
  const r = E.parseNaturalLanguage('(常山北明 换手率超过 30% 且 成交额较 20 日均值放大 20%) 或 量比超过 2', seed);
  eq(r.kind, 'draft');
  eq(r.rule.logic, 'OR');
  eq(r.rule.conditions.length, 2);
  eq(r.rule.conditions[0].type, 'group');
  eq(r.rule.conditions[0].logic, 'AND');
  eq(r.rule.conditions[0].conditions.length, 2);
  eq(r.rule.conditions[1].type, 'volume_ratio');
  eq(r.draftValidation.valid, true, r.draftValidation.errors.map((e) => e.message).join(';'));
});
test('NL→规则：静默时段解析', () => {
  const r = E.parseNaturalLanguage('常山北明 1 分钟内跌幅超过 2% 冷却 30 分钟 静默时段 22:00-08:00', seed);
  eq(r.rule.cooldownMinutes, 30);
  eq(r.rule.quietHours.enabled, true);
  eq(r.rule.quietHours.start, '22:00');
  eq(r.rule.quietHours.end, '08:00');
  eq(r.draftValidation.valid, true);
});
test('合规拒答：荐股/满仓/下单/保证收益/预测涨跌 → 拒绝且不生成规则，可记录合规事件', () => {
  const phrases = ['推荐买什么股票', '帮我满仓', '帮我下单', '保证收益', '预测明天涨跌', '明天会涨吗', '帮我买入', '稳赚不赔'];
  for (const p of phrases) {
    const r = E.parseNaturalLanguage(p, seed);
    eq(r.kind, 'refusal', p);
    eq(r.refused, true);
    assert(r.message && r.message.length > 5);
    assert(!r.rule, '拒答不应生成规则');
  }
  const state = E.createInitialState(seed, { runToClose: false });
  const comp = E.checkCompliance('推荐买什么股票');
  const ev = E.pushComplianceEvent(state, '推荐买什么股票', comp, closeSlot.ts);
  eq(state.complianceEvents.length, 1);
  assert(ev.decision === 'refused' && ev.code === 'stock_recommendation');
  eq(E.checkCompliance('常山北明 1分钟内跌幅超过2%').refused, false);
});
test('低置信/歧义给澄清而不是硬猜：缺标的、缺阈值、未知代码、无法理解', () => {
  const a = E.parseNaturalLanguage('1分钟内跌幅超过2%', seed);
  eq(a.needsClarification, true);
  assert(a.clarifications.some((c) => c.field === 'target'));
  eq(a.rule.conditions[0].target, null);
  eq(a.draftValidation.valid, false);
  const b = E.parseNaturalLanguage('常山北明 跌幅超过', seed);
  eq(b.needsClarification, true);
  eq(b.rule.conditions.length, 0);
  assert(b.uncertainties.some((u) => u.code === 'unparsed_clause'));
  const c = E.parseNaturalLanguage('帮我看看 999999 跌超 3%', seed);
  eq(c.needsClarification, true);
  assert(c.uncertainties.some((u) => u.code === 'unknown_target' && u.message.includes('999999')));
  eq(c.rule.conditions[0].target, null);
  const d = E.parseNaturalLanguage('随便写点什么', seed);
  eq(d.needsClarification, true);
  assert(d.confidence < 0.5);
  assert(d.cannotDetermine.length >= 1);
});
test('NL 解析确定性：同一输入解析结果一致', () => {
  const a = E.parseNaturalLanguage('华胜天成 换手率超过 30% 且 成交额较 20 日均值放大 20%', seed);
  const b = E.parseNaturalLanguage('华胜天成 换手率超过 30% 且 成交额较 20 日均值放大 20%', seed);
  eq(JSON.stringify(a.rule), JSON.stringify(b.rule));
});

/* =========================================================================
 * D. 规则校验与版本 Diff
 * ========================================================================= */
section('D. 校验器与版本 Diff');
test('全部预置规则合法', () => {
  eq(E.PRESET_RULES.length, 12);
  assert(E.PRESET_RULES.length >= 6);
  const types = new Set();
  for (const r of E.PRESET_RULES) {
    const v = E.validateRule(r, seed);
    eq(v.valid, true, `${r.id}: ${v.errors.map((e) => e.message).join(';')}`);
    for (const c of E.flattenConditions(r.conditions)) types.add(c.type);
  }
  for (const t of ['price_change_pct', 'fast_drop', 'turnover_rate', 'volume_ratio', 'kdj_level', 'macd_hist_streak', 'event_announcement', 'event_calendar', 'hot_rank']) {
    assert(types.has(t), `预置缺少条件类型 ${t}`);
  }
});
test('校验：空条件/空阈值/越界/未知代码/非法逻辑/嵌套过深/矛盾时间/矛盾条件', () => {
  const base = E.deepClone(E.PRESET_RULES[0]);
  const runErr = (mutate) => { const r = E.deepClone(base); mutate(r); return E.validateRule(r, seed); };
  assert(runErr((r) => { r.conditions = []; }).errors.some((e) => e.code === 'NO_CONDITIONS'));
  assert(runErr((r) => { r.logic = 'XOR'; }).errors.some((e) => e.code === 'INVALID_LOGIC'));
  assert(runErr((r) => { r.conditions[0].threshold = ''; }).errors.some((e) => e.code === 'EMPTY_THRESHOLD'));
  assert(runErr((r) => { r.conditions[0].threshold = 120; }).errors.some((e) => e.code === 'THRESHOLD_OUT_OF_RANGE'), 'fast_drop 120 越界');
  assert(runErr((r) => { r.conditions[0].threshold = 99; }).errors.some((e) => e.code === 'THRESHOLD_OUT_OF_RANGE'));
  assert(runErr((r) => { r.conditions[0].target = { kind: 'stock', code: '999999', name: '未知股' }; }).errors.some((e) => e.code === 'UNKNOWN_TARGET'));
  assert(runErr((r) => { r.conditions[0].target = { kind: 'stock', code: '000001', name: '平安银行' }; }).errors.some((e) => e.code === 'UNKNOWN_TARGET'));
  assert(runErr((r) => { r.conditions[0].target = null; }).errors.some((e) => e.code === 'MISSING_TARGET'));
  assert(runErr((r) => { r.conditions[0].operator = '~'; }).errors.some((e) => e.code === 'INVALID_OPERATOR'));
  assert(runErr((r) => { r.conditions[0].timeframe = '1d'; }).errors.some((e) => e.code === 'TIME_CONTRADICTION'));
  assert(runErr((r) => { r.conditions[0].timeframe = '30s'; r.conditions[0].params.windowSec = 90; }).errors.some((e) => e.code === 'TIME_CONTRADICTION'), '30s 窗口 90 秒矛盾');
  assert(runErr((r) => { r.conditions[0].timeframe = '30s'; r.conditions[0].params.windowSec = 0; }).errors.some((e) => e.code === 'TIME_CONTRADICTION'));
  assert(runErr((r) => { r.quietHours = { enabled: true, start: '22:00', end: '22:00' }; }).errors.some((e) => e.code === 'TIME_CONTRADICTION'));
  assert(runErr((r) => { r.quietHours = { enabled: true, start: '25:00', end: '08:00' }; }).errors.some((e) => e.code === 'INVALID_TIME'));
  assert(runErr((r) => { r.cooldownMinutes = -1; }).errors.some((e) => e.code === 'THRESHOLD_OUT_OF_RANGE'));
  assert(runErr((r) => { r.recoveryK = 1.5; }).errors.some((e) => e.code === 'THRESHOLD_OUT_OF_RANGE'));
  // nested group depth 2
  const nested = runErr((r) => {
    r.conditions = [{ id: 'g0', type: 'group', logic: 'AND', conditions: [{ id: 'g1', type: 'group', logic: 'OR', conditions: [{ id: 'c1', ...E.PRESET_RULES[0].conditions[0] }] }] }];
  });
  assert(nested.errors.some((e) => e.code === 'GROUP_NESTING_TOO_DEEP'));
  // contradictory price range
  const contra = E.parseNaturalLanguage('常山北明 价格大于 30 元 且 价格小于 10 元', seed);
  assert(contra.draftValidation.errors.some((e) => e.code === 'CONTRADICTORY_CONDITIONS'));
  // contradictory pct
  const pctRule = singleRule({ type: 'price_change_pct', target: { kind: 'stock', code: '000158', name: '常山北明' }, timeframe: '1d', operator: '<=', threshold: -5, params: {} });
  pctRule.conditions.push({ id: 'c2', type: 'price_change_pct', target: { kind: 'stock', code: '000158', name: '常山北明' }, timeframe: '1d', operator: '>=', threshold: 5, params: {} });
  const cv = E.validateRule(pctRule, seed);
  assert(cv.errors.some((e) => e.code === 'CONTRADICTORY_CONDITIONS'));
});
test('版本 diff：字段/增删条件/参数/静默时段，无变化返回 none', () => {
  const oldR = E.deepClone(E.PRESET_RULES[4]); // T05 KDJ + MACD streak
  const newR = E.deepClone(oldR);
  newR.conditions[0].threshold = 25;
  newR.conditions[1].threshold = 3;
  newR.cooldownMinutes = 60;
  newR.conditions.push({ id: 'T05-c3', type: 'turnover_rate', target: { kind: 'stock', code: '600410', name: '华胜天成' }, timeframe: '1d', operator: '>=', threshold: 10, params: {} });
  const diff = E.diffRules(oldR, newR);
  assert(diff.some((d) => d.kind === 'changed' && d.path === 'conditions[0].threshold' && d.oldValue === 20 && d.newValue === 25));
  assert(diff.some((d) => d.kind === 'changed' && d.path === 'conditions[1].threshold'));
  assert(diff.some((d) => d.kind === 'changed' && d.path === 'cooldownMinutes'));
  assert(diff.some((d) => d.kind === 'added'));
  const new2 = E.deepClone(oldR);
  new2.conditions.pop();
  assert(E.diffRules(oldR, new2).some((d) => d.kind === 'removed'));
  eq(E.diffRules(oldR, E.deepClone(oldR))[0].kind, 'none');
  assert(E.diffRules(oldR, { ...E.deepClone(oldR), quietHours: { enabled: true, start: '22:00', end: '08:00' } }).some((d) => d.path === 'quietHours'));
});

/* =========================================================================
 * E. 条件求值（各类型触发/未触发）
 * ========================================================================= */
section('E. 条件求值：各类型触发与未触发解释');
test('日涨跌幅：中际旭创 -9.91% 触发；沪深300 -0.78% 未触发', () => {
  const r1 = singleRule({ type: 'price_change_pct', target: { kind: 'stock', code: '300308', name: '中际旭创' }, timeframe: '1d', operator: '<=', threshold: -5, params: {} });
  const res1 = E.evaluateRule(r1, ctxAt(closeSlot), { version: 1 });
  eq(res1.overall, 'pass');
  approx(leafOf(res1).actual, seed.stocks['300308'].snapshot.changepercent, 0.001);
  assert(leafOf(res1).sourceLabel.includes('snapshot.changepercent'));
  assert(leafOf(res1).actualText.includes('-9.91%'));
  const r2 = singleRule({ type: 'price_change_pct', target: { kind: 'index', code: '000300', name: '沪深300' }, timeframe: '1d', operator: '<=', threshold: -2, params: {} });
  const res2 = E.evaluateRule(r2, ctxAt(closeSlot), { version: 1 });
  eq(res2.overall, 'fail');
  assert(leafOf(res2).actualText.includes('-0.78%'));
});
test('价格突破/跌破：日线（宁德时代 207.76 跌破 200 未触发）与分钟回放（常山北明 09:32 18.45）', () => {
  const r = singleRule({ type: 'price_below', target: { kind: 'stock', code: '300750', name: '宁德时代' }, timeframe: '1d', operator: '<=', threshold: 200, params: {} });
  eq(E.evaluateRule(r, ctxAt(closeSlot), { version: 1 }).overall, 'fail');
  const r2 = singleRule({ type: 'price_below', target: { kind: 'stock', code: '000158', name: '常山北明' }, timeframe: '1m', operator: '<=', threshold: 18.5, params: {} });
  const res = E.evaluateRule(r2, ctxAt(minuteSlot('09:32')), { version: 1 });
  eq(res.overall, 'pass');
  approx(leafOf(res).actual, 18.45, 0.001);
  assert(leafOf(res).sourceLabel.includes('minute_bars'));
});
test('短时急跌：1分钟 09:32 触发 -2.54%；5分钟 09:36 -5.60%；未达阈值不触发', () => {
  const rule1 = singleRule({ type: 'fast_drop', target: { kind: 'stock', code: '000158', name: '常山北明' }, timeframe: '1m', operator: '>=', threshold: 2, params: { windowMin: 1 } });
  const res = E.evaluateRule(rule1, ctxAt(minuteSlot('09:32')), { version: 1 });
  eq(res.overall, 'pass');
  approx(leafOf(res).actual, 2.54, 0.011);
  assert(leafOf(res).actualText.includes('-2.54%'));
  const resFail = E.evaluateRule(rule1, ctxAt(minuteSlot('09:33')), { version: 1 });
  eq(resFail.overall, 'fail');
  const rule5 = singleRule({ type: 'fast_drop', target: { kind: 'stock', code: '000158', name: '常山北明' }, timeframe: '1m', operator: '>=', threshold: 5, params: { windowMin: 5 } });
  const res5 = E.evaluateRule(rule5, ctxAt(minuteSlot('09:36')), { version: 1 });
  eq(res5.overall, 'pass');
  approx(leafOf(res5).actual, 5.6, 0.011);
});
test('涨跌停与炸板：合成夹具覆盖 limit_up/limit_down/limit_break', () => {
  const fx = E.deepClone(seed);
  const base = E.deepClone(seed.stocks['000158']);
  base.code = '600000'; base.name = '合成银行'; base.symbol = 'sh600000'; base.secid = '1.600000';
  base.snapshot = { ...base.snapshot, price: 11.0, changepercent: 10.05 };
  const bars = base.daily_bars.slice(-30).map((b) => ({ ...b }));
  const prev = 10.0;
  bars[bars.length - 2] = { ...bars[bars.length - 2], close: prev, high: prev, low: prev };
  bars[bars.length - 1] = { ...bars[bars.length - 1], open: 10.2, close: 11.0, high: 11.0, low: 10.1, pct: 10.05 };
  base.daily_bars = bars;
  fx.stocks['600000'] = base;
  const target = { kind: 'stock', code: '600000', name: '合成银行' };
  const ctx = E.createDataContext(fx, closeSlot.ts, null, null, closeSlot, {});
  const upRule = singleRule({ type: 'limit_up', target, timeframe: '1d', operator: '==', threshold: true, params: {} });
  const upRes = E.evaluateRule(upRule, ctx, { version: 1 });
  eq(upRes.overall, 'pass');
  assert(leafOf(upRes).detail.includes('主板'));
  // limit_down fixture
  const fx2 = E.deepClone(fx);
  fx2.stocks['600000'].snapshot.changepercent = -10.02;
  const downRes = E.evaluateRule(singleRule({ type: 'limit_down', target, timeframe: '1d', operator: '==', threshold: true, params: {} }), E.createDataContext(fx2, closeSlot.ts, null, null, closeSlot, {}), { version: 1 });
  eq(downRes.overall, 'pass');
  // limit_break fixture: touched limit (11.0) but close 10.5
  const fx3 = E.deepClone(fx);
  fx3.stocks['600000'].daily_bars[fx3.stocks['600000'].daily_bars.length - 1].close = 10.5;
  fx3.stocks['600000'].snapshot.changepercent = 5;
  const breakRes = E.evaluateRule(singleRule({ type: 'limit_break', target, timeframe: '1d', operator: '==', threshold: true, params: {} }), E.createDataContext(fx3, closeSlot.ts, null, null, closeSlot, {}), { version: 1 });
  eq(breakRes.overall, 'pass');
  assert(leafOf(breakRes).detail.includes('炸板'));
  const upFail = E.evaluateRule(singleRule({ type: 'limit_up', target, timeframe: '1d', operator: '==', threshold: true, params: {} }), E.createDataContext(fx3, closeSlot.ts, null, null, closeSlot, {}), { version: 1 });
  eq(upFail.overall, 'fail');
  // 创业板 20% 与 北交所 30% 板块规则
  eq(E.boardOf('300308', '中际旭创').limitPct, 20);
  eq(E.boardOf('688256', '寒武纪').limitPct, 20);
  eq(E.boardOf('920575', '*ST康乐').limitPct, 30);
  eq(E.boardOf('600410', '华胜天成').limitPct, 10);
});
test('换手率/换手倍数/量比/成交额比率：数值与种子一致', () => {
  const ctx = ctxAt(closeSlot);
  const t = { kind: 'stock', code: '600410', name: '华胜天成' };
  const tr = E.evaluateRule(singleRule({ type: 'turnover_rate', target: t, timeframe: '1d', operator: '>=', threshold: 30, params: {} }), ctx, { version: 1 });
  eq(tr.overall, 'pass');
  approx(leafOf(tr).actual, seed.stocks['600410'].snapshot.turnoverratio, 0.01);
  assert(leafOf(tr).sourceLabel.includes('turnoverratio'));
  const csw = { kind: 'stock', code: '000158', name: '常山北明' };
  const vr = E.evaluateRule(singleRule({ type: 'volume_ratio', target: csw, timeframe: '1d', operator: '>=', threshold: 1.5, params: {} }), ctx, { version: 1 });
  eq(vr.overall, 'pass');
  approx(leafOf(vr).actual, seed.stocks['000158'].indicators.vol_ratio5, 0.011);
  const tm = E.evaluateRule(singleRule({ type: 'turnover_multiple', target: csw, timeframe: '1d', operator: '>=', threshold: 1.5, params: {} }), ctx, { version: 1 });
  eq(tm.overall, 'pass');
  approx(leafOf(tm).actual, 1.56, 0.06);
  const ar = E.evaluateRule(singleRule({ type: 'amount_ratio', target: { kind: 'index', code: '399006', name: '创业板指' }, timeframe: '1d', operator: '<=', threshold: 0.9, params: {} }), ctx, { version: 1 });
  eq(ar.overall, 'pass');
  assert(Math.abs(leafOf(ar).actual - 0.8951) < 0.01, `ratio actual ${leafOf(ar).actual}`);
  assert(leafOf(ar).detail.includes('-10.49%'));
  assert(leafOf(ar).sourceLabel.includes('seed.indices.创业板指.history'));
});
test('KDJ：数值与金叉/死叉（中际旭创 2026-12-22 死叉）', () => {
  const ctx = ctxAt(closeSlot);
  const t = { kind: 'stock', code: '300308', name: '中际旭创' };
  const lvl = E.evaluateRule(singleRule({ type: 'kdj_level', target: t, timeframe: '1d', operator: '<', threshold: 50, params: { line: 'k' } }), ctx, { version: 1 });
  eq(lvl.overall, 'pass');
  approx(leafOf(lvl).actual, seed.stocks['300308'].indicators.kdj.k, 0.011);
  const cross = E.evaluateRule(singleRule({ type: 'kdj_cross', target: t, timeframe: '1d', operator: '==', threshold: 'dead', params: { direction: 'dead' } }), ctx, { version: 1 });
  eq(cross.overall, 'pass');
  assert(leafOf(cross).detail.includes('死叉'));
  const golden = E.evaluateRule(singleRule({ type: 'kdj_cross', target: t, timeframe: '1d', operator: '==', threshold: 'golden', params: { direction: 'golden' } }), ctx, { version: 1 });
  eq(golden.overall, 'fail');
  // index KDJ insufficient
  const idx = E.evaluateRule(singleRule({ type: 'kdj_level', target: { kind: 'index', code: '000300', name: '沪深300' }, timeframe: '1d', operator: '<', threshold: 50, params: { line: 'k' } }), ctx, { version: 1 });
  eq(idx.overall, 'degraded');
  eq(leafOf(idx).status, 'insufficient');
});
test('MACD：数值/交叉/柱体翻色/连续天数', () => {
  const ctx = ctxAt(closeSlot);
  const t = { kind: 'stock', code: '000158', name: '常山北明' };
  const lvl = E.evaluateRule(singleRule({ type: 'macd_level', target: t, timeframe: '1d', operator: '<', threshold: 0, params: { line: 'hist' } }), ctx, { version: 1 });
  eq(lvl.overall, 'pass');
  approx(leafOf(lvl).actual, seed.stocks['000158'].indicators.macd.hist, 0.002);
  const streak = E.evaluateRule(singleRule({ type: 'macd_hist_streak', target: t, timeframe: '1d', operator: '>=', threshold: 5, params: { sign: 'negative' } }), ctx, { version: 1 });
  eq(streak.overall, 'pass');
  assert(leafOf(streak).actual >= 5);
  const streakFail = E.evaluateRule(singleRule({ type: 'macd_hist_streak', target: t, timeframe: '1d', operator: '>=', threshold: 6, params: { sign: 'negative' } }), ctx, { version: 1 });
  eq(streakFail.overall, 'fail');
  // 沪电股份 hist 前正后负 → 翻绿
  const hj = seed.stocks['002463'];
  const closes = hj.daily_bars.map((b) => b.close);
  const mm = E.computeMACD(closes, 12, 26, 9);
  const n = closes.length - 1;
  const expectFlip = mm.hist[n - 1] >= 0 && mm.hist[n] < 0;
  const flip = E.evaluateRule(singleRule({ type: 'macd_hist_flip', target: { kind: 'stock', code: '002463', name: '沪电股份' }, timeframe: '1d', operator: '==', threshold: 'negative', params: { to: 'negative' } }), ctx, { version: 1 });
  eq(flip.overall, expectFlip ? 'pass' : 'fail');
  // 300308 DIF<0
  const difRule = E.evaluateRule(singleRule({ type: 'macd_level', target: { kind: 'stock', code: '300308', name: '中际旭创' }, timeframe: '1d', operator: '<', threshold: 0, params: { line: 'dif' } }), ctx, { version: 1 });
  eq(difRule.overall, 'pass');
  // cross based on dynamic expectation
  const jd = E.computeMACD(seed.stocks['300750'].daily_bars.map((b) => b.close), 12, 26, 9);
  const jn = seed.stocks['300750'].daily_bars.length - 1;
  const golden = jd.dif[jn - 1] <= jd.dea[jn - 1] && jd.dif[jn] > jd.dea[jn];
  const cr = E.evaluateRule(singleRule({ type: 'macd_cross', target: { kind: 'stock', code: '300750', name: '宁德时代' }, timeframe: '1d', operator: '==', threshold: 'golden', params: { direction: 'golden' } }), ctx, { version: 1 });
  eq(cr.overall, golden ? 'pass' : 'fail');
});
test('均线：位置/多空排列/交叉', () => {
  const ctx = ctxAt(closeSlot);
  const csw = { kind: 'stock', code: '000158', name: '常山北明' };
  const below10 = E.evaluateRule(singleRule({ type: 'ma_position', target: csw, timeframe: '1d', operator: '==', threshold: true, params: { period: 10, side: 'below' } }), ctx, { version: 1 });
  eq(below10.overall, 'pass');
  const above60 = E.evaluateRule(singleRule({ type: 'ma_position', target: csw, timeframe: '1d', operator: '==', threshold: true, params: { period: 60, side: 'above' } }), ctx, { version: 1 });
  eq(above60.overall, 'pass');
  const dk = { kind: 'stock', code: '002268', name: '电科网安' };
  const bull = E.evaluateRule(singleRule({ type: 'ma_alignment', target: dk, timeframe: '1d', operator: '==', threshold: true, params: { direction: 'bull' } }), ctx, { version: 1 });
  eq(bull.overall, 'pass');
  assert(leafOf(bull).actualText.includes('多头排列'));
  const bear = E.evaluateRule(singleRule({ type: 'ma_alignment', target: dk, timeframe: '1d', operator: '==', threshold: true, params: { direction: 'bear' } }), ctx, { version: 1 });
  eq(bear.overall, 'fail');
  // ma_cross MA5/MA10 on 000158: prev? dynamic check
  const bars = seed.stocks['000158'].daily_bars;
  const cl = bars.map((b) => b.close);
  const f0 = E.maAt(cl, 5, cl.length - 2), s0 = E.maAt(cl, 10, cl.length - 2), f1 = E.maAt(cl, 5, cl.length - 1), s1 = E.maAt(cl, 10, cl.length - 1);
  const dead = f0 >= s0 && f1 < s1, gold = f0 <= s0 && f1 > s1;
  const crossRule = E.evaluateRule(singleRule({ type: 'ma_cross', target: csw, timeframe: '1d', operator: '==', threshold: true, params: { fast: 5, slow: 10, direction: 'golden' } }), ctx, { version: 1 });
  eq(crossRule.overall, gold ? 'pass' : 'fail');
  assert(gold || dead || crossRule.overall === 'fail');
});
test('突破/跌破 N 日高/低点：与公式一致', () => {
  const ctx = ctxAt(closeSlot);
  for (const code of ['300308', '002268', '000158']) {
    const st = seed.stocks[code];
    const bars = st.daily_bars;
    const days = 20;
    const prev = bars.slice(-days - 1, -1);
    const price = bars.at(-1).close;
    const hi = Math.max(...prev.map((b) => b.high));
    const lo = Math.min(...prev.map((b) => b.low));
    const t = { kind: 'stock', code, name: st.name };
    const br = E.evaluateRule(singleRule({ type: 'breakout_high', target: t, timeframe: '1d', operator: '==', threshold: true, params: { days } }), ctx, { version: 1 });
    eq(br.overall, price > hi ? 'pass' : 'fail', `${code} breakout`);
    const bd = E.evaluateRule(singleRule({ type: 'breakdown_low', target: t, timeframe: '1d', operator: '==', threshold: true, params: { days } }), ctx, { version: 1 });
    eq(bd.overall, price < lo ? 'pass' : 'fail', `${code} breakdown`);
  }
});
test('事件/日历/热度：合成演示事件触发并标注 synthetic', () => {
  const ctxClose = ctxAt(closeSlot);
  const ctxEvent1 = ctxAt(timeline.find((s) => s.events?.[0]?.id === 'EV-DEMO-1'));
  const ctxHot = ctxAt(minuteSlot('14:30'));
  const zj = { kind: 'stock', code: '300308', name: '中际旭创' };
  const annRule = singleRule({ type: 'event_announcement', target: zj, timeframe: 'event', operator: '==', threshold: true, params: { category: 'earnings', withinMin: 1440 } });
  eq(E.evaluateRule(annRule, ctxClose, { version: 1 }).overall, 'fail', '事件未到不应触发');
  const annRes = E.evaluateRule(annRule, ctxEvent1, { version: 1 });
  eq(annRes.overall, 'pass');
  eq(resLeaf(annRes).synthetic, true);
  assert(resLeaf(annRes).sourceLabel.includes('synthetic=true'));
  const calRule = singleRule({ type: 'event_calendar', target: { kind: 'stock', code: '688256', name: '寒武纪' }, timeframe: 'event', operator: '==', threshold: true, params: { category: 'unlock', withinDays: 3 } });
  const calRes = E.evaluateRule(calRule, ctxClose, { version: 1 });
  eq(calRes.overall, 'pass');
  eq(resLeaf(calRes).synthetic, true);
  assert(resLeaf(calRes).detail.includes('EV-DEMO-2'));
  const hotRule = singleRule({ type: 'hot_rank', target: { kind: 'stock', code: '300502', name: '新易盛' }, timeframe: 'event', operator: '==', threshold: 'enter', params: { mode: 'enter', rank: 3, windowMin: 120 } });
  eq(E.evaluateRule(hotRule, ctxAt(minuteSlot('09:40')), { version: 1 }).overall, 'fail');
  const hotRes = E.evaluateRule(hotRule, ctxHot, { version: 1 });
  eq(hotRes.overall, 'pass');
  assert(resLeaf(hotRes).detail.includes('rank=3'));
  assert(resLeaf(hotRes).synthetic === true);
  // rise 模式（合成快照 prevRank 8 → rank 3，跃升 5 位）
  const riseRule = singleRule({ type: 'hot_rank', target: { kind: 'stock', code: '300502', name: '新易盛' }, timeframe: 'event', operator: '==', threshold: 'rise', params: { mode: 'rise', rank: 3, riseBy: 5, windowMin: 120 } });
  eq(E.evaluateRule(riseRule, ctxHot, { version: 1 }).overall, 'pass');
  // exit / streak 使用自定义合成热榜序列验证
  const customHot = [
    { id: 'HX-1', ts: E.cnTime('2026-12-21 14:30'), time: '2026-12-21 14:30', stock: '300502', rank: 3, prevRank: 10, synthetic: true },
    { id: 'HX-2', ts: E.cnTime('2026-12-22 14:30'), time: '2026-12-22 14:30', stock: '300502', rank: 6, prevRank: 3, synthetic: true },
  ];
  const ctxHot2 = E.createDataContext(seed, E.cnTime('2026-12-22 14:30'), null, null, minuteSlot('14:30'), { hotFeedOverride: customHot });
  const exitRes = E.evaluateRule(singleRule({ type: 'hot_rank', target: { kind: 'stock', code: '300502', name: '新易盛' }, timeframe: 'event', operator: '==', threshold: 'exit', params: { mode: 'exit', rank: 3, windowMin: 120 } }), ctxHot2, { version: 1 });
  eq(exitRes.overall, 'pass');
  const streakRes = E.evaluateRule(singleRule({ type: 'hot_rank', target: { kind: 'stock', code: '300502', name: '新易盛' }, timeframe: 'event', operator: '==', threshold: 'streak', params: { mode: 'streak', rank: 10, days: 2, windowMin: 2880 } }), ctxHot2, { version: 1 });
  eq(streakRes.overall, 'pass');
});
function resLeaf(res) { return res.leaves[0]; }
test('市场宽度：下跌占比 78.9% ≥ 70% 触发；上涨占比 ≤ 10% 未触发', () => {
  const ctx = ctxAt(closeSlot);
  const r1 = E.evaluateRule(singleRule({ type: 'market_breadth', target: { kind: 'market', code: 'MARKET', name: '全市场' }, timeframe: '1d', operator: '>=', threshold: 70, params: { field: 'down_ratio' } }), ctx, { version: 1 });
  eq(r1.overall, 'pass');
  approx(leafOf(r1).actual, E.r2((seed.market.down / seed.market.count) * 100), 0.011);
  const r2 = E.evaluateRule(singleRule({ type: 'market_breadth', target: { kind: 'market', code: 'MARKET', name: '全市场' }, timeframe: '1d', operator: '<=', threshold: 10, params: { field: 'up_ratio' } }), ctx, { version: 1 });
  eq(r2.overall, 'fail');
});
test('组合 AND/OR 与嵌套组求值；OR 有一条满足即通过，AND 需全部满足', () => {
  const ctx = ctxAt(closeSlot);
  const t = { kind: 'stock', code: '600410', name: '华胜天成' };
  const c1 = { id: 'a', type: 'kdj_level', target: t, timeframe: '1d', operator: '<', threshold: 20, params: { line: 'k' } };
  const c2 = { id: 'b', type: 'macd_hist_streak', target: t, timeframe: '1d', operator: '>=', threshold: 2, params: { sign: 'negative' } };
  const c3 = { id: 'c', type: 'turnover_rate', target: t, timeframe: '1d', operator: '>=', threshold: 50, params: {} };
  const andRule = singleRule(c1, { conditions: [c1, c3], logic: 'AND' });
  const andRes = E.evaluateRule(andRule, ctx, { version: 1 });
  eq(andRes.overall, 'fail');
  const orRule = singleRule(c1, { conditions: [c1, c3], logic: 'OR' });
  eq(E.evaluateRule(orRule, ctx, { version: 1 }).overall, 'pass');
  const nested = singleRule(c1, { conditions: [{ id: 'g', type: 'group', logic: 'OR', conditions: [c1, c3] }, c2], logic: 'AND' });
  eq(E.evaluateRule(nested, ctx, { version: 1 }).overall, 'pass');
  const nestedFail = singleRule(c1, { conditions: [{ id: 'g', type: 'group', logic: 'AND', conditions: [c1, c3] }, c2], logic: 'OR' });
  eq(E.evaluateRule(nestedFail, ctx, { version: 1 }).overall, 'pass'); // c2 仍满足 OR
  const nestedFail2 = singleRule(c1, { conditions: [{ id: 'g', type: 'group', logic: 'AND', conditions: [c3, { ...c3, id: 'd', threshold: 60 }] }], logic: 'AND' });
  eq(E.evaluateRule(nestedFail2, ctx, { version: 1 }).overall, 'fail');
});
test('混合周期组合（1分钟急跌 + 换手率）在收盘口径使用当日最大1分钟跌幅', () => {
  const t = { kind: 'stock', code: '000158', name: '常山北明' };
  const c1 = { id: 'c1', type: 'fast_drop', target: t, timeframe: '1m', operator: '>=', threshold: 2, params: { windowMin: 1 } };
  const c2 = { id: 'c2', type: 'turnover_rate', target: t, timeframe: '1d', operator: '>=', threshold: 20, params: {} };
  const rule = singleRule(c1, { conditions: [c1, c2], logic: 'AND' });
  const res = E.evaluateRule(rule, ctxAt(closeSlot), { version: 1 });
  eq(res.overall, 'pass');
  assert(leafOf(res, 0).actualText.includes('2.54'));
  assert(leafOf(res, 0).detail.includes('当日最大 1 分钟跌幅'));
});

/* =========================================================================
 * F. 预置任务运行、状态机、触发/未触发解释
 * ========================================================================= */
section('F. 预置任务运行、调度与状态机');
test('预置 12 个任务回放到收盘：覆盖触发/恢复/冷却/监控/pending，未触发有逐条解释', () => {
  const st = E.createInitialState(seed, { runToClose: true });
  eq(st.tasks.length, 12);
  const cfg = E.PRESET_RULES.map((p) => p.id);
  eq(JSON.stringify(st.tasks.map((t) => t.id)), JSON.stringify(cfg));
  const now = timeline[st.cursor].ts;
  const trigTasks = new Set(st.triggers.map((t) => t.taskId));
  for (const id of ['T01', 'T02', 'T03', 'T04', 'T05', 'T07', 'T08', 'T09', 'T11', 'T12']) {
    assert(trigTasks.has(id), `${id} 应触发`);
  }
  assert(!trigTasks.has('T06'), 'T06 公告事件在 12-23 才到达，收盘不应触发');
  assert(!trigTasks.has('T10'), 'T10 为未触发解释示例');
  const stats = E.getTaskStats(st, seed);
  assert(stats.counts.triggered + stats.counts.cooldown >= 8, JSON.stringify(stats.counts));
  assert(stats.counts.recovered >= 1);
  assert(stats.counts.monitoring >= 2);
  eq(E.getTaskStatus(st.tasks.find((t) => t.id === 'T01'), now), 'recovered');
  eq(E.getTaskStatus(st.tasks.find((t) => t.id === 'T08'), now), 'cooldown');
  eq(E.getTaskStatus(st.tasks.find((t) => t.id === 'T10'), now), 'monitoring');
  // T10 未触发解释：两条条件都列明实际 vs 期望
  const t10 = st.tasks.find((t) => t.id === 'T10');
  const run10 = t10.lastRun;
  eq(run10.result, 'fail');
  eq(run10.leaves.length, 2);
  assert(run10.leaves.every((l) => l.status === 'fail'));
  assert(run10.leaves[0].actualText.includes('-0.78%'));
  assert(run10.leaves[1].actualText.includes('0.89'));
  assert(run10.explanation.split('未满足').length >= 3, '两条都应有未满足解释');
  assert(run10.failSummary.includes('日涨跌幅') && run10.failSummary.includes('成交额'));
  // 每条触发都有指纹、as-of、逐条件 actual vs expected
  for (const tr of st.triggers) {
    assert(tr.fingerprint && tr.fingerprint.includes(`rule:${tr.taskId}`) && tr.fingerprint.includes(`v${tr.ruleVersion}`) && tr.fingerprint.includes('obj:') && tr.fingerprint.includes('type:') && tr.fingerprint.includes('win:'));
    assert(tr.asOf);
    assert(tr.details.length >= 1);
    for (const d of tr.details) {
      assert(d.actualText && d.expectedText && d.detail && d.sourceLabel);
    }
  }
  // T01 触发 → 09:35 连续 3 次解除恢复，触发记录保留
  const t1Trig = st.triggers.find((t) => t.taskId === 'T01');
  assert(t1Trig && t1Trig.timeLabel === '2026-12-22 09:32');
  const rc = st.recoveries.find((r) => r.taskId === 'T01');
  assert(rc && rc.timeLabel === '2026-12-22 09:35');
  eq(rc.triggerId, t1Trig.id);
  eq(st.tasks.find((t) => t.id === 'T01').lastTriggerId, t1Trig.id);
  // 关键数字回到种子
  approx(t1Trig.details[0].actual, Math.abs(seed.stocks['000158'].indicators.max_1m_drop_pct), 0.011);
  const t3Trigger = st.triggers.find((t) => t.taskId === 'T03');
  eq(t3Trigger.details[0].sourceLabel, 'seed.stocks.300308.snapshot.changepercent');
  approx(t3Trigger.details[0].actual, seed.stocks['300308'].snapshot.changepercent, 0.001);
  const t4Trigger = st.triggers.find((t) => t.taskId === 'T04');
  assert(t4Trigger.details[0].sourceLabel.includes('snapshot.turnoverratio'));
  const t5Trigger = st.triggers.find((t) => t.taskId === 'T05');
  assert(t5Trigger.details.some((d) => d.sourceLabel.includes('daily_bars')));
  const t8Trigger = st.triggers.find((t) => t.taskId === 'T08');
  assert(t8Trigger.synthetic === true);
  assert(t8Trigger.details[0].detail.includes('合成演示'));
  const t9Trigger = st.triggers.find((t) => t.taskId === 'T09');
  assert(t9Trigger.details.some((d) => d.sourceLabel.includes('seed.indices.创业板指.history')));
});
test('T01/T02/T03/T04/T05 触发值可追溯（种子字段/公式）', () => {
  const st = E.createInitialState(seed, { runToClose: true });
  const t2 = st.triggers.find((t) => t.taskId === 'T02');
  eq(t2.timeLabel, '2026-12-22 09:31:15');
  assert(t2.fingerprint.startsWith('tick_replay_demo|'));
  assert(t2.fingerprint.includes('win:2026-12-22 09:31:15'));
  assert(t2.details[0].detail.includes('模拟逐笔重放'));
  approx(t2.details[0].actual, 2.11, 0.02);
  const t5 = st.triggers.find((t) => t.taskId === 'T05');
  approx(t5.details[0].actual, seed.stocks['600410'].indicators.kdj.k, 0.011);
  assert(t5.details[1].actual >= 5);
  approx(t5.details[1].actual, 7, 1); // 华胜天成柱体连续为负天数（按种子日K计算约 7 日）
});
test('调度推进：next_run / last_run / 暂停 / 恢复 / 手动重新武装', () => {
  const st = E.createInitialState(seed, { runToClose: false });
  eq(st.cursor, -1);
  const t01 = st.tasks.find((t) => t.id === 'T01');
  const t02 = st.tasks.find((t) => t.id === 'T02');
  const t03 = st.tasks.find((t) => t.id === 'T03');
  const t06 = st.tasks.find((t) => t.id === 'T06');
  const t08 = st.tasks.find((t) => t.id === 'T08');
  eq(E.nextRunSlot(t01, timeline, -1).index, minuteSlot('09:32').index);
  eq(E.nextRunSlot(t02, timeline, -1).index, 0);
  eq(E.nextRunSlot(t03, timeline, -1).index, closeSlot.index);
  eq(E.nextRunSlot(t06, timeline, -1).index, closeSlot.index);
  eq(E.nextRunSlot(t08, timeline, -1).index, minuteSlot('14:30').index);
  eq(E.scheduleLabel(E.getCurrentRule(t01)).includes('每1分钟'), true);
  eq(E.scheduleLabel(E.getCurrentRule(t02)).includes('30秒'), true);
  // 推进至 09:31:15：T02 触发
  E.advanceToSlot(st, seed, tickSlot('09:31:15').index);
  eq(E.getTaskStatus(t02, timeline[st.cursor].ts), 'triggered');
  eq(st.triggers.filter((t) => t.taskId === 'T02').length, 1);
  eq(t01.lastRun, null);
  // 推进至 09:32：T01 触发
  E.advanceToSlot(st, seed, minuteSlot('09:32').index);
  eq(t01.lastRun.result, 'triggered');
  eq(st.triggers.filter((t) => t.taskId === 'T01').length, 1);
  // 暂停 T01：后续调度不再产出运行记录
  const runsBefore = st.runs.filter((r) => r.taskId === 'T01').length;
  E.pauseTask(st, seed, 'T01');
  eq(E.getTaskStatus(t01, timeline[st.cursor].ts), 'paused');
  E.advanceToSlot(st, seed, minuteSlot('09:33').index);
  eq(st.runs.filter((r) => r.taskId === 'T01').length, runsBefore);
  E.resumeTask(st, seed, 'T01');
  assert(E.getTaskStatus(t01, timeline[st.cursor].ts) !== 'paused');
  E.advanceToSlot(st, seed, minuteSlot('09:34').index);
  assert(st.runs.filter((r) => r.taskId === 'T01').length > runsBefore);
  // 重新武装
  E.rearmTask(st, seed, 'T01');
  eq(E.getTaskStatus(t01, timeline[st.cursor].ts), 'monitoring');
  assert(st.events.some((e) => e.type === 'manual_rearm' && e.taskId === 'T01'));
  // 暂停状态下一步 return done
  E.advanceToSlot(st, seed, timeline.length - 1);
  const done = E.stepClock(st, seed);
  eq(done.done, true);
});
test('冷却：触发后在冷却期内不重复提醒并显示剩余；到期后可再次触发', () => {
  // T02 在 09:31:15 触发后冷却 15 分钟，后续 tick 条件仍满足 → 记录 cooldown 而非新触发
  const st = E.createInitialState(seed, { runToClose: false });
  E.advanceToSlot(st, seed, tickSlot('09:31:33').index);
  const t2triggers = st.triggers.filter((t) => t.taskId === 'T02');
  eq(t2triggers.length, 1);
  const t2 = st.tasks.find((t) => t.id === 'T02');
  const cooldownRuns = st.runs.filter((r) => r.taskId === 'T02' && r.result === 'cooldown');
  assert(cooldownRuns.length >= 1, '应有冷却期记录');
  assert(cooldownRuns[0].explanation.includes('剩余'));
  eq(E.getTaskStatus(t2, timeline[st.cursor].ts), 'cooldown');
  assert(t2.cooldownUntil > timeline[st.cursor].ts);
  // 自定义：1分钟跌幅≥1%，冷却1分钟，recoveryK=3 → 09:32 触发, 09:34 再次触发（不同分钟窗口指纹）
  const custom = singleRule(
    { type: 'fast_drop', target: { kind: 'stock', code: '000158', name: '常山北明' }, timeframe: '1m', operator: '>=', threshold: 1, params: { windowMin: 1 } },
    { cooldownMinutes: 1, recoveryK: 3 }
  );
  const st2 = E.createInitialState(seed, { runToClose: false });
  const saved = E.saveNewTask(st2, seed, custom, { id: 'CUST1' });
  eq(saved.ok, true);
  // remove presets to isolate
  st2.tasks = [saved.task];
  E.advanceToSlot(st2, seed, minuteSlot('09:34').index);
  const trig = st2.triggers.filter((t) => t.taskId === 'CUST1');
  eq(trig.length, 2, `应触发两次，实际 ${trig.map((x) => x.timeLabel).join(',')}`);
  eq(trig[0].timeLabel, '2026-12-22 09:32');
  eq(trig[1].timeLabel, '2026-12-22 09:34');
  assert(trig[0].fingerprint !== trig[1].fingerprint, '不同分钟窗口指纹应不同');
  const cdRun = st2.runs.find((r) => r.taskId === 'CUST1' && r.result === 'triggered' && r.timeLabel === '2026-12-22 09:34');
  assert(cdRun, '冷却到期后应再次触发');
  // 冷却中再次满足（同 09:32 后立即重查同 slot + cooldown>0）→ cooldown
  const st3 = E.createInitialState(seed, { runToClose: false });
  const r3 = singleRule({ type: 'fast_drop', target: { kind: 'stock', code: '000158', name: '常山北明' }, timeframe: '1m', operator: '>=', threshold: 2, params: { windowMin: 1 } }, { cooldownMinutes: 10 });
  const s3 = E.saveNewTask(st3, seed, r3, { id: 'CUST2' });
  st3.tasks = [s3.task];
  E.advanceToSlot(st3, seed, minuteSlot('09:32').index);
  eq(st3.triggers.length, 1);
  E.runTaskNow(st3, seed, 'CUST2', 'manual_check');
  eq(st3.triggers.length, 1, '冷却期内重查不应新增触发');
  assert(st3.tasks[0].lastRun.result === 'cooldown');
  assert(st3.tasks[0].lastRun.explanation.includes('冷却期'));
});
test('去重：同一规则版本+事件指纹（来源+规则ID+对象+类型+窗口）只触发一次；版本变化后不受旧指纹约束', () => {
  const rule = singleRule(
    { type: 'fast_drop', target: { kind: 'stock', code: '000158', name: '常山北明' }, timeframe: '1m', operator: '>=', threshold: 2, params: { windowMin: 1 } },
    { cooldownMinutes: 0, dedupeWindowMinutes: 120, recoveryK: 2 }
  );
  const st = E.createInitialState(seed, { runToClose: false });
  const s = E.saveNewTask(st, seed, rule, { id: 'D1' });
  st.tasks = [s.task];
  E.advanceToSlot(st, seed, minuteSlot('09:32').index);
  eq(st.triggers.length, 1);
  const fp = st.triggers[0].fingerprint;
  assert(fp.includes('minute_bars|rule:D1|v1|obj:000158|type:fast_drop(1m/1)|win:2026-12-22 09:32'), fp);
  // 同一时点再次检查：先证明去重生效（冷却为 0）
  const again = E.runTaskNow(st, seed, 'D1', 'dedupe_test');
  eq(again.run.result, 'deduped');
  assert(again.run.explanation.includes(fp));
  eq(st.triggers.length, 1);
  // 去重窗口过期后可再次触发
  st.dedupe[fp].expiresAt = timeline[st.cursor].ts - 1;
  const again2 = E.runTaskNow(st, seed, 'D1', 'dedupe_expired');
  eq(again2.run.result, 'triggered');
  eq(st.triggers.length, 2);
  assert(st.triggers[1].fingerprint === fp);
  // 版本变化：新版本重置冷却/去重且指纹含 v2 → 同 slot 再次检查可触发 v2
  const newRule = E.deepClone(E.getCurrentRule(st.tasks[0]));
  newRule.conditions[0].threshold = 1.5;
  const up = E.updateTaskRule(st, seed, 'D1', newRule);
  eq(up.ok, true);
  eq(up.version, 2);
  eq(E.getCurrentVersion(st.tasks[0]), 2);
  const v2run = E.runTaskNow(st, seed, 'D1', 'version_check');
  eq(v2run.run.result, 'triggered');
  eq(v2run.run.ruleVersion, 2);
  assert(v2run.run.fingerprint.includes('|v2|'));
  const v1Triggers = st.triggers.filter((t) => t.taskId === 'D1' && t.ruleVersion === 1);
  const v2Triggers = st.triggers.filter((t) => t.taskId === 'D1' && t.ruleVersion === 2);
  eq(v1Triggers.length, 2);
  eq(v2Triggers.length, 1);
  // 旧版本运行记录保留
  assert(st.runs.some((r) => r.taskId === 'D1' && r.ruleVersion === 1));
  assert(st.runs.some((r) => r.taskId === 'D1' && r.ruleVersion === 2));
  // 事件节点留在 state.events
  assert(st.events.some((e) => e.type === 'version_updated' && e.oldVersion === 1 && e.newVersion === 2));
  const stats = E.getTaskStats(st, seed);
  eq(stats.triggersByVersion.v1, 2);
  eq(stats.triggersByVersion.v2, 1);
});
test('版本更新：校验失败拒绝、无变化拒绝、diff 与冷却/去重策略说明', () => {
  const st = E.createInitialState(seed, { runToClose: true });
  const t = st.tasks.find((x) => x.id === 'T03');
  const bad = E.deepClone(E.getCurrentRule(t));
  bad.conditions[0].threshold = -200;
  const r1 = E.updateTaskRule(st, seed, 'T03', bad);
  eq(r1.ok, false);
  assert(r1.validation.errors.some((e) => e.code === 'THRESHOLD_OUT_OF_RANGE'));
  eq(t.versions.length, 1);
  const same = E.deepClone(E.getCurrentRule(t));
  const r2 = E.updateTaskRule(st, seed, 'T03', same);
  eq(r2.ok, false);
  eq(r2.noChange, true);
  const changed = E.deepClone(E.getCurrentRule(t));
  changed.conditions[0].threshold = -8;
  const r3 = E.updateTaskRule(st, seed, 'T03', changed, { note: '阈值收紧' });
  eq(r3.ok, true);
  eq(r3.version, 2);
  eq(r3.task.versions.length, 2);
  eq(r3.task.versions[1].note, '阈值收紧');
  assert(r3.diff.some((d) => d.kind === 'changed' && d.oldValue === -5 && d.newValue === -8));
  assert(r3.policy.includes('v1') && r3.policy.includes('保留'));
  eq(E.getCurrentRule(r3.task).conditions[0].threshold, -8);
  // 旧版本的触发记录仍保留并带 v1
  assert(st.triggers.filter((x) => x.taskId === 'T03').every((x) => x.ruleVersion === 1));
});
test('事件日推进：T06 在 12-23 16:00 触发；行情条件自然过期降级且不触发；重复事件被去重', () => {
  const st = E.createInitialState(seed, { runToClose: true });
  const triggerCountBefore = st.triggers.length;
  const event1Idx = timeline.find((s) => s.kind === 'event' && s.events?.[0]?.id === 'EV-DEMO-1').index;
  const res = E.advanceToSlot(st, seed, event1Idx);
  const t6run = res.runs.find((r) => r.taskId === 'T06');
  eq(t6run.result, 'triggered');
  eq(t6run.timeLabel, '2026-12-23 16:00');
  const t6Trig = st.triggers.find((t) => t.taskId === 'T06');
  assert(t6Trig && t6Trig.synthetic === true);
  assert(t6Trig.fingerprint.includes('win:EV-DEMO-1'));
  // 价格任务在该时点自然过期 → degraded stale，未新增触发
  const t3run = res.runs.find((r) => r.taskId === 'T03');
  eq(t3run.result, 'degraded');
  eq(t3run.degradedType, 'stale');
  assert(t3run.explanation.includes('数据过期'));
  assert(t3run.explanation.includes('建议'));
  assert(t3run.leaves[0].actualText.includes('last-known'));
  eq(st.triggers.filter((t) => t.taskId === 'T03').length, 1, '过期时点不应再次触发');
  const nowTs = timeline[st.cursor].ts;
  eq(E.getTaskStatus(st.tasks.find((t) => t.id === 'T03'), nowTs), 'degraded_stale');
  // 12-24 09:30：T06 同事件指纹去重，T08 连续 2 次解除后恢复
  const event2Idx = timeline.find((s) => s.kind === 'event' && s.events?.[0]?.id === 'EV-DEMO-2').index;
  const res2 = E.advanceToSlot(st, seed, event2Idx);
  const t6run2 = res2.runs.find((r) => r.taskId === 'T06');
  eq(t6run2.result, 'deduped');
  eq(st.triggers.filter((t) => t.taskId === 'T06').length, 1);
  const t8run = res2.runs.find((r) => r.taskId === 'T08');
  eq(t8run.result, 'recovered');
  eq(E.getTaskStatus(st.tasks.find((t) => t.id === 'T08'), timeline[st.cursor].ts), 'recovered');
  assert(st.triggers.length === triggerCountBefore + 1);
});
test('静默时段：触发仍记录但标记不推送', () => {
  const rule = singleRule(
    { type: 'fast_drop', target: { kind: 'stock', code: '000158', name: '常山北明' }, timeframe: '1m', operator: '>=', threshold: 2, params: { windowMin: 1 } },
    { quietHours: { enabled: true, start: '09:30', end: '10:00' }, cooldownMinutes: 5 }
  );
  const st = E.createInitialState(seed, { runToClose: false });
  const s = E.saveNewTask(st, seed, rule, { id: 'Q1' });
  st.tasks = [s.task];
  E.advanceToSlot(st, seed, minuteSlot('09:32').index);
  eq(st.triggers.length, 1);
  eq(st.triggers[0].notified, false);
  eq(st.triggers[0].quietDeferred, true);
  assert(st.triggers[0].summary);
  assert(st.tasks[0].lastRun.explanation.includes('静默时段'));
});

/* =========================================================================
 * G. 数据异常与降级（故障注入真实影响引擎输出）
 * ========================================================================= */
section('G. 故障注入与降级');
test('数据过期故障：健康条/任务卡/运行日志三处可见，过期数据不触发，清除后恢复', () => {
  const st = E.createInitialState(seed, { runToClose: true });
  const triggersBefore = st.triggers.length;
  const health0 = E.getDataHealth(st, seed);
  eq(health0.status, 'healthy');
  const health = E.setFault(st, seed, { stale: true });
  eq(health.status, 'stale');
  assert(health.detail.includes('过期'));
  assert(health.suggestions.length >= 3);
  assert(health.checks.find((c) => c.key === 'freshness').status === 'stale');
  const nowTs = timeline[st.cursor].ts;
  const t3 = st.tasks.find((t) => t.id === 'T03');
  eq(E.getTaskStatus(t3, nowTs), 'degraded_stale');
  const probeRun = st.runs.filter((r) => r.taskId === 'T03' && r.trigger === 'fault_probe').at(-1);
  eq(probeRun.result, 'degraded');
  eq(probeRun.degradedType, 'stale');
  assert(probeRun.explanation.includes('数据过期'));
  assert(probeRun.explanation.includes('重试') && probeRun.explanation.includes('切源'));
  eq(st.triggers.length, triggersBefore, '降级探测不应产生触发');
  assert(st.tasks.filter((t) => E.getTaskStatus(t, nowTs).startsWith('degraded')).length >= 6);
  // 清除故障恢复
  const health2 = E.resetFaults(st, seed);
  eq(health2.status, 'healthy');
  eq(E.getTaskStatus(t3, nowTs), 'triggered');
  eq(st.tasks.find((t) => t.id === 'T01').lastRun.trigger, 'fault_probe');
  eq(st.tasks.find((t) => t.id === 'T01').lastRun.result, 'normal_restored');
});
test('双源冲突故障：展示两源数值与差异、标记待确认/降级；偏差低于阈值不降级', () => {
  const st = E.createInitialState(seed, { runToClose: true });
  const triggersBefore = st.triggers.length;
  const health = E.setFault(st, seed, { conflict: true, conflictDeviationPct: 6 });
  eq(health.status, 'conflict');
  assert(health.detail.includes('偏差 6.00%'));
  const t3 = st.tasks.find((t) => t.id === 'T03');
  eq(E.getTaskStatus(t3, timeline[st.cursor].ts), 'degraded_conflict');
  const run = st.runs.filter((r) => r.taskId === 'T03' && r.trigger === 'fault_probe').at(-1);
  eq(run.result, 'degraded');
  eq(run.degradedType, 'conflict');
  const leaf = run.leaves[0];
  eq(leaf.status, 'conflict');
  assert(leaf.actualText.includes('源A') && leaf.actualText.includes('源B') && leaf.actualText.includes('偏差 6.00%'));
  assert(leaf.detail.includes('阈值 1%') && leaf.detail.includes('待确认'));
  assert(run.explanation.includes('切源'));
  eq(st.triggers.length, triggersBefore);
  // 换手率非价格型条件不受价格冲突影响
  eq(E.getTaskStatus(st.tasks.find((t) => t.id === 'T04'), timeline[st.cursor].ts), 'triggered');
  // 偏差低于阈值不降级
  const h2 = E.setFault(st, seed, { conflict: true, conflictDeviationPct: 0.5 });
  eq(h2.status, 'healthy');
  eq(E.getTaskStatus(t3, timeline[st.cursor].ts), 'triggered');
  E.resetFaults(st, seed);
});
test('接口失败（全面/部分）：保留 last-known 并降级，不触发；部分失败仅影响分钟/逐笔', () => {
  const st = E.createInitialState(seed, { runToClose: true });
  const triggersBefore = st.triggers.length;
  const h1 = E.setFault(st, seed, { apiFailure: 'partial' });
  eq(h1.status, 'partial');
  const nowTs = timeline[st.cursor].ts;
  eq(E.getTaskStatus(st.tasks.find((t) => t.id === 'T01'), nowTs), 'degraded_api_failure');
  eq(E.getTaskStatus(st.tasks.find((t) => t.id === 'T02'), nowTs), 'degraded_api_failure');
  eq(E.getTaskStatus(st.tasks.find((t) => t.id === 'T03'), nowTs), 'triggered', '日线任务在部分失败下仍正常');
  const run1 = st.runs.filter((r) => r.taskId === 'T01' && r.trigger === 'fault_probe').at(-1);
  eq(run1.leaves[0].status, 'api_failure');
  assert(run1.leaves[0].actualText.includes('last-known'));
  eq(st.triggers.length, triggersBefore);
  E.resetFaults(st, seed);
  const h2 = E.setFault(st, seed, { apiFailure: 'full' });
  eq(h2.status, 'api_failed');
  for (const id of ['T03', 'T04', 'T05', 'T09', 'T11']) {
    eq(E.getTaskStatus(st.tasks.find((t) => t.id === id), nowTs), 'degraded_api_failure', id);
  }
  const run3 = st.runs.filter((r) => r.taskId === 'T03' && r.trigger === 'fault_probe').at(-1);
  eq(run3.result, 'degraded');
  assert(run3.leaves[0].actualText.includes('last-known'));
  assert(run3.explanation.includes('接口'));
  eq(st.triggers.length, triggersBefore);
  E.resetFaults(st, seed);
  eq(st.tasks.filter((t) => E.getTaskStatus(t, nowTs).startsWith('degraded')).length, 0);
});
test('部分字段缺失：换手率字段缺失 → T04 降级“字段缺失”，不静默正常', () => {
  const st = E.createInitialState(seed, { runToClose: true });
  const h = E.setFault(st, seed, { missingField: 'turnoverratio' });
  eq(h.status, 'partial');
  const nowTs = timeline[st.cursor].ts;
  eq(E.getTaskStatus(st.tasks.find((t) => t.id === 'T04'), nowTs), 'degraded_insufficient');
  const run = st.runs.filter((r) => r.taskId === 'T04' && r.trigger === 'fault_probe').at(-1);
  eq(run.result, 'degraded');
  eq(run.leaves[0].status, 'insufficient');
  assert(run.leaves[0].detail.includes('部分字段缺失') && run.leaves[0].detail.includes('turnoverratio'));
  eq(E.getTaskStatus(st.tasks.find((t) => t.id === 'T03'), nowTs), 'triggered');
  E.resetFaults(st, seed);
  eq(E.getTaskStatus(st.tasks.find((t) => t.id === 'T04'), nowTs), 'triggered');
});
test('过期数据不得触发：在过期故障下推进时点不产生新触发', () => {
  const st = E.createInitialState(seed, { runToClose: false });
  E.setFault(st, seed, { stale: true }); // cursor=-1 不探测
  E.advanceToSlot(st, seed, minuteSlot('09:32').index);
  // T01/T02 在盘中 fresh 检查下被 stale 故障拦截
  const t1 = st.runs.filter((r) => r.taskId === 'T01');
  assert(t1.length >= 1 && t1.every((r) => r.result === 'degraded' && r.degradedType === 'stale'));
  eq(st.triggers.length, 0);
});
test('数据健康条含扶摇状态与口径说明（未配置 Key 不伪造）', () => {
  const st = E.createInitialState(seed, { runToClose: true });
  const h = E.getDataHealth(st, seed);
  eq(h.fuyao.configured, false);
  eq(h.fuyao.mode, 'fallback_seed');
  assert(h.fuyao.detail.includes('FUYAO_API_KEY'));
  assert(h.fuyao.detail.includes('不伪造'));
  eq(h.checks.length, 4);
  assert(h.checks.every((c) => c.label && c.status));
  assert(h.asOf === '2026-12-22 15:00');
});

/* =========================================================================
 * H. 数据源适配器、自检、聚合与雷达
 * ========================================================================= */
section('H. 数据源适配器、风险雷达与自检');
test('SeedAdapter / FuyaoAdapter：无 Key 明确回退、不发起请求；有 Key 配置可切换', async () => {
  const seedAd = E.createDataAdapter(seed, 'seed');
  eq(seedAd.mode, 'seed');
  eq(seedAd.meta.realtime, false);
  const fy = new E.FuyaoAdapter();
  eq(fy.configured, false);
  eq(fy.status().mode, 'fallback_seed');
  const res = await fy.callTool('get_a_share_prices_snapshot', {});
  eq(res.ok, false);
  eq(res.code, 'NO_API_KEY');
  assert(res.message.includes('不发起请求'));
  const fy2 = new E.FuyaoAdapter({ apiKey: 'test-key-not-real' });
  eq(fy2.configured, true);
  eq(fy2.status().mode, 'configured（可切换）');
  const fallback = E.createDataAdapter(seed, 'fuyao', {});
  eq(fallback.mode, 'seed');
  const active = E.createDataAdapter(seed, 'fuyao', { apiKey: 'dummy' });
  eq(active.mode, 'fuyao');
  assert(active.fuyao.status().limitations.some((x) => x.includes('高频')));
});
test('风险雷达评分来自真实字段，范围 0–100', () => {
  const radar = E.computeRiskRadar(seed);
  eq(radar.scores.length, 5);
  assert(radar.scores.every((s) => s.value >= 0 && s.value <= 100 && s.raw && s.formula));
  approx(radar.scores[0].value, E.r2((seed.market.down / seed.market.count) * 100), 0.011);
  assert(radar.scores[4].raw.includes('合成演示'));
  assert(radar.composite >= 0 && radar.composite <= 100);
});
test('提醒聚合、合规事件计数、任务统计', () => {
  const st = E.createInitialState(seed, { runToClose: true });
  E.pushComplianceEvent(st, '帮我满仓', E.checkCompliance('帮我满仓'), timeline[st.cursor].ts);
  const stats = E.getTaskStats(st, seed);
  eq(stats.compliance, 1);
  assert(stats.runs > 200);
  eq(stats.aggregatedGroups, E.aggregateTriggers(st.triggers, 30).length);
  assert(stats.aggregatedGroups >= 1 && stats.aggregatedGroups <= st.triggers.length);
  const groups = E.aggregateTriggers(st.triggers, 30);
  assert(groups.length <= st.triggers.length && groups.every((g) => g.count >= 1));
});
test('规则 JSON 往返后驱动引擎行为一致（同一份 JSON 驱动运行/测试）', () => {
  const st = E.createInitialState(seed, { runToClose: true });
  const t = st.tasks.find((x) => x.id === 'T05');
  const json = JSON.stringify(E.getCurrentRule(t));
  const parsed = JSON.parse(json);
  eq(E.validateRule(parsed, seed).valid, true);
  const ctx = ctxAt(closeSlot);
  const res = E.evaluateRule(parsed, ctx, { version: 1 });
  eq(res.overall, 'pass');
  assert(parsed.conditions.every((c) => c.label && c.target && c.timeframe));
});
test('rewind 保留版本仅清运行记录；createInitialState 不自动跑时 cursor=-1', () => {
  const st = E.createInitialState(seed, { runToClose: true });
  const t = st.tasks.find((x) => x.id === 'T03');
  const nr = E.deepClone(E.getCurrentRule(t));
  nr.conditions[0].threshold = -8;
  E.updateTaskRule(st, seed, 'T03', nr);
  E.rewindToStart(st, seed);
  eq(st.cursor, -1);
  eq(st.runs.length, 0);
  eq(st.triggers.length, 0);
  eq(E.getCurrentVersion(st.tasks.find((x) => x.id === 'T03')), 2);
  assert(st.events.some((e) => e.type === 'version_updated'));
});
test('内置自检通过', () => {
  const check = E.runBuiltinSelfCheck(seed);
  assert(check.ok, check.checks.filter((c) => !c.ok).map((c) => `${c.name}: ${c.detail}`).join('; '));
});
test('负向校验：错误规则无法通过 saveNewTask', () => {
  const st = E.createInitialState(seed, { runToClose: false });
  const bad = singleRule({ type: 'turnover_rate', target: { kind: 'stock', code: '999999', name: '未知' }, timeframe: '1d', operator: '>=', threshold: 150, params: {} });
  const res = E.saveNewTask(st, seed, bad);
  eq(res.ok, false);
  assert(res.validation.errors.some((e) => e.code === 'UNKNOWN_TARGET'));
  assert(res.validation.errors.some((e) => e.code === 'THRESHOLD_OUT_OF_RANGE'));
  eq(st.tasks.length, 12);
});


/* =========================================================================
 * I. P0 未来函数修复：PIT 口径、调度时点与叶子来源一致
 * ========================================================================= */
section('I. P0 未来函数修复（PIT / 调度时点 / 来源一致）');
test('cursor=09:32 手动检查日线 T03 被拒绝：提示非调度时点与下一次评估，不写运行/触发', () => {
  const st = E.createInitialState(seed, { runToClose: false, timeline });
  E.advanceToSlot(st, seed, minuteSlot('09:32').index, { timeline });
  const before = JSON.stringify({ tr: st.triggers.length, runs: st.runs.length, dedupe: Object.keys(st.dedupe).length, t3: st.tasks.find((t) => t.id === 'T03').lastRun });
  assert(st.triggers.every((t) => t.taskId !== 'T03') && st.runs.every((r) => r.taskId !== 'T03'));
  const rr = E.runTaskNow(st, seed, 'T03', 'manual_check');
  assert(rr.notDue === true, '应返回 notDue');
  assert(rr.error.includes('非调度时点') && rr.error.includes('下一次评估'), rr.error);
  assert(st.triggers.every((t) => t.taskId !== 'T03') && st.runs.every((r) => r.taskId !== 'T03'));
  const after = JSON.stringify({ tr: st.triggers.length, runs: st.runs.length, dedupe: Object.keys(st.dedupe).length, t3: st.tasks.find((t) => t.id === 'T03').lastRun });
  eq(after, before, '拒绝后不得写入任何运行/触发/去重/冷却状态');
});
test('PIT：09:32 直接评估日线 T03 为未来数据不可用（不触发，as-of ≤ 09:32）', () => {
  const st = E.createInitialState(seed, { runToClose: false, timeline });
  const t3 = st.tasks.find((t) => t.id === 'T03');
  const rule = E.getCurrentRule(t3);
  const slot = minuteSlot('09:32');
  const ctx = E.createDataContext(seed, slot.ts, null, null, slot, {});
  const res = E.evaluateRule(rule, ctx, { version: 1, ruleId: 'T03' });
  eq(res.overall, 'degraded');
  eq(res.degradedType, 'insufficient');
  const leaf = leafOf(res);
  eq(leaf.pitFuture, true);
  eq(leaf.pass, null);
  assert(leaf.actualText.includes('PIT') && leaf.detail.includes('PIT'), '应为 PIT 未来数据不可用');
  assert(E.cnTime(leaf.asOf) <= E.cnTime('2026-12-22 09:32'), `as-of 不得晚于 09:32，实际 ${leaf.asOf}`);
  assert(E.cnTime(res.asOf) <= E.cnTime('2026-12-22 09:32'), `汇总 as-of 不得晚于 09:32，实际 ${res.asOf}`);
});
test('15:00 收盘调度正常触发 T03，run/trigger 的 sourceKind/asOf 与叶子实际来源一致', () => {
  const st = E.createInitialState(seed, { runToClose: false, timeline });
  E.advanceToSlot(st, seed, closeSlot.index, { timeline });
  const tr = st.triggers.find((t) => t.taskId === 'T03');
  assert(tr, '15:00 应触发 T03');
  eq(tr.asOf, '2026-12-22 15:00');
  assert(tr.sourceKind.includes('日线/收盘快照'), tr.sourceKind);
  assert(tr.sourceLabel.includes('snapshot.changepercent'), tr.sourceLabel);
  const run = st.runs.find((r) => r.taskId === 'T03' && r.result === 'triggered');
  assert(run);
  eq(run.sourceKind, '日线/收盘快照（真实）');
  eq(run.asOf, '2026-12-22 15:00');
  eq(run.leaves[0].asOf, '2026-12-22 15:00');
  assert(!run.sourceKind.includes('1分钟K线回放'), '日线运行不得标成分钟回放');
  assert(run.fingerprintHash === E.hashFingerprint(run.fingerprint));
});
test('保存新日线规则 / 版本检查在 09:32 不触发，15:00 正常触发新版本', () => {
  const st = E.createInitialState(seed, { runToClose: false, timeline });
  E.advanceToSlot(st, seed, minuteSlot('09:32').index, { timeline });
  const daily = singleRule({ type: 'price_change_pct', target: { kind: 'stock', code: '300308', name: '中际旭创' }, timeframe: '1d', operator: '<=', threshold: -5, params: {} });
  const saved = E.saveNewTask(st, seed, daily, { id: 'D-NEW', timeline });
  eq(saved.ok, true);
  const baseTrig = st.triggers.length; const baseRuns = st.runs.length;
  const rr = E.runTaskNow(st, seed, 'D-NEW', 'initial_check');
  assert(rr.notDue === true);
  eq(st.triggers.length, baseTrig);
  eq(st.runs.length, baseRuns);
  assert(st.triggers.every((t) => t.taskId !== 'D-NEW') && st.runs.every((r) => r.taskId !== 'D-NEW'));
  const t3 = st.tasks.find((t) => t.id === 'T03');
  const nr = E.deepClone(E.getCurrentRule(t3));
  nr.conditions[0].threshold = -6;
  const up = E.updateTaskRule(st, seed, 'T03', nr, { timeline });
  eq(up.ok, true);
  const vr = E.runTaskNow(st, seed, 'T03', 'version_check');
  assert(vr.notDue === true);
  eq(st.triggers.filter((t) => t.taskId === 'T03').length, 0);
  E.advanceToSlot(st, seed, closeSlot.index, { timeline });
  const tr = st.triggers.find((t) => t.taskId === 'T03');
  assert(tr, '收盘应触发 v2');
  eq(tr.ruleVersion, 2);
  eq(tr.asOf, '2026-12-22 15:00');
  assert(st.triggers.some((t) => t.taskId === 'D-NEW' && t.asOf === '2026-12-22 15:00'));
});
test('盘中分钟规则 manual check 来源与 as-of 与叶子一致（1分钟K线回放）', () => {
  const st = E.createInitialState(seed, { runToClose: false, timeline });
  E.advanceToSlot(st, seed, minuteSlot('09:32').index, { timeline });
  const rr = E.runTaskNow(st, seed, 'T01', 'manual_check');
  assert(rr.run);
  eq(rr.run.result, 'cooldown'); // 09:32 已由调度触发，手动复查处于冷却
  eq(rr.run.sourceKind, '1分钟K线回放（真实）');
  eq(rr.run.asOf, '2026-12-22 09:32');
  eq(rr.run.leaves[0].asOf, '2026-12-22 09:32');
});

/* =========================================================================
 * J. pending 防抖（forCount）
 * ========================================================================= */
section('J. pending 防抖（forCount）');
test('T12：09:31:15 待确认 1/2 不触发 → 09:31:18 连续第2次满足才触发；状态时间线完整', () => {
  const st = E.createInitialState(seed, { runToClose: false, timeline });
  const idx15 = tickSlot('09:31:15').index;
  E.advanceToSlot(st, seed, idx15, { timeline });
  const t12 = st.tasks.find((t) => t.id === 'T12');
  eq(E.getCurrentRule(t12).forCount, 2);
  eq(E.getTaskStatus(t12, timeline[idx15].ts), 'pending');
  eq(t12.pendingCount, 1);
  eq(st.triggers.filter((t) => t.taskId === 'T12').length, 0);
  assert(t12.lastRun.result === 'pending' && t12.lastRun.explanation.includes('待确认 1/2'));
  E.advanceToSlot(st, seed, idx15 + 1, { timeline });
  eq(st.triggers.filter((t) => t.taskId === 'T12').length, 1);
  eq(t12.pendingCount, 0);
  eq(st.triggers.find((t) => t.taskId === 'T12').timeLabel, '2026-12-22 09:31:18');
  const seq = st.transitions.filter((x) => x.taskId === 'T12').map((x) => `${x.from}>${x.to}`);
  assert(seq.includes('monitoring>pending') && seq.includes('pending>triggered'), seq.join(','));
  const tr = st.transitions.find((x) => x.taskId === 'T12' && x.to === 'pending');
  assert(tr.timeLabel && tr.version === 1 && tr.asOf && tr.reason.includes('待确认'));
});
test('pending 中途未满足清零并解释“待确认计数清零”', () => {
  const rule = singleRule(
    { type: 'fast_drop', target: { kind: 'stock', code: '000158', name: '常山北明' }, timeframe: '1m', operator: '>=', threshold: 2, params: { windowMin: 1 } },
    { forCount: 2 }
  );
  const st = E.createInitialState(seed, { runToClose: false, timeline });
  const s = E.saveNewTask(st, seed, rule, { id: 'PEND1', timeline });
  st.tasks = [s.task];
  E.advanceToSlot(st, seed, minuteSlot('09:32').index, { timeline });
  eq(st.tasks[0].stateFlag, 'pending');
  eq(st.tasks[0].pendingCount, 1);
  eq(st.triggers.length, 0);
  E.advanceToSlot(st, seed, minuteSlot('09:33').index, { timeline });
  eq(st.tasks[0].pendingCount, 0);
  eq(st.tasks[0].stateFlag, 'monitoring');
  eq(st.triggers.length, 0);
  const run = st.tasks[0].lastRun;
  eq(run.result, 'fail');
  assert(run.explanation.includes('待确认计数清零') && run.explanation.includes('1/2'), run.explanation);
});
test('forCount 校验（1–10 整数）、默认 1；预置与模板至少 2 个 forCount=2', () => {
  const base = singleRule({ type: 'fast_drop', target: { kind: 'stock', code: '000158', name: '常山北明' }, timeframe: '1m', operator: '>=', threshold: 2, params: { windowMin: 1 } });
  eq(base.forCount, undefined);
  eq(E.validateRule({ ...base, forCount: 0 }, seed).valid, false);
  eq(E.validateRule({ ...base, forCount: 11 }, seed).valid, false);
  eq(E.validateRule({ ...base, forCount: 2 }, seed).valid, true);
  const st = E.createInitialState(seed, { runToClose: false, timeline });
  eq(E.getCurrentRule(st.tasks.find((t) => t.id === 'T12')).forCount, 2);
  const rules = new Set(E.PRESET_RULES.map((p) => p.id));
  assert(rules.has('T12'));
  const tplFor2 = E.TEMPLATES.filter((t) => t.rule.forCount === 2);
  assert(tplFor2.length >= 2, `模板 forCount=2 数量 ${tplFor2.length}`);
});

/* =========================================================================
 * K. 频率 / 时段控制（每日上限、过期、重复策略、交易时段）
 * ========================================================================= */
section('K. 频率与时段控制（maxTriggersPerDay / expiresAt / repeatPolicy / sessionOnly）');
test('每日触发上限：同日超额返回 daily_limit 不触发；跨日配额自动重置', () => {
  const rule = singleRule(
    { type: 'event_announcement', target: { kind: 'stock', code: '300308', name: '中际旭创' }, timeframe: 'event', operator: '==', threshold: true, params: { category: 'earnings', withinMin: 1440 } },
    { cooldownMinutes: 0, dedupeWindowMinutes: 0, repeatPolicy: 'every', maxTriggersPerDay: 1 }
  );
  const st = E.createInitialState(seed, { runToClose: false, timeline });
  const saved = E.saveNewTask(st, seed, rule, { id: 'Q-DAILY', timeline });
  st.tasks = [saved.task];
  const evIdx = timeline.find((s) => s.kind === 'event' && s.events?.[0]?.id === 'EV-DEMO-1').index;
  E.advanceToSlot(st, seed, evIdx, { timeline });
  eq(st.triggers.length, 1);
  const task = st.tasks[0];
  const q1 = E.getDailyQuota(st, task, timeline[evIdx].ts);
  eq(q1.used, 1); eq(q1.max, 1); eq(q1.remaining, 0); assert(q1.exceeded);
  const nextTs = timeline[evIdx].ts + 60000;
  const fakeSlot = { index: timeline.length + 10, kind: 'event', ts: nextTs, label: '同日复核（测试）', sourceKind: '事件', events: [] };
  const run = E.evaluateTaskAt(st, seed, task, fakeSlot, { timeline, reason: 'test' });
  eq(run.result, 'daily_limit');
  assert(run.explanation.includes('每日触发上限') && run.explanation.includes('剩余配额 0'), run.explanation);
  eq(st.triggers.length, 1);
  const qNext = E.getDailyQuota(st, task, E.cnTime('2026-12-24 16:00'));
  eq(qNext.used, 0); eq(qNext.remaining, 1); eq(qNext.exceeded, false);
  // 上限 2 时可再触发一次
  const rule2 = E.deepClone(rule, { maxTriggersPerDay: 2 });
  const st2 = E.createInitialState(seed, { runToClose: false, timeline });
  const s2 = E.saveNewTask(st2, seed, E.normalizeRuleDefaults({ ...rule, maxTriggersPerDay: 2 }), { id: 'Q-DAILY2', timeline });
  st2.tasks = [s2.task];
  E.advanceToSlot(st2, seed, evIdx, { timeline });
  const run2 = E.evaluateTaskAt(st2, seed, st2.tasks[0], fakeSlot, { timeline, reason: 'test' });
  eq(run2.result, 'triggered');
  eq(st2.triggers.length, 2);
});
test('expiresAt：过期后返回 expired 且不触发、状态 expired；未过期正常触发', () => {
  const cond = { type: 'price_change_pct', target: { kind: 'stock', code: '300308', name: '中际旭创' }, timeframe: '1d', operator: '<=', threshold: -5, params: {} };
  const st = E.createInitialState(seed, { runToClose: false, timeline });
  const saved = E.saveNewTask(st, seed, singleRule(cond, { expiresAt: '2026-12-22 15:00' }), { id: 'EXP1', timeline });
  st.tasks = [saved.task];
  E.advanceToSlot(st, seed, closeSlot.index, { timeline });
  eq(st.triggers.length, 0);
  const task = st.tasks[0];
  eq(E.getTaskStatus(task, closeSlot.ts), 'expired');
  eq(task.lastRun.result, 'expired');
  assert(task.lastRun.explanation.includes('已过期'), task.lastRun.explanation);
  const st2 = E.createInitialState(seed, { runToClose: false, timeline });
  const s2 = E.saveNewTask(st2, seed, singleRule(cond, { expiresAt: '2026-12-23 00:00' }), { id: 'EXP2', timeline });
  st2.tasks = [s2.task];
  E.advanceToSlot(st2, seed, closeSlot.index, { timeline });
  eq(st2.triggers.length, 1);
  assert(st.transitions.some((x) => x.taskId === 'EXP1' && x.to === 'expired'), '过期任务应记录 expired 迁移');
  assert(st2.transitions.some((x) => x.taskId === 'EXP2' && x.to === 'triggered'));
});
test('repeatPolicy：once / once_per_day / every 重复触发控制', () => {
  const cond = { type: 'fast_drop', target: { kind: 'stock', code: '000158', name: '常山北明' }, timeframe: '1m', operator: '>=', threshold: 1, params: { windowMin: 1 } };
  const mk = (policy) => {
    const st = E.createInitialState(seed, { runToClose: false, timeline });
    const saved = E.saveNewTask(st, seed, singleRule(cond, { cooldownMinutes: 0, dedupeWindowMinutes: 0, recoveryK: 5, repeatPolicy: policy }), { id: `RP-${policy}`, timeline });
    st.tasks = [saved.task];
    E.advanceToSlot(st, seed, minuteSlot('09:34').index, { timeline });
    return st;
  };
  const stEvery = mk('every');
  eq(stEvery.triggers.length, 2);
  const stOnce = mk('once');
  eq(stOnce.triggers.length, 1);
  assert(stOnce.runs.some((r) => r.result === 'repeat_blocked' && r.explanation.includes('仅首次')));
  const stDaily = mk('once_per_day');
  eq(stDaily.triggers.length, 1);
  assert(stDaily.runs.some((r) => r.result === 'repeat_blocked' && r.explanation.includes('每日一次')));
});
test('sessionOnly：仅交易时段拦截盘后、仅交易日拦截非种子交易日历日', () => {
  const cond = { type: 'price_above', target: { kind: 'stock', code: '000158', name: '常山北明' }, timeframe: '1m', operator: '>=', threshold: 0.01, params: {} };
  const st = E.createInitialState(seed, { runToClose: false, timeline });
  const saved = E.saveNewTask(st, seed, singleRule(cond, { sessionOnly: 'trading_hours', cooldownMinutes: 0, dedupeWindowMinutes: 0 }), { id: 'SESS1', timeline });
  st.tasks = [saved.task];
  const fakeSlot = { index: timeline.length + 20, kind: 'minute', ts: E.cnTime('2026-12-22 15:01'), label: '盘后 15:01（测试槽位）', sourceKind: '1分钟K线回放（真实）' };
  const nowTask = st.tasks[0];
  const run = E.evaluateTaskAt(st, seed, nowTask, fakeSlot, { timeline, reason: 'test' });
  eq(run.result, 'out_of_session');
  assert(run.explanation.includes('不在允许时段'), run.explanation);
  eq(st.triggers.length, 0);
  assert(E.checkSession(E.getCurrentRule(nowTask), fakeSlot, seed).allowed === false);
  assert(E.checkSession(E.getCurrentRule(nowTask), minuteSlot('09:32'), seed).allowed === true);
  const run2 = E.evaluateTaskAt(st, seed, nowTask, minuteSlot('15:00'), { timeline, reason: 'test' });
  eq(run2.result, 'triggered');
  // trading_day：2026-12-23 不在种子 trading_days → 拦截事件任务
  const evRule = singleRule(
    { type: 'event_announcement', target: { kind: 'stock', code: '300308', name: '中际旭创' }, timeframe: 'event', operator: '==', threshold: true, params: { category: 'earnings', withinMin: 1440 } },
    { sessionOnly: 'trading_day' }
  );
  const st2 = E.createInitialState(seed, { runToClose: false, timeline });
  const s2 = E.saveNewTask(st2, seed, evRule, { id: 'SESS2', timeline });
  st2.tasks = [s2.task];
  const evIdx = timeline.find((s) => s.kind === 'event' && s.events?.[0]?.id === 'EV-DEMO-1').index;
  E.advanceToSlot(st2, seed, evIdx, { timeline });
  eq(st2.triggers.length, 0);
  eq(st2.tasks[0].lastRun.result, 'out_of_session');
  assert(st2.tasks[0].lastRun.explanation.includes('不在种子交易日历'), st2.tasks[0].lastRun.explanation);
});
test('频率字段校验：非法 maxTriggersPerDay / expiresAt / repeatPolicy / sessionOnly 被拒绝', () => {
  const base = singleRule({ type: 'turnover_rate', target: { kind: 'stock', code: '600410', name: '华胜天成' }, timeframe: '1d', operator: '>=', threshold: 20, params: {} });
  assert(E.validateRule({ ...base, maxTriggersPerDay: -1 }, seed).errors.some((e) => e.field === 'maxTriggersPerDay'));
  assert(E.validateRule({ ...base, maxTriggersPerDay: 51 }, seed).errors.some((e) => e.field === 'maxTriggersPerDay'));
  assert(E.validateRule({ ...base, expiresAt: '2026-13-40 25:00' }, seed).errors.some((e) => e.field === 'expiresAt'));
  assert(E.validateRule({ ...base, expiresAt: 'tomorrow' }, seed).errors.some((e) => e.field === 'expiresAt'));
  assert(E.validateRule({ ...base, repeatPolicy: 'sometimes' }, seed).errors.some((e) => e.field === 'repeatPolicy'));
  assert(E.validateRule({ ...base, sessionOnly: 'night' }, seed).errors.some((e) => e.field === 'sessionOnly'));
  assert(E.validateRule({ ...base, expiresAt: '2027-01-31 15:00' }, seed).valid);
});

/* =========================================================================
 * L. 显式抑制 inhibition、通知中心、源级健康表
 * ========================================================================= */
section('L. 显式抑制（inhibited）、通知中心与数据源健康');
test('inhibited：数据源过期/冲突时依赖任务标记 inhibited 不触发、日志写明被抑制原因、保留数据健康提醒；恢复解除', () => {
  const st = E.createInitialState(seed, { runToClose: true });
  const before = st.triggers.length;
  E.setFault(st, seed, { stale: true });
  for (const id of ['T03', 'T04', 'T05', 'T09', 'T11']) {
    const t = st.tasks.find((x) => x.id === id);
    assert(t.inhibited === true, `${id} 应 inhibited`);
    assert(t.inhibitionReason.includes('数据源过期'), `${id} ${t.inhibitionReason}`);
    eq(E.getLifecycleState(t, timeline[st.cursor].ts), 'inhibited');
  }
  const t3 = st.tasks.find((x) => x.id === 'T03');
  const probe = st.runs.filter((r) => r.taskId === 'T03' && r.trigger === 'fault_probe').at(-1);
  eq(probe.result, 'degraded');
  eq(probe.inhibited, true);
  assert(probe.explanation.includes('被抑制（inhibited）') && probe.explanation.includes('被抑制原因：数据源过期'), probe.explanation);
  const alert = st.notifications.find((n) => n.category === 'data_health' && n.deliveryStatus === 'active');
  assert(alert, '应生成数据健康提醒');
  assert(alert.title.includes('被抑制原因：数据源过期'));
  eq(st.triggers.length, before, '抑制期间不应新增触发');
  assert(st.transitions.some((x) => x.taskId === 'T03' && x.to === 'inhibited'));
  E.resetFaults(st, seed);
  eq(t3.inhibited, false);
  eq(E.getTaskStatus(t3, timeline[st.cursor].ts), 'triggered');
  assert(!st.notifications.some((n) => n.category === 'data_health' && n.deliveryStatus === 'active'), '恢复后健康提醒应 resolved');
  // 双源冲突抑制原因
  E.setFault(st, seed, { conflict: true, conflictDeviationPct: 6 });
  assert(st.tasks.find((x) => x.id === 'T03').inhibitionReason.includes('数据源冲突'));
  E.resetFaults(st, seed);
});
test('通知中心：触发生成通知（指纹+hash、规则版本、渠道、送达、免责声明）；已读/静音/测试通知', () => {
  const st = E.createInitialState(seed, { runToClose: true });
  assert(st.notifications.length >= st.triggers.length, '每个应触发都应有通知');
  const n = st.notifications.find((x) => x.category === 'trigger');
  assert(n);
  assert(n.fingerprint && n.fingerprintHash === E.hashFingerprint(n.fingerprint) && n.ruleVersion != null);
  assert(n.channel && n.channelLabel && n.deliveryLabel);
  assert(n.disclaimer.includes('不构成投资建议'));
  const tr = st.triggers[0];
  assert(tr.notificationId && st.notifications.some((x) => x.id === tr.notificationId && x.triggerId === tr.id));
  eq(E.markNotificationRead(st, n.id, true).read, true);
  eq(E.toggleNotificationMute(st, n.id).muted, true);
  const before = st.notifications.length;
  for (const ch of ['inbox', 'feishu', 'email']) {
    const t = E.sendTestNotification(st, seed, ch);
    eq(t.channel, ch);
    eq(t.category, 'test');
    assert(t.id && t.disclaimer.includes('不构成投资建议'));
  }
  eq(st.notifications.length, before + 3);
  const fs = st.notifications.find((x) => x.category === 'test' && x.channel === 'feishu');
  eq(fs.deliveryStatus, 'simulated_delivered');
  assert(fs.deliveryLabel.includes('模拟'));
  const marked = E.markAllNotificationsRead(st);
  assert(marked >= 1);
  eq(E.getNotificationStats(st).unread, 0);
  assert(E.getNotificationStats(st).total > 0 && E.getNotificationStats(st).byChannel.feishu >= 1);
});
test('静默时段：触发通知进入 queued_quiet 队列并按规则渠道排队，日志写明队列；渠道 feishu 模拟', () => {
  const rule = singleRule(
    { type: 'fast_drop', target: { kind: 'stock', code: '000158', name: '常山北明' }, timeframe: '1m', operator: '>=', threshold: 2, params: { windowMin: 1 } },
    { quietHours: { enabled: true, start: '09:30', end: '10:00' }, cooldownMinutes: 5, notifyChannel: 'feishu' }
  );
  const st = E.createInitialState(seed, { runToClose: false, timeline });
  const s = E.saveNewTask(st, seed, rule, { id: 'Q-NOTI', timeline });
  st.tasks = [s.task];
  E.advanceToSlot(st, seed, minuteSlot('09:32').index, { timeline });
  eq(st.triggers.length, 1);
  eq(st.triggers[0].notified, false);
  eq(st.triggers[0].quietDeferred, true);
  eq(st.triggers[0].channel, 'feishu');
  const n = st.notifications.find((x) => x.category === 'trigger');
  assert(n);
  eq(n.deliveryStatus, 'queued_quiet');
  eq(n.channel, 'feishu');
  assert(n.quietQueued === true && n.deliveryLabel.includes('静默排队'));
  assert(st.tasks[0].lastRun.explanation.includes('静默时段') && st.tasks[0].lastRun.explanation.includes('queued_quiet'));
  assert(E.getNotificationStats(st).queued >= 1);
});
test('数据源预检/源级健康表：覆盖率、历史长度、每源最后成功/as-of/降级率、fail-closed、Fuyao 无 Key 不请求', () => {
  const seedAd = new E.SeedAdapter(seed);
  const pre = seedAd.precheck();
  eq(pre.ok, true);
  eq(pre.coverage.stocks, '12/12');
  eq(pre.coverage.indices, '12/12');
  assert(pre.historyCheck.ok === true && pre.historyCheck.minDailyBars >= 60 && pre.historyCheck.requiredMinDailyBars === 60);
  eq(pre.fields.ok, true);
  const fy = new E.FuyaoAdapter();
  const fyPre = fy.precheck();
  eq(fyPre.status, 'not_configured');
  eq(fyPre.ok, false);
  assert(fyPre.coverage.includes('不发起请求') || fyPre.coverage.includes('不伪造'), fyPre.coverage);
  const st = E.createInitialState(seed, { runToClose: true });
  const sh = E.getSourceHealth(st, seed);
  eq(sh.rows.length, 3);
  eq(sh.failClosed.policy, 'FAIL_CLOSED');
  assert(sh.failClosed.chain.includes('last-known') && sh.failClosed.chain.includes('fail-closed'));
  assert(sh.rows.every((r) => r.name && r.status && r.statusLabel && r.coverage && r.precheck && r.degradedCount != null && r.degradedRate));
  eq(sh.main.status, 'healthy');
  assert(sh.main.lastSuccess.includes('2026-12-22 15:00'));
  eq(sh.backup.status, 'not_configured');
  eq(sh.fallback.status, 'standby');
  E.setFault(st, seed, { stale: true });
  const sh2 = E.getSourceHealth(st, seed);
  assert(sh2.main.status === 'stale' && sh2.main.degradedCount > 0 && sh2.main.degradedRate !== '0%（0/0 次运行）');
  assert(sh2.failClosed.active === true && sh2.fallback.status === 'active_stale');
  E.resetFaults(st, seed);
  eq(E.getSourceHealth(st, seed).main.status, 'healthy');
});
test('全部失败 fail-closed：apiFailure full + stale 时价格/指标任务 inhibited、不触发、数据健康提醒 active', () => {
  const st = E.createInitialState(seed, { runToClose: true });
  const before = st.triggers.length;
  E.setFault(st, seed, { stale: true, apiFailure: 'full' });
  for (const id of ['T01', 'T02', 'T03', 'T04', 'T05', 'T09', 'T11']) {
    const t = st.tasks.find((x) => x.id === id);
    assert(t.inhibited === true, `${id} 应 inhibited`);
  }
  eq(st.triggers.length, before, 'fail-closed 不触发');
  assert(st.notifications.some((n) => n.category === 'data_health' && n.deliveryStatus === 'active'));
});

/* =========================================================================
 * M. 模板库、规则体检、回放沙箱、状态时间线与审计 JSON
 * ========================================================================= */
section('M. 模板库、规则体检、回放沙箱、状态时间线与审计导出');
test('模板库 10+：覆盖全部要求类别、why/limitations/notAdvice 完整、全部通过校验、≥2 个 forCount=2', () => {
  assert(E.TEMPLATES.length >= 12, `模板数 ${E.TEMPLATES.length}`);
  const cats = new Set(E.TEMPLATES.map((t) => t.category));
  for (const need of ['涨跌停', '短时急跌', '换手量能', '技术指标', '突破回撤', '事件日历', '热度', '组合']) assert(cats.has(need), `缺少类别 ${need}`);
  let for2 = 0;
  for (const t of E.TEMPLATES) {
    assert(t.id && t.name && t.why && t.limitations && t.notAdvice, `${t.id} 元数据不完整`);
    assert(t.notAdvice.includes('不构成'), `${t.id} notAdvice`);
    const v = E.validateRule(t.rule, seed);
    assert(v.valid, `${t.id} 校验失败：${v.errors.map((e) => e.message).join(';')}`);
    if (t.rule.forCount === 2) for2++;
    assert(t.rule.cooldownMinutes != null && t.rule.maxTriggersPerDay != null && t.rule.expiresAt != null && t.rule.repeatPolicy && t.rule.sessionOnly && t.rule.notifyChannel, `${t.id} 缺频率/时段字段`);
  }
  assert(for2 >= 2, `forCount=2 模板数 ${for2}`);
  const hasMedian = E.TEMPLATES.some((t) => E.flattenConditions(t.rule.conditions).some((c) => c.type === 'volume_median_ratio'));
  assert(hasMedian, '应有量能中位量模板');
  assert(E.TEMPLATES.some((t) => E.flattenConditions(t.rule.conditions).some((c) => c.type === 'ma_cross' && c.params.fast === 20 && c.params.slow === 60)));
  assert(E.TEMPLATES.some((t) => E.flattenConditions(t.rule.conditions).some((c) => c.type === 'drawdown_high')));
});
test('新条件 volume_median_ratio / drawdown_high 公式与种子对账', () => {
  const bars = seed.stocks['000158'].daily_bars;
  const today = bars.at(-1).volume;
  const prev = bars.slice(-21, -1).map((b) => b.volume).sort((a, b) => a - b);
  const median = prev.length % 2 ? prev[10] : (prev[9] + prev[10]) / 2;
  const expected = E.r2(today / median);
  const ctx = ctxAt(closeSlot);
  const vm = E.evaluateRule(singleRule({ type: 'volume_median_ratio', target: { kind: 'stock', code: '000158', name: '常山北明' }, timeframe: '1d', operator: '>=', threshold: 1, params: { baselineDays: 20 } }), ctx, {});
  approx(leafOf(vm).actual, expected, 0.01);
  assert(leafOf(vm).sourceKey === 'daily_bars.volume_median' && leafOf(vm).detail.includes('中位量'));
  const ddRule = singleRule({ type: 'drawdown_high', target: { kind: 'stock', code: '000158', name: '常山北明' }, timeframe: '1d', operator: '>=', threshold: 1, params: { days: 20 } });
  const dd = E.evaluateRule(ddRule, ctx, {});
  approx(leafOf(dd).actual, Math.abs(seed.stocks['000158'].indicators.drawdown_from_20d_high_pct), 0.02);
  eq(leafOf(dd).status, 'pass');
  assert(E.validateRule(singleRule({ type: 'volume_median_ratio', target: { kind: 'stock', code: '000158', name: '常山北明' }, timeframe: '1d', operator: '>=', threshold: 5, params: { baselineDays: 0 } }), seed).valid === false);
  assert(E.validateRule(singleRule({ type: 'drawdown_high', target: { kind: 'stock', code: '000158', name: '常山北明' }, timeframe: '1d', operator: '>=', threshold: 15, params: { days: 300 } }), seed).valid === false);
});
test('规则体检 checkRuleHealth：冷却过短/无防抖/静默覆盖全天/条件重复/缺数据依赖/历史窗口/阈值过宽/过期', () => {
  const csw = { kind: 'stock', code: '000158', name: '常山北明' };
  const h1 = E.checkRuleHealth(singleRule({ type: 'fast_drop', target: csw, timeframe: '1m', operator: '>=', threshold: 2, params: { windowMin: 1 } }, { cooldownMinutes: 0, forCount: 1 }), seed);
  let codes = h1.issues.map((i) => i.code);
  assert(codes.includes('COOLDOWN_TOO_SHORT') && codes.includes('NO_DEBOUNCE'), codes.join(','));
  assert(h1.score >= 0 && h1.score <= 100 && ['A', 'B', 'C', 'D'].includes(h1.grade));
  const h2 = E.checkRuleHealth(singleRule({ type: 'turnover_rate', target: { kind: 'stock', code: '600410', name: '华胜天成' }, timeframe: '1d', operator: '>=', threshold: 20, params: {} }, { quietHours: { enabled: true, start: '00:00', end: '23:59' } }), seed);
  codes = h2.issues.map((i) => i.code);
  assert(codes.includes('QUIET_COVERS_DAY') && codes.includes('QUIET_COVERS_SESSION'), codes.join(','));
  const dup = singleRule({ type: 'turnover_rate', target: { kind: 'stock', code: '600410', name: '华胜天成' }, timeframe: '1d', operator: '>=', threshold: 20, params: {} });
  dup.conditions.push({ ...dup.conditions[0], id: 'c2' });
  assert(E.checkRuleHealth(dup, seed).issues.some((i) => i.code === 'DUPLICATE_CONDITIONS'));
  const hNoData = E.checkRuleHealth(singleRule({ type: 'fast_drop', target: { kind: 'stock', code: '300308', name: '中际旭创' }, timeframe: '30s', operator: '>=', threshold: 2, params: { windowSec: 30 } }), seed);
  assert(hNoData.issues.some((i) => i.code === 'NO_DATA_DEPENDENCY' && i.level === 'critical'));
  const hHist = E.checkRuleHealth(singleRule({ type: 'breakout_high', target: csw, timeframe: '1d', operator: '==', threshold: true, params: { days: 200 } }), seed);
  assert(hHist.issues.some((i) => i.code === 'HISTORY_WINDOW_INSUFFICIENT' && i.level === 'critical'));
  const hWide = E.checkRuleHealth(singleRule({ type: 'price_change_pct', target: csw, timeframe: '1d', operator: '>=', threshold: -50, params: {} }), seed);
  assert(hWide.issues.some((i) => i.code === 'THRESHOLD_TOO_WIDE'), hWide.issues.map((i) => i.code).join(','));
  const hExp = E.checkRuleHealth(singleRule({ type: 'price_change_pct', target: csw, timeframe: '1d', operator: '<=', threshold: -5, params: {} }, { expiresAt: '2026-12-01 15:00' }), seed);
  assert(hExp.issues.some((i) => i.code === 'EXPIRED'));
  const good = E.checkRuleHealth(E.TEMPLATES.find((t) => t.id === 'TPL-COMBO-INDEX-DROP').rule, seed);
  assert(good.issues.some((i) => i.level === 'info') || good.grade === 'A' || good.grade === 'B');
  assert(good.score > hNoData.score);
});
test('回放沙箱 replayRule：独立状态不污染生产，输出触发次数/命中样本/数据不足数；含 pending 与非法规则', () => {
  const st = E.createInitialState(seed, { runToClose: true });
  const fullBefore = JSON.stringify(st);
  const t3Rule = E.getCurrentRule(st.tasks.find((t) => t.id === 'T03'));
  const r = E.replayRule(t3Rule, seed, { timeline });
  eq(r.ok, true);
  eq(r.productionTouched, false);
  eq(r.triggerCount, 1);
  eq(r.hitSamples.length, 1);
  eq(r.hitSamples[0].timeLabel, '2026-12-22 15:00');
  assert(r.hitSamples[0].actual.includes('-9.91%'), r.hitSamples[0].actual);
  assert(r.hitSamples[0].expected.includes('-5'), r.hitSamples[0].expected);
  assert(r.totalEvaluations >= 3 && r.caveat.includes('不写入生产'));
  eq(JSON.stringify(st), fullBefore, '沙箱回放不得修改生产状态');
  const r30 = E.replayRule(singleRule({ type: 'fast_drop', target: { kind: 'stock', code: '300308', name: '中际旭创' }, timeframe: '30s', operator: '>=', threshold: 2, params: { windowSec: 30 } }), seed, { timeline });
  eq(r30.ok, true);
  eq(r30.triggerCount, 0);
  assert(r30.insufficientCount >= 12, `数据不足数 ${r30.insufficientCount}`);
  const r12 = E.replayRule(E.getCurrentRule(st.tasks.find((t) => t.id === 'T12')), seed, { timeline });
  eq(r12.triggerCount, 1);
  assert(r12.pendingRuns >= 1);
  const bad = E.replayRule({ name: 'bad', logic: 'AND', conditions: [], cooldownMinutes: 10, dedupeWindowMinutes: 60, recoveryK: 2 }, seed, { timeline });
  eq(bad.ok, false);
  assert(bad.validation.errors.length >= 1);
});
test('状态时间线：monitoring→pending→triggered→cooldown/recovered/inhibited/paused 均可记录并带时间/版本/as-of/原因', () => {
  const st = E.createInitialState(seed, { runToClose: true });
  const seq12 = st.transitions.filter((x) => x.taskId === 'T12').map((x) => `${x.from}>${x.to}`);
  assert(seq12.includes('monitoring>pending') && seq12.includes('pending>triggered') && seq12.includes('triggered>cooldown'), seq12.join(','));
  assert(st.transitions.some((x) => x.taskId === 'T01' && x.to === 'recovered'));
  assert(st.transitions.every((x) => x.id && x.taskId && x.from && x.to && x.version != null && x.asOf));
  const p = E.pauseTask(st, seed, 'T03');
  assert(p.paused);
  const lastPause = st.transitions.filter((x) => x.taskId === 'T03').at(-1);
  eq(lastPause.to, 'paused');
  E.resumeTask(st, seed, 'T03');
  const lastResume = st.transitions.filter((x) => x.taskId === 'T03').at(-1);
  assert(lastResume.from === 'paused');
  E.setFault(st, seed, { stale: true });
  assert(st.transitions.some((x) => x.taskId === 'T03' && x.to === 'inhibited'));
  E.resetFaults(st, seed);
});
test('审计 JSON 导出：规则版本/运行/触发/恢复/通知/状态迁移/事件/合规/故障/数据源健康齐备且可往返；hash 稳定', () => {
  const st = E.createInitialState(seed, { runToClose: true });
  E.pushComplianceEvent(st, '帮我满仓', E.checkCompliance('帮我满仓'), timeline[st.cursor].ts);
  E.pauseTask(st, seed, 'T11');
  const audit = E.buildAuditExport(st, seed);
  eq(audit.exportType, 'hengjian_audit_export');
  eq(audit.rules.length, st.tasks.length);
  assert(audit.rules.every((r) => r.taskId && r.currentVersion && r.versions.length >= 1 && r.versions[0].rule));
  eq(audit.triggers.length, st.triggers.length);
  eq(audit.runs.length, st.runs.length);
  eq(audit.recoveries.length, st.recoveries.length);
  eq(audit.transitions.length, st.transitions.length);
  eq(audit.notifications.length, st.notifications.length);
  eq(audit.complianceEvents.length, 1);
  assert(audit.events.length >= 1 && audit.faults && audit.dataDisclosure.synthetic.length >= 2);
  assert(audit.health.sources.length === 3 && audit.health.failClosed.policy === 'FAIL_CLOSED');
  const round = JSON.parse(JSON.stringify(audit));
  eq(round.rules.length, audit.rules.length);
  eq(round.triggers.length, audit.triggers.length);
  eq(E.hashFingerprint('abc'), E.hashFingerprint('abc'));
  assert(E.hashFingerprint('abc') !== E.hashFingerprint('abd') && E.hashFingerprint('abc').length === 9);
  E.rewindToStart(st, seed);
  eq(st.transitions.length, 0);
  eq(st.notifications.length >= 0, true);
});

/* ---------- 异步用例与汇总 ---------- */
(async () => {
  for (const [name, fn] of asyncTests) {
    try {
      await fn();
      passed++;
      console.log(`  ok  ${name}`);
    } catch (err) {
      failed++;
      failures.push({ name, error: err });
      console.log(`FAIL  ${name}\n      ${err.message}`);
    }
  }
  console.log(`\n========================================`);
  console.log(`结果：通过 ${passed} / ${passed + failed}${failed ? `，失败 ${failed}` : '，全部通过'}`);
  if (failed) {
    for (const f of failures) console.log(`\n[FAIL] ${f.name}\n${f.error.stack}`);
    process.exit(1);
  }
})();
