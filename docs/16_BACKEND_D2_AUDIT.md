# backend-D2 独立审核报告

> 审核对象：backend-D2（FIXED-PENDING-REVIEW）
> 审核日期：2026-11-27
> 审核方式：独立窗口只读审核；仅新增本报告与 `docs/07_v2_evidence/backend-d2-audit/`，未修改产品源码、测试、核心、探针、前端或根依赖，未 commit/push/deploy，未创建子会话，未进入联合封版。
> 依据：`docs/10_BACKEND_SERVICE_CONTRACT.md` §6.2/§7/§9/§11、`docs/13_BACKEND_D1_CLOSURE_REPORT.md` D1-R1/D2 章节、`docs/14_BACKEND_D1_AUDIT.md` D1-R1 PASS、backend 当前源码/测试/OpenAPI 与 `docs/07_v2_evidence/backend-d2/`。

## 1. 最终结论

- **结论：RETURN**
- **自动门：PASS（Node v22.23.5）**
- **安全门：FAIL**
- **数据真实性：FAIL**
- **Windows：静态门 PASS；真机执行 PENDING**
- **Finding：4 项 OPEN（2 HIGH、2 MEDIUM）**
- **环境待办：真实 GPU、Windows 真机、PowerShell 5.1、公网 HF 实拉均 PENDING**
- **是否允许联合封版：否**

交付方声明的测试数量可以复现，但测试未覆盖崩溃后的孤儿进程、失败进程遥测落盘、事件存储总量和 SSE 背压断连清理，因此不能据声明直接验收。

## 2. 独立自动门

| 门 | 独立结果 | 证据 |
|---|---|---|
| Node 运行时 | **v22.23.5** | `audit-smoke.log`、`verification-node22.log` |
| backend `npm run typecheck` | PASS，退出码 0 | `verification-node22.log` |
| backend `npm test` | **154/154**，6 文件 | `verification-node22.log` |
| backend `npm run build` | PASS，177.76 KB | `verification-node22.log` |
| 冻结核心测试 | **42/42** | `root-core-tests.log` |
| 根类型检查与单元测试 | **107/107** | `root-core-tests.log` |
| OpenAPI 3.1 Parser | PASS，18 paths | `audit-smoke.log`、`openapi.json` |
| D1 编译后 HTTP 回归 | **14/14** | `audit-smoke.log`、`audit-results.json` |
| D2 编译后真实 Python/live SSE 探针 | **13/13 审核探针通过**；其中 4 项为 finding 复现 | `audit-smoke.log`、`audit-results.json` |
| backend 生产 `npm audit` | **0 vulnerabilities**，退出码 0 | `npm-audit-production.log` |
| backend 完整 `npm audit` | **0 HIGH / 0 CRITICAL**；1 LOW（esbuild Windows 开发服务器公告），退出码 1 | `npm-audit-full.log` |
| 根生产 `npm audit` | **0 vulnerabilities**，退出码 0 | `root-npm-audit-production.log` |
| 16 项冻结 SHA | 与 D2 交付基线逐项一致，diff 为空 | `frozen-sha256.txt`、`frozen-baseline.diff` |
| 核心/探针/架构契约 diff | **0 bytes**，退出码 0 | `core-diff.txt` |
| 前端既有 SHA 基线 | 可用前端审核基线全部 OK | `frontend-baseline-check.log` |
| backend lockfile | 审核前后 SHA 相同 | `backend-lock-before.txt`、`backend-lock-after.txt` |
| backend 源码/测试/脚本 SHA | 与 D2 交付清单逐项一致，diff 为空 | `source-sha256.txt`、`source-baseline.diff` |
| 禁止构造 | 产品源码无 any、ts-ignore、shell:true、exec/eval | `static-checks.log` |

说明：D1 的 14 项包含真实服务上的 health/OpenAPI/analyze/models/telemetry/datasets/artifacts/jobs、幂等、认证与路径穿越；其中 telemetry import 使用临时 fixture，只作 schema 回归，**不作为真实 GPU 证据**。无 CUDA 的真实 probe 返回 503 `PROBE_UNAVAILABLE`。

## 3. Finding 清单

