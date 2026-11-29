# 总控第二棒复核与返修裁决

> 日期：2026-11-25 · 角色：总控架构师 · 对象：`docs/05_DS_CLOSURE_REPORT.md`
> 首次裁决：**RETURN / BLOCKED — 第二棒不通过，禁止进入第三棒独立 QA。**
> 返修复验（同日）：**RETURN / BLOCKED — 8 项关闭，B2-R04 证据门仍开放。**
> v2 棒 A-R1 复验（2026-11-26）：**RETURN / BLOCKED — V2-A-R01 CLOSED；V2-A-R02、V2-A-R03 OPEN。禁止进入棒 B。**
> v2 棒 A-R2 复验（2026-11-26）：**PASS — 棒 A 全部 CLOSED；棒 B 已授权，尚未开始。**
> v2 棒 B 复验（2026-11-26）：**RETURN / BLOCKED — 性能主体通过，7 项阻断未关闭。禁止进入棒 C。**
> v2 棒 B-R1 复验（2026-11-26）：**RETURN / BLOCKED — 4 项关闭，3 项验收阻断未关闭。禁止进入棒 C。**
> v2 棒 B-R2 复验（2026-11-27）：**PASS — 棒 B 全部 CLOSED；棒 C 已授权，尚未开始。**
> v2 棒 C-R1 复验（2026-11-27）：**PASS — 棒 C 全部 CLOSED；允许联合封版流程，等待 backend-D2。**
> backend-D2-R2 复验（2026-11-27）：**PASS — 后端全部 CLOSED；允许前后端联合验收/封版，环境待办保持 PENDING。**
> 前后端联合封版（2026-11-27）：**PASS — 产品 OPEN finding=0；release report 完成，提交/推送/部署等待用户明确授权。**

## 1. 总控独立复跑

| 门 | 结果 |
|---|---|
| `npm run typecheck` | 退出码 0 |
| `npm test` | 6 files / 74 tests，核心 42/42 |
| `npm run build` | 退出码 0，2687 modules |
| `npm run test:e2e` | Chromium 15/15 + Firefox 15/15 = 30/30 |
| 核心冻结 | `src/core/**`、`docs/01_ARCH_CONTRACT.md`、`vitest.config.ts` 零 diff |
| 严格类型 | `tsconfig.json` SHA-256 与授权基线一致 |
| commit/push/deploy | 未发生；HEAD 仍为 `dc1199a` |

自动门全绿只证明当前测试通过，**不能证明第二棒范围已正确闭环**。独立源码审查发现 5 个报告未披露的阻断项。

## 2. 阻断项

| ID | 问题与证据 | 必须修复 |
|---|---|---|
| **B2-R01** | 自有 YAML 丢失 false 语义。导出器在 false 时省略 `flash_attn` / `enable_liger_kernel`（`src/core/codegen/index.ts:96-102`），导入器只在字段存在时赋值（`src/lib/ownedYaml.ts:199-207`），因此从 true/true 导入 false/false 会保留 true/true。现有 round-trip 测试从 false/false 起步，未暴露缺陷（`tests/unit/ownedYaml.test.ts:27-61`）。 | 对带所有权头标记的生成 YAML，缺失的这两个生成布尔键必须恢复为 false；增加“相反当前值”和全部 fine-tuning mode 的 round-trip 测试。不得修改冻结核心导出器。 |
| **B2-R02** | 遥测确认可静默复活。GPU/model/custom-model/patch/restore 不清 `telemetryBinding`（`src/lib/workbench.tsx:93-109,136-146`）；A→B→A 后旧指纹重新相等（`src/lib/telemetry.ts:265-267`）。另有未经授权的 0.05 GiB 容量容差（`src/lib/telemetry.ts:229-233`）。 | 所有 GPU/model/config 变更（含 heal 逐步/完成/restore）必须立即清绑定；A→B→A 必须重新人工确认。容量只允许数值 epsilon（≤1e-9），不得保留 0.05 物理容差。 |
| **B2-R03** | HF 输入可外发私密文本。UI 只 trim（`src/pages/SandboxPage.tsx:286-294`），核心直接插入 URL（`src/core/hf-parser/index.ts:226`）；本地路径、完整 URL、query 或任意粘贴文本可能被发往 HF/mirror。 | 调用核心前严格校验公开 `owner/repository` ID：恰好一段 slash、只允许 HF 合法名字符、拒绝 URL/路径/query/空白/额外 slash；非法输入不得发起 fetch。补单测与 E2E。 |
| **B2-R04** | P4 中断与 transform-only 证据不足。`AnimatedNumber` 显式传 velocity，但 `MemoryBar` 只依赖 layout FLIP（`src/components/MemoryBar.tsx:38,69-117`），未证明速度继承；打断 E2E 只检查最终 config/state（`tests/e2e/app.spec.ts:130-151`）；`data-transform-only` 是自断言，不是帧证据。 | 使用显式可重定向 scaleX/x motion values + `getVelocity()` 交接，或证明等效 FLIP 速度保持；补帧采样测试，证明中断时视觉位置连续、没有 width/height/left/top 动画。 |
| **B2-R05** | 圆角红线被突破。`--radius-xl: 20px`（`src/styles/tokens.css:49`）用于导入弹窗和 HF 弹窗（`src/components/ImportModal.module.css:16`、`src/pages/SandboxPage.module.css:901`），超过 v1.1.1 的 16px 上限。 | 弹窗圆角 ≤16px，产品卡保持 ≤14px；补 computed-style 回归，禁止只改 token 而漏掉使用点。 |

## 3. 同轮警告（建议本轮一并修复）

| ID | 问题 | 处置 |
|---|---|---|
| **B2-W01** | HF 请求无代次/卸载保护（`src/pages/SandboxPage.tsx:286-300`），迟到响应可覆盖全局模型。 | 增加 request generation + mounted/ignore-stale 机制；补延迟响应导航测试。 |
| **B2-W02** | 校准页直接读取任意大小 JSON（`src/pages/BenchmarkPage.tsx:83-90`）；带宽只检查类型，接受负数/非有限值（`src/lib/telemetry.ts:128-131`）。 | 直接导入同样限制 2 MiB；带宽必须 finite 且 ≥0；补边界测试。 |
| **B2-W03** | HF 证据把 Node 版本写死为 `v18.19.1`（`tests/hf-live-evidence.ts:119-121`），报告环境可能失真。 | 改为 `process.version` / `process.platform` 等动态采集并重新生成证据。 |
| **B2-W04** | `.gitignore` 未忽略 `test-results/`、`playwright-report/`。 | 本轮补上，避免提交测试产物；不影响当前未提交工作树。 |

