# VRAM Surgeon v2 前后端联合封版报告

> 本棒：joint-release
> 日期：2026-11-27
> 状态：**FIXED-PENDING-REVIEW**
> 产品 OPEN finding：**0**；环境未闭环项：**7 项 PENDING**
> 是否允许提交 / 推送 / 部署：**否，等待用户明确授权**

## 1. 放行结论

前端 C-R1 与后端 D2-R2 的独立 PASS 基线保持不变。本轮在最终源码上重跑前后端自动门、联合在线门、性能/无障碍/资源释放门、R04 repeat3 与双变异恢复，并完成真实前后端在线的 90 秒彩排，全部通过。

本轮未修改产品源码、测试、核心、契约或依赖；只新增联合审核脚本、`scripts/rehearse-90s.mjs`、本报告与 `docs/07_v2_evidence/joint-release/`。未 commit、push、deploy，未创建子会话。

封版状态不是 VERIFIED，也不表示真机训练已完成。真实 GPU 校准、Windows 真机、PowerShell 5.1、公网 HF、BL-01、BL-02 与 Firefox 真实 WebGL 继续 PENDING。

## 2. 版本与对象

| 对象 | 版本 / 基线 |
|---|---|
| 前端包 / 后端包 | `0.1.0` / `0.1.0` |
| 冻结核心 | `1.1.3` |
| 前端合同 | `1.2.0` |
| 后端服务合同 | `1.0.0` |
| 前端运行 | Node `v18.19.1`，Vite 6 生产构建 |
| 后端运行 | Node `v22.23.5`，ESM / node22 构建 |
| 浏览器 | Chromium `134.0.6998.35`；Firefox `135.0` |
| 平台 | Linux WSL2 x86_64 |

## 3. 前端门

| 门 | 本轮结果 | 原始证据 |
|---|---|---|
| strict typecheck | PASS，退出码 0 | `joint-release/logs/01-frontend-typecheck.log` |
| 单元测试 | **107/107**，9 files；核心 **42/42** | `joint-release/logs/02-frontend-unit.log` |
| 生产 build | PASS，2699 modules | `joint-release/logs/03-frontend-build.log` |
| 双浏览器 E2E | Chromium **44/44** + Firefox **44/44** = **88/88** | `joint-release/logs/13-frontend-e2e.log` |
| R04 repeat3 | **6/6** | `joint-release/logs/15-r04-repeat3.log` |
| x velocity 变异 | 退出码 1，`predicted left continuity` 失败，变异被杀死 | `joint-release/logs/16-r04-mutation-x.log` |
| scaleX velocity 变异 | 退出码 1，`predicted width continuity` 失败，变异被杀死 | `joint-release/logs/17-r04-mutation-scale.log` |
| 恢复后双浏览器 | **2/2**；工作区源码 SHA 未变 | `joint-release/logs/18-r04-restored.log`、`artifacts/r04-mutation-summary.json` |

## 4. 后端门（Node 22）

| 门 | 本轮结果 | 原始证据 |
|---|---|---|
| typecheck / build | PASS；build **209.97 KB** | `joint-release/logs/04-backend-node22-verification.log` |
| backend 测试 | **171/171**，11 files | 同上 |
| 冻结核心 / 根回归 | **42/42**；根 typecheck + **107/107** | `joint-release/logs/05-root-node22-core-tests.log` |
| OpenAPI 3.1 Parser | PASS，**18 paths** | `joint-release/logs/24-openapi-validation.log` |
| 编译后真实 HTTP/SSE | **37/37**；真实 Python `process-smoke`，非 fake runner | `joint-release/logs/11-live-http-sse-smoke.log`、`artifacts/live-smoke/smoke-results.json` |
| D1 编译后 HTTP | **14/14** | `joint-release/logs/12-d1-http-smoke.log`、`artifacts/d1-smoke/smoke-results.json` |
| backend 生产 audit | **0 vulnerabilities** | `joint-release/logs/06-backend-audit-production.log` |
| backend 完整 audit | **0 HIGH / 0 CRITICAL**；1 LOW：esbuild Windows 开发服务器公告 | `joint-release/logs/07-backend-audit-full.log` |
| 根生产 audit | **0 vulnerabilities** | `joint-release/logs/08-root-audit-production.log` |

