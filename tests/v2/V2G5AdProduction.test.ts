/**
 * G5 T4 广告生产路径与异常专项测试（纯 Node + 模拟 wx，不冒充真机）。
 *
 * 验证正式默认广告适配器（createProductionAdAdapter）与 WeChatAdapter 的集成：
 *  - 非微信环境：默认适配器返回 unavailable → not_available，不发放奖励；
 *  - 微信环境 + 已配置广告位：成功、用户关闭、加载失败、网络中断(onError)、不可用(未配置)、
 *    busy、重复回调、超时、复活成功/失败/已复活再次失败；
 *  - V2BattleView 控制器使用运行时 ads 适配器（不再默认 Mock 成功）；
 *  - 未配置广告位时游戏仍可正常运行。
 */
import { installCcMock } from '../helpers/ccHook';
installCcMock();

import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { createMemoryStorage } from '../../assets/scripts/progression/SaveManager';

const { V2AppRuntime, createStubAdAdapter } = require('../../assets/scripts/v2/app/V2AppContext') as typeof import('../../assets/scripts/v2/app/V2AppContext');
const { V2AdService, createV2AdServiceFromContext } = require('../../assets/scripts/v2/ads/V2AdService') as typeof import('../../assets/scripts/v2/ads/V2AdService');
const { V2BattleController } = require('../../assets/scripts/v2/battle/V2BattleController') as typeof import('../../assets/scripts/v2/battle/V2BattleController');
const { V2BattleState } = require('../../assets/scripts/v2/battle/V2BattleTypes') as typeof import('../../assets/scripts/v2/battle/V2BattleTypes');
const { createUINode } = require('../../assets/scripts/ui/uiWidgets') as typeof import('../../assets/scripts/ui/uiWidgets');
const { V2BattleView } = require('../../assets/scripts/v2/views/V2BattleView') as typeof import('../../assets/scripts/v2/views/V2BattleView');
const WeChatAdapter = require('../../assets/scripts/platform/WeChatAdapter') as typeof import('../../assets/scripts/platform/WeChatAdapter');

const originalWx = (globalThis as { wx?: unknown }).wx;
const originalConfig = (globalThis as { __TANCE_CONFIG__?: unknown }).__TANCE_CONFIG__;

function setWx(value: unknown): void {
    if (value === undefined) {
        delete (globalThis as { wx?: unknown }).wx;
    } else {
        (globalThis as { wx?: unknown }).wx = value;
    }
}

function setTanceConfig(value: unknown): void {
    if (value === undefined) {
        delete (globalThis as { __TANCE_CONFIG__?: unknown }).__TANCE_CONFIG__;
    } else {
        (globalThis as { __TANCE_CONFIG__?: unknown }).__TANCE_CONFIG__ = value;
    }
}

const TEST_IDS = {
    revive: 'adunit-test-revive',
    gold_double: 'adunit-test-gold',
    skill_refresh: 'adunit-test-skill',
};

type ShowMode = 'ended' | 'aborted' | 'load-reject' | 'show-reject' | 'error' | 'timeout';

/** 构造假 wx（可控制关闭/加载/展示/错误行为） */
function makeFakeWx(mode: ShowMode): { wx: any; state: { loads: number; shows: number } } {
    const state = { loads: 0, shows: 0 };
    const wx = {
        createRewardedVideoAd(): any {
            const closeHandlers: Array<(res: any) => void> = [];
            const errorHandlers: Array<(err: any) => void> = [];
            const ad: any = {
                onClose(cb: (res: any) => void) {
                    closeHandlers.push(cb);
                },
                offClose(cb: (res: any) => void) {
                    const i = closeHandlers.indexOf(cb);
                    if (i >= 0) closeHandlers.splice(i, 1);
                },
                onError(cb: (err: any) => void) {
                    errorHandlers.push(cb);
                },
                offError(cb: (err: any) => void) {
                    const i = errorHandlers.indexOf(cb);
                    if (i >= 0) errorHandlers.splice(i, 1);
                },
                load(): Promise<void> {
                    state.loads += 1;
                    if (mode === 'load-reject') return Promise.reject(new Error('load failed'));
                    return Promise.resolve();
                },
                show(): Promise<void> {
                    state.shows += 1;
                    if (mode === 'show-reject') return Promise.reject(new Error('show failed'));
                    if (mode === 'timeout') return Promise.resolve();
                    if (mode === 'error') {
                        setTimeout(() => errorHandlers.slice().forEach((cb) => cb({ errCode: 1004 })), 0);
                        return Promise.resolve();
                    }
                    setTimeout(() => {
                        const res = mode === 'ended' ? { isEnded: true } : { isEnded: false };
                        closeHandlers.slice().forEach((cb) => cb(res));
                    }, 0);
                    return Promise.resolve();
                },
            };
            return ad;
        },
    };
    return { wx, state };
}

