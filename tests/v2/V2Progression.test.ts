import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { V2SaveAdapter } from '../../assets/scripts/v2/adapters/V2SaveAdapter';
import { createMemoryStorage, SAVE_KEY } from '../../assets/scripts/progression/SaveManager';
import { V2_SAVE_KEY } from '../../assets/scripts/v2/config/V2SaveSchema';
import {
    V2_FIRST_CLEAR_REWARD_COINS,
    V2_LEVEL_IDS,
    getV2FirstClearReward,
    getV2LevelThemeById,
    getV2LevelThemeByOrder,
} from '../../assets/scripts/v2/config/V2LevelConfig';
import { V2Progression } from '../../assets/scripts/v2/progression/V2Progression';

function freshProgression(initial?: Record<string, string>): { progression: V2Progression; storage: ReturnType<typeof createMemoryStorage> } {
    const storage = createMemoryStorage(initial);
    const progression = new V2Progression(new V2SaveAdapter(storage));
    return { progression, storage };
}

describe('v2 G1 V2Progression', () => {
    it('初始状态：0 金币、仅第 1 关解锁、无星级、无首通', () => {
        const { progression } = freshProgression();
        assert.equal(progression.getTotalCoins(), 0);
        assert.equal(progression.getUnlockedLevelOrder(), 1);
        assert.equal(progression.getUnlockedLevelId(), 'level-01');
        assert.equal(progression.isLevelUnlocked('level-01'), true);
        assert.equal(progression.isLevelUnlocked('level-02'), false);
        const summaries = progression.getLevelSummaries();
        assert.equal(summaries.length, 6);
        assert.deepEqual(summaries.map((s) => s.id), [...V2_LEVEL_IDS]);
        assert.equal(summaries[0].unlocked, true);
        assert.equal(summaries[1].unlocked, false);
        for (const s of summaries) {
            assert.equal(s.stars, 0);
            assert.equal(s.cleared, false);
            assert.equal(s.firstClearClaimed, false);
        }
    });

    it('completeLevel：记录星级（历史最高）、发放通关奖励、解锁下一关', () => {
        const { progression } = freshProgression();
        const result = progression.completeLevel('level-01', 2, 120);
        assert.equal(result.ok, true);
        assert.equal(result.stars, 2);
        assert.equal(result.rewardCoins, 120);
        assert.equal(result.unlockedLevelId, 'level-02');
        assert.equal(progression.getTotalCoins(), 120);
        assert.equal(progression.getLevelStars('level-01'), 2);
        assert.equal(progression.getUnlockedLevelOrder(), 2);
        assert.equal(progression.isLevelUnlocked('level-02'), true);
        assert.equal(progression.isLevelUnlocked('level-03'), false);

        // 低星通关不降低历史最高星级
        const replay = progression.completeLevel('level-01', 1, 0);
        assert.equal(replay.ok, true);
        assert.equal(replay.stars, 2);
        assert.equal(progression.getLevelStars('level-01'), 2);
        assert.equal(progression.getTotalCoins(), 120);

        // 高星覆盖
        const better = progression.completeLevel('level-01', 3, 0);
        assert.equal(better.stars, 3);
        assert.equal(progression.getLevelStars('level-01'), 3);
    });

    it('最后一关通关不会解锁第七关', () => {
        const { progression } = freshProgression();
        for (let i = 0; i < 5; i++) {
            const r = progression.completeLevel(V2_LEVEL_IDS[i], 3, 0);
            assert.equal(r.ok, true);
        }
        assert.equal(progression.getUnlockedLevelOrder(), 6);
        const last = progression.completeLevel('level-06', 3, 0);
        assert.equal(last.ok, true);
        assert.equal(last.unlockedLevelId, null);
        assert.equal(progression.getUnlockedLevelOrder(), 6);
        assert.equal(progression.isLevelUnlocked('level-07'), false);
        assert.equal(progression.getLevelSummaries().length, 6);
    });

    it('completeLevel 校验非法参数且不改存档', () => {
        const { progression } = freshProgression();
        assert.equal(progression.completeLevel('level-99', 3, 100).reason, 'invalid-level');
        assert.equal(progression.completeLevel('level-01', 4, 100).reason, 'invalid-stars');
        assert.equal(progression.completeLevel('level-01', -1, 100).reason, 'invalid-stars');
        assert.equal(progression.completeLevel('level-01', 1.5, 100).reason, 'invalid-stars');
        assert.equal(progression.completeLevel('level-01', 3, -1).reason, 'invalid-reward');
        assert.equal(progression.completeLevel('level-01', 3, NaN).reason, 'invalid-reward');
        assert.equal(progression.getTotalCoins(), 0);
        assert.equal(progression.getLevelStars('level-01'), 0);
        assert.equal(progression.getUnlockedLevelOrder(), 1);
    });

    it('首通奖励：仅通关后且只能领取一次，防止重复领取', () => {
        const { progression } = freshProgression();
        // 未通关不能领取
        assert.equal(progression.claimFirstClearReward('level-01'), false);
        assert.equal(progression.claimFirstClearReward('level-99'), false);
        assert.equal(progression.getTotalCoins(), 0);

        const first = progression.completeLevel('level-01', 3, 0);
        assert.equal(first.ok, true);
        assert.equal(progression.isFirstClearClaimed('level-01'), false);
        assert.equal(progression.getTotalCoins(), 0);

        const reward = getV2FirstClearReward('level-01');
        assert.equal(reward, 100);
        assert.equal(progression.claimFirstClearReward('level-01'), true);
        assert.equal(progression.getTotalCoins(), 100);
        assert.equal(progression.isFirstClearClaimed('level-01'), true);

        // 重复领取失败且不加钱
        assert.equal(progression.claimFirstClearReward('level-01'), false);
        assert.equal(progression.getTotalCoins(), 100);

        // 重复通关不重复发放首通奖励
        progression.completeLevel('level-01', 3, 0);
        assert.equal(progression.getTotalCoins(), 100);
        assert.equal(progression.claimFirstClearReward('level-01'), false);
        assert.equal(progression.getTotalCoins(), 100);

        // 奖励表与关卡配置一致（G4 正式奖励表，V2_LEVEL_REWARDS.firstClearCoins）
        assert.deepEqual(V2_FIRST_CLEAR_REWARD_COINS, {
            'level-01': 100,
            'level-02': 130,
            'level-03': 160,
            'level-04': 190,
            'level-05': 230,
            'level-06': 280,
        });
        assert.equal(getV2LevelThemeById('level-02')?.order, 2);
        assert.equal(getV2LevelThemeByOrder(6)?.id, 'level-06');
    });

    it('completeLevel 与 claimFirstClearReward 语义分离；v1 存档不被触碰', () => {
        const v1Raw = JSON.stringify({ version: 1, gold: 777, clearedLevels: [1, 2, 3] });
        const { progression, storage } = freshProgression({ [SAVE_KEY]: v1Raw });
        progression.completeLevel('level-01', 3, 50);
        assert.equal(progression.isFirstClearClaimed('level-01'), false);
        assert.equal(progression.getTotalCoins(), 50);
        assert.equal(progression.claimFirstClearReward('level-01'), true);
        assert.equal(progression.getTotalCoins(), 150);
        assert.equal(storage.getItem(SAVE_KEY), v1Raw);
        const v2Raw = JSON.parse(storage.getItem(V2_SAVE_KEY) as string);
        assert.equal(v2Raw.totalCoins, 150);
        assert.deepEqual(v2Raw.levelStars, { 'level-01': 3 });
        assert.deepEqual(v2Raw.firstClearClaimed, ['level-01']);
        assert.equal(v2Raw.unlockedLevel, 2);
    });

    it('getUnlockedLevelIds 与 addCoinsForReward', () => {
        const { progression } = freshProgression();
        assert.deepEqual(progression.getUnlockedLevelIds(), ['level-01']);
        progression.completeLevel('level-01', 1, 0);
        progression.completeLevel('level-02', 1, 0);
        assert.deepEqual(progression.getUnlockedLevelIds(), ['level-01', 'level-02', 'level-03']);

        assert.equal(progression.addCoinsForReward(60), true);
        assert.equal(progression.getTotalCoins(), 60);
        assert.equal(progression.addCoinsForReward(0), false);
        assert.equal(progression.addCoinsForReward(-10), false);
        assert.equal(progression.getTotalCoins(), 60);
    });

    it('存储写入失败时 completeLevel/claimFirstClearReward 回滚内存状态', () => {
        const storage = createMemoryStorage();
        const adapter = new V2SaveAdapter(storage);
        const progression = new V2Progression(adapter);
        // 模拟存储写入失败
        const originalSetItem = storage.setItem;
        storage.setItem = () => {
            throw new Error('quota exceeded');
        };
        const failed = progression.completeLevel('level-01', 3, 100);
        assert.equal(failed.ok, false);
        assert.equal(failed.reason, 'save-failed');
        assert.equal(progression.getTotalCoins(), 0);
        assert.equal(progression.getLevelStars('level-01'), 0);
        assert.equal(progression.getUnlockedLevelOrder(), 1);

        storage.setItem = originalSetItem;
        assert.equal(progression.completeLevel('level-01', 3, 0).ok, true);
        storage.setItem = () => {
            throw new Error('quota exceeded');
        };
        assert.equal(progression.claimFirstClearReward('level-01'), false);
        assert.equal(progression.getTotalCoins(), 0);
        assert.equal(progression.isFirstClearClaimed('level-01'), false);
    });
});
