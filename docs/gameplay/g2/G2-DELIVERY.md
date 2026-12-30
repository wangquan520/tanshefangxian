# 弹射防线 2.0 — G2 交付报告（正式战斗系统整合）

日期：2026-12-30
分支：feature/v2-g2（从 feature/v2-g0 的 G1 提交 ec295e6 切出；G1 验收基线 tag `v2-g1-verified`）
参考任务书：ChatGPT G2 任务书（T1～T9）

## 一、交付概览

G2 完成：V2LevelSelect「开始挑战」真正进入 `V2Battle.scene`；V2Battle 完整跑通 8 波敌人 + 第 8 波 Boss、炮塔招募/部署/合成、击杀/漏怪/生命、暂停/恢复、胜负判定与互斥、星级结算、首通/普通奖励存档、失败不奖励；六关均可进入战斗。

不改动范围（已验证）：`GameManager.ts`、v1 `MainUI` 原有逻辑、G0 存档协议、G1 `V2AppRuntime`/`V2Progression`/`V2UpgradeSystem` 经济规则、F 阶段 `V2Playtest*`、`BattleSimulation` 实现、v1 敌人路径数据、v1 存档 `tance_save_v1` 均未修改。`V2Playtest.scene` 仍可独立运行。

## 二、文件清单

### 新增（源码）

- `assets/scripts/v2/battle/V2BattleTypes.ts` — 状态枚举（PREPARING/RUNNING/WAVE_CLEAR/VICTORY/DEFEAT/SETTLEMENT）、波次/关卡/结果/统计/快照数据结构
- `assets/scripts/v2/battle/V2BattleConfig.ts` — 六关 8 波出生计划（G2 可运行占位；G4 平衡）、Boss 第 8 波、关卡缩放、默认波间隔/清空能量
- `assets/scripts/v2/battle/V2BattleResult.ts` — 星级计算（失败 0 星；胜利按剩余生命比例 1~3 星，阈值可被关卡覆盖）、结果构建、星级与摘要文案
- `assets/scripts/v2/battle/V2WaveManager.ts` — 8 波出生队列（按 delaySec 排序、同时刻保序）、清场确认、Boss 波标记、暂停/恢复/重置/销毁
- `assets/scripts/v2/battle/V2BattlefieldAdapter.ts` — 隔离层：创建/持有 `BattleSimulation`（`experimental manual scenario` + `towerCombat.enabled` + `mainCannonEnabled:false`）、复用 `DEFAULT_BATTLEFIELD.enemyPath` 与 `GameConfig.enemies`、按关卡/波次倍率与 Boss 覆盖调用 `spawnEnemyAt`、3 槽位坐标、炮塔攻击成长覆盖（+5%/级）、事件订阅（enemyKilled/enemyReachedEnd）、暂停/恢复/销毁
- `assets/scripts/v2/battle/V2BattleSettlement.ts` — 结算写入：胜利记录 Boss 击杀 + `completeLevel`（星级历史最高/解锁下一关/统计胜利/普通奖励）+ 首次通关 `claimFirstClearReward`；失败只 `recordLoss`；存档失败回滚并返回 `saved:false/saveError`
- `assets/scripts/v2/battle/V2BattleController.ts` — 战斗编排器：关卡加载、初始化、状态机、招募/部署/合成事务（复用 `TowerRoster`/`TowerMergeSystem`；费用来自 `V2_ECONOMY_CONFIG`）、暂停/恢复、胜负唯一结算、快照、销毁
- `assets/scripts/v2/bootstrap/V2BattleBootstrap.ts` — V2Battle 场景组件（@ccclass；onLoad 重载存储 → 创建 V2BattleView；update 转发；onDestroy 清理）
- `assets/scripts/v2/views/V2BattleView.ts` — 战斗视图：HUD（波次/生命/击杀/能量/金币/BOSS）、战场绘制与敌人/炮塔/子弹/特效、3 槽位按钮、招募/合成/开始波次/暂停/返回面板、暂停遮罩、结算面板（星级/击杀/耗时/Boss/奖励/存档失败提示）
- `assets/scenes/V2Battle.scene` + `.meta` — Scene → Canvas（UITransform/Canvas/Widget + V2BattleBootstrap）→ Camera
- `tests/v2/V2WaveManager.test.ts`、`V2BattlefieldAdapter.test.ts`、`V2BattleController.test.ts`、`V2BattleResult.test.ts`、`V2BattleSettlement.test.ts`
- `docs/gameplay/g2/G2-INTEGRATION-AUDIT.md`、`docs/gameplay/g2/G2-DELIVERY.md`、`docs/gameplay/g2/screenshots/*.png`

