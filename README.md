# 弹射防线 · Cocos Creator 3.x + TypeScript 微信小游戏

2D 俯视角轻度 Roguelike 塔防：炮塔自动发射子弹，玩家点击旋转反射镜改变弹道，配合局内技能三选一（穿透 / 分裂 / 爆炸 / 连锁闪电等）连续清屏。

当前进度：**Step 5（打磨与测试）**、**基础战斗体验优化（7 项）** 与 **新素材包替换（147 张 PNG / 11 组动画）** 已完成——微信小游戏适配扩展、音频管理（无素材安全运行）、新手引导、切后台自动保存/暂停、Boss 顶部血条、Canvas 尺寸校验、cc mock 流程测试、发布配置模板与文档已写入；本阶段完成反射镜鼠标/触屏拖动旋转、反射计算核对、反弹后连续命中、命中闪光/受击反馈/死亡爆炸、连击反馈、敌人移动动画去排队感、正式画面隐藏 FPS 面板并保留开发开关；并已将素材全部替换为用户新素材包 `sucai/generated_assets/cocos_import/textures`（旧 88 张全部删除），同步更新贴图命名/动画规格/加载与特效映射及测试。`npm run verify` 通过（typecheck 0 错误 + 492 项测试全过）。
> 说明：本机没有安装 Cocos Creator 编辑器，组件层只通过 `types/cc.d.ts` 做了 TypeScript 类型检查、纯逻辑单测与 **cc mock 流程测试**（Node 中模拟 'cc' 模块驱动 GameManager），**尚未在编辑器/微信开发者工具/真机中运行验证**（详见文末「待实机验证清单」「已知未完成项」）。

---

## 一、目录结构

```
assets/
├── scripts/
│   ├── core/
│   │   ├── GameManager.ts       流程总控（挂 Canvas）：状态机、运行时节点构建、输入、渲染同步、对象池、特效、结算/存档/广告、音效触发、引导、切后台自动保存
│   │   ├── EventManager.ts      类型安全事件总线（纯 TS）
│   │   ├── ConfigManager.ts     全局数值配置（纯 TS，深冻结）
│   │   ├── LevelConfig.ts       5 关 × 10 波配置与解锁（纯 TS）
│   │   ├── BattleViewHelpers.ts 组件层纯逻辑：坐标换算、镜面点击命中、贴图命名、尺寸、文案、结算、升级列表、Boss 血条状态、Canvas 尺寸校验（不依赖 cc）
│   │   ├── TutorialConfig.ts    新手引导步骤/文案/提示数据（纯 TS，Step 5）
│   │   ├── AudioState.ts        音效名映射与静音/音量状态（纯 TS，Step 5）
│   │   ├── AudioManager.ts      音效加载与播放（依赖 cc AudioSource/AudioClip；无素材安全 no-op，Step 5）
│   │   ├── DebugConfig.ts       开发调试开关（纯 TS；默认隐藏引擎 FPS/性能面板，支持 __TANCE_DEBUG__ / ?debug=1 / 存储键开启）
│   │   ├── ObjectPool.ts        通用对象池（纯 TS）
│   │   └── AssetProvider.ts     贴图/序列帧加载与索引，失败静默回退 Graphics 占位（依赖 cc）
│   ├── battle/
│   │   ├── BattleSimulation.ts  纯逻辑战斗模拟（无 cc 依赖，核心规则由 tests/ 下单元测试覆盖）
│   │   ├── BattlefieldConfig.ts 默认战场布局（960×640）
│   │   ├── WaveManager.ts       波次出生时刻表
│   │   ├── CollisionManager.ts  碰撞/范围/连锁查询
│   │   ├── ReflectMath.ts       反射公式、圆与旋转矩形碰撞
│   │   ├── Mirror.ts            反射镜组件（同步位置/角度/贴图 + 点击缩放闪光反馈）
│   │   ├── Tower.ts             炮塔组件（静态 tower_basic + tower_fire 单次 4 帧 / 占位）
│   │   ├── Bullet.ts            子弹组件（对象池成员，位置/朝向/暴击/分裂贴图或占位圆、mirror_bounce 反弹闪光）
│   │   └── Enemy.ts             怪物组件（对象池成员，血条、普通怪待机/移动/受击/死亡序列帧、占位圆）
│   ├── skill/
│   │   ├── SkillConfig.ts       12 种技能定义与抽取（v1 实现 8 种）
│   │   └── SkillManager.ts      局内技能等级与派生修正
│   ├── progression/
│   │   ├── UpgradeManager.ts    3 项永久升级规则与价格
│   │   └── SaveManager.ts       本地存档（微信 storage / localStorage / 内存回退；Step 5 扩展 tutorialDone / settings.muted / settings.volume）
│   ├── ui/
│   │   ├── uiWidgets.ts         运行时 UI 工具（UINode/Label/圆角面板/触摸按钮 + 按下反馈）
│   │   ├── MainUI.ts            主界面 + 关卡选择 + 炮塔升级三个子视图
│   │   ├── BattleUI.ts          顶部（关卡/波次/生命/金币）、底部（技能列表/暂停）、暂停遮罩、Boss 顶部血条（Step 5）、新手引导提示条（Step 5）
│   │   ├── SkillUI.ts           技能三选一覆盖层（稀有度颜色、方向标签）
│   │   └── ResultUI.ts          胜利 / 失败结算界面
│   └── platform/
│       └── WeChatAdapter.ts     存储、激励视频（可配置广告位/超时保护）、短震动、切后台/回前台订阅、系统信息与安全区（Step 5 扩展）
├── resources/
│   ├── README.md                新素材目录约定、导入命令、动画规格与音效资源约定
│   └── textures/                新素材运行副本（147 PNG：towers/ mirrors/ enemies/ bullets/ effects/ animations/ maps/ startup/ ui/）
├── animations/                  11 组动画 48 帧 + animations.json（新素材交付目录）
├── towers/  mirrors/  enemies/  bullets/  effects/
│                                新素材静态图交付目录（check_assets_v2.py 校验路径）
├── maps/  startup/  ui/         新素材地图/启动/UI 备用素材（已导入校验，暂未接入游戏 UI）
docs/
└── wechat-project.config.template.json   微信小游戏 project.config.json 参考模板（仅文档，不参与构建）
types/
└── cc.d.ts                      Cocos Creator 3.x 最小类型声明（按真实 API 补充，Step 5 新增 AudioClip/AudioSource）
tests/                           纯逻辑单元测试 + 流程测试（node:test）
├── mocks/ccMock.ts              测试专用 'cc' 运行时 mock（不进入构建/不影响 typecheck）
├── helpers/ccHook.ts            把 require('cc') 重定向到 ccMock 的钩子
└── gameManagerFlow.test.ts      用 cc mock 驱动 GameManager 全流程（Step 5）
tools/                           素材生成与校验脚本
```

---

## 二、组件结构 / 职责

`GameManager`（`@ccclass('GameManager') extends Component`）挂在 Canvas 上，运行时自动构建全部节点（**不需要预制体，也不用手动创建子节点**）：

```
Canvas (UITransform 960×640, GameManager)
├── BattleRoot                       [战斗层，自下而上渲染]
│   ├── BackgroundLayer              Graphics：深蓝底 + 网格 + 边界 + 怪物路径 + 出怪点/防线终点标记
│   ├── MirrorLayer                  Mirror_0 …（Mirror 组件：贴图 mirror_normal/blue/purple 或 Graphics 占位）
│   ├── EnemyLayer                   Enemy × N（对象池复用：贴图/待机/移动/受击/死亡序列帧/血条）
│   ├── BulletLayer                  Bullet × N（对象池复用：bullet_normal/critical/split 或占位圆点，mirror_bounce 反弹闪光）
│   ├── TowerLayer                   Tower（Tower 组件：tower_basic 静态图 + tower_fire 4 帧序列帧）
│   └── FxLayer                      特效节点池（explosion/hit_spark/mirror_bounce/shockwave_ring 序列帧；effect_* 单帧；Graphics 回退）
└── UIRoot                           [UI 层，最上层]
    ├── MainUI                       MainUI：主界面 / 关卡选择 / 炮塔升级
    ├── BattleUI                     BattleUI：HUD + 暂停遮罩
    ├── SkillUI                      SkillUI：技能三选一覆盖层
    └── ResultUI                     ResultUI：胜利 / 失败结算
```

数据流（逻辑与 UI 分离）：

- **逻辑层**：`BattleSimulation` 纯 TS 模拟，不接触节点；通过 `eventBus` 派发 `waveStart / bulletFired / enemyKilled / lifeChanged / goldChanged / skillChosen / battleWin / battleLose / pauseChanged`。
- **渲染层**：`GameManager.update(dt)` 在 Battle 状态调用 `sim.update(min(dt, 0.1))` → `sim.getRenderState()` 刷新炮塔/反射镜/子弹/敌人 → `sim.drainFx()` 播放特效 → `skillUI.syncChoices(phase, pendingSkillChoices)` → `battleUI.refresh(state, ownedSkillsText)`。
- **输入**：`BattleRoot` 监听 `TOUCH_START / TOUCH_MOVE / TOUCH_END / TOUCH_CANCEL`（Cocos 3.x 桌面端会把鼠标按下/移动/抬起模拟为 TOUCH_*，触屏与鼠标共用同一套逻辑）以及 `MOUSE_WHEEL`。`getUILocation()` → `uiToSim` → `pickHitMirror`（复用 `ReflectMath.circleVsMirror`，容差 `GameConfig.mirror.clickPadding`）命中镜面后：
  - **点击**（抬起前位移 < `MIRROR_DRAG_THRESHOLD_PX=6`）：`sim.rotateMirror(15°)`（顺时针步进）+ `Mirror.flash()`；
  - **按住拖动**（位移超过阈值）：撤销按下瞬间的步进，按指针相对镜心的极角差连续 `sim.setMirrorAngle(...)`（`BattleViewHelpers.dragMirrorAngle` 纯函数，跨 ±180° 走最短角；指针距镜心 < `MIRROR_DRAG_MIN_RADIUS=12` 时跳过不稳定极角），镜面角度直接决定子弹反射方向；松开时给一次闪光/音效/震动反馈；
  - **鼠标滚轮**（在镜面上）：向上滚逆时针 -15°、向下滚顺时针 +15°。
  - 多指（不同触摸 ID）只跟踪首个命中的指针；暂停/技能选择/结算时一律不响应。
