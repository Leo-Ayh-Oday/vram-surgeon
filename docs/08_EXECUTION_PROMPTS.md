# VRAM Surgeon — 终局执行提示词（总控冻结）

> 版本：v1.0.0 · 日期：2026-11-25 · 上游：`docs/02_FRONTEND_CONTRACT.md` v1.1.1、`docs/00_FRONTEND_IMPLEMENTATION_PLAN.md` v1.1.0
> 使用方式：每次只发送一个棒次；实现者与审核者必须使用不同窗口。完成交付后等总控放行，不得自行进入下一棒。

## 0. 所有棒次通用的红线（必须原样遵守）

```text
你是 VRAM Surgeon 的执行者，不是总控。总控只冻结契约、计划和验收门；你只能在授权范围内施工或审计。

当前仓库包含大量未提交前端成果。禁止 git reset/clean/stash/checkout 覆盖，禁止删除 .skills、docs、public 或现有未跟踪文件。
src/core/**、docs/01_ARCH_CONTRACT.md、src/core/types.ts、核心公式、遥测 schema 全部冻结。
tsconfig.json 的 strict/noImplicitAny/noUnusedLocals/noUnusedParameters 与 vitest.config.ts 禁止修改。
零 any、零 @ts-ignore、零 ts-expect-error 逃逸、零跳过测试、零伪造截图/日志/网络结果/性能数据。
UI 唯一计算源是 src/core/index.ts 导出的核心函数；禁止在前端重写显存公式。
本机文件只能本地读取，禁止上传；HF 拉取只能由用户显式触发，且只发送公开 repo ID。
未经总控批准不得 commit、push、部署、修改 CI 或修改 docs/00、01、02、03、08。
遇到需要改核心、遥测 schema、严格类型、硬门或依赖范围的冲突，立即停下并报告，不得自行降级。

技能仲裁律：02_FRONTEND_CONTRACT > motion-pro-max scene-dispatch > better-* 建议 > ui-ux-pro-max 参考。
动效参数冲突由 motion-review 记录并交总控终裁；执行者不得擅自改两弹簧纪律。
```

## 1. 第二棒：DS 实现执行官（P3 遗留 + P4 真实编排）

```text
Role: VRAM Surgeon 前端终局实现执行官

开工前阅读：
1. docs/02_FRONTEND_CONTRACT.md，重点 v1.1.1 终局附录；
2. docs/00_FRONTEND_IMPLEMENTATION_PLAN.md 附录 B；
3. docs/03_MULTIPAGE_UI_SPEC.md；
4. src/core/index.ts、src/lib/workbench.tsx、src/components/MemoryBar.tsx、
   src/components/ImportModal.tsx、src/pages/SandboxPage.tsx、src/pages/BenchmarkPage.tsx；
5. .skills/motion-pro-max/skills/motion-pro-max/SKILL.md，按 Purpose→引擎→场景→实现渐进加载。

当前已核实真相：
- HF fetchModelSpec UI 已实现，但缺真实网络证据；
- heal 当前只是原子写入 plan.healedConfig，不是逐步播放；
- MemoryBar 当前动画 width/left，违反 transform-only；
- 目录扫描、自有 YAML 反向导入、遥测配置绑定均未实现。

本棒任务：

A. P3 功能闭环
A1. 在沙盘、校准页以及首页首次出现 GB 读数的位置，就近显示：
    “1 GB ≡ 1 GiB = 1024³ Bytes，与 PyTorch 口径一致”。
A2. 实现目录扫描：
    - Chromium 使用 window.showDirectoryPicker()；
    - 递归发现 config.json、telemetry_report.json、*.yaml/*.yml、*.txt/*.log；
    - 深度≤6、文件≤500、单文本≤2MiB、总读取≤10MiB；
    - 跳过 .git/node_modules/dist/.venv/venv/__pycache__ 和模型权重；
    - 权限拒绝、达到上限、跳过项必须可见；
    - 不支持目录 API 时使用 <input type="file" multiple>，不得隐藏降级路径；
    - 多候选必须列出给用户选择，禁止静默取第一个；
    - 全程本地，不上传。
A3. 实现本工具自有 LLaMA-Factory YAML 反向导入：
    - 只接受带 VRAM Surgeon 头标记的生成文件；
    - 按冻结 TrainingConfig 可表达字段映射；
    - YAML 未编码的字段保持当前值并明确提示；
    - 已知生成字段可忽略，未知字段拒绝；
    - 单文件≤1MiB；
    - 添加“导出→导入→编码字段语义相等”测试；
    - 任意第三方 YAML 明确不支持。
A4. 实现遥测配置绑定：
    - 保存当前 GPU/model/config 指纹；
    - 用户明确确认“这份遥测来自当前沙盘配置”后才显示偏差；
    - 配置任一相关字段变化即失效，必须重新确认；
    - GPU 名称/容量不一致时禁止配对；
    - 只计算理论 totalReservedPeakGib vs 实测 max(samples.maxReservedGib) 的总偏差；
    - 明示“配置由用户确认，探针未携带配置元数据”；
    - 不伪造分项实测；MOCK 数据配对后仍显示 MOCK/待真机校准。
A5. HF 实网取证：
    - 使用公开 repo ID（默认 Qwen/Qwen2.5-7B-Instruct 即可）；
    - 记录时间、环境、repo ID、实际请求 URL、HTTP 状态、归一化字段；
    - 分别验证主站成功、主站失败时 mirror fallback、双失败时本地导入降级；
    - 保存脱敏证据；网络失败记 BLOCKED/UNVERIFIED，禁止用 mock 冒充成功。

B. P4 动效真实性
B1. 用 SurgicalPlan.steps 真实逐条播放；每步应用该步 configPatch，并调用核心重算；
B2. 播放途中改参数、重复点击、路由离开/组件卸载：
    - 不闪回初始态；
    - 不丢失当前动画速度；
    - 不产生重复 timer；
    - 不残留陈旧 plan；
B3. 播放最终态必须严格等于 plan.healedConfig；回滚恢复 originalConfig；
B4. MemoryBar 使用 scaleX/x/FLIP，禁止动画 width/height/left/top；
B5. prefers-reduced-motion: reduce 时直接到最终态，但手术账单仍完整；
B6. 全项目弹簧只能保持 {420,32} 与 {380,30,mass:0.9}，不得新增第三种；
B7. 滑块仍为 0ms 直驱，禁止 transition/debounce。

C. 测试
C1. Vitest：目录扫描器、YAML 映射/校验、配置指纹与失效、总偏差、播放状态机纯逻辑；
C2. Playwright：三场景黄金值、滑块、逐步顺序、打断、回滚、OOM、四产物、导入、配对失效、移动端、reduced-motion；
C3. 默认 E2E 不依赖外网；HF 在线验证单独留证据；
C4. 安装 @playwright/test、@axe-core/playwright，添加 test:e2e 脚本；
C5. 安装 chromium；尝试 firefox 降级路径，若环境不允许则明确记 BLOCKED，不得伪称通过。

授权修改：
- src/pages/**、src/components/**、src/lib/**、src/styles/**、src/App.tsx；
- tests/**、playwright.config.*；
- package.json/package-lock.json 仅允许 QA devDependency 与 test:e2e 脚本增量；
- 新建 docs/05_DS_CLOSURE_REPORT.md。
禁止修改 src/core/**、docs/01、02、03、04、06、07、08、tsconfig.json、vitest.config.ts、CI。

必须执行并记录退出码：
npm run typecheck
npm test
npm run build
npx playwright install chromium
npm run test:e2e

交付 docs/05_DS_CLOSURE_REPORT.md，必须包含：
- 环境与浏览器版本；
- 变更文件清单；
- 每项 claim → file:line → command → artifact；
- HF 主站/fallback/双失败结果；
- 目录扫描真实 picker 与降级证据；
- YAML round-trip 结果；
- 遥测绑定/失效结果；
- Auto-Heal 步骤顺序、打断、回滚、reduced-motion 证据；
- 核心哈希与 42/42 结果；
- 已知 BLOCKED 项与需要的总控裁决。

完成标准：
G3R/G4R 全部满足；typecheck/build/42 核心测试/E2E 通过；核心零 diff；严格类型不变。
任何 blocking 未闭环或关键证据缺失，交付状态只能是 BLOCKED，不得写“全部完成”。
```

## 1R. 第二棒 R：定向返修（总控退回后执行）

> 2026-11-25 复验状态：R01–R03、R05、W01–W04 已 CLOSED。本节保留为历史返修合同；剩余工作仅执行 §1R2，不得重开或改写已关闭项。

