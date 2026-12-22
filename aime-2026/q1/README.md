# 衡鉴 · 投资监控与风险雷达

> 可配置投资监控与风险雷达 —— 给主动投资者 / 个人研究助理的规则化监控台。
> 把自然语言关注点变成可检查、可编辑、可版本化、可解释、可降级的监控任务；浏览器内真实运行确定性规则引擎。

- 产品 URL：<https://2174488379-ops.github.io/zzm-portfolio/aime-2026/q1/>
- 源码仓库：<https://github.com/2174488379-ops/zzm-portfolio/tree/main/aime-2026/q1>
- 最终提交目录：`01_风险雷达_提交版/`（赛马 A 号 · DeepSeek-V4.1-Flash 独立实现 + 修改轮 + 扶摇/iFinD 真实数据接入层合并）
- 演示视频：`demo_hengjian_133s.mp4`（133 秒，1440×900，H.264/AAC，含中文字幕；线上：<https://2174488379-ops.github.io/zzm-portfolio/aime-2026/q1/demo_hengjian_133s.mp4>）
- 形态：纯静态 Web（无构建步骤、无外部 CDN/字体/运行时外网依赖、相对路径，可部署 GitHub Pages 子路径）

---

## 1. 目标用户与核心场景

**目标用户：** 主动投资者、个人研究助理——希望把自然语言关注点变成长期运行的监控任务，并随时知道任务是否正常、为什么触发或没有触发。

**核心场景：**

1. **把想法变成规则**：输入“常山北明 1 分钟内跌幅超过 2%，触发后冷却 30 分钟”，得到结构化草稿；看到“我理解了什么 / 依据 / 假设与不确定点 / 不能确定的地方”；逐条件修改标的、周期、比较符、阈值、AND/OR、冷却、防抖 forCount、每日上限、过期时间、重复策略、交易时段、通知渠道、静默时段，实时校验与规则体检通过后保存为 v1；也可从 17 条模板库一键带入草稿（不直接生效）。
2. **覆盖投资者真实关注点（28 种条件）**：涨跌停/炸板、日涨跌幅阈值、跌破关键价位、30 秒/1 分钟/5 分钟短时急跌、突破 20 日高低点、距 20 日高点回撤、换手率（绝对阈值/较 5 日均值倍数）、量比、成交额较 20 日均值放大/萎缩、量能较前 20 日中位量倍数（中位量基线）、KDJ（K/D/J 数值、金叉死叉）、MACD（DIF/DEA/柱体、金叉死叉、翻红翻绿、连续 N 日）、MA 位置/排列/交叉、公告/业绩预告/减持/重组、解禁/财报披露/分红除权/股东大会/交易日历、热榜进入/跌出/跃升/连续在榜、AND/OR 组合（可嵌套一层）。
3. **回放与运行时可信**：按交易时段 09:31–15:00 逐时点推进（30 秒逐笔模拟重放 → 1 分钟 K 线回放 → 15:00 收盘日线评估 → 12-23 公告事件 → 12-24 解禁日历）；支持“推进 1 时点 / 自动播放 / 暂停 / 回到开盘前 / 跳到关键时点”。
4. **提醒不疲劳**：pending 防抖（连续 N 次满足才 firing，`forCount` 可配）+ 同一规则版本 + 事件指纹（来源 + 规则ID + 版本 + 对象 + 类型 + 窗口 + FNV-1a 短 hash）去重 + 冷却（显示剩余分钟）+ 每日触发上限（跨日重置、显示剩余配额）+ 过期时间 + 重复策略（every/once_per_day/once）+ 交易时段控制 + 静默时段（通知入队 queued_quiet）+ 同类聚合；条件解除并连续 K 次调度确认后自动恢复，或手动重新武装。
5. **知道为什么**：每次运行可展开逐条件 `actual vs expected`、`as-of`、来源字段与公式；未触发也说明哪条没满足或数据不足；关键数字能回到种子字段或计算式。
6. **数据异常不静默（显式抑制 inhibition）**：故障注入（过期/双源冲突/接口失败/部分字段缺失）真实作用到引擎输出；依赖降级数据源的价格/指标任务标记 `inhibited` 且不触发，日志写明“被抑制原因：数据源过期/冲突/失败”，同时生成/保留数据健康提醒；顶部健康条、任务卡、运行日志/逐条件解释三处可见，并给下一步建议（重试/切源/延长等待/忽略）。数据源级健康表展示每源状态、最后成功、as-of、覆盖率/历史长度预检、降级率与 fail-closed 策略。
7. **合规边界**：输入“推荐买什么 / 帮我满仓 / 帮我下单 / 保证收益 / 预测明天涨跌”等，明确拒答并记录合规事件，不生成交易或荐股规则。
8. **可信回放与审计**：手动“立即检查”遵守调度时点与 PIT 口径（09:32 不得用 15:00 收盘数据触发日线任务）；试运行/历史回放沙箱独立状态不污染生产；状态迁移时间线（时间/版本/as-of/原因）与完整审计 JSON 导出；通知中心集中展示站内/飞书模拟/邮件模拟通知。

