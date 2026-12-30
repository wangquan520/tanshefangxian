/**
 * v2 正式版经济配置（G0 产品契约）。
 *
 * 数值沿用 F 阶段验证过的基本框架（120 / 30 / 10），但明确标记为“正式版初始值”，
 * 需要在 G4 通过多种子模拟与完整关卡验证后才能确认。
 * 不写入 GameConfig / TowerConfig / 正式关卡配置，不影响 F 实验参数。
 */

export interface V2EconomyConfig {
    /** 开局能量 */
    initialEnergy: number;
    /** 每波清空后获得的能量 */
    waveIncome: number;
    /** 合成费用 */
    mergeCost: number;
    /** 每轮招募选项数量（三选一） */
    recruitOptionCount: number;
    /** 招募费用（按炮塔类型） */
    recruitCosts: Readonly<Record<'rapid' | 'heavy', number>>;
    /** 开放类型 */
    allowedTowerTypes: readonly ('rapid' | 'heavy')[];
    /** 初始库存数量（由关卡配置决定，默认 0） */
    initialInventory: number;
    /** 最高等级 */
    maxTowerLevel: 3;
}

export const V2_ECONOMY_CONFIG: V2EconomyConfig = Object.freeze({
    initialEnergy: 120,
    waveIncome: 30,
    mergeCost: 10,
    recruitOptionCount: 3,
    recruitCosts: Object.freeze({ rapid: 30, heavy: 40 }),
    allowedTowerTypes: ['rapid', 'heavy'] as const,
    initialInventory: 0,
    maxTowerLevel: 3 as const,
});

/** 永久成长：每项最多 5 级；金币价格由成长配置统一管理（G1 定稿，见下方价格表） */
export const V2_PERMANENT_UPGRADE_MAX_LEVEL = 5;

export const V2_PERMANENT_UPGRADE_EFFECTS = Object.freeze({
    /** 初始能量每级 +10 */
    startingEnergyPerLevel: 10,
    /** 炮塔攻击每级 +5%（0.05） */
    towerDamageBonusPerLevel: 0.05,
    /** 基地生命每级 +1 */
    baseHealthPerLevel: 1,
});

export interface V2PermanentUpgradeCosts {
    startingEnergy: readonly number[];
    towerDamage: readonly number[];
    baseHealth: readonly number[];
}

/**
 * 永久成长正式价格表（G1 定稿）。
 *
 * 数组下标 = 下一级的等级（0→1 用 [0]），每项 5 级总价：
 *  - startingEnergy：50 / 100 / 200 / 400 / 800，合计 1550
 *  - towerDamage：60 / 120 / 240 / 480 / 960，合计 1860
 *  - baseHealth：70 / 140 / 280 / 560 / 1120，合计 2170
 * 三项全部满级合计 5580 金币。G1 不允许随意修改；G4 依据关卡奖励、消耗与通关数据再验证。
 */
export const V2_PERMANENT_UPGRADE_COSTS: V2PermanentUpgradeCosts = Object.freeze({
    startingEnergy: [50, 100, 200, 400, 800] as const,
    towerDamage: [60, 120, 240, 480, 960] as const,
    baseHealth: [70, 140, 280, 560, 1120] as const,
});

/** 激励广告：每局最多复活一次，复活恢复有限基地生命 */
export const V2_REVIVE_RULE = Object.freeze({
    maxRevivesPerRun: 1,
    reviveLives: 2,
});

/** 关卡奖励配置（G4 定稿初始平衡基线；允许通过模拟调整） */
export interface V2LevelReward {
    /** 首通奖励（每关仅一次） */
    firstClearCoins: number;
    /** 重复通关奖励（每次成功结算发放） */
    repeatClearCoins: number;
    /** 首次获得三星额外奖励（每关仅一次） */
    threeStarBonusCoins: number;
    /** 首次击败 Boss 奖励（每关仅一次） */
    firstBossKillCoins: number;
}

/** G4 六关奖励表（单位：金币） */
export const V2_LEVEL_REWARDS: Readonly<Record<string, V2LevelReward>> = Object.freeze({
    'level-01': Object.freeze({ firstClearCoins: 100, repeatClearCoins: 40, threeStarBonusCoins: 30, firstBossKillCoins: 20 }),
    'level-02': Object.freeze({ firstClearCoins: 130, repeatClearCoins: 50, threeStarBonusCoins: 40, firstBossKillCoins: 25 }),
    'level-03': Object.freeze({ firstClearCoins: 160, repeatClearCoins: 60, threeStarBonusCoins: 50, firstBossKillCoins: 30 }),
    'level-04': Object.freeze({ firstClearCoins: 190, repeatClearCoins: 70, threeStarBonusCoins: 60, firstBossKillCoins: 35 }),
    'level-05': Object.freeze({ firstClearCoins: 230, repeatClearCoins: 85, threeStarBonusCoins: 75, firstBossKillCoins: 40 }),
    'level-06': Object.freeze({ firstClearCoins: 280, repeatClearCoins: 100, threeStarBonusCoins: 90, firstBossKillCoins: 50 }),
});

/** 读取关卡奖励配置；未知关卡返回全 0 */
export function getV2LevelReward(levelId: string): V2LevelReward {
    const r = V2_LEVEL_REWARDS[levelId];
    return r ? { ...r } : { firstClearCoins: 0, repeatClearCoins: 0, threeStarBonusCoins: 0, firstBossKillCoins: 0 };
}

/** 胜利广告额外金币比例：基础金币奖励（本次胜利结算发放的奖励总额）的 50% */
export const V2_AD_GOLD_DOUBLE_RATIO = 0.5;