## 4. 环境阻塞复核

- **BL-01 HF 主站**：总控独立 curl 20 秒超时，HTTP 000；mirror HTTP 200。环境阻塞属实，但只能记录为 UNVERIFIED，不能冒充主站成功。
- **BL-02 原生目录 picker**：当前无 `DISPLAY`、无 `xvfb-run`，headless 不能提供真实人工选择证据。扫描器单测与双浏览器多文件降级 E2E 有效，但原生 picker 人工证据仍 PENDING。
- 这两项**不是全部阻塞**。即使外部环境恢复，B2-R01–R05 仍需修复。

## 5. 返修与再验收

1. DS 按 `docs/08_EXECUTION_PROMPTS.md` 新增的“第二棒 R：定向返修”执行；
2. 保留原报告历史，在 `docs/05_DS_CLOSURE_REPORT.md` 追加返修章节；
3. 总控复核 diff 与新增回归后，原独立审查者复验；
4. 只有 B2-R01–R05 全部关闭、自动门全绿、核心冻结不变，才重新裁决是否进入第三棒；
5. BL-01/BL-02 届时仍按环境限制单独裁决，不得被代码返修“洗白”。

*本裁决冻结。DS 不得通过修改测试预期、删除断言、降低严格类型或改动核心来关闭 finding。*

## 6. 返修复验裁决（2026-11-25）

**最终状态：RETURN / BLOCKED — 8 项 CLOSED，B2-R04 OPEN。禁止进入第三棒。**

总控独立复跑结果：

| 门 | 结果 |
|---|---|
| `npm run typecheck` | 退出码 0 |
| `npm test` | 7 files / 83 tests，核心 42/42 |
| `npm run build` | 退出码 0，2688 modules |
| `npm run test:e2e` | Chromium 20/20 + Firefox 20/20 = 40/40 |
| 冻结核验 | 13 项 SHA-256 与基线一致；核心/01 契约/Vitest 零 diff |

两名独立只读审查者结论一致：

| Finding | 裁决 | 当前证据 |
|---|---|---|
| B2-R01 | CLOSED | `src/lib/ownedYaml.ts:199-206`；`tests/unit/ownedYaml.test.ts:65-101` |
| B2-R02 | CLOSED | `src/lib/workbench.tsx:97-163`；`src/lib/telemetry.ts:237-241`；`tests/unit/telemetry.test.ts:126-257` |
| B2-R03 | CLOSED | `src/lib/huggingFaceRepo.ts:1-20`；`src/pages/SandboxPage.tsx:307-336`；`tests/e2e/app.spec.ts:276-317` |
| **B2-R04** | **OPEN** | 实现已有 `getVelocity()` 交接，但 `tests/e2e/app.spec.ts:390-477` 的证据不足，见下 |
| B2-R05 | CLOSED | `src/styles/tokens.css:45-50`；`tests/e2e/app.spec.ts:362-388` |
| B2-W01–W04 | CLOSED | HF 代次保护、2 MiB/带宽边界、动态环境、gitignore 均有对应实现与回归 |

### 6.1 R04 未关闭的精确原因

1. 当前断言只要求单帧左位移小于轨道宽度的 25%（`tests/e2e/app.spec.ts:469-470`）。以现有约 982px 轨道计算，约 245px 的单帧瞬移仍可通过，不能证明“无跳变”。
2. 测试从第 3 帧才检查宽度（`:472`），没有约束中断事件附近首帧的视觉宽度与左位置。
3. 新帧用例执行 stop/restore；真正“播放中改参数”的 `tests/e2e/app.spec.ts:130-151` 仍只检查最终 config/state，没有验证该重定向瞬间的速度保持。
4. 因此删除 `velocity` 交接后，现有测试仍可能通过；该回归不能杀死原缺陷。

### 6.2 唯一剩余返修范围

执行 `docs/08_EXECUTION_PROMPTS.md` §7 棒 A：修复 R04 的产品或测试真实根因并补强回归与证据，不改已关闭项，不改核心、契约或硬门。`tolerancePx=12` 与速度变异杀死门保持；复验必须证明新测试能在移除速度交接时失败，并由总控重跑双浏览器。仅增加文字说明或放宽阈值不予关闭。

BL-01（HF 主站 UNVERIFIED）与 BL-02（原生目录 picker PENDING）维持环境限制，既不被本轮代码返修关闭，也不替代 R04 的代码证据裁决。

## 7. v2 棒 A 复验裁决（2026-11-26）

**最终状态：RETURN / BLOCKED — A1、A4、A5 CLOSED；A2、A3、A6 OPEN。禁止进入棒 B。**

总控独立复跑结果：

| 门 | 结果 |
|---|---|
| `npm run typecheck` | 退出码 0 |
| `npm test` | 8 files / 96 tests，核心 42/42 |
| `npm run build` | 退出码 0，2689 modules |
| `npm run test:e2e` | Chromium 22/22 + Firefox 22/22 = 44/44 |
| R04 `--repeat-each=3` | Chromium 3/3 + Firefox 3/3 = 6/6 |
| R04 实测连续性 | 最坏 left 误差 5.350px、width 误差 8.817px，均 ≤12px |
| 冻结核验 | 13 项 SHA-256 与基线一致；核心/01 契约/Vitest 零 diff |
| 变异恢复 | `MemoryBar.tsx` 与 `app.spec.ts` SHA 和 `pre-mutation-sha256.txt` 逐项一致 |

独立只读审查与总控浏览器复现一致确认三个产品阻断。自动门全绿说明现有测试没有覆盖这些路径，不能据此放行。

### 7.1 Finding 清单

