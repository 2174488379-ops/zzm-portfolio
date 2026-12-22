/* 作品展示站 — 「MORE WORK / 持续更新」里的项目卡片
 *
 * 以后做出新项目：不改 index.html。
 *   1. 把图片 / 视频放进 assets/
 *   2. 复制一个对象，改成新项目的内容
 *   3. 保存，刷新同一个网址 → 新项目卡片出现在「MORE WORK」里
 *   4. 重新发布覆盖同一个站点（保持同一 URL）
 *
 * 字段都可选，除了 title；summary 建议 2–3 句，讲清 问题 → 做法 → 结果。
 * 完整专题页：interview.html
 */
window.ZZM_MORE_PROJECTS = [
  {
    id: 'interview',
    no: '04',
    type: 'INTERVIEW · AI WORKFLOW',
    year: '2026.11 — 2026.12',
    title: '组织领导力访谈与整理',
    kicker: '从 100 分钟对话，到有据可查的叙事',
    summary: '6 人团队围绕组织领导力做了一次约 100 分钟的深度访谈。我们把提纲迭代到第 15 版，整理出约 2.86 万字的中韩双语文稿与 13 页发表 PPT，并用 ASR、脚本与 Remotion / ffmpeg 走完 4 分 16 秒竖屏影片的制作流程。前期准备、后期整理与 AI × Agent 工作流，都留了可回溯的过程；公开版保留方法与脱敏图片佐证，不再展示访谈原片。',
    accent: 'teal',
    metrics: [
      { value: '24 题', label: '8 个理论模块 · 中韩对照' },
      { value: '2.86 万字', label: '15 版迭代 · 30 页 · 6 张表' },
      { value: '13 页', label: '最终发表 PPT' },
      { value: '4:16', label: '成片制作过程 · 51 段 · 51 条字幕' }
    ],
    steps: [
      {
        title: '前期准备：把想聊什么，变成能回答的问题。',
        text: '按组织领导力理论拆成 8 个模块，36 → 21 → 24 题，题目改到第 15 版；把抽象判断换成真实场景和具体动作，做中韩双语对照，再按分工执行约 100 分钟的访谈。'
      },
      {
        title: '后期整理：让每一句话，都能回到原话。',
        text: '两份相同的转写不当双源；用原始 ASR × 301 行人工清理稿互校，统一冲突口径，按 24 题填答并做中韩双边数字核对，再用 1 / 3 / 5 锚点评分，写成可发表的报告。'
      },
      {
        title: 'AI × Agent：人负责判断，工具负责跑流水线。',
        text: 'ASR 时间戳、python-docx / python-pptx 批量生成与逐页渲染、Remotion 生成字幕与动画、ffmpeg 剪辑与合片；最后用 ffprobe 和抽帧联系表逐帧验收，纠正 40 秒机位偏移。'
      }
    ],
    images: [
      { src: 'assets/interview-contact.jpg', alt: '访谈抽帧联系表：12 帧受访者画面与韩语字幕（已脱敏）', caption: '过程抽帧联系表 · 0–250 秒 · 访谈原片已撤下，仅保留图片佐证' }
    ],
    link: { label: '看完整案例与整理工作流', url: 'interview.html' }
  }
];
