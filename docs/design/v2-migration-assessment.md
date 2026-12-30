# 《弹射防线》2.0 改造评估报告

> 评估日期：2026-12-29  
> 评估范围：当前 `C:\Users\EDY\Desktop\wxgame-base` 的战斗、配置、UI、存档、测试与设计文档  
> 本次性质：**只读代码审查与迁移方案设计**。未修改游戏代码、配置、素材、存档、测试或正式玩法；仅新增本报告。  
> 目标方向：从“单镜反射弹道塔防”评估增量改造为“随机构筑 + 炮塔合成 + 弹道策略”的 Roguelike 塔防。

---

## 0. 结论速览

1. **适合增量改造，但不适合直接把招募/合成塞进现有 `BattleSimulation` 主循环。**  
   敌人、路径、波次、碰撞、伤害、击杀、漏怪、结算、子弹对象池和基础特效可以复用；但现有发射模型是“一座主塔 + 全局技能修正 + 固定角度”，需要先抽出**炮塔实例、发射参数、目标选择和子弹来源**。

2. **不需要推倒重写战斗系统，但需要一次小规模战斗内核提取。**  
   建议先新增纯 TS 的炮塔/招募/合成领域层和 `TowerCombatSystem`，再让 `BattleSimulation` 只负责敌人移动、子弹推进、碰撞、伤害和结算。这样可以保留现有 C 组实验、弹道归因和确定性测试。

3. **第一阶段最小可玩闭环应是：**  
   能量零件 → 三选一招募 → 放入 6 个固定部署位 → 同类型同等级合成 → 炮塔自动攻击 → 击杀/漏怪/结算继续运行。  
   主炮保留，并增加直接瞄准；中央镜面在 v2 实验模式中停用或降级为可选模块，而不是删除。

4. **第一阶段建议先做三种机制差异明确的炮塔：**  
   - 连射：高频、低单发伤害、多弹/连击；
   - 散射：一次多发、扇形覆盖；
   - 重炮：低频、高伤害、范围伤害。  
   穿透炮塔可作为第二阶段，因为它与现有 `pierceLeft`、分裂和技能机制重叠较多。

5. **最大技术风险：**  
   子弹没有 `sourceTowerId/sourceTowerType/sourceLevel`，技能修正和暴击/穿透/分裂/爆炸/连锁全部是全局 `SkillModifiers`。多炮塔、合成升级和炮塔专属模块必须先解决来源与参数隔离，否则会出现“升级一座塔，所有塔和旧子弹一起变强”的问题。

6. **最大玩法风险：**  
   玩家可能仍只做招募点击，或主炮台手动瞄准抢占全部操作注意力，导致部署、合成和目标取舍变成旁观者流程。六个部署位和敌人路径是否形成有效射程覆盖，也必须用真实模拟和真人测试验证，不能只靠静态截图判断。

7. **应暂时冻结：**  
   中央镜面强制反射、C 组自动调角实验、波次技能三选一弹窗、永久升级/金币存档扩展、第二面镜子、复杂抽卡保底、局外成长、广告接入和大量新美术。上述功能保留代码与开关，但不进入 v2 第一阶段主路径。

---

# 1. 当前项目真实状态

## 1.1 技术栈与运行形态

- Cocos Creator `3.8.8`，TypeScript，微信小游戏方向。
- 设计分辨率为 `960×640`，横屏；见 `assets/scripts/core/BattlefieldConfig.ts` 的 `DEFAULT_BATTLEFIELD`。
- 战斗逻辑主要在 `assets/scripts/battle/BattleSimulation.ts`，Cocos 节点、对象池、输入和 UI 同步在 `assets/scripts/core/GameManager.ts`。
- 纯逻辑测试位于 `tests/`，当前有约 29 个测试文件。最近一次完整测试记录为 **529 通过 / 0 失败**，但本次只读审查没有重新执行全量测试；该数字来自 2026-12-29 真人原型轮的测试输出。
- 浏览器预览地址为 `http://localhost:7456/`，此前已验证鼠标/指针事件、Cocos 坐标、面板和固定步长战斗推进。

## 1.2 已实现的核心战斗功能

### 1.2.1 单主炮自动发射

`BattleSimulation` 内部维护：

```ts
private tower: TowerPlacement;
private fireTimer = 0;
private bullets: InternalBullet[];
private mirrors: MirrorPlacement[];
```

默认炮塔位置和角度在 `BattlefieldConfig.ts`：

```ts
tower: { x: -360, y: 0, angleDeg: 0, barrelLength: 40 }
```

`BattleSimulation.simulate()` 每帧累计 `fireTimer`，达到 `getFireInterval()` 后调用 `fireVolley()`。`fireVolley()` 使用：

- `this.tower.angle`；
- `this.derived.attack`；
- `this.modifiers`；
- 随机暴击；
- 散射偏移；
- 子弹寿命、反弹、穿透、分裂、回旋等字段。

因此，**主炮在没有镜子时也会发射并可命中敌人**；镜子不是发射的必要条件，只是反射改变轨迹的可选碰撞体。

### 1.2.2 真实子弹、碰撞、伤害与击杀

子弹移动、出界、寿命、镜面反射、敌人碰撞、穿透、分裂、爆炸和连锁均在 `BattleSimulation.stepBullets()` 及 `CollisionManager` 中处理。

关键入口：

- `BattleSimulation.stepBullets(dt)`：推进子弹并处理碰撞；
- `BattleSimulation.applyDamage(...)`：统一扣血、伤害统计、trace 和死亡判定；
- `BattleSimulation.killEnemy(enemy)`：击杀数、金币、连击奖励、事件和特效；
- `BattleSimulation.stepEnemies(dt)`：沿路径移动、到达终点扣生命并触发失败；
- `CollisionManager.findFirstBulletHit(...)`、`findAoeTargets(...)`、`findChainTargets(...)`：碰撞与范围/连锁目标查询。

敌人移动使用路径点和剩余路径长度；到达终点后按 `EnemyConfig.damage` 扣生命，生命归零触发 `battleLose`。

### 1.2.3 敌人、波次与关卡

- 敌人配置在 `ConfigManager.ts` 的 `GameConfig.enemies`，包含 `normal/fast/armored/boss`。
- 波次由 `WaveManager` 管理，`WaveSpawnEvent` 携带敌人类型、HP 缩放、速度缩放和出生时间。
- 关卡配置在 `assets/scripts/core/LevelConfig.ts`，包含 5 个关卡的路径、敌人、波次、奖励等。
- `BattleSimulation.completeCurrentWave()` 在敌人清空后推进波次、清空残留子弹、重置 `fireTimer`，并按条件进入技能选择或波间间隔。

当前敌人路径为 `BattlefieldConfig.ts` 中的五段折线：

```text
(430,250) → (430,-90) → (0,-90) → (0,-290) → (-430,-290)
```

### 1.2.4 镜面与弹道预测

镜面默认位于 `(0,0)`、初始角度 `135°`。真实反射使用 `ReflectMath.circleVsMirror()`、`reflectVelocity()` 和法线推出。

预测相关代码：

- `BallisticPredictor.predictBallisticPath(...)`：纯几何路径预测；
- `BattleSimulation.predictNextTrajectory()`：基于当前主炮、镜子、子弹参数和技能修正生成下一发轨迹；
- `TrajectoryPreview`：单个 `Graphics` 节点复用绘制，支持拖动时更新、无操作淡出。

当前预测不做敌人命中模拟，也不支持多个发射源；它是几何轨迹预览，不是命中预测。

### 1.2.5 技能、连击、金币、生命与结算

技能配置在 `assets/scripts/skill/SkillConfig.ts`，当前包括：

- 多重射击；
- 暴击强化；
- 伤害强化；
- 射速强化；
- 穿透强化；
- 反弹强化；
- 爆炸；
- 连锁闪电；
- 分裂；
- 回旋弹；
- 反射伤害。

`SkillManager` 维护全局 `SkillModifiers`，`BattleSimulation.applySkill()` 在技能选择阶段应用。波次完成后，`shouldOfferSkillChoice(finished)` 控制每两波进入三选一。

连击由 `BattleSimulation.getComboKillGoldBonus()` 等逻辑处理，击杀金币、关卡通关金币和失败结算通过事件进入 `GameManager`，再由 `ResultUI` 展示。

