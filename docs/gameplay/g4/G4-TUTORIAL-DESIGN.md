# G4 第一关新手引导设计（G4-TUTORIAL-DESIGN）

日期：2026-12-30
实现文件：`assets/scripts/v2/ui/battle/V2BattleTutorial.ts`（由 `V2BattleView` 挂载于战斗根节点）

## 1. 触发条件

- 仅 `level-01` 且存档 `tutorialDone !== true` 时显示；其他关卡不显示。
- 第二次进入第一关（`tutorialDone === true`）不重复强制教学。
- 跳过引导立即隐藏并写入 `tutorialDone = true` 持久化。

## 2. 五个步骤（按快照状态推进，不拦截操作）

| 步骤 | 提示文案 | 推进条件（只读快照） |
|---|---|---|
| 1 recruit | 引导 1/5：点击右侧招募卡片，招募一座炮塔 | `pendingDeploymentUid !== null` 或 `deployedCount >= 1` |
| 2 deploy | 引导 2/5：点击战场上的空槽位，把炮塔部署上去 | `deployedCount >= 1` |
| 3 start-wave | 引导 3/5：点击「开始第一波」，炮塔会自动攻击射程内的敌人 | `state === 'RUNNING' | 'WAVE_CLEAR'` 或 `waveIndex >= 1` |
| 4 keep-recruit | 引导 4/5：波次间隙可以继续招募，部署更多炮塔 | `state === 'WAVE_CLEAR'` 或 `deployedCount >= 2` 或已合成 |
| 5 merge | 引导 5/5：选中两座同类型、同等级的炮塔，再点「确认合成」升级 | 任一槽位等级 ≥ 2（完成合成） |
| done | （隐藏并完成） | 进入 done 后写入 `tutorialDone` |

## 3. UI 与交互

- 样式：底部提示条（`V2TutorialBar`，位于战场根节点坐标 (-122, -258)，560×58），复用 `textures/ui/tutorial/speech_bubble` 底图 + 文案标签 + 右侧「跳过引导」按钮（`V2TutorialSkip`）。
- 位置在 HUD 下方与战场下方，不遮挡顶部 HUD、右侧招募面板、槽位与敌人路径等核心战斗信息；不阻断任何战斗/招募/合成操作。
- 使用现有 `V2Button` 与 `createLabel`；按钮点击播放 `click` 音效。

## 4. 状态持久化

- `V2SaveData.tutorialDone`（已有字段，G0 结构）；完成或跳过后设为 `true` 并 `save.save()`。
- 存档失败不影响战斗流程（try/catch 忽略）。

## 5. 验收

- 首次进入 level-01 真实预览：引导条第 1 步显示；招募后进入第 2 步（deploy）；部署后第 3 步（start-wave）；开始第 1 波后第 4 步（keep-recruit）；第 1 波清场后进入第 5 步（merge）；点击「跳过引导」后隐藏且 `tutorialDone=true`；再次进入 level-01 引导不显示。
- 自动化测试覆盖 5 步顺序推进、完成后写入存档、重启恢复、跳过、其他关卡不显示。