| ID | 严重级 | 状态 | 摘要 |
|---|---|---|---|
| D2-A01 | **HIGH** | OPEN | 后端崩溃后旧训练进程仍存活；重启标记失败后 retry 可与其并发占用 GPU |
| D2-A02 | MEDIUM | OPEN | 事件 JSONL 无总量/条数/轮转上限，且每次读取整个文件，日志限额无法约束事件存储与内存 |
| D2-A03 | MEDIUM | OPEN | SSE 背压等待 `drain` 时断连不会解除等待，可悬挂请求处理协程 |
| D2-A04 | **HIGH** | OPEN | 非成功进程输出的有效遥测被丢弃，失败/OOM attempt 不落盘峰值遥测 |

## 4. Finding 详情

### D2-A01 — 崩溃恢复不回收旧进程，retry 可并发运行

- **严重级：** HIGH
- **状态：** OPEN
- **文件行号：** `backend/src/orchestration/coordinator.ts:324-331`、`backend/src/orchestration/coordinator.ts:335-347`、`backend/src/orchestration/runner/processRunner.ts:73-79`、`backend/src/orchestration/jobStore.ts:34-54`
- **复现：**
  1. 启动编译后服务，训练 Python 脚本创建子孙进程并写入各自 PID。
  2. 服务进入 running 后对服务进程发送 `SIGKILL`，不执行 `app.close()`。
  3. 旧父进程与子进程均仍存活。
  4. 用同一 home 重启服务；job 被恢复为 failed / `PROCESS_LOST`。
  5. 调用 retry；新 attempt 启动，而旧进程仍存活。探针同时观察到 **2 个训练父进程**。
- **独立证据：** `audit-smoke.log` 的 `crash-recovery-orphan-process`；`audit-results.json` 中 `oldAliveAfterCrash:true`、`oldStillAliveAfterRetry:true`、`concurrentGpuProcesses:2`。
- **根因：** runner 使用 POSIX detached 进程组，但 attempt 元数据没有保存 PID/进程身份；恢复逻辑只改状态，不验证或终止旧进程。启动时也没有 home 独占锁，无法阻止第二个服务实例与旧实例重叠。
- **影响：** 违反默认单 GPU job、崩溃恢复和重复重试不得产生并发训练的约束；旧进程可能继续写日志、占用显存，并使所谓重试结果不可归属。
- **必须修复：** 持久化服务实例标识、attempt PID/进程组与启动 token；启动时获取 home 独占锁。恢复 running attempt 前，只能终止经验证属于该实例/attempt 的旧进程树，并确认退出后才允许 retry；无法确认时 fail closed。Windows 使用 `taskkill /T /F`。补充“杀死后端后重启并 retry”的真实 POSIX 回归，Windows 真机保持 PENDING。

### D2-A02 — 事件存储无界且整文件读入内存

- **严重级：** MEDIUM
- **状态：** OPEN
- **文件行号：** `backend/src/orchestration/events.ts:60-81`、`backend/src/orchestration/events.ts:84-111`、`backend/src/http/sse.ts:16`、`backend/src/orchestration/jobStore.ts:308-321`
- **复现：** 将日志限额设为 1024 bytes，真实 Python 进程持续输出短行。stdout 被限制为 1024 bytes，但事件文件产生 **497 条、82,689 bytes**，放大 **80.75 倍**。按同一比例，默认单流 16 MiB 日志上限可产生约 **1.29 GiB** 事件数据；两条流还会叠加。
- **独立证据：** `audit-smoke.log` 的 `event-store-amplification`；`audit-results.json`。
- **根因：** `appendEvent` 对每个日志行追加 JSONL 并 fsync，没有事件总数、总字节数或轮转上限；`readEvents` 使用 `readFileSync` 后一次性 `split/map/parse`，SSE 重放也加载全量事件。日志限额只约束 stdout/stderr 文件，不约束事件副本。
- **影响：** 合法训练输出可耗尽磁盘；重连/SSE/启动恢复时可将大文件整体读入内存。事件文件也没有提交到状态哈希的总量/末端哈希，尾部事件丢失只能依赖序列连续性间接发现。
- **必须修复：** 为每 job 事件设置明确条数与字节上限，采用有界分段/轮转并保留可恢复的序列；SSE 使用流式分段读取与 `Last-Event-ID`，不得整文件载入。为日志事件提供批量持久化策略，并增加事件总量、轮转、截断和重放边界测试。

### D2-A03 — SSE 背压期间断连会悬挂等待

