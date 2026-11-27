# VRAM Surgeon 独立训练编排服务契约

> 版本：v1.0.0（后端 D1/D2 授权基线）· 日期：2026-11-27
> 角色：总控架构师冻结文档
> 适用范围：新增 `backend/` 独立服务；前端继续按 `docs/08_EXECUTION_PROMPTS.md` 独立施工。
> 冲突顺序：核心冻结件 > 本契约 > 后端执行/审核提示词 > 框架默认行为。

## 1. 目标与边界

构建本地优先的训练编排服务，为前端提供模型解析、显存分析、OOM 诊断、真实遥测、数据集扫描/分配、训练任务、修复编排与产物下载能力。

### 1.1 可以做

- 调用冻结核心纯函数完成 VRAM 计算、诊断、Auto-Heal 预演与代码生成。
- 调用现有 `python-probe/vram_telemetry_probe.py` 做真实遥测；D1 实现只读探针执行，D2 实现训练进程执行。
- 在用户显式授权的本地根目录内扫描数据集、模型、配置与输出。
- 生成 YAML/Python/Shell/PowerShell 产物并持久化。
- 提供本地 HTTP API、任务状态、日志流、取消、重试与审计记录。

### 1.2 禁止做

- 不得修改 `src/core/**`、`python-probe/**`、`docs/01_ARCH_CONTRACT.md`、`tsconfig.json`、`vitest.config.ts`。
- 不得修改前端页面、组件、样式、`src/lib/**`、`tests/e2e/**` 或根 `package.json`/lockfile。
- 不得把样本、mock、SwiftShader 或理论值冒充真实 GPU 遥测或训练成功。
- 不得上传用户文件；默认不访问外网。HF 请求必须由用户显式触发，且只接受严格校验的公开 `owner/repository`。
- 不得执行任意 shell 字符串、任意可执行文件或用户注入命令。
- 不得虚构“最大连续空闲块”等核心未提供的指标。

## 2. 仓库与运行边界

后端使用独立包，不污染前端依赖与冻结区：

```text
backend/
  package.json
  package-lock.json
  tsconfig.json
  .env.example
  .gitignore
  src/
    server.ts
    app.ts
    config.ts
    http/
      routes/
      auth.ts
      errors.ts
      sse.ts
    domain/
      analysis.ts
      models.ts
      telemetry.ts
      datasets.ts
      artifacts.ts
      jobs.ts
      repair.ts
    orchestration/
      jobStore.ts
      stateMachine.ts
      runner/
    security/
      paths.ts
      commands.ts
      network.ts
      redaction.ts
    storage/
      atomicWrite.ts
      jsonStore.ts
      auditLog.ts
    adapters/
      core.ts
      probe.ts
      huggingFace.ts
  test/
```

允许的后端依赖：HTTP 框架、Schema 校验、OpenAPI、TypeScript 运行器与测试工具。推荐 Fastify + Zod + OpenAPI，但不是硬性；任何选择必须满足本地运行、可测试、无原生数据库依赖。

后端运行时必须锁定 Node 主版本并写入 `package.json.engines`；执行环境以实际 LTS 为准，不得依赖前端 Vite 进程。

## 3. 核心适配层

`backend/src/adapters/core.ts` 是唯一允许直接导入 `src/core` 的适配层。

必须复用：

- `computeVramBreakdown`
- `parseOomTraceback`
- `diagnoseOom`
- `solveAutoHeal`
- `generateArtifacts`
- `normalizeHfConfig`
- `parseLocalConfig`
- `fetchModelSpec`（必须经过服务网络安全适配）
- 全部核心类型与常量

规则：

- 所有 VRAM、savedGib、公式、诊断与产物内容必须来自核心对象。
- 服务层不得复制或重写核心公式。
- 每个分析/任务响应必须记录核心契约版本与关键冻结 SHA，便于审计。
- 如未来需要新公式，必须先升级核心契约并单独审核，不得在本服务内偷偷打补丁。