### 1.2.6 持久化与局外升级

`SaveManager` 保存：

- 通关关卡；
- 持久金币；
- `attack/fireSpeed/life` 三项永久升级；
- 累计击杀、最高关卡、设置和新手引导状态。

`UpgradeManager` 提供三项局外升级的等级、价格和派生属性。

**当前没有“能量零件”货币。** `BattlefieldArt.ts` 中的 `energy_crystal`、`energy_canister` 只是场景装饰资源；`SaveData` 也没有零件、炮塔图鉴、炮塔库存或合成等级字段。

### 1.2.7 UI 与开发实验面板

正式 UI 包括：

- `MainUI`：主菜单、关卡选择、局外升级；
- `BattleUI`：生命、波次、金币、暂停、技能入口等；
- `SkillUI`：技能三选一卡片；
- `ResultUI`：胜负、金币和复活/翻倍等结算。

最近新增的真人操作原型位于：

- `assets/scripts/experimental/HumanPlaytest.ts`
- `assets/scripts/experimental/HumanPlaytestPanel.ts`

它由 URL 参数、`window.__TANCE_HUMAN_PLAYTEST__` 或 localStorage 显式开启，默认不影响正式流程。该实验包含固定出生场景、操作归因和数据导出，但**不是炮塔招募/部署/合成系统**。

### 1.2.8 资源与占位美术

现有炮塔资源主要是：

- `assets/towers/tower_basic.png`
- `assets/resources/textures/towers/tower_basic.png`
- `assets/animations/tower_fire/` 四帧开火动画。

`AssetProvider` 支持 `towers/mirrors/enemies/bullets/effects` 分类；资源缺失时，`Tower`、`Bullet`、`Enemy` 等组件会用 `Graphics` 程序化绘制占位。

因此 v2 原型可以先用颜色、圆形/方块、等级数字和现有 `tower_basic` 做占位，不需要先产出大量新美术。

## 1.3 部分实现或实验性能力

| 能力 | 当前状态 | 对 v2 的意义 |
| --- | --- | --- |
| 直接瞄准主炮 | 仿真层有 `tower.angle`，但没有公开的玩家瞄准接口；当前输入只调用 `setMirrorAngle()`。 | 可新增 `setTowerAimAngle()` / `aimTowerAt()`，但不能把“引擎支持角度”误写成“玩家已经能直接瞄准”。 |
| 多目标威胁选择 | `ThreatStrategyExperiment.ts` 的 `ThreatController` 能评估敌人 ETA、候选角度和威胁分，并调用 `sim.setMirrorAngle()`。 | 可复用 ETA、路径剩余长度、敌人选择思路，但它与中央镜面和 C 组实验耦合，不能直接当作炮塔索敌系统。 |
| 爆炸/连锁目标 | `findAoeTargets()`、`findChainTargets()` 已存在。 | 重炮 AoE、未来连锁模块可复用目标查询，但触发参数目前来自全局技能和子弹字段。 |
| 固定出生与场景实验 | `BattleSimulation.startExperimentalManualScenario()`、`spawnEnemyAt()` 已支持跳过波次和技能弹窗。 | 可作为 v2 固定种子/固定出生的原型测试入口，但需要新增炮塔状态和数据断言。 |
| 逐发弹道归因 | `ProjectileAttributionCollector`、trace 事件和 CSV 导出已存在。 | 多炮塔上线后可扩展 `sourceTowerId`，用于验证每个炮塔的命中、伤害和合成收益。 |
| 浏览器自动化 | 已能通过 CDP 真实鼠标事件、固定步长推进、截图和本地接收器落盘。 | 可用于 v2 原型冒烟，但脚本操作仍不能替代真人玩法验证。 |

## 1.4 尚未实现的功能

在当前生产代码中未发现以下系统：

- 能量零件产出、消耗或商店；
- 三选一随机招募；
- 炮塔库存、重复炮塔、炮塔实例 UID；
- 同类型同等级合成；
- 六个固定部署位和部署合法性校验；
- 辅助炮塔类型、等级行为、射程和独立冷却；
- 炮塔来源 ID、炮塔专属伤害/穿透/分裂/爆炸参数；
- 多炮塔渲染、对象池、点击选择、拖动部署或合成 UI；
- 炮塔图鉴、局外炮塔成长、抽卡保底；
- 炮塔弹道模块装配。

全仓搜索 `recruit`、`deploy`、`merge`、`合成`、`招募`、`零件`、`towerType`、`TowerType` 等关键词，只命中广告、资源名、注释、经验说明或无关逻辑，没有形成正式玩法系统。

## 1.5 当前代码风险

1. **单一发射源。**  
   `fireVolley()` 只读取 `this.tower`、`this.derived` 和 `this.modifiers`。当前没有 `towerId`、`sourceTowerType`、`sourceLevel` 或每塔冷却。

2. **全局技能修正过深。**  
   `SkillManager.SkillModifiers` 影响所有子弹；若直接把炮塔等级也写进 `modifiers`，会出现多个炮塔共享同一套成长，且旧子弹也可能被后续技能修改。

3. **波次清理会重置战斗对象。**  
   `completeCurrentWave()` 会清空 `this.bullets`、重置 `fireTimer`。多炮塔后需要按炮塔保存冷却和运行时状态；是否保留跨波子弹也要重新定义。

4. **没有射程和索敌系统。**  
   当前主炮按固定角度持续发射，敌人命中由子弹几何碰撞决定。辅助炮塔需要“选择哪个敌人、朝哪里转、是否在射程内”的独立逻辑。

5. **部署位几何尚未验证。**  
   现有路径视觉宽度、转角平台、敌人半径和炮塔尺寸会影响占位。六个位置不能只凭地图空白放置，必须校验道路遮挡、敌人半径、炮塔占地和射程覆盖。

6. **输入链路目前围绕镜面。**  
   `GameManager.onBattleTouchStart/Move/End` 在战斗根节点监听触摸，核心拖动状态用于镜面旋转；预测线也只服务当前主炮。新增主炮瞄准、部署、合成、UI 点击时，必须处理触摸冲突和模态拦截。

7. **UI 状态机偏窄。**  
   `GameManager` 已有 `Boot/MainMenu/Battle/SkillSelect/Paused/Result` 等状态，`BattleSimulation` 也有 `preparing/spawning/clearing/interval/skill_select/won/lost`。招募和部署可以先通过暂停 + 独立覆盖层实现，但不能在不处理暂停、波次计时和触摸穿透的情况下直接叠加。

8. **存档版本与经济口径。**  
   `SaveData.version = 1`，持久金币和局内 `battleGold` 分离。若第一阶段把能量零件写入存档或与金币混用，需要同步处理存档校验、奖励、失败结算和旧存档兼容。

9. **自动化测试主要覆盖纯逻辑。**  
   已有大量战斗、技能、模拟、归因和真人实验测试，但没有真实玩家操作、触屏、移动端布局和长期局内经济平衡测试。

---

# 2. 新旧玩法差异

## 2.1 当前玩法的主要问题

当前核心循环是：

```text
观察敌人路径与位置
→ 拖动中央镜面改变反射角
→ 子弹反弹/穿透/分裂/爆炸/连锁
→ 击杀、金币、连击
→ 每两波技能三选一
```

它的优点是几何反馈明确、弹道有策略性、确定性模拟和归因体系较完整。但作为 Roguelike 塔防，它有几个结构性限制：

1. **玩家决策集中在一个角度和一个镜面。**  
   技能选择可以改变子弹机制，但不能形成多个独立防御单位之间的组合。

2. **成长主要是全局数值和技能效果。**  
   玩家缺少“我获得了一座新塔、我把两座塔合成、我的阵容发生变化”的实体构筑反馈。

3. **敌人路径与单炮覆盖存在天然约束。**  
   早期实验已经显示，部分快速敌人在最后受伤时没有可击杀角度，或需要更早调整；这说明操作窗口和单镜几何可能限制可玩性。该结论仍需真人测试确认，不能仅凭自动模拟断定“镜面玩法失败”。

4. **重复游玩的构筑多样性不足。**  
   技能池能形成流派，但没有炮塔类型、部署位置、合成等级和阵容协同作为第二层随机成长。

