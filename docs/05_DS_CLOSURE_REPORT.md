# 第二棒 DS 闭环报告

日期：2026-11-25
授权范围：`docs/08_EXECUTION_PROMPTS.md` 第 0 节与第 1 节第二棒
交接状态：**BLOCKED（实现与自动门通过；两项环境证据未闭环）**

本棒没有修改 `src/core/**`、`docs/01_ARCH_CONTRACT.md`、遥测 schema、`tsconfig.json` 或 `vitest.config.ts`，没有 commit、push 或 deploy。核心零 diff，冻结文件 SHA-256 与本棒开工基线一致。

阻塞不是代码测试失败：

1. HF 主站在当前网络环境连接失败/超时，无法取得真实主站 HTTP 成功响应；mirror 真实 HTTP 200 已取得。
2. Chromium 原生目录选择器依赖操作系统原生交互，当前 headless 自动化不能代替真实用户完成 picker 选择；扫描器权限、递归、上限、跳过规则有严格单测，多文件降级有 Chromium/Firefox 真实 E2E。

因此按第二棒完成标准，不写“全部完成”或“VERIFIED”。

## 1. 环境与浏览器

| 项目 | 实测值 |
| --- | --- |
| OS | Linux 6.6.87.2-microsoft-standard-WSL2 x86_64 |
| Node.js | v18.19.1 |
| npm | 9.2.0 |
| Python | 3.12.3 |
| Playwright | 1.51.1 |
| Chromium | 134.0.6998.35，build 1161 |
| Firefox | 135.0，build 1475 |
| Vitest | 3.2.7 |
| Vite | 6.4.6 |

版本采集命令：`node --version && npm --version && python3 --version && uname -srmo && npx playwright --version && npx playwright install --dry-run chromium firefox`。

## 2. 硬门执行结果

以下命令在最终代码状态下按授权顺序执行；管道使用 `pipefail`，退出码未被 `tee` 掩盖。

| 顺序 | 命令 | 退出码 | 结果 | 原始日志 |
| --- | --- | ---: | --- | --- |
| 1 | `npm run typecheck` | 0 | strict TypeScript 通过 | `test-results/gates/typecheck.log` |
| 2 | `npm test` | 0 | 6 files / 74 tests 通过；核心 42/42 | `test-results/gates/unit.log` |
| 3 | `npm run build` | 0 | 2687 modules，生产构建成功 | `test-results/gates/build.log` |
| 4 | `npx playwright install chromium` | 0 | Chromium 已安装/复用 | `test-results/gates/playwright-install-chromium.log` |
| 5 | `npm run test:e2e` | 0 | Chromium 15/15 + Firefox 15/15 = 30/30 | `test-results/gates/e2e.log` |

补充命令：

| 命令 | 退出码 | 结果 | 证据 |
| --- | ---: | --- | --- |
| `npx playwright install firefox` | 0 | Firefox 135 安装成功；首个 CDN 出现 socket hang up 后自动使用备用下载源成功 | 本报告环境表、双浏览器 E2E 日志 |
| `node_modules/.bin/vite-node tests/hf-live-evidence.ts` | 1 | 证据 JSON 已落盘；因主站真实成功为 BLOCKED，脚本按设计非零退出 | `tests/evidence/hf-live-evidence.json` |
| `curl -L --max-time 30 ...huggingface.co/.../config.json` | 28 | Connection timed out，`http_status=000` | 本报告 HF 章节 |
| `python3 python-probe/vram_telemetry_probe.py --mock-rtx5050 --output tests/evidence/probe-mock-schema.json` | 0 | 完整 schema、4 samples、`1.1.1-mock`；仅 schema smoke，不是真机实测 | `tests/evidence/probe-mock-schema.json`、`test-results/gates/probe-mock-stderr.log` |

Playwright HTML 报告：`playwright-report/index.html`。

## 3. 变更文件清单

### 产品实现

- `src/components/AnimatedNumber.tsx`
- `src/components/ImportModal.tsx`
- `src/components/MemoryBar.tsx`
- `src/components/UnitNote.tsx`
- `src/lib/directoryScanner.ts`
- `src/lib/healPlayback.ts`
- `src/lib/ownedYaml.ts`
- `src/lib/telemetry.ts`
- `src/lib/workbench.tsx`
- `src/pages/HomePage.tsx`
- `src/pages/SandboxPage.tsx`
- `src/pages/SandboxPage.module.css`
- `src/pages/BenchmarkPage.tsx`
- `src/pages/ExportPage.tsx`

### 测试与 QA 配置

- `tests/unit/directoryScanner.test.ts`
- `tests/unit/ownedYaml.test.ts`
- `tests/unit/telemetry.test.ts`
- `tests/unit/healPlayback.test.ts`
- `tests/unit/hfFetch.test.ts`
- `tests/e2e/app.spec.ts`
- `tests/hf-live-evidence.ts`
- `tests/fixtures/train.yaml`
- `tests/fixtures/third-party.yaml`
- `tests/fixtures/config.json`
- `tests/fixtures/oom.log`
- `tests/fixtures/telemetry_wrong_gpu.json`
- `playwright.config.ts`
- `package.json`
- `package-lock.json`

### 证据与交付

- `tests/evidence/hf-live-evidence.json`
- `tests/evidence/probe-mock-schema.json`
- `test-results/gates/*.log`
- `test-results/gates/frozen-sha256.txt`
- `test-results/gates/frozen-core-diff.patch`（0 bytes）
- `playwright-report/index.html`
- `docs/05_DS_CLOSURE_REPORT.md`

## 4. Claim → file:line → command → artifact

### A. P3 功能闭环

| ID | Claim | 实现位置 | 验证命令 | Artifact / 结果 |
| --- | --- | --- | --- | --- |
| A1 | 首页、沙盘、校准页首次 GB 读数就近显示统一单位说明 | `src/components/UnitNote.tsx:3`；`src/pages/HomePage.tsx:173`、`:200`；`src/pages/SandboxPage.tsx:534`、`:550`；`src/pages/BenchmarkPage.tsx:231` | `npm run test:e2e` | `tests/e2e/app.spec.ts:44`；Chromium/Firefox 通过 |
| A2 | 目录 API 递归扫描，支持候选分类、权限、深度/文件/字节上限、跳过目录与权重 | `src/lib/directoryScanner.ts:1`、`:185`；`src/components/ImportModal.tsx:83` | `npm test` | `tests/unit/directoryScanner.test.ts:57`，9/9 |
| A2 | 不支持目录 API 时可见多文件降级；候选逐一选择；问题可见；不上传 | `src/components/ImportModal.tsx:218`、`:232`、`:280`、`:311`、`:327`；`src/lib/directoryScanner.ts:276` | `npm run test:e2e` | `tests/e2e/app.spec.ts:197`；Chromium/Firefox 通过 |
| A2 | 原生 picker 真实用户选择证据 | `src/components/ImportModal.tsx:95` | headless 无法操作原生 picker | **BLOCKED**；没有伪称原生 picker E2E 已通过 |
| A3 | 仅导入带头标记的自产 LLaMA-Factory YAML；未知字段拒绝；1 MiB 上限 | `src/lib/ownedYaml.ts:4`、`:133`、`:138`、`:151` | `npm test` | `tests/unit/ownedYaml.test.ts:93`、`:99`、`:117`，6/6 |
| A3 | 编码字段 round-trip；未编码字段保持当前值；已知生成字段忽略 | `src/lib/ownedYaml.ts:212`；`src/components/ImportModal.tsx:145` | `npm test` + `npm run test:e2e` | `tests/unit/ownedYaml.test.ts:27`；`tests/e2e/app.spec.ts:197` |
| A4 | GPU/model/完整 TrainingConfig 指纹；明确确认后才显示偏差；任一相关字段变化失效 | `src/lib/telemetry.ts:176`、`:254`；`src/lib/workbench.tsx:143`；`src/pages/BenchmarkPage.tsx:194`、`:211` | `npm test` + `npm run test:e2e` | `tests/unit/telemetry.test.ts:53`、`:101`、`:115`；`tests/e2e/app.spec.ts:227` |
| A4 | GPU 名称/容量不一致禁止配对 | `src/lib/telemetry.ts:229`、`:269`；`src/pages/BenchmarkPage.tsx:215` | `npm test` + `npm run test:e2e` | `tests/unit/telemetry.test.ts:86`、`:132`；`tests/e2e/app.spec.ts:245` |
| A4 | 只算理论 `totalReservedPeakGib` 与 `max(samples.maxReservedGib)` 总偏差；不伪造分项 | `src/lib/telemetry.ts:236`；`src/pages/BenchmarkPage.tsx:189`、`:225` | `npm test` | `tests/unit/telemetry.test.ts:151`，8/8 |
| A4 | MOCK 配对后仍显示 MOCK/待真机校准；探针命令生成完整 schema | `src/pages/BenchmarkPage.tsx:47`、`:123`、`:189`、`:261` | `npm run test:e2e` + Python mock schema smoke | `tests/e2e/app.spec.ts:235`；`tests/evidence/probe-mock-schema.json` |
| A5 | 主站→mirror fallback→双失败后显式本地导入 | 冻结核心 `src/core/hf-parser/index.ts:250`；前端未重写公式/解析 | `npm test` | `tests/unit/hfFetch.test.ts:34`，3/3 |
| A5 | 真实主站成功 | `tests/hf-live-evidence.ts:109` | `vite-node tests/hf-live-evidence.ts` + `curl` | **BLOCKED/UNVERIFIED**；主站 fetch failed / curl 28，HTTP 000 |
| A5 | mirror fallback 真实网络证据 | `tests/hf-live-evidence.ts:110` | 同上 | `tests/evidence/hf-live-evidence.json:51`；mirror HTTP 200，归一化字段完整 |
| A5 | 双失败后本地导入降级 | `tests/hf-live-evidence.ts:111` | 同上 | `tests/evidence/hf-live-evidence.json:88`；受控双故障，本地 config 归一化成功 |

### B. P4 动效真实性

| ID | Claim | 实现位置 | 验证命令 | Artifact / 结果 |
| --- | --- | --- | --- | --- |
| B1 | 按 `SurgicalPlan.steps` 逐条应用 `configPatch`，每步由共享 config 触发核心重算 | `src/lib/healPlayback.ts:29`；`src/lib/workbench.tsx:121`；`src/pages/SandboxPage.tsx:219` | `npm test` + `npm run test:e2e` | `tests/unit/healPlayback.test.ts:41`；`tests/e2e/app.spec.ts:91` |
| B2 | 重复点击不重复启动；播放中改参数清陈旧 plan 但保留当前 config；无重复 timer | `src/lib/workbench.tsx:104`、`:117`；`src/pages/SandboxPage.tsx:219`、`:244` | `npm run test:e2e` | `tests/e2e/app.spec.ts:91`、`:130`；双浏览器通过 |
| B2 | 路由离开/卸载取消播放并清理 timer | `src/pages/SandboxPage.tsx:197`、`:208`、`:219` | `npm run test:e2e` | `tests/e2e/app.spec.ts:153`；双浏览器通过 |
| B2 | 参数动画保留瞬时速度，不从旧 target 重启 | `src/components/AnimatedNumber.tsx:16`、`:26` | 静态审查 + E2E 回归 | 源文件 `velocity: motionValue.getVelocity()`；E2E 打断用例通过 |
| B3 | 最终态严格等于 `healedConfig`；回滚恢复 `originalConfig` | `src/lib/healPlayback.ts:50`；`src/lib/workbench.tsx:128`、`:136` | `npm test` + `npm run test:e2e` | `tests/unit/healPlayback.test.ts:118`、`:124`；`tests/e2e/app.spec.ts:117`、`:123` |
| B4 | MemoryBar 仅 `scaleX/x/FLIP`，不动画 width/height/left/top | `src/components/MemoryBar.tsx:22`、`:38`、`:47`、`:77` | 静态 Grep + E2E | 无动画尺寸/位置属性命中；`data-transform-only="scaleX-x-flip"` |
| B5 | reduced-motion 直接到最终态，手术账单完整 | `src/pages/SandboxPage.tsx:244`；`src/lib/workbench.tsx:128` | `npm run test:e2e` | `tests/e2e/app.spec.ts:173`；双浏览器通过 |
| B6 | 全项目弹簧仅 `{420,32}` 与 `{380,30,mass:0.9}` | `src/components/AnimatedNumber.tsx:24`；`src/components/MemoryBar.tsx:22`；`src/components/Navbar.tsx:23` | 静态 Grep `stiffness` | 无第三种弹簧 |
| B7 | 滑块 0ms 直驱，无 transition/debounce | `src/pages/SandboxPage.module.css:207`、`:245` | `npm run test:e2e` | `tests/e2e/app.spec.ts:78` 断言 `transition-duration: 0s` 并验证核心重算 |
| B | 播放中 plan 不提前污染导出；完成后四产物按术后 config 生成 | `src/pages/ExportPage.tsx:41`、`:202` | `npm run test:e2e` | `tests/e2e/app.spec.ts:176`；四产物与术后文案通过 |

### C. 测试与证据

| ID | Claim | 实现位置 | 验证命令 | Artifact / 结果 |
| --- | --- | --- | --- | --- |
| C1 | 目录、YAML、指纹/失效、总偏差、播放状态机纯逻辑单测 | `tests/unit/*.test.ts` | `npm test` | 新增 32 项；总计 74/74，核心 42/42 |
| C2 | 三场景黄金值、滑块、顺序、打断、回滚、OOM、四产物、导入、配对失效、移动端、reduced-motion | `tests/e2e/app.spec.ts:44`、`:58`、`:78`、`:91`、`:130`、`:153`、`:176`、`:197`、`:227`、`:252` | `npm run test:e2e` | 15 用例 × Chromium/Firefox = 30/30 |
| C2 | 五路由 WCAG A/AA 自动检查 | `tests/e2e/app.spec.ts:280` | `npm run test:e2e` | axe 双浏览器零 violation |
| C3 | 默认 E2E 不依赖外网 | `tests/e2e/app.spec.ts:265` | `npm run test:e2e` | 双浏览器默认流程外部请求为 0 |
| C4 | 安装 Playwright/axe，添加 `test:e2e` | `package.json:17`、`:29`、`:30` | `npm run test:e2e` | `test-results/gates/e2e.log` |
| C5 | Chromium/Firefox 安装与降级路径实测 | `playwright.config.ts:24` | `npx playwright install chromium firefox` + `npm run test:e2e` | Chromium 134 / Firefox 135；各 15/15 |

## 5. HF 实网取证

取证时间：`2026-11-25T11:41:50.194Z`。
Repo ID：`Qwen/Qwen2.5-7B-Instruct`。
环境：Node v18.19.1，通过冻结核心 `fetchModelSpec` 使用 Node fetch。
只发送公开 repo ID；证据不包含令牌、Cookie 或本机文件内容。

| 场景 | 实际请求 URL | HTTP / 错误 | 结论 |
| --- | --- | --- | --- |
| 主站真实尝试 | `https://huggingface.co/Qwen/Qwen2.5-7B-Instruct/resolve/main/config.json` | Node `fetch failed`，无 HTTP 响应；独立 curl 超时，`http_status=000` | **BLOCKED/UNVERIFIED** |
| 主站失败后的真实 mirror | `https://hf-mirror.com/Qwen/Qwen2.5-7B-Instruct/resolve/main/config.json` | HTTP 200 OK | PASS；核心归一化成功 |
| 受控主站故障后的真实 mirror fallback | 同上；主站为显式注入故障，未发 HTTP 请求 | mirror HTTP 200 OK | PASS；明确不是主站真实 HTTP 失败响应 |
| 受控双故障后本地导入 | 两端均为显式注入故障，未发 HTTP 请求 | 核心抛出 both endpoints 错误；随后本地 `parseLocalConfig` 成功 | PASS；不伪装成网络成功 |

