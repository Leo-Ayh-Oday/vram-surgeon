# backend-D1 独立审核报告

> 审核对象：backend-D1
> 审核日期：2026-11-27
> 审核方式：独立窗口只读审核；仅新增本报告与 `docs/07_v2_evidence/backend-d1-audit/` 证据，未修改产品源码，未 commit/push/deploy。
> 依据：`docs/10_BACKEND_SERVICE_CONTRACT.md` v1.0.0、`docs/11_BACKEND_D1_EXECUTION_PROMPT.md`、`docs/12_BACKEND_AUDIT_PROMPT.md`、`docs/13_BACKEND_D1_CLOSURE_REPORT.md`。

## 1. 最终格式

- **审核对象：** backend-D1
- **结论：RETURN**
- **自动门：PASS（Node 22.23.5）**
- **安全门：FAIL**
- **数据真实性：FAIL**
- **Windows：静态门 FAIL；真机执行 PENDING**
- **Finding 清单：13 项 OPEN（3 HIGH、9 MEDIUM、1 LOW）**
- **环境待办：真实 GPU、Windows 真机、公网 HF 实拉**
- **是否允许进入 D2：否**

## 2. 审核范围与冻结基线

### 2.1 冻结与 diff

- `src/core/**`、`python-probe/**`、`docs/01_ARCH_CONTRACT.md`、根 `vitest.config.ts`、前端 `src/pages`、`src/components`、`src/lib`、`src/styles`、`tests/e2e` 的 `git diff --exit-code` 均为 0。
- 审核重新计算的 16 项 SHA-256 与执行证据 `docs/07_v2_evidence/backend-d1/frozen-sha256.txt` 逐项一致，其中 13 项核心冻结 SHA 全部一致。
- 根 `package.json`、`package-lock.json`、`tsconfig.json`、`.gitignore` 仍有工作树 diff，但其 SHA 与执行者记录的开工前基线一致；这些是既有前端/根配置变更，不能归因于 backend-D1。
- backend 源码未发现 `any`、`as any`、`<any>`、`@ts-ignore`、`@ts-expect-error`。
- 产品源码中只有 `backend/src/adapters/core.ts` 直接导入冻结核心。
- 未发现 `exec()`、`eval()` 或 `shell:true`；探针使用 `spawn(executable, args[], { shell:false })`。

证据：`docs/07_v2_evidence/backend-d1-audit/scope.log`、`frozen-sha256.txt`、`static-checks.log`。

### 2.2 审核未修改的内容

本次审核未修改 `backend/src`、`backend/test`、核心、探针、前端、根依赖或契约。运行 `npm run build` 只重建了后端生成目录 `backend/dist`；所有运行时探针数据均位于临时目录并已清理。

## 3. 自动门与服务验证

使用 Node **v22.23.5** 执行；当前 shell 默认 Node 为 v18.19.1，会在 `npm install` 时正确触发 backend `engines: >=22 <23` 警告。

| 门 | 结果 | 证据 |
|---|---|---|
| backend `npm install` | PASS | `npm-install.log`、`verification-node22.log` |
| backend `npm run typecheck` | PASS，退出码 0 | `verification-node22.log` |
| backend `npm test` | PASS，119/119 | `verification-node22.log` |
| backend `npm run build` | PASS，退出码 0 | `verification-node22.log` |
| 冻结核心测试 | PASS，42/42 | `core-tests.log` |
| 根类型检查与单元回归 | PASS，107/107 | `root-typecheck-tests.log` |
| OpenAPI 3.1 Parser | PASS，3.1.0 | `openapi.json`、`audit-results.json` |
| 真实 HTTP D1 端点 | PASS，15/15 审核探针门 | `audit-probes.log`、`audit-results.json` |
| 编译后独立进程 smoke | PASS，14/14 请求 | `compiled-smoke.log`、`live-smoke/` |
| 临时目录与清理 | PASS | `audit-probes.ts`、`audit-results.json` |

真实 HTTP 覆盖 `/health`、OpenAPI、analyze、models/parse、telemetry import/probe、datasets scan/allocate、artifacts preview、draft job create/get、并发幂等、token、Origin、CORS、路径穿越、symlink、NUL、非法 JSON、schema、请求体上限与错误脱敏。

### 3.1 核心一致性

