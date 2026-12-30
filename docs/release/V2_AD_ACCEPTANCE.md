# 《弹射防线》2.0 广告验收记录（V2_AD_ACCEPTANCE）

日期：2026-12-30
阶段：G5 T4
实现文件：`assets/scripts/v2/ads/V2AdService.ts`、`assets/scripts/v2/app/V2AppContext.ts`、`assets/scripts/v2/views/V2BattleView.ts`、`assets/scripts/v2/battle/V2BattleController.ts`、`assets/scripts/platform/WeChatAdapter.ts`

## 1. 环境与重要说明

| 项 | 说明 |
|---|---|
| 自动化/模拟环境 | Node v24.16.0 + 模拟 `globalThis.wx`（`tests/v2/V2G5AdProduction.test.ts`、`tests/v2/V2G4AdsAndTutorial.test.ts`、`tests/platform.test.ts`） |
| 真实预览环境 | Cocos Creator 3.8.8 预览（非微信环境：`typeof wx === 'undefined'`） |
| 真机环境 | **未验证**（本机无真机、无正式广告位 ID） |
| 正式广告位 ID | 未配置（`AD_UNIT_IDS` 全空；由 `globalThis.__TANCE_CONFIG__.adUnitIds` 或 `configureAdUnitIds` 运行时注入） |

> G5 发布安全修复：v2 运行时默认广告适配器由「Stub 永远成功」改为 `createProductionAdAdapter()` —— 微信环境委托 `WeChatAdapter.showRewardedVideo`（真实激励视频），非微信环境返回 `unavailable`；未配置广告位返回 `not_configured` → 统一归一化为 `not_available`。**任何路径都不再默认返回成功，不存在 Mock 冒充真机验证。**
>
> ChatGPT G5 评审确认该改动方向正确、不建议回退，并要求补充 3 条契约断言（已实现于 `V2G5AdProduction.test.ts`）：
> 1. `not_configured` / `not_available` / `failed` 等失败状态绝不被上层误判为成功（`ok` 恒 false、`status !== 'success'`）；
> 2. 广告奖励仅在真实广告完整播放成功后发放且幂等（并发两次仅一次成功、失败不发、再次领取被拒）；
> 3. 正式构建的默认代码路径不得回退到 Stub（源码断言 `V2AppContext` 默认 `createProductionAdAdapter()`、`V2AdService` 默认 `createUnavailableAdAdapter()`，构建产物扫描无测试广告 ID）。
> 自动化测试：`V2G5AdProduction.test.ts` 共 10 项全部通过；全量 `npm test` 696 项通过。

## 2. 场景验收表

| 场景 | 测试环境 | 步骤 | 预期 | 实际 | 结果 |
|---|---|---|---|---|---|
| 正常播放完成 | Node + 模拟 wx（`createRewardedVideoAd` → `onClose({isEnded:true})`） | 胜利结算后 `claimVictoryGoldDouble()` | 发放基础奖励 50% | `status=success`，190→285（+95），存档金币 +95 | 通过（模拟） |
| 正常播放完成（真机） | 真机 + 正式广告位 | 观看完整激励视频 | 发放奖励 | 无真机/正式广告位 | 未验证 |
| 用户主动关闭 | Node + 模拟 wx（`isEnded:false`） | 广告中途关闭 | 不发奖励，结算不变 | `ok=false status=cancelled`；rewardCoins 保持 190；金币不变 | 通过（模拟） |
| 广告加载失败 | Node + 模拟 wx（`load()` reject） | 点击广告 | 不发奖励，正常提示 | `ok=false status=failed reason=load_failed`；金币/结算不变 | 通过（模拟） |
| 网络中断 | Node + 模拟 wx（`onError({errCode:1004})`） | 广告展示中触发 onError | 不发奖励，安全结束 | `ok=false status=failed reason=error`；金币不变 | 通过（模拟） |
| 广告不可用（未配置广告位） | Node + 模拟 wx，无 `__TANCE_CONFIG__` | `show('revive')` | 正常提示、不崩溃 | `status=not_available reason=not_configured`；战斗仍可正常结算 | 通过（模拟） |
| 非微信环境 | Cocos 预览（无 wx） | `runtime.ads.showRewardedVideo('revive'/'gold_double')` | 不发放奖励 | `ok=false reason=unavailable`；`V2AdService.show` 归一化为 `not_available` | 通过（真实预览） |
| 连续点击 | Node（并发两次 `V2AdService.show`） | 同时发起两次 | 仅一次成功，第二次 busy | 1 成功 + 1 `busy`；`fake.state.shows=1` | 通过（模拟） |
| 重复回调 | Node（`onClose` 与 `onError` 顺序触发、控制器并发两次领取） | 触发重复回调 | 只发一次奖励 | `WeChatAdapter` 仅 resolve 一次；控制器第二次 `not_available`；金币不重复 | 通过（模拟） |
| 播放超时 | Node（`timeoutMs:20` + 不回调的模拟广告） | 等待超时 | 安全结束并释放 busy 锁 | `{ok:false,reason:'timeout'}`；随后再次播放成功 | 通过（模拟） |
| 复活成功 | Node + 模拟 wx（`isEnded:true`） | 失败等待复活 → `requestRevive()` | 恢复 2 生命，继续当前波次 | `ok=true`，状态 RUNNING，lives=2；再次请求复活被拒 | 通过（模拟） |
| 复活失败（关闭/取消） | Node + 模拟 wx（`isEnded:false`） | `requestRevive()` | 不复活，保持失败等待 | `status=cancelled`，状态 DEFEAT，lives=0 | 通过（模拟） |
| 已复活再次失败 | Node + 真实控制器（连续漏怪关卡） | 复活后再次失败 | 直接结算，不再提供复活 | `SETTLEMENT`，`victory=false`，`rewardCoins=0`，`totalLosses+1`，`reviveBtn=false` | 通过（模拟 + G4 预览） |
| 放弃复活 | Node | 点击放弃复活 | 立即失败结算 | `SETTLEMENT`，无奖励，失败统计 +1 | 通过（自动化） |
| 胜利广告奖励（真实预览） | Cocos 预览 | 点击「看广告 额外金币 +50%」 | 默认适配器 not_available，不发奖励 | 金币 190→190，按钮无发放 | 通过（真实预览） |

## 3. 代码路径证据

- 生产默认适配器：`V2AppContext.createProductionAdAdapter()` → `isWeChat()` → `wechatAdapter.showRewardedVideo(placement)`。
- 默认不可用兜底：`V2AdService` 构造函数未注入 adapter 时使用 `createUnavailableAdAdapter()`（返回 `not_available`）。
- 战斗视图接线：`V2BattleView.createController()` 传入 `adService: new V2AdService(this.runtime.ads)`。
- 构建产物扫描：`build/wechatgame` 中 `adunit-` 命中 0；`createProductionAdAdapter` 存在于 `assets/main/index.js`。

## 4. 未验证项（真机必做）

| 项 | 说明 |
|---|---|
| 真机正式激励视频播放完成/关闭/加载失败/网络中断 | 需在微信后台申请正式广告位 ID，通过 `globalThis.__TANCE_CONFIG__ = { adUnitIds: { revive: 'adunit-正式', gold_double: 'adunit-正式' } }` 注入，并在真机复测 |
| 真机连续点击与重复回调 | 需真机人工快速连点 + 微信开发者工具 vConsole 观察 |
| 真机复活后继续当前波次 | 已在模拟中验证；真机需在失败结算时点「看广告 复活并继续」确认 |

结论：**模拟与真实预览路径全部通过；真机广告项未验证（不得计为通过）。**