真实 mirror 归一化结果：

```text
modelId=Qwen/Qwen2.5-7B-Instruct
numParams=7615487488
hiddenSize=3584
intermediateSize=18944
numHiddenLayers=28
numAttentionHeads=28
numKeyValueHeads=4
headDim=128
vocabSize=152064
tieWordEmbeddings=false
maxPositionEmbeddings=32768
```

原始脱敏证据：`tests/evidence/hf-live-evidence.json`。单测中的主站 HTTP 200 是 mock，只证明分支逻辑，**没有**被当作实网成功证据。

## 6. 目录扫描证据与限制

已实现并验证：

- 候选：`config.json`、`telemetry_report.json`、`*.yaml/*.yml`、`*.txt/*.log`。
- 深度 ≤6、访问文件 ≤500、单文本 ≤2 MiB、总读取 ≤10 MiB。
- 跳过 `.git`、`node_modules`、`dist`、`.venv`、`venv`、`__pycache__` 与模型权重。
- 权限拒绝、枚举/读取错误、跳过、达到上限都进入可见 issue 列表。
- 多候选全部列出，必须由用户逐项选择；不自动取第一项。
- 目录 API 与多文件降级共用分类和限制；降级路径始终可见。
- 所有读取均在浏览器本地完成，没有上传代码。

证据：

- `tests/unit/directoryScanner.test.ts:57`：9/9，覆盖递归、权限、深度、500、2 MiB、10 MiB、错误和降级路径。
- `tests/e2e/app.spec.ts:197`：Chromium/Firefox 真实 `setInputFiles`，同时传入 YAML 与 OOM 日志，出现两个候选；用户选择 YAML 后显示保留/忽略字段；第三方 YAML 被拒绝。

限制：headless Playwright 不能代替用户操作操作系统原生目录选择器，因此原生 picker 的“真实用户选择”证据记为 **BLOCKED**。没有用 mock handle 冒充原生 picker 成功。

## 7. YAML round-trip

`tests/unit/ownedYaml.test.ts:27` 从核心 `generateArtifacts` 生成 YAML，再通过 `parseOwnedLlamaFactoryYaml` 导入，逐字段验证所有已编码 `TrainingConfig` 字段恢复相等；未编码字段保持当前值。附加覆盖：

- full fine-tuning 与 BOM；
- 第三方/缺头标记拒绝；
- 未知字段拒绝；
- 非法类型和值拒绝；
- 解析前 1 MiB 限制。

结果：单测 6/6；Chromium/Firefox 导入 E2E 均通过。原始日志：`test-results/gates/unit.log`、`test-results/gates/e2e.log`。

## 8. 遥测绑定与失效

- 完整冻结 schema 校验，拒绝缺失字段与负 GiB。
- 指纹覆盖 GPU、model 和全部 `TrainingConfig` 字段；相同输入稳定，任一字段变化失效。
- 用户明确确认前不显示理论峰值/总偏差。
- GPU 归一化名称与 0.05 GiB 容量容差校验；不匹配禁止确认。
- 只计算理论 `totalReservedPeakGib` 与实测 `max(samples.maxReservedGib)` 的总偏差。
- MOCK 配对后仍显示“MOCK · 待真机校准”。
- 页面明确显示“配置由用户确认，探针未携带配置元数据”。

结果：单测 8/8；Chromium/Firefox 配对、配置变化失效、GPU 不匹配 E2E 均通过。

校准页已删除会产出不完整 JSON 的内嵌片段，改为复制仓库完整探针命令 `python-probe/vram_telemetry_probe.py`。Python mock schema smoke 产出完整顶层字段与 4 个 samples；该文件明确为 `1.1.1-mock`，不是真机校准证据。真实 GPU 校准仍待用户设备执行。

## 9. Auto-Heal 与动效证据

- 状态机逐条应用 `configPatch`，并对每步 `beforeGib/afterGib` 与核心重算结果做断言。
- 最终 config 与 `healedConfig` 不一致时抛错，不静默接受。
- 回滚恢复 `originalConfig`。
- 重复点击、播放中改参数、路由离开均不遗留陈旧 plan 或重复 timer。
- reduced-motion 直接完成同一 plan，保留完整手术账单。
- 导出只在 `healStatus === 'complete'` 时使用术后 plan。
- 数字动画使用 `{420,32}` 并携带当前 velocity；MemoryBar 使用 `{380,30,mass:0.9}` 与 layout/FLIP。
- 滑块保持 0ms 直驱。

结果：播放单测 6/6；Chromium/Firefox 顺序、重复点击、打断、路由离开、回滚、reduced-motion、四产物 E2E 全部通过。

## 10. 核心哈希与 42/42

最终 SHA-256：

```text
e4fe39aab0296c0a728452a2a418cfa340130c17336eb6afe1df08c26da6c0a7  src/core/types.ts
e7c42a3d1f0c70e5183086842c06e6e33bd5d3fceefb101280db97ec6ce5c6f4  src/core/constants.ts
720c0d9d681a52515f11c9b0b8a45721aedbf588745eefa1929879e569ac179c  src/core/index.ts
eb84146773e7d5a4f6908ce7724685ad13da4f5e805f367fee884fc605612273  src/core/codegen/index.ts
9f06c98ed576faf241d05fa35f354777c62882d9356ee76459c111ad9f8226cb  src/core/hf-parser/index.ts
f22c40e7d332f9cb19605565d70d7d41bdacfb530b6a1a8dd4149e0b13a7bf5c  src/core/oom-diagnostician/index.ts
a764fcf08a918df0cb3e771818c306380d34c3406c725e8c152589a28fcab5be  src/core/physics-engine/index.ts
1887380fe037a69416fef5df569f58f4f16de775c1c8196654b065d4d4103ee8  src/core/presets/gpus.ts
340ecff733e8a91f96d14cf995406dc4cdafc8c076cb192dc14cffce340ca913  src/core/presets/models.ts
14afdaf973085316064ad29c932f553270ccde0939d88372e2452e7fd96c25e5  src/core/__tests__/engine.test.ts
0309dbfeacf72d96d8568435e9121b01fca92cda38d5a16dba66e273af4ec0f7  docs/01_ARCH_CONTRACT.md
125096a90fcb1565875bf29403f3e580fcc0a28f5e68ade27057383166af4cd2  tsconfig.json
a5cfec9e09389322d645456b444a4af0c3dbfab70e26d97c22103eba721212c3  vitest.config.ts
```

`git diff -- src/core docs/01_ARCH_CONTRACT.md vitest.config.ts` 输出 0 bytes；`tsconfig.json` 哈希与本棒开工基线一致。核心测试 42/42，总单测 74/74。证据：`test-results/gates/frozen-sha256.txt`、`test-results/gates/frozen-core-diff.patch`、`test-results/gates/unit.log`。

## 11. 第二棒 R 返修

日期：2026-11-25
授权范围：`docs/08_EXECUTION_PROMPTS.md §1R`，仅处理 B2-R01–R05 与 B2-W01–W04。
返修状态：**FIXED-PENDING-REVIEW**。

本节按总控 `docs/09_BATON2_REVIEW.md` 的 RETURN/BLOCKED 裁决追加，不覆盖第 1–10 节历史。第 8 节的“0.05 GiB 容量容差”和第 9 节的“layout/FLIP”描述属于返修前历史；当前实现以本节为准。本轮没有修改 `src/core/**`、`docs/01_ARCH_CONTRACT.md`、遥测 schema、`tsconfig.json`、`vitest.config.ts`，没有删除或弱化测试，没有新增运行时依赖，没有 commit、push 或 deploy。

### 11.1 最终自动门

命令按授权顺序在最终代码状态执行，日志使用 `pipefail` 保存，未被 `tee` 掩盖退出码。

| 顺序 | 命令 | 退出码 | 结果 | Artifact |
| ---: | --- | ---: | --- | --- |
| 1 | `npm run typecheck` | 0 | strict TypeScript 通过 | `test-results/gates/typecheck.log` |
| 2 | `npm test` | 0 | 7 files / 83 tests；核心 42/42 | `test-results/gates/unit.log` |
| 3 | `npm run build` | 0 | 2688 modules，生产构建成功 | `test-results/gates/build.log` |
| 4 | `npm run test:e2e` | 0 | Chromium 20/20 + Firefox 20/20 = 40/40 | `test-results/gates/e2e.log`、`playwright-report/index.html` |

### 11.2 B2-R01：自有 YAML 的 false 语义

- **根因**：冻结导出器在 `flash_attn` / `enable_liger_kernel` 为 false 时省略字段，而旧导入器只在字段存在时写 patch，导致当前 true 值被错误保留。
- **修复**：`src/lib/ownedYaml.ts:199-206` 对带所有权头的 YAML 将缺失 `flash_attn` 恢复为 false，将缺失 `enable_liger_kernel` 恢复为 false；非法 `flash_attn` 仍明确拒绝。未改冻结导出器，未编码字段继续保留当前值。
- **新增测试**：`tests/unit/ownedYaml.test.ts:65` 覆盖当前 true/true 导入 false/false；`:86` 覆盖 full、lora、qlora_4bit、qlora_8bit 全部模式 round-trip。
- **命令与 artifact**：`npm test`；`test-results/gates/unit.log`，ownedYaml 8/8。

### 11.3 B2-R02：遥测确认不得静默复活

- **根因**：旧 reducer 在 GPU、model、custom model、patch、heal 与 restore 后保留 `telemetryBinding`；A→B→A 后旧指纹重新相等，旧确认会复活。GPU 容量还被未经授权地放宽到 0.05 GiB。
- **修复**：`src/lib/workbench.tsx:98-162` 在所有硬件、模型、配置、heal 开始、逐步、完成与 restore 变更处立即清空绑定；scenario 与 telemetry 导入原本已清空。`src/lib/telemetry.ts:240` 仅保留 `<= 1e-9` 数值 epsilon。导出纯 reducer/初始状态工厂仅为回归测试提供入口，不改变 UI 状态源。
- **新增测试**：`tests/unit/telemetry.test.ts:126` 覆盖容量 epsilon 正负边界；`:206` 覆盖 A→B→A 后必须重新确认；`:225` 覆盖 GPU/model/custom model/patch/heal/advance/complete/restore 全部分支。`tests/e2e/app.spec.ts:227` 扩展为真实页面 A→B→A。
- **命令与 artifact**：`npm test` + `npm run test:e2e`；`test-results/gates/unit.log`、`test-results/gates/e2e.log:17,37`，telemetry 12/12，双浏览器通过。

### 11.4 B2-R03 / B2-W01：HF 输入边界与迟到响应

- **根因**：旧 UI 只 trim 后直接把用户文本交给冻结核心拼接 URL，本地路径、完整 URL、query 或任意粘贴文本可能外发；请求也没有代次与卸载保护。
- **修复**：新增 `src/lib/huggingFaceRepo.ts:6-20`，只接受公开 `owner/repository`，恰好一段 slash，仅允许名称字符，拒绝 URL、路径、query、空白与额外 slash；owner/repository 分别限制 64/96 字符。`src/pages/SandboxPage.tsx:307-336` 在调用核心前校验，非法输入零 fetch。`:184-207,223` 增加请求 generation、mounted 与路由离开/卸载失效；成功和失败分支都忽略陈旧响应。
- **新增测试**：`tests/unit/huggingFaceRepo.test.ts:4-49` 覆盖合法 ID、URL/本地路径/query/空白/额外 slash/长度边界。`tests/e2e/app.spec.ts:276` 验证非法输入请求数严格为 0，合法输入只请求公开主站 URL；`:319` 延迟响应后导航，返回沙盘仍保持原模型。
- **命令与 artifact**：`npm test` + `npm run test:e2e`；`test-results/gates/unit.log`、`test-results/gates/e2e.log:20-21,40-41`，双浏览器通过。

### 11.5 B2-R04：MemoryBar 速度继承与帧证据

- **根因**：旧实现只有 layout FLIP 与自断言 `data-transform-only`，没有显式可重定向 motion values，E2E 也未采样视觉位置。
- **修复**：`src/components/MemoryBar.tsx:60-67` 为每段创建 `x` / `scaleX` MotionValue；`:107-127` 在重定向前读取 `getVelocity()` 并交给同一反馈弹簧 `{380,30,mass:0.9}`，同时按当前视觉位置重设 transform 起点。capacity 与 overflow 也使用 transform。`:56,92` 尊重 reduced-motion。CSS 只设置 transform origin，没有 width/height/left/top transition。
- **新增测试**：`tests/e2e/app.spec.ts:390-477` 在真实 heal 第一步动画未结束时点击“停止并还原”，连续采样 2 秒 `requestAnimationFrame` 帧，断言 transform 非 none、CSS transition 为 0s、每帧视觉左位移小于轨道宽度 25%、computed width 仅有离散目标值且 height 不变，并附加 `memory-bar-frame-evidence.json`。原最终态等于 `healedConfig`、回滚与 reduced-motion 用例继续通过。
- **命令与 artifact**：`npm run test:e2e`；`test-results/gates/e2e.log:23,43`，`playwright-report/index.html` 中的帧附件；全项目仍只有 `{420,32}` 与 `{380,30,mass:0.9}` 两种弹簧。

### 11.6 B2-R05：圆角红线

- **根因**：`--radius-xl` 为 20px，被导入弹窗和 HF 弹窗使用，突破弹窗 ≤16px；产品卡上限为 ≤14px。
- **修复**：`src/styles/tokens.css:49` 将 `--radius-xl` 改为 16px。`src/components/ImportModal.module.css:16` 与 `src/pages/SandboxPage.module.css:901` 继续使用同一 token；产品卡使用已有的 `--radius-lg: 14px`，见 `src/pages/HomePage.module.css:117,304`。
- **新增测试**：`tests/e2e/app.spec.ts:362-388` 读取导入弹窗、HF 弹窗和代表产品卡的 computed `border-top-left-radius`，分别断言 ≤16px、≤16px、≤14px。
- **命令与 artifact**：`npm run test:e2e`；`test-results/gates/e2e.log:22,42`，双浏览器通过。

### 11.7 同轮警告

- **B2-W01**：HF 请求代次、mounted、路由离开与陈旧响应保护已完成，见 11.4。
- **B2-W02**：`src/lib/telemetry.ts:10-16` 新增 2 MiB 上限，`src/pages/BenchmarkPage.tsx:90` 在 `file.text()` 前拒绝超限文件；`:137-139` 要求带宽为 finite 且 ≥0 或 null。测试见 `tests/unit/telemetry.test.ts:61,86` 与 `tests/e2e/app.spec.ts:260`，覆盖 null、0、正数、负数、Infinity、非数字与 2 MiB 边界。
- **B2-W03**：`tests/hf-live-evidence.ts:12-16,125-127` 动态采集 Node version/platform/architecture。已重新生成 `tests/evidence/hf-live-evidence.json:2-8`；采集时间 `2026-11-25T12:37:02.421Z`，环境为 Node v18.19.1 / linux / x64。
- **B2-W04**：`.gitignore:5-6` 新增 `test-results/` 与 `playwright-report/`。

