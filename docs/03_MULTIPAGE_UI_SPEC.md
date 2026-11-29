# 显存医生 — 多页面 UI 规格与核心绑定实录（03）

> 版本：v1.1.0 · 日期：2026-11-24 · 角色：前端视觉架构 + 核心绑定（提前并入）
> 依据：控制台《显存医生：多页面产品方案与 8 天冲刺落地计划》（视觉与信息架构最高依据）+ `docs/02_FRONTEND_CONTRACT.md`（核心冻结、诚实条款、动效质量门）。
> 变更说明：v1.0.0 的静态骨架被总控指出「按钮不响应、动效普通」。本版已**提前把 `src/core/` 真数据接进首页/沙盘/急救/导出/校准/本机导入**，并落地 Auto-Heal 物理坍缩。`src/core/**` 零改动，42/42 测试保持绿。
> 本文件取代 v1.0.0 的单屏静态规格。

---

## 1. 站点架构与路由（Hash，静态托管刷新不 404）

| 路由 | 页面 | 当前状态 |
|---|---|---|
| `#/` | 首页 | 真实 8G 场景对比 + 场景入口 |
| `#/sandbox` | 显存沙盘 | **核心引擎全绑定** + Auto-Heal |
| `#/diagnose` | 报错急救 | **真实 OOM 解析 + 修复带入沙盘** |
| `#/export` | 导出脚本 | **真实 codegen + 检查清单** |
| `#/benchmark` | 真机校准 | 样例探针 + **JSON 导入实测** |

- 路由：`src/lib/useHashRoute.ts`，`hashchange` 监听，未知路由回退首页；任意子页直开/刷新正常。
- 场景参数：`#/sandbox?scenario=8g|32k|frag`、`#/diagnose?scenario=frag`；首页三张场景卡点击时写入全局 Workbench 并跳转。
- 顶栏 56px：品牌、五页导航（`layoutId` 弹簧底标）、导入本机、明暗主题。

---

## 2. 视觉系统（`src/styles/tokens.css`）

**浅色（默认）**：画布 `#F5F6F8` / 卡片 `#FFFFFF` / 描边 `#E6E8EC` / 主文字 `#111827` / 次级 `#4B5563` / 三级 `#5F6A7D`；主按钮墨黑 `#111827`；危险 `#C81E1E`、成功 `#047857`、警告 `#B45309`。
**深色（哑光）**：`#0F1115` / `#171A21` / 描边 `#262B36` / 主文字 `#E8EAED` / 主按钮 `#F3F4F6`；零霓虹。
**数据色**：权重 `#64748B`、梯度优化 `#60A5FA`、激活 `#2DD4BF`、Logits `#F59E0B`、系统碎片斜纹；深色主题整体提亮一档。
**卡片**：14px 圆角、1px 描边、`0 2px 8px rgba(15,23,42,0.04)` 环境阴影；悬停 8px/24px；无满屏 1px 表格。
**字体**：Inter 400/500/600/700 + 系统中文字体；JetBrains Mono 400/500 仅用于数字/公式/代码，全部 `tabular-nums`；本地 `@fontsource`，零 CDN。
**对比度**：16/16 组合通过（主文字 17.74:1、次级 7.56:1、三级 5.46:1；深色面板 5.21–14.45:1）。

---

## 3. 页面与真实能力

### 3.1 首页
- 真实 8G 场景：**11.03 / 8.00 GB（超出 3.03）→ 2 步瘦身后 6.61 / 8.00 GB（安全）**，由 `computeVramBreakdown` + `solveAutoHeal` 计算。
- 优化前后切换：数字 600ms 计数、显存条弹簧收缩、状态徽章弹簧入场。
- 3 张场景卡带参数进入对应工作台；页脚技术原理入口。