完整 audit 的 1 LOW 保留为已知开发依赖公告，不用 `audit fix` 改依赖。`process-smoke` 成功只表示真实 Python 子进程退出码为 0，不是真实 GPU 训练或遥测校准成功。

## 5. 联合在线门

前端生产预览与后端 Node 22 服务同时在 `127.0.0.1:4174` / `127.0.0.1:4178` 运行，使用仓库外临时 home 与显式本地 token。

| 检查 | 结果 |
|---|---|
| `/health` | 200；`status=ok`、`mode=local`、`coreVersion=1.1.3` |
| `/v1/openapi.json` | 200；3.1.0 / 18 paths，独立 Parser PASS |
| 合法 token + 允许 origin 的分析 | 200；返回冻结核心 breakdown / previewPlan |
| 无 token / 错 token | 401 |
| 不允许 origin 携带 token | 403 |
| HF 显式联网请求 | 403 `NETWORK_DISABLED` |
| 真实探针 | 503 `PROBE_UNAVAILABLE`，按不可用语义通过，不伪造成功 |
| 前端默认旅程外部请求 | **0**；负向路由阻断能力沿用已独立验证脚本 |
| 后端外部请求 | **0**；本轮后端请求全部为 loopback |
| 前端 backend 内部导入 | **0**；backend 核心导入仅 `backend/src/adapters/core.ts` |

90 秒彩排中的 8 个后端请求全部符合预期状态。证据：`artifacts/rehearsal-90s/rehearsal.json`、`logs/15-joint-backend-server.log`、`logs/16-joint-frontend-server.log`。

## 6. 性能、无障碍与资源释放

| 指标 | 本轮实测 | 门槛 | 结果 |
|---|---:|---:|---|
| INP | 40ms | <200ms | PASS |
| LCP | 496ms | <1500ms | PASS |
| CLS | 0.0005310346603393555 | <0.02 | PASS |
| eager JS gzip | 214,826 bytes | ≤307,200 bytes | PASS |
| WebGL FPS median | 59.88023952095874 | ≥55 | PASS |
| draw calls peak | 11 | ≤60 | PASS |
| triangles peak | 614 | ≤30000 | PASS |
| console errors / idle RAF | 0 / 0 | 0 / 0 | PASS |
| dispose | floorGridGeometry / geometry / material / controls / renderer 各 1 | 各 1 | PASS |
| owned textures | 0 | 0 | PASS |
| axe WCAG A/AA | 20 组，0 violation | 0 violation | PASS |
| 触控目标 | 10 组，0 failure | 0 failure | PASS |

这些是本地实验室数据，不声称为现场 CWV 或真实 GPU 训练指标。证据：`artifacts/web-vitals.json`、`artifacts/webgl-metrics/metrics.json`、`artifacts/dispose-probe.json`、`artifacts/a11y.json`、`artifacts/touch-targets.json`。

## 7. 90 秒彩排

脚本：[`scripts/rehearse-90s.mjs`](../../scripts/rehearse-90s.mjs)
SHA-256：`742bccffe31c37e68d51c8e3b991b9b7f5510f6d4424be6d182e974ebb4f6475`

运行对象为真实生产前端预览与真实 Node 22 后端，不使用 mock 代替在线门。彩排中的 MOCK 遥测仅验证“配对后仍标 MOCK、配置变化立即失效”的产品语义。

| 开始时间 | 步骤 | 耗时 | 结果 |
|---:|---|---:|---|
| 0.013s | 后端 health / OpenAPI / token / CORS / 分析 / 离线语义 | 1470ms | PASS |
| 7.008s | 首页 32K 197 GB → 瘦身 11.66 GB | 5975ms | PASS |
| 20.002s | 沙盘 3D 拆解 / 公式 | 3472ms | PASS |
| 32.001s | heal 暂停 / 单步 / 还原 | 538ms | PASS |
| 44.001s | 急救碎片诊断 / 修复跳转 | 4622ms | PASS |
| 58.001s | 四产物 / YAML + JSON 导入 | 1933ms | PASS |
| 72.001s | MOCK 配对 / 配置失效 | 2188ms | PASS |
| 85.001s | 最终 health / 离线边界 | 11ms | PASS |

