# 《弹射防线》2.0 第四阶段 F：可玩原型实施方案

> 状态：待评审/实施中。本文只描述隔离原型的实现方案，不代表正式数值或正式入口。

## 1. 已确认的项目现状

- 项目只有一个 Cocos 场景：`assets/scenes/Main.scene`。
- 旧模式由 `GameManager` 启动；`V2FeatureFlags` 默认仍为 `domain=false / battle=false / ui=false`。
- v2 领域层已具备：
  - `TowerRoster`：能量、UID、槽位、库存、退休 UID、招募记录；
  - `TowerRecruitSystem`：三选一、扣费、创建炮塔；
  - `TowerMergeSystem`：同类型同等级合成事务、失败回滚、槽位释放；
  - `TowerCombatSystem` 与 `BattleSimulation.syncV2Towers/upsertV2Tower/removeV2Tower`：真实战斗运行时同步。
- 实验布局坐标可复用：
  - `slot-1=(330,72)`
  - `slot-2=(-100,-190)`
  - `slot-3=(-332,-190)`
- F 阶段只开放 `rapid`、`heavy`；`scatter` 不进入招募选项。

## 2. 入口与隔离边界

新增独立 Cocos 场景：

- `assets/scenes/V2Playtest.scene`
- `assets/scenes/V2Playtest.scene.meta`

新增独立启动组件：

- `assets/scripts/v2playtest/V2PlaytestBootstrap.ts`

场景只包含 Canvas、Camera 和 `V2PlaytestBootstrap`，不引用旧 `GameManager`，不修改 `Main.scene`。

若 Cocos 预览环境无法通过命令行自动切换场景，交付说明中明确：

1. 在 Cocos Creator 中打开 `V2Playtest.scene`；
2. 点击预览；
3. 或通过 Cocos 构建/预览脚本访问该场景。

旧模式回归仍由 `npm test` 与类型检查保证。

## 3. 分层设计

### 3.1 纯逻辑控制器

新增：

- `assets/scripts/v2playtest/V2PlaytestEconomy.ts`
- `assets/scripts/v2playtest/V2PlaytestController.ts`

`V2PlaytestController` 不依赖 `cc`，可在 Node 测试中直接运行，负责：

- 创建 `TowerRoster`、`TowerRecruitSystem`、`TowerMergeSystem`、`BattleSimulation`；
- 生成只含 `rapid/heavy` 的三选一招募选项；
- 招募扣费、创建库存炮塔、部署到空槽；
- 选择两个已部署炮塔并请求合成确认；
- 合成扣费、调用真实 `TowerMergeSystem.merge()`，失败时保留原状态；
- 合成成功后把新 UID、槽位和等级同步给 `BattleSimulation`；
- 维护短局固定波次、出生队列、波次收入、生命、击杀、漏怪和结算状态；
- 输出 UI 只读快照和操作消息。

控制器不自己模拟伤害、击杀、敌人移动或子弹命中；这些均来自 `BattleSimulation`。

### 3.2 Cocos 视图

新增：

- `assets/scripts/v2playtest/V2PlaytestView.ts`

视图负责：

- 960×640 横屏布局；
- 绘制路径、敌人、血条、炮塔、子弹和命中/爆炸特效；
- 显示波次、生命、能量、击杀、漏怪、当前状态；
- 三个固定部署位、空位提示、炮塔类型/等级/状态；
- 三个招募选项和能量不足提示；
- 合成选择、合成前后等级确认、取消和失败原因；
- 合成后空位补招、开始下一波、重新开始和结算面板。

所有按钮使用现有 `createButton`，战斗对象使用 `Graphics`/`Label`/`addArtSprite` 运行时构建，不依赖新增预制体。

### 3.3 经济参数

集中在 `V2PlaytestEconomy.ts`，明确标记为“F 阶段原型实验参数，不是正式经济数值”：

