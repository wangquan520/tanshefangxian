/**
 * v2 正式关卡配置结构（G0 产品契约）。
 *
 * G0 只定义关卡数据结构与 6 关的框架（主题/名称/解锁顺序/星级阈值引用），
 * 具体敌人波次与数值在 G4 阶段依据模拟结果填写。
 */
import type { EnemyType } from '../../core/ConfigManager';
import { V2_PRODUCTION_RULES, V2_STAR_THRESHOLDS } from './V2GameConfig';
import type { V2LevelReward } from './V2EconomyConfig';

export interface V2WaveSpawn {
    type: EnemyType;
    count: number;
    /** 首个敌人相对波次开始的延迟（秒） */
    startDelaySec?: number;
    /** 同类型敌人之间的出生间隔（秒） */
    intervalSec?: number;
}

export interface V2WaveConfig {
    /** 1-based 波次序号 */
    wave: number;
    spawns: readonly V2WaveSpawn[];
    /** 是否为 Boss 波（每关最后一波） */
    isBossWave?: boolean;
    bossType?: EnemyType;
    bossCount?: number;
}

export interface V2LevelConfig {
    /** 关卡 id，例如 'level-01' */
    id: string;
    /** 1-based 关卡序号 */
    order: number;
    name: string;
    theme: string;
    /** 敌人生命倍率（1 = 标准） */
    enemyHpScale: number;
    /** 敌人速度倍率（1 = 标准） */
    enemySpeedScale: number;
    /** 每波之间的基础间隔（秒） */
    waveIntervalSec: number;
    /** 初始能量（覆盖全局默认时填写） */
    initialEnergy?: number;
    /** 建筑生命（不填用全局 5） */
    lives?: number;
    /** 8 波配置，最后一波为 Boss */
    waves: readonly V2WaveConfig[];
    /** 星级阈值（不填用全局） */
    starThresholds?: { twoStarLifeRatio: number; threeStarLifeRatio: number };
    reward: V2LevelReward;
}

export interface V2LevelSummary {
    id: string;
    order: number;
    name: string;
    theme: string;
    unlocked: boolean;
    stars: number;
}

export const V2_LEVEL_IDS = [
    'level-01',
    'level-02',
    'level-03',
    'level-04',
    'level-05',
    'level-06',
] as const;

/** 首发 6 关的主题框架（具体波次在 G4 填写） */
export const V2_LEVEL_THEMES: ReadonlyArray<{ id: string; order: number; name: string; theme: string }> = Object.freeze([
    { id: 'level-01', order: 1, name: '初始防线', theme: '基础招募、部署、合成教学' },
    { id: 'level-02', order: 2, name: '机械通道', theme: '增加普通敌人数量' },
    { id: 'level-03', order: 3, name: '能量废墟', theme: '增加高生命敌人' },
    { id: 'level-04', order: 4, name: '钢铁基地', theme: '增加快速敌人' },
    { id: 'level-05', order: 5, name: '核心区域', theme: '多类型敌人混合' },
    { id: 'level-06', order: 6, name: '最终防线', theme: '高压力组合与最终 Boss' },
]);

export function getV2StarThresholds(level?: Pick<V2LevelConfig, 'starThresholds'>): {
    twoStarLifeRatio: number;
    threeStarLifeRatio: number;
} {
    return level?.starThresholds ?? V2_STAR_THRESHOLDS;
}

/**
 * 六关首通奖励（G1 临时测试数据，用于验证成长与进度闭环；不是 G4 最终经济平衡结论）。
 * 按关卡 id 映射金币数量。
 */
export const V2_FIRST_CLEAR_REWARD_COINS: Readonly<Record<string, number>> = Object.freeze({
    'level-01': 100,
    'level-02': 150,
    'level-03': 200,
    'level-04': 250,
    'level-05': 300,
    'level-06': 350,
});

/** 读取关卡首通奖励；未知关卡返回 0 */
export function getV2FirstClearReward(levelId: string): number {
    const value = V2_FIRST_CLEAR_REWARD_COINS[levelId];
    return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/** 按关卡 id 读取主题框架信息 */
export function getV2LevelThemeById(levelId: string): { id: string; order: number; name: string; theme: string } | null {
    const found = V2_LEVEL_THEMES.find((t) => t.id === levelId);
    return found ? { ...found } : null;
}

/** 按关卡序号读取主题框架信息 */
export function getV2LevelThemeByOrder(order: number): { id: string; order: number; name: string; theme: string } | null {
    const found = V2_LEVEL_THEMES.find((t) => t.order === order);
    return found ? { ...found } : null;
}

/** 关卡是否解锁：第 1 关始终解锁，其余需要上一关通关 */
export function isV2LevelUnlocked(levelOrder: number, unlockedLevel: number): boolean {
    if (!Number.isInteger(levelOrder) || levelOrder < 1 || levelOrder > V2_PRODUCTION_RULES.levelCount) {
        return false;
    }
    return levelOrder <= Math.max(1, unlockedLevel);
}
