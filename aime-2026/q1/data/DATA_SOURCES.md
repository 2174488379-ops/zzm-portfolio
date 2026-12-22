# 数据卡 · market_seed.json 口径与来源

本目录的 `market_seed.json` 以 `../01_风险雷达_数据种子/market_seed.json` 为底稿，行情/K线/指标等数据字段保持原值；2026-12-22 真实接入后仅更新了 `meta.sources` 的扶摇说明、`meta.limitations` 三条措辞，并追加 `meta.live_data` 指向真实快照（见第四节与 `data-access/README.md`）。合成演示项逐条带 `synthetic=true` 并在界面标注。**真实接口快照单独存放在 `data/live_snapshot.json`，不混入种子的合成事件引擎。**

## 一、真实数据（公开接口快照，非实时）

| 数据 | 内容 | 来源 | 时点 / 口径 | 产品中的追溯字段 |
|---|---|---|---|---|
| 全 A 收盘快照 | 5582 只：涨跌分布、成交额、PE/PB、涨跌停代理池、涨跌幅榜 | 新浪财经公开行情 `https://hq.sinajs.cn/` | 2026-12-22 22:33–22:40 KST 抓取；非实时 | `market.*`（`up/down/flat/median_pct/amount_yi/limit_up_proxy_count/...`） |
| 12 只观察股 140 日经前复权日 K | 中际旭创、新易盛、长鑫科技、东山精密、常山北明、宁德时代、天孚通信、华胜天成、寒武纪、电科网安、源杰科技、沪电股份（长鑫科技 101 日） | 东方财富公开 K 线接口 `https://push2his.eastmoney.com/api/qt/stock/kline/get` | 截至 2026-12-22 收盘 | `stocks[code].daily_bars[]`（date/open/close/high/low/volume/amount/pct/turnover）与 `indicators.*` |
| 12 只观察股 2026-12-22 1 分钟 K 线 | 每只 240 条（09:31–15:00，真实分钟内收盘价） | 同上（`klt=1`） | 2026-12-22 当日 | `stocks[code].minute_bars[]`；种子已算 `indicators.max_1m_drop_pct` / `max_5m_drop_pct` |
| 12 个指数 60 日收盘/成交额 | 上证指数、深证成指、创业板指、沪深300、中证500、中证1000、科创50、中证红利、国证成长、国证价值、深证综指、上证50 | 题目 `data_raw/index_history_20261222.json`（东财） | 截至 2026-12-22 | `indices[name].last/pct/ma20/ma60/history[]` |
| 交易日历 | 2026-12-02 至 2026-12-22 共 15 个交易日 | 种子 `trading_days` | 种子给定 | `trading_days[]` |

## 二、合成 / 模拟数据（界面逐条明确标注，不冒充真实）

| 数据 | 内容 | 标注 | 用途与限制 |
|---|---|---|---|
| 30 秒逐笔重放 | 常山北明 `000158` 09:31:00–09:31:33 共 12 笔，基准价 18.93，最大回撤约 4.28%（种子 `pct_from_open` 最低 -4.3%） | `tick_replay_demo.label` + 界面 `tag-sim`/`synthetic` | 仅用于验证 30 秒急跌规则引擎；**不代表真实 30 秒行情**，无公开免费逐笔源 |
| 公告事件 | `EV-DEMO-1` 示例：业绩预告披露窗口（合成演示），中际旭创，2026-12-23 16:00 | `synthetic: true` + 界面“合成演示” | 事件驱动演示；不是真实公告，不冒充新闻源 |
| 解禁日历 | `EV-DEMO-2` 示例：限售股解禁（合成演示），寒武纪，2026-12-24 09:30 | `synthetic: true` | 日历事件演示；不是真实解禁公告 |
| 热榜快照 | `EV-DEMO-3` 示例：热榜排名进入前 3（合成演示），新易盛，2026-12-22 14:30 | `synthetic: true` | 引擎由事件标题解析 rank=3，并合成附加 `prevRank=8`（界面注明为合成附加值）；不是真实热榜 |
| 涨跌停代理 | 涨幅 ≥ 9.8% / ≤ -9.8% 代理计数（种子已给 43/44 只） | `meta.limitations` + 界面说明 | 种子引擎仍用涨跌幅代理；真实扶摇官方涨停池 36 只/跌停池 27 只已接入 `data/live_snapshot.json`，见「数据接入」页 |

## 三、指标口径（与种子 `indicators` 校验一致，测试覆盖）

