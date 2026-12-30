/**
 * v2 正式版全局配置（G0 产品契约）。
 *
 * 本文件只定义正式版的结构与常量，不接入任何正式入口，不修改 V2FeatureFlags 默认值，
 * 也不影响 F 阶段实验参数（assets/scripts/v2playtest/V2PlaytestEconomy.ts）。
 */

export const V2_DESIGN_WIDTH = 960;
export const V2_DESIGN_HEIGHT = 640;

export type V2RuntimeMode = 'playtest' | 'production';

export interface V2RuntimeConfig {
    mode: V2RuntimeMode;
    /** 关卡 id，例如 'level-01'；playtest 模式可为 'playtest' */
    levelId: string;
    seed: number;
}

export const V2_DEFAULT_RUNTIME_CONFIG: Readonly<V2RuntimeConfig> = Object.freeze({
    mode: 'playtest',
    levelId: 'playtest',
    seed: 20261230,
});

/** 正式版固定规则（G 阶段产品基线，不随关卡变化） */
export const V2_PRODUCTION_RULES = Object.freeze({
    /** 首发正式关卡数量 */
    levelCount: 6,
    /** 每关波次数（最后一波为 Boss 波） */
    wavesPerLevel: 8,
    /** 固定部署槽位数 */
    slotCount: 3,
    /** 每轮招募选项数（三选一） */
    recruitOptionCount: 3,
    /** 开放炮塔类型（scatter 首发暂缓） */
    allowedTowerTypes: ['rapid', 'heavy'] as const,
    /** 炮塔最高等级 */
    maxTowerLevel: 3 as const,
    /** 初始基地生命 */
    initialLives: 5,
    /** 首发不做无尽模式 */
    endless: false,
    /** 正式模式不保留镜面反射、旧技能三选一、连击 */
    mirrorEnabled: false,
    legacySkillsEnabled: false,
    comboEnabled: false,
});

/** 三星评价阈值：完成关卡后按基地剩余生命比例判定（二星 >= 40%，三星 >= 80%） */
export const V2_STAR_THRESHOLDS = Object.freeze({
    twoStarLifeRatio: 0.4,
    threeStarLifeRatio: 0.8,
});

export function computeV2StarRating(
    livesRemaining: number,
    maxLives: number,
    thresholds: { twoStarLifeRatio: number; threeStarLifeRatio: number } = V2_STAR_THRESHOLDS,
): 0 | 1 | 2 | 3 {
    if (maxLives <= 0 || livesRemaining <= 0) {
        return 0;
    }
    const ratio = livesRemaining / maxLives;
    if (ratio >= thresholds.threeStarLifeRatio) {
        return 3;
    }
    if (ratio >= thresholds.twoStarLifeRatio) {
        return 2;
    }
    return 1;
}

/** 场景名常量（G1/G2 使用；G0 仅定义名称） */
export const V2_SCENES = Object.freeze({
    main: 'V2Main',
    levelSelect: 'V2LevelSelect',
    battle: 'V2Battle',
    playtest: 'V2Playtest',
});
