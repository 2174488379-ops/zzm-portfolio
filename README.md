# 作品展示站 v1

- 用途：发给招聘方的项目展示页，公开四个项目的流程与脱敏材料。
- 入口：`index.html`
- 结构：`styles.css`（视觉）、`script.js`（进度条/进场动画，可选）、`assets/`（截图、视频、简历 PDF）。
- 部署：纯静态，无构建；可直接拖到 Cloudflare Pages / Netlify / Vercel / GitHub Pages，或 `python3 -m http.server 8080` 本地预览。
- 已设置：`<meta name="robots" content="noindex, nofollow">` + `robots.txt`（不被搜索引擎收录）；`_headers` 为支持的主机加安全头/缓存头（GitHub Pages 会忽略）。
- 视频：`assets/lanxi-13.5s.mp4`（H.264 / AAC，1920×1080，24fps，13.5s，约 5.5MB），原片 25MB。
- 04 专题：`interview.html`（访谈准备 → 后期整理 → AI × Agent 工作流）；**2026-12-22 17:50 起已按作者要求撤下访谈原片、封面与在线播放入口**，只保留方法、脱敏文字与抽帧联系表 `interview-contact.jpg`（原片在本机 `_work/2026-12-22_作品展示站_v2审核/_备份_改前/` 备份，不入库、不外链）。
- 内容边界：01–03 是个人项目 / 个人自评；04 是课程团队项目。不是客户案例；数字来自项目记录与作品集原稿。未公开源码/数据库/完整业务数据。
- 维护：改文案例子、时间或截屏时，以本页与当前简历 PDF 为准；旧 3 页作品集未同步本轮口径，不要外发。

## 以后有新项目：同一网址继续加

1. 把新项目的截图 / 视频放进 `assets/`。
2. 打开 `projects.js`，复制里面被注释的 `{ ... }` 模板，取消注释，按字段改：
   `no`、`type`、`year`、`title`、`kicker`、`summary`、`metrics`、`steps`、`images`、`link`。
3. 保存后刷新页面（本地打开也生效）——`#more` 区块会自动多一张新项目卡片。没有新项目时这里显示“下一件做出来，会出现在这里”。
4. 重新发布覆盖同一个站点（**同一个网址**，不用再新建网站）。

> 01–03 为手工排版的深度版；04 是独立专题页 `interview.html`，并在 `projects.js` 的 `window.ZZM_MORE_PROJECTS` 中登记了一张卡片（`id: 'interview'`）。之后的新项目用同一份卡片模板。卡片是纯 DOM 渲染，新增数据全部用 `textContent`，不会带进 HTML 注入。
> 记得：对外只放工作流和脱敏截图，不上传源码、真实客户数据；图片先用压缩版，视频控制在 ~5–6MB。

## 2026-12-22 16:18 内容修订（用户反馈）

