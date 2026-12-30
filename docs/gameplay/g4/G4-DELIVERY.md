# 弹射防线 2.0 — G4 交付报告（数值平衡与完整游戏循环）

日期：2026-12-30
分支：feature/v2-g4（从 feature/v2-g3 的 f38114a 切出；G3 验收基线 tag `v2-g3-verified`）
参考任务书：ChatGPT G4 任务书（T1～T8）

## 一、交付概览

G4 完成：六关正式配置与奖励体系、自动战斗模拟与数值平衡（900 组模拟）、六关完整游戏循环、广告接口接入（胜利额外金币 50%、失败复活一次）、第一关新手引导、自动化测试与 Cocos 3.8.8 真实预览验收。

冻结模块未修改：G2 战斗核心架构（`V2WaveManager`、`BattleSimulation`、`TowerRoster`、`TowerMergeSystem` 的战斗规则）、v1 游戏逻辑与存档、G3 已验收 UI 组件均保留；`V2BattleController` 仅按 G4 允许范围新增广告/复活方法（原结算与波次逻辑不变）；`V2BattlefieldAdapter` 仅新增 `reviveWithLives` 与 `stats` 透传及 G4 平衡覆盖注入。

## 二、Git 提交清单（本阶段）

| 提交 | 内容 |
|---|---|
| （见 git log） | G4 奖励与存档字段、广告服务与控制器复活/金币、平衡模拟框架与六关数值、引导与结算面板广告 UI、测试与文档 |

（提交时按任务分批：奖励/存档、广告、平衡/模拟、引导、测试、文档）

## 三、文件清单

### 新增

- `assets/scripts/v2/ads/V2AdService.ts` — 广告服务（统一结果 `V2RewardedAdResult`、状态归一化、busy 锁、微信适配器包装、额外金币/复活生命计算）
- `assets/scripts/v2/ui/battle/V2BattleTutorial.ts` — 第一关新手引导（5 步 + 跳过 + `tutorialDone` 持久化）
- `tests/simulation/v2/V2SimulationScenario.ts`、`V2SimulationRunner.ts`、`V2SimulationMetrics.ts`、`runV2BalanceSimulation.ts` — 900 组自动模拟框架（真实战斗领域层）
- `tests/v2/V2G4Rewards.test.ts`（8 项）、`V2G4AdsAndTutorial.test.ts`（9 项）、`V2G4Simulation.test.ts`（5 项）
- `docs/gameplay/g4/G4-DELIVERY.md`、`G4-BALANCE-REPORT.md`、`G4-LEVEL-DESIGN.md`、`G4-REWARD-RULES.md`、`G4-AD-INTEGRATION.md`、`G4-TUTORIAL-DESIGN.md`、`screenshots/*.png`、`simulation-results/v2-balance-simulation.json`

### 修改