- `/v1/analyze` 的 `breakdown`、`diagnosis`、`previewPlan` 与冻结核心输出逐字段一致。
- `/v1/artifacts/preview` 的产物与 `breakdown` 与冻结核心输出逐字段一致。
- GiB 数值、`savedGib`、公式文本和核心 SHA 均来自核心对象，未发现服务层公式副本。
- 无 CUDA 时真实探针返回 503 `PROBE_UNAVAILABLE`，未伪造成功。
- mock 遥测返回 `mock:true` 且未写入真实校准记录。
- 数据集 token 返回 `exact:false`、`method:"bytes_div_4"`，未冒充精确 tokenizer 计数。

## 4. Finding 清单

| ID | 严重级 | 状态 | 摘要 |
|---|---|---|---|
| D1-A01 | HIGH | OPEN | Windows TCC 被接受并持久化为 `linux_headless` |
| D1-A02 | HIGH | OPEN | `cudaAvailable:false` 及物理不可能遥测可作为真实校准落盘 |
| D1-A03 | HIGH | OPEN | draft job 读取不核验核心 SHA/版本和 JSONL 审计完整性 |
| D1-A04 | MEDIUM | OPEN | Windows 探针超时只终止直接进程，不终止进程树 |
| D1-A05 | MEDIUM | OPEN | 配置 Python 路径拒绝空格和中文路径 |
| D1-A06 | MEDIUM | OPEN | JSON 请求未设置嵌套深度上限 |
| D1-A07 | MEDIUM | OPEN | 运行时根目录在 realpath 前做仓库包含性检查，可被 symlink 绕过 |
| D1-A08 | MEDIUM | OPEN | 探针生成子目录可被 symlink 替换，输出可逃逸 artifact root |
| D1-A09 | MEDIUM | OPEN | 客户端可重复 `x-request-id` 并覆盖真实遥测记录 |
| D1-A10 | MEDIUM | OPEN | HF 镜像未显式配置即可重定向，且响应体无字节上限 |
| D1-A11 | LOW | OPEN | OpenAPI 的 D1 成功响应 `data` 为未知 schema |
| D1-A12 | MEDIUM | OPEN | Zod 3.25.76 命中 HIGH advisory，且存在可达无上限数组 |
| D1-A13 | MEDIUM | OPEN | 原子写入缺少父目录 fsync，崩溃持久性不足 |

## 5. Finding 详情

### D1-A01 — Windows TCC 被接受并持久化为 `linux_headless`

- **严重级：** HIGH
- **状态：** OPEN
- **文件行号：** `backend/src/adapters/core.ts:111-113`
- **复现：** 导入 `platform:"windows"`、`driverModel:"tcc"`、`osEnv:"linux_headless"`、`displayAttached:true` 的遥测；`POST /v1/telemetry/import` 返回 200，且 `calibrationRecorded:true`。
- **根因：** 校验器把冻结探针当前的 TCC 输出当作唯一合法组合，恰好接受了契约明确禁止的“Windows TCC 误判为 `linux_headless`”。
- **必须修复：** 服务层必须 fail closed，拒绝 Windows + TCC + `linux_headless`；在契约未定义 TCC 的 `osEnv` 前，应返回 `TELEMETRY_OS_INVALID`，不得持久化。补充 WDDM/TCC/未知模式矩阵测试。
- **证据：** `audit-results.json` 中 `D1-A01`。

### D1-A02 — 非 CUDA 和物理不可能遥测可作为真实校准落盘

- **严重级：** HIGH
- **状态：** OPEN
- **文件行号：** `backend/src/adapters/core.ts:79-117`、`backend/src/schemas.ts:82-120`
- **复现：** 将 fixture 改为 `torch.cudaAvailable:false`，并把 `deviceFreeGib` 设为 1,000,000（GPU 总容量 8 GiB）；导入返回 200 并写入真实校准目录。
- **根因：** 语义校验只检查 finite/nonnegative、样本峰值关系和 GPU 容量匹配，没有要求非 mock 校准必须 CUDA 可用，也没有校验 free/reserved 与总容量的物理上界。
- **必须修复：** 非 mock 真实记录必须要求 `cudaAvailable:true`；校验 OS/platform/driverModel 一致性；校验 `deviceFreeGib <= totalCapacityGib + epsilon`、峰值和 reserved 不超过总容量；对不可能数据返回 `TELEMETRY_VALUE_INVALID` 且不得落盘。
- **证据：** `audit-results.json` 中 `D1-A02`。

### D1-A03 — draft job 读取不核验核心元数据和审计完整性