---

## 2. 产品设计决策（为什么这样做）

| 决策 | 说明 |
|---|---|
| **确定性规则引擎，不冒充 LLM** | 自然语言解析是规则化/关键词/正则/结构化抽取（可解释、可复现），不是线上 LLM；界面明确标注“确定性解析器”。未来可接 LLM 生成草稿，但必须经同一校验器与用户确认，评估保持确定性。 |
| **同一份 JSON 驱动一切** | `Rule / RuleVersion` JSON 同时驱动：NL 草稿、编辑器校验、运行引擎、版本 diff、Node 测试；界面可随时查看当前与历史版本 JSON/Schema。 |
| **真实 vs 合成逐条标注** | 日 K/分钟 K/全 A 快照/指数历史为真实公开接口快照（as-of 2026-12-22，非实时）；30 秒逐笔、事件、日历、热榜为合成演示（`synthetic=true`），界面与日志逐条标注，绝不冒充真实公告或实时 30s 行情。 |
| **过期数据不触发** | 新鲜度按资源分别计算（tick/分钟/日线/事件）；as-of 超过阈值或故障注入过期时条件降级、不触发，保留 last-known。 |
| **冲突待确认而非取其一** | 双源价格偏差 > 阈值时标记“数据冲突降级”，同时展示源A/源B 数值与偏差，不触发。 |
| **技术指标只作提醒线索** | KDJ/MACD/MA 仅作为关注提示线索，界面/文档明确不直接给买卖结论；高换手只说明筹码交换剧烈、不判断涨跌。 |
| **涨跌停规则可配置** | 默认按板块推断（主板 10% / 创业板·科创板 20% / 北交所 30%），注明“以交易所现行规则为准”，条件可覆盖 `limitPct`；种子无交易所官方涨跌停池，使用涨跌幅代理口径并标注。 |
| **版本变化策略明确** | 编辑生成 v2/v3：字段级 diff；旧版本运行/触发/恢复记录保留并标注版本；新版本冷却与解除计数重置、去重指纹含版本号，旧冷却/去重不再约束新版本。 |
| **PIT 口径 / 无未来函数** | 手动立即检查必须满足 `dueAtSlot`（当前回放时点属于该规则调度时点），否则拒绝并提示下一次评估时间、不写运行/触发记录；盘中时点的日线/收盘快照 as-of=15:00 晚于当前时点，按 PIT 标“未来数据不可用（PIT）”，不触发；run/trigger 的 sourceKind/asOf 从叶子实际来源生成。 |
| **显式抑制 + 通知中心** | 数据源降级时依赖它的价格/指标任务标记 `inhibited`、不触发，只保留数据健康提醒；触发写通知中心（站内/飞书模拟/邮件模拟），显示指纹+短 hash、规则版本、时间、已读/静音、送达状态；支持发送测试通知与静默队列。 |
| **模板库 + 规则体检 + 沙箱** | 17 条模板覆盖涨跌停/急跌/换手量能/技术指标/突破回撤/事件日历/热度/组合，每条含 why/limitations/notAdvice，一键带入草稿不直接生效；checkRuleHealth 检查冷却/阈值/数据依赖/历史窗口/静默覆盖/条件重复；replayRule 独立沙箱输出触发次数/命中样本/数据不足数，可放弃或采用。 |
| **数据源预检与 fail-closed** | 取数前检查覆盖率/历史长度/字段完整度/as-of；源级健康表含每源状态/最后成功/降级率；主源失败→备源（扶摇，无 Key 不请求）→last-known（标 stale 不可触发）→全部失败 fail-closed。 |
| **视觉克制专业** | 米白纸感 / 墨黑 / 朱红 / 深蓝 / 铜金；衬线标题 + 无衬线界面 + 等宽数字；原生 SVG 图表；无蓝紫渐变 AI 风、无模板感；375px 无横向溢出。 |

---

## 3. 架构图

> 真实数据接入层（Node，不在浏览器执行）：`data-access/`（`fuyao.mjs` 扶摇 REST + 托管 MCP、`ifind.mjs` 同花顺 iFinD MCP、`mcp.mjs` Streamable-HTTP 客户端、`credentials.mjs` 运行时读凭证）→ 生成 `data/live_snapshot.json` / `data/data_access_verification.json` → 浏览器「数据接入」页只读展示（不向前端注入 Key）。规则回放仍使用 `data/market_seed.json`，真实快照与种子/合成回放分开展示。

