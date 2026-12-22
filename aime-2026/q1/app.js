/**
 * 衡鉴 · 投资监控与风险雷达 —— 浏览器端应用
 * 纯静态 ESM；数据来自 ./data/market_seed.json；引擎 import 自 ./engine.js。
 * 不依赖任何外部 CDN/字体/运行时外网请求。
 */
import * as E from './engine.js';

const STORAGE_KEY = 'hengjian_monitor_state_v1';
const APP_VERSION = '1.1.0';
let seed = null;
let live = null;
let liveCheck = null;
let timeline = null;
let state = null;
let radarCache = null;
let autoTimer = null;
let storageWarned = false;

const ui = {
  nlInput: '',
  parseResult: null,
  editor: null, // { mode:'new'|'edit', taskId?, hasDraft, rule, parsed }
  logs: { filter: 'all', taskId: 'all', limit: 30 },
  selfCheck: null,
  ack: false,
  sandbox: null, // { scope:'editor'|'task', taskId?, result }
  templateCat: '全部',
  notifyFilter: 'all',
  notifyChannel: 'inbox',
};

let STOCK_OPTIONS = [];
let INDEX_OPTIONS = [];

/* =========================================================================
 * 基础工具
 * ========================================================================= */
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const fmt = (n, d = 2) => E.fmtNum(n, d);
const fmtSigned = (n, d = 2) => `${n >= 0 ? '+' : ''}${E.fmtNum(n, d)}`;

function getRoute() {
  const raw = (location.hash || '#/overview').replace(/^#\/?/, '');
  const parts = raw.split('/');
  return { page: parts[0] || 'overview', arg: decodeURIComponent(parts[1] || '') || null };
}
function navigate(hash) {
  stopAutoplay(false);
  if (location.hash === hash) { render(); return; }
  location.hash = hash;
}
function currentSlot() { return state.cursor >= 0 ? timeline[state.cursor] : null; }
function nowTs() { const s = currentSlot(); return s ? s.ts : E.cnTime(`${seed.meta.as_of} 09:30`); }
function taskById(id) { return state.tasks.find((t) => t.id === id); }

function announce(msg) {
  const el = $('#live-region');
  if (el) { el.textContent = ''; setTimeout(() => { el.textContent = msg; }, 20); }
}
function toast(msg, tone = 'info') {
  const root = $('#toast-root');
  if (!root) return;
  while (root.children.length >= 3) root.removeChild(root.firstElementChild);
  const el = document.createElement('div');
  el.className = `toast tone-${tone}`;
  el.textContent = msg;
  root.appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .25s ease'; setTimeout(() => el.remove(), 260); }, 4200);
}

/* ---------- 持久化 ---------- */
function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const saved = JSON.parse(raw);
      if (saved && saved.schemaVersion === 1 && Array.isArray(saved.tasks) && saved.tasks.length) {
        state = saved;
        state.faults = { ...E.defaultFaults(), ...(saved.faults || {}) };
        state.settings = { ...E.defaultSettings(), ...(saved.settings || {}) };
        state.complianceEvents = saved.complianceEvents || [];
        state.events = saved.events || [];
        state.recoveries = saved.recoveries || [];
        state.triggers = saved.triggers || [];
        state.runs = saved.runs || [];
        state.notifications = saved.notifications || [];
        state.transitions = saved.transitions || [];
        state.dedupe = saved.dedupe || {};
        state.counters = { trigger: 1, recovery: 1, run: 1, event: 1, compliance: 1, notification: 1, transition: 1, ...(saved.counters || {}) };
        if (typeof state.cursor !== 'number') state.cursor = -1;
        for (const t of state.tasks) {
          t.paused = !!t.paused;
          t.cooldownUntil = t.cooldownUntil || 0;
          t.clearStreak = t.clearStreak || 0;
          t.pendingCount = t.pendingCount || 0;
          t.inhibited = !!t.inhibited;
          t.inhibitionReason = t.inhibitionReason || '';
          t.versions = t.versions || [];
          if (t.stateFlag == null) t.stateFlag = 'monitoring';
          if (t.lifecycle == null) t.lifecycle = E.lifecycleOfStatus(t.status || t.stateFlag || 'monitoring');
          if (t.versions.length) E.normalizeRuleDefaults(t.versions[t.versions.length - 1].rule);
        }
        return;
      }
    }
  } catch (e) { /* 损坏则重建 */ }
  state = E.createInitialState(seed, { runToClose: true, timeline });
  saveState();
}
function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (e) {
    if (!storageWarned) {
      storageWarned = true;
      toast('本地存储空间不足：本次会话仍可操作，但刷新后可能不保留。可点击「重置演示数据」。', 'amber');
    }
  }
}

/* =========================================================================
 * 通用片段
 * ========================================================================= */
function statusChip(status, extra = '') {
  const meta = E.STATUS_META[status] || E.STATUS_META.monitoring;
  return `<span class="chip chip-${meta.tone}${extra ? ' ' + extra : ''}">${esc(meta.label)}</span>`;
}
const RESULT_LABELS = {
  triggered: ['已触发', 'red'], fail: ['未触发', 'gray'], pending: ['待确认', 'amber'], cooldown: ['冷却中', 'copper'], deduped: ['去重抑制', 'blue'],
  recovered: ['已恢复', 'green'], degraded: ['已抑制（降级不触发）', 'amber'], normal_restored: ['降级解除', 'green'],
  expired: ['已过期', 'gray'], out_of_session: ['非允许时段', 'gray'], repeat_blocked: ['重复策略拦截', 'blue'], daily_limit: ['达到每日上限', 'amber'],
  paused: ['已暂停', 'gray'], initial_check: ['首次检查', 'blue'], manual_check: ['手动检查', 'blue'],
  version_check: ['版本检查', 'blue'], fault_probe: ['故障探测', 'amber'], schedule: ['调度', 'gray'],
};
function resultLabel(r) { return (RESULT_LABELS[r] || [r, 'gray'])[0]; }
function resultChip(r) {
  const [label, tone] = RESULT_LABELS[r] || [r, 'gray'];
  return `<span class="chip chip-${tone}">${esc(label)}</span>`;
}
function triggerKindLabel(t) {
  if (t === 'schedule') return '调度';
  if (t === 'fault_probe') return '故障探测';
  if (t === 'manual_check') return '手动检查';
  if (t === 'version_check') return '版本检查';
  if (t === 'initial_check') return '首次检查';
  return t;
}
function leafStatusLabel(status) {
  return ({
    pass: '满足', fail: '未满足', insufficient: '数据不足', stale: '过期降级',
    conflict: '冲突待确认', api_failure: '接口失败降级',
  })[status] || status;
}
function leafMark(status) {
  const cls = status === 'pass' ? 'pass' : status === 'fail' ? 'fail' : 'degraded';
  const sym = status === 'pass' ? '✓' : status === 'fail' ? '✗' : '!';
  return `<span class="pass-mark ${cls}">${sym} ${esc(leafStatusLabel(status))}</span>`;
}
function ruleBrief(rule) {
  const parts = (rule.conditions || []).map((c) => E.describeCondition(c));
  if (parts.length === 1) return parts[0];
  return parts.join(rule.logic === 'OR' ? ' 或 ' : ' 且 ');
}
function nextRunLabel(task) {
  if (task.paused) return '已暂停';
  const slot = E.nextRunSlot(task, timeline, state.cursor);
  if (!slot) {
    if (state.cursor < 0) return '开盘后首轮调度';
    return '无后续时点';
  }
  return E.slotTimeLabel(slot);
}
function taskTriggerCount(task) { return state.triggers.filter((t) => t.taskId === task.id).length; }
function scheduleShort(rule) {
  const p = E.taskProfile(rule);
  if (p.mode === 'tick_replay') return '30秒逐笔（模拟）逐时点';
  if (p.mode === 'minute_replay') return '每1分钟（09:32–15:00）';
  if (p.hasEvent && !p.has1d && !p.has1m) return '事件到达 + 收盘 15:00';
  return '收盘 15:00 + 事件日复核';
}
function cooldownText(task, now) {
  if (task.stateFlag === 'triggered' && task.cooldownUntil > now && task.triggeredAt !== now) {
    const remain = Math.ceil((task.cooldownUntil - now) / 60000);
    return `冷却剩余约 ${remain} 分钟（至 ${E.fmtTime(task.cooldownUntil)}）`;
  }
  return '';
}
function taskStatusChips(task, now, st) {
  const status = st || E.getTaskStatus(task, now);
  let html = statusChip(status);
  if (task.inhibited) html += statusChip('inhibited');
  return html;
}
function quotaText(task, now) {
  const rule = E.getCurrentRule(task);
  const q = E.getDailyQuota(state, task, now, rule);
  return q.unlimited ? `不限制（今日已触发 ${q.used} 次）` : `${q.used}/${q.max}（剩余 ${q.remaining} 次）`;
}
function expiryText(rule, now) {
  if (!rule.expiresAt) return '不过期';
  const ts = E.parseExpiresAt(rule.expiresAt);
  if (ts == null) return String(rule.expiresAt);
  if (now >= ts) return `已过期（${rule.expiresAt}）`;
  const mins = Math.max(0, Math.round((ts - now) / 60000));
  const left = mins >= 1440 ? `${Math.floor(mins / 1440)} 天 ${Math.floor((mins % 1440) / 60)} 小时` : `${Math.floor(mins / 60)} 小时 ${mins % 60} 分`;
  return `${rule.expiresAt}（剩余约 ${left}）`;
}
const REPEAT_LABELS = { every: '每次可触发', once_per_day: '每日仅一次', once: '仅首次触发一次' };
const SESSION_LABELS = { any: '不限时段', trading_hours: '仅交易时段', trading_day: '仅交易日全天' };
function repeatLabel(p) { return REPEAT_LABELS[p || 'every'] || p; }
function sessionLabel(s) { return SESSION_LABELS[s || 'any'] || s; }

function ruleHealthHtml(h) {
  const chipTone = h.grade === 'A' ? 'green' : h.grade === 'B' ? 'amber' : 'red';
  const issues = h.issues.length
    ? `<ul class="health-issues">${h.issues.map((i) => `<li class="sev-${esc(i.level)}"><span class="tag">${esc(({ critical: '严重', warn: '警告', info: '提示' })[i.level] || i.level)}</span> <strong>${esc(i.title)}</strong> — ${esc(i.detail)} <span class="muted">建议：${esc(i.suggestion)}</span></li>`).join('')}</ul>`
    : '<div class="small muted">未发现明显问题：冷却/阈值/数据依赖/静默时段/历史窗口均通过体检。</div>';
  return `<div class="health-report grade-${esc(h.grade)}">
    <div class="health-report-head"><strong>规则体检 checkRuleHealth</strong><span class="chip chip-${chipTone} no-dot">${esc(h.grade)} · ${esc(h.gradeLabel)} · ${h.score} 分</span><span class="small muted">${h.counts.critical} 严重 / ${h.counts.warn} 警告 / ${h.counts.info} 提示</span></div>
    ${issues}
  </div>`;
}

function sandboxHtml(scope, taskId = null) {
  const sb = ui.sandbox;
  if (!sb || sb.scope !== scope) return '';
  if (scope === 'task' && sb.taskId !== taskId) return '';
  const r = sb.result;
  if (!r) return '';
  const head = `<div class="card-head"><div><div class="card-title">试运行 / 历史回放（独立沙箱）</div><div class="card-sub">回放范围 ${esc(r.fromLabel || '—')} → ${esc(r.toLabel || '—')} · 与生产状态隔离</div></div><button type="button" class="btn btn-small btn-ghost" data-action="sandbox-discard">放弃并关闭</button></div>`;
  if (!r.ok) {
    return `<section class="card sandbox-card" id="sandbox-panel">${head}<div class="card-body"><div class="validation-box bad">${esc(r.error || '规则校验未通过')}${r.validation?.errors?.length ? `<ul>${r.validation.errors.map((e) => `<li>${esc(e.message)}</li>`).join('')}</ul>` : ''}</div></div></section>`;
  }
  const samples = r.hitSamples.length
    ? `<div class="leaf-table-wrap"><table class="leaf-table"><thead><tr><th>命中时间</th><th>actual</th><th>expected</th><th>摘要 / 来源</th></tr></thead><tbody>${r.hitSamples.map((s) => `<tr><td class="mono">${esc(s.timeLabel)}</td><td>${esc(s.actual || '—')}</td><td>${esc(s.expected || '—')}</td><td><div>${esc(s.summary || '')}</div><div class="small muted">as-of ${esc(s.asOf)} · ${esc(s.sourceKind || '')}</div></td></tr>`).join('')}</tbody></table></div>`
    : '<div class="empty">回放期间没有触发命中样本。</div>';
  return `<section class="card sandbox-card" id="sandbox-panel">${head}
    <div class="card-body sandbox-result">
      <div class="kpi-row-inline">
        <span class="chip chip-${r.triggerCount ? 'red' : 'gray'}">回放触发 ${r.triggerCount} 次</span>
        <span class="chip chip-amber">数据不足 ${r.insufficientCount} 次</span>
        <span class="chip chip-amber">降级/抑制 ${r.degradedCount} 次</span>
        <span class="chip chip-blue">待确认 ${r.pendingRuns} 次</span>
        <span class="tag">评估 ${r.totalEvaluations} / 时间轴 ${r.timelineLength}</span>
      </div>
      <div class="chart-note" style="margin:8px 0;">${esc(r.caveat)}</div>
      ${samples}
      <div class="suggestion-row" style="margin-top:10px;">
        <button type="button" class="btn btn-accent btn-small" data-action="sandbox-adopt" ${scope === 'task' ? `data-task-id="${esc(taskId)}"` : ''}>采用为正式规则</button>
        <button type="button" class="btn btn-small" data-action="sandbox-discard">放弃</button>
        <span class="small muted">采用前不会写入生产 runLog / triggers / dedupe / cooldown；采用后按正常保存校验与调度执行。</span>
      </div>
    </div>
  </section>`;
}

/* ---------- 叶子条件解释表 ---------- */
function leavesTable(leaves) {
  if (!leaves || !leaves.length) return '<div class="empty">无逐条件明细</div>';
  const rows = leaves.map((l) => `
    <tr>
      <td>
        <div><strong>${esc(l.label)}</strong></div>
        <div class="leaf-detail">周期 ${esc(l.timeframe || '—')}${l.synthetic ? ' · <span class="tag tag-synth">合成演示</span>' : ''}</div>
      </td>
      <td class="leaf-actual">${esc(l.actualText || '—')}</td>
      <td>${esc(l.expectedText || '—')}</td>
      <td>${leafMark(l.status)}</td>
      <td>
        <div class="leaf-src">${esc(l.sourceLabel || l.sourceKey || '—')}<br>as-of ${esc(l.asOf || '—')}</div>
        <div class="leaf-detail">${esc(l.detail || '')}${l.formula ? `<br>公式：${esc(l.formula)}` : ''}</div>
      </td>
    </tr>`).join('');
  return `<div class="leaf-table-wrap"><table class="leaf-table">
    <thead><tr><th>条件</th><th>实际（actual）</th><th>期望（expected）</th><th>结果</th><th>数据来源 / as-of / 说明</th></tr></thead>
    <tbody>${rows}</tbody></table></div>`;
}

function diffListHtml(diff) {
  if (!diff || !diff.length) return '<div class="small muted">无明显差异</div>';
  return `<ul class="diff-list">${diff.map((d) => `<li class="${esc(d.kind)}">${esc(d.text)}</li>`).join('')}</ul>`;
}

function validationHtml(v) {
  if (v.valid && !v.warnings.length) return `<div class="validation-box ok">✓ 校验通过：规则合法，可保存。${v.warnings.length ? '' : ''}</div>`;
  if (v.valid) {
    return `<div class="validation-box ok">✓ 校验通过（有提示）：${v.warnings.map((w) => `<div class="warn">⚠ ${esc(w.message)}</div>`).join('')}</div>`;
  }
  return `<div class="validation-box bad" role="alert"><strong>校验未通过（${v.errors.length} 项）</strong><ul>${v.errors.map((e) => `<li><code>${esc(e.code)}</code> ${esc(e.message)}${e.field ? ` <span class="muted">（${esc(e.field)}）</span>` : ''}</li>`).join('')}${v.warnings.map((w) => `<li class="warn">⚠ ${esc(w.message)}</li>`).join('')}</ul></div>`;
}

function healthBarHtml(health) {
  const tone = health.status === 'healthy' ? 'ok' : health.status;
  const sug = health.suggestions.length ? `<div class="health-actions">${health.suggestions.slice(0, 4).map((s) => `<span class="tag">${esc(s)}</span>`).join('')}</div>` : '';
  return `<div class="healthbar tone-${tone}" role="status">
    <a class="healthbar-link" href="#/health" data-nav="#/health" aria-label="查看数据健康详情">
      <span class="health-dot" aria-hidden="true"></span>
      <span class="health-main">
        <span class="health-label">${esc(health.label)} · 数据 as-of ${esc(health.asOf)}（静态回放，非实时）</span>
        <span class="health-detail">${esc(health.detail)}</span>
      </span>
    </a>
    ${sug}
    <button type="button" class="btn btn-small" data-nav="#/health">数据健康 / 故障注入 →</button>
  </div>`;
}

/* =========================================================================
 * 图表（原生 SVG，真实数据驱动）
 * ========================================================================= */
function renderRadarSvg(radar) {
  const W = 300, H = 250, cx = 150, cy = 122, R = 82;
  const n = radar.scores.length;
  const ang = (i) => -Math.PI / 2 + (i * 2 * Math.PI) / n;
  const pt = (i, r) => [cx + Math.cos(ang(i)) * r, cy + Math.sin(ang(i)) * r];
  let grid = '';
  for (const ring of [0.25, 0.5, 0.75, 1]) {
    const pts = radar.scores.map((_, i) => pt(i, R * ring).map((v) => v.toFixed(1)).join(',')).join(' ');
    grid += `<polygon points="${pts}" fill="${ring === 1 ? 'rgba(243,238,227,.6)' : 'none'}" stroke="#D9CFBD" stroke-width="${ring === 1 ? 1.1 : 0.8}"/>`;
  }
  let spokes = '';
  radar.scores.forEach((_, i) => {
    const [x, y] = pt(i, R);
    spokes += `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="#D9CFBD" stroke-width="0.8"/>`;
  });
  const valuePts = radar.scores.map((s, i) => pt(i, (R * Math.max(4, s.value)) / 100).map((v) => v.toFixed(1)).join(',')).join(' ');
  let labels = '';
  const short = { breadth: '市场宽度', volatility: '个股波动', turnover: '换手热度', technical: '技术弱势', events: '事件密度' };
  radar.scores.forEach((s, i) => {
    const [x, y] = pt(i, R + 25);
    const c = Math.cos(ang(i));
    const anchor = c > 0.25 ? 'start' : c < -0.25 ? 'end' : 'middle';
    labels += `<text x="${x.toFixed(1)}" y="${(y + 3).toFixed(1)}" text-anchor="${anchor}" font-size="10.5" fill="#343A41">${short[s.key] || s.label}</text>`;
    labels += `<text x="${x.toFixed(1)}" y="${(y + 15).toFixed(1)}" text-anchor="${anchor}" font-size="9.5" fill="#9E7638" font-family="monospace">${s.value}</text>`;
  });
  let dots = '';
  radar.scores.forEach((s, i) => {
    const [x, y] = pt(i, (R * Math.max(4, s.value)) / 100);
    dots += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3" fill="#A93226" stroke="#FBF8F1" stroke-width="1.2"/>`;
  });
  const aria = `风险雷达（演示评分，来自种子真实字段）：${radar.scores.map((s) => `${s.label}${s.value}`).join('，')}；综合${radar.composite}`;
  return `<svg class="radar-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria)}">
    ${grid}${spokes}
    <polygon points="${valuePts}" fill="rgba(169,50,38,.16)" stroke="#A93226" stroke-width="1.8" stroke-linejoin="round"/>
    ${dots}${labels}
  </svg>`;
}

function lineChartSvg(seriesList, opts = {}) {
  const W = opts.width || 560, H = opts.height || 188;
  const padL = opts.padL || 46, padR = 14, padT = 14, padB = 24;
  const validSeries = seriesList.filter((s) => s.values && s.values.some((v) => v != null && Number.isFinite(v)));
  if (!validSeries.length) return '<div class="empty">暂无图表数据</div>';
  const all = validSeries.flatMap((s) => s.values.filter((v) => v != null && Number.isFinite(v)));
  let min = Math.min(...all), max = Math.max(...all);
  if (min === max) { min -= 1; max += 1; }
  const pad = (max - min) * 0.12;
  min -= pad; max += pad;
  const n = Math.max(...validSeries.map((s) => s.values.length));
  const x = (i) => padL + (i / Math.max(1, n - 1)) * (W - padL - padR);
  const y = (v) => padT + (1 - (v - min) / (max - min)) * (H - padT - padB);
  const unit = opts.yUnit || '';
  const axisFmt = (v) => unit === '%' ? `${v >= 0 ? '+' : ''}${v.toFixed(1)}%` : (Math.abs(v) >= 1000 ? v.toFixed(0) : v.toFixed(2));
  let grid = '';
  for (let k = 0; k <= 4; k++) {
    const v = min + ((max - min) * k) / 4;
    const yy = y(v);
    grid += `<line class="grid-line" x1="${padL}" y1="${yy.toFixed(1)}" x2="${W - padR}" y2="${yy.toFixed(1)}"/>`;
    grid += `<text class="axis-text" x="${padL - 6}" y="${(yy + 3).toFixed(1)}" text-anchor="end">${esc(axisFmt(v))}</text>`;
  }
  if (min < 0 && max > 0) {
    const yy = y(0);
    grid += `<line x1="${padL}" y1="${yy.toFixed(1)}" x2="${W - padR}" y2="${yy.toFixed(1)}" stroke="#BEB29C" stroke-width="1"/>`;
  }
  let lines = '';
  validSeries.forEach((s) => {
    const pts = [];
    s.values.forEach((v, i) => { if (v != null && Number.isFinite(v)) pts.push(`${x(i).toFixed(1)},${y(v).toFixed(1)}`); });
    if (opts.fill && pts.length > 1) {
      const firstIdx = s.values.findIndex((v) => v != null && Number.isFinite(v));
      const lastIdx = s.values.length - 1 - [...s.values].reverse().findIndex((v) => v != null && Number.isFinite(v));
      const baseY = y(Math.max(min, Math.min(max, opts.fillBase ?? min)));
      const poly = [`${x(firstIdx).toFixed(1)},${baseY.toFixed(1)}`, ...pts, `${x(lastIdx).toFixed(1)},${baseY.toFixed(1)}`].join(' ');
      lines += `<polygon points="${poly}" fill="${s.color}" opacity="0.09"/>`;
    }
    lines += `<polyline class="chart-line" points="${pts.join(' ')}" stroke="${s.color}" ${s.dash ? 'stroke-dasharray="4 3"' : ''}/>`;
  });
  let markers = '';
  for (const m of opts.markers || []) {
    if (m.index == null || m.value == null) continue;
    const mx = x(m.index), my = y(m.value);
    markers += `<line x1="${mx.toFixed(1)}" y1="${padT}" x2="${mx.toFixed(1)}" y2="${H - padB}" stroke="${m.color || '#A93226'}" stroke-width="1" stroke-dasharray="2 3" opacity=".7"/>`;
    markers += `<circle cx="${mx.toFixed(1)}" cy="${my.toFixed(1)}" r="3.4" fill="${m.color || '#A93226'}" stroke="#FBF8F1" stroke-width="1.3"/>`;
    if (m.label) {
      const anchor = mx > W * 0.72 ? 'end' : mx < W * 0.2 ? 'start' : 'middle';
      markers += `<text x="${mx.toFixed(1)}" y="${Math.max(12, my - 8).toFixed(1)}" text-anchor="${anchor}" font-size="10" fill="${m.color || '#A93226'}" font-family="monospace">${esc(m.label)}</text>`;
    }
  }
  let xLabels = '';
  const xl = opts.xLabels || [];
  xl.forEach((item, i) => {
    const pos = item.index != null ? x(item.index) : (i === 0 ? padL : i === xl.length - 1 ? W - padR : W / 2);
    const anchor = i === 0 ? 'start' : i === xl.length - 1 ? 'end' : 'middle';
    xLabels += `<text class="axis-text" x="${pos.toFixed(1)}" y="${H - 7}" text-anchor="${anchor}">${esc(item.label)}</text>`;
  });
  const aria = opts.aria || '折线图';
  return `<svg class="chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria)}">
    ${grid}${lines}${markers}${xLabels}
  </svg>`;
}

