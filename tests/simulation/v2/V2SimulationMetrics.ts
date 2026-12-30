/**
 * G4 自动模拟指标与聚合统计。
 */

export interface V2SimulationRunResult {
    levelId: string;
    seed: number;
    build: string;
    playStyle: string;
    victory: boolean;
    stars: number;
    livesRemaining: number;
    maxLives: number;
    kills: number;
    leaks: number;
    waveReached: number;
    durationSec: number;
    battleGold: number;
    rewardCoins: number;
    bossDefeated: boolean;
    /** 招募次数（成功 chooseOffer） */
    recruits: number;
    /** 合成次数（成功 confirmMerge） */
    merges: number;
    /** 刷新次数（generateOffers 成功） */
    refreshes: number;
    /** 最终能量剩余 */
    energyLeft: number;
    /** 各炮塔类型伤害占比（来自 TowerCombatStatsCollector） */
    damageByType: Record<string, number>;
    /** 各类型敌人漏怪数（来自统计收集器 leaksByWave） */
    leaksByEnemyType: Record<string, number>;
    /** 玩家金币消耗（局内能量消耗估算：招募费用 + 合成费用） */
    energySpent: number;
}

export interface V2SimulationAggregate {
    levelId: string;
    build: string;
    runs: number;
    winRate: number;
    avgStars: number;
    avgLivesRemaining: number;
    avgLeaks: number;
    avgDurationSec: number;
    avgRewardCoins: number;
    avgBattleGold: number;
    avgRecruits: number;
    avgMerges: number;
    avgRefreshes: number;
    avgEnergyLeft: number;
    avgEnergySpent: number;
    bossKillRate: number;
    avgDamageShare: Record<string, number>;
    avgLeaksByEnemyType: Record<string, number>;
}

export function aggregateSimulationResults(results: readonly V2SimulationRunResult[]): V2SimulationAggregate {
    const n = results.length;
    const sum = (fn: (r: V2SimulationRunResult) => number): number => results.reduce((a, r) => a + fn(r), 0);
    const avg = (fn: (r: V2SimulationRunResult) => number): number => (n === 0 ? 0 : sum(fn) / n);
    const damageTotals: Record<string, number> = {};
    const leakTotals: Record<string, number> = {};
    for (const r of results) {
        for (const [k, v] of Object.entries(r.damageByType)) {
            damageTotals[k] = (damageTotals[k] ?? 0) + v;
        }
        for (const [k, v] of Object.entries(r.leaksByEnemyType)) {
            leakTotals[k] = (leakTotals[k] ?? 0) + v;
        }
    }
    const totalDamage = Object.values(damageTotals).reduce((a, b) => a + b, 0);
    const avgDamageShare: Record<string, number> = {};
    for (const [k, v] of Object.entries(damageTotals)) {
        avgDamageShare[k] = totalDamage > 0 ? v / totalDamage : 0;
    }
    const avgLeaksByEnemyType: Record<string, number> = {};
    for (const [k, v] of Object.entries(leakTotals)) {
        avgLeaksByEnemyType[k] = n > 0 ? v / n : 0;
    }
    return {
        levelId: results[0]?.levelId ?? '',
        build: results[0]?.build ?? '',
        runs: n,
        winRate: avg((r) => (r.victory ? 1 : 0)),
        avgStars: avg((r) => r.stars),
        avgLivesRemaining: avg((r) => r.livesRemaining),
        avgLeaks: avg((r) => r.leaks),
        avgDurationSec: avg((r) => r.durationSec),
        avgRewardCoins: avg((r) => r.rewardCoins),
        avgBattleGold: avg((r) => r.battleGold),
        avgRecruits: avg((r) => r.recruits),
        avgMerges: avg((r) => r.merges),
        avgRefreshes: avg((r) => r.refreshes),
        avgEnergyLeft: avg((r) => r.energyLeft),
        avgEnergySpent: avg((r) => r.energySpent),
        bossKillRate: avg((r) => (r.bossDefeated ? 1 : 0)),
        avgDamageShare,
        avgLeaksByEnemyType,
    };
}
