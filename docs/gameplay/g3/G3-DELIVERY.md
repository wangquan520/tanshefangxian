# 弹射防线 2.0 — G3 交付报告（正式 UI 与美术整合）

日期：2026-12-30
分支：feature/v2-g3（从 feature/v2-g2 的 bf2c6bc 切出；G2 验收基线 tag `v2-g2-verified`）
参考任务书：ChatGPT G3 任务书（T1～T9）

## 一、交付概览

G3 在不改动 G2 战斗业务逻辑的前提下，把战斗界面从单体视图重构为 **UI 组件 + 战斗表现组件组合**，接入 v1 现有美术素材（147 张复用约 120 张）与 `AudioManager`（最小适配，不重写音频系统），补齐动画/特效/暂停面板设置/结算面板/关卡信息面板与对象池。

冻结模块未修改（已验证）：`V2BattleController`、`V2WaveManager`、`V2BattlefieldAdapter`（战斗规则）、`BattleSimulation`、`TowerRoster`、`TowerMergeSystem`、`V2BattleSettlement`、`V2BattleConfig`、`V2BattleResult`、v1 战斗系统与 `GameManager`。`V2BattleView` 为唯一改造入口。

## 二、文件清单

### 新增

- `assets/scripts/v2/audio/V2AudioBridge.ts` — 音效接入层（唯一 AudioManager 实例、事件→SfxName 映射、V2AudioAdapter 形状、存档 settings 应用；无音频资源时安全 no-op）
- `assets/scripts/v2/ui/common/V2Button.ts` — 通用按钮封装（三态 + 点击音效事件）
- `assets/scripts/v2/ui/common/V2Panel.ts` — 通用面板（圆角底图/底图素材/标题）
- `assets/scripts/v2/ui/common/V2ProgressBar.ts` — 通用进度条（轨道/填充/低血量变色/文本）
- `assets/scripts/v2/ui/battle/V2BattleHUD.ts` — 顶部 HUD（关卡名/波次/生命条/击杀漏怪/能量/金币/Boss 状态 + 图标）
- `assets/scripts/v2/ui/battle/RecruitPanel.ts` — 招募面板（三选一卡片：类型色、图标、描述、费用、刷新禁用原因、提示）
- `assets/scripts/v2/ui/battle/InventoryPanel.ts` — 已部署炮塔面板（三槽位状态摘要）
- `assets/scripts/v2/ui/battle/TowerSlotView.ts` — 槽位视图（空位/待部署高亮/已占用/选中/可合成 + 炮塔图标 tint/等级缩放/状态文字）
- `assets/scripts/v2/ui/battle/MergePreview.ts` — 合成预览（Lv→Lv、解锁特性、费用、确认/取消按钮、能量不足禁用）
- `assets/scripts/v2/ui/battle/PausePanel.ts` — 暂停面板（遮罩、继续、重新开始二次确认、返回关卡选择、音效开/关）
- `assets/scripts/v2/ui/battle/ResultPanel.ts` — 结算面板（胜负横幅、星级、统计、奖励/存档失败提示、返回关卡选择）
- `assets/scripts/v2/ui/level/LevelInfoPanel.ts` — 关卡信息面板（G3 组件版：名称/难度/首通奖励/历史星级；V2LevelSelectView 内联实现同信息标签）
- `assets/scripts/v2/views/battle/BattlefieldView.ts` — 战场背景/道路/槽位装饰（复用 v1 `buildBattlefieldArt` + 兜底道路绘制）
- `assets/scripts/v2/views/battle/V2TowerView.ts` — 炮塔表现（类型 tint、等级缩放/等级刻度环、朝向旋转、开火后坐与炮口闪光、volleyCount 驱动）
- `assets/scripts/v2/views/battle/EnemyView.ts` — 敌人表现（移动定位、受击闪白、Boss 光环/出场缩放）
- `assets/scripts/v2/views/battle/ProjectileView.ts` — 弹丸表现（rapid/heavy 颜色/尺寸区分、拖尾、光晕）
- `assets/scripts/v2/views/battle/EffectView.ts` — 特效对象池（11 种特效：hit/explosion/enemyDeath/enemyReachEnd/merge/upgrade/bossSpawn/bossDeath/waveClear/victory/defeat；序列帧异步缓存 + Graphics 扩散环兜底；暂停冻结；复用/回收）
- `tests/v2/V2G3UiComponents.test.ts` — 9 项 G3 组件/表现/音效/对象池测试
- `docs/gameplay/g3/G3-ASSET-INVENTORY.md`、`G3-ASSET-MAPPING.md`、`G3-ART-GAP-LIST.md`、`G3-DELIVERY.md`、`screenshots/*.png`