- `assets/scripts/v2/config/V2EconomyConfig.ts` — `V2_LEVEL_REWARDS`（六关正式奖励表：首通 100/130/160/190/230/280、重复 40/50/60/70/85/100、三星 30/40/50/60/75/90、Boss 首杀 20/25/30/35/40/50）、`getV2LevelReward`、`V2_AD_GOLD_DOUBLE_RATIO=0.5`
- `assets/scripts/v2/config/V2LevelConfig.ts` — `V2_FIRST_CLEAR_REWARD_COINS` 改为由 `V2_LEVEL_REWARDS` 派生（G4 正式值）
- `assets/scripts/v2/config/V2SaveSchema.ts` — `V2SaveData` 新增可选 `bossFirstKillClaimed` / `threeStarBonusClaimed`；`createDefaultV2Save` 初始化 `[]`；`sanitizeV2Save` 兼容旧存档补齐
- `assets/scripts/v2/adapters/V2SaveAdapter.ts` — 新增 `isBossFirstKillClaimed/markBossFirstKillClaimed/isThreeStarBonusClaimed/markThreeStarBonusClaimed`
- `assets/scripts/v2/progression/V2Progression.ts` — 新增 `claimBossFirstKillReward`、`claimThreeStarBonus`、`isBossFirstKillClaimed`、`isThreeStarBonusClaimed`、`getHistoricalStars`
- `assets/scripts/v2/battle/V2BattleSettlement.ts` — G4 奖励结算（重复/首通/首次三星/Boss 首杀、`g4Rewards` 明细、失败不奖励、存档失败回滚含新字段、兼容 G2 `clearRewardCoins` 旧模式）
- `assets/scripts/v2/battle/V2BattleTypes.ts` — `V2BattleResult.g4Rewards`、`adGoldBonusCoins`、`V2BattleSnapshot.durationSec`
- `assets/scripts/v2/battle/V2BattleConfig.ts` — `V2_TOWER_BALANCE_OVERRIDES` 正式平衡覆盖、`LEVEL_SCALES` G4 平衡值、第 5/6 关波次微调、出生项 `hpScale` 支持
- `assets/scripts/v2/battle/V2BattlefieldAdapter.ts` — `buildTowerDamageOverrides` 使用正式平衡覆盖表（乘成长倍率）；`reviveWithLives`（G4 复活）；`stats` 统计钩子透传
- `assets/scripts/v2/battle/V2BattleController.ts` — G4 `enableReviveFlow`/`adService`/`stats` 选项；`requestRevive`、`abandonAfterDefeat`、`getReviveState`、`claimVictoryGoldDouble`、`getVictoryGoldDoubleState`；失败在 `enableReviveFlow` 下先停 DEFEAT 等待复活决策；快照 `durationSec`；结算 G4 奖励表
- `assets/scripts/v2/ui/battle/ResultPanel.ts` — 加高至 420：胜利「看广告 额外金币 +50%」按钮、失败「看广告 复活并继续」+「放弃复活」按钮、广告提示/已领取提示、奖励含广告额外金币
- `assets/scripts/v2/views/V2BattleView.ts` — 控制器启用 `enableReviveFlow`；结算面板接入广告/复活状态与待定失败展示；`onWatchGoldAd` / `onWatchReviveAd` / `onGiveUpRevive`；挂载 `V2BattleTutorial`
- `package.json` — 新增 `sim:v2-balance` 脚本（已确保无 BOM）
- `tests/v2/V2Progression.test.ts`、`V2Economy.test.ts`、`V2BattleSettlement.test.ts`、`V2BattleController.test.ts`、`V2BattlefieldAdapter.test.ts` — 同步 G4 正式奖励值与平衡覆盖后的断言（业务变更，非降低覆盖）

## 四、验证结果

### 1. 类型检查与自动化测试

- `npm run typecheck`：通过。
- `npm test`：**677 tests / 120 suites / 0 fail**（G3 655 + G4 新增 22）。其中 `V2G4Simulation.test.ts` 含完整 900 组模拟（约 17 秒）。
- G4 测试覆盖：
  - 奖励：六关奖励表与导出同步、首通一次、重复奖励、三星首次、Boss 首杀一次、失败不发奖励、幂等领取、旧 v2 存档兼容与 v1 隔离、六关 8 波配置；V2SaveAdapter/Progression 持久化一致；
  - 广告：结果归一化全分支、busy 并发、额外金币 50% 计算、复活生命 clamp、失败复活（取消不复活/成功恢复 2 生命从当前波次继续/每局一次/复活后再败直接结算/放弃复活）、胜利额外金币（取消/失败/异常不发、最多一次、并发只发一次）；
  - 引导：5 步顺序推进、完成写 `tutorialDone`、重启恢复、跳过、第二关不显示、二次进入不强制；
  - 模拟：900 场景生成可复现、固定种子结果一致、真实领域层统计指标、不污染存档、900 组可完成且满足难度曲线/三策略均可达 40%+。
- 原有 655 项测试全部通过（仅同步 G4 业务变更后的期望值）。

### 2. Cocos Creator 3.8.8 真实预览（G4 验收清单）

真实编辑器预览 + Edge + Playwright，控制台 0 错误：

