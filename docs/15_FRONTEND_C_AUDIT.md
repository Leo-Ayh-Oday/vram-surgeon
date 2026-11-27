# VRAM Surgeon v2 棒 C 独立前端审核报告

> 审核日期：2026-11-27
> 审核对象：`/home/fuqiang/LLM-Lo` 的 v2 棒 C 前端交付
> 审核角色：独立前端审核官，非执行者
> 最终裁决：**RETURN**
> Finding：**3 项 OPEN（1 MEDIUM + 2 LOW）**
> 是否允许进入联合封版：**否**

## 1. 裁决摘要

棒 C 的核心计算、首页本地隔离、3D/2D 降级、急救 SVG、离线链路、自动测试、性能数值、资源释放、R04 变异、核心冻结与依赖纪律均独立复现通过。

但首页“优化前 / 一键瘦身后”切换存在一个可复现的过渡态矛盾：状态徽章立即切换到目标状态，而大数字仍由弹簧动画从旧值插值。正式截图脚本只等待徽章，因而把“安全运行 + 134/16 GB”或“安全运行 + 139/16 GB”等非最终、非核心快照写进了交付证据。该问题同时影响产品瞬时表达和 C3 截图证据的语义正确性，不能以 schema VALID 或文件齐全替代。

因此本轮为 **RETURN**，不是 BLOCKED：功能与硬性性能门可复现，但 A01 修复并重采证据前不得进入联合封版。

## 2. 审核依据与方法

必读依据已核对：

- `docs/09_BATON2_REVIEW.md` §12；
- `docs/08_EXECUTION_PROMPTS.md` §7 棒 C 原文与 §13；
- `docs/02_FRONTEND_CONTRACT.md` v1.2.0；
- `docs/05_DS_CLOSURE_REPORT.md` §19；
- `docs/07_v2_evidence/` 下 C 原始日志、JSON、截图与脚本；
- `HomePage`、`DiagnosePage`、`BenchmarkPage`、`FragmentationMap`、`VramChamber3D`、`chamberEngine`、`MemoryBar`、showcase E2E 与五个证据脚本。

审核未修改产品源码、测试、核心或 backend，未 commit/push/deploy，未创建子会话。所有独立日志与证据写入：

`docs/07_v2_evidence/frontend-c-audit/`

R04 变异在 `/tmp` 隔离副本执行；目标工作区 `src/components/MemoryBar.tsx` 审核前后 SHA-256 均为：

`037f0d00f1e6fc7a197a9d75363dcfad0f5c252def015aef1f3269640b968f4c`

## 3. Finding 清单

### V2-C-A01 — 首页状态徽章与动画数字短暂矛盾，正式截图记录非最终核心值

- 严重级：**MEDIUM**
- 状态：**OPEN**
- 位置：
  - `src/pages/HomePage.tsx:245-254`：徽章直接由目标 `summary.isOom` 决定；
  - `src/pages/HomePage.tsx:257-262`：大数字使用 `AnimatedNumber` 弹簧插值；
  - `src/components/AnimatedNumber.tsx:15-27`：420/32 弹簧持续更新显示值；
  - `scripts/capture-baton-c.mjs:42-47`：只等待状态文本后立即截图；
  - `scripts/rehearse-offline.mjs:55-64`：同样只等待徽章后截图；
  - `scripts/capture-baton-c.mjs:97-109`：manifest 仅检查文件数/错误，不检查数值是否收敛。

#### 复现

独立生产预览探针：

```bash
node docs/07_v2_evidence/frontend-c-audit/probe-home-animation.mjs http://127.0.0.1:4174
```

观测结果：

| 操作 | 徽章 | 立即读数 | 1.8s 后稳定读数 |
|---|---|---:|---:|
| 32K 优化前 | 超出 | 125 GB | 197 GB |
| 32K 一键瘦身后 | 安全运行 | 196 GB | 11.66 GB |

另一次独立正式截图采集中，暗色 `home-healed-dark` 记录为 **139.00 / 16.00 GB + 安全运行**；亮色 `home-healed-light` 记录为 **27.20 / 16.00 GB**，也不是最终核心值 11.66 GB。主题不应改变核心结果，这些截图不能作为“Healed 最终状态”证据。

