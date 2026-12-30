# 《弹射防线》2.0 性能与稳定性报告（V2_PERFORMANCE_REPORT）

日期：2026-12-30
阶段：G5 T5
测试脚本：`temp/cocos_g5_perf.py`（Cocos Creator 3.8.8 真实预览，Chromium/Edge，Windows 11，视口 1100×760）
原始数据：`docs/release/evidence/g5-perf.json`

> 说明：本报告为桌面 Cocos 预览环境的数据（场景节点数、JS 堆内存、生命周期残留），**真机 FPS/内存需在微信真机上复测**，标记为未验证。

## 1. 测试内容

- 从 V2Main → V2LevelSelect → V2Battle(level-01) 进入战斗；
- 以 0.05s 步长推进完整 8 波（含 Boss 波），每波间隙自动招募/部署/合成并开始下一波；
- 记录每波结束时场景节点总数、活跃节点、JS 堆内存（`performance.memory.usedJSHeapSize`）；
- 结算后连续 3 次切换关卡（V2LevelSelect → V2Battle → V2Main）；
- 检查场景切换后 Canvas 残留与 V2BattleRoot 数量。

## 2. 战斗过程数据（level-01 完整 8 波）

| 波次 | 状态 | 击杀 | 节点总数 | JS 堆 used (MB) |
|---|---|---|---|---|
| 战前 | PREPARING | 0 | 222 | 68.7 |
| 1 | WAVE_CLEAR | 6 | 244 | 114.3 |
| 2 | WAVE_CLEAR | 14 | 248 | 76.6 |
| 3 | WAVE_CLEAR | 24 | 249 | 116.9 |
| 4 | WAVE_CLEAR | 36 | 247 | 90.5 |
| 5 | WAVE_CLEAR | 48 | 251 | 68.6 |
| 6 | WAVE_CLEAR | 57 | 251 | 83.6 |
| 7 | WAVE_CLEAR | 69 | 251 | 61.9 |
| 8 | SETTLEMENT（胜利 3 星） | 82 | 255 | 124.1 |

观察：
- 节点数从战前 222 增至结算 255（+33，包含炮塔/敌人池/特效/结算面板节点），随波次单调小幅增长后稳定在 251 左右，无持续失控增长；
- 内存随 GC 在 62–124MB 之间波动，无单调持续增长趋势（浏览器 GC 回收明显）；
- 战斗推进采用引擎真实控制器与视图 update，8 波全部完成，控制台 0 error。

## 3. 切换关卡与生命周期

| 操作 | 节点总数 | V2BattleRoot 数 | Canvas 子节点 | JS 堆 used (MB) |
|---|---|---|---|---|
| 循环 0（V2Battle level-01） | 222 | 1 | 2 | 114.6 |
| 循环 1（V2Battle level-02） | 222 | 1 | 2 | 80.6 |
| 循环 2（V2Battle level-03） | 222 | 1 | 2 | 64.6 |
| 最终（V2Main） | 31 | 0 | 2（Camera + V2MainRoot） | 80.4 |

- 每次切换关卡节点总数回到 222（同一基线），无累加；
- 回到 V2Main 后 `V2BattleRoot` 为 0，仅保留 `Camera` 与 `V2MainRoot`，无战斗残留节点；
- 控制台 error=0。

## 4. 自动化稳定性测试（Node）

`tests/v2/V2G5SaveAndLifecycle.test.ts`：
- 连续 3 次创建/销毁 `V2BattleView`：每次创建后 `V2BattleRoot=1`，销毁（含重复调用 destroy）后 `V2BattleRoot=0`，控制器状态保持 PREPARING，运行时单例不变；
- 连续 3 次创建/推进/销毁 `V2BattleController`：状态互不串扰、结果保持 null；
- 场景导航连续 `enterV2Main → enterLevelSelect → startBattle('level-02')`：复用同一运行时实例，无重复实例化。

## 5. 未验证项

| 项 | 说明 |
|---|---|
| 真机 FPS 波动 | 未在微信真机采集 FPS；预览环境未见卡顿 |
| 真机内存曲线 | 仅桌面 Chromium JS 堆数据；真机需微信开发者工具性能面板/真机 vConsole 采集 |
| 长时间（>10 分钟）运行 | 未做长时挂机压测 |
| 大量敌人同屏极端压力 | 正常 8 波（含 Boss）已覆盖；未做异常倍数敌人压测 |

## 6. 结论

Cocos 真实预览 8 波完整战斗 + 3 次切关循环中：节点数稳定、无场景残留、无控制台错误、内存无持续增长。**真机 FPS/内存及长时间运行：未验证。**