- 工作意向城市只保留杭州，不出现上海。
- 项目名去掉“智能”：统一为“ZZM 餐饮经营系统”。
- 数据口径改为“线上全流程仿真”，不再写“真实业务闭环/真实业务”；HONEST BOUNDARY 补“没有跑过真实营业，也没有真实营收”。
- 点单页 / 商家驾驶舱两张手机截图统一为 9:16 外框、320px 最大宽度（`shot-frame` + `object-fit: cover`），底部 caption 对齐。（**17:55 v2 已改**：改用 774×1678 原始比例，见文末“审核版 v2”。）
- 站内下载简历 `assets/zhaozuming-resume.pdf` 与 canonical 简历同步到同一口径（1 页；兼容版 473,744 B，sha256 `2b0410180bed861005b84fdc2a41af6e9a61f2739ce6c40171f7d8d15501af09`）。
- **23:42 更新**：简历按舅舅反馈重写为「为什么做 → 做了什么 → 结果」，补明工具使用；站内 `assets/zhaozuming-resume.pdf` 同步为兼容版 443,743 B，sha256 `e586c978b35aa2db0218595e194e37fc5ee01106dde6419d5851a2677d6cd42d`。
- **00:20 更新**：用户要求再删 60% 字、放大字号、亮点前置。新版为「3 个大数字 + 为什么 / 做了什么 / 结果」极简版，HTML 可见文本 2240 → 854 字符（-61.9%，汉字 1081 → 356，-67.1%）；站内 `assets/zhaozuming-resume.pdf` 同步为兼容版 **234,755 B**，sha256 `01b75b1f7cb57b9e73195db03ca9f90dba9532ed7c429a069539c4cad92410b8`。
- **00:24 更新（v4）**：删「校红十字应急救护培训基地」经历（只留校无人机协会）；三个项目各配一张真实成品缩略图（`assets/resume_zzm.jpg` / `resume_lanxi.jpg` / `resume_wechat.jpg`）；继续删字到 HTML 可见文本 **773 字符 / 313 汉字**（较 12-22 原版 2240/1081 为 **-65.5% / -71.0%**）；兼容版 **228,901 B**，sha256 `fb87a115cc0773d05b72c3e54f02235e5cde0afb24bea81d478fbcfddd08af47`（raw 613,460 B，1 页 A4）。站内 `assets/zhaozuming-resume.pdf` 已同步 v4。
- **00:38 更新（v5）**：右上联系方式改为「电话 / 微信 / 邮箱」三行带标签对齐；`2027 届 · 杭州` 与 `2027.07 起全职` 并列为徽标；韩语 TOPIK 2 级（151/200）从联系栏移到教育行尾灰字；工具扩为 4 组（AI 工具 / 云端·数据 / 内容·设计 / 本地知识库），并补上 HR 能看懂的用途说明（AI 开发工作台、多 Agent 协作、云服务、大模型、实时行情、公告资讯等）。仍为 1 页 A4；兼容版 **272,273 B**，sha256 `151fc789508e1512b9cc3667fc016f8b8c6eb1cc257374a07bdaeb030deba80f`（raw 707,688 B）。站内 `assets/zhaozuming-resume.pdf` 已同步 v5。
- **00:45 更新（v5.1）**：统一全部日期为 `YYYY.MM – YYYY.MM`（补全年份、月份零补齐；校无人机协会按档案写 `2024.09 – 2025.09`），日期用等宽数字并统一右对齐/字号；修正工具口径：`T3 Code（ADE，多 Agent 操作平台）`、`DeepSeek Harness（单 Agent）`。仍 1 页 A4；兼容版 **270,344 B**，sha256 `4daa714b4440fc2c296466ce38b3c6646952376a8555f666d59cf5e241a3d3cd`（raw 703,378 B）。站内 `assets/zhaozuming-resume.pdf` 已同步 v5.1。

- **00:54 更新（v6，当前）**：按优秀 AI 简历案例改版（Aced 15 份过微软筛选 PM 简历：80% 一页、67% bullet 带数字；36氪/腾讯云：写清楚「关键决定 → 怎么验证 → 当前边界」而不只列工具）。subline 改「独立交付 3 个 AI 项目 · 问题定义 → 取舍 → 验收」；ZZM 写「点餐→后厨→报表闭环」、兰溪写「Blender 白模先锁运镜 + 4 道验收门」、公众号写「口播→长文→核查→草稿」；页脚加作品集链接。三张缩略图换成真实关键帧：ZZM 成片 13.0s「客人点单，像点外卖一样顺手」、兰溪成片 9.2s「兰江余晖」、公众号《谁在消费》首屏。仍 1 页 A4；兼容版 **282,528 B**，sha256 `7b6e3192fb2921ac4ab01ee74c25be046e35fc354c8aa1a29eecbd1ce4a346bc`（raw 1,012,411 B，sha256 `9ac39f19fcaac65fcaab2734c2f6eea06e283ffc3609e126fcbe1d88d75de544`；HTML sha256 `66b35aaed0d5ba3c9607360a4ca5d52905fe2b6db02a9ea556f4888461ce8ec7`）。站内 `assets/zhaozuming-resume.pdf` 与 3 张 `assets/resume_*.jpg` 已同步 v6。**BOSS 只保留简历附件（275.9KB，更新于 2026.12.22 23:54）；作品集改走站内链接（页脚 + 在线沟通发送），不再上传作品集 PDF 附件。**

## 2026-12-22 16:43 归档

- 当前状态：已于 **2026-12-22 17:27** 上线 GitHub Pages（见下节）；Netlify 临时链接与 Cloudflare Quick Tunnel 均已废弃，不要外发。
- 归档包：`../归档_2026-12-22_作品展示站/`（16:45 的状态快照：交付记录、交接卡、详细交接、4 张最终截图、归档索引）。
- 上线后的回填（17:27 已补）：本文件、`_work/2026-12-22_作品展示站_v1/交付记录.md`、今日日志。

## 2026-12-22 17:10 新增 04 · 组织领导力访谈与影片

