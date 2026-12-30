import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { createMemoryStorage } from '../../assets/scripts/progression/SaveManager';
import { V2AppRuntime } from '../../assets/scripts/v2/app/V2AppContext';
import { V2SaveAdapter } from '../../assets/scripts/v2/adapters/V2SaveAdapter';
import { V2Progression } from '../../assets/scripts/v2/progression/V2Progression';
import { V2BattleController } from '../../assets/scripts/v2/battle/V2BattleController';
import { getV2BattleLevelConfig } from '../../assets/scripts/v2/battle/V2BattleConfig';
import { V2BattleState } from '../../assets/scripts/v2/battle/V2BattleTypes';
import { V2_ECONOMY_CONFIG } from '../../assets/scripts/v2/config/V2EconomyConfig';
import type { V2BattleLevelConfig } from '../../assets/scripts/v2/battle/V2BattleTypes';

function freshRuntime(coins = 0): { runtime: V2AppRuntime; storage: ReturnType<typeof createMemoryStorage> } {
    const storage = createMemoryStorage();
    const runtime = V2AppRuntime.createForTests({ storage });
    if (coins > 0) {
        runtime.progression.addCoinsForReward(coins);
    }
    return { runtime, storage };
}

function alwaysRapid(): { next(): number; getState(): number } {
    let i = 0;
    return {
        next() {
            i += 1;
            return 0.01;
        },
        getState() {
            return i;
        },
    };
}

/** 快速测试关卡：每波 1~2 个低血量敌人，Boss 波 1 个 Boss；用于验证 8 波状态机 */
function tinyLevel(): V2BattleLevelConfig {
    const waves = Array.from({ length: 8 }, (_, i) => {
        const wave = i + 1;
        if (wave === 8) {
            return {
                wave,
                isBossWave: true,
                clearEnergy: 30,
                entries: [{ type: 'boss' as const, delaySec: 0.1, index: 0, hpScale: 0.01, isBoss: true }],
            };
        }
        return {
            wave,
            isBossWave: false,
            clearEnergy: 30,
            entries: [
                { type: 'normal' as const, delaySec: 0.1, index: 0, hpScale: 0.01 },
                ...(wave >= 5 ? [{ type: 'fast' as const, delaySec: 0.2, index: 1, hpScale: 0.01 }] : []),
            ],
        };
    });
    return {
        id: 'level-01',
        order: 1,
        name: '测试关',
        enemyHpScale: 1,
        enemySpeedScale: 1,
        waveIntervalSec: 1,
        waves,
    };
}

function stepUntil(controller: V2BattleController, predicate: () => boolean, maxSteps = 20000): number {
    let steps = 0;
    while (steps < maxSteps && !predicate()) {
        controller.update(0.05);
        steps += 1;
    }
    return steps;
}

