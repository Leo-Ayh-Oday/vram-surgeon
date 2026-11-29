# 后端 D1 闭环报告

> 本棒：backend-D1
> 状态：**FIXED-PENDING-REVIEW**
> 日期：2026-11-27
> 执行依据：`docs/10_BACKEND_SERVICE_CONTRACT.md` v1.0.0、`docs/11_BACKEND_D1_EXECUTION_PROMPT.md`

## 1. 交付范围

新增独立后端包 `backend/`，默认 `127.0.0.1:4178`，运行时数据默认写入 `~/.vram-surgeon`。配置明确拒绝将 home/workspace/output/artifact 运行时根放入源码仓库。

实现内容：

- Fastify 服务骨架、环境变量校验、requestId、统一错误信封、安全日志、Bearer token、CORS 白名单、请求体上限。
- `/health` 返回服务版本、核心 v1.1.3、13 项冻结 SHA、local 模式及 D1/D2 能力开关。
- 由 Zod 生成 JSON Schema、再由实现注册生成 OpenAPI 3.1；不含手写端点副本或 Zod 内部对象。
- `backend/src/adapters/core.ts` 是产品源码唯一直接导入冻结核心的适配层。
- 分析、模型解析、遥测导入/真实探针、数据集扫描/分配、产物预览、不可变 draft job 全部实现。
- JSON/JSONL 持久化使用临时文件、fsync、rename/独占 link；损坏存储 fail closed。
- draft job 创建前校验冻结 GPU/model，并 realpath 复核数据集文件与大小；幂等记录先于重复快照读取，重复请求不重新审计。

## 2. API 端点

| 方法 | 路径 | D1 行为 |
|---|---|---|
| GET | `/health` | 公开健康与核心元数据 |
| GET | `/v1/openapi.json` | 实现生成 OpenAPI 3.1 |
| POST | `/v1/analyze` | 核心 breakdown、diagnosis、previewPlan、SHA |
| POST | `/v1/models/parse` | 本地配置或显式公开 HF repo |
| POST | `/v1/telemetry/import` | 校验 JSON，mock 隔离，非 mock 持久化 |
| POST | `/v1/telemetry/probe` | 参数数组、`shell:false`、白名单环境、真实探针 |
| POST | `/v1/datasets/scan` | 允许根内 realpath 扫描与脱敏路径 |
| POST | `/v1/datasets/allocate` | 确定性比例/样本数分配与 token 估算 |
| POST | `/v1/artifacts/preview` | 冻结核心 YAML/Python/Shell/PowerShell |
| POST | `/v1/jobs` | 幂等创建不可变 draft 快照 |
| GET | `/v1/jobs/:id` | draft 快照与审计信息 |

未实现 start/cancel/retry/SSE/repair apply/产物下载；`/health` 明确 `training:false`、`repairApply:false`。

## 3. 依赖与运行

后端依赖：Fastify、`@fastify/cors`、`@fastify/swagger`、Zod、zod-to-json-schema、yaml。开发依赖：tsx、tsup、TypeScript、Vitest、Swagger Parser、Node 类型。

`cookie@1.0.2` override 用于匹配当前 Fastify `light-my-request` 的 CommonJS 加载方式，避免 ESM-only cookie 导致 injector 失败。根前端依赖未改动。

```bash
cd backend
npm install
npm run dev
npm run typecheck
npm test
npm run build
npm start
```

本次 shell 默认 Node 为 v18.19.1，不符合后端 `engines: >=22 <23`；所有最终门禁使用 Node **v22.23.5** 执行。部署应使用 Node 22 LTS。

## 4. 验证与退出码

| 命令 | 结果 | 退出码 |
|---|---|---:|
| `npm install`（backend） | 成功 | 0 |
| `npm run typecheck`（Node 22） | 通过 | 0 |
| `npm test`（Node 22） | **119/119**，4 文件 | 0 |
| `npm run build`（Node 22） | tsup ESM 成功，103.33 KB | 0 |
| OpenAPI Parser | 3.1.0 校验通过；无 `_def`/Zod 内部结构 | 0 |
| 真实 HTTP smoke | **14/14** 请求符合预期 | 0 |
| 根冻结核心测试 | **42/42** | 0 |
| `git diff --check -- backend` | 通过 | 0 |

真实 smoke 覆盖所有 D1 端点；HF 默认断网返回 403 `NETWORK_DISABLED`，真实探针返回 503 `PROBE_UNAVAILABLE`，均按预期计为成功的安全/不可用验证。

## 5. 安全测试

119 项后端测试中包括：

- 路径遍历、绝对路径、NUL、symlink 逃逸、配置根选择、文件/总字节上限。
- 无 token、错 token、错 scheme、非法 Origin、允许/拒绝 CORS 预检。
- 非法 JSON、未知字段、超过请求体上限、requestId 替换。
- HF 路径/URL/query/空白/额外 slash/非法字符；非法 ID 不触发 fetch。
- 手动重定向与每跳 host 白名单；禁止把用户文本拼入网络 URL。
- 探针 fake runner：argv 数组、`shell:false`、cwd 根限制、输出根限制、环境白名单、非零退出与非法输出。
- 错误/日志去除 token、环境变量、堆栈、绝对路径和控制字符。
- draft job 重复请求、冲突、并发、重启、损坏 JSON、schema 不符、幂等索引损坏、审计脱敏。
- mock 遥测不落真实校准记录；冻结 sample 的 1-based sample 序号回归。