```
┌──────────────────────────────────────────────────────────────────────────┐
│ 浏览器（纯静态，相对路径，无外部 CDN/字体/网络请求）                     │
│                                                                          │
│  index.html + styles.css                                                 │
│      │                                                                   │
│      ▼                                                                   │
│  app.js（视图 / 路由 / 交互 / localStorage 持久化 / 原生 SVG 图表）       │
│      │  import * as E from './engine.js'                                 │
│      ▼                                                                   │
│  engine.js（纯 ESM，Node 与浏览器共用）                                   │
│   ├─ 指标计算：MA / KDJ(9,3,3) / MACD(12,26,9) / 量比 / 成交额比率        │
│   ├─ 确定性 NL 解析器 + 合规拒答（checkCompliance / parseNaturalLanguage）│
│   ├─ 校验器 validateRule + 版本 diff diffRules + 规则体检 checkRuleHealth │
│   ├─ 数据上下文 createDataContext（as-of、资源新鲜度、故障注入质量）       │
│   ├─ 条件求值 evaluateRule（28 种条件 / AND·OR 嵌套一层 / 逐条件解释）     │
│   ├─ 调度时间轴 buildTimeline / dueAtSlot / stepClock / advanceToSlot     │
│   ├─ 状态机 evaluateTaskAt（pending / 频率上限 / 过期 / 时段 / 去重 / 冷却      │
│   │   / 恢复 / 抑制 inhibited / 静默 / 通知 / 版本 / 状态迁移时间线）           │
│   ├─ 回放沙箱 replayRule + 审计导出 buildAuditExport + 源级健康 getSourceHealth │
│   └─ 适配层 SeedAdapter / FuyaoAdapter（precheck / 无 Key 不请求、不伪造） │
│      │                                                                   │
│      ▼                                                                   │
│  data/market_seed.json（只读复制；公开接口快照 + 标注合成演示项）          │
└──────────────────────────────────────────────────────────────────────────┘
          │ Node 直接 import engine.js（无 DOM 依赖）
          ▼
  tests/engine.test.mjs（82 个测试，node tests/engine.test.mjs）
  tests/browser_check.cjs（Playwright 92 步浏览器自测 + 截图）
  tests/live_check.cjs（数据接入页 16 步自检）
```

**时间轴（254 个时点）：** 12 个 30 秒逐笔模拟时点（000158 09:31:00–09:31:33） → 239 个 1 分钟 K 线时点（09:32–15:00，含 14:30 合成热榜事件） → 15:00:30 收盘日线评估 → 2026-12-23 16:00 合成公告事件 → 2026-12-24 09:30 合成解禁日历。

---

## 4. 统一任务模型

```jsonc
// Rule / RuleVersion（见 engine.js RULE_SCHEMA）
{
  "id": "T01",
  "name": "常山北明 · 1分钟急跌≥2%（短时急跌回放）",
  "description": "…",
  "logic": "AND",                    // 顶层 AND / OR
  "conditions": [                    // 可包含一层 group（组内只能放普通条件）
    {
      "id": "T01-c1",
      "type": "fast_drop",          // 28 种条件类型，见 CONDITION_TYPES / 说明页
      "target": { "kind": "stock", "code": "000158", "name": "常山北明" },
      "timeframe": "1m",            // 30s / 1m / 1d / event
      "operator": ">=",
      "threshold": 2,
      "params": { "windowMin": 1 }
    }
  ],
  "cooldownMinutes": 5,             // 触发后冷却（显示剩余分钟）
  "dedupeWindowMinutes": 60,        // 同一规则版本+事件指纹去重窗口
  "recoveryK": 3,                   // 连续 K 次调度确认条件解除后自动恢复
  "quietHours": { "enabled": false, "start": "22:00", "end": "08:00" },
  "dataSource": "seed",             // seed / fuyao（无 Key 回退 seed）
  "forCount": 1,                    // 连续 N 次满足才触发（1–10，默认 1；推荐 2–3）
  "maxTriggersPerDay": 0,           // 每日触发上限（0=不限制，UTC+8 自然日跨日重置）
  "expiresAt": "",                  // YYYY-MM-DD 或 YYYY-MM-DD HH:mm；空=不过期
  "repeatPolicy": "every",          // every / once_per_day / once
  "sessionOnly": "any",             // any / trading_hours / trading_day
  "notifyChannel": "inbox"          // inbox / feishu（模拟）/ email（模拟）
}
```

