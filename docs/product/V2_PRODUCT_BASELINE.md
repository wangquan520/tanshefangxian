# 《弹射防线》2.0 正式产品基线（G0）

日期：2026-12-30
阶段：G0 工程基线与正式产品契约
状态：**G0 交付物；G1 尚未开始**

---

## 1. 产品定位

《弹射防线》2.0 正式版：**三炮塔构筑 + 随机招募 + 合成升级 + 弹道塔防 + 波次生存**。

核心循环：

```
进入关卡 → 查看关卡信息（敌人/Boss/奖励/星级）
→ 随机三选一招募（能量） → 部署到固定槽位 → 同类型同等级合成升级
→ 抵御固定波次（每关 8 波，最后一波 Boss）
→ 战斗结算（金币/星级/解锁/成长奖励）
→ 下一关 / 重玩 / 返回关卡选择
```

## 2. 首发范围（MVP 完整版，已冻结）

| 功能 | 决策 | 说明 |
| --- | --- | --- |
| rapid / heavy 炮塔 | 必须 | 已接入真实战斗内核 |
| scatter 炮塔 | 暂缓 | 第二次内容更新 |
| 炮塔 Lv1–Lv3 | 必须 | 三个外观等级 |
| 三个固定部署槽位 | 必须 | slot-1=(330,72) slot-2=(-100,-190) slot-3=(-332,-190) |
| 随机三选一招募 | 必须 | 复用 TowerRecruitSystem |
| 炮塔合成 | 必须 | 同类型、同等级；Lv3 封顶 |
| 自动索敌与攻击 | 必须 | 真实 BattleSimulation 内核 |
| 镜面反射 | **不保留** | 从 v2 正式模式彻底移除；仅 v1 保留 |
| 旧技能三选一 / 连击 | **不保留** | 不与 v2 战斗混合 |
| Boss | 必须 | 每关最后一波 |
| 关卡模式 | 必须 | 首发 **6 关**，每关 **8 波** |
| 无尽模式 | 暂缓 | 首发不做 |
| 永久成长 | 必须 | v2 独立参数（初始能量 / 炮塔攻击 / 基地生命，各 5 级） |
| 存档 | 必须 | 独立 key `tance_save_v2`，不改 v1 存档 |
| 广告 | 必须 | 复用 WeChatAdapter：胜利后额外金币、失败后一次复活 |
| 音效 | 必须 | 复用 AudioManager |
| 炮塔动画 | 必须 | 射击、受击、升级 |
| 胜利/失败结算 | 必须 | F 阶段已有基础 |
| 暂停与设置 | 必须 | 正式 UI |
| 新手引导 | 必须 | 第一关引导 |
| 排行榜 / 好友对战 | 暂缓 / 不做 | 超出个人开发范围 |

## 3. 入口与架构隔离

```
Main.scene（v1 入口，保留原样；旧主菜单增加 v2 入口）
   └── V2Main.scene（v2 正式主菜单）
         ├── V2LevelSelect.scene（关卡选择）
         └── V2Battle.scene（正式战斗 + 结算面板）
V2Playtest.scene（F 阶段实验场景，保留，不删除）
```

- `V2FeatureFlags` 默认全部关闭；正式模式不通过修改全局默认开关启用，而是由 `V2BattleBootstrap` 显式创建 v2 战斗系统（`V2RuntimeConfig.mode = 'production'`）。
- v1（`GameManager`）与 v2 不共用 `BattleSimulation` 实例、不共用未隔离的临时战斗状态。
- `GameManager` 不新增大量 v2 分支；v2 通过 Adapter 复用 v1 能力。
- 场景名常量见 `assets/scripts/v2/config/V2GameConfig.ts` 的 `V2_SCENES`。

## 4. 正式运行时架构

```
assets/scripts/v2/
├── config/
│   ├── V2GameConfig.ts      # 正式规则、三星阈值、场景名、RuntimeConfig
│   ├── V2EconomyConfig.ts   # 能量/招募/合成/成长/广告规则
│   ├── V2LevelConfig.ts     # 6 关框架、波次结构、解锁规则
│   └── V2SaveSchema.ts      # v2 存档结构 + sanitize
├── adapters/
│   └── V2SaveAdapter.ts     # v2 存档读写（StorageLike）
└── app/
    └── V2AppContext.ts      # 存档/音频/广告适配器接口 + 内存桩
```

G1/G2 将新增（G0 仅定义名称，不创建）：

```
assets/scripts/v2/
├── app/V2RuntimeConfig.ts          # 运行时配置（薄封装）
├── progression/V2Progression.ts    # 关卡解锁/星级/金币奖励
├── progression/V2UpgradeSystem.ts  # 永久成长
├── ui/V2MainMenuUI.ts、V2LevelSelectUI.ts、V2UpgradeUI.ts
├── battle/V2BattleBootstrap.ts、V2BattleController.ts、V2BattlefieldAdapter.ts
├── battle/V2WaveManager.ts、V2BossController.ts、V2BattleResult.ts
└── gameplay/V2RecruitController.ts、V2DeploymentController.ts、V2MergeController.ts
```

## 5. 存档迁移设计