## 6. 数据真实性

- 所有 VRAM、诊断、Auto-Heal 与产物内容来自冻结核心，没有服务层公式副本。
- GiB 数值保持核心精度，不在服务层四舍五入后反算。
- 遥测校验 finite/nonnegative、schema、单位字段、GPU 名称与容量 `epsilon<=1e-9`、allocator 大小写、TCC/OS 一致性、递增 sample 序号与峰值关系。
- mock 由 `probeVersion` 显式识别，不进入 `VRAM_SURGEON_HOME/telemetry` 真实记录。
- 数据集 token 数固定返回 `{ exact:false, method:"bytes_div_4" }`，不声称 tokenizer 精确计数。

## 7. 冻结区与证据

证据目录：`docs/07_v2_evidence/backend-d1/`

- `verification.log`：Node 22 typecheck/test/build 原始日志。
- `core-tests.log`：冻结核心 42/42。
- `smoke.log`、`smoke-results.json`、`server.log`：真实服务 14 项 HTTP 结果。
- `openapi.json`：真实服务生成且 Parser 验证的 OpenAPI 3.1。
- `frozen-sha256.txt`：13 项冻结 SHA 与根 package/lock 当前 SHA。
- `frozen-diff.txt`：0 bytes。
- `preexisting-root-diff.txt`：开工前已有的根 package/lock/tsconfig 工作树变更，仅作分离记录。
- `diff-check.txt`：空白错误检查。

`src/core/**`、`python-probe/**`、`docs/01_ARCH_CONTRACT.md`、根 `tsconfig.json`、`vitest.config.ts`、前端 `src/pages`、`src/components`、`src/lib`、`src/styles`、`tests/e2e` 的 diff 均为 **0 bytes**。13 项核心冻结 SHA 与授权基线一致。

根 `package.json`/lockfile 与 `tsconfig.json` 在开工前已有未提交变更；本棒未修改它们，当前 SHA 已记录，不能将这些既有变更误报成本棒清零。未新增前端依赖。

## 8. 环境待办与未闭环项

- **真实 GPU 探针：PENDING**。当前 Linux/WSL 环境无可用 CUDA，真实端点诚实返回 503；未用 mock 冒充真机。
- **Windows 真机：PENDING**。未在 RTX 5050 Windows/WDDM 目标机执行探针或训练；Linux 仅做跨平台静态/模拟测试。
- **真实 HF 在线拉取：PENDING**。默认断网；安全 fetch/重定向由 fake fetch 测试覆盖，未进行公网实拉。
- D2 训练编排、取消、重试、SSE、修复与产物下载不在本棒范围。

## 9. 交接

- 变更目录：`backend/`、`docs/07_v2_evidence/backend-d1/`、本报告。
- typecheck：通过；unit：119/119；build：通过；OpenAPI：3.1.0 PASS。
- 安全测试：通过。
- 真实探针：**PENDING（无可用 CUDA，503 PROBE_UNAVAILABLE）**。
- 冻结区 diff：0 bytes；根既有变更未触碰。
- 未闭环项：真实 GPU、Windows 真机、公网 HF 实拉。
- **是否请求进入 D2：否，等待独立后端审核窗口。不得自报 VERIFIED。**

---

## 10. D1-R1 独立审核修复闭环（2026-11-27）

> 输入：`docs/14_BACKEND_D1_AUDIT.md` RETURN，13 项 OPEN（3 HIGH、9 MEDIUM、1 LOW）。
> 状态：**FIXED-PENDING-REVIEW**。本章追加，不修改既有 D1 记录；不进入 D2。

### 10.1 逐项修复

| Finding | 修复 | 回归证据 |
|---|---|---|
| D1-A01 HIGH | Windows+TCC 一律 `TELEMETRY_OS_INVALID`；校验 Windows/WDDM/Linux 矩阵，禁止 Windows 映射为 `linux_headless` | `r1-security.test.ts` D1-A01 |
| D1-A02 HIGH | 非 mock 必须 CUDA 可用；容量、reserved、peak、free、free+reserved、校准基线均做物理上校验，失败不落盘 | D1-A02 |
| D1-A03 HIGH | draft 读取与幂等重放核验 ID、`CORE_VERSION`、完整 13 SHA、内嵌 audit 与 JSONL 完全一致；损坏 fail closed | D1-A03、`jobs.test.ts` |
| D1-A04 MEDIUM | 超时/stdout 超限调用进程树终止；Windows 使用 `taskkill /PID <pid> /T /F`、argv、`shell:false` | D1-A04；Windows 真机 PENDING |
| D1-A05 MEDIUM | Python 配置路径允许空格/中文/Windows 路径，拒绝控制字符与引号 | D1-A05 |
| D1-A06 MEDIUM | 原始 JSON 扫描与解析后深度检查双保险，上限 64；超深稳定返回 400 `JSON_DEPTH_EXCEEDED` | D1-A06 |
| D1-A07 MEDIUM | 运行时根先 canonicalize 最近存在父目录，再以真实路径执行仓库包含性检查 | D1-A07 |
| D1-A08 MEDIUM | probe/telemetry/jobs 实际写入父目录逐段 `lstat`、拒绝 symlink、realpath 后复核允许根 | D1-A08 |
| D1-A09 MEDIUM | 遥测文件名改用服务端 fresh UUID，客户端 requestId 不再作为存储键 | D1-A09 |
| D1-A10 MEDIUM | HF 镜像仅 `VRAM_SURGEON_HF_ALLOW_MIRROR=true` 显式启用；每跳 host 校验；流式响应上限 1 MiB，超限 abort | D1-A10 |
| D1-A11 LOW | analyze/models/telemetry/datasets/artifacts/jobs 均定义具体 Zod 响应模型并生成 OpenAPI `data` schema | D1-A11、`openapi.json` |
| D1-A12 MEDIUM | Zod 升级 **4.6.7**，迁移至内置 `z.toJSONSchema`；allocation 增加 `.max(100_000)`；Vitest 升级 **5.1.2** | D1-A12、audit 日志 |
| D1-A13 MEDIUM | 文件 fsync 后 rename/link，再 fsync 父目录；新目录/audit 文件创建后 fsync 父目录；崩溃中断恢复测试 | D1-A13 |