- **严重级：** MEDIUM
- **状态：** OPEN
- **文件行号：** `backend/src/http/sse.ts:31-44`
- **复现：** 使用真实 `streamJobEvents`，让 `reply.raw.write()` 返回 false，进入 `drain` 等待；随后触发 request `close`。`close()` 调用了 `reply.raw.end()`，但操作仍 pending；只有额外触发一次 `drain` 才完成。
- **独立证据：** `sse-backpressure-probe.ts`、`sse-backpressure-probe.log`、`sse-backpressure-result.json`：`waitingForDrain:true`、`pendingAfterDisconnect:true`、`settledAfterSyntheticDrain:true`。
- **根因：** `await new Promise(resolve => reply.raw.once('drain', resolve))` 没有与 close/error 竞速，也没有移除 drain listener。真实 socket 断连通常不会再产生 drain。
- **影响：** 慢客户端或断连客户端可遗留 pending Promise、listener 和闭包；大量连接时形成内存/句柄累积风险。
- **必须修复：** 将 drain 与 close/error 放入同一可取消等待，close 时 resolve/reject 并移除 listener；为连接数、单连接队列和重放字节设置上限。补充背压中断连、服务关闭和重连竞态测试。

### D2-A04 — 失败进程的有效遥测被丢弃

- **严重级：** HIGH
- **状态：** OPEN
- **文件行号：** `backend/src/orchestration/coordinator.ts:287-317`
- **复现：** 真实 Python 进程 stdout 输出合法 `VRAM_SURGEON_TELEMETRY=<vram-telemetry/1 JSON>`，随后 `sys.exit(7)`。job 正确进入 failed，但 attempt 仍为 `telemetry.status:"not-reported"`、`peakReservedGib:null`，且没有 `telemetry.json`。
- **独立证据：** `audit-smoke.log` 的 `failed-process-telemetry-loss`；`audit-results.json` 中 `exitCode:7`、`telemetryFileExists:false`。
- **根因：** 遥测 schema 校验、GPU/OS 语义校验、文件持久化和峰值事件都位于 `if (status === 'succeeded' && result.telemetry !== undefined)` 内。非零退出、超时、取消或日志限额路径不会保存已经由 runner 解析出的遥测。
- **影响：** 最需要诊断的 OOM/失败训练反而丢失峰值与样本，违反契约 §7“峰值遥测必须落盘”，并削弱 repair 与数据真实性审计。
- **必须修复：** 只要 runner 报告遥测，就应独立于退出码进行校验；合法数据必须持久化并记录对应失败原因，非法数据应记录明确的校验失败元数据而不得标记为 validated。补充非零退出、超时和取消携遥测的真实进程测试。

## 5. 安全门与数据真实性门

### 安全门：FAIL

已通过：真实 argv、`shell:false`、cwd 根限制、环境白名单、HF offline、日志脱敏、POSIX 取消进程树、重复 cancel、产物 SHA/下载、repair plan SHA、默认队列与显式并发、冻结区与依赖审计。

未通过：D2-A01 的崩溃/重启进程所有权缺口，以及 D2-A03 的 SSE 资源清理缺口。D2-A02 使合法输出可造成磁盘/内存拒绝服务。

### 数据真实性门：FAIL

已通过：analyze/artifacts/repair 与冻结核心一致；真实 Python `process-smoke` 明确区分真实 GPU 训练；无 CUDA probe 诚实返回 503；日志与 SSE 脱敏；成功 attempt 的合法遥测可校验落盘。

未通过：D2-A04 丢失失败 attempt 的有效遥测；D2-A01 使重启后并发进程的训练归属不可信。不得将本轮 `process-smoke` 或 fixture  telemetry 报成真实 GPU 训练通过。

## 6. Windows 与可移植性

- **静态门：PASS。** `taskkill ['/PID', pid, '/T', '/F']` 使用 argv 与 `shell:false`；Python 路径允许空格/中文；POSIX 使用独立进程组。
- **Windows 真机：PENDING。** 未在目标 Windows/RTX 5050/WDDM 机器执行训练、taskkill 进程树或崩溃恢复。
- **PowerShell 5.1：PENDING。** 冻结核心产物存在，但未在 PowerShell 5.1 真机解析/执行。
- **真实 GPU/框架训练：PENDING。** 当前 Linux/WSL 无可用 CUDA，未运行 Unsloth/LlamaFactory 真实训练。
- **公网 HF：PENDING。** 默认离线；未进行公网实拉。

