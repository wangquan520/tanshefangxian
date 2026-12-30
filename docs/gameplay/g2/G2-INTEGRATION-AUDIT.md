# 弹射防线 2.0 — G2 源码审计（T1，只读）

日期：2026-12-30
目的：在写代码前确认 F 阶段原型、v1 战场与 BattleSimulation 的复用关系，禁止凭类名猜接口。

## 1. F 阶段 V2PlaytestController 编排流程

文件：`assets/scripts/v2playtest/V2PlaytestController.ts`

- 领域对象：`TowerRoster`（能量/炮塔/槽位/招募记录）、`TowerRecruitSystem`（三选一）、`TowerMergeSystem`（同类型同级合成）、`BattleSimulation`（模拟内核）。
- 构造 `BattleSimulation`：`level: 1`、`derived: applyUpgradesToConfig({})`、`rng/critRng/skillDrawRng` 注入、独立 `EventBus`、`towerCombat: { enabled: true, deployments: [], mainCannonEnabled: false, profileOverrides }`。
  - `towerCombat.enabled=true` 时创建 `TowerCombatSystem`；`mainCannonEnabled=false` 关闭旧主炮（镜面/旧技能链路不参与）。
  - 订阅 `battleWin` / `battleLose` / `enemyReachedEnd`（统计漏怪）。
- 招募：`generateOffers()` 用 `offerRng` 在 `allowedTowerTypes`（rapid/heavy）中抽 3 个选项，费用读 `getTowerConfig(type).baseRecruitCost`（当前 TowerConfig 为 rapid 20 / heavy 30）；`chooseOffer(index)` 调 `recruitSystem.chooseOffer` 扣能量建塔，进入待部署；`handleSlotClick(slotId)` 有待部署则 `roster.deployTower` + `syncTowers()`。
- 合成：`handleSlotClick` 选第一座 → 再点第二座 → `requestMerge`（校验 + 能量检查）→ `confirmMerge` 扣 `mergeCost` 后 `mergeSystem.merge`，失败退回能量；成功 `syncTowers()`（旧 UID 退休）。
- 波次：`startNextWave()` 从 `getV2PlaytestWave(waveIndex)` 取固定出生计划 → `sim.startExperimentalManualScenario()`（`experimentalManualScenario=true`，phase 直接 `spawning`，`sim.update` 不推进 waveManager、不自动出怪、不触发 `completeCurrentWave` 的 v1 技能/波次逻辑）。`update(dt)` 累计 `spawnElapsed`，到点调 `sim.spawnEnemyAt(type, 430, 250 - index*18, { pathIndex: 1 })`；`sim.update(dt)`；当 `spawnQueue` 空 && `render.enemies.length===0` && `sim.status!=='skill_select'` 判清场。
  - 最后一波清场：`settleWave()` → `sim.completeExperimentalV2Scenario()`（要求 `experimentalManualScenario && towerCombat`、无敌人、非 lost，置 phase='won' 并 emit `battleWin`）。
  - 失败：`sim.status==='lost'`（BattleSimulation 在 `lives<=0` 时置 phase='lost' 并 emit `battleLose`）→ `handleBattleLose()`。
- 快照：`getSnapshot()` 读 `sim.getRenderState()`（lives/maxLives/enemies/killCount）与 roster 槽位，给视图用。

## 2. v1 敌人路径、移动、死亡、到达终点、扣血

- 路径数据：`assets/scripts/battle/BattlefieldConfig.ts` 的 `DEFAULT_BATTLEFIELD.enemyPath`（960×640 坐标：`(430,250)→(430,-90)→(0,-90)→(0,-290)→(-430,-290)`）；`cloneBattlefield` 提供副本。
- 敌人属性：`GameConfig.enemies[type]`（`assets/scripts/core/ConfigManager.ts`）：normal/fast/tank/boss 的 hp/speed/radius/gold/damage；`EnemyType = 'normal'|'fast'|'tank'|'boss'`。
- 移动/到达：`BattleSimulation.stepEnemies(dt)` 沿 `enemyPath` 折线推进；`pathIndex >= path.length` 时 `alive=false`、`lives = max(0, lives - damage)`、emit `enemyReachedEnd` + `lifeChanged`；`lives<=0` 置 `_phase='lost'` 并 emit `battleLose(level, waveIndex)`。
- 生成：`BattleSimulation.spawnEnemyAt(type, x, y, overrides)` 支持 `hp/maxHp/speed/radius/gold/damage/pathIndex` 覆盖（用于关卡倍率与 Boss）；默认 `pathIndex = enemyPath.length - 1`，所以从起点生成必须显式传 `pathIndex: 1`（与 F 阶段一致）或 `pathIndex: 0`? 验证：`stepEnemies` 向 `path[pathIndex]` 移动；F 阶段用 `pathIndex: 1`，从 (430, 250) 直接走向 path[1] (430,-90)（跳过起点自身，符合）。G2 复用 `pathIndex: 1`。
- 死亡：子弹命中 `applyDamage` → 敌人 hp<=0 → `alive=false`，击杀计入 `killCount`、`battleGold`，emit `enemyKilled` / `goldChanged`；`simulate` 末压缩已死亡敌人。

## 3. BattleSimulation 创建、推进、碰撞、伤害、结束

