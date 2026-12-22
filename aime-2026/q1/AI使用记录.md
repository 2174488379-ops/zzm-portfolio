# AI 使用记录 · 赛马 A 号（DeepSeek-V4.1-Flash）

> 历史说明：赛马阶段本版由 DeepSeek-V4.1-Flash 独立完成，工作目录 `01_风险雷达_赛马/deepseek_flash/`；最终提交目录为 `01_风险雷达_提交版/`（已合并真实数据接入与裁判 P1/P2 修复，见 §7–§9）。

## 1. 模型与工具

- **实现模型**：DeepSeek-V4.1-Flash（T3 Code / DSH harness，独立赛马 A 号实现者）。
- **读取输入**：`Q1_赛马任务书_v2.md`、`数据卡与外部资料.md`、`market_seed.json`（复制为 `data/market_seed.json`，SHA-256 与源文件一致：`bef155ea…093e94`）。
- **工具**：Node v26（运行引擎测试与数据校验）、python3（本地静态服务器）、Playwright 1.66 + 系统 Chrome（真实浏览器自测与截图）。未使用联网检索（数据卡已提供充分来源与公式）。
- **自主程度**：未向用户提问；按任务书要求在单个工作目录内自主完成实现、测试、截图与文档。

## 2. 做了什么（可核对产出）

| 产出 | 位置 | 说明 |
|---|---|---|
| 确定性规则引擎（ESM） | `engine.js` | 指标计算、合规拒答、NL→规则解析、校验/diff、规则体检 `checkRuleHealth`、回放沙箱 `replayRule`、审计导出 `buildAuditExport`、数据上下文/PIT 与故障注入、28 种条件求值、时间轴调度、pending/频率控制/抑制/去重/冷却/恢复/静默/通知/版本状态机、状态迁移时间线、源级健康与 precheck、SeedAdapter/FuyaoAdapter、预置 12 任务、内置自检 |
| 纯静态 Web 应用 | `index.html` / `styles.css` / `app.js` | 10 个视图（总览/新建/模板库/编辑/任务列表/任务详情/通知中心/日志/健康/说明），原生 SVG 图表，localStorage 持久化，回放控制（逐时点/自动播放/暂停/回放起点/关键时点/重置），规则体检/沙箱/状态时间线/审计导出，响应式 375px |
| 引擎测试 | `tests/engine.test.mjs` | Node 直接运行，82 个测试（A–M 组）覆盖任务书与修改轮 P0/P1 全部要求；实际运行 82/82 通过 |
| 浏览器自测 | `tests/browser_check.cjs` | Playwright 80 步（最终合并版扩为 92 步，遍历全部 12 个任务详情）真实点击链路 + 桌面/移动无溢出检查 + console/pageerror/失败请求检查；实际通过 |
| 截图 | `screenshots/` | 桌面 17 张（含新增模板库/模板草稿/通知中心/pending+P0 截图与 3 张 full）+ 移动 6 张（新增移动模板库/通知中心）+ `report.json` 浏览器检查报告 |
| 数据与数据卡 | `data/market_seed.json` / `data/DATA_SOURCES.md` | 种子只读复制；口径、公式、真实 vs 合成、扶摇限制 |
| 扶摇预留 | `config/fuyao.mcp.example.json` / `scripts/fetch_fuyao.mjs` | 无 `FUYAO_API_KEY` 时明确提示且不发起请求（实测退出码 2）；不落明文 Key |
| 文档 | `README.md` / `测试说明.md` / `DEMO脚本.md` / `交付清单.md` / `修改记录.md` | 任务书要求的全部文档 + 修改轮逐条修改记录与开源借鉴对照 |

## 3. 验证证据（自查实证）

1. **种子指标一致性**：先独立计算 12 只观察股 KDJ（用最高/最低价）、MACD、MA、量比、成交额比率、1 分钟/5 分钟最大跌幅，与种子 `indicators` 对比。KDJ 使用 high/low 后近 20 日序列最大误差 0.00，MACD/MA/量比/成交额比率与种子完全一致；测试中逐只断言。
2. **测试命令与结果**：
   - `node tests/engine.test.mjs` → `结果：通过 82 / 82，全部通过`（退出码 0，修改轮最终运行）。
   - `node tests/browser_check.cjs http://localhost:8765/` → `SUMMARY steps=80 failed=0 console=0 pageErrors=0 failedRequests=0`；桌面 1440 与移动 375 全部页面（含模板库/通知中心）`overflowX=false`；截图与报告生成于 `screenshots/`。
   - `node scripts/fetch_fuyao.mjs --status` → 输出 `configured:false, mode:fallback_seed`，退出码 2；无 Key 不发起请求。