HF 证据命令 `node_modules/.bin/vite-node tests/hf-live-evidence.ts` 仍按设计以退出码 1 结束：主站真实请求 `fetch failed`、无 HTTP 响应，mirror 真实 HTTP 200，受控双故障后本地导入成功。原始 JSON 已落盘，stderr 为 `test-results/gates/hf-live-stderr.log`。该非零退出是 BL-01 环境阻塞，不是被掩盖的测试失败。

### 11.8 冻结哈希与核心 42/42

13 项冻结 SHA-256 与第 10 节开工基线逐行一致；核心/契约/Vitest diff 为 0 bytes。

```text
eb84146773e7d5a4f6908ce7724685ad13da4f5e805f367fee884fc605612273  src/core/codegen/index.ts
e7c42a3d1f0c70e5183086842c06e6e33bd5d3fceefb101280db97ec6ce5c6f4  src/core/constants.ts
9f06c98ed576faf241d05fa35f354777c62882d9356ee76459c111ad9f8226cb  src/core/hf-parser/index.ts
720c0d9d681a52515f11c9b0b8a45721aedbf588745eefa1929879e569ac179c  src/core/index.ts
f22c40e7d332f9cb19605565d70d7d41bdacfb530b6a1a8dd4149e0b13a7bf5c  src/core/oom-diagnostician/index.ts
a764fcf08a918df0cb3e771818c306380d34c3406c725e8c152589a28fcab5be  src/core/physics-engine/index.ts
1887380fe037a69416fef5df569f58f4f16de775c1c8196654b065d4d4103ee8  src/core/presets/gpus.ts
340ecff733e8a91f96d14cf995406dc4cdafc8c076cb192dc14cffce340ca913  src/core/presets/models.ts
14afdaf973085316064ad29c932f553270ccde0939d88372e2452e7fd96c25e5  src/core/__tests__/engine.test.ts
e4fe39aab0296c0a728452a2a418cfa340130c17336eb6afe1df08c26da6c0a7  src/core/types.ts
0309dbfeacf72d96d8568435e9121b01fca92cda38d5a16dba66e273af4ec0f7  docs/01_ARCH_CONTRACT.md
125096a90fcb1565875bf29403f3e580fcc0a28f5e68ade27057383166af4cd2  tsconfig.json
a5cfec9e09389322d645456b444a4af0c3dbfab70e26d97c22103eba721212c3  vitest.config.ts
```

Artifact：`test-results/gates/frozen-sha256.txt`、`test-results/gates/frozen-core-diff.patch`（0 bytes）、`test-results/gates/unit.log`（核心 42/42，总单测 83/83）。

### 11.9 保持阻塞的环境项与复验请求

- **BL-01 HF 主站**：当前网络仍无主站 HTTP 成功响应，保持 **UNVERIFIED/PENDING**；mirror HTTP 200 不冒充主站成功。
- **BL-02 原生目录 picker**：headless Playwright 仍不能替代真实用户完成 OS 原生选择，保持 **PENDING**；扫描器单测与多文件降级 E2E 不冒充原生 picker 证据。

本轮状态固定为 **FIXED-PENDING-REVIEW**，等待总控与原审查者复验；不自报 VERIFIED。

## 12. BLOCKED 项与总控裁决请求

| ID | 状态 | 精确原因 | 需要的最小外部条件 |
| --- | --- | --- | --- |
| BL-01 | BLOCKED/UNVERIFIED | HF 主站 Node fetch failed，curl 30 秒超时，HTTP 000 | 可访问 `huggingface.co` 的网络，或总控接受 mirror 实网 + 主站 mock 分支测试作为环境降级证据 |
| BL-02 | BLOCKED | headless 自动化无法完成真实原生目录 picker 选择 | 一次允许操作原生选择器的人工 Chromium 会话，或总控接受“扫描器严格单测 + 降级真实 E2E”作为环境降级证据 |
| LIM-01 | 已知限制，非本棒代码失败 | 没有真实 GPU 遥测；MOCK 不是真机校准 | 用户在训练设备运行完整探针并导入；仍须明确确认配置绑定 |
| LIM-02 | 已知限制 | Firefox 安装首个 CDN socket hang up | 已自动备用下载成功，不阻塞 |

不需要修改核心、schema、严格类型、硬门或依赖范围。下一棒按完成标准暂不进入正式 QA 关闭流程；代码可先供总控静态复核，待上述两项环境证据作出裁决。

## 13. v2 棒 A：止血、R04 收口与一屏手术台

日期：2026-11-26
授权范围：`docs/08_EXECUTION_PROMPTS.md §7` 棒 A。
交接状态：**FIXED-PENDING-REVIEW**。

本节只记录棒 A；未进入棒 B/C。没有修改 `src/core/**`、`docs/01_ARCH_CONTRACT.md`、`docs/02`、`docs/03`、`docs/08`、`docs/09`、`tsconfig.json`、`vitest.config.ts` 或 CI，没有新增依赖，没有 commit、push、deploy，也没有删除或弱化既有 E2E、黄金值、`data-testid`、ARIA 或硬阈值。

### 13.1 最终自动门

命令在最终产品代码状态执行，日志使用 `pipefail`，退出码未被 `tee` 掩盖。

| 顺序 | 命令 | 退出码 | 结果 | Artifact |
| ---: | --- | ---: | --- | --- |
| 1 | `npm run typecheck` | 0 | strict TypeScript 通过 | `docs/07_v2_evidence/logs/typecheck.log` |
| 2 | `npm test` | 0 | 8 files / 96 tests；核心 42/42；diagnosticAdvice 8/8；healPlayback 11/11 | `docs/07_v2_evidence/logs/unit.log` |
| 3 | `npm run build` | 0 | 2689 modules，生产构建成功 | `docs/07_v2_evidence/logs/build.log` |
| 4 | `npm run test:e2e` | 0 | Chromium 22/22 + Firefox 22/22 = 44/44 | `docs/07_v2_evidence/logs/e2e.log`、`playwright-report/index.html` |
| 5 | `npx playwright test tests/e2e/app.spec.ts --grep "real playback parameter patch" --repeat-each=3` | 0 | Chromium 3/3 + Firefox 3/3，零失败 | `docs/07_v2_evidence/logs/r04-restored-repeat3.log` |
| 6 | 恢复两处 velocity 后重跑同一 R04 双浏览器用例 | 0 | Chromium/Firefox 均通过；源码哈希与变异前逐字一致 | `docs/07_v2_evidence/logs/r04-restored-final.log`、`pre-mutation-sha256.txt` |

### 13.2 变更文件

- `src/components/MemoryBar.tsx`、`src/components/MemoryBar.module.css`
- `src/lib/diagnosticAdvice.ts`（新增）、`src/lib/healPlayback.ts`、`src/lib/workbench.tsx`
- `src/pages/SandboxPage.tsx`、`src/pages/SandboxPage.module.css`、`src/styles/global.css`
- `tests/unit/diagnosticAdvice.test.ts`（新增）、`tests/unit/healPlayback.test.ts`、`tests/e2e/app.spec.ts`
- `docs/05_DS_CLOSURE_REPORT.md`、`docs/07_v2_evidence/**`

### 13.3 A1：R04 产品与采样根因

**产品根因**：旧重定向没有明确持有并停止旧控制器，且在写入补偿 transform 后停止控制器可能覆盖刚保存的速度/几何；React 提交新 CSS 几何时，motion value 的 transform 还可能晚一个提交步，暴露旧 `scaleX`。

**修复**：`src/components/MemoryBar.tsx:67-69` 显式持有控制器与分段 DOM；`:91-180` 在重定向前读取 `x`/`scaleX` 的 `getVelocity()`，先停止旧控制器，再按当前视觉几何计算补偿值；`:101-105` 同步写入 transform，避免新 CSS 宽度搭配旧 scale；`:145-160` 将两个实测速度分别交给同一 `{380,30,mass:0.9}` 弹簧。unmount 在 `:81-89` 停止全部控制器。

**测试根因**：MutationObserver 在同一虚拟时间戳先记录旧几何、再记录新几何；原实现选择“下一时间戳”会选中尚未运动的重复帧。弹簧启动初期加速度又使稀疏多帧线性拟合低估瞬时速度。

**采样修复**：`tests/e2e/app.spec.ts:419-427` 使用 Playwright 虚拟时钟推进真实 rAF/弹簧，并用 3200px 测试轨道放大真实位移；`:480-486` 在第五个实测运动帧后通过原生 input setter + `input/change` 修改序列长度，保留真实播放 patch/cancel 路径；`:528-544` 选择取消后首个几何实际变化的后续帧；`:583-599` 用最后两个不同运动帧估计相邻区间速度。`tolerancePx=12`、`leftVelocity > 10`、`widthVelocity > 1`、五分段 left/width 连续性、CSS transition/animation 断言均未降低或删除。

| 验证 | 退出码 | 实测 | Artifact |
| --- | ---: | --- | --- |
| 变异前 Chromium 基线 | 1 | 复现旧失败，最大 left/width 误差约 83/93px，速度前置断言失败 | `docs/07_v2_evidence/logs/r04-baseline-chromium.log` |
| 产品修复后双浏览器 repeat-each=3 | 0 | 6/6；最坏 left 误差 6.864px，width 误差 10.514px，均 ≤12px | `docs/07_v2_evidence/logs/r04-restored-repeat3.log` |
| 临时将 `xVelocity` 交接改为 `0` | 1 | Chromium/Firefox 均因 left 连续性失败；最大 left 误差 145.600/139.733px | `docs/07_v2_evidence/logs/r04-mutation-x-velocity.log` |
| 临时将 `scaleVelocity` 交接改为 `0` | 1 | Chromium/Firefox 均因 width 连续性失败；最大 width 误差 163.540/157.616px | `docs/07_v2_evidence/logs/r04-mutation-scale-velocity.log` |
| 两行逐字恢复后 | 0 | 双浏览器通过；`sha256sum -c pre-mutation-sha256.txt` 两项均 OK | `docs/07_v2_evidence/logs/r04-restored-final.log`、`pre-mutation-sha256.txt` |

R04 测试在 `tests/e2e/app.spec.ts:625-635` 附加 `memory-bar-frame-evidence.json`，包含原始帧、速度、预测/实际位置与最大误差；完整 E2E HTML 报告保留该附件。

### 13.4 A2–A6：Claim → file:line → command → artifact

| ID | Claim | 实现位置 | 验证 | Artifact / 结果 |
| --- | --- | --- | --- | --- |
| A2 | 动态建议只取核心 `previewPlan.steps[0].actionName/savedGib`、当前 config、真实 headroom 与 bottleneck；已生效开关不重复建议，空步骤不虚构修复 | `src/lib/diagnosticAdvice.ts:83-120`；`src/pages/SandboxPage.tsx:294`、`:652-665` | `npm test` | `tests/unit/diagnosticAdvice.test.ts:27-108`，8/8；`docs/07_v2_evidence/logs/unit.log` |
| A3 | 轨道统一裁切；tooltip 在裁切层外；overflow 为 4px 斜纹警戒冠并使用极淡 rgba 底/边框；无溢出时不派发无效弹簧 | `src/components/MemoryBar.module.css:11-25`、`:63-79`、`:112-130`；`src/components/MemoryBar.tsx:168-178`、`:210`、`:265-285` | `npm run test:e2e` | `tests/e2e/app.spec.ts:673-701`；`sandbox-1280x800.png`；双浏览器通过 |
| A4 | 播放中主按钮使用 `Activity`；`RotateCcw` 仅用于 healed 主按钮与 stop；删除过时“本棒不加动效”注释 | `src/pages/SandboxPage.tsx:725-789`；`src/styles/global.css:1-79` | 静态检索 + `npm run test:e2e` | 源码无过时注释；既有播放/回滚/reduced-motion E2E 全绿 |
| A4 | 修正报告重复 `## 11.` 编号并保留历史 | `docs/05_DS_CLOSURE_REPORT.md:261`、`:353` | 静态检查 | 当前章节编号连续为 1–13 |
| A5 | ≥1080px 紧凑头部、292px 参数栏、自动换行 timeline，主要控件在 1280×800 首屏内 | `src/pages/SandboxPage.module.css:1108-1237`；`src/pages/SandboxPage.tsx:346-425` | `npm run test:e2e` | `tests/e2e/app.spec.ts:673-692` 对 3 滑块、4 开关、readout、heal button 逐一断言 `y+height<=800`；截图 `docs/07_v2_evidence/sandbox-1280x800.png` 为 1280×800 |
| A5 | 移动端无横向溢出 | `src/pages/SandboxPage.module.css:1239-1260` | `npm run test:e2e` | `tests/e2e/app.spec.ts:703-714` 覆盖五路由，双浏览器通过 |
| A6 | 新增 `paused` 状态与纯 `pause/resume/step`；单步只应用一个 `SurgicalStep`，暂停不推进，参数变化/离开清理陈旧计划 | `src/lib/healPlayback.ts:3-78`；`src/lib/workbench.tsx:134-183`；`src/pages/SandboxPage.tsx:214-239` | `npm test` | `tests/unit/healPlayback.test.ts:154-216`，覆盖 pause/resume/single-step/duplicate/change/unmount/restore；healPlayback 11/11 |
| A6 | idle 预演核心步骤；pending/active/paused/completed 真实点亮；目标参数有 600ms 边框、文字与 `aria-describedby` | `src/pages/SandboxPage.tsx:105-112`、`:132-139`、`:427-429`、`:667-704`；`src/pages/SandboxPage.module.css:1000-1106` | `npm run test:e2e` | `tests/e2e/app.spec.ts:638-671`，双浏览器通过 |
| A6 | 新增 pause/step 控件并保留 stop 原语义；默认仍自动播放 | `src/pages/SandboxPage.tsx:748-789` | `npm run test:e2e` | `tests/e2e/app.spec.ts:91-153`、`:638-671`；全量 44/44 |
| A6 | reduced-motion 仍直接得到 `healedConfig`，步骤、账单与四产物完整 | `src/pages/SandboxPage.tsx:264-273`；`src/lib/healPlayback.ts:74-78` | `npm test` + `npm run test:e2e` | `tests/unit/healPlayback.test.ts:83-95`；`tests/e2e/app.spec.ts:176-197`，双浏览器通过 |

### 13.5 冻结哈希与核心测试

13 项 SHA-256 与开工基线逐行一致；`git diff -- src/core docs/01_ARCH_CONTRACT.md vitest.config.ts` 为 **0 bytes**。`tsconfig.json` 哈希保持 `125096a90fcb1565875bf29403f3e580fcc0a28f5e68ade27057383166af4cd2`，严格选项与既有 `jsx: react-jsx` 未改。

