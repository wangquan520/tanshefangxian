# 《弹射防线》2.0 第一轮开发交付报告：版本隔离与炮塔构筑领域层

> 日期：2026-12-29
> 范围：v2 实验开关、炮塔配置、能量、随机招募、库存、三个部署位数据模型、合成规则与自动化测试。
> 明确未做：真实战斗、多炮塔攻击、UI、战场坐标、存档结构、广告、正式入口接入和 
>
> `BattleSimulation`
>
>  修改。



***

## 1. 实际新增和修改的文件

### 1.1 新增源码



| 文件                                            | 行数  | 职责                                         |
| --------------------------------------------- | --- | ------------------------------------------ |
| `assets/scripts/battle/TowerConfig.ts`        | 103 | 三种炮塔类型、Lv1–Lv3 配置、费用、等级行为 ID 和类型 / 等级校验。   |
| `assets/scripts/battle/TowerLayoutConfig.ts`  | 23  | 第一轮三个固定部署位 ID；不包含坐标、射程或路径距离。               |
| `assets/scripts/battle/TowerRandom.ts`        | 35  | 可注入的确定性 RNG：Mulberry32 和随机索引工具。            |
| `assets/scripts/battle/TowerRoster.ts`        | 438 | 能量、炮塔实例、唯一 UID、部署槽、库存 / 部署派生状态、招募历史和快照。    |
| `assets/scripts/battle/TowerRecruitSystem.ts` | 244 | 三选一招募、能量校验、费用扣除、取消记录、完成记录和随机选项生成。          |
| `assets/scripts/battle/TowerMergeSystem.ts`   | 229 | 合成前校验、事务式状态提交、槽位释放 / 继承、旧 UID 失效和新 UID 生成。 |
| `assets/scripts/core/V2FeatureFlags.ts`       | 107 | v2 领域 / 战斗 / UI 独立开关解析；默认全部关闭，不依赖 Cocos。   |

### 1.2 新增测试



| 文件                            | 行数  | 测试数                                |
| ----------------------------- | --- | ---------------------------------- |
| `tests/towerV2Domain.test.ts` | 367 | 17 个 `it` 用例，覆盖任务书要求的 16 项和 v2 开关。 |

### 1.3 修改的既有文件

**无。**

本轮没有修改：



* `GameManager.ts` 或正式游戏入口；

* `BattleSimulation.ts`、`Bullet.ts`、`Enemy.ts`、`WaveManager.ts`；

* 中央镜面、技能、敌人、子弹、碰撞、波次、关卡和正式数值；

* `SaveManager.ts`、旧存档结构或 `UpgradeManager.ts`；

* UI、广告、素材、配置表和依赖。

`V2FeatureFlags` 目前只是可被后续入口读取的独立模块；因为任务明确禁止修改正式入口，本轮没有把它接入 `GameManager`。因此默认情况下，v2 领域逻辑不会进入正式运行流程。

### 1.4 文件 SHA-256



```
D23CB0904A32809298630B4F0449501468C9F7C995AE4268762273184D815C27  assets/scripts/battle/TowerConfig.ts
797A0D79F81E5DFC55D1594FC3F6E86E1FA6E33CF4BF6D392BEEF65288FB2102  assets/scripts/battle/TowerLayoutConfig.ts
68BA6006F8FB56BE4278CC2B1135A10692CC68CAB7CB5F8156552D5DDD859FF9  assets/scripts/battle/TowerRandom.ts
075C508C2D2C9CD0CE083276D8B3CB651A12DEFDCD56B140114352CEF08B957F  assets/scripts/battle/TowerRoster.ts
72B6CC1F3CFB3000D14E803821385BBFBEC3656FC010438977CED200FA228CA5  assets/scripts/battle/TowerRecruitSystem.ts
70AD0D91872D797C9656E394454225C0A4E90AFD37AA9C868901A79B06061075  assets/scripts/battle/TowerMergeSystem.ts
63C32AC149D7A34178E39848782683A1D7D133733984ABF8DF207A43328BE423  assets/scripts/core/V2FeatureFlags.ts
1BB3DEBDBF17B391F99BD2ED36CC1D09D1F1F35CBA8DCA106B156EA70B63D448  tests/towerV2Domain.test.ts
```



***

## 2. 每个模块的职责

### 2.1 `TowerConfig.ts`

定义三种炮塔：



| 类型 ID     | 名称   | 占位基础费用 | 最大等级 |
| --------- | ---- | ------ | ---- |
| `rapid`   | 连射炮塔 | 20     | Lv3  |
| `heavy`   | 重炮炮塔 | 30     | Lv3  |
| `scatter` | 散射炮塔 | 25     | Lv3  |

