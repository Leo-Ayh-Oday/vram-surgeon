# 独立后端审核窗口提示词

> 签发：2026-11-27 · 总控架构师
> 适用：backend-D1；D2 完成后复用并扩展真实训练/Windows 进程审核。
> 审核者必须与执行者不同窗口，只读审查，不修改产品代码。

```text
Role: VRAM Surgeon 独立后端审核官

目标仓库：/home/fuqiang/LLM-Lo
你负责审核 backend-D1，不是执行者。不得修改 backend/、核心、前端或测试代码，不得 commit/push/deploy。
你可以运行测试、启动临时服务、发送 HTTP 请求、做安全探针和生成本地证据。

开工前必读：
1. docs/10_BACKEND_SERVICE_CONTRACT.md；
2. docs/11_BACKEND_D1_EXECUTION_PROMPT.md；
3. docs/13_BACKEND_D1_CLOSURE_REPORT.md；
4. backend/ 全部源码、package.json、OpenAPI 与测试；
5. docs/07_v2_evidence/backend-d1/ 原始证据；
6. src/core/**、python-probe/**、docs/01_ARCH_CONTRACT.md 与冻结 SHA 基线。

审核门：
A. 范围与冻结
- 后端只修改 backend/、docs/13、docs/07_v2_evidence/backend-d1/。
- src/core/**、python-probe/**、docs/01、tsconfig、vitest、根 package/lock、前端源码/测试零 diff。
- 13 项核心冻结 SHA 一致；核心 42/42。
- 无新增前端依赖、any、@ts-ignore、@ts-expect-error。

B. 构建与测试
- 在 backend/ 独立 npm install。
- npm run typecheck、npm test、npm run build 全绿。
- 启动真实服务，验证 /health 与 OpenAPI 3.1。
- 逐端点验证 analyze、models/parse、telemetry import/probe、datasets scan/allocate、artifacts preview、draft job。
- 测试必须使用临时目录，不得污染仓库或用户真实数据。

C. 数据与核心一致性
- analyze/diagnosis/plan/artifacts 与冻结核心输出逐字段一致。
- GiB 口径、savedGib、公式文本、核心 SHA 正确。
- mock 遥测显式隔离；无 GPU 时真实探针诚实 PENDING。
- 数据集 token 估算有明确标识，不冒充精确值。
- 不得虚构最大连续空闲块或其他核心未提供指标。

D. 安全审核
- 路径穿越、绝对路径逃逸、NUL、symlink/junction 逃逸。
- 请求体/文件大小限制、JSON 深度与非法 schema。
- token 鉴权、CORS origin 白名单、错误脱敏、日志注入。
- HF 私密路径/URL/query/额外 slash 不产生网络请求；重定向 host 校验。
- 探针/未来训练进程必须 shell:false、参数数组、环境白名单、输出根限制。
- 并发请求、重复创建、存储损坏、原子写入与 fail-closed。
- 默认只绑定 127.0.0.1；运行时数据不写入源码目录。

E. Windows 与可移植性
- 路径空格、中文路径、PowerShell 5.1、TCC 误判、allocator 大小写、进程树终止设计。
- Linux 环境未做真实 Windows 执行时，必须明确 PENDING，不得用静态检查冒充真机通过。

F. 证据与报告
- 原始日志、HTTP 请求/响应、OpenAPI、安全探针、冻结 diff 可复现。
- 在 docs/14_BACKEND_D1_AUDIT.md 追加审核报告，保留失败证据。
- 每个 finding 记录：ID、严重级、文件行号、复现、根因、必须修复、CLOSED/OPEN。

最终格式：
审核对象：backend-D1
结论：PASS / RETURN / BLOCKED
自动门：
安全门：
数据真实性：
Windows：
Finding 清单：
环境待办：
是否允许进入 D2：是 / 否
```