```text
86ef34d3223d2f66846cf278fb97ac057538fa1d4f750d2d2e7fb27336313f56  package.json
e4fe39aab0296c0a728452a2a418cfa340130c17336eb6afe1df08c26da6c0a7  src/core/types.ts
e7c42a3d1f0c70e5183086842c06e6e33bd5d3fceefb101280db97ec6ce5c6f4  src/core/constants.ts
720c0d9d681a52515f11c9b0b8a45721aedbf588745eefa1929879e569ac179c  src/core/index.ts
eb84146773e7d5a4f6908ce7724685ad13da4f5e805f367fee884fc605612273  src/core/codegen/index.ts
9f06c98ed576faf241d05fa35f354777c62882d9356ee76459c111ad9f8226cb  src/core/hf-parser/index.ts
f22c40e7d332f9cb19605565d70d7d41bdacfb530b6a1a8dd4149e0b13a7bf5c  src/core/oom-diagnostician/index.ts
a764fcf08a918df0cb3e771818c306380d34c3406c725e8c152589a28fcab5be  src/core/physics-engine/index.ts
1887380fe037a69416fef5df569f58f4f16de775c1c8196654b065d4d4103ee8  src/core/presets/gpus.ts
340ecff733e8a91f96d14cf995406dc4cdafc8c076cb192dc14cffce340ca913  src/core/presets/models.ts
14afdaf973085316064ad29c932f553270ccde0939d88372e2452e7fd96c25e5  src/core/__tests__/engine.test.ts
0309dbfeacf72d96d8568435e9121b01fca92cda38d5a16dba66e273af4ec0f7  docs/01_ARCH_CONTRACT.md
125096a90fcb1565875bf29403f3e580fcc0a28f5e68ade27057383166af4cd2  tsconfig.json
a5cfec9e09389322d645456b444a4af0c3dbfab70e26d97c22103eba721212c3  vitest.config.ts
```

Artifact：`docs/07_v2_evidence/logs/frozen-sha256.txt`、`frozen-core-diff.patch`（0 bytes）、`unit.log`（核心 42/42，总单测 96/96）。新增源码检索无 `any`、`@ts-ignore`、`@ts-expect-error`；全项目弹簧仍只有 `{420,32}` 与 `{380,30,mass:0.9}`。

### 13.6 环境与未闭环项

本轮命令实际环境为 Node `v18.19.1`、npm `9.2.0`、Python `3.12.3`、Linux `6.6.87.2-microsoft-standard-WSL2 x86_64`、Playwright `1.51.1`、Chromium `134.0.6998.35`、Firefox `135.0`。采集 artifact：`docs/07_v2_evidence/logs/environment.txt`。

- **BL-01 HF 主站**：保持 `UNVERIFIED/PENDING`；本棒未触发 HF 拉取，不以历史 mirror 或 mock 冒充主站成功。
- **BL-02 原生目录 picker**：保持 `PENDING`；本棒未把 headless 文件输入或 mock handle 冒充真实 OS picker。
- **真实 GPU 校准**：保持环境待办；MOCK 仍明确标识，不冒充真机数据。

本棒状态固定为 **FIXED-PENDING-REVIEW**，等待总控/独立审查复验。**不请求自行进入棒 B**；棒 A 交付后停止。

## 14. v2 棒 A-R1：动态建议、tooltip 边界与组合手术目标定向返修

日期：2026-11-26
授权范围：`docs/08_EXECUTION_PROMPTS.md §8` 棒 A-R1，只关闭 `V2-A-R01–R03`。
交接状态：**FIXED-PENDING-REVIEW**。

本节保留第 13 节及此前历史。未进入棒 B；未修改 `src/core/**`、`docs/01`、`docs/02`、`docs/03`、`docs/08`、`docs/09`、`tsconfig.json`、`vitest.config.ts` 或 CI，未新增依赖，未 commit/push/deploy。既有 R04 的 12px 容差、速度前置、五段连续性、ARIA、testid 与黄金值均未降低。

### 14.1 修复前复现

三项均先新增回归并在未修改产品源码时执行，失败日志使用 `pipefail`，退出码未被 `tee` 掩盖。

| Finding | 修复前实测 | Artifact |
| --- | --- | --- |
| V2-A-R01 | 8G + Qwen2.5-14B + QLoRA/FA2/fused CE/expandable 已开、optimizer 仍为 `adamw_32bit`；核心首步 patch 只有 `optimizer`，建议却显示“优先执行：4-bit 量化，预计省 0.64 GB”。组合 mode+optimizer patch 也只显示首项。 | `docs/07_v2_evidence/logs/a-r1-r01-baseline.log` |
| V2-A-R02 | 五段逐项悬停在 1280×800 与 390×844 均出现中心偏位；桌面 gradopt tooltip 右缘 1291.95px、`scrollWidth=1292`，移动端 gradopt 右缘 417.81px、`scrollWidth=418`，并有多段越过轨道。 | `docs/07_v2_evidence/logs/a-r1-r02-baseline.log` |
| V2-A-R03 | 32K、expandable 关闭、batch=2 的真实计划中：S2 漏 `expandableSegments`，S4 漏 `optimizer`，S5 漏 `gradAccumSteps`；三者均无 target/ARIA/文字，timeline 只显示组合动作的首项。 | `docs/07_v2_evidence/logs/a-r1-r03-baseline.log` |

### 14.2 Finding → 修复 → 回归

| ID | 产品修复 | 回归与结果 |
| --- | --- | --- |
| V2-A-R01 | `src/lib/diagnosticAdvice.ts:107-131` 提取 `configPatch` 的实际字段与值；`:144-165` 先按当前 config 过滤已生效字段，再为每个真实变更生成 label/hint/category。optimizer-only 显示“分页优化器”，mode+optimizer 显示“4-bit 量化 + 分页优化器”；节省值仍取核心 `first.savedGib`。 | `tests/unit/diagnosticAdvice.test.ts:102-135` 覆盖 optimizer-only 与组合 patch；原有已开启模式、安全区、空计划、核心节省值测试全部保留。`docs/07_v2_evidence/logs/a-r1-r01-regression.log`：10/10。 |
| V2-A-R02 | `src/components/MemoryBar.tsx:184-196` 将中心改为“悬停项之前宽度和 + 悬停项宽度的一半”；`:198-227` 测量轨道与 tooltip 宽度，把像素中心钳制在轨道内并监听尺寸变化；`:303-306` 使用像素 left，避免把像素值当百分比。tooltip 仍在裁切层外，垂直行为不变。 | `tests/e2e/app.spec.ts:798-854` 在 1280×800 与 390×844 逐项悬停五段，断言中心等于分段中心或边界钳制值、轨道/视口边界、`scrollWidth`。双浏览器 4/4；桌面右缘最大 1207.75px，移动端最大 345px，两种视口均无横向溢出。Artifact：`docs/07_v2_evidence/logs/a-r1-r02-r03-regression.log`。 |
| V2-A-R03 | `src/pages/SandboxPage.tsx:510-517` 为 gradAccum 接入 target；`:544-590` 为 optimizer 与 expandable 接入 600ms 目标边框、可感知“当前手术步骤”文字、`data-surgical-target` 与 `aria-describedby`；`:674`、`:711`、`:919` 的 verdict/timeline/账单统一使用由真实 patch 生成的 `describeSurgicalStep`。 | `tests/e2e/app.spec.ts:703-796` 从核心真实计划逐字段检查 S2 Flash+expandable、S4 QLoRA+optimizer、S5 batch+gradAccum 及后续 seqLen；每项都检查 target、ARIA、文字、`animation-duration=0.6s` 与完整组合文案。双浏览器通过，Artifact：`docs/07_v2_evidence/logs/a-r1-r02-r03-regression.log`。 |

### 14.3 R04 复跑与变异杀死

MemoryBar 修改后，R04 使用原有虚拟时钟、真实 rAF、原生 input patch/cancel、12px 容差和速度前置重新执行。

| 验证 | 退出码 | 实测 | Artifact |
| --- | ---: | --- | --- |
| `--repeat-each=3` 双浏览器 | 0 | Chromium 3/3 + Firefox 3/3 = 6/6；六次最坏 left 误差 6.400px、width 误差 9.967px，均 ≤12px | `docs/07_v2_evidence/logs/a-r1-r04-repeat3.log` |
| 临时将 `xVelocity` 交接改为 `0` | 1 | Chromium/Firefox 均因 left 连续性失败；最大 left 误差 134.245/146.883px | `docs/07_v2_evidence/logs/a-r1-r04-mutation-x-velocity.log` |
| 临时将 `scaleVelocity` 交接改为 `0` | 1 | Chromium/Firefox 均因 width 连续性失败；最大 width 误差 159.814/164.017px | `docs/07_v2_evidence/logs/a-r1-r04-mutation-scale-velocity.log` |
| 两行逐字恢复后重跑 | 0 | Chromium/Firefox 均通过；恢复后单次最大 left/width 误差 7.789/11.542px，仍 ≤12px | `docs/07_v2_evidence/logs/a-r1-r04-restored-final.log` |
| 恢复完整性 | 0 | `sha256sum -c a-r1-pre-mutation-sha256.txt`：MemoryBar 与 app.spec 两项均 OK | `docs/07_v2_evidence/a-r1-pre-mutation-sha256.txt` |

### 14.4 最终自动门

| 顺序 | 命令 | 退出码 | 结果 | Artifact |
| ---: | --- | ---: | --- | --- |
| 1 | `npm run typecheck` | 0 | strict TypeScript 通过 | `docs/07_v2_evidence/logs/a-r1-typecheck.log` |
| 2 | `npm test` | 0 | 8 files / 98 tests；核心 42/42；diagnosticAdvice 10/10；healPlayback 11/11 | `docs/07_v2_evidence/logs/a-r1-unit-final.log` |
| 3 | `npm run build` | 0 | 2689 modules，生产构建成功 | `docs/07_v2_evidence/logs/a-r1-build.log` |
| 4 | `npm run test:e2e` | 0 | Chromium 24/24 + Firefox 24/24 = 48/48 | `docs/07_v2_evidence/logs/a-r1-e2e-final.log` |
| 5 | R04 `--repeat-each=3` | 0 | 6/6 | `docs/07_v2_evidence/logs/a-r1-r04-repeat3.log` |
| 6 | 两处 velocity 变异 | 1 | 双浏览器均按预期杀死；恢复后 2/2 | `docs/07_v2_evidence/logs/a-r1-r04-mutation-x-velocity.log`、`a-r1-r04-mutation-scale-velocity.log`、`a-r1-r04-restored-final.log` |

### 14.5 冻结与纪律核验

- 13 项冻结 SHA-256 全部与授权基线一致；核心测试 42/42。
- `git diff -- src/core docs/01_ARCH_CONTRACT.md vitest.config.ts` 为 **0 bytes**，Artifact：`docs/07_v2_evidence/a-r1-frozen-core-diff.patch`。
- `tsconfig.json` SHA-256 仍为 `125096a90fcb1565875bf29403f3e580fcc0a28f5e68ade27057383166af4cd2`，严格选项与 `jsx: react-jsx` 未改。
- 本轮源码与测试未新增 `any`、`@ts-ignore`、`@ts-expect-error`；`git diff --check` 通过。
- 两弹簧 `{420,32}` 与 `{380,30,mass:0.9}`、transform-only 和 reduced-motion 行为保持不变；所有节省值仍来自核心对象。

### 14.6 环境待办与停止点

- **BL-01 HF 主站**：维持 `UNVERIFIED/PENDING`，不以 mirror/mock 冒充主站成功。
- **BL-02 原生目录 picker**：维持 `PENDING`，不以 headless 文件输入冒充真实 OS picker。
- **真实 GPU 校准**：维持环境待办，不冒充真机数据。

本棒只交付 V2-A-R01–R03 的代码与回归证据，状态保持 **FIXED-PENDING-REVIEW**，等待总控及独立审查复验；不请求、不进入棒 B。

## 15. v2 棒 A-R2：窄轨 tooltip 与手术目标自动展开/脉冲重播

日期：2026-11-26
授权范围：`docs/08_EXECUTION_PROMPTS.md §9` 棒 A-R2，只关闭 `V2-A-R02–R03`。
交接状态：**FIXED-PENDING-REVIEW**。

本节保留第 14 节及此前历史。未进入棒 B；未修改 `src/core/**`、`docs/01`、`docs/02`、`docs/03`、`docs/08`、`docs/09`、`vitest.config.ts` 或 CI，未新增依赖，未 commit/push/deploy。`V2-A-R01`、`deriveDiagnosticAdvice` 与既有建议文案回归未改动；既有 1280×800、390×844、ARIA、testid、黄金值和 12px R04 容差均未放宽。

### 15.1 修复前复现

三项回归均先加入测试，并在产品修复前执行；日志使用 `pipefail`，失败退出码未被 `tee` 掩盖。

| Finding | 修复前实测 | Artifact |
| --- | --- | --- |
| V2-A-R02 | 100px 轨道位于 x=353–453；weights tooltip border-box 宽 138px、位于 x=334–472，两侧各越界 19px。 | `docs/07_v2_evidence/logs/a-r2-pre-fix-regressions.log` |
| V2-A-R03 自动展开 | 高级设置折叠时启动 heal，S2 后 `aria-expanded` 仍为 `false`，optimizer/expandable/gradAccum 未挂载。 | `docs/07_v2_evidence/logs/a-r2-pre-fix-regressions.log` |
| V2-A-R03 脉冲重播 | 首个 S6 的 seqLen 脉冲结束后 `getAnimations()` 为 `[]`；切到下一个 S6 后仍为空，同一 class 没有重新播放。 | `docs/07_v2_evidence/logs/a-r2-pre-fix-regressions.log` |

### 15.2 Finding → 修复 → 回归

| ID | 产品修复 | 回归与结果 |
| --- | --- | --- |
| V2-A-R02 | `src/components/MemoryBar.module.css:112-136` 改为 border-box、`width:max-content`、`max-width:100%`、`white-space:normal` 与 `overflow-wrap:anywhere`，不使用 `overflow:hidden`。`src/components/MemoryBar.tsx:202-232` 测量真实轨道和换行后的 tooltip，并由 `ResizeObserver` 持续重测；`:311-314` 以实测轨道宽度设置像素 `max-width`，再按换行后宽度钳制中心。tooltip 仍在裁切层外，五段中心算法与垂直位置不变。 | `tests/e2e/app.spec.ts:970-1037` 新增 100px 五段回归，检查 border-box 宽度、横纵滚动内容、非 hidden overflow、轨道/视口边界和页面 `scrollWidth`。双浏览器五段均为 100px 宽，weights/gradopt/activations/sysfrag 高 50px、logits 高 70px，文字完整可见。既有 `:912-968` 的 1280×800/390×844 断言原样通过。 |
| V2-A-R03 自动展开 | `src/pages/SandboxPage.tsx:300-316` 从当前 `configPatch` 是否含 `gradAccumSteps`、`optimizer`、`expandableSegments` 推导自动展开条件，并在步骤索引变化时展开。三个高级控件保留 target、`aria-describedby="surgical-target-note"`、可见“当前手术步骤”和 600ms CSS 脉冲。 | `tests/e2e/app.spec.ts:798-856` 从折叠状态开始，验证 S2/S4/S5 的 expandable/optimizer/gradAccum 均自动挂载并定向；当前高级步骤仍可手动折叠，下一步切换到高级 patch 时再次自动展开。双浏览器指标均为 `expanded=true`、`mounted=1`、`targeted=true`、`animationDuration=0.6s`。 |
| V2-A-R03 脉冲重播 | `src/pages/SandboxPage.tsx:318-332` 在每次步骤切换时取消目标根节点现有动画，移除 class、强制 reflow、重新加入同一 class；RangeField、ToggleRow、optimizer 根节点由 `:89`、`:132`、`:579` 的 `data-surgical-target-root` 标识。600ms keyframes 与 reduced-motion 全局规则不变。 | `tests/e2e/app.spec.ts:858-908` 等待首个 S6 脉冲结束，确认 `getAnimations=[]`，再单步到下一个 S6，并要求新的 600ms `running` 动画。最终 Chromium 为 `66.686ms → [] → 33.268ms`，Firefox 为 `166.66ms → [] → 83.32ms`。 |
| R04 交互回归 | 自动展开的被动状态更新会触发父组件重渲染；原 MemoryBar 在几何未变化时调用 `stopAnimations()`，误停 S4 进行中的弹簧，使 R04 采样器看不到足够运动帧。`src/components/MemoryBar.tsx:131-146` 将“几何未变化”改为直接返回，不再取消进行中的动画；速度读取、交接、两弹簧和 transform-only 均不变。 | 首轮 6/6 超时失败保留在 `docs/07_v2_evidence/logs/a-r2-r04-repeat3-initial-auto-expand-regression.log`；修复后 R04 单测、`--repeat-each=3`、变异与恢复重跑全部通过。 |

