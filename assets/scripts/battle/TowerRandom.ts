/**
 * v2 招募随机数。
 *
 * 与战斗暴击、技能、敌人出生等随机流隔离；调用方必须注入固定种子或可复现 RNG。
 * 不使用 Math.random，避免测试结果随运行环境变化。
 */

export interface TowerRng {
    next(): number;
    getState(): number;
}

/** Mulberry32：32 位状态、确定性、无外部依赖。 */
export function createTowerRng(seed: number): TowerRng {
    let state = (Number.isFinite(seed) ? Math.trunc(seed) : 0) >>> 0;

    return {
        next(): number {
            state = (state + 0x6d2b79f5) | 0;
            let t = Math.imul(state ^ (state >>> 15), 1 | state);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        },
        getState(): number {
            return state >>> 0;
        },
    };
}

export function pickRandomTowerIndex(rng: TowerRng, count: number): number {
    if (!Number.isInteger(count) || count <= 0) {
        throw new RangeError('随机选项数量必须是正整数。');
    }
    return Math.min(count - 1, Math.floor(rng.next() * count));
}