5. **玩家可能在后期陷入机械调角。**  
   当多敌人、多路径和连续出生叠加时，单镜无法同时服务多个目标；这正是新方案希望通过多炮塔和部署组合缓解的问题。

## 2.2 新方案解决的问题

新循环：

```text
战斗获得能量零件
→ 三选一招募炮塔
→ 部署到固定位置
→ 同类型同等级合成
→ 炮塔自动攻击
→ 炮塔组合/弹道模块形成流派
→ 击败更强敌人和 Boss
```

它能提供：

- 每局随机招募带来的构筑变化；
- 部署位置和射程覆盖带来的空间策略；
- 重复炮塔合成带来的明确成长目标；
- 不同攻击机制带来的阵容差异；
- 玩家通过资源分配、选卡、布阵和合成影响战斗结果；
- 后续弹道模块可以作为炮塔专属能力，而不是所有子弹共享一个镜面。

## 2.3 新方案可能产生的新问题

1. **随机招募可能导致阵容不可用。**  
   如果关键炮塔长期不出、费用过高或合成规则不清晰，玩家会感到随机惩罚。第一阶段可以不做保底，但必须记录招募序列、费用和重复率。

2. **六个部署位可能变成伪选择。**  
   如果所有位置射程相近、只有一个最优位，或者某些位置完全无法覆盖路径，部署决策会退化。

3. **合成可能只提高数值，不改变行为。**  
   若 Lv2/Lv3 只是伤害和攻速增长，玩家不会感到“解锁新机制”。Lv3 必须有可观察的攻击行为变化。

4. **自动战斗可能让玩家变成旁观者。**  
   如果招募、部署、合成都在波次间完成，而战斗中没有需要处理的威胁，玩家可能只在弹窗时点击。需要让资源产出、招募时机、部署调整和主炮瞄准产生持续参与。

5. **主炮手动瞄准可能与炮塔管理冲突。**  
   玩家如果每帧都要拖动主炮，就无法观察招募、合成和双目标竞争；如果主炮完全自动，则“直接瞄准”的操作价值又会减弱。

6. **炮塔数量增加后性能和可读性下降。**  
   多座塔、多发子弹、AoE、连锁、爆炸和特效会同时出现。必须复用对象池、限制同屏子弹和特效，并避免遮挡路径与部署位。

7. **现有路径可能不适合六塔布局。**  
   当前路径是单条长折线，而不是多入口或环形路径。固定槽位能否覆盖所有路段、Boss 路径和快速敌人，需要几何覆盖与模拟验证。

8. **技能三选一可能打断新循环。**  
   每两波的技能弹窗会暂停战斗，如果同时要求玩家招募、部署和合成，交互会互相竞争。v2 第一阶段建议先隔离或暂停旧技能弹窗，后续再把技能改造成炮塔模块。

9. **经济系统可能双轨混乱。**  
   现有金币用于局外永久升级，新能量零件用于局内招募。如果 HUD、结算、复活、广告翻倍和存档继续围绕金币设计，玩家可能不清楚两种资源的区别。

---

# 3. 技术改造方案

## 3.1 总体架构建议

不要把所有新逻辑直接写进 `BattleSimulation`。建议分成三层：

```text
表现层：GameManager / V2HUD / 部署位视图 / 炮塔视图
领域层：TowerConfig、TowerRoster、RecruitSystem、MergeSystem、TowerLayout
战斗层：TowerCombatSystem、BattleSimulation、Bullet、Enemy、Collision
```

职责划分：

- **领域层**：不依赖 Cocos，不依赖 `cc`，可在 Node 测试中验证。负责炮塔类型、等级、费用、随机招募、库存、部署、合成和能量。
- **战斗层**：负责炮塔冷却、索敌、瞄准、生成子弹、敌人移动、碰撞、伤害和结算。
- **表现层**：负责节点创建、对象池、HUD、触摸、面板和动画；不保存权威战斗规则。

`BattleSimulation` 仍然是战斗权威和事件源，但建议把“发射参数构造”从 `fireVolley()` 中提取为纯函数或 `ProjectileFactory`，并新增 `TowerCombatSystem` 管理多塔计时和索敌。

## 3.2 模块复用关系

| 现有模块 | v2 处理建议 | 依据 |
| --- | --- | --- |
| 主炮 | **保留为默认主塔**，增加直接瞄准接口；自动发射、开火动画和子弹对象池继续使用。 | `BattleSimulation.tower`、`fireVolley()`、`Tower` 组件、`GameManager` 子弹对象池。 |
| 中央镜面 | **从必需机制降级为可选模块/实验开关**。v2 原型可关闭镜面碰撞和镜面输入，但不删除代码与资源。 | `mirrors`、`circleVsMirror()`、`onBattleTouchMove()`、`setMirrorAngle()`。 |
| 弹道预测 | 第一阶段只继续支持主炮；多炮塔预测可在第二阶段按源扩展。纯几何函数 `predictBallisticPath()` 可复用。 | `BallisticPredictor.predictBallisticPath()`、`TrajectoryPreview`。 |
| 子弹系统 | 复用移动、碰撞、寿命、穿透、反射、分裂、爆炸和连锁；但增加来源字段和每塔攻击参数。 | `InternalBullet`、`stepBullets()`、`CollisionManager`。 |
| 敌人系统 | 原样复用敌人配置、移动、半径、HP、速度、漏怪和死亡结算。 | `EnemyState`、`stepEnemies()`、`applyDamage()`、`killEnemy()`。 |
| 波次系统 | 第一阶段复用现有波次、出生事件和清场判定；v2 招募可在波间或暂停时进行。 | `WaveManager`、`completeCurrentWave()`。 |
| 技能系统 | 第一阶段建议在 v2 开关下暂停旧三选一，避免全局技能干扰炮塔差异；后续把穿透/分裂/爆炸/连锁转为炮塔模块。 | `SkillManager`、`SkillConfig`、`shouldOfferSkillChoice()`。 |
| 连击系统 | 暂时保留；但连击金币奖励可继续作为局内资源来源之一。 | `getComboKillGoldBonus()`、`combo` 状态。 |
| 结算系统 | 保留生命、漏怪、胜负、通关奖励和失败流程；v2 数据可额外记录炮塔阵容、合成次数和能量消耗。 | `battleWin/battleLose`、`ResultUI`。 |
| UI | 不强行改旧 `BattleUI`；新增独立 v2 HUD、招募卡、部署/合成面板，降低回归风险。 | `BattleUI`、`SkillUI`、`GameManager` UI 创建段。 |
| 存档 | 第一阶段不持久化局内炮塔和能量；`SaveData.version` 保持 1。局外炮塔成长后续再做版本迁移。 | `SaveManager`、`SaveData`。 |
| 确定性测试 | 新增纯 TS 测试，固定随机种子验证招募、费用、部署、合成、冷却、来源伤害和快照一致性。 | 现有 Node test、`createRng`/独立随机流模式。 |
| 浏览器验证 | 复用 CDP、截图、本地数据接收和固定步长推进；但脚本操作不能替代真人体验。 | `20261229-human-playtest` 工具链。 |

## 3.3 新增核心数据结构

建议新增 `assets/scripts/battle/TowerConfig.ts`，至少包含：

```ts
export type TowerTypeId = 'rapid' | 'cannon' | 'scatter' | 'pierce';
export type TowerLevel = 1 | 2 | 3;

export interface TowerAttackProfile {
  damage: number;
  fireIntervalSec: number;
  projectileSpeed: number;
  projectileRadius: number;
  range: number;
  projectileLifetimeSec: number;
  pelletCount: number;
  spreadDeg: number;
  pierceLeft: number;
  bounceLeft: number;
  aoeRadius: number;
  chainCount: number;
  critChance: number;
  critMultiplier: number;
}

export interface TowerLevelDef {
  level: TowerLevel;
  stats: Partial<TowerAttackProfile>;
  behavior: 'basic' | 'enhanced' | 'special';
  behaviorId: string;
  description: string;
}

export interface TowerTypeDef {
  id: TowerTypeId;
  name: string;
  color: string;
  cost: number;
  levels: Record<TowerLevel, TowerLevelDef>;
}
```

炮塔实例和库存建议：