- 构造选项 `BattleSimulationOptions`（`assets/scripts/battle/BattleSimulation.ts`）：level、derived、battlefield、rng/critRng/skillDrawRng、bus、stats、projectileTrace、towerCombat。
- `towerCombat`：开启后 `simulate()` 每帧调 `towerCombatSystem.update(simDt, enemies, enemyPath)` 生成齐射 → `spawnTowerVolley` 生成带 `source` 快照的子弹；v2 子弹在命中结算中跳过旧连击倍率（`towerSource ? 1`）、跳过旧分裂/爆炸/连锁技能。炮塔最近终点索敌、独立冷却、重炮溅射在 `TowerCombatSystem` 内实现。
- 外部接口：`syncV2Towers(deployments)` / `upsertV2Tower` / `removeV2Tower` / `getV2TowerRuntimes()`；`startExperimentalManualScenario()` / `isExperimentalManualScenario()` / `completeExperimentalV2Scenario()`；`pause()` / `resume()`；`update(dt)`；`getRenderState()`；`drainFx()`；`getBattleTime()`。
- `status`：`phase==='won' → 'won'`、`phase==='lost' → 'lost'`、`phase==='skill_select' → 'skill_select'`、paused → 'paused'，否则 'running'。
- 正式波次（非 experimental）由 `WaveManager` 驱动（v1 配置 10 波、5 关，且 `completeCurrentWave` 会触发技能三选一）。**G2 不复用 v1 的 WaveManager/波次配置**，统一走 experimental manual scenario：由 `V2WaveManager` 管理 8 波出生计划，调用 `spawnEnemyAt`；胜利通过 `completeExperimentalV2Scenario()` 触发（最后一波 Boss 清场后）。这样不改 `BattleSimulation`，也不引入 v1 技能/连击/镜面。
- 生命上限：`maxLives = Math.max(1, round(derived.life))`；G2 传入 `derived.life = 5 + baseHealth 成长等级`、`derived.attack = GameConfig.tower.baseAttack`、`derived.fireInterval = GameConfig.tower.fireInterval`（旧主炮关闭，仅占位）。
- 炮塔攻击成长（+5%/级）：通过 `towerCombat.profileOverrides` 对 rapid/heavy 各等级 `damage` 乘 `(1 + 0.05*level)`（`createFireProfileTable` 支持 per type/level 覆盖）。

## 4. 依赖关系与隔离要求

- BattleSimulation 依赖：ConfigManager、WaveManager、SkillManager、TowerCombatSystem、BattlefieldConfig、EventManager、CollisionManager 等；不依赖 `cc`。
- `cc` 依赖只在 UI/View/Bootstrap 层（`V2PlaytestView`、`V2PlaytestBootstrap`）。
- V2 业务层不直接依赖 v1 全局单例（`eventBus` 用独立 `EventBus`；不触碰 `GameManager`、`SaveManager`）。
- 炮塔战斗内核不读 `TowerConfig.baseRecruitCost` 做经济：G2 正式招募费用来自 `V2_ECONOMY_CONFIG.recruitCosts`（rapid 30 / heavy 40），招募扣费/建塔在 `V2BattleController` 内基于 `TowerRoster` 完成（复用 Roster/合成系统，不复用费用表的 TowerRecruitSystem，避免改 G0 领域模块）。
- 合并复用 `TowerMergeSystem`（无费用逻辑，费用由控制器扣 `V2_ECONOMY_CONFIG.mergeCost`）。

## 5. 可复用测试工具与现有测试

- `tests/helpers/ccHook.ts`（`installCcMock()`）、`tests/mocks/ccMock.ts`（`cc` mock，含 director.loadScene mock）。
- `tests/v2PlaytestController.test.ts`：`recruitAndDeploy`、`ALWAYS_RAPID_RNG` 等 F 阶段辅助；验证招募/部署/合成/失败/胜利流程。
- `tests/battleSimulation.test.ts`、`tests/towerV2Combat.test.ts`、`tests/towerV2Domain.test.ts`、`tests/v2MergeRuntimeBridge.test.ts` 覆盖 BattleSimulation 与炮塔内核。
- 现有 v2 G1 测试：`tests/v2/*.test.ts`（41 项）必须继续通过；其中 `V2SceneNavigator.test.ts` 断言 G1 `startLevel` 不触发场景加载，因此 G2 新增 `startBattle()` 负责真正进入 `V2Battle`，保留 `startLevel()` 语义。

## 6. G2 接入方案（结论）

```
V2BattleController
  ├─ V2WaveManager（8 波 + Boss 出生计划 + 波次间隔/清场确认）
  ├─ V2BattlefieldAdapter（封装 BattleSimulation + 出生/暂停/渲染状态）
  ├─ TowerRoster / TowerMergeSystem（招募/部署/合成事务；V2_ECONOMY_CONFIG 费用）
  └─ V2Progression（结算：completeLevel / claimFirstClearReward / recordLoss）
        ↓
BattleSimulation（experimental manual scenario + towerCombat 开启）
        ↓
TowerCombatSystem / 子弹 / 碰撞 / 伤害 / v1 enemyPath（DEFAULT_BATTLEFIELD）
```

- 状态统一由 V2BattleController 维护：`PREPARING → RUNNING → WAVE_CLEAR → RUNNING → ... → VICTORY/DEFEAT → SETTLEMENT`；胜负互斥、结算只执行一次。
- 场景：`assets/scenes/V2Battle.scene`（Scene→Canvas[UITransform/Canvas/Widget/V2BattleBootstrap]→Camera），Bootstrap 从 `V2AppRuntime.getRuntimeConfig()` 读取 levelId；无效时回退 level-01 并提示。
- 结算：胜利计算星级（`computeV2StarRating`，基于剩余生命/最大生命与关卡阈值），调用 `V2Progression.completeLevel(levelId, stars, reward)`（普通通关奖励 G2 暂为 0，奖励由 G4 定稿），若首通则 `claimFirstClearReward(levelId)`；失败只 `recordLoss` 不发放任何通关奖励/星级。
- 统计：`V2BattleResult` 含 kills、waveReached、durationSec、livesRemaining、maxLives、bossDefeated、coinsEarned、stars；存档可选字段 `lastBattle` 向后兼容保存。