3. **浏览器真实点击链路**（全部通过）：首屏 → 任务详情（图表/逐条解释/版本）→ 新建示例解析 → 编辑阈值/添加条件 → 保存 v1 → 合规拒答记录 → 日志筛选合规事件 → 编辑 T03 生成 v2（diff 预览、v1/v2 触发均保留）→ 数据健康 stale/conflict 注入与清除 → 回到开盘前/推进/快捷跳转/自动播放暂停 → 重置演示数据 → 说明页内置自检。
4. **视觉自查**：逐张查看桌面总览、任务详情、新建向导、数据健康与移动总览/向导截图，确认首屏产品名/目标用户/数据时点/核心 CTA、图表真实数据驱动、移动端布局可读。

## 4. 自查发现并修正的问题（真实迭代记录）

| # | 发现 | 原因 | 修正 |
|---|---|---|---|
| 1 | 指标计算初版用收盘价算 KDJ 与种子不符 | 种子 KDJ(9,3,3) 使用最高/最低价 | 改为 HHV9(high)/LLV9(low)，与种子 `kdj_series` 逐点一致 |
| 2 | 30 秒触发时间显示到分钟、指纹窗口丢失秒 | `fmtTime` 只到分钟 | 新增 `slotTimeLabel` / `fmtTimeSec`，tick 时点保留秒（09:31:15） |
| 3 | 成交额比率显示 -10.00% 而非种子隐含 -10.49% | 先用四舍五入后的 0.90 算百分比 | 用原始比率计算 pct，显示 0.90 倍 / -10.49% |
| 4 | 版本更新后解释仍显示旧阈值标签 | 条件 `label` 缓存未刷新 | `leafBase` 动态 `describeCondition`；`refreshRuleLabels` 刷新存储标签 |
| 5 | 编辑生成规则名重复标的（“中际旭创 · 中际旭创（300308）…”） | `autoRuleName` 未剥离条件标签里的标的 | 剥离目标前缀，名称变为“中际旭创 · KDJ 死叉 等2条” |
| 6 | 价格区间矛盾（≥30 元且 ≤10 元）校验未拦截 | 矛盾检测 key 含 `type`，above/below 分到不同桶 | 统一 `price_range` key 后报 `CONTRADICTORY_CONDITIONS` |
| 7 | 故障清除后 30 秒任务仍显示过期降级 | 故障探测把非当班任务放到收盘时点评估，触发自然过期假象 | 探测改用任务最近实际调度时点 `lastRunSlot` 作为上下文；清除后干净恢复原状态 |
| 8 | 收盘触发任务状态立即变为“冷却中”，看不到“已触发” | `getTaskStatus` 在触发瞬间即按 `cooldownUntil` 判冷却 | 触发时刻（`triggeredAt === nowTs`）优先显示已触发；后续调度再显示冷却并计剩余分钟 |
| 9 | 移动端数据健康页横向溢出（621px） | 注入详情 JSON 长串无断点 | `.chart-note` 加 `overflow-wrap:anywhere` |
| 10 | 移动端说明页横向溢出（483px） | 4 列表格 min-content 撑开 | 表格 `table-layout:fixed` + 单元格 `overflow-wrap:anywhere` |
| 11 | Playwright 勾选故障开关被 `.track` 拦截 | 透明 checkbox 被后置 span 覆盖 | `.track { pointer-events:none; }`、input `z-index:2`（标签点击仍正常） |
| 12 | 数据过期故障测试断言用“过期数据”而引擎文案是“数据过期” | 测试断言与文案不一致 | 统一断言；同时核对降级文案含“数据过期/建议”与 last-known 标记 |
| 13 | `rewindToStart` 后版本事件被误清 | 过滤条件只保留 `version` 未含 `version_updated` | 保留 `version/version_updated/task_created/compliance` |
| 14 | 30 秒/1 分钟急跌显示 `-0.00%`、上涨时 `--x%` | 文案固定拼接 `-` | 新增 `fmtDrop`：跌显示 `-x%`、涨显示 `+x%`、零显示 `0.00%` |

## 5. 诚实声明与限制

- 自然语言解析是确定性规则解析器（正则/关键词/组合切分），**不是线上 LLM**；文档与界面均已明确说明，不冒充自由理解。
- （赛马阶段历史说明）当时未做扶摇真实请求测试；最终交付已由 Node `data-access/` 真实联调扶摇 REST + 托管 MCP 与 iFinD MCP（6/6 通过），见 §8。浏览器内 `scripts/fetch_fuyao.mjs` 仍只做无前端 Key 回退检查。
- 30 秒逐笔为种子模拟数据；事件/日历/热榜为合成演示，均逐条标注，不冒充真实源。
- 未查看其他赛马目录，未参考其他实现；所有设计取舍为独立完成。