- **严重级：** HIGH
- **状态：** OPEN
- **文件行号：** `backend/src/domain/jobs.ts:118-120`、`171-175`、`280-285`
- **复现：**
  1. 创建 draft 后，将快照中的 `coreVersion` 改为 `tampered-version`、13 个核心 SHA 中的一个改为全 0；`GET /v1/jobs/:id` 仍返回 200 和篡改值。
  2. 将对应 `<jobId>.audit.jsonl` 改为非法 JSON；`GET /v1/jobs/:id` 仍返回 200。
- **根因：** 读取只做 Zod shape 校验，没有把 `coreVersion`/`coreSha256` 与冻结常量比较，也没有读取并校验 JSONL 审计；幂等重放只检查 payload hash，不检查这些元数据。
- **必须修复：** 每次读取和幂等重放均须核验快照 ID、`CORE_VERSION`、完整 `CORE_SHA256`、内嵌 audit 与 JSONL audit 一致；任何损坏返回 500 `STORAGE_CORRUPT`，不得返回成功。
- **证据：** `audit-results.json` 中 `D1-A03` 两条复现。

### D1-A04 — Windows 探针超时不终止进程树

- **严重级：** MEDIUM
- **状态：** OPEN
- **文件行号：** `backend/src/adapters/probe.ts:33-49`
- **复现：** 静态审核确认 Windows 分支仅调用 `child.kill()`；POSIX 分支使用独立进程组 `process.kill(-pid, 'SIGKILL')`，Windows 没有 `taskkill /PID <pid> /T /F` 或等效 job object。
- **根因：** 超时和 stdout 超限清理只覆盖直接子进程。
- **必须修复：** 使用参数数组、`shell:false` 调用 `taskkill /PID <pid> /T /F` 或 Windows Job Object 终止整棵树；补充真实 Windows 测试。真机验证保持 PENDING。
- **证据：** `static-checks.log`、源码行号；Windows 动态执行未执行。

### D1-A05 — 配置 Python 路径拒绝空格和中文路径

- **严重级：** MEDIUM
- **状态：** OPEN
- **文件行号：** `backend/src/config.ts:68-69`
- **复现：** `VRAM_SURGEON_PROBE_PYTHON="C:\Program Files\Python311\python.exe"` 返回 `PROBE_PYTHON_INVALID`。
- **根因：** 可执行文件正则只允许 ASCII 字母、数字、`_ . / \ -`，明确排除空格和 Unicode。
- **必须修复：** 允许经配置的绝对 Python 路径包含空格和中文；继续使用 argv + `shell:false`，不要把路径拼入命令字符串。增加 Windows 路径单元测试。
- **证据：** `audit-results.json` 中 `D1-A05`。

### D1-A06 — JSON 请求未设置嵌套深度上限

- **严重级：** MEDIUM
- **状态：** OPEN
- **文件行号：** `backend/src/app.ts:22-31`
- **复现：** 发送 20,000 层嵌套数组（40,850 bytes）；JSON 解析成功并进入 Zod，返回通用 `VALIDATION_ERROR`，不存在深度专用拒绝。
- **根因：** Fastify 默认 JSON parser 未配置 depth limit；3 MiB body limit 只限制字节数，不限制嵌套深度。
- **必须修复：** 配置 JSON parser 的深度上限或增加解析前深度检查；超深请求返回稳定 400/413，并增加边界测试。
- **证据：** `audit-results.json` 中 `D1-A06`。

### D1-A07 — realpath 前检查运行时根，symlink 可绕过源码目录禁令

- **严重级：** MEDIUM
- **状态：** OPEN
- **文件行号：** `backend/src/config.ts:50-83`
- **复现：** 将临时 `VRAM_SURGEON_HOME` symlink 到仓库 `src/core`；`loadConfig` 接受，并将 `config.home` 规范化为源码目录。
- **根因：** 仓库包含性检查发生在 `existingOrNearest()`/`realpathSync()` 之前，检查的是词法路径而非最终真实路径。
- **必须修复：** 先解析最近存在父目录并 canonicalize，再对最终 home/workspace/output/artifact 真实路径执行仓库包含性检查；拒绝 symlink/junction 逃逸。
- **证据：** `audit-results.json` 中 `D1-A07`。

### D1-A08 — 探针输出子目录 symlink 可逃逸 artifact root

