# 同花顺 Q1 · 风险雷达数据接入层

**结论（2026-12-22 真实验收）：扶摇金融数据（REST + 托管 MCP）与同花顺 iFinD MCP 两条数据源均已接通，6/6 项检查通过。**
验收报告：[`reports/verification.json`](reports/verification.json)；真数据快照：[`../data/live_snapshot.json`](../data/live_snapshot.json)。

本目录是「01 可配置投资监控与风险雷达」的数据底座：无第三方依赖（Node 20+ 原生 fetch），可独立运行、可被交付网页直接引用。

---

## 1. 接了什么

| 数据源 | 接入方式 | 本次实际取到的真实数据 |
|---|---|---|
| **扶摇金融数据（同花顺）** | REST，`X-api-key`；`https://fuyao.aicubes.cn` | 12 只观察股收盘快照（价格、涨跌幅、开高低、成交量额）、估值（PE TTM / PE MRQ / PB / PS / PCF）、热股榜 Top 100、涨停池 36 只、跌停池 27 只、10 只观察股的 **个股异动原因（AI 解读）** |
| **扶摇托管 MCP** | `POST /mcp/a-share`，`X-api-key`，Streamable HTTP | `initialize` → `Mcp-Session-Id` → `tools/list`（21 个工具）→ `get_a_share_prices_snapshot`，与 REST 价格逐项对上（交叉验证） |
| **同花顺 iFinD MCP** | `POST https://api-mcp.51ifind.com:8643/ds-mcp-servers/hexin-ifind-ds-mcp`，`Authorization: <token>` | 14 个工具：`search_notice` 公告、`search_news` 资讯、`search_trending_news` 热榜、`get_stock_summary` 等；本次拉取 12 只观察股 **公告 + 48 条个股资讯 + 10 条热榜资讯** |

> 扶摇另有 5 个托管端点：`/mcp/a-share-index`、`/mcp/fund`、`/mcp/futures`、`/mcp/options`、`/mcp/meta`。本作业只用 A 股核心端点。

### 数据源实拍（快照里的真实数据，不是 seed 合成演示）

- 2026-12-22 收盘：中际旭创 401.43 元 **-9.91%**、天孚通信 -10.15%、新易盛 -11.06%、源杰科技 -11.71%、沪电股份 -9.50%；常山北明 19.32 元 +2.82%，且位列同花顺热股榜 **第 1 名**。
- 扶摇 `anomaly-analysis-list` 给 10 只观察股返回「大跌」异动解读，如中际旭创：*CPO 板块下跌 / 美国芯片出口管制法案*；华胜天成：*此前涨幅较大 / 业绩亏损 / 换手率较高*。
- iFinD `search_notice`：中际旭创 12-22《H 股公告（翌日披露报表）》；宁德时代 12-17 参股公司股权重组公告、12-21 员工持股计划过户等。
- iFinD `search_news`：宁德时代 12-16 与 CIP 签约墨西哥 1.64GWh 储能大单、12-15 回应股价腰斩等。
- iFinD `search_trending_news`：10 条全市场热榜（含热度值）。

---

## 2. 目录

```
data-access/
├── src/
│   ├── mcp.mjs            # 无依赖 Streamable-HTTP MCP 客户端（JSON/SSE、Mcp-Session-Id、重试）
│   ├── credentials.mjs    # 从 env 或 ~/.dsh/secrets/*.txt 读凭证（绝不落明文到产物）
│   ├── fuyao.mjs          # 扶摇 REST + 6 个托管 MCP 端点适配
│   ├── ifind.mjs          # iFinD MCP 适配（解开两层 JSON envelope）
│   └── watchlist.mjs      # 从数据种子读 12 只观察股 → thscode（.SH/.SZ/.BJ）
├── scripts/
│   ├── verify.mjs         # 真实验收 6 项（写 reports/verification.json）
│   └── fetch-snapshot.mjs # 拉真实数据、归一化、写 ../data/live_snapshot.json
├── out/
│   ├── live_snapshot_2026-12-22.json        # 归一化真实快照（产品用）
│   └── ifind_events_raw_2026-12-22.json     # iFinD 公告/资讯完整原文（证据用）
├── reports/verification.json   # 6/6 验收证据（耗时、样例、交叉核对）
├── .env.example
└── package.json
```