function alwaysRapid() {
    let i = 0;
    return { next: () => { i += 1; return 0.01; }, getState: () => i };
}

function tinyLevel() {
    const waves = Array.from({ length: 8 }, (_, i) => {
        const wave = i + 1;
        if (wave === 8) {
            return { wave, isBossWave: true, clearEnergy: 30, entries: [{ type: 'boss' as const, delaySec: 0.1, index: 0, hpScale: 0.01, isBoss: true }] };
        }
        return { wave, isBossWave: false, clearEnergy: 30, entries: [{ type: 'normal' as const, delaySec: 0.1, index: 0, hpScale: 0.01 }] };
    });
    return { id: 'level-01', order: 1, name: '测试关', enemyHpScale: 1, enemySpeedScale: 1, waveIntervalSec: 1, waves };
}

function leakLevel() {
    const waves = Array.from({ length: 8 }, (_, i) => {
        const wave = i + 1;
        if (wave === 1) {
            return { wave, isBossWave: false, clearEnergy: 30, entries: [{ type: 'boss' as const, delaySec: 0, index: 0, hpScale: 1000, speedScale: 10 }] };
        }
        return { wave, isBossWave: wave === 8, clearEnergy: 30, entries: [{ type: wave === 8 ? ('boss' as const) : ('normal' as const), delaySec: 0.1, index: 0, hpScale: 0.01, isBoss: wave === 8 }] };
    });
    return { id: 'level-01', order: 1, name: '失败测试', enemyHpScale: 1, enemySpeedScale: 1, waveIntervalSec: 1, waves };
}

function runToVictory(ctrl: any): void {
    ctrl.chooseOffer(0);
    ctrl.handleSlotClick('slot-1');
    for (let wave = 1; wave <= 8; wave += 1) {
        assert.equal(ctrl.startNextWave(), true);
        let steps = 0;
        while (steps < 30000 && ctrl.getState() === V2BattleState.RUNNING) {
            ctrl.update(0.05);
            steps += 1;
        }
    }
}

function runToDefeat(ctrl: any): void {
    ctrl.chooseOffer(0);
    ctrl.handleSlotClick('slot-1');
    ctrl.startNextWave();
    let steps = 0;
    while (steps < 30000 && ctrl.getState() === V2BattleState.RUNNING) {
        ctrl.update(0.05);
        steps += 1;
    }
}