| # | 验收项 | 结果 |
|---|---|---|
| P1/P2/P3 | 主界面→关卡选择；六关展示；解锁 | 通过：Main→V2Main→V2LevelSelect；level-01「☆☆☆ 可挑战」、未解锁关卡显示锁定；首次仅第 1 关可进 |
| P4 | 第一关教学 | 通过：首次进入 level-01 引导条出现（recruit），招募后→deploy，部署后→start-wave，开始第 1 波后→keep-recruit，清场后→merge；点击「跳过引导」隐藏并 `tutorialDone=true`；再次进入 level-01 引导不显示（`active:false, nodeActive:false`） |
| P5 | 第一关通关 | 通过：8 波通关（80 杀 2 漏 3/5 血，2 星），结算面板「胜利 · ★★☆ · 获得金币 +160（含首通奖励）」，`g4Rewards {重复40, 首通100, 三星0, Boss首杀20}`；存档 totalCoins 160、unlockedLevel 2、levelStars {level-01:2}、firstClearClaimed [level-01]、bossFirstKillClaimed [level-01]、tutorialDone true |
| P6 | 第二关解锁 | 通过：返回关卡选择 level-02「☆☆☆ 可挑战」可进入 |
| P7 | 重复通关 | 通过：再次通关 level-01（3 星）`rewardCoins 70`、`firstClearRewardGranted false`、`g4Rewards {重复40, 首通0, 三星30, Boss首杀0}`，金币 240→310；首通不重复、三星首次补发 |
| P8 | 六关挑战 | 通过：六关配置均 8 波 + Boss（G4 配置校验 + 自动化测试）；真实预览进入 level-01/level-02 战斗并结算 |
| P9 | 失败复活 | 通过：level-02 只部署 1 座 rapid → 失败面板（`reviveBtnActive:true`, `giveUpBtnActive:true`, `backBtnActive:false`），点击「看广告 复活并继续」→ `RUNNING`、lives 0→2/5、wave 1、`reviveUsed:true`；复活后再次失败直接 SETTLEMENT（不再提供复活按钮） |
| P10 | 胜利广告 | 通过：结算「看广告可额外获得 80 金币（基础奖励 50%）」→ 点击后「获得金币 +240（含首通奖励）（含广告额外 +80）」、金币 +80、提示「已领取广告额外金币 +80」、按钮消失 |
| P11 | 广告失败 | 通过：自动化测试覆盖取消/失败/异常/超时（不发奖励、不破坏结算）；面板在广告失败后提示「广告未完成（cancelled），未复活/未发放」 |
| P12 | 存档恢复 | 通过：返回关卡选择显示 level-01「★★☆ 已通关」；重启/重进后金币、星级、解锁状态一致（自动化测试 + 真实预览刷新） |
| P13 | 暂停重开 | 通过：G3 暂停/二次确认重开逻辑保留；G4 未破坏，重启后状态重置（PREPARING/能量 120/towerVisuals 0） |
| P14 | 画面检查 | 通过：V2Battle 非背景 UI 越界 0 |
| P15 | 生命周期 | 通过：连续加载 V2Battle 无残留节点（G3 验证保留；G4 新增的引导/结算广告按钮随视图销毁） |
| P16 | 控制台 | 通过：全程 0 error |

截图：`docs/gameplay/g4/screenshots/`（g4-tutorial-step1 / step3 / victory-with-ad / ad-gold-claimed / levelselect-after-clear / replay-result / defeat-revive-prompt / revived / defeat-after-revive）。

## 五、已知问题与 G5 遗留

1. 真实微信广告需真机 + 有效广告位：Cocos 预览使用 Stub/Mock 适配器验证；微信环境由 `createWeChatAdAdapter` 包装 `WeChatAdapter.showRewardedVideo`，G5 真机验证。
2. 第 6 关总体通关率 66.7%（目标 40~65%，略高 1.7 个百分点）；三策略均 ≥56%，可接受，G5 可依手感微调。
3. 模拟策略只覆盖 rapid/heavy/mixed 三种确定性策略，未覆盖极端操作；自动模拟不包含广告与复活。
4. 音频仍无素材（AudioManager no-op），G5 补素材并真机验证。
5. 微信小游戏构建、性能、安全区、真机存档（wx storage）留 G5。
6. 第一关引导当前为提示条（不强制拦截操作），满足“轻量交互式、可跳过、不遮挡核心战斗信息”的要求。

## 六、G4 完成标准对照

- [x] 六关全部完成配置和真实战斗接入（8 波 + Boss）
- [x] 六关奖励与存档规则正确（首通/重复/三星/Boss 首杀幂等、失败不奖励、广告独立）
- [x] 自动模拟 900 组，结果可复现（固定种子结果一致）
- [x] 六关难度曲线达到预定目标或有数据支持的调整结论（G4-BALANCE-REPORT）
- [x] 广告接口完整，Mock 测试通过
- [x] 第一关新手引导完整（5 步 + 跳过 + 存档）
- [x] 所有自动化测试通过（677/677）
- [x] Cocos 真实预览验收通过（P1～P16）
- [x] v1 兼容性没有回归（v1 哨兵不变、v1 存档不受影响）
- [x] 文档、截图、模拟结果完整；待评审通过后打 `v2-g4-verified`
