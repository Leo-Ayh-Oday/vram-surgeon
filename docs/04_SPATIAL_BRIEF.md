# VRAM Surgeon v2 棒 B — Spatial Brief

日期：2026-11-26
授权：`docs/08_EXECUTION_PROMPTS.md §10`；上游空间增补：`docs/02_FRONTEND_CONTRACT.md` v1.2.0 附录。
状态：施工前简报；本文件不是验收结论。

## 1. 空间策略

- **Verdict**：3D-REQUIRED。五类显存的空间高度、碎片散布、容量红线与拆解关系无法由单一二维条形可靠表达；精确数值与公式仍由 DOM 承担。
- **Purpose / Importance**：data-visualization / core-functional，但仅限沙盘主舞台；非装饰性首页或急救页 3D。
- **Adapter**：threejs。Vanilla Three.js 引擎类负责 Scene Graph、相机、材质、render loop 与 GPU 生命周期；React 只拥有懒加载、工具栏、DOM 标签和降级。
- **Scene Recipe**：spatial-dashboard + exploded-view。
- **Camera**：透视相机，front 为近正视层次图，iso 为等距空间关系；轨道角度与距离受限，避免翻到背面丢失标签。
- **Lighting**：HemisphereLight + DirectionalLight + 低强度补光；低对比地面网格，不使用 Bloom 或后处理。
- **Material**：透明 Canvas、低透明度玻璃腔体、EdgesGeometry 轮廓；语义色从 CSS tokens 解析，Light/Dark 都保持文字与层级对比。

## 2. 数据边界

`chamberMath` 只把冻结 `VramBreakdown` 与 `TrainingConfig` 适配为视觉布局，不重新计算显存。

- `capacityHeight = 4.0`。
- `gib <= 1.5 * capacity` 时，几何高度按真实核心 GiB 线性映射。
- 超出区高度：`1.5 * 4.0 + min(3.2, log1p(overflowRatio) * 1.15)`，并明确显示“溢出区比例压缩”。
- DOM 标签始终显示核心真实 GiB；32K 不写死示例 GB 或倍率。
- 五层顺序：`sysfrag / weights / gradopt / activations / logits`，与 `CategoryKey` 显式映射。
- `sysfrag` 固定 24 个实例；`expandableSegments` 在聚拢与散布间切换。
- `weights` 高度取 `breakdown.weights.gib`；`qlora_4bit` 只增加程序化网格纹理语言，不把高度乘 1/4。
- paged CPU 托盘只从 `gradAndOpt.formulaNote` 的实际 `paged fraction > 0` 派生。
- activations 片层数量/间距由 `activations.gib`、`seqLen`、`flashAttention2` 派生；logits 尖峰由真实 `logitsPeak.gib` 驱动，`isFused` 时削平。

## 3. 交互与可访问性

- 默认 2D MemoryBar，保持 1280×800 首屏驾驶舱、现有 testid/ARIA/黄金值与 eager JS 预算。
- 工具栏提供“3D 解剖 / 2D 标尺”、拆解视图、重置视角；3D 通过 `React.lazy + Suspense` 加载，fallback 始终是 MemoryBar。
- `?viewpoint=front|iso|mobile` 真实设置相机和视口；hash scenario 路由保持不变。
- Canvas 下始终提供五个可 Tab/Enter 的层级按钮，与 3D picking 共用 `onSelectLayer`，打开现有公式抽屉。
- picking 节流；点击聚焦层，Esc 或空白取消；拆解 gap 固定 0.35。
- 滑块使用 immediate 几何更新；Auto-Heal 使用既有 `{380,30,mass:0.9}` 弹簧或确定性指数阻尼，不新增第三套弹簧。
- reduced-motion 默认 2D；手动进入 3D 时使用静态相机、关闭平滑与指标采样微动。

## 4. 渲染与性能

- `setPixelRatio(min(dpr, isMobile ? 1.5 : 2))`。
- demand loop：仅在几何动画、OrbitControls 阻尼、hover、resize 时渲染；静止后停止 RAF。
- IntersectionObserver 离屏暂停，恢复可见时按需重启。
- 动画循环内不创建 `Vector3 / Raycaster / Matrix4 / Color`；拾取向量、矩阵和颜色预分配。
- 项目预算：交互 `fpsMedian >= 55`、`drawCallsPeak <= 60`、`trianglesPeak <= 30000`、`consoleErrors = 0`、静止 `idleRafStarts = 0`。
- `window.__collectMetrics()` 至少采集 60 帧或 3 秒真实渲染数据；只读 `renderer.info.render` 与真实帧间隔，不自报性能。

## 5. 降级与资源释放

- WebGL 初始化失败、`webglcontextlost`、手动 2D、reduced-motion 均保留 MemoryBar 与完整公式功能，不白屏。
- 路由离开/卸载：停止 RAF、断开 observers、移除 listeners、dispose controls、遍历释放 geometry/material/texture、dispose renderer 并删除 Canvas。
- 删除 `window.__collectMetrics` hook；连续沙盘/首页切换不得累积 context 或 console error。

## 6. 证据方案

- `tests/unit/chamberMath.test.ts`：8g、8g-healed、32k、32k-healed、frag、线性/压缩边界、零值与极端溢出。
- Playwright：懒加载 fallback、3D/2D 切换、键盘层级与公式、viewpoint、WebGL 禁用/contextlost、双主题、reduced-motion、连续路由切换与 hook 清理。
- 运行本地 `collect-webgl-metrics.mjs` 与 `capture-viewpoints.mjs`；输出 Light/Dark、front/iso/mobile 截图和原始 metrics 到 `docs/07_v2_evidence/`。
- 运行 `cli.mjs validate evidence`，并按 `web3d-evidence.schema.json` 逐字段人工核对；validator 只作结构检查。
- 构建后检查真实网络/chunk：主入口与实际首屏 eager JS gzip 总计 <=300KB，`three-vendor` 独立且仅由 3D 懒加载引用。
- 保持 R04 `--repeat-each=3`；未触碰 MemoryBar 速度交接则不重复变异，若触碰则必须重做 x/scaleX 变异与恢复 SHA。

## 7. 停止边界

本棒只实现沙盘 `VramChamber3D`。不进入首页 showcase、急救碎片图或棒 C；最终状态只写 **FIXED-PENDING-REVIEW**，等待独立验收。