- **状态机**（`GameState`）：`Boot → MainMenu → Battle ⇄ SkillSelect / Paused → Result → MainMenu / 下一关`。
- **存档**：保存点与落盘方式——通关 `addGold(battleGold + rewardGold)` + `addKills` + `markLevelCleared(level)` + 第 1 关额外 `markTutorialDone()` + **直接 `saveManager.save()`**；失败只发击杀金币并直接 `saveManager.save()`（不发通关奖励）；升级通过 `saveManager.upgrade(id, cost)`（成功后内部自动 `save()`，`GameManager.onUpgradeRequested` 再调用 `persistSave()` 幂等核对一次）；金币翻倍通过 `saveManager.save()` 落盘；切后台自动保存走 `persistSave()`（幂等封装，失败只记录不抛，成功同步 `this.save`）。这些保存点均以 `SaveManager.save()` 为最终写入，重复调用幂等。
- **广告**：`AD_UNIT_IDS` 常量保持全空、冻结（默认未配置）→ `ResultUI` 不显示翻倍按钮，`GameManager.requestGoldDouble()` 也做防御（读 `getAdUnitIds().gold_double` 为空直接返回）。**配置方式**：运行时 `configureAdUnitIds({ gold_double: 'adunit-...' })` / `setAdUnitIds(...)`，或在入口脚本设置 `globalThis.__TANCE_CONFIG__ = { adUnitIds: { gold_double: 'adunit-...', revive: '', skill_refresh: '' } }`（显式注入优先于全局配置；见「八、微信发布前检查清单」）。配置后按钮出现，观看完成追加 `adGoldDoubleExtra(rewardGold)` 并保存，`goldDoubled` 标记防重复发放；中途关闭/超时/出错不发放且按钮保留可重试。
- **激励视频健壮性**（Step 5）：`showRewardedVideo` 默认 18s 超时（`DEFAULT_AD_TIMEOUT_MS`，可 `options.timeoutMs` 覆盖）→ resolve `{ ok:false, reason:'timeout' }` 并释放 busy 锁；展示期间若 `wx.onHide/onShow` 存在则临时登记并在 `cleanup()` 中 `offHide/offShow`（仅观察切后台，不改变奖励判定）；`showingPlacement`（单飞锁）在所有成功/失败/超时/异常路径都会释放，永不 reject、永不抛。
- **生命周期/切后台**（Step 5）：`GameManager.start()` 通过 `wechatAdapter.onAppHide/onAppShow` 订阅（微信 `wx.onHide/onShow`；非微信回退 `document visibilitychange`；不可用返回空函数）。**切后台（onAppHide）**：先 `persistSave()` 落盘，若处于 `Battle` 则 `sim.pause()`（进入 `Paused` 并显示暂停遮罩）——`SkillSelect` 本身即暂停，保持原样；主菜单/结算/暂停状态只保存不改变状态。**回前台（onAppShow）**：不自动恢复战斗（保留暂停遮罩，由玩家点「继续游戏」，避免回前台被怪物偷袭）。`onDestroy()` 调用取消函数并置空。
- **音频**（Step 5）：`GameManager.start()` 创建 `AudioManager` 并挂到 Canvas 节点（`AudioSource`），设置取自存档 `settings.muted / settings.volume`（旧存档缺省：未静音、音量 1），**并立即调用 `audio.preloadAll()` 预热 13 个音效**（每个音效只尝试加载一次，失败静默记忆、不阻塞主菜单；避免首次播放时因 clip 尚未加载而被吞掉）。`AudioSource.volume` 固定为 1（真实引擎没有 muted 属性），最终音量 = `source.volume(1) × volumeScale`，其中 `volumeScale = clamp(全局 volume × 调用方倍率, 0, 1)`。已接入事件（10 类 / 12 个音效名）：`shoot`（bulletFired）、`hit`/`crit`（bulletHit）、`reflect`（bulletReflected + 点击镜面旋转）、`enemy_die`（enemyKilled）、`enemy_reach`（enemyReachedEnd）、`explode`（击杀 Boss）、`skill_pick`（skillChosen）、`win`（battleWin）、`lose`（battleLose）、`click`（开始游戏/回主菜单）、`upgrade`（升级购买）。`chain` 已在 `SFX_NAMES` 与 `AudioManager` 中支持，但当前 `BattleSimulation` 无独立连锁事件源，暂未单独触发。**仓库当前没有音频素材**：`resources.load('audio/<name>', AudioClip)` 失败被吞掉并记忆为 failed（每个音效只尝试一次），所有播放为安全 no-op；`AudioManager` 内按音效节流（45–200ms），`setMuted/setVolume` 与 `AudioState` 为纯逻辑，可单测。**注意**：当前 UI 尚未提供静音/音量设置入口，`AudioManager.setMuted/setVolume` 已就绪，后续在 MainUI 加开关并在 `saveManager.setAudioSettings()` + `save()` 落盘即可。
- **新手引导**（Step 5）：`TutorialConfig.getTutorialHint(level, clearedLevels, rotatedOnce, skillChosen, waveIndex, tutorialDone)` 纯函数给出 `{ visible, step, text }`。仅第 1 关首次进入（未通关第 1 关且 `save.tutorialDone !== true`）显示在 `BattleUI` 顶部提示条：`rotate_mirror`（点击反射镜旋转，改变子弹方向）→ 首次旋转后 `auto_fire`（炮塔会自动发射子弹，你只需旋转反射镜）→ 到达第 2 波 `skill_choice`（每完成 2 波可选择一项强化（三选一））→ 选定技能后 `clear_all`（消灭全部波次，击败最终 Boss 即可通关）。第 1 关通关时 `markTutorialDone()` 并落盘；旧存档 `clearedLevels` 含 1 时 sanitize 自动视为已完成；重开/离开战斗/结算时隐藏。
- **Boss 血条**（Step 5）：`BattleViewHelpers.getBossState(enemies)` 纯函数从 `state.enemies` 中取 `type === 'boss'` 且存活、`hp > 0` 者（多个时取血量最高）；`BattleUI.refreshBossBar()` 在顶栏下方绘制 420×14 的独立血条（标题「BOSS」+ 橙红填充 + `hp / maxHp` 文字），无 Boss 时隐藏。重绘 key 为 `id:pct:maxHp`（`pct = round(ratio × 200)`，**不含原始 hp**）：同一 0.5% 区间内的 hp 微降不重绘也不改文字，跨 0.5% 阈值才重绘并更新文字/填充宽度。几何常量见 `BattleViewHelpers.HUD_LAYOUT`（顶栏 [264, 320]；Boss host 中心 y=242 → [222, 262]；引导条中心 y=202 → [184, 220]；单测 `hudLayoutRects` 固定不重叠）。原 `Enemy` 头顶小血条保留（Boss 也显示）。
- **震动**（Step 5）：保留点击反射镜时的 `vibrateShort()`（受 `settings.vibrate` 控制），新增暴击（`bulletHit(isCrit)`）与击杀 Boss 时低频震动（`pulseVibrate()` 200ms 节流）。**门控统一收在 `pulseVibrate()` 内**：`settings.vibrate === false` 时暴击与 Boss 击杀一律不震。
- **对象池**：`ObjectPool<Bullet>` / `ObjectPool<Enemy>`，回收时 `hide()`，复用时不新建节点；`Enemy.playDeath()` 播放 `enemy_normal_death` 序列帧后再回池（`onDeathAnimDone`）；池满时超出 `maxIdle` 的节点由 `onDispose` 销毁，避免泄漏。预加载完成后 `GameManager.refreshBattleTextures()` 会刷新 Tower/Mirror 以及池内（含 idle）全部 Enemy/Bullet 实例（`refreshProvider`）。
- **暂停**：点击暂停 → `sim.pause()` → `pauseChanged(true)` → `GameState.Paused` + 暂停遮罩（继续 / 重新开始 / 返回主菜单）；暂停期间不调用 `sim.update`，`updateFx` 也跳过推进（特效随游戏一起冻结；`Result` 状态同样不推进特效）。
- **清理**：`onDestroy()` 取消全部 `eventBus` 监听（取消函数 + `clearTarget(this)`）、取消 `onAppHide/onAppShow` 订阅、置 `destroyed = true`、`audio.dispose()`、清空池/特效引用与 `fxNodeParts`、置空 UI 引用；预加载回调 / 广告 Promise 迟到回调入口检查 `destroyed || !isValid || !node || !node.isValid`，避免组件销毁后回调刷新或抛错。
- 所有运行时节点设置 `layer = Layers.Enum.UI_2D`、`UITransform`、锚点 `(0.5, 0.5)`。

### 角度约定（Cocos Creator 3.x）

Cocos Creator 3.x 的 `Node.angle` 在 2D 下是**逆时针为正**（官方 coord.md：「当属性值为正时，节点逆时针旋转；为负时，节点顺时针旋转」；引擎 `node.ts` 中 `angle` setter → `_euler.z` → `Quat.fromAngleZ` 标准右手系绕 +Z），与仿真的 `angleDeg`（逆时针为正）一致，因此**直接赋值、不取负**：

- `BattleViewHelpers.ccwDegToNodeAngle(deg)` 返回 `deg`；`angleRadToNodeAngle(rad)` 返回 `rad * 180 / PI`；
- `Mirror` / `Tower`：`node.angle = angleDeg`；`Bullet`：`node.angle = atan2(vy,vx) 转度`；
- 仿真 `rotateMirror(15)` 使 `angleDeg` 减 15（顺时针），`node.angle = angleDeg` 在 Cocos 中即视觉顺时针 15°；
- 默认反射镜 `angleDeg = 135` → 视觉长轴沿 135°（左上-右下），与反射面一致；素材 `mirror_normal/blue/purple.png` 为水平椭圆（长边沿 +x），无需额外补偿；
- 子弹向右 `atan2 = 0` → `angle = 0`（朝右）；向上 `atan2 = +90°` → `node.angle = +90`（视觉朝上）。