每个等级包含：



* `level`；

* `title`；

* `behaviorId`；

* `description`。

Lv3 已记录未来行为方向，例如连射爆发、范围爆破、穿透散射，但本轮不实现攻击数值或战斗行为。费用和描述是领域原型占位，不是平衡结论。

### 2.2 `TowerLayoutConfig.ts`

只定义三个稳定槽位 ID：



```
slot-1
slot-2
slot-3
```

本轮不定义 `x/y` 坐标、射程、路径距离、遮挡或合法方向。具体战场布局留到后续战场几何验证阶段。

### 2.3 `TowerRandom.ts`

提供：



```
createTowerRng(seed): TowerRng
pickRandomTowerIndex(rng, count): number
```

使用 Mulberry32，不调用 `Math.random()`。招募系统可以注入固定种子，也可以在测试中注入自定义 RNG。

### 2.4 `TowerRoster.ts`

`TowerRoster` 是炮塔领域状态的唯一权威来源，负责：



* 能量余额、增加、校验和扣费；

* 炮塔 UID 生成、有效性检查和退休集合；

* 炮塔实例创建、读取、快照；

* 三个槽位的占用、部署、收回和内部清空；

* 库存 / 已部署状态派生；

* 招募历史记录；

* 合成提交所需的旧炮塔移除、新炮塔加入和槽位占用。

**没有单独维护&#x20;**`inventory`**&#x20;数组和&#x20;**`deployed`**&#x20;数组。**

所有有效炮塔都存放在 `towers` 中；炮塔是否在部署位由 `slots[].towerUid` 判断。`listInventory()` 和 `listDeployed()` 只是查询结果，因此不会出现两个数量口径不一致。

### 2.5 `TowerRecruitSystem.ts`

招募分为两步：



1. `startRecruit()`：检查当前能量并生成 3 个选项；此阶段不扣费、不创建炮塔。

2. `chooseOffer(offers, index)`：再次校验选项、费用和能量，扣费、创建 Lv1 炮塔并写入完成记录。

3. `cancelRecruit(offers)`：写入取消记录，不扣费、不创建炮塔。

每次完成或取消都会生成 `RecruitRecord`，包含：



* `recordId`；

* `status`；

* `seed`；

* 三个选项类型；

* 选择索引和最终类型；

* 费用；

* 新炮塔 UID 或 `null`。

能量不足、选项非法、索引非法、费用不一致、创建失败等情况均返回失败结果，不产生扣费或炮塔。创建失败时已扣费用会回滚。

### 2.6 `TowerMergeSystem.ts`

合成前执行完整校验：



* 两个 UID 不能相同；

* 两个炮塔必须存在且未退休；

* 类型必须相同；

* 等级必须相同；

* Lv3 不能继续升级；

* 新等级必须存在。

校验通过后才提交：



1. 清空源炮塔占用的槽位；

2. 移除两个旧实例并把 UID 加入退休集合；

3. 生成新 UID；

4. 创建 Lv2/Lv3 实例并记录 `mergedFrom`；

5. 若源炮塔有部署位，则把新炮塔放回目标槽位。

槽位继承规则：



* 两个都在库存：新炮塔进入库存；

* 第一个源炮塔已部署：保留第一个源炮塔的槽位；

* 第一个在库存、第二个已部署：保留第二个源炮塔的槽位；

* 两个都已部署：保留第一个参数所在槽位，另一个槽位释放。

失败分支在任何状态修改前返回，因此不会出现只清空槽位、只删除旧塔或只扣费的半成品状态。

### 2.7 `V2FeatureFlags.ts`

开关分为：



```
interface V2FeatureFlags {
    domain: boolean;
    battle: boolean;
    ui: boolean;
}
```

默认全部为 `false`。支持显式来源：



* URL：`v2=1`、`v2Domain=1`、`v2Battle=1`、`v2Ui=1`；

* localStorage：`tance_v2_enabled=1`；

* 全局变量：`window.__TANCE_V2_ENABLED__`；

* 环境变量：`TANCE_V2_DOMAIN`、`TANCE_V2_BATTLE`、`TANCE_V2_UI`。

显式 `v2=1` 只打开领域层；战斗和 UI 仍需独立开关，避免未完成模块被接入。



***

## 3. 核心数据结构

### 3.1 炮塔实例



```
interface TowerInstance {
    uid: string;
    typeId: 'rapid' | 'heavy' | 'scatter';
    level: 1 | 2 | 3;
    mergedFrom?: readonly string[];
}
```

UID 格式为：



```
tower-0001
tower-0002
```

UID 单调递增；炮塔被合成移除后进入 `retiredUids`，不会被新炮塔复用。