### 10.2 最终门禁（Node v22.23.5）

| 门 | 结果 |
|---|---|
| backend `npm install` | PASS |
| backend `npm run typecheck` | PASS，退出码 0 |
| backend `npm test` | **132/132**（5 文件） |
| backend `npm run build` | PASS，115.07 KB |
| OpenAPI 3.1 Parser | PASS；具体响应 schema，无 Zod 内部结构 |
| 编译后真实 HTTP smoke | **14/14** |
| 核心测试 | **42/42** |
| 根类型检查与单元测试 | **107/107** |
| `npm audit --omit=dev` | **0 vulnerabilities** |
| 完整 `npm audit` | **0 HIGH / 0 CRITICAL**；仅 1 LOW（esbuild 开发服务器公告） |
| 冻结区 diff | **0 bytes**；13 项 SHA 一致 |
| 禁止类型/命令原语 | 无 any、ts-ignore、ts-expect-error、shell:true、exec/eval |

### 10.3 证据

目录：`docs/07_v2_evidence/backend-d1-r1/`

- `verification-node22.log`：install/typecheck/test/build/production audit。
- `root-typecheck-tests.log`、`core-tests.log`：根 107 与核心 42。
- `smoke.log`、`smoke-results.json`、`server.log`、`openapi.json`：真实服务 14 项 HTTP 与生成契约。
- `npm-audit-full.log`、`npm-audit-production.log`、`dependency-versions.log`：完整/生产审计与 Zod/Vitest 版本。
- `frozen-sha256.txt`、`frozen-diff.txt`、`static-checks.log`：冻结与静态边界。

### 10.4 环境待办与交接

- 真实 GPU：**PENDING**（无 CUDA，503 `PROBE_UNAVAILABLE`）。
- Windows 真机：**PENDING**（taskkill、空格/中文路径、PowerShell 5.1 未在目标机执行）。
- 公网 HF 实拉：**PENDING**（默认断网；镜像/重定向/字节上限为 fake fetch 回归）。
- 仅修改 `backend/`、本报告与 `docs/07_v2_evidence/backend-d1-r1/`；未修改审核报告、契约、核心、探针、前端或根依赖。
- **是否请求进入 D2：否，等待原独立审核窗口复验。不得自报 VERIFIED。**

---

## 11. backend-D2 真实训练编排闭环（2026-11-27）

> 本棒：backend-D2
> 状态：**FIXED-PENDING-REVIEW**
> 授权输入：D1-R1 独立复验 PASS；`docs/10_BACKEND_SERVICE_CONTRACT.md` §6.2/§7/§9/§11。
> 范围：仅修改 `backend/`、本报告与 `docs/07_v2_evidence/backend-d2/`；未 commit/push/deploy，未创建子会话，未进入联合封版。

### 11.1 交付范围

- 不可变 draft 快照继续保存在 `<home>/jobs/<jobId>.json`；新增 `<jobId>.execution.json` 原子发布状态、attempt、幂等记录、内嵌审计和状态哈希。
- 执行审计写入 `<jobId>.execution.audit.jsonl`；状态先原子落盘，审计可在重启时按内嵌审计补齐。JSONL 不是状态前缀、状态哈希不符、产物哈希不符或事件序列断裂均 fail closed。
- 每个 attempt 使用 `<artifactRoot>/jobs/<jobId>/attempts/<UUID>/`，独立保存 `attempt.json`、`stdout.log`、`stderr.log`、核心产物、`manifest.json` 和可选 `telemetry.json`；重试不覆盖历史。
- 真实 runner 默认使用 `spawn(executable, args[], { shell:false })`。训练可执行文件仅来自 `VRAM_SURGEON_TRAIN_PYTHON`（默认回退到 probe Python），脚本必须真实位于 workspace root 内且为 `.py`，参数只作为 argv 元素。
- 子进程 cwd 为当前 attempt 目录；环境按白名单构造，不继承完整宿主环境，并设置 HF/Transformers offline。stdout/stderr 同步落盘、UTF-8 解码、逐行脱敏、显式 pause/resume 背压、每流字节限额和超限终止。
- POSIX 使用独立进程组与 `process.kill(-pid, 'SIGKILL')`；Windows 使用 `taskkill /PID <pid> /T /F`、argv 与 `shell:false`。直接进程终止仅作为 Windows 进程树终止失败后的兜底。
- `VRAM_SURGEON_MAX_GPU_JOBS` 默认 1；只有显式配置才允许更高并发。排队任务在槽位释放后调度，重复 start（包括终态重放）不会生成第二个进程。
- 修复预演与应用只调用冻结核心 `solveAutoHeal`；应用前重新计算并核验 plan SHA，原子生成新的 repair attempt。产物只调用冻结核心 `generateArtifacts`，服务层没有公式副本。
- `trainingExecution.kind` 区分 `training` 与 `process-smoke`。真实编译后 smoke 使用 `process-smoke` 且 `fakeRunner:false`，不把普通 Python 进程成功冒充 GPU 训练。