## 6. 交叉审查与修订（修改轮执行，2026-12-22）

- **交叉审查意见（已读）**：`round1_review_by_A_deepseek.md`（A 自评缺口：开源清单 1–8/9/10 未补齐、跨标的组合、扶摇未联调、浏览器仅 Chromium）；`round1_review_by_C_deepseek_substitute.md`（A 版 P0-1 未来函数/来源矛盾；P1-1 pending、P1-2 频率/时段、P1-3 沙箱、P1-4 通知中心、P1-5 规则体检、P1-6 数据源预检/源级表、P1-7 模板库元数据；P2-1 hash、P2-2 时间线/审计导出、P2-3 恢复冷却语义、P2-4 回归测试盲区）。另读 `Q1_开源借鉴清单.md`。
- **本轮修订（逐条见 `修改记录.md`）**：
  1. **P0-1 已修复**：`runTaskNow` 先校验 `dueAtSlot`，非调度时点拒绝并提示下一次评估、不写生产；`resourceQuality` 增加 PIT 未来数据拦截；`evaluateRule` 从叶子统一生成 `sourceKind/sourceLabel/asOf`；编辑器保存/版本检查遇 `notDue` 以 amber 提示且不写触发。新增引擎 I 组 5 测试与浏览器 P0 步骤。
  2. **P1 全部落地**：`forCount`/pending 防抖（预置 T12 + 3 个模板 forCount=2）；`maxTriggersPerDay`/`expiresAt`/`repeatPolicy`/`sessionOnly`；`inhibited` 显式抑制 + 数据健康提醒；通知中心（站内/飞书模拟/邮件模拟、指纹+FNV-1a 短 hash、已读/静音/送达状态、测试通知、静默队列、免责声明）；17 条模板库（why/limitations/notAdvice，一键带入不生效）；`checkRuleHealth` + UI 体检；`replayRule` 独立沙箱（不污染生产，可放弃/采用）；状态迁移时间线 + 完整审计 JSON 导出；`SeedAdapter/FuyaoAdapter.precheck` + 源级健康表 + fail-closed（Fuyao 无 Key 不请求不伪造）；新增 `volume_median_ratio` 与 `drawdown_high` 条件。
  3. **P2**：指纹 hash 已实现并展示（去重键保留可读指纹，见 `修改记录.md` 折中说明）；时间线/审计导出已实现；恢复清冷却语义已在 README/说明页写清；测试从 58→82、浏览器 57→80，保留旧断言不删弱。
  4. **吸收其他两版/开源**：借鉴 C 版每版本运行/触发次数列、合规事件同屏与未触发组合解释；借鉴 B 版“每条解释带来源”形式并升级为由叶子实际来源统一生成；吸收 Alertmanager/PanWatch/freqtrade/radar/Sequoia-X/OpenBB/UnusualVolumeDetector/Grafana/qlib/OpenStock/TradingView-Webhook-Bot 的告警工程、频率控制、体检/沙箱、数据源预检、中位量基线、通知渠道等设计（见 README 第 12 节）。
- **保留 / 放弃的设计**：保留确定性解析器（不接线上 LLM）、一层条件组与同规则多标的组合、纯静态无外网架构；不照搬 C 版任务抽屉（详情页已覆盖）、不引入真实推送网关/后端定时（无凭证且任务基线为纯静态演示）、不宣称扶摇已联调。
- **验证证据**：修改轮 `node tests/engine.test.mjs` 82/82 通过；`node tests/browser_check.cjs` 80/80 通过。最终合并版复跑：浏览器 92/92（新增 T01–T12 移动任务详情）、live_check 16/16、verify 6/6；console=0、pageErrors=0、failedRequests=0、全页面无横向溢出；详见 `修改记录.md` 与 `测试说明.md`。

## 7. 多模型赛马、交叉审查与最终整合（主脑补记）