```text
Role: VRAM Surgeon 第二棒定向返修执行官

先读 docs/09_BATON2_REVIEW.md。总控裁决为 RETURN/BLOCKED：自动门全绿，但 B2-R01–R05 未关闭，禁止进入第三棒 QA。

只修以下 finding，不做无关重构：

R01 — 自有 YAML false 语义
- 不得修改 src/core/codegen；
- 对带 VRAM Surgeon 头标记的生成 YAML，缺失 flash_attn 与 enable_liger_kernel 必须恢复为 false；
- 增加“当前为 true/true、导入 false/false”及全部 fine-tuning mode 的 round-trip 测试；
- 保留未编码字段保持当前值的既有规则。

R02 — 遥测绑定失效与 GPU 容量
- GPU/model/custom-model/patch/heal 逐步/heal 完成/restore 等所有相关变更必须立即清 telemetryBinding；
- 增加 A→B→A 后仍要求重新确认的单测/E2E；
- 删除 0.05 GiB 物理容差，只允许 ≤1e-9 的数值 epsilon；
- 名称或容量不一致必须禁止配对。

R03 — HF 隐私输入校验
- 在调用冻结 fetchModelSpec 前，严格校验 owner/repository；
- 恰好一个 slash，只允许 HF 合法名字符，拒绝完整 URL、本地路径、query、空白、额外 slash 与超长输入；
- 非法输入不得发起任何网络请求；
- 补纯函数单测与浏览器 E2E，证明 fetch 未被调用。

R04 — P4 真实可打断与 transform-only
- MemoryBar 使用显式可重定向 scaleX/x motion values，并在中断时用 getVelocity() 交接；或提供等效且可验证的 FLIP 速度保持实现；
- 增加帧采样测试：播放中改变参数，连续多帧视觉位置不得闪回/跳变；
- 断言动画期间 computed style 的 width/height/left/top 不参与动画，只有 transform/opacity 变化；
- data-transform-only 自断言不能作为唯一证据；
- 保持两弹簧、最终态等于 healedConfig、reduced-motion 直接完成。

R05 — 圆角红线
- 弹窗 border-radius ≤16px，产品卡 ≤14px；
- 修复 token 与所有使用点；
- 增加 computed-style E2E，覆盖导入弹窗、HF 弹窗和代表产品卡。

同轮警告：
W01 增加 HF 请求代次/卸载保护，迟到响应不得覆盖全局模型；补延迟响应导航测试。
W02 校准直接 JSON 导入限制 2 MiB；带宽必须 finite 且 ≥0；补边界测试。
W03 HF 证据环境改为 process.version/process.platform 动态采集并重新生成。
W04 .gitignore 增加 test-results/ 与 playwright-report/。

红线：
- 不修改 src/core/**、docs/01、02、03、09、遥测 schema、tsconfig.json、vitest.config.ts；
- 不删除/弱化测试，不降低门槛，不新增运行时依赖；
- 不 commit/push/deploy；
- BL-01 HF 主站与 BL-02 原生 picker 仍保持 UNVERIFIED/PENDING，不得伪造证据。

交付：
- 在 docs/05_DS_CLOSURE_REPORT.md 末尾追加“第二棒 R 返修”章节，保留原报告历史；
- 每个 finding 给出根因、file:line、修复、新增测试、命令与 artifact；
- 重跑 npm run typecheck、npm test、npm run build、npm run test:e2e；
- 核心 42/42、总单测、双浏览器 E2E、冻结哈希全部记录；
- 状态只能写 FIXED-PENDING-REVIEW 或 BLOCKED，不得自报 VERIFIED。

完成标准：
B2-R01–R05 全部有关键回归证据；总控与原独立审查者复验通过后，才重新裁决是否进入 QA。
```

## 1R2. 第二棒 R04 证据门定向补强（历史范围，由 §7 棒 A 取代）

> 2026-11-26 裁决：当前 R04 测试已复现失败，产品/测试真实根因均允许在 §7 棒 A 修复。本节以下“只改测试”范围作废；12px 容差、速度连续性与变异杀死要求继续有效。

```text
Role: VRAM Surgeon R04 回归证据修复执行官

先读 docs/09_BATON2_REVIEW.md §6。总控与两名独立审查已确认 R01–R03、R05、W01–W04 CLOSED；第二棒仍为 RETURN/BLOCKED，唯一开放项是 B2-R04 的证据不足。

范围与边界：
- 只允许修改 tests/e2e/app.spec.ts 的 R04 帧测试及 docs/05_DS_CLOSURE_REPORT.md 的追加返修章节。
- 不改 src/**、核心、契约、阈值、既有测试预期、依赖或 tsconfig/vitest 配置。
- 不 commit/push/deploy；BL-01/BL-02 仍保持环境 PENDING。

必须完成的证据：
1. 帧采样覆盖真实 heal 第一步动画开始前、动画中、播放中修改“序列长度”触发 patch/cancel 的瞬间及其后至少 2 秒；不能只用 stop/restore 代替该路径。
2. 对五个分段的视觉 left 和 width 连续采样。删除当前 25% 轨道宽度的宽松单帧阈值，改为中断瞬间相对中断前相邻帧速度估计的有界连续性断言，并给出具体像素容差理由；视觉宽度同样不得跳变。
3. 从首帧开始约束 CSS transition 为 0s、height 不变、width 只允许离散目标值；left/top 不得参与 CSS transition。不能只信 data-transform-only 属性。
4. 保存原始帧与汇总指标（中断帧、前后速度估计、预测位置、实际位置、误差、左右与宽度最大误差）为测试附件。
5. 做杀死变异验证：临时移除 src/components/MemoryBar.tsx 中 x 或 scaleX 动画的 velocity 交接，确认新测试失败；随后逐字恢复产品代码，再确认测试通过。报告修改前后的命令与退出码，最终 src/** 必须零改动。
6. Chromium 与 Firefox 均通过；重跑 npm run typecheck、npm test、npm run build、npm run test:e2e。核心保持 42/42，冻结哈希不变。

交付：
- 在 docs/05_DS_CLOSURE_REPORT.md 末尾追加“R04 证据门补强”章节，保留历史。
- 每个 claim 给 file:line、命令、退出码与 artifact；变异测试必须如实记录。
- 状态只能写 FIXED-PENDING-REVIEW 或 BLOCKED，不得自报 VERIFIED。

完成标准：
总控与原独立审查者确认帧测试能杀死“无速度交接”的变异，且真实播放中改参数无视觉跳变；否则 R04 继续 OPEN。
```

## 2. 第三棒：独立 QA 审计官（六路并行，只审不改）

```text
Role: VRAM Surgeon 独立质量门审计官

你不是实现者。禁止修改产品代码、样式、状态逻辑、核心或契约；发现缺陷只报告。
允许新增测试、QA 配置、证据文档和截图/日志。不得降低阈值、跳过用例或用文字说明替代证据。

开工前阅读：
- docs/02_FRONTEND_CONTRACT.md v1.1.1；
- docs/00_FRONTEND_IMPLEMENTATION_PLAN.md 附录 B；
- docs/05_DS_CLOSURE_REPORT.md；
- 当前前端源码与已有测试。

六路并行审计：

Lane M — motion-review
- 使用 .skills/motion-pro-max/skills/motion-review/SKILL.md；
- 核对两弹簧、steps 真实顺序、可打断、reduced-motion、滑块 0ms、transform-only；
- 审计 cubic-bezier(0.23,1,0.32,1) 与场景表 0.25,1,0.5,1 的冲突并给出裁决建议；
- 产出 docs/04_MOTION_EVIDENCE.md，遵循 evidence.schema.json；
- 硬门：Blocking=0，总分≥80。

Lane A — wcag-auditor + axe
- 五路由、双主题、键盘、focus trap/return focus、ARIA、对比度、44×44、错误播报、reduced-motion；
- 产出 docs/06_evidence/a11y/ 原始报告；
- 硬门：WCAG 2.2 AA 无 critical/serious。

Lane P — web-perf
- 使用本地 vite preview，记录浏览器、系统、CPU/网络条件；
- 测 INP/LCP/CLS、初始 JS gzip、外部请求；
- 硬门：INP<200ms、LCP<1.5s、CLS<0.02、初始 JS≤300KB gzip；
- 明确标注为实验室数据，不冒充真实用户 field CWV；
- 产出 docs/06_evidence/perf/ 原始 trace/JSON/报告。

Lane E — Playwright E2E
- 三场景黄金值；滑块跟手；heal 顺序/打断/回滚；OOM；四产物；
- 本机 JSON、目录降级、YAML round-trip、HF 失败降级；
- 遥测绑定与配置变化失效；桌面/移动；双主题；reduced-motion；
- Firefox 降级路径实测；无法运行时记 BLOCKED；
- 产出 docs/06_evidence/e2e/。

Lane I — better-interface full
- 信息层级、中文文案、loading/empty/error、跨页一致性、移动端、反模板化；
- 产出 docs/06_evidence/interface/；
- 硬门：无 blocking。

Lane V — visual-eyes
- 五路由×双主题×1280 桌面×390 移动；
- 关键状态：OOM、healed、diagnose result、export、import、benchmark；
- 对照 docs/03_evidence 已批准基线；新增状态建立基线并说明 intentional change；
- 产出 docs/06_evidence/visual/ 截图与 diff。

汇总：
- 新建 docs/06_QA_AUDIT.md；
- 每个 finding 必须含 ID、severity、file:line、复现步骤、期望、实际、证据、责任方、是否 blocking；
- 无证据不得写 PASS；无法执行的车道写 BLOCKED 和精确原因；
- 最终给出各车道 PASS/FAIL/BLOCKED 与总门结论。

完成标准：
Motion Blocking=0 且≥80；A11y 无 critical/serious；Perf 达标；E2E 全绿；Interface 无 blocking；Visual 无未解释回归。
任一不满足，QA 结论为 FAIL 或 BLOCKED，并进入第四棒，不得自行修复后宣布通过。
```

## 3. 第四棒 A：DS 返修提示词（QA 报告出来后发送）

```text
Role: VRAM Surgeon 定向返修执行官

输入：docs/06_QA_AUDIT.md 与 docs/04_MOTION_EVIDENCE.md。
只修复 finding ID 对应问题，不做无关重构、不扩大视觉范围、不改核心/契约/硬门。

步骤：
1. 先复现每个 blocking 与 warning，列出根因；
2. 按 finding ID 修复；每个修复至少补一条回归测试；
3. 若修复需要改 src/core、遥测 schema、tsconfig 严格选项、依赖范围或硬门，立即停下回报总控；
4. 重跑 npm run typecheck、npm test、npm run build、npm run test:e2e；
5. 在 docs/05_DS_CLOSURE_REPORT.md 追加返修章节：finding→根因→改动→测试→证据→状态；
6. 核心哈希必须不变，42/42 必须保持。

交付状态：
- FIXED：已有实现与回归证据，等待原 QA 复验；
- BLOCKED：写明精确阻塞与需要的总控裁决；
- 禁止自报 VERIFIED，最终关闭权属于原独立 QA。
```

## 4. 第四棒 B：原 QA 复验提示词