证据：

- `docs/07_v2_evidence/frontend-c-audit/logs/20-home-animation-observation.log`
- `docs/07_v2_evidence/frontend-c-audit/artifacts/home-animation/report.json`
- `docs/07_v2_evidence/frontend-c-audit/artifacts/home-animation/home-healed-dark-transition.png`
- `docs/07_v2_evidence/frontend-c-audit/artifacts/home-animation/home-healed-dark-settled.png`
- `docs/07_v2_evidence/frontend-c-audit/artifacts/screenshots/`

#### 根因

`AnimatedNumber` 显示的是旧核心值到新核心值之间的插值；徽章、脚注和 3D 目标已切换到新状态。截图脚本等待的是“徽章已变化”，不是“数字已收敛”，因此稳定捕获了自相矛盾的过渡帧。

#### 修复要求

1. 产品侧二选一：
   - 首页滑档 / before-after 切换时关闭大数字弹簧，直接显示核心值；或
   - 徽章、脚注与核心目标状态等待数字收敛后一起提交，避免“安全运行 + 超容量数字”。
2. 截图与彩排脚本必须等待精确核心终值，而不是只等待徽章；使用核心 `formatGib(...)` 结果做 `expect(...).toHaveText(...)`，必要时再等待一帧确保动画停止。
3. 重采全部 18 张棒 C 截图、6 张视角截图及受影响彩排截图，重新生成 manifest / evidence。
4. 补 E2E：在 before-after 与滑档过渡中采样，断言不存在“安全徽章但显示值 > capacity”的帧；或明确断言这些切换为即时核心值。

### V2-C-A02 — 首页“不污染 Workbench”E2E 会被 scenario 重置掩盖

- 严重级：**LOW**
- 状态：**OPEN**
- 位置：
  - `tests/e2e/showcase.spec.ts:39-65`，尤其 `:60-64`；
  - `src/pages/SandboxPage.tsx:232-238`：带 `scenario=8g` 进入沙盘会调用 `loadScenario` 重置配置。

#### 复现

静态检查当前测试路径：首页切换 2K/8K/32K 后，测试跳转 `/#/sandbox?scenario=8g`。沙盘 effect 会重置为 8G 预设，因此即使首页错误调用了全局 `patchConfig`，该断言也可能因重置而通过，不能独立证明“未污染”。

#### 根因

测试使用带 scenario 的路由验证隔离，路由自身执行了状态重置；断言观察的是重置后的值，不是首页操作前的 Workbench 状态。

#### 修复要求

将测试改为：

1. 先在沙盘把序列长度改为非预设值，例如 3072；
2. 以 SPA hash 导航回首页，不改 scenario；
3. 切换 32K 与 before/after；
4. 导航到不带 scenario 的 `/#/sandbox`；
5. 断言序列长度与 VRAM 黄金值均保持操作前状态。

本次独立探针已用上述方法验证实际产品行为通过：3072 与 13.89 GB 在首页操作后均保持不变。因此该项是测试有效性问题，不是已复现的功能污染。

### V2-C-A03 — axe 脚本退出条件未覆盖 moderate / minor 违规

- 严重级：**LOW**
- 状态：**OPEN**
- 位置：`scripts/audit-accessibility.mjs:73-75`

#### 复现

脚本仅在 `criticalOrSeriousCount > 0` 时返回非零；若报告存在 moderate 或 minor violation，进程仍退出 0。棒 C 合同要求 axe WCAG A/AA 扫描 0 violation，而不是仅 0 critical/serious。

#### 根因

退出条件比验收标准窄。当前独立扫描确实为 20 组、`violationCount=0`，所以本轮没有实际无障碍违规；但门禁未来可能误报通过。

#### 修复要求

将退出条件改为 `report.violationCount > 0`，或同时断言 `violationCount === 0` 与 critical/serious 为 0。保留完整 violation 明细。

## 4. 独立自动门

