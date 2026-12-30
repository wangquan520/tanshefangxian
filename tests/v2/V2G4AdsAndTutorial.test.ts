import { installCcMock } from '../helpers/ccHook';
installCcMock();

import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { createMemoryStorage } from '../../assets/scripts/progression/SaveManager';

const cc = require('cc') as any;
const { V2AppRuntime, createStubAdAdapter } = require('../../assets/scripts/v2/app/V2AppContext') as typeof import('../../assets/scripts/v2/app/V2AppContext');
const { V2AdService, normalizeAdResult, createWeChatAdAdapter, createV2AdServiceFromContext } = require('../../assets/scripts/v2/ads/V2AdService') as typeof import('../../assets/scripts/v2/ads/V2AdService');
const { V2AppContext } = require('../../assets/scripts/v2/app/V2AppContext') as typeof import('../../assets/scripts/v2/app/V2AppContext');
const { V2BattleController } = require('../../assets/scripts/v2/battle/V2BattleController') as typeof import('../../assets/scripts/v2/battle/V2BattleController');
const { V2BattleState } = require('../../assets/scripts/v2/battle/V2BattleTypes') as typeof import('../../assets/scripts/v2/battle/V2BattleTypes');
const { createUINode } = require('../../assets/scripts/ui/uiWidgets') as typeof import('../../assets/scripts/ui/uiWidgets');
const { V2BattleTutorial, V2_TUTORIAL_STEPS } = require('../../assets/scripts/v2/ui/battle/V2BattleTutorial') as typeof import('../../assets/scripts/v2/ui/battle/V2BattleTutorial');

function mockAdapter(results: Array<{ ok: boolean; reason?: string } | 'throw' | (() => Promise<{ ok: boolean; reason?: string }>)>) {
    let i = 0;
    const calls: string[] = [];
    return {
        calls,
        adapter: {
            async showRewardedVideo(placement: 'revive' | 'gold_double' | 'skill_refresh') {
                calls.push(placement);
                const r = results[Math.min(i, results.length - 1)];
                i += 1;
                if (r === 'throw') {
                    throw new Error('ad exception');
                }
                if (typeof r === 'function') {
                    return r();
                }
                return r;
            },
        },
    };
}