| ID | 对应 claim | 裁决 | 复现与根因 | 必须修复 |
|---|---|---|---|---|
| **V2-A-R01** | A2 动态建议 | **OPEN** | 1280×800、8G 切 `Qwen/Qwen2.5-14B-Instruct`，保持 QLoRA 已开启，打开 FA2/fused CE/expandable，optimizer 仍为 `adamw_32bit`。核心 S4 实际只改 optimizer，页面却显示“优先执行：4-bit 量化，预计省 0.64 GB”。`src/lib/diagnosticAdvice.ts:83-95` 仅因 `actionName.includes('qlora')` 就映射为 4-bit，没有根据 `configPatch` 的实际字段差异生成建议。 | 建议文案必须由当前 config 与首步 `configPatch` 的真实差异决定；已开启的 mode 不得再次推荐。S4 只改 optimizer 时应建议分页优化器，mode 与 optimizer 都改时应完整表达两项。节省值仍只取核心 `savedGib`。新增“QLoRA 已开、仅 optimizer 未生效”的回归。 |
| **V2-A-R02** | A3 tooltip/溢出 | **OPEN** | 8G 场景悬停 logits，tooltip 右缘为 1320.75px，超过 1280px 视口，`document.documentElement.scrollWidth=1321`。`src/components/MemoryBar.tsx:182-190` 的 reduce 累加了悬停项之后的宽度，得到错误的 tooltip 中心。现有 E2E 只悬停 weights 并检查垂直位置。 | 修正为“悬停项之前宽度 + 悬停项宽度的一半”，并将 tooltip 约束在可视区域/轨道内。新增五分段在 1280×800 与 390×844 的边界断言：tooltip 不越界、页面无横向溢出；不得只移动测试视口或删除分段。 |
| **V2-A-R03** | A6 手术目标高亮 | **OPEN** | 32K 场景关闭 expandable 后开始并暂停：第 1 步核心 patch 同时含 FlashAttention 与 expandable，DOM 只有 Flash 开关带 `data-surgical-target`；单步后第 2 步核心 patch 同时含 mode 与 optimizer，DOM 只有 QLoRA 开关带标记。`src/pages/SandboxPage.tsx:510-571` 的 optimizer、expandable、gradAccum 控件没有 targeted/ARIA。组合步骤文案也折叠成单一动作。 | 当前 `SurgicalStep.configPatch` 实际影响的每个控件都必须获得 `data-surgical-target`、600ms 边框、可感知文字与 `aria-describedby`，覆盖 S2 的 Flash+expandable、S4 的 QLoRA+optimizer、S5 的 batch+gradAccum。组合步骤文案不得隐藏次要动作。新增逐字段 E2E，不能只断言 Flash。 |

### 7.2 已关闭项

- **A1 / R04 CLOSED**：`src/components/MemoryBar.tsx:81-180` 正确持有并停止控制器、同步 transform、继承 `x/scaleX` 速度并清理 unmount。`tests/e2e/app.spec.ts:419-635` 使用虚拟时钟驱动真实 rAF，在真实播放中经原生 input patch/cancel；12px 容差、速度前置和五段连续性均保留。两处 velocity 变异日志分别产生约 145.6px/163.54px 的最大误差，能杀死原缺陷。
- **A4 CLOSED**：播放/还原图标与过时注释清理符合合同。
- **A5 CLOSED**：1280×800 指定控件均在首屏，五路由 390px 移动端无横向溢出。
- 冻结区、严格类型、两弹簧、零新增 `any/@ts-ignore/@ts-expect-error` 均符合要求；未发现既有 testid、ARIA、黄金值被弱化。

### 7.3 唯一返修范围与下一棒门

执行 `docs/08_EXECUTION_PROMPTS.md` §8 的棒 A-R1 定向返修，只关闭 V2-A-R01–R03。不得改核心、契约、依赖或已关闭的 R04 行为；MemoryBar 返修后必须重跑 R04 双浏览器三次重复及两处 velocity 变异杀死。

返修后须重新通过 typecheck、全量 unit/build/E2E、冻结哈希和独立复验。BL-01（HF 主站 UNVERIFIED）、BL-02（原生目录 picker PENDING）及真实 GPU 校准继续单列为环境待办，不能冒充代码闭环。

*本裁决冻结。不得通过修改测试预期、删除断言、降低严格类型或改动核心关闭 finding。*

## 8. v2 棒 A-R1 复验裁决（2026-11-26）

**最终状态：RETURN / BLOCKED — V2-A-R01 CLOSED；V2-A-R02、V2-A-R03 OPEN。禁止进入棒 B。**

总控独立复跑结果：

| 门 | 结果 |
|---|---|
| `npm run typecheck` | 退出码 0 |
| `npm test` | 8 files / 98 tests，核心 42/42 |
| `npm run build` | 退出码 0，2689 modules |
| `npm run test:e2e` | Chromium 24/24 + Firefox 24/24 = 48/48 |
| R04 `--repeat-each=3` | Chromium 3/3 + Firefox 3/3 = 6/6 |
| R04 实测连续性 | 六次最坏 left 误差 6.867px、width 误差 10.517px，均 ≤12px |
| 冻结核验 | 13 项 SHA-256 与基线一致；核心/01 契约/Vitest 零 diff |
| 变异恢复 | `MemoryBar.tsx` 与 `app.spec.ts` SHA 和 `a-r1-pre-mutation-sha256.txt` 逐项一致 |

全量门通过只证明已覆盖路径通过，不能关闭审查发现的边界缺陷。总控浏览器探针与独立只读审查一致。

### 8.1 Finding 清单

| ID | 裁决 | 复现与根因 | 必须修复 |
|---|---|---|---|
| **V2-A-R01** | **CLOSED** | `src/lib/diagnosticAdvice.ts` 已按真实 `configPatch` 字段及当前 config 过滤已生效值；optimizer-only、mode+optimizer、数组差异、安全态和空计划回归均通过。 | 本项不得继续改动；保留现有实现与测试。 |
| **V2-A-R02** | **OPEN** | 标准 1280×800/390×844 五段边界已修复，但把实际轨道约束为 100px 后悬停 weights：tooltip 宽 138px、左缘 334px、右缘 472px，轨道为 353–453px，左右各越界 19px。`src/components/MemoryBar.tsx:212-214` 在 tooltip 宽于轨道时仅居中，没有限宽/换行，违反“tooltip 不越轨道”约束。 | tooltip 宽度（含 padding）必须不超过轨道，允许换行后重新测量并钳制；补 100px 窄轨道五分段 E2E，同时断言轨道、视口与页面无横向溢出。 |
| **V2-A-R03** | **OPEN** | 32K 高级设置保持折叠，heal 后立即暂停：`optimizer`、`expandable`、`gradAccum` 控件数量均为 0，只有 Flash 被标记，组合 patch 无法逐控件高亮。此外连续 S6 中，序列长度第一次高亮出现运行动画，等待 600ms 后单步到后续 S6，`getAnimations()` 均为空；同一 DOM 的 class 未变化，CSS 动画不会重播。 | 当前 patch 含高级字段时自动展开并挂载全部受影响控件；每次步骤切换都必须重新触发 600ms 脉冲，包括字段相同的连续 S6。新增“默认折叠起步”和“实际动画重播”回归，不能只查 `animation-duration`。 |