- **Task**：当前版本、版本历史（`RuleVersion[]`）、状态（`stateFlag`、`lifecycle`、`pendingCount`、`cooldownUntil`、`clearStreak`、`inhibited`、`inhibitionReason`、`lastDegraded`）、最近运行、暂停标记。
- **RuleVersion**：`version / createdAtLabel / note / rule / diffFromPrev`；运行/触发/恢复记录均带 `ruleVersion`。
- **Trigger**：`id / ts / timeLabel / ruleVersion / fingerprint / fingerprintHash / windowKey / type / target / summary / details(逐条件) / synthetic / quietDeferred / quietQueued / channel / notificationId / pendingConfirmations / asOf / sourceKind / sourceLabel`。
- **RunRecord**：`id / taskId / ruleVersion / ts / slotKind / trigger(result: triggered/pending/cooldown/deduped/out_of_session/repeat_blocked/daily_limit/expired/fail/recovered/degraded/normal_restored) / explanation / fingerprint / fingerprintHash / results(tree) / leaves / degradedType / inhibited / inhibitionReason / pendingCount / asOf / sourceKind / sourceLabel`。
- **Notification**：`id / category(trigger/test/data_health) / ts / ruleVersion / triggerId / fingerprint / fingerprintHash / channel / channelLabel / deliveryStatus / deliveryLabel / read / muted / quietQueued / title / summary / disclaimer`。
- **Transition**：`id / taskId / from / to / timeLabel / version / asOf / reason / runId / triggerId`。
- **Recovery / ComplianceEvent / Event**：恢复事件、合规拒答记录、版本/暂停/重新武装/新建事件。

**事件指纹：** `来源 | rule:{规则ID} | v{版本} | obj:{对象} | type:{条件类型(参数)} | win:{窗口}`，另附 FNV-1a 32-bit 短 hash（`#xxxxxxxx`）便于收件箱/审计引用。同一规则版本 + 同一指纹在去重窗口内只触发一次；冷却期按 `triggeredAt` 后的分钟数计算并显示剩余；版本变化后指纹带新版本号，旧版本冷却/去重不约束新版本。

---

## 5. 状态机

| 状态 | 含义 | 进入 / 离开 |
|---|---|---|
| 监控中 `monitoring` | 等待条件满足 | 初始 / 恢复后再次解除 / 手动重新武装 / 版本变更 |
| 待确认 `pending` | 条件满足但未达到 `forCount` 连续确认次数，不触发 | 连续满足第 1..N-1 次；中途 fail/degraded 按规则清零或保持；连续第 N 次满足 → triggered |
| 已触发 `triggered` | 条件满足并生成触发记录与指纹 | 干净通过且未在冷却/去重窗口 → 记录 Trigger，设置 `cooldownUntil` |
| 冷却中 `cooldown` | 冷却期内条件满足也不重复提醒，显示剩余分钟 | 触发后 `cooldownUntil > now` 的后续运行；到期后再次满足（新窗口指纹）可再次触发 |
| 已恢复 `recovered` | 条件解除并连续 K 次调度确认，产生恢复事件 | 已触发状态下连续 K 次有效 `fail` → 写 Recovery、清冷却；历史触发保留 |
| 数据过期降级 `degraded_stale`（inhibited） | as-of 超过新鲜度阈值或注入过期，`task.inhibited=true`，不触发 | 资源新鲜度检查失败；清除/下次有效运行恢复原状态 |
| 数据冲突降级 `degraded_conflict`（inhibited） | 双源价格偏差 > 阈值，展示两源数值与差异，待确认 | 冲突注入超阈值；清除后恢复 |
| 接口失败降级 `degraded_api_failure`（inhibited） | 接口全面/部分失败，保留 last-known，不触发 | 接口失败注入；部分失败仅影响分钟/逐笔资源 |
| 字段缺失降级 `degraded_insufficient`（inhibited） | 依赖字段缺失或 PIT 未来数据不可用，条件无法确认，不触发 | 字段缺失注入/基础数据缺失/PIT 拦截 |
| 已过期 `expired` | 超过 `expiresAt`，不再触发 | 评估时点 ≥ expiresAt |
| 已暂停 `paused` | 暂停调度，保留状态与历史 | 手动暂停/恢复 |

去重抑制（`deduped`）、静默时段排队（`quietDeferred/queued_quiet`）、冷却（`cooldown`）、非允许时段（`out_of_session`）、重复策略拦截（`repeat_blocked`）、每日上限（`daily_limit`）、过期（`expired`）、抑制（`inhibited`）均在运行日志与解释中显式记录；未触发 `fail` 逐条说明哪条没满足。生命周期迁移写入 `state.transitions` 并在任务详情与日志时间线展示，可导出完整审计 JSON。