### 11.2 D2 端点

| 方法 | 路径 | 行为 |
|---|---|---|
| POST | `/v1/jobs/:id/start` | draft 校验、原子 attempt、入队/运行；重复 start 幂等重放 |
| POST | `/v1/jobs/:id/cancel` | 排队取消或运行中取消；终止进程树；重复 cancel 幂等 |
| POST | `/v1/jobs/:id/retry` | failed/cancelled 生成新 attempt；请求体 `idempotencyKey` 幂等 |
| GET | `/v1/jobs/:id/events` | 认证 SSE，重放持久事件并推送 log/telemetry/transition，终态关闭 |
| GET | `/v1/jobs/:id/artifacts` | 列出指定或最新 attempt 的核心产物、SHA、大小和遥测摘要 |
| GET | `/v1/jobs/:id/artifacts/download?artifactId=...&attempt=...` | 按 manifest 白名单下载；realpath、lstat、O_NOFOLLOW、大小和 SHA 复核 |
| POST | `/v1/repair/preview` | 冻结核心修复预演，不生成 attempt |
| POST | `/v1/repair/apply` | 核验 plan SHA，原子生成 repair attempt；`idempotencyKey` 幂等 |
| GET | `/v1/jobs/:id` | D1 draft 字段 + 当前状态、attempt、编排状态和完整审计 |

训练脚本 stdout 可选输出 `VRAM_SURGEON_TELEMETRY=<JSON>`；JSON 必须通过现有 `vram-telemetry/1`、GPU/容量/OS 语义校验。未输出时 attempt 明确记录 `telemetry.status:"not-reported"`，不伪造峰值。

### 11.3 测试与退出门（Node v22.23.5）

| 门 | 结果 |
|---|---|
| backend `npm install` / `npm run typecheck` | PASS |
| backend `npm test` | **154/154**，6 文件（原 D1/D1-R1 132 + D2 22） |
| backend `npm run build` | PASS，177.76 KB |
| OpenAPI 3.1 Parser | PASS，18 paths；D2 JSON/SSE/download 响应均由实现生成 |
| 编译后真实 HTTP/SSE smoke | **35/35**；真实 Python `process-smoke`，非 fake runner |
| 原 D1 编译后 HTTP smoke | **14/14**，证据保存在 `backend-d2/d1-smoke/` |
| 冻结核心测试 | **42/42** |
| 根类型检查与单元测试 | **107/107** |
| backend 生产 `npm audit` | **0 vulnerabilities** |
| backend 完整 `npm audit` | **0 HIGH / 0 CRITICAL**；1 LOW（esbuild Windows 开发服务器公告） |
| 根生产 `npm audit` | **0 vulnerabilities** |
| Zod / Vitest | **4.6.7 / 5.1.2** |
| 冻结区 diff | **0 bytes**；16 项基线 SHA 全部一致，其中核心 13 项一致 |
| 禁止构造 | 无 any、`as any`、`<any>`、ts-ignore、ts-expect-error、`shell:true`、`exec()`、`eval()` |

D2 22 项测试覆盖：状态迁移、启动/取消幂等、终态 start 重放、失败/取消重试、新 attempt 历史隔离、默认/显式并发、超时、POSIX 子孙进程树、Windows taskkill 静态回归、stdout/stderr 背压、日志限额、修复核心一致性与幂等、live/replay SSE、产物下载/穿越/symlink/哈希、遥测校验、日志脱敏、running/queued 崩溃恢复、状态—审计—事件崩溃窗口、状态/审计/事件/产物损坏 fail closed、孤立 attempt fail closed、Python 空格/中文路径与 `shell:false`。

### 11.4 数据真实性与环境待办

- **真实 GPU 训练：PENDING。** 当前 Linux/WSL 无可用 CUDA；真实 probe 仍诚实返回 503 `PROBE_UNAVAILABLE`。未用 fake/mock/SwiftShader 冒充训练成功。
- **真实 Windows 训练：PENDING。** 当前环境没有目标 Windows/RTX 5050/WDDM 真机；`taskkill /T /F`、PowerShell 5.1、空格/中文路径的真机执行仍待验证。Linux 仅完成静态/模拟与真实 POSIX 进程树测试。
- **真实框架训练：PENDING。** 用户提供的 workspace 内 Python 脚本可以通过真实 runner 执行，但当前未在目标 GPU/Windows 上运行 Unsloth/LlamaFactory 训练，也未保留真实训练遥测。
- **公网 HF 实拉：PENDING。** 默认离线；D1 的镜像、重定向和响应字节上限 fake-fetch 回归保持有效。
- `process-smoke` 的 `succeeded` 只表示真实 Python 子进程退出码为 0；证据明确记录 `telemetry.status:"not-reported"` 与 `realGpuTraining:"PENDING_NO_CUDA_AND_NO_WINDOWS"`。