```ts
export interface TowerInstance {
  uid: string;
  typeId: TowerTypeId;
  level: TowerLevel;
  slotId: string | null;
  acquiredAtSec: number;
  mergedFrom?: string[];
}

export interface TowerSlot {
  id: string;
  x: number;
  y: number;
  allowedTypes?: TowerTypeId[];
  occupiedByUid: string | null;
}

export interface RecruitOffer {
  offerId: string;
  typeId: TowerTypeId;
  cost: number;
}

export interface TowerRoster {
  inventory: TowerInstance[];
  deployed: TowerInstance[];
  slots: TowerSlot[];
  energy: number;
}
```

合成结果：

```ts
export interface MergeResult {
  ok: boolean;
  reason?: 'not-same-type' | 'not-same-level' | 'max-level' | 'missing-source';
  consumedUids: string[];
  resultUid?: string;
  result?: TowerInstance;
}
```

`BattleSimulation` 内部子弹需要增加来源字段：

```ts
sourceTowerId: string | null;
sourceTowerType: TowerTypeId | 'main';
sourceTowerLevel: TowerLevel | 0;
damageKind: 'direct' | 'aoe' | 'chain' | 'split' | 'reflect';
maxTravelDistance?: number;
```

`BulletState` 也应暴露这些字段，便于渲染、统计、弹道归因和测试。现有子弹的 `damage`、`pierceLeft`、`bouncesLeft`、`isCrit`、`isSplit`、`hitIds` 等可以继续复用。

## 3.4 炮塔战斗系统

建议新增 `TowerCombatSystem`，职责：

1. 保存每个炮塔的运行时冷却、当前目标、瞄准角度和发射累计时间；
2. 根据 `range`、敌人位置、路径进度和索敌策略选择目标；
3. 计算炮口位置、角度、弹幕数量、散射角和初始速度；
4. 调用 `BattleSimulation.spawnProjectile(...)` 或新的 `ProjectileFactory`；
5. 处理炮塔等级行为，例如：
   - `rapid`：高速连发，Lv2 双发，Lv3 三发扇形/短时高射速；
   - `cannon`：单发高伤，Lv2 范围伤害，Lv3 更大范围或额外爆炸；
   - `scatter`：多发扇形，Lv2 增加弹丸，Lv3 增加穿透或散射覆盖；
   - `pierce`：连续命中，Lv2/Lv3 提升穿透数和伤害。

索敌第一版可采用“射程内剩余路径最短/最靠近终点的敌人”，即最危险目标。现有 `ThreatController` 的 ETA 计算可作为算法参考，但不应直接调用其镜面角度写入。

炮塔瞄准可以在每个 `sim.update()` 中更新，而不是依赖玩家拖动；主炮则保留玩家手动角度，并且在没有手动输入时保持最后角度。

## 3.5 能量与招募

第一阶段建议使用独立的局内能量：

```ts
energyParts: number;
```

获取方式：

- 击杀普通/快速/重甲/Boss 敌人；
- 波次清空奖励；
- 可选连击加成。

不要在第一阶段把它写入 `SaveData.gold`。现有持久金币和局内 `battleGold` 可以继续保留，避免破坏结算、广告翻倍和存档测试。HUD 上明确显示“能量零件”，旧金币可在 v2 原型中弱化或隐藏。

招募规则：

- 每次消耗固定或随次数递增的能量；
- 从炮塔类型池中随机 3 个 offer；
- 第一阶段不做保底、不做稀有度；
- 允许重复类型；
- 选择后进入库存，或直接进入部署选择；
- 招募 RNG 必须独立于战斗暴击、技能和敌人出生 RNG，并记录 seed。

推荐交互：

```text
点击“招募”
→ 暂停战斗并弹出三选一
→ 选择炮塔
→ 进入部署模式
→ 点击空部署位
→ 炮塔落位并恢复战斗
```

如果玩家不想立即部署，也可以先进入底部库存；但第一阶段为了减少状态分支，可让“选择后必须部署到空位或取消并返还”。需要在实现前明确取消是否返还能量。建议第一版：选择后未部署可保留在库存，不自动退款；取消部署不消耗额外资源，已消耗的招募费用不返还。

## 3.6 六个部署位

部署位应新增到独立配置，例如 `assets/scripts/battle/TowerLayoutConfig.ts`，不要直接覆盖 `DEFAULT_BATTLEFIELD` 的正式路径和镜面。

槽位校验至少包含：

- 不与敌人路径中心线过近；
- 考虑敌人半径、道路视觉宽度和炮塔占地；
- 不遮挡敌人血条、子弹、预测线和 Boss；
- 每个槽位到主要路径段有合理射程；
- 槽位之间不重叠；
- 适配 960×640 设计分辨率和安全区。

当前路径右上到左下的折线使左上区域、右侧边缘和底部边缘的空间分布不均匀。**不建议在没有几何覆盖计算前直接拍六个坐标。** 第一阶段可先用候选槽位跑以下指标：

- 每个槽位到各路径段的最短距离；
- 射程内路径长度和敌人经过时间；
- 不同敌人速度下的可攻击窗口；
- 六个槽位之间的覆盖重叠；
- 炮塔射线是否被道路视觉或其他单位遮挡。

可复用 `PathGeometry.getRemainingPathLength()`、路径点和敌人当前位置进行计算。部署位只允许固定坐标，不支持自由拖拽。

## 3.7 合成

合成规则第一版：

- 两个相同 `typeId`；
- 两个相同 `level`；
- 最高 Lv3；
- 合成后保留其中一个槽位，另一个槽位清空；
- 库存中的重复炮塔也可与已部署炮塔合成；
- 合成时生成新 UID，旧实例从权威列表移除。

安全生命周期：

1. 校验两个实例；
2. 计算新等级和新属性；
3. 从 `TowerRoster` 移除旧 UID；
4. 保留目标槽位和新 UID；
5. 通知渲染层销毁旧炮塔节点、创建/升级新节点；
6. 已发射子弹不回滚、不修改来源快照，避免合成时改变飞行中子弹的伤害。

若炮塔正在播放开火动画，应允许动画自然结束或在节点销毁时清理；对象池回收必须移除旧 UID 绑定，避免错误复用。

Lv3 不能只改数值。建议：

| 类型 | Lv1 | Lv2 | Lv3 行为差异 |
| --- | --- | --- | --- |
| 连射 | 高频单发 | 双发或射速显著提升 | 三发短扇形/穿透弹，形成爆发窗口 |
| 重炮 | 低频高伤 | 小范围爆炸 | 更大 AoE、更高伤害或附带连锁目标 |
| 散射 | 3 发扇形 | 5 发扇形 | 7 发扇形并获得少量穿透/覆盖 |
| 穿透（第二阶段） | 命中 1 个 | 穿透更多目标 | 长距离贯穿或命中后分裂 |

具体数值只是占位，必须由固定种子模拟和真人测试调整，不能在评估阶段宣称平衡。

## 3.8 主炮直接瞄准

当前 `GameManager.onBattleTouchStart/Move/End()` 主要处理镜面拖动。v2 模式建议新增：

- 主炮命中区域：主炮塔节点或左侧固定热区；
- 拖动时计算世界坐标角度；
- 调用 `BattleSimulation.setTowerAimAngle(angleDeg)`；
- 同步 `Tower` 节点和预测线；
- 松手后保持角度；
- 不影响辅助炮塔的自动索敌。

为避免与部署位、招募卡和镜面冲突：

- 招募/部署/合成弹窗打开时，战场触摸不进入瞄准；
- 辅助炮塔点击用于选择/合成，不用于手动瞄准；
- v2 模式隐藏或禁用镜面拖动；
- 预测线第一阶段只显示主炮，辅助炮塔可在选中时显示射程/角度占位。

主炮自动连续发射保留。若玩家长时间不拖动，它保持最后角度；这与当前行为一致。是否在无操作时自动索敌，建议作为后续实验变量，而不是第一阶段默认加入。

## 3.9 弹道模块与技能迁移

现有技能可分为两类：

1. **全局战斗修正**：伤害、射速、暴击、生命；
2. **弹道行为**：穿透、反弹、分裂、爆炸、连锁、回旋、反射伤害。

v2 后续应把第二类逐步变成：

- 炮塔类型固有行为；
- 炮塔升级解锁；
- 可装配的弹道模块；
- 局内随机掉落或招募稀有度。