### 3.2 显存沙盘（核心主场）
- 左栏 320px：GPU/模型真实预设下拉（含 HuggingFace 拉取弹窗）、3 个 0ms 直驱滑块、4 个开关；高级设置默认隐藏（梯度累积、Windows/Linux、优化器、防碎片）。
- 右舞台：真实读数 + 状态徽章 + 瓶颈类型 + 分段显存条（容量红线、溢出斜纹、悬浮气泡、色块可点）。
- **一键智能瘦身**：调用 `solveAutoHeal` →
  - 真实手术步骤（8G 默认：融合交叉熵 −3.27 GB、FlashAttention-2 + 防碎片 −1.15 GB）；
  - 显存条弹簧坍缩、数字滚动、徽章切换、绿色「已省下 4.42 GB」；
  - 按钮变为「还原到优化前」，随时可逆；「查看优化步骤」抽屉显示每步前后值、节省量、副作用；
  - 手术带诊断上下文时，首步为 `expandable_segments` 碎片修复（急救闭环验证：S0 −0.89 → S1 −2.97 → S2 −0.57 → 6.61 GB）。
- 公式抽屉：渲染核心 `formulaNote` 原文，UI 不拼公式。
- 32K 场景：真实 **197 / 16 GB**；显示「比例压缩 · 极端溢出」并钳位，不撑爆布局。
- 所有滑块/开关变更即时重算；拖动路径 `transition: 0`，读数/条瞬时跟手。

### 3.3 报错急救
- 真实 `parseOomTraceback`：示例碎片报错得到 `ALLOCATOR_FRAGMENTATION`，有效占用 5.12 / 碎片闲置 1.18 / 连续空闲 1.70 / 申请 2.32 GB（缺口 0.62）。
- 错误文本显示明确失败态；支持粘贴、拖入/选择 `.log/.txt/.json`。
- 「应用修复方案并前往沙盘」：先载入 8G 碎片场景，再写入诊断；沙盘 Auto-Heal 首步执行碎片修复。
- 解析细节可展开，显示核心证据字段。

### 3.4 导出脚本
- 真实 `generateArtifacts` 生成 YAML / Unsloth Py / Windows PS1 / Linux SH；术后优先使用 healedConfig。
- 复制/下载真实内容；检查清单来自核心 `checklist`（WDDM 抢占、梯度累积不省显存等）。
- 顶栏标注「基于术后配置实时生成」。

### 3.5 真机校准
- 内置样例探针（1.1.1-mock，峰值 5.06 GB），MOCK 徽章随 `probeVersion` 动态切换。
- 支持拖入/选择 `telemetry_report.json`：实测验证「已导入 1.1.1-mock · 峰值保留 5.06 GB」，刷新双轨、探针版本、碎片率、基线等；原始 JSON 折叠。
- 理论值在未配对配置时为 `—`，不伪造精度；3 张原理图保留。

### 3.6 本机导入
- 「导入本机」弹窗：选择或拖入 `config.json` → `parseLocalConfig` 反推架构 → 写入自定义模型 → 自动跳到沙盘。
- 实测 `/tmp/local-config.json` → 模型下拉出现 `local-config`，舞台元信息同步；YAML 反向导入仍提示暂不支持；不读取、不上传其他文件。
- 选择目录树扫描仍待补（当前为文件选择/拖入）。

---

## 4. 动效基线（已落地）

| 交互 | 实现 |
|---|---|
| Auto-Heal 高光 | 显存条 5 段宽度弹簧 `{ stiffness: 380, damping: 30, mass: 0.9 }`；数字 600ms 计数；徽章/节省条淡入；可随时还原并打断 |
| 顶栏底标 | Framer `layoutId` 弹簧 420/32 |
| 页面切换 | 退场 120ms / 入场 180ms，只动 opacity + translateY |
| 微交互 | 130–160ms `cubic-bezier(0.23,1,0.32,1)`；明确属性，无 `transition: all` |
| 滑块 | **0ms 无过渡**；数值 tabular-nums |
| 抽屉 / 弹窗 | 240/160ms 与 180/120ms；遮罩淡入；Esc/遮罩/关闭可退出 |
| 提示气泡 | 120ms opacity |
| reduced-motion | `MotionConfig reducedMotion="user"` + 全局 CSS 兜底；诊断滚动降级 auto |

第三棒的 motion-review 独立 5 维审计与 `04_MOTION_EVIDENCE.md` 仍待执行；本版弹簧参数沿用契约设定的反馈弹簧，并由核心 `diff` 驱动真实数值。

---

## 5. 响应式与无障碍