### 11.5 冻结哈希

13 项核心冻结 SHA-256 与 D1-R1 基线逐项一致：

| 文件 | SHA-256 |
|---|---|
| `src/core/types.ts` | `e4fe39aab0296c0a728452a2a418cfa340130c17336eb6afe1df08c26da6c0a7` |
| `src/core/constants.ts` | `e7c42a3d1f0c70e5183086842c06e6e33bd5d3fceefb101280db97ec6ce5c6f4` |
| `src/core/index.ts` | `720c0d9d681a52515f11c9b0b8a45721aedbf588745eefa1929879e569ac179c` |
| `src/core/presets/gpus.ts` | `1887380fe037a69416fef5df569f58f4f16de775c1c8196654b065d4d4103ee8` |
| `src/core/presets/models.ts` | `340ecff733e8a91f96d14cf995406dc4cdafc8c076cb192dc14cffce340ca913` |
| `src/core/hf-parser/index.ts` | `9f06c98ed576faf241d05fa35f354777c62882d9356ee76459c111ad9f8226cb` |
| `src/core/physics-engine/index.ts` | `a764fcf08a918df0cb3e771818c306380d34c3406c725e8c152589a28fcab5be` |
| `src/core/oom-diagnostician/index.ts` | `f22c40e7d332f9cb19605565d70d7d41bdacfb530b6a1a8dd4149e0b13a7bf5c` |
| `src/core/codegen/index.ts` | `eb84146773e7d5a4f6908ce7724685ad13da4f5e805f367fee884fc605612273` |
| `python-probe/vram_telemetry_probe.py` | `996895d1454bd90d01388a6f641c35451d56d1b0f16ca1b28d6cdad0e10607cd` |
| `python-probe/sample_rtx5050_telemetry.json` | `e6b31df07bc4c5c73bd8b97bd501bdeae1fc5cebb56d1b56ffcf9124a2f7fea3` |
| `docs/01_ARCH_CONTRACT.md` | `0309dbfeacf72d96d8568435e9121b01fca92cda38d5a16dba66e273af4ec0f7` |
| `tsconfig.json` | `125096a90fcb1565875bf29403f3e580fcc0a28f5e68ade27057383166af4cd2` |

根 `package.json`、`package-lock.json`、`vitest.config.ts` 也与 D1-R1 的 16 项基线一致；它们工作树中的既有未提交变更不是本棒引入。

### 11.6 证据索引

目录：`docs/07_v2_evidence/backend-d2/`

- `verification-node22.log`：Node 22 install/typecheck/test/build。
- `root-typecheck-tests.log`：核心 42/42、根 107/107。
- `npm-audit-production.log`、`npm-audit-full.log`、`npm-audit-summary.log`、`root-npm-audit-production.log`、`dependency-versions.log`。
- `openapi.json`、`openapi-validation.log`：真实服务生成并独立校验。
- `smoke-results.json`、`sse-smoke.log`、`server.log`：编译后真实 Python process-smoke 与 live SSE 35/35，覆盖 start/cancel/retry/repair apply/timeout/log limit/concurrency/artifacts。
- `d1-smoke/`：原 D1 编译后 HTTP 14/14。
- `frozen-sha256.txt`、`frozen-diff.txt`、`frozen-checks.log`、`static-checks.log`。
- `source-sha256.txt`、`evidence-sha256.txt`：后端源码/测试/脚本与最终证据哈希。

### 11.7 交接

- 本棒：**backend-D2**；状态：**FIXED-PENDING-REVIEW**。
- 端点：§11.2 所列 8 个新增操作 + 扩展 job GET。
- 测试：backend **154/154**；核心 **42/42**；根 **107/107**；OpenAPI PASS；真实 HTTP/SSE **35/35**；D1 HTTP **14/14**。
- 真实训练：**PENDING（无可用 CUDA、无 Windows 目标机、未运行真实 GPU 框架训练）**。
- 冻结：核心 13 项一致，16 项基线一致，冻结区 diff **0 bytes**。
- 未闭环：真实 GPU/Windows 训练与遥测、Windows 进程树/PowerShell 5.1 真机、公网 HF 实拉。
- **停止在 FIXED-PENDING-REVIEW，等待新的独立后端审核窗口；不自行进入联合封版，不自报 VERIFIED。**

---

## 12. backend-D2-R1 独立审核修复闭环（2026-11-27）

> 本棒：backend-D2-R1
> 状态：**FIXED-PENDING-REVIEW**
> 输入：`docs/16_BACKEND_D2_AUDIT.md` RETURN，D2-A01 至 D2-A04 四项 OPEN。
> 范围：仅修改 `backend/`、本报告与 `docs/07_v2_evidence/backend-d2-r1/`；未修改审核报告、核心、探针、前端、契约或根依赖；未 commit/push/deploy，未创建子会话，不进入联合封版。

### 12.1 逐项修复

