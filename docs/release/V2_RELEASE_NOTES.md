# 《弹射防线》2.0 正式版本变更说明（V2_RELEASE_NOTES）

发布日期：2026-12-30
版本标识：v2-g5-verified（G5 Release QA 完成后）
适用平台：微信小游戏（横屏 960×640），Cocos Creator 3.8.8

## 1. 本阶段（G5 发布前质量验收）变更

### 发布安全修复
- **v2 广告默认适配器改为生产安全实现**（`assets/scripts/v2/app/V2AppContext.ts`）：
  - 新增 `createProductionAdAdapter()`：微信环境委托 `WeChatAdapter.showRewardedVideo`（真实激励视频），非微信环境返回 `unavailable`，未配置广告位返回 `not_configured`；任何异常降级为失败，不抛出。
  - 新增 `createUnavailableAdAdapter()`：返回 `not_available`。
  - `V2AdService` 构造默认不再使用「永远成功」的 `createStubAdAdapter(true)`，改为 `createUnavailableAdAdapter()`。
  - `V2BattleView` 控制器接线 `adService: new V2AdService(this.runtime.ads)`，不再绕开运行时上下文。
  - `createStubAdAdapter` 保留仅用于单元测试/开发诊断显式注入。

### 微信小游戏构建
- 新增 `build-templates/wechatgame/game.json`（横屏模板）。
- `settings/v2/packages/builder.json`：配置 `bundleConfig.custom` 的 `miniGame.fallbackOptions.compressionType = "subpackage"`，使 `resources` 作为小游戏子包输出。
- `settings/v2/packages/engine.json`：裁剪未使用的引擎模块（3D/物理/骨骼动画/Spine/视频/WebView 等），保留 2D/UI/Graphics/Animation/Audio/Tween/Particle 等。
- 构建结果：`game.json` `deviceOrientation=landscape`；5 场景（Main/V2Battle/V2LevelSelect/V2Main/V2Playtest）；`subpackages: [{name:"resources",root:"subpackages/resources/"}]`；主包 1.58MB（≤4MB）、分包 14.55MB、总包 16.13MB；`plugins.cocos` 引擎插件化。

### 测试与文档
- 新增 `tests/v2/V2G5SaveAndLifecycle.test.ts`（T3 存档专项 6 项 + T5 生命周期 3 项）。
- 新增 `tests/v2/V2G5AdProduction.test.ts`（T4 生产广告适配器与异常路径 8 项，模拟 wx）。
- 新增 `docs/release/` 8 份发布文档：`V2_SMOKE_TEST.md`、`V2_DEVICE_COMPATIBILITY.md`、`V2_AD_ACCEPTANCE.md`、`V2_SAVE_ACCEPTANCE.md`、`V2_PERFORMANCE_REPORT.md`、`V2_REGRESSION_REPORT.md`、`V2_RELEASE_CHECKLIST.md`、`V2_RELEASE_NOTES.md`。

## 2. 功能回顾（2.0 正式版）

- 六个正式关卡（每关 8 波，末波 Boss）、三槽位部署、三选一招募、同类型同级合成（Lv1–Lv3）、Rapid/Heavy 两种炮塔。
- 胜负结算与三星评价：首通奖励、重复通关奖励、首次三星奖励、Boss 首杀奖励，均幂等且存档失败回滚。
- 永久成长（初始能量 / 炮塔攻击 / 基地生命，各 5 级，合计 5580 金币）。
- 第一关新手引导（招募→部署→开始波次→继续招募→合成；可跳过，持久化）。
- 激励广告点位：
  - 胜利额外金币：本次基础金币奖励的 50%（每场胜利一次）。
  - 失败复活：恢复 2 生命并从当前波次继续（每局一次，复活后再次失败直接结算）。
  - 统一状态处理：success / cancelled / failed / not_available / busy / timeout；busy 锁、重复回调保护、18s 超时保护。