**PIT / 调度时点规则（P0 修复）：** `runTaskNow` 先校验 `dueAtSlot(rule, slot)`；非调度时点返回 `notDue` 并提示下一次评估时间，不写入任何 run/trigger/dedupe/cooldown。`resourceQuality` 对盘中早于日线/快照 as-of 15:00 的 `daily/snapshot/market` 资源返回 PIT 未来数据不可用（`pass=null`，不触发）。`evaluateRule` 统一由叶子实际来源生成 `sourceKind/sourceLabel/asOf`，run/trigger 与其一致。

---

## 6. AI 角色与合规边界

- **自然语言解析**：确定性规则解析器（`parseNaturalLanguage`），非线上 LLM、不冒充自由理解；输出包含 `understood / basis / assumptions / uncertainties / clarifications / confidence / needsClarification / draftValidation`。低置信或歧义（缺标的、缺阈值、未知代码、无法映射、歧义热度）进入澄清而不是硬猜。
- **可选 LLM 适配点**：`parseNaturalLanguage` 输出统一草稿结构，未来可把 LLM 输出规范化为此结构后交给同一 `validateRule` 与用户确认；评估与触发逻辑完全在确定性 `engine.js` 中。
- **合规拒答**：`checkCompliance` 硬拒答荐股/交易执行/收益保证/涨跌预测，记录 `ComplianceEvent`，不生成规则。
- **不做**：个股推荐、买卖/仓位建议、确定性涨跌预测、收益承诺/保本、下单或模拟下单、冒充实时行情或真实新闻源。

---

## 7. 数据使用与口径

详见 `data/DATA_SOURCES.md` 与产品内“说明与边界”页：

- **真实（公开接口快照，非实时）**：全 A 收盘快照 5582 只（新浪财经，2026-12-22）；12 只观察股 101–140 日经前复权日 K + 2026-12-22 240 条 1 分钟 K 线（东方财富）；12 个指数 60 日收盘/成交额；种子 `trading_days`。
- **合成/模拟（逐条标注，不冒充）**：30 秒逐笔重放 `tick_replay_demo`（常山北明 09:31:00–09:31:33，模拟数据）；公告事件 EV-DEMO-1（12-23 16:00）、解禁日历 EV-DEMO-2（12-24 09:30）、热榜快照 EV-DEMO-3（14:30，含合成 `prevRank` 附加值）均 `synthetic=true`，界面标“合成演示”。
- **涨跌停代理**：板块幅度（主板 10% / 创业板·科创板 20% / 北交所 30%，以交易所现行规则为准，可覆盖）；种子无交易所官方涨跌停池，使用涨跌幅代理并标注。
- **数据源预检与源级健康表**：`SeedAdapter.precheck()` / `FuyaoAdapter.precheck()` 检查覆盖率、最短历史长度（最短日K 101 日 ≥ 预检要求 60 日）、字段完整度、as-of；`getSourceHealth()` 输出源级表（名称/状态/最后成功/as-of/覆盖率与历史预检/降级次数与降级率）和 fail-closed 主备切换说明（主源→扶摇备源→last-known→全部失败 fail-closed，宁可不触发也不误报）。
- **真实数据接入（2026-12-22 实测 6/6 通过）**：`data-access/` 是 Node 20+ 零依赖适配层，已接通 **扶摇金融数据（REST + 托管 MCP）** 与 **同花顺 iFinD MCP**：
  - 扶摇 REST：12 只观察股收盘快照（价格/涨跌幅/开高低/成交量额）、估值（PE TTM/PE MRQ/PB/PS/PCF）、热股榜 Top 100、涨停池 36 只、跌停池 27 只、10 只观察股个股异动解读。
  - 扶摇托管 MCP：`POST /mcp/a-share`，initialize → Mcp-Session-Id → tools/list（21 工具）→ `get_a_share_prices_snapshot`，与 REST 逐项交叉一致。
  - 同花顺 iFinD MCP：`https://api-mcp.51ifind.com:8643/ds-mcp-servers/hexin-ifind-ds-mcp`（14 工具），实拉公告 20 条、个股资讯 48 条、全市场热榜 10 条。
  - 验收证据：`node data-access/scripts/verify.mjs` → 6/6 通过（`data/data_access_verification.json`）；真实快照 `data/live_snapshot.json`（12 行情/10 异动/20 公告/48 资讯/10 热榜/涨停 36/跌停 27，非实时）；完整原文 `data/ifind_events_raw_2026-12-22.json`。凭证只从环境变量或本机 `~/.dsh/secrets/*.txt` 运行时读取，不进前端/快照/仓库；产品「**数据接入**」页只读展示。
  - 浏览器内 `FuyaoAdapter`（`config/fuyao.mcp.example.json` + `scripts/fetch_fuyao.mjs`）仅用于规则回放兜底：未配置前端 `FUYAO_API_KEY` 时不发起请求、不伪造；真实取数只走 Node 适配层。官方限制：高频动向（30 秒/1 分钟逐笔）未开放外部接入；限流返回 HTTP 429 + code=4001。

