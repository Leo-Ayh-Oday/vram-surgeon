# 后端 D1 执行窗口提示词

> 签发：2026-11-27 · 总控架构师
> 前置契约：`docs/10_BACKEND_SERVICE_CONTRACT.md` v1.0.0
> 本棒只做 D1 服务基础与只读/准备 API，不做真实训练启动；D2 必须等 D1 独立审核通过。

```text
Role: VRAM Surgeon 独立训练编排服务后端工程师

目标仓库：/home/fuqiang/LLM-Lo
你正在执行后端 D1。你不是审核者，不得自报 VERIFIED。
完成后停止，状态写 FIXED-PENDING-REVIEW，等待独立后端审核窗口。

开工前必读：
1. docs/10_BACKEND_SERVICE_CONTRACT.md；
2. src/core/index.ts、src/core/types.ts、src/core/codegen/index.ts；
3. src/lib/telemetry.ts、src/lib/huggingFaceRepo.ts、src/lib/ownedYaml.ts；
4. python-probe/vram_telemetry_probe.py 与 sample_rtx5050_telemetry.json；
5. 当前 git status、根 package.json、tsconfig.json、vitest.config.ts。

全局红线：
- 禁止修改 src/core/**、python-probe/**、docs/01_ARCH_CONTRACT.md、tsconfig.json、vitest.config.ts。
- 禁止修改前端 src/pages、src/components、src/lib、src/styles、tests/e2e、根 package.json/package-lock.json。
- 后端只新增 backend/ 独立包；运行时数据写入 VRAM_SURGEON_HOME，不写源码目录。
- 不新增任何前端依赖；后端依赖只在 backend/package.json 管理。
- 零 any、@ts-ignore、@ts-expect-error；严格 TypeScript。
- 所有 VRAM/诊断/修复/产物内容必须调用冻结核心，不复制公式。
- 默认本地运行，绑定 127.0.0.1；默认端口 4178，避免前端 4173。
- 不 commit/push/deploy，不修改 CI，不 reset/clean/stash/checkout 覆盖工作树。

技术选择：
- 使用独立 TypeScript 后端包，推荐 Fastify + Zod + OpenAPI 3.1。
- 运行时可用 tsx 或编译后 Node，但必须提供 npm run dev/build/start/typecheck/test。
- 存储使用 JSON/JSONL 原子写入，不引入原生数据库。
- 测试使用 Vitest 与临时目录；进程测试使用 fake runner，真实探针测试按 GPU 可用性诚实跳过。

D1.1 服务骨架
- 建立 docs/10 规定的 backend/ 目录与模块边界。
- 实现配置加载、环境变量校验、requestId、统一错误、安全日志、token 鉴权、CORS 白名单、请求体大小限制。
- 实现 GET /health：返回服务版本、核心版本、13 项冻结 SHA、运行模式与能力开关。
- 实现 GET /v1/openapi.json，OpenAPI 3.1 必须由实现生成并可校验。

D1.2 核心适配与分析 API
- backend/src/adapters/core.ts 作为唯一直接导入 src/core 的适配层。
- POST /v1/analyze：接收 GPU/model/TrainingConfig，返回核心 breakdown、previewPlan、diagnosis 与核心 SHA。
- 请求/响应使用 Zod schema；所有数值保持 GiB 口径，不在前端或服务层四舍五入后反算。
- 对非法 config、未知 GPU/model、非有限数值返回稳定错误码。

D1.3 模型解析 API
- POST /v1/models/parse 支持本地配置与显式 HF 公开 repo ID。
- HF 模式必须复用/实现严格 owner/repository 校验；拒绝路径、URL、query、空白、额外 slash。
- 网络出口默认关闭；只有请求显式 allowNetwork=true 且 repo ID 合法时才允许 fetch。
- 重定向后必须再次校验 host；不得把用户文本发往外部。

D1.4 遥测 API
- POST /v1/telemetry/import：读取 JSON 文本或允许根内文件，校验 vram-telemetry/1、finite/nonnegative、单位、GPU 容量 epsilon≤1e-9。
- mock 数据必须显式标记，不得进入真实校准记录。
- POST /v1/telemetry/probe：使用参数数组、shell:false 调用现有 python-probe；cwd/env/输出路径受限。
- 无 GPU、探针退出非 0、schema 非法时必须返回明确不可用/错误，不得伪造成功。

D1.5 数据集 API
- POST /v1/datasets/scan：只扫描配置的 dataset roots，返回文件清单、大小、类型与脱敏路径。
- 路径必须 realpath 并校验允许根；拒绝遍历、NUL、逃逸 symlink/junction。
- POST /v1/datasets/allocate：按比例或样本数生成 train/validation/test 分配方案。
- 若 token 数为估算，必须标注 estimate 与方法；不得声称精确 tokenizer 计数。

D1.6 产物与 draft job
- POST /v1/artifacts/preview：调用核心 generateArtifacts，返回 YAML/Python/Shell/PowerShell 内容与元数据。
- POST /v1/jobs：创建 draft job，冻结 config/model/gpu/dataset/核心 SHA，持久化不可变快照。
- GET /v1/jobs/:id：返回 draft job 与审计信息。
- D1 不实现 start/cancel/retry/SSE/repair apply；这些留给 D2。

D1.7 安全测试
- 路径穿越、绝对路径逃逸、symlink/junction 逃逸、NUL、超大请求、非法 JSON。
- 无 token、错误 token、非法 Origin、CORS 预检。
- HF 私密路径/URL/query/额外 slash 不得产生网络请求。
- 错误响应与日志不得泄露 token、堆栈、环境变量或绝对用户路径。
- 重复请求幂等；存储损坏 fail closed；原子写入无半文件。

验证与证据：
1. 在 backend/ 独立 npm install；npm run typecheck、npm test、npm run build 全绿。
2. 启动真实服务，验证 /health、OpenAPI、analyze、models/parse、telemetry import/probe、datasets scan/allocate、artifacts preview、draft job。
3. OpenAPI 3.1 通过验证；所有 D1 端点有集成测试。
4. 复核 src/core、python-probe、docs/01、tsconfig、vitest、根 package/lock 与前端源码/测试零 diff。
5. 证据放 docs/07_v2_evidence/backend-d1/；报告写 docs/13_BACKEND_D1_CLOSURE_REPORT.md。
6. 真实 GPU 探针若环境不可用，保持 PENDING；不得用 mock 冒充。

交接格式：
本棒：backend-D1
状态：FIXED-PENDING-REVIEW
变更目录：backend/
新增依赖：
API 端点：
命令与退出码：
typecheck __；unit __/__；build __；OpenAPI __
安全测试：
真实探针：PASS / PENDING（原因）
冻结区 diff：
未闭环项：
是否请求进入 D2：否，等待独立审核
```
