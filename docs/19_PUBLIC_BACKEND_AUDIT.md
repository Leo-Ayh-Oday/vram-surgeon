# 公网前端与本地后端独立审核报告

> 审核日期：2026-11-29
> 审核对象：`release/v0.1.0-vram-surgeon` @ `fb2df9c`
> 公网作品：<https://vram-surgeon-mwp9ka0l9bk.qoder.zone>
> 审核方式：独立只读审核；仅新增本报告与 `docs/07_v2_evidence/public-backend-audit/`。未修改产品源码、未部署、未 commit/push、未创建子会话。
> 依据：`docs/10_BACKEND_SERVICE_CONTRACT.md`、`docs/13_BACKEND_D1_CLOSURE_REPORT.md`（D1-R1/D2/D2-R1/D2-R2）、`docs/14_BACKEND_D1_AUDIT.md`、`docs/16_BACKEND_D2_AUDIT.md`、backend 当前源码/测试/OpenAPI。

## 1. 最终结论

- **结论：RETURN**
- **自动功能门：PASS**
- **公网前端产品门：RETURN**（2 项 MEDIUM）
- **后端安全门：FAIL**（1 项 HIGH）
- **完整依赖门：FAIL**（根前端完整审计 2 CRITICAL / 2 HIGH / 1 MODERATE；生产审计均为 0）
- **数据真实性门：PASS（保留真机 PENDING）**
- **Finding：4 项 OPEN（1 HIGH、3 MEDIUM）**
- **部署版本门：PASS**（公网 8/8 JS/CSS 与本地最新 build 逐字节一致）
- **公网后端集成：未接入**
- **是否允许继续参赛提交：否。修复 4 项 finding 并复验后再提交。**

最高优先级的首页 3D/2D 切换已系统复现：快速切换、播放中切换、路由离开/返回、WebGL 不可用、reduced-motion、桌面/移动、亮暗主题和 2K/8K/32K 矩阵均已执行。未发现 canvas 重复、context 泄漏、控制台错误或相机复位错误；确认 1 项选中状态同步缺陷（PBA-F01）。

## 2. 审核范围与环境

| 项目 | 实测 |
|---|---|
| 仓库基线 | `fb2df9c`，审核前工作树 clean |
| Node | `v22.23.5`（默认 shell 为 v18.19.1，门禁显式切到 Node 22） |
| 浏览器 | Chromium 134.0.6998.35，Playwright 1.51.1 |
| 平台 | Linux WSL2 x86_64 |
| 可见 GPU | RTX 3060 Laptop GPU；仅作环境记录，不作为目标真机训练证据 |
| 公网视图 | 1280×800、390×844；Light/Dark；no-preference/reduce |
| 后端运行时 | 仓库外临时 home，真实编译后 `dist/server.js` |

证据：`environment.txt`、`browser-version.txt`、`commit.txt`、`status-before.txt`。

## 3. 公网前端黑盒结果

### 3.1 五路由与基础门

| 检查 | 结果 |
|---|---|
| `/`、`/#/sandbox`、`/#/diagnose`、`/#/export`、`/#/benchmark` | 5 路由 × 2 视图 = **10/10 可访问** |
| 无需登录 | PASS |
| 桌面/移动横向溢出 | **0** |
| Console error / Page error | **0 / 0** |
| 外部 Network 请求 | **0** |
| 后端 `/v1/`、4178、SSE/WebSocket 请求 | **0** |
| 公网 JS/CSS 与本地 build | **8/8 逐字节一致** |

五路由标题、导航当前态与截图见 `frontend/results.json`、`frontend/route-*.png`。

### 3.2 首页 3D/2D 切换矩阵

执行矩阵：2 视口 × 2 主题 × 2 motion × 3 序列长度 × before/after × 2D/3D = **96 个状态**。

| 检查 | 结果 |
|---|---|
| 按钮 `aria-pressed` 与视图 | 最终状态一致 |
| 2K/8K/32K、before/after 数值与徽章 | 未发现矛盾帧 |
| 桌面 1280×800 / 移动 390×844 | 无横向溢出 |
| Light/Dark | 无布局溢出或标签丢失 |
| reduced-motion | 默认 2D；手动切 3D 使用 immediate 渲染 |
| 快速 3D→2D→3D | **20 轮、160 个时序样本**；canvas 始终 0/1，无重复、无残留 |
| 播放中切换 | 沙盘 heal 状态继续演进，无 Console/Page error |
| 路由离开/返回 | 旧 canvas/调试引用清理，返回后单 canvas |
| WebGL2 不可用 | 自动回退 MemoryBar，按钮切到 2D |
| 相机/视角 | 拖拽后画面变化；2D→3D 与路由返回均复位 iso |
| 尺寸/标签 | 视觉容器与 canvas buffer 稳定；未发现异常跳动 |
| 选中状态 | **FAIL，见 PBA-F01** |