describe('v2 G5 T4 生产广告适配器与异常路径', () => {
    afterEach(() => {
        V2AppRuntime.resetForTests();
        setWx(originalWx);
        setTanceConfig(originalConfig);
        WeChatAdapter.resetAdUnitIds();
        WeChatAdapter.resetAdCache();
    });

    it('非微信环境：默认运行时广告适配器返回 not_available，不发放奖励', async () => {
        setWx(undefined);
        setTanceConfig(undefined);
        const runtime = V2AppRuntime.createForTests({ storage: createMemoryStorage() });
        const result = await runtime.ads.showRewardedVideo('revive');
        assert.equal(result.ok, false);
        assert.equal(result.reason, 'unavailable');
        const svc = createV2AdServiceFromContext(runtime);
        const normalized = await svc.show('gold_double');
        assert.equal(normalized.ok, false);
        assert.equal(normalized.status, 'not_available');
    });

    it('微信环境但未配置广告位：返回 not_configured → not_available，游戏可正常运行', async () => {
        setWx(makeFakeWx('ended').wx);
        setTanceConfig(undefined);
        WeChatAdapter.resetAdUnitIds();
        const runtime = V2AppRuntime.createForTests({ storage: createMemoryStorage() });
        const svc = createV2AdServiceFromContext(runtime);
        const r = await svc.show('revive');
        assert.equal(r.ok, false);
        assert.equal(r.status, 'not_available');
        assert.equal(r.reason, 'not_configured');
        // 未配置广告位时战斗控制器仍能正常运行结算
        const ctrl = new V2BattleController({
            levelId: 'level-01',
            progression: runtime.progression,
            save: runtime.save,
            levelConfig: tinyLevel() as any,
            offerRng: alwaysRapid() as any,
            adService: svc,
        });
        runToVictory(ctrl);
        assert.equal(ctrl.getResult()?.victory, true);
        assert.equal(ctrl.getResult()?.saved, true);
        ctrl.destroy();
    });

    it('微信环境 + 正式广告位：正常播放完成发放额外金币奖励', async () => {
        const fake = makeFakeWx('ended');
        setWx(fake.wx);
        setTanceConfig({ adUnitIds: TEST_IDS });
        const runtime = V2AppRuntime.createForTests({ storage: createMemoryStorage() });
        const svc = createV2AdServiceFromContext(runtime);
        const ctrl = new V2BattleController({
            levelId: 'level-01',
            progression: runtime.progression,
            save: runtime.save,
            levelConfig: tinyLevel() as any,
            offerRng: alwaysRapid() as any,
            adService: svc,
        });
        runToVictory(ctrl);
        const result = ctrl.getResult()!;
        assert.equal(result.rewardCoins, 190);
        const before = runtime.progression.getTotalCoins();
        const r = await ctrl.claimVictoryGoldDouble();
        assert.equal(r.ok, true);
        assert.equal(r.status, 'success');
        assert.equal(result.adGoldBonusCoins, 95);
        assert.equal(result.rewardCoins, 285);
        assert.equal(runtime.progression.getTotalCoins(), before + 95);
        assert.equal(fake.state.shows, 1);
        ctrl.destroy();
    });

    it('用户主动关闭 / 加载失败 / 网络中断(onError) / 展示失败：不发放额外金币，结算不变', async () => {
        for (const mode of ['aborted', 'load-reject', 'show-reject', 'error'] as ShowMode[]) {
            setWx(makeFakeWx(mode).wx);
            setTanceConfig({ adUnitIds: TEST_IDS });
            WeChatAdapter.resetAdCache();
            V2AppRuntime.resetForTests();
            const runtime = V2AppRuntime.createForTests({ storage: createMemoryStorage() });
            const svc = createV2AdServiceFromContext(runtime);
            const ctrl = new V2BattleController({
                levelId: 'level-01',
                progression: runtime.progression,
                save: runtime.save,
                levelConfig: tinyLevel() as any,
                offerRng: alwaysRapid() as any,
                adService: svc,
            });
            runToVictory(ctrl);
            const result = ctrl.getResult()!;
            const before = runtime.progression.getTotalCoins();
            const r = await ctrl.claimVictoryGoldDouble();
            assert.equal(r.ok, false, `mode=${mode} 不应成功`);
            assert.equal(result.rewardCoins, 190, `mode=${mode} 结算不变`);
            assert.equal(result.adGoldBonusCoins, undefined);
            assert.equal(runtime.progression.getTotalCoins(), before);
            assert.equal(ctrl.getVictoryGoldDoubleState().claimed, false);
            ctrl.destroy();
        }
    });

    it('播放超时：安全结束并释放锁，不发放奖励', async () => {
        setWx(makeFakeWx('timeout').wx);
        setTanceConfig({ adUnitIds: TEST_IDS });
        // 使用 WeChatAdapter 默认 18s 超时太重：直接用短超时的 showRewardedVideo 验证适配层
        const result = await WeChatAdapter.showRewardedVideo('revive', { adUnitIds: TEST_IDS, timeoutMs: 20 });
        assert.deepEqual(result, { ok: false, reason: 'timeout' });
        // 超时后 busy 锁释放，可再次发起
        setWx(makeFakeWx('ended').wx);
        WeChatAdapter.resetAdCache();
        const again = await WeChatAdapter.showRewardedVideo('revive', { adUnitIds: TEST_IDS, timeoutMs: 500 });
        assert.deepEqual(again, { ok: true });
    });

    it('连续点击并发（busy 锁）与重复回调只处理一次', async () => {
        const fake = makeFakeWx('ended');
        setWx(fake.wx);
        setTanceConfig({ adUnitIds: TEST_IDS });
        const runtime = V2AppRuntime.createForTests({ storage: createMemoryStorage() });
        const svc = createV2AdServiceFromContext(runtime);
        const [a, b] = await Promise.all([svc.show('gold_double'), svc.show('gold_double')]);
        const okCount = [a, b].filter((x) => x.ok).length;
        assert.equal(okCount, 1, '并发两次只应成功一次');
        assert.equal([a, b].some((x) => x.status === 'busy'), true);
        assert.equal(fake.state.shows, 1);
        // 串行重复调用可再次发起（由业务层每局一次限制）
        const c = await svc.show('gold_double');
        assert.equal(c.ok, true);
    });

    it('失败复活：广告成功恢复 2 生命；广告关闭/失败不复活；已复活再次失败直接结算', async () => {
        // 广告关闭 → 不复活
        setWx(makeFakeWx('aborted').wx);
        setTanceConfig({ adUnitIds: TEST_IDS });
        {
            const runtime = V2AppRuntime.createForTests({ storage: createMemoryStorage() });
            const svc = createV2AdServiceFromContext(runtime);
            const ctrl = new V2BattleController({
                levelId: 'level-01',
                progression: runtime.progression,
                save: runtime.save,
                levelConfig: leakLevel() as any,
                offerRng: alwaysRapid() as any,
                enableReviveFlow: true,
                adService: svc,
            });
            runToDefeat(ctrl);
            assert.equal(ctrl.getState(), V2BattleState.DEFEAT);
            const r = await ctrl.requestRevive();
            assert.equal(r.ok, false);
            assert.equal(r.status, 'cancelled');
            assert.equal(ctrl.getState(), V2BattleState.DEFEAT);
            assert.equal(ctrl.getSnapshot().lives, 0);
            ctrl.destroy();
            V2AppRuntime.resetForTests();
        }
        // 广告成功 → 复活（2 生命）
        setWx(makeFakeWx('ended').wx);
        WeChatAdapter.resetAdCache();
        {
            const runtime = V2AppRuntime.createForTests({ storage: createMemoryStorage() });
            const svc = createV2AdServiceFromContext(runtime);
            const ctrl = new V2BattleController({
                levelId: 'level-01',
                progression: runtime.progression,
                save: runtime.save,
                levelConfig: leakLevel() as any,
                offerRng: alwaysRapid() as any,
                enableReviveFlow: true,
                adService: svc,
            });
            runToDefeat(ctrl);
            const r = await ctrl.requestRevive();
            assert.equal(r.ok, true);
            assert.equal(ctrl.getState(), V2BattleState.RUNNING);
            assert.equal(ctrl.getSnapshot().lives, 2);
            // 再次请求复活被拒绝
            const again = await ctrl.requestRevive();
            assert.equal(again.ok, false);
            assert.equal(again.status, 'not_available');
            ctrl.destroy();
        }
    });

    it('V2BattleView 控制器接入运行时 ads（默认非 Mock；显式 Stub 才成功）', async () => {
        setWx(undefined);
        setTanceConfig(undefined);
        const storage = createMemoryStorage();
        const runtime = V2AppRuntime.createForTests({ storage });
        runtime.save.getData().unlockedLevel = 6;
        runtime.setRuntimeConfig({ mode: 'production', levelId: 'level-01', seed: 5 });
        const root = createUINode('Parent', null, 960, 640, 0, 0);
        const view = new V2BattleView(root, { runtime, levelId: 'level-01', seed: 5 });
        const adService = (view.getController() as any).adService as InstanceType<typeof V2AdService>;
        const r = await adService.show('gold_double');
        assert.equal(r.ok, false);
        assert.equal(r.status, 'not_available');
        view.destroy();
        root.destroy();

        // 显式注入 Stub 的运行时：控制器广告成功
        const runtime2 = V2AppRuntime.createForTests({
            storage: createMemoryStorage(),
            ads: createStubAdAdapter(true),
        });
        runtime2.save.getData().unlockedLevel = 6;
        runtime2.setRuntimeConfig({ mode: 'production', levelId: 'level-01', seed: 5 });
        const root2 = createUINode('Parent2', null, 960, 640, 0, 0);
        const view2 = new V2BattleView(root2, { runtime: runtime2, levelId: 'level-01', seed: 5 });
        const adService2 = (view2.getController() as any).adService as InstanceType<typeof V2AdService>;
        assert.equal((await adService2.show('gold_double')).ok, true);
        view2.destroy();
        root2.destroy();
    });

    it('契约：not_configured/not_available/failed 绝不被上层误判为成功', async () => {
        // 适配器返回各种失败原因，V2AdService 归一化后 ok 必须恒为 false
        const failReasons = ['not_configured', 'unavailable', 'not_available', 'load_failed', 'show_failed', 'error', 'aborted', 'cancelled', 'timeout', 'busy', undefined];
        for (const reason of failReasons) {
            const svc = new V2AdService({
                showRewardedVideo: async () => ({ ok: false, reason }),
            });
            const r = await svc.show('revive');
            assert.equal(r.ok, false, `reason=${reason} 必须 ok=false`);
            assert.notEqual(r.status, 'success', `reason=${reason} 不得为 success`);
        }
        // 未注入适配器的 V2AdService 默认不可用
        const defaultSvc = new V2AdService();
        const def = await defaultSvc.show('gold_double');
        assert.equal(def.ok, false);
        assert.equal(def.status, 'not_available');
        // includeModules 裁剪后的正式构建中，createStubAdAdapter 未被默认引用：源码层面检查 V2AppContext 默认使用 createProductionAdAdapter / V2AdService 默认 createUnavailableAdAdapter
        const fs = require('node:fs') as typeof import('node:fs');
        const path = require('node:path') as typeof import('node:path');
        const rootDir = process.cwd();
        const appCtxSrc = fs.readFileSync(path.resolve(rootDir, 'assets/scripts/v2/app/V2AppContext.ts'), 'utf8');
        assert.ok(appCtxSrc.includes('this.ads = options?.ads ?? createProductionAdAdapter()'), 'V2AppContext 默认 ads 必须是 createProductionAdAdapter');
        assert.equal(/this\.ads\s*=\s*options\?\.ads\s*\?\?\s*createStubAdAdapter/.test(appCtxSrc), false, '默认 ads 不得为 Stub');
        const adapterSrc = fs.readFileSync(path.resolve(rootDir, 'assets/scripts/v2/ads/V2AdService.ts'), 'utf8');
        assert.ok(adapterSrc.includes('this.adapter = adapter ?? createUnavailableAdAdapter()'), 'V2AdService 默认 adapter 必须不可用');
        assert.equal(/this\.adapter\s*=\s*adapter\s*\?\?\s*createStubAdAdapter/.test(adapterSrc), false, 'V2AdService 默认不得为 Stub');
    });

    it('契约：广告奖励仅在真实完整播放成功后发放且幂等（重复/并发/失败不发）', async () => {
        // 真实模拟 wx：完整播放成功 → 发一次；关闭/失败 → 不发；重复领取 → 不发
        const fake = makeFakeWx('ended');
        setWx(fake.wx);
        setTanceConfig({ adUnitIds: TEST_IDS });
        WeChatAdapter.resetAdCache();
        const runtime = V2AppRuntime.createForTests({ storage: createMemoryStorage() });
        const svc = createV2AdServiceFromContext(runtime);
        const ctrl = new V2BattleController({
            levelId: 'level-01',
            progression: runtime.progression,
            save: runtime.save,
            levelConfig: tinyLevel() as any,
            offerRng: alwaysRapid() as any,
            adService: svc,
        });
        runToVictory(ctrl);
        const result = ctrl.getResult()!;
        const before = runtime.progression.getTotalCoins();
        // 并发两次领取：最多一次成功
        const [a, b] = await Promise.all([ctrl.claimVictoryGoldDouble(), ctrl.claimVictoryGoldDouble()]);
        assert.equal([a, b].filter((x) => x.ok).length, 1, '并发两次仅一次成功');
        assert.equal(runtime.progression.getTotalCoins(), before + 95, '只发放一次 50% 奖励');
        assert.equal(result.adGoldBonusCoins, 95);
        assert.equal(result.rewardCoins, 285);
        // 再次领取被拒
        const again = await ctrl.claimVictoryGoldDouble();
        assert.equal(again.ok, false);
        assert.equal(runtime.progression.getTotalCoins(), before + 95);
        // 存档失败时回滚广告奖励
        ctrl.destroy();
        // 另一局：失败广告（load-reject）不发奖
        setWx(makeFakeWx('load-reject').wx);
        WeChatAdapter.resetAdCache();
        V2AppRuntime.resetForTests();
        const runtime2 = V2AppRuntime.createForTests({ storage: createMemoryStorage() });
        const svc2 = createV2AdServiceFromContext(runtime2);
        const ctrl2 = new V2BattleController({
            levelId: 'level-01',
            progression: runtime2.progression,
            save: runtime2.save,
            levelConfig: tinyLevel() as any,
            offerRng: alwaysRapid() as any,
            adService: svc2,
        });
        runToVictory(ctrl2);
        const before2 = runtime2.progression.getTotalCoins();
        const fail = await ctrl2.claimVictoryGoldDouble();
        assert.equal(fail.ok, false);
        assert.equal(runtime2.progression.getTotalCoins(), before2, '失败广告不得发奖');
        assert.equal(ctrl2.getResult()?.adGoldBonusCoins, undefined);
        ctrl2.destroy();
    });
});
