const fs = require('fs');
const path = require('path');
let playwright;
try { playwright = require('playwright'); } catch (e) { playwright = require('/tmp/aime-tools/node_modules/playwright'); }
const { chromium } = playwright;

const URL = process.argv[2] || 'http://localhost:8765/';
const OUT = process.argv[3] || path.join(__dirname, '..', 'screenshots');
const PROJECT_SHOTS = OUT;
fs.mkdirSync(OUT, { recursive: true });
const report = { console: [], pageErrors: [], failedRequests: [], steps: [], desktop: {}, mobile: {} };

(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    args: ['--no-sandbox'],
  });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) report.console.push(`[${m.type()}] ${m.text()}`); });
  page.on('pageerror', (e) => report.pageErrors.push(e.message));
  page.on('requestfailed', (r) => report.failedRequests.push(`${r.url()} :: ${r.failure()?.errorText}`));
  const step = (name, ok, detail = '') => { report.steps.push({ name, ok: !!ok, detail: String(detail).slice(0, 240) }); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ' — ' + String(detail).slice(0, 160) : ''}`); };
  const shot = async (name, fullPage = false) => {
    const p = path.join(OUT, name + '.png');
    await page.screenshot({ path: p, fullPage });
    if (PROJECT_SHOTS) { fs.mkdirSync(PROJECT_SHOTS, { recursive: true }); fs.copyFileSync(p, path.join(PROJECT_SHOTS, name + '.png')); }
    return p;
  };
  const overflow = async () => page.evaluate(() => ({ innerWidth: window.innerWidth, scrollWidth: document.documentElement.scrollWidth, overflowX: document.documentElement.scrollWidth > window.innerWidth + 1 }));

  await page.goto(URL, { waitUntil: 'networkidle', timeout: 45000 });
  await page.waitForTimeout(700);
  step('页面加载 title 含衡鉴', (await page.title()).includes('衡鉴'), await page.title());
  step('无 pageerror', report.pageErrors.length === 0, report.pageErrors.join(' | '));
  step('无 console error/warning', report.console.length === 0, report.console.join(' | '));
  let m = await overflow();
  report.desktop.overview = m;
  step('桌面 1440 无横向溢出', !m.overflowX, JSON.stringify(m));
  step('首屏有 h1', (await page.locator('h1').count()) > 0, await page.locator('h1').first().innerText());
  step('首屏任务矩阵行=12', (await page.locator('.task-row').count()) === 12, await page.locator('.task-row').count());
  step('首屏触发清单非空', (await page.locator('.event-item').count()) >= 5, await page.locator('.event-item').count());
  step('aria-live 区域与语义标签存在', await page.evaluate(() => !!document.querySelector('#live-region[aria-live]') && !!document.querySelector('header') && !!document.querySelector('nav[aria-label]') && !!document.querySelector('main')));
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  const focusInfo = await page.evaluate(() => ({ tag: document.activeElement && document.activeElement.tagName, text: (document.activeElement && (document.activeElement.getAttribute('aria-label') || document.activeElement.textContent || '')).trim().slice(0, 30) }));
  step('键盘 Tab 可达交互元素', focusInfo.tag && focusInfo.tag !== 'BODY', JSON.stringify(focusInfo));
  await shot('desktop_overview');
  await page.screenshot({ path: path.join(OUT, 'desktop_overview_full.png'), fullPage: true });

  // Task detail T01 (1m 急跌 + recovery)
  await page.locator('.task-row').filter({ hasText: '常山北明 · 1分钟急跌' }).first().click();
  await page.waitForTimeout(400);
  step('进入 T01 任务详情', (await page.locator('h1').innerText()).includes('常山北明'), await page.locator('h1').innerText());
  step('任务详情有逐条件解释表', (await page.locator('.leaf-table').count()) >= 1, await page.locator('.leaf-table').count());
  step('任务详情有 SVG 图表', (await page.locator('.chart-svg').count()) >= 1, await page.locator('.chart-svg').count());
  step('版本历史显示 v1', (await page.locator('.version-item').count()) >= 1, await page.locator('.version-item').count());
  await shot('desktop_task_detail');
  await page.screenshot({ path: path.join(OUT, 'desktop_task_detail_full.png'), fullPage: true });

  // New wizard: parse example
  await page.locator('.nav-tab', { hasText: '新建监控' }).click();
  await page.waitForTimeout(300);
  step('进入新建监控页', (await page.locator('#nl-input').count()) === 1);
  await page.locator('.example-chip').nth(3).click(); // KDJ死叉 + MACD连续2日为负
  await page.waitForTimeout(400);
  step('示例解析出草稿', (await page.locator('#parse-result-panel').count()) === 1, await page.locator('.understood-list').innerText());
  step('解析面板展示依据/假设', (await page.locator('.basis-item').count()) >= 1 && (await page.locator('.assume-list').count()) >= 1);
  step('草稿编辑器出现', (await page.locator('#editor-root #editor-conditions').count()) === 1);
  step('草稿校验通过', (await page.locator('#editor-validation .validation-box.ok').count()) === 1, await page.locator('#editor-validation').innerText());
  step('编辑器展示规则体检面板', (await page.locator('#editor-health .health-report').count()) === 1 && (await page.locator('#editor-health').innerText()).includes('规则体检'), (await page.locator('#editor-health').innerText()).slice(0, 100));
  step('编辑器展示 forCount/上限/过期/时段字段', await page.evaluate(() => {
    const root = document.querySelector('#editor-root');
    return !!root.querySelector('[data-edit="forCount"]') && !!root.querySelector('[data-edit="maxTriggersPerDay"]') && !!root.querySelector('[data-edit="expiresAt"]') && !!root.querySelector('[data-edit="repeatPolicy"]') && !!root.querySelector('[data-edit="sessionOnly"]');
  }));
  const prodBeforeSandbox = await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('hengjian_monitor_state_v1')); return JSON.stringify({ t: s.tasks.length, tr: s.triggers.length, r: s.runs.length, d: Object.keys(s.dedupe).length }); });
  await page.locator('[data-action="sandbox-editor"]').click();
  await page.waitForTimeout(450);
  step('沙箱回放输出触发次数与样本（不写生产）', (await page.locator('#sandbox-panel .sandbox-result').count()) === 1 && (await page.locator('#sandbox-panel').innerText()).includes('回放触发'), (await page.locator('#sandbox-panel').innerText()).slice(0, 120));
  step('沙箱回放不修改生产 runLog/triggers/dedupe', await page.evaluate((before) => { const s = JSON.parse(localStorage.getItem('hengjian_monitor_state_v1')); const now = JSON.stringify({ t: s.tasks.length, tr: s.triggers.length, r: s.runs.length, d: Object.keys(s.dedupe).length }); return now === before; }, prodBeforeSandbox));
  await page.locator('#sandbox-panel [data-action="sandbox-discard"]').first().click();
  await page.waitForTimeout(250);
  step('放弃沙箱后关闭结果面板', (await page.locator('#sandbox-panel').count()) === 0);
  await shot('desktop_wizard');
  await page.screenshot({ path: path.join(OUT, 'desktop_wizard_full.png'), fullPage: true });

  // Edit threshold + add condition then save as v1
  const thInput = page.locator('#editor-conditions input[data-cond-field="threshold"]').first();
  await thInput.fill('21');
  await page.waitForTimeout(200);
  step('编辑阈值后条件标签刷新', (await page.locator('#editor-conditions [data-cond-label]').nth(1).innerText()).includes('21'), await page.locator('#editor-conditions [data-cond-label]').nth(1).innerText());
  await page.locator('[data-action="add-cond"]').first().click();
  await page.waitForTimeout(200);
  step('添加条件后条件数=3', (await page.locator('#editor-conditions .cond-card').count()) === 3, await page.locator('#editor-conditions .cond-card').count());
  // delete newly added to keep rule simple? keep it and see save (3 conditions, default fast_drop 000158) -> will fail at close? initial check at 15:00 close val fail -> monitoring; okay
  await page.locator('#editor-save-btn').click();
  await page.waitForTimeout(600);
  step('保存 v1 后进入任务详情', (await page.url()).includes('#/task/'), await page.url());
  step('新任务出现在任务列表(13)', (await page.evaluate(() => JSON.parse(localStorage.getItem('hengjian_monitor_state_v1')).tasks.length)) === 13);
  step('保存产生初始检查运行记录', (await page.locator('.run-item').count()) >= 1, await page.locator('.run-item').count());
  await shot('desktop_task_new');

  // Compliance refusal
  await page.locator('.nav-tab', { hasText: '新建监控' }).click();
  await page.waitForTimeout(300);
  await page.locator('#nl-input').fill('推荐买什么股票，帮我满仓');
  await page.locator('[data-action="parse-nl"]').click();
  await page.waitForTimeout(400);
  step('合规输入显示拒答', (await page.locator('.refusal-box').count()) === 1, await page.locator('.refusal-box').innerText());
  step('合规事件已记录', (await page.evaluate(() => JSON.parse(localStorage.getItem('hengjian_monitor_state_v1')).complianceEvents.length)) === 1);
  await shot('desktop_refusal');
  await page.locator('.nav-tab', { hasText: '运行日志' }).click();
  await page.waitForTimeout(300);
  await page.locator('[data-action="log-filter"][data-filter="compliance"]').click();
  await page.waitForTimeout(250);
  step('日志页合规事件可见', (await page.locator('.compliance-item').count()) === 1);
  await page.locator('[data-action="log-filter"][data-filter="all"]').click();
  await page.waitForTimeout(250);
  await page.locator('[data-action="export-audit"]').first().click();
  await page.waitForTimeout(350);
  step('导出完整审计 JSON（规则/运行/触发/通知/状态迁移/合规/数据源）', await page.evaluate(() => {
    const d = window.__lastAuditExport;
    return !!d && d.exportType === 'hengjian_audit_export' && Array.isArray(d.rules) && d.rules.length >= 13 && Array.isArray(d.runs) && Array.isArray(d.triggers) && Array.isArray(d.recoveries) && Array.isArray(d.transitions) && d.transitions.length >= 1 && Array.isArray(d.notifications) && d.notifications.length >= 1 && Array.isArray(d.complianceEvents) && d.complianceEvents.length === 1 && d.health.sources.length >= 3;
  }));
  await page.locator('[data-action="log-filter"][data-filter="timeline"]').first().click();
  await page.waitForTimeout(250);
  step('运行日志页状态时间线可见', (await page.locator('.tl-item').count()) >= 1 && (await page.locator('.tl-body').first().innerText()).includes('→'));
  await page.locator('[data-action="log-filter"][data-filter="all"]').click();
  await page.waitForTimeout(250);
  await shot('desktop_logs');

  // Edit T03 version diff
  await page.locator('.nav-tab', { hasText: '监控任务' }).click();
  await page.waitForTimeout(300);
  await page.locator('.task-card').filter({ hasText: '中际旭创 · 单日跌幅≥5%' }).locator('[data-action="edit-task"]').click();
  await page.waitForTimeout(350);
  step('进入编辑页', (await page.url()).includes('#/edit/'), await page.url());
  await page.locator('#editor-root input[data-edit="cooldownMinutes"]').fill('45');
  await page.locator('#editor-root input[data-cond-field="threshold"]').first().fill('-8');
  await page.waitForTimeout(250);
  step('编辑页实时 diff 预览', (await page.locator('#editor-diff li').count()) >= 2, await page.locator('#editor-diff').innerText());
  await page.locator('#editor-save-btn').click();
  await page.waitForTimeout(600);
  step('保存生成 v2', (await page.locator('.version-item').count()) === 2, await page.locator('.version-item').count());
  step('v2 触发且 v1 记录保留', await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('hengjian_monitor_state_v1'));
    const tr = s.triggers.filter(t => t.taskId === 'T03');
    return tr.some(t => t.ruleVersion === 1) && tr.some(t => t.ruleVersion === 2);
  }));
  step('版本事件已记录', await page.evaluate(() => JSON.parse(localStorage.getItem('hengjian_monitor_state_v1')).events.some(e => e.type === 'version_updated' && e.taskId === 'T03')));
  await shot('desktop_task_v2');

  // Health + fault injection
  await page.locator('.nav-tab', { hasText: '数据健康' }).click();
  await page.waitForTimeout(300);
  await page.locator('input[data-fault="stale"]').check();
  await page.waitForTimeout(350);
  step('stale 注入后健康条降级', (await page.locator('.healthbar.tone-stale').count()) >= 1, await page.locator('.healthbar .health-label').first().innerText());
  step('stale 注入后任务卡变降级', await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('hengjian_monitor_state_v1'));
    const t03 = s.tasks.find(t => t.id === 'T03');
    return t03 && t03.lastDegraded && t03.lastDegraded.type === 'stale';
  }));
  step('stale 注入生成数据健康提醒（inhibited/健康）', await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('hengjian_monitor_state_v1'));
    return s.notifications.some(n => n.category === 'data_health' && n.deliveryStatus === 'active') && s.tasks.some(t => t.inhibited === true);
  }));
  step('源级健康表含主源/备源/last-known 与 fail-closed', (await page.locator('.source-table tbody tr').count()) >= 3 && (await page.locator('.failclosed-box').innerText()).includes('FAIL_CLOSED'));
  await shot('desktop_health');
  await page.locator('input[data-fault="stale"]').uncheck();
  await page.waitForTimeout(300);
  step('清除 stale 后健康恢复', (await page.locator('.healthbar.tone-ok').count()) >= 1);
  step('stale 清除后数据健康提醒标记 resolved', await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('hengjian_monitor_state_v1'));
    return s.notifications.some(n => n.category === 'data_health') && !s.notifications.some(n => n.category === 'data_health' && n.deliveryStatus === 'active');
  }));
  await page.locator('input[data-fault="conflict"]').check();
  await page.waitForTimeout(300);
  step('conflict 注入后健康冲突', (await page.locator('.healthbar.tone-conflict').count()) >= 1);
  await page.locator('[data-action="fault-clear"]').click();
  await page.waitForTimeout(300);
  step('清除注入后健康恢复', (await page.locator('.healthbar.tone-ok').count()) >= 1);

  // Timeline controls: rewind, advance, jump, autoplay
  await page.locator('.nav-tab', { hasText: '总览' }).click();
  await page.waitForTimeout(250);
  await page.locator('[data-action="rewind"]').click();
  await page.waitForTimeout(350);
  step('回到开盘前后 cursor=-1', await page.evaluate(() => JSON.parse(localStorage.getItem('hengjian_monitor_state_v1')).cursor === -1));
  await page.locator('[data-action="advance"]').click();
  await page.waitForTimeout(300);
  step('推进 1 时点 cursor=0', await page.evaluate(() => JSON.parse(localStorage.getItem('hengjian_monitor_state_v1')).cursor === 0));
  await page.locator('[data-jump-select]').selectOption({ index: 2 });
  await page.waitForTimeout(400);
  step('快捷跳到 09:31:15 触发 T02', await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('hengjian_monitor_state_v1'));
    return s.cursor >= 5 && s.triggers.some(t => t.taskId === 'T02');
  }));
  await shot('desktop_overview_replay');
  // autoplay for a short while then pause
  await page.locator('[data-action="toggle-play"]').click();
  await page.waitForTimeout(900);
  const cAfter = await page.evaluate(() => JSON.parse(localStorage.getItem('hengjian_monitor_state_v1')).cursor);
  await page.locator('[data-action="toggle-play"]').click();
  await page.waitForTimeout(300);
  step('自动播放推进了时点并可暂停', cAfter > 5, `cursor=${cAfter}`);

  // Reset data
  await page.locator('[data-action="reset"]').click();
  await page.waitForTimeout(500);
  step('重置演示数据恢复 12 任务', await page.evaluate(() => JSON.parse(localStorage.getItem('hengjian_monitor_state_v1')).tasks.length === 12));
  step('重置后 cursor 在收盘', await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('hengjian_monitor_state_v1')); return s.cursor >= 250;
  }));

  // P0: look-ahead guard + T12 pending
  await page.locator('[data-action="rewind"]').click();
  await page.waitForTimeout(300);
  await page.locator('[data-jump-select]').selectOption({ index: 1 }); // 09:31:15
  await page.waitForTimeout(400);
  step('T12 pending 防抖：09:31:15 待确认 1/2 不触发', await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('hengjian_monitor_state_v1'));
    const t = s.tasks.find(x => x.id === 'T12');
    return t && t.stateFlag === 'pending' && t.pendingCount === 1 && s.triggers.filter(x => x.taskId === 'T12').length === 0 && s.transitions.some(x => x.taskId === 'T12' && x.to === 'pending');
  }));
  await page.locator('[data-jump-select]').selectOption({ index: 2 }); // 09:32
  await page.waitForTimeout(400);
  step('T12 连续第2次满足后 09:31:18 转触发', await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('hengjian_monitor_state_v1'));
    return s.triggers.some(x => x.taskId === 'T12') && s.transitions.some(x => x.taskId === 'T12' && x.from === 'pending' && x.to === 'triggered');
  }));
  await page.locator('.nav-tab', { hasText: '监控任务' }).click();
  await page.waitForTimeout(300);
  const t03Before = await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('hengjian_monitor_state_v1'));
    return JSON.stringify({ tr: s.triggers.filter(x => x.taskId === 'T03').length, runs: s.runs.filter(x => x.taskId === 'T03').length });
  });
  await page.locator('.task-card').filter({ hasText: '中际旭创 · 单日跌幅≥5%' }).locator('[data-action="run-now"]').click();
  await page.waitForTimeout(400);
  step('P0 未来函数修复：09:32 手动检查 T03 拒绝并提示非调度时点', (await page.locator('.toast.tone-amber').last().innerText()).includes('非调度时点') && await page.evaluate((before) => {
    const s = JSON.parse(localStorage.getItem('hengjian_monitor_state_v1'));
    const now = JSON.stringify({ tr: s.triggers.filter(x => x.taskId === 'T03').length, runs: s.runs.filter(x => x.taskId === 'T03').length });
    return now === before && !s.triggers.some(x => x.taskId === 'T03');
  }, t03Before));
  await shot('desktop_pending_lookahead');

  // Template library
  await page.locator('.nav-tab', { hasText: '模板库' }).click();
  await page.waitForTimeout(350);
  step('模板库展示 10+ 模板（含 why/limitations/notAdvice）', (await page.locator('.template-card').count()) >= 12 && await page.evaluate(() => {
    const c = document.querySelector('.template-card');
    return c && c.textContent.includes('为什么关注') && c.textContent.includes('局限与口径') && c.textContent.includes('不是买卖建议');
  }));
  step('模板库含 forCount=2 模板与量能中位量模板', await page.evaluate(() => [...document.querySelectorAll('.template-card')].some(c => c.textContent.includes('forCount 2')) && [...document.querySelectorAll('.template-card')].some(c => c.textContent.includes('中位量'))));
  await shot('desktop_templates');
  await page.locator('.template-card [data-action="template-use"]').first().click();
  await page.waitForTimeout(450);
  step('模板一键带入新建向导草稿（不直接生效，任务数不变）', (await page.url()).includes('#/new') && (await page.locator('#editor-root #editor-conditions').count()) === 1 && await page.evaluate(() => JSON.parse(localStorage.getItem('hengjian_monitor_state_v1')).tasks.length === 12));
  await shot('desktop_template_draft');

  // Notification center
  await page.locator('.nav-tab', { hasText: '通知中心' }).click();
  await page.waitForTimeout(350);
  const notifBefore = await page.locator('.notif-item').count();
  step('通知中心展示触发通知（指纹/渠道/送达/免责声明）', notifBefore >= 1 && (await page.locator('.notif-item').first().innerText()).includes('不构成投资建议') && await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('hengjian_monitor_state_v1'));
    const n = s.notifications[0];
    return n && n.fingerprint && n.fingerprintHash && n.channel && n.deliveryLabel && n.ruleVersion != null;
  }));
  await page.locator('#test-channel').selectOption('feishu');
  await page.locator('[data-action="send-test-notify"]').click();
  await page.waitForTimeout(400);
  step('发送测试通知（飞书模拟）新增通知', (await page.locator('.notif-item').count()) > notifBefore && (await page.locator('.notif-item').first().innerText()).includes('飞书（模拟）'));
  await page.locator('[data-action="notify-read"]').first().click();
  await page.waitForTimeout(250);
  await page.locator('[data-action="notify-mute"]').first().click();
  await page.waitForTimeout(250);
  step('通知已读/静音状态可切换并持久化', await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('hengjian_monitor_state_v1'));
    return s.notifications.some(n => n.muted === true) && s.notifications.some(n => n.read === true);
  }));
  await shot('desktop_notifications');
  await page.locator('[data-action="reset"]').click();
  await page.waitForTimeout(400);

  // About page self-check
  await page.locator('.nav-tab', { hasText: '说明与边界' }).click();
  await page.waitForTimeout(300);
  await page.locator('[data-action="selfcheck"]').first().click();
  await page.waitForTimeout(400);
  step('内置自检全部通过', (await page.locator('.selfcheck-list li.ok').count()) >= 6 && (await page.locator('.selfcheck-list li.bad').count()) === 0);
  await shot('desktop_about');

  // check overflow on desktop for each page
  for (const [label, nav] of [['overview', '总览'], ['new', '新建监控'], ['templates', '模板库'], ['tasks', '监控任务'], ['notifications', '通知中心'], ['logs', '运行日志'], ['health', '数据健康'], ['about', '说明与边界']]) {
    await page.locator('.nav-tab', { hasText: nav }).click();
    await page.waitForTimeout(250);
    const o = await overflow();
    report.desktop[label] = o;
    step(`桌面无横向溢出:${label}`, !o.overflowX, JSON.stringify(o));
  }

  // Mobile 375
  const mob = await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 1 });
  const mp = await mob.newPage();
  const mconsole = [];
  mp.on('console', (msg) => { if (['error', 'warning'].includes(msg.type())) mconsole.push(msg.text()); });
  mp.on('pageerror', (e) => report.pageErrors.push('[mobile] ' + e.message));
  await mp.goto(URL, { waitUntil: 'networkidle', timeout: 45000 });
  await mp.waitForTimeout(700);
  const mos = async () => mp.evaluate(() => ({ innerWidth: window.innerWidth, scrollWidth: document.documentElement.scrollWidth, overflowX: document.documentElement.scrollWidth > window.innerWidth + 1 }));
  let mm = await mos();
  report.mobile.overview = mm;
  step('移动 375 总览无横向溢出', !mm.overflowX, JSON.stringify(mm));
  await mp.screenshot({ path: path.join(OUT, 'mobile_overview.png'), fullPage: false });
  if (PROJECT_SHOTS) fs.copyFileSync(path.join(OUT, 'mobile_overview.png'), path.join(PROJECT_SHOTS, 'mobile_overview.png'));
  // mobile task detail
  await mp.locator('.task-row').first().click();
  await mp.waitForTimeout(350);
  mm = await mos(); report.mobile.task = mm;
  step('移动 375 任务详情无横向溢出', !mm.overflowX, JSON.stringify(mm));
  await mp.screenshot({ path: path.join(OUT, 'mobile_task_detail.png'), fullPage: false });
  if (PROJECT_SHOTS) fs.copyFileSync(path.join(OUT, 'mobile_task_detail.png'), path.join(PROJECT_SHOTS, 'mobile_task_detail.png'));
  // mobile: 遍历全部 12 个任务详情（修复 375 溢出）
  for (const tid of ['T01','T02','T03','T04','T05','T06','T07','T08','T09','T10','T11','T12']) {
    await mp.evaluate((id) => { location.hash = '#/task/' + id; }, tid);
    await mp.waitForTimeout(240);
    const o = await mos(); report.mobile['task_' + tid] = o;
    step(`移动 375 任务详情无横向溢出:${tid}`, !o.overflowX, JSON.stringify(o));
  }
  // mobile new wizard parse
  await mp.locator('.nav-tab', { hasText: '新建监控' }).click();
  await mp.waitForTimeout(300);
  await mp.locator('.example-chip').first().click();
  await mp.waitForTimeout(400);
  mm = await mos(); report.mobile.new = mm;
  step('移动 375 新建监控无横向溢出', !mm.overflowX, JSON.stringify(mm));
  await mp.screenshot({ path: path.join(OUT, 'mobile_wizard.png'), fullPage: false });
  if (PROJECT_SHOTS) fs.copyFileSync(path.join(OUT, 'mobile_wizard.png'), path.join(PROJECT_SHOTS, 'mobile_wizard.png'));
  for (const [label, nav] of [['templates', '模板库'], ['tasks', '监控任务'], ['notifications', '通知中心'], ['logs', '运行日志'], ['health', '数据健康'], ['about', '说明与边界']]) {
    await mp.locator('.nav-tab', { hasText: nav }).click();
    await mp.waitForTimeout(250);
    const o = await mos(); report.mobile[label] = o;
    step(`移动无横向溢出:${label}`, !o.overflowX, JSON.stringify(o));
    if (label === 'templates' || label === 'notifications') {
      await mp.screenshot({ path: path.join(OUT, `mobile_${label}.png`), fullPage: false });
      if (PROJECT_SHOTS) fs.copyFileSync(path.join(OUT, `mobile_${label}.png`), path.join(PROJECT_SHOTS, `mobile_${label}.png`));
    }
  }
  await mp.screenshot({ path: path.join(OUT, 'mobile_about.png'), fullPage: false });
  step('移动端无 console 警告/错误', mconsole.length === 0, mconsole.join(' | '));
  report.console.push(...mconsole.map((x) => '[mobile] ' + x));
  await mob.close();

  report.pageErrors = [...new Set(report.pageErrors)];
  report.console = [...new Set(report.console)];
  report.failedRequests = [...new Set(report.failedRequests)];
  await browser.close();
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
  const failed = report.steps.filter((s) => !s.ok);
  console.log(`\nSUMMARY steps=${report.steps.length} failed=${failed.length} console=${report.console.length} pageErrors=${report.pageErrors.length} failedRequests=${report.failedRequests.length}`);
  if (failed.length) console.log('FAILED:', JSON.stringify(failed, null, 2));
  if (report.pageErrors.length) console.log('PAGE ERRORS:', report.pageErrors);
  if (report.console.length) console.log('CONSOLE:', report.console.slice(0, 10));
})().catch((e) => { console.error(e); process.exit(1); });