### 修改

- `assets/scripts/v2/navigation/V2SceneNavigator.ts` — 新增 `startBattle(levelId, onResult)`：校验关卡存在且已解锁 → `setRuntimeConfig({mode:'production', levelId, seed})` → `director.loadScene('V2Battle')`；G1 的 `startLevel` 占位语义保持不变（G1 测试未改断言）
- `assets/scripts/v2/views/V2LevelSelectView.ts` — 「开始挑战」改为调用 `navigator.startBattle` 真正进入战斗（失败时显示提示并刷新）
- `tests/v2/V2BattleSettlement.test.ts`（新增文件）；`tests/v2/V2SceneNavigator.test.ts` 追加 1 项 startBattle 测试

## 三、关键设计

- 状态机唯一入口：`V2BattleController` 维护 `PREPARING → RUNNING → WAVE_CLEAR → RUNNING → ... → VICTORY/DEFEAT → SETTLEMENT`；`settleOnce()` 保证胜负结算只执行一次，结束后所有公开操作 no-op，结果不会翻转。
- 复用方式：`V2BattlefieldAdapter` 通过 `BattleSimulation.startExperimentalManualScenario()` 跳过 v1 的 10 波 WaveManager / 技能三选一 / 旧主炮；v2 波次由 `V2WaveManager` 驱动并调用 `spawnEnemyAt`（位置 `(430, 250 - index*18)`，`pathIndex: 1`，与 F 阶段一致）；炮塔攻击/索敌/冷却/重炮溅射全部复用 `TowerCombatSystem`；敌人移动/到达/扣血/失败复用 `BattleSimulation.stepEnemies`。
- 生命上限 = `5 + baseHealth 等级`；初始能量 = `120 + startingEnergy 等级×10`（关卡 `initialEnergy` 可覆盖）；炮塔攻击 = 基础 × `(1 + 0.05×towerDamage 等级)`（通过 `profileOverrides`）。
- 经济：招募 rapid 30 / heavy 40（`V2_ECONOMY_CONFIG.recruitCosts`），合成 10，每波清空 +30；击杀敌人的 `battleGold` 只记录为战斗统计，不进入永久金币（G2 奖励由首通临时代码发放；G4 接入正式关卡奖励）。
- 星级：失败 0 星；胜利按剩余生命/最大生命（二星 0.4、三星 0.8，可被关卡 `starThresholds` 覆盖）。
- 结算：胜利 → `V2Progression.completeLevel(levelId, stars, 0)`（记录历史最高星级、解锁下一关、统计胜利）→ 若未领取过首通则 `claimFirstClearReward(levelId)`；失败 → 只 `recordLoss()`，不更新星级/解锁/奖励。存档写入失败时回滚内存并返回 `saved:false`，结算面板显示「奖励保存失败」。
- 六关配置（G2 占位，G4 平衡）：全部 8 波、第 8 波 Boss；hpScale 1.0/1.15/1.3/1.45/1.6/1.8，speedScale 1.0/1.0/1.02/1.08/1.1/1.15。

## 四、验证结果

### 1. 类型检查与自动化测试