- v1 存档：`tance_save_v1`（`SaveManager`），结构不变。
- v2 存档：`tance_save_v2`（`V2SaveAdapter` + `V2SaveSchema`），版本号 `V2_SAVE_VERSION = 1`。
- 两者完全独立：`V2SaveAdapter` 只读写 `tance_save_v2`，不会触碰 v1 数据；已在 `tests/v2G0Contract.test.ts` 验证。
- `sanitizeV2Save` 对损坏数据（非对象、数组、非法字段、越界数值）一律回退默认值，不抛异常。
- 未来迁移：`V2SaveAdapter.getVersion()` + `sanitizeV2Save` 中按版本号迁移。

## 6. 配置体系

| 文件 | 内容 | 状态 |
| --- | --- | --- |
| `V2GameConfig.ts` | 6 关 / 8 波 / 3 槽 / 3 选 1 / Lv3 / 生命 5 / 无镜面/技能/连击 / 无无尽；三星阈值 40%/80%；`V2RuntimeConfig` | 已落地 |
| `V2EconomyConfig.ts` | 初始能量 120、每波 30、合成 10、招募 rapid 30 / heavy 40；成长每级 +10 / +5% / +1；广告复活每局 1 次恢复 2 生命 | 已落地 |
| `V2LevelConfig.ts` | 6 关主题框架、`V2WaveConfig` 结构、解锁函数 | 已落地（波次内容 G4 填） |
| `V2SaveSchema.ts` | 存档结构、默认值、`sanitizeV2Save` | 已落地 |

**隔离**：v2 正式配置与 F 阶段实验配置（`V2PlaytestEconomy.ts`：120/30/10/5 波/固定种子）完全隔离；F 实验参数未改。

**注意**：120/30/10 是正式版初始值，仍须在 G4 通过多种子模拟与完整关卡验证后确认，不能视为最终平衡结论。

## 7. 美术资产清单（G0 盘点）

现有 `assets/resources/textures/` 共 **147 张 PNG**（v1 资源），G0 已盘点，详见 `docs/art/V2_ASSET_MANIFEST.md`。

必须新增（用户后续自行生成）：

| 类别 | 数量 | 优先级 | 当前占位 |
| --- | --- | --- | --- |
| Rapid Lv1–Lv3 / Heavy Lv1–Lv3 | 6 | P0 | 共用 `towers/tower_basic` |
| Boss 外观 | 1–2 | P0 | 已有 `enemies/enemy_boss_red` 可复用 |
| 道路侧边 & 转角 | 4–6 | P0 | 程序化 Graphics 绘制 |
| HUD 图标（能量/金币/生命/升级等） | 8–12 | P0 | 纯文字 |
| 招募卡片 | 2 套 | P0 | CSS/Graphics 面板 |
| 炮塔选中/升级状态 | 4–6 | P1 | 描边色区分 |
| 胜利/失败素材 | 2–4 | P1 | 文字面板 |
| 合成特效 | 2–3 | P1 | 无 |
| 按钮/面板 | 6–10 | P1 | 纯色圆角 |

禁止：rapid 与 heavy 仅颜色不同、轮廓完全一样；素材必须统一视角/光照/比例/锚点。

## 8. 实施计划（六阶段）

| 阶段 | 目标 | 状态 |
| --- | --- | --- |
| **G0 工程基线与正式产品契约** | Git 分支/基线 tag、docs 纳入、配置/适配器/存档骨架、产品基线文档、美术清单 | **本轮交付** |
| G1 正式入口与关卡成长系统 | Main.scene 增加 v2 入口；V2Main/V2LevelSelect 场景；6 关解锁、星级、永久成长、对接 SaveManager | 未开始 |
| G2 正式战斗系统整合 | V2Battle 场景；8 波 + Boss；招募/部署/合成；暂停；胜负结算 | 未开始 |
| G3 正式 UI 与美术整合 | HUD、炮塔六种外观、动画、特效、Boss 血条、结算动画、AudioManager | 未开始 |
| G4 数值平衡与完整游戏循环 | 6 关配置、多种子自动模拟、奖励/星级/广告、第一关引导 | 未开始 |
| G5 发布前质量验收 | 微信小游戏适配、性能、存档、广告异常、完整回归、真机 | 未开始 |

**G0 验收标准（对照）**：v1 可启动可游玩的回归由 `npm test` 保证；`V2Playtest` 场景未改动；569+ 测试全部通过；typecheck 通过；v2 正式配置与实验配置隔离；Git 可回滚到 F 阶段基线（tag `f2-verified-baseline`）；核心战斗未改。

## 9. 禁止事项

- 不允许推倒重写 `BattleSimulation`；不允许重写炮塔领域层。
- 不允许删除 `V2Playtest`。
- 不允许修改 v1 的默认 `V2FeatureFlags`。
- 不允许 v1 与 v2 共用战斗状态。
- 不允许为了视觉效果随意修改战斗数值。
- 不允许正式版本保留调试按钮。
- 不允许没有测试就批量替换场景。
- 不允许在没有版本提交的情况下大规模修改。
- 不允许同时开发 scatter、无尽模式、复杂技能。
