# 《弹射防线》2.0 第二阶段 B：双炮塔战斗内核交付报告



* 日期：2026-12-29

* 范围：在 v2 实验隔离下实现 `rapid` / `heavy` 双炮塔无头战斗内核、来源快照、炮塔统计和固定种子布局实验。

* 本轮不接入 UI、正式入口、存档、广告、美术替换或局外成长；不实现 `scatter` 真实攻击。

## 0. 验收状态总览



| 验收层级    | 状态      | 说明                                                                        |
| ------- | ------- | ------------------------------------------------------------------------- |
| 代码已实现   | 已完成     | 攻击 profile、炮塔运行时、索敌 / 冷却、来源快照、统计、实验脚本和专项测试均已落地。                           |
| 自动化测试通过 | 已完成     | 专项测试 12/12 通过；全量 `npm test` 为 558/558 通过、0 失败。`npm run typecheck` 通过。     |
| 运行已验证   | 无头模拟已验证 | 实验脚本已真实执行，生成 A–D、混合类型探针和合成窗口原始结果。                                         |
| 体验已验收   | 未验收     | 本轮没有 UI、浏览器渲染、真实触摸、音效、特效或性能实测，不能宣称玩家体验通过。                                 |
| 正式模式兼容性 | 自动化回归通过 | 未传 `towerCombat` 时不创建 v2 战斗系统；既有 558 个测试全部通过。                             |
| 领域合成端到端 | 部分完成    | 战斗运行时支持移除旧 UID、写入新 UID 和来源保留；实验脚本手动模拟合成同步。`TowerMergeSystem` 尚未自动驱动战斗运行时。 |



***

## 1. 实际新增和修改文件

### 1.1 新增源码



| 文件                                            | 职责                                                                 |
| --------------------------------------------- | ------------------------------------------------------------------ |
| `assets/scripts/battle/TowerFireProfile.ts`   | 定义 `rapid` / `heavy` 的 Lv1–Lv3 攻击参数、来源快照类型、参数校验、默认 profile 表和实验覆盖。 |
| `assets/scripts/battle/TowerCombatSystem.ts`  | 维护炮塔运行时、独立冷却、射程判定、最近终点索敌、瞄准角、多弹丸扇形、有界补发和 UID 同步 / 移除。              |
| `assets/scripts/battle/TowerCombatStats.ts`   | 实现炮塔战斗统计 sink，按炮塔、槽位、敌人类型、波次聚合发射、命中、伤害、击杀和漏怪。                      |
| `assets/scripts/battle/TowerBattleLayouts.ts` | 固化 A/B/C/D 实验坐标、槽位映射、种子、dt、关卡、最大模拟时长和布局部署数据。                       |

### 1.2 修改的现有源码



| 文件                                               | 修改内容                                                                                                                                                              |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `assets/scripts/battle/BattleSimulation.ts`      | 增加可选 `towerCombat` 配置；仅在显式启用时创建 v2 炮塔系统。新增炮塔 volley 生成、部署同步、upsert/remove、运行时查询和手动实验场景完成接口。子弹、伤害、击杀和 trace 透传来源字段；v2 子弹跳过旧技能分裂、爆炸、连锁和连击倍率，重炮自身范围伤害复用既有 AoE 与伤害结算。 |
| `assets/scripts/battle/BattleStats.ts`           | 伤害、击杀、子弹生成事件增加可选炮塔来源字段；伤害事件增加 `sourceDamageKind`。旧调用不传字段时保持旧结构。                                                                                                   |
| `assets/scripts/battle/ProjectileAttribution.ts` | 增加 `TowerProjectileTraceSource`，并让 `projectile_spawn`、`enemy_damage`、`enemy_kill` trace 可记录炮塔 UID、类型、等级、槽位和伤害类型。                                                  |

### 1.3 新增测试和实验脚本



| 文件                                    | 职责                                                           |
| ------------------------------------- | ------------------------------------------------------------ |
| `tests/towerV2Combat.test.ts`         | 12 个专项自动化测试，覆盖 profile、索敌、冷却、大 dt、UID 移除、统计、溅射、漏怪、来源保留和槽位聚合。 |
| `tests/runV2TowerCombatExperiment.ts` | 固定种子 A–D 正式波次实验、混合类型固定出生探针、合成前后窗口实验；输出 JSON/CSV。             |

### 1.4 新增原始结果