```text
Role: 原独立 QA 复验官

阅读 DS 返修章节，只复验 finding ID 与影响面，不改产品代码。
每个 finding 记录：修复文件、复现结果、回归测试、证据、CLOSED/OPEN/BLOCKED。
全量重跑 typecheck、42 核心测试、build、E2E；受影响车道重跑原始工具。
docs/06_QA_AUDIT.md 增加复验时间与结论，保留历史结果，不得覆盖失败证据。
所有 blocking CLOSED 且硬门通过，才能给 G5 PASS；否则保持 FAIL/BLOCKED。
```

## 5. 第五棒：P6 彩排与封版提示词

```text
Role: VRAM Surgeon 发布彩排执行官

前提：docs/06_QA_AUDIT.md 为 PASS，所有 blocking 已关闭。

任务：
1. npm run build 后使用 vite preview 启动本地成品；
2. 阻断所有非 localhost 请求，验证：
   首页→沙盘→Auto-Heal→回滚→急救→导出→本机 JSON/YAML 导入→校准 MOCK；
   HF 在线不在离线关键路径，双失败必须优雅；
3. 按 docs/00_FRONTEND_IMPLEMENTATION_PLAN.md 的 90 秒演示骨架彩排；
4. 记录每步实际耗时，总时长≤90 秒；保留截图或录屏，至少保留时间戳运行日志；
5. 新建 docs/07_RELEASE_REPORT.md：
   - F1–F10 逐项 PASS/FAIL/BLOCKED；
   - 命令、退出码、测试数、证据索引与哈希；
   - 工作树/commit 状态、环境、浏览器；
   - 已知限制：5050 真机校准待做、HF 网络依赖、目录 API 浏览器差异、MOCK 非实测；
6. 不部署、不 commit、不 push，除非用户另行明确批准。

完成标准：
G6 通过；离线黄金路径成功；演示≤90 秒；QA 对证据签字；总控最终批准。
```

## 6. 每棒交接摘要模板

```text
本棒：<DS-CLOSE / QA-AUDIT / DS-REPAIR / QA-RETEST / RELEASE>
状态：<PASS / FAIL / BLOCKED>
变更文件：
执行命令与退出码：
核心哈希：
测试：unit __/__；e2e __/__；42 核心 __/42
证据路径：
未闭环 finding：
需要的总控裁决：
下一棒是否可进入：<是/否 + 原因>
```

---

## 7. VRAM Surgeon v2 空间交互升级总执行提示词（2026-11-26）

> 总控已签发 `docs/02_FRONTEND_CONTRACT.md` v1.2.0 增补。以下为一份完整复制提示词；执行者可在同一窗口顺序施工，但每棒完成后必须停下，等待总控或独立 QA 明确放行，不得自行跨越棒门。

```text
Role: VRAM Surgeon v2 前端执行工程师

目标仓库：/home/fuqiang/LLM-Lo
你在总控授权下依次完成棒 A、棒 B、棒 C。你不是审核者，不得自报 VERIFIED。
每棒交付后停止，汇报事实、命令退出码、失败项与证据路径，等待总控放行下一棒。

开工前必读：
1. docs/02_FRONTEND_CONTRACT.md v1.2.0，特别是空间交互增补；
2. docs/09_BATON2_REVIEW.md §6；
3. 当前 src/pages/SandboxPage.tsx、src/components/MemoryBar.tsx、src/lib/workbench.tsx、src/lib/healPlayback.ts 与 tests/e2e/app.spec.ts；
4. package.json、vite.config.ts 和当前工作树状态。
当前 R04 是已知失败基线，旧的全绿日志不代表现状。先记录基线，不得通过放宽断言“修绿”。

全局红线：
- src/core/**、docs/01_ARCH_CONTRACT.md、vitest.config.ts 零修改；13 项冻结 SHA-256 保持一致，核心 42/42。tsconfig 保持当前 SHA，严格选项不变；既有 jsx:react-jsx 是上一棒授权基线，不得删除，也不得要求整文件相对初始提交 diff=0。
- 所有 VRAM 数值、步骤、savedGib、公式、OOM 根因和脚本只能来自 src/core/index.ts 或 Workbench 派生状态。
- 零新增 any、@ts-ignore、@ts-expect-error；严格类型不降级。rg 只用于新增项审查，冻结核心注释中的 “any” 字样不算类型违规。
- 保留既有 data-testid、aria-label、role、黄金值与全部 E2E；不得删除用例、放宽阈值或用自证 data-* 替代测量。
- 保持两弹簧 {420,32} 与 {380,30,mass:0.9}、transform-only、reduced-motion、GiB 脚注与 MOCK 诚实标识。
- 无 Tailwind/GSAP/R3F/Drei/postprocessing/shadcn/Next/CDN 字体/外部模型或纹理；无紫蓝霓虹、Bloom、泛滥毛玻璃；弹窗≤16px、产品卡≤14px。
- 不 reset/clean/stash/checkout 覆盖工作树，不 commit/push/deploy，不改 CI。
- 你只能修改 docs/05_DS_CLOSURE_REPORT.md 与授权证据文档；不得修改 docs/01、02、03、08、09。

======================================================================
棒 A：止血、R04 收口、一屏手术台（零新依赖）
======================================================================

A1. R04 根因修复与变异杀死
- 复现 tests/e2e/app.spec.ts:390 的 real playback parameter patch preserves measured left and width velocity across cancellation。
- 保持 tolerancePx=12、速度前置断言、真实播放中修改序列长度、left/width 连续性、CSS 无动画断言。
- 若失败来自产品重定向，修复 MemoryBar；若来自采样错过真实运动，修正采样时机，但不得删除速度或连续性要求。
- 测试必须先稳定通过，再做变异：分别临时移除 x 与 scaleX 的 velocity 交接，确认测试因连续性断言失败；逐字恢复产品代码后再通过。记录两次变异与恢复的命令、退出码、日志。
- Chromium/Firefox 各重复运行该 R04 用例至少 3 次，零flake；随后跑全量 E2E。

A2. 动态诊断建议
- 新增 src/lib/diagnosticAdvice.ts，接口保留 DiagnosticAdvice { headline, actionHint, targetCategory }。
- deriveDiagnosticAdvice(breakdown, config, previewPlan) 只使用核心对象：
  * previewPlan.steps 非空时优先 steps[0].actionName/savedGib，并保证建议操作尚未生效；
  * steps 为空时明确安全余量与 bottleneckType，不制造矛盾建议；
  * 只有 mode !== qlora_4bit 才建议开 4-bit；FA2/fused CE 等 likewise 以当前 config 与步骤为准；
  * 禁止写死 2.90/2.87 等示例数值。
- 替换 SandboxPage 静态 HINTS；新增 tests/unit/diagnosticAdvice.test.ts，覆盖 8g 已开4-bit、32k 未开FA2、全开安全态及建议开关已开启。

A3. MemoryBar 视觉修复且不破坏 R04
- 在轨道内增加 trackClip 统一 overflow:hidden 与胶囊裁切；移除 .last 单独右圆角。
- tooltip 不得位于裁切容器内部；使用独立覆盖层或 portal，并补悬停可见性 E2E。
- overflow 改为红线外顶部4px警戒斜纹冠 + rgba(200,30,30,0.08) 极淡底/边框，不糊掉 activations/sysfrag 原色。
- nextOverflowWidth<=0 时直接设稳定值，不派发无效弹簧；已有速度交接保持不变。

A4. 按钮与注释
- 播放中禁用主按钮使用 Activity 运行态图标；RotateCcw 只用于 healed 主按钮与 stop-heal-button。
- 删除 src/styles/global.css 过时的“本棒不加动效”注释。
- docs/02 的版本声明由总控负责，你不得修改；修正 docs/05 中重复的 ## 11. 编号，保留历史内容。

A5. 1280×800 沙盘驾驶舱
- 桌面≥1080px：场景/GPU/模型/HF 收拢为紧凑头部区。
- 三个核心滑块、四个省显存开关、vram-readout、heal-button 全部在 1280×800 首屏内可见，无需滚动。
- 新增 Playwright 对上述控件 boundingBox().y+height<=800 的断言；移动端不得横向溢出。

A6. Surgical Timeline、暂停与单步
- 扩展 healPlayback/workbench，新增 pauseHeal()、stepHeal()，不改变既有 heal/advance/complete/cancel/restore 语义。
- 默认仍自动播放，兼容既有 E2E；暂停时 timer 不推进，stepHeal 只推进一个 SurgicalStep。
- idle 显示预演路径（步骤序号、actionName、savedGib）；播放时 pending→active→completed 真实点亮。
- 当前步骤影响的参数控件添加 data-surgical-target 与600ms克制边框，同时提供可感知文字/ARIA，不能只靠颜色。
- 新增 pause-heal-button、step-heal-button 测试标识；保留 stop-heal-button 原有语义。
- reduced-motion 点击 heal 仍直接 complete，步骤与账单完整。
- 新增单测覆盖 pause/step/duplicate/change/route-unmount/restore；E2E 验证真实交互。

棒 A 退出门：
- npm run typecheck、npm test、npm run build、npm run test:e2e 全绿；
- 核心42/42；新增 diagnosticAdvice 与 healPlayback 测试全绿；
- R04 双浏览器 repeat-each=3 稳定，变异杀死日志完整；
- 1280×800 截图与控件边界证据；冻结区 diff=0。
在 docs/05_DS_CLOSURE_REPORT.md 追加“v2 棒 A”章节后停止，状态 FIXED-PENDING-REVIEW。

======================================================================
棒 B：沙盘 VramChamber3D（总控放行后）
======================================================================

B0. 技能与空间简报
- 确认 .skills/web3d-pro-max 指向 /home/fuqiang/projects/web3d-pro-max；缺失才执行 ln -sfn。
- 渐进读取 skills/web3d-pro-max/SKILL.md、adapters/threejs.md、web3d-review/SKILL.md。
- 先写 docs/04_SPATIAL_BRIEF.md，再写3D代码。

B1. 依赖与架构
- 仅安装 three 与 @types/three，更新 lockfile；不安装其他包。
- vite.config.ts 增加 node_modules/three → three-vendor manualChunks；必须证明它是懒加载chunk，而不是仅改名。
- 新建：
  src/components/VramChamber3D/chamberMath.ts
  src/components/VramChamber3D/chamberEngine.ts
  src/components/VramChamber3D/VramChamber3D.tsx
  src/components/VramChamber3D/VramChamber3D.module.css
- React.lazy + Suspense，fallback 为现有 MemoryBar；不得出现3D加载白屏。

B2. chamberMath 视觉映射
- 输入 VramBreakdown + TrainingConfig，输出 ChamberLayout；零 Three.js 依赖，可单测。
- capacityHeight=4.0；gib<=1.5*capacity 线性；超出区：
  height=1.5*4.0 + min(3.2, log1p(overflowRatio)*1.15)。
- 线性区几何高度必须对应真实核心数值；压缩区必须标记“溢出区比例压缩”，DOM 标签仍显示真实GB。
- 五层：sysfrag/weights/gradopt/activations/logits，与 UI CategoryKey 明确映射。
- sysfrag 24块实例；expandableSegments 切换散布/聚拢。
- weights 高度取核心 weights.gib；qlora_4bit 增加程序化细密网格，不写死1/4视觉值。
- paged CPU 托盘只能由 formulaNote 的实际 paged fraction>0 触发，不按 optimizer+isOom 猜测。
- activations 片层随 seqLen/FA2 变化；logits 用尖峰造型，fused 时按核心 isFused 与真实值削平。
- tests/unit/chamberMath.test.ts 覆盖8g、8g-healed、32k、32k-healed、frag、线性/压缩边界、零值与极端溢出。

B3. chamberEngine
- 透明Canvas；EdgesGeometry容器、低透明度玻璃、0.85安全环、1.0容量顶盖；OOM才警示高亮，无Bloom。
- HemisphereLight + DirectionalLight + 柔补光 + 低对比地面网格；语义色从 tokens 解析并适配双主题。
- setPixelRatio(min(dpr,isMobile?1.5:2))。
- demand loop：仅在动画、阻尼、hover或resize时渲染；静止后停止RAF；IntersectionObserver离屏暂停。
- 动画循环内禁止new Vector3/Raycaster/Matrix4/Color；对象预分配。
- updateTargets(layout,immediate)：滑块 immediate=true 直驱；Auto-Heal保留速度的弹簧/阻尼。
- OrbitControls 阻尼与角度/距离边界；exploded gap=0.35；picking节流；click聚焦层；Esc/空白取消；重置视角。
- 路由离开/卸载遍历释放 geometry/material/texture/controls/renderer，移除监听与Canvas；webglcontextlost降级。
- 挂载 window.__collectMetrics()：至少60帧或3秒真实测量 fpsMedian、drawCallsPeak、trianglesPeak、consoleErrors、idleRafStarts；卸载删除hook。

B4. React壳与无障碍
- 工具栏：3D解剖/2D标尺切换、拆解视图、重置视角。
- Canvas下始终提供5个可Tab/Enter的层级按钮，与3D picking共用 onSelectLayer 打开公式抽屉。
- DOM浮标跟随锚点，文字锐利；32K标签从核心真实数值生成，不写死173GB或12.3×。
- WebGL失败/contextlost/手动2D均切到MemoryBar，功能不缺失。
- reduced-motion默认2D或静态视角，关闭相机平滑与指标采样用的微动。

B5. 脚本接口与证据
- 实现 ?viewpoint=front|iso|mobile，且保留 hash scenario 路由；capture-viewpoints.mjs 必须能真实改变相机/视口。
- 使用 collect-webgl-metrics.mjs 对 #/sandbox 真实采样；drawCallsPeak<=60、trianglesPeak<=30000、consoleErrors=0、交互fpsMedian>=55、静止idleRafStarts=0。
- WebGL禁用降级E2E；Chromium/Firefox来回切换沙盘/首页≥5次，无context泄漏或控制台错误。
- 输出 Light/Dark、front/iso/mobile 截图与原始 metrics 到 docs/07_v2_evidence/。
- 运行 cli.mjs validate evidence，同时按 schema 逐字段人工核对；validator不是完整schema，不得虚假声称。

棒 B 退出门：
- chamberMath全绿；typecheck/unit/build/E2E全绿；核心42/42与冻结哈希不变。
- 主入口与实际首屏eager JS gzip总量<=300KB；three-vendor独立懒加载。
- 真实metrics达到B5；降级、dispose、键盘、双主题、reduced-motion均有证据。
在 docs/05 追加“v2 棒 B”后停止，状态 FIXED-PENDING-REVIEW。

======================================================================
棒 C：首页、急救与全链路封口（总控放行后）
======================================================================

C1. 首页交互预览台
- 右侧 compareCard 支持 3D/2D，VramChamber3D mode="showcase" 懒加载，MemoryBar兜底。
- 保留优化前/一键瘦身后切换，新增2K/8K/32K体验滑档。
- 首页本地组合 computeVramBreakdown + solveAutoHeal；不得调用全局patchConfig或污染沙盘。
- 32K爆顶与heal入绿全部取核心实时值；移动端<768px与reduced-motion默认2D，可手动切3D。

C2. 急救碎片空间图
- 用纯SVG/CSS + Framer Motion，不引入WebGL。
- 左 allocatedGib；右侧 unallocatedGapGib 交错灰碎块与窄缝；顶部红色请求块按 triedToAllocateGib/capacity 比例。
- 只显示核心存在的数值。不得虚构“最大连续段1.70GB”；明确“当前探针未提供最大连续空闲指标”。
- 保留现有数值卡片和“应用修复方案并前往沙盘”流程。

C3. 全链路彩排与证据
- 阻断所有非localhost请求，跑：首页32K爆顶→瘦身→沙盘3D拆解/公式→滑块→heal暂停/单步/还原→急救碎片→带入修复→导出四产物→本机YAML/JSON→校准MOCK绑定失效。
- 收集 Light/Dark、8G/32K/Healed/Exploded、1280×800/390×844截图。
- 生成 docs/07_v2_evidence/web3d-evidence.json，对照真实schema逐字段核对。
- 复跑 axe WCAG A/AA、INP<200ms、LCP<1.5s、CLS<0.02、首屏eager JS<=300KB gzip；注明实验室环境。
- 全部原始日志放 docs/07_v2_evidence/logs/，禁止只写PASS。

最终退出门：
- npm run typecheck、npm test、npm run build、npm run test:e2e 全绿；
- 核心42/42、13项冻结SHA一致；git diff -- src/core docs/01_ARCH_CONTRACT.md vitest.config.ts 为0 bytes；tsconfig SHA一致且严格选项零变化。
- 既有与新增E2E双浏览器全绿；R04变异杀死有效；
- WebGL真实指标、降级、dispose、首屏体积、CWV、无障碍、截图、evidence全部有原始artifact；
- BL-01 HF主站、BL-02原生picker、真实GPU校准仍如实保留环境限制，不用mock冒充。

每棒交接格式：
本棒：v2-A / v2-B / v2-C
状态：FIXED-PENDING-REVIEW / BLOCKED
变更文件：
命令与退出码：
unit __/__；核心42/42；Chromium __/__；Firefox __/__
R04/WebGL/性能原始证据：
冻结哈希：
未闭环项：
是否请求总控放行下一棒：
```