说明：96 状态采样中，2 个 reduced-motion 首次点击 3D 的样本在 120ms 捕获到懒加载 MemoryBar fallback；专项时序探针显示 300ms 内已解析为单 canvas，属于预期懒加载过渡，不计 finding。

证据：`frontend/results.json`、`frontend/reduced-motion-lazy-probe.json`、`frontend/camera-image-metrics.json`、`frontend/camera-*.png`、`frontend/video/004fa4cea2bc6188cb332c4b122d85d4.webm`。

### 3.3 下拉菜单与场景

场景/显卡/模型/优化器均使用同一 `SelectMenu`：动画、`aria-expanded`、Escape、点击外部、选中态均通过；显卡 9 项、模型 6 项、优化器 4 项与当前源码预设一致。

但带 `?scenario=32k` 的深链接路由会持续覆盖手动场景选择，见 **PBA-F02**。

证据：`frontend/results.json`、`frontend/scenario-dropdown-probe.json`。

### 3.4 沙盘、急救、导出与 MOCK

| 旅程 | 结果 |
|---|---|
| 3D 沙盘拆解 | PASS |
| 点击层级打开公式抽屉 | PASS |
| heal 播放/暂停/单步/继续/还原 | PASS |
| 急救碎片诊断与修复跳转 | PASS |
| 四产物导出 | PASS（YAML/PY/PS1/SH） |
| MOCK 配对 | PASS，明确显示“MOCK · 待真机校准” |
| 修改沙盘配置后 MOCK 失效 | PASS，恢复 `unconfirmed`，理论值回到 `— GB` |

证据：`frontend/sandbox-formula-mock-probe.json`、`frontend/diagnose-fragmentation.png`、`frontend/export-formats.png`、`frontend/benchmark-mock-paired.png`。

### 3.5 Console 与 Network

- Console/Page error：**0**。
- Warning：154 条、7 类，均为 Chromium 软件 WebGL/SwiftShader、ReadPixels 与 Canvas2D `willReadFrequently` 性能提示；不是产品错误，也不作为真实 GPU 能力证据。
- 默认旅程外部请求：**0**。
- 公网前端没有后端 API、SSE 或 WebSocket 调用。

## 4. 部署版本比对

本地重新执行生产 build 后，公网 `index.html` 引用的 5 个 eager 资源与 3 个懒加载资源全部存在且 SHA-256 一致：

- `index-CgZrroB-.js`
- `motion-CVrZlIx9.js`
- `icons-Cc6yvLRd.js`
- `core-engine-Cw2MVdF7.js`
- `index-C-_X5RXu.css`
- `VramChamber3D-C2NgfIma.js`
- `VramChamber3D-DH_1MX1a.css`
- `three-vendor-D9RAej91.js`

**结论：公网部署未落后于本地最新源码 build。**

证据：`deployment/comparison.json`、`deployment/public-assets/`。

## 5. 本地后端独立验证

### 5.1 自动门

| 门 | 独立结果 |
|---|---|
| 根 typecheck | PASS |
| 根单元测试 | **107/107** |
| 冻结核心 | **42/42** |
| 根 build | PASS |
| backend typecheck | PASS |
| backend 测试 | **171/171，11 files** |
| backend build | PASS，209.97 KB |
| OpenAPI 3.1 Parser | PASS，**18 paths / 18 operations** |
| 编译后真实 HTTP/SSE | **37/37** |
| D1 编译后 HTTP | **14/14** |
| POSIX 杀后端→重启→retry | **1/1**，旧树回收、并发父进程数 1 |
| live event SIGKILL→同 Last-Event-ID 重连 | **1/1**，序列连续 |
| backend 生产 npm audit | **0 vulnerabilities** |
| backend 完整 npm audit | **0 HIGH/CRITICAL；1 LOW esbuild** |
| 根生产 npm audit | **0 vulnerabilities** |
| 根完整 npm audit | **FAIL：2 CRITICAL / 2 HIGH / 1 MODERATE** |