目录：`docs/gameplay/simulation-results/20261229-v2-tower-combat/`



* `results.json`

* `layout-summary.csv`

* `tower-summary.csv`

* `enemy-type-damage.csv`

* `mixed-type-probes.csv`

### 1.5 本轮未修改的范围

本轮没有编辑或接入以下内容：



* `GameManager` 和正式游戏入口。

* `V2FeatureFlags` 默认开关；v2 仍只能由显式实验参数启用。

* 敌人路径、敌人属性、波次表、道路尺寸、画布和正式数值。

* 中央镜面、旧技能系统、旧存档结构、`SaveManager`。

* UI、广告、美术资源、局外成长和微信 / 平台发布配置。

* 第一轮 `TowerConfig`、`TowerRoster`、`TowerRecruitSystem`、`TowerMergeSystem` 等领域文件；它们保持第一轮实现，本轮只通过部署数据和手动同步进行实验验证。



***

## 2. 核心模块职责

### 2.1 `TowerFireProfile.ts`

所有炮塔攻击数值集中在纯配置和纯函数中，不依赖 Cocos：



```
interface TowerFireProfile {
    muzzleOffset: number;
    range: number;
    projectileSpeed: number;
    damage: number;
    fireIntervalSec: number;
    projectileRadius: number;
    spreadAngleDeg: number;
    projectileCount: number;
    pierceLeft: number;
    splashRadius: number;
    splashDamageRatio: number;
}
```

第一版实验基线：



| 炮塔    | 等级  | 射程  | 伤害 | 间隔    | 弹丸数 | 散射角 | 溅射          |
| ----- | --- | --- | -- | ----- | --- | --- | ----------- |
| rapid | Lv1 | 130 | 9  | 0.34s | 1   | 0°  | 无           |
| rapid | Lv2 | 138 | 8  | 0.30s | 2   | 7°  | 无           |
| rapid | Lv3 | 146 | 7  | 0.24s | 3   | 13° | 无           |
| heavy | Lv1 | 170 | 48 | 1.30s | 1   | 0°  | 无           |
| heavy | Lv2 | 178 | 64 | 1.42s | 1   | 0°  | 72px / 55%  |
| heavy | Lv3 | 186 | 86 | 1.52s | 1   | 0°  | 104px / 70% |

这些是实验初始值，不是最终平衡值。`createFireProfile(typeId, level, overrides?)` 会校验非法射程、速度、伤害、间隔和弹丸数；覆盖值只作用于本次创建，不修改冻结基线。

`scatter` 尚未实现真实攻击，调用 `createFireProfile('scatter', ...)` 会明确抛错。

### 2.2 `TowerCombatSystem.ts`

战斗运行时与领域库存分离。部署输入为：



```
interface V2TowerDeployment {
    towerId: string;
    typeId: TowerTypeId;
    level: TowerLevel;
    slotId: string;
    x: number;
    y: number;
    range?: number;
}
```

每座炮塔的运行时状态包括：



```
interface TowerCombatRuntime extends V2TowerDeployment {
    cooldownSec: number;
    aimAngleDeg: number | null;
    lastTargetId: number | null;
    volleyCount: number;
    projectileCount: number;
}
```

系统每帧执行：



1. 推进每座炮塔冷却。

2. 用炮塔中心到敌人中心的实际距离判断射程。

3. 排除死亡、漏怪或 `alive=false` 的敌人。

4. 在有效目标中选择剩余路径长度最短者。

5. 计算瞄准角和炮口出生位置。

6. 冷却结束时生成一次 volley；`rapid` Lv2/Lv3 可包含多颗扇形弹丸。

7. 大 dt 下有界补发，单帧最多 8 个攻击批次，避免无限循环。

目标选择的核心口径是：



```
distance = hypot(enemy.x - tower.x, enemy.y - tower.y)
remainingPathLength = getRemainingPathLength(path, enemy.x, enemy.y, enemy.pathIndex)
```

射程判定不额外加入敌人碰撞半径；这是本轮明确的实验口径，后续若改为 “边缘距离” 需要单独实验和说明。

生命周期接口：



* `sync(deployments)`：原子同步全部部署；同 UID、同类型、同等级保留冷却和瞄准状态，等级 / 类型变化时重建运行时。

* `upsert(deployment)`：新增或更新单个炮塔。

* `remove(towerId)`：合成、回收或失效后立即移除运行时。

* `clear()`：清空全部运行时。

