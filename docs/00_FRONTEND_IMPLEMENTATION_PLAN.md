# VRAM Surgeon — 前端实施方案与技能选用总规划

> 版本：v1.1.0 · 角色：总控架构师/军师 · 上游：核心引擎 v1.1.3 封版、`docs/02_FRONTEND_CONTRACT.md` v1.1.1（终局收口契约）
> 本文件回答：整体架构与模块划分、每个前端技能的选用理由与适用场景、实现步骤与优先级、关键风险与备选方案、各阶段验收标准与依赖关系。
> 执行者：DS 与独立 QA 按 `docs/08_EXECUTION_PROMPTS.md` 分棒施工；本规划冻结终局五棒与硬门。

---

## 1. 技能库存盘点与选用裁决（全部经本地实地核验）

库存来源：`~/.claude/skills/`（含 project-skill-router/modules 与 reverse-skill-router）、`~/projects/motion-pro-max`（v2.0.0）、`~/projects/web3d-pro-max`。以下裁决基于实读 SKILL.md 描述，非猜测。

### 1.1 主力选用（16 项，按阶段）

| 技能 | 核验路径 | 阶段 | 选用理由与适用场景 |
|---|---|---|---|
| **motion-pro-max** | projects/motion-pro-max v2.0.0 | P4 | **动效唯一权威**。26 场景派发权威表、引擎路由（CSS/Motion/GSAP）、弹簧≤2 铁律、Evidence 证据链。自研开源资产，参赛核心亮点 |
| **motion-review** | 同上 skills/motion-review | P5 | 独立动效质量门：Blocking 5/Warning 8/Preference 9 + 5 维打分，Blocking>0 或 <80 不交付。生成者不自我审查 |
| **better-colors** | router/modules | P1 | OKLCH token 工程：色域边界、对比度、P3、双主题语义色——直接支撑契约 §2.1 全量 oklch() 纪律 |
| **better-typography** | router/modules | P1 | Inter + 系统中文字体 + JetBrains Mono、type scale、OpenType `tabular-nums`、截断与层级——产品读数零抖动的排版基础 |
| **better-layout** | router/modules | P1 | 五页产品布局、阅读顺序、渐进披露、1280/390 响应式降级 |
| **better-ui** | router/modules | P1/P3 | 设计工程微交互：阴影/边框/hover/按压/入退场——Comeau 实体工艺（契约 §2.3）的实现参考 |
| **better-interface** | router/modules | P5 | **跨学科整体界面审查编排器**（协调 better-* 全族），quick/full 两模式——P5 整体视觉门 |
| **better-accessibility** | router/modules | P2/P5 | 自定义滑块/拨动开关的 focus/键盘/ARIA——仪器控件非标准元素，无障碍必须手工 engineered |
| **better-writing** | router/modules | P3 | UX 微文案：铭牌、手术账单、避坑清单、错误态——工程仪器语调，禁营销腔 |
| **vercel-react-best-practices** | router/modules | P2/P3 | React 性能模式（状态共置、memo、组合）——支撑滑块 0ms 直驱 60fps |
| **playwright** | router/modules | P5/P6 | 真实浏览器 E2E：三场景黄金路径、滑块跟手、Auto-Heal、OOM 粘贴、主题切换、reduced-motion 仿真；技能自带 wrapper |
| **wcag-auditor** | router/modules | P5 | WCAG AA 合规审计 + findings 报告——对比度/焦点/动效降级实测，Blocking 门证据 |
| **web-perf** | ~/.claude/skills | P5 | Chrome DevTools MCP 测 CWV：INP/LCP/CLS + 渲染阻塞/布局偏移——60fps 跟手与体积预算的量化门 |
| **visual-eyes** | router/modules | P1/P5 | 给 Agent 眼睛：运行中应用截图分析/视觉回归/前后对比——DS 看不见页面，此技能补视觉反馈闭环 |
| **frontend-design** | router/modules | P0/P1 | 审美方向守卫：反模板化默认值——与契约 §2.4 反 AI 味红线互为表里 |
| **design-first-ui-prompting** | router/modules | P0 | spec-driven UI 提示词结构——总控给 DS 写棒次提示词的方法论参考 |