第一阶段不建议同时实现所有模块。可先让重炮使用爆炸参数、散射使用多发参数、穿透塔使用 `pierceLeft`，验证“炮塔来源 + 专属参数”的架构是否成立。旧 `SkillManager` 可在 v2 开关下不弹出，但其代码和测试保留。

## 3.10 状态、暂停与 UI

建议新增独立 v2 UI：

- 顶部：能量零件、波次、生命、漏怪；
- 底部：招募按钮、库存/已部署炮塔；
- 招募弹窗：三张炮塔卡、费用、类型说明、等级预览；
- 部署模式：六个槽位高亮、合法/非法反馈；
- 炮塔操作弹窗：等级、当前属性、合成候选、出售/回收（若需要）；
- 合成反馈：升级光效、Lv 数字变化和新行为提示。

状态处理优先使用现有暂停机制：

```text
打开招募/部署/合成面板
→ sim.pause() 或 v2 专用暂停
→ 停止敌人移动、炮塔射击和波次计时
→ 玩家完成选择
→ sim.resume()
```

但 `GameManager.update()` 当前仅在 `GameState.Battle` 时调用 `sim.update()`，而 `sim.pause()` 本身也会让 `update()` 提前返回。实现时必须保证：

- 暂停时不再推进波次、能量和敌人；
- 面板关闭后恢复；
- 技能选择、结算和广告回调不会与招募弹窗同时出现；
- 真机触摸不会穿透到战场。

---

# 4. 文件级修改清单

## 4.1 建议新增文件

| 文件 | 职责 |
| --- | --- |
| `assets/scripts/battle/TowerConfig.ts` | 炮塔类型、等级、攻击 profile、费用、占位数值和行为 ID。 |
| `assets/scripts/battle/TowerLayoutConfig.ts` | 六个固定部署位、槽位尺寸、距离约束和 v2 布局开关。 |
| `assets/scripts/battle/TowerRoster.ts` | 炮塔实例、库存、部署、能量、招募、合成等纯领域逻辑。 |
| `assets/scripts/battle/TowerTargeting.ts` | 射程、目标选择、路径进度/ETA、瞄准角度计算。 |
| `assets/scripts/battle/TowerCombatSystem.ts` | 每塔冷却、索敌、发射请求、等级行为和来源参数构造。 |
| `assets/scripts/battle/ProjectileFactory.ts` | 从炮塔 profile 构造子弹对象，隔离暴击、散射、穿透、AoE 等字段。 |
| `assets/scripts/ui/V2BattleHUD.ts` | 能量、招募按钮、库存和波次信息。 |
| `assets/scripts/ui/V2RecruitPanel.ts` | 三选一招募卡、费用和随机序列展示。 |
| `assets/scripts/ui/V2DeployPanel.ts` | 部署模式、槽位高亮和触摸反馈。 |
| `assets/scripts/ui/V2TowerActionPanel.ts` | 炮塔详情、合成候选、升级行为说明。 |
| `assets/scripts/render/TowerSlotView.ts` | 部署位底座、合法/非法状态和选中反馈。 |
| `tests/towerConfig.test.ts` | 配置完整性、等级递增、费用和行为 ID 唯一性。 |
| `tests/towerRoster.test.ts` | 招募扣费、重复炮塔、库存、部署、合成、满级和非法合成。 |
| `tests/towerTargeting.test.ts` | 射程过滤、最危险目标、角度计算和无目标分支。 |
| `tests/towerCombat.test.ts` | 多塔独立冷却、子弹来源、合成后旧子弹不改变、Lv3 行为参数。 |
| `tests/v2PrototypeDeterminism.test.ts` | 固定种子下招募、部署、战斗、能量和合成结果可复现。 |

## 4.2 建议修改文件

| 文件 | 修改内容 | 风险控制 |
| --- | --- | --- |
| `assets/scripts/battle/BattleSimulation.ts` | 增加能量、炮塔运行时列表、来源字段、每塔更新钩子、v2 模式和部署状态；保留旧单塔路径。 | 用 `experimentalV2` 开关隔离；旧测试必须继续通过。 |
| `assets/scripts/battle/BattleSimulation.ts` 的 `fireVolley()` | 从单塔硬编码改为可接收 `TowerFireRequest`，或把核心构造逻辑抽到 `ProjectileFactory`。 | 不改变旧模式默认伤害、间隔、暴击和散射结果。 |
| `assets/scripts/battle/BattleSimulation.ts` 的 `completeCurrentWave()` | 多塔冷却、波间清弹和能量奖励按 v2 规则处理；旧模式仍重置单塔 `fireTimer`。 | 避免影响现有 529 个测试中的波次行为。 |
| `assets/scripts/battle/BattleSimulation.ts` 的 `getRenderState()` | 输出炮塔实例、槽位、能量、招募状态和子弹来源。 | 渲染快照保持只读，不暴露可变 Set/Map。 |
| `assets/scripts/battle/Bullet.ts` 对应 `BulletState` | 增加来源类型、等级、伤害种类等展示字段；组件可用于颜色/图标/特效区分。 | 旧字段保持兼容，避免现有子弹渲染测试失效。 |
| `assets/scripts/core/GameManager.ts` | 创建 v2 层和 UI、处理招募/部署/合成/主炮瞄准、暂停恢复、炮塔节点池和数据同步。 | 所有新逻辑放在 v2 开关后；旧输入和 C 实验路径不删除。 |
| `assets/scripts/core/GameManager.ts` 的输入处理 | 增加主炮瞄准热区、槽位/炮塔点击和 UI 触摸拦截；保留镜面处理分支。 | 用命中区域和 `event.propagationStopped` 防止误触。 |
| `assets/scripts/core/GameManager.ts` 的渲染同步 | 从 `getRenderState()` 同步多炮塔、槽位、能量和子弹来源。 | 炮塔节点按 UID 复用，合成时销毁/重建要避免泄漏。 |
| `assets/scripts/ui/BattleUI.ts` | 可选：增加能量标签和招募按钮回调；若担心回归，优先由独立 `V2BattleHUD` 实现。 | 不直接改旧金币/波次布局，或仅在 v2 开关下显示新元素。 |
| `assets/scripts/core/ConfigManager.ts` | 若需要集中配置，可增加 v2 能量和招募默认值；也可放入新 `TowerConfig.ts`。 | 不修改现有 `tower/bullet/enemy/wave/skill` 数值。 |
| `assets/scripts/core/LevelConfig.ts` | 第一阶段建议不改路径、敌人和波次；若 v2 需要更适合多塔的波次，应另建实验关卡配置。 | 避免影响正式 5 关和现有测试。 |
| `assets/scripts/skill/SkillManager.ts` / `SkillConfig.ts` | 第一阶段可不改；仅在 v2 模式跳过技能弹窗。后续再把弹道技能拆成炮塔模块。 | 不删除旧技能，不改变旧模式的 `SkillModifiers`。 |
| `assets/scripts/render/TrajectoryPreview.ts` | 可选支持多发射源颜色/路径；第一阶段仍只绘制主炮。 | 避免一次改成多线渲染造成性能和遮挡问题。 |

## 4.3 建议不需要修改或仅做兼容扩展的文件

- `assets/scripts/battle/Enemy.ts`：敌人视图组件；
- `assets/scripts/battle/PathGeometry.ts`：路径长度和几何计算；
- `assets/scripts/battle/CollisionManager.ts`：命中、AoE、连锁查询；
- `assets/scripts/battle/ReflectMath.ts`：镜面几何；
- `assets/scripts/battle/WaveManager.ts`：波次生成和节奏；
- `assets/scripts/battle/EnemyStats.ts`、`BattleStats.ts`：伤害统计；
- `assets/scripts/battle/ProjectileAttribution.ts`：trace 事件结构，可扩展来源但不重写；
- `assets/scripts/core/SaveManager.ts`：第一阶段不持久化局内炮塔；
- `assets/scripts/progression/UpgradeManager.ts`：旧局外升级继续保留；
- `assets/scripts/ui/ResultUI.ts`：胜负流程复用；
- `assets/scripts/platform/WeChatAdapter.ts`：第一阶段不接广告；
- 现有敌人、路径、镜面、子弹和技能素材。

## 4.4 不建议在第一阶段做的改动

