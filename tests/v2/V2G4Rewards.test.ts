import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { createMemoryStorage, SAVE_KEY } from '../../assets/scripts/progression/SaveManager';
import { V2AppRuntime } from '../../assets/scripts/v2/app/V2AppContext';
import { V2_LEVEL_REWARDS, getV2LevelReward } from '../../assets/scripts/v2/config/V2EconomyConfig';
import { V2_FIRST_CLEAR_REWARD_COINS, V2_LEVEL_IDS } from '../../assets/scripts/v2/config/V2LevelConfig';
import { V2_SAVE_KEY, sanitizeV2Save } from '../../assets/scripts/v2/config/V2SaveSchema';
import { V2SaveAdapter } from '../../assets/scripts/v2/adapters/V2SaveAdapter';
import { V2Progression } from '../../assets/scripts/v2/progression/V2Progression';
import { settleBattleResult } from '../../assets/scripts/v2/battle/V2BattleSettlement';
import { getV2BattleLevelConfig } from '../../assets/scripts/v2/battle/V2BattleConfig';

function input(overrides: Record<string, unknown> = {}) {
    return {
        levelId: 'level-01',
        levelOrder: 1,
        victory: true,
        waveCount: 8,
        stats: {
            kills: 40,
            leaks: 0,
            waveReached: 8,
            durationSec: 60,
            livesRemaining: 5,
            maxLives: 5,
            bossDefeated: true,
            battleGold: 120,
        },
        ...overrides,
    } as Parameters<typeof settleBattleResult>[0];
}