---

## 3. 跑起来（2 条命令）

凭证已按本机安全方式放好（`~/.dsh/secrets/fuyao_api_key.txt`、`~/.dsh/secrets/ifind_mcp_token.txt`，chmod 600）。
如需在新机器重跑，设置环境变量 `FUYAO_API_KEY` / `IFIND_MCP_TOKEN` 即可（env 优先）。

```bash
cd data-access
node scripts/verify.mjs          # 真实验收：6/6 ✅，写 reports/verification.json
node scripts/fetch-snapshot.mjs  # 重新拉全部真实数据并生成 ../data/live_snapshot.json
```

也可以用 `npm run verify` / `npm run fetch`。不需要 `npm install`；Node 20+（本机 v26.0.0）。

### 验收结果（2026-12-22 实跑，细节见 reports/verification.json）

| # | 检查 | 结果 | 证据 |
|---|---|---|---|
| 1 | 扶摇 REST 12 股价格快照 | ✅ 12/12 | 300750 收 207.76，300308 收 401.43 |
| 2 | 扶摇 REST 估值快照 | ✅ | 300750 pe_ttm=10.962、pb=2.485 |
| 3 | 扶摇 REST 热股榜/涨停池/跌停池 | ✅ | 热股榜 100 条、涨停 36 只、跌停 27 只 |
| 4 | 扶摇托管 MCP tools/list + snapshot | ✅ 21 工具 | 与 REST 数值一致（交叉验证） |
| 5 | iFinD MCP tools/list + search_notice | ✅ 14 工具 | 返回 2026-12-17 宁德时代公告 |
| 6 | iFinD MCP search_news + trending | ✅ | 返回宁德时代资讯 + 热榜资讯 |

---

## 4. 统一快照结构（`../data/live_snapshot.json`）

```jsonc
{
  "schema_version": "1.0",
  "as_of": "2026-12-22",
  "generated_at": "...",
  "source_window": {"start": "2026-12-15", "end": "2026-12-22"},
  "sources": [ /* 两源说明、调用过的方法、mcp 交叉验证、tool_count */ ],
  "watchlist": [ {"code","name","thscode"} × 12 ],
  "quotes": [ {
    "code","name","thscode",
    "last_price","price_change","price_change_ratio_pct",
    "open_price","high_price","low_price","prev_price",
    "volume","turnover_yuan",
    "pe_ttm","pe_mrq","pb_mrq","ps_ttm","pcf_ttm"
  } × 12 ],
  "hot_stocks": { "period":"day", "total":100, "top":[ /* 前30名 */ ], "watchlist_hits":[ /* 命中观察股 */ ] },
  "limit_up_pool": { "total":36, "watchlist_hits":[], "sample":[ /* 前20 */ ] },
  "limit_down_pool": { "total":27, "watchlist_hits":[], "sample":[ /* 前10 */ ] },
  "anomalies": [ { "thscode","stock_name","tag_name","keyword_list","analysis_content" } × 10 ],
  "announcements": [ { "code","name","thscode","date","title","snippet","source" } ],
  "news": [ { "code","name","date","title","snippet","sourceName","url","source" } ],
  "trending": [ { "rank","title","heat","sourceName","url","snippet" } ],
  "counts": { /* 各分区条数 */ },
  "diagnostics": { /* 每次调用的 ok/耗时/条数，不含密钥 */ },
  "notes": [ /* 来源口径与免责声明 */ ]
}
```