- 初始能量：120；
- 每波收入：30；
- 合成费用：10；
- 招募选项数：3；
- 开放类型：`rapid`、`heavy`；
- 招募费用沿用 `TowerConfig` 现有费用；
- 固定随机种子用于招募选项和可重复测试。

这些参数不写入 `GameConfig`、`TowerConfig` 或正式关卡配置。

## 4. 短局流程

1. 进入场景后显示准备态和三个空槽。
2. 玩家招募并部署至少一座炮塔；未部署时不允许开始波次。
3. 点击“开始波次”后，控制器按固定出生队列生成敌人。
4. 玩家可在战斗中继续招募、部署、合成；合成确认不阻塞战斗逻辑，战斗帧继续推进。
5. 一波清空后发放原型能量收入，显示“下一波”。
6. 完成固定 5 波后进入胜利结算；生命归零进入失败结算。
7. 结算后停止生成敌人和攻击，可重新开始。

固定波次只用于操作验收，不声称是正式关卡难度或数值平衡。

## 5. 合成交互

- 点击第一个已部署炮塔：进入选中态。
- 点击第二个炮塔：
  - 同类型、同等级、非 Lv3：弹出确认，显示 `LvX → LvY`、费用和释放槽位；
  - 不满足条件：显示 `TowerMergeSystem.evaluate()` 返回的原始失败原因，不扣费、不改状态。
- 确认后：
  1. 校验能量；
  2. 调用真实 `merge()`；
  3. 成功后同步战斗运行时；
  4. 旧 UID 不再产生新攻击，新 UID 进入战斗；
  5. 另一个槽位变空，可继续招募补位。
- 合成失败时能量、槽位、炮塔和战斗运行时均保持一致。

## 6. 自动化测试

新增 `tests/v2PlaytestController.test.ts`，至少覆盖：

1. 招募选项只包含 rapid/heavy，且三选一费用正确；
2. 能量不足时不创建炮塔、不扣费，并返回明确原因；
3. 招募后炮塔在库存，部署到空槽后进入战斗同步；
4. 两个同级炮塔合成成功：扣费、旧 UID 退休、新 UID 入槽、释放一个槽位、战斗运行时替换；
5. 类型/等级不一致时合成失败且状态不变；
6. 合成后可在空位招募并部署新炮塔；
7. 固定出生队列能推进敌人、漏怪/生命和波次收入；
8. 终局胜利或失败会停止后续生成和攻击；
9. 连续招募、部署、合成不会产生重复 UID。

测试只验证控制器和真实战斗内核，不验证 Cocos 渲染。

## 7. 浏览器/人工验收

代码与测试完成后：

1. `npm run typecheck`；
2. `npm run build:test`；
3. `npm test` 全量回归；
4. 启动 Cocos 预览或本地静态服务，实际打开 `V2Playtest.scene`；
5. 用浏览器截图记录：
   - 初始部署/招募界面；
   - 敌人移动与炮塔攻击；
   - 合成确认；
   - 合成后空位补招；
   - 能量不足反馈；
   - 结算界面；
6. 至少完成一次人工点击闭环。

若当前环境无法启动 Cocos 预览或浏览器，交付中必须明确“运行已验证/体验已验收”的缺失项，不能用编译通过替代。

## 8. 不做的事

- 不修改 `Main.scene`、旧 `GameManager` 启动流程和旧模式数值；
- 不修改敌人属性、路径、正式波次、炮塔伤害/射程/攻速；
- 不接入广告、存档、局外成长、付费；
- 不实现 scatter；
- 不把原型经济参数当成正式平衡结论；
- 不新增正式关卡、技能选择或局外系统。

## 9. 交付清单（实施后回填）

- 新增/修改文件清单；
- 场景与入口说明；
- 自动化测试数量与结果；
- 浏览器运行结果和截图；
- 人工验收记录；
- 未验证项、已知问题和下一阶段建议。