证据：`backend/root-gates.log`、`backend/backend-gates.log`、`backend/core-tests.log`、`backend/d2-smoke.log`、`backend/d1-smoke.log`、`backend/openapi-summary.json`、`backend/crash-process-recovery.log`、`backend/crash-event-reconnect.log`、`security/*audit*.log`。

### 5.2 白盒复核

| 领域 | 结果 |
|---|---|
| 任务状态机 | PASS：`draft→validating→queued→running→terminal`，failed/cancelled 仅可回 queued |
| 进程启动 | PASS：argv、`shell:false`、白名单环境、HF offline |
| POSIX 进程树 | PASS：独立进程组，取消/超时/崩溃恢复回归通过 |
| Windows 进程树 | **FAIL：PBA-A01** |
| SSE 背压/断连 | PASS：drain 与 close/error 共用可取消等待，listener 成对清理 |
| SSE 限额 | PASS：全局连接数、单连接队列字节、重放字节上限 |
| 事件持久化顺序 | PASS：分段 fsync→目录 fsync→meta 提交→轮转→publish |
| 事件存储 | PASS：真实噪声日志轮转为 242 条 / 40,279 bytes / 4 段，丢弃 256 条 |
| 失败遥测落盘 | PASS：真实 Python exit 7 的合法 fixture 遥测仍 validated 并落盘 |
| repair | PASS：plan SHA 复核、新 attempt、幂等 |
| 产物下载 | PASS：manifest 白名单、realpath、O_NOFOLLOW、大小与 SHA 复核 |
| 路径/token/CORS/HF/日志 | PASS：171 项回归覆盖穿越、symlink、NUL、认证、Origin、HF ID/重定向/字节上限、脱敏 |
| 核心一致性 | PASS：服务层无公式副本，核心导入仅在 `backend/src/adapters/core.ts` |

## 6. Finding 清单

| ID | 严重级 | 状态 | 摘要 |
|---|---|---|---|
| PBA-A01 | **HIGH** | OPEN | Windows 崩溃恢复仅凭 PID 归属，PID 复用可能误杀无关进程树 |
| PBA-F01 | MEDIUM | OPEN | 首页 3D/2D 切换后公式与选中视觉状态不同步 |
| PBA-F02 | MEDIUM | OPEN | 带 scenario 查询参数的沙盘路由强制覆盖场景下拉手动选择 |
| PBA-S01 | MEDIUM | OPEN | 根前端完整依赖审计存在 2 CRITICAL / 2 HIGH / 1 MODERATE |

结构化详情：`findings.json`。

### PBA-A01 — Windows 崩溃恢复仅凭 PID 归属

- **严重级：** HIGH
- **文件行号：** `backend/src/orchestration/processOwnership.ts:57-62,105-121`、`backend/src/adapters/probe.ts:24-29`
- **复现：** 静态复现条件：Windows running attempt 崩溃后旧进程退出，OS 将同一 PID 复用给无关进程；重启服务时 `process.kill(pid,0)` 成功，`windows-pid:<pid>` 恒通过，随后执行 `taskkill /PID <pid> /T /F`。Windows 真机动态验证仍为 PENDING。
- **实际：** 不核对创建时间、Job Object 或环境身份，可能终止无关进程树。
- **预期：** 归属无法验证时 fail closed，不得仅凭可复用 PID 调用进程树终止。
- **根因：** Windows `processStartToken` 是固定 `windows-pid:<pid>`，不是不可复用身份。
- **修复建议：** 使用 Job Object 或创建时间等不可复用身份；补充 PID 复用模拟与真实 Windows 回归。
- **证据：** `security/static-review.json`。

### PBA-F01 — 首页 3D/2D 选中状态不同步

- **严重级：** MEDIUM
- **URL：** <https://vram-surgeon-mwp9ka0l9bk.qoder.zone/#/>
- **文件行号：** `src/pages/HomePage.tsx:112-115,265-307`、`src/components/VramChamber3D/VramChamber3D.tsx:57,162-189`、`src/components/MemoryBar.tsx:48-61`
- **复现：** 桌面 1280×800 打开首页 → 3D → 点击“模型权重” → 切 2D → 切回 3D。
- **实际：** 公式 Peek 仍显示模型权重，但 2D 色块与 3D 标签均无选中态。
- **预期：** 切换时清空 formula/selection，或把同一选中态同步到 2D 与 3D。
- **根因：** HomePage 保留 `selectedLayer`；3D 内部 `selected` 在卸载重建时丢失；MemoryBar 无受控 selected。
- **修复建议：** 提升选中状态并共享，或在 view 变化时显式清空；补充 3D→2D→3D 回归。
- **证据：** `frontend/selection-sync-probe.json`。