describe('v2 G4 广告服务与复活/额外金币', () => {
    afterEach(() => {
        V2AppRuntime.resetForTests();
    });

    it('统一结果映射：成功/取消/失败/不可用/忙碌/超时', async () => {
        assert.equal(normalizeAdResult('revive', { ok: true }).status, 'success');
        assert.equal(normalizeAdResult('revive', { ok: false, reason: 'cancelled' }).status, 'cancelled');
        assert.equal(normalizeAdResult('revive', { ok: false, reason: 'aborted' }).status, 'cancelled');
        assert.equal(normalizeAdResult('revive', { ok: false, reason: 'not_available' }).status, 'not_available');
        assert.equal(normalizeAdResult('revive', { ok: false, reason: 'unavailable' }).status, 'not_available');
        assert.equal(normalizeAdResult('revive', { ok: false, reason: 'busy' }).status, 'busy');
        assert.equal(normalizeAdResult('revive', { ok: false, reason: 'timeout' }).status, 'timeout');
        assert.equal(normalizeAdResult('revive', { ok: false, reason: 'load_failed' }).status, 'failed');
        assert.equal(normalizeAdResult('revive', null).status, 'failed');
        assert.equal(normalizeAdResult('revive', { ok: false }).status, 'failed');

        const okSvc = new V2AdService(createWeChatAdAdapter(async () => ({ ok: true })));
        assert.equal((await okSvc.show('gold_double')).status, 'success');
        const cancelSvc = new V2AdService(createWeChatAdAdapter(async () => ({ ok: false, reason: 'aborted' })));
        assert.equal((await cancelSvc.show('revive')).status, 'cancelled');
        const throwSvc = new V2AdService({
            showRewardedVideo: async () => {
                throw new Error('boom');
            },
        });
        const thrown = await throwSvc.show('revive');
        assert.equal(thrown.ok, false);
        assert.equal(thrown.status, 'failed');
        assert.equal(thrown.reason, 'exception');
        // 从 V2AppContext 构造：G5 默认生产安全适配器（非微信/未配置 → 不成功）
        const runtime = V2AppRuntime.createForTests({ storage: createMemoryStorage() });
        const fromCtx = createV2AdServiceFromContext(runtime);
        const defaultResult = await fromCtx.show('gold_double');
        assert.equal(defaultResult.ok, false);
        assert.equal(defaultResult.status, 'not_available');
        // 显式注入 Stub 时才返回成功（仅供测试/开发）
        const stubRuntime = V2AppRuntime.createForTests({
            storage: createMemoryStorage(),
            ads: createStubAdAdapter(true),
        });
        const fromStub = createV2AdServiceFromContext(stubRuntime);
        assert.equal((await fromStub.show('gold_double')).ok, true);
    });

    it('广告同一时刻只允许一个展示（busy）与数值计算', async () => {
        let release!: (v: { ok: boolean }) => void;
        const pending = new Promise<{ ok: boolean }>((res) => {
            release = res;
        });
        const svc = new V2AdService({ showRewardedVideo: () => pending });
        const first = svc.show('gold_double');
        assert.equal(svc.isBusy(), true);
        const second = await svc.show('revive');
        assert.equal(second.ok, false);
        assert.equal(second.status, 'busy');
        release({ ok: true });
        assert.equal((await first).ok, true);
        assert.equal(svc.isBusy(), false);
        assert.equal(V2AdService.computeGoldDoubleBonus(190), 95);
        assert.equal(V2AdService.computeGoldDoubleBonus(40), 20);
        assert.equal(V2AdService.computeGoldDoubleBonus(0), 0);
        assert.equal(V2AdService.computeReviveLives(0, 5), 2);
        assert.equal(V2AdService.computeReviveLives(4, 5), 5);
        assert.equal(V2AdService.computeReviveLives(0, 1), 1);
        assert.equal(V2AdService.computeReviveLives(0, 8), 2);
    });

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

    /** 8 波测试关：第 1 波 1 只超高血量快速 Boss（必漏 5 血导致失败），2..8 波为易击杀小怪 */
    function leakLevel() {
        const waves = Array.from({ length: 8 }, (_, i) => {
            const wave = i + 1;
            if (wave === 1) {
                return {
                    wave,
                    isBossWave: false,
                    clearEnergy: 30,
                    entries: [{ type: 'boss' as const, delaySec: 0, index: 0, hpScale: 1000, speedScale: 10 }],
                };
            }
            return {
                wave,
                isBossWave: wave === 8,
                clearEnergy: 30,
                entries: [{ type: wave === 8 ? ('boss' as const) : ('normal' as const), delaySec: 0.1, index: 0, hpScale: 0.01, isBoss: wave === 8 }],
            };
        });
        return { id: 'level-01', order: 1, name: '失败测试', enemyHpScale: 1, enemySpeedScale: 1, waveIntervalSec: 1, waves };
    }

    /** 1 波 8 只超高血量快速 Boss：复活后仍会继续漏怪再次失败 */
    function repeatLeakLevel() {
        return {
            id: 'level-01',
            order: 1,
            name: '连续失败测试',
            enemyHpScale: 1,
            enemySpeedScale: 1,
            waveIntervalSec: 1,
            waves: [
                {
                    wave: 1,
                    isBossWave: false,
                    clearEnergy: 30,
                    entries: Array.from({ length: 8 }, (_, i) => ({
                        type: 'boss' as const,
                        delaySec: i * 0.05,
                        index: i,
                        hpScale: 1000,
                        speedScale: 10,
                    })),
                },
            ],
        };
    }

    function alwaysRapid() {
        let i = 0;
        return { next: () => { i += 1; return 0.01; }, getState: () => i };
    }

    async function runToDefeat(runtime: ReturnType<typeof V2AppRuntime.createForTests>, ad: ReturnType<typeof mockAdapter>, level: unknown = leakLevel()) {
        const ctrl = new V2BattleController({
            levelId: 'level-01',
            progression: runtime.progression,
            save: runtime.save,
            levelConfig: level as any,
            offerRng: alwaysRapid() as any,
            enableReviveFlow: true,
            adService: new V2AdService(ad.adapter),
        });
        ctrl.chooseOffer(0);
        ctrl.handleSlotClick('slot-1');
        ctrl.startNextWave();
        let steps = 0;
        while (steps < 30000 && ctrl.getState() === V2BattleState.RUNNING) {
            ctrl.update(0.05);
            steps += 1;
        }
        return ctrl;
    }

    it('失败复活：广告成功后恢复 2 生命从当前波次继续；每局最多复活一次；失败/取消不复活', async () => {
        const runtime = V2AppRuntime.createForTests({ storage: createMemoryStorage() });

        // 1) 广告取消 → 不复活
        {
            const ad = mockAdapter([{ ok: false, reason: 'aborted' }]);
            const ctrl = await runToDefeat(runtime, ad);
            assert.equal(ctrl.getState(), V2BattleState.DEFEAT);
            assert.equal(ctrl.getReviveState().canRevive, true);
            const r = await ctrl.requestRevive();
            assert.equal(r.ok, false);
            assert.equal(r.status, 'cancelled');
            assert.equal(ctrl.getState(), V2BattleState.DEFEAT);
            assert.equal(ctrl.getSnapshot().lives, 0);
            ctrl.destroy();
        }
        // 2) 广告成功 → 复活：生命 2，RUNNING，从第 1 波继续；再次复活被拒绝
        const ad2 = mockAdapter([{ ok: true }, { ok: true }]);
        const ctrl2 = await runToDefeat(runtime, ad2);
        const waveBefore = ctrl2.getSnapshot().waveIndex;
        const r2 = await ctrl2.requestRevive();
        assert.equal(r2.ok, true);
        assert.equal(ctrl2.getState(), V2BattleState.RUNNING);
        assert.equal(ctrl2.getSnapshot().lives, 2);
        assert.equal(ctrl2.getSnapshot().waveIndex, waveBefore, '复活从当前波次继续，不重置波次');
        assert.equal(ctrl2.getReviveState().canRevive, false);
        assert.equal(ctrl2.getReviveState().reviveUsed, true);
        // 复活后战斗可继续推进：第 1 波剩余无敌人 → 清场进入 WAVE_CLEAR
        let steps = 0;
        while (steps < 30000 && ctrl2.getState() === V2BattleState.RUNNING) {
            ctrl2.update(0.05);
            steps += 1;
        }
        assert.equal(ctrl2.getState(), V2BattleState.WAVE_CLEAR);
        // 继续打完后 7 波 → 胜利（复活后仍可正常通关）
        for (let wave = 2; wave <= 8; wave += 1) {
            assert.equal(ctrl2.startNextWave(), true);
            steps = 0;
            while (steps < 30000 && ctrl2.getState() === V2BattleState.RUNNING) {
                ctrl2.update(0.05);
                steps += 1;
            }
        }
        assert.equal(ctrl2.getState(), V2BattleState.SETTLEMENT);
        assert.equal(ctrl2.getResult()?.victory, true);
        assert.equal(ad2.calls.length, 1, '只应播放一次广告');
        // 已复活过：不能再复活
        const again = await ctrl2.requestRevive();
        assert.equal(again.ok, false);
        assert.equal(again.status, 'not_available');
        ctrl2.destroy();
    });

    it('复活后再次失败：立即结算（每局最多复活一次，不再等待复活）', async () => {
        const runtime = V2AppRuntime.createForTests({ storage: createMemoryStorage() });
        const ad = mockAdapter([{ ok: true }, { ok: true }]);
        const ctrl = await runToDefeat(runtime, ad, repeatLeakLevel());
        assert.equal(ctrl.getState(), V2BattleState.DEFEAT);
        const r = await ctrl.requestRevive();
        assert.equal(r.ok, true);
        assert.equal(ctrl.getState(), V2BattleState.RUNNING);
        assert.equal(ctrl.getSnapshot().lives, 2);
        assert.equal(ctrl.getSnapshot().waveIndex, 1);
        // 剩余敌人继续漏怪 → 生命归零 → 直接结算
        let steps = 0;
        while (steps < 30000 && ctrl.getState() === V2BattleState.RUNNING) {
            ctrl.update(0.05);
            steps += 1;
        }
        assert.equal(ctrl.getState(), V2BattleState.SETTLEMENT);
        assert.equal(ctrl.getResult()?.victory, false);
        assert.equal(ctrl.getResult()?.rewardCoins, 0);
        assert.equal(runtime.save.getData().statistics.totalLosses, 1);
        const again = await ctrl.requestRevive();
        assert.equal(again.ok, false);
        assert.equal(again.status, 'not_available');
        assert.equal(ad.calls.length, 1);
        ctrl.destroy();
    });

    it('放弃复活：立即按失败结算，写失败统计，不发奖励', async () => {
        const runtime = V2AppRuntime.createForTests({ storage: createMemoryStorage() });
        const ad = mockAdapter([{ ok: true }]);
        const ctrl = await runToDefeat(runtime, ad);
        assert.equal(ctrl.getState(), V2BattleState.DEFEAT);
        assert.equal(ctrl.getResult(), null);
        assert.equal(runtime.save.getData().statistics.totalLosses, 0);
        assert.equal(ctrl.abandonAfterDefeat(), true);
        assert.equal(ctrl.getState(), V2BattleState.SETTLEMENT);
        assert.equal(ctrl.getResult()?.victory, false);
        assert.equal(ctrl.getResult()?.rewardCoins, 0);
        assert.equal(runtime.save.getData().statistics.totalLosses, 1);
        assert.equal(runtime.progression.getTotalCoins(), 0);
        assert.equal(ctrl.abandonAfterDefeat(), false);
        ctrl.destroy();
    });

    it('胜利额外金币：看完广告获得基础金币的 50%；每次胜利最多一次；取消/失败不发；不重复回调', async () => {
        const runtime = V2AppRuntime.createForTests({ storage: createMemoryStorage() });
        // 先失败广告（取消）
        const adCancel = mockAdapter([{ ok: false, reason: 'cancelled' }, { ok: true }, { ok: true }, { ok: true }]);
        const ctrl = new V2BattleController({
            levelId: 'level-01',
            progression: runtime.progression,
            save: runtime.save,
            levelConfig: tinyLevel() as any,
            offerRng: alwaysRapid() as any,
            adService: new V2AdService(adCancel.adapter),
        });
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
        assert.equal(ctrl.getState(), V2BattleState.SETTLEMENT);
        const result = ctrl.getResult()!;
        assert.equal(result.victory, true);
        assert.equal(result.rewardCoins, 190); // G4 level-01 首通全套
        const baseCoins = runtime.progression.getTotalCoins();
        // 取消广告 → 不发
        const cancelled = await ctrl.claimVictoryGoldDouble();
        assert.equal(cancelled.ok, false);
        assert.equal(result.adGoldBonusCoins, undefined);
        assert.equal(result.rewardCoins, 190);
        assert.equal(runtime.progression.getTotalCoins(), baseCoins);
        // 成功广告 → +95
        const ok1 = await ctrl.claimVictoryGoldDouble();
        assert.equal(ok1.ok, true);
        assert.equal(result.adGoldBonusCoins, 95);
        assert.equal(result.rewardCoins, 285);
        assert.equal(runtime.progression.getTotalCoins(), baseCoins + 95);
        // 再次领取被拒绝；并发两次也只发一次
        const again = await ctrl.claimVictoryGoldDouble();
        assert.equal(again.ok, false);
        assert.equal(again.status, 'not_available');
        const [a, b] = await Promise.all([ctrl.claimVictoryGoldDouble(), ctrl.claimVictoryGoldDouble()]);
        assert.equal(a.ok || b.ok, false);
        assert.equal(runtime.progression.getTotalCoins(), baseCoins + 95);
        assert.equal(result.rewardCoins, 285);
        // 广告状态
        assert.equal(ctrl.getVictoryGoldDoubleState().claimed, true);
        assert.equal(ctrl.getVictoryGoldDoubleState().canClaim, false);
        ctrl.destroy();
        assert.equal(adCancel.calls.length, 2, '取消一次 + 成功一次，后续无广告调用');
    });

    it('胜利广告失败（load_failed/throw）不发放额外金币，不破坏结算', async () => {
        const runtime = V2AppRuntime.createForTests({ storage: createMemoryStorage() });
        const ad = mockAdapter([{ ok: false, reason: 'load_failed' }, 'throw', { ok: true }]);
        const ctrl = new V2BattleController({
            levelId: 'level-01',
            progression: runtime.progression,
            save: runtime.save,
            levelConfig: tinyLevel() as any,
            offerRng: alwaysRapid() as any,
            adService: new V2AdService(ad.adapter),
        });
        ctrl.chooseOffer(0);
        ctrl.handleSlotClick('slot-1');
        for (let wave = 1; wave <= 8; wave += 1) {
            ctrl.startNextWave();
            let steps = 0;
            while (steps < 30000 && ctrl.getState() === V2BattleState.RUNNING) {
                ctrl.update(0.05);
                steps += 1;
            }
        }
        const result = ctrl.getResult()!;
        const r1 = await ctrl.claimVictoryGoldDouble();
        assert.equal(r1.ok, false);
        assert.equal(r1.status, 'failed');
        assert.equal(result.rewardCoins, 190);
        const r2 = await ctrl.claimVictoryGoldDouble();
        assert.equal(r2.ok, false);
        assert.equal(result.rewardCoins, 190);
        // 第三次成功
        const r3 = await ctrl.claimVictoryGoldDouble();
        assert.equal(r3.ok, true);
        assert.equal(result.rewardCoins, 285);
        assert.equal(runtime.progression.getTotalCoins(), 285);
        ctrl.destroy();
    });
});

