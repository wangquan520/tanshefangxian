# 弹射防线 2.0 — G1 交付报告（正式入口与关卡成长系统）

日期：2026-12-30
分支：feature/v2-g0（G0 提交 0d25530 之后）
参考任务书：ChatGPT G1 任务书（T1～T9）

## 一、交付概览

G1 完成内容：旧主菜单接入 v2 入口、v2 正式主菜单（含永久成长子视图）、六关关卡选择、关卡解锁与星级、三种永久成长、v2 独立存档接入、应用级上下文单例、统一场景导航服务、自动化测试与 Cocos Creator 3.8.8 真实预览验收。

不改动范围（已验证）：`GameManager.ts` 未修改；`BattleSimulation`、`V2Playtest.scene`、F 实验参数、`V2FeatureFlags` 默认值、v1 存档 key（`tance_save_v1`）均未修改。`V2Playtest` 仍可独立运行。

## 二、Git 提交

| 提交 | 内容 |
|---|---|
| f7776a1 | chore(v2): complete g0 asset metadata baseline（补齐 G0 的 .meta 进 Git） |
| 7dba80a | chore(v2): add v2 root directory metadata |
| 80ec729 | feat(v2): add application context singleton |
| 77a0e86 | feat(v2): implement progression and upgrades |
| c110b54 | feat(v2): add scene navigation |
| 530f4b6 | feat(v2): add main menu and level select scenes |
| a80f4de | feat(ui): add v2 entry to legacy menu and director loadScene mock |
| c93b70d | test(v2): add progression and persistence tests |
| 8f9aeef | docs(v2): add g1 delivery report |

注：所有新增 `.scene`、`.ts`、目录 `.meta` 均已纳入 Git；G0 遗留的 v2 `.meta` 已在 f7776a1 / 7dba80a 补齐。

## 三、文件清单

### 新增（源码）

- `assets/scripts/v2/progression/V2LevelUnlockSystem.ts` — 六关解锁规则（第 1 关默认解锁，其余按 unlockOrder；只读判断，不写存档）
- `assets/scripts/v2/progression/V2Progression.ts` — 进度系统（getTotalCoins / isLevelUnlocked / getLevelStars / completeLevel / claimFirstClearReward / getLevelSummaries 等）
- `assets/scripts/v2/progression/V2UpgradeSystem.ts` — 永久成长（三种 × 5 级；价格表；canUpgrade / purchaseUpgrade 原子事务 / getUpgradeViews）
- `assets/scripts/v2/navigation/V2SceneNavigator.ts` — 统一场景导航（enterV2Main / enterLevelSelect / returnToLegacy / startLevel；加载失败处理；记录 V2RuntimeConfig）
- `assets/scripts/v2/navigation/V2CocosSceneLoader.ts` — `director.loadScene` 的 Cocos 实现（注入给 V2SceneNavigator）
- `assets/scripts/v2/views/V2MainView.ts` — v2 主菜单视图 + 永久成长子视图
- `assets/scripts/v2/views/V2LevelSelectView.ts` — 六关关卡选择视图
- `assets/scripts/v2/bootstrap/V2MainBootstrap.ts` — V2Main 场景组件（@ccclass）
- `assets/scripts/v2/bootstrap/V2LevelSelectBootstrap.ts` — V2LevelSelect 场景组件（@ccclass）
- `assets/scenes/V2Main.scene` + `.meta` — Scene → Canvas（UITransform/Canvas/Widget + V2MainBootstrap）→ Camera
- `assets/scenes/V2LevelSelect.scene` + `.meta` — 同上，挂 V2LevelSelectBootstrap
- `tests/v2/V2LevelUnlockSystem.test.ts`、`V2Progression.test.ts`、`V2UpgradeSystem.test.ts`、`V2SaveAdapter.test.ts`、`V2AppContext.test.ts`、`V2SceneNavigator.test.ts`、`V2Economy.test.ts`
- `docs/gameplay/g1/G1-DELIVERY.md`、`docs/gameplay/g1/screenshots/*.png`

### 修改

- `assets/scripts/v2/app/V2AppContext.ts` — 新增 `V2AppRuntime` 应用级单例（getInstance / resetForTests / createForTests / hasInstance；持有 save / progression / upgradeSystem / audio / ads / runtimeConfig）；保留 G0 的 `V2AppContext` 接口与 Noop/Stub 适配器；`export const V2AppContext = V2AppRuntime` 值别名
- `assets/scripts/v2/config/V2EconomyConfig.ts` — 永久成长价格表注释定稿（数值沿用 G0 占位价，G1 定稿）；`V2_PERMANENT_UPGRADE_COSTS` 未改值
- `assets/scripts/v2/config/V2LevelConfig.ts` — 新增 `V2_FIRST_CLEAR_REWARD_COINS`（100/150/200/250/300/350，G1 临时测试数据）、`getV2FirstClearReward`、`getV2LevelThemeById`、`getV2LevelThemeByOrder`
- `assets/scripts/ui/MainUI.ts` — 主界面新增 `V2StartButton`（「全新版本 2.0」），点击调用 `director.loadScene('V2Main')`；失败时保留旧主菜单并更新 MainTip 提示；不改变旧版任何按钮/视图/回调
- `tests/mocks/ccMock.ts` — `director` 补齐 `loadScene` mock，新增 `getSceneLoadCalls / clearSceneLoadCalls / mockSetSceneLoadHandler`