| 门 | 独立结果 | 证据 |
|---|---|---|
| `npm run typecheck` | 退出码 0，strict TypeScript 通过 | `frontend-c-audit/logs/01-typecheck.log` |
| `npm test` | 9 files / **107/107**；核心 **42/42** | `frontend-c-audit/logs/02-unit.log` |
| `npm run build` | 退出码 0；2699 modules；558.08KB `three-vendor` 懒加载 warning 保留 | `frontend-c-audit/logs/03-build.log` |
| `npm run test:e2e` | Chromium **43/43** + Firefox **43/43** = **86/86**，4.0m | `frontend-c-audit/logs/04-e2e.log` |
| R04 `--repeat-each=3` | **6/6**；最大 left 6.400px、width 9.967px，均 ≤12px | `frontend-c-audit/logs/15-r04-repeat3.log` |
| x velocity 变异 | 退出码 1，`predicted left continuity` 失败，变异被杀死 | `frontend-c-audit/logs/16-r04-mutation-x.log` |
| scaleX velocity 变异 | 退出码 1，`predicted width continuity` 失败，变异被杀死 | `frontend-c-audit/logs/17-r04-mutation-scale.log` |
| 恢复后双浏览器 | **2/2**；恢复 SHA 与原始一致 | `frontend-c-audit/logs/18-r04-restored.log`、`artifacts/r04-mutation-summary.json` |

### 旧测试改动复核

交付方首轮 E2E 原始日志为 84/86，仅两项失败：

1. Chromium 路由循环仍假设首页无 3D；
2. Firefox 触控测试仍假设无 WebGL 时 3D 工具栏存在。

当前测试改动为：

- `tests/e2e/chamber.spec.ts:449-486` 改用移动端首页默认 2D，并保留五轮循环、hook 删除、canvas 清理与 console error 断言；
- `tests/e2e/showcase.spec.ts:189-199` 按实际是否存在 canvas 审计 2D/3D 控件，44px 阈值未放宽；
- R04 `tolerancePx=12` 与 left/width 连续性断言未放宽，独立 repeat3 和双变异均有效。

未发现旧测试被删除或黄金值被弱化。新增隔离测试本身的有效性问题单列 A02。

## 5. 专项门结果

### 5.1 首页与 showcase

独立浏览器探针全部通过：

- 桌面首页动态请求独立 `VramChamber3D` 与 `three-vendor` chunk；
- 移动端首页默认 2D，3D chunk 请求数为 0；
- reduced-motion 桌面默认 2D，3D chunk 请求数为 0；
- WebGL2 不可用时 MemoryBar 兜底，无白屏；
- 首页 32K / before-after 不改变既有 Workbench 的 seq=3072 与 13.89 GB；
- 5 次首页 / 沙盘往返观测到 11 次真实 dispose，离场后 canvas 与全局 hook 清空；
- 静止后与 metrics 采样结束后实际 RAF 请求 / 执行均为 0；
- 3D 失败降级、懒加载、路由卸载无 console/page error。

证据：`frontend-c-audit/artifacts/independent-browser-probes.json`。

### 5.2 急救碎片图

- 纯 SVG/CSS/Framer Motion，诊断页 canvas 数为 0；
- 自定义 16GB 日志：allocated=10、gap=2、tried=5；
- 请求块比例 0.3125、已分配比例 0.625，与核心解析值一致；
- 明确显示“当前探针未提供最大连续空闲指标”；
- 390×844 无横向溢出；
- 修复跳转后 diagnosis 进入 heal 计划，`显存防碎片`  healing 后为 true，还原后为 false。

证据：`frontend-c-audit/artifacts/independent-browser-probes.json`。

### 5.3 离线彩排与安全门

- 六步链路独立复跑 **6/6 PASS**；
- 非 localhost 请求 0，browser error 0；
- 额外注入 `https://offline-audit.invalid/probe`，被 route 阻断，fetch 失败，证明阻断器不是空声明；
- 默认五路由无外部请求；
- 未发现 `dangerouslySetInnerHTML`、`innerHTML`、`eval`、`new Function`、`document.write` 或本地存储 misuse；
- 前端源码无 backend 引用。