### 15.3 R04 复跑与变异杀死

| 验证 | 退出码 | 实测 | Artifact |
| --- | ---: | --- | --- |
| `--repeat-each=3` 双浏览器 | 0 | Chromium 3/3 + Firefox 3/3 = 6/6；六次最坏 left 误差 2.996px、width 误差 6.169px，均 ≤12px | `docs/07_v2_evidence/logs/a-r2-r04-repeat3.log` |
| 临时将 `xVelocity` 交接改为 `0` | 1 | Chromium/Firefox 均因 left 连续性失败；最大 left 误差 139.712/139.733px | `docs/07_v2_evidence/logs/a-r2-r04-mutation-x-velocity.log` |
| 临时将 `scaleVelocity` 交接改为 `0` | 1 | Chromium/Firefox 均因 width 连续性失败；最大 width 误差 156.392/163.550px | `docs/07_v2_evidence/logs/a-r2-r04-mutation-scale-velocity.log` |
| 两行逐字恢复后重跑 | 0 | Chromium/Firefox 均通过；最大 left/width 误差 2.357/5.350px 与 5.350/8.817px | `docs/07_v2_evidence/logs/a-r2-r04-restored-final.log` |
| 恢复完整性 | 0 | MemoryBar、MemoryBar CSS、SandboxPage、app.spec 四项 SHA-256 均 OK | `docs/07_v2_evidence/a-r2-pre-mutation-sha256.txt`、`docs/07_v2_evidence/logs/a-r2-r04-restoration-sha256.log` |

### 15.4 最终自动门

| 顺序 | 命令 | 退出码 | 结果 | Artifact |
| --- | ---: | ---: | --- | --- |
| 1 | `npm run typecheck` | 0 | strict TypeScript 通过 | `docs/07_v2_evidence/logs/a-r2-typecheck.log` |
| 2 | `npm test` | 0 | 8 files / 98 tests；核心 42/42；diagnosticAdvice 10/10；healPlayback 11/11 | `docs/07_v2_evidence/logs/a-r2-unit-final.log` |
| 3 | `npm run build` | 0 | 2689 modules，生产构建成功 | `docs/07_v2_evidence/logs/a-r2-build.log` |
| 4 | `npm run test:e2e` | 0 | Chromium 27/27 + Firefox 27/27 = 54/54 | `docs/07_v2_evidence/logs/a-r2-e2e-final.log` |
| 5 | R04 `--repeat-each=3` | 0 | 6/6 | `docs/07_v2_evidence/logs/a-r2-r04-repeat3.log` |
| 6 | 两处 velocity 变异 | 1 | 双浏览器均按预期杀死；恢复后 2/2 | `docs/07_v2_evidence/logs/a-r2-r04-mutation-x-velocity.log`、`a-r2-r04-mutation-scale-velocity.log`、`a-r2-r04-restored-final.log` |

### 15.5 冻结与纪律核验

- 冻结清单 14/14 SHA-256 全部通过（含 `package.json`；核心、`docs/01`、`tsconfig.json`、`vitest.config.ts` 共 13 项）；核心测试 42/42。Artifact：`docs/07_v2_evidence/logs/a-r2-frozen-sha256.log`。
- `git diff -- src/core docs/01_ARCH_CONTRACT.md vitest.config.ts` 为 **0 bytes**，Artifact：`docs/07_v2_evidence/a-r2-frozen-core-diff.patch`。
- `tsconfig.json` SHA-256 仍为 `125096a90fcb1565875bf29403f3e580fcc0a28f5e68ade27057383166af4cd2`，严格选项与 `jsx: react-jsx` 未改。
- 本轮修改未新增 `any`、`@ts-ignore`、`@ts-expect-error`；`git diff --check` 通过。
- 两弹簧 `{420,32}` 与 `{380,30,mass:0.9}`、transform-only、reduced-motion 与所有核心派生 VRAM 数值保持不变。

### 15.6 环境待办与停止点

- **BL-01 HF 主站**：维持 `UNVERIFIED/PENDING`，不以 mirror/mock 冒充主站成功。
- **BL-02 原生目录 picker**：维持 `PENDING`，不以 headless 文件输入冒充真实 OS picker。
- **真实 GPU 校准**：维持环境待办，不冒充真机数据。

本棒只交付 V2-A-R02–R03 的代码与回归证据，状态保持 **FIXED-PENDING-REVIEW**，等待总控及独立审查复验；不请求、不进入棒 B。

## 16. v2 棒 B：沙盘 VramChamber3D

日期：2026-11-26
授权范围：`docs/08_EXECUTION_PROMPTS.md §10`；正式放行依据：`docs/09_BATON2_REVIEW.md §9` PASS。
交接状态：**FIXED-PENDING-REVIEW**。

本节保留第 15 节及此前历史。只实现沙盘 `VramChamber3D`，未进入首页 showcase、急救碎片图或棒 C；未修改 `src/core/**`、`docs/01`、`docs/02`、`docs/03`、`docs/08`、`docs/09`、`tsconfig.json`、`vitest.config.ts` 或 CI，未 commit/push/deploy。依赖仅新增 `three` 与 `@types/three`。

### 16.1 空间策略与施工前简报

- 判定：**3D-REQUIRED**，用于表达五层显存高度、容量红线、碎片散布与拆解关系；精确数值和公式继续由 DOM 承担。
- 路线：Vanilla Three.js 引擎类 + React 懒加载壳；默认 2D MemoryBar，保持 1280×800 首屏驾驶舱与低性能回退。
- 技能挂载：`.skills/web3d-pro-max -> /home/fuqiang/projects/web3d-pro-max`；本地技能仅作参考，最终实现以授权契约、代码行为和系统测量为准。
- 施工前产物：`docs/04_SPATIAL_BRIEF.md`，覆盖视觉映射、相机、交互、降级、资源释放、预算与证据方案。

### 16.2 Finding → 实现 → 回归

| 范围 | 实现 | 回归与结果 |
| --- | --- | --- |
| chamberMath | `src/components/VramChamber3D/chamberMath.ts:121-197` 将核心 `VramBreakdown + TrainingConfig` 映射为 `ChamberLayout`；线性区按真实 GiB，超出 1.5×容量后使用授权对数压缩并标记；五层顺序固定，sysfrag 24 实例，QLoRA 程序化网格、paged fraction 托盘、activation 片层与 fused logits 均由核心字段派生。 | `tests/unit/chamberMath.test.ts` 9/9，覆盖 8g、8g-healed、32k、32k-healed、frag、线性/压缩边界、零值、极端溢出、24 碎片、QLoRA、paged、seqLen/FA2 与 fused。 |
| chamberEngine | `src/components/VramChamber3D/chamberEngine.ts` 实现透明 Canvas、Edges/玻璃腔体、0.85 安全环、1.0 顶盖、实例化五层、语义色主题解析、受限 OrbitControls、节流 picking、拆解与重置；`:628` 限制 DPR，`:848` demand loop 静止停止，`:360` IntersectionObserver 离屏暂停，`:962` 真实指标 hook，`:1013` 完整 dispose。几何过渡使用既有 `{380,30,mass:0.9}`。 | Chrome 实测 `fpsMedian=59.880`、`drawCallsPeak=11`、`trianglesPeak=614`、`consoleErrors=0`、`idleRafStarts=0`；原始数据 `docs/07_v2_evidence/b-webgl-metrics/metrics.json`。 |
| React 壳与降级 | `src/pages/SandboxPage.tsx:73` 使用 `React.lazy`；`:690-758` 提供 3D/2D、拆解、重置和 URL viewpoint。`VramChamber3D.tsx:11-78` 做 WebGL2 预检、引擎挂载与 contextlost 回退；`:141-154` 失败时渲染 MemoryBar；`:160-184` 提供五个可 Tab/Enter 的层级按钮并共用公式抽屉。DOM 标签带碰撞避让，移动端隐藏重复容量文字。 | `tests/e2e/chamber.spec.ts` 14/14：懒加载/Suspense、五层键盘公式、front/iso/mobile、双主题、contextlost、reduced-motion、WebGL 禁用、五次路由释放。 |
| 依赖与 chunk | `package.json` 仅新增 `three` 与 `@types/three`；`vite.config.ts:8-10` 将 Three 映射到 `three-vendor`。动态 import 确保首屏不请求 Three。 | 生产网络实测初始 lazy 请求为空；点击 3D 后才请求 `VramChamber3D-*.js` 与 `three-vendor-*.js`。首屏四个 eager JS gzip 合计 **212,541 bytes ≤307,200 bytes**。Artifact：`docs/07_v2_evidence/b-chamber-chunk-network.json`。 |

### 16.3 真实 WebGL 指标与证据

| 指标 | 实测 | 门槛 | 结果 |
| --- | ---: | ---: | --- |
| fpsMedian | 59.880 | ≥55 | PASS |
| drawCallsPeak | 11 | ≤60 | PASS |
| trianglesPeak | 614 | ≤30000 | PASS |
| consoleErrors | 0 | =0 | PASS |
| idleRafStarts | 0 | =0 | PASS |
| renderedFrames / duration | 177 / 3000.0ms | ≥60 帧且 ≥3s | PASS |

- 原始 metrics：`docs/07_v2_evidence/b-webgl-metrics/metrics.json`；日志：`docs/07_v2_evidence/logs/b-webgl-metrics.log`。
- Light/Dark × front/iso/mobile 六张截图：`docs/07_v2_evidence/b-chamber-{light,dark}-{front,iso,mobile}.png`；相机标签坐标与视口记录：`docs/07_v2_evidence/b-chamber-viewpoints.json`。
- 本地 `capture-viewpoints.mjs` 原始输出：`docs/07_v2_evidence/b-viewpoint-captures/`；日志：`docs/07_v2_evidence/logs/b-capture-viewpoints.log`。
- `cli.mjs validate evidence` 返回 `VALID ✓`；日志：`docs/07_v2_evidence/logs/b-evidence-validator.log`。另按 schema 逐字段人工核对，未把结构 validator 当成完整 schema。
- 上游 metrics 脚本在 headless 默认 800×600 下未设置设备视口，舞台落在屏外导致指标等待；本地副本仅增加 `Emulation.setDeviceMetricsOverride` 和 CDP 轮询，采样逻辑未改。该限制已写入 `b-webgl-evidence.json`。

### 16.4 最终自动门

| 顺序 | 命令 | 退出码 | 结果 | Artifact |
| --- | ---: | --- | --- | --- |
| 1 | `npm run typecheck` | 0 | strict TypeScript 通过 | `docs/07_v2_evidence/logs/b-typecheck.log` |
| 2 | `npm test` | 0 | 9 files / 107 tests；核心 42/42；chamberMath 9/9 | `docs/07_v2_evidence/logs/b-unit-final.log` |
| 3 | `npm run build` | 0 | 2697 modules，生产构建成功 | `docs/07_v2_evidence/logs/b-chamber-build.log` |
| 4 | `npm run test:e2e` | 0 | Chromium 34/34 + Firefox 34/34 = 68/68 | `docs/07_v2_evidence/logs/b-e2e-final.log` |
| 5 | R04 `--repeat-each=3` | 0 | 6/6；最坏 left 6.867px、width 10.517px，均 ≤12px | `docs/07_v2_evidence/logs/b-r04-repeat3.log` |
| 6 | WebGL metrics / captures / validator | 0 | 指标达标；三视角与六张主题截图齐全；evidence VALID | `b-webgl-metrics`、`b-viewpoint-captures`、`b-evidence-validator.log` |

本棒未修改 `MemoryBar.tsx` 的速度交接，因此按授权不重复 x/scaleX 变异；既有两弹簧、transform-only、R04 12px 容差与 reduced-motion 均保留。

### 16.5 冻结与纪律核验

- 核心、`docs/01`、`tsconfig.json`、`vitest.config.ts` 共 13 项冻结 SHA-256 全部通过；核心测试 42/42。Artifact：`docs/07_v2_evidence/logs/b-frozen-sha256.log`。
- `git diff -- src/core docs/01_ARCH_CONTRACT.md vitest.config.ts` 为 **0 bytes**，Artifact：`docs/07_v2_evidence/b-frozen-core-diff.patch`。
- `tsconfig.json` SHA-256 仍为 `125096a90fcb1565875bf29403f3e580fcc0a28f5e68ade27057383166af4cd2`，严格选项与 `jsx: react-jsx` 未改。
- `package.json` 依赖名单与授权白名单精确一致；Artifact：`docs/07_v2_evidence/b-package-whitelist.json`。
- 本棒新增源码与测试未新增 `any`、`@ts-ignore`、`@ts-expect-error`；`git diff --check` 通过。
- 未引入 R3F/Drei/postprocessing/GSAP/Tailwind/shadcn/Next/CDN 字体/外部模型或纹理；所有 VRAM 数值与标签仍来自冻结核心或 Workbench 派生状态。

### 16.6 环境待办与停止点

- **Firefox 真实 WebGL**：当前 WSL Firefox 无可用 WebGL 驱动，已通过预检静默回退 MemoryBar；双浏览器降级、公式和五次路由清理通过，但不冒充 Firefox 真实 3D 指标。
- **BL-01 HF 主站**：维持 `UNVERIFIED/PENDING`。
- **BL-02 原生目录 picker**：维持 `PENDING`。
- **真实 GPU 校准**：维持环境待办，不以 SwiftShader 或 headless 指标冒充真机数据。

本棒只交付沙盘 `VramChamber3D`，状态保持 **FIXED-PENDING-REVIEW**，等待总控及独立 QA 复验；不请求、不进入棒 C。

## 17. v2 棒 B-R1：七项阻断定向返修

日期：2026-11-26
授权范围：`docs/08_EXECUTION_PROMPTS.md §11`；依据：`docs/09_BATON2_REVIEW.md §10` RETURN/BLOCKED。
交接状态：**FIXED-PENDING-REVIEW**。

本节保留第 16 节及此前历史。只修 `V2-B-R01–R07`，未进入棒 C；未修改冻结核心、`docs/01/02/03/08/09`、`tsconfig.json`、`vitest.config.ts` 或 CI，未新增依赖，未 commit/push/deploy。

### 17.1 修复前复现