### 8.2 证据与停止点

- 总控自动门：`docs/07_v2_evidence/logs/a-r1-controller-typecheck.log`、`a-r1-controller-unit.log`、`a-r1-controller-build.log`、`a-r1-controller-e2e.log`。
- R04 三次重复：`docs/07_v2_evidence/logs/a-r1-controller-r04-repeat3.log`。
- 两项边界复现：`docs/07_v2_evidence/logs/a-r1-controller-edge-probes.log`。
- BL-01（HF 主站 UNVERIFIED）、BL-02（原生目录 picker PENDING）与真实 GPU 校准继续保持环境待办。

下一棒仅执行 `docs/08_EXECUTION_PROMPTS.md` §9 的 v2 棒 A-R2。R02 会触碰 MemoryBar，因此 R04 双浏览器三次重复及两处 velocity 变异杀死门全部重跑；未关闭前不得开始 Three.js 实现。

*本裁决冻结。不得通过修改测试预期、删除断言、降低严格类型或改动核心关闭 finding。*

## 9. v2 棒 A-R2 复验裁决（2026-11-26）

**最终状态：PASS — 棒 A 全部 CLOSED；棒 B 已授权，尚未开始。**

总控独立复跑结果：

| 门 | 结果 |
|---|---|
| `npm run typecheck` | 退出码 0 |
| `npm test` | 8 files / 98 tests，核心 42/42 |
| `npm run build` | 退出码 0，2689 modules |
| `npm run test:e2e` | Chromium 27/27 + Firefox 27/27 = 54/54 |
| R04 `--repeat-each=3` | Chromium 3/3 + Firefox 3/3 = 6/6 |
| R04 实测连续性 | 六次最坏 left 误差 7.789px、width 误差 11.542px，均 ≤12px |
| x velocity 变异 | 双浏览器均失败；最大 left 误差 135.769/135.800px |
| scaleX velocity 变异 | 双浏览器均失败；最大 width 误差 153.566/155.017px |
| 恢复后 R04 | 双浏览器 2/2；四项恢复 SHA 全部一致 |
| 冻结核验 | 14 项 SHA-256 全部通过；核心/01 契约/Vitest diff 为 0 bytes |

### 9.1 Finding 清单

| ID | 裁决 | 当前证据 |
|---|---|---|
| **V2-A-R01** | **CLOSED** | 上一轮真实补丁字段建议实现与 10 项回归保持不变，本轮未改动。 |
| **V2-A-R02** | **CLOSED** | `src/components/MemoryBar.tsx:202-232,311-314` 按真实轨道设置像素 `max-width`，换行后重测并钳制；`MemoryBar.module.css:112-129` 保留 border-box、换行和裁切层外可见性。`tests/e2e/app.spec.ts:970-1037` 在双浏览器逐项悬停五段：100px 轨道内 tooltip 均为 100px，`scrollWidth=clientWidth=100`，无隐藏内容或页面溢出。 |
| **V2-A-R03** | **CLOSED** | `src/pages/SandboxPage.tsx:300-316` 按当前 patch 与步骤索引自动展开；`:318-332` 取消旧动画、移除 class、reflow、重加 class，真实重播 600ms 脉冲且不重挂载控件。新增 E2E 覆盖默认折叠、跨步骤自动展开、target/ARIA/可见文字，并以 `getAnimations()` 证明连续 S6 的新动画处于 `running`。 |
| **R04 回归** | **CLOSED** | `MemoryBar.tsx:143-145` 的几何未变提前返回避免自动展开重渲染误停弹簧；`:151-166` 速度交接、卸载清理、12px 容差、五段连续性和速度前置均保留。总控独立执行两处变异均按预期失败，恢复后通过。 |
| **回归与纪律** | **CLOSED** | 标准桌面/移动 tooltip、既有逐字段目标、ARIA、testid、黄金值、双主题与 reduced-motion 用例全部保留；14 项冻结 SHA、核心零 diff、两弹簧、零新增 `any/@ts-ignore/@ts-expect-error` 均通过。独立只读审查未发现新阻断或明显 warning。 |

### 9.2 总控证据

- 自动门：`docs/07_v2_evidence/logs/a-r2-controller-typecheck.log`、`a-r2-controller-unit.log`、`a-r2-controller-build.log`、`a-r2-controller-e2e.log`。
- R04 重复与恢复：`docs/07_v2_evidence/logs/a-r2-controller-r04-repeat3.log`、`a-r2-controller-r04-restored-final.log`。
- 总控变异：`docs/07_v2_evidence/logs/a-r2-controller-mutation-x-velocity.log`、`a-r2-controller-mutation-scale-velocity.log`。
- 冻结与恢复：`docs/07_v2_evidence/logs/a-r2-controller-frozen-sha256.log`、`a-r2-controller-frozen-diff-bytes.log`、`a-r2-controller-restoration-sha256-final.log`。

### 9.3 放行边界

- **棒 B 已授权**：仅执行 `docs/08_EXECUTION_PROMPTS.md` §10 的沙盘 `VramChamber3D`，完成后停止并等待独立验收；不得自行进入棒 C。
- 棒 B 只允许新增 `three` 与 `@types/three`，必须保持核心 13 项冻结、严格类型、现有 E2E/ARIA/testid/黄金值和首屏 eager JS gzip ≤300KB。
- BL-01（HF 主站 UNVERIFIED）、BL-02（原生目录 picker PENDING）与真实 GPU 校准继续保持环境待办，不能冒充代码闭环。

*本裁决冻结。后续任何棒次不得引用旧失败日志否定当前 PASS，也不得用本 PASS 跳过棒 B 的独立验收。*

## 10. v2 棒 B 复验裁决（2026-11-26）

**最终状态：RETURN / BLOCKED — Chrome 性能主体通过，7 项阻断未关闭。禁止进入棒 C。**

总控独立复跑结果：