### PBA-F02 — scenario 深链接覆盖场景下拉

- **严重级：** MEDIUM
- **URL：** <https://vram-surgeon-mwp9ka0l9bk.qoder.zone/#/sandbox?scenario=32k>
- **文件行号：** `src/pages/SandboxPage.tsx:233-239,433-440`
- **复现：** 打开上述深链接，在“场景”下拉点击“8G 爆显存抢救”或“碎片假性 OOM”；或聚焦触发器后 ArrowDown+Enter。
- **实际：** 选择立即回滚为 32K，URL、显卡、模型与显存值均保持不变。
- **预期：** 手动切换更新 Workbench，并同步更新或清除 URL scenario；深链接仅作为初始值。
- **根因：** `useEffect` 将 URL 参数作为永久真源，下拉 onChange 不更新 URL。
- **修复建议：** 手动切换时同步 hash 参数，或仅在挂载/参数变化时应用一次；补充点击与键盘回归。
- **证据：** `frontend/scenario-dropdown-probe.json`。

### PBA-S01 — 根前端完整依赖审计未闭环

- **严重级：** MEDIUM（全部位于开发依赖，不进公网运行时；但完整安全门必须披露）
- **文件行号：** `package.json:30-31`、`package-lock.json`
- **复现：** `npm audit --registry=https://registry.npmjs.org`
- **实际：** 5 个漏洞：tinypool 2 CRITICAL，Playwright 1 HIGH，@vitest/mocker/Vitest 1 MODERATE 及另一 HIGH；生产审计为 0。
- **预期：** 完整开发依赖树无已知 HIGH/CRITICAL，或有明确隔离与风险接受记录。
- **根因：** Vitest 3.2.7、Playwright 1.51.1 落后于修复版本。
- **修复建议：** 升级 Vitest 5.1.2、Playwright >=1.55.1，重跑 107 单测、E2E、build 与完整 audit。
- **证据：** `security/root-audit-full.log`、`security/root-vulnerable-versions.txt`。

## 7. 公网前端与后端关系

当前公网前端**没有调用后端**：

- 前端源码无 `/v1/`、4178、EventSource、WebSocket、`VRAM_SURGEON_TOKEN`；
- 本地 build 后的公网 JS 同样无这些端点标记；
- 公网浏览器默认旅程记录的后端请求为 0。

因此当前交付形态应明确写为：**“前端公网演示 + 后端本地能力”**。不得声称“全栈公网部署”或“公网真实训练编排”。

## 8. 数据真实性与环境待办

| 能力 | 状态 |
|---|---|
| 真实 GPU 训练 / 校准 | **PENDING** |
| Windows 真机训练 / 进程树 / 崩溃恢复 | **PENDING** |
| PowerShell 5.1 | **PENDING** |
| 公网 HF 实拉 / BL-01 | **PENDING** |
| BL-02 原生目录 picker | **PENDING** |
| Firefox 真实 WebGL | **PENDING** |
| MOCK | 仅验证配对与失效语义，页面明确标注 MOCK |
| SwiftShader | 仅浏览器渲染证据，不是 GPU 训练证据 |
| process-smoke | 仅真实 Python 子进程编排证据，不是真实框架训练 |
| fixture telemetry | 仅 schema/失败落盘证据，不是真实 GPU 遥测 |

## 9. 放行决定

**RETURN，当前不允许继续参赛提交。**

必须完成：

1. 修复 PBA-A01，并补充 Windows PID 复用/进程归属回归；真机验证仍保留 PENDING 直至目标机执行。
2. 修复 PBA-F01、PBA-F02，重跑首页切换矩阵与场景下拉深链接探针。
3. 升级根前端开发依赖，完整 `npm audit` 无 HIGH/CRITICAL，并重跑根门禁。
4. 复跑 backend 171、核心 42、根 107、OpenAPI 18、HTTP/SSE 37、D1 14、崩溃恢复/live-event 重连与生产审计。
5. 参赛文案继续明确“前端公网演示 + 后端本地能力”，真实 GPU/Windows/PowerShell/HF/BL-01/BL-02/Firefox 真机项保持 PENDING。