### 1.2 流程基础设施（4 项，贯穿全程）

| 技能 | 用途 |
|---|---|
| **plan-task** | 每棒开工前从仓库证据构建有界实施计划（防 DS 自由发挥） |
| **handoff** | 棒次交接紧凑事实摘要（抗上下文重置/跨模型接力） |
| **review-diff** | 总控每棒复核：git diff 正确性/回归/范围/测试充分性 |
| **verify-completion** | 阶段门证据化 pass/fail 报告（禁口头宣称完成） |

### 1.3 仅参考（2 项，不具权威、不引依赖）

| 技能 | 裁决 |
|---|---|
| **ui-ux-pro-max** | 84 风格/192 调色板/16 GSAP 预设数据库仅作交叉参考；**其调色板/GSAP 预设禁止覆盖本项目 token 与动效路由**（与精密仪器定调冲突风险高） |
| **shadcn-ui** | Radix 无障碍模式（switch/slider/dialog 键盘语义）可借鉴；**禁止安装 shadcn 依赖**——视觉语言是自研仪器风，引组件库会带回圆角卡片默认值 |

### 1.4 明确排除（附理由，防范围蔓延）

| 技能 | 排除理由 |
|---|---|
| **web3d-pro-max / web3d-review** | v1 是 2D 精密仪器，3D 会引入性能/炫技/AI 味三重风险。**保留为 v2 可选炫技**（3D 显存堆叠爆炸图），届时走 web3d-review 独立门 |
| cloudflare / wrangler / workers-best-practices / agents-sdk / durable-objects / sandbox-* / cloudflare-one / email / turnstile | 本项目无后端。**例外**：P6 可选静态部署 Cloudflare Pages 时加载 cloudflare 技能（用户拍板，非必需） |
| reverse-skill-router 全族 | 安全逆向领域，与前端无关 |
| sandbox-migrate-to-next | 永不加载——本项目是 Vite SPA，无 Next 迁移需求，加载即范围蔓延 |
| qwen-mm-plugins-core | 辅助文件可视化，可选备用，不入关键路径 |

### 1.5 技能冲突仲裁律（钉死）

```
02_FRONTEND_CONTRACT（设计契约）
  > motion-pro-max scene-dispatch.md（动效唯一权威）
    > better-* 族（建议层）
      > ui-ux-pro-max 数据库（仅参考）
```
- 动效参数冲突一律以 motion-pro-max 场景表为准；better-ui 与 motion-pro-max 重叠时后者胜。
- better-* 族不得引入新依赖或覆盖 tokens.css。
- DS 每棒提示词必须显式声明本仲裁律，防止技能间"打架"产出缝合怪。

---

## 2. 整体架构与模块划分

### 2.1 分层架构

```
L0 核心层   src/core/**（冻结，v1.1.3，42/42 绿）——唯一计算源
L1 状态层   src/lib/workbench.tsx + scenarios.ts + vram.ts + useHashRoute.ts——单一状态源与派生
L2 页面层   src/pages/{Home,Sandbox,Diagnose,Export,Benchmark}Page.tsx——五页 Hash 路由
L3 组件层   src/components/{Navbar,MemoryBar,AnimatedNumber,ImportModal}.tsx——跨页复用
L4 样式层   src/styles/tokens.css + global.css + CSS Modules——OKLCH 双主题与响应式
L5 动效层   App/组件内的 Framer Motion 编排；P4 补真实 steps 状态机与可打断行为
L6 验证层   tests/e2e/ + docs/04–07——Playwright、独立审计与封版证据
```

**数据流铁律**：单向。`config 变更 → dispatch → computeVramBreakdown(gpu,model,config) 同步重算（引擎纯函数 <1ms）→ 派生渲染`。UI 禁止重算任何显存公式、禁止拼装 formulaNote（核心层已含代入数值算式，UI 只渲染）。Auto-Heal 的 `solveAutoHeal` 仅按钮触发时计算，不随键入重算；P4 播放期间仍只能走核心重算，不得在 UI 估算中间值。