---

## 8. 运行方式

```bash
# 在本目录（01_风险雷达_提交版/，无需构建、无需安装依赖）
python3 -m http.server 8080
# 浏览器打开 http://localhost:8080/
```

> 请通过 HTTP 服务器访问（不要直接双击 `index.html` 的 file://，浏览器会阻止 fetch 本地 JSON）。可部署于 GitHub Pages 子路径：所有资源均为相对路径（`./styles.css`、`./app.js`、`./engine.js`、`./data/market_seed.json`）。

**界面导览：**

- **总览**：数据健康条、状态计数、风险雷达（透明公式）、市场宽度、指数温度、观察池异动、任务矩阵、最近触发/恢复、指数 60 日走势。
- **新建监控**：12 个一键示例 + 自由输入 → 解析面板（理解/依据/假设/不确定/澄清）→ 草稿编辑器（逐条件、AND/OR、条件组、冷却/去重/恢复 K/防抖/每日上限/过期/重复策略/时段/通知渠道/静默）+ 规则体检面板 + 试运行/历史回放沙箱 → 保存 v1（按 PIT 调度时点检查）。
- **模板库**：17 条模板（涨跌停、30秒/1分钟急跌、高换手、量能 5 倍中位量、MA20/60 金叉死叉、KDJ、MACD、20日新高/回撤、事件/日历、热榜、组合），每条含为什么/局限/不是买卖建议与体检等级，一键带入新建草稿（不直接生效），可带入并试运行。
- **监控任务 / 任务详情**：状态与抑制、待确认计数、配额/过期/重复策略/时段/通知渠道、当前规则与 JSON、规则体检、逐条件解释、运行记录、触发/恢复历史（所有版本）、真实数据图表、版本历史与 diff（含每版本运行/触发次数）、状态迁移时间线、试运行沙箱。
- **通知中心**：站内/飞书模拟/邮件模拟通知收件箱，按规则/标的/类别分组，显示指纹+短 hash、规则版本、时间、as-of、渠道、送达状态、已读/静音；发送测试通知；静默时段入队 queued_quiet；每条附免责声明。
- **运行日志**：触发（含完整指纹）/ 恢复 / 状态时间线 / 运行记录 / 合规事件 / 操作与版本事件；按任务筛选与加载更多；导出完整审计 JSON。
- **数据接入**：扶摇 + iFinD 真实接口快照只读展示——8 个 KPI（行情/异动/公告/资讯/热榜/热股/涨停/跌停）、12 股真实行情与估值、异动解读、真实公告与个股资讯（带原文链接）、热股榜命中、全市场热榜、真实验收 6/6 证据；页面标注「历史快照，非实时行情」。
- **数据健康**：4 项健康检查、源级健康表（主源/备源/last-known、覆盖率/历史长度预检、降级率与 fail-closed）、故障注入（过期 / 双源冲突 / 接口失败 / 字段缺失）、重试/切源/延长等待/忽略、数据源清单与扶摇状态。
- **说明与边界**：口径、公式、条件清单、状态机、Schema、合规、内置自检、已知边界、开源借鉴与产品取舍。

**持久化与重置：**

- localStorage 键 `hengjian_monitor_state_v1`（保存任务/版本/触发/运行/恢复/通知/状态迁移/合规/故障注入/设置；运行记录上限 1800 条）。
- 顶部「重置演示数据」：清除并重建 12 个预置任务，自动回放至 2026-12-22 收盘。
- 「回到开盘前」：保留规则版本与合规记录，清空运行/触发/恢复/状态迁移记录，从 09:30 重新回放。

---

## 9. 测试命令

```bash
# 引擎测试（Node 直接 import engine.js，82 个测试）
node tests/engine.test.mjs

# 浏览器自测（需本地服务器 + Playwright + 系统 Chrome；生成截图与报告）
python3 -m http.server 8765 &
node tests/browser_check.cjs http://localhost:8765/

# 真实数据接入验收（扶摇 REST + 托管 MCP + iFinD MCP，6/6 通过）
node data-access/scripts/verify.mjs
node data-access/scripts/fetch-snapshot.mjs   # 可选：重新拉取并生成 data/live_snapshot.json

# 真实数据页浏览器自检（16 步）
node tests/live_check.cjs http://localhost:8765/

# 浏览器内适配器状态（无前端 Key 时明确提示且不请求，退出码 2）
node scripts/fetch_fuyao.mjs --status
```