- 不把中央镜面物理删除；
- 不修改正式敌人 HP、速度、路径和 Boss；
- 不修改现有 C 组威胁策略评分；
- 不新增第二面镜子或三槽镜面；
- 不做自由坐标放置；
- 不做复杂抽卡保底、稀有度、图鉴和局外炮塔养成；
- 不接入广告、内购、云存档或新第三方依赖；
- 不做大规模美术重做；
- 不把所有技能一次性迁移成炮塔模块。

---

# 5. 第一阶段开发任务拆分

> 以下为实施顺序和验收标准，不是本轮已完成开发。每个任务都应在独立分支/开关后进行，并先补纯逻辑测试。

## T0：v2 实验开关与确定性骨架

- **目标**：隔离 v2 模式，保证正式入口和旧测试不受影响。
- **涉及文件**：`GameManager.ts`、新增 `V2FeatureFlags.ts` 或复用现有开关解析、测试。
- **前置条件**：无。
- **验收标准**：
  - 未开启 v2 时，正式流程与当前一致；
  - 开启后可进入固定种子 v2 战斗；
  - 随机种子、战斗时间、招募序列可复现；
  - 不自动开启新 UI 或修改默认数值。
- **测试要求**：开关解析、默认关闭、固定种子输出一致。
- **风险**：开关散落、旧流程被误改。

## T1：炮塔配置、能量与招募领域逻辑

- **目标**：实现费用、三选一、随机序列、能量扣费和重复炮塔库存。
- **涉及文件**：`TowerConfig.ts`、`TowerRoster.ts`、`tests/towerConfig.test.ts`、`tests/towerRoster.test.ts`。
- **前置条件**：T0。
- **验收标准**：
  - 每次招募消耗正确能量；
  - 每次返回 3 个 offer；
  - 固定种子下 offer 序列一致；
  - 重复类型进入库存；
  - 能量不足不能招募；
  - 招募取消不产生非法实例。
- **测试要求**：扣费、不足、重复、种子复现、库存边界。
- **风险**：随机流与战斗 RNG 混用；费用和掉落率没有真人验证。

## T2：部署位与部署规则

- **目标**：实现 6 个固定槽位、占用状态、部署/取回和合法性。
- **涉及文件**：`TowerLayoutConfig.ts`、`TowerRoster.ts`、`V2DeployPanel.ts`、`TowerSlotView.ts`、`GameManager.ts`。
- **前置条件**：T1。
- **验收标准**：
  - 只能部署到空槽；
  - 已占用槽不能重复放置；
  - 部署后库存和 `deployed` 状态一致；
  - 槽位不遮挡主要路径和敌人血条；
  - 非法操作有明确反馈。
- **测试要求**：槽位占用、部署、取回、跨状态一致性。
- **风险**：槽位几何不合理；移动端触摸热区过小。

## T3：多炮塔运行时、索敌与子弹来源

- **目标**：让多座炮塔独立冷却、索敌、瞄准并生成带来源的真实子弹。
- **涉及文件**：`TowerCombatSystem.ts`、`ProjectileFactory.ts`、`BattleSimulation.ts`、`BulletState`、`GameManager.ts`。
- **前置条件**：T2。
- **验收标准**：
  - 多塔同时攻击时各自冷却正确；
  - 子弹伤害、命中、击杀和漏怪真实发生；
  - 每颗子弹可追溯到炮塔 UID、类型和等级；
  - 合成前已发射子弹的伤害不被后续升级改写；
  - 暂停时敌人、炮塔、子弹全部冻结。
- **测试要求**：独立冷却、来源字段、索敌、伤害、击杀、暂停、确定性快照。
- **风险**：全局 `SkillModifiers` 和 `fireTimer` 耦合；大 dt 补发子弹导致重复伤害。

## T4：三种炮塔行为与 Lv3 差异

- **目标**：实现连射、散射、重炮三种可感知机制，并完成 Lv1–Lv3。
- **涉及文件**：`TowerConfig.ts`、`ProjectileFactory.ts`、`BattleSimulation.ts`、特效/渲染。
- **前置条件**：T3。
- **验收标准**：
  - 连射高频低伤；
  - 散射多发覆盖；
  - 重炮低频高伤并产生范围效果；
  - Lv2 有明确强化，Lv3 有行为变化；
  - 三种炮塔在相同种子下产生不同弹道/伤害事件。
- **测试要求**：弹丸数、间隔、AoE、穿透、暴击、来源等级和伤害统计。
- **风险**：只改数值；AoE/连锁与旧技能重复；数值过强或过弱。

## T5：合成系统与节点生命周期

- **目标**：支持同类型同等级合成、库存/已部署混合合成和安全销毁重建。
- **涉及文件**：`TowerRoster.ts`、`GameManager.ts`、`TowerSlotView.ts`、`Tower.ts` 或 `AuxTowerView.ts`。
- **前置条件**：T2、T4。
- **验收标准**：
  - 不同类型/等级不能合成；
  - Lv3 不能继续合成；
  - 合成后费用和实例数量正确；
  - 槽位、节点、子弹来源和 UI 同步；
  - 节点销毁无泄漏、无重复开火动画、无旧 UID 残留。
- **测试要求**：所有非法合成分支、库存与部署混合、合成后战斗继续、节点回收。
- **风险**：合成时正在飞行的子弹和特效引用旧节点；对象池 UID 串用。

## T6：能量循环、波次节奏与 v2 HUD

- **目标**：让击杀/波次奖励、招募、部署、合成形成可重复循环。
- **涉及文件**：`BattleSimulation.ts`、`GameManager.ts`、`V2BattleHUD.ts`、`V2RecruitPanel.ts`、`V2TowerActionPanel.ts`。
- **前置条件**：T1–T5。
- **验收标准**：
  - 能量产出、消耗和余额显示正确；
  - 招募/部署/合成可在波间或暂停时完成；
  - 战斗中可查看炮塔状态；
  - 结算能展示击杀、漏怪、能量、招募数、合成数和通关状态；
  - 不出现旧技能弹窗与新面板同时阻塞。
- **测试要求**：完整局内状态流转、奖励、失败、重开和数据导出。
- **风险**：节奏过长或过短；玩家不知道该招募还是合成。

## T7：主炮直接瞄准与镜面降级

- **目标**：保留主炮自动发射，增加拖动瞄准；v2 模式关闭强制镜面反射。
- **涉及文件**：`GameManager.ts`、`BattleSimulation.ts`、`TrajectoryPreview.ts`、`Tower.ts`。
- **前置条件**：T3。
- **验收标准**：
  - 拖动主炮可连续改变角度；
  - 预测线与真实弹道一致；
  - 松手后角度保持；
  - v2 模式不再依赖镜面命中；
  - 旧模式镜面交互和预测仍可通过回归。
- **测试要求**：角度设置、预测几何、输入命中区域、旧模式回归。
- **风险**：触摸冲突、预测线遮挡、移动端坐标偏移。

## T8：固定场景模拟与浏览器实测

- **目标**：用固定种子、固定出生和真实浏览器事件验证完整闭环。
- **涉及文件**：测试脚本、数据接收器、截图、实验报告。
- **前置条件**：T1–T7。
- **验收标准**：
  - 可完成招募、部署、合成、战斗、结算和重开；
  - 鼠标和触屏事件路径可验证；
  - 控制台无阻断错误；
  - 导出操作、炮塔、伤害、能量和结算数据；
  - 截图覆盖开始、招募、部署、合成、战斗和结果。
- **测试要求**：自动化断言 + 浏览器冒烟；真人体验单独标记为未验收。
- **风险**：浏览器节流、真机触摸未覆盖、脚本操作被误当真人结论。

## T9：真人可用性测试与数值复盘

- **目标**：回答“玩家是否愿意持续招募→部署→合成→战斗”。
- **涉及文件**：测试任务书、报告、问卷/访谈记录。
- **前置条件**：T8。
- **验收标准**：
  - 真实玩家能理解能量、招募、槽位、合成和炮塔差异；
  - 记录有效操作、无效操作、卡关、误触、放弃点和主观反馈；
  - 不把脚本模拟结果当成真人乐趣证据。
- **风险**：样本量小、测试条件不真实、数值未平衡。

---

# 6. 最小开发成本评估

## 6.1 代码量估算

以下为**粗略工程估算**，不是已测量的 diff：