- **KDJ(9,3,3)**：`RSV = (C − LLV9) / (HHV9 − LLV9) × 100`（用最高/最低价，初始 `K=D=50`）；`K = 2/3·K_prev + 1/3·RSV`；`D = 2/3·D_prev + 1/3·K`；`J = 3K − 2D`。
- **MACD(12,26,9)**：`DIF = EMA12 − EMA26`；`DEA = EMA9(DIF)`；`HIST = 2 × (DIF − DEA)`。
- **MA(N)**：最近 N 个交易日收盘价均值（5/10/20/60）。
- **量比**：当日成交量 ÷ 前 5 日均量；**换手倍数**：当日换手率 ÷ 前 5 日均值换手率；**成交额比率**：当日成交额 ÷ 前 20 日均值成交额（与种子 `vol_ratio5` / `amount_ratio20` 一致）。
- **1 分钟急跌**：`(前收 − 现价) / 前收 × 100%`；**30 秒急跌**：`(窗口最高价 − 现价) / 窗口最高价 × 100%`（模拟逐笔）。
- **涨跌停幅度**：主板 10%、创业板/科创板 20%、北交所 30%（以交易所现行规则为准，条件可覆盖 `params.limitPct`；ST 按 10% 主板口径并允许覆盖）。

## 四、真实数据接入：扶摇 + iFinD（2026-12-22，真实验收 6/6）

- **落点**：`data-access/`（Node 20+ 零依赖适配层；详细说明见 `data-access/README.md`）。真实验收 `node data-access/scripts/verify.mjs` → **6/6 通过**，报告 `data-access/reports/verification.json` 并发布 `data/data_access_verification.json`；`node data-access/scripts/fetch-snapshot.mjs` 生成 `data/live_snapshot.json`（产品「数据接入」页读取）与 `data/ifind_events_raw_2026-12-22.json`（原文留存）。
- **扶摇（同花顺金融数据）REST + 托管 MCP**：`https://fuyao.aicubes.cn`，请求头 `X-api-key`（凭证仅在 Node 运行时读）。实测：12 只观察股收盘行情 12/12、PE TTM/PB/PS/PCF 估值、热股榜 Top 100、官方涨停池 36 只/跌停池 27 只、异动解读 10 条；托管 MCP `POST /mcp/a-share`（initialize → Mcp-Session-Id → tools/list 21 工具 → `get_a_share_prices_snapshot`）与 REST 逐项交叉验证一致。另有 `/mcp/a-share-index`、`/mcp/fund`、`/mcp/futures`、`/mcp/options`、`/mcp/meta` 五个端点未用于本作业。
- **同花顺 iFinD MCP**：`https://api-mcp.51ifind.com:8643/ds-mcp-servers/hexin-ifind-ds-mcp`，`Authorization` 传个人令牌；initialize/tools/list 14 个工具（`search_notice` 公告、`search_news` 资讯、`search_trending_news` 热榜、`get_stock_summary`、`fetch_edb`、`security_highfreq_quotes` 等）。本次真实调用：公告 **20 条**（10 只观察股命中；新易盛/东山精密 3 种检索词均 0 条）、个股资讯 **48 条**、全市场热榜 **10 条**。返回是「字符串包字符串」：`content[0].text` → parse → `data` 再 parse；`data` 可能不是数组而是提示文本，已按 0 条处理。
- **限制与实测坑**：扶摇高频动向（`/api/a-share/high-frequency/*`）官方未开放外部接入，30 秒/1 分钟真实逐笔不声称来自扶摇；扶摇 429 + `code=4001` 限流、偶发 TLS 超时（客户端重试）；iFinD 密集调用 429「请求过于频繁」，拉取脚本每请求 2.2s 间隔 + 退避；`search_notice` 需 `query,size,time_start,time_end`，`size≤20`，日期 yyyy-MM-dd。快照是 2026-12-22 收盘后静态数据，**非实时**；公告 `snippet` 是正文节选，全文在 raw 文件。
- **两套口径不混淆**：浏览器内 `FuyaoAdapter`（`config/fuyao.mcp.example.json`、`scripts/fetch_fuyao.mjs`）仍只是规则引擎回放适配器，未配置前端 `FUYAO_API_KEY` 时不请求、不伪造、回退种子；真实取数唯一通道是 `data-access/` 的 Node 脚本。`data/live_snapshot.json` 仅含展示数据，不含 API Key/Token。

## 五、参考依据（产品设计）

- 涨跌停制度与板块差异：沪深主板 10% / 创业板·科创板 20% / 北交所 30%，2026-07-06 起主板 ST/*ST 由 5% 放宽至 10%（新浪财经转载、中国基金报；以交易所现行规则为准）。
- 技术指标定义：中信证券投教技术分析常见指标、Go indicator 源码文档；KDJ/MACD 公式见上。
- 换手率科普：和讯投顾科普（极高换手代表筹码剧烈交换、分歧加大；不直接判断涨跌）。
- 监控告警工程：OneS 通知限流与静默时段、The New Stack《Taming Alert Fatigue》——事件指纹去重 + 冷却 + 静默 + 聚合，降低提醒疲劳。
- 产品合规边界：只做监控提醒与解释，不做确定性涨跌预测、收益承诺、买卖/仓位建议，不执行交易。