describe('v2 G4 第一关新手引导', () => {
    afterEach(() => {
        V2AppRuntime.resetForTests();
    });

    function snap(overrides: Record<string, unknown> = {}) {
        return {
            state: 'PREPARING',
            levelId: 'level-01',
            levelName: '初始防线',
            levelOrder: 1,
            waveIndex: 0,
            waveCount: 8,
            durationSec: 0,
            isBossWave: false,
            isBossAlive: false,
            energy: 120,
            lives: 5,
            maxLives: 5,
            kills: 0,
            leaks: 0,
            enemyCount: 0,
            pendingSpawnCount: 0,
            battleGold: 0,
            deployedCount: 0,
            pendingDeploymentUid: null,
            selectedUid: null,
            offers: [],
            mergeConfirm: null,
            message: '',
            canRecruit: true,
            canDeploy: false,
            canStartNextWave: false,
            canConfirmMerge: false,
            canRefreshOffers: true,
            refreshBlockReason: null,
            refreshEnergyShortfall: 0,
            nextWaveLabel: '开始第一波',
            slots: [
                { slotId: 'slot-1', x: 0, y: 0, occupied: false, uid: null, typeId: null, level: null, selected: false, mergeable: false, hasTarget: false },
                { slotId: 'slot-2', x: 0, y: 0, occupied: false, uid: null, typeId: null, level: null, selected: false, mergeable: false, hasTarget: false },
                { slotId: 'slot-3', x: 0, y: 0, occupied: false, uid: null, typeId: null, level: null, selected: false, mergeable: false, hasTarget: false },
            ],
            result: null,
            paused: false,
            canResume: false,
            ...overrides,
        } as any;
    }

    it('五个步骤按顺序推进并完成，写入存档 tutorialDone', () => {
        const runtime = V2AppRuntime.createForTests({ storage: createMemoryStorage() });
        const root = createUINode('TutorialParent', null, 960, 640, 0, 0);
        const t = new V2BattleTutorial({ parent: root, save: runtime.save, levelId: 'level-01' });
        assert.equal(t.isActive(), true);
        assert.equal(V2_TUTORIAL_STEPS.length, 6);
        assert.equal(t.getStepId(), 'recruit');
        assert.equal(t.node.active, true);

        // 1) 招募（待部署）
        t.update(snap({ pendingDeploymentUid: 'u1' }), 0.1);
        assert.equal(t.getStepId(), 'deploy');
        // 2) 部署
        t.update(snap({ deployedCount: 1, slots: [{ slotId: 'slot-1', x: 0, y: 0, occupied: true, uid: 'u1', typeId: 'rapid', level: 1, selected: false, mergeable: false, hasTarget: false }, ...snap().slots.slice(1)] }), 0.1);
        assert.equal(t.getStepId(), 'start-wave');
        // 3) 开始第一波
        t.update(snap({ state: 'RUNNING', waveIndex: 1, deployedCount: 1 }), 0.1);
        assert.equal(t.getStepId(), 'keep-recruit');
        // 4) 波次间隙继续招募
        t.update(snap({ state: 'WAVE_CLEAR', waveIndex: 1, deployedCount: 2 }), 0.1);
        assert.equal(t.getStepId(), 'merge');
        // 5) 合成到 Lv2 → 完成
        t.update(
            snap({
                state: 'WAVE_CLEAR',
                waveIndex: 1,
                deployedCount: 1,
                slots: [
                    { slotId: 'slot-1', x: 0, y: 0, occupied: true, uid: 'u2', typeId: 'rapid', level: 2, selected: false, mergeable: false, hasTarget: false },
                    ...snap().slots.slice(1),
                ],
            }),
            0.1,
        );
        assert.equal(t.isActive(), false);
        assert.equal(t.node.active, false);
        assert.equal(runtime.save.getData().tutorialDone, true);
        // 存档重启后仍为 true
        V2AppRuntime.resetForTests();
        const restarted = V2AppRuntime.createForTests({ storage: runtime.getStorage() });
        assert.equal(restarted.save.getData().tutorialDone, true);
        t.destroy();
        root.destroy();
    });

    it('跳过引导立即完成并保存；第二次进入第一关不重复强制教学；其他关卡不显示', () => {
        const runtime = V2AppRuntime.createForTests({ storage: createMemoryStorage() });
        const root = createUINode('TutorialParent2', null, 960, 640, 0, 0);
        const t = new V2BattleTutorial({ parent: root, save: runtime.save, levelId: 'level-01' });
        assert.equal(t.isActive(), true);
        t.skip();
        assert.equal(t.isActive(), false);
        assert.equal(t.node.active, false);
        assert.equal(runtime.save.getData().tutorialDone, true);
        t.destroy();

        const t2 = new V2BattleTutorial({ parent: root, save: runtime.save, levelId: 'level-01' });
        assert.equal(t2.isActive(), false);
        assert.equal(t2.node.active, false);
        t2.destroy();

        const runtime2 = V2AppRuntime.createForTests({ storage: createMemoryStorage() });
        const t3 = new V2BattleTutorial({ parent: root, save: runtime2.save, levelId: 'level-02' });
        assert.equal(t3.isActive(), false);
        assert.equal(t3.node.active, false);
        t3.destroy();
        root.destroy();
        void cc;
    });
});