| Finding | 修复前证据 | Artifact |
| --- | --- | --- |
| R01 主题色 | `getPropertyValue('var(--viz-weights)')` 为空，Canvas 无效填充为黑色；现有测试只查容器底色。 | `docs/07_v2_evidence/logs/b-controller-browser-probes.log` |
| R02 边界 | 1.5× 容量处 `geometryHeight=6.4`、`stackTop=6.32`；+1e-6 GiB 后 `geometryHeight≈6.0`。新增三点回归在修复前 2 项失败。 | `docs/07_v2_evidence/logs/b-r1-pre-fix-math.log` |
| R03 触控 | 工具栏按钮高 26px、层级按钮高 43px。 | `docs/07_v2_evidence/logs/b-controller-browser-probes.log` |
| R04 释放 | GridHelper geometry 未登记；现有 E2E 只查 DOM/hook/console。 | `docs/09_BATON2_REVIEW.md §10.1` |
| R05 脚本 | 根目录与 `scripts/` 均无采集/截图脚本。 | `docs/07_v2_evidence/logs/b-r1-pre-fix-script-presence.log` |
| R06 metrics | 离屏调用 1.5 秒仍 `timedOut=true`。 | `docs/07_v2_evidence/logs/b-controller-offscreen-metrics.log` |
| R07 稳定性 | 总控全套 67/68，Firefox 五次路由用例未进入 2D；单项/重复5次通过但不能洗白全套失败。 | `docs/07_v2_evidence/logs/b-controller-e2e.log` |

### 17.2 Finding → 修复 → 回归

| ID | 修复 | 回归与结果 |
| --- | --- | --- |
| V2-B-R01 | `chamberEngine.ts:471-499` 按真实属性名读取 `--viz-*`、`--text-tertiary`、`--danger`、`--success`、`--border-strong`、`--text`；Canvas 探针验证颜色可解析，并以 sRGB 色彩空间写入材质。`:408-424` 提供真实材质颜色 debug hook。 | `tests/e2e/chamber.spec.ts:257-312` 对比 Light/Dark 五层材质与 token；Light 为 `#64748b/#60a5fa/#2dd4bf/#f59e0b/#5f6a7d`，Dark 为 `#94a3b8/#93c5fd/#5eead4/#fcd34d/#8b93a0`。 |
| V2-B-R02 | `chamberMath.ts:136-185` 先按真实总量映射线性栈高，再扣除四个层间 gap；线性/压缩层高都按核心 GiB 比例分配，末层顶面不再多计尾部 gap。 | `tests/unit/chamberMath.test.ts:98-151` 覆盖线性比例、边界−ε/边界/边界+ε、末层顶面和 geometryHeight 连续性；边界两侧均为 6.0，9/9 通过。 |
| V2-B-R03 | `VramChamber3D.module.css:27-44` 层级按钮 `box-sizing:border-box; min-height:44px`；`SandboxPage.module.css:543-550` 工具栏按钮 `min-width/min-height:44px`。碰撞避让间距保持 48px。 | E2E 真实 boundingBox：工具栏 63–68×44px，五层 104×44px；`b-r1-touch-dispose-probe.json` 与 1280×800 首屏回归均通过。 |
| V2-B-R04 | `chamberEngine.ts:218` 登记 `floorGrid.geometry`；`:1098-1142` 释放全部登记 geometry/material、instanced mesh、controls、renderer，并派发真实 `vram-chamber-disposed` 事件。无应用纹理；renderer 内部纹理交回 `renderer.dispose()`。 | `tests/e2e/chamber.spec.ts:314-348` 检查 debug 资源与 dispose 事件；实测 12 geometry、13 material、0 owned texture，GridHelper/controls/renderer 均释放。 |
| V2-B-R05 | 新增 `scripts/collect-webgl-metrics.mjs`、`scripts/capture-viewpoints.mjs`、`scripts/README.md`，使用仓库已有 Playwright，无新依赖；真实设置视口、等待 hook、超时拒绝、读取 renderer.info/rAF、切换主题和视角。 | 脚本存在性 `b-r1-script-presence.log`；重新生成 metrics、六张主题/视角截图和 captures.json；front/iso 相机变换不同，浏览器错误 0。 |
| V2-B-R06 | `chamberEngine.ts:1017-1090` 对 disposed/offscreen 立即 reject，增加可配置超时；离屏/contextlost/unmount 中止采样，恢复 console.error 与 resolve/reject/metricsPromise；FPS 过滤 >250ms 暂停间隔。 | `tests/e2e/chamber.spec.ts:350-401` 覆盖离屏、80ms 超时、卸载；独立 RAF 探针实测静止 0、离屏 0、恢复 1。 |
| V2-B-R07 | `SandboxPage.tsx:82-97,209,241,715` 在懒加载前同步缓存 WebGL2 能力；无驱动 Firefox 不再异步等待组件回退，直接保持 2D。 | Firefox chamber 专项 10/10、五次路由重复 5/5；最终全套 Chromium 37/37 + Firefox 37/37 = 74/74。 |

### 17.3 可复现脚本与真实证据

- metrics：`node scripts/collect-webgl-metrics.mjs 'http://127.0.0.1:4174/?viewpoint=iso#/sandbox?scenario=32k' --out docs/07_v2_evidence/b-r1-webgl-metrics/metrics.json --wait-ms 6000 --timeout-ms 20000 --size 1280x800`。
- 截图：`node scripts/capture-viewpoints.mjs 'http://127.0.0.1:4174/?viewpoint=iso#/sandbox?scenario=32k' --out docs/07_v2_evidence/b-r1-viewpoints --theme both --viewpoints front,iso,mobile`。
- 原始 metrics：`docs/07_v2_evidence/b-r1-webgl-metrics/metrics.json`；日志：`docs/07_v2_evidence/logs/b-r1-webgl-metrics.log`。
- 六张截图与相机/材质记录：`docs/07_v2_evidence/b-r1-viewpoints/`；日志：`docs/07_v2_evidence/logs/b-r1-capture-viewpoints.log`。
- 触控/dispose 原始探针：`docs/07_v2_evidence/b-r1-touch-dispose-probe.json`。
- 独立 RAF 探针：`docs/07_v2_evidence/b-r1-raf-probe.json`，`idle=0 / offscreen=0 / resumed=1`。
- evidence validator：`VALID ✓`，日志：`docs/07_v2_evidence/logs/b-r1-evidence-validator.log`；另按 schema 逐字段人工核对。

| 指标 | 实测 | 门槛 | 结果 |
| --- | ---: | ---: | --- |
| fpsMedian | 59.880 | ≥55 | PASS |
| drawCallsPeak | 11 | ≤60 | PASS |
| trianglesPeak | 614 | ≤30000 | PASS |
| consoleErrors | 0 | =0 | PASS |
| idleRafStarts | 0 | =0 | PASS |
| offscreen RAF / resumed RAF | 0 / 1 | 0 / >0 | PASS |
| renderedFrames / duration | 181 / 3008.6ms | ≥60 帧且 ≥3s | PASS |

### 17.4 最终自动门

| 顺序 | 命令 | 退出码 | 结果 | Artifact |
| --- | ---: | --- | --- | --- |
| 1 | `npm run typecheck` | 0 | strict TypeScript 通过 | `docs/07_v2_evidence/logs/b-r1-typecheck.log` |
| 2 | `npm test` | 0 | 9 files / 107 tests；核心 42/42；chamberMath 9/9 | `docs/07_v2_evidence/logs/b-r1-unit-final.log` |
| 3 | `npm run build` | 0 | 2697 modules；披露 three-vendor 558.08KB 独立懒加载 chunk warning | `docs/07_v2_evidence/logs/b-r1-build-final.log` |
| 4 | `npm run test:e2e` | 0 | Chromium 37/37 + Firefox 37/37 = 74/74 | `docs/07_v2_evidence/logs/b-r1-e2e-final.log` |
| 5 | R04 `--repeat-each=3` | 0 | 6/6；最坏 left 6.867px、width 10.517px | `docs/07_v2_evidence/logs/b-r1-r04-repeat3.log` |
| 6 | Firefox chamber / cycle repeat5 | 0 | 10/10；5/5 | `b-r1-firefox-chamber-suite.log`、`b-r1-firefox-cycle-repeat5.log` |
| 7 | committed metrics/captures/validator | 0 | 指标达标、六图齐全、evidence VALID | `b-r1-webgl-metrics.log`、`b-r1-capture-viewpoints.log`、`b-r1-evidence-validator.log` |

本棒未修改 `MemoryBar.tsx` 速度交接，不重复 x/scaleX 变异；两弹簧、transform-only、R04 12px 容差、reduced-motion 均保留。

### 17.5 冻结、预算与纪律

- 核心、`docs/01`、`tsconfig.json`、`vitest.config.ts` 共 13 项冻结 SHA-256 全部通过；核心 42/42。Artifact：`docs/07_v2_evidence/logs/b-r1-frozen-sha256.log`。
- `git diff -- src/core docs/01_ARCH_CONTRACT.md vitest.config.ts` 为 **0 bytes**，Artifact：`docs/07_v2_evidence/b-r1-frozen-core-diff.patch`。
- `tsconfig.json` SHA-256 仍为 `125096a90fcb1565875bf29403f3e580fcc0a28f5e68ade27057383166af4cd2`，严格选项与 `jsx: react-jsx` 未改。
- package 依赖/devDependencies 与白名单精确一致；Artifact：`docs/07_v2_evidence/b-r1-package-whitelist.json`。
- 首屏四个 eager JS gzip 合计 **212,660 bytes ≤307,200 bytes**；初始 Three/VramChamber 请求为空，点击后才加载独立懒加载 chunk。Artifact：`docs/07_v2_evidence/b-r1-chunk-network.json`。
- 本轮未新增类型 `any`、`@ts-ignore`、`@ts-expect-error`；`git diff --check` 通过。

### 17.6 环境待办与停止点

- **Firefox 真实 WebGL**：当前 WSL 无可用驱动；预检 2D、公式、主题和五次路由清理通过，但不冒充 Firefox 3D 指标。
- **BL-01 HF 主站**：维持 `UNVERIFIED/PENDING`。
- **BL-02 原生目录 picker**：维持 `PENDING`。
- **真实 GPU 校准**：维持环境待办，不以 SwiftShader/headless 指标冒充真机数据。

七项阻断均完成代码、回归与可复现证据，状态保持 **FIXED-PENDING-REVIEW**，等待总控及独立 QA 复验；不请求、不进入棒 C。

## 18. v2 棒 B-R2：3D 首屏 CTA、dispose 变异与 Firefox 脉冲稳定性

日期：2026-11-26
授权范围：`docs/08_EXECUTION_PROMPTS.md §12`；依据：`docs/09_BATON2_REVIEW.md §11` RETURN/BLOCKED。
交接状态：**FIXED-PENDING-REVIEW**。

本节保留第 17 节及此前历史。只修 `V2-B-R08/R09/R10`，未进入棒 C；冻结核心、契约、严格类型、依赖白名单、两弹簧、44×44 触控门与既有断言均未降低。

### 18.1 修复前复现

| Finding | 修复前证据 | Artifact |
| --- | --- | --- |
| V2-B-R08 | 3D 模式 heal 按钮 top=972.7、bottom=1014.7，scrollHeight=1062；新增真实 3D 首屏回归复现 bottom=1014.6875。 | `docs/07_v2_evidence/logs/b-r1-controller-cockpit-probe.log`、`b-r2-pre-fix-cockpit.log` |
| V2-B-R09 | 删除 `geometry.dispose()`、仅保留 Set 记账时旧 dispose E2E 仍通过。 | `docs/07_v2_evidence/logs/b-r1-controller-dispose-mutation.log` |
| V2-B-R10 | 总控全套 73/74，Firefox S6 因 `currentTime<100` 脆弱时序断言失败；专项 repeat5 通过。 | `docs/07_v2_evidence/logs/b-r1-controller-e2e.log`、`b-r1-controller-firefox-pulse-repeat5.log` |

### 18.2 Finding → 根因 → 修改 → 回归

| ID | 根因与修改 | 回归与结果 |
| --- | --- | --- |
| V2-B-R08 | 主 CTA 位于 3D 舞台、图例、verdict、timeline 之后，300px 舞台把 CTA 推到首屏外。`SandboxPage.tsx:700-776` 将 CTA/播放控制/账单入口前置到 readoutCard，`SandboxPage.module.css:640-648` 增加读卡内间距；不缩小触控、不裁切标签。 | `tests/e2e/chamber.spec.ts:257-292` 新增真实 3D 首屏测试；Chrome/Firefox 主 CTA 底部约 370.3px，readout 底部约 385.3px，三个滑块、四个开关、读数与 CTA 全部 ≤800。默认 2D 首屏测试保留并通过。 |
| V2-B-R09 | 旧事件 detail 来自自记 Set，无法证明真实释放。`chamberEngine.ts:420-444` 在真实 floorGrid/普通 geometry、material、controls、renderer 对象上包装 `dispose()` 并计数；新增 `scripts/probe-dispose.mjs` 直接读取调用结果。 | E2E 与脚本均要求 floorGrid/geometry/material/controls/renderer 调用各 1 次、ownedTexture=0。删除普通 `geometry.dispose()` 时实测 `floorGridGeometry=0/geometry=0` 并失败；跳过 floorGrid 调用时实测 `floorGridGeometry=0` 并失败。 |
| V2-B-R10 | `currentTime<100` 在负载下脆弱。`tests/e2e/app.spec.ts:858-929` 记录首次与重播动画 `startTime`，并要求重播 `startTime > firstStartTime` 且 `>= stepRequestedAt - 2ms`；保留 `duration=600`、`playState=running`、`settled=[]`，产品重播逻辑未改。 | Firefox repeat5 5/5；重播 startTime 均晚于步骤请求时间，currentTime 覆盖 67–99ms 仍稳定通过；Firefox chamber 专项 11/11，最终全套 76/76。 |

### 18.3 dispose 直接探针与变异

| 验证 | 退出码 | 实测 | Artifact |
| --- | ---: | --- | --- |
| 提交的 `probe-dispose.mjs` | 0 | floorGrid/geometry/material/controls/renderer 各 1，ownedTexture=0，errors=0 | `docs/07_v2_evidence/b-r2-dispose-probe.json`、`logs/b-r2-dispose-probe.log` |
| 跳过 floorGrid `dispose()` | 1 | 直接调用探针 `floorGridGeometry=0`，测试失败 | `docs/07_v2_evidence/logs/b-r2-dispose-mutation-floor-grid-direct.log` |
| 删除普通 `geometry.dispose()` | 1 | 直接调用探针 `floorGridGeometry=0/geometry=0`，测试失败 | `docs/07_v2_evidence/logs/b-r2-dispose-mutation-geometry-call.log` |
| 两处逐字恢复后 | 0 | E2E 通过；engine/test/script 三项 SHA-256 全部 OK | `docs/07_v2_evidence/logs/b-r2-dispose-restored.log`、`b-r2-dispose-restoration-sha256.log` |
| 恢复基线 | — | `docs/07_v2_evidence/b-r2-pre-dispose-mutation-sha256.txt` | — |

### 18.4 最终自动门

| 顺序 | 命令 | 退出码 | 结果 | Artifact |
| --- | ---: | --- | --- | --- |
| 1 | `npm run typecheck` | 0 | strict TypeScript 通过 | `docs/07_v2_evidence/logs/b-r2-typecheck.log` |
| 2 | `npm test` | 0 | 9 files / 107 tests；核心 42/42 | `docs/07_v2_evidence/logs/b-r2-unit-final.log` |
| 3 | `npm run build` | 0 | 2697 modules；558.08KB three-vendor 独立懒加载 warning 继续披露 | `docs/07_v2_evidence/logs/b-r2-build-final.log` |
| 4 | `npm run test:e2e` | 0 | Chromium 38/38 + Firefox 38/38 = 76/76 | `docs/07_v2_evidence/logs/b-r2-e2e-final.log` |
| 5 | R04 `--repeat-each=3` | 0 | 6/6；最坏 left 6.867px、width 10.517px | `docs/07_v2_evidence/logs/b-r2-r04-repeat3.log` |
| 6 | Firefox S6 repeat5 / chamber | 0 | 5/5；11/11 | `b-r2-firefox-pulse-repeat5.log`、`b-r2-firefox-chamber-suite.log` |
| 7 | metrics / captures / validator | 0 | 59.880 FPS、11 draw calls、614 triangles、errors 0；六图齐全；VALID | `b-r2-webgl-metrics.log`、`b-r2-capture-viewpoints.log`、`b-r2-evidence-validator.log` |