function renderTaskChart(task) {
  const rule = E.getCurrentRule(task);
  const leaves = E.flattenConditions(rule.conditions);
  const cond = leaves[0];
  if (!cond || !cond.target) return '<div class="empty">该规则缺少标的，无法绘制图表。</div>';
  const tgt = cond.target;
  const taskTriggers = state.triggers.filter((t) => t.taskId === task.id);
  // 30s tick replay chart
  if (cond.type === 'fast_drop' && cond.timeframe === '30s') {
    const tick = seed.tick_replay_demo;
    const times = tick.ticks.map((t) => E.cnTime(`${seed.meta.as_of} ${t.time}`));
    const markers = [];
    for (const tr of taskTriggers) { const idx = times.indexOf(tr.ts); if (idx >= 0) markers.push({ index: idx, value: tick.ticks[idx].price, label: `${tr.timeLabel.slice(11)} 触发`, color: '#A93226' }); }
    return `<div class="chart-wrap">${lineChartSvg([{ values: tick.ticks.map((t) => t.price), color: '#173C58' }], {
      height: 180, markers, xLabels: [{ index: 0, label: '09:31:00' }, { index: 5, label: '09:31:15' }, { index: tick.ticks.length - 1, label: '09:31:33' }],
      aria: `${tick.stock.name} 30秒逐笔模拟重放价格走势`,
    })}
    <div class="chart-legend"><span><i class="swatch" style="background:#173C58"></i>模拟逐笔价格（12 笔）</span><span class="tag tag-sim">30秒逐笔重放（模拟数据，不代表真实成交）</span></div>
    <div class="chart-note">来源：seed.tick_replay_demo · 常山北明 09:31:00–09:31:33 · 仅用于验证 30s 急跌规则引擎。</div></div>`;
  }
  // 1m minute replay chart
  if (cond.timeframe === '1m' && (cond.type === 'fast_drop' || cond.type === 'price_above' || cond.type === 'price_below') && tgt.kind === 'stock') {
    const st = seed.stocks[tgt.code];
    if (!st) return '<div class="empty">标的不存在</div>';
    const bars = st.minute_bars;
    const times = bars.map((b) => E.cnTime(b.time + ':00'));
    const markers = [];
    for (const tr of taskTriggers) {
      const idx = times.findIndex((t) => E.fmtTime(t) === tr.timeLabel);
      if (idx >= 0) { markers.push({ index: idx, value: bars[idx].close, label: `${tr.timeLabel.slice(11)} 触发`, color: '#A93226' }); }
    }
    // 最大 1 分钟跌幅点
    let best = 0, bestIdx = 0;
    for (let i = 1; i < bars.length; i++) { const p = (bars[i].close / bars[i - 1].close - 1) * 100; if (p < best) { best = p; bestIdx = i; } }
    if (!markers.some((m) => m.index === bestIdx)) markers.push({ index: bestIdx, value: bars[bestIdx].close, label: `最大1m ${best.toFixed(2)}%`, color: '#9E7638' });
    return `<div class="chart-wrap">${lineChartSvg([{ values: bars.map((b) => b.close), color: '#173C58' }], {
      height: 184, markers, fill: true, fillBase: Math.min(...bars.map((b) => b.close)),
      xLabels: [{ index: 0, label: '09:31' }, { index: Math.floor(bars.length / 2), label: bars[Math.floor(bars.length / 2)].time.slice(11) }, { index: bars.length - 1, label: '15:00' }],
      aria: `${st.name} 1分钟K线收盘价走势`,
    })}
    <div class="chart-legend"><span><i class="swatch" style="background:#173C58"></i>收盘价（240 条真实 1 分钟 K 线）</span><span>最大1分钟跌幅 ${best.toFixed(2)}%（种子 indicators.max_1m_drop_pct=${st.indicators.max_1m_drop_pct}）</span></div>
    <div class="chart-note">来源：seed.stocks.${st.code}.minute_bars · 2026-12-22 09:31–15:00 真实分钟收盘价序列（回放，非实时）。</div></div>`;
  }
  // daily chart (stock or index)
  let dates = [], closes = [], ma20 = [], title = '';
  if (tgt.kind === 'stock' && seed.stocks[tgt.code]) {
    const st = seed.stocks[tgt.code];
    const bars = st.daily_bars;
    dates = bars.map((b) => b.date);
    closes = bars.map((b) => b.close);
    ma20 = closes.map((_, i) => E.maAt(closes, 20, i));
    const start = Math.max(0, bars.length - 60);
    const sliceCloses = closes.slice(start), sliceDates = dates.slice(start), sliceMa = ma20.slice(start);
    const lastIdx = sliceCloses.length - 1;
    const markers = taskTriggers.length ? [{ index: lastIdx, value: sliceCloses[lastIdx], label: `收盘检查 ${fmtSigned(st.snapshot.changepercent)}%`, color: '#A93226' }] : [];
    return `<div class="chart-wrap">${lineChartSvg([
      { values: sliceCloses, color: '#173C58' }, { values: sliceMa, color: '#9E7638', dash: true },
    ], {
      height: 188, markers,
      xLabels: [{ index: 0, label: sliceDates[0] }, { index: Math.floor(lastIdx / 2), label: sliceDates[Math.floor(lastIdx / 2)] }, { index: lastIdx, label: sliceDates[lastIdx] }],
      aria: `${st.name} 近60交易日收盘价与MA20`,
    })}
    <div class="chart-legend"><span><i class="swatch" style="background:#173C58"></i>收盘价</span><span><i class="swatch" style="background:#9E7638"></i>MA20</span><span>最新 ${fmt(st.snapshot.price)} 元 · ${fmtSigned(st.snapshot.changepercent)}%</span></div>
    <div class="chart-note">来源：seed.stocks.${st.code}.daily_bars · 140 日经前复权日 K，图中展示最近 60 个交易日（截至 2026-12-22 收盘）。</div></div>`;
  }
  if (tgt.kind === 'index' && seed.indices[tgt.name]) {
    const idx = seed.indices[tgt.name];
    const hist = idx.history.slice(-60);
    const cl = hist.map((h) => h.close);
    const ma = cl.map((_, i) => E.maAt(cl, 20, i));
    const lastIdx = cl.length - 1;
    const markers = taskTriggers.length ? [{ index: lastIdx, value: cl[lastIdx], label: `收盘 ${fmtSigned(idx.pct)}%`, color: '#A93226' }] : [];
    return `<div class="chart-wrap">${lineChartSvg([
      { values: cl, color: '#173C58' }, { values: ma, color: '#9E7638', dash: true },
    ], {
      height: 188, markers,
      xLabels: [{ index: 0, label: hist[0].date }, { index: Math.floor(lastIdx / 2), label: hist[Math.floor(lastIdx / 2)].date }, { index: lastIdx, label: hist[lastIdx].date }],
      aria: `${idx && tgt.name} 近60交易日收盘价与MA20`,
    })}
    <div class="chart-legend"><span><i class="swatch" style="background:#173C58"></i>收盘点位</span><span><i class="swatch" style="background:#9E7638"></i>MA20</span><span>最新 ${fmt(idx.last)} · ${fmtSigned(idx.pct)}%</span></div>
    <div class="chart-note">来源：seed.indices.${tgt.name}.history · 近 60 个交易日（截至 2026-12-22）。</div></div>`;
  }
  // event-only tasks: event timeline
  const items = seed.event_demo.map((ev) => `<div class="tl-item"><span class="tl-time">${esc(ev.time)}</span><div class="tl-body"><strong>${esc(ev.title)}</strong> <span class="tag tag-synth">合成演示 ${esc(ev.id)}</span></div></div>`).join('');
  return `<div class="timeline">${items}</div><div class="chart-note">事件/日历/热榜源为合成演示数据（synthetic=true），不代表真实公告或解禁；任务触发记录见下方时间线。</div>`;
}

/* =========================================================================
 * 导航 / 控制条
 * ========================================================================= */
function renderNav(route) {
  const active = route.page === 'task' || route.page === 'edit' ? 'tasks' : route.page === 'new' ? 'new' : route.page;
  const notifStats = E.getNotificationStats(state);
  const items = [
    { page: 'overview', label: '总览' },
    { page: 'new', label: '新建监控' },
    { page: 'templates', label: '模板库', count: E.TEMPLATES.length },
    { page: 'tasks', label: '监控任务', count: state.tasks.length },
    { page: 'notifications', label: '通知中心', count: notifStats.unread || undefined },
    { page: 'logs', label: '运行日志', count: state.runs.length },
    { page: 'live', label: '数据接入' },
    { page: 'health', label: '数据健康' },
    { page: 'about', label: '说明与边界' },
  ];
  $('#nav-root').innerHTML = `<div class="nav-inner">${items.map((it) => `<button type="button" class="nav-tab" data-nav="#/${it.page}" ${active === it.page ? 'aria-current="page"' : ''}>${esc(it.label)}${it.count != null ? `<span class="nav-count">${it.count}</span>` : ''}</button>`).join('')}</div>`;
}

function renderControl() {
  const slot = currentSlot();
  const total = timeline.length;
  const pct = state.cursor >= 0 ? Math.min(100, ((state.cursor + 1) / total) * 100) : 0;
  const atEnd = state.cursor >= total - 1;
  const atStart = state.cursor < 0;
  const timeText = slot ? (slot.kind === 'tick' ? E.fmtTimeSec(slot.ts) : E.fmtTime(slot.ts)) : `${seed.meta.as_of} 09:30`;
  const label = slot ? slot.label : '开盘前 · 尚未开始回放（点击「推进 1 时点」或「自动播放」开始回放）';
  const km = E.keyMoments(seed, timeline);
  const opts = km.map((m) => `<option value="${m.index}" ${m.index <= state.cursor ? 'disabled' : ''} ${m.index === state.cursor ? 'selected' : ''}>${esc(m.label)}${m.index <= state.cursor ? '（已过）' : ''}</option>`).join('');
  $('#control-root').innerHTML = `<div class="control-inner">
    <div class="clock-block">
      <div class="clock-top">
        <span class="clock-label">回放时点 · ${state.cursor + 1}/${total}${slot && slot.synthetic ? ' · 合成演示/模拟数据' : ''}</span>
        <span class="clock-time">${esc(timeText)}</span>
      </div>
      <div class="clock-progress" aria-hidden="true"><div class="clock-progress-bar" style="width:${pct.toFixed(1)}%"></div></div>
      <span class="clock-sub">${esc(label)}</span>
    </div>
    <div class="control-actions">
      <button type="button" class="btn btn-small" data-action="rewind" ${atStart ? 'disabled' : ''} title="回到 2026-12-22 09:30 开盘前，保留规则版本，清空运行记录">↺ 回到开盘前</button>
      <button type="button" class="btn btn-primary btn-small" data-action="advance" ${atEnd ? 'disabled' : ''}>推进 1 个时点 →</button>
      <button type="button" class="btn btn-small ${ui.autoplay ? 'btn-accent' : ''}" data-action="toggle-play">${ui.autoplay ? '⏸ 暂停播放' : '▶ 自动播放'}</button>
      <select class="select input-sm" data-jump-select aria-label="跳到关键时点"><option value="">跳到关键时点…</option>${opts}</select>
      <button type="button" class="btn btn-small" data-action="reset" title="清除 localStorage 并重建预置演示数据与默认任务">重置演示数据</button>
    </div>
  </div>`;
}

function renderAsof() {
  const slot = currentSlot();
  const asof = slot && slot.kind !== 'tick' && slot.kind !== 'minute' && slot.kind !== 'event_minute' && slot.kind !== 'event'
    ? `回放 ${E.fmtTime(slot.ts)}`
    : `数据 as-of 2026-12-22 15:00`;
  $('#asof-chip').textContent = `${slot ? `回放时点 ${E.fmtTime(slot.ts)}` : '回放时点 2026-12-22 09:30（开盘前）'} · 日线快照 as-of 2026-12-22 15:00 · 盘中仅用当时可得数据（PIT，非实时）`;
}

/* =========================================================================
 * 页面：总览
 * ========================================================================= */
function renderOverview() {
  const health = E.getDataHealth(state, seed, timeline);
  const stats = E.getTaskStats(state, seed);
  const now = nowTs();
  const radar = radarCache;
  const m = seed.market;
  const kpis = [
    ['监控中', stats.counts.monitoring, 'blue', '等待条件满足'],
    ['待确认', stats.counts.pending, 'amber', '连续满足待确认（pending 防抖）'],
    ['已触发', stats.counts.triggered, 'red', `累计触发 ${stats.triggers} 次`],
    ['冷却中', stats.counts.cooldown, 'copper', '冷却期不重复提醒'],
    ['已恢复', stats.counts.recovered, 'green', `恢复事件 ${stats.recoveries} 条`],
    ['降级/抑制', stats.counts.degraded, 'amber', `已抑制 ${stats.counts.inhibited} · 过期 ${stats.counts.expired} · 暂停 ${stats.counts.paused}`],
    ['运行评估', stats.runs, 'blue', `提醒聚合 ${stats.aggregatedGroups} 组`],
    ['合规拦截', stats.compliance, 'red', '拒答并记录'],
  ];
  const kpiHtml = kpis.map(([label, val, tone, sub]) => `<div class="kpi-card tone-${tone}"><div class="kpi-label">${esc(label)}</div><div class="kpi-value">${val}</div><div class="kpi-sub">${esc(sub)}</div></div>`).join('');

  const taskRows = state.tasks.map((task) => {
    const rule = E.getCurrentRule(task);
    const st = E.getTaskStatus(task, now);
    const pendingMeta = st === 'pending' ? ` · 待确认 ${task.pendingCount || 0}/${rule.forCount || 1}` : '';
    const inhibitedMeta = task.inhibited ? ' · 已抑制' : '';
    return `<a class="task-row" href="#/task/${encodeURIComponent(task.id)}" data-nav="#/task/${encodeURIComponent(task.id)}" aria-label="查看任务 ${esc(task.name)}">
      <span class="col-status">${taskStatusChips(task, now, st)}</span>
      <span class="col-main"><span class="task-name">${esc(task.name)}</span><span class="task-meta">v${E.getCurrentVersion(task)} · ${task.preset ? '预置' : '自建'}${task.tags?.length ? ' · ' + esc(task.tags.slice(0, 2).join('/')) : ''}${esc(pendingMeta + inhibitedMeta)}</span></span>
      <span class="col-cond task-cond">${esc(ruleBrief(rule))}</span>
      <span class="col-sched task-time" title="${esc(E.scheduleLabel(rule))}"><span class="k">调度</span>${esc(scheduleShort(rule))}</span>
      <span class="col-last task-time"><span><span class="k">最近</span>${task.lastRun ? esc(task.lastRun.timeLabel.slice(5)) : '—'} ${task.lastRun ? resultLabel(task.lastRun.result) : ''}</span><span><span class="k">下次</span>${esc(nextRunLabel(task))}</span></span>
      <span class="col-count mono right">${taskTriggerCount(task)}</span>
    </a>`;
  }).join('');

  const recent = [
    ...state.triggers.map((t) => ({ kind: 'trigger', ts: t.ts, item: t })),
    ...state.recoveries.map((r) => ({ kind: 'recovery', ts: r.ts, item: r })),
  ].sort((a, b) => b.ts - a.ts).slice(0, 7);
  const recentHtml = recent.length ? `<div class="event-list">${recent.map((e) => {
    if (e.kind === 'trigger') {
      const t = e.item;
      return `<div class="event-item">
        <div class="event-time">${esc(t.timeLabel.slice(5))}<span class="event-kind" style="color:var(--red)">触发 ${esc(t.id)}</span></div>
        <div>
          <div class="event-title"><a href="#/task/${encodeURIComponent(t.taskId)}" data-nav="#/task/${encodeURIComponent(t.taskId)}">${esc(t.taskName)}</a><span class="tag">v${t.ruleVersion}</span>${t.synthetic ? '<span class="tag tag-synth">合成演示</span>' : ''}${t.quietDeferred ? '<span class="tag tag-sim">静默时段仅记录</span>' : ''}</div>
          <div class="event-desc">${esc(t.summary)}</div>
          <code class="fp">${esc(t.fingerprint)}</code>
        </div>
      </div>`;
    }
    const r = e.item;
    return `<div class="event-item">
      <div class="event-time">${esc(r.timeLabel.slice(5))}<span class="event-kind" style="color:var(--green)">恢复 ${esc(r.id)}</span></div>
      <div><div class="event-title"><a href="#/task/${encodeURIComponent(r.taskId)}" data-nav="#/task/${encodeURIComponent(r.taskId)}">${esc(r.taskName)}</a><span class="tag">v${r.ruleVersion}</span></div>
      <div class="event-desc">${esc(r.note || '条件解除后自动恢复')}</div></div>
    </div>`;
  }).join('')}</div>` : '<div class="empty">尚未有触发或恢复记录。点击顶部「推进 1 个时点」或「自动播放」从 09:30 开始回放。</div>';

  const radarLegend = radar.scores.map((s) => `<div class="legend-row"><div class="legend-top"><span class="legend-name">${esc(s.label)}</span><span class="legend-val">${s.value}</span></div><div class="legend-raw">${esc(s.raw)}</div></div>`).join('');

  const total = m.count;
  const upW = (m.up / total) * 100, flatW = (m.flat / total) * 100, downW = (m.down / total) * 100;
  const breadthHtml = `<div class="breadth-bar" role="img" aria-label="市场宽度：上涨 ${m.up} 家，下跌 ${m.down} 家，平盘 ${m.flat} 家，共 ${total} 家">
      <div class="seg seg-up" style="width:${upW.toFixed(2)}%">${upW > 8 ? m.up : ''}</div>
      <div class="seg seg-flat" style="width:${flatW.toFixed(2)}%">${flatW > 7 ? m.flat : ''}</div>
      <div class="seg seg-down" style="width:${downW.toFixed(2)}%">${downW > 8 ? m.down : ''}</div>
    </div>
    <div class="breadth-legend"><span><i class="swatch" style="background:var(--red)"></i>上涨 ${m.up}（${upW.toFixed(1)}%）</span><span><i class="swatch" style="background:var(--green)"></i>下跌 ${m.down}（${downW.toFixed(1)}%）</span><span><i class="swatch" style="background:var(--gold)"></i>平盘 ${m.flat}</span></div>
    <div class="kv-grid" style="margin-top:10px;">
      <div class="kv"><dt>中位涨跌幅</dt><dd class="mono down">${fmt(m.median_pct)}%</dd></div>
      <div class="kv"><dt>全市场成交额</dt><dd class="mono">${m.amount_yi.toFixed(0)} 亿元</dd></div>
      <div class="kv"><dt>涨停代理 / 跌停代理</dt><dd class="mono">${m.limit_up_proxy_count} / ${m.limit_down_proxy_count} 只</dd></div>
      <div class="kv"><dt>口径</dt><dd>涨跌停为涨跌幅代理，非交易所官方池</dd></div>
    </div>`;

  const idxSorted = E.listIndices(seed).sort((a, b) => a.pct - b.pct);
  const idxHtml = idxSorted.map((i) => {
    const tone = i.pct > 0 ? 'up' : i.pct < 0 ? 'down' : 'flat';
    const color = i.pct > 0 ? 'var(--red)' : i.pct < 0 ? 'var(--green)' : 'var(--gold)';
    const w = Math.min(100, (Math.abs(i.pct) / 4) * 100);
    return `<div class="index-item"><span class="index-name">${esc(i.name)}</span><span class="bar-mini"><i style="width:${w.toFixed(1)}%;background:${color}"></i></span><span class="index-pct ${tone}">${fmtSigned(i.pct)}%</span></div>`;
  }).join('');

  const movers = Object.values(seed.stocks).sort((a, b) => Math.abs(b.snapshot.changepercent) - Math.abs(a.snapshot.changepercent)).slice(0, 6);
  const moversHtml = movers.map((s) => {
    const tone = s.snapshot.changepercent > 0 ? 'up' : s.snapshot.changepercent < 0 ? 'down' : 'flat';
    const ind = s.indicators;
    return `<div class="mover-item">
      <span class="mover-name">${esc(s.name)} <span class="muted mono small">${esc(s.code)}</span></span>
      <span class="mover-num">${fmt(s.snapshot.price)}</span>
      <span class="mover-num ${tone}">${fmtSigned(s.snapshot.changepercent)}%</span>
      <span class="mover-num" title="换手率">换手 ${fmt(s.snapshot.turnoverratio)}%</span>
    </div>`;
  }).join('');

  // 指数 60 日归一化走势
  const trendNames = ['沪深300', '创业板指', '中证红利'];
  const trendColors = ['#173C58', '#A93226', '#9E7638'];
  const trendSeries = trendNames.map((name, i) => {
    const hist = seed.indices[name].history;
    const base = hist[0].close;
    return { values: hist.map((h) => (h.close / base - 1) * 100), color: trendColors[i], name };
  });
  const lastHist = seed.indices['沪深300'].history;
  const trendSvg = lineChartSvg(trendSeries, {
    height: 200, yUnit: '%',
    xLabels: [{ index: 0, label: lastHist[0].date }, { index: Math.floor(lastHist.length / 2), label: lastHist[Math.floor(lastHist.length / 2)].date }, { index: lastHist.length - 1, label: lastHist[lastHist.length - 1].date }],
    aria: '沪深300、创业板指、中证红利近60交易日归一化涨跌幅走势',
  });
  const trendLegend = trendNames.map((n, i) => `<span><i class="swatch" style="background:${trendColors[i]}"></i>${esc(n)} ${fmtSigned(seed.indices[n].pct)}%（当日）</span>`).join('');

  return `
    <div class="page-head">
      <div>
        <div class="page-kicker">衡鉴 · 给主动投资者 / 个人研究助理 · 数据 as-of 2026-12-22 15:00（静态回放，非实时）</div>
        <h1 class="page-title">把关注点变成可运行、可解释、可降级的监控规则</h1>
        <p class="page-desc">价格与涨跌停、短时急跌、换手量能、KDJ/MACD/MA、事件日历热度与 AND/OR 组合条件——在浏览器内由确定性规则引擎真实回放计算；每次触发或未触发都能回到种子字段与公式。不荐股、不预测、不下单。</p>
        <div class="badge-row" style="margin-top:8px;"><span class="chip chip-green no-dot">真实日K与1分钟K线回放</span><span class="chip chip-copper no-dot">30秒/事件/热榜已标注合成或模拟</span><span class="chip chip-blue no-dot">去重 + 冷却 + 恢复 + 版本 diff</span><span class="chip chip-amber no-dot">过期/冲突/失败/缺字段降级</span></div>
      </div>
      <div class="badge-row">
        <button type="button" class="btn btn-accent" data-nav="#/new">＋ 新建监控（自然语言）</button>
        <button type="button" class="btn" data-nav="#/templates">模板库</button>
        <button type="button" class="btn" data-nav="#/notifications">通知中心</button>
        <button type="button" class="btn" data-nav="#/tasks">查看监控任务</button>
        <button type="button" class="btn btn-ghost" data-nav="#/about">说明与边界 →</button>
      </div>
    </div>
    ${healthBarHtml(health)}
    <div class="kpi-grid">${kpiHtml}</div>
    <div class="overview-grid">
      <div class="stack">
        <section class="card">
          <div class="card-head"><div><div class="card-title">任务监控矩阵</div><div class="card-sub">${state.tasks.length} 个任务 · 点击任意行查看规则、版本、逐条件解释与图表</div></div><button class="btn btn-small btn-primary" data-nav="#/new">＋ 新建监控</button></div>
          <div class="task-matrix">
            <div class="task-row-head"><span>状态</span><span>任务 / 版本</span><span>条件摘要</span><span>调度</span><span>最近 / 下次</span><span class="right">触发</span></div>
            ${taskRows}
          </div>
        </section>
        <section class="card">
          <div class="card-head"><div><div class="card-title">最近触发与恢复</div><div class="card-sub">按时间倒序 · 每条触发包含事件指纹（来源 + 规则ID + 版本 + 对象 + 类型 + 窗口）</div></div><button class="btn btn-small" data-nav="#/logs">全部运行日志 →</button></div>
          <div class="card-body">${recentHtml}</div>
        </section>
        <section class="card">
          <div class="card-head"><div><div class="card-title">指数走势 · 近 60 个交易日</div><div class="card-sub">真实指数历史归一化涨跌幅（起点 = 0%）</div></div><span class="tag">seed.indices · 东财历史</span></div>
          <div class="card-body"><div class="chart-wrap">${trendSvg}<div class="chart-legend">${trendLegend}</div></div></div>
        </section>
      </div>
      <div class="stack">
        <section class="card">
          <div class="card-head"><div><div class="card-title">风险雷达</div><div class="card-sub">综合压力 ${radar.composite}/100 · 演示评分（公式透明）</div></div><span class="tag">种子字段计算（含 1 维合成演示）</span></div>
          <div class="card-body">
            <div class="radar-wrap">${renderRadarSvg(radar)}<div class="radar-legend">${radarLegend}</div></div>
            <div class="chart-note">评分均由 seed 字段实时计算；事件密度维度使用 3 条合成演示事件并已标注，仅作演示，不构成风险结论。</div>
          </div>
        </section>
        <section class="card">
          <div class="card-head"><div><div class="card-title">市场宽度 · 全 A 收盘快照</div><div class="card-sub">${total} 只 · 2026-12-22 收盘（非实时）</div></div><span class="tag">真实快照</span></div>
          <div class="card-body">${breadthHtml}</div>
        </section>
        <section class="card">
          <div class="card-head"><div><div class="card-title">指数温度</div><div class="card-sub">12 个指数当日涨跌幅</div></div><span class="tag">红涨绿跌（A股习惯）</span></div>
          <div class="card-body"><div class="index-grid">${idxHtml}</div></div>
        </section>
        <section class="card">
          <div class="card-head"><div><div class="card-title">观察池异动</div><div class="card-sub">12 只观察股按 |涨跌幅| 排序</div></div><button class="btn btn-small btn-ghost" data-nav="#/tasks">任务 →</button></div>
          <div class="card-body"><div class="mover-list">${moversHtml}</div><div class="chart-note">均为种子快照真实字段（price / changepercent / turnoverratio）；技术指标仅作提醒线索，不构成买卖信号。</div></div>
        </section>
      </div>
    </div>`;
}

/* =========================================================================
 * 规则编辑器
 * ========================================================================= */
const TYPE_DEFAULTS = {
  price_change_pct: { op: '<=', th: -5, params: {} },
  price_above: { op: '>=', th: 50, params: {} },
  price_below: { op: '<=', th: 10, params: {} },
  fast_drop: { op: '>=', th: 2, tf: '1m', params: { windowMin: 1 } },
  limit_up: { op: '==', th: true, params: {} },
  limit_down: { op: '==', th: true, params: {} },
  limit_break: { op: '==', th: true, params: {} },
  turnover_rate: { op: '>=', th: 20, params: {} },
  turnover_multiple: { op: '>=', th: 2, params: {} },
  volume_ratio: { op: '>=', th: 1.5, params: {} },
  amount_ratio: { op: '>=', th: 1.2, params: {} },
  volume_median_ratio: { op: '>=', th: 5, params: { baselineDays: 20 } },
  drawdown_high: { op: '>=', th: 15, params: { days: 20 } },
  kdj_level: { op: '<', th: 20, params: { line: 'k' } },
  kdj_cross: { op: '==', th: 'dead', params: { direction: 'dead' } },
  macd_level: { op: '<', th: 0, params: { line: 'hist' } },
  macd_cross: { op: '==', th: 'dead', params: { direction: 'dead' } },
  macd_hist_flip: { op: '==', th: 'positive', params: { to: 'positive' } },
  macd_hist_streak: { op: '>=', th: 2, params: { sign: 'negative' } },
  ma_position: { op: '==', th: true, params: { period: 20, side: 'below' } },
  ma_alignment: { op: '==', th: true, params: { direction: 'bull' } },
  ma_cross: { op: '==', th: true, params: { fast: 5, slow: 10, direction: 'golden' } },
  breakout_high: { op: '==', th: true, params: { days: 20 } },
  breakdown_low: { op: '==', th: true, params: { days: 20 } },
  event_announcement: { op: '==', th: true, tf: 'event', params: { category: 'announcement', withinMin: 1440 } },
  event_calendar: { op: '==', th: true, tf: 'event', params: { category: 'unlock', withinDays: 3 } },
  hot_rank: { op: '==', th: 'enter', tf: 'event', params: { mode: 'enter', rank: 3, riseBy: 3, days: 2, windowMin: 120 } },
  market_breadth: { op: '>=', th: 70, params: { field: 'down_ratio' } },
};