### 组件与技能/交互细节

| 模块 | 行为 |
|---|---|
| Mirror | 位置 = `mirror.x/y`，`node.angle = angleDeg`（Cocos 3.x 逆时针为正，与仿真一致）；有贴图显示 Sprite，否则 Graphics 画底座 + 镜面条 + 中心轴盖；`flash()` 0.2s 缩放 1.14→1 + 光圈淡出（手动缓动）；`setup()` 可重复调用（先复位缩放/清子节点） |
| Tower | 炮管素材沿 +x；`node.angle = battlefield.tower.angleDeg`；待机显示静态 `tower_basic`；`bulletFired` 事件触发 `playFire()` 播 `tower_fire`（4 帧 12fps 单次），结束回 `tower_basic` 静态图；无贴图时 Graphics 占位 |
| Bullet | `setRenderState`：位置 + `angle = atan2(vy,vx) 转度`；`isCrit→bullet_critical`、`isSplit→bullet_split`、其余 `bullet_normal`；占位为彩色圆点（金/紫/蓝）；**反弹闪光**：检测 `BulletState.lastBounceAt` 变化后播放 `mirror_bounce`（4 帧 12fps 单次，0.2s 缩放脉冲淡出，无素材时回退 `effect_ice_burst`）；新素材无 `bullet_trail`，保留 `BulletTrail` 子节点结构但默认隐藏；`bind()` 重置缓存，`refreshProvider()` 支持预加载后刷新 |
| Enemy | 按 `type` 选 `enemy_normal_green / enemy_fast_purple / enemy_tank_blue / enemy_boss_red`；普通怪移动播放 `enemy_normal_walk`（4 帧 10fps 循环，帧率随移动速度 0.5~1.8×、按 enemyId 错开起始帧与相位），静止循环 `enemy_normal_idle`（4 帧 8fps）；受击时若加载到 `enemy_normal_hit`（2 帧 12fps）短暂播放；其他怪缩放浮动；血条 Graphics 仅 `hp<maxHp` 显示（绿/黄/红）；普通怪死亡播 `enemy_normal_death`（4 帧 10fps 单次，放大淡出），**非普通怪也有 0.32s 缩放+旋转+淡出死亡动画**；受击 `hitFlash()`：放大 1.12× + 闪白 + 左右抖动 0.1s；**去排队感**：每个敌人按 enemyId 生成确定性相位（`phaseSeed`）、步态起伏/倾斜/挤压（仅作用于 visualHost 子节点，不改变仿真坐标与碰撞）、渲染层车道错位（±7px / ±5px）与个体大小微差（0.96~1.06）；`bind()` 重新读取 provider 帧，`refreshProvider()` 支持预加载后刷新 |
| 特效 | `explosion`→explosion 序列帧（6 帧 12fps）；`chain`→`effect_chain_lightning` 单帧底图 + Graphics 折线叠加（显示尺寸按折线跨度计算，缺素材时仅 Graphics 折线）；`hit`→暴击 `effect_critical_star` / 普通 `effect_ice_burst` 单帧 **+ `hitSpark` 播放 `hit_spark` 序列帧（6 帧 15fps，缺素材时 Graphics 星芒）**；`reflect`→`mirror_bounce` 序列帧（4 帧 12fps，缺素材回退 `effect_ice_burst`）；`split`→`effect_purple_ring`；`enemyReachEnd`→`effect_explosion` 单帧 + `shockwave` 冲击波序列帧 `shockwave_ring`（6 帧 12fps）；**`deathBurst` 死亡爆炸**（explosion 序列帧 + 冲击环 + 8 方向碎片，Boss 150px/0.6s、普通 72px/0.36s，所有怪种死亡都播放）；无贴图时 Graphics 画扩散环/十字/星芒/碎片/闪电折线 |
| MainUI | 主界面：标题「弹射防线」、金币、开始游戏（进入当前最高解锁关）/ 关卡选择 / 炮塔升级；关卡选择：5 张卡片（已通关绿 / 已解锁蓝 / 未解锁灰，未解锁不可点，可点击卡片带按压缩放高亮）；炮塔升级：3 项（名称、等级/上限、效果、下一级价格，金币不足灰显不可点） |
| BattleUI | 顶部：关卡名、`第 X / 10 波`、`生命 a/b`（低血量变色）、`金币 N`；顶部下方：Boss 血条（仅 Boss 出场时显示，`refreshBossBar`）与新手引导提示条（仅第 1 关首次进入，`setTutorialHint`）；右侧空白区：**连击提示 `ComboRoot`**（`combo >= 2` 显示 `N 连击`，随连击数分三档变色/加字号/放大到 1.35×，每 5 连里程碑加冲击环，窗口末尾淡出，常量见 `HUD_LAYOUT.combo`）；底部：`当前技能：强力弹 Lv1、…`、暂停按钮（`skill_select` 阶段隐藏/禁用暂停按钮） |
| SkillUI | `phase === 'skill_select'` 显示 3 张卡片（名称、稀有度色带 + 文案、方向、描述、最高等级、「选择」按钮；整卡可点击并带按压缩放高亮；布局常量见 `SKILL_CARD_LAYOUT`）；副标题「每完成 2 波可选择一项强化（第 2 / 4 / 6 / 8 波后）」；非该阶段隐藏；**刷新技能广告按钮不提供**（见文末说明） |
| ResultUI | 胜利：关卡、击杀、击杀金币、通关奖励、（翻倍后）广告翻倍、本局总金币、当前金币；按钮：下一关（若解锁）/ 再玩一次 / 返回主菜单 / 看广告金币翻倍（仅已配置广告位且未翻倍时）；失败：已到达波次、击杀、本局金币、当前金币，重新挑战/返回主菜单（**无复活按钮**，见文末）；布局常量见 `RESULT_PANEL_LAYOUT`（6 行数据不与按钮重叠） |
| uiWidgets | Label 居中/自动缩字、Graphics 圆角面板、按钮 `TOUCH_START` 按下态（变色 + 0.94 缩放，`propagationStopped` 阻止穿透）、`TOUCH_END` 回调、`TOUCH_CANCEL` 恢复、禁用态灰显；`clearChildren` 立即移除+销毁子节点（避免延迟销毁导致的同名节点查询错乱） |

---

## 三、资源加载约定（新素材包 147 张 PNG / 11 组动画）

> 旧 88 张素材已全部废弃删除；当前以用户新素材包 `sucai/generated_assets/cocos_import/textures` 为准。
> 已通过 `tools/import_generated_assets.py` 批量处理并同步写入三处（内容完全一致）：
> 仓库 `assets/` 顶层交付目录、仓库 `assets/resources/textures/`（147 PNG）、Cocos 工程 `D:\games\tanshefangxian\NewProject_1\assets\resources\textures\`（147 PNG）。
> 源素材 16 张 RGB 动画帧已在导入脚本中去浅色背景转 RGBA；详细映射/动画规格/去背景记录见 `assets/resources/README.md`。

```
assets/resources/textures/
├── towers/      tower_basic.png
├── mirrors/     mirror_normal.png / mirror_blue.png / mirror_purple.png
├── enemies/     enemy_normal_green.png / enemy_fast_purple.png / enemy_tank_blue.png / enemy_boss_red.png
├── bullets/     bullet_normal.png / bullet_critical.png / bullet_split.png / bullet_pierce.png / bullet_explosion.png / bullet_chain_lightning.png
├── effects/     effect_chain_lightning.png / effect_critical_star.png / effect_explosion.png / effect_ice_burst.png / effect_purple_ring.png / effect_smoke.png
├── maps/        12 张（备用，暂未接入战斗背景）
├── startup/     6 张（备用，暂未接入启动/加载界面）
├── ui/          61 张（备用，暂未接入 UI）
└── animations/  11 组 48 帧（全部 256×256，帧名见 animations.json）
                tower_fire(4) / enemy_normal_idle(4) / enemy_normal_walk(4) / enemy_normal_hit(2) / enemy_normal_death(4)
                explosion(6) / hit_spark(6) / mirror_bounce(4) / mirror_invalid(4) / mirror_placement(4) / shockwave_ring(6)