- **赛马机制**：三模型独立实现同一题——A DeepSeek-V4.1-Flash（本版）、B ChatGPT/Codex GPT-6 Luna、C CodeBuddy Kimi-K3.2（Kimi 在收尾阶段 429 额度耗尽，WorkBuddy 接力同样 429；C 由主脑按实际产物补齐文档并做修订轮）。
- **互相挑刺**：两轮完整评审报告见 `00_调度与审查/赛马评审/round1_review_by_A_deepseek.md` 与 `round1_review_by_C_deepseek_substitute.md`（ChatGPT 评审/修改均未实际产出，已如实记录）；结论 A 版综合第一，但发现 A 的 P0-1 未来函数（09:32 手动检查日线任务用了 15:00 收盘数据）及开源 10 条缺口。
- **A 修改轮**：见 §6 与 `修改记录.md`；P0 已修，开源源清单 1–10 项全部落地，82 引擎测试 + 80 浏览器步骤通过。
- **C 修改轮**：DeepSeek-V4.1-Flash 接力修复 C 的 11 项 P1，C 版 34/34 测试通过（详见 C 目录 `修改记录.md`），作为对照版保留。
- **GitHub 开源借鉴**：OpenStock、QuantDinger、Sequoia-X、PanWatch、radar、UnusualVolumeDetector、Alertmanager、Grafana、OpenBB、qlib、freqtrade、lightweight-charts 等；清单与落地映射见 `README.md` 第 12 节与 `00_调度与审查/Q1_开源借鉴清单.md`。

## 8. 最终交付增补：扶摇 + iFinD 真实数据接入与合并（2026-12-22 23:5x）

- **真实数据接入层 `data-access/`**（Node 20+，零第三方依赖）：`src/mcp.mjs`（Streamable-HTTP MCP 客户端）、`src/credentials.mjs`（环境变量或 `~/.dsh/secrets/` 读凭证，绝不打印明文）、`src/fuyao.mjs`（扶摇 REST + 6 个托管 MCP 端点）、`src/ifind.mjs`（iFinD MCP 14 工具，解两层 JSON envelope）、`src/watchlist.mjs`；`scripts/verify.mjs`（6 项真实验收）、`scripts/fetch-snapshot.mjs`（生成快照）。
- **实测结果**：`node data-access/scripts/verify.mjs` → **6/6 通过**（扶摇 REST 12 股行情/估值/热榜 100/涨停 36/跌停 27；扶摇托管 MCP 21 工具与 REST 交叉一致；iFinD MCP 14 工具 + 公告 20 条/资讯 48 条/热榜 10 条）；真实快照 `data/live_snapshot.json`、验收 `data/data_access_verification.json`、原文 `data/ifind_events_raw_2026-12-22.json`。
- **产品合并**：在 A 修改轮基础上合入「数据接入」只读页（8 KPI、12 股行情估值、异动解读、公告/资讯/热榜、6/6 验收卡），保留 data-access 与 live_check 测试；最终全量回归：引擎 **82/82**、浏览器 **92/92**（含 12 个任务详情 375px 遍历）、真实数据页 **16/16**、真实验收 **6/6**，console=0、375px 无溢出。
- **独立裁判终审与修复**：裁判报告 `00_调度与审查/赛马评审/final_judge_report.md` 给产品本体 GO（91.6 分），指出交卷 P0 演示视频缺失、P1 移动 T05/T09/T10 详情溢出与文档口径不一致、P2 雷达标签/自检计数/聚合断言。已补 133 秒演示视频、CSS 修复并遍历 12 任务详情（92/92 通过）、同步文档、修 P2 三项；复跑引擎 82/82、浏览器 92/92、live_check 16/16、verify 6/6。
- **凭证与合规**：凭证只在 Node 运行时从 `~/.dsh/secrets/` 或环境变量读取，未写入任何交付文件/快照/日志；浏览器内不持有 Key；真实快照为 2026-12-22 收盘后静态数据（非实时），与种子回放/合成事件分开展示。
- **裁判审定**：三份互评 + 修改记录 + 最终全量测试作为终审证据；主脑（DeepSeek-V4.1-Flash）最终审定通过，提交版为 `01_风险雷达_提交版/`。

- 审定结论：
- 合并入最终提交版的模块：
- 备注：

## 9. 最终交付补充（裁判 P1/P2 修复与演示视频）

- 新增 `demo_hengjian_133s.mp4`（133 秒 1440×900，TTS 旁白 + 中文字幕，真实产品操作录屏）；已登记 README/交付清单/DEMO，并同步 GitHub Pages。
- 修复 375px 任务详情溢出（`.tag` 换行、移动端 `.leaf-table` 固定布局与单元格断词、badge/卡片换行），浏览器自测从 80 步扩为 92 步，T01–T12 全部任务详情 375px `scrollWidth=375`。
- P2：风险雷达标签改为“种子字段计算（含 1 维合成演示）”；自检预置任务计数按 `preset` 统计；测试聚合断言改为与 `aggregateTriggers` 实际分组数一致；重跑验收数据时间戳同步。