| 门 | 结果 |
|---|---|
| `npm run typecheck` | 退出码 0 |
| `npm test` | 9 files / 107 tests，核心 42/42；chamberMath 9/9 |
| `npm run build` | 退出码 0，2697 modules；`three-vendor` 为独立懒加载 chunk，但有 558KB chunk warning |
| `npm run test:e2e` | **67/68；Firefox 五次路由用例失败** |
| Firefox chamber 专项 | 单独 7/7；失败用例单独 1/1、`--repeat-each=5` 5/5，但全套顺序/时序波动未关闭 |
| R04 `--repeat-each=3` | Chromium 3/3 + Firefox 3/3 = 6/6；最坏 left/width 误差 7.333/11.033px |
| Chrome 真实指标 | 59.880 FPS、11 draw calls、614 triangles、consoleErrors 0、181 帧/3007.5ms |
| 静止/离屏 RAF | 静止 0；离屏 0；恢复后 46 帧/1s |
| 首屏 eager JS | 212,541 gzip bytes ≤307,200；初始无 Three/VramChamber 懒加载请求 |
| 冻结与依赖 | 核心 13 项 SHA 一致、核心 diff 0 bytes；package 依赖/devDependencies 与白名单精确一致 |

### 10.1 Finding 清单

| ID | 裁决 | 总控复现与根因 | 必须修复 |
|---|---|---|---|
| **V2-B-R01 主题语义色** | **OPEN** | `chamberEngine.ts:425-468` 用 `getPropertyValue('var(--viz-weights)')` 查询自定义属性，随后又把 `var(--viz-weights)` 赋给 Canvas `fillStyle`。浏览器实测 `getPropertyValue('var(--viz-weights)')=''`，无效赋值保留黑色像素 `[0,0,0,255]`；五层截图呈黑色。现有主题测试只查容器底色。 | 按真实自定义属性名读取 `--viz-*/--danger/--success/...`，使五层材质在 Light/Dark 下匹配 token；补材质颜色或像素级回归，不能只查容器背景。 |
| **V2-B-R02 压缩边界连续性** | **OPEN** | `chamberMath.ts:135-185` 在线性栈 `stackHeight` 多计尾部 gap。总控实测 1.5× 容量处 `geometryHeight=6.4`、`stackTop=6.32`；增加 1e-6 GiB 后突降至 `geometryHeight≈6.0`、`stackTop≈6.0`。现有测试只测边界一侧，标题“without discontinuity”不成立。 | 线性区按真实比例分配扣除层间 gap 后的内容高度，使边界两侧连续；补边界 −ε/边界/边界 +ε 与末层顶面断言。 |
| **V2-B-R03 触控尺寸** | **OPEN** | `VramChamber3D.module.css:27-44,94-97` 层级按钮实测 104×43px；`SandboxPage.module.css:543-550` 工具栏按钮实测高度 26px。违反契约 `交互元素 ≥44×44px`。 | 工具栏与五个层级按钮均达到 44×44px，并保持标签碰撞避让、1280×800 首屏和移动端可用；补真实 boundingBox 回归。 |
| **V2-B-R04 完整资源释放** | **OPEN** | `chamberEngine.ts:194-204` 创建 `GridHelper` 时只登记 material，未登记 geometry；`:1043-1048` 也不释放 `floorGrid.geometry`。`renderer.dispose()` 不会代替 geometry.dispose。现有 E2E 只查 DOM/hook/console，未证明资源释放。 | 登记并释放 GridHelper geometry，确保 geometry/material/texture/controls/renderer 全部释放；补真实资源计数或 dispose 调用证据，不能只查 Canvas/hook。 |
| **V2-B-R05 证据脚本缺失** | **OPEN** | Closure Report 引用 `collect-webgl-metrics.mjs` 与 `capture-viewpoints.mjs`，但仓库根目录和 `scripts/` 均不存在这两个文件，原始 metrics/截图无法按报告命令复现。 | 提交实际使用的采集/截图脚本与运行说明，重新生成原始证据；报告只能引用真实存在且可复现的路径。 |
| **V2-B-R06 metrics 离屏边界** | **OPEN** | `collectMetrics()` 在离屏时启动采样，但 `tick` 直接返回，Promise 永不结束；总控实测调用 1.5 秒后仍 `timedOut=true`。采样 FPS 也未剔除离屏大间隔。 | 离屏/卸载时明确拒绝或暂停恢复采样，过滤暂停间隔；任何路径都不得悬挂 Promise，并补超时、离屏、卸载回归。 |
| **V2-B-R07 全套 E2E 稳定性** | **OPEN** | 总控全套 68 项中 Firefox 五次路由用例在 10 秒内未进入 2D `aria-pressed=true`；该用例单独及连续 5 次通过，Firefox chamber 专项 7/7 也通过，说明失败具有顺序/时序波动。硬门仍为失败，不能以单次重跑洗白。 | 定位并修复懒加载/WebGL 预检/回退状态的顺序或时序根因；不得只延长 timeout。重新跑全套 68/68，并保留失败用例重复与专项证据。 |

### 10.2 已确认通过项

- **性能主体 CLOSED**：Chrome 真实 renderer 指标、至少 60 帧/3 秒、静止 RAF 0、离屏 RAF 0 与恢复 46 帧均通过；`idleRafStarts=0` 本身不作为唯一证明。
- **懒加载/预算 CLOSED**：首屏 eager gzip 212,541 bytes，初始无 Three/VramChamber 请求，点击后加载独立 `VramChamber3D` 与 `three-vendor` chunk。
- **功能 CLOSED**：五层键盘公式联动、真实 front/iso/mobile 相机、双主题容器、WebGL 禁用/contextlost 降级、MemoryBar 兜底和 Firefox 诚实降级均通过。
- **数据/纪律 CLOSED**：chamberMath 使用核心字段，核心 13 项冻结、严格类型、依赖白名单、零新增 `any/@ts-ignore/@ts-expect-error` 均通过。
- **R04 CLOSED**：本轮重复 6/6，最坏误差仍 ≤12px。

### 10.3 证据与环境待办