本棒未修改 `MemoryBar.tsx` 速度交接，不重复 x/scaleX 变异。

### 18.5 预算、冻结与纪律

- 核心、`docs/01`、`tsconfig.json`、`vitest.config.ts` 共 13 项冻结 SHA-256 全部通过；核心 42/42。Artifact：`docs/07_v2_evidence/logs/b-r2-frozen-sha256.log`。
- `git diff -- src/core docs/01_ARCH_CONTRACT.md vitest.config.ts` 为 **0 bytes**，Artifact：`docs/07_v2_evidence/b-r2-frozen-core-diff.patch`。
- `tsconfig.json` SHA-256 仍为 `125096a90fcb1565875bf29403f3e580fcc0a28f5e68ade27057383166af4cd2`。
- package 依赖/devDependencies 与白名单精确一致；Artifact：`docs/07_v2_evidence/b-r2-package-whitelist.json`。
- 首屏四个 eager JS gzip 合计 **212,646 bytes ≤307,200 bytes**；初始无 Three/VramChamber 请求，点击后加载独立懒加载 chunk。Artifact：`docs/07_v2_evidence/b-r2-chunk-network.json`。
- 本轮未新增类型 `any`、`@ts-ignore`、`@ts-expect-error`；`git diff --check` 通过。

### 18.6 环境待办与停止点

- **Firefox 真实 WebGL**：当前 WSL 无可用驱动，只记录预检降级，不冒充真实 3D 指标。
- **BL-01 HF 主站**：维持 `UNVERIFIED/PENDING`。
- **BL-02 原生目录 picker**：维持 `PENDING`。
- **真实 GPU 校准**：维持环境待办。

三项阻断均完成代码、直接探针/变异、回归与证据，状态保持 **FIXED-PENDING-REVIEW**，等待总控及独立 QA 复验；不请求、不进入棒 C。

## 19. v2 棒 C：首页 showcase、急救碎片图与全链路封口

日期：2026-11-27
状态：**FIXED-PENDING-REVIEW**

本节按 `docs/09_BATON2_REVIEW.md` §12 的放行只执行 `docs/08_EXECUTION_PROMPTS.md` §13 的棒 C。未修改 `backend/`、后端契约/提示词、`src/core/**`、`docs/01/02/03/08/09`、`tsconfig.json`、`vitest.config.ts` 或 CI；未新增依赖，未 commit、push 或 deploy。

### 19.1 实现与回归

| 范围 | 实现 | 回归与 artifact |
| --- | --- | --- |
| C1 首页本地预览 | `src/pages/HomePage.tsx:47` 以 2K/8K/32K 本地组合 `computeVramBreakdown + solveAutoHeal`；`src/pages/HomePage.tsx:119` 用 `useMemo` 隔离首页状态，不调用全局 `patchConfig` | `tests/e2e/showcase.spec.ts:39` 验证三档核心数值、优化前后与沙盘隔离；`docs/07_v2_evidence/logs/c-e2e.log` |
| C1 3D/2D showcase | `src/pages/HomePage.tsx:24` 懒加载；`src/pages/HomePage.tsx:264` 以 280px 固定舞台消除懒加载 CLS；`src/components/VramChamber3D/VramChamber3D.tsx:33` 增加 `mode="showcase"` | `tests/e2e/showcase.spec.ts:67` 验证懒加载、MemoryBar 兜底、WebGL 失败降级与路由卸载；`tests/e2e/showcase.spec.ts:120` 验证移动端/reduced-motion 默认 2D |
| C2 急救碎片图 | `src/components/FragmentationMap.tsx:24` 使用纯 SVG/CSS + Framer Motion；`src/components/FragmentationMap.tsx:63` 申请轨道与 `src/components/FragmentationMap.tsx:72` 请求块按 `tried/capacity` 缩放；`src/components/FragmentationMap.tsx:151` 明确“当前探针未提供最大连续空闲指标” | `tests/e2e/showcase.spec.ts:134` 验证核心解析比例、无虚构连续空闲字段与修复跳转；`src/pages/DiagnosePage.tsx:259` 接入真实诊断 |
| C4 触控与键盘 | `src/components/Navbar.module.css:19`、`src/pages/SandboxPage.module.css:145`、`src/pages/HomePage.module.css:151`、`src/pages/ExportPage.module.css:193`、`src/pages/BenchmarkPage.module.css:282` 将可见交互目标统一到至少 44×44px；`src/components/Navbar.tsx:66` 补导入按钮可访问名称；`src/pages/BenchmarkPage.tsx:277` 与 `src/pages/BenchmarkPage.tsx:336` 补可聚焦滚动区域 | `tests/e2e/showcase.spec.ts:167` 与 `scripts/audit-touch-targets.mjs`；`docs/07_v2_evidence/c-touch-targets.json` 为 10 组扫描、0 失败 |

### 19.2 Claim → 证据链

| Claim | file:line | 命令 | artifact |
| --- | --- | --- | --- |
| 首页三档与优化前后数值全部来自核心，且不污染沙盘 | `src/pages/HomePage.tsx:47`、`tests/e2e/showcase.spec.ts:39` | `npm run test:e2e` | `docs/07_v2_evidence/logs/c-e2e.log` |
| 3D 独立懒加载、失败/移动/reduced 降级、卸载清理 | `src/pages/HomePage.tsx:24`、`tests/e2e/showcase.spec.ts:67` | `npm run test:e2e` | `docs/07_v2_evidence/logs/c-e2e.log` |
| 碎片图比例来自解析字段，且不虚构最大连续段 | `src/components/FragmentationMap.tsx:30`、`tests/e2e/showcase.spec.ts:134` | `npm run test:e2e` | `docs/07_v2_evidence/c-screenshots/diagnose-fragmentation-light-1280x800.png` |
| 离线全链路包含首页 32K、3D 拆解、暂停/单步/还原、急救、四产物、YAML/JSON 导入与 MOCK 失效 | `scripts/rehearse-offline.mjs:55` | `node scripts/rehearse-offline.mjs http://127.0.0.1:4174` | `docs/07_v2_evidence/c-rehearsal/rehearsal.json`，6/6 步通过，非 localhost 请求 0 |
| WCAG 2.2 A/AA 五路由×双主题×桌面/移动 | `scripts/audit-accessibility.mjs:20` | `node scripts/audit-accessibility.mjs http://127.0.0.1:4174` | `docs/07_v2_evidence/c-a11y.json`，20 组扫描、0 violation |
| 全局触控目标 ≥44×44px | `scripts/audit-touch-targets.mjs:1` | `node scripts/audit-touch-targets.mjs http://127.0.0.1:4174` | `docs/07_v2_evidence/c-touch-targets.json`，10 组扫描、0 失败 |
| 实验室 INP/LCP/CLS 与 eager gzip | `scripts/collect-web-vitals.mjs:15` | `node scripts/collect-web-vitals.mjs http://127.0.0.1:4174` | `docs/07_v2_evidence/c-web-vitals.json`：INP 32ms、LCP 276ms、CLS 0.00047666、eager gzip 214781 bytes |
| WebGL 真实指标与资源释放 | `scripts/collect-webgl-metrics.mjs`、`scripts/probe-dispose.mjs` | `node scripts/collect-webgl-metrics.mjs ...`；`node scripts/probe-dispose.mjs ...` | `docs/07_v2_evidence/c-webgl-metrics/metrics.json`：59.880 FPS/11 draw calls/614 triangles/0 errors/idle RAF 0；`docs/07_v2_evidence/c-dispose-probe.json`：五类 dispose 各 1、owned textures 0 |
| 六视角与棒 C 状态截图 | `scripts/capture-viewpoints.mjs`、`scripts/capture-baton-c.mjs:39` | 两个 capture 脚本 | `docs/07_v2_evidence/c-final-viewpoints/`、`docs/07_v2_evidence/c-screenshots/manifest.json` |
| R04 速度交接与变异杀死 | `src/components/MemoryBar.tsx:151`、`tests/e2e/app.spec.ts:391` | R04 `--repeat-each=3`；分别移除 x/scaleX velocity 后运行单项；恢复后运行双浏览器 | `docs/07_v2_evidence/logs/c-r04-repeat3.log` 6/6；`c-r04-mutation-x.log` 因 predicted left continuity 失败；`c-r04-mutation-scale.log` 因 predicted width continuity 失败；`c-r04-restored.log` 通过；`c-r04-restoration-sha256.log` 与 `c-pre-r04-mutation-sha256.txt` 一致 |
| Evidence schema 结构与人工字段核对 | `docs/07_v2_evidence/web3d-evidence.json` | `cli.mjs validate evidence` + 逐字段/文件存在检查 | `docs/07_v2_evidence/logs/c-evidence-validator.log` 为 `VALID ✓`；`docs/07_v2_evidence/c-schema-review.json` 通过 |

首轮质量采集发现懒加载舞台高度变化导致 CLS 0.08622，以及移动端导入按钮无可访问名称、滚动代码区不可键盘聚焦；修复后 CLS 降至 0.00047666，axe 20 组扫描归零。初始失败证据保留在 `docs/07_v2_evidence/logs/c-vitals-initial-cls-fail.log` 与 `c-a11y-initial-fail.log`，未覆盖或删除。

### 19.3 最终自动门

| 顺序 | 命令 | 退出码 | 结果 | Artifact |
| --- | --- | ---: | --- | --- |
| 1 | `npm run typecheck` | 0 | strict TypeScript 通过 | `docs/07_v2_evidence/logs/c-typecheck.log` |
| 2 | `npm test` | 0 | 9 files / 107 tests；核心 42/42 | `docs/07_v2_evidence/logs/c-unit.log` |
| 3 | `npm run build` | 0 | 2699 modules；558.08KB three-vendor 独立懒加载 warning 继续披露 | `docs/07_v2_evidence/logs/c-build.log` |
| 4 | `npm run test:e2e` | 0 | Chromium 43/43 + Firefox 43/43 = 86/86（既有 76 + 新增 10） | `docs/07_v2_evidence/logs/c-e2e.log` |
| 5 | R04 `--repeat-each=3` | 0 | 6/6；最坏 left 4.233px、width 7.533px，均低于 12px | `docs/07_v2_evidence/logs/c-r04-repeat3.log` |
| 6 | x / scaleX velocity 变异 | 1 / 1 | 两处变异均被连续性断言杀死；逐字恢复后双浏览器通过 | `docs/07_v2_evidence/logs/c-r04-mutation-x.log`、`c-r04-mutation-scale.log`、`c-r04-restored.log` |
| 7 | axe / touch / validator | 0 / 0 / 0 | 20 组 axe 0 违规；10 组触控 0 失败；evidence VALID | `docs/07_v2_evidence/c-a11y.json`、`c-touch-targets.json`、`logs/c-evidence-validator.log` |

首轮全套 E2E 为 84/86：旧路由循环测试仍假设首页无 3D，Firefox 触控测试仍假设 3D 工具栏一定存在。两项均按棒 C 的新默认行为修正测试路径（移动端首页默认 2D；无 WebGL 时只审计实际存在的 2D 控件），未删除或放宽原有断言；修正后专项 4/4 通过。失败与修正证据分别保留在 `docs/07_v2_evidence/logs/c-e2e-initial-fail.log` 与最终 `c-e2e.log`。

### 19.4 冻结、预算与纪律

- 核心、`docs/01`、`tsconfig.json`、`vitest.config.ts` 共 13 项冻结 SHA-256 全部通过，核心测试 42/42；`git diff -- src/core docs/01_ARCH_CONTRACT.md vitest.config.ts` 为 **0 bytes**。Artifact：`docs/07_v2_evidence/logs/c-frozen-sha256.log`、`docs/07_v2_evidence/c-frozen-core-diff.patch`。
- `package.json` SHA 与开工基线一致；依赖/devDependencies 精确匹配白名单，未新增运行时或 QA 依赖。Artifact：`docs/07_v2_evidence/c-package-whitelist.json`。
- 首屏四个 eager JS gzip 合计 **214781 bytes ≤307200 bytes**；`three-vendor` 保持独立懒加载。Artifact：`docs/07_v2_evidence/c-web-vitals.json`。
- 新增源码与测试无 `any`、`@ts-ignore`、`@ts-expect-error`；全项目弹簧仍只有 `{420,32}` 与 `{380,30,mass:0.9}`；`git diff --check` 通过。
- 变更源码/脚本 SHA-256 清单：`docs/07_v2_evidence/c-source-sha256.txt`。

### 19.5 环境待办与停止点

- **Firefox 真实 WebGL**：当前 WSL 无可用驱动；Firefox 只验证 2D 降级，不冒充真实 3D 指标。
- **BL-01 HF 主站**：维持 `UNVERIFIED/PENDING`。
- **BL-02 原生目录 picker**：维持 `PENDING`。
- **真实 GPU 校准**：维持环境待办；MOCK 配对与失效流程不代表真机误差。
- `three-vendor` 558.08KB 独立懒加载 chunk warning 继续披露。

本棒状态保持 **FIXED-PENDING-REVIEW**，等待总控及独立 QA 复验；不请求、不进入联合封版。

### 19.6 交接摘要

```text
本棒：v2-C
状态：FIXED-PENDING-REVIEW
变更文件：HomePage/DiagnosePage/BenchmarkPage、FragmentationMap、VramChamber3D showcase、Navbar/Sandbox/Export/MemoryBar 样式、showcase E2E、5 个证据脚本与 docs/07_v2_evidence/**
命令与退出码：typecheck 0；unit 107/107；build 0；E2E 86/86；R04 6/6；axe/touch/validator 0
unit 107/107；核心42/42；Chromium 43/43；Firefox 43/43
R04 repeat-each=3 6/6；x/scale变异均杀死；恢复SHA一致
WebGL：fpsMedian 59.880；drawCallsPeak 11；trianglesPeak 614；consoleErrors 0；dispose 五类各1
CWV：INP 32ms；LCP 276ms；CLS 0.00047666；eager gzip 214781 bytes
冻结哈希：13项全部通过；核心/01/vitest diff=0；package.json未变
未闭环项：仅环境待办（Firefox真实WebGL、BL-01、BL-02、真实GPU校准）
是否请求进入联合封版：否，等待独立审核
```

## 20. v2 棒 C-R1：独立审核定向返修

日期：2026-11-27
状态：**FIXED-PENDING-REVIEW**

本节按 `docs/15_FRONTEND_C_AUDIT.md` 的 RETURN 裁决只返修 V2-C-A01/A02/A03。未修改 `docs/15`、`backend/`、核心、契约、根依赖或 CI；未 commit、push 或 deploy。返修证据独立写入 `docs/07_v2_evidence/frontend-c-r1/`，未覆盖棒 C 历史证据。

### 20.1 Finding → 根因 → 修复 → 回归