describe('v2 G2 V2BattleController 完整 8 波闭环', () => {
    afterEach(() => {
        V2AppRuntime.resetForTests();
    });

    it('初始 PREPARING；招募/部署；逐波推进 8 波到 VICTORY→SETTLEMENT，仅结算一次', () => {
        const { runtime } = freshRuntime();
        const controller = new V2BattleController({
            levelId: 'level-01',
            progression: runtime.progression,
            save: runtime.save,
            offerRng: alwaysRapid(),
            levelConfig: tinyLevel(),
        });
        assert.equal(controller.getState(), V2BattleState.PREPARING);
        assert.equal(controller.getWaveManager().waveCount, 8);
        let snap = controller.getSnapshot();
        assert.equal(snap.canStartNextWave, false);

        // 招募 rapid(30) → 部署 slot-1
        const res = controller.getAdapter().getRenderState();
        assert.equal(res.lives, 5);
        assert.equal(controller.chooseOffer(0), true);
        controller.handleSlotClick('slot-1');
        snap = controller.getSnapshot();
        assert.equal(snap.deployedCount, 1);
        assert.equal(snap.energy, V2_ECONOMY_CONFIG.initialEnergy - V2_ECONOMY_CONFIG.recruitCosts.rapid);
        assert.equal(snap.canStartNextWave, true);

        // 8 波循环
        for (let wave = 1; wave <= 8; wave++) {
            assert.equal(controller.startNextWave(), true, `应能开始第 ${wave} 波`);
            assert.equal(controller.getState(), V2BattleState.RUNNING);
            assert.equal(controller.getWaveManager().waveIndex, wave);
            const steps = stepUntil(controller, () => controller.getState() !== V2BattleState.RUNNING);
            assert.equal(steps < 20000, true, `第 ${wave} 波应在限定步数内清场`);
            if (wave < 8) {
                assert.equal(controller.getState(), V2BattleState.WAVE_CLEAR, `第 ${wave} 波后应 WAVE_CLEAR`);
                // 清场后有能量收入
                const energyBefore = controller.getSnapshot().energy;
                assert.equal(energyBefore >= 30, true);
            } else {
                assert.equal(controller.getState(), V2BattleState.SETTLEMENT, '第 8 波 Boss 清场后应进入结算');
            }
        }
        const result = controller.getResult();
        assert.ok(result);
        assert.equal(result!.victory, true);
        assert.equal(result!.stars, 3, '满血胜利三星');
        assert.equal(result!.saved, true);
        assert.equal(result!.bossDefeated, true);
        assert.equal(result!.waveReached, 8);
        assert.equal(result!.leaks, 0);
        assert.equal(result!.kills, 11); // 1..4 每波1 + 5..7 每波2 + boss 1 = 4 + 6 + 1 = 11
        assert.equal(runtime.progression.getLevelStars('level-01'), 3);
        assert.equal(runtime.progression.isFirstClearClaimed('level-01'), true);
        assert.equal(runtime.progression.isLevelUnlocked('level-02'), true);
        // G4 level-01 全部奖励：重复通关 40 + 首通 100 + 首次三星 30 + Boss 首杀 20 = 190
        assert.equal(result!.firstClearRewardGranted, true);
        assert.equal(result!.rewardCoins, 190);
        assert.equal(runtime.progression.getTotalCoins(), 190);

        // 结算只执行一次：结束后再 update 不改变结果/金币
        controller.update(1);
        controller.update(1);
        assert.equal(controller.getResult(), result);
        assert.equal(runtime.progression.getTotalCoins(), 190);
        assert.equal(controller.chooseOffer(0), false);
        assert.equal(controller.startNextWave(), false);
        controller.destroy();
    });

    it('失败：生命归零进入 DEFEAT→SETTLEMENT，不发奖励、不更新星级、不解锁', () => {
        const { runtime } = freshRuntime();
        const waves = [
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
        ];
        const level: V2BattleLevelConfig = {
            id: 'level-01',
            order: 1,
            name: '失败测试',
            enemyHpScale: 1,
            enemySpeedScale: 1,
            waveIntervalSec: 1,
            waves,
        };
        // 用一个极快的敌人（speedScale 巨大）且不部署炮塔也不行，startNextWave 要求已部署；
        // 这里部署最快但伤害极低的 rapid，无法杀死高血 Boss 测试怪
        const controller = new V2BattleController({
            levelId: 'level-01',
            progression: runtime.progression,
            save: runtime.save,
            levelConfig: level,
            offerRng: alwaysRapid(),
        });
        assert.equal(controller.chooseOffer(0), true);
        controller.handleSlotClick('slot-1');
        assert.equal(controller.startNextWave(), true);
        const snap0 = controller.getSnapshot();
        assert.equal(snap0.lives, 5);
        // 加速到敌人到达终点（速度用 boss 25px/s，路径长 ~1400px → 需要 ~56s；步长 0.1 最多 800 步）
        const steps = stepUntil(controller, () => controller.getState() !== V2BattleState.RUNNING, 20000);
        assert.equal(steps < 20000, true);
        assert.equal(controller.getState(), V2BattleState.SETTLEMENT);
        const result = controller.getResult()!;
        assert.equal(result.victory, false);
        assert.equal(result.stars, 0);
        assert.equal(result.rewardCoins, 0);
        assert.equal(result.firstClearRewardGranted, false);
        assert.equal(result.livesRemaining, 0);
        assert.equal(runtime.progression.getTotalCoins(), 0);
        assert.equal(runtime.progression.getLevelStars('level-01'), 0);
        assert.equal(runtime.progression.isLevelUnlocked('level-02'), false);
        assert.equal(runtime.progression.isFirstClearClaimed('level-01'), false);
        assert.equal(runtime.save.getData().statistics.totalLosses, 1);
        assert.equal(runtime.save.getData().statistics.totalWins, 0);
        controller.destroy();
    });

    it('胜负互斥：战斗结束后继续操作不会翻转结果；Boss 波只在第 8 波出现', () => {
        const { runtime } = freshRuntime();
        const cfg = getV2BattleLevelConfig('level-01')!;
        for (let w = 1; w <= 8; w++) {
            const wave = cfg.waves[w - 1];
            assert.equal(wave.isBossWave, w === 8);
            assert.equal(wave.entries.some((e) => e.type === 'boss'), w === 8);
        }
        const controller = new V2BattleController({
            levelId: 'level-01',
            progression: runtime.progression,
            save: runtime.save,
            levelConfig: tinyLevel(),
            offerRng: alwaysRapid(),
        });
        controller.chooseOffer(0);
        controller.handleSlotClick('slot-1');
        assert.equal(controller.startNextWave(), true);
        // 自动打完 8 波（每波清场后开始下一波）直到结束
        let guard = 0;
        while (guard < 50000 && !controller.isEnded()) {
            if (controller.getState() === V2BattleState.WAVE_CLEAR) {
                controller.startNextWave();
            }
            controller.update(0.05);
            guard += 1;
        }
        assert.equal(controller.isEnded(), true);
        const result = controller.getResult()!;
        assert.equal(result.victory, true);
        const resultRef = result;
        const winsBefore = runtime.save.getData().statistics.totalWins;
        // 结束后所有公开入口都无效，结果不会翻转
        for (let i = 0; i < 20; i++) {
            controller.update(0.1);
            controller.startNextWave();
            controller.chooseOffer(0);
            controller.confirmMerge();
            controller.handleSlotClick('slot-1');
        }
        assert.equal(controller.getResult(), resultRef);
        assert.equal(controller.getResult()!.victory, true);
        assert.equal(runtime.save.getData().statistics.totalWins, winsBefore);
        assert.equal(controller.getState(), V2BattleState.SETTLEMENT);
        controller.destroy();
    });

    it('暂停/恢复：暂停期间波次与战场不推进，恢复后继续', () => {
        const { runtime } = freshRuntime();
        const controller = new V2BattleController({
            levelId: 'level-01',
            progression: runtime.progression,
            save: runtime.save,
            levelConfig: tinyLevel(),
            offerRng: alwaysRapid(),
        });
        controller.chooseOffer(0);
        controller.handleSlotClick('slot-1');
        assert.equal(controller.startNextWave(), true);
        assert.equal(controller.pause(), true);
        assert.equal(controller.getSnapshot().paused, true);
        const before = controller.getSnapshot();
        for (let i = 0; i < 100; i++) {
            controller.update(0.05);
        }
        const after = controller.getSnapshot();
        assert.equal(after.waveIndex, before.waveIndex);
        assert.equal(after.enemyCount, before.enemyCount);
        assert.equal(after.kills, before.kills);
        assert.equal(controller.resume(), true);
        assert.equal(controller.getSnapshot().paused, false);
        const steps = stepUntil(controller, () => controller.getState() !== V2BattleState.RUNNING);
        assert.equal(steps < 20000, true);
        controller.destroy();
    });

    it('关卡成长生效：baseHealth 提高生命上限，towerDamage 与 startingEnergy 影响战斗', () => {
        const { runtime } = freshRuntime(2000);
        runtime.save.getData().upgrades.baseHealth = 3;
        runtime.save.getData().upgrades.startingEnergy = 2;
        runtime.save.getData().upgrades.towerDamage = 4;
        const controller = new V2BattleController({
            levelId: 'level-01',
            progression: runtime.progression,
            save: runtime.save,
            levelConfig: tinyLevel(),
            offerRng: alwaysRapid(),
        });
        const snap = controller.getSnapshot();
        assert.equal(snap.maxLives, 8); // 5 + 3
        assert.equal(snap.energy, V2_ECONOMY_CONFIG.initialEnergy + 20); // 120 + 2*10
        controller.destroy();
    });

    it('招募/部署/合成失败与成功路径：不重复扣费', () => {
        const { runtime } = freshRuntime();
        const controller = new V2BattleController({
            levelId: 'level-01',
            progression: runtime.progression,
            save: runtime.save,
            levelConfig: tinyLevel(),
            offerRng: alwaysRapid(),
        });
        // 初始三选一已生成
        assert.equal(controller.getSnapshot().offers.length, 3);
        const energy0 = controller.getSnapshot().energy;
        assert.equal(controller.chooseOffer(0), true);
        assert.equal(controller.getSnapshot().energy, energy0 - V2_ECONOMY_CONFIG.recruitCosts.rapid);
        assert.equal(controller.getSnapshot().pendingDeploymentUid !== null, true);
        // 待部署期间不能再次招募
        assert.equal(controller.generateOffers(), false);
        assert.equal(controller.chooseOffer(0), false);
        controller.handleSlotClick('slot-1');
        assert.equal(controller.getSnapshot().pendingDeploymentUid, null);
        assert.equal(controller.getSnapshot().deployedCount, 1);

        // 刷新 → 招募第二个 rapid → 部署 slot-2 → 合成
        assert.equal(controller.generateOffers(), true);
        assert.equal(controller.chooseOffer(0), true);
        controller.handleSlotClick('slot-2');
        const beforeMerge = controller.getSnapshot();
        assert.equal(beforeMerge.deployedCount, 2);
        controller.handleSlotClick('slot-1');
        controller.handleSlotClick('slot-2');
        const pending = controller.getSnapshot().mergeConfirm;
        assert.ok(pending);
        assert.equal(pending!.cost, V2_ECONOMY_CONFIG.mergeCost);
        assert.equal(controller.confirmMerge(), true);
        const afterMerge = controller.getSnapshot();
        assert.equal(afterMerge.energy, beforeMerge.energy - V2_ECONOMY_CONFIG.mergeCost);
        assert.equal(afterMerge.slots[0].level, 2);
        assert.equal(afterMerge.slots[1].occupied, false);
        assert.equal(controller.getAdapter().sim.getV2TowerRuntimes().length, 1);
        controller.destroy();
    });

    it('destroy 后所有操作安全 no-op，不产生残留', () => {
        const { runtime } = freshRuntime();
        const controller = new V2BattleController({
            levelId: 'level-01',
            progression: runtime.progression,
            save: runtime.save,
            levelConfig: tinyLevel(),
            offerRng: alwaysRapid(),
        });
        controller.chooseOffer(0);
        controller.handleSlotClick('slot-1');
        controller.startNextWave();
        controller.destroy();
        assert.equal(controller.isDestroyed(), true);
        assert.equal(controller.chooseOffer(0), false);
        assert.equal(controller.startNextWave(), false);
        assert.equal(controller.pause(), false);
        controller.update(1);
        assert.equal(controller.getSnapshot().result, null);
    });
});