* `getRuntimes()`：供实验脚本和后续渲染层只读查询。

### 2.3 `TowerCombatStats.ts`

统计器实现既有 `BattleCombatStatsSink`，只接收 v2 炮塔产生的战斗事件。它维护：



* 每座炮塔的发射批次、弹丸数、直接命中、伤害、击杀、分敌人类型伤害和击杀。

* 每个部署位的伤害、击杀、弹丸数。

* 每波漏怪数和漏怪敌人类型。

* 炮塔总伤害、总击杀、总弹丸和总命中。

命中率口径：



```
directHitRate = directHits / projectiles
```

重炮溅射伤害计入该炮塔伤害，但 `sourceDamageKind='splash'`，不增加直接命中数。

主炮与辅助炮塔分开：旧主炮仍由既有 `BattleStatsCollector` 统计；v2 统计器只聚合带炮塔来源的事件。实验报告中的 `C1` 是槽位 `slot-2` 上的 `heavy`。

### 2.4 `TowerBattleLayouts.ts`

实验坐标沿用第二阶段 A 的几何分析：



| 布局 | 边缘位 / 槽位 1                     | C1 / 槽位 2                      | E2 / 槽位 3                      |
| -- | ------------------------------ | ------------------------------ | ------------------------------ |
| A  | E1 `(330,72)`，rapid Lv1，射程 130 | `(-100,-190)`，heavy Lv1，射程 170 | `(-332,-190)`，rapid Lv1，射程 130 |
| B  | M1 `(215,10)`，rapid Lv1，射程 130 | 同上                             | 同上                             |
| C  | E1 `(330,72)`，rapid Lv1        | 同上                             | 不部署                            |
| D  | 不部署                            | 同上                             | E2 `(-332,-190)`，rapid Lv1     |

固定实验参数：



* 种子：`20261229`

* 关卡：Level 1

* dt：`0.05s`

* 最大模拟时长：900s

* 旧主炮：显式关闭

* 敌人路径、属性、波次和出生顺序：使用正式配置



***

## 3. 子弹来源快照

v2 炮塔发射时，在子弹创建瞬间固化来源：



```
interface TowerProjectileSource {
    towerId: string;
    towerType: TowerTypeId;
    towerLevel: TowerLevel;
    slotId: string;
    damageKind: 'direct' | 'splash';
    splashRadius?: number;
    splashDamageRatio?: number;
}
```

写入位置包括：



* 子弹运行时字段。

* `projectile_spawn` trace。

* `enemy_damage` trace。

* `enemy_kill` trace。

* 伤害和击杀统计事件。

因此，炮塔升级、合成、回收或旧 UID 被移除后：



* 已发射子弹不会因为运行时 Map 中找不到 UID 而被删除。

* 子弹伤害、来源类型、来源等级和槽位不会随当前炮塔状态变化。

* 旧 UID 不再产生新攻击，但已飞行子弹的命中、伤害和击杀仍归属发射时的 UID。

v2 子弹不进入旧技能的分裂、爆炸、连锁和连击倍率链路；重炮 Lv2/Lv3 的溅射由 v2 来源字段和自身 `splashRadius` / `splashDamageRatio` 驱动。旧主炮子弹没有来源字段，继续走原有逻辑。



***

## 4. 随机数与固定种子

本轮炮塔索敌、冷却、瞄准和多弹丸角度本身不使用随机数，因此不存在 “同一帧随机目标” 的不确定性。

实验脚本和专项测试使用独立的 `mulberry32(20261229)`，并把同一个 RNG 注入既有战斗的 `rng`、`critRng`、`skillDrawRng` 接口，用于固定旧随机流。v2 主实验关闭旧主炮，但仍保留既有模拟构造方式，以便后续恢复主炮对照时随机流一致。

正式 A–D 实验使用 Level 1 正式波次表和固定出生时刻；混合类型探针是脚本单独构造的固定出生序列，手动场景 `wave=0`，不冒充正式波次结果。



***

## 5. 固定种子实验结果

### 5.1 正式 Level 1：A–D 布局

所有布局均完成第 10 波，`won`，72 杀、0 漏怪、剩余生命 5/5。