## 7. 证据索引

目录：`docs/07_v2_evidence/backend-d2-audit/`

| 文件 | 内容 |
|---|---|
| `verification-node22.log` | backend typecheck、154/154、build 原始日志 |
| `root-core-tests.log` | 核心 42/42、根类型检查、根 107/107 |
| `audit-smoke.ts`、`audit-smoke.log`、`audit-results.json` | 编译后真实 HTTP/SSE/Python、D1 14/14、D2 finding 复现 |
| `sse-backpressure-probe.ts`、`sse-backpressure-probe.log`、`sse-backpressure-result.json` | SSE 背压断连悬挂探针 |
| `openapi.json` | 真实服务生成并经 Swagger Parser 校验 |
| `npm-audit-production.log`、`npm-audit-full.log`、`root-npm-audit-production.log` | 独立依赖审计 |
| `frozen-sha256.txt`、`frozen-baseline.diff`、`core-diff.txt` | 16 项基线与核心 diff |
| `frontend-baseline-check.log` | 可用前端审核 SHA 基线复核 |
| `backend-lock-before.txt`、`backend-lock-after.txt` | lockfile 审核前后一致性 |
| `source-sha256.txt`、`static-checks.log`、`status-before.txt`、`status-after.txt` | 源码哈希、静态边界与工作树状态 |

复现命令（仓库根目录）：

```bash
npx --yes --package=node@22.23.5 -c 'npm run typecheck && npm test && npm run build' # 在 backend/
npx --yes --package=node@22.23.5 -c 'node node_modules/vitest/vitest.mjs run src/core/__tests__/engine.test.ts && node node_modules/typescript/bin/tsc --noEmit && node node_modules/vitest/vitest.mjs run'
npx --yes --package=node@22.23.5 -c 'node backend/node_modules/tsx/dist/cli.mjs docs/07_v2_evidence/backend-d2-audit/audit-smoke.ts'
npx --yes --package=node@22.23.5 -c 'node backend/node_modules/tsx/dist/cli.mjs docs/07_v2_evidence/backend-d2-audit/sse-backpressure-probe.ts'
```

## 8. 交接决定

**RETURN。** 修复 D2-A01 至 D2-A04 后，必须重新运行 backend 154+ 回归、核心 42、根 107、OpenAPI、真实 HTTP/SSE、进程树/崩溃恢复与依赖审计，并提交新的独立审核。真实 GPU、Windows 真机、PowerShell 5.1 与公网 HF 继续保持 PENDING，不得用 fake/mock/静态检查冒充。

**当前不允许进入前后端联合验收或联合封版。**

---

## 9. D2-R1 复验（2026-11-27）

> 复审对象：backend-D2-R1（FIXED-PENDING-REVIEW）
> 复审方式：原独立审核窗口复验；保留第 1–8 节原 **RETURN** 历史，不回写当初结论。未修改产品源码、测试、核心、探针、前端或根依赖，未 commit/push/deploy，未创建子会话，未进入联合封版。
> 依据：`docs/13_BACKEND_D1_CLOSURE_REPORT.md` §12、`docs/07_v2_evidence/backend-d2-r1/`、backend 当前源码/测试/OpenAPI。

### 9.1 最终格式

- **审核对象：** backend-D2-R1
- **结论：RETURN**
- **自动门：PASS（Node v22.23.5）**
- **安全门：FAIL**
- **数据真实性：PASS**
- **Windows：静态门 PASS；真机执行 PENDING**
- **原 Finding：D2-A01–A04 全部 CLOSED**
- **新 Finding：1 项 OPEN（D2-R1-A01，MEDIUM）**
- **环境待办：真实 GPU、Windows 真机、PowerShell 5.1、公网 HF 实拉仍 PENDING**
- **是否允许联合封版：否**

### 9.2 原 Finding 复验

