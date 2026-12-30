# 《弹射防线》2.0 最终发布检查清单（V2_RELEASE_CHECKLIST）

日期：2026-12-30
阶段：G5 T8
基线：`v2-g4-verified`（ae68065）→ `feature/v2-g5-release-qa`

## 1. 产品功能

- [x] 从 Main.scene 主菜单进入 v2（「全新版本 2.0」按钮，真实预览通过）
- [x] 6 个可游玩关卡（真实预览六关全部进入并完成 8 波结算）
- [x] 每关 8 波敌人
- [x] 每关 1 个 Boss（最后一波）
- [x] Rapid / Heavy 两种炮塔（Scatter 暂缓）
- [x] Lv1–Lv3 三等级炮塔
- [x] 三选一随机招募
- [x] 三个固定部署槽位
- [x] 同类型同等级炮塔合成
- [x] 完整胜利/失败结算
- [x] 关卡解锁与星级
- [x] 永久成长（初始能量/炮塔攻击/基地生命）
- [x] 暂停、设置、重新开始（二次确认）
- [x] 第一关新手引导（首次显示、跳过、持久化、再进不显示）
- [x] v2 不使用镜面反射、旧技能、连击

## 2. 系统功能

- [x] 正式存档（`tance_save_v2`），重启后数据正常（Node + 预览）
- [x] v1 存档 `tance_save_v1` 不受影响（Node + 预览）
- [x] 金币经济与奖励发放（首通/重复/三星/Boss 首杀幂等，真实预览 6 关数值核对）
- [x] 激励广告（生产默认适配器走微信真实接口；异常/取消/失败/超时/busy/重复回调均有自动化测试）
- [x] 音频（复用 AudioManager，无音频素材时安全降级 no-op）
- [x] 微信小游戏构建（横屏、5 场景、主包 1.58MB、resources 分包 14.55MB）
- [x] 异常恢复与存档回滚

## 3. 工程质量

- [x] 原有测试全部通过（`npm test`：694 pass / 0 fail，含 G4 677 + G5 17）
- [x] 新增测试全部通过（`V2G5SaveAndLifecycle.test.ts` 9 + `V2G5AdProduction.test.ts` 8）
- [x] TypeScript 类型检查通过（`npm run typecheck`）
- [x] 六关自动化模拟（`npm run sim:v2-balance`：900 组，15.4s）
- [x] Cocos 3.8.8 真实预览通过（冒烟 15/15、回归 19/19、性能 8 波 + 3 次切关）
- [ ] 微信开发者工具预览通过 —— **未验证**（本机工具 CLI 服务端口未开启；需人工开启后导入 `build/wechatgame`）
- [ ] 真机完整游玩通过 —— **未验证**（无真机/正式广告位 ID）
- [x] v1 回归（v1 主界面视图、开始游戏、v1 存档不变）
- [x] Git 正式版本标签（G5 验收后打 `v2-g5-verified` 并合并 master）

## 4. 发布安全检查（T8）

| 项 | 检查 | 结果 |
|---|---|---|
| 微信 AppID / 项目配置 | `build/wechatgame/project.config.json`：`appid=wx6ac3f5090a6b99c5`、`compileType=game`、`deviceOrientation=landscape`（game.json） | 通过 |
| 正式/测试配置隔离 | 生产默认 `createProductionAdAdapter()`（非微信/未配置 → `not_available`）；`createStubAdAdapter` 仅测试显式注入；构建产物无测试 ID | 通过 |
| 不包含测试广告 ID | 扫描 `build/wechatgame/**/*.js,*.json`：`adunit-` 0 命中、`adunit-test` 0 命中 | 通过 |
| 无 Mock 数据/调试入口 | v1 human playtest 默认关闭（需 `__TANCE_DEBUG__.humanPlaytest=true` / query / storage 开启）；v2 无调试按钮；`V2Playtest` 仅独立场景不默认可达 | 通过（已复核） |
| 不输出敏感信息 | 构建产物扫描 `secretKey/api_key/password` 无命中 | 通过 |
| 资源授权及第三方素材来源 | 素材清单见 `docs/art/V2_ASSET_MANIFEST.md`；无第三方商业素材引入；需上线前由项目方确认素材来源授权 | 待项目方确认 |
| 正式包体积及资源加载 | 主包 1,658,902 字节（1.58MB ≤ 4MB）；分包 resources 14.55MB；总包 16.13MB（≤20MB）；442 路径/444 文件完整 | 通过 |
| 隐私政策 / 用户协议 / 微信平台要求 | 小游戏信息收集项仅本地存储（wx storage）；无联网/定位/用户信息 API；隐私政策与用户协议文本需在微信公众平台后台配置 | 待项目方确认（平台后台上传） |
| 广告位配置 | 正式广告位 ID 为空，需上线前通过 `__TANCE_CONFIG__.adUnitIds` 或 `configureAdUnitIds` 注入正式 ID；未配置时游戏正常运行 | 待项目方配置 |

## 5. 禁止事项复核

- [x] 未推倒重写 BattleSimulation / 炮塔领域层
- [x] 未删除 V2Playtest
- [x] 未修改 v1 默认 V2FeatureFlags
- [x] v1 与 v2 未共用战斗状态
- [x] 正式版本无调试按钮（review 通过）
- [x] 无未提交的大规模修改（G5 每项独立提交）
- [x] 未同时开发 scatter / 无尽模式 / 复杂技能
- [x] 未修改冻结的 TowerFireProfile 基线
- [x] 未重设计经济/奖励规则、未改六关数值

## 6. 最终发布判定

**CONDITIONAL PASS（有条件通过）**

- P0 项（构建、场景、UI 预览布局、存档、广告生产安全、性能稳定性、自动化、六关完整回归、v1 隔离）全部通过；
- 未验证项均为**环境依赖项**：微信开发者工具导入、真机 Android/iPhone 游玩、真机正式广告位播放、平台隐私配置。需在有真机与正式 AppID/广告位后进行真机复测并回填 `V2_SMOKE_TEST.md` / `V2_DEVICE_COMPATIBILITY.md` / `V2_AD_ACCEPTANCE.md`；
- 已知 P2：刘海屏安全区未做内缩补偿；第六关通关率 66.7%（较目标上限 +1.7%，G4 已记录不强制修改）。