总时长 **90,002ms**；8/8 步 PASS；7 张截图齐全、非空并已人工查看；浏览器错误 0、被阻断非 localhost 请求 0、后端外部请求 0。首页亮/暗 Healed 均为 **11.66 / 16.00 GB + 安全运行**，不存在 C-R1 已关闭的徽章/数字矛盾。

复现命令（token 由操作者提供，不写入报告）：

```bash
npm run preview -- --host 127.0.0.1 --port 4174
# 另一个终端，在 backend/ 使用 Node 22 和仓库外运行时根启动 dist/server.js
node scripts/rehearse-90s.mjs http://127.0.0.1:4174 http://127.0.0.1:4178 "$VRAM_SURGEON_TOKEN"
```

证据：`artifacts/rehearsal-90s/rehearsal.json`、同目录 7 张 PNG、`logs/22-rehearse-90s.log`。

## 8. 冻结、依赖与纪律

| 检查 | 结果 |
|---|---|
| 核心 13 项冻结 SHA | **13/13 一致** |
| 后端 16 项冻结 SHA | **16/16 一致**（包含核心 13 项、根 package/lock/vitest） |
| 核心 / 架构契约 / Vitest diff | **0 bytes** |
| C-R1 前端源清单 | 全部一致 |
| D2-R2 后端源清单 | 全部一致 |
| package 白名单 | 前端、后端 dependencies / devDependencies 精确匹配 |
| 严格类型 | strict / noImplicitAny / noUnusedLocals / noUnusedParameters 有效开启 |
| any / ts-ignore / ts-expect-error | 0 |
| 两弹簧 | 仅 `420/32` 与 `380/30 + mass:0.9` |
| shell:true / exec() / eval() | 产品与测试源码 0 |
| `git diff --check` | PASS |

证据：`artifacts/frozen-static-audit.json`、`logs/10-frozen-static-audit.log`、`logs/28-core13-check.log`、`logs/29-backend16-check.log`、`logs/23-diff-check.log`。

### 冻结哈希

- 前端 86 个产品/测试/脚本文件清单 SHA-256：`104c4ff3402f927a1a93b4ce3351e88485fb3b194ac6eb1fd7c01340e54321df`
- 后端 44 个源码/测试/脚本文件清单 SHA-256：`e0ebfc325e10feac454953dd6c35f057da076d55932470d09698645dbfc8df28`
- 发布组件清单 SHA-256：`3bc0718a2b096ac0530669d867cc48dfbff957685858ff9d3be3413f0faf3a86`
- 冻结静态审核 JSON SHA-256：`c210fef830e13cee6eb49d08e9f0a0686f0802478a5100620af3e21d6b2bc2b1`
- `MemoryBar.tsx` / R04 恢复 SHA：`037f0d00f1e6fc7a197a9d75363dcfad0f5c252def015aef1f3269640b968f4c`
- `backend/dist/server.js`：`14325cc1e8879c3ce220f7ea7aea2e5f9b894d163dd38f27d527d3935012cca7`

完整逐文件值见 `artifacts/frontend-product-sha256.txt`、`artifacts/backend-product-sha256.txt`、`artifacts/release-manifest-sha256.txt`。

## 9. 已知 warning 与环境待办

1. `three-vendor` **558.08KB** 独立懒加载 chunk warning 保留；eager gzip 总量仍达标。
2. backend 完整 `npm audit` 的 **1 LOW esbuild** 开发服务器公告保留。
3. **真实 GPU 校准 / 真实 GPU 训练：PENDING**。当前 WSL 可执行 `nvidia-smi`（RTX 3060），但未在目标 RTX 5050/Windows/WDDM 上运行校准或 Unsloth/LlamaFactory 训练；后端真实 probe 本轮返回 503。MOCK、SwiftShader、nvidia-smi 与 process-smoke 均不冒充真机训练证据。
4. **Windows 真机：PENDING**。taskkill 进程树、空格/中文路径、崩溃恢复与真实训练未在目标机执行。
5. **PowerShell 5.1：PENDING**。未在目标机解析/执行核心产物。
6. **公网 HF / BL-01：UNVERIFIED/PENDING**。本轮产品默认无外网，HF 显式联网返回 403；没有公网主站成功响应。
7. **BL-02 原生目录 picker：PENDING**。headless 文件导入不冒充真实 OS picker。
8. **Firefox 真实 WebGL：PENDING**。Firefox 135 探针为不可用，只验证 2D 降级。