- 首页：meta / og 描述、HERO 文案与索引（04 WORKS）、导航（04 访谈）、三个原有项目的计数 `/ 04`、manifesto 改为四个项目。
- 新页面 `interview.html`：从约 100 分钟访谈到 24 题 / 15 版提纲、中韩双语 2.86 万字文稿、13 页 PPT 与 4:16 竖屏影片；页面含内嵌视频（poster + 自托管 mp4）、前期准备、后期证据链与 AI × Agent 五步流水线。
- 新增卡片：`projects.js` 写入了 `id: 'interview'`，#more 自动渲染一张可点击到 `interview.html` 的卡片，`#moreEmpty` 自动隐藏。
- 新页面沿用 `styles.css` 并追加约 330 行专属样式；`script.js` 未改；整体仍是无构建静态站。
- 已本地验证（127.0.0.1:8787）：宽度 1440 / 1024 / 768 / 390 / 320 无横向滚动；全部图片加载；视频 readyState 4、duration 256.3s、720×1280；无控制台错误；所有 reveal 在正常滚动后显示。
- 内容边界：课程团队项目；不公开受访者 / 公司 / 组员姓名、原始录音、逐字稿全文与业务数据。成片出镜与字幕属于原片；对外公开前请确认受访者同意。

## 2026-12-22 17:27 正式上线（GitHub Pages）

- **唯一对外链接：https://2174488379-ops.github.io/zzm-portfolio/**
- 04 专题页：https://2174488379-ops.github.io/zzm-portfolio/interview.html
- 公开仓库：https://github.com/2174488379-ops/zzm-portfolio （GitHub Pages 来源 `main` / 根目录，无构建，已上线 HTTP 200）。
- 以后更新：在本目录改完 → `git add -A && git commit -m "…"` → `git push`（origin = `git@github.com:2174488379-ops/zzm-portfolio.git`）；GitHub Pages 自动重建，同一个 URL。
- 本机凭证：GitHub 账号 `2174488379-ops`（用 QQ 邮箱 2174488379@qq.com 找回账号，未新注册）；密码只存 macOS 钥匙串（service `github.com` / account `2174488379-ops`），SSH 推送用 `~/.ssh/id_ed25519`。不要把密码写进任何文档。
- 2026-12-22 17:26–17:27 线上验收：首页 4 项目、7 张图滚动后全部加载；`interview.html` 视频 readyState=4 / duration=256.3s / 720×1280；无横向溢出、无口令、HTTP 200。
- ⚠️ 受访者同意（v1 状态）：用户（作者）当时明确要求把访谈视频放进公开作品集；**受访者本人是否同意公开传播尚未另行核实**。**v2 已按作者 17:50 的最新要求撤下全部访谈视频与下载，此事不再适用。**

## 2026-12-22 17:55 审核版 v2 · 撤下访谈原片，统一小程序截图

- **用户要求（17:50）**：公开站删掉采访视频；保留全过程、方法、工作流、AI × Agent 做法和图片佐证。**用户先审核，审核通过前不得提交小影申请、不得把链接当已审核版外发。**
- 04 专题：`interview.html` 的 `<video>`、mp4 下载与海报全部撤下，`#film` 左侧改用脱敏抽帧联系表 `assets/interview-contact.jpg`；文案改为「组织领导力访谈与整理」，保留“做过 4:16 竖屏片”的过程事实，不再承诺在线观看。`assets/interview-film.mp4`、`assets/interview-poster.jpg` 已 `git rm`（仍未删本地备份）。
- `index.html`（hero / 索引 / manifesto 的问句）、`projects.js`（`interview` 卡片）同步改成「访谈与整理」口径。
- 小程序两张截图用微信开发者工具 774×1678 模拟器重截为同版式：`assets/zzm-order.png`（17:54，口水鸡 ×4 + 拍黄瓜 ×2，合计 ¥188）、`assets/zzm-dashboard-crop.png`（17:53，商家驾驶舱 / 2026-12-22，今日营收 ¥0）。CSS `.shot-frame` 的 `aspect-ratio` 由 `9 / 16` 改为 `774 / 1678`，不再用 cover 裁掉点单页底部；两张均 320×694（1440 宽时）。
- 本地验收（`http://127.0.0.1:8899/`，job `bash-37e2be614a6a4a0f`）：index 1440/768/390/320 全宽度 `scrollWidth == innerWidth`、7 图全部加载、唯一 video 是《兰溪》兰溪 13.5s、所有 `.reveal` 滚动后可见（390 首次采样 1 个未触发，滚到底等 700ms 后为 0）；interview 同四个宽度无横向溢出、`video` 0、mp4 链接 0、唯一图 `interview-contact.jpg` 加载正常、reveal 0；console error 0。
- 备份：改动前整站（含视频）在本机 `_work/2026-12-22_作品展示站_v2审核/_备份_改前/`，不入库。
- **干净发布（18:02–18:03）**：为了不让旧提交里的访谈视频继续留在公开 GitHub 历史里，删除了刚建的同名仓库并用 `zzm-portfolio` 重建，重新推送为**单条 root commit `0092324`**（`Portfolio v2 — 赵祖名 · AI 产品与工作流作品展示`，其父链为空、不再含 562a801 / e1b869b）；SSH origin 不变，Pages 重新设为 `main` / 根目录。旧 commit `562a801` 与旧文件 `assets/interview-film.mp4`、`assets/interview-poster.jpg` 均在线 404。
- 线上地址不变：https://2174488379-ops.github.io/zzm-portfolio/ 。回复 200 后复验：首页标题、4 个项目、7 图加载、video 仅《兰溪》13.504s；访谈页 video 0、mp4 链接 0、仅 `interview-contact.jpg`；`.shot-frame` 320×694（1440）；320–414 宽均 `scrollWidth == innerWidth`，慢速滚动后 reveal 全部显示。小影官方校招申请（Edge 已填未交，项目链接字段为空）等用户审核后再提交。