### 修改

- `assets/scripts/v2/views/V2BattleView.ts` — 改为组件组合入口：BattlefieldView + V2TowerView/EnemyView/ProjectileView/EffectView 位于 `BattleRoot`（0.70 缩放，沿用 G2 战场坐标映射）；HUD/RecruitPanel/MergePreview/InventoryPanel/TowerSlotView×3/StartWave/Message/PauseButton/BackButton/PausePanel/ResultPanel 位于根节点；事件驱动特效+音效（BattleFx、状态转换：Boss 出场/击败、波次清空、胜负）；重新开始（控制器与表现层重建，不重建 UI）；保留节点名 `V2StartWave`、`V2PauseButton`、`V2BattleBackButton`、`V2BattleSlot_slot-*`、`V2PauseOverlay`、`V2ResultPanel` 等以兼容验收脚本
- `assets/scripts/v2/views/V2LevelSelectView.ts` — 追加关卡信息标签 `V2LevelInfoDiff`（难度/主题）与 `V2LevelInfoReward`（首通奖励/已领取）
- `tests/v2/V2G3UiComponents.test.ts`（新增）

## 三、UI 组件拆分与表现整合情况

| 任务书组件 | 实现文件 | 状态 |
|---|---|---|
| V2BattleHUD | `ui/battle/V2BattleHUD.ts` | 完成（关卡名/波次/Boss 标记/生命条/击杀漏怪/能量/金币/BOSS 状态） |
| RecruitPanel | `ui/battle/RecruitPanel.ts` | 完成（三选一卡片、类型色、图标、描述、费用、刷新、禁用原因、提示） |
| InventoryPanel | `ui/battle/InventoryPanel.ts` | 完成（三槽位部署摘要） |
| TowerSlotView | `ui/battle/TowerSlotView.ts` | 完成（五态 + 图标/等级缩放/状态文字） |
| MergePreview | `ui/battle/MergePreview.ts` | 完成（合成前后等级、解锁特性、费用、确认/取消） |
| PausePanel | `ui/battle/PausePanel.ts` | 完成（继续、重开二次确认、返回关卡选择、音效开关） |
| ResultPanel | `ui/battle/ResultPanel.ts` | 完成（胜负横幅、星级、统计、奖励/存档失败、返回） |
| LevelInfoPanel | `ui/level/LevelInfoPanel.ts` + `V2LevelSelectView.ts` | 完成（关卡选择页直接内联同名标签，兼容 G1 验收） |
| V2TowerView / EnemyView / ProjectileView / BattlefieldView / EffectView | `views/battle/*` | 完成 |
| 音效接入 | `audio/V2AudioBridge.ts` | 完成（复用 AudioManager 与现有 13 个 SfxName，无新增 SfxName；无音频素材时 no-op） |

### 事件 → 特效/音效

| 事件 | 特效 | 音效（SfxName） |
|---|---|---|
| 炮塔开火（volleyCount 增加） | 炮口 hit 闪光 + 后坐 | `shoot` |
| 命中 / 暴击 | hit | `hit` / `crit` |
| 爆炸/重炮溅射 | explosion | `explode` |
| 敌人死亡 | enemyDeath | `enemy_die` |
| 漏怪 | enemyReachEnd | `enemy_reach` |
| 合成成功 | merge（金色光效 + 扩散环 + 「合成成功」） | `upgrade` |
| 部署/点击 | — | `click` |
| 招募确认 | — | `skill_pick` |
| 波次清空 | waveClear（「波次清空！」） | `upgrade`（轻） |
| Boss 出现 | bossSpawn（红色扩散环 + 「BOSS 出现！」） | `explode` |
| Boss 击败 | bossDeath | `explode` + `win` |
| 胜利 / 失败 | victory / defeat | `win` / `lose` |
| 暂停面板音效开关 | 写入 v2 存档 `settings.muted/sound` 并即时生效 | — |