---

## 8. v2 棒 A-R1 定向返修提示词（2026-11-26 总控签发）

> 适用前提：`docs/09_BATON2_REVIEW.md` §7 已裁决 RETURN/BLOCKED。只修 V2-A-R01–R03，不进入棒 B。

```text
Role: VRAM Surgeon v2 前端执行工程师

目标仓库：/home/fuqiang/LLM-Lo
你正在执行 v2 棒 A-R1 定向返修，不是审核者，不得自报 VERIFIED。
修复完成后停止，状态只能写 FIXED-PENDING-REVIEW，等待总控/独立 QA 放行。

开工前必读：
1. docs/09_BATON2_REVIEW.md §7；
2. docs/02_FRONTEND_CONTRACT.md v1.2.0；
3. src/lib/diagnosticAdvice.ts、src/components/MemoryBar.tsx、src/pages/SandboxPage.tsx；
4. tests/unit/diagnosticAdvice.test.ts、tests/e2e/app.spec.ts 与当前工作树。

全局红线：
- src/core/**、docs/01_ARCH_CONTRACT.md、vitest.config.ts 零修改；13 项冻结 SHA-256 保持一致，核心 42/42。
- tsconfig.json 保持当前 SHA，严格选项不变；不得删除既有 jsx:react-jsx。
- 零新增 any、@ts-ignore、@ts-expect-error；不降低类型、测试、黄金值、ARIA、testid 或硬阈值。
- 不新增依赖；保持两弹簧 {420,32} 与 {380,30,mass:0.9}、transform-only 与 reduced-motion。
- 所有 VRAM 数值、savedGib、步骤与公式只能来自核心对象，不写死示例 GB。
- 不 reset/clean/stash/checkout 覆盖工作树，不 commit/push/deploy，不改 CI。
- 只能修改产品源码、测试、docs/05_DS_CLOSURE_REPORT.md 与授权证据；不得修改 docs/01、02、03、08、09。

R01. 动态建议不得重复已生效字段
- 复现：8G、Qwen2.5-14B、QLoRA 已开、FA2/fused CE/expandable 已开、optimizer=adamw_32bit。
- 当前错误：核心首步只改 optimizer，页面却建议“4-bit 量化”。
- deriveDiagnosticAdvice 必须根据当前 config 与 previewPlan.steps[0].configPatch 的真实字段差异生成 headline/actionHint/targetCategory，不得只靠 actionName.includes('qlora')。
- 仅 optimizer 变化时建议分页优化器；mode 与 optimizer 同时变化时完整表达两项；已生效字段不得重复建议。
- savedGib 仍取核心首步；空步骤安全态/OOM 无步骤语义保持不变。
- 新增回归：QLoRA 已开但 optimizer 未开、mode 与 optimizer 同时变化、以及现有安全态/已开开关用例。

R02. MemoryBar tooltip 水平边界
- 复现：1280×800、8G、悬停 logits；当前 tooltip 右缘 1320.75px，页面 scrollWidth=1321。
- 修正 tooltipLeft：悬停项中心必须是之前分段宽度之和 + 悬停项宽度的一半，不能累加悬停项之后宽度。
- tooltip 必须约束在可视区域/轨道内；1280×800 与 390×844 下悬停五个分段均不得越界或制造横向滚动。
- 保留裁切层外 tooltip、R04 速度交接和现有垂直可见性断言。
- 新增五分段水平边界 E2E，断言 tooltip boundingBox 与 document.documentElement.scrollWidth。

R03. 组合手术步骤全字段高亮
- 复现：32K 关闭 expandable 后 heal 并暂停；第 1 步只高亮 Flash，漏 expandable。单步后第 2 步只高亮 QLoRA，漏 optimizer。
- 当前 SurgicalStep.configPatch 实际影响的每个控件都必须有 data-surgical-target、600ms 边框、可感知文字和 aria-describedby。
- 至少覆盖 S2 Flash+expandable、S4 QLoRA+optimizer、S5 batch+gradAccum；optimizer、expandable、gradAccum 控件不得遗漏。
- 组合步骤文案必须覆盖实际变更的全部动作，不能只显示 actionName 映射中的第一项。
- 新增逐字段 E2E：对上述组合步骤断言全部目标控件，而不只是 Flash/QLoRA。

验证与证据：
1. 先记录三项现状复现，再修产品并补回归；不得用放宽测试关闭 finding。
2. npm run typecheck、npm test、npm run build、npm run test:e2e 全绿。
3. 因 MemoryBar 被触碰，重跑 R04 --repeat-each=3；分别临时移除 x 与 scaleX velocity 交接，确认测试失败，再逐字恢复并通过，保存原始日志与恢复 SHA。
4. 复核 13 项冻结 SHA、核心/01/vitest 零 diff、tsconfig SHA 与严格选项。
5. docs/05 追加“v2 棒 A-R1”章节，按 finding→根因→修改→回归→artifact 汇报；证据放 docs/07_v2_evidence/。
6. BL-01、BL-02、真实 GPU 校准保持环境待办，不冒充成功。

交接格式：
本棒：v2-A-R1
状态：FIXED-PENDING-REVIEW
变更文件：
V2-A-R01：修复与回归
V2-A-R02：修复与回归
V2-A-R03：修复与回归
命令与退出码：
unit __/__；核心42/42；Chromium __/__；Firefox __/__
R04 repeat-each=3 __/__；x/scale 变异是否杀死：__；恢复SHA：__
冻结哈希：
未闭环项：
是否请求总控放行棒 B：否，等待复验
```