```

导入/校验命令（仓库根目录，需要 Pillow + NumPy）：
```powershell
python tools/import_generated_assets.py   # 从 sucai/generated_assets/cocos_import/textures 导入 147 PNG × 3 处 + animations.json
python tools/check_assets_v2.py           # 校验 assets/ 下全部 PNG 尺寸/透明度/清单一致性（当前 0 问题）
```
`tools/sync_assets.py`（旧版 `game_assets` 同步）已废弃，仅保留说明。

`AssetProvider` 的加载流程：

1. 启动时对 5 个贴图分类目录 + 11 个动画目录各调用一次 `resources.loadDir(dir, SpriteFrame)` 探测；
2. 目录不存在/为空 → 该目录直接失败（不会逐文件刷错误）；**注意**：`resources.loadDir` 对不存在的目录仍会在引擎控制台打印一次错误日志（属预期噪声；按 `assets/resources/README.md` 导入资源后即消失，不需要修改代码逻辑，也不应放置假资源来抑制）；
3. 目录存在 → 先按 `SpriteFrame.name` 建索引；若 `name` 不是文件名（Cocos 3.x 某些版本子资源统一为 `spriteFrame`），按 `BattleViewHelpers.KNOWN_TEXTURES` / `animFrameNames` 逐文件 `resources.load('<dir>/<name>/spriteFrame', SpriteFrame)` 查漏补缺；动画帧按 `animFrameNames(key)` 的 slots 顺序回填；缺帧时为 `null` 并跳过（不会导致后续帧错位），若任何一帧缺失则该动画不收录，组件回退静态贴图/占位；
4. 任何贴图取不到都返回 `null`，各组件自动回退到 `Graphics` 程序化占位（圆/矩形/折线），**流程仍完整可玩**；
5. 也支持 `assetProvider.registerSpriteFrame(name, sf)` / `registerAnimFrames(key, frames)` 注入（可在编辑器里扩展 `@property(SpriteFrame)` 绑定）。

### 尺寸约定（960×640 逻辑分辨率）

| 素材 | 导入尺寸 | 显示 |
|---|---|---|
| 炮塔 | 512×512 | 140px |
| 反射镜 | 256×256（中心 = 旋转中心） | 128px |
| 怪物 | 256×256 / Boss 512×512 | 按碰撞半径 `radius × 2.6` 夹取 `[48, 132]`（fast≈52 / normal≈68 / tank≈88 / boss≈120） |
| 子弹 | 128×128 | 32px |
| 特效单帧 / 序列帧 | 256×256 | 64~520px（按半径/折线跨度） |
| maps / startup / ui | 长边 ≤256 / ≤512（splash 540×960） / icons 128、skills 256、其余 ≤512 | 暂未接入 |

动画规格（与 `assets/animations/animations.json` 和 `BattleViewHelpers.ANIM_SPECS` 逐项一致，帧号从 `01` 起，显式帧名见上）：
`tower_fire` 4f@12fps once、`enemy_normal_idle` 4f@8fps loop、`enemy_normal_walk` 4f@10fps loop、`enemy_normal_hit` 2f@12fps once、`enemy_normal_death` 4f@10fps once、`explosion` 6f@12fps once、`hit_spark` 6f@15fps once、`mirror_bounce` 4f@12fps once、`mirror_invalid` 4f@8fps once、`mirror_placement` 4f@8fps once、`shockwave_ring` 6f@12fps once。

**体积说明**：三处目录各约 14.41 MB（147 张 PNG，optimize=True）；交付目录单份按分类约 `ui` 8.28 MB / `animations` 2.69 MB / `startup` 1.35 MB / `maps` 0.78 MB / `enemies` 0.43 MB / `effects` 0.39 MB / `towers` 0.23 MB / `mirrors` 0.17 MB / `bullets` 0.10 MB。**超过微信小游戏主包 4 MB 上限**，发布前需分包（把 `ui/ maps/ startup/ animations/` 设为独立 Asset Bundle 或分包）或进一步压缩（WebP/ASTC/TinyPNG），详见文末发布检查清单。

---

## 四、在 Cocos Creator 3.x 中运行

1. 用 Cocos Creator **3.6 及以上**打开本工程（仓库 `assets/` 或已同步的 Cocos 工程 `D:\games\tanshefangxian\NewProject_1`；新建 Empty (2D) 工程则复制 `assets/scripts`、`assets/resources`、`assets/*.png` 与 `types/cc.d.ts`）。
2. 新素材已通过 `python tools/import_generated_assets.py` 直接写入 `assets/resources/textures/`（147 PNG）与 `assets/animations/` 等交付目录；打开工程等待编辑器导入并生成 `.meta` 即可（旧素材 `.meta` 已清理）。
3. 新建场景 `assets/scenes/Main.scene`，层级管理器右键 → 创建 → UI 组件 → **Canvas**。
   - 设计分辨率设为 **960 × 640**（与 `BattlefieldConfig` 一致；`GameManager.start()` 会读取 Canvas 的 `UITransform` 宽高并用 `validateCanvasSize` 校验：不一致时只打印警告，`uiToSim` **始终以 960×640 设计分辨率换算**，不拉伸场景）；Canvas 组件上的适配模式设为 **SHOW_ALL**（或 FIT_HEIGHT + 黑边，见下「Canvas 适配策略」）。
4. 选中 `Canvas` → 添加组件 → 自定义脚本 → **GameManager**（不需要手动创建任何其他节点/预制体）。
5. 预览运行：
   - 主界面 → 开始游戏 / 关卡选择 / 炮塔升级；
   - 进入战斗后自动出怪、炮塔自动发射；**点击/触摸中央反射镜**使其顺时针旋转 15°（带缩放+光圈反馈）；
   - 第 1 关首次进入顶部显示新手引导提示条（旋转反射镜后切换下一步；第 2 波后提示选技能；通关后不再显示）；
   - 技能选择阶段（第 2 / 4 / 6 / 8 波后）弹出三选一卡片，点击卡片或「选择」按钮继续（此阶段暂停按钮隐藏）；
   - 暂停按钮 → 遮罩（继续 / 重新开始 / 返回主菜单）；切后台自动保存并暂停，回前台保留暂停遮罩；
   - 第 10 波 Boss 出场时顶栏下方显示 Boss 独立血条；
   - 胜利/失败 → 结算界面 → 下一关 / 再玩一次 / 返回主菜单；
   - 通关写入存档并解锁下一关；失败保留击杀金币。

### Canvas 适配策略与不同宽高比（Step 5）

- **逻辑坐标系固定 960×640**：`BattlefieldConfig`、`DEFAULT_BATTLEFIELD`、背景绘制、全部运行时节点（`createUINode(..., DESIGN_WIDTH, DESIGN_HEIGHT)`）以及 `BattleRoot` 的触摸换算都基于 960×640 画布中心坐标系；**不能**按 Canvas 实际宽高拉伸战场（否则仿真坐标与渲染错位）。
- **`uiToSim` 的假设**：`uiToSim(uiX, uiY, 960, 640)` 依赖「Canvas UITransform 宽高 = 设计分辨率 960×640」。`GameManager.start()` 读取 `canvas.getComponent(UITransform)` 的宽高并交给 `validateCanvasSize(actualW, actualH)`：匹配（容差 0.5px）不警告；不匹配时 `console.warn` 一条说明，并**仍以 960×640 作为 `canvasWidth/canvasHeight`**（`CanvasFitResult.simWidth/simHeight` 固定为设计分辨率）。
- **Cocos Canvas 适配建议**：Canvas 组件（或项目设置 → 项目数据 → 设计分辨率）中 Resolution Policy 推荐用 **SHOW_ALL**（保持 3:2 比例完整显示 960×640，超宽/超高屏两侧或上下留黑边，触摸映射最稳）；如想铺满屏幕可选 **FIX_HEIGHT**（高度固定 640，宽度随屏幕变宽，例如 19.5:9 手机 ≈ 1387×640）——此时 Canvas 的 UITransform 宽度会大于 960，`validateCanvasSize` 会告警，且 UI 在两侧超出的区域没有内容、需要后续把 Canvas 节点与 `BattleRoot/BackgroundLayer` 按屏幕宽度扩展并用 `simToUi` 重算锚点（属后续适配工作，当前版本未做）。
- **微信安全区预留建议**：刘海屏/圆角屏的 `safeArea` 通过 `wechatAdapter.getSystemInfo()`（`wx.getWindowInfo` 优先，回退 `wx.getSystemInfoSync`）获取（`{ left, top, right, bottom, width, height }` 逻辑像素，相对屏幕左上角）。当前 Canvas 设计 960×640 且顶栏高 56、底栏高 60；在 SHOW_ALL 且有黑边时安全区风险低。若后续改为 FIX_HEIGHT 铺满：建议用 `safeArea.top / windowHeight` 换算为设计坐标的高度，把顶栏（关卡/波次/生命/金币）与 Boss 血条下移一个 `safeTop`（微信胶囊按钮一般占右上 ~87px 逻辑高度），底栏技能列表上移 `safeBottom`，并把「暂停」按钮避开胶囊按钮区域；当前版本只在 `BattleUI` 顶部留出 56px 顶栏空间，尚未按安全区动态偏移（见「待实机验证清单」）。
- **触摸命中**：`BattleRoot` 挂在 Canvas 全屏节点下，`TOUCH_START` 使用 `ev.getUILocation()`（Cocos 已按设计分辨率换算的 UI 坐标）；只要保持设计分辨率 960×640 + SHOW_ALL，该坐标与 `uiToSim` 一致。

### 本地校验命令

```powershell
npm run verify     # tsc -p tsconfig.json --noEmit + 编译测试并运行 node --test
npm test           # 仅跑单元测试
npm run typecheck  # 仅类型检查（覆盖 assets/scripts 下含 import 'cc' 的全部 .ts）
python tools/check_assets_v2.py  # 校验 294 PNG 文件（147 交付 + 147 resources 副本）/ 0 问题（不改动素材）
```

**测试结构（Step 5 更新）**：`tsconfig.test.json` 现在同时 include `tests/**/*.ts` 与 `assets/scripts/**/*.ts`（因此全部脚本都会编译到 `.test-build/` 供流程测试 require；`types/cc.d.ts` 仍是唯一的 cc 类型声明）。两类测试并存：

1. **纯逻辑测试**（不 import 'cc' 的模块）：`BattleViewHelpers / ObjectPool / BattleSimulation / CollisionManager / ReflectMath / WaveManager / SkillConfig / SkillManager / SaveManager / UpgradeManager / ConfigManager / LevelConfig / EventManager / WeChatAdapter / AudioState / TutorialConfig` 等；
2. **cc mock 流程测试**（`tests/gameManagerFlow.test.ts`）：测试文件顶部先调用 `tests/helpers/ccHook.ts` 的 `installCcMock()`，用 `Module._resolveFilename` 把 `require('cc')` 重定向到 `tests/mocks/ccMock.ts`（仅测试用，不放进 `assets/`，不修改 `types/cc.d.ts`），再用 `require()` 加载编译后的 `GameManager` 及其 UI/战斗组件，在 Node 中驱动真实组件逻辑（详见第七节）。

当前 `npm run verify`：typecheck 0 错误，**492 项测试全部通过**（Step 5 结束时 462 项 + 基础战斗体验优化新增 29 项 + 新素材包替换新增 1 项 `effectTextureName` 特效映射断言；`battleViewHelpers.test.ts` 的 命名/动画规格/磁盘一致性 断言已全部改为新素材命名与 11 组动画）。

---

## 五、第一版功能范围（sign.md 第十三章）与本步实现对照

| 功能 | 状态 |
|---|---|
| 一张战斗地图、一个炮塔、普通反射镜 | 完成（背景 Graphics，炮塔/反射镜贴图或占位） |
| 三种怪物 + 一个 Boss（normal/fast/tank/boss） | 完成（idle 贴图或占位；普通怪有移动/死亡序列帧） |
| 8 种局内技能（三选一） | 逻辑已实现（Step 3），技能卡片 UI 完成 |
| 5 个关卡 + 关卡选择 | 完成 |
| 基础金币升级（3 项永久升级） | 完成（MainUI 升级面板） |
| 本地存档（微信 Storage） | 完成（WeChatAdapter.storage → SaveManager） |
| 主界面 / 关卡选择 / 战斗 / 技能选择 / 胜利 / 失败 / 炮塔升级 | 完成（运行时构建，无预制体） |
| 暂停/恢复 | 完成（事件驱动 + 遮罩） |
| 对象池（怪物/子弹） | 完成（`ObjectPool` 复用节点） |
| 广告接口（激励视频封装） | 适配层完成（Step 5：可配置广告位 / 18s 超时 / 切后台处理）；广告位 ID 默认为空，广告按钮自动隐藏 |
| 音效（Step 5） | `AudioManager` + `AudioState` 完成，已接入 10 类 / 12 个音效名；**无音频素材时安全 no-op**；素材未生产 |
| 新手引导（Step 5） | 第 1 关首次进入 4 步提示条完成（`TutorialConfig` 纯逻辑 + BattleUI 提示条） |
| 切后台自动保存 / 暂停（Step 5） | 完成（`wechatAdapter.onAppHide/onAppShow` → `persistSave()` + 自动暂停；回前台保留暂停） |
| Boss 独立血条（Step 5） | 完成（顶部 `BossBarRoot`；`getBossState` 纯函数） |
| 每日签到 / 排行榜 / 好友 / 公会 / 抽卡 / 多人 / 剧情 / 后端 | 暂不开发（按 sign.md 第十三章） |

### 基础战斗体验优化（本阶段 7 项）

| 项 | 实现要点 | 主要文件 |
|---|---|---|
| 1. 反射镜旋转（鼠标 + 触屏） | 点击步进 15°（原有）；按住拖动连续旋转（指针极角差驱动 `dragMirrorAngle`，阈值 6px、最小半径 12px、跨 ±180° 连续）；桌面鼠标由 Cocos 模拟为 TOUCH_* 复用同一逻辑，另支持镜面上滚轮 ±15°；多指隔离；暂停/技能选择期间不响应 | `GameManager.ts`（`onBattleTouchStart/Move/End`、`onBattleMouseWheel`）、`BattleViewHelpers.ts`（`pointerAngleDeg/pointerDistance/normalizeDegrees/dragMirrorAngle`） |
| 2. 子弹反射 | 复用 `ReflectMath.reflectVelocity + circleVsMirror`（v' = v − 2(v·n)n）；反射后 `pushOutAlongNormal` 防卡镜、冷却 0.08s、速度大小不变；仿真角度与 `Node.angle` 同为逆时针为正直接赋值 | `ReflectMath.ts`、`BattleSimulation.ts`、`Mirror.ts`/`Bullet.ts` |
| 3. 连续命中 | `GameConfig.bullet.reflectPierceBonus = 1`：每次经反射镜反弹后 `pierceLeft += 1`，反弹后的子弹可连续命中后续敌人（无技能默认 1 反弹 → 命中 2 个；多次反弹叠加；与 `pierce_bullet` 技能的额外穿透相加）；未反弹的普通弹仍命中 1 个即销毁；同一敌人不被同一颗子弹重复命中 | `ConfigManager.ts`、`BattleSimulation.ts`（`advanceBullet` 反射分支） |
| 4. 命中特效 | 碰撞闪光：`hit` 单帧贴图（暴击 `effect_critical_star` / 普通 `effect_ice_burst`）+ `hitSpark` 受击火花序列帧 `hit_spark`（6 帧 15fps，缺素材回退 Graphics 8 方向星芒，暴击更大更亮）；怪物受击：`Enemy.hitFlash()` 放大 1.12× + 闪白 + 左右抖动 0.1s（普通怪有素材时播 `enemy_normal_hit` 2 帧）；死亡爆炸：`spawnEnemyDeathFx()` 生成 `deathBurst`（`explosion` 6 帧 12fps/回退 `effect_explosion` 单帧 + 冲击环 + 放射碎片 + 碎裂闪光），Boss 更大更久；普通怪 `enemy_normal_death` 4 帧序列帧保留，**非普通怪新增 0.32s 缩放+旋转+淡出死亡动画**；子弹反弹闪光 `mirror_bounce`（4 帧 12fps，无素材回退 `effect_ice_burst`）；新素材无 `bullet_trail`，`BulletTrail` 子节点保留但默认隐藏 | `GameManager.ts`（`processFx/spawnFx/updateFxGraphics/spawnEnemyDeathFx`）、`Enemy.ts`、`Bullet.ts` |
| 5. 连击反馈 | `BattleSimulation` 维护 `combo` / `comboElapsed`（窗口 `GameConfig.combo.windowSec=1.5s`，每次直接命中递增，超时清零，暂停/技能选择冻结，波间 interval 也正常衰减）；`emit comboChanged(combo, milestone)`（每 `milestoneStep=5` 连为里程碑 → `pulseVibrate`）；`BattleRenderState` 增加 `combo/comboTimer`；`computeComboVisual()` 纯函数给出可见性/档位/配色/缩放/文案；`BattleUI.ComboRoot` 显示 `N 连击`，三档配色（低蓝青/中金/高橙红）、字号 32/36/40、缩放 1→1.35×、增长脉冲、里程碑冲击环、窗口末尾淡出 | `BattleSimulation.ts`、`EventManager.ts`、`BattleViewHelpers.ts`（`HUD_LAYOUT.combo`、`COMBO_TIER_COLORS`、`computeComboVisual`）、`BattleUI.ts`、`GameManager.ts` |
| 6. 优化敌人移动动画 | 普通怪 `enemy_normal_walk`（4 帧 10fps 循环）帧率随速度 0.5~1.8×、按 enemyId 错开起始帧/相位，静止切 `enemy_normal_idle`（4 帧 8fps）；所有怪叠加步态起伏（±2.5px）/倾斜（±4°）/挤压（±0.03）；渲染层车道错位（±7px / ±5px）与个体大小微差（0.96~1.06）；非普通怪浮动相位错开并按移动方向小幅摇摆；受击抖动；**均只作用于 `visualHost` 子节点，不改变仿真坐标、路径与碰撞**（现有位置/速度测试不受影响） | `Enemy.ts` |
| 7. 隐藏 FPS / 性能调试面板（保留开发开关） | `GameManager.start()` 调用 `applyDebugStatsSetting()`：默认 `profiler.hideStats()`（正式画面不显示引擎左下角 FPS/DrawCall 面板）；开发开关打开时 `profiler.showStats()`。开关读取 `DebugConfig.isDebugStatsEnabled()`：① `globalThis.__TANCE_DEBUG__ = true` 或 `{ showStats: true }`；② URL `?debug=1` / `?showStats=1`；③ 本地存储 `tance_debug_stats = '1'`（`localStorage` 或微信 storage）；也可用 `setDebugStatsStored(storage, true/false)` 切换；异常一律安全关闭 | `DebugConfig.ts`、`GameManager.ts`、`types/cc.d.ts`、`tests/mocks/ccMock.ts` |

---

## 六、Step 5 新增 API 一览

### WeChatAdapter（`assets/scripts/platform/WeChatAdapter.ts`）

| API | 说明 |
|---|---|
| `configureAdUnitIds(partial)` / `setAdUnitIds(partial)` | 运行时注入/覆盖广告位 ID（只接受非空字符串并 trim；空字符串清除；未知 key 忽略；返回合并后的配置）。**默认仍全部为空**，`AD_UNIT_IDS` 常量保持冻结全空（兼容旧测试）。 |
| `getAdUnitIds()` | 当前生效配置（优先级：显式注入 > `globalThis.__TANCE_CONFIG__.adUnitIds` > 默认空 `AD_UNIT_IDS`）。GameManager 判断广告按钮是否显示、`showRewardedVideo` 取 adUnitId 都用它。 |
| `getGlobalAdConfig()` / `resetAdUnitIds()` / `AD_PLACEMENTS` / `DEFAULT_AD_TIMEOUT_MS` | 读取全局配置 / 清空注入（测试用） / 三个场景常量 / 默认超时 18000ms。 |
| `showRewardedVideo(placement, options?)` | `options` 新增 `timeoutMs`（默认 18s；`reason: 'timeout'`）。展示期间如 `wx.onHide/onShow` 存在则临时登记并在 cleanup 中 `offHide/offShow`；所有路径释放 busy 锁。 |
| `onAppHide(cb)` / `onAppShow(cb)` | 返回取消订阅函数。微信（`isWeChat()` 且 `wx.onHide/onShow` 存在）→ `wx.onHide/onShow` + `offHide/offShow`；否则回退 `document` 的 `visibilitychange`；都不可用返回空函数。回调异常被 try/catch 隔离。 |
| `getSystemInfo()` | 优先 `wx.getWindowInfo()`，缺省/抛错回退 `wx.getSystemInfoSync()`；返回归一化的 `SystemInfoLike`（screenWidth/screenHeight/windowWidth/windowHeight/pixelRatio/statusBarHeight/safeArea/platform/system/SDKVersion），全不可用或抛错返回 `null`；`safeArea` 非法（非对象/`right<left` 等）归一化为 `null`。 |
| `wechatAdapter.onAppHide / onAppShow / getSystemInfo` | `PlatformAdapter` 接口新增可选方法，单例转发到上述函数。 |

**广告位注入示例（上线时二选一，不改源码即可生效）**：

```ts
// 方式 A：入口脚本（如 GameManager.start 之前，或 main.js）设置全局配置
(globalThis as any).__TANCE_CONFIG__ = {
  adUnitIds: {
    gold_double: 'adunit-xxxxxxxxxxxxxxxx',   // 结算页「看广告金币翻倍」看的是这个
    revive: '',                                 // 复活（sim 尚不支持，可留空）
    skill_refresh: '',                          // 刷新技能（sim 尚不支持，可留空）
  },
};