证据：`frontend-c-audit/artifacts/rehearsal/rehearsal.json`、`independent-browser-probes.json`。

**安全门：PASS。** BL-01 HF 主站仍为 `UNVERIFIED/PENDING`，未用 mock 或离线测试冒充在线验证。

### 5.4 可访问性与触控

| 门 | 独立结果 |
|---|---|
| axe WCAG A/AA | 20 组，`violationCount=0` |
| 触控目标 | 10 组，`failureCount=0` |
| 新增控件 / 主 CTA | E2E 43.99px 容差断言通过 |
| 键盘 / 读屏 | 既有 E2E 与 axe 扫描通过 |

A03 为脚本退出条件问题；当前实际扫描结果是通过的。

### 5.5 CWV 与首屏预算

| 指标 | 独立结果 | 阈值 |
|---|---:|---:|
| INP | 32ms | <200ms |
| LCP | 288ms | <1500ms |
| CLS | 0.00048755 | <0.02 |
| eager JS gzip | 214,781 bytes | ≤307,200 bytes |
| 外部请求 | 0 | 0 |
| browser errors | 0 | 0 |

数据为本地实验室数据，不声称为现场 CWV。证据：`frontend-c-audit/artifacts/web-vitals.json`。

### 5.6 WebGL、dispose 与截图

| 指标 | 独立结果 | 阈值 |
|---|---:|---:|
| FPS median | 59.880 | ≥55 |
| draw calls peak | 11 | ≤60 |
| triangles peak | 614 | ≤30000 |
| console errors | 0 | 0 |
| idle RAF starts | 0（另有实际 RAF 探针佐证） | 0 |
| rendered frames | 181 / 约 3014ms | 真实采样 |
| dispose | floorGridGeometry / geometry / material / controls / renderer 各 1 | 各 1 |
| owned textures | 0 | 0 |

六视角截图独立采集，front/iso 相机变换不同，材质色随主题变化，mobile 视口 390px，无横向溢出，console error 0。

18 张状态截图 + 6 张视角截图 + 6 张彩排截图均已生成并人工查看；文件齐全、非空、尺寸正确。**但首页 Healed 截图的语义正确性因 A01 不通过，manifest 的结构 PASS 不能覆盖该问题。**

### 5.7 Evidence schema

- 本地结构 validator：`VALID ✓`，退出码 0；
- 使用真实 `web3d-evidence.schema.json` + AJV draft-07 全字段校验：通过；
- `scene.files` 与 `screenshots` 共 35 个引用全部存在；
- 18 张状态截图 manifest 与必需主题 / 状态 / 视口组合完整；
- runtime、dispose、CWV、R04、rehearsal 与独立证据交叉一致；
- validator 仍只作结构检查，未替代人工语义核对。

证据：`frontend-c-audit/artifacts/evidence-consistency.json`。

## 6. 冻结、依赖与后端边界

| 检查 | 结果 |
|---|---|
| 核心 13 项冻结 SHA | 13/13 一致 |
| 核心单测 | 42/42 |
| `docs/01_ARCH_CONTRACT.md` / `vitest.config.ts` / `tsconfig.json` | 授权基线 SHA 一致 |
| 根 package / lock | 与后端 D1 审核基线一致 |
| package 白名单 | dependencies / devDependencies 精确匹配 |
| 严格类型 | strict / noImplicitAny / noUnusedLocals / noUnusedParameters 开启 |
| 新增 any / ts-ignore / ts-expect-error | 0 |
| 两弹簧 | 仅 420/32 与 380/30/mass:0.9 |
| `git diff --check` | 通过 |
| backend 产品源码 | 最新 mtime 10:23，早于棒 C 最终证据；前端源码无 backend 引用 |
| backend 审核完整性 | 本次审核前后 29 文件哈希零变化 |

说明：`backend/package-lock.json` 的 11:18 mtime 来自并行后端审核的 `npm install`，不是棒 C 前端修改；本次审核未触碰 backend。