---

## 9. v2 棒 A-R2 定向返修提示词（2026-11-26 总控签发）

> 适用前提：`docs/09_BATON2_REVIEW.md` §8 已裁决 RETURN/BLOCKED。只修 V2-A-R02、V2-A-R03，不进入棒 B。

```text
Role: VRAM Surgeon v2 前端执行工程师

目标仓库：/home/fuqiang/LLM-Lo
你正在执行 v2 棒 A-R2 定向返修，不是审核者，不得自报 VERIFIED。
修复完成后停止，状态只能写 FIXED-PENDING-REVIEW，等待总控/独立 QA 放行。

开工前必读：
1. docs/09_BATON2_REVIEW.md §8；
2. docs/02_FRONTEND_CONTRACT.md v1.2.0；
3. src/components/MemoryBar.tsx、src/pages/SandboxPage.tsx；
4. tests/e2e/app.spec.ts 的 R02/R03 用例与当前工作树；
5. docs/07_v2_evidence/logs/a-r1-controller-edge-probes.log。

全局红线：
- src/core/**、docs/01_ARCH_CONTRACT.md、vitest.config.ts 零修改；13 项冻结 SHA-256 保持一致，核心 42/42。
- tsconfig.json 保持当前 SHA，严格选项不变；不得删除既有 jsx:react-jsx。
- 零新增 any、@ts-ignore、@ts-expect-error；不降低类型、测试、黄金值、ARIA、testid 或硬阈值。
- 不新增依赖；保持两弹簧 {420,32} 与 {380,30,mass:0.9}、transform-only 与 reduced-motion。
- 所有 VRAM 数值、savedGib、步骤与公式只能来自核心对象，不写死示例 GB。
- 不 reset/clean/stash/checkout 覆盖工作树，不 commit/push/deploy，不改 CI。
- 只能修改产品源码、测试、docs/05_DS_CLOSURE_REPORT.md 与授权证据；不得修改 docs/01、02、03、08、09。
- V2-A-R01 已关闭，deriveDiagnosticAdvice 与已通过的建议文案回归不得改动。

R02. tooltip 宽于轨道时的限宽与换行
- 已复现：轨道实际宽度 100px，weights tooltip 宽 138px，左右各越轨道 19px。
- tooltip 的 border-box 宽度必须不超过轨道宽度；窄轨道下允许文本换行，不得靠 overflow:hidden 隐藏内容。
- 换行后重新测量 tooltip 宽度，再按真实分段中心执行左右钳制；ResizeObserver 必须覆盖轨道与 tooltip 的尺寸变化。
- 保留现有五段中心计算、标准桌面/移动边界、tooltip 位于裁切层外、垂直可见性和页面无横向溢出。
- 新增 100px 窄轨道 E2E：将实际 MemoryBar 容器约束为 100px，逐项悬停五段，断言 tooltip 完整位于轨道和视口内，document.documentElement.scrollWidth 不增加，并确认文案可见。

R03. 高级目标可见与连续步骤脉冲重播
- 已复现：高级设置折叠时第 1 步含 expandable，optimizer/expandable/gradAccum 控件均未挂载，无法满足组合 patch 全字段高亮。
- 当前 SurgicalStep.configPatch 含 gradAccumSteps、optimizer 或 expandableSegments 时，必须自动展开高级设置并挂载对应控件；步骤切换到此类 patch 时同样适用。
- 每个受影响控件继续具有 data-surgical-target、aria-describedby="surgical-target-note"、可感知“当前手术步骤”文字和 600ms 脉冲。
- 每次步骤切换都必须重新触发脉冲，尤其连续 S6 的 seqLen 控件：不能只让同一 class 持续存在，也不能只断言 computed animation-duration。
- 新增 E2E：保持高级设置默认折叠开始 heal，验证 S2 自动展开且全部目标可见；等待首个 S6 脉冲结束后单步到下一个 S6，用 getAnimations() 或等效帧证据证明新动画重新运行。
- 保留完整组合文案、既有逐字段检查、暂停/单步/还原语义和所有已通过 E2E。

验证与证据：
1. 先保存 R02/R03 当前失败复现，再修产品并补回归；不得放宽既有 1280×800/390×844 断言。
2. npm run typecheck、npm test、npm run build、npm run test:e2e 全绿。
3. 因 MemoryBar 被触碰，重跑 R04 --repeat-each=3；分别临时移除 x 与 scaleX velocity 交接，确认测试失败，再逐字恢复并通过，保存原始日志与恢复 SHA。
4. 复核 13 项冻结 SHA、核心/01/vitest 零 diff、tsconfig SHA 与严格选项。
5. docs/05 追加“v2 棒 A-R2”章节，按 finding→根因→修改→回归→artifact 汇报；证据放 docs/07_v2_evidence/。
6. BL-01、BL-02、真实 GPU 校准保持环境待办，不冒充成功。

交接格式：
本棒：v2-A-R2
状态：FIXED-PENDING-REVIEW
变更文件：
V2-A-R02：修复与回归
V2-A-R03：修复与回归
命令与退出码：
unit __/__；核心42/42；Chromium __/__；Firefox __/__
R04 repeat-each=3 __/__；x/scale 变异是否杀死：__；恢复SHA：__
冻结哈希：
未闭环项：
是否请求总控放行棒 B：否，等待复验
```

---

## 10. v2 棒 B 执行提示词（2026-11-26 总控签发）

> 适用前提：`docs/09_BATON2_REVIEW.md` §9 已裁决 PASS，棒 A 全部关闭。只执行棒 B，完成后停止，不得进入棒 C。