- `npm run typecheck`：通过。
- `npm test`：全量通过（G0/G1 原有 618 + G2 新增 28 = 646 tests；5 个 G2 新测试文件 27 项 + V2SceneNavigator 追加 1 项）。
- G2 测试覆盖：8 波顺序推进/无跳波、出生数量与配置一致、大 dt 一次补齐、暂停不推进、Boss 仅第 8 波；adapter 复用默认路径/槽位坐标、倍率与 Boss 覆盖、生命上限、攻击成长覆盖、击杀/金币/漏怪、失败后停止、暂停/恢复/销毁；controller 8 波到 SETTLEMENT 仅结算一次、失败不发奖励、胜负互斥、暂停恢复、growth 生效、招募/部署/合成不重复扣费、destroy 后安全；result 星级与摘要；settlement 首通一次/普通奖励/失败/存档异常回滚/重复游玩/关闭首通开关。

### 2. Cocos Creator 3.8.8 真实预览（P01～P25）

预览地址 `http://127.0.0.1:7456/`；V2Battle 场景 UUID `8f1c62d3-c586-43b7-b84b-30da7eb4b4b9`；Playwright 驱动 Edge 1440×900/1100×760；全程控制台 0 错误。

| 编号 | 操作 | 结果 |
|---|---|---|
| P01 | 旧版 Main 启动 | 正常；v1 哨兵金币 4321 显示 |
| P02 | Main → V2Main | 正常（金币读 v2 存档 0） |
| P03 | V2Main → V2LevelSelect | 正常；六关显示 |
| P04 | 选择第一关 → 开始挑战 | 真实进入 V2Battle；runtimeConfig `{mode:'production', levelId:'level-01', seed:20261230}` |
| P05 | 战场正常显示 | HUD/战场背景/敌人路径/3 槽位/右侧面板/底部提示/暂停遮罩/结算面板节点齐全 |
| P06 | 炮塔部署 | UI 点击 Offer（重炮 40）→ 能量 80 → 点击 slot-1 部署 → 已部署 1 座；刷新再招一座并部署 slot-2 → 2 座 heavy，能量 40，炮塔运行时 2 |
| P07/P08 | 子弹、攻击、敌人沿路径移动 | 开始第 1 波后 1.5s 内出现敌人 3、子弹 1、击杀 1；调试脚本确认敌人从 (430,250) 沿 (430,-90)→(0,-90)→(0,-290)→(-430,-290) 移动，槽位炮塔自动攻击 |
| P09 | 第一波结束进入第二波 | 通过（调试脚本：第 1 波 6 杀 0 漏，约 7.5s 后 WAVE_CLEAR；全流程脚本继续推进第 2 波） |
| P10 | 连续完成 8 波 | 通过：heavy 策略 8 波全清（82 击杀、0 漏、剩余生命 5/5） |
| P11 | Boss 正常出现 | 通过：第 8 波出生 Boss（isBossWave/isBossAlive 驱动 HUD「BOSS 出现！」与 Boss 轮廓描边） |
| P12 | Boss 死亡触发胜利 | 通过：第 8 波清场 → VICTORY → SETTLEMENT；`bossDefeated:true` |
| P13 | 玩家生命归零触发失败 | 通过：只部署 1 座 rapid 不补塔 → 第 1 波漏 5 怪 → lives 0 → DEFEAT → SETTLEMENT（`victory:false, stars:0`） |
| P14 | 暂停和恢复正常 | 通过：暂停后 1 秒内敌人数（2→2）与击杀（2→2）不变；点击「继续战斗」后 `paused:false` 继续运行 |
| P15 | 胜负不会重复触发 | 通过：结束后继续 update/操作 20 次结果对象不变、totalWins 不增（自动化测试 + 真实预览结束后状态保持 SETTLEMENT） |
| P16 | 结算显示星级和统计 | 胜利面板：「胜利\n★★★ 第 1 关 82 击杀 · 剩余生命 5/5\n击杀 82 · 耗时 70.4s · Boss 已击败\n获得金币 +100（含首通奖励）」；失败面板：「失败\n第 1 关 到达第 1 波 · 漏怪 5\n击杀 1 · 耗时 24.8s\n失败不发放通关奖励」 |
| P17 | 胜利金币正确增加 | `tance_save_v2`：totalCoins 0→100（首通奖励 level-01=100） |
| P18 | 首通奖励只发放一次 | `firstClearClaimed:["level-01"]`；重复通关测试中再次结算不再发放（自动化测试覆盖） |
| P19 | 重复通关保留历史最高星级 | 自动化测试：先 3 星后 2 星保留 3 星；真实预览关卡选择显示 level-01「★★★ 已通关」 |
| P20 | 失败不增加通关奖励 | 失败后 totalCoins 保持 100、levelStars 保持 `{level-01:3}`、firstClearClaimed 不变、statistics.totalLosses 1 |
| P21 | 重新进入关卡数据正确 | 6 关依次从 V2LevelSelect 进入 V2Battle：level-01..06 均进入成功，levelId/levelName/levelOrder（1..6）/waveCount 8/maxLives 5 正确 |
| P22 | 返回关卡选择正常 | 结算面板「返回关卡选择」→ V2LevelSelect；关卡选择显示 level-01「★★★ 已通关」、level-02「☆☆☆ 可挑战」 |
| P23 | 退出并重新进入后存档恢复 | 连续加载 V2Battle 3 次：金币 100 保持；levelStars/unlockedLevel 保持 |
| P24 | 返回旧版正常 | V2Main → 返回旧版 → Main；v1 哨兵 `{gold:4321, clearedLevels:[1,2,3]}` 不变；v2 金币 100 不变 |
| P25 | 连续进入和退出战斗无残留对象 | 连续 3 次加载 V2Battle：每次 Canvas 下 V2BattleRoot 数量 1、状态 PREPARING、无重复节点；控制台 0 错误 |