- 断点：1080 沙盘单列 / 1024 导出与首页单列 / 900 顶栏换行 / 720 单列 20px 边距 / 520 图标化导入。
- 实测 1280×800、1280×1000、390×844；主操作 44–48px，移动端顶栏 44px。
- `:focus-visible` 可见焦点、`aria-current`、`role="switch"`、`aria-pressed`、原生 range 键盘可操作、图表 `role="img"` + 中文 aria-label、弹窗/抽屉 Esc + 自动聚焦。
- 对比度 16/16；字体本地。

---

## 6. 红线自查（新方案 + 旧硬约束）

| 项 | 状态 |
|---|---|
| 中文优先、无 `01 HARDWARE` 式角标 | PASS |
| 无紫蓝渐变 / 霓虹 / backdrop-blur / 超大圆角浮卡 | PASS（`rg` 扫描干净） |
| 数字等宽、字体本地、零 any（前端） | PASS |
| 无 `transition: all`、无 CDN 字体 | PASS |
| 核心层零改动 | PASS（`git diff` 空；哈希见下） |
| 诚实条款 | PASS（示例/ MOCK 保留；不写虚假 `<3%`） |

---

## 7. 本棒验收证据

| 项 | 结果 |
|---|---|
| 构建 | `BUILD_EXIT=0`，零告警；分包：index 286.70 kB(gz 89.85) / motion 179.95(61.38) / core-engine 76.66(28.13) / icons 19.04(4.78)；CSS 87.04(24.40) |
| 测试 | `npm test` 42/42 |
| 真实数值 | 首页/沙盘 11.03 → 6.61；32K 197/16 压缩；滑块 4096 → 17.05 即时 |
| 急救 | 真实解析 ALLOCATOR_FRAGMENTATION；应用后 S0/S1/S2 三步至 6.61 |
| 导入 | config.json → local-config 成功；遥测 JSON → 5.06 GB 成功 |
| 控制台 | 全流程 `PROBLEMS NONE` |
| 截图 | `docs/03_evidence/`：home-light / home-optimized / home-dark / sandbox-light / **sandbox-healed** / **sandbox-steps** / sandbox-drawer / sandbox-advanced / sandbox-dark / **sandbox-32k** / diagnose-result / export-linux / benchmark / import-modal / home-mobile；另含 6 张 full-* 整页图 |

**冻结件 SHA-256**：

```
e4fe39aab0296c0a728452a2a418cfa340130c17336eb6afe1df08c26da6c0a7  src/core/types.ts
0309dbfeacf72d96d8568435e9121b01fca92cda38d5a16dba66e273af4ec0f7  docs/01_ARCH_CONTRACT.md
a1bba99f9dace99aae116b08cb727e745ae70851051e66a091dd356d3398564e  package.json
125096a90fcb1565875bf29403f3e580fcc0a28f5e68ade27057383166af4cd2  tsconfig.json
a5cfec9e09389322d645456b444a4af0c3dbfab70e26d97c22103eba721212c3  vitest.config.ts
```

---

## 8. 文件与交接

**新增/关键文件**：`src/lib/workbench.tsx`（唯一状态源与派生）、`src/lib/scenarios.ts`、`src/lib/vram.ts`、`src/components/AnimatedNumber.tsx`、`MemoryBar`（弹簧 + 压缩显示 + 可点击）、五页组件、`vite.config.ts`（分包 + lucide 告警白名单）。

**待办（下一阶段）**：
1. HF 拉取弹窗已实现（`fetchModelSpec` + hf-mirror 降级），但本轮未在受限网络下完成真实拉取验证；
2. 目录树扫描（当前支持选择/拖入 config.json）；YAML 反向导入暂不支持；
3. 真机理论 vs 实测需要同一配置配对后再算偏差，当前理论 `—`；
4. motion-review 独立审计与 `04_MOTION_EVIDENCE.md`（第三棒）；E2E、移动端全量回归、Qoder Sites 部署；
5. 单位：核心内部为二进制 GiB，界面沿用产品方案中的「GB」简称；导出脚本与遥测字段保持 GiB 精度。

*本文件随核心绑定版于 2026-11-24 冻结，等待总控复核。*