- **严重级：** MEDIUM
- **状态：** OPEN
- **文件行号：** `backend/src/adapters/probe.ts:83-87`；同类风险见 `backend/src/domain/telemetry.ts:27-30`
- **复现：** 启动配置加载后，将 `<artifactRoot>/probes` 替换为指向临时外部目录的 symlink；fake runner 写入 `--output` 后，realpath 确认输出位于 artifact root 外。
- **根因：** 只 canonicalize artifact root 本身，生成子目录在使用前未重新 realpath 或 no-follow 校验。
- **必须修复：** 对每个实际写入父目录重新 canonicalize 并校验包含性；使用 no-follow/独占创建或安全目录 FD；telemetry/jobs/audit 子目录采用相同边界。
- **证据：** `audit-results.json` 中 `D1-A08`。

### D1-A09 — 重复 requestId 可覆盖真实遥测记录

- **严重级：** MEDIUM
- **状态：** OPEN
- **文件行号：** `backend/src/app.ts:26-29`、`backend/src/domain/telemetry.ts:27-30`
- **复现：** 使用相同 `x-request-id` 先后导入两份不同非 mock 遥测；磁盘文件最终只保留第二份。
- **根因：** 客户端提供的 requestId 被直接用作遥测文件名，`atomicWriteSync` 的 rename 会覆盖已有文件。
- **必须修复：** 存储键使用服务端生成 UUID 或独占创建；客户端 requestId 仅作为审计元数据。增加重复 requestId 不覆盖历史测试。
- **证据：** `audit-results.json` 中 `D1-A09`。

### D1-A10 — HF 镜像和响应大小缺少显式边界

- **严重级：** MEDIUM
- **状态：** OPEN
- **文件行号：** `backend/src/security/network.ts:3`、`24-35`、`46-53`
- **复现：**
  1. 未配置镜像时，302 到 `https://hf-mirror.com/...` 仍被跟随。
  2. fake fetch 返回 5,243,164 bytes 的合法 config JSON，服务成功解析，无响应字节上限。
- **根因：** `hf-mirror.com` 被硬编码进永久允许列表；`response.json()` 前没有 content-length 或流式字节上限。
- **必须修复：** 镜像 host 必须由显式配置启用；对重定向每一跳继续校验；按流累计响应字节并设置上限，超限 abort 并返回 `NETWORK_FAILED`。
- **证据：** `audit-results.json` 中 `D1-A10` 两条复现。

### D1-A11 — OpenAPI 成功响应 data 为未知 schema

- **严重级：** LOW
- **状态：** OPEN
- **文件行号：** `backend/src/app.ts:71-91`
- **复现：** 真实 `/v1/openapi.json` 中 `/v1/analyze` 200 响应的 `data` schema 为 `{}`。
- **根因：** 所有 D1 端点复用 `data:z.unknown()` 通用信封，未生成具体响应模型。
- **必须修复：** 为 analyze、models、telemetry、datasets、artifacts、jobs 定义响应 Zod schema，并由实现生成 OpenAPI，避免契约漂移。
- **证据：** `openapi.json`、`audit-results.json` 中 `D1-A11`。

### D1-A12 — Zod HIGH advisory 且存在可达无上限数组

- **严重级：** MEDIUM（advisory 本身为 HIGH；Bearer token 与 3 MiB body limit 降低了可达性）
- **状态：** OPEN
- **文件行号：** `backend/package.json:21`、`backend/src/schemas.ts:179-198`
- **复现：** 安装版本为 Zod 3.25.76；`npm audit --omit=dev` 退出码 1，报告 GHSA-mrhx-c7xc-m3w5（CVE-2023-54404，HIGH）。`dataset.allocation` 只有 `.min(1)`，数组元素校验完成后才由 `superRefine` 比较长度，存在 advisory 所述的无上限数组校验路径。
- **根因：** 直接依赖 `^3.24.2`，实际安装 3.25.76；分配数组未在 Zod array 层设置最大值。
- **必须修复：** 立即为 `allocation` 增加与 files 一致的 `.max(100_000)`；升级到 patched Zod 4.6.6+（当前 npm 建议 4.6.7）并完成迁移回归；将 `npm audit` 纳入退出门。
- **证据：** `npm-audit.json`、`dependency-versions.log`、`audit-results.json` 中 `D1-A12`。Advisory：<https://github.com/advisories/GHSA-mrhx-c7xc-m3w5>。

### D1-A13 — 原子写入缺少父目录 fsync