| 布局         | 战斗时长    | 总伤害  | 弹丸数 | 直接命中 | 命中率     | C1 伤害 | C1 击杀 | C1 伤害占比 | C1 击杀占比 |
| ---------- | ------- | ---- | --- | ---- | ------- | ----- | ----- | ------- | ------- |
| A：E1+C1+E2 | 182.50s | 3924 | 241 | 241  | 100.00% | 2160  | 43    | 55.05%  | 59.72%  |
| B：M1+C1+E2 | 180.65s | 3750 | 252 | 252  | 100.00% | 1824  | 36    | 48.64%  | 50.00%  |
| C：E1+C1    | 182.50s | 3924 | 241 | 241  | 100.00% | 2160  | 43    | 55.05%  | 59.72%  |
| D：C1+E2    | 197.80s | 3744 | 79  | 78   | 98.73%  | 3744  | 72    | 100.00% | 100.00% |

各炮塔明细：



| 布局 | 炮塔        | 槽位     | 伤害   | 击杀 | 弹丸  | 命中  |
| -- | --------- | ------ | ---- | -- | --- | --- |
| A  | rapid Lv1 | slot-1 | 1764 | 29 | 196 | 196 |
| A  | heavy Lv1 | slot-2 | 2160 | 43 | 45  | 45  |
| B  | rapid Lv1 | slot-1 | 1926 | 36 | 214 | 214 |
| B  | heavy Lv1 | slot-2 | 1824 | 36 | 38  | 38  |
| C  | rapid Lv1 | slot-1 | 1764 | 29 | 196 | 196 |
| C  | heavy Lv1 | slot-2 | 2160 | 43 | 45  | 45  |
| D  | heavy Lv1 | slot-2 | 3744 | 72 | 78  | 78  |
| D  | rapid Lv1 | slot-3 | 0    | 0  | 1   | 0   |

### 5.2 对实验现象的解释边界



* A 与 C 的结果完全相同，是因为固定 Level 1 出生序列下 E2 没有获得有效射击窗口；不能据此认定 E2 永久无价值。

* D 中 E2 仅生成 1 发且未命中，C1 独立完成全部 72 杀。该结果说明在当前固定序列、初始数值和单一种子下，C1 的有效覆盖与单体爆发明显占优。

* 这不是最终平衡结论：没有多关卡、多波次、多种子、多敌人密度、移动路径变化或炮塔等级成长；也没有验证玩家实际操作和部署时机。

* 本轮没有为了让三槽位产生差异而加入隐藏加成、路径修正或人为降低 C1 数值。

### 5.3 正式 Level 1 分敌人类型伤害

Level 1 正式波次未出现 tank，因此下表只有 normal、fast、boss；击杀数合计为 72。



| 布局  | normal 伤害 / 击杀 | fast 伤害 / 击杀 | boss 伤害 / 击杀 |
| --- | -------------- | ------------ | ------------ |
| A/C | 2376 / 44      | 1224 / 27    | 324 / 1      |
| B   | 2367 / 44      | 1068 / 27    | 315 / 1      |
| D   | 2112 / 44      | 1296 / 27    | 336 / 1      |

### 5.4 固定混合类型探针

脚本另外构造 10 只固定顺序敌人：normal、fast、tank、boss 各 3、3、3、1。所有布局均击杀 10 只、0 漏怪。



| 布局  | 时长     | normal    | fast      | tank      | boss      |
| --- | ------ | --------- | --------- | --------- | --------- |
| A/C | 54.60s | 186 / 3 杀 | 114 / 3 杀 | 270 / 3 杀 | 624 / 1 杀 |
| B   | 53.35s | 120 / 3 杀 | 54 / 3 杀  | 270 / 3 杀 | 603 / 1 杀 |
| D   | 58.50s | 144 / 3 杀 | 144 / 3 杀 | 288 / 3 杀 | 624 / 1 杀 |

该探针使用手动出生计划，`wave=0`，只用于观察不同敌人类型的伤害归因，不代表正式波次节奏。

### 5.5 合成前后运行时窗口

实验使用静止 normal 目标和固定出生间隔，在第 8 秒把两个 rapid Lv1 合并为一个 rapid Lv2。该窗口用于验证运行时归属和旧 UID 清理，不代表移动敌人路径下的合成 DPS 收益。



| 窗口               | 时长 | 伤害  | 击杀 | 弹丸 | 命中 |
| ---------------- | -- | --- | -- | -- | -- |
| 合并前：两个 rapid Lv1 | 8s | 414 | 11 | 46 | 46 |
| 合并后：一个 rapid Lv2 | 8s | 432 | 14 | 54 | 54 |