- 自动门：`docs/07_v2_evidence/logs/b-controller-typecheck.log`、`b-controller-unit.log`、`b-controller-build.log`、`b-controller-e2e.log`。
- 性能与浏览器：`b-controller-browser-probes.log`、`b-controller-offscreen-raf.log`、`b-controller-theme-probe.png`。
- 边界/脚本/离屏 metrics：`b-controller-math-boundary.log`、`b-controller-script-presence.log`、`b-controller-offscreen-metrics.log`。
- Firefox 稳定性：`b-controller-firefox-cycle-repro.log`、`b-controller-firefox-cycle-repeat5.log`、`b-controller-firefox-chamber-suite.log`。
- 冻结：`b-controller-core13-sha256.txt`、`b-controller-frozen-diff-bytes.log`、`b-controller-package-whitelist.log`。
- `three-vendor` 558KB warning 必须披露为独立懒加载 chunk 警告，不得通过隐藏 warning 冒充无警告。
- Firefox 真实 WebGL、BL-01、BL-02 与真实 GPU 校准继续保持环境待办；Firefox 降级通过不等于 Firefox 3D 指标通过。

下一棒仅执行 `docs/08_EXECUTION_PROMPTS.md` §11 的 v2 棒 B-R1。7 项阻断全部关闭且全量门通过后，才重新裁决是否授权棒 C。

*本裁决冻结。不得通过修改测试预期、删除断言、降低严格类型、隐藏 warning 或改动核心关闭 finding。*

## 11. v2 棒 B-R1 复验裁决（2026-11-26）

**最终状态：RETURN / BLOCKED — V2-B-R01/R02/R05/R06/R07 CLOSED；3 项验收阻断未关闭。禁止进入棒 C。**

总控独立复跑结果：

| 门 | 结果 |
|---|---|
| `npm run typecheck` | 退出码 0 |
| `npm test` | 9 files / 107 tests，核心 42/42；chamberMath 9/9 |
| `npm run build` | 退出码 0，2697 modules；558KB 独立懒加载 chunk warning 已披露 |
| `npm run test:e2e` | **73/74；Firefox 连续 S6 脉冲用例失败** |
| Firefox S6 脉冲专项 | `--repeat-each=5` 5/5，但全套负载下仍不稳定 |
| R04 `--repeat-each=3` | Chromium 3/3 + Firefox 3/3 = 6/6；最坏 left/width 误差 6.400/9.967px |
| Chrome 真实指标 | 59.880 FPS、11 draw calls、614 triangles、consoleErrors 0、181 帧/3010.1ms |
| 可复现脚本 | 总控重新运行 metrics 与六视角截图脚本，均退出 0；材质色与 front/iso 相机变换真实不同 |
| 冻结与预算 | 核心 13 项 SHA 一致、核心 diff 0 bytes；依赖白名单通过；eager gzip 212,660 bytes |

### 11.1 剩余阻断

| ID | 裁决 | 总控复现与根因 | 必须修复 |
|---|---|---|---|
| **V2-B-R08 3D 首屏主 CTA** | **OPEN** | 44px 工具栏修复后，1280×800 的 3D 模式一键瘦身按钮顶部为 972.7px、底部 1014.7px，完全跌出视口；页面 scrollHeight=1062。既有首屏回归只测默认 2D。 | 在保持 44×44 触控目标和 3D 可用性的前提下，让 3D 模式读数、核心控件与主 CTA 回到 1280×800 首屏；补真实 3D 模式首屏 E2E，不能只测 2D。 |
| **V2-B-R04 回归证据** | **OPEN** | 释放代码已登记并调用 geometry.dispose，但 disposal 事件只根据自记 Set 生成。总控临时删除 `geometry.dispose()`、保留记账后，dispose E2E 仍通过，无法杀死“只记账不释放”。 | 让回归直接探测真实 `dispose` 调用或资源状态，覆盖 floorGrid 及各类资源；提交“删除释放调用即失败”的变异证据和可复现探针。 |
| **V2-B-R10 全套 E2E 稳定性** | **OPEN** | 总控全套 74 项中 Firefox S6 脉冲因 `animation.currentTime < 100` 失败；专项连续 5 次通过，实测重播 currentTime 49.56–83.32ms。失败是负载下脆弱时序断言，硬门仍为 73/74。 | 用动画 startTime/步骤时间戳或等价证据证明“步骤切换后新动画启动”，保留 600ms running 断言；不得仅延长 timeout 或放宽到 600ms。重新跑全套全绿并保留重复证据。 |

### 11.2 已关闭项

- **V2-B-R01 CLOSED**：真实 token 名解析与 sRGB 材质写入生效；Light/Dark 五层材质分别匹配 `#64748b/#60a5fa/#2dd4bf/#f59e0b/#5f6a7d` 与 `#94a3b8/#93c5fd/#5eead4/#fcd34d/#8b93a0`。
- **V2-B-R02 CLOSED**：总控实测边界 −1e-6/0/+1e-6 GiB 的 geometryHeight 与末层顶面分别为 5.9999995/6.0/6.0000000958，连续性成立。
- **V2-B-R03 尺寸 CLOSED，首屏回归见 R08**：工具栏与五层按钮实测均 ≥44×44px。
- **V2-B-R05 CLOSED**：两个采集脚本真实存在并由总控重跑成功；metrics、六张截图、材质色和相机变换可复现。
- **V2-B-R06 CLOSED**：离屏即时 reject、80ms 超时、超时后重试、contextlost 中止、console.error 恢复和卸载清理均有控制器探针；静止/离屏 RAF 0、恢复后重新渲染。
- **V2-B-R07 CLOSED**：同步 WebGL2 能力缓存使 Firefox 无驱动时稳定 2D；Firefox chamber 专项与全套 chamber 用例均通过。
- **R04 速度交接 CLOSED**：本轮重复 6/6，12px 容差与五段连续性保持。

### 11.3 证据与环境待办

- 自动门：`docs/07_v2_evidence/logs/b-r1-controller-typecheck.log`、`b-r1-controller-unit.log`、`b-r1-controller-build.log`、`b-r1-controller-e2e.log`。
- 性能/脚本：`b-r1-controller-metrics-script.log`、`b-r1-controller-capture-script.log`、`b-r1-controller-math-boundary.log`、`b-r1-controller-metrics-cleanup.log`。
- 首屏：`b-r1-controller-cockpit-probe.log`、`b-r1-controller-cockpit-3d.png`。
- dispose 变异：`b-r1-controller-dispose-mutation.log`（漏释放仍通过）、`b-r1-controller-dispose-restored.log`；引擎恢复 SHA 与交付一致。
- Firefox 脉冲：`b-r1-controller-firefox-pulse-repeat5.log`。
- 冻结：`b-r1-controller-frozen-sha256.log`、`b-r1-controller-frozen-diff-bytes.log`、`b-r1-controller-package-whitelist.log`。
- Firefox 真实 WebGL、BL-01、BL-02 与真实 GPU 校准继续保持环境待办；Firefox 降级通过不等于 Firefox 3D 指标通过。