```text
Role: VRAM Surgeon v2 前端执行工程师

目标仓库：/home/fuqiang/LLM-Lo
你正在执行已获总控放行的 v2 棒 B：沙盘 VramChamber3D。
你不是审核者，不得自报 VERIFIED；完成后状态只能写 FIXED-PENDING-REVIEW，等待总控/独立 QA。

开工前必读：
1. docs/09_BATON2_REVIEW.md §9；
2. docs/02_FRONTEND_CONTRACT.md v1.2.0，特别是空间交互增补；
3. docs/08_EXECUTION_PROMPTS.md §7 的棒 B 原文与本章；
4. src/pages/SandboxPage.tsx、src/components/MemoryBar.tsx、src/lib/workbench.tsx、src/lib/healPlayback.ts；
5. tests/e2e/app.spec.ts、vite.config.ts、package.json 与当前工作树。

当前基线：typecheck 通过；unit 98/98（核心 42/42）；build 通过；Chromium/Firefox E2E 各 27/27；R04 repeat-each=3 为 6/6；14 项冻结 SHA 一致。旧日志不能替代本棒重新取证。

全局红线：
- src/core/**、docs/01_ARCH_CONTRACT.md、tsconfig.json、vitest.config.ts 零修改；核心 13 项冻结 SHA 保持一致，核心 42/42。
- package.json 只允许新增 three 与 @types/three 并同步 lockfile；不得新增其他依赖。
- 禁止 R3F、Drei、postprocessing、GSAP、Tailwind、shadcn、Next、CDN 字体、外部模型/纹理。
- 零新增 any、@ts-ignore、@ts-expect-error；不降低严格类型、既有测试、黄金值、testid、ARIA 或硬阈值。
- 保持现有两弹簧 {420,32} 与 {380,30,mass:0.9}、transform-only、reduced-motion；不得引入第三套弹簧参数。
- 所有 VRAM 数值、savedGib、步骤、公式和标签只能来自冻结核心或 Workbench 派生状态，不写死示例 GB。
- 本地文件只在本机处理；不得上传用户文件。HF 请求规则、BL-01/BL-02 与真实 GPU 校准待办不变。
- 不 reset/clean/stash/checkout 覆盖工作树，不 commit/push/deploy，不改 CI。
- 可修改产品源码、测试、vite.config.ts、package.json/lock、docs/04_SPATIAL_BRIEF.md、docs/05_DS_CLOSURE_REPORT.md 与授权证据；不得修改 docs/01、02、03、08、09。

B0. 技能与空间简报
- 确认 .skills/web3d-pro-max 指向 /home/fuqiang/projects/web3d-pro-max；缺失时才执行 ln -sfn。
- 渐进读取本地 skills/web3d-pro-max/SKILL.md、adapters/threejs.md、web3d-review/SKILL.md。
- 先写 docs/04_SPATIAL_BRIEF.md，明确视觉映射、相机、交互、降级、资源释放和证据方案，再写 3D 代码。

B1. 依赖与架构
- 仅安装 three 与 @types/three，更新 lockfile。
- vite.config.ts 增加 node_modules/three → three-vendor manualChunks；必须用真实网络/chunk 证据证明它是懒加载 chunk，而不是仅改名。
- 新建：
  src/components/VramChamber3D/chamberMath.ts
  src/components/VramChamber3D/chamberEngine.ts
  src/components/VramChamber3D/VramChamber3D.tsx
  src/components/VramChamber3D/VramChamber3D.module.css
- React.lazy + Suspense，fallback 为现有 MemoryBar；3D 加载、WebGL 失败和上下文丢失均不得白屏或丢功能。

B2. chamberMath 视觉映射
- 输入 VramBreakdown + TrainingConfig，输出 ChamberLayout；零 Three.js 依赖，可单测。
- capacityHeight=4.0；gib<=1.5*capacity 线性；超出区高度=1.5*4.0 + min(3.2, log1p(overflowRatio)*1.15)。
- 线性区几何高度必须对应真实核心数值；压缩区必须标记“溢出区比例压缩”，DOM 标签仍显示真实 GB。
- 五层 sysfrag/weights/gradopt/activations/logits 与 CategoryKey 明确映射。
- sysfrag 24 块实例；expandableSegments 切换散布/聚拢。
- weights 高度取核心 weights.gib；qlora_4bit 使用程序化细密网格，不写死 1/4 视觉值。
- paged CPU 托盘只能由核心 formulaNote 的实际 paged fraction>0 触发，不按 optimizer+isOom 猜测。
- activations 片层随 seqLen/FA2 变化；logits 用尖峰造型，fused 时按核心 isFused 与真实值削平。
- tests/unit/chamberMath.test.ts 覆盖 8g、8g-healed、32k、32k-healed、frag、线性/压缩边界、零值与极端溢出。

B3. chamberEngine
- 透明 Canvas；EdgesGeometry 容器、低透明度玻璃、0.85 安全环、1.0 容量顶盖；OOM 才警示高亮，无 Bloom。
- HemisphereLight + DirectionalLight + 柔补光 + 低对比地面网格；语义色从 tokens 解析并适配双主题。
- setPixelRatio(min(dpr,isMobile?1.5:2))。
- demand loop：仅在动画、阻尼、hover 或 resize 时渲染；静止后停止 RAF；IntersectionObserver 离屏暂停。
- 动画循环内禁止 new Vector3/Raycaster/Matrix4/Color；对象预分配。
- updateTargets(layout,immediate)：滑块 immediate=true 直驱；Auto-Heal 使用已有授权弹簧或阻尼保持速度，不新增第三套弹簧。
- OrbitControls 阻尼与角度/距离边界；exploded gap=0.35；picking 节流；click 聚焦层；Esc/空白取消；重置视角。
- 路由离开/卸载遍历释放 geometry/material/texture/controls/renderer，移除监听与 Canvas；webglcontextlost 平滑降级。
- 挂载 window.__collectMetrics()：至少 60 帧或 3 秒真实测量 fpsMedian、drawCallsPeak、trianglesPeak、consoleErrors、idleRafStarts；卸载删除 hook。

B4. React 壳与无障碍
- 工具栏：3D解剖/2D标尺切换、拆解视图、重置视角。
- Canvas 下始终提供 5 个可 Tab/Enter 的层级按钮，与 3D picking 共用 onSelectLayer 打开公式抽屉。
- DOM 浮标跟随锚点，文字锐利；32K 标签从核心真实数值生成，不写死 173GB 或 12.3×。
- WebGL 失败/contextlost/手动 2D 均切到 MemoryBar，功能不缺失。
- reduced-motion 默认 2D 或静态视角，关闭相机平滑与指标采样用的微动。

B5. 脚本接口与证据
- 实现 ?viewpoint=front|iso|mobile，且保留 hash scenario 路由；capture-viewpoints.mjs 必须真实改变相机/视口。
- 使用 collect-webgl-metrics.mjs 对 #/sandbox 真实采样：drawCallsPeak<=60、trianglesPeak<=30000、consoleErrors=0、交互 fpsMedian>=55、静止 idleRafStarts=0。
- WebGL 禁用降级 E2E；Chromium/Firefox 来回切换沙盘/首页≥5 次，无 context 泄漏或控制台错误。
- 输出 Light/Dark、front/iso/mobile 截图与原始 metrics 到 docs/07_v2_evidence/。
- 运行 cli.mjs validate evidence，同时按 schema 逐字段人工核对；validator 不是完整 schema，不得虚假声称。

验证与退出门：
1. chamberMath 单测全绿；npm run typecheck、npm test、npm run build、npm run test:e2e 全绿，核心 42/42。
2. 重跑 R04 --repeat-each=3；若触碰 MemoryBar 速度交接，必须重新完成 x/scaleX 两处变异杀死与恢复 SHA。
3. 复核核心 13 项冻结 SHA、核心/01/vitest 零 diff、tsconfig SHA；package.json diff 仅含白名单依赖。
4. 主入口与实际首屏 eager JS gzip 总量<=300KB；three-vendor 必须独立懒加载。
5. 真实 metrics 达到 B5；降级、dispose、键盘、双主题、reduced-motion 均有证据。
6. docs/05 追加“v2 棒 B”章节，按 finding→实现→回归→artifact 汇报；保留失败证据，不覆盖历史。

交接格式：
本棒：v2-B
状态：FIXED-PENDING-REVIEW
变更文件：
chamberMath：
chamberEngine：
React壳与降级：
依赖与chunk：
命令与退出码：
unit __/__；核心42/42；Chromium __/__；Firefox __/__
R04 repeat-each=3 __/__；velocity变异（如适用）：__
首屏eager JS gzip：__；three-vendor懒加载证据：__
真实metrics：drawCallsPeak __；trianglesPeak __；fpsMedian __；consoleErrors __；idleRafStarts __
冻结哈希：
未闭环项：
是否请求总控放行棒 C：否，等待复验
```

---

## 11. v2 棒 B-R1 定向返修提示词（2026-11-26 总控签发）

> 适用前提：`docs/09_BATON2_REVIEW.md` §10 已裁决 RETURN/BLOCKED。只修 V2-B-R01–R07，不进入棒 C。