合并后新 UID 为 `merge-rapid-c`，伤害 432、击杀 14、弹丸 54、命中 54；旧 UID `merge-rapid-a`、`merge-rapid-b` 在合并后窗口的残留伤害均为 0。

注意：本轮脚本是在实验场景中手动执行 `removeV2Tower(oldUid)` 与 `upsertV2Tower(newTower)`。`TowerMergeSystem` 的领域合成结果尚未自动调用战斗同步，因此这不是 “领域合成→战斗运行时” 的端到端集成验证。



***

## 6. 测试结果

### 6.1 v2 专项测试

命令：



```
npm run build:test
node --test ".test-build/tests/towerV2Combat.test.js"
```

结果：**12 tests、12 pass、0 fail**。

覆盖项：



1. rapid /heavy 的 Lv1–Lv3 参数真实且不同。

2. profile 覆盖不污染默认表，非法参数和未实现 scatter 抛错。

3. 选择射程内剩余路径最短的有效敌人。

4. 死亡或漏怪敌人不会成为目标。

5. 每座炮塔独立冷却，同一帧不会重复发射。

6. 大 dt 不会无限补发，单帧批次有上限。

7. 移除或合成旧 UID 后立即停止发射。

8. 直接命中、伤害、击杀、敌人类型和命中率进入统计。

9. heavy Lv2 溅射归属同一炮塔，且不计入直接命中。

10. 漏怪按波次记录；手动固定序列使用 `wave=0`。

11. 合成移除旧 UID 后，已发射子弹仍保留旧来源并完成伤害归因。

12. 部署位贡献可按 `slotId` 聚合。

### 6.2 类型检查与全量测试



* `npm run typecheck`：通过。

* `npm test`：TypeScript 测试工程编译通过，Node Test Runner 结果为：


  * `tests 558`

  * `suites 100`

  * `pass 558`

  * `fail 0`

  * `cancelled 0`

  * `skipped 0`

  * `todo 0`

全量测试包含既有正式战斗、波次、技能、存档、UI 辅助、真人原型和历史实验回归。



***

## 7. 旧模式兼容性

默认情况下，`BattleSimulation` 构造参数中没有 `towerCombat`，或 `towerCombat.enabled !== true`：



* `towerCombatSystem` 为 `null`。

* 不执行 v2 炮塔更新和生成。

* 旧主炮发射、子弹推进、碰撞、伤害、技能、连击和波次流程保持原分支。

* 新增来源字段均为可选字段，旧事件和旧 trace 不传这些字段。

只有显式传入：



```
towerCombat: {
    enabled: true,
    deployments,
    mainCannonEnabled: false,
}
```

才会启用 v2 炮塔。v2 实验默认关闭旧主炮；只有显式设置 `mainCannonEnabled: true` 才恢复旧主炮循环，用于后续对照。

本轮没有修改 `GameManager` 入口、正式关卡配置、敌人属性、路径、波次、存档结构或中央镜面逻辑。



***

## 8. 当前未实现与受限项



1. `scatter`**&#x20;攻击未实现**：当前只有配置类型和禁用抛错，不产生真实子弹。

2. **领域合成尚未自动接入战斗运行时**：需要把 `TowerMergeSystem` 的成功结果、槽位释放、新 UID 和旧 UID 失效统一同步到 `TowerCombatSystem`。

3. **没有 UI 和浏览器实测**：炮塔节点、炮口朝向、旋转、开火特效、命中反馈、伤害数字、槽位占用和性能均未在 Cocos 浏览器中验收。

4. **没有真实玩家操作验证**：本轮只验证无头模拟和固定出生序列，不代表手感、难度或玩家可理解性。

5. **实验样本有限**：主实验仅使用 Level 1、单一种子、固定波次和初始数值；不能外推到全部关卡、敌人密度、多波次或长期成长。

6. **E2 窗口结论受限**：A/C 相同和 D 中 E2 仅 1 发未命中，是当前路径、敌人速度、出生时间、射程和目标策略共同作用的结果。

7. **缺少弹道预测和提前量**：当前炮塔直接瞄准敌人当前位置，未做飞行时间预测、命中提前量或子弹与移动目标的轨迹优化。

8. **v2 技能 / 连击 / 分裂 / 连锁尚未设计**：v2 子弹刻意不进入旧技能链路；后续需要独立的炮塔技能模型，而不是直接复用旧主炮技能。