## 四、147 张旧素材复用情况

- 复用：`maps/*`（战场背景/道路/装饰）、`enemies/*`（4 种敌人）、`towers/tower_basic`（炮塔占位，tint/缩放/等级环区分 rapid/heavy 与 Lv1-3）、`animations/enemy_normal_*`、`explosion_*`、`hit_spark_*`、`tower_fire_*`（通过 EffectView/TowerView 引用路径）、`bullets/*`、`effects/*`、`ui/icons/*`、`ui/panels/*`、`ui/flow/*`、`ui/rewards/*`、`ui/level/*` 等。
- 不使用：镜面相关 12 张、旧技能卡/技能图标 10 张、旧技能专用子弹/特效 4 张（v2 正式模式不使用镜面/旧技能）。
- 新素材缺口（P0/P1 + 音频）见 `docs/gameplay/g3/G3-ART-GAP-LIST.md`；G3 所有引用路径均带降级（Graphics/颜色），新素材生成后放入约定路径即可生效，无需改代码。

## 五、验证结果

### 1. 自动化测试

- `npm run typecheck`：通过。
- `npm test`：**655 tests / 116 suites / 0 fail**（G2 646 + G3 新增 9）。
- G3 新增测试覆盖：V2Button 三态/禁用/可见性/音效事件；V2Panel/V2ProgressBar；V2AudioBridge 事件映射/未知事件/无节点/挂节点 AudioManager/静音/存档应用；EffectView 对象池（复用不新建、过期回收、暂停冻结、11 种特效）；V2TowerView/EnemyView/ProjectileView 创建/更新/移除；TowerSlotView/RecruitPanel/V2BattleHUD 快照显示；V2BattleView 组合初始化/推进/销毁无残留；V2LevelSelectView 难度/奖励标签。
- G2 原有 646 项全部继续通过，未修改既有断言。

### 2. Cocos Creator 3.8.8 真实预览（G3 验收清单 18 项）

真实编辑器预览 + Edge + Playwright，控制台 0 错误：

