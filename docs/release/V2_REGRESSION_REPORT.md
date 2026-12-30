# 《弹射防线》2.0 完整回归报告（V2_REGRESSION_REPORT）

日期：2026-12-30
阶段：G5 T6
执行环境：Cocos Creator 3.8.8 真实预览（Chromium/Edge，1100×760）+ Node v24.16.0

## 1. 自动化测试

| 命令 | 预期 | 实际 | 结果 |
|---|---|---|---|
| `npm run typecheck` | 无类型错误 | 退出码 0，无输出错误 | 通过 |
| `npm test` | 原有 677 项 + 新增测试全部通过 | `tests 696 / suites 123 / pass 696 / fail 0`（G4 基线 677 + G5 新增 19：`V2G5SaveAndLifecycle` 9 项、`V2G5AdProduction` 10 项，含 ChatGPT 评审要求补充的 3 条广告契约断言中的 2 项新增用例） | 通过 |
| `npm run sim:v2-balance` | 900 组（6 关×50 种子×3 策略）完成 | `Total runs: 900 in 15.4s`；六关胜率 96.0 / 85.3 / 84.0 / 72.7 / 73.3 / 66.7%，与 G4 基线一致 | 通过 |

> 未删除测试、未降低断言、未跳过测试。

## 2. 真实预览完整回归（`temp/cocos_g5_regression.py`，19/19 通过）

| # | 项 | 步骤 | 预期 | 实际 | 结果 |
|---|---|---|---|---|---|
| 1 | v1 主界面视图 | Main 点击「关卡选择」「炮塔升级」 | v1 视图可用 | `levels=True upgrades=True` | 通过 |
| 2 | v1 开始游戏 | 点击 v1「开始游戏」 | 进入 v1 战斗逻辑 | `GameManager` 存在、`battleSim=True`、战斗 UI 出现 | 通过 |
| 3 | v1 存档隔离 | 对比流程前后 `tance_save_v1` | 不变 | 全程一致 | 通过 |
| 4 | 入口导航 | Main → V2Main → V2LevelSelect | 全部跳转正确 | 通过 | 通过 |
| 5 | 新手引导首次显示 | 全新存档进入 level-01 | 显示 recruit 步引导 | `{active:true, step:'recruit'}` | 通过 |
| 6 | 跳过引导持久化 | 点击「跳过」 | 隐藏并写 `tutorialDone=true` | `{active:false} done=True` | 通过 |
| 7 | level-01 完整通关 | 真实控制器打完 8 波（含 Boss） | 结算成功 | `victory=true stars=3 rewardCoins=190` | 通过 |
| 8 | level-01 首通奖励 | 检查 g4Rewards | 首通 100 + 重复 40 + 三星 30 + Boss 首杀 20 | `{repeatClearCoins:40, firstClearCoins:100, threeStarBonusCoins:30, firstBossKillCoins:20}` | 通过 |
| 9 | 胜利广告按钮存在 | 结算面板 | 「看广告 额外金币 +50%」按钮显示 | 显示 | 通过 |
| 10 | 非微信广告不发奖励 | 点击广告按钮 | 金币不变 | 190→190 | 通过 |
| 11 | level-02 状态更新 | 返回关卡选择 | 第二关可挑战 | `☆☆☆ 可挑战` | 通过 |
| 12 | level-02 完整结算 | 8 波战斗 | 结算 | 胜利 3 星 245 | 通过 |
| 13 | level-03 完整结算 | 8 波战斗 | 结算 | 胜利 3 星 300 | 通过 |
| 14 | level-04 完整结算 | 8 波战斗 | 结算 | 胜利 3 星 355 | 通过 |
| 15 | level-05 完整结算 | 8 波战斗 | 结算 | 胜利 3 星 430 | 通过 |
| 16 | level-06 完整结算 | 8 波战斗 | 结算 | 胜利 3 星 520 | 通过 |
| 17 | 退出重进 | 重载 Main → V2Main → V2LevelSelect | 存档一致 | `save_before === save_after`（626 字节） | 通过 |
| 18 | v1 存档全程不变 | 对比首尾 | 不变 | 一致 | 通过 |
| 19 | 控制台零错误 | 收集 pageerror/console error | 0 | 0（排除预览热更新 WebSocket 关闭提示） | 通过 |

截图：`docs/release/evidence/g5-reg-level01-result.png`

## 3. 其他专项（已执行脚本）

| 脚本 | 覆盖 | 结果 |
|---|---|---|
| `temp/cocos_g5_probe.py` | Main→V2Main→V2LevelSelect、六关进入、3 种视口越界、生产广告适配器、退出残留、控制台 | 15/15 通过 |
| `temp/cocos_g5_perf.py` | level-01 完整 8 波、3 次切关循环、节点/内存/残留 | 完成，数据见 V2_PERFORMANCE_REPORT.md |
| `temp/cocos_g5_layout.py` | V2Battle 暂停/战斗 UI 5 种视口越界 | 5/5 视口 oob=0 |

## 4. 未验证项（不得计为通过）

| 项 | 原因 |
|---|---|
| 六关失败流程（真机/预览全自动） | 单关卡失败路径由 Node 自动化（`V2G4AdsAndTutorial`）覆盖；真实预览中 level-02/03 用 heavy 策略均通关，未逐关复现失败 |
| 失败复活（真实预览） | G4 已通过真实预览验证（Stub 成功）；G5 生产默认适配器在非微信环境返回 not_available，故真实预览中不触发复活，仅 Node 模拟 wx 验证成功/失败路径 |
| 微信开发者工具导入与真机运行 | 工具 CLI 服务端口未开启 / 无真机 |
| 真机广告播放与 v1 真机回归 | 无真机、无正式广告位 ID |

## 5. 结论

自动化（typecheck、694 项测试、900 组平衡模拟）与 Cocos 真实预览回归（19/19）全部通过；六关可完整通关并正确结算解锁，v1 功能与存档未受影响。真机相关项未验证。