| Finding | 根因 | 修复 | 回归与 artifact |
| --- | --- | --- | --- |
| **V2-C-A01 MEDIUM** | `AnimatedNumber` 在 value 变化后先保留旧 display，徽章/脚注已按目标 `summary.isOom` 渲染；截图脚本只等待徽章 | `src/pages/HomePage.tsx:260` 直接渲染 `formatGib(total)`，数字、徽章、脚注与核心目标同一 React 提交；`src/pages/HomePage.tsx:177` 增加容量数据属性，`src/pages/HomePage.tsx:247` 增加徽章状态测试标识 | `tests/e2e/showcase.spec.ts:76` 对 32K/before-after/8K 切换做 12 帧采样，断言 safe 不超过 capacity、oom 必超容量；独立探针 `frontend-c-r1/probe-home-animation.mjs` 记录 32K before=197、after=11.66、矛盾帧 0 |
| **V2-C-A02 LOW** | 原隔离测试进入 `/#/sandbox?scenario=8g`，路由 effect 重置 Workbench，掩盖首页污染 | `tests/e2e/showcase.spec.ts:49` 先在无 scenario 沙盘设置 seqLen=3072，再 SPA 回首页切换 32K/before-after，最后进入无 scenario `/#/sandbox` | 双浏览器断言 slider=3072 且 VRAM 保持操作前核心黄金值；`frontend-c-r1/logs/03-e2e.log` |
| **V2-C-A03 LOW** | axe 脚本只在 critical/serious >0 时失败，moderate/minor 会误报通过 | `scripts/audit-accessibility.mjs:73` 改为 `violationCount > 0 || criticalOrSeriousCount > 0` 才失败，完整 nodes 明细继续写入 JSON | `frontend-c-r1/artifacts/a03-static-check.json`；实际 20 组扫描 `violationCount=0` |

### 20.2 A01 证据语义修复

- `scripts/load-core.mjs` 通过现有 Vite SSR 加载真实 `src/core/index.ts`、`src/lib/scenarios.ts` 与 `src/lib/vram.ts`，不复制公式、不写死示例 GB。
- `scripts/capture-baton-c.mjs:6` 与 `scripts/rehearse-offline.mjs:6` 用核心 `formatGib` 计算 32K before/after 精确终值，并在截图前执行 `toHaveText(expected)`。
- `frontend-c-r1/artifacts/home-animation/report.json` 记录两种切换各 12 帧：32K before 全部为 `oom/197/16`，after 全部为 `safe/11.66/16`，`contradictionFrames=0`。
- 重新采集 **18 张棒 C 状态截图 + 6 张视角截图 + 7 张彩排截图**；`frontend-c-r1/artifacts/screenshots/manifest.json` 记录 `homeCoreValues.before32k="197"`、`after32k="11.66"`。人工查看亮/暗 Healed 截图均为 `11.66 / 16.00 GB + 安全运行`。

### 20.3 最终自动门与专项门

| 顺序 | 命令 | 退出码 | 结果 | Artifact |
| --- | --- | ---: | --- | --- |
| 1 | `npm run typecheck` | 0 | strict TypeScript 通过 | `frontend-c-r1/logs/05-typecheck.log` |
| 2 | `npm test` | 0 | 9 files / 107 tests；核心 42/42 | `frontend-c-r1/logs/06-unit.log` |
| 3 | `npm run build` | 0 | 2699 modules；558.08KB three-vendor 懒加载 warning 保留 | `frontend-c-r1/logs/07-build.log` |
| 4 | `npm run test:e2e` | 0 | Chromium 44/44 + Firefox 44/44 = **88/88** | `frontend-c-r1/logs/03-e2e.log` |
| 5 | R04 `--repeat-each=3` | 0 | 6/6；最坏 left 7.817px、width 11.542px，均 ≤12px | `frontend-c-r1/logs/15-r04-repeat3.log`、`artifacts/r04-repeat-summary.json` |
| 6 | x velocity 变异 | 1 | `predicted left continuity` 失败，变异被杀死 | `frontend-c-r1/logs/16-r04-mutation-x.log` |
| 7 | scaleX velocity 变异 | 1 | `predicted width continuity` 失败，变异被杀死 | `frontend-c-r1/logs/17-r04-mutation-scale.log` |
| 8 | 恢复后双浏览器 | 0 | 2/2；MemoryBar SHA 恢复为 `037f0d00…f4c` | `frontend-c-r1/logs/18-r04-restored.log`、`artifacts/r04-mutation-summary.json` |
| 9 | axe WCAG A/AA | 0 | 20 组，0 violation | `frontend-c-r1/artifacts/a11y.json` |
| 10 | 触控目标 | 0 | 10 组，0 失败 | `frontend-c-r1/artifacts/touch-targets.json` |
| 11 | 离线彩排 | 0 | 6/6；非 localhost 请求 0；browser errors 0 | `frontend-c-r1/artifacts/rehearsal/rehearsal.json` |
| 12 | CWV / eager gzip | 0 | INP 32ms、LCP 276ms、CLS 0.00047666、eager gzip 214826 bytes | `frontend-c-r1/artifacts/web-vitals.json` |
| 13 | WebGL / dispose | 0 | 59.880 FPS、11 draw calls、614 triangles、errors 0、idle RAF 0；五类 dispose 各 1、textures 0 | `frontend-c-r1/artifacts/webgl-metrics/metrics.json`、`artifacts/dispose-probe.json` |
| 14 | 截图 / schema | 0 | 18+6 张截图齐全；结构 validator `VALID ✓`；人工字段核对通过 | `frontend-c-r1/artifacts/screenshots/manifest.json`、`artifacts/schema-review.json`、`logs/17-schema-validator.log` |

### 20.4 冻结、预算与纪律

- 核心、`docs/01`、`tsconfig.json`、`vitest.config.ts` 共 13 项冻结 SHA-256 全部通过；核心 42/42；`git diff -- src/core docs/01_ARCH_CONTRACT.md vitest.config.ts` 为 **0 bytes**。Artifact：`frontend-c-r1/logs/18-frozen-sha256.log`、`artifacts/frozen-core-final.diff`。
- `package.json` 与开工基线一致；dependencies/devDependencies 精确匹配白名单，未新增依赖。Artifact：`frontend-c-r1/artifacts/package-whitelist.json`。
- 首屏四个 eager JS gzip 合计 **214826 bytes ≤307200 bytes**；three-vendor 继续独立懒加载。
- 新增源码与测试无 `any`、`@ts-ignore`、`@ts-expect-error`；全项目弹簧仍只有 `{420,32}` 与 `{380,30,mass:0.9}`；`git diff --check` 通过。
- 关键文件 SHA-256：`frontend-c-r1/artifacts/source-sha256.txt`。

### 20.5 环境待办与停止点

- **Firefox 真实 WebGL：PENDING**。Firefox 只验证 2D 降级，不冒充真实 3D 指标。
- **BL-01 HF 主站：UNVERIFIED/PENDING**。
- **BL-02 原生目录 picker：PENDING**。
- **真实 GPU 校准：PENDING**。MOCK 配对与失效流程不代表真机误差。
- `three-vendor` 558.08KB 独立懒加载 chunk warning 继续披露。

三项 finding 均完成代码、回归与证据，状态保持 **FIXED-PENDING-REVIEW**，等待原独立审核窗口复验；不请求、不进入联合封版。

### 20.6 交接摘要

```text
本棒：v2-C-R1
状态：FIXED-PENDING-REVIEW
变更文件：HomePage.tsx、showcase.spec.ts、audit-accessibility.mjs、capture-baton-c.mjs、rehearse-offline.mjs、新增 load-core.mjs 与 frontend-c-r1 证据
V2-C-A01：首页核心值同帧提交；帧采样矛盾帧0；18+6+7张证据重采
V2-C-A02：seqLen=3072 SPA往返隔离回归通过
V2-C-A03：axe任一violation即失败，完整明细保留
命令与退出码：typecheck 0；unit 107/107；build 0；E2E 88/88；R04 6/6；双变异均杀死；axe/touch/rehearsal/CWV/WebGL/schema 0
unit 107/107；核心42/42；Chromium 44/44；Firefox 44/44
R04 repeat-each=3 6/6；最坏left 7.817px/width 11.542px；恢复SHA一致
WebGL：fpsMedian 59.880；drawCallsPeak 11；trianglesPeak 614；consoleErrors 0；dispose五类各1
CWV：INP 32ms；LCP 276ms；CLS 0.00047666；eager gzip 214826 bytes
冻结哈希：13项全部通过；核心/01/vitest diff=0；package.json未变
未闭环项：仅环境待办（Firefox真实WebGL、BL-01、BL-02、真实GPU校准）
是否请求进入联合封版：否，等待原审核窗口复验
```

## 21. PBA 前端返修 R1

日期：2026-11-29
状态：**FIXED-PENDING-REVIEW**

本节只处理 `docs/19_PUBLIC_BACKEND_AUDIT.md` 的 PBA-F01、PBA-F02、PBA-S01，并关闭本轮触控门禁发现的移动端模型下拉尺寸问题。未修改 backend、核心、契约、`docs/19` 或部署；未 commit、push 或 deploy。工作树原有 backend/docs13 修改与未跟踪审核资料保持原样。证据独立写入 `docs/07_v2_evidence/pba-frontend-r1/`。

### 21.1 Finding → 根因 → 修复 → 回归

| Finding | 根因 | 修复 | 回归与 artifact |
| --- | --- | --- | --- |
| **PBA-F01 MEDIUM** | HomePage 保留 `selectedLayer`，MemoryBar 无受控选中态，VramChamber3D 的本地选中态在卸载重建后丢失 | `src/pages/HomePage.tsx:115,275,287,300` 将同一 `selectedLayer` 传给 2D、3D 与 Suspense fallback；`src/components/MemoryBar.tsx:19,267,284` 增加受控选中样式和 `aria-pressed`；`src/components/VramChamber3D/VramChamber3D.tsx:33,61,108` 支持受控选中并同步引擎焦点 | `tests/e2e/showcase.spec.ts:194` 覆盖 3D→2D→3D、8 轮快速切换、亮暗主题、桌面/移动、reduced-motion、序列切换清空、单 canvas 和 page error；专项探针 `probes/regression.json` 另完成 20 次往返 |
| **PBA-F02 MEDIUM** | URL scenario effect 依赖 `activeScenario`，手动 Workbench 切换会被旧深链接立即覆盖；下拉未同步 URL | `src/pages/SandboxPage.tsx:233-240` 让 effect 只响应路由参数变化；`:374-391,455` 在手动选择时更新 Workbench 与 hash scenario，并保留其他 hash 参数 | `tests/e2e/app.spec.ts:44-86` 分别以点击和键盘切换 32K/8G/碎片场景，断言 URL、场景、GPU、模型和核心 VRAM 终值；`probes/regression.json` 记录 8G=11.03、32K=197、碎片=11.03 |
| **PBA-S01 MEDIUM** | Vitest 3.2.7 的 tinypool/mocker 与 Playwright 1.51.1 存在已知漏洞 | `package.json:31,37` 升级 Vitest 5.1.2、Playwright 1.65.1；`:8` 将 Node engine 对齐为 `^22.12.0 || ^24.0.0 || >=26.0.0`；同步更新 lockfile | `security/root-audit-full.log` 完整审计 **0 vulnerabilities**；`security/root-audit-production.log` 生产审计 **0 vulnerabilities**；107 单测、94 E2E、build 全通过 |
| **触控门返修** | 390px 移动端顶部 flex 将模型下拉压缩至 27.48px | `src/pages/SandboxPage.module.css:1284-1297` 在移动端纵向排列页头并让控件占满宽度 | `gates/touch-targets.json`：10 组扫描、0 失败；模型下拉恢复至少 44×44 CSS px |

### 21.2 最终自动门与专项门

| 顺序 | 命令 / 检查 | 退出码 | 结果 | Artifact |
| --- | --- | ---: | --- | --- |
| 1 | `npm run typecheck` | 0 | strict TypeScript 通过 | `gates/typecheck.log` |
| 2 | `npm test` | 0 | 9 files / **107 tests**；核心 42/42 | `gates/unit.log` |
| 3 | `npm run build` | 0 | 2701 modules，生产构建成功；three-vendor 558.08KB 懒加载 warning 保留 | `gates/build.log` |
| 4 | `npx playwright test --reporter=list,json` | 0 | Chromium 47/47 + Firefox 47/47 = **94/94**；0 skipped/unexpected/flaky | `gates/e2e.json`、`gates/e2e.log` |
| 5 | axe WCAG A/AA | 0 | 20 组扫描，0 violation | `gates/accessibility.json` |
| 6 | 触控目标 | 0 | 10 组扫描，0 失败 | `gates/touch-targets.json` |
| 7 | CWV / eager gzip | 0 | INP 200ms、LCP 412ms、CLS 0.00053960、eager gzip 216758 bytes；外部请求 0、browser errors 0 | `gates/web-vitals.json` |
| 8 | WebGL | 0 | 59.880 FPS、11 draw calls、614 triangles、console errors 0、idle RAF 0 | `gates/webgl-metrics.json` |
| 9 | dispose | 0 | floorGrid/geometry/material/controls/renderer 各 1，owned textures 0 | `gates/dispose-probe.json` |
| 10 | PBA 专项探针 | 0 | 20 次 3D/2D 往返后选中态保留、canvas=1；场景 URL/GPU/模型/VRAM 同步；page errors 0 | `probes/regression.json` |
| 11 | 完整 `npm audit` | 0 | **0 vulnerabilities** | `security/root-audit-full.log` |
| 12 | 生产 `npm audit --omit=dev` | 0 | **0 vulnerabilities** | `security/root-audit-production.log` |

### 21.3 环境与证据边界

- 门禁运行时：Node v24.21.0、npm 11.19.0、Vitest 5.1.2、Playwright 1.65.1；平台为 Linux WSL2 x86_64。
- Playwright 1.65.1 默认请求 Chrome 159，但官方 CDN 下载持续超时；本轮复用本机已有 Chrome for Testing **151.0.7922.34** headless-shell，并在 `summary.json` 明确记录，不冒充 Chrome 159。Firefox **159.0** 已通过 Microsoft 下载源成功安装。
- CWV 为本地 lab 数据，不是公网或真机场外数据；WebGL/Firefox 结果不构成真实 GPU 训练证据。
- 真实 GPU 校准、Firefox 真实 WebGL、BL-01 HF 主站、BL-02 原生目录 picker 维持 **PENDING/UNVERIFIED**。
- `git diff -- src/core` 为 0 bytes；核心 42/42。未运行或修改 backend 门禁。

### 21.4 交接摘要

```text
本棒：PBA frontend R1
状态：FIXED-PENDING-REVIEW
PBA-F01：selectedLayer 提升并共享；2D 色块/3D 标签/引擎焦点/公式同步
PBA-F02：URL scenario 不再持续覆盖手动切换；点击与键盘同步 hash/GPU/模型/VRAM
PBA-S01：Vitest 5.1.2、Playwright 1.65.1、lockfile 更新；完整/生产 audit 均 0
附加：移动端模型下拉 27.48px 触控失败已修复为 ≥44px
命令与退出码：typecheck 0；unit 107/107；build 0；E2E 94/94；axe/touch/CWV/WebGL/dispose/专项探针 0
浏览器实际版本：Chromium 151.0.7922.34（复用，Chrome159 下载超时）；Firefox 159.0
冻结：src/core diff=0；backend/契约/docs19/部署未由本棒修改
是否部署：否
是否 commit/push：否
下一步：等待原审核窗口复验，不自行进入联合封版
```
