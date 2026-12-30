# resources 资源约定（Cocos Creator 3.x）—— 新素材包（147 张 PNG）

> 旧版 88 张素材（`tower_idle` / `enemy_normal_move` / `bullet_trail` / `bullet_bounce` / `chain_lightning` /
> `hit_*` 等）已全部废弃并删除。当前以 `sucai/generated_assets/cocos_import/textures` 新素材包为准，
> 已由 `tools/import_generated_assets.py` 批量导入并同步到下列三处：
>
> 1. 仓库交付目录：`assets/` 顶层（`animations/ bullets/ effects/ enemies/ maps/ mirrors/ startup/ towers/ ui/` + `animations/animations.json`）
> 2. 仓库 Cocos 资源目录：`assets/resources/textures/`（147 张 PNG，供 `resources.load/loadDir` 读取）
> 3. Cocos 工程资源目录：`D:\games\tanshefangxian\NewProject_1\assets\resources\textures\`（147 张 PNG）
>
> 三份内容完全一致，**重新导入时只需运行**（仓库根目录）：
>
> ```powershell
> python tools/import_generated_assets.py
> python tools/check_assets_v2.py
> ```
>
> 注意：`tools/import_generated_assets.py` 只读取 `sucai/` 源目录，不修改源文件；不删除旧目录时请先确认旧素材已废弃。

## 目录与命名（战斗层实际加载的 5 类 + 动画）

| 逻辑名称 | 分类/目录 | 新素材文件名 | 代码映射（`BattleViewHelpers.ts`） |
|---|---|---|---|
| 炮塔静态图 | `towers/` | `tower_basic`（512×512） | `Tower.ts` 直接取 `tower_basic`；发射播 `tower_fire` 4 帧 |
| 反射镜 | `mirrors/` | `mirror_normal`（普通 灰蓝）/ `mirror_blue`（强化 亮蓝）/ `mirror_purple`（分裂 紫），256×256 | `mirrorTextureName(kind)` |
| 怪物 | `enemies/` | `enemy_normal_green` / `enemy_fast_purple` / `enemy_tank_blue`（256×256）、`enemy_boss_red`（512×512） | `enemyTextureName(type)` |
| 子弹 | `bullets/` | `bullet_normal` / `bullet_critical` / `bullet_split` / `bullet_pierce` / `bullet_explosion` / `bullet_chain_lightning`（128×128） | `bulletTextureName(state)` 返回 `bullet_normal` / `bullet_critical` / `bullet_split`；其余技能弹贴图已导入备用 |
| 特效单帧 | `effects/` | `effect_chain_lightning` / `effect_critical_star` / `effect_explosion` / `effect_ice_burst` / `effect_purple_ring` / `effect_smoke`（256×256） | `EFFECT_TEXTURE_NAMES` / `effectTextureName()`；`GameManager.spawnFx` 使用 |
| 序列帧动画 | `animations/<key>/<frameName>.png`（256×256，48 帧） | 见下表 | `ANIM_SPECS` / `animFrameNames(key)` |

`resource` 路径格式：`textures/<cat>/<name>/spriteFrame`、`textures/animations/<key>/<frameName>/spriteFrame`。
`AssetProvider` 启动时 `resources.loadDir` 探测 5 个分类目录 + 11 个动画目录，`name` 不可靠时按 `KNOWN_TEXTURES` /
`animFrameNames` 逐文件 `resources.load` 补加载；任何素材缺失自动回退 `Graphics` 占位（游戏流程仍可完整运行）。

## 动画规格（11 组 48 帧，与 `assets/animations/animations.json`、`BattleViewHelpers.ANIM_SPECS` 一致）

| 动画 key | 帧数 | fps | 循环 | 帧文件名 | 用途/接入 |
|---|---:|---:|---|---|---|
| `tower_fire` | 4 | 12 | 否 | `tower_fire_01..04` | Tower 发射序列帧 |
| `enemy_normal_idle` | 4 | 8 | 是 | `enemy_normal_idle_01..04` | Enemy 普通怪静止待机 |
| `enemy_normal_walk` | 4 | 10 | 是 | `enemy_normal_walk_01..04` | Enemy 普通怪移动 |
| `enemy_normal_hit` | 2 | 12 | 否 | `enemy_normal_hit_01..02` | Enemy 普通怪受击（`hitFlash` 时） |
| `enemy_normal_death` | 4 | 10 | 否 | `enemy_normal_death_01..04` | Enemy 普通怪死亡 |
| `explosion` | 6 | 12 | 否 | `explosion_01..06` | GameManager 爆炸/死亡爆炸 |
| `hit_spark` | 6 | 15 | 否 | `hit_spark_01..06` | GameManager 命中火花（`hitSpark`） |
| `mirror_bounce` | 4 | 12 | 否 | `mirror_bounce_01..04` | Bullet 反弹闪光 / GameManager `reflect` |
| `mirror_invalid` | 4 | 8 | 否 | `mirror_invalid_01_red_outline` / `02_cross` / `03_shake` / `04_fade` | 已导入，暂未接入（镜子无效放置反馈备用） |
| `mirror_placement` | 4 | 8 | 否 | `mirror_placement_01_selected` / `02_rotate` / `03_valid` / `04_confirmed` | 已导入，暂未接入（镜子放置/旋转反馈备用） |
| `shockwave_ring` | 6 | 12 | 否 | `shockwave_01..06`（**无目录前缀**） | GameManager `shockwave`（敌人到达终点） |

> 帧命名规则：缺省为 `<key>_01..`（从 01 开始）；`mirror_invalid` / `mirror_placement` / `shockwave_ring` 在
> `ANIM_SPECS` 中用 `frames` 显式列出帧名。旧 `ANIM_SPECS` 中的 `tower_idle` / `enemy_normal_move` / `bullet_trail` /
> `bullet_bounce` / `chain_lightning` 已下线（新素材包不存在），代码已改为静态 `tower_basic` + `tower_fire`、
> `enemy_normal_walk`、`mirror_bounce`、`effect_chain_lightning` 单帧等；子弹拖尾节点 `BulletTrail` 保留但默认隐藏。

## 已导入但暂未接入游戏 UI/地图的素材（备用，可后续逐步接入）

- `maps/`（12 张，长边 ≤256）：`barrel_metal` `base_gate` `crate_wood` `energy_canister` `energy_crystal` `road_curve` `road_straight` `rock_bush` `supply_box` `tile_arrow` `tile_stone` `tree`
- `startup/`（6 张）：`app_icon` 256 / `loading_track` 512 / `splash_background` 540×960 不透明 / `startup_energy_burst` 256 / `title_emblem_frame` 384 / `version_plate` 512
- `ui/`（61 张）：`icons/` 15（128×128）、`panels/` 12、`skills/` 6（256×256）、`level/` 6、`flow/` 6、`tutorial/` 6、`rewards/` 6、`feedback/` 4

> 当前游戏 UI、地图背景、技能卡片仍由 `Graphics` 程序化绘制，上述素材只完成了导入与校验，
> 尚未在 `MainUI / BattleUI / SkillUI / ResultUI / GameManager` 中引用；`AssetProvider` 也仍只加载 5 个战斗分类。

## 去背景处理记录（16 张 RGB 动画帧）

新素材包中 16 张动画帧为 RGB 无透明通道（如 `enemy_normal_death_01..03`、`enemy_normal_hit_01..02`、
`enemy_normal_idle_02`、`enemy_normal_walk_01..04`、`mirror_invalid_03/04`、`mirror_placement_03/04`、`tower_fire_02/04`）。
`tools/import_generated_assets.py` 采用「浅色低饱和像素 `(max>165 & max-min<65)` + 从画布四边 4 邻域 BFS 泛洪」
抠图并缩放为 256×256 RGBA，四角透明；`startup/splash_background` 与两张 `ui/feedback` 满版素材保留不透明。
`mirror_placement_03_valid` 源图背景占比 0.971 属源图本身造型（浅色满版背景 + 居中绿色小镜面/对勾），非误抠。

## 体积说明（微信主包限制）

三处目录各约 **14.41 MB**（147 张 PNG，optimize=True 后合计），其中交付目录单份按分类约：
`ui` 8.28 MB / `animations` 2.69 MB / `startup` 1.35 MB / `maps` 0.78 MB / `enemies` 0.43 MB / `effects` 0.39 MB /
`towers` 0.23 MB / `mirrors` 0.17 MB / `bullets` 0.10 MB。

**微信小游戏主包上限 4 MB（分包总计 20 MB，以官方最新规则为准）**：当前 147 张全放主包会超限，发布前必须：
① 将非首屏素材（`ui/`、`maps/`、`startup/` 以及 `animations/`）拆到分包或独立 Asset Bundle（Cocos 3.x 配置 Bundle 后按 bundle 加载），
或 ② 用 TinyPNG/WebP/ASTC 纹理压缩进一步减小体积。本仓库尚未做分包/压缩（属真实构建阶段工作）。

## 音效资源约定（Step 5 新增，当前为空，尚未生产素材）

`AudioManager`（`assets/scripts/core/AudioManager.ts`）通过 `resources.load('audio/<name>', AudioClip)` 懒加载音效，
约定把音频文件放到 `assets/resources/audio/` 下，文件名（不含扩展名）对应 `AudioState.SFX_NAMES`：

| 音效名 | 资源路径 | 触发点（GameManager 事件） |
|---|---|---|
| `shoot` | `audio/shoot` | `bulletFired`（炮塔发射） |
| `hit` | `audio/hit` | `bulletHit`（非暴击命中） |
| `crit` | `audio/crit` | `bulletHit`（暴击命中） |
| `reflect` | `audio/reflect` | `bulletReflected` / 点击反射镜旋转 |
| `explode` | `audio/explode` | Boss 击杀（普通爆炸特效暂无独立事件，由 hit/explode 在 Boss 击杀时触发） |
| `chain` | `audio/chain` | 连锁闪电（预留，当前由特效事件触发，GameManager 暂未接入） |
| `enemy_die` | `audio/enemy_die` | `enemyKilled` |
| `enemy_reach` | `audio/enemy_reach` | `enemyReachedEnd` |
| `click` | `audio/click` | 开始游戏 / 回主菜单等按钮动作 |
| `win` | `audio/win` | `battleWin` |
| `lose` | `audio/lose` | `battleLose` |
| `skill_pick` | `audio/skill_pick` | `skillChosen` |
| `upgrade` | `audio/upgrade` | 永久升级购买成功 |

**没有音频素材时**：`resources.load` 失败会被 `AudioManager` 吞掉并记为 failed（每个音效最多尝试一次，不重复刷日志），
所有 `playSfx` 都是安全 no-op，游戏流程完整可运行。放入音频文件（mp3/aac/ogg，建议短促、单声道、<100KB）
并在 Cocos Creator 中导入后即自动生效（无需改代码）。微信小游戏对音频格式/并发的限制需在真机确认。