| # | 验收项 | 结果 |
|---|---|---|
| 1 | 主界面进入 V2 关卡选择界面正常 | 通过：Main→V2Main→V2LevelSelect |
| 2 | 六个关卡信息与按钮正常显示 | 通过：六关卡片 + 选中后难度/主题/首通奖励/历史星级标签 |
| 3 | 进入战斗后 UI 完整，无素材缺失 | 通过：18 个关键节点全部存在（BattlefieldView/V2TowerView/V2EnemyView/V2ProjectileView/V2EffectView/TopHudPanel/RecruitPanel/MergePreview/InventoryPanel/3 槽位/StartWave/Message/Pause/Back/PauseOverlay/ResultPanel） |
| 4 | HUD 数值与实际战斗数据一致 | 通过：能量/生命/击杀/漏怪/波次/金币随快照更新 |
| 5 | 三选一招募、刷新、部署正常 | 通过：UI 点击招募卡片→部署 slot-1→刷新→招募→部署 slot-2（部署 2 座，能量 120→40，towerVisuals 2） |
| 6 | 三个炮塔槽位状态显示正确 | 通过：空位/待部署/已占用（类型/等级/攻击中/可合成）/选中 |
| 7 | 炮塔攻击、子弹、命中效果正常 | 通过：开火后坐/炮口闪光、弹丸拖尾/光晕、hit 特效；fx 对象池创建 7 个复用 2 个 |
| 8 | 敌人移动、受击、死亡效果正常 | 通过：敌人沿路径移动、受击闪白、死亡特效（enemyDeath） |
| 9 | Boss 出场、攻击、死亡表现正常 | 通过：bossSpawn/bossDeath 特效 + HUD「BOSS 出现！/BOSS 已击败」+ Boss 光环/缩放 + 第 8 波通关 |
| 10 | 炮塔升级、合成动画正常 | 通过：UI 点击两座 rapid → 合成预览（连射 Lv1→Lv2 · 双管强化 · 消耗 10 能量）→ 确认 → Lv2、释放槽位、特效触发（fxCreated 0→1）、音频事件 merge |
| 11 | 暂停、恢复、返回正常 | 通过：暂停遮罩显示，暂停期间敌人视觉数/击杀稳定；重开二次确认（确认/取消）；恢复后继续；暂停面板音效开关写入存档（muted false→true、sound true→false，按钮「音效：关」） |
| 12 | 胜利结算面板完整 | 通过：胜利标题/星级（★★★ 由星级标签与结算数据确认）/统计（第 1 关 · 击杀 82 · 漏怪 0 / 第 8/8 波 · 剩余生命 5/5 / 耗时 65.7s · Boss 已击败）/奖励「获得金币 +100（含首通奖励）」/返回按钮 |
| 13 | 失败结算面板完整 | 通过：失败标题/到达第 1 波 · 漏怪 5/失败不发放通关奖励；存档 totalLosses +1、金币不变 |
| 14 | 背景音乐和音效正常 | 音频事件已接入 AudioBridge（真实预览中记录 audioPlayed 200+，UI/攻击/命中/击杀/漏怪/合成/波次/胜负事件均有映射）；仓库无音频文件，AudioManager 安全 no-op（缺口见 G3-ART-GAP-LIST） |
| 15 | 连续进入战斗 3 次无残留节点 | 通过：3 次加载 battleRoots=1、towerVisuals=0、enemyVisuals=0、fxCreated=0、控制台 0 错误 |
| 16 | 960×640 内无 UI 越界 | 通过：V2Battle 所有非背景/非战场容器节点越界数 0（修正 HUD Boss 标签右越界：宽 150→130、x 408→394） |
| 17 | 控制台无红色错误 | 通过：全程 0 error |
| 18 | 原有 v1 功能不受影响 | 通过：v1 哨兵 `{gold:4321, clearedLevels:[1,2,3]}` 全程不变；V2Main→返回旧版正常；G1/G2 原有测试通过 |

## 六、已知问题与 G4/G5 遗留

1. 仓库无音频素材：13 个 SfxName 映射与调用已完备，放入 `assets/resources/audio/*.mp3` 后生效（G5 真机验证）。
2. 缺失的 P0/P1 美术素材（rapid/heavy 三等级独立外观、Boss 增强、HUD 图标、招募卡片底图、合成/Boss 特效序列帧）以现有素材 + 程序化绘制占位，清单见 `G3-ART-GAP-LIST.md`。
3. 特效序列帧首帧因异步加载可能延迟显示（首帧后缓存复用）；G4/G5 可在预加载阶段预热。
4. 战斗数值/奖励平衡属 G4；微信小游戏构建与真机属 G5。

## 七、G3 完成标准对照

- [x] 战斗系统已完整运行（G2 回退零）
- [x] UI 已按组件拆分（HUD/Recruit/Inventory/TowerSlot/MergePreview/Pause/Result/LevelInfo）
- [x] 炮塔、敌人、子弹均有正式表现（素材 tint/动画/拖尾/光环/对象池特效）
- [x] 战斗过程具备动画和特效（开火后坐、命中、死亡、爆炸、合成、Boss 出场/击败、波次清空、胜负）
- [x] 具备音效反馈链路（AudioManager 接入，无素材降级 no-op）
- [x] 胜利、失败、暂停等界面具备正式产品品质布局（960×640 无越界）
- [x] 原有战斗逻辑和存档完全不回退（冻结模块未改，655 项测试通过，v1 哨兵不变）
- [x] 交付文档：G3-ASSET-INVENTORY / G3-ASSET-MAPPING / G3-ART-GAP-LIST / G3-DELIVERY / screenshots