| ID | 复验状态 | 独立结果 |
|---|---|---|
| D2-A01 | **CLOSED** | 真实第二服务实例同 home 启动被 `HOME_LOCKED` 拒绝；真实 SIGKILL 后端后重启，旧父子进程均回收，retry 期间并发训练父进程数为 1 |
| D2-A02 | **CLOSED** | 事件条数/字节上限、分段轮转、垃圾清理、有界 replay 均独立复现；12 条测试事件轮转后保留 6 条 / 1,409 bytes / 3 段，丢弃 6 条；`Last-Event-ID` 页面重放返回正确尾序列。事件段使用 `createReadStream`/readline，无整段 `readFileSync` |
| D2-A03 | **CLOSED** | 背压 `drain` 等待期间触发 close，协程结束且 drain listener 为 0；全局连接/队列字节上限存在并有回归 |
| D2-A04 | **CLOSED** | 真实 Python 非零退出、超时、取消均独立校验并落盘合法遥测；非法遥测记录 `validation-failed` 与 `telemetry-error.json`，不写 `telemetry.json` |

原四项修复证据：`runtime-probes.log`、`runtime-probe-results.json`、`compiled-crash-recovery.log`、`live-smoke/`。

### 9.3 新 Finding

#### D2-R1-A01 — live 日志先推送后持久化，崩溃后可丢失/复用事件序列

- **严重级：** MEDIUM
- **状态：** OPEN
- **文件行号：** `backend/src/orchestration/eventStore.ts:126-139`（`appendLog` 在 line 132 立即 `bus.publish`，line 133-137 才批量/延迟 flush）、`backend/src/orchestration/eventStore.ts:149-219`、`backend/src/http/sse.ts:38-45`、`backend/src/http/sse.ts:85`
- **复现：**
  1. 将批量延迟设为 1000ms，调用 `EventStore.appendLog`。
  2. live subscriber 立即收到 `sequence:1`，此时 `<job>.meta.json` 尚不存在。
  3. 不 flush，模拟进程崩溃并新建 `EventStore`。
  4. 重启后 `lastSequence:0`；客户端以收到的 `Last-Event-ID:1` 重连，得到 `EVENT_CURSOR_INVALID`。
  5. 在真实服务崩溃恢复路径中，恢复 transition 还可能复用 sequence 1，使客户端按错误游标跳过新事件。
- **独立证据：** `runtime-probes.log` 的 `live-event-crash-window`；`runtime-probe-results.json`：`deliveredSequence:1`、`metaExistsBeforeFlush:false`、`restartedLastSequence:0`、`cursorError:"EVENT_CURSOR_INVALID"`。
- **根因：** 批量持久化与 live 推送顺序相反。序列号已分配给客户端，但持久化游标未推进；崩溃后没有“已推送但未落盘”的持久证据，也无法区分旧序列与新序列。
- **影响：** SSE `Last-Event-ID` 在崩溃重连时失效或错位，可能静默跳过恢复/终态事件；事件流的崩溃一致性仍不足。
- **必须修复：** 对所有会推送的事件采用“先持久化、后 publish”，或让 batch flush 成功后再统一 publish；序列分配与持久化游标必须原子一致。补充真实服务测试：收到 live 日志后、batch flush 前 SIGKILL，重启后以相同 `Last-Event-ID` 重连，不得出现 `EVENT_CURSOR_INVALID`、序列复用或静默跳过恢复事件。

### 9.4 自动门与冻结门

| 门 | 独立结果 |
|---|---|
| backend `npm run typecheck` | PASS |
| backend `npm test` | **170/170**，10 文件 |
| backend `npm run build` | PASS，209.94 KB |
| 冻结核心测试 | **42/42** |
| 根类型检查与单元测试 | **107/107** |
| OpenAPI 3.1 Parser | PASS，18 paths |
| 编译后真实 HTTP/SSE smoke | **37/37** |
| D1 编译后 HTTP smoke | **14/14** |
| 编译后真实 SIGKILL→重启→retry | **1/1**；旧树回收，并发父进程数 1 |
| 独立运行探针 | **9/9**（含 D2-R1-A01 复现） |
| backend 生产 `npm audit` | **0 vulnerabilities** |
| backend 完整 `npm audit` | **0 HIGH / 0 CRITICAL**；1 LOW esbuild |
| 根生产 `npm audit` | **0 vulnerabilities** |
| 16 项冻结 SHA / 核心 13 项 | 与基线一致，diff 为空 |
| 核心/探针/架构契约 diff | **0 bytes** |
| backend 源码/测试/脚本 SHA | 与 D2-R1 交付清单一致，diff 为空 |
| 前端既有 SHA 基线 | 可用基线全部 OK |
| backend lockfile | 审核前后不变 |