### 3.2 部署槽



```
class TowerSlot {
    readonly slotId: string;
    towerUid: string | null;

    get occupied(): boolean {
        return this.towerUid !== null;
    }
}
```

对外快照为：



```
interface TowerSlotSnapshot {
    slotId: string;
    towerUid: string | null;
    occupied: boolean;
}
```

`occupied` 是由 `towerUid` 派生的 getter / 快照字段，不是另一份可写状态。

### 3.3 炮塔位置



```
type TowerLocation =
    | { kind: 'inventory' }
    | { kind: 'slot'; slotId: string };
```

库存和已部署状态都通过该位置模型查询，而不是维护两份炮塔数组。

### 3.4 招募记录



```
interface RecruitRecord {
    recordId: string;
    status: 'completed' | 'cancelled';
    seed: number;
    offers: readonly TowerTypeId[];
    selectedIndex: number | null;
    selectedTypeId: TowerTypeId | null;
    cost: number | null;
    towerUid: string | null;
}
```

### 3.5 合成结果

成功结果包含：



```
interface TowerMergeResult {
    ok: true;
    newTower: TowerInstance;
    targetSlotId: string | null;
    freedSlotIds: string[];
    sourceUidA: string;
    sourceUidB: string;
}
```

失败结果包含明确原因：



```
type TowerMergeFailureReason =
    | 'same-tower'
    | 'tower-not-found'
    | 'different-type'
    | 'different-level'
    | 'max-level'
    | 'invalid-level'
    | 'commit-failed';
```



***

## 4. 随机种子实现

招募随机流独立于现有战斗 RNG：



```
const rng = createTowerRng(seed);
const recruitSystem = new TowerRecruitSystem(roster, seed, rng);
```

`createTowerRng()` 使用 Mulberry32：



```
state = (state + 0x6d2b79f5) | 0;
```

测试固定种子为 `20261229`，并另外使用 `777`、`424242` 验证：



* 相同种子生成相同选项；

* 相同选择生成相同类型、费用和 UID 序列；

* 完整招募、部署、合成流程快照可复现；

* 测试中的自定义 `TowerRng` 可强制重复类型，用于验证重复炮塔和混合合成。

本轮没有把招募 RNG 接入 `BattleSimulation`，因此不会改变暴击、技能、敌人出生或 C 组实验随机流。



***

## 5. 测试结果

### 5.1 执行命令



```
npm run typecheck
npm run build:test
node --test ".test-build/tests/towerV2Domain.test.js"
```

### 5.2 结果



* `npm run typecheck`：通过，退出码 0。

* `npm run build:test`：通过，退出码 0。

* `node --test ".test-build/tests/towerV2Domain.test.js"`：



```
tests 17
suites 1
pass 17
fail 0
cancelled 0
skipped 0
```

测试覆盖：



1. 固定种子随机结果复现；

2. 能量充足 / 不足；

3. 招募费用正确扣除；

4. 取消招募不扣费；

5. 三选一选项有效；

6. 重复炮塔进入库存；

7. UID 唯一且销毁后不复用；

8. 三个部署位占用和释放；

9. 重复部署、占用槽位、无效炮塔被拒绝；

10. 不同类型不能合成；

11. 不同等级不能合成；

12. Lv3 不能继续合成；

13. 库存与已部署混合合成及槽位继承；

14. 合成失败不改变原始数据；

15. 合成后旧 UID 失效、新 UID 有效；

16. 固定种子完整招募 — 部署 — 合成流程复现；

17. v2 开关默认关闭且显式参数可打开。

### 5.3 全量测试说明

本轮只新增领域模块和专项测试，没有修改任何既有源码。已通过生产 TypeScript 检查、测试工程编译和 v2 专项测试。

本轮没有重新执行完整 `npm test`；因此报告不声称全量既有测试已在本轮重新跑完。下一轮接入战斗内核或 `GameManager` 时，应重新执行完整测试。



***

## 6. 是否影响旧模式

**不影响正式游戏模式。**

原因：



* 没有修改 `GameManager`、`BattleSimulation`、敌人、子弹、技能、镜面、波次、结算、存档或 UI；

* 新模块没有被正式入口 import 或执行；

* `V2FeatureFlags` 默认全部关闭；

* 新文件不依赖 Cocos `cc`，也不依赖浏览器 DOM；

* 没有新增第三方依赖。

当前 v2 领域层只能通过测试或后续开发者显式接线使用，玩家在正式预览中看不到招募、部署或合成入口。



***

## 7. 当前未实现的功能

以下内容按任务边界明确未做：



1. 真实炮塔攻击、射程、索敌、冷却、弹道和伤害；