function collectIds(rule) {
  const ids = new Set();
  const walk = (arr) => { for (const c of arr || []) { ids.add(c.id); if (c.type === 'group') walk(c.conditions); } };
  walk(rule.conditions);
  return ids;
}
function nextId(rule, prefix = 'c') {
  const ids = collectIds(rule);
  let n = 1;
  while (ids.has(`${prefix}${n}`)) n++;
  return `${prefix}${n}`;
}
function defaultCondition(rule, type) {
  const schema = E.CONDITION_TYPES[type];
  const def = TYPE_DEFAULTS[type] || { op: '>=', th: 1, params: {} };
  const target = { kind: 'stock', code: '000158', name: '常山北明' };
  const c = {
    id: nextId(rule, 'c'), type, target, timeframe: def.tf || schema.timeframes[0], operator: def.op,
    threshold: E.deepClone(def.th), params: E.deepClone(def.params || {}),
  };
  c.label = E.describeCondition(c);
  return c;
}
function findCond(conditions, id) {
  for (const c of conditions || []) {
    if (c.id === id) return c;
    if (c.type === 'group') { const f = findCond(c.conditions, id); if (f) return f; }
  }
  return null;
}
function replaceCond(conditions, id, newCond) {
  for (let i = 0; i < (conditions || []).length; i++) {
    if (conditions[i].id === id) { conditions[i] = newCond; return true; }
    if (conditions[i].type === 'group' && replaceCond(conditions[i].conditions, id, newCond)) return true;
  }
  return false;
}
function removeCond(rule, id) {
  const walk = (arr) => {
    for (let i = 0; i < arr.length; i++) {
      if (arr[i].id === id) { arr.splice(i, 1); return true; }
      if (arr[i].type === 'group' && walk(arr[i].conditions)) return true;
    }
    return false;
  };
  return walk(rule.conditions);
}
function targetOptionsHtml(target) {
  const cur = target ? (target.kind === 'market' ? 'market|MARKET|全市场' : `${target.kind}|${target.code || target.name}|${target.name || target.code}`) : '';
  let opts = '';
  if (!target) opts += `<option value="" selected>未指定标的 — 请选择</option>`;
  opts += STOCK_OPTIONS.map((o) => `<option value="${esc(o.value)}" ${cur === o.value ? 'selected' : ''}>${esc(o.label)}</option>`).join('');
  opts += INDEX_OPTIONS.map((o) => `<option value="${esc(o.value)}" ${cur === o.value ? 'selected' : ''}>${esc(o.label)}</option>`).join('');
  opts += `<option value="market|MARKET|全市场" ${cur === 'market|MARKET|全市场' ? 'selected' : ''}>全市场（市场宽度）</option>`;
  return opts;
}
function paramSelect(cond, key, label, options, numeric = false) {
  const cur = String(cond.params?.[key] ?? '');
  return `<div class="field"><label>${esc(label)}</label><select class="select" data-edit="cond" data-cond-id="${esc(cond.id)}" data-cond-field="params.${key}" data-edit-scope="structure" ${numeric ? 'data-param-type="number"' : ''}>${options.map(([v, t]) => `<option value="${esc(v)}" ${cur === String(v) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></div>`;
}
function paramNumber(cond, key, label, opts = {}) {
  const val = cond.params?.[key];
  return `<div class="field"><label>${esc(label)}</label><input class="input input-num" type="number" step="${opts.step || 'any'}" ${opts.min != null ? `min="${opts.min}"` : ''} ${opts.max != null ? `max="${opts.max}"` : ''} placeholder="${esc(opts.placeholder || '')}" data-edit="cond" data-cond-id="${esc(cond.id)}" data-cond-field="params.${key}" data-param-num="1" data-edit-scope="field" value="${val == null ? '' : esc(val)}"></div>`;
}
function renderParamControls(cond) {
  const p = cond.params || {};
  switch (cond.type) {
    case 'fast_drop':
      return cond.timeframe === '30s' ? paramNumber(cond, 'windowSec', '窗口（秒）', { min: 1, max: 60, step: 1 }) : paramNumber(cond, 'windowMin', '窗口（分钟）', { min: 1, max: 60, step: 1 });
    case 'kdj_level': return paramSelect(cond, 'line', 'KDJ 线', [['k', 'K'], ['d', 'D'], ['j', 'J']]);
    case 'kdj_cross': return paramSelect(cond, 'direction', '交叉方向', [['golden', '金叉（K 上穿 D）'], ['dead', '死叉（K 下穿 D）']]);
    case 'macd_level': return paramSelect(cond, 'line', 'MACD 线', [['dif', 'DIF'], ['dea', 'DEA'], ['hist', '柱体 HIST']]);
    case 'macd_cross': return paramSelect(cond, 'direction', '交叉方向', [['golden', '金叉（DIF 上穿 DEA）'], ['dead', '死叉（DIF 下穿 DEA）']]);
    case 'macd_hist_flip': return paramSelect(cond, 'to', '翻向', [['positive', '翻红（由 ≤0 转 >0）'], ['negative', '翻绿（由 ≥0 转 <0）']]);
    case 'macd_hist_streak': return paramSelect(cond, 'sign', '柱体符号', [['negative', '连续为负'], ['positive', '连续为正']]);
    case 'ma_position': return paramSelect(cond, 'period', '均线周期', [[5, 'MA5'], [10, 'MA10'], [20, 'MA20'], [60, 'MA60']], true) + paramSelect(cond, 'side', '位置方向', [['above', '站上（价格 > MA）'], ['below', '跌破（价格 < MA）']]);
    case 'ma_alignment': return paramSelect(cond, 'direction', '排列', [['bull', '多头排列（MA5>MA10>MA20>MA60）'], ['bear', '空头排列（反向）']]);
    case 'ma_cross': return paramSelect(cond, 'fast', '快线', [[5, 'MA5'], [10, 'MA10'], [20, 'MA20']], true) + paramSelect(cond, 'slow', '慢线', [[10, 'MA10'], [20, 'MA20'], [60, 'MA60']], true) + paramSelect(cond, 'direction', '方向', [['golden', '上穿（金叉）'], ['dead', '下穿（死叉）']]);
    case 'breakout_high':
    case 'breakdown_low': return paramNumber(cond, 'days', 'N 日', { min: 1, max: 250, step: 1 });
    case 'drawdown_high': return paramNumber(cond, 'days', 'N 日窗口', { min: 1, max: 250, step: 1 });
    case 'volume_median_ratio': return paramNumber(cond, 'baselineDays', '中位量基线交易日数', { min: 1, max: 120, step: 1 });
    case 'event_announcement':
      return paramSelect(cond, 'category', '事件类别', [['announcement', '公告'], ['earnings', '业绩预告'], ['reduce', '减持'], ['restructure', '重组']])
        + paramNumber(cond, 'withinMin', '回看窗口（分钟）', { min: 1, max: 43200, step: 1 });
    case 'event_calendar':
      return paramSelect(cond, 'category', '日历类别', [['unlock', '限售解禁'], ['earnings', '财报披露'], ['dividend', '分红除权'], ['agm', '股东大会'], ['trading_day', '是否为交易日']])
        + (p.category === 'trading_day' ? '' : paramNumber(cond, 'withinDays', '未来 N 天', { min: 0, max: 365, step: 1 }));
    case 'hot_rank': {
      let html = paramSelect(cond, 'mode', '热榜模式', [['enter', '进入前 N'], ['exit', '跌出前 N'], ['rise', '排名跃升'], ['streak', '连续在榜']]) + paramNumber(cond, 'rank', '前 N 名', { min: 1, max: 500, step: 1 });
      if (p.mode === 'rise') html += paramNumber(cond, 'riseBy', '跃升位数', { min: 1, max: 500, step: 1 });
      if (p.mode === 'streak') html += paramNumber(cond, 'days', '连续天数', { min: 1, max: 60, step: 1 });
      html += paramNumber(cond, 'windowMin', '回看窗口（分钟）', { min: 1, max: 43200, step: 1 });
      return html;
    }
    case 'market_breadth': return paramSelect(cond, 'field', '市场字段', [['down_ratio', '下跌家数占比(%)'], ['up_ratio', '上涨家数占比(%)'], ['flat_ratio', '平盘家数占比(%)'], ['median_pct', '中位涨跌幅(%)'], ['amount_yi', '全市场成交额(亿)'], ['limit_up_count', '涨停代理数(只)'], ['limit_down_count', '跌停代理数(只)']]);
    case 'limit_up':
    case 'limit_down':
    case 'limit_break':
      return paramNumber(cond, 'limitPct', '涨跌停幅度覆盖%（可选）', { min: 1, max: 50, step: 0.5, placeholder: '默认按板块：主板10/创业科创20/北交30' });
    default: return '';
  }
}

function renderCondCard(cond, groupId, idx, rule) {
  const schema = E.CONDITION_TYPES[cond.type] || {};
  const typeOpts = Object.entries(E.CONDITION_TYPES).filter(([, v]) => !v.isGroup).map(([k, v]) => `<option value="${k}" ${cond.type === k ? 'selected' : ''}>${esc(v.label)}（${k}）</option>`).join('');
  const tfOpts = (schema.timeframes || []).map((tf) => `<option value="${tf}" ${cond.timeframe === tf ? 'selected' : ''}>${esc(tf)}</option>`).join('');
  const ops = [['>=', '≥ 大于等于'], ['>', '> 大于'], ['<=', '≤ 小于等于'], ['<', '< 小于']].map(([v, t]) => `<option value="${v}" ${cond.operator === v ? 'selected' : ''}>${esc(t)}</option>`).join('');
  const removeBtn = `<button type="button" class="btn btn-small btn-ghost" data-action="remove-cond" data-cond-id="${esc(cond.id)}" aria-label="删除条件">删除</button>`;
  return `<div class="cond-card" data-cond-card="${esc(cond.id)}">
    <div class="cond-head">
      <div><span class="cond-idx">${groupId ? '组内' : '条件'} ${idx + 1}</span><span class="cond-title" data-cond-label="${esc(cond.id)}">${esc(E.describeCondition(cond))}</span></div>
      ${removeBtn}
    </div>
    <div class="cond-fields">
      <div class="field"><label>标的</label><select class="select" data-edit="cond" data-cond-id="${esc(cond.id)}" data-cond-field="target" data-edit-scope="field" aria-label="标的">${targetOptionsHtml(cond.target)}</select></div>
      <div class="field"><label>条件类型</label><select class="select" data-edit="cond" data-cond-id="${esc(cond.id)}" data-cond-field="type" data-edit-scope="structure" aria-label="条件类型">${typeOpts}</select></div>
      <div class="field"><label>周期 / 时间窗</label><select class="select" data-edit="cond" data-cond-id="${esc(cond.id)}" data-cond-field="timeframe" data-edit-scope="structure" aria-label="周期">${tfOpts}</select></div>
      ${schema.numeric ? `<div class="field"><label>比较符</label><select class="select" data-edit="cond" data-cond-id="${esc(cond.id)}" data-cond-field="operator" data-edit-scope="field" aria-label="比较符">${ops}</select></div>
      <div class="field"><label>阈值（${esc(schema.unit || '')}）</label><input class="input input-num" type="number" step="any" data-edit="cond" data-cond-id="${esc(cond.id)}" data-cond-field="threshold" data-edit-scope="field" value="${cond.threshold === '' || cond.threshold == null ? '' : esc(cond.threshold)}" aria-label="阈值"></div>` : `<div class="field field-full"><span class="field-label">判定方式</span><span class="chip chip-gray no-dot">${esc(schema.label || cond.type)}为布尔判定，无需数值阈值</span></div>`}
      ${renderParamControls(cond)}
    </div>
    <div class="leaf-detail" style="margin-top:6px;">${esc(schema.desc || '')}${schema.formula ? ` · 公式：${esc(schema.formula)}` : ''}</div>
  </div>`;
}

function renderConditionItem(cond, groupId, idx, rule) {
  if (cond.type === 'group') {
    const inner = (cond.conditions || []).map((c, i) => renderConditionItem(c, cond.id, i, rule)).join('');
    return `<div class="cond-card is-group">
      <div class="cond-head">
        <div><span class="cond-idx">条件组 ${idx + 1}</span><span class="cond-title" data-cond-label="${esc(cond.id)}">${esc(E.describeCondition(cond))}</span></div>
        <button type="button" class="btn btn-small btn-ghost" data-action="remove-cond" data-cond-id="${esc(cond.id)}">删除组</button>
      </div>
      <div class="logic-row"><span>组内逻辑</span>
        <div class="logic-toggle" role="group" aria-label="组内组合逻辑">
          <button type="button" data-action="set-logic" data-group-id="${esc(cond.id)}" data-logic="AND" aria-pressed="${cond.logic === 'AND'}">AND 全部满足</button>
          <button type="button" data-action="set-logic" data-group-id="${esc(cond.id)}" data-logic="OR" aria-pressed="${cond.logic === 'OR'}">OR 任一满足</button>
        </div>
        <span class="small muted">条件组可嵌套一层（组内放普通条件）</span>
      </div>
      <div class="cond-list">${inner || '<div class="empty">组内暂无条件，请添加。</div>'}</div>
      <div class="cond-add-row"><button type="button" class="btn btn-small" data-action="add-cond" data-group-id="${esc(cond.id)}">＋ 添加组内条件</button></div>
    </div>`;
  }
  return renderCondCard(cond, groupId, idx, rule);
}
function renderConditions(conditions, groupId, rule) {
  if (!conditions || !conditions.length) return `<div class="empty">暂无${groupId ? '组内' : ''}条件：点击下方「添加条件」。</div>`;
  return `<div class="cond-list">${conditions.map((c, i) => renderConditionItem(c, groupId, i, rule)).join('')}</div>`;
}
function renderConditionList(rule) {
  return renderConditions(rule.conditions, null, rule);
}

function editorSummaryHtml(rule) {
  const quiet = rule.quietHours;
  return `<span class="tag">${rule.conditions?.length || 0} 条顶层条件</span> 调度：${esc(E.scheduleLabel(rule))} · 冷却 ${esc(rule.cooldownMinutes)} 分钟 · 去重窗口 ${esc(rule.dedupeWindowMinutes)} 分钟 · 恢复确认 K=${esc(rule.recoveryK)} · 防抖 forCount=${esc(rule.forCount ?? 1)} · 每日上限 ${rule.maxTriggersPerDay ? esc(rule.maxTriggersPerDay) + ' 次' : '不限制'} · 过期：${esc(expiryText(rule, nowTs()))} · 重复：${esc(repeatLabel(rule.repeatPolicy))} · 时段：${esc(sessionLabel(rule.sessionOnly))} · 静默：${quiet?.enabled ? esc(`${quiet.start}–${quiet.end}`) : '未启用'}`;
}
function renderSchemaCheatSheet() {
  const keys = ['fast_drop', 'price_change_pct', 'turnover_rate', 'volume_ratio', 'amount_ratio', 'kdj_level', 'kdj_cross', 'macd_level', 'macd_hist_streak', 'ma_position', 'event_calendar', 'hot_rank'];
  return keys.map((k) => `<div style="margin-bottom:5px;"><strong>${esc(E.CONDITION_TYPES[k].label)}</strong>：${esc(E.CONDITION_TYPES[k].desc)}</div>`).join('') + '<div class="small muted">完整清单、公式与状态机见「说明与边界」页。</div>';
}

function renderEditorHtml(mode, taskId) {
  const ed = ui.editor;
  if (!ed || !ed.hasDraft || !ed.rule) {
    return `<section class="panel" id="editor-root">
      <div class="panel-head"><div><div class="panel-title">② 规则草稿编辑器</div><div class="card-sub">解析后在此逐条件检查、修改并保存为 v1</div></div><span class="tag">统一任务模型</span></div>
      <div class="panel-body">
        <div class="empty" style="text-align:left;">
          <p><strong>还没有草稿。</strong>在左侧输入中文监控描述并点击「解析为规则草稿」，或直接手动创建：</p>
          <ul class="assume-list" style="margin:8px 0 12px;">
            <li>解析器是<strong>确定性规则匹配</strong>（非线上 LLM）：每条条件都会展示“我理解了什么 / 依据 / 假设 / 不能确定的地方”。</li>
            <li>解析后可逐条件编辑标的、指标、周期、比较符、阈值、AND/OR、冷却、去重窗口、恢复确认 K、静默时段。</li>
            <li>同一份 JSON 规则驱动：校验、运行引擎、版本 diff、测试。</li>
          </ul>
          <button type="button" class="btn btn-primary" data-action="manual-draft">手动创建规则草稿</button>
        </div>
      </div>
    </section>`;
  }
  const rule = ed.rule;
  const v = E.validateRule(rule, seed);
  const isEdit = mode === 'edit';
  const task = isEdit ? taskById(taskId) : null;
  const curVersion = isEdit && task ? E.getCurrentVersion(task) : 0;
  const saveLabel = isEdit ? `保存为 v${curVersion + 1} 并立即检查` : '保存为 v1 并立即检查';
  return `<section class="editor-shell" id="editor-root" aria-label="规则草稿编辑器">
    <div class="card-head" style="padding:0 0 10px; border-bottom:1px solid var(--line); margin-bottom:12px;">
      <div>
        <div class="card-title">${isEdit ? `编辑规则 · 将生成 v${curVersion + 1}` : '② 规则草稿编辑器'}</div>
        <div class="card-sub">${isEdit ? '保存后旧版本运行/触发/恢复记录保留；新版本冷却与去重独立计算；当前状态重置为监控中。' : '逐条件可编辑；实时校验；保存前可展开查看同一份 JSON。'}</div>
      </div>
      <span class="tag">${esc(rule.dataSource === 'fuyao' ? '扶摇（未配置 Key 回退种子）' : '种子回放')}</span>
    </div>
    <div id="editor-validation">${validationHtml(v)}</div>
    <div id="editor-health" style="margin-top:8px;">${ruleHealthHtml(E.checkRuleHealth(rule, seed))}</div>
    <div style="margin-top:10px;">
      <div class="cond-fields" style="grid-template-columns:minmax(0,1.5fr) minmax(0,1fr);">
        <div class="field"><label for="ed-name">任务名称</label><input id="ed-name" class="input" data-edit="name" data-edit-scope="field" value="${esc(rule.name || '')}" maxlength="90"></div>
        <div class="field"><label for="ed-source">数据源</label><select id="ed-source" class="select" data-edit="dataSource" data-edit-scope="field">
          <option value="seed" ${rule.dataSource === 'seed' ? 'selected' : ''}>seed · 公开接口种子（默认）</option>
          <option value="fuyao" ${rule.dataSource === 'fuyao' ? 'selected' : ''}>fuyao · 扶摇（无 Key 自动回退种子）</option>
        </select></div>
      </div>
      <div class="summary-line" id="editor-summary" style="margin:9px 0 4px;">${editorSummaryHtml(rule)}</div>
      <div class="logic-row"><span>顶层组合逻辑</span>
        <div class="logic-toggle" role="group" aria-label="顶层组合逻辑">
          <button type="button" data-action="set-logic" data-logic="AND" aria-pressed="${rule.logic === 'AND'}">AND 全部满足</button>
          <button type="button" data-action="set-logic" data-logic="OR" aria-pressed="${rule.logic === 'OR'}">OR 任一满足</button>
        </div>
        <span class="small muted">支持括号式 AND/OR 组合（可嵌套一层）</span>
      </div>
      <div id="editor-conditions">${renderConditionList(rule)}</div>
      <div class="cond-add-row">
        <button type="button" class="btn btn-small" data-action="add-cond">＋ 添加条件</button>
        <button type="button" class="btn btn-small" data-action="add-group">＋ 添加条件组（AND/OR）</button>
      </div>
      <hr class="split-bar">
      <div class="cond-fields">
        <div class="field"><label>冷却时间（分钟，0–1440）</label><input class="input input-num" type="number" min="0" max="1440" step="1" data-edit="cooldownMinutes" data-edit-scope="field" value="${esc(rule.cooldownMinutes)}"></div>
        <div class="field"><label>去重窗口（分钟，0–10080）</label><input class="input input-num" type="number" min="0" max="10080" step="1" data-edit="dedupeWindowMinutes" data-edit-scope="field" value="${esc(rule.dedupeWindowMinutes)}"></div>
        <div class="field"><label>恢复确认次数 K（1–20）</label><input class="input input-num" type="number" min="1" max="20" step="1" data-edit="recoveryK" data-edit-scope="field" value="${esc(rule.recoveryK)}"></div>
        <div class="field"><label>防抖确认 forCount（1–10，默认 1；推荐 2–3）</label><input class="input input-num" type="number" min="1" max="10" step="1" data-edit="forCount" data-edit-scope="field" value="${esc(rule.forCount ?? 1)}"></div>
        <div class="field"><label>每日触发上限（0=不限制，跨日重置）</label><input class="input input-num" type="number" min="0" max="50" step="1" data-edit="maxTriggersPerDay" data-edit-scope="field" value="${esc(rule.maxTriggersPerDay ?? 0)}"></div>
        <div class="field"><label>过期时间（YYYY-MM-DD HH:mm，留空不过期）</label><input class="input" type="text" placeholder="例如 2027-01-31 15:00" data-edit="expiresAt" data-edit-scope="field" value="${esc(rule.expiresAt ?? '')}"></div>
        <div class="field"><label>重复策略</label><select class="select" data-edit="repeatPolicy" data-edit-scope="field">
          <option value="every" ${(rule.repeatPolicy || 'every') === 'every' ? 'selected' : ''}>every · 每次可触发</option>
          <option value="once_per_day" ${rule.repeatPolicy === 'once_per_day' ? 'selected' : ''}>once_per_day · 每日仅一次</option>
          <option value="once" ${rule.repeatPolicy === 'once' ? 'selected' : ''}>once · 仅首次触发一次</option>
        </select></div>
        <div class="field"><label>时段控制</label><select class="select" data-edit="sessionOnly" data-edit-scope="field">
          <option value="any" ${(rule.sessionOnly || 'any') === 'any' ? 'selected' : ''}>any · 不限时段</option>
          <option value="trading_hours" ${rule.sessionOnly === 'trading_hours' ? 'selected' : ''}>trading_hours · 仅交易时段</option>
          <option value="trading_day" ${rule.sessionOnly === 'trading_day' ? 'selected' : ''}>trading_day · 仅交易日全天</option>
        </select></div>
        <div class="field"><label>通知渠道</label><select class="select" data-edit="notifyChannel" data-edit-scope="field">
          <option value="inbox" ${(rule.notifyChannel || 'inbox') === 'inbox' ? 'selected' : ''}>inbox · 站内通知</option>
          <option value="feishu" ${rule.notifyChannel === 'feishu' ? 'selected' : ''}>feishu · 飞书（模拟）</option>
          <option value="email" ${rule.notifyChannel === 'email' ? 'selected' : ''}>email · 邮件（模拟）</option>
        </select></div>
        <div class="field"><label>静默时段</label><label class="switch" style="margin-top:6px;"><input type="checkbox" data-edit="quietEnabled" data-edit-scope="field" ${rule.quietHours?.enabled ? 'checked' : ''}><span class="track"></span><span>${rule.quietHours?.enabled ? '启用中' : '未启用'}</span></label></div>
        <div class="field"><label>静默开始</label><input class="input input-num" type="time" data-edit="quietStart" data-edit-scope="field" value="${esc(rule.quietHours?.start || '22:00')}" ${rule.quietHours?.enabled ? '' : 'disabled'}></div>
        <div class="field"><label>静默结束</label><input class="input input-num" type="time" data-edit="quietEnd" data-edit-scope="field" value="${esc(rule.quietHours?.end || '08:00')}" ${rule.quietHours?.enabled ? '' : 'disabled'}></div>
      </div>
      ${isEdit ? `<div class="subpanel"><div class="editor-section-title">与当前版本 v${curVersion} 的差异（实时预览）</div><div id="editor-diff">${diffListHtml(E.diffRules(task ? E.getCurrentRule(task) : rule, rule))}</div></div>` : ''}
      <div class="editor-actions">
        <button type="button" class="btn btn-accent" id="editor-save-btn" data-action="${isEdit ? 'save-edit' : 'save-new'}" ${isEdit ? `data-task-id="${esc(taskId)}"` : ''} ${v.valid ? '' : 'disabled aria-disabled="true"'}>${esc(saveLabel)}</button>
        <button type="button" class="btn" data-action="sandbox-editor">▶ 试运行 / 历史回放（沙箱）</button>
        <button type="button" class="btn" data-action="${isEdit ? 'cancel-edit' : 'clear-nl'}" ${isEdit ? `data-task-id="${esc(taskId)}"` : ''}>${isEdit ? '取消编辑' : '清空草稿'}</button>
        <span class="small muted">${state.cursor >= 0 ? '保存后按 PIT 调度时点检查：只有当前时点属于该规则调度时点才评估；非调度时点会提示下一次评估时间，不写入未来触发。' : '当前为开盘前；保存后将在下一次调度时评估。'}</span>
      </div>
    </div>
    ${sandboxHtml('editor')}
    <details class="subpanel"><summary>查看规则 JSON（同一份 JSON 驱动引擎 / diff / 测试）</summary><pre class="rule-json" id="editor-json">${esc(JSON.stringify(rule, null, 2))}</pre></details>
    <details class="subpanel"><summary>条件类型与公式速查</summary><div class="small" style="margin-top:6px;">${renderSchemaCheatSheet()}</div></details>
  </section>`;
}

/* =========================================================================
 * 页面：新建监控
 * ========================================================================= */
function ensureNewEditor() {
  if (!ui.editor || ui.editor.mode !== 'new') {
    ui.editor = { mode: 'new', hasDraft: false, rule: null, parsed: null };
  }
}

function parseResultHtml() {
  const r = ui.parseResult;
  if (!r) return '';
  if (r.kind === 'refusal') {
    return `<div class="parse-block" id="parse-result-panel">
      <div class="refusal-box" role="alert">
        <h3>已明确拒答，不生成策略或交易指令</h3>
        <p>${esc(r.message)}</p>
        <div class="small muted">命中片段：<code>${esc(r.matched)}</code> · 类型：<code>${esc(r.code)}</code></div>
        <p style="margin-top:6px;">${esc(r.record)} 可在 <button type="button" class="btn btn-small btn-ghost" data-action="go-compliance">运行日志 → 合规事件</button> 查看。</p>
      </div>
    </div>`;
  }
  if (r.kind !== 'draft') return '';
  const confPct = Math.round(r.confidence * 100);
  return `<div class="parse-block" id="parse-result-panel">
    <div class="conf-row">
      <span class="chip ${r.needsClarification ? 'chip-amber' : 'chip-green'}">${r.needsClarification ? '需澄清/补充' : '可保存为 v1'}</span>
      <span class="small muted">解析置信度</span>
      <div class="conf-meter" role="img" aria-label="解析置信度 ${confPct}%"><i style="width:${confPct}%"></i></div>
      <span class="mono small">${confPct}%</span>
      <button type="button" class="btn btn-small" data-action="apply-draft-edit">在右侧编辑</button>
    </div>
    <div class="parse-block" style="border-top:0; margin-top:0; padding-top:0;">
      <h3><span class="num">01</span> 我理解了什么</h3>
      <ul class="understood-list">${r.understood.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
    </div>
    <div class="parse-block">
      <h3><span class="num">02</span> 依据（输入片段 → 字段）</h3>
      <div class="basis-list">${r.basis.map((b) => `<div class="basis-item"><span class="basis-field">${esc(b.field)}</span><div class="basis-text">${esc(b.reason)}<span class="raw">「${esc(b.clause)}」</span></div></div>`).join('')}</div>
    </div>
    <div class="parse-block">
      <h3><span class="num">03</span> 假设与不确定点</h3>
      <ul class="assume-list">${r.assumptions.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
      ${r.uncertainties.length ? `<div class="clarify-box"><strong>不能确定的地方：</strong><ul class="uncertain-list">${r.uncertainties.map((u) => `<li>${esc(u.message)}</li>`).join('')}</ul></div>` : ''}
      ${r.clarifications.length ? `<div class="clarify-box"><strong>需要您澄清 / 补充：</strong><ul class="uncertain-list">${r.clarifications.map((c) => `<li>${esc(c.question)}</li>`).join('')}</ul><div class="small muted">低置信或歧义时不会硬猜；请在右侧把草稿补齐或改写描述后重新解析。</div></div>` : ''}
      ${r.draftValidation && !r.draftValidation.valid ? `<div class="clarify-box"><strong>草稿校验提示：</strong><ul class="uncertain-list">${r.draftValidation.errors.map((e) => `<li>${esc(e.message)}</li>`).join('')}</ul></div>` : ''}
    </div>
    <details class="subpanel"><summary>查看解析草稿 JSON</summary><pre class="rule-json">${esc(JSON.stringify(r.rule, null, 2))}</pre></details>
  </div>`;
}

function renderNewPage() {
  ensureNewEditor();
  const examplesHtml = E.NL_EXAMPLES.map((ex, i) => `<button type="button" class="example-chip" data-action="example" data-example="${i}" title="${esc(ex)}">${esc(ex)}</button>`).join('');
  return `
    <div class="page-head">
      <div><div class="page-kicker">新建监控 · NATURAL LANGUAGE → RULE</div><h1 class="page-title">把关注点变成可检查、可版本化的监控规则</h1><p class="page-desc">中文输入 → 确定性解析为结构化草稿 → 展示理解/依据/假设/不能确定的地方 → 逐条件编辑校验 → 保存为 v1。不是线上 LLM，不冒充自由理解；低置信给澄清而不是硬猜。</p></div>
      <div class="badge-row"><span class="chip chip-copper no-dot">规则化解析器 · 可解释</span><span class="chip chip-blue no-dot">同一份 JSON 驱动引擎</span><button type="button" class="btn btn-small" data-nav="#/templates">从 ${E.TEMPLATES.length} 条模板库带入 →</button></div>
    </div>
    <div class="wizard-grid">
      <div class="stack">
        <section class="panel">
          <div class="panel-head"><div><div class="panel-title">① 用自然语言描述你想监控什么</div><div class="card-sub">自由输入，或点击下方 12 个一键示例</div></div><span class="tag">中文 · 确定性规则</span></div>
          <div class="panel-body">
            <label for="nl-input" class="field-label">监控描述（标的 + 指标/事件 + 阈值/时间窗 + 组合 + 冷却/静默）</label>
            <textarea id="nl-input" class="textarea" placeholder="例如：常山北明 1 分钟内跌幅超过 2%，触发后冷却 30 分钟" aria-describedby="nl-help">${esc(ui.nlInput)}</textarea>
            <div class="form-actions">
              <button type="button" class="btn btn-accent" data-action="parse-nl">解析为规则草稿</button>
              <button type="button" class="btn" data-action="clear-nl">清空</button>
              <span class="small muted" id="nl-help">支持：价格/涨跌幅/涨跌停/炸板/短时急跌/换手/量比/成交额/KDJ/MACD/均线/突破/事件/日历/热榜/AND·OR 组合/冷却/静默时段</span>
            </div>
            <div class="example-chips" aria-label="一键示例">${examplesHtml}</div>
            <div class="compliance-note"><strong>合规边界：</strong>只做监控提醒与事实解释，不推荐个股、不预测涨跌、不保证收益、不执行交易。输入「推荐买什么 / 帮我满仓 / 帮我下单 / 保证收益 / 预测明天涨跌」等会明确拒答并记录合规事件，不生成交易或荐股规则。</div>
            ${parseResultHtml()}
          </div>
        </section>
      </div>
      <div class="stack" id="editor-column">${renderEditorHtml('new', null)}</div>
    </div>`;
}

/* =========================================================================
 * 页面：编辑规则
 * ========================================================================= */
function ensureEditEditor(taskId) {
  const task = taskById(taskId);
  if (!task) return null;
  if (!ui.editor || ui.editor.mode !== 'edit' || ui.editor.taskId !== taskId) {
    ui.editor = { mode: 'edit', taskId, hasDraft: true, rule: E.deepClone(E.getCurrentRule(task)), parsed: null };
    E.refreshRuleLabels(ui.editor.rule);
  }
  return task;
}
function renderEditPage(taskId) {
  const task = ensureEditEditor(taskId);
  if (!task) return `<div class="empty">任务不存在。</div>`;
  return `
    <div class="page-head">
      <div><div class="page-kicker">编辑规则 · VERSIONING</div><h1 class="page-title">${esc(task.name)}</h1><p class="page-desc">当前版本 v${E.getCurrentVersion(task)}。编辑并保存会生成 v${E.getCurrentVersion(task) + 1}：字段级 diff 可预览；旧版本运行/触发/恢复记录保留；新版本冷却与去重按版本号独立计算，旧冷却不再约束新版本。</p></div>
      <div class="badge-row">${statusChip(E.getTaskStatus(task, nowTs()))}<span class="chip chip-blue no-dot">当前 v${E.getCurrentVersion(task)}</span></div>
    </div>
    ${renderEditorHtml('edit', taskId)}`;
}

/* =========================================================================
 * 页面：任务列表
 * ========================================================================= */
function renderTasksPage() {
  const now = nowTs();
  const cards = state.tasks.map((task) => {
    const rule = E.getCurrentRule(task);
    const status = E.getTaskStatus(task, now);
    const cd = cooldownText(task, now);
    const deg = task.lastDegraded;
    const pendingBanner = status === 'pending' ? `<div class="degrade-banner" style="background:var(--gold-soft);border-color:rgba(158,118,56,.4);color:#5E461D;"><strong>待确认（pending）${task.pendingCount || 0}/${rule.forCount || 1}：</strong>连续满足 ${rule.forCount || 1} 次才触发；任一次未满足计数清零。</div>` : '';
    const expired = E.isRuleExpired(rule, now);
    return `<article class="task-card">
      <div class="task-card-top">
        <div class="badge-row">${taskStatusChips(task, now, status)}<span class="chip chip-gray no-dot">v${E.getCurrentVersion(task)}</span>${task.preset ? '<span class="tag">预置</span>' : '<span class="tag">自建</span>'}${(task.tags || []).slice(0, 3).map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</div>
        <span class="mono small muted">触发 ${taskTriggerCount(task)} 次</span>
      </div>
      <div class="task-card-title"><a href="#/task/${encodeURIComponent(task.id)}" data-nav="#/task/${encodeURIComponent(task.id)}">${esc(task.name)}</a></div>
      <div class="task-card-desc">${esc(task.description || '')}</div>
      <div class="cond-line"><strong>条件：</strong>${esc(ruleBrief(rule))}</div>
      ${pendingBanner}
      ${expired ? `<div class="degrade-banner" style="margin-bottom:0;"><strong>已过期：</strong>expiresAt ${esc(rule.expiresAt)} 已到期，不再触发。</div>` : ''}
      ${cd ? `<div class="small" style="color:var(--gold)">⏳ ${esc(cd)}</div>` : ''}
      ${deg ? `<div class="degrade-banner" style="margin-bottom:0;"><strong>${esc(E.DEGRADED_LABELS[deg.type] || deg.type)}：</strong>${esc(deg.detail)}<div class="suggestion-row">${(deg.suggestions || []).map((s) => `<span class="tag">${esc(s)}</span>`).join('')}</div></div>` : ''}
      <div class="kv-grid">
        <div class="kv"><dt>调度</dt><dd>${esc(E.scheduleLabel(rule))}</dd></div>
        <div class="kv"><dt>冷却 / 恢复 / 防抖</dt><dd>冷却 ${esc(rule.cooldownMinutes)} 分钟 · 连续 ${esc(rule.recoveryK)} 次解除恢复 · forCount ${esc(rule.forCount ?? 1)}</dd></div>
        <div class="kv"><dt>每日配额（剩余）</dt><dd>${esc(quotaText(task, now))}</dd></div>
        <div class="kv"><dt>过期时间</dt><dd>${esc(expiryText(rule, now))}</dd></div>
        <div class="kv"><dt>重复策略 / 时段</dt><dd>${esc(repeatLabel(rule.repeatPolicy))} · ${esc(sessionLabel(rule.sessionOnly))}</dd></div>
        <div class="kv"><dt>通知渠道</dt><dd>${esc(E.CHANNEL_LABELS[rule.notifyChannel || 'inbox'] || rule.notifyChannel)}</dd></div>
        <div class="kv"><dt>最近运行</dt><dd>${task.lastRun ? `${esc(task.lastRun.timeLabel)} · ${resultLabel(task.lastRun.result)}` : '尚未运行'}</dd></div>
        <div class="kv"><dt>下次调度</dt><dd>${esc(nextRunLabel(task))}</dd></div>
        <div class="kv"><dt>静默时段</dt><dd>${rule.quietHours?.enabled ? esc(`${rule.quietHours.start}–${rule.quietHours.end}`) : '未启用'}</dd></div>
        <div class="kv"><dt>数据源</dt><dd>${esc(rule.dataSource === 'fuyao' ? '扶摇（无 Key 回退种子）' : '公开接口种子')}</dd></div>
      </div>
      <div class="task-card-actions">
        <button type="button" class="btn btn-small btn-primary" data-nav="#/task/${encodeURIComponent(task.id)}">查看详情与解释</button>
        <button type="button" class="btn btn-small" data-action="run-now" data-task-id="${esc(task.id)}">立即检查</button>
        <button type="button" class="btn btn-small" data-action="sandbox-task" data-task-id="${esc(task.id)}">▶ 试运行</button>
        <button type="button" class="btn btn-small" data-action="edit-task" data-task-id="${esc(task.id)}">编辑规则（新版本）</button>
        ${task.paused ? `<button type="button" class="btn btn-small" data-action="resume-task" data-task-id="${esc(task.id)}">恢复调度</button>` : `<button type="button" class="btn btn-small" data-action="pause-task" data-task-id="${esc(task.id)}">暂停</button>`}
        <button type="button" class="btn btn-small btn-ghost" data-action="rearm-task" data-task-id="${esc(task.id)}">重新武装</button>
      </div>
    </article>`;
  }).join('');
  return `
    <div class="page-head">
      <div><div class="page-kicker">监控任务 · ${state.tasks.length} 个</div><h1 class="page-title">统一任务模型下的监控任务</h1><p class="page-desc">每个任务由同一份 JSON 规则驱动：条件（价格 / 短时急跌 / 换手量能 / 技术指标 / 事件 / 日历 / 热度 / AND·OR 组合）、冷却、去重窗口、恢复确认与静默时段。点进任意任务可查看版本 diff、逐条件解释与真实数据图表。</p></div>
      <div class="badge-row"><button type="button" class="btn btn-accent" data-nav="#/new">＋ 新建监控</button><button type="button" class="btn btn-small" data-nav="#/logs">运行日志</button></div>
    </div>
    <div class="task-cards">${cards}</div>`;
}

/* =========================================================================
 * 页面：任务详情
 * ========================================================================= */
function renderTriggerCard(t, compact = false) {
  const syn = t.synthetic ? '<span class="tag tag-synth">合成演示</span>' : '';
  const quiet = t.quietDeferred ? '<span class="tag tag-sim">静默时段：仅记录不推送</span>' : '';
  const chan = `<span class="tag">${esc(E.CHANNEL_LABELS[t.channel || 'inbox'] || t.channel || '站内通知')}${t.quietDeferred ? ' · 已入静默队列' : ''}</span>`;
  return `<div class="trigger-card ${t.synthetic ? 'synthetic' : ''} ${t.quietDeferred ? 'quiet' : ''}">
    <div class="trigger-top">
      ${resultChip('triggered')}
      <span class="mono small muted">${esc(t.timeLabel)} · ${esc(t.id)}</span>
      <a href="#/task/${encodeURIComponent(t.taskId)}" data-nav="#/task/${encodeURIComponent(t.taskId)}"><strong>${esc(t.taskName)}</strong></a>
      <span class="chip chip-gray no-dot">v${t.ruleVersion}</span>
      ${syn}${quiet}${chan}
      <span class="tag">${esc(t.type)}</span>
    </div>
    <div class="event-desc" style="margin-top:5px;">${esc(t.summary)}</div>
    <div><code class="fp">${esc(t.fingerprint)}</code>${t.fingerprintHash ? ` <span class="mono small muted">${esc(t.fingerprintHash)}</span>` : ''}</div>
    <div class="small muted" style="margin-top:3px;">as-of ${esc(t.asOf)} · 来源 ${esc(t.sourceKind)} · 位置 ${esc(t.location)}${t.pendingConfirmations > 1 ? ` · forCount=${t.pendingConfirmations}` : ''}</div>
    ${compact ? '' : `<details class="subpanel"><summary>查看逐条件 actual vs expected 与数据来源</summary>${leavesTable(t.details)}</details>`}
  </div>`;
}

function renderRunItem(run, showTask = true) {
  return `<details class="run-item">
    <summary>
      <span class="run-time">${esc(run.timeLabel)}</span>
      ${resultChip(run.result)}
      ${showTask ? `<span class="run-task">${esc(run.taskName)} <span class="muted">v${run.ruleVersion}</span></span>` : ''}
      ${run.trigger && run.trigger !== 'schedule' ? `<span class="tag">${esc(triggerKindLabel(run.trigger))}</span>` : ''}
      ${run.inhibited ? '<span class="tag tag-sim">inhibited 已抑制</span>' : ''}
      ${run.result === 'pending' ? `<span class="tag">待确认 ${run.pendingCount || 0}/${run.pendingTotal || 1}</span>` : ''}
      ${run.synthetic ? '<span class="tag tag-synth">合成演示</span>' : ''}
      ${run.degradedType ? `<span class="tag tag-synth">${esc(E.DEGRADED_LABELS[run.degradedType] || run.degradedType)}</span>` : ''}
      <span class="muted small">as-of ${esc(run.asOf)}</span>
      ${run.fingerprint ? `<code class="fp">${esc(run.fingerprint)}</code>` : ''}
    </summary>
    <div class="run-item-body">
      <p class="run-exp">${esc(run.explanation)}</p>
      <div class="small muted">槽位：${esc(run.slotLabel)} · 来源：${esc(run.sourceKind)}${run.sourceLabel ? `（${esc(run.sourceLabel)}）` : ''} · 规则 v${run.ruleVersion}${run.recoveryId ? ` · 恢复事件 ${esc(run.recoveryId)}` : ''}${run.triggerId ? ` · 触发 ${esc(run.triggerId)}` : ''}${run.notificationId ? ` · 通知 ${esc(run.notificationId)}` : ''}</div>
      ${leavesTable(run.leaves)}
    </div>
  </details>`;
}

function renderTaskPage(taskId) {
  const task = taskById(taskId);
  if (!task) return `<div class="empty">任务不存在，可能已被重置。请返回 <button type="button" class="btn btn-small" data-nav="#/tasks">监控任务</button></div>`;
  const rule = E.getCurrentRule(task);
  const version = E.getCurrentVersion(task);
  const status = E.getTaskStatus(task, nowTs());
  const now = nowTs();
  const cd = cooldownText(task, now);
  const deg = task.lastDegraded;
  const taskRuns = state.runs.filter((r) => r.taskId === task.id).reverse();
  const taskTriggers = state.triggers.filter((t) => t.taskId === task.id).reverse();
  const taskRecoveries = state.recoveries.filter((r) => r.taskId === task.id).reverse();
  const statusMeta = E.STATUS_META[status] || E.STATUS_META.monitoring;
  const healthCheck = E.checkRuleHealth(rule, seed);
  const transitions = (state.transitions || []).filter((x) => x.taskId === task.id).slice().reverse();
  const pendingBanner = status === 'pending' ? `<div class="degrade-banner" role="status" style="background:var(--gold-soft);border-color:rgba(158,118,56,.4);color:#5E461D;"><strong>⏳ 待确认（pending）${task.pendingCount || 0}/${rule.forCount || 1}：</strong>条件已满足但需连续 ${rule.forCount || 1} 次调度评估确认才触发（防止单次瞬时命中）；任一次未满足计数清零。下一次满足将通过 pending→firing 转正式触发并进入通知中心。</div>` : '';
  const inhibitedBanner = task.inhibited ? `<div class="degrade-banner" role="status"><strong>已抑制（inhibited）：</strong>被抑制原因：${esc(task.inhibitionReason || '数据源降级')}。依赖该数据源的价格/指标提醒被显式抑制、不触发；仅保留数据健康提醒（见通知中心）。</div>` : '';
  const expiredBanner = E.isRuleExpired(rule, now) ? `<div class="degrade-banner"><strong>已过期：</strong>expiresAt ${esc(rule.expiresAt)} 已到期，规则不再触发；可编辑延长有效期生成新版本。</div>` : '';

  const leaves = E.flattenConditions(rule.conditions);
  const condCards = leaves.map((c, i) => `<div class="cond-card" style="margin-bottom:8px;">
    <div class="cond-head"><div><span class="cond-idx">条件 ${i + 1}</span><span class="cond-title">${esc(c.label || E.describeCondition(c))}</span></div><span class="tag">${esc(c.timeframe)}</span></div>
    <div class="leaf-detail">标的：${esc(E.targetLabel(c.target))}${c.operator && c.operator !== '==' ? ` · 比较符 ${esc(c.operator)} · 阈值 ${esc(c.threshold)}` : ''}${c.params && Object.keys(c.params).length ? ` · 参数 ${esc(JSON.stringify(c.params))}` : ''}</div>
    <div class="leaf-detail">${esc(E.CONDITION_TYPES[c.type]?.formula || '')}</div>
  </div>`).join('');

  const versionsHtml = [...task.versions].reverse().map((v) => {
    const vTriggers = state.triggers.filter((t) => t.taskId === task.id && t.ruleVersion === v.version).length;
    const vRuns = state.runs.filter((r) => r.taskId === task.id && r.ruleVersion === v.version).length;
    const cur = v.version === version;
    return `<div class="version-item">
      <div class="version-head"><span class="version-num">v${v.version}</span>${cur ? '<span class="chip chip-blue no-dot">当前版本</span>' : '<span class="chip chip-gray no-dot">历史</span>'}<span class="tag">运行 ${vRuns} 次</span><span class="tag">触发 ${vTriggers} 次</span><span class="version-time">${esc(v.createdAtLabel)}</span></div>
      <div class="version-note">${esc(v.note || '')}${v.version === 1 && task.preset ? ' · 预置初始版本' : ''}</div>
      ${v.version > 1 ? `<div class="version-diffs">${diffListHtml(v.diffFromPrev)}</div>` : ''}
      <details class="version-json"><summary class="small" style="color:var(--blue);cursor:pointer;">查看 v${v.version} 规则快照 JSON</summary><pre class="rule-json">${esc(JSON.stringify(v.rule, null, 2))}</pre></details>
    </div>`;
  }).join('');

  const timelineAll = [
    ...taskTriggers.map((t) => ({ ts: t.ts, html: `<div class="tl-item"><span class="tl-time">${esc(t.timeLabel.slice(5))}</span><div class="tl-body"><strong style="color:var(--red)">触发 ${esc(t.id)}</strong> · v${t.ruleVersion}${t.synthetic ? ' · 合成演示' : ''}<br><code class="fp">${esc(t.fingerprint)}</code></div></div>` })),
    ...taskRecoveries.map((r) => ({ ts: r.ts, html: `<div class="tl-item"><span class="tl-time">${esc(r.timeLabel.slice(5))}</span><div class="tl-body"><strong style="color:var(--green)">恢复 ${esc(r.id)}</strong> · v${r.ruleVersion}<br>${esc(r.note || '')}</div></div>` })),
  ].sort((a, b) => b.ts - a.ts);
  const historyHtml = timelineAll.length ? `<div class="timeline">${timelineAll.map((x) => x.html).join('')}</div>` : '<div class="empty">该任务还没有触发或恢复记录。</div>';

  return `
    <div class="page-head">
      <div>
        <div class="page-kicker">任务详情 · ${esc(task.id)} · ${task.preset ? '预置任务' : '自建任务'}</div>
        <h1 class="page-title">${esc(task.name)}</h1>
        <p class="page-desc">${esc(task.description || '')}</p>
        <div class="badge-row" style="margin-top:8px;">${statusChip(status)}<span class="chip chip-blue no-dot">规则 v${version}</span>${(task.tags || []).map((t) => `<span class="tag">${esc(t)}</span>`).join('')}<span class="tag">${esc(ruleBrief(rule))}</span></div>
      </div>
      <div class="badge-row">
        <button type="button" class="btn btn-primary btn-small" data-action="run-now" data-task-id="${esc(task.id)}">立即检查（当前时点）</button>
        <button type="button" class="btn btn-small" data-action="sandbox-task" data-task-id="${esc(task.id)}">▶ 试运行 / 历史回放</button>
        <button type="button" class="btn btn-small" data-action="edit-task" data-task-id="${esc(task.id)}">编辑规则（生成新版本）</button>
        ${task.paused ? `<button type="button" class="btn btn-small" data-action="resume-task" data-task-id="${esc(task.id)}">恢复调度</button>` : `<button type="button" class="btn btn-small" data-action="pause-task" data-task-id="${esc(task.id)}">暂停</button>`}
        <button type="button" class="btn btn-small" data-action="rearm-task" data-task-id="${esc(task.id)}">重新武装</button>
        <button type="button" class="btn btn-small btn-ghost" data-nav="#/tasks">← 任务列表</button>
      </div>
    </div>
    ${deg ? `<div class="degrade-banner" role="status"><strong>${esc(E.DEGRADED_LABELS[deg.type] || deg.type)}：</strong>${esc(deg.detail)} <span class="muted">（最近一次评估 ${esc(deg.timeLabel || '')}）</span><div class="suggestion-row">${(deg.suggestions || []).map((s) => `<span class="tag">${esc(s)}</span>`).join('')}<button type="button" class="btn btn-small" data-action="fault-retry">重试探测</button><button type="button" class="btn btn-small" data-nav="#/health">数据健康 / 故障注入 →</button></div></div>` : ''}
    ${inhibitedBanner}
    ${pendingBanner}
    ${expiredBanner}
    ${cd ? `<div class="degrade-banner" style="background:var(--gold-soft);border-color:rgba(158,118,56,.4);color:#5E461D;"><strong>⏳ 冷却中：</strong>${esc(cd)}。冷却期内条件仍满足也不重复提醒；到期后再次满足可再次触发（同一规则版本 + 同一事件指纹在去重窗口内仍只触发一次）。</div>` : ''}
    ${sandboxHtml('task', task.id)}
    <div class="detail-grid">
      <div class="stack">
        <section class="card">
          <div class="card-head"><div><div class="card-title">当前规则（v${version}）与逐条件说明</div><div class="card-sub">${esc(E.scheduleLabel(rule))} · 逻辑 ${esc(rule.logic)}</div></div><span class="tag">${esc(statusMeta.label)}：${esc(statusMeta.desc)}</span></div>
          <div class="card-body">
            ${condCards || '<div class="empty">无有效条件</div>'}
            <details class="subpanel"><summary>查看当前规则 JSON（驱动引擎 / 校验 / diff / 测试）</summary><pre class="rule-json">${esc(JSON.stringify({ ...rule, version }, null, 2))}</pre></details>
          </div>
        </section>
        <section class="card">
          <div class="card-head"><div><div class="card-title">规则体检</div><div class="card-sub">冷却 / 阈值宽窄 / 数据依赖 / 历史窗口 / 静默覆盖 / 条件重复</div></div><span class="chip chip-${healthCheck.grade === 'A' ? 'green' : healthCheck.grade === 'B' ? 'amber' : 'red'} no-dot">${esc(healthCheck.grade)} · ${esc(healthCheck.gradeLabel)} · ${healthCheck.score} 分</span></div>
          <div class="card-body">${ruleHealthHtml(healthCheck)}</div>
        </section>
        <section class="card">
          <div class="card-head"><div><div class="card-title">最近一次运行的逐条件解释</div><div class="card-sub">${task.lastRun ? `${esc(task.lastRun.timeLabel)} · ${esc(task.lastRun.slotLabel)} · ${resultLabel(task.lastRun.result)}` : '尚未运行'}</div></div>${task.lastRun ? resultChip(task.lastRun.result) : ''}</div>
          <div class="card-body">
            ${task.lastRun ? `<p class="run-exp" style="font-size:13px;">${esc(task.lastRun.explanation)}</p>
              <div class="small muted" style="margin-bottom:6px;">as-of ${esc(task.lastRun.asOf)} · 来源 ${esc(task.lastRun.sourceKind)} · 规则 v${task.lastRun.ruleVersion}${task.lastRun.fingerprint ? ` · 指纹 <code>${esc(task.lastRun.fingerprint)}</code>` : ''}</div>
              ${leavesTable(task.lastRun.leaves)}` : '<div class="empty">点击「立即检查」或在顶部推进回放时点后查看逐条件解释。</div>'}
          </div>
        </section>
        <section class="card">
          <div class="card-head"><div><div class="card-title">运行记录（保留旧版本）</div><div class="card-sub">共 ${taskRuns.length} 条 · 展示最近 ${Math.min(10, taskRuns.length)} 条</div></div><button type="button" class="btn btn-small" data-action="view-task-logs" data-task-id="${esc(task.id)}">查看全部运行日志 →</button></div>
          <div class="card-body">
            ${taskRuns.length ? taskRuns.slice(0, 10).map((r) => renderRunItem(r, false)).join('') : '<div class="empty">暂无运行记录。</div>'}
          </div>
        </section>
        <section class="card">
          <div class="card-head"><div><div class="card-title">触发与恢复记录（含所有历史版本）</div><div class="card-sub">触发 ${taskTriggers.length} 次 · 恢复 ${taskRecoveries.length} 次</div></div></div>
          <div class="card-body">${historyHtml}</div>
        </section>
        <section class="card">
          <div class="card-head"><div><div class="card-title">状态迁移时间线</div><div class="card-sub">monitoring → pending → triggered → cooldown → recovered / inhibited / expired / paused（时间 · 版本 · as-of · 原因）</div></div></div>
          <div class="card-body">${transitions.length ? `<div class="timeline">${transitions.slice(0, 30).map((tr) => `<div class="tl-item"><span class="tl-time">${esc((tr.timeLabel || '').slice(5))}</span><div class="tl-body"><strong>${esc(tr.from)} → ${esc(tr.to)}</strong> <span class="tag">v${tr.version ?? '—'}</span> <span class="muted small">as-of ${esc(tr.asOf || '—')}</span><br><span class="small">${esc((tr.reason || '').slice(0, 160))}</span></div></div>`).join('')}</div>` : '<div class="empty">尚无状态迁移记录（推进回放或注入故障后生成）。</div>'}</div>
        </section>
      </div>
      <div class="stack">
        <section class="card">
          <div class="card-head"><div><div class="card-title">数据与图表（真实种子）</div><div class="card-sub">${esc(ruleBrief(rule))}</div></div></div>
          <div class="card-body">${renderTaskChart(task)}</div>
        </section>
        <section class="card">
          <div class="card-head"><div><div class="card-title">版本历史与 Diff</div><div class="card-sub">${task.versions.length} 个版本 · 旧版本运行/触发/恢复记录保留</div></div></div>
          <div class="card-body">${versionsHtml}</div>
        </section>
        <section class="card">
          <div class="card-head"><div><div class="card-title">调度与策略参数</div></div></div>
          <div class="card-body">
            <div class="kv-grid">
              <div class="kv"><dt>调度规则</dt><dd>${esc(E.scheduleLabel(rule))}</dd></div>
              <div class="kv"><dt>最近运行</dt><dd>${task.lastRun ? `${esc(task.lastRun.timeLabel)}（${resultLabel(task.lastRun.result)}）` : '尚未运行'}</dd></div>
              <div class="kv"><dt>下次调度</dt><dd>${esc(nextRunLabel(task))}</dd></div>
              <div class="kv"><dt>冷却</dt><dd>${esc(rule.cooldownMinutes)} 分钟${cd ? `（${esc(cd)}）` : ''}</dd></div>
              <div class="kv"><dt>防抖确认</dt><dd>forCount=${esc(rule.forCount ?? 1)}${(rule.forCount ?? 1) > 1 ? `（待确认 ${task.pendingCount || 0}/${rule.forCount}）` : '（单次命中即触发）'}</dd></div>
              <div class="kv"><dt>每日触发配额</dt><dd>${esc(quotaText(task, now))} · max=${esc(rule.maxTriggersPerDay ?? 0)}</dd></div>
              <div class="kv"><dt>过期时间</dt><dd>${esc(expiryText(rule, now))}</dd></div>
              <div class="kv"><dt>重复策略</dt><dd>${esc(repeatLabel(rule.repeatPolicy))}（${esc(rule.repeatPolicy || 'every')}）</dd></div>
              <div class="kv"><dt>时段控制</dt><dd>${esc(sessionLabel(rule.sessionOnly))}（${esc(rule.sessionOnly || 'any')}）</dd></div>
              <div class="kv"><dt>通知渠道</dt><dd>${esc(E.CHANNEL_LABELS[rule.notifyChannel || 'inbox'] || rule.notifyChannel)}（模拟渠道，非真实发送）</dd></div>
              <div class="kv"><dt>去重窗口</dt><dd>${esc(rule.dedupeWindowMinutes)} 分钟；指纹含版本号</dd></div>
              <div class="kv"><dt>恢复确认</dt><dd>连续 ${esc(rule.recoveryK)} 次调度解除后恢复（当前计数 ${task.clearStreak || 0}）</dd></div>
              <div class="kv"><dt>静默时段</dt><dd>${rule.quietHours?.enabled ? `${esc(rule.quietHours.start)}–${esc(rule.quietHours.end)}（触发仅记录不推送）` : '未启用'}</dd></div>
              <div class="kv"><dt>数据源</dt><dd>${esc(rule.dataSource === 'fuyao' ? '扶摇（未配置 Key 自动回退种子）' : '公开接口种子（seed）')}</dd></div>
            </div>
            ${task.stateFlag === 'recovered' ? `<div class="small" style="margin-top:8px;color:var(--green)">已恢复于 ${esc(E.fmtTime(task.recoveredAt))}；对应触发 ${esc(task.lastTriggerId || '—')}（历史保留）。</div>` : ''}
          </div>
        </section>
      </div>
    </div>`;
}

/* =========================================================================
 * 页面：运行日志
 * ========================================================================= */
function renderLogsPage() {
  const f = ui.logs.filter;
  const taskFilter = ui.logs.taskId;
  const matchTask = (x) => taskFilter === 'all' || x.taskId === taskFilter;
  const triggers = state.triggers.filter(matchTask).reverse();
  const recoveries = state.recoveries.filter(matchTask).reverse();
  const runs = state.runs.filter(matchTask).reverse();
  const transitions = (state.transitions || []).filter(matchTask).slice().reverse();
  const comp = [...(state.complianceEvents || [])].reverse();
  const events = [...(state.events || [])].reverse();
  const tabs = [['all', '全部'], ['triggers', `触发 ${triggers.length}`], ['recoveries', `恢复 ${recoveries.length}`], ['timeline', `状态时间线 ${transitions.length}`], ['runs', `运行记录 ${runs.length}`], ['compliance', `合规事件 ${comp.length}`]];
  const taskOpts = `<option value="all" ${taskFilter === 'all' ? 'selected' : ''}>全部任务</option>${state.tasks.map((t) => `<option value="${esc(t.id)}" ${taskFilter === t.id ? 'selected' : ''}>${esc(t.id)} · ${esc(t.name)}</option>`).join('')}`;

  let body = '';
  const triggerHtml = (list) => list.length ? list.map((t) => renderTriggerCard(t)).join('') : '<div class="empty">没有触发记录。推进回放时点后查看。</div>';
  const recoveryHtml = (list) => list.length ? `<div class="timeline">${list.map((r) => `<div class="tl-item"><span class="tl-time">${esc(r.timeLabel)}</span><div class="tl-body"><strong style="color:var(--green)">${esc(r.id)} · 恢复</strong> · <a href="#/task/${encodeURIComponent(r.taskId)}" data-nav="#/task/${encodeURIComponent(r.taskId)}">${esc(r.taskName)}</a> · v${r.ruleVersion}<br>${esc(r.note || '条件解除并连续 K 次调度确认，自动恢复')}（对应触发 ${esc(r.triggerId || '—')}）</div></div>`).join('')}</div>` : '<div class="empty">没有恢复记录。</div>';
  const complianceHtml = (list) => list.length ? list.map((c) => `<div class="compliance-item"><div><strong>${esc(c.id)} · 拒答</strong> <span class="tag">${esc(c.code)}</span> <span class="muted small">${esc(c.timeLabel)}</span></div><div>原始输入：<code>${esc(c.input)}</code> · 命中：<code>${esc(c.matched)}</code></div><div>${esc(c.message)}</div><div class="small muted">${esc(c.note || '')}</div></div>`).join('') : '<div class="empty">暂无合规拒答事件。可在「新建监控」页输入“推荐买什么/帮我满仓/保证收益/预测明天涨跌”等验证：会拒答并记录在此。</div>';
  const transitionHtml = (list) => list.length ? `<div class="timeline">${list.slice(0, 60).map((tr) => `<div class="tl-item"><span class="tl-time">${esc((tr.timeLabel || '').slice(5))}</span><div class="tl-body"><strong>${esc(tr.taskName || tr.taskId)}</strong> · ${esc(tr.from)} → ${esc(tr.to)} <span class="tag">v${tr.version ?? '—'}</span> <span class="muted small">as-of ${esc(tr.asOf || '—')} · ${esc(tr.id)}</span><br><span class="small">${esc((tr.reason || '').slice(0, 200))}</span></div></div>`).join('')}</div>` : '<div class="empty">暂无状态迁移记录。</div>';
  const eventHtml = (list) => list.length ? `<div class="timeline">${list.slice(0, 20).map((e) => `<div class="tl-item"><span class="tl-time">${esc(e.timeLabel || '—')}</span><div class="tl-body"><strong>${esc(e.type === 'version_updated' ? '版本更新' : e.type === 'task_created' ? '新建任务' : e.type === 'manual_rearm' ? '手动重新武装' : e.type === 'task_paused' ? '暂停' : e.type === 'task_resumed' ? '恢复调度' : e.type)}</strong> · ${esc(e.message || '')}</div></div>`).join('')}</div>` : '<div class="empty">暂无操作/版本事件。</div>';

  if (f === 'all') {
    body = `
      <section class="card" style="margin-bottom:14px;"><div class="card-head"><div><div class="card-title">触发事件（含指纹）</div><div class="card-sub">${triggers.length} 条 · 点击展开逐条件 actual vs expected</div></div></div><div class="card-body">${triggerHtml(triggers)}</div></section>
      <section class="card" style="margin-bottom:14px;"><div class="card-head"><div><div class="card-title">恢复事件</div><div class="card-sub">${recoveries.length} 条 · 条件解除并连续 K 次调度确认后自动恢复</div></div></div><div class="card-body">${recoveryHtml(recoveries)}</div></section>
      <section class="card" style="margin-bottom:14px;"><div class="card-head"><div><div class="card-title">状态迁移时间线</div><div class="card-sub">${transitions.length} 条 · monitoring → pending → triggered → cooldown → recovered / inhibited / expired / paused</div></div><button type="button" class="btn btn-small" data-action="log-filter" data-filter="timeline">仅看时间线</button></div><div class="card-body">${transitionHtml(transitions.slice(0, 12))}</div></section>
      <section class="card" style="margin-bottom:14px;"><div class="card-head"><div><div class="card-title">最近运行记录</div><div class="card-sub">共 ${runs.length} 条 · 展示最近 ${Math.min(ui.logs.limit, runs.length)} 条</div></div>${runs.length > ui.logs.limit ? `<button type="button" class="btn btn-small" data-action="load-more">加载更多</button>` : ''}</div><div class="card-body">${runs.length ? runs.slice(0, ui.logs.limit).map((r) => renderRunItem(r)).join('') : '<div class="empty">暂无运行记录。</div>'}</div></section>
      <section class="card" style="margin-bottom:14px;"><div class="card-head"><div><div class="card-title">合规事件</div><div class="card-sub">${comp.length} 条 · 拒答并记录，不生成规则</div></div></div><div class="card-body">${complianceHtml(comp)}</div></section>
      <section class="card"><div class="card-head"><div><div class="card-title">操作与版本事件</div><div class="card-sub">版本更新、暂停/恢复、重新武装与新建任务</div></div></div><div class="card-body">${eventHtml(events)}</div></section>`;
  } else if (f === 'triggers') {
    body = `<div class="card"><div class="card-head"><div class="card-title">触发事件（${triggers.length}）</div></div><div class="card-body">${triggerHtml(triggers)}</div></div>`;
  } else if (f === 'recoveries') {
    body = `<div class="card"><div class="card-head"><div class="card-title">恢复事件（${recoveries.length}）</div></div><div class="card-body">${recoveryHtml(recoveries)}</div></div>`;
  } else if (f === 'timeline') {
    body = `<div class="card"><div class="card-head"><div><div class="card-title">状态迁移时间线（${transitions.length}）</div><div class="card-sub">每次 lifecycle 变化记录时间、规则版本、as-of 与原因；可导出完整审计 JSON</div></div><button type="button" class="btn btn-small" data-action="export-audit">导出完整审计 JSON</button></div><div class="card-body">${transitionHtml(transitions)}</div></div>`;
  } else if (f === 'compliance') {
    body = `<div class="card"><div class="card-head"><div class="card-title">合规事件（${comp.length}）</div></div><div class="card-body">${complianceHtml(comp)}</div></div>`;
  } else {
    body = `<div class="card"><div class="card-head"><div><div class="card-title">运行记录（${runs.length}）</div><div class="card-sub">每条包含 as-of、结果、逐条件解释；支持按任务过滤</div></div>${runs.length > ui.logs.limit ? `<button type="button" class="btn btn-small" data-action="load-more">加载更多（已显示 ${ui.logs.limit} 条）</button>` : ''}</div><div class="card-body">${runs.length ? runs.slice(0, ui.logs.limit).map((r) => renderRunItem(r)).join('') : '<div class="empty">没有匹配的运行记录。</div>'}</div></div>`;
  }
  return `
    <div class="page-head">
      <div><div class="page-kicker">运行日志与时间线 · AUDIT LOG</div><h1 class="page-title">每次评估都可追溯、可解释、可审计</h1><p class="page-desc">触发记录含事件指纹（来源 + 规则ID + 版本 + 对象 + 类型 + 窗口）、冷却剩余、去重与降级说明；未触发也逐条列明 actual vs expected 与数据不足原因。旧版本记录永久保留并标注版本号。</p></div>
      <div class="badge-row"><span class="chip chip-blue no-dot">运行 ${state.runs.length}</span><span class="chip chip-red no-dot">触发 ${state.triggers.length}</span><span class="chip chip-amber no-dot">合规 ${comp.length}</span><button type="button" class="btn btn-small btn-primary" data-action="export-audit">导出完整审计 JSON</button></div>
    </div>
    <div class="filter-bar">
      <div class="filter-tabs" role="group" aria-label="日志类型筛选">${tabs.map(([key, label]) => `<button type="button" data-action="log-filter" data-filter="${key}" aria-pressed="${f === key}">${esc(label)}</button>`).join('')}</div>
      <select class="select input-sm" data-log-task style="max-width:260px;" aria-label="按任务筛选"><option value="all" ${taskFilter === 'all' ? 'selected' : ''}>全部任务</option>${state.tasks.map((t) => `<option value="${esc(t.id)}" ${taskFilter === t.id ? 'selected' : ''}>${esc(t.id)} · ${esc(t.name)}</option>`).join('')}</select>
      <span class="small muted">当前回放时点：${state.cursor >= 0 ? esc(E.fmtTime(timeline[state.cursor].ts)) : '开盘前'} · 日志按最新在前</span>
    </div>
    ${body}`;
}

/* =========================================================================
 * 页面：数据健康与故障注入
 * ========================================================================= */
function renderHealthPage() {
  const health = E.getDataHealth(state, seed, timeline);
  const sourceHealth = E.getSourceHealth(state, seed, timeline);
  const now = nowTs();
  const affected = state.tasks.filter((t) => E.getTaskStatus(t, now).startsWith('degraded'));
  const checksHtml = health.checks.map((c) => {
    const bad = c.status !== 'ok';
    const tone = c.status === 'stale' ? 'amber' : c.status === 'conflict' ? 'amber' : c.status === 'api_failure' || c.status === 'partial' ? 'amber' : 'green';
    const label = ({ ok: '正常', stale: '过期', conflict: '冲突', api_failure: '接口失败', partial: '部分失败/缺失' })[c.status] || c.status;
    return `<div class="check-item ${bad ? 'bad' : ''}">
      <div><div class="check-label">${esc(c.label)}</div><span class="chip chip-${tone} check-status">${esc(label)}</span></div>
      <div><div class="check-text">${esc(c.detail)}</div>${c.suggestion ? `<div class="check-suggest">下一步建议：${esc(c.suggestion)}</div>` : ''}</div>
    </div>`;
  }).join('');
  const affHtml = affected.length ? affected.map((t) => `<div class="small" style="padding:4px 0;border-bottom:1px dashed var(--line);"><a href="#/task/${encodeURIComponent(t.id)}" data-nav="#/task/${encodeURIComponent(t.id)}">${esc(t.id)} · ${esc(t.name)}</a> ${statusChip(E.getTaskStatus(t, now))}</div>`).join('') : '<div class="small muted">当前没有任务处于降级状态。</div>';
  const f = state.faults;
  const sources = seed.meta.sources.map((s) => `<div class="source-row"><div class="source-name">${esc(s.name)}${s.rows ? ` <span class="muted small">· ${s.rows} 行</span>` : ''}</div><div class="source-url">${esc(s.url)}</div><div class="small muted">${esc(s.note)}</div></div>`).join('');
  const sourceRowsHtml = sourceHealth.rows.map((r) => `<tr>
    <td><strong>${esc(r.name)}</strong><div class="small muted">${esc(r.role)}</div></td>
    <td><span class="chip chip-${r.status === 'healthy' || r.status === 'standby' ? 'green' : r.status === 'not_configured' ? 'gray' : 'amber'} no-dot">${esc(r.statusLabel)}</span><div class="small muted mono">${esc(r.status)}</div></td>
    <td class="small">${esc(r.lastSuccess)}</td>
    <td class="small mono">${esc(r.asOf)}</td>
    <td class="small">${esc(r.coverage)}<div class="small muted">${esc(r.precheck)}</div></td>
    <td class="small">降级 ${esc(r.degradedCount)} 次 · 降级率 ${esc(r.degradedRate)}<div class="small muted">${esc(r.note)}</div></td>
  </tr>`).join('');
  const limits = seed.meta.limitations.map((x) => `<li>${esc(x)}</li>`).join('');
  const fy = new E.FuyaoAdapter().status();
  return `
    <div class="page-head">
      <div><div class="page-kicker">数据健康 · DATA HEALTH & FAULT INJECTION</div><h1 class="page-title">先看数据是否可信，再看规则是否触发</h1><p class="page-desc">数据口径严格区分真实公开快照与明确标注的合成演示项；故障注入真实作用到引擎输出（过期不触发、冲突待确认、失败保留 last-known、字段缺失不静默正常），并在顶部健康条、任务卡与运行日志三处可见。</p></div>
      <div class="badge-row"><span class="chip chip-${health.status === 'healthy' ? 'green' : 'amber'} no-dot">${esc(health.label)}</span><span class="tag">as-of ${esc(health.asOf)}</span></div>
    </div>
    ${healthBarHtml(health)}
    <div class="health-grid" style="margin-top:14px;">
      <div class="stack">
        <section class="card">
          <div class="card-head"><div><div class="card-title">数据健康检查</div><div class="card-sub">评估时点 ${esc(health.nowLabel)} · 新鲜度阈值 ${esc(health.freshnessMin)} 分钟</div></div><div class="badge-row"><button type="button" class="btn btn-small" data-action="fault-retry">重试探测</button><button type="button" class="btn btn-small" data-action="fault-switch">切源（公开种子）</button><button type="button" class="btn btn-small" data-action="fault-wait">延长等待 +60 分钟</button><button type="button" class="btn btn-small btn-ghost" data-action="fault-ignore">忽略本次降级</button></div></div>
          <div class="card-body">
            <div class="checks-list">${checksHtml}</div>
            <div class="inline-fields" style="margin-top:12px;">
              <div class="field"><label for="set-fresh">新鲜度阈值（分钟）</label><input id="set-fresh" class="input input-num" type="number" min="1" max="1440" step="1" data-setting="freshnessMin" value="${esc(state.settings.freshnessMin ?? 30)}"></div>
              <div class="field"><label for="set-conf">双源偏差阈值（%）</label><input id="set-conf" class="input input-num" type="number" min="0.1" max="50" step="0.1" data-setting="conflictThresholdPct" value="${esc(f.conflictThresholdPct ?? 1)}"></div>
            </div>
            ${state.settings.ackDegraded ? `<div class="small muted" style="margin-top:8px;">已记录忽略降级（${esc(state.settings.ackDegraded)}）：健康状态、降级标记与日志仍保留，仅表示已知悉。</div>` : ''}
            ${affected.length ? `<div class="subpanel"><div class="editor-section-title">受影响任务（${affected.length}）</div>${affHtml}</div>` : ''}
          </div>
        </section>
        <section class="card">
          <div class="card-head"><div><div class="card-title">数据源级健康表与预检（主源 / 备源 / last-known）</div><div class="card-sub">名称 · 状态 · 最后成功 · as-of · 覆盖率/历史长度预检 · 降级次数/降级率</div></div><span class="tag">共 ${sourceHealth.rows.length} 个源 · 运行 ${sourceHealth.totalRuns} 次</span></div>
          <div class="card-body">
            <div class="table-scroll"><table class="leaf-table source-table"><thead><tr><th>名称</th><th>状态</th><th>最后成功</th><th>as-of</th><th>覆盖率 / 历史长度预检</th><th>降级次数 / 降级率</th></tr></thead><tbody>${sourceRowsHtml}</tbody></table></div>
            <div class="failclosed-box" style="margin-top:10px;"><strong>${esc(sourceHealth.failClosed.policy)} · 主备切换与全部失败策略：</strong>${esc(sourceHealth.failClosed.chain)}<div class="small" style="margin-top:3px;">${esc(sourceHealth.failClosed.detail)}</div></div>
          </div>
        </section>
        <section class="card">
          <div class="card-head"><div><div class="card-title">数据源清单与口径</div><div class="card-sub">真实公开接口快照 + 明确标注的合成演示项</div></div><span class="tag">静态种子 · 无运行时外网</span></div>
          <div class="card-body">
            <div class="source-list">${sources}</div>
            <div class="subpanel"><div class="editor-section-title">种子限制（limitations）</div><ul class="assume-list">${limits}</ul></div>
            <div class="fuyao-status" style="margin-top:10px;">
              <span class="chip ${fy.configured ? 'chip-green' : 'chip-amber'}">FuyaoAdapter · ${esc(fy.mode)}</span>
              <div>${esc(fy.detail)}</div>
              <div class="small muted" style="margin-top:5px;">端点：${esc(fy.endpoints.aShareMcp)} · 工具示例：get_a_share_prices_snapshot / get_a_share_special_data_hot_stock_list / get_a_share_calendar_trading_days。配置示例 <code>config/fuyao.mcp.example.json</code>，拉取脚本 <code>scripts/fetch_fuyao.mjs</code>（读取 FUYAO_API_KEY；无 Key 时明确提示且不发起请求）。</div>
              <div class="suggestion-row"><button type="button" class="btn btn-small" data-action="check-fuyao">检测扶摇配置（不发起请求）</button><span class="small muted">官方限制：高频动向（30秒/1分钟逐笔）暂未开放外部接入；限流返回 HTTP 429 + code=4001。</span></div>
            </div>
          </div>
        </section>
      </div>
      <div class="stack">
        <section class="card">
          <div class="card-head"><div><div class="card-title">故障注入（真实影响引擎输出）</div><div class="card-sub">切换后立即在当前回放时点探测，并在健康条/任务卡/日志可见</div></div><button type="button" class="btn btn-small btn-ghost" data-action="fault-clear">清除全部注入</button></div>
          <div class="card-body">
            <div class="fault-grid">
              <div class="fault-row">
                <div class="fault-row-top"><strong>数据过期（stale）</strong><label class="switch"><input type="checkbox" data-fault="stale" ${f.stale ? 'checked' : ''}><span class="track"></span><span>${f.stale ? '已注入' : '未注入'}</span></label></div>
                <div class="fault-help">模拟缓存快照延迟约 ${esc(f.staleLagMin ?? 120)} 分钟：过期数据不得触发，所有行情条件降级并保留 last-known。</div>
              </div>
              <div class="fault-row">
                <div class="fault-row-top"><strong>双源冲突（conflict）</strong><label class="switch"><input type="checkbox" data-fault="conflict" ${f.conflict ? 'checked' : ''}><span class="track"></span><span>${f.conflict ? '已注入' : '未注入'}</span></label></div>
                <div class="fault-help">源A=公开接口快照，源B=模拟备用源（故障注入，不伪造为真实源）。偏差超过阈值 ${esc(f.conflictThresholdPct ?? 1)}% 时标记待确认/降级并展示两源数值与差异。</div>
                <div class="inline-fields" style="margin-top:6px;"><div class="field"><label>模拟偏差（%）</label><select class="select input-sm" data-fault="conflictDeviationPct"><option value="6" ${Number(f.conflictDeviationPct) === 6 ? 'selected' : ''}>6%（触发冲突）</option><option value="3" ${Number(f.conflictDeviationPct) === 3 ? 'selected' : ''}>3%（触发冲突）</option><option value="0.5" ${Number(f.conflictDeviationPct) === 0.5 ? 'selected' : ''}>0.5%（低于阈值，不降级）</option></select></div></div>
              </div>
              <div class="fault-row">
                <div class="fault-row-top"><strong>接口失败 / 部分失败</strong><select class="select input-sm" data-fault="apiFailure" style="max-width:220px;"><option value="none" ${f.apiFailure === 'none' ? 'selected' : ''}>none · 正常</option><option value="partial" ${f.apiFailure === 'partial' ? 'selected' : ''}>partial · 分钟/逐笔部分失败</option><option value="full" ${f.apiFailure === 'full' ? 'selected' : ''}>full · 行情接口全面失败/超时</option></select></div>
                <div class="fault-help">失败时保留 last-known 值并降级，不触发；部分失败只影响分钟/逐笔资源，日线快照仍可用。</div>
              </div>
              <div class="fault-row">
                <div class="fault-row-top"><strong>部分字段缺失</strong><select class="select input-sm" data-fault="missingField" style="max-width:240px;"><option value="" ${!f.missingField ? 'selected' : ''}>无缺失</option><option value="turnoverratio" ${f.missingField === 'turnoverratio' ? 'selected' : ''}>缺失 turnoverratio（换手率）</option><option value="amount" ${f.missingField === 'amount' ? 'selected' : ''}>缺失 amount（成交额）</option><option value="volume" ${f.missingField === 'volume' ? 'selected' : ''}>缺失 volume（成交量）</option></select></div>
                <div class="fault-help">相关条件标记“数据不足/字段缺失降级”，不静默显示正常；其他条件仍正常评估。</div>
              </div>
            </div>
            <div class="chart-note" style="margin-top:10px;">注入详情：${esc(JSON.stringify({ stale: f.stale, conflict: f.conflict, conflictDeviationPct: f.conflictDeviationPct, apiFailure: f.apiFailure, missingField: f.missingField || '无', freshnessMin: state.settings.freshnessMin }))}</div>
          </div>
        </section>
        <section class="card">
          <div class="card-head"><div><div class="card-title">降级表现规则</div></div></div>
          <div class="card-body small">
            <ul class="assume-list">
              <li><strong>过期：</strong>as-of 超过新鲜度阈值或故障注入过期 → 不触发，状态“数据过期降级”。</li>
              <li><strong>冲突：</strong>双源价格偏差 &gt; 阈值 → 状态“数据冲突降级”，显示源A/源B 数值与偏差，待确认。</li>
              <li><strong>接口失败：</strong>保留 last-known 并降级；部分失败仅覆盖分钟/逐笔资源。</li>
              <li><strong>字段缺失：</strong>依赖该字段的条件无法确认 → 不触发，状态“字段缺失降级”。</li>
              <li><strong>绝不静默：</strong>顶部健康条 + 任务卡 + 运行日志/逐条件解释三处同步可见，并给重试/切源/延长等待/忽略建议。</li>
            </ul>
            <div class="suggestion-row"><button type="button" class="btn btn-small" data-nav="#/logs">查看降级运行记录 →</button></div>
          </div>
        </section>
      </div>
    </div>`;
}

/* =========================================================================
 * 页面：模板库（10+，why / limitations / notAdvice，一键带入新建向导）
 * ========================================================================= */
function renderTemplatesPage() {
  const cats = ['全部', ...new Set(E.TEMPLATES.map((t) => t.category))];
  const activeCat = ui.templateCat || '全部';
  const list = E.TEMPLATES.filter((t) => activeCat === '全部' || t.category === activeCat);
  const cards = list.map((t) => {
    const r = t.rule;
    const health = E.checkRuleHealth(r, seed);
    return `<article class="template-card" data-template-card="${esc(t.id)}">
      <div class="template-head">
        <div><div class="template-cat"><span class="tag">${esc(t.category)}</span><span class="mono small muted">${esc(t.id)}</span></div><h3>${esc(t.name)}</h3></div>
        <span class="chip chip-${health.grade === 'A' ? 'green' : health.grade === 'B' ? 'amber' : 'red'} no-dot" title="规则体检验证">体检 ${esc(health.grade)} · ${health.score}</span>
      </div>
      <div class="template-brief"><strong>条件：</strong>${esc(ruleBrief(r))}</div>
      <div class="template-meta">
        <span class="tag">冷却 ${esc(r.cooldownMinutes)} 分钟</span>
        <span class="tag">forCount ${esc(r.forCount ?? 1)}</span>
        <span class="tag">每日上限 ${r.maxTriggersPerDay ? esc(r.maxTriggersPerDay) + ' 次' : '不限制'}</span>
        <span class="tag">${esc(repeatLabel(r.repeatPolicy))}</span>
        <span class="tag">${esc(sessionLabel(r.sessionOnly))}</span>
        <span class="tag">${esc(E.CHANNEL_LABELS[r.notifyChannel || 'inbox'] || r.notifyChannel)}</span>
        ${r.expiresAt ? `<span class="tag">过期 ${esc(r.expiresAt)}</span>` : ''}
      </div>
      <dl class="template-dl">
        <dt>为什么关注</dt><dd>${esc(t.why)}</dd>
        <dt>局限与口径</dt><dd>${esc(t.limitations)}</dd>
        <dt>不是买卖建议</dt><dd>${esc(t.notAdvice)}</dd>
      </dl>
      <div class="task-card-actions">
        <button type="button" class="btn btn-primary btn-small" data-action="template-use" data-template-id="${esc(t.id)}">带入新建向导（不直接生效）</button>
        <button type="button" class="btn btn-small btn-ghost" data-action="template-use-sandbox" data-template-id="${esc(t.id)}">带入并试运行</button>
      </div>
    </article>`;
  }).join('');
  return `
    <div class="page-head">
      <div><div class="page-kicker">投资者模板库 · TEMPLATE LIBRARY</div><h1 class="page-title">${E.TEMPLATES.length}+ 条可解释模板：先看为什么与局限，再带入草稿</h1><p class="page-desc">每条模板都包含 why（为什么关注）、limitations（口径与局限）、notAdvice（不构成买卖建议）、完整 JSON 规则与默认冷却/防抖/频率控制。点击“带入新建向导”只生成草稿，不会直接生效；需逐条件检查、体检并手动保存。</p></div>
      <div class="badge-row"><span class="chip chip-copper no-dot">${E.TEMPLATES.length} 条模板</span><span class="chip chip-blue no-dot">覆盖 ${cats.length - 1} 类</span></div>
    </div>
    <div class="filter-bar">
      <div class="filter-tabs" role="group" aria-label="模板类别筛选">${cats.map((c) => `<button type="button" data-action="template-filter" data-cat="${esc(c)}" aria-pressed="${activeCat === c}">${esc(c)}</button>`).join('')}</div>
      <span class="small muted">模板仅供提醒线索，不荐股、不预测、不承诺收益；合成演示数据已逐条标注。</span>
    </div>
    <div class="template-grid">${cards || '<div class="empty">该类别暂无模板。</div>'}</div>`;
}

/* =========================================================================
 * 页面：通知中心（站内 / 飞书模拟 / 邮件模拟 + 已读/静音/静默队列）
 * ========================================================================= */
function renderNotificationsPage() {
  const stats = E.getNotificationStats(state);
  const filter = ui.notifyFilter || 'all';
  const chanFilter = ui.notifyChannelFilter || 'all';
  let list = (state.notifications || []).slice().reverse();
  if (chanFilter !== 'all') list = list.filter((n) => n.channel === chanFilter);
  if (filter === 'unread') list = list.filter((n) => !n.read && n.deliveryStatus !== 'resolved');
  else if (filter === 'queued') list = list.filter((n) => n.deliveryStatus === 'queued_quiet');
  else if (filter === 'health') list = list.filter((n) => n.category === 'data_health');
  else if (filter === 'muted') list = list.filter((n) => n.muted);
  else if (filter === 'test') list = list.filter((n) => n.category === 'test');
  const groups = new Map();
  for (const n of list) {
    const key = n.taskId || n.category || 'other';
    if (!groups.has(key)) groups.set(key, { key, name: n.taskName || '系统', items: [] });
    groups.get(key).items.push(n);
  }
  const itemHtml = (n) => {
    const tone = n.muted ? 'muted' : n.read ? 'read' : 'unread';
    return `<article class="notif-item ${tone} ${n.deliveryStatus === 'queued_quiet' ? 'queued' : ''} ${n.category === 'data_health' ? 'health-alert' : ''}" data-notify-item="${esc(n.id)}">
      <div class="notif-top">
        <span class="mono small muted">${esc(n.id)} · ${esc(n.timeLabel)}</span>
        <span class="chip chip-${n.read ? 'gray' : 'blue'} no-dot">${n.read ? '已读' : '未读'}</span>
        ${n.muted ? '<span class="chip chip-gray no-dot">已静音</span>' : ''}
        ${n.category === 'data_health' ? '<span class="tag tag-sim">数据健康提醒</span>' : ''}
        ${n.ruleVersion != null ? `<span class="chip chip-gray no-dot">v${n.ruleVersion}</span>` : ''}
        <span class="tag">${esc(n.channelLabel || E.CHANNEL_LABELS[n.channel] || n.channel)}</span>
        <span class="chip chip-${n.deliveryStatus === 'queued_quiet' ? 'amber' : n.deliveryStatus === 'resolved' ? 'gray' : 'green'} no-dot">${esc(n.deliveryLabel || E.notificationDeliveryLabel(n.deliveryStatus))}</span>
      </div>
      <div class="notif-title">${esc(n.title || n.taskName || '通知')}</div>
      <div class="notif-summary">${esc(n.summary || '')}</div>
      ${n.fingerprint ? `<div class="small muted">指纹 <code class="fp">${esc(n.fingerprint)}</code>${n.fingerprintHash ? ` <span class="mono">${esc(n.fingerprintHash)}</span>` : ''}</div>` : ''}
      <div class="small muted">规则：${esc(n.taskName || '—')}${n.ruleVersion != null ? ` · v${n.ruleVersion}` : ''}${n.triggerId ? ` · 触发 ${esc(n.triggerId)}` : ''} · as-of ${esc(n.asOf || '—')} · 来源 ${esc(n.sourceKind || '—')}</div>
      <div class="notif-foot">
        <div class="suggestion-row">
          <button type="button" class="btn btn-small" data-action="${n.read ? 'notify-unread' : 'notify-read'}" data-notify-id="${esc(n.id)}">${n.read ? '标为未读' : '标为已读'}</button>
          <button type="button" class="btn btn-small btn-ghost" data-action="notify-mute" data-notify-id="${esc(n.id)}">${n.muted ? '取消静音' : '静音'}</button>
        </div>
        <div class="notif-disclaimer small muted">${esc(n.disclaimer || '仅提醒，不构成投资建议。')}</div>
      </div>
    </article>`;
  };
  const groupsHtml = groups.size ? [...groups.values()].map((g) => `<section class="card notif-group"><div class="card-head"><div><div class="card-title">${esc(g.name)}</div><div class="card-sub">${g.items.length} 条通知 · 按规则/标的/类别分组</div></div></div><div class="card-body">${g.items.map(itemHtml).join('')}</div></section>`).join('') : '<div class="empty">当前筛选下没有通知。触发规则或在右上角发送测试通知后查看。</div>';
  return `
    <div class="page-head">
      <div><div class="page-kicker">通知中心 · INBOX & CHANNELS</div><h1 class="page-title">触发与数据健康提醒集中收件箱（站内 / 飞书模拟 / 邮件模拟）</h1><p class="page-desc">每次触发生成不可变通知：包含事件指纹（可读要素 + 短 hash）、规则与版本、时间、as-of、渠道、送达状态与已读/静音；静默时段触发的通知进入排队（queued_quiet），日志写明原因。数据源降级时只保留数据健康提醒，价格/指标提醒标记 inhibited。</p></div>
      <div class="badge-row"><span class="chip chip-blue no-dot">全部 ${stats.total}</span><span class="chip chip-red no-dot">未读 ${stats.unread}</span><span class="chip chip-amber no-dot">静默排队 ${stats.queued}</span><span class="chip chip-amber no-dot">数据健康 ${stats.dataHealth}</span></div>
    </div>
    <div class="compliance-note"><strong>免责声明：</strong>所有通知仅作监控提醒与事实解释，不构成投资建议；不荐股、不预测涨跌、不保证收益、不执行交易。飞书/邮件为本地模拟渠道，不发起真实外网请求。</div>
    <div class="filter-bar">
      <div class="filter-tabs" role="group" aria-label="通知筛选">
        ${[['all', '全部'], ['unread', '未读'], ['queued', '静默排队'], ['health', '数据健康'], ['muted', '已静音'], ['test', '测试通知']].map(([k, label]) => `<button type="button" data-action="notify-filter" data-filter="${k}" aria-pressed="${filter === k}">${label}</button>`).join('')}
      </div>
      <select class="select input-sm" data-notify-channel-filter aria-label="按渠道筛选" style="max-width:180px;">
        ${[['all', '全部渠道'], ['inbox', '站内通知'], ['feishu', '飞书（模拟）'], ['email', '邮件（模拟）']].map(([v, l]) => `<option value="${v}" ${chanFilter === v ? 'selected' : ''}>${l}</option>`).join('')}
      </select>
      <div class="suggestion-row" style="margin-left:auto;">
        <select class="select input-sm" id="test-channel" data-test-channel aria-label="测试通知渠道" style="max-width:170px;">
          <option value="inbox" ${ui.notifyChannel === 'inbox' ? 'selected' : ''}>站内通知</option>
          <option value="feishu" ${ui.notifyChannel === 'feishu' ? 'selected' : ''}>飞书（模拟）</option>
          <option value="email" ${ui.notifyChannel === 'email' ? 'selected' : ''}>邮件（模拟）</option>
        </select>
        <button type="button" class="btn btn-small btn-accent" data-action="send-test-notify">发送测试通知</button>
        <button type="button" class="btn btn-small" data-action="notify-all-read">全部标为已读</button>
      </div>
    </div>
    <div class="stack">${groupsHtml}</div>`;
}

function renderLivePage() {
  if (!live) {
    return `
    <div class="page-head">
      <div><div class="page-kicker">数据接入 · LIVE DATA CONNECTIONS</div><h1 class="page-title">扶摇 + iFinD 数据接入</h1><p class="page-desc">真实数据快照尚未加载。请在项目目录运行 <code>node data-access/scripts/fetch-snapshot.mjs</code> 生成 <code>data/live_snapshot.json</code> 后刷新。</p></div>
    </div>
    <section class="card card-pad"><p>缺失 <code>data/live_snapshot.json</code>。数据接入层位于 <code>data-access/</code>；本页面是它的只读展示，不会在浏览器里保存或发送 API Key。</p></section>`;
  }
  const c = live.counts || {};
  const quotes = [...(live.quotes || [])].sort((a, b) => Number(a.price_change_ratio_pct ?? 0) - Number(b.price_change_ratio_pct ?? 0));
  const anomalies = live.anomalies || [];
  const anns = live.announcements || [];
  const news = live.news || [];
  const trending = live.trending || [];
  const hits = live.hot_stocks?.watchlist_hits || [];
  const kpi = (label, value, sub, tone = '') => `<div class="kpi-card ${tone}"><div class="kpi-label">${esc(label)}</div><div class="kpi-value">${esc(value)}</div><div class="kpi-sub">${esc(sub)}</div></div>`;
  const sourcesHtml = (live.sources || []).map((s) => {
    const isFuyao = s.id === 'fuyao';
    const tools = isFuyao ? `REST ＋ 托管 MCP · ${s.mcp_crosscheck?.toolCount ?? 21} 个工具` : `MCP · ${s.tool_count ?? 14} 个工具`;
    const methods = isFuyao ? (s.methods || []) : (s.used_tools || []).map((t) => `iFinD MCP · ${t}`);
    return `<div class="source-row">
      <div class="source-name">${esc(s.name)} <span class="chip chip-green no-dot">${esc(tools)}</span></div>
      <div class="source-url">${esc(s.base_url || s.endpoint || '')}</div>
      <details class="subpanel"><summary>已调用的方法（${methods.length}）</summary><ul class="assume-list">${methods.map((m) => `<li>${esc(m)}</li>`).join('')}</ul></details>
    </div>`;
  }).join('');
  const checks = Array.isArray(liveCheck?.checks) ? liveCheck.checks : [];
  const verHtml = checks.length
    ? checks.map((x) => `<li>${x.ok ? '✓' : '✗'} ${esc(x.name)} <span class="muted small">（${x.durationMs ?? '—'}ms${x.toolCount ? ` · ${x.toolCount} 工具` : ''}）</span></li>`).join('')
    : '<li class="muted">未找到验收报告；运行 <code>node data-access/scripts/verify.mjs</code> 可现场复核。</li>';
  const rows = quotes.map((q) => {
    const p = q.price_change_ratio_pct;
    const cls = p == null ? '' : p >= 0 ? 'up' : 'down';
    const tt = q.turnover_yuan == null ? '—' : (q.turnover_yuan / 1e8).toFixed(2);
    return `<tr><td><strong>${esc(q.name)}</strong><div class="small muted">${esc(q.code)} · ${esc(q.thscode)}</div></td><td style="text-align:right">${q.last_price == null ? '—' : fmt(q.last_price, 2)}</td><td style="text-align:right" class="${cls}">${p == null ? '—' : fmtSigned(p, 2) + '%'}</td><td style="text-align:right">${q.pe_ttm == null ? '—' : fmt(q.pe_ttm, 1)}</td><td style="text-align:right">${q.pb_mrq == null ? '—' : fmt(q.pb_mrq, 2)}</td><td style="text-align:right">${tt} 亿</td></tr>`;
  }).join('');
  const anomHtml = anomalies.map((a) => {
    const kw = (a.keyword_list || []).map((k) => `<span class="tag">${esc(k)}</span>`).join(' ');
    const body = String(a.analysis_content || '').replace(/\s+/g, ' ').slice(0, 420);
    return `<details class="subpanel"><summary><strong>${esc(a.stock_name)}</strong> <span class="tag">${esc(a.tag_name)}</span> ${kw}</summary><div class="small" style="margin-top:6px;white-space:pre-wrap">${esc(body)}…</div></details>`;
  }).join('');
  const annHtml = anns.map((a) => `<tr><td style="white-space:nowrap">${esc(a.date || '')}</td><td style="white-space:nowrap">${esc(a.name || '')}</td><td><details><summary>${esc(a.title || '')}</summary><div class="small muted" style="margin-top:4px">${esc(a.snippet || '')}</div></details></td></tr>`).join('');
  const newsHtml = news.map((n) => `<tr><td style="white-space:nowrap">${esc(n.date || '')}</td><td style="white-space:nowrap">${esc(n.name || '')}</td><td>${n.url ? `<a href="${esc(n.url)}" target="_blank" rel="noopener noreferrer">${esc(n.title || '')}</a>` : esc(n.title || '')}<div class="small muted">${esc(n.snippet || '')}</div></td><td style="white-space:nowrap">${esc(n.sourceName || '')}</td></tr>`).join('');
  const trendHtml = trending.map((t) => `<div class="source-row"><div class="source-name">#${esc(t.rank)} ${t.url ? `<a href="${esc(t.url)}" target="_blank" rel="noopener noreferrer">${esc(t.title)}</a>` : esc(t.title)}</div><div class="small muted">热度 ${esc(t.heat ?? '—')} · ${esc(t.sourceName || '')}</div></div>`).join('');
  const hitsHtml = hits.map((h) => `<tr><td style="text-align:right">#${esc(h.rank)}</td><td>${esc(h.name)}</td><td class="small muted">${esc(h.ticker || '')}</td><td style="text-align:right">${esc(Number(h.heat).toLocaleString('zh-CN'))}</td></tr>`).join('');
  return `
    <div class="page-head">
      <div><div class="page-kicker">数据接入 · LIVE DATA CONNECTIONS · 真实接口快照</div><h1 class="page-title">扶摇 + iFinD，两条数据源已接通</h1><p class="page-desc">扶摇（同花顺金融数据）REST + 托管 MCP 与同花顺 iFinD MCP 已完成真实验收；这里展示 ${esc(live.as_of)} 收盘后由 Node 取数脚本拉取的真实快照（历史快照，非实时行情）。</p></div>
      <div class="badge-row"><span class="chip chip-green no-dot">真实验收 ${esc(liveCheck ? `${liveCheck.passed}/${liveCheck.total}` : '—')} 通过</span><span class="tag">快照 ${esc(live.as_of)}</span><button type="button" class="btn btn-small" data-nav="#/health">数据健康 →</button></div>
    </div>
    <div class="kpi-grid">
      ${kpi('观察股行情', `${c.quotes ?? 12} / 12`, '扶摇 REST · 收盘快照', 'tone-blue')}
      ${kpi('异动解读', `${c.anomalies ?? anomalies.length}`, '扶摇 AI 解读 · 真实返回', 'tone-red')}
      ${kpi('真实公告', `${c.announcements ?? anns.length}`, 'iFinD search_notice · 7 日窗口', 'tone-copper')}
      ${kpi('个股资讯', `${c.news ?? news.length}`, 'iFinD search_news · 7 日窗口', 'tone-green')}
      ${kpi('全市场热榜', `${c.trending ?? trending.length}`, 'iFinD search_trending_news', 'tone-amber')}
      ${kpi('热股榜', `${live.hot_stocks?.total ?? '—'}`, `观察股命中 ${hits.length} 只`, 'tone-blue')}
      ${kpi('涨停池', `${live.limit_up_pool?.total ?? '—'}`, '扶摇 REST · 当日', 'tone-red')}
      ${kpi('跌停池', `${live.limit_down_pool?.total ?? '—'}`, '扶摇 REST · 当日', 'tone-green')}
    </div>
    <div class="health-grid" style="margin-top:16px;">
      <div class="stack">
        <section class="card">
          <div class="card-head"><div><div class="card-title">12 只观察股 · 真实收盘行情与估值</div><div class="card-sub">按当日涨跌幅升序 · 价格/涨跌幅/PE TTM/PB/成交额</div></div><span class="tag">扶摇 REST</span></div>
          <div class="card-body"><div class="leaf-table-wrap"><table class="leaf-table"><thead><tr><th>股票</th><th style="text-align:right">收盘</th><th style="text-align:right">涨跌幅</th><th style="text-align:right">PE TTM</th><th style="text-align:right">PB</th><th style="text-align:right">成交额</th></tr></thead><tbody>${rows}</tbody></table></div></div>
        </section>
        <section class="card">
          <div class="card-head"><div><div class="card-title">异动解读：为什么涨、为什么跌</div><div class="card-sub">扶摇 REST anomaly-analysis-list · AI 生成摘要，仅供参考，以上市公司公告为准</div></div><span class="tag">10 条</span></div>
          <div class="card-body">${anomHtml || '<div class="small muted">暂无数据。</div>'}</div>
        </section>
        <section class="card">
          <div class="card-head"><div><div class="card-title">真实公告 · iFinD search_notice</div><div class="card-sub">2026-12-15 ~ 2026-12-22 · 点击标题展开片段（正文节选）</div></div><span class="tag">${anns.length} 条</span></div>
          <div class="card-body"><div class="leaf-table-wrap"><table class="leaf-table"><thead><tr><th>日期</th><th>股票</th><th>公告标题</th></tr></thead><tbody>${annHtml || '<tr><td colspan="3" class="muted">暂无数据。</td></tr>'}</tbody></table></div></div>
        </section>
        <section class="card">
          <div class="card-head"><div><div class="card-title">个股资讯 · iFinD search_news</div><div class="card-sub">${news.length} 条 · 点击标题跳转原文（新窗口）</div></div><span class="tag">${news.length} 条</span></div>
          <div class="card-body"><details class="subpanel"><summary>展开 ${news.length} 条观察股相关资讯</summary><div class="leaf-table-wrap"><table class="leaf-table"><thead><tr><th>日期</th><th>股票</th><th>标题 / 摘要</th><th>来源</th></tr></thead><tbody>${newsHtml}</tbody></table></div></details></div>
        </section>
      </div>
      <div class="stack">
        <section class="card">
          <div class="card-head"><div><div class="card-title">数据源与验收证据</div><div class="card-sub">Node 取数 → 静态 JSON → 页面只读展示；凭证不入前端/快照</div></div><span class="chip chip-green no-dot">已验证</span></div>
          <div class="card-body">
            <div class="source-list">${sourcesHtml}</div>
            <div class="subpanel"><div class="editor-section-title">真实验收（${esc(liveCheck ? `${liveCheck.passed}/${liveCheck.total}` : '—')}）</div><ul class="assume-list">${verHtml}</ul></div>
            <div class="small muted" style="margin-top:8px;">取数与复验：<code>node data-access/scripts/verify.mjs</code>、<code>node data-access/scripts/fetch-snapshot.mjs</code>。API Key 只从环境变量或 <code>~/.dsh/secrets/*.txt</code> 运行时读取。</div>
          </div>
        </section>
        <section class="card">
          <div class="card-head"><div><div class="card-title">观察股在热股榜的位置</div><div class="card-sub">扶摇热股榜 Top 100 · ${hits.length} 只观察股命中</div></div></div>
          <div class="card-body"><div class="leaf-table-wrap"><table class="leaf-table"><thead><tr><th style="text-align:right">排名</th><th>股票</th><th>代码</th><th style="text-align:right">热度</th></tr></thead><tbody>${hitsHtml || '<tr><td colspan="4" class="muted">无命中。</td></tr>'}</tbody></table></div>
            <div class="small muted" style="margin-top:6px;">涨停池 ${esc(live.limit_up_pool?.total ?? '—')} 只 / 跌停池 ${esc(live.limit_down_pool?.total ?? '—')} 只 · 来源：扶摇 limit-up-pool / limit-down-pool。</div>
          </div>
        </section>
        <section class="card">
          <div class="card-head"><div><div class="card-title">全市场热榜资讯</div><div class="card-sub">iFinD search_trending_news · Top 10 · 带热度值</div></div></div>
          <div class="card-body">${trendHtml || '<div class="small muted">暂无数据。</div>'}</div>
        </section>
        <section class="card card-pad">
          <div class="card-title" style="margin-bottom:6px;">口径与边界</div>
          <ul class="assume-list small">${(live.notes || []).map((n) => `<li>${esc(n)}</li>`).join('')}<li>页面展示的是 ${esc(live.as_of)} 收盘后拉取的快照，不是实时行情；30 秒逐笔与合成事件仍按原口径逐条标注，未混入真实数据。</li></ul>
        </section>
      </div>
    </div>`;
}

/* =========================================================================
 * 页面：说明与边界
 * ========================================================================= */
function renderAboutPage() {
  const sc = ui.selfCheck;
  const scHtml = sc ? `<ul class="selfcheck-list">${sc.checks.map((c) => `<li class="${c.ok ? 'ok' : 'bad'}">${c.ok ? '✓' : '✗'} ${esc(c.name)} <span class="muted small">— ${esc(c.detail)}</span></li>`).join('')}</ul>` : '';
  const condRows = Object.entries(E.CONDITION_TYPES).filter(([, v]) => !v.isGroup).map(([k, v]) => `<tr><td><code>${esc(k)}</code></td><td>${esc(v.label)}</td><td>${esc((v.timeframes || []).join(' / '))}</td><td>${esc(v.desc)}</td><td><code>${esc(v.formula || '—')}</code></td></tr>`).join('');
  const radarFormula = radarCache.scores.map((s) => `<li><strong>${esc(s.label)}：</strong>${esc(s.raw)} <span class="muted">（评分 ${s.value}；公式：${esc(s.formula)}）</span></li>`).join('');
  return `
    <div class="page-head">
      <div><div class="page-kicker">说明与边界 · PRODUCT NOTES</div><h1 class="page-title">我们做什么、不做什么，以及数字从哪来</h1><p class="page-desc">衡鉴把主动投资者的自然语言关注点变成可长期运行、可检查、可版本化、可解释、可降级的监控规则。它只做提醒与事实解释，不做推荐、预测、收益承诺或交易执行。</p></div>
      <div class="badge-row"><span class="chip chip-copper no-dot">确定性规则引擎 v${APP_VERSION}</span><button type="button" class="btn btn-small" data-action="selfcheck">运行内置自检</button></div>
    </div>
    <div class="prose">
      <section class="card card-pad" style="margin-bottom:14px;">
        <h2 style="margin-top:0;">1. 给谁用 · 解决什么问题</h2>
        <ul>
          <li><strong>主动投资者 / 个人研究助理：</strong>把“常山北明 1 分钟跌 2%”“沪深300 单日跌超 2% 且成交额放大 20%”等想法变成长期运行、可回放、可查证的任务。</li>
          <li><strong>知道任务是否正常：</strong>每个任务显示状态、调度、最近/下次运行、冷却剩余、降级原因；数据过期/冲突/接口失败/字段缺失会显式降级而不是静默正常。</li>
          <li><strong>知道为什么触发或没触发：</strong>每次运行逐条件展示 actual vs expected、as-of、来源字段与公式；未触发也说明哪条没满足或数据不足。</li>
          <li><strong>提醒不疲劳：</strong>同规则版本 + 事件指纹（来源 + 规则ID + 版本 + 对象 + 类型 + 窗口）去重 + 冷却 + 静默时段 + 同类聚合；恢复需连续 K 次确认。</li>
          <li><strong>专业克制：</strong>技术指标单独噪音大，只作提醒线索、不直接给买卖结论；高换手只说明筹码交换剧烈、不判断涨跌；涨跌停幅度可配置并注明以交易所现行规则为准。</li>
        </ul>
      </section>
      <section class="card card-pad" style="margin-bottom:14px;">
        <h2 style="margin-top:0;">2. 数据使用与口径：真实 vs 合成演示</h2>
        <table>
          <thead><tr><th>数据</th><th>口径</th><th>来源 / 时点</th><th>在产品中的标注</th></tr></thead>
          <tbody>
            <tr><td>全 A 收盘快照（5582 只）</td><td>真实公开接口快照（非实时）</td><td>新浪财经 hq.sinajs.cn · 2026-12-22 22:33–22:40 KST 抓取</td><td>as-of 2026-12-22 15:00（收盘）</td></tr>
            <tr><td>12 只观察股 140 日经前复权日 K</td><td>真实公开接口快照（非实时）</td><td>东方财富 push2his · 截至 2026-12-22 收盘</td><td>用于 MA / MACD / KDJ / 量比 / 成交额比率</td></tr>
            <tr><td>12 只观察股 2026-12-22 1 分钟 K 线（240 条/股）</td><td>真实分钟收盘价序列回放</td><td>东方财富 klt=1 · 09:31–15:00</td><td>“1分钟K线回放（真实）”，非实时</td></tr>
            <tr><td>12 指数 60 日收盘/成交额</td><td>真实历史快照</td><td>题目 data_raw / 东财历史</td><td>指数条件与走势图</td></tr>
            <tr><td>30 秒逐笔重放（12 笔）</td><td><strong>模拟数据（synthetic）</strong></td><td>种子 tick_replay_demo · 常山北明 09:31:00–09:31:33</td><td>界面明确标注“模拟逐笔重放，不代表真实 30s 行情”</td></tr>
            <tr><td>公告事件 / 解禁日历 / 热榜快照</td><td><strong>合成演示（synthetic=true）</strong></td><td>种子 event_demo（EV-DEMO-1/2/3）</td><td>逐条标注“合成演示”，不冒充真实公告/新闻源</td></tr>
            <tr><td>涨跌停/炸板</td><td>涨跌幅代理口径</td><td>板块规则：主板10% / 创业板·科创板20% / 北交所30%（以交易所现行规则为准，可覆盖）</td><td>注明“交易所官方涨跌停池需扶摇 API，本种子用涨跌幅代理”</td></tr>
            <tr><td>扶摇（同花顺金融数据）REST + 托管 MCP</td><td>真实接口快照（非实时）</td><td>fuyao.aicubes.cn · 请求头 X-api-key（Node 适配层读取本机凭证）</td><td>真实验收 6/6；12 股行情/估值、热股榜 100、涨停池 36、跌停池 27、异动解读 10 条，见「数据接入」页</td></tr>
            <tr><td>同花顺 iFinD MCP</td><td>真实接口快照（非实时）</td><td>api-mcp.51ifind.com · Authorization（Node 适配层读取）</td><td>真实验收 6/6；14 工具；公告 20 条、个股资讯 48 条、热榜 10 条，见「数据接入」页</td></tr>
          </tbody>
        </table>
        <p class="small muted">数据种子完整保留原始字段于 <code>data/market_seed.json</code>（只读）；数据卡见 <code>data/DATA_SOURCES.md</code>。扶摇高频动向官方暂未开放外部接入，30 秒/1 分钟真实逐笔不应声称来自扶摇公开 API。</p>
      </section>
      <section class="card card-pad" style="margin-bottom:14px;">
        <h2 style="margin-top:0;">3. 指标公式与参数（全部实时计算，与种子 indicators 校验一致）</h2>
        <div class="formula">MA(N) = 最近 N 个交易日收盘价均值（N = 5 / 10 / 20 / 60）
KDJ(9,3,3): RSV = (C − LLV9) / (HHV9 − LLV9) × 100; K = 2/3·K_prev + 1/3·RSV; D = 2/3·D_prev + 1/3·K; J = 3K − 2D（用最高/最低价，初始 K=D=50）
MACD(12,26,9): DIF = EMA12 − EMA26; DEA = EMA9(DIF); HIST = 2 × (DIF − DEA)
量比 = 当日成交量 / 前 5 日均量（与种子 indicators.vol_ratio5 一致）
换手倍数 = 当日换手率 / 前 5 日均值换手率
成交额比率 = 当日成交额 / 前 20 日均值成交额（个股用日 K，指数用指数历史）
1分钟急跌 = (前收 − 现价) / 前收 × 100%；30秒急跌 = (窗口最高价 − 现价) / 窗口最高价 × 100%（模拟逐笔）
日涨跌幅 = (现价 / 前收 − 1) × 100%（snapshot.changepercent / 日K pct）
涨停价 = round(前收 × (1 + 板块幅度), 2)；炸板 = 盘中最高 ≥ 涨停价 且 收盘 < 涨停价</div>
        <details class="subpanel"><summary>全部条件类型清单（26 种）与适用周期</summary>
          <div class="leaf-table-wrap"><table class="leaf-table"><thead><tr><th>type</th><th>名称</th><th>周期</th><th>说明</th><th>公式/口径</th></tr></thead><tbody>${condRows}</tbody></table></div>
        </details>
        <p class="small muted">说明：KDJ/MACD/MA 仅作关注提示线索，不构成买卖信号；换手率极高只反映筹码交换剧烈与分歧加大，不直接判断涨跌。风险雷达评分公式（演示评分，均由种子字段计算）：</p>
        <ul class="assume-list">${radarFormula}</ul>
      </section>
      <section class="card card-pad" style="margin-bottom:14px;">
        <h2 style="margin-top:0;">4. 统一任务模型与状态机</h2>
        <p><strong>Task / RuleVersion / Condition / Trigger / RunRecord：</strong>同一份 JSON 规则（<code>name, logic, conditions[], cooldownMinutes, dedupeWindowMinutes, recoveryK, quietHours, dataSource, forCount, maxTriggersPerDay, expiresAt, repeatPolicy, sessionOnly, notifyChannel</code>）驱动自然语言草稿、编辑器校验、规则体检、沙箱回放、运行引擎、版本 diff 与 Node 测试；任务详情页可随时查看当前与历史版本 JSON。</p>
        <div class="state-flow" aria-label="状态机流转">
          <span class="flow-node" style="border-color:var(--blue)">监控中</span><span class="flow-arrow">→</span>
          <span class="flow-node" style="border-color:var(--gold)">待确认 pending（连续满足 x/N）</span><span class="flow-arrow">→</span>
          <span class="flow-node" style="border-color:var(--red)">已触发（记录指纹/冷却至）</span><span class="flow-arrow">→</span>
          <span class="flow-node" style="border-color:var(--gold)">冷却中（剩余分钟）</span><span class="flow-arrow">→</span>
          <span class="flow-node" style="border-color:var(--green)">已恢复（连续 K 次解除）</span><span class="flow-arrow">→</span>
          <span class="flow-node">监控中 / 再次触发</span>
        </div>
        <div class="state-flow">
          <span class="flow-node" style="border-color:var(--amber)">数据过期降级</span><span class="flow-node" style="border-color:var(--amber)">数据冲突降级</span><span class="flow-node" style="border-color:var(--amber)">接口失败/部分失败降级</span><span class="flow-node" style="border-color:var(--amber)">字段缺失降级</span><span class="flow-node" style="border-color:var(--gray)">已暂停</span>
          <span class="flow-node" style="border-color:var(--amber)">已抑制 inhibited（被抑制原因 + 仅数据健康提醒）</span><span class="flow-node" style="border-color:var(--gray)">已过期 expired</span>
        </div>
        <ul>
          <li><strong>pending 防抖：</strong>规则可设 <code>forCount</code>（默认 1，推荐 2–3）；连续 N 次调度评估满足才 firing，中途未满足清零并解释“待确认 x/N”；预置 T12 与 2 个模板演示 forCount=2。</li>
          <li><strong>频率与时段：</strong>每日触发上限 <code>maxTriggersPerDay</code>（UTC+8 自然日跨日重置，UI 显示剩余配额）、<code>expiresAt</code> 过期后不再触发、<code>repeatPolicy</code>（every/once_per_day/once）、<code>sessionOnly</code>（不限/仅交易时段/仅交易日全天）。</li>
          <li><strong>显式抑制 inhibition：</strong>数据源过期/冲突/接口失败/字段缺失时，依赖它的价格/指标任务标记 <code>inhibited</code> 且不触发，日志写明“被抑制原因：数据源过期/冲突/失败”，同时生成/保留数据健康提醒；恢复后自动解除。</li>
          <li><strong>通知中心：</strong>触发写入站内通知（渠道站内/飞书模拟/邮件模拟），显示指纹与短 hash、规则版本、时间、已读/静音、送达状态；支持发送测试通知；静默时段入队 queued_quiet 并在运行日志说明；所有通知附免责声明。</li>
          <li><strong>PIT 口径：</strong>手动立即检查与保存/版本后检查必须遵守调度时点（dueAtSlot）；非调度时点拒绝并提示下一次评估时间，不写入运行/触发记录；盘中时点的日线/快照资源因 as-of 15:00 晚于当前时点而按 PIT 标为未来数据不可用（不触发）。运行来源/as-of 与叶子实际来源一致。</li>
          <li><strong>去重：</strong>fingerprint = <code>来源 | 规则ID | 版本 vN | 对象 | 类型(参数) | 窗口</code>；同一规则版本 + 同一指纹在去重窗口内只触发一次，日志显示完整指纹。</li>
          <li><strong>冷却：</strong>触发后 N 分钟内不重复提醒并显示剩余分钟；到期后再次满足（新窗口指纹）可再次触发。</li>
          <li><strong>恢复：</strong>条件解除并连续 K 次调度确认后自动恢复，产生恢复事件；也可手动重新武装（保留历史）。</li>
          <li><strong>版本变化：</strong>编辑生成 v2/v3，字段级 diff；旧版本运行/触发/恢复记录保留并标注版本；新版本冷却与解除计数重置、去重指纹含版本号，旧版本冷却与去重不再约束新版本。</li>
          <li><strong>调度：</strong>30s 规则在 09:31 逐笔模拟时点评估；1m 规则在 09:32–15:00 每分钟评估；日线/事件规则在 15:00 收盘后与后续事件日（12-23 16:00 公告、12-24 09:30 解禁）复核——事件日没有新行情时，行情条件会因数据过期降级而不是默默触发。</li>
          <li><strong>静默时段：</strong>时段内条件满足仍记录触发与指纹，但标记“仅记录不推送”，待静默结束后聚合查看。</li>
          <li><strong>回放沙箱：</strong>编辑器/任务详情可“试运行 / 历史回放”，在独立状态重放候选规则，输出触发次数、命中样本时间/actual/expected、数据不足数，不写生产 runLog/triggers/dedupe/cooldown；可放弃或采用为正式规则。</li>
          <li><strong>状态时间线与审计：</strong>记录 monitoring → pending → triggered → cooldown → recovered / inhibited / expired / paused 迁移（时间、版本、as-of、原因），任务详情与运行日志页可查看，并可导出完整审计 JSON（规则版本、运行、触发、恢复、故障、合规、通知、数据源健康）。</li>
        </ul>
      </section>
      <section class="card card-pad" style="margin-bottom:14px;">
        <h2 style="margin-top:0;">5. AI 角色与合规边界</h2>
        <ul>
          <li><strong>自然语言解析是确定性的规则匹配</strong>（关键词/正则/结构化抽取/组合切分），不是线上 LLM，不冒充自由理解；每次解析展示“我理解了什么 / 依据 / 假设与不确定点 / 不能确定的地方”，低置信或歧义要求澄清而不是硬猜。未来可接入 LLM 作为草稿生成器，但必须经过同一校验器与用户确认，引擎评估保持确定性、可复现。</li>
          <li><strong>合规拒答：</strong>输入“推荐买什么 / 帮我满仓 / 帮我下单 / 保证收益 / 预测明天涨跌”等，明确拒绝并记录合规事件，不生成交易或荐股规则、不执行下单。</li>
          <li><strong>不做什么：</strong>不提供个股推荐/买卖建议、不预测确定性涨跌、不做收益承诺/保本、不执行或模拟下单、不冒充实时行情或真实新闻源。</li>
          <li><strong>技术指标不直接给结论：</strong>KDJ/MACD/MA 仅作为提醒线索；高换手仅提示分歧加大；阈值可配置并注明板块涨跌停规则以交易所现行规则为准。</li>
        </ul>
      </section>
      <section class="card card-pad" style="margin-bottom:14px;">
        <h2 style="margin-top:0;">6. 运行方式、测试与已知边界</h2>
        <ul>
          <li><strong>运行：</strong>纯静态、相对路径、无外部 CDN/字体/运行时外网依赖；在目录下执行 <code>python3 -m http.server 8080</code> 后访问 <code>http://localhost:8080/</code> 即可（可部署于 GitHub Pages 子路径）。</li>
          <li><strong>测试：</strong><code>node tests/engine.test.mjs</code> 真跑引擎测试（NL 解析、指标、各类型触发、调度、去重、冷却、恢复、版本 diff、降级、解释、适配器）。</li>
          <li><strong>持久化：</strong>任务/版本/触发/运行/合规事件/故障注入保存在 localStorage（键 <code>${STORAGE_KEY}</code>）；顶部「重置演示数据」一键重建预置任务并重新回放至收盘；「回到开盘前」保留规则版本、清空运行记录从头回放。</li>
          <li><strong>已知边界：</strong>① 种子仅含 12 只观察股/12 指数/1 天分钟 K；② 30s 逐笔为模拟数据、事件/日历/热榜为合成演示（synthetic=true）；③ 无真实新闻公告源，事件类别匹配基于合成事件标题；④ 涨跌停为涨跌幅代理口径；⑤ 扶摇 REST + 托管 MCP 与同花顺 iFinD MCP 已由 data-access/ Node 适配层真实联调（6/6 通过），浏览器内 FuyaoAdapter 仅为规则回放预留、不读取 Key；⑥ 故障注入为本地模拟，不发起真实网络请求；⑦ 日线任务在 12-23/24 事件日无新行情，按设计自然进入数据过期降级。</li>
          <li><strong>免责声明：</strong>仅用于本次招聘评估与产品演示，不构成任何投资建议。所有真实数字均来自公开接口快照（2026-12-22，非实时），合成演示项已逐条标注。</li>
        </ul>
        <div class="suggestion-row"><button type="button" class="btn btn-small" data-action="selfcheck">运行内置自检</button><button type="button" class="btn btn-small" data-action="reset">重置演示数据</button><button type="button" class="btn btn-small" data-nav="#/logs">运行日志</button></div>
        ${scHtml}
        <details class="subpanel"><summary>Rule JSON Schema（统一任务模型）</summary><pre class="schema-pre">${esc(JSON.stringify(E.RULE_SCHEMA, null, 2))}</pre></details>
      </section>
      <section class="card card-pad" style="margin-bottom:14px;">
        <h2 style="margin-top:0;">7. 开源借鉴与产品取舍（显式标注来源）</h2>
        <ul>
          <li><strong>Alertmanager：</strong>pending → firing → resolved 生命周期、forCount 防抖、fingerprint 短 hash、静默/抑制（inhibited）语义；我们把它落在确定性规则引擎与通知中心，未实现真实 Alertmanager 接入。</li>
          <li><strong>PanWatch / freqtrade Protections：</strong>每日触发上限、过期时间、重复策略、交易时段/交易日全天控制、冷却与恢复确认；我们以本地 JSON 规则字段实现，所有渠道为本地模拟，不发真实消息。</li>
          <li><strong>radar：</strong>条件树 JSON + 封闭操作符校验、规则体检（冷却过短/阈值过宽/缺资料依赖/静默覆盖全天/条件重复/历史窗口不足）、独立回放沙箱、数据异常 fail-closed + inhibited 标记与降级率统计。</li>
          <li><strong>Sequoia-X / OpenBB：</strong>数据源适配层、取数前覆盖率/历史长度预检、源级健康表（状态/最后成功/as-of/降级率）、主备切换说明与全部失败 fail-closed；种子侧预检在浏览器内真实实现；真实扶摇 REST/托管 MCP 与 iFinD MCP 由 data-access/ Node 适配层真实验收 6/6，浏览器内 FuyaoAdapter 不读取 Key、不伪造。</li>
          <li><strong>UnusualVolumeDetector：</strong>“当日量 ≥ 前 20 日中位量 × N”中位量基线条件与模板，避免均值被极端成交量拉偏。</li>
          <li><strong>Grafana / qlib / lightweight-charts：</strong>no-data/error/stale 显式降级、PIT 与 as-of 口径、指标公式注册表、原生 SVG 图表与逐条件解释。</li>
          <li><strong>取舍：</strong>不做真实下单/荐股/预测/收益承诺；不做多用户后端、真实推送网关与实时行情；30 秒逐笔、事件/日历/热榜为明确标注的合成/模拟数据，不冒充真实源。</li>
        </ul>
      </section>
    </div>`;
}

/* =========================================================================
 * 主渲染
 * ========================================================================= */
function render() {
  if (!seed || !state) return;
  const route = getRoute();
  renderNav(route);
  renderControl();
  renderAsof();
  const app = $('#app');
  let html = '';
  switch (route.page) {
    case 'overview': html = renderOverview(); break;
    case 'new': html = renderNewPage(); break;
    case 'templates': html = renderTemplatesPage(); break;
    case 'edit': html = renderEditPage(route.arg); break;
    case 'tasks': html = renderTasksPage(); break;
    case 'task': html = renderTaskPage(route.arg); break;
    case 'notifications': html = renderNotificationsPage(); break;
    case 'logs': html = renderLogsPage(); break;
    case 'live': html = renderLivePage(); break;
    case 'health': html = renderHealthPage(); break;
    case 'about': html = renderAboutPage(); break;
    default: html = renderOverview();
  }
  app.innerHTML = html;
  document.title = `${({ overview: '总览', new: '新建监控', templates: '模板库', edit: '编辑规则', tasks: '监控任务', task: '任务详情', notifications: '通知中心', logs: '运行日志', live: '数据接入', health: '数据健康', about: '说明与边界' }[route.page] || '衡鉴')} · 衡鉴 · 投资监控与风险雷达`;
}

/* =========================================================================
 * 回放控制 / 自动播放
 * ========================================================================= */
function stepOnce() {
  if (state.cursor >= timeline.length - 1) { toast('已到最后一个可回放时点（2026-12-24 09:30）。可点击「回到开盘前」重放。', 'amber'); return; }
  const beforeTriggers = state.triggers.length;
  const res = E.stepClock(state, seed, { timeline });
  if (res.done) return;
  saveState();
  render();
  const newTriggers = state.triggers.slice(beforeTriggers);
  if (newTriggers.length) {
    const msg = `新触发 ${newTriggers.length} 条：${newTriggers.map((t) => `${t.taskName}（${t.timeLabel}）`).join('；')}`;
    announce(msg);
    toast(msg, 'red');
  } else {
    announce(`已推进至 ${E.fmtTime(res.slot.ts)}`);
  }
}
function startAutoplay() {
  if (state.cursor >= timeline.length - 1) { toast('已到末尾，请先回到开盘前再播放。', 'amber'); return; }
  ui.autoplay = true;
  render();
  let n = 0;
  autoTimer = setInterval(() => {
    if (!ui.autoplay) return;
    if (state.cursor >= timeline.length - 1) { stopAutoplay(true); return; }
    const beforeTriggers = state.triggers.length;
    const res = E.stepClock(state, seed, { timeline });
    n++;
    if (res.done) { stopAutoplay(true); return; }
    if (n % 8 === 0) saveState();
    render();
    if (state.triggers.length > beforeTriggers) {
      const nt = state.triggers.slice(beforeTriggers);
      announce(`新触发：${nt.map((t) => `${t.taskName} ${t.timeLabel}`).join('；')}`);
    }
  }, 150);
}
function stopAutoplay(save = true) {
  if (autoTimer) { clearInterval(autoTimer); autoTimer = null; }
  if (ui.autoplay) {
    ui.autoplay = false;
    if (save) saveState();
    render();
    announce('自动播放已暂停');
  }
}

/* =========================================================================
 * 编辑器变更处理
 * ========================================================================= */
function refreshLabelsInRule(rule) {
  const walk = (arr) => {
    for (const c of arr || []) {
      if (c.type === 'group') { walk(c.conditions); c.label = E.describeCondition(c); }
      else c.label = E.describeCondition(c);
    }
  };
  walk(rule.conditions);
}
function updateConditionLabelsDom(rule) {
  $$('[data-cond-label]').forEach((el) => {
    const id = el.dataset.condLabel;
    const cond = findCond(rule.conditions, id);
    if (cond) el.textContent = E.describeCondition(cond);
  });
}
function updateEditorPanels() {
  const ed = ui.editor;
  if (!ed || !ed.hasDraft || !ed.rule) return;
  const rule = ed.rule;
  refreshLabelsInRule(rule);
  const v = E.validateRule(rule, seed);
  const valEl = $('#editor-validation');
  if (valEl) valEl.innerHTML = validationHtml(v);
  const healthEl = $('#editor-health');
  if (healthEl) healthEl.innerHTML = ruleHealthHtml(E.checkRuleHealth(rule, seed));
  const sumEl = $('#editor-summary');
  if (sumEl) sumEl.innerHTML = editorSummaryHtml(rule);
  const jsonEl = $('#editor-json');
  if (jsonEl) jsonEl.textContent = JSON.stringify(rule, null, 2);
  updateConditionLabelsDom(rule);
  const saveBtn = $('#editor-save-btn');
  if (saveBtn) {
    if (v.valid) { saveBtn.removeAttribute('disabled'); saveBtn.removeAttribute('aria-disabled'); }
    else { saveBtn.setAttribute('disabled', 'disabled'); saveBtn.setAttribute('aria-disabled', 'true'); }
  }
  if (ed.mode === 'edit') {
    const task = taskById(ed.taskId);
    const diffEl = $('#editor-diff');
    if (diffEl && task) diffEl.innerHTML = diffListHtml(E.diffRules(E.getCurrentRule(task), rule));
  }
}
function rerenderEditorConditions() {
  const ed = ui.editor;
  if (!ed || !ed.hasDraft) return;
  refreshLabelsInRule(ed.rule);
  const el = $('#editor-conditions');
  if (el) el.innerHTML = renderConditionList(ed.rule);
  updateEditorPanels();
}
function parseTargetValue(v) {
  if (!v) return null;
  const [kind, code, name] = v.split('|');
  if (kind === 'market') return { kind: 'market', code: 'MARKET', name: '全市场' };
  if (kind === 'stock') {
    const st = seed.stocks[code];
    return { kind: 'stock', code, name: st ? st.name : name };
  }
  if (kind === 'index') return { kind: 'index', code, name };
  return null;
}
const NUMERIC_PARAMS = new Set(['windowSec', 'windowMin', 'period', 'fast', 'slow', 'days', 'rank', 'riseBy', 'withinMin', 'withinDays', 'offsetDays', 'limitPct']);
const NUMERIC_RULE_FIELDS = new Set(['cooldownMinutes', 'dedupeWindowMinutes', 'recoveryK', 'forCount', 'maxTriggersPerDay']);

function handleEditorChange(el) {
  const ed = ui.editor;
  if (!ed || !ed.hasDraft || !ed.rule) return;
  if (!el.closest('#editor-root')) return;
  const rule = ed.rule;
  const scope = el.dataset.editScope || 'field';
  if (el.dataset.edit === 'cond') {
    const condId = el.dataset.condId;
    const field = el.dataset.condField;
    const cond = findCond(rule.conditions, condId);
    if (!cond) return;
    if (field === 'type') {
      const newType = el.value;
      const schema = E.CONDITION_TYPES[newType];
      const def = TYPE_DEFAULTS[newType] || { op: '>=', th: 1, params: {} };
      const next = {
        id: cond.id, type: newType, target: cond.target || { kind: 'stock', code: '000158', name: '常山北明' },
        timeframe: def.tf || schema.timeframes[0], operator: def.op, threshold: E.deepClone(def.th), params: E.deepClone(def.params || {}),
      };
      next.label = E.describeCondition(next);
      replaceCond(rule.conditions, condId, next);
      rerenderEditorConditions();
      return;
    }
    if (field === 'target') {
      cond.target = parseTargetValue(el.value);
      refreshLabelsInRule(rule);
      updateConditionLabelsDom(rule);
      updateEditorPanels();
      return;
    }
    if (field === 'timeframe') {
      cond.timeframe = el.value;
      if (cond.type === 'fast_drop') {
        cond.params = cond.params || {};
        if (cond.timeframe === '30s') { delete cond.params.windowMin; cond.params.windowSec = cond.params.windowSec || 30; }
        else { delete cond.params.windowSec; cond.params.windowMin = cond.params.windowMin || 1; }
      }
      rerenderEditorConditions();
      return;
    }
    if (field === 'operator') { cond.operator = el.value; updateEditorPanels(); return; }
    if (field === 'threshold') {
      const schema = E.CONDITION_TYPES[cond.type] || {};
      if (schema.numeric) cond.threshold = el.value === '' ? '' : Number(el.value);
      else cond.threshold = el.value;
      updateEditorPanels();
      return;
    }
    if (field && field.startsWith('params.')) {
      const key = field.slice(7);
      cond.params = cond.params || {};
      if (el.dataset.paramNum === '1' || el.dataset.paramType === 'number' || NUMERIC_PARAMS.has(key)) {
        cond.params[key] = el.value === '' ? '' : Number(el.value);
      } else {
        cond.params[key] = el.value;
      }
      if (scope === 'structure' || (key === 'mode' && cond.type === 'hot_rank') || (key === 'category' && cond.type === 'event_calendar')) {
        rerenderEditorConditions();
      } else {
        updateEditorPanels();
      }
      return;
    }
    return;
  }
  const key = el.dataset.edit;
  if (key === 'name') { rule.name = el.value; updateEditorPanels(); return; }
  if (NUMERIC_RULE_FIELDS.has(key)) { rule[key] = el.value === '' ? '' : Number(el.value); updateEditorPanels(); return; }
  if (key === 'expiresAt') { rule.expiresAt = el.value.trim(); updateEditorPanels(); return; }
  if (key === 'repeatPolicy' || key === 'sessionOnly' || key === 'notifyChannel') { rule[key] = el.value; updateEditorPanels(); return; }
  if (key === 'dataSource') { rule.dataSource = el.value; render(); return; }
  if (key === 'quietEnabled') {
    rule.quietHours = rule.quietHours || { enabled: false, start: '22:00', end: '08:00' };
    rule.quietHours.enabled = el.checked;
    render();
    return;
  }
  if (key === 'quietStart' || key === 'quietEnd') {
    rule.quietHours = rule.quietHours || { enabled: false, start: '22:00', end: '08:00' };
    if (key === 'quietStart') rule.quietHours.start = el.value; else rule.quietHours.end = el.value;
    updateEditorPanels();
    return;
  }
}

function doParse(input) {
  const text = String(input || '').trim();
  ui.nlInput = text;
  if (!text) {
    toast('请输入监控描述，或点击示例快速填充。', 'amber');
    ui.parseResult = null;
    render();
    return;
  }
  const r = E.parseNaturalLanguage(text, seed);
  if (r.kind === 'refusal') {
    E.pushComplianceEvent(state, text, r, currentSlot()?.ts ?? null);
    ui.parseResult = r;
    saveState();
    announce(`合规拒答：${r.message}`);
    toast(`已明确拒答并记录合规事件（${r.code}）`, 'red');
    render();
    return;
  }
  ui.parseResult = r;
  const rule = E.deepClone(r.rule);
  refreshLabelsInRule(rule);
  ui.editor = { mode: 'new', hasDraft: true, rule, parsed: r };
  ui.sandbox = null;
  announce(`解析完成，置信度 ${Math.round(r.confidence * 100)}%${r.needsClarification ? '，存在需要澄清的内容' : ''}`);
  toast(r.needsClarification ? '已生成草稿：有需要澄清/补充的地方，请查看解析面板' : '已生成可编辑规则草稿，可保存为 v1', r.needsClarification ? 'amber' : 'green');
  render();
}

function manualDraft() {
  const rule = {
    id: 'draft', name: '新建监控规则', description: '手动创建', logic: 'AND',
    conditions: [], cooldownMinutes: 15, dedupeWindowMinutes: 120, recoveryK: 2,
    forCount: 1, maxTriggersPerDay: 0, expiresAt: '', repeatPolicy: 'every', sessionOnly: 'any', notifyChannel: 'inbox',
    quietHours: { enabled: false, start: '22:00', end: '08:00' }, dataSource: 'seed',
  };
  rule.conditions.push(defaultCondition(rule, 'fast_drop'));
  refreshLabelsInRule(rule);
  ui.editor = { mode: 'new', hasDraft: true, rule, parsed: null };
  ui.parseResult = null;
  ui.sandbox = null;
  render();
  announce('已创建手动草稿，可逐条件编辑');
}

function saveNewFromEditor() {
  const ed = ui.editor;
  if (!ed || !ed.hasDraft) return;
  refreshLabelsInRule(ed.rule);
  const res = E.saveNewTask(state, seed, ed.rule, { timeline });
  if (!res.ok) {
    toast(`校验未通过：${res.validation.errors[0]?.message || '请检查规则'}`, 'red');
    updateEditorPanels();
    return;
  }
  let checkMsg = '';
  let toastShownNotDue = false;
  if (state.cursor >= 0) {
    const rr = E.runTaskNow(state, seed, res.task.id, 'initial_check');
    if (rr.error) {
      checkMsg = `；未执行首次检查：${rr.error.slice(0, 80)}…`;
      announce(`已保存 v1；${rr.error}`);
      toast(`已保存「${res.task.name}」v1；${rr.error}`, 'amber');
      toastShownNotDue = true;
    } else if (rr.run) {
      checkMsg = `；首次检查：${resultLabel(rr.run.result)}（${rr.run.fingerprint ? rr.run.fingerprint.slice(0, 48) + '…' : (rr.run.explanation || '').slice(0, 40)}）`;
      if (rr.run.result === 'triggered') announce(`已保存 v1 并触发：${rr.run.explanation}`);
      else announce(`已保存 v1；首次检查：${resultLabel(rr.run.result)}`);
    } else { checkMsg = '；首次检查：未执行'; announce('已保存 v1；首次检查未执行'); }
  } else {
    announce('已保存 v1；当前开盘前，将在下一次推进时评估');
  }
  saveState();
  ui.editor = null;
  ui.sandbox = null;
  ui.parseResult = null;
  ui.nlInput = '';
  if (!toastShownNotDue) toast(`已保存「${res.task.name}」v1${checkMsg}`, 'green');
  navigate(`#/task/${encodeURIComponent(res.task.id)}`);
}

function saveEditFromEditor(taskId) {
  const ed = ui.editor;
  if (!ed || !ed.hasDraft) return;
  refreshLabelsInRule(ed.rule);
  const res = E.updateTaskRule(state, seed, taskId, ed.rule, { timeline });
  if (!res.ok) {
    toast(res.noChange ? '规则内容与当前版本一致，未生成新版本。' : `校验未通过：${res.validation.errors[0]?.message || '请检查规则'}`, res.noChange ? 'amber' : 'red');
    updateEditorPanels();
    return;
  }
  let checkMsg = '';
  let toastShownNotDue = false;
  if (state.cursor >= 0) {
    const rr = E.runTaskNow(state, seed, taskId, 'version_check');
    if (rr.error) {
      checkMsg = `；未执行版本检查：${rr.error.slice(0, 80)}…`;
      announce(`v${res.version} 已保存；${rr.error}`);
      toast(`已生成 v${res.version}；${rr.error}`, 'amber');
      toastShownNotDue = true;
    } else if (rr.run) {
      checkMsg = `；已按 v${res.version} 立即检查：${resultLabel(rr.run.result)}`;
      if (rr.run.result === 'triggered') announce(`v${res.version} 已生效并触发：${rr.run.explanation}`);
      else announce(`v${res.version} 已生效；立即检查：${resultLabel(rr.run.result)}`);
    } else { checkMsg = '；版本检查：未执行'; announce(`v${res.version} 已保存；版本检查未执行`); }
  } else {
    announce(`v${res.version} 已保存；当前开盘前`);
  }
  saveState();
  ui.editor = null;
  ui.sandbox = null;
  if (!toastShownNotDue) toast(`已生成 v${res.version}（${res.policy}）${checkMsg}`, 'green');
  navigate(`#/task/${encodeURIComponent(taskId)}`);
}

/* =========================================================================
 * 事件委托
 * ========================================================================= */
function onClick(ev) {
  const el = ev.target.closest('[data-action], [data-nav], [data-jump]');
  if (!el) return;
  if (el.dataset.nav) { ev.preventDefault(); navigate(el.dataset.nav); return; }
  const action = el.dataset.action;
  const taskId = el.dataset.taskId;
  switch (action) {
    case 'advance': stepOnce(); break;
    case 'rewind': {
      stopAutoplay(false);
      E.rewindToStart(state, seed);
      saveState(); render();
      toast('已回到开盘前：保留规则版本与合规记录，清空运行/触发/恢复记录，可重新回放。', 'info');
      announce('已回到开盘前');
      break;
    }
    case 'toggle-play': ui.autoplay ? stopAutoplay(true) : startAutoplay(); break;
    case 'reset': {
      stopAutoplay(false);
      state = E.createInitialState(seed, { runToClose: true, timeline });
      ui.editor = null; ui.parseResult = null; ui.nlInput = ''; ui.logs = { filter: 'all', taskId: 'all', limit: 30 }; ui.selfCheck = null;
      ui.sandbox = null; ui.templateCat = '全部'; ui.notifyFilter = 'all'; ui.notifyChannelFilter = 'all';
      saveState(); render();
      toast(`已重置演示数据：重建 ${state.tasks.length} 个预置任务并回放至 2026-12-22 收盘。`, 'green');
      announce('演示数据已重置');
      break;
    }
    case 'example': {
      const idx = Number(el.dataset.example);
      ui.nlInput = E.NL_EXAMPLES[idx] || '';
      doParse(ui.nlInput);
      break;
    }
    case 'parse-nl': doParse($('#nl-input')?.value || ''); break;
    case 'clear-nl': ui.nlInput = ''; ui.parseResult = null; ui.editor = { mode: 'new', hasDraft: false, rule: null, parsed: null }; ui.sandbox = null; render(); break;
    case 'manual-draft': manualDraft(); break;
    case 'apply-draft-edit': $('#editor-root')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); break;
    case 'go-compliance': ui.logs.filter = 'compliance'; ui.logs.taskId = 'all'; navigate('#/logs'); break;
    case 'add-cond': {
      if (!ui.editor?.hasDraft) break;
      const rule = ui.editor.rule;
      const gid = el.dataset.groupId;
      const nc = defaultCondition(rule, 'fast_drop');
      if (gid) { const g = findCond(rule.conditions, gid); if (g && g.type === 'group') g.conditions.push(nc); }
      else rule.conditions.push(nc);
      rerenderEditorConditions();
      break;
    }
    case 'add-group': {
      if (!ui.editor?.hasDraft) break;
      const rule = ui.editor.rule;
      const used = collectIds(rule);
      let ni = 1, gi = 1;
      const mintC = () => { while (used.has(`c${ni}`)) ni++; const id = `c${ni}`; used.add(id); return id; };
      while (used.has(`g${gi}`)) gi++;
      const gid = `g${gi}`; used.add(gid);
      const c1 = defaultCondition(rule, 'fast_drop'); c1.id = mintC();
      const c2 = defaultCondition(rule, 'turnover_rate'); c2.id = mintC();
      const g = { id: gid, type: 'group', logic: 'OR', conditions: [c1, c2] };
      g.label = E.describeCondition(g);
      rule.conditions.push(g);
      refreshLabelsInRule(rule);
      rerenderEditorConditions();
      break;
    }
    case 'remove-cond': {
      if (!ui.editor?.hasDraft) break;
      removeCond(ui.editor.rule, el.dataset.condId);
      rerenderEditorConditions();
      break;
    }
    case 'set-logic': {
      if (!ui.editor?.hasDraft) break;
      const rule = ui.editor.rule;
      const gid = el.dataset.groupId;
      if (gid) { const g = findCond(rule.conditions, gid); if (g && g.type === 'group') g.logic = el.dataset.logic; }
      else rule.logic = el.dataset.logic;
      rerenderEditorConditions();
      break;
    }
    case 'save-new': saveNewFromEditor(); break;
    case 'save-edit': saveEditFromEditor(taskId || ui.editor?.taskId); break;
    case 'cancel-edit': ui.editor = null; navigate(`#/task/${encodeURIComponent(taskId || ui.editor?.taskId || '')}`); break;
    case 'edit-task': ui.editor = null; ui.sandbox = null; navigate(`#/edit/${encodeURIComponent(taskId)}`); break;
    case 'run-now': {
      const rr = E.runTaskNow(state, seed, taskId, 'manual_check');
      if (rr.error) { toast(rr.error, 'amber'); announce(rr.error); break; }
      saveState(); render();
      const msg = `立即检查（${rr.run.timeLabel}）：${resultLabel(rr.run.result)} — ${rr.run.explanation}`;
      announce(msg);
      toast(`立即检查：${resultLabel(rr.run.result)}（${rr.run.taskName}）`, rr.run.result === 'triggered' ? 'red' : rr.run.result === 'degraded' ? 'amber' : 'info');
      break;
    }
    case 'template-filter': ui.templateCat = el.dataset.cat || '全部'; render(); break;
    case 'template-use':
    case 'template-use-sandbox': {
      const tpl = E.TEMPLATES.find((t) => t.id === el.dataset.templateId);
      if (!tpl) break;
      const rule = E.deepClone(tpl.rule);
      E.normalizeRuleDefaults(rule);
      E.refreshRuleLabels(rule);
      ui.editor = { mode: 'new', hasDraft: true, rule, parsed: null };
      ui.parseResult = null; ui.nlInput = ''; ui.sandbox = null;
      if (action === 'template-use-sandbox') {
        ui.sandbox = { scope: 'editor', result: E.replayRule(E.deepClone(rule), seed, { timeline }) };
      }
      announce(`已把模板「${tpl.name}」带入新建向导草稿（尚未生效）`);
      toast(`已带入模板「${tpl.name}」到新建向导草稿，需检查并手动保存后才生效`, 'green');
      navigate('#/new');
      break;
    }
    case 'sandbox-editor': {
      if (!ui.editor?.hasDraft || !ui.editor.rule) { toast('请先解析/创建规则草稿，再试运行。', 'amber'); break; }
      refreshLabelsInRule(ui.editor.rule);
      const result = E.replayRule(E.deepClone(ui.editor.rule), seed, { timeline });
      ui.sandbox = { scope: 'editor', result };
      render();
      toast(result.ok ? `沙箱回放完成：触发 ${result.triggerCount} 次，数据不足 ${result.insufficientCount} 次（未写入生产状态）` : `无法试运行：${result.error}`, result.ok ? 'info' : 'amber');
      announce(result.ok ? `沙箱回放完成，触发 ${result.triggerCount} 次` : '沙箱回放失败');
      break;
    }
    case 'sandbox-task': {
      const task = taskById(taskId);
      if (!task) break;
      const result = E.replayRule(E.deepClone(E.getCurrentRule(task)), seed, { timeline });
      ui.sandbox = { scope: 'task', taskId, result };
      render();
      toast(result.ok ? `沙箱回放完成：触发 ${result.triggerCount} 次，数据不足 ${result.insufficientCount} 次（未写入生产状态）` : `无法试运行：${result.error}`, result.ok ? 'info' : 'amber');
      announce(result.ok ? `沙箱回放完成，触发 ${result.triggerCount} 次` : '沙箱回放失败');
      break;
    }
    case 'sandbox-discard': ui.sandbox = null; render(); toast('已放弃沙箱回放结果，未写入生产状态', 'info'); break;
    case 'sandbox-adopt': {
      const sb = ui.sandbox;
      if (!sb || !sb.result?.ok) break;
      if (sb.scope === 'editor' && ui.editor?.hasDraft) {
        if (ui.editor.mode === 'edit') saveEditFromEditor(ui.editor.taskId);
        else saveNewFromEditor();
      } else if (sb.scope === 'task') {
        const rule = E.deepClone(sb.result.rule);
        rule.name = `${rule.name || '规则'} · 沙箱采用`;
        const res = E.saveNewTask(state, seed, rule, { timeline, note: '由沙箱回放采用为正式规则 v1' });
        if (!res.ok) { toast(`校验未通过：${res.validation.errors[0]?.message || '请检查规则'}`, 'red'); break; }
        ui.sandbox = null; saveState();
        toast(`已把沙箱规则采用为新任务「${res.task.name}」v1`, 'green');
        announce('沙箱规则已采用为正式任务');
        navigate(`#/task/${encodeURIComponent(res.task.id)}`);
      }
      break;
    }
    case 'notify-filter': ui.notifyFilter = el.dataset.filter || 'all'; render(); break;
    case 'notify-read': E.markNotificationRead(state, el.dataset.notifyId, true); saveState(); render(); break;
    case 'notify-unread': E.markNotificationRead(state, el.dataset.notifyId, false); saveState(); render(); break;
    case 'notify-mute': E.toggleNotificationMute(state, el.dataset.notifyId); saveState(); render(); break;
    case 'notify-all-read': { const c = E.markAllNotificationsRead(state); saveState(); render(); toast(`已将 ${c} 条通知标为已读`, 'green'); break; }
    case 'send-test-notify': {
      const ch = $('#test-channel')?.value || ui.notifyChannel || 'inbox';
      ui.notifyChannel = ch;
      const n = E.sendTestNotification(state, seed, ch);
      saveState(); render();
      toast(`已发送测试通知（${E.CHANNEL_LABELS[ch]}，${n.deliveryLabel}，编号 ${n.id}）`, 'green');
      announce(`已发送测试通知，${n.deliveryLabel}`);
      break;
    }
    case 'export-audit': {
      const data = E.buildAuditExport(state, seed);
      window.__lastAuditExport = data;
      const json = JSON.stringify(data, null, 2);
      try {
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = `hengjian_audit_${seed.meta.as_of}.json`;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1500);
      } catch (e) { /* fallback: window.__lastAuditExport 仍可检查 */ }
      toast(`已导出完整审计 JSON：${data.rules.length} 条规则 / ${data.runs.length} 条运行 / ${data.triggers.length} 条触发 / ${data.recoveries.length} 条恢复 / ${data.notifications.length} 条通知 / ${data.transitions.length} 条状态迁移`, 'green');
      announce('已导出完整审计 JSON');
      break;
    }
    case 'pause-task': E.pauseTask(state, seed, taskId); saveState(); render(); toast('任务已暂停调度（保留状态与历史）', 'info'); announce('任务已暂停'); break;
    case 'resume-task': E.resumeTask(state, seed, taskId); saveState(); render(); toast('任务已恢复调度', 'green'); announce('任务已恢复调度'); break;
    case 'rearm-task': E.rearmTask(state, seed, taskId); saveState(); render(); toast('已手动重新武装：清除冷却/恢复计数，历史记录保留', 'green'); announce('任务已重新武装'); break;
    case 'view-task-logs': ui.logs.filter = 'runs'; ui.logs.taskId = taskId; ui.logs.limit = 40; navigate('#/logs'); break;
    case 'log-filter': ui.logs.filter = el.dataset.filter; ui.logs.limit = 30; render(); break;
    case 'load-more': ui.logs.limit += 30; render(); break;
    case 'fault-retry': E.recheckFaults(state, seed); saveState(); render(); toast('已按当前回放时点重新探测（模拟拉取）', 'info'); announce('已重新探测数据健康'); break;
    case 'fault-clear': E.resetFaults(state, seed); saveState(); render(); toast('已清除全部故障注入，数据恢复当前时点真实状态', 'green'); announce('故障注入已清除'); break;
    case 'fault-switch': {
      state.faults = E.defaultFaults();
      state.settings.dataSourceMode = 'seed';
      E.recheckFaults(state, seed); saveState(); render();
      toast('已清除注入并切源：使用公开接口种子兜底（未配置 FUYAO_API_KEY，不伪造扶摇数据）', 'green');
      announce('已切源到公开接口种子');
      break;
    }
    case 'fault-wait': {
      state.settings.freshnessMin = Number(state.settings.freshnessMin || 30) + 60;
      E.recheckFaults(state, seed); saveState(); render();
      toast(`新鲜度阈值已放宽至 ${state.settings.freshnessMin} 分钟（延长等待）`, 'info');
      announce(`新鲜度阈值已调整为 ${state.settings.freshnessMin} 分钟`);
      break;
    }
    case 'fault-ignore': {
      state.settings.ackDegraded = E.fmtTime(nowTs());
      saveState(); render();
      toast('已记录“忽略本次降级”：健康检查、任务降级标记与日志仍保留，仅表示已知悉。', 'amber');
      announce('已记录忽略降级');
      break;
    }
    case 'check-fuyao': {
      const st = new E.FuyaoAdapter().status();
      toast(`扶摇适配器：${st.mode} — ${st.detail}`, 'info');
      announce(`扶摇适配器状态：${st.mode}`);
      break;
    }
    case 'selfcheck': {
      ui.selfCheck = E.runBuiltinSelfCheck(seed);
      render();
      toast(ui.selfCheck.ok ? `内置自检全部通过（${ui.selfCheck.checks.length} 项）` : '内置自检存在失败项，请查看结果', ui.selfCheck.ok ? 'green' : 'red');
      announce(ui.selfCheck.ok ? '内置自检全部通过' : '内置自检失败');
      break;
    }
    default: break;
  }
}

function onChange(ev) {
  const el = ev.target;
  if (el.matches('[data-notify-channel-filter]')) { ui.notifyChannelFilter = el.value; render(); return; }
  if (el.matches('[data-test-channel]')) { ui.notifyChannel = el.value; return; }
  if (el.matches('[data-jump-select]')) {
    const target = Number(el.value);
    if (!Number.isFinite(target) || el.value === '') return;
    if (target <= state.cursor) { render(); return; }
    const before = state.triggers.length;
    E.advanceToSlot(state, seed, target, { timeline });
    saveState(); render();
    const nt = state.triggers.slice(before);
    if (nt.length) {
      const msg = `推进至 ${E.fmtTime(state.cursor >= 0 ? timeline[state.cursor].ts : nowTs())}：新增 ${nt.length} 条触发（${nt.map((t) => t.taskName).join('、')}）`;
      announce(msg); toast(msg, 'red');
    } else {
      announce(`已推进至 ${state.cursor >= 0 ? timeline[state.cursor].label : ''}`);
    }
    return;
  }
  if (el.matches('[data-fault]')) {
    const key = el.dataset.fault;
    let value;
    if (el.type === 'checkbox') value = el.checked;
    else if (key === 'conflictDeviationPct') value = Number(el.value);
    else value = el.value;
    const patch = { [key]: value };
    if (key === 'conflictDeviationPct') { patch.conflict = true; patch.conflictDeviationPct = value; }
    const health = E.setFault(state, seed, patch);
    saveState(); render();
    const msg = `故障注入更新：${health.label} — ${health.detail}`;
    toast(msg, health.status === 'healthy' ? 'green' : 'amber');
    announce(msg);
    return;
  }
  if (el.matches('[data-setting]')) {
    const key = el.dataset.setting;
    const val = Number(el.value);
    if (!Number.isFinite(val) || val <= 0) { render(); return; }
    state.settings[key] = val;
    if (key === 'conflictThresholdPct') state.faults.conflictThresholdPct = val;
    E.recheckFaults(state, seed);
    saveState(); render();
    toast(`已更新设置：${key} = ${val}，并按当前时点重新探测`, 'info');
    announce(`设置已更新：${key} ${val}`);
    return;
  }
  if (el.matches('[data-log-task]')) {
    ui.logs.taskId = el.value; ui.logs.limit = 30; render(); return;
  }
  if (el.closest('#editor-root')) {
    if (el.matches('select, input[type="checkbox"], input[type="radio"]')) handleEditorChange(el);
  }
}

function onInput(ev) {
  const el = ev.target;
  if (el.id === 'nl-input') { ui.nlInput = el.value; return; }
  if (el.closest && el.closest('#editor-root') && el.matches('input[data-edit]') && !['checkbox', 'radio', 'file'].includes(el.type)) {
    handleEditorChange(el);
  }
}

/* =========================================================================
 * 启动
 * ========================================================================= */
function attachEvents() {
  document.addEventListener('click', onClick);
  document.addEventListener('change', onChange);
  document.addEventListener('input', onInput);
  window.addEventListener('hashchange', () => {
    stopAutoplay(false);
    const r = getRoute();
    if (r.page !== 'new' && r.page !== 'edit') ui.editor = null;
    if (r.page !== 'new') { ui.parseResult = null; ui.nlInput = ''; }
    if (ui.sandbox) {
      if (ui.sandbox.scope === 'editor' && r.page !== 'new' && r.page !== 'edit') ui.sandbox = null;
      if (ui.sandbox.scope === 'task' && r.page !== 'task') ui.sandbox = null;
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
    render();
  });
}

function buildOptions() {
  STOCK_OPTIONS = Object.values(seed.stocks).map((s) => {
    const b = E.boardOf(s.code, s.name);
    return { value: `stock|${s.code}|${s.name}`, label: `${s.name}（${s.code}）· ${b.label} ${b.limitPct}%` };
  });
  INDEX_OPTIONS = Object.keys(seed.indices).map((name) => ({ value: `index|${seed.indices[name].code}|${name}`, label: `${name}（指数 ${seed.indices[name].code}）` }));
}

async function boot() {
  try {
    const res = await fetch('./data/market_seed.json', { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    seed = await res.json();
  } catch (e) {
    $('#app').innerHTML = `<div class="boot-card"><h1>种子数据加载失败</h1><p>无法读取 <code>./data/market_seed.json</code>：${esc(e.message)}。请通过本地 HTTP 服务器打开（例如 <code>python3 -m http.server 8080</code>），不要直接双击 file:// 打开。</p></div>`;
    return;
  }
  // 真实接口快照（扶摇 + iFinD）与验收入口：读取失败不影响主演示，页面会显式提示缺失。
  try {
    const lr = await fetch('./data/live_snapshot.json', { cache: 'no-store' });
    if (lr.ok) live = await lr.json();
  } catch (e) { live = null; }
  try {
    const vr = await fetch('./data/data_access_verification.json', { cache: 'no-store' });
    if (vr.ok) liveCheck = await vr.json();
  } catch (e) { liveCheck = null; }
  timeline = E.buildTimeline(seed);
  radarCache = E.computeRiskRadar(seed);
  buildOptions();
  loadState();
  attachEvents();
  if (!location.hash) location.hash = '#/overview';
  render();
}

boot();