### 9.5 安全门、数据真实性与 Windows

- **安全门：FAIL。** 唯一未闭环项为 D2-R1-A01 的事件崩溃一致性；其余进程、锁、路径、SSE 资源限制和依赖门通过。
- **数据真实性：PASS。** 失败/超时/取消遥测独立落盘，非法遥测明确失败；`process-smoke` 与真实 GPU 训练仍严格区分。
- **Windows：静态门 PASS，真机 PENDING。** `taskkill /T /F`、PowerShell 5.1、Windows 崩溃恢复未在目标机执行。
- **真实 GPU/框架训练：PENDING。** 当前 Linux/WSL 无可用 CUDA。
- **公网 HF：PENDING。**

### 9.6 D2-R1 证据索引

目录：`docs/07_v2_evidence/backend-d2-r1-audit/`

- `verification-node22.log`：typecheck、170/170、build。
- `root-core-tests.log`：核心 42/42、根 107/107。
- `compiled-crash-recovery.log`：编译后真实崩溃恢复 1/1。
- `live-smoke/`、`live-smoke.log`：编译后真实 HTTP/SSE 37/37。
- `d1-smoke/`、`d1-smoke.log`：D1 HTTP 14/14。
- `runtime-probes.ts`、`runtime-probes.log`、`runtime-probe-results.json`：home 锁、旧树回收、事件轮转/崩溃窗口、SSE 清理、四类遥测独立探针。
- `npm-audit-*.log`、`root-npm-audit-production.log`：依赖审计。
- `frozen-sha256.txt`、`frozen-baseline.diff`、`core-diff.txt`、`frontend-baseline-check.log`：冻结与前端基线。
- `source-sha256.txt`、`source-baseline.diff`、`backend-lock-before.txt`、`backend-lock-after.txt`：源码与 lockfile 一致性。
- `static-checks.log`：禁止构造、核心导入边界、进程/事件/SSE 静态审计点。

### 9.7 D2-R1 决定

**RETURN。** D2-A01–A04 已全部 CLOSED，但新 D2-R1-A01 仍使 SSE 事件崩溃一致性不满足退出门。执行者修复后须追加“live 事件未 flush 时崩溃并重连”的真实回归，并重跑全部门禁与独立审核。

**当前仍不允许进入前后端联合验收或联合封版。**

---

## 10. D2-R2 复验（2026-11-27）

> 复审对象：backend-D2-R2（FIXED-PENDING-REVIEW）
> 复审方式：原独立审核窗口复验；保留第 1–9 节历史结论，不回写。未修改产品源码、测试、核心、探针、前端或根依赖，未 commit/push/deploy，未创建子会话，未进入联合封版。
> 依据：`docs/13_BACKEND_D1_CLOSURE_REPORT.md` §13、`docs/07_v2_evidence/backend-d2-r2/`、backend 当前源码/测试/OpenAPI。

### 10.1 最终格式

- **审核对象：** backend-D2-R2
- **结论：PASS**
- **自动门：PASS（Node v22.23.5）**
- **安全门：PASS**
- **数据真实性：PASS**
- **Windows：静态门 PASS；真机执行 PENDING**
- **Finding：D2-R1-A01 CLOSED；0 OPEN**
- **环境待办：真实 GPU、Windows 真机、PowerShell 5.1、公网 HF 实拉仍 PENDING**
- **是否允许联合封版：允许进入联合验收/封版；必须持续保留真机训练 PENDING 标注**

### 10.2 D2-R1-A01 复验

| 检查 | 独立结果 |
|---|---|
| `appendLog` 发布顺序 | flush 前 `bus.publish` 为 0、meta 不存在；flush 后 meta `lastSequence:1` 已提交，随后才 publish sequence 1 |
| 未发布批次 | sequence 2 未 flush 时 publish 数仍为 1；新实例持久化游标为 1，客户端若伪造 cursor 2 才得到 `EVENT_CURSOR_INVALID`，真实客户端不会引用未发布序列 |
| 真实 live 事件崩溃 | SSE 客户端收到 `sequence:5` 时 meta 已为 `lastSequence:5`；SIGKILL 后端后重启恢复 |
| 相同 `Last-Event-ID` 重连 | recovery IDs `[6]`，retry IDs `[7,8,9,10,11]`，最终 meta `lastSequence:11` |
| 序列正确性 | 无 `EVENT_CURSOR_INVALID`、无复用、无跳号、无丢失；旧训练进程树在重启恢复时回收 |