下一棒仅执行 `docs/08_EXECUTION_PROMPTS.md` §12 的 v2 棒 B-R2。3 项阻断全部关闭且全量门通过后，才重新裁决是否授权棒 C。

*本裁决冻结。不得通过修改测试预期、删除断言、降低严格类型、隐藏 warning 或改动核心关闭 finding。*

## 12. v2 棒 B-R2 复验裁决（2026-11-27）

**最终状态：PASS — V2-B-R08/R09/R10 全部 CLOSED；棒 B 全部关闭，棒 C 已授权。**

总控独立复跑结果：

| 门 | 结果 |
|---|---|
| `npm run typecheck` | 退出码 0 |
| `npm test` | 9 files / 107 tests，核心 42/42 |
| `npm run build` | 退出码 0，2697 modules；558KB 独立懒加载 chunk warning 已披露 |
| `npm run test:e2e` | Chromium 38/38 + Firefox 38/38 = 76/76 |
| R04 `--repeat-each=3` | Chromium 3/3 + Firefox 3/3 = 6/6；最坏 left/width 误差 7.817/11.517px |
| Firefox S6 `repeat-each=5` | 5/5；重播 startTime 均晚于步骤请求时间 |
| 3D 首屏 | 主 CTA 底部 369.75px；核心控件最大底部 537.73px，均 ≤800 |
| direct dispose | 正常五类调用各 1；跳过 floorGrid 释放时 floorGridGeometry=0 且探针失败；恢复后通过 |
| Chrome 真实指标 | 59.880 FPS、11 draw calls、614 triangles、consoleErrors 0、169 帧/3009ms |
| 冻结与预算 | 核心 13 项 SHA 一致、核心 diff 0 bytes；依赖白名单通过；eager gzip 212,646 bytes |

### 12.1 Finding 清单

| ID | 裁决 | 当前证据 |
|---|---|---|
| **V2-B-R08** | **CLOSED** | `SandboxPage.tsx` 已将读数、CTA/播放控制/账单入口前置；总控真实 3D 浏览器探针确认三滑块、四开关、读数与 CTA 均在 1280×800 首屏，默认 2D 回归保留。 |
| **V2-B-R09** | **CLOSED** | `chamberEngine.ts:420-444` 包装真实资源 `dispose` 并计数；`scripts/probe-dispose.mjs` 直接读取调用结果。总控跳过 floorGrid `dispose()` 后探针以 `floorGridGeometry=0` 失败，逐字恢复后五类调用各 1、SHA 一致。 |
| **V2-B-R10** | **CLOSED** | `tests/e2e/app.spec.ts:884-923` 使用同源 `startTime` 与 `performance.now()` 证明新动画在步骤切换后启动，保留 600ms/running/settled；总控 Firefox repeat5 5/5，全套 76/76。 |
| **R04 回归** | **CLOSED** | 本轮重复 6/6，12px 容差、速度前置和五段连续性保持；MemoryBar 速度交接未改。 |
| **性能/证据** | **CLOSED** | 总控重新运行 metrics 与六视角截图脚本，真实 renderer 指标达标、材质色正确、front/iso 相机变换不同、浏览器错误 0。 |

### 12.2 已知警告与环境待办

- 既有主 CTA 高度为 42px，低于全局 44px 触控理想值；本轮未进一步缩小，棒 C 最终无障碍/触控审核应一并整改或明确接受。
- `three-vendor` 558.08KB 独立懒加载 chunk warning 继续披露，不通过隐藏 warning 冒充无警告。
- Firefox 真实 WebGL、BL-01、BL-02 与真实 GPU 校准继续保持环境待办；Firefox 降级通过不等于 Firefox 3D 指标通过。

### 12.3 总控证据

- 自动门：`docs/07_v2_evidence/logs/b-r2-controller-typecheck.log`、`b-r2-controller-unit.log`、`b-r2-controller-build.log`、`b-r2-controller-e2e.log`。
- R04/脉冲：`b-r2-controller-r04-repeat3.log`、`b-r2-controller-firefox-pulse-repeat5.log`。
- 首屏：`b-r2-controller-cockpit-probe.log`、`b-r2-controller-cockpit-3d.png`。
- dispose：`b-r2-controller-dispose-probe.log`、`b-r2-controller-dispose-mutation.log`、`b-r2-controller-dispose-restored.log`、`b-r2-controller-restoration-sha256-final.log`。
- 性能/截图：`b-r2-controller-metrics-script.log`、`b-r2-controller-capture-script.log`、`b-r2-controller-metrics/`、`b-r2-controller-viewpoints/`。
- 冻结：`b-r2-controller-frozen-sha256.log`、`b-r2-controller-frozen-diff-bytes.log`、`b-r2-controller-package-whitelist.log`。

### 12.4 放行边界

- **棒 C 已授权**：仅执行 `docs/08_EXECUTION_PROMPTS.md` §13 的首页 showcase、急救碎片 SVG 与全链路封口，完成后停止等待独立验收。
- 棒 C 不得修改 `backend/` 或后端契约/提示词；后端 D1 可在另一窗口并行，但前后端联合验收必须等双方独立通过。
- 核心 13 项冻结、严格类型、现有 E2E/ARIA/testid/黄金值、两弹簧、R04 12px 容差和首屏 eager JS ≤300KB 继续有效。

*本裁决冻结。不得用本 PASS 跳过棒 C 的独立验收或后端 D1 的独立审核。*

## 13. v2 棒 C-R1 复验裁决（2026-11-27）

**最终状态：PASS — V2-C-A01/A02/A03 全部 CLOSED；棒 C 全部关闭，允许联合封版流程，等待 backend-D2。**

总控收到的独立复验结果：