| Finding | 修复 | 回归证据 |
|---|---|---|
| D2-A01 HIGH | 启动获取 `<home>/service.lock` 独占锁，持久化 instanceId/PID/bootId；attempt 持久化 instanceId、attemptId、start token、PID/PGID 与 Linux boot/start token。恢复前校验 `/proc` 进程组和 instance/attempt/start-token 环境身份，仅终止已验证旧树并确认退出；无法确认或超时 fail closed。Windows 使用 `taskkill /PID <pid> /T /F` | `d2-r1-process-recovery.test.ts`；编译后杀后端→重启→retry 中旧父子进程均退出，重试期间并发训练父进程数 **1** |
| D2-A02 MEDIUM | 新增 `EventStore`：每 job 显式事件条数/字节上限、分段条数/字节上限、批量持久化、哈希链、原子 meta、轮转垃圾清理和可恢复 sequence；SSE 按分段流式读取并支持 `Last-Event-ID`，重放字节有界 | `d2-r1-events.test.ts`；编译 smoke 的 1 KiB 噪声日志产生 498 条事件，轮转后保留 **242 条 / 40,279 bytes / 4 段**，丢弃 256 条，磁盘占用低于上限 |
| D2-A03 MEDIUM | drain 与 close/error 使用同一可取消等待，drain listener 和 disconnect waiter 成对清理；新增全局连接数、单连接队列字节、重放字节限制；服务关闭同时关闭 SSE registry | `d2-r1-sse.test.ts`：背压断连、服务关闭、背压服务关闭、Last-Event-ID、连接限额、队列限额全部通过 |
| D2-A04 HIGH | 遥测校验与持久化移出成功分支；非零退出、超时、取消只要 runner 报告遥测均独立校验。合法数据写 `telemetry.json` 和峰值摘要；非法数据写 `telemetry-error.json`，状态为 `validation-failed`，绝不标 validated | `d2-r1-telemetry.test.ts`；编译 smoke 的真实 Python 进程输出 schema fixture 后 `exit 7`，job failed 且 `telemetry.status:"validated"`、`telemetry.json` 存在 |

### 12.2 关键实现边界

- 旧 D2 的 `running` attempt 若缺少可验证进程身份，D2-R1 启动恢复直接 fail closed，不静默推断进程归属。
- Linux 身份同时核对 PID 启动 token、进程组和子进程继承的 instance/attempt/start-token 环境；进程组内出现无法归属的存活成员时拒绝终止并 fail closed。
- 事件段使用 `createReadStream` + `readline` 分段读取；产品代码没有用 `readFileSync` 载入事件段。meta 与 job/attempt 状态仍使用小文件原子读写。
- 日志事件按条数/延迟批量 fsync；状态、遥测和终态事件强制先 flush 日志批次再持久化，保持 sequence 顺序。
- SSE 初始重放优先保留游标之后的最新事件；因轮转或重放字节上限省略旧事件时发送 `replay-truncated`，客户端可携带最后收到的 `Last-Event-ID` 重连。
- `trainingExecution.kind:"process-smoke"` 继续明确区分普通 Python 进程验证与真实 GPU 训练。

### 12.3 最终门禁（Node v22.23.5）

| 门 | 结果 |
|---|---|
| backend `npm install` / `npm run typecheck` | PASS |
| backend `npm test` | **170/170**，10 文件（D2 154 + D2-R1 16） |
| backend `npm run build` | PASS，209.94 KB |
| OpenAPI 3.1 Parser | PASS，18 paths |
| 编译后真实 HTTP/SSE smoke | **37/37**，真实 Python process-smoke，非 fake runner |
| D1 编译后 HTTP smoke | **14/14** |
| 编译后真实 POSIX 杀后端→重启→retry | **1/1**；旧树回收，并发父进程数 1 |
| 冻结核心测试 | **42/42** |
| 根类型检查与单元测试 | **107/107** |
| backend 生产 `npm audit` | **0 vulnerabilities** |
| backend 完整 `npm audit` | **0 HIGH / 0 CRITICAL**；1 LOW（esbuild Windows 开发服务器公告） |
| 根生产 `npm audit` | **0 vulnerabilities** |
| Zod / Vitest | **4.6.7 / 5.1.2** |
| 冻结 16 项 SHA | 与 D1-R1/D2 基线逐项一致；核心 13 项一致 |
| 冻结区 diff | **0 bytes** |
| 禁止构造 | 无 any、`as any`、`<any>`、ts-ignore、ts-expect-error、`shell:true`、`exec()`、`eval()` |

### 12.4 数据真实性与环境待办

- **真实 GPU 训练：PENDING。** 当前 Linux/WSL 无可用 CUDA，未运行 Unsloth/LlamaFactory 真实训练。
- **真实 Windows 训练/崩溃恢复：PENDING。** `taskkill /T /F` 已有静态/模拟回归，但未在目标 Windows/RTX 5050/WDDM 机器执行。
- **PowerShell 5.1：PENDING。** 未在 Windows 真机解析或执行核心产物。
- **公网 HF 实拉：PENDING。** 默认离线，未进行公网实拉。
- smoke 中 `exit 7` 遥测使用明确的 schema fixture，只验证真实子进程输出链和失败落盘，不作为真实 GPU 遥测证据。

### 12.5 证据索引

目录：`docs/07_v2_evidence/backend-d2-r1/`