2. 三种炮塔 Lv2/Lv3 的实际战斗行为；

3. 部署位坐标、路径距离、射程覆盖和遮挡校验；

4. 招募 UI、库存 UI、部署模式、合成面板和交互反馈；

5. 能量产出、击杀奖励、波次奖励和经济平衡；

6. 炮塔持久化、局外成长、图鉴、保底、稀有度和广告刷新；

7. 炮塔节点、对象池、开火动画、合成特效和音效；

8. 多炮塔子弹来源字段、逐塔伤害统计和战斗 trace；

9. `GameManager` 与 v2 领域层的运行时接线；

10. 浏览器真机、触屏和移动端布局验证。

当前费用、等级描述和槽位数量均是第一版领域原型数据，不代表数值平衡结论。



***

## 8. 下一阶段多炮塔战斗内核需要的接口

建议下一轮在不重写敌人、路径、波次、碰撞和结算的前提下，补齐以下接口。

### 8.1 炮塔运行时



```
interface TowerRuntime {
    uid: string;
    typeId: TowerTypeId;
    level: TowerLevel;
    slotId: string;
    cooldownSec: number;
    aimAngleDeg: number;
    targetEnemyId: number | null;
}
```

需要支持：



* 每塔独立冷却；

* 每塔当前目标和瞄准角度；

* 合成后等级、冷却和目标的安全继承策略；

* 暂停、波次切换和大 dt 补发的确定性处理。

### 8.2 子弹来源与攻击参数

现有 `InternalBullet` 建议扩展：



```
sourceTowerId: string | null;
sourceTowerType: TowerTypeId | 'main';
sourceTowerLevel: TowerLevel | 0;
damageKind: 'direct' | 'aoe' | 'chain' | 'split' | 'reflect';
```

发射参数应从 `TowerConfig`/ 等级行为生成，而不是继续只读取全局 `SkillModifiers`。合成前已经飞行的子弹应保留发射时的来源、伤害和等级快照，不随合成后新炮塔属性变化。

### 8.3 索敌与射程

需要新增目标选择接口，例如：



```
selectTarget(
    tower: TowerRuntime,
    enemies: readonly EnemyState[],
): EnemyState | null;
```

第一版可采用 “射程内剩余路径最短 / 最接近终点” 的策略，并复用 `PathGeometry.getRemainingPathLength()`。射程、炮弹寿命和实际移动距离需要统一口径。

### 8.4 部署位几何

`TowerLayoutConfig` 后续需要增加：



```
interface TowerSlotLayout {
    slotId: string;
    x: number;
    y: number;
    range: number;
}
```

坐标必须通过路径距离、敌人半径、道路视觉宽度、炮塔占地和射程覆盖验证，不能直接把三个 ID 扩展成未经校验的战场坐标。

### 8.5 战斗更新入口

建议在 `BattleSimulation` 中增加默认关闭的 v2 模式，并让 `TowerCombatSystem` 负责：



```
update(dt: number, enemies: readonly EnemyState[]): TowerFireRequest[];
```

`BattleSimulation` 仍负责子弹推进、碰撞、伤害、击杀、漏怪和结算。旧单塔路径和 C 组实验路径应继续由开关隔离。

### 8.6 事件与统计

需要把以下事件接入现有 trace / 统计体系：



* `tower_recruited`；

* `tower_deployed`；

* `tower_retrieved`；

* `tower_merged`；

* `tower_fired`；

* `tower_hit`；

* `tower_damage`；

* `tower_kill`。

至少能按 `sourceTowerId`、类型、等级、槽位和合成前后统计命中、伤害、击杀、漏怪和能量消耗。

### 8.7 运行时接线

下一轮若接入 `GameManager`，应：



* 默认仍关闭 v2；

* 只在显式 `v2=1` 时创建 v2 战斗系统和 UI；

* 不改变正式入口、旧技能弹窗、存档和结算；

* 完成浏览器真实交互验证；

* 单独记录真人操作与脚本自动化的区别。



***

## 9. 交付结论

第一轮已完成任务书要求的领域层：



* v2 开关默认关闭；

* 三种炮塔和 Lv1–Lv3 配置；

* 独立种子 RNG；

* 能量、招募、取消和招募记录；

* 唯一 UID 和退休机制；

* 三个部署位及部署 / 收回；

* 库存与部署单一数据源；

* 同类型、同等级合成和库存 / 部署混合合成；

* 合成失败原子性；

* 17 个自动化测试全部通过；

* 生产类型检查和测试工程编译通过。

本轮没有修改既有战斗、入口、存档、UI 或正式数值，也没有接入真实战斗。完成后停止，等待负责人审查并决定是否进入第二阶段多炮塔战斗内核。