独立证据：`event-crash-probe.log`、`event-crash-probe-results.json`。编译后交付回归也独立复跑：`compiled-event-crash-reconnect.log`、`compiled-process-crash-recovery.log`。

### 10.3 自动门与冻结门

| 门 | 独立结果 |
|---|---|
| backend `npm run typecheck` | PASS |
| backend `npm test` | **171/171**，11 文件 |
| backend `npm run build` | PASS，209.97 KB |
| 冻结核心测试 | **42/42** |
| 根类型检查与单元测试 | **107/107** |
| OpenAPI 3.1 Parser | PASS，18 paths |
| 编译后真实 HTTP/SSE smoke | **37/37** |
| D1 编译后 HTTP smoke | **14/14** |
| 编译后 live event SIGKILL→同 Last-Event-ID 重连 | **1/1**；5→6→7..11 |
| 编译后旧训练进程树 SIGKILL→重启→retry | **1/1**；并发父进程数 1 |
| 独立事件崩溃探针 | **3/3** |
| backend 生产 `npm audit` | **0 vulnerabilities** |
| backend 完整 `npm audit` | **0 HIGH / 0 CRITICAL**；1 LOW esbuild |
| 根生产 `npm audit` | **0 vulnerabilities** |
| 16 项冻结 SHA / 核心 13 项 | 与基线一致，diff 为空 |
| 核心/探针/架构契约 diff | **0 bytes** |
| backend 源码/测试/脚本 SHA | 与 D2-R2 交付清单一致，diff 为空 |
| 前端既有 SHA 基线 | 可用基线全部 OK |
| backend lockfile | 审核前后不变 |
| 禁止构造 | 无 any、ts-ignore、shell:true、exec/eval |

### 10.4 安全门、数据真实性与环境状态

- **安全门：PASS。** 事件已按“分段 fsync → 父目录 fsync → meta 原子提交 → 轮转清理 → 内存状态 → publish”顺序发布；未发布批次不会形成客户端游标。
- **数据真实性：PASS。** `process-smoke` 仍明确区别于真实 GPU 训练；失败/超时/取消遥测与非法遥测处理保持 D2-R1 复验结果。
- **Windows：静态门 PASS，真机 PENDING。** `taskkill /T /F`、PowerShell 5.1、Windows 崩溃恢复未在目标机执行。
- **真实 GPU/框架训练：PENDING。** 当前 Linux/WSL 无可用 CUDA。
- **公网 HF：PENDING。**

### 10.5 D2-R2 证据索引

目录：`docs/07_v2_evidence/backend-d2-r2-audit/`

- `verification-node22.log`：typecheck、171/171、build。
- `root-core-tests.log`：核心 42/42、根 107/107。
- `compiled-event-crash-reconnect.log`：编译后 live event 崩溃重连 1/1。
- `compiled-process-crash-recovery.log`：编译后旧进程树恢复 1/1。
- `event-crash-probe.ts`、`event-crash-probe.log`、`event-crash-probe-results.json`：独立发布顺序、未发布批次与真实 5→6→7..11 重连探针。
- `live-smoke/`、`live-smoke.log`：编译后真实 HTTP/SSE 37/37。
- `d1-smoke/`、`d1-smoke.log`：D1 HTTP 14/14。
- `npm-audit-*.log`、`root-npm-audit-production.log`：依赖审计。
- `frozen-sha256.txt`、`frozen-baseline.diff`、`core-diff.txt`、`frontend-baseline-check.log`：冻结与前端基线。
- `source-sha256.txt`、`source-baseline.diff`、`backend-lock-before.txt`、`backend-lock-after.txt`：源码与 lockfile 一致性。
- `static-checks.log`：禁止构造、核心导入边界、事件发布顺序与进程静态审计点。

### 10.6 D2-R2 决定

**PASS。** D2-R1-A01 已 CLOSED，backend-D2 代码、API、安全、数据真实性与冻结门均通过独立复验，无 OPEN finding。

**允许进入前后端联合验收/封版。** 真实 GPU、Windows 真机、PowerShell 5.1 与公网 HF 必须继续保持 PENDING，不得以本轮 process-smoke、fixture 或静态检查冒充真机训练通过。