| 模块 | 预计新增/修改规模 |
| --- | ---: |
| 炮塔配置、招募、库存、合成、能量纯逻辑 | 350–550 行 |
| 部署位、索敌、炮塔战斗系统、子弹来源 | 450–750 行 |
| `BattleSimulation` 接入和波次/快照调整 | 250–500 行 |
| v2 HUD、招募、部署、合成面板 | 500–900 行 |
| 多炮塔节点、槽位和渲染同步 | 200–400 行 |
| 测试 | 500–900 行 |
| 合计 | 约 2250–4000 行 |

如果第一阶段只做“一种炮塔完整合成 + 三种炮塔基础攻击”，UI 先使用极简文本和程序图形，可压缩到约 1500–2500 行；但仍需预留来源字段和多塔更新接口。

## 6.2 是否需要重构

**不需要整体重写，但需要小规模战斗内核提取：**

1. 把 `fireVolley()` 中“根据角度、伤害、暴击、散射、穿透、反弹生成子弹”的部分提取为 `ProjectileFactory`；
2. 把单塔计时器替换为每塔冷却；
3. 给子弹增加来源和炮塔等级；
4. 把炮塔索敌从镜面角度策略中分离；
5. 保持敌人、路径、波次、碰撞、伤害和结算不动。

如果不做这些提取，直接在 `fireVolley()` 中循环多个炮塔，会让 `BattleSimulation` 同时承担玩家输入、经济、招募、合成、索敌、发射和结算，后续维护成本会快速上升。

## 6.3 可暂时使用的占位资源

- 炮塔：现有 `tower_basic.png` 加不同颜色的 `Graphics` 底座/光环；
- 等级：数字 Lv1/Lv2/Lv3 或简单星标；
- 部署位：半透明圆形/六边形和合法/非法颜色；
- 招募卡：现有技能卡底板、程序图标和文字；
- 子弹：现有 `bullet_normal/critical/split`，或按炮塔类型使用不同颜色；
- 特效：现有爆炸、命中、死亡、反射特效；
- 音效：第一阶段可复用现有音频或暂不新增。

不需要先制作三套独立炮塔美术、合成动画、Boss 美术或完整 UI 皮肤。

## 6.4 最容易返工的位置

1. **炮塔实例与子弹来源。**  
   若先写 UI 合成，后补 `sourceTowerId`，伤害统计、归因、数值平衡和测试都会返工。

2. **合成时的节点和旧子弹生命周期。**  
   若合成直接销毁炮塔但不处理对象池、开火动画、飞行子弹和 trace，容易出现串图、漏伤害或旧 UID 残留。

3. **部署位坐标与路径遮挡。**  
   若先按视觉空白摆六个槽，后续发现射程不足或压道路，需要重新调整布局、UI 和测试基线。

4. **招募/合成暂停与波次计时。**  
   若只隐藏 UI 而不暂停 `sim.update()`，玩家阅读卡片时敌人仍会移动和漏怪。

5. **旧技能与新炮塔行为叠加。**  
   全局技能继续生效会让“炮塔类型差异”被稀释，且可能产生无法解释的数值膨胀。

6. **金币、能量和奖励结算。**  
   若把局内能量写入旧金币存档或结算翻倍逻辑，会影响广告、复活、通关奖励和旧测试。

7. **主炮瞄准与炮塔点击。**  
   若没有明确热区和触摸拦截，拖动主炮时会误选炮塔或部署位。

---

# 7. 玩法风险分析

## 7.1 随机招募是否足够有趣

随机三选一本身不必然有趣。它需要：

- 每次选择都有明确后果；
- 重复炮塔能转化为合成目标；
- 费用和产出让玩家在“立即补强”与“攒钱合成”之间取舍；
- 即使没有心仪炮塔，也能通过部署、合成或弹道模块继续构筑。

第一阶段不做保底可以接受，但必须记录：

- 每局招募次数和费用；
- 三选一的类型分布；
- 重复率；
- 玩家是否因长期缺少关键类型而失败；
- 不同炮塔在固定种子下的击杀/漏怪/剩余生命。

不能只凭“随机有惊喜”判断好玩。

## 7.2 合成是否产生持续目标

合成的持续目标来自：

- 玩家知道下一级需要什么；
- 重复炮塔有明确用途；
- 升级不仅加数值，还改变攻击方式；
- 合成动画、音效、数值和敌人反馈足够明显。

如果 Lv2 只是 +20% 伤害、Lv3 只是 +50% 攻速，玩家可能在几次合成后失去期待。建议至少让 Lv3 产生新弹丸、AoE、穿透或连锁等可观察行为。

## 7.3 六个部署位是否合理

六个槽位的合理性取决于：

- 能否覆盖主要路径；
- 是否存在明显的“垃圾位”；
- 玩家能否通过位置选择应对不同敌人；
- 槽位是否遮挡路径、血条、弹道或触摸区域；
- 快速敌人和 Boss 经过时是否有足够攻击窗口。

当前单条折线适合做路径覆盖模拟，但不天然保证六个槽位都有价值。建议先做“槽位—路径段—射程—敌人速度”的覆盖表，再进行固定种子战斗模拟。若某些槽位长期无差异，应调整位置、射程或增加路径分支，而不是强行保留六个。

## 7.4 三种炮塔能否形成明显差异

建议第一阶段用三种可观察机制区分：

| 炮塔 | 核心体验 | 主要验证指标 |
| --- | --- | --- |
| 连射 | 高频弹幕、持续压制 | 单发伤害、命中次数、DPS、对快速敌人的覆盖 |
| 散射 | 扇形多发、群体覆盖 | 弹丸数、命中率、多敌人同时受伤数 |
| 重炮 | 低频高伤、范围清理 | AoE 命中数、单次伤害、对重甲/Boss 的效果 |

穿透塔与现有 `pierceLeft`、分裂、连锁技能重叠较多，可在第二阶段再做，避免第一阶段同时引入太多碰撞规则。

## 7.5 主炮直接瞄准是否与辅助炮塔冲突

存在冲突可能：

- 玩家拖动主炮时，可能无法同时观察招募和合成；
- 主炮若需要持续手动瞄准，会让辅助炮塔变成自动背景；
- 多目标情况下，主炮和辅助塔的目标选择可能互相竞争。

第一阶段建议明确分工：

- 主炮负责玩家即时操作和弹道体验；
- 辅助炮塔负责自动覆盖、阵容构筑和合成成长；
- 辅助炮塔不要求手动瞄准；
- 招募/部署/合成时暂停战斗，避免实时操作压力。

后续可以实验“主炮无操作时自动锁定最危险目标”或“主炮也可选择攻击模式”，但不应在第一阶段同时引入自动瞄准和复杂手动切换。

## 7.6 玩家是否会变成只点招募的旁观者

风险确实存在，尤其是在以下情况：

- 炮塔自动攻击过强，玩家不需要部署或瞄准；
- 招募和合成都在波间完成，战斗中没有决策；
- 能量产出过高，玩家只需要连续点招募；
- 失败原因无法理解，玩家不知道该换位置、合成还是保留主炮。

缓解方式：

1. 让部署位置和合成时机影响漏怪结果；
2. 波次节奏制造“何时招募/合成/保留能量”的取舍；
3. 记录每次调整后的真实命中、伤害和漏怪变化；
4. 用真人测试观察玩家是否主动调整主炮、部署或合成；
5. 若玩家全程只点招募且结果无差异，应调整敌人压力、资源节奏或炮塔定位。

自动模拟只能证明机制可运行，不能证明玩家觉得有参与感。

## 7.7 当前路径是否适合新炮塔布局

当前路径较长、转弯多，适合不同射程和位置的炮塔分段覆盖；但也存在问题：

- 右侧垂直段、上方水平段、中部垂直段和底部水平段彼此距离不同；
- 单炮位于左侧，需要镜面才能覆盖多个路段；
- 多炮塔部署后，可能出现某些转角被重复覆盖、另一些路段完全无火力的情况；
- 道路视觉宽度和转角平台可能让槽位看起来压在路径上。

第一阶段不建议改路径，因为这会影响已有敌人、波次、C 组实验、弹道报告和验收基线。应先在现有路径上验证六个槽位。只有当覆盖模拟和真人测试证明路径本身限制多塔布局时，再把“多入口/多路径/环形路径”作为独立的 v2 关卡实验。

