# G4 奖励规则（G4-REWARD-RULES）

日期：2026-12-30
实现文件：`assets/scripts/v2/config/V2EconomyConfig.ts`（`V2_LEVEL_REWARDS`）、`assets/scripts/v2/config/V2LevelConfig.ts`（首通导出同步）、`assets/scripts/v2/progression/V2Progression.ts`、`assets/scripts/v2/battle/V2BattleSettlement.ts`、`assets/scripts/v2/config/V2SaveSchema.ts`（新增可选标记字段）、`assets/scripts/v2/adapters/V2SaveAdapter.ts`

## 1. 六关奖励表（金币）

| 类型 | 第 1 关 | 第 2 关 | 第 3 关 | 第 4 关 | 第 5 关 | 第 6 关 |
|---|---:|---:|---:|---:|---:|---:|
| 首通奖励（每关一次） | 100 | 130 | 160 | 190 | 230 | 280 |
| 重复通关（每次胜利） | 40 | 50 | 60 | 70 | 85 | 100 |
| 三星奖励（首次三星一次） | 30 | 40 | 50 | 60 | 75 | 90 |
| Boss 首杀（每关一次） | 20 | 25 | 30 | 35 | 40 | 50 |

首通合计 1090；六关全部满额（首通+重复一次+三星+Boss 首杀）总计约 1090 + 405 + 345 + 200 = 2040 金币。

## 2. 规则

| 规则 | 实现 |
|---|---|
| 首通奖励只能领取一次 | `V2Progression.claimFirstClearReward(levelId)`；标记集 `firstClearClaimed`；重复调用返回 false |
| 重复通关奖励每次成功结算发放 | `settleBattleResult` 胜利时 `completeLevel(levelId, stars, levelRepeatCoins)` |
| 三星奖励仅首次获得三星时发放 | `claimThreeStarBonus(levelId, 3)`：要求历史最高星级 === 3 且 `threeStarBonusClaimed` 未包含 |
| Boss 首杀奖励每关仅一次 | `claimBossFirstKillReward(levelId, bossDefeated)`：要求本次 `bossDefeated=true` 且 `bossFirstKillClaimed` 未包含 |
| 失败不发放通关奖励 | 失败分支只 `recordLoss()`，不调用任何奖励/星级/解锁接口 |
| 广告额外奖励独立于上述奖励 | `V2BattleController.claimVictoryGoldDouble` 额外 +50% 基础奖励，写入 `result.adGoldBonusCoins`，不改 `g4Rewards` 明细，不改领取标记 |
| 奖励领取幂等 | 所有领取接口基于存档标记集，重复调用返回 false；结算 `settleOnce` 只执行一次；广告 `goldDoubleClaimedThisRun` + `V2AdService.busy` 双保护 |
| 存档写入失败回滚 | `settleBattleResult` 捕获 save 失败并回滚内存（含新增标记字段），返回 `saved:false/saveError` |

## 3. 结算顺序（胜利）

1. 记录 Boss 击杀统计（`statistics.totalBossKills`，若 `bossDefeated`）
2. `completeLevel(levelId, stars, repeatClearCoins)`：记录历史最高星级、解锁下一关、加重复通关金币、`totalWins+1`、持久化
3. 首通未领取 → `claimFirstClearReward(levelId)`（+首通金币、标记、持久化）
4. 本次星级 === 3 且历史最高（结算前）< 3 → `claimThreeStarBonus(levelId, 3)`（+三星金币、标记、持久化）
5. 本次 `bossDefeated` → `claimBossFirstKillReward(levelId, true)`（+Boss 首杀金币、标记、持久化）
6. `result.rewardCoins = 重复通关 + 首通 + 三星 + Boss 首杀`；`result.g4Rewards` 记录明细
7. 广告额外金币（可选，玩家触发）：`+floor(rewardCoins × 0.5)`，写入 `adGoldBonusCoins` 与 `rewardCoins`

## 4. 存档兼容

- `V2SaveData` 新增 `bossFirstKillClaimed?: string[]` 与 `threeStarBonusClaimed?: string[]`（可选字段，旧存档读取时 `sanitizeV2Save` 自动补齐 `[]`，不破坏旧数据）。
- `V2_SAVE_VERSION` 保持 1；v1 存档 `tance_save_v1` 不触碰。
- `V2_FIRST_CLEAR_REWARD_COINS` 由 `V2_LEVEL_REWARDS.firstClearCoins` 派生（100/130/160/190/230/280），保留旧导出名兼容 G1/G2 代码。

## 5. 失败与广告

- 失败：`totalLosses+1`，无任何金币/星级/解锁变化。
- 胜利广告（gold_double）：基础金币奖励（本次 `rewardCoins`，含首通/三星/Boss 首杀）的 50%，向下取整；每次胜利最多一次；广告失败/取消/超时不发。
- 失败复活（revive）：每局最多一次，恢复 2 生命（不超过最大生命），从当前波次继续，不重置波次/敌人/炮塔；广告失败/取消/超时不复活；复活后再次失败直接进入失败结算（不再提供复活）。