## 4. 数据真实性与遥测

### 4.1 遥测 schema

真实探针输出必须满足 `vram-telemetry/1`。服务必须校验：

- 必需字段、类型、单位与 schema 版本。
- 所有数值为 finite 且非负；比例在合法区间。
- GPU 名称、容量与当前任务/分析目标一致；容量只允许数值 epsilon（≤1e-9），不得保留物理容差。
- 时间戳、进程信息、峰值与样本数量有效。
- allocator 字符串大小写不敏感；Windows TCC 不得误判为 `linux_headless`。

### 4.2 真实与模拟隔离

- `--mock-rtx5050` 输出必须带 `mock: true` 或等价显式标识。
- mock 数据不得写入真实校准记录，不得让 Benchmark 页显示“真机通过”。
- SwiftShader/headless 指标只能标记为渲染性能证据，不得冒充真实 GPU 训练校准。
- 数据集 token 数若未使用真实 tokenizer，必须标注 `estimate` 与估算方法。

## 5. 安全与隐私

### 5.1 本地服务

- 默认绑定 `127.0.0.1`，禁止默认 `0.0.0.0`。
- 所有变更接口要求本地 token；token 从环境变量读取，缺失时启动时生成并仅输出一次。
- CORS 默认只允许配置的前端 origin；拒绝任意 origin 携带 token。
- 请求体、日志与上传文件必须有大小上限；超限返回 413。
- 错误响应不得泄露堆栈、token、绝对路径或环境变量。

### 5.2 路径安全

配置以下根目录：

- workspace root
- dataset roots
- model roots
- output root
- artifact root

所有用户路径必须：

1. 拒绝 NUL、空路径与明显遍历片段。
2. 解析为绝对路径后做 `realpath`。
3. 校验规范化路径仍位于允许根内。
4. 拒绝逃逸的符号链接与 junction。
5. 输出目录只能位于当前 job 的 artifact/output 子树。

### 5.3 命令与进程

- 只允许 `spawn(executable, args[], { shell: false })`。
- 可执行文件只能是配置的 Python/Node 入口；训练脚本必须位于允许根内。
- 禁止 `exec`、`eval`、`shell: true` 与命令字符串拼接。
- 子进程环境使用白名单，不继承全部宿主环境。
- Windows 使用进程树终止；POSIX 使用独立进程组。
- 日志按字节限额滚动/截断，防止磁盘耗尽与控制字符注入。

### 5.4 网络

- 默认无外网出口。
- HF 请求必须显式触发，公开 repo ID 严格校验。
- 禁止本地路径、完整 URL、query、空格、额外 slash 或私密文本进入 HF URL。
- 重定向后仍须校验目标 host；镜像也必须显式配置和允许。
- 服务不得把用户文件内容发送到任何第三方。

## 6. API 契约

统一响应：

```json
{
  "data": {},
  "requestId": "uuid"
}
```

统一错误：

```json
{
  "error": {
    "code": "STRING_CODE",
    "message": "safe message",
    "requestId": "uuid",
    "details": {}
  }
}
```

OpenAPI 3.1 必须由代码生成并可校验，不得手写后与实现漂移。

### 6.1 D1 只读与准备接口

| 方法 | 路径 | 用途 |
|---|---|---|
| GET | `/health` | 服务、核心版本、冻结哈希、运行模式 |
| GET | `/v1/openapi.json` | OpenAPI 3.1 |
| POST | `/v1/analyze` | 核心显存分析与 Auto-Heal 预演 |
| POST | `/v1/models/parse` | 解析本地配置或显式 HF 公开模型 |
| POST | `/v1/telemetry/import` | 导入并校验遥测 JSON |
| POST | `/v1/telemetry/probe` | 在允许目录运行真实探针 |
| POST | `/v1/datasets/scan` | 扫描允许根内的数据集 |
| POST | `/v1/datasets/allocate` | 按比例/样本数生成分配方案 |
| POST | `/v1/artifacts/preview` | 调用核心生成产物预览，不落盘或落临时目录 |
| POST | `/v1/jobs` | 创建 draft job 与不可变配置快照 |
| GET | `/v1/jobs/:id` | 查询 draft job |