---

# 8. 推荐实施顺序

## 里程碑 M0：只读设计冻结与测试基线

- 确认本报告中的开关、数据结构和第一阶段范围。
- 记录当前 `typecheck`、测试和代码哈希。
- 不修改正式玩法。

## 里程碑 M1：纯领域闭环

实现能量、招募、库存、部署位、合成和固定种子测试。

完成标志：可以在 Node 测试中验证“获得能量→三选一→扣费→部署→重复炮塔→合成 Lv2/Lv3”，不需要渲染。

## 里程碑 M2：多炮塔战斗内核

实现每塔冷却、索敌、瞄准、子弹来源、独立伤害和 Lv1–Lv3 行为。

完成标志：固定种子下多塔战斗可复现，子弹可追溯来源，合成不改变飞行中子弹，旧单塔模式回归通过。

## 里程碑 M3：可玩 UI 与固定场景

实现招募面板、部署模式、槽位反馈、炮塔操作/合成面板、能量 HUD 和主炮瞄准。

完成标志：浏览器中可以完整操作并跑完一局；截图和数据导出可用。

## 里程碑 M4：平衡与真人验证

用固定种子模拟比较不同阵容、费用、合成时机和槽位；随后进行小样本真人测试。

完成标志：区分“代码已实现、自动化通过、浏览器运行通过、真人体验验收”，并根据真实数据决定是否进入正式开发。

---

# 9. 最终结论

## 9.1 当前项目是否适合直接增量改造？

**适合增量改造，但必须用 v2 开关和独立领域层隔离，不能直接把招募/合成逻辑散落到现有 `GameManager` 和 `BattleSimulation`。**

现有敌人、路径、波次、碰撞、伤害、击杀、结算、对象池、确定性测试和浏览器验证能力可以复用；但单塔、全局技能修正和镜面输入需要先做来源化和多塔化扩展。

## 9.2 是否需要先重构战斗系统？

**不需要整体重构，但需要先做小规模内核提取：**

- 子弹增加来源炮塔；
- 发射参数从单塔全局状态中抽出；
- 每塔独立冷却、目标和等级；
- 炮塔索敌与镜面策略分离；
- 旧模式通过开关和回归测试保持不变。

这属于“提取 + 扩展”，不是重写敌人、路径、碰撞、波次或结算。

## 9.3 第一阶段最小可玩原型应先实现什么？

优先实现一条完整的决策闭环：

1. 击杀/波次获得能量零件；
2. 三选一随机招募；
3. 放入六个固定部署位；
4. 同类型同等级合成到 Lv3；
5. 三种炮塔自动攻击且机制不同；
6. 主炮可直接拖动瞄准；
7. 中央镜面在 v2 模式中停用或降级；
8. 保留敌人、生命、漏怪、波次和胜负结算；
9. 导出炮塔、能量、合成、命中、伤害和漏怪数据。

第一阶段可以不做穿透塔、复杂技能模块、局外成长、抽卡保底、广告和新美术。

## 9.4 哪些现有功能应暂时冻结？

- 中央镜面强制反射和镜面拖动；
- C 组威胁自动调角及相关实验决策；
- 每两波技能三选一弹窗；
- 旧金币局外升级与新能量系统的混合；
- 第二面镜子、三槽镜面、自动旋转、自动瞄准等旧实验方向；
- 复杂图鉴、保底、广告、局外养成和大规模美术替换。

这些功能应保留代码和开关，而不是删除。

## 9.5 哪些功能可以复用？

- 敌人移动、HP、速度、路径、漏怪和 Boss 配置；
- 波次生成、固定出生和确定性 RNG；
- 子弹移动、碰撞、反射、穿透、分裂、爆炸、连锁等底层能力；
- 伤害统计、击杀、连击、金币和结算事件；
- 子弹/敌人/特效对象池；
- `BallisticPredictor` 的纯几何预测；
- `PathGeometry` 的路径长度计算；
- 现有 UI 组件、技能卡样式、程序化美术和资源加载回退；
- Node 测试、浏览器 CDP、截图、CSV/JSON 导出流程。

## 9.6 最大技术风险和玩法风险

**技术风险：**

1. 子弹缺少炮塔来源，全局技能修正与炮塔等级耦合；
2. 多塔冷却、波次清弹和合成生命周期处理不当；
3. 六槽位几何与射程覆盖未经验证；
4. 暂停、招募、部署、合成、技能和结算状态相互冲突。

**玩法风险：**

1. 随机招募和合成缺少有效取舍，玩家只点按钮；
2. 主炮手动瞄准抢占操作注意力，炮塔构筑沦为背景；
3. 六槽位出现无效位置或严重覆盖不均；
4. 炮塔数值只改大小、不产生行为差异；
5. 自动战斗过强或过弱，导致玩家无法理解自己的选择为何影响结果。

---

# 10. 审查依据索引

| 主题 | 关键文件与符号 |
| --- | --- |
| 战斗主循环 | `assets/scripts/battle/BattleSimulation.ts`：`update()`、`simulate()`、`fireVolley()`、`completeCurrentWave()`、`stepBullets()`、`stepEnemies()`、`applyDamage()`、`killEnemy()`、`getRenderState()`。 |
| 炮塔配置与默认坐标 | `assets/scripts/core/ConfigManager.ts`：`GameConfig.tower/bullet/mirror/enemies/wave/combo/skill`；`assets/scripts/battle/BattlefieldConfig.ts`：`DEFAULT_BATTLEFIELD`、`TowerPlacement`、`MirrorPlacement`。 |
| 主炮视图 | `assets/scripts/battle/Tower.ts`：`setup()`、`sync()`、`playFire()`；炮管方向由 `placement.angleDeg` 同步。 |
| 子弹视图 | `assets/scripts/battle/Bullet.ts`：对象池绑定、位置/朝向/贴图同步。 |
| 敌人路径与移动 | `BattleSimulation.stepEnemies()`；`assets/scripts/core/LevelConfig.ts`；`PathGeometry.getRemainingPathLength()`。 |
| 波次 | `assets/scripts/battle/WaveManager.ts`：`startNextWave()`、`update()`、`isSpawningDone()`。 |
| 技能 | `assets/scripts/skill/SkillConfig.ts`、`SkillManager.ts`：`SkillModifiers`、`getChoices()`、`applySkill()`。 |
| 输入与 UI 同步 | `assets/scripts/core/GameManager.ts`：`onBattleTouchStart/Move/End()`、`update()`、`onSkillPicked()`、`syncRender()`、`predictNextTrajectory()`。 |
| 预测 | `assets/scripts/battle/BallisticPredictor.ts`：`predictBallisticPath()`；`assets/scripts/render/TrajectoryPreview.ts`：`render()`。 |
| 威胁策略 | `assets/scripts/battle/ThreatStrategyExperiment.ts`：`ThreatController`、ETA/候选角度评估；当前写入镜面角度。 |
| 经济与存档 | `assets/scripts/battle/BattleSimulation.ts`：`battleGold`、`rewardGold`；`assets/scripts/progression/SaveManager.ts`：`SaveData`、`gold`、`upgrades`。 |
| 局外升级 | `assets/scripts/progression/UpgradeManager.ts`：`DerivedStats`、`tryUpgrade()`。 |
| 正式 UI | `assets/scripts/ui/MainUI.ts`、`BattleUI.ts`、`SkillUI.ts`、`ResultUI.ts`。 |
| 实验隔离 | `assets/scripts/experimental/HumanPlaytest.ts`、`HumanPlaytestPanel.ts`；`GameManager` 中的 human 会话分支。 |
| 资源回退 | `assets/scripts/core/AssetProvider.ts`、`Tower.ts`、`Bullet.ts`。 |

---

## 最终判断

当前项目**具备从单镜弹道塔防增量演进为多炮塔 Roguelike 塔防的基础**，但第一阶段不应直接堆 UI 和数值。推荐先完成“能量—招募—部署—合成—来源化战斗”的纯逻辑与最小可玩闭环，再用固定种子模拟和真人测试验证：

> 玩家是否愿意持续进行招募、部署、合成和战斗决策，而不是只观看自动战斗或机械拖动镜面。

在真人测试证明核心循环成立前，不建议进入大规模美术、局外成长、复杂技能模块、广告或正式数值平衡。
