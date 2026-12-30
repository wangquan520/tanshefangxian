# G4 广告接口接入（G4-AD-INTEGRATION）

日期：2026-12-30
实现文件：`assets/scripts/v2/ads/V2AdService.ts`、`assets/scripts/v2/battle/V2BattleController.ts`（`requestRevive` / `abandonAfterDefeat` / `claimVictoryGoldDouble` / `getReviveState` / `getVictoryGoldDoubleState`）、`assets/scripts/v2/views/V2BattleView.ts`、`assets/scripts/v2/ui/battle/ResultPanel.ts`

## 1. 架构

```
ResultPanel（UI 按钮）
   ↓ 回调
V2BattleView（onWatchGoldAd / onWatchReviveAd / onGiveUpRevive）
   ↓
V2BattleController（业务校验与状态：每局一次、结算后一次、恢复生命、加金币）
   ↓
V2AdService（统一 show(placement) → V2RewardedAdResult；busy 锁；归一化状态）
   ↓
V2AdAdapter（V2AppContext.ads；默认 createStubAdAdapter(true) 开发/测试成功）
   ↓ 微信环境：createWeChatAdAdapter(showRewardedVideo) 包装 WeChatAdapter.showRewardedVideo
```

不在战斗领域层直接调用微信 `wx.createRewardedVideoAd`；广告位 ID 由 `WeChatAdapter` 的运行时配置（`configureAdUnitIds` / `__TANCE_CONFIG__`）提供，不写死在业务代码。

## 2. 统一结果

```ts
type V2RewardedAdStatus = 'success' | 'cancelled' | 'failed' | 'not_available' | 'busy' | 'timeout';
interface V2RewardedAdResult { ok: boolean; status: V2RewardedAdStatus; reason?: string; placement: 'revive' | 'gold_double'; }
```

- 适配器成功 → `success`；`cancelled/aborted` → `cancelled`；`not_available/unavailable/not_configured` → `not_available`；`busy` → `busy`；`timeout` → `timeout`；其余 → `failed`。
- `V2AdService.show` 捕获异常并返回 `{ok:false,status:'failed',reason:'exception'}`；同一时刻只允许一个展示（第二次返回 `busy`，不调用适配器）。

## 3. 点位规则

### 胜利额外金币（gold_double）
- 时机：胜利结算面板显示后，点击「看广告 额外金币 +50%」。
- 奖励：本次基础金币奖励（`result.rewardCoins` 结算总额）的 50%，向下取整；面板显示「看广告可额外获得 N 金币（基础奖励 50%）」。
- 限制：每次胜利最多领取一次（`goldDoubleClaimedThisRun`）；已领取后按钮消失/禁用并提示「已领取广告额外金币 +N」；广告取消/失败/超时/不可用不发奖励，结算不变。
- 实现：`claimVictoryGoldDouble()` 校验 `result !== null && result.victory && result.saved !== false && !claimed`，成功后 `result.adGoldBonusCoins = bonus`、`result.rewardCoins += bonus`，调用 `progression.addCoinsForReward(bonus)` 持久化；存档失败则回滚。

### 失败复活（revive）
- 时机：失败面板显示（`enableReviveFlow=true` 时失败先停留在 `DEFEAT` 等待玩家决策，不立即结算）。
- 面板按钮：「看广告 复活并继续」与「放弃复活 · 结束本局」。
- 规则：每局最多复活一次（`revivedThisRun`）；恢复 2 生命（`V2AdService.computeReviveLives(lives, maxLives)`，不超过最大生命）；从当前波次继续，不重置波次进度/敌人/炮塔；广告未完整播放/取消/失败不复活；复活后再次失败直接进入失败结算，不再提供复活。
- 放弃复活：`abandonAfterDefeat()` 立即 `settleOnce(false)`，只写失败统计，不发奖励。

## 4. Mock/测试

- `createStubAdAdapter(true)`：开发/测试默认全部成功（Cocos 预览验证使用）。
- `createStubAdAdapter(false)`：全部 `not_available`。
- 自动化测试使用自定义 `mockAdapter` 模拟成功/取消/失败/异常/并发 busy；轮播结果由数组控制。
- `createWeChatAdAdapter(showRewardedVideo)` 与 WeChatAdapter 行为一致（`showRewardedVideo` 返回 `{ok,reason}`，包装为 `V2AdAdapter`）。

## 5. 验证结果

| 项 | 结果 |
|---|---|
| 广告成功发放奖励 | 通过（真实预览：胜利基础 160 → 广告后 240，delta 80 = 50%） |
| 广告取消不发奖励 | 通过（自动化测试） |
| 广告播放失败不发奖励 | 通过（自动化测试，含 throw 异常） |
| 重复回调不重复领奖 | 通过（并发两次仅一次成功，第二次 `not_available`/`busy`） |
| 每局最多复活一次 | 通过（自动化测试 + 真实预览：复活后再次失败不再提供复活） |
| 复活恢复 2 生命、不超过上限、从当前波次继续 | 通过（自动化测试：lives 0→2、waveIndex 不变、继续可通关；真实预览：DEFEAT→RUNNING lives 2/5 wave 1） |
| 放弃复活立即失败结算 | 通过（自动化测试） |
| MockAdapter 与 WeChatAdapter 行为一致 | 通过（`createWeChatAdAdapter` 委托并归一化） |