## 10. 证据索引

根目录：`docs/07_v2_evidence/public-backend-audit/`

- `frontend/results.json`：五路由、96 状态矩阵、160 快速切换样本、网络与错误汇总。
- `frontend/selection-sync-probe.json`：PBA-F01。
- `frontend/scenario-dropdown-probe.json`：PBA-F02。
- `frontend/sandbox-formula-mock-probe.json`：公式抽屉与 MOCK 失效。
- `frontend/camera-image-metrics.json`、`frontend/camera-*.png`：相机拖拽与复位。
- `frontend/reduced-motion-lazy-probe.json`：reduced-motion 懒加载 fallback。
- `frontend/video/`：快速切换短视频。
- `deployment/comparison.json`：公网/本地资源哈希比对。
- `backend/`：Node22 门禁、HTTP/SSE、D1、OpenAPI、崩溃恢复。
- `security/`：npm audit、静态安全/架构复核、diff 与哈希。
- `probes/`：本轮独立审核探针源码。
- `findings.json`：4 项 finding 结构化记录。

---

## 11. PBA-A01 后端单项复验（2026-11-29）

> 复验对象：backend PBA-R1（`FIXED-PENDING-REVIEW`）
> 依据：`docs/13_BACKEND_D1_CLOSURE_REPORT.md` §14、`docs/07_v2_evidence/pba-backend-r1/`、当前 backend 源码/测试。
> 本节只复验 PBA-A01，不提前关闭 PBA-F01、PBA-F02、PBA-S01，也不给出整体最终 PASS。

### 11.1 单项结论

- **PBA-A01：CLOSED（代码/模拟门通过；真实 Windows 仍 PENDING）**
- **不可复用身份：PASS。** Windows attempt 使用 `windows-creation:<FILETIME>`，不再使用固定 `windows-pid:<pid>`。
- **PID 复用：PASS。** 同 PID 但创建时间不一致时抛 `PROCESS_OWNERSHIP_UNVERIFIED`，`taskkill` 调用次数为 0。
- **旧 token：PASS。** `windows-pid` 旧格式在查询与终止前即被拒绝。
- **查询失败：PASS。** 拒绝访问、查询异常、非法 token 均 fail closed，不调用终止。
- **不会仅凭 PID taskkill：PASS。** 只有创建时间完全匹配才调用一次 `taskkill /PID <pid> /T /F`；终止后 PID 被不同创建时间复用时只确认原进程已退出，不进行第二次终止。
- **runner 身份捕获失败：PASS。** 只直接结束其刚创建的子进程句柄，不再对无法验证的 PID 调用树终止。
- **真实 Windows：PENDING。** Linux 环境跳过真实 Windows API/taskkill 回归，不以模拟测试冒充真机通过。

关键实现：`backend/src/orchestration/processOwnership.ts:26-130,160-170,212-250`、`backend/src/orchestration/runner/processRunner.ts:93-101`、`backend/src/orchestration/coordinator.ts:62-65`。

### 11.2 独立模拟探针

`windows-identity-probe.json` 共 6/6 通过：

| 场景 | 查询次数 | 终止次数 | 结果 |
|---|---:|---:|---|
| 同 PID、不同创建时间 | 1 | 0 | fail closed |
| 旧 `windows-pid` token | 0 | 0 | fail closed |
| 创建时间查询拒绝 | 1 | 0 | fail closed |
| 非法 creation token | 0 | 0 | fail closed |
| 创建时间匹配后进程退出 | 2 | 1 | 终止一次并确认退出 |
| 终止后 PID 被新创建时间复用 | 2 | 1 | 不二次终止 |

### 11.3 独立门禁