- `verification-node22.log`：Node 22 install/typecheck/170 tests/build。
- `root-typecheck-tests.log`：核心 42/42、根 107/107。
- `smoke-results.json`、`sse-smoke.log`、`server.log`、`openapi.json`、`openapi-validation.log`：编译后 37/37 HTTP/SSE、事件轮转和失败遥测。
- `d1-smoke/`：D1 编译后 HTTP 14/14。
- `compiled-crash-recovery.log`：编译服务杀后端→重启→retry，旧树退出且并发父进程数 1。
- `npm-audit-production.log`、`npm-audit-full.log`、`npm-audit-summary.log`、`root-npm-audit-production.log`、`dependency-versions.log`。
- `frozen-sha256.txt`、`frozen-diff.txt`、`frozen-checks.log`、`static-checks.log`。
- `source-sha256.txt`、`package-report-sha256.txt`、`final-scope.log`、`evidence-sha256.txt`。

### 12.6 交接

- 本棒：**backend-D2-R1**；状态：**FIXED-PENDING-REVIEW**。
- D2-A01 至 D2-A04 已逐项修复并追加回归；端点契约保持不变。
- 测试：backend **170/170**；核心 **42/42**；根 **107/107**；OpenAPI PASS；真实 HTTP/SSE **37/37**；D1 HTTP **14/14**；编译崩溃恢复 **1/1**。
- 真实训练：**PENDING（无 CUDA、无 Windows 目标机、未运行真实 GPU 框架训练）**。
- 冻结：16 项基线一致，核心 13 项一致，冻结区 diff **0 bytes**。
- 未闭环：真实 GPU/Windows 训练与遥测、Windows 进程树/崩溃恢复真机、PowerShell 5.1 真机、公网 HF 实拉。
- **等待原独立后端审核窗口复验；不得进入联合封版，不自报 VERIFIED。**

---

## 13. backend-D2-R2 事件崩溃一致性修复（2026-11-27）

> 本棒：backend-D2-R2
> 状态：**FIXED-PENDING-REVIEW**
> 输入：`docs/16_BACKEND_D2_AUDIT.md` §9 D2-R1 复验 RETURN；原 D2-A01～A04 已 CLOSED，仅 D2-R1-A01 OPEN。
> 范围：只修复事件发布顺序；未修改 docs/16、核心、探针、前端、契约或根依赖；未 commit/push/deploy，未创建子会话，不进入联合封版。

### 13.1 D2-R1-A01 修复

- `EventStore.appendLog` 现在只分配批次内 sequence、入队并调度 flush，不再立即 `bus.publish`。
- `flush` 在以下步骤全部成功后才按 sequence 顺序 publish：
  1. 分段文件写入并 `fsync`；
  2. 新分段父目录 `fsync`；
  3. 原子提交包含 `lastSequence` 的 meta；
  4. 轮转垃圾清理完成；
  5. 更新内存持久化状态。
- 因此未发布批次即使崩溃丢失，也不会被任何客户端引用；已发布 sequence 在重启后一定有不复用的持久化游标。轮转仍只丢弃已过保留期的旧事件，`Last-Event-ID` 不会退回可用历史之前。
- transition 与 telemetry 继续使用 `appendDurable`，持久化后才由 JobStore publish。

### 13.2 回归证据

- 单元回归 `d2-r1-events.test.ts`：appendLog 后、flush 前 `bus.publish` 调用为 0；flush 后 meta 已提交且 publish 顺序为 1、2；新 EventStore 重启后同游标重放连续，下一 sequence 为 3。
- 真实服务回归 `d2-r2-event-crash.test.ts`：
  1. 真实 Python 进程输出 live 日志，SSE 客户端收到 `sequence:5`；
  2. 收到时 meta 已存在且 `lastSequence:5`；
  3. 立即对编译后后端发送 SIGKILL；
  4. 重启恢复旧进程树，使用相同 `Last-Event-ID:5` 重连；
  5. 恢复事件为 `[6]`，retry 事件为 `[7,8,9,10,11]`，最终 `lastSequence:11`；
  6. 无 `EVENT_CURSOR_INVALID`、无序列复用、无跳号。

### 13.3 最终门禁（Node v22.23.5）

| 门 | 结果 |
|---|---|
| backend `npm install` / `npm run typecheck` | PASS |
| backend `npm test` | **171/171**，11 文件（D2-R1 170 + D2-R2 1） |
| backend `npm run build` | PASS，209.97 KB |
| OpenAPI 3.1 Parser | PASS，18 paths |
| 编译后真实 HTTP/SSE smoke | **37/37** |
| D1 编译后 HTTP smoke | **14/14** |
| 编译后 live event SIGKILL→同 Last-Event-ID 重连 | **1/1**；5→6→7..11 连续 |
| 编译后旧训练进程树 SIGKILL→重启→retry | **1/1**；并发训练父进程数 1 |
| 冻结核心测试 | **42/42** |
| 根类型检查与单元测试 | **107/107** |
| backend 生产 `npm audit` | **0 vulnerabilities** |
| backend 完整 `npm audit` | **0 HIGH / 0 CRITICAL**；1 LOW esbuild |
| 根生产 `npm audit` | **0 vulnerabilities** |
| Zod / Vitest | **4.6.7 / 5.1.2** |
| 冻结 16 项 SHA / 核心 13 项 | 与基线一致 |
| 冻结区 diff | **0 bytes** |
| 禁止构造 | 无 any、`as any`、`<any>`、ts-ignore、ts-expect-error、`shell:true`、`exec()`、`eval()` |

