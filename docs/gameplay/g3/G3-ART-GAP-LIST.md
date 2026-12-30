# G3 待生成美术/音频缺口清单

日期：2026-12-30
说明：G3 不等待新增素材即可交付（使用现有 147 张 + 程序化绘制）；下列素材按优先级交给用户后续生成，落盘路径 `assets/resources/textures/v2/`（不覆盖 v1 素材）与 `assets/resources/audio/`。

## P0（升级后即可直接替换占位）

| 编号 | 文件 | 用途 | 建议尺寸 | 当前 G3 占位 |
|---|---|---|---|---|
| A1 | `v2/towers/tower_rapid_lv1/2/3.png` | 连射炮塔三等级外观（细长多管、冰蓝） | 256×256 透明 PNG | `tower_basic` + 冰蓝 tint + 等级倍率/能量条 |
| A2 | `v2/towers/tower_heavy_lv1/2/3.png` | 重炮炮塔三等级外观（粗短重甲、暖橙） | 256×256 透明 PNG | `tower_basic` + 暖橙 tint + 等级倍率/炮口环 |
| A3 | `v2/boss/boss_overlay.png` | Boss 纹理增强（可复用 enemy_boss_red） | 128×128 | `enemy_boss_red` + 金色轮廓 + 红色脉冲环 |
| A4 | `v2/ui/icon_energy.png` `icon_wave.png` `icon_kill.png` `icon_leak.png` | HUD 图标 | 64×64 | 文字标签 + 现有 icon_coin/icon_heart/icon_pause |
| A5 | `v2/ui/card_rapid.png` `card_heavy.png` | 招募卡片底图 | 220×110 | `textures/ui/panels/skill_card_blue` / `skill_card_orange`（已复用） |
| A6 | `v2/ui/result_win.png` `result_lose.png` | 结算横幅 | 512×256 | `victory_banner_gold` / `defeat_panel`（已复用） |

## P1（表现增强）

| 编号 | 文件 | 用途 | 当前 G3 占位 |
|---|---|---|---|
| B1 | `v2/fx/merge_burst_01..06.png` | 合成/升级特效序列帧 | `textures/ui/rewards/levelup_golden_rays` + Graphics 扩散环 |
| B2 | `v2/fx/boss_spawn_01..04.png` | Boss 出场特效 | 红色脉冲环 + 屏幕提示标签 |
| B3 | `v2/ui/panel_nine_slice.png` `btn_primary_blue.png` `btn_gold.png` | 统一九宫格面板 | 现有 `panel_large_blue`/`button_primary_blue`/`button_primary_gold` |
| B4 | `v2/fx/bullet_rapid.png` `bullet_heavy.png` | 区分 fast/heavy 弹丸外观 | 现有 `bullet_normal` + 颜色/尺寸（Graphics 圆点 + Sprite） |

## 音频（当前仓库无音频素材）

| 编号 | 文件（`assets/resources/audio/`） | 事件 | 当前状态 |
|---|---|---|---|
| S1 | `click.mp3` | UI 按钮 | AudioManager no-op（无资源，安全降级） |
| S2 | `shoot.mp3` / `hit.mp3` / `crit.mp3` / `explode.mp3` | 炮塔攻击/命中/暴击/溅射 | 同上 |
| S3 | `enemy_die.mp3` / `enemy_reach.mp3` | 击杀/漏怪 | 同上 |
| S4 | `upgrade.mp3` / `skill_pick.mp3` / `win.mp3` / `lose.mp3` | 合成升级/招募/胜负 | 同上 |

生成后无需改代码：G3 已通过 `V2AudioBridge` 在事件点上调用 `AudioManager.playSfx(name)`；文件放入 `assets/resources/audio/` 并刷新编辑器即可生效。