| 门 | 结果 |
|---|---|
| backend typecheck / build | PASS，build 214.64 KB |
| backend 测试 | **175 passed / 1 skipped**，12 files；跳过项仅为真实 Windows 回归 |
| 冻结核心 | **42/42** |
| 根 typecheck / 单元测试 | **107/107** |
| OpenAPI 3.1 Parser | PASS，**18 paths / 18 operations** |
| 编译后真实 HTTP/SSE | **37/37** |
| D1 编译后 HTTP | **14/14** |
| POSIX 杀后端→重启→retry | **1/1** |
| live event SIGKILL→同 Last-Event-ID 重连 | **1/1** |
| backend 生产 npm audit | **0 vulnerabilities** |
| backend 完整 npm audit | **0 HIGH/CRITICAL；1 LOW esbuild** |
| 根生产 npm audit | **0 vulnerabilities** |
| 核心 13 项 SHA | **13/13 PASS** |
| 核心/探针/架构契约/tsconfig/vitest diff | **0 bytes** |
| 冻结 16 项 SHA | **当前工作树未全通过**：仅 `package.json`、`package-lock.json` 与 PBA-R1 交付快照不一致；二者是并行前端依赖工作改动，不属于 backend PBA-A01 范围。backend 交付证据在其快照为 16/16。 |

`git diff --check` 另发现 `docs/13` PBA 章节 3 行 Markdown 双空格尾随空白（非产品代码、非 PBA-A01 功能阻断）；原始结果保留在 `pba-a01-recheck/diff-check.txt`。

### 11.4 当前状态

PBA-A01 可标记为 **CLOSED**，但整体审核仍为 **RETURN / 参赛提交 BLOCKED**：PBA-F01、PBA-F02、PBA-S01 尚未复验，冻结 16 项需在前端返修复验时重新对齐，真实 Windows 继续 PENDING。

复验证据：`docs/07_v2_evidence/public-backend-audit/pba-a01-recheck/`，包括 `backend-gates.log`、`root-gates.log`、`core-tests.log`、`d2-smoke/`、`d1-smoke/`、`crash-process-recovery.log`、`crash-event-reconnect.log`、`windows-identity-probe.json`、`static-review.json`、`frozen-check.json`、`openapi-summary.json` 与审计日志。

---

## 12. PBA 最终独立复验（2026-11-29）

> 复验对象：PBA frontend R1（`FIXED-PENDING-REVIEW`）
> 依据：`docs/05_DS_CLOSURE_REPORT.md` §21、`docs/07_v2_evidence/pba-frontend-r1/`、当前本地最新源码与生产 build。
> 公网当前仍是返修前旧部署；本章只裁决本地最新 build，不把旧 URL 的已知问题误判为返修失败。授权重新部署后的公网资源比对本轮不执行。

### 12.1 最终结论

- **整体最终结论：PASS**
- **PBA Finding：4/4 CLOSED，0 OPEN**
- **自动门：PASS**
- **安全门：PASS**（backend 保留 1 个已披露 LOW esbuild 开发依赖公告）
- **数据真实性：PASS（真机环境项继续 PENDING）**
- **冻结与快照：PASS**（PBA 对齐后的冻结 16 项）
- **是否允许重新部署：允许，按用户授权执行**
- **是否允许参赛提交：允许；正式提交前须完成授权部署、公网 8/8 JS/CSS 哈希比对与五路由 smoke**

| Finding | 最终状态 | 复验结果 |
|---|---|---|
| PBA-A01 | **CLOSED** | Windows 创建时间归属、PID 复用、旧 token、查询失败 fail closed；backend 175 passed/1 skipped，快照未变 |
| PBA-F01 | **CLOSED** | 3D→2D→3D 公式、2D 色块、3D 标签与引擎焦点一致；20 次往返、主题、移动、reduced-motion 通过 |
| PBA-F02 | **CLOSED** | 深链接场景点击/键盘切换不再回滚；hash、GPU、模型、VRAM 同步，其他 hash 参数保留 |
| PBA-S01 | **CLOSED** | Vitest 5.1.2、Playwright 1.65.1；完整/生产 npm audit 均 0；全量质量门通过 |

### 12.2 F01 复验

- 同一 `selectedLayer` 由 HomePage 传给 MemoryBar、Suspense fallback 与 VramChamber3D；2D 色块增加受控选中样式和 `aria-pressed`，3D 标签与引擎焦点同步。
- 独立专项探针完成 3D→点击模型权重→2D→3D，并连续 20 次往返：
  - 公式始终为模型权重；
  - 2D `selectedSegments=["weights"]`；
  - 3D `selectedLayers=["weights"]`；
  - canvas 始终为 0/1，无重复；
  - Light/Dark、390×844、reduced-motion 均保持选中一致；
  - Page error 0、横向溢出 0。
