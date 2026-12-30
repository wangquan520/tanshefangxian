/**
 * v2 战斗结算结果工具（G2）。
 *
 * 纯 TS，不依赖 'cc'。负责星级计算、结算结构生成与结果摘要文案；
 * 存档写入由 V2BattleSettlement（或 V2BattleController）调用 V2Progression 完成。
 */

import { V2_STAR_THRESHOLDS, computeV2StarRating } from '../config/V2GameConfig';
import type { V2BattleLevelConfig, V2BattleResult, V2BattleStats } from './V2BattleTypes';

export interface V2BattleResultInput {
    levelId: string;
    levelOrder: number;
    victory: boolean;
    stats: V2BattleStats;
    waveCount: number;
    rewardCoins?: number;
    firstClearRewardGranted?: boolean;
    saved?: boolean;
    saveError?: string;
}

/** 根据胜负与剩余生命计算星级：失败 0 星；胜利 1~3 星（阈值可被关卡覆盖） */
export function computeBattleStars(
    victory: boolean,
    livesRemaining: number,
    maxLives: number,
    thresholds?: { twoStarLifeRatio: number; threeStarLifeRatio: number },
): number {
    if (!victory) {
        return 0;
    }
    return computeV2StarRating(livesRemaining, maxLives, thresholds);
}

/** 从关卡配置读取星级阈值 */
export function getLevelStarThresholds(
    config?: Pick<V2BattleLevelConfig, 'starThresholds'> | null,
): { twoStarLifeRatio: number; threeStarLifeRatio: number } {
    return config?.starThresholds ?? V2_STAR_THRESHOLDS;
}

/** 生成战斗结果对象 */
export function buildBattleResult(
    input: V2BattleResultInput,
    thresholds?: { twoStarLifeRatio: number; threeStarLifeRatio: number },
): V2BattleResult {
    const stars = computeBattleStars(
        input.victory,
        input.stats.livesRemaining,
        input.stats.maxLives,
        thresholds,
    );
    return {
        levelId: input.levelId,
        levelOrder: input.levelOrder,
        victory: input.victory,
        stars,
        kills: input.stats.kills,
        leaks: input.stats.leaks,
        waveReached: input.stats.waveReached,
        waveCount: input.waveCount,
        durationSec: input.stats.durationSec,
        livesRemaining: input.stats.livesRemaining,
        maxLives: input.stats.maxLives,
        bossDefeated: input.stats.bossDefeated,
        battleGold: input.stats.battleGold,
        rewardCoins: input.rewardCoins ?? 0,
        firstClearRewardGranted: input.firstClearRewardGranted ?? false,
        saved: input.saved ?? false,
        saveError: input.saveError,
    };
}

/** 星级文案（★★★ / ★★☆ ...） */
export function starsLabel(stars: number): string {
    const s = Math.max(0, Math.min(3, Math.floor(stars)));
    return '★'.repeat(s) + '☆'.repeat(3 - s);
}

/** 结算结果两行摘要（供 UI 展示） */
export function formatBattleResultSummary(result: V2BattleResult): string {
    const title = result.victory ? '胜利' : '失败';
    const detail = result.victory
        ? `${starsLabel(result.stars)} 第 ${result.levelOrder} 关  ${result.kills} 击杀 · 剩余生命 ${result.livesRemaining}/${result.maxLives}`
        : `第 ${result.levelOrder} 关 到达第 ${result.waveReached} 波 · 漏怪 ${result.leaks}`;
    return `${title}\n${detail}`;
}