- **严重级：** MEDIUM
- **状态：** OPEN
- **文件行号：** `backend/src/storage/atomicWrite.ts:5-19`、`backend/src/domain/jobs.ts:145-169`、`192-199`
- **复现：** 静态审核确认只对文件 descriptor 执行 `fsyncSync`；rename/link 和新 audit 文件创建后未 fsync 父目录。
- **根因：** 原子性已实现，但目录项持久性未实现，断电/崩溃后可能出现文件已返回成功但目录项丢失。
- **必须修复：** rename/link 后 fsync 父目录；新 audit 文件首次创建后 fsync jobs 目录；补充崩溃恢复测试。
- **证据：** 源码行号、`static-checks.log`。

## 6. 安全门结论

**FAIL。** 基础 token、CORS、请求体字节上限、路径遍历、NUL、symlink 用户路径、非法 JSON、HF ID 校验和错误脱敏均通过；但 JSON 深度、运行时根 canonicalization、生成目录 symlink、Windows 进程树、HF 镜像/响应大小、Zod advisory 和持久化完整性仍未闭环。

## 7. 数据真实性结论

**FAIL。** 核心计算与产物一致性通过，mock 隔离和 token 估算标识通过；但 Windows TCC 误判、非 CUDA/不可能遥测、draft 核心 SHA/audit 篡改未被 fail closed，且真实遥测可被重复 requestId 覆盖。

## 8. Windows 与可移植性

- **静态门：FAIL。** Python 路径空格/中文被拒绝；Windows 超时不含进程树终止。
- **PowerShell 5.1：静态检查通过，真机 PENDING。** 冻结核心生成的 `launch.ps1` 使用 PowerShell 5.1 可解析语法，但未在 Windows 5.1 执行。
- **TCC：FAIL。** 见 D1-A01。
- **allocator 大小写：PASS（静态/单测）。** 服务层大小写归一化存在。
- **路径空格/中文：FAIL（配置 Python 路径）；其他路径真机 PENDING。**
- **真实 Windows 探针/训练：PENDING。** 当前 Linux/WSL 环境未执行 Windows 真机验证，不以静态检查冒充通过。

## 9. 证据索引

目录：`docs/07_v2_evidence/backend-d1-audit/`

| 文件 | 内容 |
|---|---|
| `npm-install.log` | 默认 Node v18 安装与 engine 警告 |
| `verification-node22.log` | Node 22.23.5 install/typecheck/test/build 原始日志 |
| `core-tests.log` | 冻结核心 42/42 |
| `root-typecheck-tests.log` | 根类型检查与 107/107 单元回归 |
| `npm-audit.json` | Zod HIGH advisory 原始结果 |
| `dependency-versions.log` | Node/npm/Zod 版本 |
| `audit-probes.ts` | 可复现真实 HTTP 与 finding 探针 |
| `audit-probes.log` | 探针运行日志：15/15 门通过，13/13 finding 复现 |
| `audit-results.json` | 每个 HTTP 门和 finding 的结构化结果 |
| `compiled-smoke.log`、`live-smoke/` | 编译后 `dist/server.js` 独立进程 14/14 smoke |
| `openapi.json` | 真实服务生成并经 Parser 校验的 OpenAPI 3.1 |
| `frozen-sha256.txt` | 重新计算的 16 项 SHA-256 |
| `frozen-diff.txt` | 冻结区 diff（0 bytes） |
| `scope.log` | 冻结 diff、SHA 对比、既有根 diff、空白检查 |
| `static-checks.log` | 禁止类型构造、核心导入边界、进程/网络原语 |
| `evidence-sha256.txt` | 上述 18 个证据文件的 SHA-256 清单 |

复现命令（在仓库根目录）：

```bash
cd backend
npx --yes --package=node@22.23.5 -c 'npm install && npm run typecheck && npm test && npm run build'
npx tsx ../docs/07_v2_evidence/backend-d1-audit/audit-probes.ts
npm audit --omit=dev --registry=https://registry.npmjs.org
cd ..
npx vitest run src/core/__tests__/engine.test.ts
```

## 10. 环境待办

1. 修复 D1-A01 至 D1-A13，并重新跑独立审核。
2. 在 RTX 5050 Windows/WDDM 真机执行真实探针，保留原始遥测；当前真实 GPU 为 **PENDING**。
3. 在 Windows 真机验证 PowerShell 5.1、空格/中文路径、TCC/WDDM、进程树终止；当前为 **PENDING**。
4. 在显式允许网络后执行一次公网 HF 实拉与镜像重定向验证；当前公网 HF 为 **PENDING**。
5. 升级 Zod 后重跑 `npm audit`，确保无 HIGH/CRITICAL。

