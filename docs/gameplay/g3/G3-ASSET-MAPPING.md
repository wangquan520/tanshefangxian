# G3 素材映射表

日期：2026-12-30
说明：每张被 G3 表现的资源 → 使用组件/节点；新增素材未到位时所有代码路径均降级为 Graphics/颜色绘制，不抛错。

## 战斗表现（views/battle）

| 资源路径（`textures/...`） | 使用方 | 用途 |
|---|---|---|
| `maps/tile_stone`、`maps/road_straight`、`maps/tile_arrow`、`maps/base_gate` | `BattlefieldView` | 复用 v1 `BattlefieldArt` 思路铺设地面/道路/转角/装饰（v2 战场尺寸 960×640，坐标与 `DEFAULT_BATTLEFIELD.enemyPath` 一致） |
| `maps/crate_wood`、`energy_crystal`、`energy_canister`、`rock_bush`、`barrel_metal`、`tree`、`supply_box` | `BattlefieldView` | 边缘装饰（与 v1 相同坐标表） |
| `animations/enemy_normal_idle_01..04` | `EnemyView` | normal 敌人待机（4 帧循环，0.2s/帧） |
| `animations/enemy_normal_walk_01..04` | `EnemyView` | 敌人移动（4 帧循环） |
| `animations/enemy_normal_hit_01..02` | `EffectView` | 受击闪白/火花（`hit` 特效） |
| `animations/enemy_normal_death_01..04` | `EffectView` | 死亡溶解（`enemyDeath` 特效） |
| `animations/explosion_01..06` | `EffectView` | 重炮爆炸/死亡爆炸 |
| `animations/hit_spark_01..06` | `EffectView` | 命中火花 |
| `animations/tower_fire_01..04` | `V2TowerView` | 炮口闪光（攻击时短暂播放） |
| `animations/shockwave_01..06` | `EffectView` | 合成/升级冲击波 |
| `enemies/enemy_normal_green`、`enemy_fast_purple`、`enemy_tank_blue`、`enemy_boss_red` | `EnemyView` | 四类敌人基础帧（动画缺失时回退） |
| `bullets/bullet_normal`、`bullet_explosion` | `ProjectileView` | rapid/heavy 弹丸 |
| `effects/effect_explosion`、`effect_smoke`、`effect_ice_burst`、`effect_critical_star`、`effect_purple_ring` | `EffectView` | 爆炸/烟/冰爆/暴击/冲击环 |
| `towers/tower_basic` | `V2TowerView` | rapid/heavy 基础炮塔（tint 区分 + 等级缩放 + 能量条） |
| `ui/rewards/levelup_golden_rays` | `EffectView` | 合成/升级光效 |
| `ui/icons/icon_coin`、`icon_heart`、`icon_star`、`icon_pause`、`icon_play` | `V2BattleHUD` / 面板 | HUD 与按钮图标 |
| `ui/panels/skill_card_blue`、`skill_card_orange` | `RecruitPanel` | 招募卡片底图（rapid 蓝 / heavy 橙） |
| `ui/panels/panel_large_blue`、`bar_track_dark`、`bar_progress_fill_blue`、`bar_health_fill_red` | `RelicPanel` 通用/common | 面板与进度条 |
| `ui/panels/victory_banner_gold`、`ui/flow/defeat_panel`、`ui/flow/level_complete_stars` | `ResultPanel` | 胜利/失败横幅与星级 |
| `ui/flow/pause_overlay` | `PausePanel` | 暂停遮罩 |
| `ui/flow/retry_icon`、`home_button_blue`、`ui/icons/icon_home` | `PausePanel`/`ResultPanel` | 重开/返回图标 |
| `startup/splash_background`、`title_emblem_frame` | V2Main/V2LevelSelect（G1） | 主菜单背景/标题框（沿用 G1） |

## 不使用（v1 旧技能/镜面专用）

`mirrors/*`、`animations/mirror_*`、`ui/skills/*`、`ui/feedback/*`、`bullets/bullet_pierce|bullet_split|bullet_chain_lightning`、`effects/effect_chain_lightning`。

## 音效（AudioManager SfxName）

| 事件 | SfxName | 说明 |
|---|---|---|
| UI 按钮（开始/刷新/招募/部署/合成/暂停/返回/设置） | `click` | `V2AudioBridge.play('click')` |
| 招募确认 | `skill_pick` | `chooseOffer` 成功 |
| 部署 | `click` | `handleSlotClick` 部署成功 |
| 合成成功 | `upgrade` | `confirmMerge` 成功 |
| 炮塔攻击 | `shoot` | 由 `V2BattleController` 的通报 hook（`towerFired` 帧事件）触发；内部节流由 AudioManager 负责 |
| 子弹命中 | `hit` / `crit` | BattleFx `hit` 且 `isCrit` |
| 爆炸/溅射 | `explode` | BattleFx `explosion` |
| 敌人死亡 | `enemy_die` | BattleFx `enemyDeath` |
| 漏怪 | `enemy_reach` | `enemyReachedEnd` 事件 |
| Boss 出场 | `enemy_die`（低音）或静默 | 无独立 Boss 音效名；G3 用 `explode` 提示 |
| Boss 击败 | `explode` + `win` | Boss 死亡 |
| 波次清空 | `upgrade`（轻） | 进入 WAVE_CLEAR |
| 胜利 / 失败 | `win` / `lose` | 结算 |