| 门 | 结果 |
|---|---|
| `npm run typecheck` | 退出码 0 |
| `npm test` | 9 files / 107 tests，核心 42/42 |
| `npm run build` | 退出码 0，2699 modules；558KB 独立懒加载 chunk warning 已披露 |
| `npm run test:e2e` | Chromium 44/44 + Firefox 44/44 = 88/88 |
| R04 `--repeat-each=3` | 6/6；最坏 left/width 误差 7.333/11.033px |
| R04 双变异 | x/scaleX 均被杀死；恢复 2/2，SHA 一致 |
| 首页 A01 | 四组切换各 30 帧、共 120 帧均为对应核心值，矛盾帧 0 |
| 截图重采 | 18 张状态 + 6 张视角 + 7 张彩排截图；亮/暗 Healed 均稳定 11.66/16.00 GB |
| Workbench A02 | 无 scenario SPA 往返后 seqLen=3072、VRAM=13.89 GB 保持 |
| axe A03 | 20 组 0 violation；注入 20 个 moderate 后退出码 1 |
| CWV | INP 32ms、LCP 308ms、CLS 0.00047666、eager gzip 214,826 bytes |
| WebGL/dispose | 59.880 FPS、11 draw calls、614 triangles、errors 0、idle RAF 0；五类 dispose 各 1 |
| 冻结与纪律 | 核心 13 项 SHA 一致、package 白名单通过、严格类型与两弹簧保持、backend 零 diff |

### 13.1 Finding 清单

| ID | 裁决 | 当前证据 |
|---|---|---|
| **V2-C-A01** | **CLOSED** | 首页切换改为核心值同帧提交；独立 120 帧采样无矛盾；截图/彩排脚本等待核心 `formatGib` 精确终值，全部受影响截图已重采。 |
| **V2-C-A02** | **CLOSED** | 隔离 E2E 改为沙盘预设 seqLen=3072 后，经首页 32K/before-after 操作，再进入不带 scenario 的沙盘，seqLen 与 13.89 GB 均保持。 |
| **V2-C-A03** | **CLOSED** | axe 脚本改为任意 `violationCount>0` 即非零；真实 20 组 0 violation，moderate 注入负向测试退出 1。 |
| **R04/性能/证据** | **CLOSED** | 88/88 E2E、R04 6/6、双变异恢复、CWV、WebGL、dispose、schema 与 34 个证据引用均通过。 |

### 13.2 环境待办与下一步

- Firefox 真实 WebGL、BL-01、BL-02 与真实 GPU 校准继续保持 PENDING，不得用 mock 或降级冒充。
- `three-vendor` 558.08KB 独立懒加载 chunk warning 继续披露。
- 前端已具备联合封版条件；backend-D2 正在独立执行，必须等其独立审核 PASS 后，再由新窗口执行联合封版。
- 联合封版未授权 commit/push/deploy；仍按用户后续明确指令执行。

*本裁决冻结。不得用本 PASS 跳过 backend-D2 的独立验收或提前执行联合封版。*

## 14. backend-D2-R2 复验与联合封版授权（2026-11-27）

**最终状态：PASS — 后端 D2-R2 全部 CLOSED；前后端均通过独立审核，允许联合验收/封版流程。**

### 14.1 D2-R2 复验结果

| 门 | 结果 |
|---|---|
| Node / typecheck / build | Node v22.23.5，PASS |
| backend 测试 | 171/171 |
| 核心 / 根回归 | 核心 42/42；根 107/107 |
| OpenAPI | 3.1 PASS，18 paths |
| 真实 HTTP/SSE | 37/37 |
| D1 HTTP 回归 | 14/14 |
| live-event SIGKILL 重连 | 1/1；sequence 5→6→7..11，无失效/复用/跳号/丢失 |
| 旧进程树恢复 | 1/1 |
| 依赖审计 | 生产 0 漏洞；完整 0 HIGH/0 CRITICAL（1 LOW esbuild） |
| 冻结 | 16 项 SHA 一致、核心 diff=0、源码 hash/lockfile 一致 |

Finding 状态：

- D2-A01–A04：全部 CLOSED。
- D2-R1-A01：CLOSED；`appendLog` 在分段 fsync、父目录 fsync、meta 原子提交、轮转清理、内存状态全部成功后才 publish。
- 当前 OPEN：0。

### 14.2 联合封版边界

- 前端棒 C-R1 PASS 与后端 D2-R2 PASS 均已独立取得，允许进入前后端联合验收/封版流程。
- 联合窗口只做最终联验、90 秒彩排、证据封口和 `docs/17_RELEASE_REPORT.md`，不新增产品功能。
- 不 commit、不 push、不 deploy；如用户后续明确授权，再单独执行。
- 真实 GPU、Windows 真机、PowerShell 5.1、公网 HF、BL-01、BL-02 继续如实 PENDING，不得用 mock、fake 或静态检查冒充。

*本裁决冻结。联合封版通过不等于已提交、推送或部署。*

## 15. 前后端联合封版最终裁决（2026-11-27）

**最终状态：PASS — 产品 OPEN finding=0；联合封版完成，提交/推送/部署等待用户明确授权。**

联合封版独立结果：

| 门 | 结果 |
|---|---|
| 前端 | typecheck、107/107（核心42）、build、Chromium/Firefox 44/44＝88/88 |
| 后端 | Node22 typecheck/build、171/171、核心42、根107、OpenAPI18、HTTP/SSE37、D1 HTTP14 |
| 联合在线 | health/OpenAPI/token/CORS/核心分析/默认无外网/无前端后端内部导入 |
| R04 | repeat3 6/6；x/scaleX 双变异杀死；恢复2/2且SHA一致 |
| 性能/无障碍 | INP 40ms、LCP 496ms、CLS 0.000531、eager 214826 bytes；WebGL 59.88 FPS/11/614；axe20、触控10全通过 |
| 90 秒彩排 | 90.002s、8/8步、7张截图、外联0、浏览器错误0 |
| 冻结 | 核心13/13、后端16/16、核心diff=0、package白名单、严格类型、两弹簧均通过 |
| 产品 finding | **0 OPEN** |

Release report：`docs/17_RELEASE_REPORT.md`。
90 秒脚本：`scripts/rehearse-90s.mjs`。
联合证据：`docs/07_v2_evidence/joint-release/`。

环境待办继续 PENDING：真实 GPU 校准/训练、Windows 真机、PowerShell 5.1、公网 HF、BL-01、BL-02、Firefox 真实 WebGL。已知 `three-vendor` 558KB 懒加载 warning 与后端 1 LOW esbuild 开发依赖公告继续披露。

当前工作树未提交；本裁决不授权 commit、push 或 deploy。

*本裁决冻结。任何提交、推送或部署必须由用户另行明确授权。*