```text
Role: VRAM Surgeon v2 前端执行工程师

目标仓库：/home/fuqiang/LLM-Lo
你正在执行 v2 棒 B-R1 定向返修，不是审核者，不得自报 VERIFIED。
完成后停止，状态只能写 FIXED-PENDING-REVIEW，等待总控/独立 QA。

开工前必读：
1. docs/09_BATON2_REVIEW.md §10；
2. docs/05_DS_CLOSURE_REPORT.md §16；
3. docs/02_FRONTEND_CONTRACT.md v1.2.0；
4. src/components/VramChamber3D/chamberMath.ts、chamberEngine.ts、VramChamber3D.tsx、VramChamber3D.module.css；
5. src/pages/SandboxPage.tsx、SandboxPage.module.css、tests/unit/chamberMath.test.ts、tests/e2e/chamber.spec.ts；
6. docs/07_v2_evidence/logs/b-controller-*.log 与当前工作树。

当前基线：typecheck 通过；unit 107/107；build 通过；全量 E2E 67/68；R04 repeat-each=3 6/6；Chrome 59.88 FPS/11 draw calls/614 triangles；首屏 eager gzip 212541 bytes；核心 13 项冻结一致。旧全绿日志不代表当前状态。

全局红线：
- src/core/**、docs/01_ARCH_CONTRACT.md、tsconfig.json、vitest.config.ts 零修改；核心 13 项冻结 SHA 保持一致，核心 42/42。
- 不新增依赖；package.json 依赖名单保持白名单，禁止 R3F/Drei/postprocessing/GSAP/Tailwind/shadcn/Next/CDN/外部资产。
- 零新增 any、@ts-ignore、@ts-expect-error；不降低严格类型、既有测试、黄金值、testid、ARIA 或硬阈值。
- 保持两弹簧 {420,32} 与 {380,30,mass:0.9}、transform-only、reduced-motion；不得引入第三套弹簧。
- 所有 VRAM 数值、savedGib、公式、标签仍来自冻结核心或 Workbench 派生状态。
- 不 reset/clean/stash/checkout 覆盖工作树，不 commit/push/deploy，不改 CI。
- 可修改产品源码、测试、scripts、docs/04_SPATIAL_BRIEF.md、docs/05_DS_CLOSURE_REPORT.md 与授权证据；不得修改 docs/01、02、03、08、09。

R01. 修复主题语义色解析
- 现状：getPropertyValue('var(--viz-weights)') 返回空，Canvas fillStyle 收到无效 var()，五层材质实际为黑色。
- 按真实属性名读取 --viz-weights/--viz-gradopt/--viz-activations/--viz-logits/--text-tertiary/--danger/--success/--border-strong/--text。
- Light/Dark 下五层材质必须匹配 token；补真实材质状态或渲染像素回归，不能只查容器背景。

R02. 修复 1.5× 压缩边界连续性
- 现状：边界 geometryHeight=6.4/stackTop=6.32，边界+1e-6 GiB 突降至约6.0。
- 线性区保持真实 GiB 比例，但正确扣除层间 gap，不把尾部 gap 计入容器高度；压缩区继续使用授权公式。
- 补边界−ε、边界、边界+ε、末层顶面与 geometryHeight 连续性测试；保留零值/极端溢出/真实标签。

R03. 达到 44×44 触控门
- 现状：层级按钮 104×43px，工具栏按钮高 26px。
- 工具栏和五个层级按钮均达到至少 44×44px；保持 1280×800 首屏、标签碰撞避让和移动端可用。
- 补真实 boundingBox 断言，不能只检查 CSS 声明。

R04. 完整释放 GridHelper 与资源
- 现状：floorGrid.geometry 未登记、未 dispose；现有测试只查 DOM/hook/console。
- 释放 floorGrid.geometry，并确保 geometry/material/texture/controls/renderer 全部释放。
- 补真实资源计数或 dispose 调用证据；路由往返、contextlost、卸载均不得泄漏。

R05. 补交可复现采集脚本
- 仓库必须实际包含 collect-webgl-metrics.mjs 与 capture-viewpoints.mjs（根目录或 scripts 均可，报告路径一致）。
- 脚本必须真实设置视口、改变 front/iso/mobile 相机、读取 renderer.info/rAF、处理离屏与超时，并输出原始 JSON/截图。
- 重新生成 metrics、viewpoints、六张主题截图和 validator 证据；不得引用不存在文件。

R06. 修复 metrics 离屏/悬挂边界
- 现状：离屏调用 collectMetrics 1.5 秒后仍超时，Promise 不结束。
- 离屏或卸载时明确 reject/timeout，或暂停并在恢复后继续；FPS 必须剔除离屏大间隔。
- 清理 sampling、console.error 包装、resolve/reject、metricsPromise；补离屏、超时、卸载回归。

R07. 修复全套 E2E 顺序/时序波动
- 现状：总控全套 Firefox 五次路由用例失败，单项/重复5次/专项7项通过；不得只延长 timeout。
- 定位懒加载、WebGL 预检和 2D 回退状态的顺序/时序根因并修复。
- 重新跑全套 E2E，现有 68 项必须全绿，新增项另报；保留失败用例重复与 Firefox chamber 专项证据。

验证与退出门：
1. npm run typecheck、npm test、npm run build、npm run test:e2e 全绿；核心 42/42。
2. 重跑 R04 --repeat-each=3；若触碰 MemoryBar 速度交接，重新完成 x/scaleX 变异杀死与恢复 SHA。
3. Chrome 真实 metrics 仍满足 fpsMedian>=55、drawCallsPeak<=60、trianglesPeak<=30000、consoleErrors=0；另用独立 RAF 探针证明静止0、离屏0、恢复后重新渲染。
4. 复核核心13项冻结 SHA、核心/01/vitest diff=0、package 白名单；保持首屏 eager gzip<=307200 和 three-vendor 独立懒加载。
5. 重新生成可复现脚本、原始 metrics、front/iso/mobile、Light/Dark 截图与 schema 人工核对。
6. docs/05 追加“v2 棒 B-R1”章节，披露 558KB 独立懒加载 chunk warning；Firefox 无 WebGL 驱动仍只记录降级，不冒充真实3D指标。
7. BL-01、BL-02、真实 GPU 校准保持环境待办。

交接格式：
本棒：v2-B-R1
状态：FIXED-PENDING-REVIEW
变更文件：
V2-B-R01：修复与回归
V2-B-R02：修复与回归
V2-B-R03：修复与回归
V2-B-R04：修复与回归
V2-B-R05：脚本与证据
V2-B-R06：修复与回归
V2-B-R07：修复与回归
命令与退出码：
unit __/__；核心42/42；Chromium __/__；Firefox __/__
R04 repeat-each=3 __/__；velocity变异（如适用）：__
真实metrics：fpsMedian __；drawCallsPeak __；trianglesPeak __；consoleErrors __；idle/offscreen RAF __
首屏eager JS gzip：__；采集脚本路径：__
冻结哈希：
未闭环项：
是否请求总控放行棒 C：否，等待复验
```

---

## 12. v2 棒 B-R2 定向返修提示词（2026-11-26 总控签发）

> 适用前提：`docs/09_BATON2_REVIEW.md` §11 已裁决 RETURN/BLOCKED。只修 V2-B-R08/R09/R10，不进入棒 C。

```text
Role: VRAM Surgeon v2 前端执行工程师

目标仓库：/home/fuqiang/LLM-Lo
你正在执行 v2 棒 B-R2 定向返修，不是审核者，不得自报 VERIFIED。
完成后停止，状态只能写 FIXED-PENDING-REVIEW，等待总控/独立 QA。

开工前必读：
1. docs/09_BATON2_REVIEW.md §11；
2. docs/05_DS_CLOSURE_REPORT.md §17；
3. docs/02_FRONTEND_CONTRACT.md v1.2.0；
4. src/components/VramChamber3D/chamberEngine.ts、VramChamber3D.module.css；
5. src/pages/SandboxPage.tsx、SandboxPage.module.css、tests/e2e/chamber.spec.ts、tests/e2e/app.spec.ts；
6. docs/07_v2_evidence/logs/b-r1-controller-*.log 与当前工作树。

当前基线：typecheck 通过；unit 107/107；build 通过；全量 E2E 73/74；R04 repeat-each=3 6/6；Chrome 59.88 FPS/11 draw calls/614 triangles；eager gzip 212660 bytes；核心13项冻结一致。

全局红线：
- src/core/**、docs/01_ARCH_CONTRACT.md、tsconfig.json、vitest.config.ts 零修改；核心13项冻结 SHA 保持一致，核心42/42。
- 不新增依赖；保持 package 白名单与 three-vendor 独立懒加载。
- 零新增 any、@ts-ignore、@ts-expect-error；不降低严格类型、既有测试、黄金值、testid、ARIA 或硬阈值。
- 保持两弹簧 {420,32} 与 {380,30,mass:0.9}、transform-only、reduced-motion、44×44触控门。
- 所有 VRAM 数值与标签仍来自冻结核心或 Workbench 派生状态。
- 不 reset/clean/stash/checkout 覆盖工作树，不 commit/push/deploy，不改 CI。
- 可修改产品源码、测试、scripts、docs/04_SPATIAL_BRIEF.md、docs/05_DS_CLOSURE_REPORT.md 与授权证据；不得修改 docs/01、02、03、08、09。

R08. 恢复 3D 模式 1280×800 首屏主 CTA
- 现状：3D 模式 heal 按钮 top=972.7px/bottom=1014.7px，视口高 800；既有首屏测试只测默认 2D。
- 通过布局重排、阶段高度压缩或主操作区前置，使 3D 模式下三个核心滑块、四个省显存开关、读数与一键瘦身主 CTA 均在 1280×800 首屏内。
- 不得缩小触控目标到 44px 以下，不得遮挡/裁切 3D 标签或破坏移动端。
- 新增真实 3D 模式首屏 E2E，逐个断言主控件 boundingBox.bottom<=800；保留默认 2D 首屏测试。

R09. 让 dispose 回归杀死真实漏释放
- 现状：删除 geometry.dispose()、仅保留 disposedGeometries 记账后，现有 dispose E2E 仍通过。
- 回归必须直接探测 floorGrid.geometry 及每类 geometry/material/texture/controls/renderer 的真实 dispose 调用或释放后状态，不能只信自记 Set/事件 detail。
- 补可复现 dispose 探针脚本；临时删除 floorGrid 或普通 geometry.dispose 时测试必须失败，逐字恢复后通过。
- 保存变异失败日志、恢复日志与 SHA；路由往返/contextlost/unmount 继续无泄漏。

R10. 稳定 Firefox 连续 S6 脉冲回归
- 现状：全套 74 项在 Firefox currentTime<100ms 断言失败；专项 repeat5 通过，重播 currentTime 49.56–83.32ms。
- 用 animation.startTime、步骤切换时间戳或等价证据证明新动画在步骤切换后启动；保留 duration=600、playState=running 和 settled=[] 断言。
- 不得仅延长 timeout、删除断言或把阈值放宽到 600ms；产品脉冲重播逻辑不得弱化。
- 重新跑全套 E2E 全绿，并保留 Firefox 脉冲 repeat5 与 chamber 专项证据。

验证与退出门：
1. npm run typecheck、npm test、npm run build、npm run test:e2e 全绿；现有 74 项全绿，新增项另报；核心42/42。
2. 重跑 R04 --repeat-each=3；若触碰 MemoryBar 速度交接，重新完成 x/scaleX 变异杀死与恢复 SHA。
3. 重新运行 scripts/collect-webgl-metrics.mjs 与 capture-viewpoints.mjs，指标仍达标，六张截图反映最终布局。
4. 复核核心13项冻结 SHA、核心/01/vitest diff=0、package白名单、eager gzip<=307200。
5. docs/05 追加“v2 棒 B-R2”章节，按 finding→根因→修改→回归→artifact 汇报；保留失败与变异证据。
6. Firefox真实WebGL、BL-01、BL-02、真实GPU校准继续环境待办；558KB独立懒加载warning继续披露。

交接格式：
本棒：v2-B-R2
状态：FIXED-PENDING-REVIEW
变更文件：
V2-B-R08：修复与回归
V2-B-R09：修复、变异与探针
V2-B-R10：修复与回归
命令与退出码：
unit __/__；核心42/42；Chromium __/__；Firefox __/__
R04 repeat-each=3 __/__；velocity变异（如适用）：__
3D首屏CTA：__；dispose漏释放变异是否杀死：__；Firefox脉冲repeat5：__
真实metrics：fpsMedian __；drawCallsPeak __；trianglesPeak __；consoleErrors __
首屏eager JS gzip：__
冻结哈希：
未闭环项：
是否请求总控放行棒 C：否，等待复验
```