证据：`frontend-c-audit/artifacts/static-audit.json`、`backend-audit-integrity.json`、`logs/25-final-*`。

## 7. 环境待办

以下保持如实 PENDING，不以 mock 或降级测试冒充：

1. **Firefox 真实 WebGL：PENDING**。独立 Firefox 135 探针确认 `webgl2=null`，首页 2D 降级正常；未获得 Firefox 3D 指标。
2. **BL-01 HF 主站：UNVERIFIED/PENDING**。离线彩排与安全阻断通过，但在线主站未实拉。
3. **BL-02 原生目录 picker：PENDING**。未在目标原生环境验证。
4. **真实 GPU 校准：PENDING**。环境无 `nvidia-smi`；MOCK 配对与失效流程不代表真机误差。
5. `three-vendor` 558.08KB 懒加载 chunk warning 继续披露。

## 8. 门禁总表

| 门 | 结果 | 说明 |
|---|---|---|
| 自动门 | **PASS** | typecheck、107 单测、build、86 E2E、R04 6/6、双变异恢复 |
| 安全门 | **PASS** | 离线 6/6、外部请求负向阻断、默认旅程 0 外联；BL-01 仍 PENDING |
| 性能门 | **PASS** | CWV、eager gzip、WebGL、dispose、idle RAF 全部达标 |
| 证据门 | **RETURN** | schema / 文件完整性通过，但 A01 使首页状态截图语义不合格 |
| 环境门 | **PENDING** | Firefox WebGL、BL-01、BL-02、真实 GPU 校准按合同保留 |
| 联合封版 | **不允许** | 等待 A01 修复重采，并关闭或明确接受 A02/A03 |

## 9. 审核脚本自身失败说明

独立审核脚本首轮曾出现失败，均为审核工具假设或语法问题，不是产品失败，原始日志均保留：

- `14-independent-browser-probes-*harness-fail.log`：错误假设桌面首页无 canvas、高级控件默认展开、负向 fetch 不产生预期 console error；
- `19-r04-mutation-driver-initial-harness-fail.log`：计时 API 名称错误；
- `23-evidence-consistency-initial-harness-fail.log`：错误要求两次独立 LCP/CLS 精确相等，且探针数量写死为 10；
- `24-static-audit-initial-harness-fail.log`：`Array.map` 内缺少 `async`。

修正后最终脚本均退出码 0；这些日志不计入产品 finding。

## 10. 最终放行意见

**RETURN。**

允许执行者仅针对 V2-C-A01/A02/A03 做定向返修：

- 修复或消除首页数字 / 徽章过渡矛盾；
- 重采并人工核对首页 32K、Healed 等状态截图；
- 强化 Workbench 隔离 E2E；
- 将 axe 退出条件收紧到 0 violation；
- 重跑受影响自动门与证据门。

返修完成前**不得进入联合封版**。BL-01、BL-02、Firefox 真实 WebGL 与真实 GPU 校准继续保留为环境待办，不得通过 mock 或文案改写关闭。

---

## 11. C-R1 复验（2026-11-27）

> 本节为当前最终裁决；第 1–10 节保留原棒 C **RETURN** 历史，不回写为当初已通过。
> 复审对象：v2 棒 C-R1（`FIXED-PENDING-REVIEW`）
> 最终裁决：**PASS**
> Finding：**V2-C-A01 / A02 / A03 全部 CLOSED；0 项 OPEN**
> 是否允许进入联合封版：**允许进入联合封版流程**；本审核不执行封版动作，环境待办继续保留。

### 11.1 定向 Finding 复验

