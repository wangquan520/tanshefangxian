# 《弹射防线》2.0 正式版素材清单（G0）

日期：2026-12-30
状态：G0 盘点；新增素材待用户后续生成。

## 1. 现有素材（v1，assets/resources/textures 共 147 张 PNG）

| 目录 | 数量 | 典型文件 | v2 复用方式 |
| --- | ---: | --- | --- |
| `ui/` | 61 | icons/icon_coin、icon_heart、icon_star、icon_pause、icon_settings；panels/button_primary_blue、panel_large_blue；flow/defeat_panel、level_complete_stars；level/level_node_*；tutorial/* | HUD 图标、关卡选择、结算、引导可直接复用 |
| `animations/` | 48 | enemy_normal_walk/idle/hit/death、explosion、hit_spark、tower_fire、shockwave | 敌人动画、命中/爆炸、炮塔开火可复用 |
| `maps/` | 12 | road_straight、road_curve、tile_stone、base_gate、crate_wood、energy_canister、energy_crystal、rock_bush、supply_box、tree、barrel_metal、tile_arrow | 道路/障碍/基地门可复用；v1 伪 3D 道路绘制思路（BattlefieldArt）可迁移 |
| `effects/` | 6 | effect_explosion、effect_ice_burst、effect_purple_ring、effect_smoke、effect_critical_star、effect_chain_lightning | 命中/爆炸可复用（chain_lightning 属旧技能，v2 不用） |
| `startup/` | 6 | app_icon、splash_background、title_emblem_frame、version_plate、loading_track、startup_energy_burst | 启动/主菜单可复用 |
| `bullets/` | 6 | bullet_normal、bullet_explosion、bullet_critical、bullet_pierce、bullet_split、bullet_chain_lightning | 普通/爆炸弹可复用；pierce/split/chain 属旧技能，v2 不用 |
| `enemies/` | 4 | enemy_normal_green、enemy_fast_purple、enemy_tank_blue、enemy_boss_red | 全部复用（4 种敌人） |
| `towers/` | 1 | tower_basic | 仅作 rapid/heavy 临时占位 |
| `mirrors/` | 3 | mirror_normal、mirror_blue、mirror_purple | v2 正式模式不用（镜面不保留） |

另有 `assets/animations/` 下的候选帧（enemy_normal_*、explosion、hit_spark、mirror_* 等）。

## 2. 必须新增（待生成）

| 编号 | 对象 | 用途 | 建议尺寸 | 优先级 | 当前占位 |
| --- | --- | --- | --- | --- | --- |
| A1 | `tower_rapid_lv1/2/3.png` | 连射炮塔三等级外观 | 256×256（透明底） | P0 | 共用 tower_basic，无等级区分 |
| A2 | `tower_heavy_lv1/2/3.png` | 重炮炮塔三等级外观 | 256×256（透明底） | P0 | 共用 tower_basic |
| A3 | `road_side_* / road_corner_*` | 道路侧边与转角厚度 | 按瓦片 128/256 | P0 | 程序化 Graphics |
| A4 | `boss_*.png` 1–2 | Boss 外观确认/增强 | 128×128+ | P0 | 复用 enemy_boss_red（可用） |
| A5 | `hud_*.png` 8–12 | 能量/金币/生命/波次/升级/炮塔图标 | 32×32 / 64×64 | P0 | 纯文字（可复用 v1 ui/icons） |
| A6 | `card_rapid.png / card_heavy.png` | 招募卡片底图 | 220×110 ×2 套 | P0 | 纯色圆角面板 |
| A7 | `tower_*_selected/upgrade` 4–6 | 选中/可合成/升级状态 | 256×256 | P1 | 描边色 |
| A8 | `result_win.png / result_lose.png / star_*` | 结算 | 512×256 / 64×64 | P1 | 文字面板 |
| A9 | `merge_fx_*` 2–3 | 合成特效 | 128×128 序列帧 | P1 | 无 |
| A10 | `btn_*.png / panel_*.png` 6–10 | 按钮/面板九宫格 | 128×128 | P1 | 纯色圆角 |

## 3. 待生成素材清单（给用户）

> 后续由用户自行生成；生成后按 `docs/art/V2_ART_STYLE_GUIDE.md` 命名落盘到 `assets/resources/textures/v2/`。

1. **Rapid 炮塔 Lv1 / Lv2 / Lv3**（轻型、细长多管、冰蓝、射速感；三等级递进）
2. **Heavy 炮塔 Lv1 / Lv2 / Lv3**（重型、粗炮管、大底座、暖橙金属；三等级递进）
3. **道路侧边金属护板 & 90° 转角平台**（P0）
4. **Boss 外观**（在 enemy_boss_red 基础上确认或重绘）
5. **HUD 图标一套**（能量、金币、生命、波次、击杀、漏怪、升级、炮塔）
6. **招募卡片底图** rapid/heavy 各一套
7. **胜利/失败结算横幅 + 星级图标**（可用 v1 flow/level_complete_stars）
8. **炮塔选中/可合成/升级状态**（P1）
9. **合成特效序列帧**（P1）
10. **按钮/面板九宫格**（P1）

## 4. 管理规范

- 新素材统一放 `assets/resources/textures/v2/`，不覆盖 v1 147 张。
- 必须逐张记为独立透明 PNG；不接受拼接总览图作为游戏素材。
- 交付时附：尺寸、锚点、旋转中心、来源提示词、替换前后对比截图。
- 生成提示词见 `docs/art/V2_ASSET_GENERATION_PROMPTS.md`。