- 存档：独立 `tance_save_v2`（与 v1 `tance_save_v1` 完全隔离），损坏/缺字段/越界安全处理。
- v1 原有功能保留：Main 场景「开始游戏」「关卡选择」「炮塔升级」及 v1 存档不受影响；新增「全新版本 2.0」入口进入 V2Main。

## 3. 已知限制 / 未验证项

| 项 | 状态 |
|---|---|
| 微信开发者工具导入与预览 | 未验证（本机 CLI 服务端口未开启） |
| 真机 Android / iPhone 横屏、安全区、触摸、性能 | 未验证 |
| 真机正式激励视频播放及异常路径 | 未验证（需配置正式广告位 ID） |
| 刘海屏/圆角屏安全区内缩补偿 | 未实现（P2，需真机确认） |
| 游戏音频素材 | 暂无音频文件，AudioManager 安全降级 no-op（G3/G4 已记录） |
| 第六关通关率 | 66.7%（目标上限 +1.7%，G4 已记录不强制修改） |
| 隐私政策/用户协议 | 需在微信公众平台后台配置 |
| 正式广告位 ID | 需上线前注入 `globalThis.__TANCE_CONFIG__.adunitIds` 或调用 `configureAdUnitIds` |

## 4. Git 记录

- 基线：`v2-g4-verified`（ae68065）
- G5 分支：`feature/v2-g5-release-qa`
- 提交（按顺序）：
  - `6e563df` fix(v2): G5 production-safe default ad adapter and wire runtime ads into battle view
  - `21e55fe` build(v2): G5 wechatgame landscape build config, resources subpackage and engine module trim
  - `0e1dba5` test(v2): G5 T3 save lifecycle and T4 production ad exception tests
  - `8c108a2` docs(v2): G5 release QA reports, evidence and release checklist
  - `test(v2): G5 ad contract assertions per ChatGPT review`（补充 3 条广告契约断言：失败状态不得误判成功、奖励仅完整播放成功后发放且幂等、正式默认路径不得使用 Stub）
- **G5 评审结论（ChatGPT，2026-12-30）：CONDITIONAL PASS**。当前不批准正式上线；暂不创建 `v2-g5-verified` tag、不合并 `master`，待 P0 发布环境验收（微信开发者工具导入运行、Android/iPhone 真机、正式广告位真机播放、微信真实存档）完成后打 tag 并合并。
- 构建退出码 36 已确认为 Cocos 3.8.8 `BuildExitCode.BUILD_SUCCESS`（非失败）。
- 微信开发者工具 CLI：需以 `--enable-service-port` 启动工具；当前工具未登录，`open` 返回 `不存在此 AppID (code 10)`，需登录有该项目 AppID 权限的账号后导入 `build/wechatgame`。

## 5. 上线前人工清单

1. 以 `微信开发者工具.exe --enable-service-port` 启动工具并**登录有 AppID 权限的微信账号**，导入 `build/wechatgame`，验证启动、场景切换、六关进入与战斗。
2. 在微信公众平台申请正式激励视频广告位 ID，注入 `globalThis.__TANCE_CONFIG__.adunitIds`（`revive`、`gold_double` 两个点位），在真机验证完整播放发奖/关闭不发/断网与加载失败不发/连点不重复/复活成功/取消/异常。
3. 使用至少一台 Android 与一台 iPhone 真机按 `docs/release/V2_SMOKE_TEST.md` 第 3 节执行完整冒烟（含横屏、安全区、真实存档退出重进），并回填 `V2_DEVICE_COMPATIBILITY.md`、`V2_AD_ACCEPTANCE.md`、`V2_SAVE_ACCEPTANCE.md` 中的「未验证」项；特别检查刘海屏 safeArea 内缩。
4. 在微信公众平台配置隐私政策与用户协议；确认素材授权。
5. 全部 P0 完成后打 `v2-g5-verified` tag、合并 `master` 并打正式版本 tag（如 `v2.0.0`），上传审核用代码包（`build/wechatgame`）提交微信审核。