测试结果摘要：引擎 **82 / 82 通过**；浏览器 **92 步全部通过**（桌面 9 页 + 移动 10 页 + 全部 12 个任务详情）；真实数据接入 **6/6 通过**、数据接入页浏览器自检 **16/16 通过**；console error/warning = 0、pageerror = 0、失败请求 = 0，1440×1000 与 375×812 全部页面无横向溢出。详见 `测试说明.md` 与 `修改记录.md`。

---

## 10. 预置任务（12 个，覆盖全部条件大类）

| ID | 名称 | 类型 | 收盘回放结果 |
|---|---|---|---|
| T01 | 常山北明 · 1分钟急跌≥2% | 短时急跌 / 1分钟K线回放 / 恢复 | 09:32 触发（-2.54%）→ 09:35 连续 3 次解除恢复 |
| T02 | 常山北明 · 30秒急跌≥2% | 短时急跌 / 30秒模拟重放 | 09:31:15 触发（-2.11%），后续 tick 处于冷却 |
| T03 | 中际旭创 · 单日跌幅≥5% | 价格涨跌幅 / 日线 | 收盘触发（-9.91%） |
| T04 | 华胜天成 · 换手率≥30% | 换手率 | 收盘触发（32.14%） |
| T05 | 华胜天成 · KDJ超卖且MACD柱体连续2日为负 | 技术指标 AND 组合 | 收盘触发（K=6.69，连续为负 7 日） |
| T06 | 中际旭创 · 业绩预告公告事件（合成演示） | 事件 | 12-22 收盘未触发（事件未到）→ 12-23 16:00 触发；12-24 去重 |
| T07 | 寒武纪 · 未来3天限售解禁（合成演示日历） | 日历 | 收盘触发（12-24 解禁，距今 1.8 天）；后续同事件去重 |
| T08 | 新易盛 · 热榜进入前3（合成演示热度） | 热度 | 14:30 触发；15:00 冷却中（剩余 30 分钟）→ 后续解除恢复 |
| T09 | 创业板指 · 单日跌超2%且成交额较20日均值萎缩10% | 指数 AND 组合 | 收盘触发（-3.40%，成交额 0.90 倍 / -10.49%） |
| T10 | 沪深300 · 单日跌超2%且成交额放大20%（未触发示例） | 指数 AND 组合 | 未触发（-0.78%；0.89 倍），逐条解释 |
| T11 | 常山北明 · 量比≥1.5 | 量能 | 收盘触发（1.56 倍，与种子 vol_ratio5 一致） |
| T12 | 常山北明 · 30秒急跌≥2% 连续2次确认（forCount=2 · pending 防抖演示） | 短时急跌 / 待确认 | 09:31:15 首次满足 pending 1/2 不触发 → 09:31:18 连续第 2 次满足触发 → 冷却；状态时间线记录 monitoring→pending→triggered→cooldown |

---

## 11. 已知边界与未做事项

- 种子仅含 **12 只观察股 / 12 个指数 / 1 个交易日分钟 K**；非观察池标的不能新建条件（校验报 `UNKNOWN_TARGET`）。
- **30 秒逐笔为模拟数据**，仅常山北明 09:31:00–09:31:33 共 12 笔；其他标的 30 秒条件会显示数据不足，不硬算。
- **事件/日历/热榜为合成演示**（仅 EV-DEMO-1/2/3），无真实新闻公告源；事件类别匹配基于合成事件标题；热榜 `prevRank` 为合成附加值并标注。
- **涨跌停为涨跌幅代理口径**，非交易所官方涨跌停池；ST 规则按 10% 主板口径处理，可手动覆盖 `limitPct`。
- **日线任务在 12-23/24 事件日复核时无新行情**，按设计自然进入“数据过期降级”而不是默默触发；纯事件任务不受影响。
- **真实数据接入已完成**：扶摇 REST + 托管 MCP 与 iFinD MCP 由 `data-access/` Node 适配层真实联调 **6/6 通过**；快照为 2026-12-22 收盘后静态数据（非实时），公告片段为正文节选，全文在 `data/ifind_events_raw_2026-12-22.json`；真实公告/资讯/热榜/异动/涨跌停池仅展示在「数据接入」页，规则引擎回放仍使用种子与标注合成事件，两套口径不混用。浏览器内 `FuyaoAdapter` 仅为规则回放预留、不读取 Node 端 Key、无前端 Key 时不请求不伪造；高频 30 秒/1 分钟逐笔官方未开放外部接入。
- **故障注入为本地模拟**，不发起真实网络请求；双源冲突的“源B”为明确标注的模拟备用源（故障注入），不冒充真实第二数据源。
- 条件类型 28 种（新增量能中位量倍数 `volume_median_ratio`、距 N 日高点回撤 `drawdown_high`）；未实现任意多级布尔表达式（仅一层嵌套组）；通知中心为本地站内/飞书模拟/邮件模拟渠道，未接真实推送网关；未实现真实定时后台运行（浏览器内回放调度）。
- 规则体检中“阈值过宽/几乎必触发”基于当前种子观察池收盘截面统计（12 只股票/12 指数样本），是提示性体检而非统计显著性检验。
- 回放沙箱使用种子时间轴从头回放，不模拟未来交易日或外部实时数据；采用为正式规则后仍走同一校验与调度。
- 恢复（recovered）时冷却清零，语义为“恢复后按新事件重新评估可否再次触发”；此策略在说明页与测试中明确，不视为冷却期内的重复提醒。
- 自然语言解析为规则化中文解析器，非常见口语/复杂指代全覆盖；无法解析时给澄清而非硬猜。
- 界面数据以回放时点为准；刷新页面从 localStorage 恢复当前回放时点与历史；重新全新体验请点「重置演示数据」。