## 2026-12-23 20:10 首屏补到岗口径

- `index.html`：hero-tags 加「在读可远程」「寒假 4–6 周可短期驻场」；contact-note 加「在读可远程 / 寒假可短期驻场」。
- 原因：v7.1 简历与站点都没写可到岗方式，FDE 类岗位会误以为只能等 2027.07 毕业。

## 2026-12-31 20:21 简历 v7 同步与口径纠正

- 修正：到岗口径由「寒假 4–6 周可短期驻场」改为「毕业前可线上参与 / 2027 年 7–8 月毕业后全职到岗」；成本数字去掉「较 PostgreSQL 方案省约 92%」，改为「自估月运行成本 / 线上仿真体验版」。
- 简历：站内 `assets/zhaozuming-resume.pdf` 同步为 2026-12-31 纠错版 v7（1 页 A4，1,059,900 B，sha256 `1c2e0089e0b094021eeb19cc7719c19f6097f497721d64422e9e391287e72e83`）。v7 同步纠正：寒假可线上实习→毕业前可线上参与；真实营业/真实业务闭环→线上全流程仿真（非真实营业）；删去省约 92%；视频 90+ 标为自评、成本标为自估。
- 线上：推送本提交后待核验网站首页与 PDF。

## 2027-01-02 项目介绍升级（个人延伸 + 验证/边界 + 能力沉淀）

- 触发：2027-01-02 20:49 用户拍板执行 2027-01-02 学习草案的第 1、2 条（作品集补「个人延伸」+ 各项目「怎么验证/边界 + 能力沉淀」；投递前 JD 证据映射 + 证据速查表）。
- `index.html`：
  - 导航加「05 延伸」；新增 `#beyond`「个人延伸」区块（6 张卡：AI × Agent 工作流、视频拆解与取帧、每日一知、调研与话术、本地知识库实验、飞书 + AI 自动化流水线），全部标注个人项目/学习实验边界。
  - 01 系统 `duo-copy` 增加 `HOW IT'S VERIFIED`（10 场景真机验收 5/4/1、4 桌 9 菜 4 单 682 元仿真、成本自估 19.9 元/月）与「能力沉淀」。
  - 02 视频 `video-notes` 由 3 卡改 4 卡（2×2）：`REUSABLE ASSETS` / `HOW IT'S VERIFIED` / 「能力沉淀」/ `BOUNDARY`。
  - 03 内容 增加 `verify-pair`：`HOW IT'S VERIFIED`（41 篇 / 17 期 / 565 关注 / 5,872 字）与「能力沉淀」。
  - #more 的 intro 由开发说明改成面向招聘方的「同一个网址，持续更新」。
- `interview.html`：导航加「05 延伸」；end-grid 由 3 块增为 5 块（补「怎么验证」「能力沉淀」）。
- `projects.js`：`interview` 卡片步骤由 3 条增为 4 条（补「验证与沉淀」）。
- `styles.css`：`.video-notes` 改 2 列；新增 `.verify-pair` 与 `.beyond` / `.beyond-card` 样式及 1040 / 760 响应式。
- 本地验证（127.0.0.1:8899，Chromium）：index 1280 与 390 宽均无横向溢出；7 图滚动后全部加载；.reveal 全显示；beyond 6 卡、verify-pair 1 组、video-note 4 卡、more-card 1 张；console error 0。interview.html 390 宽无溢出、5 个 end-grid 块、无 video、图片全加载、console error 0。
- 配套文档：`../2027-01-02_证据速查表_v1.0.md`、`../2027-01-02_投递流程优化_学习卡与话术_v1.0.md`；交付记录在 `_work/2027-01-02_作品集升级/交付记录.md`。