// 方式 B：代码里运行时注入（例如 GameManager.start 内或平台初始化处）
import { configureAdUnitIds } from './platform/WeChatAdapter';
configureAdUnitIds({ gold_double: 'adunit-xxxxxxxxxxxxxxxx' });
```

> 注意：`ResultUI` 的广告可用性在 `GameManager.buildScene()` 时读取一次；若在 `start()` 之后再注入，需要重新进入主菜单/重建场景（或把注入放在更早的入口脚本，即方式 A 最省事）。`AD_UNIT_IDS` 常量不再作为「是否已配置」的判断依据，请使用 `getAdUnitIds()`。

### Audio / Tutorial / 存档 / 视图辅助

| 模块 | 新增 |
|---|---|
| `core/AudioState.ts`（纯 TS） | `SFX_NAMES`（13 个音效名）、`isSfxName`、`resolveSfx(name)`（`audio/<name>` 或 null）、`clampVolume`、`AudioState`（`setMuted/isMuted/setVolume/getVolume/shouldPlay/getEffectiveVolume/load/getSettings`）。 |
| `core/AudioManager.ts`（依赖 cc） | `init(node, settings?)`、`attachNode(node)`（把 `AudioSource.volume` 固定为 1）、`setLoader/setClock/registerClip`、`playSfx(name, volumeScale?)` / `play`、`preloadAll`（`GameManager.start` 调用）、`isPreloaded`、`hasClip`、`getLoadedClipCount`、`getFailedCount`、`getLoadingCount`、`getPlayedCount`、`resetThrottle`、`dispose`（dispose 后忽略迟到加载回调）、`setMuted/isMuted/setVolume/getVolume/getSettings/loadSettings`。无素材/无 AudioSource 时返回 false 不抛。 |
| `core/TutorialConfig.ts`（纯 TS） | `TUTORIAL_STEP_ORDER`、`TUTORIAL_TEXTS`、`getTutorialStep(level, clearedLevels, rotatedOnce, skillChosen, waveIndex?, tutorialDone?)`、`getTutorialText`、`getTutorialHint`、`shouldShowTutorial`、`getSkillOfferWaves`、`isSkillHintWave`（与 `shouldOfferSkillChoice` 完全一致，含最后一波边界）。 |
| `core/BattleViewHelpers.ts`（纯 TS） | `getBossState(enemies)`、`BOSS_BAR_NONE`、`validateCanvasSize(w, h)`、`CanvasFitResult`、`HUD_LAYOUT`（顶栏/Boss 血条/引导条几何常量、Boss 血量阈值、重绘粒度）、`hudLayoutRects()`。 |
| `progression/SaveManager.ts`（纯 TS） | `SaveData.tutorialDone: boolean`（旧存档缺省按 `clearedLevels` 含 1 推导）；`SaveSettings.muted?/volume?`（可选，比值合法才写出，旧存档 sanitize 结果不变）；`markTutorialDone()`、`isTutorialDone()`、`setAudioSettings(muted, volume)`。 |
| `ui/BattleUI.ts`（依赖 cc） | `refreshBossBar(state)`、`setTutorialHint(hint)`、`hideTutorialHint()`；节点 `BossBarRoot`（含 `BossBarGfx` / `BossTitle` / `BossHpLabel`）与 `TutorialBar`（含 `TutorialLabel`）。 |
| `types/cc.d.ts` | 新增 `AudioClip`、`AudioSource`（`clip/volume/loop/playOnAwake/playing/currentTime/duration/play/pause/stop/playOneShot(clip, volumeScale?)`）；真实引擎**没有 `muted`/`mute` 属性**，`volume` setter clamp 到 [0,1]，`playOneShot` 最终音量 = `source.volume × volumeScale`。`AudioManager` 在 `attachNode` 时把 `source.volume` 固定为 1，通过 `volumeScale` 传入「全局音量 × 调用方倍率」（已 clamp）。 |
| `tests/` | `mocks/ccMock.ts`、`helpers/ccHook.ts`、`gameManagerFlow.test.ts`（28 项）、`audioManager.test.ts`（20 项，组件层 AudioManager 经 ccMock 验证）、`audioState.test.ts`（9 项）、`tutorialConfig.test.ts`（18 项，含 HUD 布局几何测试）；`platform.test.ts` 扩充到 59 项。 |

---

## 七、cc mock 流程测试方案（Step 5）

**问题**：`GameManager` 等组件 `import { ... } from 'cc'`，Node 下没有引擎模块，之前的测试只覆盖不 import 'cc' 的纯逻辑。**方案（不侵入类型检查、不修改 assets/）**：

1. `tests/mocks/ccMock.ts`：TypeScript 编写（对外导出的类给出真实成员类型，内部实现/回调参数用 `any`），导出 `_decorator`（`ccclass` / `property` 支持 `@property` 与 `@property({...})` 两种用法）、`Vec2/Vec3/Size/Rect/Color`、`Node`（父子关系、`active`、`activeInHierarchy`、`position/scale/angle`、`addComponent/getComponent/getComponentInChildren`、事件 `on/off/once/emit`，**触摸事件带 `propagationStopped` 时按 Cocos 规则向父节点冒泡**、`destroy` 立即生效并让组件 `isValid=false` 且移除父子关系）、`Component`、`UITransform`、`Graphics`、`Label`、`Sprite`、`SpriteFrame`、`UIOpacity`、`Button`、`Layers`、`AudioClip`、`AudioSource`（**无 `muted` 属性**；`volume` setter clamp [0,1]；`playOneShot(clip, volumeScale)` 记录 `volumeScale` 与 `effectiveVolume = volume × volumeScale`）、`resources`（`load/loadDir` 异步回调失败 → 让 `AssetProvider` 走无资源回退路径）、`director/sys/tween` 占位。
2. `tests/helpers/ccHook.ts`：`installCcMock()` 通过 `createRequire(__filename)('module')._resolveFilename` 拦截模块名 `'cc'` 返回 `.test-build/tests/mocks/ccMock.js` 的绝对路径（注意：不能用 `import * as nodeModule`，TS 的 `__importStar` 会把 `_resolveFilename` 变成只读 getter；用 `createRequire` 取 CJS 的 `module` 对象）。幂等，必须在加载任何依赖 'cc' 的模块之前调用。
3. `tsconfig.test.json`：`include` 增加 `assets/scripts/**/*.ts`（把全部脚本编译到 `.test-build/` 供测试 `require`）；`tsconfig.json`（typecheck）保持不变，仍然用 `types/cc.d.ts` 校验真实签名。
4. `tests/gameManagerFlow.test.ts`：顶部 `installCcMock()` + `require()` 加载 `GameManager`；用 `new Node('Canvas')` + `UITransform(960×640)` + `addComponent(GameManager)` 挂载，`gm.start()` 后**通过真实的按钮节点触摸事件**（`node.emit(TOUCH_START/TOUCH_END, new EventTouch(...))`）驱动流程；`Math.random` 固定 0.99（不暴击，确定性；`afterEach` 恢复原值）；`wechatAdapter.storage` 换为独立内存存储；`before` 中屏蔽预期内的 `console.warn/error`（资源缺失、损坏存档警告）。
5. `tests/audioManager.test.ts`：同样经 `installCcMock()` 加载 `AudioManager`（组件层），用可控的 `setLoader/setClock` 验证懒加载、失败记忆、预热、节流、静音/音量、`playOneShot` 语义与 dispose。

**覆盖点（gameManagerFlow 28 项）**：

- 完整流程：主菜单 → 点击「开始游戏」（真实按钮）→ 战斗 → 技能三选一（4 次，选第一个候选）→ 胜利结算（金币/通关/落盘/tutorialDone/`下一关` `再玩一次` `返回主菜单` 按钮）→ 下一关（第 2 关）→ 再玩一次（重开第 1 关）→ 再次胜利 → 返回主菜单；关卡选择（未解锁不可进、已解锁可进）。
- 失败流程：默认属性不旋转 → 第 2 波失守；只入账击杀金币、不标记通关、不更新 bestLevel、不发奖励、无复活/下一关/翻倍按钮；重新挑战 / 返回主菜单。
- 暂停/继续：暂停遮罩显隐、模拟冻结（快照相等）、暂停时点反射镜无效、继续后恢复推进；`skill_select` 阶段暂停按钮隐藏且禁用、`requestPause` 无效、3 张卡片、选技能后恢复 Battle。
- 对象池：战斗中有在用子弹/敌人；退出战斗后 `getActiveCount()===0`、节点全部 `active=false`、回到 idle；再次进入复用不新建（`createdCount` 不增加、层内子节点数不变、在用节点不重复）。
- 点击/拖动反射镜：点击 (480,320) → `angleDeg` 135→120→105（顺时针 15°）；拖动绕镜心逆时针 30° 从 135 跟随到 165（撤销按下步进）、跨 ±180° 连续到 195、`Mirror_0.angle` 同步、抬起后 MOVE 无效；微小位移（<6px）保持点击步进；鼠标滚轮在镜面上 ±15°、镜面外/scrollY=0 不响应；暂停时拖动/滚轮不生效、其他触摸 ID 不干扰；非 960×640 Canvas 打印警告且仍按设计分辨率换算。
- 连击提示：`ComboRoot` 无连击隐藏；`sim.debugSpawnBullet(pierceLeft=4)` 连续命中后显示 `N 连击`（combo>=2）；`refresh(combo=12)` 字号不减小、配色切高档、缩放 ≥1；`combo=0` 隐藏。
- FPS/性能面板开关：默认 `profiler.hideStats()`（`debugStatsEnabled=false`）；`__TANCE_DEBUG__=true` 与存储键 `tance_debug_stats='1'` 时 `showStats()`。
- 命中/死亡特效与动画：命中生成 `hit` + `hitSpark`；受击 `hitFlash` 放大 visualHost；击杀生成 `deathBurst`；子弹视图同步 `lastBounceAt`、含 `BulletTrail`/`BulletBounceFlash` 子节点；两只重叠敌人相位/车道错位/缩放不同，手动驱动 `Enemy.update` 后步态位置/倾角随时间变化。
- 结算幂等：重复 `battleWin/battleLose` 事件与直接调用 `onBattleWin/onBattleLose` 不重复发金币、不重复写存档。
- 广告：默认未配置 → 不创建翻倍按钮（`findNode(root, 'GoldDoubleButton') === null`）且 `requestGoldDouble` 无动作；`configureAdUnitIds({gold_double})` 后按钮出现 → 点击 → 完整观看追加一份通关奖励并落盘 → 已翻倍后不重复、按钮变「已翻倍」提示；中途关闭不发放且可重试；广告进行中 `adBusy` 拦截重复点击；销毁后迟到 `onClose` 不抛错不发放。
- onDestroy：`eventBus` 监听清空（battleWin/bulletFired/pauseChanged 等）、`onAppHide/onAppShow` 取消订阅、`audio/sim/UI` 引用置空；迟到事件/`update`/`handleAppHide`/`onBattleWin`/预加载回调全部不抛错。
- 存档与切后台：损坏 JSON/`null`/`[]`/字符串 → 回退默认存档并能正常开局保存；字段非法 → 合法保留/非法回退；主菜单切后台保存未落盘金币；战斗切后台自动暂停 + 遮罩 + 模拟冻结 + 保存；回前台保留暂停；点继续恢复推进；`skill_select` 切后台状态保持；重复切后台保存幂等；结算界面切后台不进入 paused。
- 升级购买：点击「升级」按钮扣金币、等级 +1、立即落盘；金币不足按钮禁用点击无效；重复保存幂等。
- 引导与 Boss 血条：第 1 关首次进入 4 步提示文案流转（旋转前 → 旋转后 → 第 2 波 → 选技能后 → 通关隐藏）；重开/第 2 关/旧存档（已通关第 1 关）不显示；`spawnEnemyAt('boss')` 后顶部 Boss 血条显示、血量文字随受伤更新、死亡后隐藏。
- 评审回归（M2/M3/M4）：`settings.vibrate=false` 时暴击与 Boss 击杀均不震动（`vibrate=true` 恢复）；Boss 血条 `key=id:pct:maxHp` 同 0.5% 区间 hp 微降不重绘、跨档才重绘并更新文字；`GameManager.start()` 调用 `audio.preloadAll()`（13 个音效各尝试一次）且播放经 `AudioSource.playOneShot`，`effectiveVolume = source.volume(1) × volumeScale`（0.5×0.5=0.25）。

**覆盖点（audioManager 20 项）**：懒加载只触发一次且加载中不重复请求；失败记忆只尝试一次；加载器同步抛错安全；`preloadAll` 13 个音效各一次且重复调用不重复、未 init 不加载；`setLoader` 重置失败记忆；节流阈值（hit 45 / shoot 70 / crit 60 / chain 70 / win 200ms 边界）；不同音效互不影响、`resetThrottle`、时钟回退不卡死；AudioSource 无 `muted` 属性、`volume` 固定 1、mock `volume` clamp 与 `effectiveVolume` 计算；静音/音量 0 不加载不播放；音量倍率 clamp；`setMuted/isMuted/setVolume/getVolume/getSettings/loadSettings`；未 init / `init(null)` / 无 clip / 未知音效安全 no-op；`playOneShot` 抛错吞掉；无 `playOneShot` 回退 `clip+volume+play()`；`dispose` 后迟到加载回调不写入 clips/failed 且 `preloadAll` 不再加载、重新 init 可恢复。

**局限（诚实说明）**：ccMock 只是 API 行为近似（例如 `destroy` 立即生效而真实引擎延迟到帧末、不做坐标/渲染/命中矩形计算、`resources.loadDir` 总是失败、音频不真正发声），它验证的是**业务状态机、事件接线、存档/结算/广告/引导/池化/音频状态与加载逻辑**，不能替代 Cocos 编辑器与真机对渲染、触摸命中、音频播放的实际效果验证。

---

## 八、微信发布前检查清单

> `project.config.json` 由 Cocos Creator 构建「微信小游戏」时在输出目录（如 `build/wechatgame/` 或 `dist/build/wechatgame/`）自动生成，本仓库**不伪造** Cocos 工程配置；只提供参考模板 `docs/wechat-project.config.template.json`。

1. **构建输出**：Cocos Creator 3.6+ 打开工程 → 项目 → 构建发布 → 平台选 **微信小游戏** → 填 AppID、输出目录（建议 `build/wechatgame`）→ 构建。确认输出目录下有 `project.config.json`、`game.json`、`assets/`（含 `resources` bundle 的 `config.json`）、`cocos-js/`、`src/`。当前新素材已由 `python tools/import_generated_assets.py` 写入 `assets/resources/textures/`（147 PNG）；构建前在编辑器内等待导入生成 `.meta`（`.meta` 需随 `assets/` 一起提交到 Cocos 工程；旧 88 张的 `.meta` 已清理）。
2. **AppID**：`project.config.json` 中 `appid` 改为微信公众平台申请的小游戏 AppID（模板占位 `touristappid` 仅供游客模式预览，不能上传/提审）；`compileType: "game"`、`miniprogramRoot` 保持构建输出（模板中为 `./`）。
3. **广告位 ID**：微信公众平台 → 流量主 → 开通后创建激励视频广告位，拿到 `adunit-...`；上线前通过入口脚本 `globalThis.__TANCE_CONFIG__ = { adUnitIds: { gold_double: 'adunit-...' } }` 或 `configureAdUnitIds(...)` 注入（不要把测试 ID 提交进仓库；`revive` / `skill_refresh` 当前 sim 不支持对应功能，可留空）。未配置时金币翻倍按钮自动隐藏，属预期行为。真机需确认：广告加载、完整观看 `onClose({ isEnded: true })` 发奖、中途关闭不发奖、弱网/无广告时的 `load_failed`/`error` 分支、18s 超时后按钮可重试。
4. **首包体积（新素材包统计）**：新素材共 **147 张 PNG，三处目录各约 14.41 MB**（`assets/resources/textures/` 147 张 ≈ 14.41 MB；仓库 `assets/` 顶层交付目录与 `assets/resources/textures/` 两份合计约 28.82 MB）。单份按分类约：`ui` 8.28 MB（61 张）/ `animations` 2.69 MB（48 帧，11 组）/ `startup` 1.35 MB（6 张，splash_background 单张约 1.04 MB）/ `maps` 0.78 MB（12 张）/ `enemies` 0.43 MB / `effects` 0.39 MB / `towers` 0.23 MB / `mirrors` 0.17 MB / `bullets` 0.10 MB。微信小游戏主包上限 4 MB（分包总计 20 MB，以官方最新规则为准）——**当前 PNG 全放 resources 主包会大幅超 4 MB 上限**，发布前必须：① 把 `ui/ maps/ startup/ animations/` 设为独立 Asset Bundle「远程/分包」（`AssetProvider` 按 bundle 加载；战斗 5 类静态图 1.32 MB 可留主包），或 ② 用 TinyPNG/WebP/ASTC 纹理压缩（尤其 `ui/` 与 `startup/` 大图）。本仓库未做分包/压缩（属真实构建阶段工作）。
5. **隐私与平台合规**：微信公众平台 → 设置 → 服务内容声明 → **用户隐私保护指引**：按实际使用项勾选（本作离线单机：`wx.getStorageSync/setStorageSync` 本地存储、`wx.getWindowInfo/getSystemInfoSync` 设备信息用于适配、`wx.vibrateShort` 震动、`wx.createRewardedVideoAd` 广告；无登录/无位置/无相册/无网络请求）；若接入其他 SDK 再补充。小游戏类目、备案（开发者备案/游戏备案按微信要求），激励视频广告需在隐私指引中说明。`game.json` 由构建生成，确认 `deviceOrientation: "landscape"`（960×640 横屏）与 `showStatusBar: false`（若要）。
6. **微信开发者工具导入步骤**：打开微信开发者工具 → 导入项目 → 目录选 `build/wechatgame/`（不是仓库根目录）→ AppID 填小游戏 AppID（或游客模式）→ 编译预览；详情 → 本地设置确认「增强编译」「ES6 转 ES5」与 `project.config.json` 一致；在「调试器 → Console」确认无资源 404（若有则检查 `assets/resources/` 复制与 `.meta`）；在「模拟器」确认 Canvas 960×640 横屏显示、触摸旋转反射镜。
7. **真机调试项**：
   - 不同机型（刘海屏/挖孔屏/平板）横屏下的 Canvas 显示比例（SHOW_ALL 黑边或 FIX_HEIGHT 溢出）与顶栏/底栏是否被安全区/胶囊按钮遮挡；
   - 触摸旋转反射镜：命中区域是否偏（角度约定/UICanvas 适配）、按钮点击是否穿透到战场、暂停/继续/技能选择/结算按钮在真机触摸下是否正常（`TOUCH_START/END` 冒泡与 `propagationStopped`）；
   - 音频：无素材时无报错；放入 `assets/resources/audio/*.mp3` 后是否播放、静音/节流、切后台后音效是否恢复；
   - 广告：拉取/展示/关闭/超时（弱网）；观看完成金币翻倍是否落盘；
   - 切后台（Home 键/切微信）：`wx.onHide` 自动保存并暂停、`wx.onShow` 回来保留暂停遮罩、杀掉进程重进金币/关卡进度正确；
   - 性能：帧率（drawcall/节点数，对象池复用）、Boss 波血条与大量子弹时是否掉帧、`Graphics` 每帧重绘开销（HUD 已做文本缓存；Boss 血条 0.5% 粒度重绘）；
   - 版本库：基础库最低版本要求（`wx.getWindowInfo` 需 2.20.1+，已回退 `getSystemInfoSync`；`wx.createRewardedVideoAd` 需 2.0.4+）。

---

## 九、待实机验证清单（Step 4 / Step 5 汇总）

> 以下均为「已通过 Node 测试 / typecheck，但未在 Cocos Creator 编辑器 / 微信开发者工具 / 真机运行验证」的事项。

- **角度约定肉眼确认**：Cocos 3.x 2D 下 `Node.angle` 逆时针为正，`Mirror`/`Tower`/`Bullet` 直接 `node.angle = angleDeg`（`ccwDegToNodeAngle` 不取负）。需在编辑器里确认：默认镜面 135° 长轴沿左上-右下、点击一次视觉顺时针 15°、子弹贴图朝飞行方向；若编辑器表现与预期相反，只需在 `ccwDegToNodeAngle`/`angleRadToNodeAngle` 取负即可（纯逻辑单测已锁定接口行为）。
- **触摸冒泡与命中**：`BattleRoot` 的 `TOUCH_START` 与上层 `UILayer` 按钮（`MainUI/BattleUI/SkillUI/ResultUI` 的 `propagationStopped`）顺序、`SkillUI` 整卡点击与「选择」按钮不重复触发、`PauseOverlay`/`SkillOverlay`/`ResultOverlay` 的触摸拦截；Canvas 分辨率与 `getUILocation()` 的一致性。
- **Label / Graphics 表现**：系统字体在微信小游戏上的渲染（中文、`isBold`、`Overflow.SHRINK` 自动缩字、`verticalAlign`）、`Graphics.roundRect/ellipse/bezierCurveTo` 在各基础库的绘制效果、HUD/Boss 血条/引导提示条与顶栏文字是否重叠（常量见 `BattleViewHelpers.HUD_LAYOUT`：顶栏高 56 占 y∈[264, 320]；Boss 血条 host 中心 y=242 占 y∈[222, 262]；引导条中心 y=202 占 y∈[184, 220]；几何不重叠由单测固定）。
- **资源复制与 `.meta`**：新素材 147 PNG 已在 `assets/resources/textures/` 与 Cocos 工程 `D:\games\tanshefangxian\NewProject_1\assets\resources\textures\`（打开编辑器等待导入生成 `.meta`）；确认 `resources.loadDir` 的 `assets` 数量与 `name`（是否统一为 `spriteFrame`）、缺目录时控制台错误噪声、11 组动画 48 帧的帧序对齐（尤其 `shockwave_ring` 帧名为 `shockwave_01..06`、`mirror_invalid`/`mirror_placement` 带语义后缀）；`refreshProvider()` 在预加载完成后的刷新（M1 竞态）。
- **广告位配置**：真实 `adunit-...` 注入后的 `ResultUI` 按钮显隐、`wx.createRewardedVideoAd` 在真机上的 `load/show/onClose/onError` 行为、切后台回前台后广告回调是否触发（已配 18s 超时兜底）、`wx.onHide/onShow` 在广告展示期间被临时登记的 off 时机是否正常。
- **Canvas 适配与安全区**：SHOW_ALL 下黑边位置；若改 FIX_HEIGHT，`validateCanvasSize` 会告警且 UI 不铺满（需后续按 `getSystemInfo().safeArea` 做动态偏移，当前未实现）。
- **音频**：无素材时 `resources.load('audio/<name>')` 失败是否会打印引擎错误日志（`AudioManager` 只尝试一次，但 `resources.load` 本身可能打印一条）；放入素材后 `AudioSource.playOneShot` 的叠加/并发上限、微信小游戏音频格式支持（mp3/aac/ogg）、切后台音频暂停策略；当前**未提供静音/音量 UI 入口**（`AudioManager.setMuted/setVolume` + `SaveManager.setAudioSettings` 已就绪）。
- **切后台**：真机 Home 键/切微信/来电时 `wx.onHide` 是否稳定触发、`GameManager.handleAppHide` 自动保存是否在中断前完成（同步 `wx.setStorageSync`）、回前台 `wx.onShow` 保留暂停遮罩；`document visibilitychange` 回退仅浏览器/编辑器预览可用。
- **震动**：`wx.vibrateShort({ type: 'light' })` 在 iOS/Android 真机的表现与频率（暴击 200ms 节流、击杀 Boss、点击/拖动反射镜、连击里程碑受 `settings.vibrate` 控制）。
- **基础战斗体验优化（本阶段）实机确认项**：
  - 拖动旋转手感：真机触屏按住镜面拖动是否跟手（指针极角差驱动；镜心 12px 内跳过）；桌面浏览器鼠标按住拖动（由 Cocos 模拟为 TOUCH_*）与滚轮是否都生效且不重复触发；
  - 连续命中：默认配置下反弹后的子弹能连击 2 个敌人（含多条敌人路径交叠时增益更强），未感到过强/过弱可在 `GameConfig.bullet.reflectPierceBonus` 调 0/1/2；
  - 连击提示：右侧 `ComboRoot` 在当前分辨率/安全区下不与顶栏、Boss 血条、新手引导条、路径或镜面重叠；
  - 新素材实机观感：`mirror_normal/blue/purple` 三种镜子颜色区分、`enemy_*` 四色与 `bullet_critical/split`、`hit_spark`/`explosion`/`mirror_bounce`/`shockwave_ring` 序列帧播放顺序、大小与叠加数量（`deathBurst` 每个击杀 2 个 Fx 节点，池 `maxIdle` 未限制 Fx 节点闲置数）；`mirror_placement_03_valid` 缩放后主体偏小、16 张 RGB 帧去背景边缘是否干净（当前仅 Node/离线预览验证）；`tower_basic` 静态图 + `tower_fire` 4 帧切换是否自然；
  - 敌人动画：步态抖动/车道错位在真机大屏下是否自然、不影响点击与碰撞观感；
  - FPS 面板：正式预览/真机默认不显示左下角引擎 FPS 面板；用 `__TANCE_DEBUG__ = true` / `?debug=1` / `tance_debug_stats='1'` 任一种方式后刷新可看到面板。
- **`@property(SpriteFrame)` 编辑器拖拽绑定**：`AssetProvider.registerSpriteFrame` 入口已提供，但 `GameManager` 尚未声明属性字段（等编辑器里按需添加）。
- **cc mock 的局限**：mock 不渲染、不做坐标命中矩形计算、`destroy` 立即生效；所有渲染/触摸/音频实际效果仍需编辑器确认。

---

## 十、已知未完成项

- **音效素材未生产**：`assets/resources/audio/` 为空，`AudioManager` 已就绪但当前全部 no-op；无 BGM；静音/音量设置 UI 未做。
- **地图 / UI / 技能图标素材已导入但未接入**：新素材包的 `maps/`（12 张）、`startup/`（6 张）、`ui/`（61 张：icons/panels/skills/level/flow/tutorial/rewards/feedback）已通过 `tools/import_generated_assets.py` 导入三处并通过校验，但游戏界面（`MainUI / BattleUI / SkillUI / ResultUI / GameManager`）仍全部使用 Graphics 程序化绘制，尚未引用这些贴图；`AssetProvider` 也仍只加载 5 个战斗分类目录。另外 `animations/` 中的 `mirror_invalid`（4 帧）与 `mirror_placement`（4 帧）也已导入但暂未接入（镜子无效放置/放置旋转反馈备用）；子弹拖尾 `bullet_trail` 新素材未提供（`BulletTrail` 节点保留、默认隐藏）。**新素材 147 张约 14.41 MB（单份），超过微信小游戏主包 4 MB 上限**，发布前需分包或压缩（见「微信发布前检查清单」第 4 条）。
- **Boss 独立美术**：Boss 使用 `enemy_boss_red`（512×512）静态图 + 浮动缩放 + 占位圆，无独立 Boss 动画/专属素材（Boss 顶部血条 UI 已完成）。
- **每日挑战 / 签到 / 成就系统 / 排行榜 / 好友 / 公会 / 抽卡 / 多人 / 剧情 / 后端**：按 sign.md 第十三章暂不开发。
- **激励视频「刷新技能」**：`BattleSimulation.getPendingSkillChoices` 返回副本、候选内部固定，第一版没有重抽公开 API；未提供刷新按钮（接入 `skill_refresh` 前需给 sim 增加 `rerollPendingSkills()`）。
- **激励视频「复活」**：`BattleSimulation` 第一版没有加命继续 API，失败界面只提供「重新挑战 / 返回主菜单」，不伪造金币/广告复活（`revive` 广告位留空）。
- **真实微信 API 联调**：`wx.getStorageSync`、`wx.createRewardedVideoAd`、`wx.vibrateShort`、`wx.onHide/onShow`、`wx.getWindowInfo/getSystemInfoSync` 仅通过 mock 单测，未在微信开发者工具/真机联调。
- **Cocos 编辑器实机验证**：无编辑器环境，节点层级渲染、Sprite/Label/Graphics 实际表现、触摸命中、音频播放均未实机验证。
- **发布配置**：`project.config.json` / `game.json` / 分包配置由 Cocos 构建在真实工程中生成，本仓库只提供模板 `docs/wechat-project.config.template.json` 与检查清单；未做 `settings/v2/packages/project.json` 等编辑器私有文件。
- **Canvas 宽屏适配 / 安全区动态偏移**：当前固定 SHOW_ALL 等比显示；FIX_HEIGHT 铺满 + `getSystemInfo().safeArea` 动态偏移未做。
- **音效 `chain` 事件**：`AudioState.SFX_NAMES` 含 `chain` 且 `AudioManager` 可播放，但 `GameManager` 当前没有连锁闪电的事件源（`BattleSimulation` 的连锁伤害仍走 `bulletHit`），未单独触发 `chain` 音效（由 `hit`/`crit` 覆盖）。