- E2E 新增回归在 Chromium/Firefox 双项目通过。

证据：`pba-frontend-final-recheck/probes/regression.json`、`pba-frontend-final-recheck/gates/e2e.json`。

### 12.3 F02 复验

- `/#/sandbox?scenario=32k` 下点击 8G、碎片场景均立即生效，不再被旧 URL 回滚。
- 键盘 ArrowDown+Enter 可从 32K 切到碎片场景。
- URL、场景、GPU、模型、核心 VRAM 终值同步：
  - 8G：`scenario=8g`、RTX 5050 8GB、Qwen2.5-7B、11.03 GB；
  - 32K：`scenario=32k`、RTX 4060 Ti 16GB、Llama-3.1-8B、197 GB；
  - 碎片：`scenario=frag`、RTX 5050 8GB、Qwen2.5-7B、11.03 GB。
- 额外 hash 参数 `keep=one%20two` 在场景更新后保留为等价编码 `keep=one+two`。

证据：`pba-frontend-final-recheck/probes/regression.json`、`pba-frontend-final-recheck/probes/hash-param-probe.json`。

### 12.4 S01 与全量质量门

| 门 | 独立结果 |
|---|---|
| Vitest / Playwright | **5.1.2 / 1.65.1** |
| 根完整 npm audit | **0 vulnerabilities** |
| 根生产 npm audit | **0 vulnerabilities** |
| typecheck | PASS |
| 根单元测试 | **107/107**（核心 42/42） |
| 生产 build | PASS，2701 modules |
| Chromium + Firefox E2E | **94/94**，0 skipped/unexpected/flaky |
| axe WCAG A/AA | **20 scans / 0 violations** |
| 触控目标 | **10 scans / 0 failures** |
| CWV（本地 lab） | INP **72ms**、LCP **456ms**、CLS **0.0005000**、eager JS gzip **216,758 bytes**；外部请求 0、browser errors 0 |
| WebGL（软件渲染 lab） | FPS median **59.880**、draw calls peak **12**、triangles peak **538**、console errors 0、idle RAF 0 |
| dispose | floorGrid/geometry/material/controls/renderer 各 **1**，owned textures **0** |
| backend 回归 | **175 passed / 1 skipped**，PBA-A01 源码/测试快照未变 |

CWV、WebGL 与 Firefox 结果均为本地实验室证据，不作为真实 GPU 训练或 Firefox 真实 WebGL 真机证明。

### 12.5 冻结与快照对齐

- 前端 PBA-R1 快照：**10/10 文件一致**。
- backend PBA-R1 快照：**45/45 文件一致**，PBA-A01 未被前端返修破坏。
- 核心/探针/架构契约/tsconfig/vitest diff：**0 bytes**。
- PBA 对齐后的冻结 16 项：**16/16 PASS**。
- 旧 backend 冻结快照仅 `package.json`、`package-lock.json` 与当前不同，原因是 S01 已授权的 Vitest/Playwright 升级；对齐前端 PBA-R1 快照后通过，不是漂移 finding。

证据：`pba-frontend-final-recheck/gates/snapshot-alignment.json`。

### 12.6 部署与提交决定

**PASS。允许按用户授权重新部署当前已审核本地 build。**

当前公网仍指向旧资源（`index-CgZrroB-.js` / `index-C-_X5RXu.css`），本地新资源为 `index-Sy4ztXFU.js` / `index-1VsmMkCY.css`；该差异是尚未部署的预期状态，不是产品 finding。

正式参赛提交前必须：

1. 部署当前已审核 `dist/`；
2. 公网抓取 JS/CSS，与 `pba-frontend-final-recheck/gates/local-dist-assets.json` 做 **8/8 哈希比对**；
3. 公网五路由 smoke、Console/Page error 0、外部请求 0；
4. 参赛文案继续明确 **“前端公网演示 + 后端本地能力”**，不得声称全栈公网部署；
5. 真实 GPU、Windows、PowerShell 5.1、公网 HF/BL-01、BL-02、Firefox 真实 WebGL 保持 PENDING。

非阻断说明：`git diff --check` 仍只报告 `docs/13` PBA 章节 3 行 Markdown 双空格尾随空白，不影响代码、构建或本轮 PASS。

最终证据：`docs/07_v2_evidence/public-backend-audit/pba-frontend-final-recheck/`，包括 `summary.json`、`gates/`、`probes/`、`security/`。
