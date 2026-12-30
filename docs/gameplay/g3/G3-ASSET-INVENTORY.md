# G3 素材盘点（T3-1）

日期：2026-12-30
来源：`assets/resources/textures/`（147 张 PNG）+ 仓库音频检查（`assets/resources/audio` 不存在，无音频素材）+ `docs/art/V2_ASSET_MANIFEST.md`。

## 1. 纹理资源总表（147 张）

| 分类 | 目录 | 数量 | 文件清单（摘要） | 尺寸/说明 |
|---|---|---:|---|---|
| 动画序列 | `textures/animations/` | 48 | `enemy_normal_idle_01..04`、`enemy_normal_walk_01..04`、`enemy_normal_hit_01..02`、`enemy_normal_death_01..04`、`explosion_01..06`、`hit_spark_01..06`、`tower_fire_01..04`、`shockwave_01..06`、`mirror_bounce_01..04`、`mirror_invalid_01..04`、`mirror_placement_01..04` | 透明底序列帧；镜像相关 12 张为 v1 旧技能专用，v2 不使用 |
| 子弹 | `textures/bullets/` | 6 | `bullet_normal`、`bullet_explosion`、`bullet_critical`、`bullet_pierce`、`bullet_split`、`bullet_chain_lightning` | 透明底；v2 使用 normal / explosion（重炮 Lv2+ 溅射）；pierce/split/chain 为旧技能专用 |
| 特效 | `textures/effects/` | 6 | `effect_explosion`、`effect_ice_burst`、`effect_purple_ring`、`effect_smoke`、`effect_critical_star`、`effect_chain_lightning` | 透明底；v2 使用 explosion / smoke / ice_burst（合成/升级），chain_lightning 为旧技能专用 |
| 敌人 | `textures/enemies/` | 4 | `enemy_normal_green`、`enemy_fast_purple`、`enemy_tank_blue`、`enemy_boss_red` | 透明底，俯视偏斜视角；v2 四种敌人全部复用 |
| 地图 | `textures/maps/` | 12 | `tile_stone`、`road_straight`、`road_curve`、`base_gate`、`crate_wood`、`energy_crystal`、`energy_canister`、`rock_bush`、`barrel_metal`、`tree`、`supply_box`、`tile_arrow` | 地图瓦片/装饰；v2 战场背景复用 `BattlefieldArt` 思路 |
| 镜面 | `textures/mirrors/` | 3 | `mirror_normal`、`mirror_blue`、`mirror_purple` | v2 不使用（v2 取消镜面反射） |
| 启动 | `textures/startup/` | 6 | `app_icon`、`splash_background`、`title_emblem_frame`、`version_plate`、`loading_track`、`startup_energy_burst` | 主菜单/加载 |
| 炮塔 | `textures/towers/` | 1 | `tower_basic` | 仅一张通用炮塔；rapid/heavy 与等级无独立外观（需陆 G3 通过 tint/缩放/附加几何区分，新增素材列入待生成清单） |
| UI | `textures/ui/` | 61 | 见下表 | 面板/图标/关卡/奖励/引导 |

### UI 目录细分

| 子目录 | 数量 | 典型文件 | v2 复用 |
|---|---:|---|---|
| `ui/icons/` | 15 | `icon_coin`、`icon_heart`、`icon_star`、`icon_pause`、`icon_play`、`icon_settings`、`icon_home`、`icon_crown`、`icon_gem`、`icon_chest`、`icon_gift`、`icon_help`、`icon_chart`、`icon_calendar`、`icon_trophy` | 金币/生命/星级/暂停/设置/首页/波次相关图标 |
| `ui/panels/` | 12 | `panel_large_blue`、`button_primary_blue`、`button_primary_gold`、`button_upgrade_green`、`bar_track_dark`、`bar_health_fill_red`、`bar_progress_fill_blue`、`victory_banner_gold`、`reward_panel_gold`、`skill_card_blue/orange/purple` | 面板/按钮底图；招募卡片可复用 `skill_card_blue`（rapid）/`skill_card_orange`（heavy）；v2 不显示旧技能卡黄色/紫色 |
| `ui/flow/` | 6 | `defeat_panel`、`level_complete_stars`、`pause_overlay`、`broken_shield`、`home_button_blue`、`retry_icon` | 失败面板/星级/暂停遮罩/重试 |
| `ui/level/` | 5 | `chapter_entry_panel`、`level_completed_badge`、`level_node_current`、`level_node_locked`、`level_node_normal`、`level_number_hexagon` | 关卡卡片复用六边形编号框/锁定/当前节点 |
| `ui/rewards/` | 6 | `coin_burst`、`coin_fly_trail`、`gem_burst`、`levelup_golden_rays`、`reward_chest_open`、`success_check_glow` | 胜利奖励/升级/合成反馈 |
| `ui/feedback/` | 4 | `skill_card_selected_*`、`skill_release_fullscreen_flash` | v2 不使用（旧技能专用） |
| `ui/skills/` | 6 | `skill_chain_lightning` 等 | v2 不使用（旧技能专用） |
| `ui/tutorial/` | 5 | `click_ripple`、`guide_arrow`、`guide_hand`、`highlight_frame`、`speech_bubble`、`skip_button` | v2 引导预留（G4 第一关引导使用） |

## 2. 音频资源

- `assets/resources/audio/` 不存在：仓库当前 **没有任何音频文件**。
- `AudioManager`（`assets/scripts/core/AudioManager.ts`）已实现 13 个 `SfxName`：`shoot`、`hit`、`crit`、`reflect`、`explode`、`chain`、`enemy_die`、`enemy_reach`、`click`、`win`、`lose`、`skill_pick`、`upgrade`；无素材时安全降级为 no-op。
- v2 复用映射：
  - `click` ← UI 按钮
  - `shoot` ← 炮塔攻击（rapid/haavy 共用）
  - `hit`/`crit` ← 子弹命中 / 暴击
  - `explode` ← 重炮溅射/爆炸
  - `enemy_die` ← 敌人死亡
  - `enemy_reach` ← 漏怪
  - `upgrade` ← 合成/升级成功
  - `win`/`lose` ← 胜负结算
  - `skill_pick` ← 招募确认
  - 无对应名的 Boss 出场/死亡、波次清空目前复用 `enemy_die`/`win`/`upgrade` 或静默（不新增 SfxName，避免改 AudioState/AudioManager 冻结接口）。

## 3. 结论

- 复用 147 张中约 120 张（去重镜像/旧技能相关 27 张不用）。
- 需生成的新素材（P0/P1）见 `G3-ART-GAP-LIST.md`；G3 以现有素材 + 程序化绘制（Graphics/tint/缩放/描边/粒子化光效）完成正式表现，新增素材清单交用户后续生成。