### 6.2 D2 执行接口

| 方法 | 路径 | 用途 |
|---|---|---|
| POST | `/v1/jobs/:id/start` | 校验并启动训练 |
| POST | `/v1/jobs/:id/cancel` | 取消并终止进程树 |
| POST | `/v1/jobs/:id/retry` | 基于新 attempt 重试 |
| GET | `/v1/jobs/:id/events` | SSE 日志与状态事件 |
| GET | `/v1/jobs/:id/artifacts` | 产物清单与下载 |
| POST | `/v1/repair/preview` | 生成修复预演，不应用 |
| POST | `/v1/repair/apply` | 原子应用修复并生成新 attempt |

## 7. 任务模型

完整状态机：

```text
draft -> validating -> queued -> running -> succeeded
                                 |-> failed
                                 |-> cancelled
failed/cancelled -> queued (new attempt)
```

约束：

- job 创建时冻结 config、model、gpu、dataset、核心版本与 SHA。
- 状态迁移必须原子并写审计日志。
- 默认同一时间只允许一个 GPU job；并发策略必须显式配置。
- 取消必须幂等；重复 start/cancel 不得产生第二个进程。
- 每个 attempt 有独立目录与日志，历史不得覆盖。
- 进程退出码、信号、起止时间、峰值遥测与产物清单必须落盘。

## 8. 存储与审计

- 使用 JSON/JSONL 文件存储，原子写入 + fsync/rename。
- 运行时数据默认位于 `VRAM_SURGEON_HOME`，不得写入源码目录。
- 审计日志追加-only，记录 actor、requestId、jobId、动作、结果与核心 SHA。
- 日志与审计记录必须脱敏 token、HF 私密文本、绝对用户路径与控制字符。
- 存储损坏时必须 fail closed，不得静默重置或丢失历史。

## 9. Windows 兼容

- 路径、空格、中文路径与 PowerShell 5.1 必须可处理。
- 所有进程调用使用参数数组，`shell:false`。
- 进程树终止需覆盖 `taskkill /PID <pid> /T /F` 或等效安全实现。
- 探针不得通过 TCC 字符串误判 Linux；桌面/无桌面状态必须真实探测。
- 生成的 PowerShell 产物来自核心，服务只负责持久化，不得拼接危险命令。
- Linux 环境只能完成静态/模拟 Windows 测试；真实 Windows 训练必须保持 PENDING，直到在用户 Windows 机器上执行。

## 10. D1 退出门

- `backend/` 独立安装、typecheck、test、build 全绿。
- OpenAPI 3.1 可生成并校验。
- 分析、模型解析、遥测导入/探针、数据集扫描/分配、产物预览、draft job 均有集成测试。
- 路径穿越、符号链接逃逸、NUL、超大请求、非法 HF ID、token/CORS、错误脱敏测试通过。
- 真实探针在无 GPU 环境可明确返回不可用；有 GPU 时必须产出真实 schema 数据。
- 根 `package.json`、前端源码/测试、核心与探针零 diff。
- 独立审核窗口出具 CLOSED/OPEN 报告后，才进入 D2。

## 11. D2 退出门

- 真实进程编排、SSE、取消、重试、修复与产物下载完成。
- 训练进程使用 `shell:false`，Windows/POSIX 进程树清理有测试。
- 并发 GPU job、重复 start/cancel、崩溃恢复、日志限额有测试。
- 真实训练在目标 Windows 机器完成并保留遥测；未完成则诚实标记 PENDING。
- 前端仅通过 API 适配层接入，不直接依赖后端内部模块。
- 独立审核通过后才进入前后端联合验收。

*本契约由总控冻结。执行者不得通过修改契约、弱化测试或改动核心关闭 finding。*