describe('v2 G4 关卡奖励与规则', () => {
    afterEach(() => {
        V2AppRuntime.resetForTests();
    });

    it('六关奖励表与任务书基线一致；首通导出与其同步', () => {
        const expected = {
            'level-01': [100, 40, 30, 20],
            'level-02': [130, 50, 40, 25],
            'level-03': [160, 60, 50, 30],
            'level-04': [190, 70, 60, 35],
            'level-05': [230, 85, 75, 40],
            'level-06': [280, 100, 90, 50],
        } as const;
        for (const id of V2_LEVEL_IDS) {
            const r = V2_LEVEL_REWARDS[id];
            assert.deepEqual([r.firstClearCoins, r.repeatClearCoins, r.threeStarBonusCoins, r.firstBossKillCoins], [...expected[id as keyof typeof expected]]);
            assert.equal(V2_FIRST_CLEAR_REWARD_COINS[id], r.firstClearCoins);
        }
        assert.equal(getV2LevelReward('level-99').firstClearCoins, 0);
        assert.equal(getV2LevelReward('level-06').repeatClearCoins, 100);
        const r = getV2LevelReward('level-01');
        r.firstClearCoins = 999; // 返回副本，不污染配置
        assert.equal(getV2LevelReward('level-01').firstClearCoins, 100);
    });

    it('首通奖励只发一次；重复通关只发重复奖励；三星奖励仅首次获得三星', () => {
        const runtime = V2AppRuntime.createForTests({ storage: createMemoryStorage() });
        const opt = { progression: runtime.progression, save: runtime.save, levelConfig: { id: 'level-02', order: 2 } };
        // 第 1 次：2 星（未达三星）首通 + 重复 + Boss 首杀 = 130 + 50 + 25 = 205
        const r1 = settleBattleResult(input({ levelId: 'level-02', levelOrder: 2, stats: { ...input().stats, livesRemaining: 3 } }), opt);
        assert.equal(r1.stars, 2);
        assert.equal(r1.rewardCoins, 205);
        assert.equal(r1.firstClearRewardGranted, true);
        assert.deepEqual(r1.g4Rewards, { repeatClearCoins: 50, firstClearCoins: 130, threeStarBonusCoins: 0, firstBossKillCoins: 25 });

        // 第 2 次：3 星首次 → 重复 50 + 三星 40 = 90（首通/Boss 首杀不再发）
        const r2 = settleBattleResult(input({ levelId: 'level-02', levelOrder: 2 }), opt);
        assert.equal(r2.stars, 3);
        assert.equal(r2.rewardCoins, 90);
        assert.equal(r2.firstClearRewardGranted, false);
        assert.deepEqual(r2.g4Rewards, { repeatClearCoins: 50, firstClearCoins: 0, threeStarBonusCoins: 40, firstBossKillCoins: 0 });

        // 第 3 次：3 星重复 → 只发重复 50
        const r3 = settleBattleResult(input({ levelId: 'level-02', levelOrder: 2 }), opt);
        assert.equal(r3.rewardCoins, 50);
        assert.deepEqual(r3.g4Rewards, { repeatClearCoins: 50, firstClearCoins: 0, threeStarBonusCoins: 0, firstBossKillCoins: 0 });

        // 第 4 次：2 星 → 重复 50，历史最高仍 3 星
        const r4 = settleBattleResult(input({ levelId: 'level-02', levelOrder: 2, stats: { ...input().stats, livesRemaining: 1 } }), opt);
        assert.equal(r4.stars, 1);
        assert.equal(r4.rewardCoins, 50);
        assert.equal(runtime.progression.getLevelStars('level-02'), 3);
        assert.equal(runtime.progression.getTotalCoins(), 205 + 90 + 50 + 50);
    });

    it('Boss 首杀奖励仅领取一次；未击败 Boss 不发 Boss 首杀奖励', () => {
        const runtime = V2AppRuntime.createForTests({ storage: createMemoryStorage() });
        const opt = { progression: runtime.progression, save: runtime.save, levelConfig: { id: 'level-03', order: 3 } };
        // 首次 3 星但 bossDefeated=false：重复 60 + 首通 160 + 三星 50 = 270，无 Boss 首杀
        const r1 = settleBattleResult(
            input({ levelId: 'level-03', levelOrder: 3, stats: { ...input().stats, bossDefeated: false } }),
            opt,
        );
        assert.equal(r1.rewardCoins, 270);
        assert.equal(r1.g4Rewards?.firstBossKillCoins, 0);
        assert.equal(runtime.progression.isBossFirstKillClaimed('level-03'), false);

        // 再次胜利且击败 Boss：Boss 首杀 30 + 重复 60 = 90
        const r2 = settleBattleResult(input({ levelId: 'level-03', levelOrder: 3 }), opt);
        assert.equal(r2.rewardCoins, 90);
        assert.equal(r2.g4Rewards?.firstBossKillCoins, 30);
        assert.equal(runtime.progression.isBossFirstKillClaimed('level-03'), true);

        // 第三次：Boss 首杀不再发
        const r3 = settleBattleResult(input({ levelId: 'level-03', levelOrder: 3 }), opt);
        assert.equal(r3.rewardCoins, 60);
        assert.equal(r3.g4Rewards?.firstBossKillCoins, 0);
    });

    it('失败不发放任何奖励（含首通/三星/Boss 首杀/重复）且不更新领取状态', () => {
        const runtime = V2AppRuntime.createForTests({ storage: createMemoryStorage() });
        const r = settleBattleResult(
            input({ victory: false, stats: { ...input().stats, livesRemaining: 0, bossDefeated: false, waveReached: 3 } }),
            { progression: runtime.progression, save: runtime.save, levelConfig: { id: 'level-01', order: 1 } },
        );
        assert.equal(r.rewardCoins, 0);
        assert.equal(r.g4Rewards, undefined);
        assert.equal(runtime.progression.getTotalCoins(), 0);
        assert.equal(runtime.progression.isFirstClearClaimed('level-01'), false);
        assert.equal(runtime.progression.isBossFirstKillClaimed('level-01'), false);
        assert.equal(runtime.progression.isThreeStarBonusClaimed('level-01'), false);
        assert.equal(runtime.save.getData().statistics.totalLosses, 1);
        assert.equal(runtime.save.getData().statistics.totalBossKills, 0);
    });

    it('重复结算（同一场战斗）不会重复发放金币：幂等标记与幂等领取接口', () => {
        const runtime = V2AppRuntime.createForTests({ storage: createMemoryStorage() });
        // 直接测试幂等领取接口
        runtime.progression.completeLevel('level-01', 3, 0);
        assert.equal(runtime.progression.claimFirstClearReward('level-01'), true);
        assert.equal(runtime.progression.claimFirstClearReward('level-01'), false);
        assert.equal(runtime.progression.claimThreeStarBonus('level-01', 3), true);
        assert.equal(runtime.progression.claimThreeStarBonus('level-01', 3), false);
        assert.equal(runtime.progression.claimBossFirstKillReward('level-01', true), true);
        assert.equal(runtime.progression.claimBossFirstKillReward('level-01', true), false);
        // 未击败 Boss 不能领取 Boss 首杀
        runtime.progression.completeLevel('level-02', 3, 0);
        assert.equal(runtime.progression.claimBossFirstKillReward('level-02', false), false);
        // 不足三星不能领三星奖励
        runtime.progression.completeLevel('level-03', 2, 0);
        assert.equal(runtime.progression.claimThreeStarBonus('level-03', 2), false);
        // 总金币：100 + 30 + 20 = 150
        assert.equal(runtime.progression.getTotalCoins(), 150);
    });

    it('G4 向后兼容：旧 v2 存档缺少新标记字段可正常读取并补齐；v1 存档不受影响', () => {
        const oldSave = JSON.stringify({
            version: 1,
            unlockedLevel: 3,
            levelStars: { 'level-01': 3 },
            totalCoins: 77,
            upgrades: { startingEnergy: 1, towerDamage: 0, baseHealth: 0 },
            firstClearClaimed: ['level-01'],
            settings: { sound: true, vibrate: true, muted: false, volume: 1 },
            tutorialDone: false,
            statistics: { totalWins: 2, totalLosses: 1, totalBossKills: 1 },
        });
        const v1 = JSON.stringify({ version: 1, gold: 555, clearedLevels: [1] });
        const storage = createMemoryStorage({ [V2_SAVE_KEY]: oldSave, [SAVE_KEY]: v1 });
        const adapter = new V2SaveAdapter(storage);
        const data = adapter.getData();
        assert.equal(data.totalCoins, 77);
        assert.deepEqual(data.bossFirstKillClaimed, []);
        assert.deepEqual(data.threeStarBonusClaimed, []);
        // sanitize 直接处理缺字段对象
        const sanitized = sanitizeV2Save(JSON.parse(oldSave));
        assert.equal(sanitized.totalCoins, 77);
        assert.equal(sanitized.unlockedLevel, 3);
        assert.deepEqual(sanitized.bossFirstKillClaimed, []);
        assert.deepEqual(sanitized.threeStarBonusClaimed, []);
        // 写回后 v1 不变
        adapter.addCoins(10);
        adapter.save();
        assert.equal(storage.getItem(SAVE_KEY), v1);
        assert.equal(JSON.parse(storage.getItem(V2_SAVE_KEY) as string).totalCoins, 87);
    });

    it('六关全部配置 8 波 + 末波 Boss + 合理缩放（G4 平衡结论）', () => {
        for (const id of V2_LEVEL_IDS) {
            const cfg = getV2BattleLevelConfig(id);
            assert.ok(cfg, `${id} 应存在配置`);
            assert.equal(cfg!.waves.length, 8);
            assert.equal(cfg!.waves[7].isBossWave, true);
            assert.equal(cfg!.waves[7].entries.some((e) => e.type === 'boss'), true);
            for (const w of cfg!.waves) {
                assert.ok(w.entries.length > 0, `${id} 第 ${w.wave} 波应有敌人`);
            }
            assert.ok(cfg!.enemyHpScale > 1, `${id} 应配置生命缩放`);
        }
        // 难度曲线：前几关缩放整体递增
        assert.ok(getV2BattleLevelConfig('level-06')!.enemyHpScale > getV2BattleLevelConfig('level-01')!.enemyHpScale);
        assert.ok(getV2BattleLevelConfig('level-04')!.enemyHpScale >= getV2BattleLevelConfig('level-02')!.enemyHpScale);
    });

    it('V2Progression 领取接口写入持久化且读取一致', () => {
        const storage = createMemoryStorage();
        const adapter = new V2SaveAdapter(storage);
        const progression = new V2Progression(adapter);
        progression.completeLevel('level-01', 3, 0);
        progression.claimFirstClearReward('level-01');
        progression.claimThreeStarBonus('level-01', 3);
        progression.claimBossFirstKillReward('level-01', true);
        const reloaded = new V2SaveAdapter(storage);
        assert.deepEqual(reloaded.getData().firstClearClaimed, ['level-01']);
        assert.deepEqual(reloaded.getData().threeStarBonusClaimed, ['level-01']);
        assert.deepEqual(reloaded.getData().bossFirstKillClaimed, ['level-01']);
        assert.equal(reloaded.getData().totalCoins, 150);
    });
});
