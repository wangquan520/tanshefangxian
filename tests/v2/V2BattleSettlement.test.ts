import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { createMemoryStorage } from '../../assets/scripts/progression/SaveManager';
import { V2AppRuntime } from '../../assets/scripts/v2/app/V2AppContext';
import { V2_SAVE_KEY, createDefaultV2Save } from '../../assets/scripts/v2/config/V2SaveSchema';
import { settleBattleResult } from '../../assets/scripts/v2/battle/V2BattleSettlement';
import { V2Progression } from '../../assets/scripts/v2/progression/V2Progression';
import { V2SaveAdapter } from '../../assets/scripts/v2/adapters/V2SaveAdapter';

function baseInput(overrides: Partial<Parameters<typeof settleBattleResult>[0]> = {}) {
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
    };
}

describe('v2 G2 V2BattleSettlement 结算与存档', () => {
    afterEach(() => {
        V2AppRuntime.resetForTests();
    });

    it('首次胜利：记录星级/解锁下一关/统计胜利，并发放 G4 奖励（首通+三星+Boss 首杀+重复通关）', () => {
        const runtime = V2AppRuntime.createForTests({ storage: createMemoryStorage() });
        const result = settleBattleResult(baseInput(), {
            progression: runtime.progression,
            save: runtime.save,
            levelConfig: { id: 'level-01', order: 1 },
        });
        assert.equal(result.saved, true);
        assert.equal(result.stars, 3);
        assert.equal(result.firstClearRewardGranted, true);
        // G4 level-01：重复通关 40 + 首通 100 + 首次三星 30 + Boss 首杀 20 = 190
        assert.equal(result.rewardCoins, 190);
        assert.deepEqual(result.g4Rewards, {
            repeatClearCoins: 40,
            firstClearCoins: 100,
            threeStarBonusCoins: 30,
            firstBossKillCoins: 20,
        });
        assert.equal(result.battleGold, 120);
        assert.equal(runtime.progression.getTotalCoins(), 190);
        assert.equal(runtime.progression.getLevelStars('level-01'), 3);
        assert.equal(runtime.progression.isLevelUnlocked('level-02'), true);
        assert.equal(runtime.progression.isFirstClearClaimed('level-01'), true);
        assert.equal(runtime.save.getData().statistics.totalWins, 1);
        assert.equal(runtime.save.getData().statistics.totalBossKills, 1);

        // 再次通关：不再发首通/三星/Boss 首杀，只发重复通关奖励 40；星级保留最高
        const again = settleBattleResult(baseInput({ stats: { ...baseInput().stats, livesRemaining: 3 } }), {
            progression: runtime.progression,
            save: runtime.save,
            levelConfig: { id: 'level-01', order: 1 },
        });
        assert.equal(again.stars, 2);
        assert.equal(again.firstClearRewardGranted, false);
        assert.equal(again.rewardCoins, 40);
        assert.equal(runtime.progression.getTotalCoins(), 230);
        assert.equal(runtime.progression.getLevelStars('level-01'), 3, '历史最高星级不降低');
        assert.equal(runtime.save.getData().statistics.totalWins, 2);
    });

    it('普通通关奖励按配置累加，与首通奖励区分', () => {
        const runtime = V2AppRuntime.createForTests({ storage: createMemoryStorage() });
        const result = settleBattleResult(baseInput(), {
            progression: runtime.progression,
            save: runtime.save,
            levelConfig: { id: 'level-01', order: 1 },
            clearRewardCoins: 50,
        });
        assert.equal(result.rewardCoins, 150);
        assert.equal(result.firstClearRewardGranted, true);
        assert.equal(runtime.progression.getTotalCoins(), 150);

        const again = settleBattleResult(baseInput(), {
            progression: runtime.progression,
            save: runtime.save,
            levelConfig: { id: 'level-01', order: 1 },
            clearRewardCoins: 50,
        });
        assert.equal(again.rewardCoins, 50);
        assert.equal(again.firstClearRewardGranted, false);
        assert.equal(runtime.progression.getTotalCoins(), 200);
    });

    it('失败：不发任何奖励、不更新星级、不解锁，只记录失败统计', () => {
        const runtime = V2AppRuntime.createForTests({ storage: createMemoryStorage() });
        const result = settleBattleResult(
            baseInput({
                victory: false,
                stats: { ...baseInput().stats, livesRemaining: 0, waveReached: 4, bossDefeated: false },
            }),
            {
                progression: runtime.progression,
                save: runtime.save,
                levelConfig: { id: 'level-01', order: 1 },
                clearRewardCoins: 50,
            },
        );
        assert.equal(result.victory, false);
        assert.equal(result.stars, 0);
        assert.equal(result.rewardCoins, 0);
        assert.equal(result.firstClearRewardGranted, false);
        assert.equal(result.saved, true);
        assert.equal(runtime.progression.getTotalCoins(), 0);
        assert.equal(runtime.progression.getLevelStars('level-01'), 0);
        assert.equal(runtime.progression.isLevelUnlocked('level-02'), false);
        assert.equal(runtime.progression.isFirstClearClaimed('level-01'), false);
        assert.equal(runtime.save.getData().statistics.totalLosses, 1);
        assert.equal(runtime.save.getData().statistics.totalWins, 0);
        assert.equal(runtime.save.getData().statistics.totalBossKills, 0);
    });

    it('存档异常：写入失败不产生虚假成功，且回滚内存状态', () => {
        const storage = createMemoryStorage();
        const adapter = new V2SaveAdapter(storage);
        const progression = new V2Progression(adapter);
        const originalSet = storage.setItem;
        storage.setItem = () => {
            throw new Error('quota exceeded');
        };
        const failed = settleBattleResult(baseInput(), {
            progression,
            save: adapter,
            levelConfig: { id: 'level-01', order: 1 },
        });
        assert.equal(failed.saved, false);
        assert.equal(failed.saveError, 'save-failed');
        assert.equal(failed.rewardCoins, 0);
        assert.equal(failed.firstClearRewardGranted, false);
        assert.equal(adapter.getData().totalCoins, 0);
        assert.equal(adapter.getData().levelStars['level-01'], undefined);
        assert.equal(adapter.getData().unlockedLevel, 1);
        assert.equal(adapter.getData().statistics.totalWins, 0);

        // 失败的存档异常同样明确返回未保存
        const failedLoss = settleBattleResult(baseInput({ victory: false }), {
            progression,
            save: adapter,
            levelConfig: { id: 'level-01', order: 1 },
        });
        assert.equal(failedLoss.saved, false);
        assert.equal(failedLoss.saveError, 'save-failed');
        assert.equal(adapter.getData().statistics.totalLosses, 0);

        storage.setItem = originalSet;
        const ok = settleBattleResult(baseInput(), {
            progression,
            save: adapter,
            levelConfig: { id: 'level-01', order: 1 },
        });
        assert.equal(ok.saved, true);
        assert.equal(adapter.getData().statistics.totalWins, 1);
        assert.equal(adapter.getData().totalCoins, 190);
    });

    it('重复进入/重复领取：首通/三星/Boss 首杀只领取一次，重复通关只发重复奖励；重载存储后一致', () => {
        const storage = createMemoryStorage();
        const runtime = V2AppRuntime.createForTests({ storage });
        // 同一关卡连续结算三次（模拟重复游玩，均 3 星）
        const results = [];
        for (let i = 0; i < 3; i++) {
            results.push(
                settleBattleResult(baseInput(), {
                    progression: runtime.progression,
                    save: runtime.save,
                    levelConfig: { id: 'level-01', order: 1 },
                }),
            );
        }
        assert.equal(results[0].rewardCoins, 190);
        assert.equal(results[1].rewardCoins, 40);
        assert.equal(results[2].rewardCoins, 40);
        assert.equal(runtime.save.getData().statistics.totalWins, 3);
        assert.equal(runtime.progression.getTotalCoins(), 190 + 40 + 40);
        // 重启后从存储恢复
        V2AppRuntime.resetForTests();
        const restarted = V2AppRuntime.createForTests({ storage });
        assert.equal(restarted.progression.getTotalCoins(), 270);
        assert.equal(restarted.progression.isFirstClearClaimed('level-01'), true);
        assert.equal(restarted.progression.getLevelStars('level-01'), 3);
        assert.equal(restarted.save.getData().statistics.totalWins, 3);
        const raw = JSON.parse(storage.getItem(V2_SAVE_KEY) as string);
        assert.deepEqual(raw, restarted.save.getData());
        void createDefaultV2Save;
    });

    it('关闭首通奖励开关时只记录通关，不领取首通（G4 仍发重复通关/三星/Boss 首杀）', () => {
        const runtime = V2AppRuntime.createForTests({ storage: createMemoryStorage() });
        const r = settleBattleResult(baseInput(), {
            progression: runtime.progression,
            save: runtime.save,
            levelConfig: { id: 'level-01', order: 1 },
            grantFirstClearReward: false,
        });
        // G4 level-01：重复通关 40 + 三星 30 + Boss 首杀 20 = 90（不含首通 100）
        assert.equal(r.rewardCoins, 90);
        assert.equal(r.firstClearRewardGranted, false);
        assert.equal(runtime.progression.isFirstClearClaimed('level-01'), false);
        assert.equal(runtime.progression.getTotalCoins(), 90);
    });
});