### 13.4 环境待办与交接

- **真实 GPU/Windows/PowerShell 5.1/公网 HF：PENDING**，保持 D2-R1 结论，不以 process-smoke 或 fixture 冒充真机。
- 证据目录：`docs/07_v2_evidence/backend-d2-r2/`，包含 `verification-node22.log`、`compiled-event-crash-reconnect.log`、`compiled-process-crash-recovery.log`、`smoke-results.json`、OpenAPI、审计、冻结与源码/证据哈希。
- 本棒：**backend-D2-R2**；状态：**FIXED-PENDING-REVIEW**。
- **等待原独立后端审核窗口复验；不得进入联合封版，不自报 VERIFIED。**

---

## 14. PBA 后端返修：Windows 进程归属（2026-11-29）

> 本棒：backend PBA-R1
> 状态：**FIXED-PENDING-REVIEW**
> 输入：`docs/19_PUBLIC_BACKEND_AUDIT.md` PBA-A01 HIGH 与 `security/static-review.json`。
> 范围：只改 backend 进程归属实现/测试、本报告与 `docs/07_v2_evidence/pba-backend-r1/`；未改前端、核心、契约、docs/19 或根依赖；未 commit/push/deploy，未创建子会话，不进入联合封版。

### 14.1 PBA-A01 修复

- 删除固定 `windows-pid:<pid>` token；Windows attempt 现持久化 `windows-creation:<FILETIME>`。
- 使用配置的 Python 以 argv、`shell:false` 调用服务固定 ctypes 辅助脚本，通过 `OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION)` 与 `GetProcessTimes` 读取进程创建时间。PID 仅作为数值参数，不拼接 shell 命令。
- 崩溃恢复先重新查询当前 PID 的创建时间：进程不存在则无需终止；创建时间与持久化 token 不一致则判定 PID 已复用，**不调用 taskkill**；查询失败、拒绝访问、超时或 token 非法均 fail closed。
- 只有创建时间完全匹配才执行 `taskkill /PID <pid> /T /F`（argv、`shell:false`），随后继续查询确认退出；若此时 PID 已被不同创建时间的新进程复用，只视为原进程已退出，不进行第二次终止。
- runner 捕获身份失败时不再对无法验证的 PID 调用树终止，只直接结束其刚创建的子进程句柄并使 attempt 失败。
- Linux 的 boot/start token、进程组和 instance/attempt/start-token 环境身份校验保持不变。

### 14.2 回归

- `pba-windows-identity.test.ts`：
  - 同 PID 不同创建时间：拒绝终止；
  - 旧 `windows-pid` token：查询和终止均不调用；
  - 创建时间查询拒绝：fail closed；
  - 创建时间匹配：终止一次并确认退出；
  - 真实 Windows 子进程创建时间查询与 taskkill 条件回归已编写，当前 Linux 环境跳过，真机保持 PENDING。
- POSIX 崩溃后旧训练父子进程回收、retry 并发父进程数 1 的编译回归保持通过。
- live event SIGKILL 后同 Last-Event-ID 重连保持 sequence 5→6→7..11 连续。

### 14.3 最终门禁（Node v22.23.5）

| 门 | 结果 |
|---|---|
| backend `npm install` / `npm run typecheck` | PASS |
| backend `npm test` | **175 passed / 1 skipped**，12 文件；跳过项仅为 Linux 上不可执行的真实 Windows 回归 |
| backend `npm run build` | PASS，214.64 KB |
| OpenAPI 3.1 Parser | PASS，18 paths |
| 编译后真实 HTTP/SSE smoke | **37/37** |
| D1 编译后 HTTP smoke | **14/14** |
| 编译后 POSIX 进程树崩溃恢复 | **1/1** |
| 编译后 live-event SIGKILL→同 Last-Event-ID 重连 | **1/1** |
| 冻结核心测试 | **42/42** |
| 根类型检查与单元测试 | **107/107** |
| backend 生产 `npm audit` | **0 vulnerabilities** |
| backend 完整 `npm audit` | **0 HIGH / 0 CRITICAL**；1 LOW esbuild |
| 根生产 `npm audit` | **0 vulnerabilities** |
| Zod / Vitest | **4.6.7 / 5.1.2** |
| 冻结 16 项 SHA / 核心 13 项 | 与基线一致 |
| 冻结区 diff | **0 bytes** |

### 14.4 环境待办与交接

- **真实 Windows 进程树/崩溃恢复：PENDING。** 当前 Linux/WSL 未执行条件回归中的 Windows API 查询与 taskkill 真机路径；不以模拟测试冒充真机通过。
- **真实 GPU/Windows 训练、PowerShell 5.1、公网 HF：PENDING。**
- 证据目录：`docs/07_v2_evidence/pba-backend-r1/`，包含完整门禁、HTTP/SSE、D1、两类编译崩溃恢复、Windows 身份模拟、OpenAPI、审计、冻结与哈希。
- 本棒：**backend PBA-R1**；状态：**FIXED-PENDING-REVIEW**。
- **等待原审核窗口复验；不得进入联合封版，不自报 VERIFIED。**