布局：V2Battle 全部 UI 节点在 960×640 内（仅战场绘制根节点 `BattleRoot` 按其 960×640 逻辑坐标缩放后位于左侧，子绘图节点与根同尺寸属预期；顶部 HUD、右侧面板、槽位按钮、暂停遮罩、结算面板均未越界）。

截图：`docs/gameplay/g2/screenshots/`（p04-battle-start / p06-deployed / p08-wave1-running / p12-victory / p13-defeat / p14-paused / p22-back-levelselect / battle-*）。

## 五、已知问题与 G3/G4 遗留

1. 六关 8 波数值为 G2 可运行占位（G4 依据模拟平衡）；rapid 单独策略在 level-05/06 会失败，heavy 可通关（G4 调整）。
2. 普通通关奖励 G2 默认 0（`clearRewardCoins` 可配），G4 接入 `V2LevelReward`（首通/重复/三星/Boss 首杀）。
3. 战斗结算统计（kills/wave/duration/lives/boss/battleGold）已包含在 `V2BattleResult`；G2 未新增独立存档统计字段（`V2SaveData.statistics` 现有 totalWins/totalLosses/totalBossKills 已更新），后续如需逐局记录可在 G4/G5 以向后兼容可选字段追加。
4. 音频仍为 Noop（G3 接入 AudioManager）；战斗美术复用现有敌人/炮塔素材与 Graphics（G3 做正式美术/动画/Boss 血条）。
5. 微信小游戏真机与构建场景列表留 G5 验证。

## 六、G2 完成标准对照

- [x] T1～T8 全部完成；新增文件与 .meta 完整
- [x] TypeScript 类型检查通过；全量自动化测试通过
- [x] 六关均能进入战斗（P21）
- [x] 8 波敌人完整运行（P10）
- [x] Boss 战完整运行（P11/P12）
- [x] 胜利和失败均能正确结算（P12/P13/P16）
- [x] 金币、星级、首通奖励正确保存（P17/P18/P20/P23）
- [x] 退出重进数据正常（P23）
- [x] 真实 Cocos 预览 P01～P25 全部通过、控制台 0 错误、非背景 UI 不越界（P25 详见上表与布局说明）