| Finding | 复验结果 | 状态 | 独立证据 |
|---|---|---|---|
| **V2-C-A01 MEDIUM** | `HomePage.tsx:260` 已直接渲染 `formatGib(total)`，不再使用 `AnimatedNumber`；32K-before、32K-after、8K-after、8K-before 各采样 30 帧，共 120 帧全部为对应核心值，矛盾帧 0；18 张状态截图、6 张视角截图、7 张彩排截图独立重采并人工查看，亮/暗 Healed 均稳定为 **11.66 / 16.00 GB + 安全运行** | **CLOSED** | `frontend-c-r1-audit/artifacts/a01-a02-probes.json`、`screenshots/manifest.json`、`evidence-consistency.json` |
| **V2-C-A02 LOW** | 新测试先在无 scenario 沙盘设置 seqLen=3072，再 SPA 回首页切换 32K/before-after，最后进入无 scenario `/#/sandbox`；独立探针确认 slider=3072、VRAM=13.89 GB、路由无 query，状态未被首页操作重置 | **CLOSED** | `tests/e2e/showcase.spec.ts:49-74`、`frontend-c-r1-audit/artifacts/a01-a02-probes.json` |
| **V2-C-A03 LOW** | `audit-accessibility.mjs:73` 已改为 `violationCount > 0 || criticalOrSeriousCount > 0`；真实 20 组扫描 0 violation；另在实际脚本执行中注入 20 个 moderate 结果，退出码 1、critical/serious=0，证明 moderate/minor 不再误报通过 | **CLOSED** | `frontend-c-r1-audit/artifacts/a03-injected-moderate-summary.json`、`a11y.json` |

A01 截图脚本与彩排脚本现通过 `scripts/load-core.mjs` 使用 Vite SSR 加载真实核心，计算 `formatGib` 精确终值，并在截图前执行 `toHaveText(expected)`；未复制公式或写死示例 GB。

### 11.2 独立自动门

| 门 | 独立结果 | 证据 |
|---|---|---|
| `npm run typecheck` | 退出码 0 | `frontend-c-r1-audit/logs/01-typecheck.log` |
| `npm test` | 9 files / **107/107**；核心 **42/42** | `frontend-c-r1-audit/logs/02-unit.log` |
| `npm run build` | 退出码 0；2699 modules；558.08KB `three-vendor` 懒加载 warning 保留 | `frontend-c-r1-audit/logs/03-build.log` |
| `npm run test:e2e` | Chromium **44/44** + Firefox **44/44** = **88/88**，4.1m | `frontend-c-r1-audit/logs/04-e2e.log` |
| R04 `--repeat-each=3` | **6/6**；最大 left 7.333px、width 11.033px，均 ≤12px | `frontend-c-r1-audit/logs/15-r04-repeat3.log` |
| x velocity 变异 | 退出码 1，`predicted left continuity` 失败 | `frontend-c-r1-audit/logs/16-r04-mutation-x.log` |
| scaleX velocity 变异 | 退出码 1，`predicted width continuity` 失败 | `frontend-c-r1-audit/logs/17-r04-mutation-scale.log` |
| 恢复后双浏览器 | **2/2**；`MemoryBar.tsx` SHA 恢复一致 | `frontend-c-r1-audit/logs/18-r04-restored.log`、`artifacts/r04-mutation-summary.json` |

R04 变异仍在 `/tmp` 隔离副本执行，目标工作区产品源码未修改。

### 11.3 专项门

| 门 | 独立结果 |
|---|---|
| axe WCAG A/AA | 20 组，`violationCount=0` |
| 触控目标 | 10 组，`failureCount=0` |
| 离线彩排 | 6/6；非 localhost 请求 0；browser errors 0；额外负向请求注入被阻断 |
| INP | 32ms <200ms |
| LCP | 308ms <1500ms |
| CLS | 0.00047666 <0.02 |
| eager JS gzip | 214,826 bytes ≤307,200 |
| WebGL FPS median | 59.880 ≥55 |
| draw calls / triangles peak | 11 / 614，均低于 60 / 30000 |
| console errors / idle RAF | 0 / 0；另有实际 RAF 停止探针佐证 |
| dispose | floorGridGeometry / geometry / material / controls / renderer 各 1；owned textures 0 |
| 路由循环 | 5 次首页/沙盘往返 11 次 dispose，canvas 与全局 hook 清空 |
| 截图 | 18 状态 + 6 视角 + 7 彩排，文件齐全、非空、尺寸正确、人工语义核对通过 |
| evidence schema | draft-07 AJV 全字段通过；34 个 scene/screenshot 引用全部存在；结构 validator `VALID ✓` |