环境证据：`logs/25-gpu-environment.log`、`logs/26-firefox-webgl.log`。

## 10. 回滚与停止方式

- 当前没有 commit，因此不存在需要 reset/revert 的本次产品提交；不得用 `git reset --hard`、`clean`、`checkout` 覆盖工作树。
- 停止彩排：终止运行 `scripts/rehearse-90s.mjs` 的 Node 进程；脚本失败会写 `rehearsal.json` 并非零退出。
- 停止服务：分别终止预览服务和后端服务进程。后端先停止接收新任务，再等待或按既有取消接口清理运行中进程，不直接删除运行时 home。
- 回滚产品：由用户明确授权后，从本报告的文件哈希清单恢复对应源码与构建产物；冻结核心不得修改。
- 不得通过删除审计日志、事件、attempt 或运行时数据库来“回滚”；这些是用户数据与审计证据。
- 提交、推送、部署仍需用户后续明确授权，本棒不执行。

## 11. 证据索引与执行说明

证据根目录：[`docs/07_v2_evidence/joint-release/`](07_v2_evidence/joint-release/)。

- `logs/00-13`：环境、前端/后端自动门、依赖审计与双浏览器 E2E。
- `logs/14-22`：R04 变异恢复、联合服务、axe、触控、WebGL、dispose、CWV 与 90 秒彩排。
- `logs/23-31`：diff、OpenAPI、GPU/Firefox 环境、源码哈希、冻结复核与联合摘要。
- `artifacts/live-smoke/`、`artifacts/d1-smoke/`：真实 HTTP/SSE、D1 与 OpenAPI 原始结果。
- `artifacts/rehearsal-90s/`：逐步耗时、请求状态、7 张截图。
- `audit-frozen.mjs`、`audit-frozen.json` 对应产物、`hash-products.mjs`、`run-r04-mutations.mjs`：可复现审核器。

执行工具调试不计为产品 finding，原始失败日志保留：

- 首次前端/后端日志命令在目录就绪前由 `tee` 失败，未启动测试；后续重跑通过。
- zsh 将只读变量 `status` 用于退出码导致首轮前端命令中止；改为 `&&` 保留 pipeline 退出码后通过。
- 首次 smoke 日志路径相对 backend 写错，且 4178 上并行启动过两个 smoke；随后按顺序、绝对路径重跑，37/37 与 14/14 均通过。
- 首次 R04 与全量 E2E 竞争 4173，未启动；全量 E2E 完成后重跑，repeat3 / 双变异 / 恢复全部通过。
- 静态审核器初版将正则 `.exec()` 误判为危险命令，且未解析 strict 对 noImplicitAny 的继承；仅修正审核器后全部检查通过。
- npm 默认镜像不支持 audit endpoint；改用 npm 官方 registry 后，生产审计为 0，完整审计保留 1 LOW。
- axe / 触控首次调用使用脚本默认输出路径，刷新了旧 `docs/07_v2_evidence/c-a11y.json` 与 `c-touch-targets.json`；随后以联合目录为显式输出重新完整采集。产品源码未变，本轮采信联合目录结果。
- 多次 `find -type f` 被当前 shell 包装器误解析；改用 Node 文件遍历生成 86 + 44 项哈希清单。

## 12. 最终交接

```text
本棒：joint-release
状态：FIXED-PENDING-REVIEW
前端门：PASS（typecheck、107/107、核心42、build、88/88）
后端门：PASS（Node22、171/171、核心42、根107、OpenAPI18、HTTP/SSE37、D1 14、audit）
联合门：PASS（health/OpenAPI/token/CORS/分析/默认无外网/无内部导入）
90秒彩排：PASS（90.002s、8/8、7截图、外部请求0）
release report：docs/17_RELEASE_REPORT.md
冻结哈希：核心13/13、后端16/16、核心diff=0；清单哈希见 §8
环境待办：真实GPU、Windows、PowerShell5.1、公网HF、BL-01、BL-02、Firefox真实WebGL
未闭环项：仅上述环境待办；产品OPEN finding=0
是否允许提交/推送/部署：否，等待用户明确授权
```