---

## 13. v2 棒 C 执行提示词（2026-11-27 总控签发）

> 适用前提：`docs/09_BATON2_REVIEW.md` §12 已裁决 PASS，棒 B 全部关闭。只执行棒 C，完成后停止，不得自行进入后端 D2 或联合封版。

```text
Role: VRAM Surgeon v2 前端执行工程师

目标仓库：/home/fuqiang/LLM-Lo
你正在执行已获总控放行的 v2 棒 C：首页预览、急救碎片图与全链路封口。
你不是审核者，不得自报 VERIFIED；完成后状态只能写 FIXED-PENDING-REVIEW。

开工前必读：
1. docs/09_BATON2_REVIEW.md §12；
2. docs/02_FRONTEND_CONTRACT.md v1.2.0；
3. docs/08_EXECUTION_PROMPTS.md §7 棒 C 原文与本章；
4. src/pages/HomePage.tsx、DiagnosePage.tsx、SandboxPage.tsx、ExportPage.tsx、BenchmarkPage.tsx；
5. src/components/VramChamber3D/**、MemoryBar、Workbench、核心类型与现有 E2E；
6. scripts/collect-webgl-metrics.mjs、capture-viewpoints.mjs、probe-dispose.mjs。

当前基线：typecheck 通过；unit 107/107；build 通过；Chromium/Firefox E2E 各 38/38；R04 repeat-each=3 6/6；Chrome 59.88 FPS/11 draw calls/614 triangles；eager gzip 212646 bytes；核心13项冻结一致。

全局红线：
- src/core/**、docs/01_ARCH_CONTRACT.md、tsconfig.json、vitest.config.ts 零修改；核心13项冻结 SHA 保持一致，核心42/42。
- 禁止修改 backend/、docs/10_BACKEND_SERVICE_CONTRACT.md、docs/11_BACKEND_D1_EXECUTION_PROMPT.md、docs/12_BACKEND_AUDIT_PROMPT.md；后端 D1 在另一窗口并行。
- 不新增依赖；保持 package 白名单、three-vendor 独立懒加载与 eager gzip<=307200。
- 零新增 any、@ts-ignore、@ts-expect-error；不降低严格类型、既有测试、黄金值、testid、ARIA 或硬阈值。
- 保持两弹簧 {420,32} 与 {380,30,mass:0.9}、transform-only、reduced-motion、R04 12px 容差。
- 所有 VRAM/诊断/修复/产物数值来自冻结核心或 Workbench 派生状态，不写死示例 GB。
- 不 commit/push/deploy，不改 CI，不 reset/clean/stash/checkout 覆盖工作树。

C1. 首页交互预览台
- 右侧 compareCard 支持 3D/2D；为 VramChamber3D 增加 mode="showcase" 或等价展示模式，继续 React.lazy + Suspense + MemoryBar 兜底。
- 保留“优化前/一键瘦身后”切换，新增 2K/8K/32K 体验滑档。
- 首页必须本地组合 computeVramBreakdown + solveAutoHeal，不得调用全局 patchConfig 或污染沙盘 Workbench。
- 32K 爆顶与 heal 入绿全部取核心实时值；标签不得写死 173GB 或 12.3×。
- 移动端 <768px 与 reduced-motion 默认 2D，可手动切 3D；showcase 不得重复创建失控引擎或泄漏资源。
- 补 E2E：滑档只改首页、切换 before/after、3D 懒加载、移动/reduced 降级、路由离开清理。

C2. 急救碎片空间图
- 使用纯 SVG/CSS + Framer Motion，不引入 WebGL。
- 左侧 allocatedGib；右侧 unallocatedGapGib 交错灰碎块与窄缝；顶部红色请求块按 triedToAllocateGib/capacity 比例。
- 只显示核心存在的数值；不得虚构“最大连续段1.70GB”，必须明确“当前探针未提供最大连续空闲指标”。
- 保留现有数值卡片和“应用修复方案并前往沙盘”流程；补键盘/读屏文本与 reduced-motion。
- 补 E2E：比例来自核心、无虚构字段、修复跳转保留配置、移动端无横向溢出。

C3. 全链路彩排与证据
- 阻断所有非 localhost 请求，跑完整链路：
  首页32K爆顶 → 瘦身 → 沙盘3D拆解/公式 → 滑块 → heal暂停/单步/还原 → 急救碎片 → 带入修复 → 导出四产物 → 本机YAML/JSON → 校准MOCK绑定失效。
- 收集 Light/Dark、8G/32K/Healed/Exploded、1280×800/390×844 截图。
- 生成 docs/07_v2_evidence/web3d-evidence.json，按真实 schema 逐字段人工核对；validator 仅做结构检查。
- 复跑 axe WCAG A/AA、INP<200ms、LCP<1.5s、CLS<0.02、首屏 eager JS<=300KB gzip；注明实验室环境。
- 所有原始日志放 docs/07_v2_evidence/logs/，禁止只写 PASS。

C4. 最终质量门
- 做全局交互目标审核：工具栏、层级按钮、主 CTA 与新增首页/急救控件均 >=44×44px；既有 42px 主 CTA 警告必须整改或由总控书面接受。
- 重跑 R04 --repeat-each=3，并重新完成 x/scaleX 两处 velocity 变异杀死与恢复 SHA。
- 重跑 collect-webgl-metrics.mjs、capture-viewpoints.mjs、probe-dispose.mjs；真实指标、dispose、六图与材质色继续达标。
- npm run typecheck、npm test、npm run build、npm run test:e2e 全绿；现有 76 项全绿，新增项另报。
- 复核核心13项冻结 SHA、核心/01/vitest diff=0、package白名单、严格类型、无新增依赖。
- docs/05 追加“v2 棒 C”章节；BL-01、BL-02、真实GPU校准、Firefox真实WebGL继续如实记录环境限制。

交接格式：
本棒：v2-C
状态：FIXED-PENDING-REVIEW
变更文件：
首页showcase：
急救碎片图：
全链路脚本与证据：
质量门整改：
命令与退出码：
unit __/__；核心42/42；Chromium __/__；Firefox __/__
R04 repeat-each=3 __/__；x/scale变异：__
WebGL：fpsMedian __；drawCallsPeak __；trianglesPeak __；consoleErrors __；dispose __
CWV：INP __；LCP __；CLS __；eager gzip __
冻结哈希：
未闭环项：
是否请求进入联合封版：否，等待独立审核
```

---

## 14. 前后端联合封版执行提示词（2026-11-27 总控签发）

> 适用前提：`docs/09_BATON2_REVIEW.md` §13 棒 C-R1 PASS、§14 backend-D2-R2 PASS。只做联合验收与封版，不新增产品功能。

```text
Role: VRAM Surgeon 前后端联合封版官

目标仓库：/home/fuqiang/LLM-Lo
你负责最终联合验收、90 秒彩排、证据封口与 release report。你不是功能执行者，不得修改产品源码来“修绿”；发现产品问题只记录 finding 并 RETURN。不得 commit/push/deploy，不得创建子会话。

开工前必读：
1. docs/09_BATON2_REVIEW.md §13–§14；
2. docs/15_FRONTEND_C_AUDIT.md 的 C-R1 复验；
3. docs/16_BACKEND_D2_AUDIT.md 的 D2-R2 复验；
4. docs/05_DS_CLOSURE_REPORT.md、docs/13_BACKEND_D1_CLOSURE_REPORT.md；
5. docs/10_BACKEND_SERVICE_CONTRACT.md、docs/02_FRONTEND_CONTRACT.md v1.2.0；
6. 前端/后端全部源码、测试、脚本与 docs/07_v2_evidence/ 最终证据。

联合门：
1. 前端重跑 typecheck、npm test、build、npm run test:e2e；确认 107/107、核心42、Chromium/Firefox 44/44。
2. 后端在 Node22 下重跑 typecheck/build、backend 171/171、核心42、根107、OpenAPI 18 paths、真实 HTTP/SSE 37/37、D1 HTTP14/14、npm audit。
3. 同时启动前端与后端，验证 /health、OpenAPI、token/CORS、前端默认旅程无外部请求、后端默认无外网；前端无 backend 内部导入。
4. 重跑 R04 repeat3 与 x/scaleX 变异恢复；WebGL metrics、dispose、axe、触控、CWV、eager gzip 全部保持门槛。
5. 生成 scripts/rehearse-90s.mjs 与 90 秒演示彩排：首页32K→瘦身→沙盘3D/公式→heal暂停/单步/还原→急救碎片→修复→导出四产物→YAML/JSON→校准MOCK失效；同时验证后端健康/分析/遥测不可用语义。
6. 所有非 localhost 请求继续阻断；彩排记录每步耗时、结果、截图与外部请求数。
7. 生成 docs/17_RELEASE_REPORT.md：版本、核心/前端/后端哈希、测试矩阵、性能、已知warning、环境PENDING、90秒脚本、回滚/停止方式。
8. 证据放 docs/07_v2_evidence/joint-release/；保留原始日志，不只写PASS。
9. 复核核心13项、后端16项冻结SHA、核心diff=0、package白名单、严格类型、两弹簧、无新增any/ts-ignore。

环境红线：
- Firefox真实WebGL、BL-01、BL-02、真实GPU、Windows真机、PowerShell 5.1、公网HF继续PENDING。
- three-vendor 558.08KB懒加载warning继续披露。
- 不用mock/fake/静态检查冒充真机成功。

交接格式：
本棒：joint-release
状态：FIXED-PENDING-REVIEW / RETURN
前端门：
后端门：
联合门：
90秒彩排：
release report：
冻结哈希：
环境待办：
未闭环项：
是否允许提交/推送/部署：否，等待用户明确授权
```
