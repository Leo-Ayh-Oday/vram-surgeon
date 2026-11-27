# VRAM Surgeon — 前端架构与动效契约书

> 版本：v1.2.0（空间交互增补已授权）· 上游：核心引擎 v1.1.3 已封版（`docs/01_ARCH_CONTRACT.md`，42/42 测试绿）
> 地位：前端施工与验收的最高法典。执行者：DS 按 `docs/08_EXECUTION_PROMPTS.md` 分棒施工，独立 QA 按同文件审计。
> 配套路线：`docs/00_FRONTEND_IMPLEMENTATION_PLAN.md`（v1.1.0，终局五棒计划）。
> 冲突裁决顺序：核心层冻结件 > 本契约 v1.2.0 增补 > 本契约 v1.1.1 及更早条款 > motion-pro-max / web3d-pro-max 技能仓库原文 > 外部设计蓝图转述。

---

## 0. 出处查证报告（总控独立核验，2026-11-18）

外部设计蓝图声称的三个出处，逐一查证结果：

| 出处 | 裁决 | 证据 |
|---|---|---|
| `Leo-Ayh-Oday/motion-pro-max` 仓库 | **真实存在** | GitHub API HTTP 200；文件树含 `skills/motion-pro-max/SKILL.md`、`adapters/{css-native,gsap,motion-react}.md`、`checks.json`、`evidence.schema.json`、`references/scene-dispatch.md`、`skills/motion-review/SKILL.md`，与蓝图声称完全吻合 |
| 定位语"动效，是时间的排版" | **真实** | README.zh-CN.md 首行："Motion is the typography of time. 动效，是时间的排版。" |
| 工作流与 scene-dispatch 第 15 条 | **真实** | SKILL.md："目的→引擎→场景→实现→审查→Evidence"；scene-dispatch.md #15 Modal：遮罩 OKLCH · 退<入 · snappy 开/power2.in 关 |
| 质量门三级 | **真实** | checks.json：Blocking 5 / Warning 8 / Preference 9；motion-review 独立 5 维打分，Blocking>0 或总分<80 不能交付 |
| Josh W. Comeau 分层着色阴影 | **真实（一手原文已核）** | 博文 [Designing Beautiful Shadows in CSS](https://www.joshwcomeau.com/css/designing-shadows/)（2021-09 发布，2026-04 更新）与 [Introducing Shadow Palette Generator](https://www.joshwcomeau.com/css/introducing-shadow-palette-generator/)；核心技法：单一全局光源、偏移比例一致、分层叠加、环境色匹配（同色相降饱和降明度）、"过饱和的阴影像发光"——后者直接佐证本契约零霓虹纪律 |
| Rauno Freiberg / Emil Kowalski | **真实** | Rauno：Vercel Design Engineer，rauno.me、raunofreiberg/interfaces；Emil：Sonner 作者、animations.dev、前 Vercel/Linear，其 skills 仓库含 review-animations/improve-animations，原则含非对称入退场、hover 门控、可打断 |
| "翻了你 Gmail 订阅" | **真实（总控初判误报，更正）** | 出处为 Gemini 连接用户 Google 账号的 Gmail 集成，属合法工具能力，非虚构；Comeau 订阅关系以用户陈述为准 |
| "天池论坛 95% 都是暗黑赛博页" | **虚构统计** | 无来源的数字修辞；本赛事为 Qoder 高校创造力大赛 StudyHack 赛道 |

**蓝图转述与技能仓库原文的 4 处偏差（以仓库原文为准）**：
1. 蓝图自造弹簧参数（tab stiffness 420/damping 32、Auto-Heal 380/32/0.9、CSS 曲线 0.23,1,0.32,1）——仓库 snappy 权威定义是 `--ease-out-quart (0.25,1,0.5,1) 150–400ms`。本契约第 7 节钉死项目弹簧，终局 DS 棒 2 须与 `references/motion-system.md` 对齐复核。
2. 蓝图"全项目禁止 ease-in"与仓库场景 #11/#15 冲突——仓库明令**入场 ease-out-expo、退场 ease-in-expo**（非对称入退场，Emil 原则）。正确纪律：禁的是无脑默认 `ease`/`ease-in-out`，退场加速曲线是必须的。
3. 蓝图"真机误差 <3%"——违反核心契约容差（激活 ±35%）。校准轨道必须**如实显示偏差与容差带**，禁止虚假精度承诺。
4. 蓝图 API 名 `parseHuggingFaceConfig` 不存在——真实出口见第 4 节绑定表（`parseLocalConfig`/`fetchModelSpec`/`normalizeHfConfig`）。

**技能仓库挂载（本地已有，无需 clone）**：本地副本 `/home/fuqiang/projects/motion-pro-max`（SKILL.md version 2.0.0，与 GitHub 主干核验一致）。P4 施工前确认 `.skills/motion-pro-max` 可读即可。动效决策唯一权威 = `.skills/motion-pro-max/skills/motion-pro-max/references/scene-dispatch.md`，渐进加载，禁止一次性全读。

---

## 1. 前端阶段边界与冻结纪律

1. **核心层冻结**：`src/core/**`、`src/core/types.ts`、`docs/01_ARCH_CONTRACT.md`、`package.json` 现有字段、`tsconfig.json`、`vitest.config.ts` 禁改。前端只允许从 `src/core/index.ts` 统一入口 import（该文件头注释已钉死此规则）。
2. **42/42 核心测试必须保持绿**：每棒交付前 `npm test` 回归，前端改动不得触碰核心。
3. 新增依赖仅限前端：`react`、`react-dom`、`framer-motion`、`lucide-react`（1.5px 线条图标）、`@fontsource/ibm-plex-sans`、`@fontsource/jetbrains-mono`；QA 阶段（P5）允许 devDependency `@playwright/test`（E2E 黄金路径，见 00 规划 §3）。**禁止 Tailwind**（OKLCH token 纪律用纯 CSS Modules + tokens.css，避免 utility 类散落魔法值）；**禁止 GSAP**（本项目无滚动叙事/Hero 文字场景，按技能路由 React 状态动画 → Framer Motion，少一个依赖少一分风险）；**禁止 shadcn/ui 组件库依赖**（无障碍模式可参考，视觉语言自研）。
4. 字体**本地打包**（@fontsource），禁止 Google Fonts CDN——赛场网络不可控，离线必须可演示。
5. 文档编号：01 核心契约（冻结）→ 02 本契约 → 03_MULTIPAGE_UI_SPEC.md → 04_MOTION_EVIDENCE.md → 05_DS_CLOSURE_REPORT.md → 06_QA_AUDIT.md/evidence → 07_RELEASE_REPORT.md；08 为总控执行提示词。

---

## 2. 设计系统契约：精密冷白工程仪器（Tactile Technical Instrument）

**默认主题钉死：冷白绘图纸（light）**，顶栏实体拨动开关切换哑光示波器暗黑（dark）。理由：评委连看 30 个暗黑赛博页后，冷白仪器是全场唯一反差；暗黑模式保留给示波器审美偏好者。两套主题均**零霓虹发光**。

### 2.1 OKLCH 色彩 Token（`src/styles/tokens.css`，全量 oklch()，禁纯黑纯白）

| Token | Light（默认） | Dark（示波器） | 语义 |
|---|---|---|---|
| `--canvas` | `oklch(96.5% 0.005 85)` | `oklch(16% 0.008 260)` | 基底纸面/哑光炭黑 |
| `--surface` | `oklch(99% 0.002 85)` | `oklch(21% 0.01 260)` | 模块表层 |
| `--border-structural` | `oklch(88% 0.006 85)` | `oklch(32% 0.012 260)` | 暴露式 1px 结构网格线 |
| `--ink` | `oklch(18% 0.01 260)` | `oklch(92% 0.005 85)` | 主墨水 |
| `--ink-secondary` | `oklch(48% 0.01 260)` | `oklch(65% 0.01 260)` | 次级工程灰 |
| `--signal-orange` | `oklch(65% 0.22 36)` | 同 | 主操作/激活态（实体主旋钮语义） |
| `--safe-green` | `oklch(60% 0.15 155)` | 同 | 显存安全 |
| `--warn-amber` | `oklch(72% 0.17 70)` | 同 | Logits 尖峰警告 |
| `--oom-red` | `oklch(58% 0.22 25)` | 同 | OOM 熔断红线 |
| `--cat-weights` | `oklch(45% 0.02 260)` | `oklch(70% 0.02 260)` | 权重石墨 |
| `--cat-gradopt` | `oklch(55% 0.08 230)` | `oklch(68% 0.08 230)` | 梯度优化器钢蓝 |
| `--cat-activations` | `oklch(60% 0.10 180)` | `oklch(70% 0.10 180)` | 激活仪表青 |
| `--cat-logits` | `--warn-amber` | 同 | Logits 尖峰 |
| `--cat-sysfrag` | 斜纹灰（hatching） | 同 | CUDA 底座+碎片 |

信号灯色**高纯度小面积**，绝不渐变、绝不外发光。暗色主题不是"黑底霓虹"，是哑光示波器：低饱和磷光绿读数可选作 dark 下 `--safe-green` 微调，但禁发光阴影。

### 2.2 排版

- 标题/标签：`IBM Plex Sans`（紧凑字距，禁标题单字渐变高亮）；
- 一切数值/公式/参数：`JetBrains Mono` + `font-variant-numeric: tabular-nums`（滑块狂跳零水平抖动，Blocking 级验收）；
- 字号/间距走 token（`--text-*`、4n 间距栅格），引用技能 `references/design-system.md` §章节。

### 2.3 实体工艺（Comeau 一手博文技法落地，规则钉死）

- **单一全局光源**：所有阴影共享同一偏移比例——**垂直偏移 = 2× 水平偏移**（光源在上方偏左），全页面不得出现第二光源方向。
- **分层环境色阴影**：可按压控件（Auto-Heal 主按钮、硬件开关）按 Comeau 分层法叠加 3–5 层阴影，偏移/模糊递增（如 1/2/4/8px 序列）；阴影色**匹配环境色相**：取 canvas 色相（hue 85 暖灰），降饱和降明度至"Goldilocks 区"（过灰=脏、过饱和=发光，后者违反零霓虹红线）；token 化 `--shadow-color`（随主题继承切换）+ `--shadow-key`/`--shadow-key-pressed` 海拔 tiers。
- **海拔语义**：元素越靠近用户，偏移越大、模糊越大、不透明度越低； pressed 态海拔降低（阴影压缩）配合 `translateY(2px)` 沉降，110–160ms 强减速回弹；禁 `hover:scale-105` 廉价浮起。
- **性能铁律（Comeau 原文警告）**：**禁止对分层阴影做动画**——阴影只随状态瞬时切换，动效只动 transform+opacity（与 §7 一致）。
- **工程警戒斜纹**：OOM 溢出段用 `repeating-linear-gradient(45deg, ...)` hatching token `--hatching-oom`，禁大红光晕闪烁。

### 2.4 反 AI 塑料味红线（违反任一条直接打回）

紫蓝/青粉渐变 ❌ · 彩色霓虹外发光 ❌ · 泛滥 backdrop-blur 玻璃卡 ❌ · rounded-2xl 悬浮大圆角 ❌ · 标题单字变色 ❌ · 默认 ease/ease-in-out 懒曲线 ❌ · 高频交互加 transition 拖影 ❌ · 营销页 Hero+三屏卡片结构 ❌

---

## 3. 空间布局契约：100vh 单屏驾驶舱

```
┌────────────────────────────────────────────────────────────────────┐
│ VRAM SURGEON // v1.1.3  [01 8G抢救][02 32K坍缩][03 碎片尸检] [📂挂载本机][☀/◐] │ 48px 顶栏
├──────────────────┬──────────────────────────────┬──────────────────┤
│ HARDWARE & MODEL │ VRAM X-RAY 解剖舱             │ DIAGNOSTICS|CODE │
│ 显卡/模型选择     │ 数字仪表盘 + 物理标尺          │ 手术账单/死因诊断 │
│ HYPERPARAMETERS  │ AUTO-HEAL 主按钮              │ OOM/文件卡槽     │
│ 精密标尺滑块×4    │ FORMULA INSPECTOR 公式透视镜   │ 产物预览/复制    │
│ SURGICAL SWITCHES│ TELEMETRY 校准双轨            │                  │
│ 实体拨动开关×5+OS │                              │                  │
└──────────────────┴──────────────────────────────┴──────────────────┘
```

- 三栏暴露式网格 **28% / 44% / 28%**，面板间 `1px solid var(--border-structural)` 切分，**不是浮空卡片**；
- 桌面单屏 100vh，栏内局部滚动；最小支持宽度 1280px，低于此值降级为纵向堆叠（可滚动，功能不减）；
- z-index 全走 token（`--z-modal`/`--z-tooltip`），禁裸值（技能 Warning 门）。

---

## 4. 组件清单与真实内核 API 绑定表

**状态架构**：单一 `WorkbenchState`（gpu/model/config/plan/diagnosis/telemetry/theme/scenario），React Context + useReducer，**唯一计算源是 `computeVramBreakdown`**——UI 禁止自行重算任何显存公式，所有读数从 breakdown 派生。

| 组件文件 | 职责 | 绑定的核心 API（全部经 `src/core/index.ts`） |
|---|---|---|
| `src/components/TopInstrumentBar.tsx` | 铭牌、3 场景胶囊、挂载本机、主题开关 | `GPU_PRESETS`/`MODEL_PRESETS`（场景预设）；`parseLocalConfig`/`fetchModelSpec`（挂载识别） |
| `src/components/ControlDeck.tsx` | 显卡/模型选择、HF RepoID 输入、滑块×4（batch/seq/gradAccum/loraRank）、开关×5（qlora/ckpt/fa2/fused/expandable）+ OS 切换 | `getGpuById`/`getModelById`/`fetchModelSpec`（hf-mirror 降级）/`normalizeHfConfig`；config 变更 → `computeVramBreakdown` |
| `src/components/VramXrayChamber.tsx` | 仪表盘（reservedPeak vs capacity、SAFE/OOM OVERFLOW(+X.XX)、MEMORY/COMPUTE_BOUND）、五分段物理标尺、capacity 红线、溢出 hatching、Auto-Heal 主按钮（含回滚对比） | `computeVramBreakdown`/`solveAutoHeal`/`bytesToGib`；`SurgicalPlan.diff`/`steps` 驱动动效 |
| `src/components/FormulaInspector.tsx` | 悬停/点击色块 → 显示该分项 `formulaNote` 真实字节推导 | breakdown 各分项 `formulaNote`（核心层已含代入数值算式，UI 只渲染不拼公式） |
| `src/components/TelemetryCalibrationTrack.tsx` | 理论 vs 实测双轨标尺 + 偏差读数 + 容差带 + MOCK 徽章 | `HardwareTelemetryReport` 类型校验（schemaVersion 字面量）；`sample_rtx5050_telemetry.json` 预置 |
| `src/components/DiagnosticsAndCodePanel.tsx` | Tab1 手术账单（逐条 savedGiB + configPatch diff + sideEffectNote）+ OOM 卡槽；Tab2 YAML/Py/sh/ps1 预览复制下载 | `parseOomTraceback`/`diagnoseOom`/`solveAutoHeal`/`generateArtifacts` |
| `src/components/FileSlot.tsx` | 全局拖拽 + Ctrl+V 粘贴 + 目录挂载降级 input | 内容嗅探路由见 §6 |
| `src/App.tsx` + `src/styles/tokens.css` | 布局骨架 + token 系统 | — |

**标尺渲染规则**：scale = max(capacity, reservedPeak)；capacity 红线贯穿；溢出段 hatching + 数值徽章。极端场景（32K eager ≈4096 GiB）溢出宽度**钳位显示** + "+4080 GiB" 徽章，禁止标尺被撑爆布局。五分段顺序固定：weights → gradAndOpt → activations → logitsPeak → systemAndFrag（碎片用斜纹区别于实体占用）。

---

## 5. 三个评委一键场景（配置钉死，数值来自封版引擎）

| 场景 | 配置 | 预期引擎输出（验收黄金值） |
|---|---|---|
| **01 · 8G 爆显存抢救**（默认首屏） | rtx-5050-8g + Qwen2.5-7B，qlora_4bit，r16 全 7 模块，b1 s2048，adamw_32bit，gradCheckpointing=true，**fused=false / flash=false / expandable=false**，windows_wddm，dynamicPadding=true | reserved ≈ **11.03 GiB > 8.00**，OOM；logits 尖峰 **2.90 GiB** 琥珀段捅破红线；Auto-Heal 后 ≈6.6 GiB（WDDM）安全 |
| **02 · 32K 长上下文坍缩** | rtx-4060ti-16g + Llama-3.1-8B，lora r16，b1 **s32768**，adamw_32bit，**flash=false**，其余优化开 | eager 注意力矩阵 ≈ **4096 GiB**（S² 爆炸），标尺钳位+徽章；开 FA2 后 S² 归零坍缩 |
| **03 · 碎片化假性 OOM 尸检** | 自动填入契约 Case 3 fixture（tried 2.32 / cap 8.00 / alloc 5.12 / gap 1.18 / "0 bytes is free"），切右侧诊断视图 | `parseOomTraceback` → **ALLOCATOR_FRAGMENTATION**；手术首步 S0 expandableSegments 修复 |

场景胶囊切换 = 完整状态重置（config+plan+diagnosis），`layoutId` 指示器滑动。

---

## 6. 本机感知卡槽（隐私：纯本地，零上传）

- **目录挂载**：`window.showDirectoryPicker()`（Chromium），递归扫描 `config.json` / `telemetry_report.json` / `*.yaml`；不支持时优雅降级 `<input type="file" multiple>`；
- **内容嗅探路由**（FileSlot 统一入口，拖拽/粘贴/挂载三通道共用）：
  - JSON 含 `schemaVersion: 'vram-telemetry/1'` → 遥测校准轨道；
  - JSON 含 `hidden_size`/`n_embd` 等架构字段 → `parseLocalConfig` → 模型铭牌 + 体检；
  - 文本含 `CUDA out of memory` → `parseOomTraceback` → 死因诊断 + 一键修复；
  - 其余 → 明确报错提示（禁静默吞掉）。
- LLaMA-Factory YAML 反向导入：终局 v1.1.1 起**仅支持本工具生成且带 VRAM Surgeon 头标记的 YAML**；任意第三方 YAML 仍不支持，规则见终局附录 B.3。

---

## 7. 动效路由契约（权威 = motion-pro-max 技能仓库）

第三棒必须先挂载 `.skills/motion-pro-max/`，按 `SKILL.md` 渐进加载路由。项目级钉死：

**弹簧纪律（技能铁律"弹簧不过 2"）**：全项目仅两种 FM 弹簧——
- 主题弹簧（布局/指示器，L1+L2）：`{ stiffness: 420, damping: 32 }`
- 反馈弹簧（Auto-Heal 坍缩/账单，L3+L4）：`{ stiffness: 380, damping: 30, mass: 0.9 }`
第三棒须与 `references/motion-system.md` token 对齐复核，偏差以技能仓库为准并回报总控。

| 交互 | 频率 | 引擎路由 | 契约约束 |
|---|---|---|---|
| 滑块拖动 → 数值/标尺 | 极高频 | **Zero-Animation 0ms 直驱** | 禁任何 transition；60fps 帧同步；tabular-nums 零抖动 |
| 硬件开关/按钮按压 | 高频 | css-native | 110–160ms，`--ease-out-quart (0.25,1,0.5,1)`；translateY(2px) 沉降；5 态完整 |
| **Auto-Heal 手术**（核心高光） | 低频 | motion-react 反馈弹簧 | 由 `SurgicalPlan.steps` 逐条驱动：logits 琥珀段先剪除坍缩，其余色块惯性回落绿区；账单指数递减 stagger（总揭示 ≤600ms）；**100% 可打断**——中途改参数弹簧继承当前速度转向，禁闪回重置 |
| 场景胶囊/Tab 指示器 | 中频 | motion-react `layoutId` 主题弹簧 | 内容退场快于入场（退 120ms / 入 180ms，退场 ease-in-expo 加速） |
| OOM 红线越界 | 状态突变 | css-native + SVG 刻度 | 红线高亮 + 溢出 hatching + 一次克制 180ms 刻度震动；**禁霓虹闪烁** |
| Modal/挂载抽屉 | 低频 | motion-react（场景 #15） | OKLCH 半透明遮罩 · snappy 开/power2.in 关 · 200–400ms · 退<入 |
| 首屏入场 | 一次性 | css-native | 网格线+模块克制入场 **总耗时 <450ms**，不阻碍评委立即操作 |

**全局铁律**：只动 transform+opacity（禁动 width/height 触发 layout，标尺宽度用 `scaleX` + transform-origin）；`prefers-reduced-motion: reduce` 全量降级 opacity；hover 效果门控 `@media (hover:hover) and (pointer:fine)`；交互元素 5 态完整、触控目标 ≥44×44px；`transition: all` 禁止；will-change 用后释放。

---

## 8. 真机校准双轨（诚实条款）

- 预置 `python-probe/sample_rtx5050_telemetry.json` 必须显示 **MOCK 徽章**（probeVersion 含 `-mock`），直到 5050 Windows 真机探针数据导入；
- 双轨显示：理论 `totalReservedPeakGib` vs 实测 `max(samples.maxReservedGib)` 的总偏差；必须先由用户确认当前 GPU/model/config 与遥测配对，配置变化即失效。冻结遥测 schema 没有分项实测，**禁止伪造逐分项偏差**；分项容差待 schema v2。MOCK 数据永远保留 MOCK 标识。
- 禁止"<3% 误差"之类虚假承诺文案。A16 真机校准完成前，校准轨道标注"待真机校准"。

---

## 9. 历史三棒施工提示词（演进记录，终局由 v1.1.1 附录与 docs/08_EXECUTION_PROMPTS.md 取代）

> 以下提示词保留用于追溯，不再直接发送给执行者。终局必须拆分为“DS 实现 → 独立 QA → DS 返修 → 原 QA 复验 → 封版”，实现者不得自我审计。

### 第一棒：视觉架构师（纯静态外壳，禁动效禁逻辑）

```text
Role: 前端第一层【工业级视觉与设计系统架构师】
读 docs/02_FRONTEND_CONTRACT.md §0–§3 与 .skills/motion-pro-max/skills/motion-pro-max/references/design-system.md（若已挂载）。
任务：
1. 安装依赖：react react-dom framer-motion lucide-react @fontsource/ibm-plex-sans @fontsource/jetbrains-mono（禁 Tailwind/GSAP，字体本地打包）。
2. src/styles/tokens.css：§2.1 全量 OKLCH 双主题 token（[data-theme=light] 默认 / dark 示波器）、3 层实体投影变量、hatching 纹理、4n 间距与 z-index token、tabular-nums 规则。
3. index.html + src/App.tsx 纯静态三栏骨架（28/44/28，48px 顶栏，1px 结构网格，100vh 局部滚动），占位面板铭牌齐全。
4. docs/03_UI_DESIGN_SPEC.md：固化网格尺寸、组件清单、token 表、反 AI 味红线自查表。
红线：§2.4 任一条违反即打回；本棒不绑核心逻辑、不加动画。
完成标准：npm run dev 骨架达瑞士仪器级排版；npm run build 零报错；npm test 仍 42/42（核心未触碰）。
```

### 第二棒：内核绑定执行官（全功能闭环，动效仅 CSS 微交互）

```text
Role: 前端第二层【前端交互与核心引擎绑定执行官】
读 docs/02_FRONTEND_CONTRACT.md §4–§6、docs/03_UI_DESIGN_SPEC.md、src/core/index.ts。
任务：按 §4 绑定表实现全部组件，唯一计算源 computeVramBreakdown，UI 禁止重算公式。
1. 三场景胶囊（§5 配置逐字钉死，默认场景 01）；
2. ControlDeck：显卡/模型选择 + HF RepoID fetch（hf-mirror 降级）+ 0ms 直驱滑块 + 实体开关；
3. VramXrayChamber：仪表盘 + 五分段标尺（scaleX 渲染）+ capacity 红线 + 溢出 hatching 钳位徽章 + Auto-Heal 主按钮（调 solveAutoHeal，支持回滚对比）；
4. FormulaInspector：渲染核心 formulaNote，禁 UI 拼公式；
5. DiagnosticsAndCodePanel：手术账单 + OOM 粘贴诊断（parseOomTraceback）+ 四份产物预览/复制/下载（generateArtifacts）；
6. FileSlot：showDirectoryPicker + 降级 input + 拖拽 + 粘贴，§6 嗅探路由；
7. TelemetryCalibrationTrack：MOCK 徽章 + 偏差容差带（§8 诚实条款）。
红线：src/core 冻结禁改；零 any；token 纪律；高频交互禁 transition。
完成标准：三场景/滑块/Auto-Heal/OOM 诊断/导出/拖拽全部真实跑通；npm run build 零报错；npm test 42/42；场景 01 首屏读数 ≈11.03 GiB OOM、logits 2.90 GiB 与引擎一致。
```

### 第三棒：motion-pro-max 动效注入 + 独立质量门审计

```text
Role: 前端第三层【Motion Pro Max 动效工程师 & 独立质量门审查官】
前提：ln -s /home/fuqiang/projects/motion-pro-max .skills/motion-pro-max（本地 v2.0.0 副本，与 GitHub 一致，无需 clone）
阶段 A：加载 .skills/motion-pro-max/skills/motion-pro-max/SKILL.md，按 Purpose→引擎→场景→实现 渐进加载；
严格执行 02_FRONTEND_CONTRACT.md §7 路由表与两弹簧纪律；Auto-Heal 高光用 SurgicalPlan.steps 驱动、100% 可打断；
场景派发以 references/scene-dispatch.md 为唯一权威（#15 Modal、#17 Flip、#19 Tab），时长冲突以场景表为准。
阶段 B：切换 .skills/motion-pro-max/skills/motion-review/SKILL.md 独立审查视角（生成者不自我审查），
对照 checks.json 三级质量门逐项审计 src/components/ 与 src/styles/：Blocking 5 项逐条回显（outline/reduced-motion/对比度/调试残留/React cleanup），
清除原生 ease 懒曲线、霓虹发光、backdrop-blur 滥用、高频多余过渡；注意退场 ease-in-expo 是合法加速曲线不在清除之列。
产出 docs/04_MOTION_EVIDENCE.md：按 evidence.schema.json 输出 5 维评分 + claim→file→line→checker→artifact 证据链（禁空 Boolean）。
完成标准：Blocking=0 且总分≥80；npm run build 零警告零报错；npm test 42/42；prefers-reduced-motion 全量降级实测。
```

---

## 10. 总控验收清单（第三棒后逐条核验）

| # | 项 | 标准 |
|---|---|---|
| F1 | 核心冻结 | src/core 与 01 契约哈希未变；npm test 42/42 |
| F2 | 构建 | npm run build 零报错零警告 |
| F3 | 场景黄金值 | 01≈11.03 GiB OOM / logits 2.90；02 S²≈4096 GiB 钳位徽章；03 ALLOCATOR_FRAGMENTATION + S0 修复 |
| F4 | 反 AI 味 | §2.4 红线零违反；双主题零霓虹 |
| F5 | 动效质量门 | motion-review Blocking=0、总分≥80、Evidence 证据链完整 |
| F6 | 跟手性能 | 滑块 0ms 直驱 60fps；数值零水平抖动（tabular-nums） |
| F7 | 无障碍 | reduced-motion 降级、focus-visible、对比度 AA、5 态完整 |
| F8 | 诚实条款 | MOCK 徽章、容差带、无虚假精度文案 |
| F9 | 离线可用 | 字体本地打包，断网可演示 |
| F10 | 隐私 | 本机文件纯本地处理，零网络上传（HF fetch 除外且明示） |

## 11. 风险备忘

- 赛场网络：字体/依赖全部本地化，演示前 `npm run build` + `vite preview` 离线验证；
- `showDirectoryPicker` 仅 Chromium：降级路径必须实测（Firefox/Safari）；
- 32K 场景极端溢出：标尺钳位逻辑是必测边界，禁布局撑爆；
- 真机校准缺位：A16 与 ps1 实机验证待 5050 Windows 机，校准轨道在此之前如实标注。

*本契约当前版本 v1.1.1 由总控架构师冻结。终局执行以附录 v1.1.1 与 docs/08_EXECUTION_PROMPTS.md 为准；每棒交付后总控复核再放行下一棒。*

---

## 附录：v1.0.1 → v1.0.2 裁决补丁（前端 jsx 编译冲突）

| # | 变更 | 依据 |
|---|---|---|
| 1 | `tsconfig.json` compilerOptions 追加 **唯一一行** `"jsx": "react-jsx"`，其余字段（strict/noImplicitAny 等）零改动 | 执行层 P1 实证 TS17004/TS7026：冻结 tsconfig 无 jsx 选项与 §9 产出 .tsx 冲突。总控认领冻结时未预留前端选项；纯增量不削弱类型纪律，选项 1 裁决 |
| 2 | devDependencies 追加 `@types/react@^19`、`@types/react-dom@^19` | react-jsx 变换需 JSX 命名空间类型，否则 TS7026 隐式 any 依旧 |
| 3 | **冻结件哈希基线于本裁决后重录**（G0 基线作废重取）；review-diff 预期 tsconfig 恰一行 diff、package.json 恰两个 devDep 增量 | 基线必须反映授权修订，防误判篡改 |

**否决记录**：选项 2（弃 JSX 手写 createElement）——工艺税荒谬，否；选项 3（UI 移出 src 逃 tsc）——esbuild 不检查类型，等于给前端开零类型检查后门，变相削弱纪律，严否。
**施工约束**：冻结件修订已由总控亲手完成，DS 禁止再动 tsconfig/package.json 既有字段；P1 安装 react 等运行时依赖照常。

---

## 附录：v1.0.2 → v1.1.0 架构转向裁决（用户批准的多页面产品化方案）

> 依据：用户交由控制台制定的《多页面产品方案》，`docs/03_MULTIPAGE_UI_SPEC.md` v1.1.0 已按该方案施工并经总控截图眼验。以下条款**取代**原契约对应章节，其余（核心冻结、诚实条款、GiB 内部精度、两弹簧纪律、动效权威、质量门）全部保持。

| # | 取代项 | 新基线 |
|---|---|---|
| 1 | §3 单屏 28/44/28 驾驶舱 | **五页 Hash 路由产品**：`#/` 首页、`#/sandbox` 沙盘、`#/diagnose` 急救、`#/export` 导出、`#/benchmark` 校准；顶栏 56px；响应式断点见 03 规格 §5 |
| 2 | §2.2 字体 IBM Plex Sans | **Inter + 系统中文字体 + JetBrains Mono**（数字/公式），仍本地 @fontsource、零 CDN |
| 3 | §2.4 "禁浮空卡片/大圆角" | 产品卡片语言：**≤14px 圆角 + 1px 描边 + 环境阴影**；红线保留：无渐变/无霓虹/无毛玻璃/圆角 >16px 禁 |
| 4 | §4 七组件三栏 | 五页 + Navbar/MemoryBar/AnimatedNumber/ImportModal；唯一状态源 `src/lib/workbench.tsx`，`computeVramBreakdown` 仍为唯一计算源 |
| 5 | 中英双语铭牌 | **中文优先**（英文仅代码/公式/单位），按钮不加 01/02 角标 |
| 6 | §8 单位显示 | 界面沿用产品简称 "GB"，**必须**在校准页/沙盒脚注一行："1 GB ≡ 1 GiB = 1024³ Bytes，与 PyTorch 口径一致"（防 8.00 vs 7.45 误解） |
| 7 | §7 微交互曲线 | 已落地 `cubic-bezier(0.23,1,0.32,1)` 130–160ms；与技能场景表 `0.25,1,0.5,1` 差异**交 motion-review 终裁**（仲裁律：技能表权威） |

**G1/G2 重新定性**：原仪器风验收基线随转向作废；新基线 = 03_MULTIPAGE_UI_SPEC v1.1.0 + 本附录。G3 起验收标准由 v1.1.1 终局附录细化为 G3R/G4R/G4/G5/G6。冻结件哈希基线以 03 规格 §7 所载为准（package.json 因授权依赖变更为 a1bba99…，后续仅允许终局 QA 增量）。

---

## 附录：v1.1.0 → v1.1.1 终局收口裁决（2026-11-25，总控冻结）

> 本附录取代前文与之冲突的条款；核心冻结、零 `any`、严格类型检查、诚实条款、两弹簧纪律、动效权威与独立审核全部保持。DS 与 QA 的具体棒次以 `docs/08_EXECUTION_PROMPTS.md` 为准。

### A. 当前事实基线（不得再口头拔高）

| 项 | 总控实测 |
|---|---|
| 构建 | `npm run build` 退出码 0；Vite 6.4.6，2680 modules |
| 核心测试 | `npm test` 42/42 通过 |
| 核心冻结 | `src/core/**`、`docs/01_ARCH_CONTRACT.md` 工作树零 diff |
| HF 拉取 | UI 与核心 fallback 已实现，**真实网络证据仍未取得** |
| P3 遗留 | 目录树扫描、自有 schema YAML 反向导入、配置绑定遥测偏差未实现 |
| P4 真相 | `heal` 仍原子写入 `healedConfig`；未逐步播放 `SurgicalPlan.steps`，未证明可打断；`MemoryBar` 仍动画 `width/left`，违反 transform-only |
| P5/P6 | Playwright、独立审计、CWV、a11y、离线彩排、演示脚本均未落地 |

### B. 终局范围裁决

| # | 主题 | 终局裁定 |
|---|---|---|
| 1 | GiB 脚注 | 沙盘与校准页必须就近显示：**“1 GB ≡ 1 GiB = 1024³ Bytes，与 PyTorch 口径一致”**；首页如显示 GB 读数也须在首次读数旁给出同一说明 |
| 2 | 目录扫描 | Chromium 使用 `showDirectoryPicker()` 递归发现 `config.json`、`telemetry_report.json`、`*.yaml/*.yml`、`*.txt/*.log`；最大深度 6、最多 500 个文件、单文本候选 2 MiB、总读取 10 MiB；跳过 `.git/node_modules/dist/.venv/venv/__pycache__` 与模型权重；命中上限、权限拒绝、跳过项必须可见。不支持时 `<input type="file" multiple>` 必须可用。发现多个候选时列出让用户选择，禁止静默取第一个 |
| 3 | YAML 反向导入 | **仅支持本工具生成、带 VRAM Surgeon 头标记的 LLaMA-Factory YAML**。按冻结 `TrainingConfig` 可表达字段映射；未被 YAML 表达的字段保持当前值并明确提示；已知生成字段可忽略，未知字段拒绝并要求修正；单文件上限 1 MiB。任意第三方 YAML 不支持。必须做“导出→导入→编码字段语义相等”回归 |
| 4 | 遥测配对 | 冻结遥测 schema 不含模型/训练配置与分项实测，**不得伪造自动匹配或分项偏差**。前端保存当前 GPU/model/config 指纹，用户明确确认“这份遥测来自当前沙盘配置”后才计算：理论 `totalReservedPeakGib` vs 实测 `max(samples.maxReservedGib)` 的总偏差；配置任一相关字段变化即失效。GPU 容量/名称不一致时禁止配对。显示“配置由用户确认，探针未携带配置元数据”。MOCK 数据即使配对也保持 MOCK 标识 |
| 5 | P4 自动修复 | 必须真实逐条执行 `SurgicalPlan.steps`，每步应用其 `configPatch` 并由核心重算；中途改参数/重复点击/卸载不得闪回初始态、丢速度或产生重复 timer；最终态必须等于 `plan.healedConfig`；reduced-motion 直接到最终态但保留完整账单。`MemoryBar` 改 scaleX/x/FLIP，禁止动画 width/height/left/top |
| 6 | QA 依赖 | 仅允许新增 devDependency `@playwright/test`、`@axe-core/playwright` 及对应 `test:e2e` 脚本；同步更新 lockfile。禁止改 CI、禁止引入 Tailwind/GSAP/shadcn/3D/Next。安装使用单 socket 避免 npm 元数据并发 |
| 7 | 证据编号 | `docs/04_MOTION_EVIDENCE.md`（motion-review）、`docs/05_DS_CLOSURE_REPORT.md`（实现棒）、`docs/06_QA_AUDIT.md` + `docs/06_evidence/`（独立 QA）、`docs/07_RELEASE_REPORT.md`（封版） |
| 8 | 提交与部署 | 当前前端大量未提交，**禁止 reset/clean/stash/checkout 覆盖**。未经用户明确要求不得 commit；未经明确批准不得部署。封版报告如实记录工作树或 commit 状态 |

### C. 硬门（不可由执行者自行降级）

- **实现门 G3R/G4R**：P3 五项遗留与 P4 真实编排全部有测试/证据；`typecheck`、`build`、42/42 核心测试通过；严格类型选项不变。HF 实网失败只能记 `BLOCKED/UNVERIFIED`，不得用 mock 冒充成功。
- **动效门 G4**：motion-review `Blocking=0` 且总分 `≥80`；全项目弹簧恰为 `420/32` 与 `380/30 + mass 0.9`；可打断、reduced-motion、transform-only 均有证据；微交互曲线冲突由 motion-review 裁决并记录。
- **质量门 G5**：WCAG 2.2 AA 无 critical/serious；实验室 INP `<200ms`、LCP `<1.5s`、CLS `<0.02`、初始 JS `≤300KB gzip`；Playwright 全绿；better-interface 无 blocking；visual-eyes 无未解释回归；所有结论附原始产物。
- **封版门 G6**：断网 `vite preview` 黄金路径通过；90 秒演示彩排通过；F1–F10 逐项有证据；核心哈希不变；已知限制诚实披露。任一 blocking 未闭环即不得封版。

### D. 冻结基线（实现棒开始前）

```text
e4fe39aab0296c0a728452a2a418cfa340130c17336eb6afe1df08c26da6c0a7  src/core/types.ts
0309dbfeacf72d96d8568435e9121b01fca92cda38d5a16dba66e273af4ec0f7  docs/01_ARCH_CONTRACT.md
a1bba99f9dace99aae116b08cb727e745ae70851051e66a091dd356d3398564e  package.json（仅允许本附录 QA 增量）
125096a90fcb1565875bf29403f3e580fcc0a28f5e68ade27057383166af4cd2  tsconfig.json
a5cfec9e09389322d645456b444a4af0c3dbfab70e26d97c22103eba721212c3  vitest.config.ts
```

*本附录由总控架构师冻结。任何需要修改核心公式、遥测 schema、严格类型或硬门的提案，执行层必须停下并回报，不得自行修订。*

---

## 附录：v1.1.1 → v1.2.0 空间交互与体验升级授权（2026-11-26）

> 本附录仅解禁下列明确范围，并取代 v1.1.1 中与之冲突的条款。核心公式、遥测 schema、`src/core/**`、`docs/01_ARCH_CONTRACT.md`、严格 TypeScript、两弹簧、诚实计算、无障碍与独立审核全部继续冻结。执行合同见 `docs/08_EXECUTION_PROMPTS.md` §7；DS 不得自行修改本契约。

### A. 授权范围

1. **3D 使用边界**：仅在沙盘主舞台与首页 `showcase` 预览台使用 Three.js 空间解剖腔；急救页使用纯 SVG/CSS/Framer Motion，导出与校准页不得添加装饰性 3D。
2. **依赖白名单**：仅允许新增 `three`（dependency）与 `@types/three`（devDependency），同步 lockfile。继续禁止 R3F/Drei/postprocessing、GSAP、Tailwind、shadcn、Next、CDN 字体与外部模型/纹理。
3. **渲染架构**：Vanilla Three.js 引擎类 + React 懒加载包装壳；2D MemoryBar 为首屏与失败降级。Three 必须独立懒加载 chunk，首屏实际 eager JS gzip 总量仍 ≤300KB。
4. **布局优先级**：沙盘 1280×800 一屏驾驶舱、首页交互预览台、急救碎片空间图按本增补与执行合同施工；`docs/03_MULTIPAGE_UI_SPEC.md` 其余视觉与响应式基线保留。
5. **Web3D 技能**：阶段 B 前挂载并渐进读取本地 web3d-pro-max 的 SKILL、Three adapter 与 review 规则；技能建议不得突破本契约。

### B. 数据真实性红线

- 所有 VRAM 数值、手术步骤、节省量、公式文本、OOM 根因与生成脚本只能来自冻结核心或 Workbench 派生状态。
- `chamberMath` 是视觉布局适配，不是显存计算器。线性区必须保持真实比例；极端溢出可使用对数压缩，但必须标记“溢出区比例压缩”，标签仍显示核心真实 GB。
- 动态建议必须从当前 `previewPlan.steps` 与 config 推导，禁止写死示例 GB 或建议开启已启用开关。
- Paged CPU 旁路只可由核心实际 `formulaNote` 的 `paged fraction` 佐证；禁止用 `optimizer === paged_adamw_8bit` 与当前 `isOom` 推断已发生卸载。
- `OomDiagnosisResult` 不含“最大连续空闲”字段。急救页可展示 `allocatedGib`、`unallocatedGapGib` 与 `triedToAllocateGib`，不得虚构最大连续段数值；需明确该指标未由当前探针提供。
- 首页体验滑档只改变首页本地预览，不得污染 Workbench 全局配置。

### C. 动效与交互

- 既有两弹簧与 transform-only 纪律不变；3D 相机/几何过渡使用同一 Two-Spring 参数或确定性的指数阻尼，不新增第二套冲突视觉语言。
- `pauseHeal/stepHeal` 不改变既有 heal/advance/complete/cancel/restore 语义；自动 timer 在暂停时不得推进，单步只推进一次。
- 3D 必须提供 2D 切换、拆解、重置视角、五个可键盘操作的层级入口、Esc 取消聚焦与公式联动；reduced-motion 默认 2D 或静态视角。
- MemoryBar 裁切不得裁掉 tooltip；R04 的 `tolerancePx=12` 与速度变异杀死门不得放宽。

### D. 新增质量门

- 沙盘 1280×800：三个核心滑块、四个省显存开关、读数与主 CTA 全部在首屏内。
- WebGL 禁用、上下文丢失、路由离开与卸载均平滑降级或完整释放；连续路由切换无上下文泄漏或控制台错误。
- 真实指标：`drawCallsPeak ≤ 60`、`trianglesPeak ≤ 30000`、`consoleErrors = 0`；交互期 `fpsMedian ≥ 55`，静止后 demand RAF 停止，离屏暂停。
- 指标 hook 仅由真实渲染器数据产生，卸载时清理；截图与 metrics 脚本要求的 `viewpoint` 参数必须真实生效。
- 本地 evidence validator 仅做结构检查，不得声称已替代完整 JSON Schema 校验；QA 须另按 schema 逐字段核对。
- 每棒独立验收通过后才进入下一棒；旧的全绿日志不能覆盖当前已失败的 R04 基线。

### E. 当前授权基线

```text
86ef34d3223d2f66846cf278fb97ac057538fa1d4f750d2d2e7fb27336313f56  package.json（仅允许上述依赖增量）
e4fe39aab0296c0a728452a2a418cfa340130c17336eb6afe1df08c26da6c0a7  src/core/types.ts
0309dbfeacf72d96d8568435e9121b01fca92cda38d5a16dba66e273af4ec0f7  docs/01_ARCH_CONTRACT.md
125096a90fcb1565875bf29403f3e580fcc0a28f5e68ade27057383166af4cd2  tsconfig.json
a5cfec9e09389322d645456b444a4af0c3dbfab70e26d97c22103eba721212c3  vitest.config.ts
```

`tsconfig.json` 相对初始提交已包含上一棒授权的 `jsx: react-jsx`，因此 v2 不得要求整文件 `git diff` 为 0，也不得删除该配置。冻结判定为：上述 SHA 保持一致，且 `strict/noImplicitAny/noUnusedLocals` 等严格选项零变化；`src/core/**`、`docs/01_ARCH_CONTRACT.md`、`vitest.config.ts` 的 diff 仍须为 0 bytes。

未经总控再次授权，不得 commit、push、部署、改 CI 或触碰冻结区。