### 2.2 模块清单与棒次归属

| 模块 | 文件 | 棒次 | 职责 |
|---|---|---|---|
| M0 基座 | index.html, main.tsx, App.tsx, styles/tokens.css, global.css | P0/P1 | Hash 路由、主题、字体本地加载、五页骨架 |
| M1 状态 | src/lib/workbench.tsx, scenarios.ts, vram.ts, useHashRoute.ts | P2 | 单一状态源、场景预设、核心派生、路由同步 |
| M2 首页 | src/pages/HomePage.tsx | P2 | 产品入口、真实摘要、场景导航 |
| M3 沙盘 | src/pages/SandboxPage.tsx + MemoryBar/AnimatedNumber | P2/P4 | 参数、五段显存、HF 拉取、Auto-Heal 播放与回滚 |
| M4 急救 | src/pages/DiagnosePage.tsx | P3 | OOM 解析、手术账单、修复应用 |
| M5 导出 | src/pages/ExportPage.tsx | P3 | YAML/Python/sh/ps1/checklist 真实 codegen |
| M6 校准 | src/pages/BenchmarkPage.tsx | P3/P5 | 遥测导入、MOCK 标识、配置绑定总偏差 |
| M7 导入 | src/components/ImportModal.tsx | P3 | 本机 config、目录扫描、自有 YAML 反向导入 |
| M8 动效 | App.tsx + Navbar/MemoryBar/AnimatedNumber/ImportModal | P4 | 两弹簧、逐步编排、可打断、reduced-motion |
| M9 验证 | tests/e2e/**, docs/04–07 | P5/P6 | E2E、独立质量门、离线彩排与封版证据 |

### 2.3 状态设计要点

- `breakdown` 是派生值（useMemo on gpu/model/config），不入 state——杜绝双源不一致；
- `plan` 与 `beforeBreakdown` 快照入 state（回滚对比需要）；ROLLBACK_HEAL 恢复 originalConfig；
- 场景切换 = 完整状态重置（含 plan/diagnosis/telemetry 清空），防跨场景污染；
- 滑块 onChange 同步 dispatch，**禁 debounce/throttle/transition**（vercel-react 模式 + 契约 §7）。

---

## 3. 实现步骤与优先级（P0–P6）

优先级逻辑：**视觉差异化先行**（评委第一印象）→ **数值正确性次之**（动效放大错误数值=公开处刑）→ **动效高光再后**→ **独立审计收尾**。

| 阶段 | 内容 | 加载技能 | 产出 | 预估 |
|---|---|---|---|---|
| **P0** 挂载与基线 | symlink motion-pro-max 入 .skills/；核心 42/42 + 冻结件哈希基线；DS 通读 01/02 契约+本规划 | plan-task, design-first-ui-prompting, frontend-design | 基线证据、DS 棒次计划 | 0.5h |
| **P1** 视觉骨架（一棒） | M0：tokens 双主题、字体本地化、五页 Hash 路由静态外壳、铭牌占位 | better-colors/typography/layout/ui, frontend-design, **visual-eyes 截图循环** | 03_MULTIPAGE_UI_SPEC.md、可 dev 预览骨架 | 1 棒 |
| **P2** 状态与只读绑定（二棒a） | M1+M2+M3 只读：三场景、滑块直驱、标尺渲染、公式透视 | vercel-react-best-practices, better-interface/accessibility | 场景 01/02 读数与引擎一致 | 1 棒 |
| **P3** 全功能闭环（二棒b） | Auto-Heal+回滚、OOM 诊断、codegen 导出、FileSlot、M5 校准轨、微文案 | better-writing/accessibility, vercel-react | 全交互真实跑通 | 1 棒 |
| **P4** 动效注入（三棒a） | M6：路由表施工、两弹簧、Auto-Heal 可打断编排、首屏<450ms | **motion-pro-max**（渐进加载 SKILL→adapter→recipe） | 动效代码 + Motion Strategy 输出契约 | 1 棒 |
| **P5** 独立质量门（三棒b） | motion-review + wcag-auditor + web-perf + playwright E2E + better-interface 整体审查 + visual-eyes 回归 | motion-review, wcag-auditor, web-perf, playwright, better-interface, visual-eyes | 04_MOTION_EVIDENCE.md、a11y 报告、CWV 报告、E2E 绿 | 1 棒 |
| **P6** 总控终核与彩排 | review-diff + verify-completion 全量；F1–F10；断网彩排；90 秒演示脚本；可选 Pages 部署 | review-diff, verify-completion, handoff, (cloudflare 可选) | 封版报告、演示脚本 | 0.5 棒 |

**关键路径**：P0→P1→P2→P3→P4→P5→P6 严格串行棒次（每棒总控复核后放行）。P2 是咽喉——数值绑定错则下游全错。P5 内部五项审计可并行。

---

## 4. 依赖关系图

```
核心 v1.1.3 封版（已完成）
   └─ P0 技能挂载 + 基线 ──┐
                          ▼
        P1 视觉骨架（M0）──→ P2 状态+只读（M1/M2/M3）──→ P3 闭环（M4/M5）
                                                              │
        .skills/motion-pro-max 挂载（P0 完成即可）─────────────┤
                                                              ▼
                                              P4 动效注入（M6，依赖 P3 全部交互就位）
                                                              ▼
                                              P5 独立审计（依赖 P4；五审计并行）
                                                              ▼
                                              P6 终核彩排（依赖 P5 全绿）
```

- 硬依赖：P4 必须在 P3 后（动效驱动真实 SurgicalPlan，无数据则动效是空壳）；P5 的 playwright 依赖 P3 功能闭环。
- 软依赖：better-* 建议贯穿 P1–P3，不阻塞棒次。
- 跨阶段不变量：核心冻结 + 42/42 绿（每棒交付必验，review-diff 盯 src/core 零 diff）。

---

## 5. 各阶段验收标准（阶段门 G0–G6）

| 门 | 量化标准 | 证据形式 | 对应总验收 |
|---|---|---|---|
| **G0** | 核心 42/42 绿；冻结件 SHA-256 基线记录（**注意：02 契约 v1.0.2 裁决修订 tsconfig +jsx 与 @types/react 后基线已重录，以修订后为准**）；.skills/motion-pro-max 可读 | verify-completion 报告 | F1 |
| **G1** | build 零报错；双主题 token 全 oklch；五页 Hash 路由与响应式布局；字体本地 woff2；visual-eyes 截图无红线违反；03 多页面规格落地 | 截图 + 03_MULTIPAGE_UI_SPEC.md | F4/F9 |
| **G2** | 场景 01 读数 11.03±0.05 GiB 且 OOM 徽章、logits 段 2.90±0.01；场景 02 S²≈4096 GiB 钳位徽章不撑爆布局；滑块拖动读数同帧变化（playwright 断言无 transition）；tabular-nums 零抖动 | playwright 用例 + 截图 | F3/F6 |
| **G3** | Auto-Heal 场景 01 术后 SAFE（WDDM≈6.6）；回滚恢复术前；OOM fixture→ALLOCATOR_FRAGMENTATION+S0；YAML 可 parse 含四开关；sh/ps1 含 allocator 串；目录挂载+降级实测；MOCK 徽章+容差带 | playwright 全路径 + 产物 parse | F3/F8/F10 |
| **G4** | 路由表逐条合规；全项目弹簧恰 2 种；Auto-Heal 中途改参数弹簧继承速度（playwright 打断用例）；首屏入场<450ms；reduced-motion 全降级；滑块仍 0ms | Motion Strategy 输出契约 + 打断用例 | F6/F7 |
| **G5** | **motion-review Blocking=0 且总分≥80**；wcag-auditor AA 通过（对比度实测）；web-perf INP<200ms/LCP<1.5s/CLS<0.02、初始 JS≤300KB gz；playwright E2E 全绿（含 Firefox 降级路径）；better-interface full 审查无 blocking | 04_MOTION_EVIDENCE.md（evidence.schema.json）+ a11y/CWV 报告 | F5/F6/F7 |
| **G6** | F1–F10 全过；断网 `vite preview` 三场景演示跑通；90 秒演示脚本彩排；review-diff 确认 src/core 零 diff | verify-completion 封版报告 | 全部 |

---

## 6. 关键风险与备选方案

| # | 风险 | 概率/ impact | 缓解 | 备选（fallback） |
|---|---|---|---|---|
| R1 | 多技能权威冲突产出缝合怪 | 中/高 | §1.5 仲裁律写入每棒提示词；动效唯 motion-pro-max | 总控 review-diff 发现越权即退回 |
| R2 | DS 执行漂移/AI 味回潮 | 中/高 | 红线自查表 + visual-eyes 截图循环 + 每棒总控复核 | 退回重施工（引擎阶段已验证此机制有效） |
| R3 | 32K 极端溢出撑爆布局 | 高/中 | 钳位+徽章（契约 §4）；playwright 边界用例必测 | 标尺改对数刻度（需总控批准，默认线性+钳位） |
| R4 | showDirectoryPicker 兼容（Firefox/Safari 无） | 高/低 | input multiple 降级；playwright firefox 项目实测 | 降级路径即主路径，挂载按钮自动隐藏 |
| R5 | 赛场网络不可控 | 中/高 | 字体/依赖全本地；P6 断网彩排 | 部署 Pages 仅加分项，不依赖 |
| R6 | framer-motion 体积超标 | 中/中 | LazyMotion + m 组件 + domAnimation 按需；web-perf 预算 300KB gz | Auto-Heal 降级 CSS FLIP（transform-only），牺牲弹簧手感保性能 |
| R7 | 滑块重算掉帧 | 低/中 | 引擎纯函数<1ms；vercel-react 状态共置 | rAF 合帧批处理（仍禁 debounce） |
| R8 | 范围蔓延（3D/Next/v2 功能） | 中/高 | §1.4 排除清单；web3d 保留 v2；sandbox-migrate-to-next 永不加载 | 总控冻结范围，变更走契约流程 |
| R9 | DS 长会话上下文漂移 | 中/中 | handoff 每棒交接；契约+本规划为锚；plan-task 有界计划 | 棒次拆小，单棒单模块组 |
| R10 | 暗色主题对比度不达 AA | 中/中 | better-colors 色域/对比预检；wcag-auditor 实测 | 调整 dark token 明度（light 默认不受影响） |
| R11 | WSL playwright 浏览器依赖缺失 | 中/中 | 技能自带 wrapper；chromium headless shell | 手动验收清单 + visual-eyes 截图证据（记录为偏差，不静默跳过） |

---

## 7. DS 执行补充指令（叠加于 02 契约 §9 三棒提示词）

历史三棒指令保留作为演进记录；**终局施工以 `docs/08_EXECUTION_PROMPTS.md` 的五棒提示词为准**。每棒仍遵守以下技能仲裁与证据纪律：

每棒提示词头部追加：

```text
技能仲裁律：02_FRONTEND_CONTRACT > motion-pro-max scene-dispatch > better-* 建议 > ui-ux-pro-max 参考。
本棒加载清单（渐进加载，禁一次性全读）：[按 §3 表对应阶段技能]。
开工前用 plan-task 从仓库证据构建有界计划；交付时用 verify-completion 出证据报告；
视觉自检用 visual-eyes 截图对照 02 契约 §2.4 红线；交接用 handoff 产出事实摘要。
禁止：安装 shadcn/Tailwind/GSAP/web3d 依赖；加载 sandbox-migrate-to-next；修改 src/core。
```

- 一棒追加：better-colors/typography/layout/ui + frontend-design；产出 03 规格。
- 二棒追加：vercel-react-best-practices + better-interface/accessibility/writing；playwright 冒烟（场景读数）。
- 三棒追加：motion-pro-max（A 阶段）→ motion-review/wcag-auditor/web-perf/playwright/better-interface（B 阶段并行）；产出 04 Evidence。

---

## 8. 参赛叙事资产（P6 整理）

- **技术深度**：01_ARCH_CONTRACT（字节级数学契约 + 三层接力裁决日志 v1.0→v1.1.3）；
- **工艺深度**：04_MOTION_EVIDENCE（自研 motion-pro-max 技能驱动 + 独立质量门证据链）——"用自研开源 Agent Skill 指导 Qoder 雕琢动效"是发帖炸点；
- **演示脚本（90 秒）**：场景 01 首屏 OOM 红线（2.90 GiB 尖峰可视）→ 一键 Auto-Heal 坍缩入绿区 → 导出零报错启动包；场景 02 32K S² 爆炸→FA2 归零；场景 03 碎片假性 OOM 尸检；收尾 telemetry 双轨"理论 vs 真机"。
- 诚实叙事：mock 徽章与容差带不掩饰估算边界，A16 真机校准作为"已规划下一步"展示。

*本规划当前版本 v1.1.0 由总控冻结。终局 DS 施工以 02 契约 v1.1.1 为法典、本规划附录 B 为路线、08 提示词为棒次入口；阶段门未过不得进入下一棒。*

---

## 附录 A：进度对照（2026-11-25 总控实测）

| 阶段 | 状态 | 证据与备注 |
|---|---|---|
| P0 | ✅ | skills 挂载、核心与冻结件哈希基线可复算 |
| P1 | ✅ 转向重做 | 五页产品化，02 契约 v1.1.0 追认，截图眼验通过 |
| P2 | ✅ | 首页/沙盘真实引擎绑定：11.03→6.61、2.90 logits、32K 钳位、滑块即时 |
| P3 | ✅ 代码返修关闭 | R01–R03、R05、W01–W04 经独立复验关闭；BL-01 HF 主站仍 UNVERIFIED，不计入代码 PASS |
| P4 | ✅ 前端棒 A/B/C 全部关闭 | 棒 C-R1 独立复验 PASS；后端 D2-R2 独立复验 PASS；允许联合封版 |
| P5 | ✅ 联合封版 PASS | 前后端全量门、联合在线门、性能/无障碍/资源释放与 90 秒彩排全部通过 |
| P6 | ✅ 封版报告完成；提交/部署待授权 | `docs/17_RELEASE_REPORT.md` 已生成；产品 OPEN=0，环境项 PENDING；未 commit/push/deploy |

**当前命令基线（2026-11-27）**：前端 typecheck 通过；根 `npm test` 107/107（核心 42/42）；前端 build 通过；Chromium/Firefox E2E 各 44/44；R04 6/6；Chrome 59.88 FPS、11 draw calls、614 triangles，eager gzip 214,826 bytes。后端 Node22 typecheck/build 通过，backend 171/171、核心 42/42、根 107/107、OpenAPI 18 paths、真实 HTTP/SSE 37/37、D1 HTTP 14/14、生产 audit 0、完整 audit 0 HIGH/CRITICAL；16 项冻结 SHA 一致、核心 diff=0。前端与文档仍在未提交工作树，禁止用重置手段“清理”。

**联合封版裁决（2026-11-27）**：**前后端全部 PASS，允许联合验收/封版流程**。棒 C-R1 的 A01–A03 与 backend-D2-R2 的全部 finding 均 CLOSED；下一棒仅执行 `docs/08_EXECUTION_PROMPTS.md` §14 联合封版，不新增产品功能，不 commit/push/deploy。BL-01/BL-02、真实 GPU/Windows/PowerShell 5.1/公网 HF 继续作为环境 PENDING 单列。

---

## 附录 B：终局五棒计划（v1.1.0，2026-11-25）

### B.0 先决条件

1. 02 契约 v1.1.1 已冻结 P3/P4 终局范围与硬门；
2. 核心哈希保持：types `e4fe39aa…`、01 契约 `0309dbfe…`；
3. DS 在当前未提交工作树上增量施工，禁止 reset/clean/stash/checkout 覆盖；
4. 实现者与审核者必须是不同窗口/角色；审核者只出报告与测试，不改产品代码。

### B.1 五棒总览

| 棒 | 角色 | 范围 | 依赖 | 交付物 | 退出条件 |
|---|---|---|---|---|---|
| **1** | 总控 | 冻结终局契约、计划、提示词、基线 | 当前仓库实测 | 02 v1.1.1、00 v1.1.0、08 提示词 | 文件互不冲突，哈希基线明确 |
| **2** | DS 实现 | P3 遗留 + P4 真实编排 + 单元/浏览器测试 | 棒 1 | `docs/05_DS_CLOSURE_REPORT.md`、前端代码、测试、依赖增量 | G3R/G4R 全绿；核心 42/42；严格类型不变 |
| **3** | 独立 QA | motion/a11y/perf/E2E/interface/visual 六路并行 | 棒 2 | `docs/04_MOTION_EVIDENCE.md`、`docs/06_QA_AUDIT.md`、`docs/06_evidence/` | G4/G5 全绿；任何失败进入棒 4 |
| **4** | DS 返修 → 原 QA 复验 | 只修审计发现；复验失败项与影响面 | 棒 3 | finding→fix→retest 闭环、更新证据 | 所有 blocking 关闭；警告逐项关闭或总控书面接受 |
| **5** | DS 备料 + QA 签字 + 总控批准 | 断网彩排、90 秒演示、封版 | 棒 4 | `docs/07_RELEASE_REPORT.md`、演示脚本/记录 | G6 通过；不部署、不擅自 commit |

### B.2 棒 2：DS 实现清单（P3 + P4 一次收口）

**P3 功能**
1. 在沙盘、校准页及首页首次 GB 读数旁加入统一 GiB 脚注；
2. `showDirectoryPicker` 递归扫描 + 多文件降级：深度/文件数/大小上限、跳过目录、权限错误、候选列表、用户选择、纯本地；
3. 自有 LLaMA-Factory YAML 反向导入：头标记识别、字段映射、未知字段拒绝、未编码字段提示、round-trip 测试；
4. 遥测配置绑定：GPU/model/config 指纹、用户确认、配置变化失效、总偏差计算、MOCK 不失真；
5. HF 实网验证：记录 repo ID、时间、环境、请求 URL/状态、归一化字段；主站失败→mirror fallback 与双失败降级分别取证。网络失败记 BLOCKED，不伪造成功。

**P4 动效真相**
1. 用 `SurgicalPlan.steps` 驱动真实逐条播放；每步 `configPatch` 后调用核心重算；
2. 播放中改参数、重复点击、路由离开/卸载均无闪回、重复 timer 或陈旧 plan；
3. 最终配置严格等于 `plan.healedConfig`；回滚恢复 `originalConfig`；
4. `MemoryBar` 用 scaleX/x/FLIP，消除 width/height/left/top 动画；
5. reduced-motion 直接最终态；账单仍完整；两弹簧参数不新增。

**测试与证据**
- Vitest：目录扫描器、YAML 映射/校验、配置指纹/失效、偏差计算、播放状态机纯逻辑；
- Playwright：黄金场景、逐步顺序、打断、回滚、导入/导出、配对失效、移动端、reduced-motion；
- 命令：`npm run typecheck`、`npm test`、`npm run build`、`npm run test:e2e`；
- `docs/05_DS_CLOSURE_REPORT.md` 逐项 claim→file:line→command→artifact，禁止只写 PASS。

### B.3 棒 3：独立 QA 六路

| 车道 | 技能/工具 | 必测内容 | 硬门 |
|---|---|---|---|
| Motion | `motion-review` + motion-pro-max | 两弹簧、steps 顺序、可打断、reduced-motion、滑块 0ms、transform-only、曲线仲裁 | Blocking=0，总分≥80，Evidence schema 完整 |
| A11y | `wcag-auditor` + axe | 五页双主题、键盘/focus trap/ARIA、对比度、44×44、错误播报 | WCAG 2.2 AA 无 critical/serious |
| Perf | `web-perf` | 本地 preview 的 INP/LCP/CLS、首屏 JS、外部请求 | INP<200ms，LCP<1.5s，CLS<0.02，JS≤300KB gz |
| E2E | Playwright | 三场景、滑块、heal/restore/interrupt、OOM、四产物、导入、HF 失败、配对失效、响应式 | 全绿；Firefox 降级路径实测或明确 BLOCKED |
| Interface | `better-interface` full | 层级、文案、loading/empty/error、跨页一致性、移动端 | 无 blocking；warning 有处置 |
| Visual | `visual-eyes` | 五路由×双主题×桌面/移动、关键状态、截图 diff | 无未解释回归； intentional change 有对照说明 |

QA 只允许新增测试、QA 配置与证据文档；发现产品缺陷只报告，不自行修。每条发现必须含 severity、file:line、复现、期望/实际、证据、建议责任方。

### B.4 棒 4：返修与复验

- DS 按 finding ID 修复；每个修复附回归测试；
- 涉及核心公式、遥测 schema、tsconfig 严格选项、硬门、依赖范围时立即停下回报总控；
- 原 QA 复验失败车道 + 影响面；全量 typecheck/build/42 测试/E2E 再跑；
- 未闭环 blocking 保持封版阻断，禁止用“已知问题”文字替代修复。

### B.5 棒 5：P6 彩排与封版

**断网彩排**：构建后 `vite preview`，阻断所有非 localhost 请求，验证首页→沙盘→Auto-Heal→急救→导出→本机导入；HF 实网不在离线关键路径，失败须优雅。

**90 秒演示骨架**

| 时间 | 画面/动作 | 叙事 |
|---|---|---|
| 0–8s | 首页 8GB / 7B 的真实 OOM 摘要 | “不是背参数，是逐字节拆显存” |
| 8–28s | 沙盘触发 Auto-Heal，展示 steps 与 11.03→6.61 | “每一步都有公式依据，而且可打断” |
| 28–43s | 急救页碎片 fixture，S0 修复 | “不是所有 OOM 都该加显存” |
| 43–63s | 导出 YAML/Python/sh/ps1，突出 Windows ps1 | “诊断直接变成可执行训练包” |
| 63–80s | 校准页导入 MOCK，绑定同配置展示总偏差 | “估算与真机分开说话，MOCK 不冒充真机” |
| 80–90s | 回到首页，本地隐私与真实核心测试 | “文件不上传，核心 42 项测试封版” |

**封版报告**：F1–F10、命令退出码、测试数、证据索引与哈希、工作树/commit 状态、浏览器与系统环境、已知限制（5050 真机校准待做、HF 网络依赖、目录选择器浏览器差异）。未经批准不部署。

### B.6 风险与回退

| 风险 | 处置 |
|---|---|
| HF 主站/mirror 均不可达 | 本地 config 路径继续；HF 标 UNVERIFIED；演示不依赖在线 |
| 无 5050 真机 | 保留 MOCK/待真机校准；不宣称实测误差 |
| Playwright 浏览器缺失 | E2E 记 BLOCKED；截图不能替代 E2E 通过 |
| 目录 API 不支持 | 多文件 input 为主降级；Chromium 真实选择器另留手动证据 |
| 动效修复触碰核心 | 停下回报；不得改核心换取动效通过 |
| QA 与 DS 同一窗口自审 | 该轮证据无效，必须换独立窗口重审 |
| 时间不足 | 优先 blocking 与黄金路径；任何降范围都必须总控书面批准并写入限制 |

*终局五棒由总控冻结。阶段门未过不得进入下一棒；P5 的六路审计可并行，但必须独立于实现者。*