## 四、存档结构与价格表

- v2 存档 key：`tance_save_v2`（独立于 v1 的 `tance_save_v1`），版本 1，结构沿用 G0 `V2SaveData`（unlockedLevel / levelStars / totalCoins / upgrades / firstClearClaimed / settings / tutorialDone / statistics）。
- 存储后端：`createPlatformStorage()`（微信 wx storage / localStorage / 内存回退），注入 `V2SaveAdapter`。
- `V2AppRuntime` 单例：首次进入 V2 创建；场景切换复用；重启从存储恢复；`resetForTests()` 供测试。
- `V2RuntimeConfig` 只保存在应用上下文内存中，不写入永久存档。

永久成长正式价格（G1 定稿，每项 5 级）：

| 项目 | 价格（1→5 级） | 满级总价 |
|---|---|---|
| 初始能量（+10/级） | 50 / 100 / 200 / 400 / 800 | 1550 |
| 炮塔攻击（+5%/级） | 60 / 120 / 240 / 480 / 960 | 1860 |
| 基地生命（+1/级） | 70 / 140 / 280 / 560 / 1120 | 2170 |
| 三项合计 | | 5580 |

首通奖励（G1 临时测试数据）：level-01..06 = 100 / 150 / 200 / 250 / 300 / 350，合计 1350。

## 五、验证结果

### 1. 类型检查

`npm run typecheck`：通过（无错误）。

### 2. 自动化测试

`npm test`：**618 tests / 110 suites / 0 fail**（G0 原有 577 + G1 新增 41），耗时约 12.7 秒。

G1 新增 41 项覆盖：
- 解锁规则（第 1 关默认解锁、逐关解锁、非法 id / 越界 unlockOrder 安全处理）
- 进度（星级历史最高、最后一关不生成第 7 关、非法参数、首通仅一次、completeLevel 与 claimFirstClearReward 语义分离、写入失败回滚、v1 存档不被触碰）
- 永久成长（价格表与总价、金币不足不扣币、满级拒绝、非法 id、连续购买、写入失败整体回滚）
- 存档（损坏回退、重启恢复、spendCoins 边界、星级不降/解锁不回退、v1 隔离）
- AppContext（单例、注入、重置后从存储恢复、场景切换实例一致、runtimeConfig 不落盘、初始化不覆盖已有存档）
- 场景导航（三个入口场景名、startLevel 记录 production 配置且不跳转、锁定/非法关卡拒绝、加载失败、重复点击、loader 抛异常）
- 经济一致性（首通 → 成长闭环、同一金币不能重复消费、持久化重启、损坏存档不影响初始化）

### 3. Cocos Creator 3.8.8 真实预览

预览地址：`http://127.0.0.1:7456/`；Main 场景 UUID `950ff0bc-597e-486e-991f-dc72f6bc501a`；V2Main UUID `e059ae93-c780-4539-a80e-3f1c5015d9a4`；V2LevelSelect UUID `783f8597-6a17-4771-9312-9eee0fbd47ef`。全部通过，控制台 0 错误。