## 11. D2 决策

**不允许进入 D2。** backend-D1 的自动功能门虽然通过，但安全门和数据真实性门存在 HIGH finding，且 Windows 进程/路径静态门失败。执行者修复后必须提交新的闭环报告，由独立审核窗口复验并关闭全部阻断项。

---

## 12. D1-R1 复验（2026-11-27）

> 复审对象：backend-D1-R1（FIXED-PENDING-REVIEW）
> 复审方式：原独立审核窗口复验；未修改产品代码，未创建子会话，未进入 D2。
> 本章追加；第 1–11 节原 **RETURN** 报告作为历史记录保留，不回写为当初已通过。

### 12.1 最终格式

- **审核对象：** backend-D1-R1
- **结论：PASS**
- **自动门：PASS**
- **安全门：PASS**
- **数据真实性：PASS**
- **Windows：静态门 PASS；真机执行 PENDING**
- **Finding 清单：13/13 CLOSED，0 OPEN**
- **环境待办：真实 GPU、Windows 真机、公网 HF 实拉仍为 PENDING**
- **是否允许进入 D2：是**

### 12.2 逐项 Finding 复验

| ID | 复验状态 | 独立复验结果 | 关键实现 |
|---|---|---|---|
| D1-A01 | **CLOSED** | Windows+TCC+`linux_headless` 返回 422 `TELEMETRY_OS_INVALID`，未持久化 | `backend/src/adapters/core.ts:117-121` |
| D1-A02 | **CLOSED** | `cudaAvailable:false`、free 超容量、reserved/peak 超容量均返回 422 `TELEMETRY_VALUE_INVALID`，未持久化 | `backend/src/adapters/core.ts:101-115` |
| D1-A03 | **CLOSED** | 篡改核心版本/SHA 后 GET 与幂等重放均返回 500 `STORAGE_CORRUPT`；损坏 JSONL audit 的 GET 同样 500 | `backend/src/domain/jobs.ts:118-139`、`191-197`、`304-311` |
| D1-A04 | **CLOSED（静态/模拟）** | 捕获 Windows 终止调用为 `taskkill ['/PID','1234','/T','/F']`，`shell:false`；真机 PENDING | `backend/src/adapters/probe.ts:24-36` |
| D1-A05 | **CLOSED** | `C:\Program Files\Python 311\运行时\python.exe` 被接受；控制字符路径返回 `PROBE_PYTHON_INVALID` | `backend/src/config.ts:76-77` |
| D1-A06 | **CLOSED** | 20,000 层 JSON 返回 400 `JSON_DEPTH_EXCEEDED` | `backend/src/app.ts:35-42`、`backend/src/security/jsonDepth.ts:1-29` |
| D1-A07 | **CLOSED** | home symlink 到仓库 `src/core` 返回 `RUNTIME_ROOT_OUTSIDE_REPOSITORY_REQUIRED` | `backend/src/config.ts:17-23`、`80-82` |
| D1-A08 | **CLOSED** | probe、telemetry、jobs 子目录 symlink 均返回 `PATH_OUTSIDE_ROOT`；probe runner 未执行 | `backend/src/security/paths.ts:52-73`、`backend/src/adapters/probe.ts:96-99` |
| D1-A09 | **CLOSED** | 相同 `x-request-id` 两次真实导入生成两个 UUID 文件，未覆盖历史 | `backend/src/domain/telemetry.ts:30-35` |
| D1-A10 | **CLOSED** | 镜像默认拒绝；显式 opt-in 后允许；1 MiB+1 流式响应与跨 host 重定向均拒绝 | `backend/src/security/network.ts:21-43`、`46-81` |
| D1-A11 | **CLOSED** | OpenAPI 3.1 中 9 个 D1 操作的 200 `data` 均为具体 object schema | `backend/src/app.ts:77-95`、`backend/src/responseSchemas.ts:36-65` |
| D1-A12 | **CLOSED** | 实际版本 Zod 4.6.7、Vitest 5.1.2；100,001 项 allocation 返回 400 | `backend/package.json:21`、`29`、`backend/src/schemas.ts:179` |
| D1-A13 | **CLOSED** | 动态拦截观察到临时文件 `fsync`、rename 父目录 `fsync`、jobs 目录 `fsync`，共 8 次调用 | `backend/src/storage/atomicWrite.ts:5-21`、`backend/src/domain/jobs.ts:164-180`、`200-224` |