- 事件按观察股归属；`announcements/news` 里的 `snippet` 是截断片段，完整原文在 `../data/ifind_events_raw_*.json` 的 `content`。
- 所有记录带 `source` 字段，可追溯到「fuyao / iFinD MCP · search_notice / search_news」。
- 快照中**没有任何 API Key / Token**（凭证只在 `src/credentials.mjs` 运行时读取）。

---

## 5. 接入交付网页的约定

产品 `app.js` 的 `boot()` 会 fetch `./data/live_snapshot.json` 与 `./data/data_access_verification.json`，由「数据接入」页只读展示；字段映射：

| 页面元素 | 快照字段 |
|---|---|
| 观察股行情卡片 / 涨跌榜 | `quotes[].last_price / price_change_ratio_pct / turnover_yuan` |
| 估值风险（高估/低估） | `quotes[].pe_ttm / pb_mrq / ps_ttm / pcf_ttm` |
| 「为什么大跌 / 异动解读」 | `anomalies[]`（按 `thscode` 关联，`analysis_content`） |
| 公告事件 | `announcements[]`（按 `code` / `date`） |
| 新闻资讯 | `news[]`（按 `code` / `date`；`url` 可跳原文） |
| 热榜监控 | `hot_stocks.watchlist_hits[]`（如 常山北明 #1） |
| 涨停/跌停复盘 | `limit_up_pool` / `limit_down_pool` 的 `total` 与 `sample` |
| 全市场热榜 | `trending[]` |

**数据口径标注（页面必须保留）：** 行情/估值/热榜/涨跌停池/异动解读来自扶摇（同花顺）REST；公告/资讯/热榜资讯来自 iFinD MCP；快照是 2026-12-22 收盘后的静态快照，页面标注「历史快照，非实时行情」。`market_seed.json` 里的 `event_demo` 仍是合成演示（真实事件在 `live_snapshot` 的 `announcements/news/anomalies`）。

> 页面演示时实时数据接入按钮**不要调用浏览器直连**（CORS + 不能把 key 暴露在前端）；本目录的 `scripts/fetch-snapshot.mjs` 是唯一取数通道：Node 拉取 → 生成 JSON → 页面读 JSON。

---

## 6. 实测记录（踩过的坑，写给下一位）

- **iFinD 有限流**：短时间密集调用会返回 `status: 429 / 请求过于频繁，请降低频率`。`fetch-snapshot.mjs` 每只股票之间留间隔（≈1.5s），429 用退避重试。**不要并行轰炸** 24 个 search 请求。
- **iFinD search_notice 有时 `data` 不是数组**（返回提示文本），`Array.isArray` 判断后再取，否则会 `slice is not a function`。本适配器对非数组按 0 条处理并继续；若连续失败请降速后重跑。
- **扶摇偶发 TLS 超时**（尤其在冷启动 / 并发大时）：`FuyaoClient.rest` 默认 2 次重试 + 30s 超时；`McpHttpClient` 同样可重试。
- 扶摇 REST 成功返回 `{code:0, message:"success", data:{timestamp,total,item:[...]}}`；MCP 工具结果则是 `text` 里的同名 JSON，`mcpJson()` 已解开。
- iFinD 工具结果是「字符串包字符串」：`result.content[0].text` → `JSON.parse` → `{code:1, msg, data:"[...json]"}` → `data` 再 parse。`IfindClient.callTool` 已处理。
- MCP 必须先 `initialize` 拿 `Mcp-Session-Id`，后续请求带该头；`notifications/initialized` 通知不要解析 body（202/204）。

## 7. 来源

- 扶摇文档：https://fuyao.aicubes.cn/docs/ （REST + MCP 接口页）
- iFinD MCP 端点：`https://api-mcp.51ifind.com:8643/ds-mcp-servers/hexin-ifind-ds-mcp`（文档已在登录后页面核对）
- 验收记录：`reports/verification.json`；快照：`../data/live_snapshot.json`。
