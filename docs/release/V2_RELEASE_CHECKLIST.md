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

**CONDITIONAL PASS（有条件通过）—— ChatGPT G5 评审结论（2026-12-30）**

ChatGPT 评审结论：认可 G5 代码交付与本地验证（T3 存档 / T5 性能 / T6 回归 / T7 文档 通过；T1 构建 / T2 UI / T4 广告 / T8 发布安全 条件通过），**当前不批准正式上线；暂不打 `v2-g5-verified` tag，不合并 master**，待以下 P0 发布环境验收完成后打 tag。已按评审要求补充 3 条广告契约断言（`V2G5AdProduction.test.ts` 共 10 项；全量测试 696 项通过）。

上线前必须处理（ChatGPT P0/P1）：

| 优先级 | 项 | 当前状态 | 处理方式 |
|---|---|---|---|
| P0 | 微信开发者工具导入运行 | 未验证 | ①已确认构建退出码 36 = `BuildExitCode.BUILD_SUCCESS`（Cocos 3.8.8 源码枚举，非失败）；②CLI 服务端口需用 `微信开发者工具.exe --enable-service-port` 启动（已实测 CLI 可连通，返回 `IDE server has started, listening on http://127.0.0.1:28457`）；③当前工具**未登录微信**，`cli.bat open` 返回 `不存在此 AppID (code 10)`，需人工登录开发者工具/有该 AppID 权限后导入 `build/wechatgame` 并验证启动、场景切换、六关进入与战斗 |
| P0 | Android / iPhone 真机验收 | 未验证 | 至少各一台真机：横屏、刘海/圆角/安全区、主界面/选关/战斗/暂停/胜利/失败、触摸边界、实际 FPS/内存与连续运行 |
| P0 | 正式广告验收 | 未验证（仅模拟 wx 与预览非微信路径） | 配置正式广告位 ID（`globalThis.__TANCE_CONFIG__.adunitIds` 或 `configureAdUnitIds`），真机验证完整播放发奖/关闭不发/断网与加载失败不发/连点不重复/复活成功/取消/异常 |
| P0 | 微信真实存档验收 | 未验证（Node + 预览已验证） | 真机首次启动、通关退出重进、金币/星级/解锁/引导状态、重复通关不重复领奖 |
| P1 | 微信平台发布配置 | 待项目方确认 | 隐私保护指引、用户协议、素材授权、广告组件与 AppID/发布版本配置 |

本地已完成的辅助工作：
- Cocos 3.8.8 源码 `BuildExitCode` 枚举：`PARAM_ERROR=32, BUILD_FAILED=34, BUILD_SUCCESS=36, BUILD_BUSY=37, UNKNOWN_ERROR=50`，退出码 36 为构建成功。
- 微信开发者工具 `--enable-service-port` 启动参数已使 CLI 服务端口开启（实测 CLI 可连接），阻塞点转为「工具未登录 / AppID 无权限」（`不存在此 AppID (code 10)`），非构建问题。
- 广告默认适配器改动经 ChatGPT 评审确认方向正确、不建议回退；补充契约断言：失败状态不得被误判成功；奖励仅在真实完整播放成功后发放且幂等；正式构建默认代码路径不得使用 Stub（源码 + 构建产物扫描）。

已知 P2：刘海屏安全区未做内缩补偿；第六关通关率 66.7%（较目标上限 +1.7%，G4 已记录不强制修改）。