证据：`frontend-c-r1-audit/artifacts/evidence-consistency.json`、`independent-browser-probes.json`、`web-vitals.json`、`webgl-metrics/metrics.json`、`dispose-probe.json`。

### 11.4 冻结、依赖与 backend 边界

| 检查 | 结果 |
|---|---|
| 核心 13 项冻结 SHA | 13/13 一致 |
| 核心单测 | 42/42 |
| 根 package / lock | 与既有授权基线一致 |
| package 白名单 | dependencies / devDependencies 精确匹配 |
| 严格类型 | strict / noImplicitAny / noUnusedLocals / noUnusedParameters 开启 |
| 新增 any / ts-ignore / ts-expect-error | 0 |
| 两弹簧 | 仅 420/32 与 380/30/mass:0.9 |
| C-R1 源清单 | 7 个关键文件 SHA 全部匹配 |
| `git diff --check` | 通过 |
| C-R1 backend 范围 | **零 diff**：C-R1 变更清单不含 backend，前端源码无 backend 引用 |

并行 backend D2 在本审核期间新增 `backend/src/domain/repair.ts`、`backend/src/http/sse.ts`、`backend/src/orchestration/coordinator.ts`，并修改 `backend/src/app.ts`、`backend/src/responseSchemas.ts`。这些是后端并行工作，不归因于 C-R1，也未由本审核修改；因此不以“当前 backend 树与旧审核相同”冒充 C-R1 历史零 diff。C-R1 的零 diff 结论以其变更清单、源码引用和冻结区哈希为边界。

证据：`frontend-c-r1-audit/artifacts/static-audit.json`、`backend-integrity.json`、`backend-audit-integrity.json`、`logs/21-final-*`。

### 11.5 环境待办

以下继续如实 PENDING，不以 mock、2D 降级或实验室数据冒充：

1. **Firefox 真实 WebGL：PENDING**。Firefox 135 独立探针仍为 `webgl2=null`，只验证 2D 降级。
2. **BL-01 HF 主站：UNVERIFIED/PENDING**。
3. **BL-02 原生目录 picker：PENDING**。
4. **真实 GPU 校准：PENDING**。MOCK 配对与失效流程不代表真机误差。
5. `three-vendor` 558.08KB 懒加载 chunk warning 继续披露。

### 11.6 C-R1 门禁总表

| 门 | 结果 | 说明 |
|---|---|---|
| 自动门 | **PASS** | typecheck、107 单测、build、88 E2E、R04 6/6、双变异恢复 |
| 安全门 | **PASS** | 离线 6/6、外部请求负向阻断、默认旅程 0 外联；BL-01 仍 PENDING |
| 性能门 | **PASS** | CWV、eager gzip、WebGL、dispose、idle RAF 全部达标 |
| 证据门 | **PASS** | A01 同帧、A02 隔离、A03 退出门、18+6+7 截图、schema 全部通过 |
| 冻结门 | **PASS** | 核心 13 项、package、严格类型、两弹簧、C-R1 backend 范围 |
| 环境门 | **PENDING** | Firefox WebGL、BL-01、BL-02、真实 GPU 校准按合同保留 |
| 联合封版 | **允许进入流程** | 前端 C-R1 审核门已通过；本审核不执行封版，环境待办继续保留 |

### 11.7 审核脚本说明

A03 首次真实故障夹具使用跳级标题，但该规则不在脚本所选 WCAG 标签集，未产生违规；随后改用 ESM loader 向实际 `audit-accessibility.mjs` 注入 moderate 结果，真实浏览器导航仍真实执行，最终证明退出码 1。首次 loader 导出错误与无违规夹具日志均保留，属于审核工具调试，不是产品 finding。

### 11.8 最终放行意见

**PASS。** V2-C-A01、V2-C-A02、V2-C-A03 全部关闭，C-R1 前端范围允许进入联合封版流程。联合封版动作仍需总控按流程执行；Firefox 真实 WebGL、BL-01、BL-02 与真实 GPU 校准继续作为环境待办保留，不得因本轮 PASS 改写为已验证。
