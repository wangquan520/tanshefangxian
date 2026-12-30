# 《弹射防线》2.0 正式运行时架构（G0）

日期：2026-12-30

## 1. 场景与入口

| 场景 | 作用 | 状态 |
| --- | --- | --- |
| `Main.scene` | v1 入口（旧主菜单 → GameManager） | 已存在，G0 不改；G1 在旧主菜单增加 v2 入口 |
| `V2Main.scene` | v2 正式主菜单 | G1 创建 |
| `V2LevelSelect.scene` | v2 关卡选择 | G1 创建 |
| `V2Battle.scene` | v2 正式战斗（结算为场景内面板） | G2 创建 |
| `V2Playtest.scene` | F 阶段实验场景 | 保留，不删除 |

场景名常量：`V2_SCENES = { main: 'V2Main', levelSelect: 'V2LevelSelect', battle: 'V2Battle', playtest: 'V2Playtest' }`（`assets/scripts/v2/config/V2GameConfig.ts`）。

## 2. 隔离边界

```
Main.scene ──(G1: v2 入口按钮)──> V2Main ──> V2LevelSelect ──> V2Battle ──> 结算面板
   │
   └── v1 GameManager（不改）

V2Battle ──> V2BattleBootstrap（显式 mode='production'）
              ──> V2BattleController（纯 TS，无 cc）
                    ──> TowerRoster / TowerRecruitSystem / TowerMergeSystem
                    ──> BattleSimulation（towerCombat.enabled=true, mainCannonEnabled=false）
              ──> V2 View / HUD（只读快照 + 转发点击）
```

- `V2FeatureFlags` 默认 `domain/battle/ui = false`，不修改。
- 正式模式不使用 `V2FeatureFlags` 启用；由 `V2RuntimeConfig.mode = 'production'` 显式创建。
- v1 与 v2 不共享 `BattleSimulation` 实例或临时战斗状态。
- 复用 v1 能力只通过 Adapter：`V2SaveAdapter`（复用 `StorageLike`）、`V2AudioAdapter`（G1 对接 `AudioManager`）、`V2AdAdapter`（G1 对接 `WeChatAdapter.showRewardedVideo`）。
- 复用 v1 数据：`BattlefieldConfig.enemyPath` 路径（G2 通过 `V2BattlefieldAdapter` 转换，不复用镜面/炮台/碰撞逻辑）。

## 3. 分层原则

| 层 | 职责 | 依赖 |
| --- | --- | --- |
| config | 规则、经济、关卡、存档结构（纯数据） | 无 cc |
| adapters | 外部能力适配（存档等） | 无 cc（复用 StorageLike） |
| app | `V2AppContext` 运行时上下文 | config/adapters |
| progression（G1） | 关卡解锁、星级、金币奖励、永久成长 | config/adapters |
| battle/gameplay（G2） | 战斗编排、波次、Boss、招募/部署/合成控制 | 现有领域层 + BattleSimulation |
| ui/view（G1/G3） | Cocos 节点构建、快照渲染、输入转发 | Cocos `cc` |

## 4. RuntimeConfig

```ts
export type V2RuntimeMode = 'playtest' | 'production';
export interface V2RuntimeConfig {
    mode: V2RuntimeMode;
    levelId: string;
    seed: number;
}
export const V2_DEFAULT_RUNTIME_CONFIG = { mode: 'playtest', levelId: 'playtest', seed: 20261230 };
```

- F 阶段/实验：`mode: 'playtest'`（默认值，保持现状）。
- 正式模式：`mode: 'production'`，由正式入口显式传入。

## 5. 各阶段新增模块（规划）

- G1：`app/V2RuntimeConfig.ts`、`progression/V2Progression.ts`、`progression/V2LevelUnlockSystem.ts`（或合并）、`progression/V2UpgradeSystem.ts`、`ui/V2MainMenuUI.ts`、`ui/V2LevelSelectUI.ts`、`ui/V2UpgradeUI.ts` + 两个新场景。
- G2：`battle/V2BattleBootstrap.ts`、`battle/V2BattleController.ts`、`battle/V2BattlefieldAdapter.ts`、`battle/V2WaveManager.ts`、`battle/V2BossController.ts`、`battle/V2BattleResult.ts`、`gameplay/V2RecruitController.ts`、`gameplay/V2DeploymentController.ts`、`gameplay/V2MergeController.ts` + `config/V2EnemyWaveConfig.ts`、`config/V2BossConfig.ts`。
- G3：`ui/V2BattleHUD.ts`、`V2RecruitPanel.ts`、`V2InventoryPanel.ts`、`V2TowerSlotView.ts`、`V2MergePreview.ts`、`V2PausePanel.ts`、`V2ResultPanel.ts`、`V2LevelInfoPanel.ts`；`view/V2TowerView.ts` 等。
- G4：`config/levels/V2Level01..06.ts`、`config/V2RewardConfig.ts`、`tests/v2/*.test.ts`。
- G5：`docs/release/*.md`。

## 6. 禁止事项

见 `docs/product/V2_PRODUCT_BASELINE.md` 第 9 节。