| 编号 | 操作 | 结果 |
|---|---|---|
| P01 | 启动 Main.scene | 旧版主菜单正常显示 |
| P02 | 检查 V2 入口 | `V2StartButton` 显示「全新版本 2.0」，位于主界面内（屏幕 y 37..63 区域） |
| P03 | 点击 V2 入口 | 成功进入 V2Main（Bootstrap 组件与视图正常） |
| P04 | 重新加载 | 无脚本异常，控制台 0 错误 |
| P05 | 点击「返回旧版」 | 成功返回 Main，旧版 StartButton 存在 |
| P06 | V2 主界面 | 标题 / 版本 / 金币 / 开始游戏 / 关卡选择 / 永久成长 / 返回旧版 / 提示 全部存在 |
| P07 | 查看金币 | 与 `tance_save_v2` 一致（0、200、150、900 等均正确） |
| P08 | 点击关卡选择 | 进入 V2LevelSelect |
| P09 | 查看关卡 | 正好 6 关（初始防线/机械通道/能量废墟/钢铁基地/核心区域/最终防线） |
| P10 | 解锁状态 | 初始仅 level-01 解锁，其余未解锁；预置 unlockedLevel=4 后 1-4 解锁、5-6 锁定 |
| P11 | 点击锁定关卡 | 显示锁定提示（如「第 2 关尚未解锁：请先通关第 1 关」「第 5 关尚未解锁：请先通关第 4 关」），不可选中 |
| P12 | 点击已解锁关卡 | 可选中，底部显示关卡信息（当前选择 / 历史最高星级） |
| P13 | 点击开始挑战 | 显示「战斗系统将在后续版本（G2）接入」；runtimeConfig 记录 `{mode:'production', levelId:'level-01', seed:20261230}`；不伪造奖励 |
| P14 | 点击返回 | 回到 V2Main |
| P15 | 打开永久成长 | 三种升级正确显示（初始能量 / 炮塔攻击 / 基地生命，等级 0/5，效果说明） |
| P16 | 查看价格 | 50 / 60 / 70 起，与正式价格表一致（下一级价格文案） |
| P17 | 金币不足购买 | 按钮禁用；点击无效果，金币 0、等级 0 不变 |
| P18 | 金币足够购买 | 200 金币买初始能量 → 150 金币、等级 1/5，写入 localStorage |
| P19 | 连续购买 | 700 金币下连续购买 towerDamage → 等级 2/5、金币 520 |
| P20 | 达到五级 | 等级 4/5（700 金币不足 800，按钮禁用）；900 金币买第 5 级 → 等级 5/5、按钮变「已满级」、金币 100；再点不变化 |
| P21 | 购买升级 | 数据写入 localStorage `tance_save_v2`（totalCoins 150、upgrades.startingEnergy 1） |
| P22 | 退出重新进入 | 刷新后升级等级恢复（等级 1/5） |
| P23 | 检查金币 | 刷新后金币恢复（金币 150） |
| P24 | 修改关卡进度后重新进入 | 预置 unlockedLevel=4 / levelStars {level-01:3, level-02:1} / firstClearClaimed ['level-01'] 后：显示「★★★ 已通关 / 首通奖励已领取」「★☆☆ 已通关 / 首通奖励 150 金币」「☆☆☆ 可挑战 / 首通奖励 200 金币」等，状态正确 |
| P25 | 检查旧版存档 | 在 Main 加载前注入 v1 哨兵（gold 4321, clearedLevels [1,2,3]）→ Main 显示金币 4321 → 进入 V2Main、购买升级、返回 Main 全程 v1 未变（gold 4321 / clearedLevels [1,2,3]） |

补充：V2Main 与 V2LevelSelect 全部节点在 960×640 内不越界（仅背景图 Splash 为 cover 裁切故意超出）；V2LevelSelect 金币标签已从宽 220 调整为 180，右边界 758+180=938 不再超出。

截图位置：`docs/gameplay/g1/screenshots/`（step2-v2main / step3-levelselect / step5-selected / step7-upgrades / step8-upgrades-200 / step9-bought / step11-back-main / maxed / progress / V2Main / V2LevelSelect / Main）。

#### 真实预览中发现的说明（非缺陷）

- 测试脚本先打开 Main 再向 localStorage 写入 v1 哨兵时，Main 页面卸载会触发 v1 GameManager 的 `handleAppHide` 自动保存，把内存中旧（默认）存档写回覆盖哨兵——这是 v1 既有行为，与 G1 无关；改为在 Main 加载前注入哨兵后验证 v1 全程不变（P25）。
- V2Main / V2LevelSelect 场景通过脚本生成（与 V2Playtest.scene 同模板）并已由 Cocos 编辑器真实加载、识别 Bootstrap 组件、未产生错误；脚本 `.meta` 由编辑器自动生成。

## 六、已知问题与 G2 遗留事项

1. G1 不进入战斗：V2LevelSelect「开始挑战」只记录 `V2RuntimeConfig` 并显示待接入提示；G2 接入 `V2Battle` 场景后由 `V2SceneNavigator.startLevel` 负责跳转。
2. 永久成长界面在 G1 无音效（Audio 使用 NoopAdapter）；G3/G4 接入 AudioManager。
3. 武器/音效/背景仍使用现有 147 张素材中已有资源（splash_background、icon_coin 等）；G3 做正式美术整合。
4. 关卡选择中「首通奖励」展示 G1 临时数据（100..350），G4 定稿奖励后同步。
5. 微信小游戏真机存储适配（wx.getStorageSync/setStorageSync）G5 真机验证；G1 已在代码复用 createPlatformStorage()。
6. 场景构建列表（Cocos 构建场景）在 G5/微信构建阶段确认包含 V2Main / V2LevelSelect；G1 编辑器预览已验证可加载。

## 七、G1 完成标准对照

- [x] npm test 全部通过（618/618）
- [x] npm run typecheck 通过
- [x] G0 原有测试全部通过
- [x] 未修改 GameManager.ts
- [x] v1 存档未受影响（P25）
- [x] 旧版可以进入 V2（P02/P03）
- [x] V2 主界面正常（P06）
- [x] 六关正确展示（P09）
- [x] 解锁规则正确（P10/P11/P24）
- [x] 三种永久升级正常（P15/P16）
- [x] 金币扣款正确（P18/P19/P21）
- [x] 首通奖励防重复（自动化测试 + 存档逻辑）
- [x] 存档重启恢复正常（P22/P23）
- [x] V2 场景可以互相返回（P08/P14）
- [x] 可以返回旧版（P05）
- [x] Cocos Creator 3.8.8 真实预览通过（P01～P25）
- [x] 场景组件引用正常、无控制台运行时错误、无明显 UI 越界
- [x] .meta 全部纳入 Git
- [ ] 构建场景列表包含两个新场景 / 微信小游戏构建检查 —— 留待 G5 构建阶段