9. **未做存档持久化**：炮塔运行时和实验统计不写入 `SaveManager`。

10. **漏怪波次数据在主实验中为空**：因为 A–D 均为 0 漏怪；分波漏怪聚合目前只由专项测试覆盖。



***

## 9. 下一阶段多炮塔战斗内核建议接口

### 9.1 领域状态到战斗运行时的事务同步

建议提供统一的战斗状态同步入口，而不是让 UI 或实验脚本分别调用 remove/upsert：



```
interface V2BattleStateSync {
    deployedTowers: V2TowerDeployment[];
    releasedSlotIds: string[];
    retiredTowerIds: string[];
    newTowerIds: string[];
    mergeResults: Array<{
        oldTowerIds: [string, string];
        newTowerId: string;
        slotId: string;
    }>;
}
```

`BattleSimulation` 或独立 `V2BattleCoordinator` 应保证：



* 合成失败时不改变战斗运行时。

* 合成成功时先释放旧槽位，再写入新炮塔。

* 旧 UID 立即停止新攻击，但已生成子弹继续保留来源快照。

* 一个槽位同时只能有一个有效炮塔运行时。

### 9.2 可注入目标策略

当前 “最近终点” 应抽象为策略接口，便于后续比较：



```
interface TowerTargetingStrategy {
    select(
        tower: V2TowerDeployment,
        enemies: readonly TowerCombatEnemy[],
        path: readonly PathPoint[],
        profile: TowerFireProfile,
    ): TowerTargetSelection | null;
}
```

后续可加入：



* 最高血量 / 最高威胁。

* 最近距离。

* 最短剩余路径。

* 可被溅射覆盖的聚集目标。

* 提前量预测后的命中概率。

### 9.3 弹道与碰撞策略

需要明确 v2 子弹是否支持：



* 直线飞行与出界回收。

* 敌人碰撞半径和穿透次数。

* 镜面反射。

* 重炮范围伤害。

* 分裂、连锁、连击等独立炮塔技能。

建议把子弹碰撞结果抽象为 `ProjectileHitPolicy`，避免继续让 `BattleSimulation` 的旧技能分支无限膨胀。

### 9.4 战斗统计与实验报告

下一阶段应补齐：



* 多关卡、多种子、多波次的批量实验。

* 每座炮塔的 DPS、有效命中时间、目标切换次数、漏怪拦截率。

* 合成前后同路径、同出生序列、同随机流的反事实对照。

* 槽位覆盖时间、射程内空窗时间和目标重叠率。

* 按敌人类型、波次、部署位和炮塔等级拆分的 CSV/JSON。

### 9.5 UI 与表现层接口

无头内核稳定后，再由 Cocos 表现层读取：



* `getV2TowerRuntimes()`：位置、角度、冷却、目标。

* 炮塔 UID、类型、等级、槽位和部署状态。

* 子弹生成 / 命中 / 死亡事件。

* 槽位占用、合成高亮、射程预览和伤害飘字。

UI 层不得反向修改 `TowerRoster`、`TowerMergeSystem` 或战斗模拟内部状态；所有玩家操作应通过领域系统返回成功 / 失败结果。

### 9.6 正式入口与 feature flag

在浏览器实测、平衡实验和存档迁移方案完成前，继续保持：



```
V2FeatureFlags.battle === false
```

不接入 `GameManager` 正式入口。正式启用前还需要明确：



* 旧主炮与新炮塔是否共存。

* 旧技能、旧升级和旧存档如何迁移。

* 微信小游戏性能、对象池、节点数量和内存限制。

* 广告、结算和局外成长是否属于同一版本范围。



***

## 10. 本轮结论

第二阶段 B 已在不改变正式战斗默认行为的前提下，建立了可测试的 `rapid` / `heavy` 双炮塔攻击内核、来源快照、炮塔 / 槽位 / 敌人类型统计和固定种子实验脚本。

真实无头运行表明：在 Level 1 固定序列和当前初始数值下，C1 重炮承担了主要输出；E2 边缘位没有获得有效射击窗口，A 与 C 的结果因此相同。这些数据只能作为下一阶段布局、射程、出生密度和目标策略实验的起点，不能直接作为最终平衡结论。

本轮完成后停止，不继续开发 UI、正式入口、`scatter` 攻击或自动合成集成，等待代码审查和下一阶段任务确认。