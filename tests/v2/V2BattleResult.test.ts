import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    buildBattleResult,
    computeBattleStars,
    formatBattleResultSummary,
    getLevelStarThresholds,
    starsLabel,
} from '../../assets/scripts/v2/battle/V2BattleResult';
import { V2_STAR_THRESHOLDS } from '../../assets/scripts/v2/config/V2GameConfig';

const stats = (livesRemaining: number, maxLives = 5) => ({
    kills: 40,
    leaks: maxLives - livesRemaining,
    waveReached: 8,
    durationSec: 61.5,
    livesRemaining,
    maxLives,
    bossDefeated: true,
    battleGold: 120,
});

describe('v2 G2 V2BattleResult 星级与结果', () => {
    it('失败恒为 0 星；胜利按剩余生命比例 1~3 星', () => {
        assert.equal(computeBattleStars(false, 5, 5), 0);
        assert.equal(computeBattleStars(false, 0, 5), 0);
        assert.equal(computeBattleStars(true, 5, 5), 3);
        assert.equal(computeBattleStars(true, 4, 5), 3);
        assert.equal(computeBattleStars(true, 3, 5), 2);
        assert.equal(computeBattleStars(true, 2, 5), 2);
        assert.equal(computeBattleStars(true, 1, 5), 1);
        assert.equal(computeBattleStars(true, 4, 6), 2); // 66%
        assert.equal(computeBattleStars(true, 5, 6), 3); // 83%
        assert.equal(
            computeBattleStars(true, 5, 5, { twoStarLifeRatio: 0.5, threeStarLifeRatio: 0.9 }),
            3,
        );
        assert.equal(
            computeBattleStars(true, 4, 5, { twoStarLifeRatio: 0.5, threeStarLifeRatio: 0.95 }),
            2,
        );
        assert.deepEqual(getLevelStarThresholds(), V2_STAR_THRESHOLDS);
        assert.deepEqual(getLevelStarThresholds({ starThresholds: { twoStarLifeRatio: 0.3, threeStarLifeRatio: 0.7 } }), {
            twoStarLifeRatio: 0.3,
            threeStarLifeRatio: 0.7,
        });
    });

    it('buildBattleResult 生成完整结果字段，阈值可覆盖', () => {
        const victory = buildBattleResult({
            levelId: 'level-01',
            levelOrder: 1,
            victory: true,
            stats: stats(4),
            waveCount: 8,
            rewardCoins: 0,
        });
        assert.equal(victory.stars, 3);
        assert.equal(victory.victory, true);
        assert.equal(victory.kills, 40);
        assert.equal(victory.waveReached, 8);
        assert.equal(victory.bossDefeated, true);
        assert.equal(victory.saved, false);
        assert.equal(victory.rewardCoins, 0);

        const defeat = buildBattleResult({
            levelId: 'level-02',
            levelOrder: 2,
            victory: false,
            stats: { ...stats(0), bossDefeated: false, waveReached: 4 },
            waveCount: 8,
        });
        assert.equal(defeat.stars, 0);
        assert.equal(defeat.waveReached, 4);
        assert.equal(defeat.bossDefeated, false);

        // 关卡阈值覆盖（0.9 三星 → 4/5=80% 只有 2 星）
        const strict = buildBattleResult(
            { levelId: 'level-01', levelOrder: 1, victory: true, stats: stats(4), waveCount: 8 },
            { twoStarLifeRatio: 0.4, threeStarLifeRatio: 0.9 },
        );
        assert.equal(strict.stars, 2);
    });

    it('星级文案与摘要', () => {
        assert.equal(starsLabel(3), '★★★');
        assert.equal(starsLabel(2), '★★☆');
        assert.equal(starsLabel(1), '★☆☆');
        assert.equal(starsLabel(0), '☆☆☆');
        const win = buildBattleResult({ levelId: 'level-01', levelOrder: 1, victory: true, stats: stats(5), waveCount: 8 });
        const winText = formatBattleResultSummary(win);
        assert.match(winText, /胜利/);
        assert.match(winText, /★★★/);
        assert.match(winText, /第 1 关/);
        const lose = buildBattleResult({
            levelId: 'level-01',
            levelOrder: 1,
            victory: false,
            stats: { ...stats(0), waveReached: 3 },
            waveCount: 8,
        });
        const loseText = formatBattleResultSummary(lose);
        assert.match(loseText, /失败/);
        assert.match(loseText, /到达第 3 波/);
    });
});