## 12. 开源借鉴与产品取舍（显式标注来源）

| 来源项目 | 借鉴的设计 | 本版落地 | 取舍 / 未做 |
|---|---|---|---|
| prometheus/alertmanager | pending→firing→resolved 生命周期、forCount/for、fingerprint、silence、inhibition | `forCount` 防抖、`pendingCount`、`inhibited` 显式抑制、短 hash 指纹、静默队列、数据健康提醒 | 未接真实 Alertmanager webhook；`resolved` 以 `recovered` 表达 |
| TNT-Likely/PanWatch / freqtrade/freqtrade | 每日触发上限、过期日期、重复策略、交易时段/交易日全天、Protections、dry-run | `maxTriggersPerDay`、`expiresAt`、`repeatPolicy`、`sessionOnly`、剩余配额/过期展示、回放沙箱 | 渠道为本地模拟，不发真实消息 |
| wfh45678/radar | 条件树 JSON、封闭操作符、规则健康巡检、FAIL_CLOSED 降级 + degraded 标记、回测沙箱、模板库 | `checkRuleHealth`、inhibited + fail-closed、`replayRule` 独立沙箱、17 条模板、通知中心 | 未实现规则 DSL 服务端执行与真实回测引擎 |
| sngyai/Sequoia-X / OpenBB-finance/OpenBB | 数据源适配层、覆盖率与历史长度前置检查、主备切换、来源/交易日卡片 | `SeedAdapter/FuyaoAdapter.precheck()`、`getSourceHealth()` 源级表、fail-closed 链、来源/as-of 随叶子传递 | 扶摇 REST + 托管 MCP 与 iFinD MCP 已通过 Node 适配层真实联调 6/6；浏览器内 FuyaoAdapter 仅为规则回放预留 |
| SamPom100/UnusualVolumeDetector | 前 20 日成交量中位数基线、量能 ≥5 倍中位量 | `volume_median_ratio` 条件、模板 `TPL-VOLUME-MEDIAN-5X`、体检/测试对账 | 未加最低股价/日均成交额过滤参数（可后续扩展） |
| grafana/grafana / microsoft/qlib / tradingview/lightweight-charts | no-data/error/stale 显式状态、状态历史、PIT/as-of、指标公式注册表、原生图表 | PIT 未来数据不可用、状态迁移时间线与审计导出、28 种有公式/窗口的条件、原生 SVG 图表 | 未接多级告警路由；图表无十字光标（仅静态回放标记） |
| Open-Dev-Society/OpenStock / fabston/TradingView-Webhook-Bot | 提醒中心、延迟/新鲜度标签、多渠道送达状态、通知去重 | 通知中心（站内/飞书模拟/邮件模拟）、送达状态、已读/静音、测试通知、免责声明 | 未接真实 webhook/Telegram/Slack |

**取舍原则：** 只借鉴可解释、可离线验证、可审计的告警工程模式；不引入需要真实外网/密钥的后端组件；所有模拟/合成数据逐条标注，不把开源概念说成原创。完整修改清单见 [`修改记录.md`](./修改记录.md)。

**免责声明：** 仅用于本次招聘评估与产品演示，不构成任何投资建议。所有真实数字均来自公开接口快照（2026-12-22，非实时），合成演示项已逐条标注。产品不提供荐股、涨跌预测、收益承诺或交易执行。