独立探针结果：**11/11 门通过，13/13 finding CLOSED**。证据见 `docs/07_v2_evidence/backend-d1-r1-audit/audit-results.json`。

### 12.3 自动门与冻结门

| 门 | 复验结果 |
|---|---|
| Node 运行时 | **v22.23.5** |
| backend `npm install` | PASS |
| backend `npm run typecheck` | PASS，退出码 0 |
| backend `npm test` | **132/132**，5 文件 |
| backend `npm run build` | PASS，115.07 KB |
| Zod / Vitest | **4.6.7 / 5.1.2** |
| `npm audit --omit=dev` | **0 vulnerabilities**，退出码 0 |
| 完整 `npm audit` | **0 HIGH / 0 CRITICAL**；仅 1 LOW（esbuild 开发服务器公告），命令因 LOW 退出码 1 |
| OpenAPI 3.1 Parser | PASS；9 个 D1 操作均有具体响应 `data` schema |
| 编译后独立进程 HTTP smoke | **14/14** |
| 冻结核心测试 | **42/42** |
| 根类型检查与单元测试 | **107/107** |
| 冻结区/前端 diff | **0 bytes** |
| 16 项 SHA-256 基线 | 与 D1 执行证据逐项一致；13 项核心 SHA 一致 |
| backend lockfile | 审核前后 SHA-256 一致 |
| 禁止构造 | 无 any、`@ts-ignore`、`@ts-expect-error`、`shell:true`、`exec()`、`eval()` |
| 核心导入边界 | 仅 `backend/src/adapters/core.ts` 直接导入冻结核心 |

### 12.4 数据真实性与环境状态

- analyze、diagnosis、plan、artifacts 与冻结核心逐字段一致；GiB、`savedGib`、公式文本和核心 SHA 保持核心口径。
- mock 遥测显式隔离；数据集 token 保持 `exact:false`、`method:"bytes_div_4"`。
- 无 CUDA 时真实探针返回 503 `PROBE_UNAVAILABLE`，未伪造成功。
- **真实 GPU：PENDING。** 当前 Linux/WSL 无可用 CUDA。
- **Windows 真机：PENDING。** taskkill、空格/中文路径、PowerShell 5.1 未在目标 Windows 机器执行；静态/模拟门已通过。
- **公网 HF 实拉：PENDING。** 默认断网；镜像、重定向与响应字节上限由 fake fetch 独立复验。
- 完整依赖审计残留的 esbuild LOW 为开发服务器公告，不属于原 13 项 D1 finding，也不构成 D1 阻断项。

### 12.5 D1-R1 证据索引

目录：`docs/07_v2_evidence/backend-d1-r1-audit/`

- `verification-node22.log`：Node 22 install/typecheck/test/build/production audit。
- `npm-audit-full.json`：完整审计，0 HIGH/0 CRITICAL、1 LOW。
- `dependency-versions.log`：Zod 4.6.7、Vitest 5.1.2。
- `core-tests.log`、`root-typecheck-tests.log`：核心 42/42、根 107/107。
- `audit-probes.ts`、`audit-probes.log`、`audit-results.json`：真实 HTTP 与 A01–A13 独立复验，13/13 CLOSED。
- `fsync-probe.mts`、`fsync-probe.log`：A13 文件与父目录 fsync 动态证据。
- `compiled-smoke.log`、`live-smoke/`：编译后独立进程 14/14 HTTP smoke。
- `openapi.json`：真实服务生成并经 Parser 校验的 OpenAPI 3.1。
- `frozen-sha256.txt`、`scope.log`、`final-scope.log`：冻结 SHA、diff、lockfile 与空白检查。
- `backend-lock-before.txt`：审核前 backend lockfile SHA-256。
- `evidence-sha256.txt`：D1-R1 复审证据文件 SHA-256 清单。

### 12.6 D2 决策

**允许进入 D2。** 原 13 项 finding 已全部 CLOSED，自动门、安全门、数据真实性门与冻结门均通过。真实 GPU、Windows 真机、公网 HF 实拉继续作为环境待办保留，不得在后续报告中以静态或模拟结果冒充真机通过。
