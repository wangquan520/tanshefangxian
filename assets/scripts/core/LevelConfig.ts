/**
 * LevelConfig —— 5 个关卡的波次配置（纯 TS，不依赖 'cc'）
 *
 * 对应 sign.md 第六章「关卡和难度设计」：
 *  - 第 1 关：普通怪为主（教学）；
 *  - 第 2 关：快速怪为主；
 *  - 第 3 关：重甲怪为主；
 *  - 第 4 关：混合敌人；
 *  - 第 5 关：Boss 关（Boss 血量倍率更高）。
 * 每关 10 波：前 3 波简单，中间逐步加量，第 10 波出现 1 个 Boss（含少量护卫）。
 * 难度增长主要靠数量、出兵间隔、血量倍率 hpScale、速度倍率 speedScale 以及特殊怪比例，
 * 而非单纯堆血量（sign.md 六）。
 *
 * 约定：
 *  - level 从 1 开始；hpScale 1.0 表示 monster.hp 原值；
 *  - hpScale 第 1 关从 1.0 起，每关 +0.25（即 1.0 / 1.25 / 1.5 / 1.75 / 2.0）；
 *  - interval / delay 单位为秒；delay 为该 spawn 组相对本波开始的延迟。
 */

import { GameConfig, LEVEL_COUNT, type EnemyType } from './ConfigManager';

/** 单个出兵组定义 */
export interface SpawnGroupDef {
    /** 怪物类型 */
    type: EnemyType;
    /** 数量 */
    count: number;
    /** 同组相邻两只怪物的出生间隔（秒） */
    interval: number;
    /** 本组相对波次开始的延迟（秒） */
    delay: number;
}

/** 单波定义 */
export interface WaveDef {
    /** 波次序号（1-based） */
    waveIndex: number;
    /** 出兵组列表 */
    spawns: SpawnGroupDef[];
    /**
     * 生命倍率（乘在怪物基础生命上）。
     * 注意：常规波为「关卡基数 × (1 + 0.04×(波次-1))」随波次递增；
     * Boss 波（第 10 波）使用独立的「关卡基数 × 关卡专属 bossHpScale」，不遵循波内递增约定，
     * 因此某些关卡 Boss 波的 hpScale 数值可能低于第 9 波（属已知设计：Boss 波靠单体高血量而非全体加血）。
     * 各波「怪物总血量（hpScale × Σ 数量 × 基础血量）」不保证严格递增。
     */
    hpScale: number;
    /** 速度倍率（乘在怪物基础速度上）；Boss 波不按波内递增，只保留关卡基数 */
    speedScale: number;
}

/** 单关配置 */
export interface LevelConfig {
    /** 关卡编号（1~5） */
    level: number;
    /** 关卡名称 */
    name: string;
    /** 简介（用于关卡选择界面） */
    desc: string;
    /** 本关 10 波的定义 */
    waves: WaveDef[];
}

/** 每关 10 波 */
export const WAVES_PER_LEVEL: number = GameConfig.wave.totalWavesPerLevel;

/** Boss 所在波次（每关最后一波） */
export const BOSS_WAVE_INDEX: number = WAVES_PER_LEVEL;

/** 第 1 关基础生命倍率，以及每关递增步长 */
const BASE_HP_SCALE = 1.0;
const HP_SCALE_PER_LEVEL = 0.25;

/** 关卡元信息 */
interface LevelMeta {
    name: string;
    desc: string;
    /** 本关主导怪种（前 3 波与中间波以它为主） */
    main: EnemyType;
    /** 本关第 10 波 Boss 的基础血量倍率（在第 5 关额外加成，体现 Boss 关） */
    bossHpScale: number;
    /** 每波基础怪数量基数 */
    baseCount: number;
}

/** 5 关元信息（第 5 关 bossHpScale 提升为 1.2） */
const LEVEL_META: Record<number, LevelMeta> = {
    1: { name: '第 1 关 · 基地外围', desc: '普通怪物，学会旋转反射镜', main: 'normal', bossHpScale: 0.5, baseCount: 5 },
    2: { name: '第 2 关 · 疾风通道', desc: '快速怪物为主，体验弹道调整', main: 'fast', bossHpScale: 0.6, baseCount: 6 },
    3: { name: '第 3 关 · 铁壁防线', desc: '重甲怪物为主，理解技能搭配', main: 'tank', bossHpScale: 0.7, baseCount: 6 },
    4: { name: '第 4 关 · 混战前线', desc: '混合敌人，测试流派组合', main: 'normal', bossHpScale: 0.85, baseCount: 7 },
    5: { name: '第 5 关 · 核心要塞', desc: 'Boss 关，完成阶段性挑战', main: 'tank', bossHpScale: 1.2, baseCount: 8 },
};

/** 第 1 关教学关的守卫：根据关卡与波次生成「主线怪」 */
function mainEnemyFor(level: number, waveIndex: number): EnemyType {
    const meta = LEVEL_META[level];
    if (level === 4) {
        // 第 4 关混合：按波次轮换三种怪
        const rotation: EnemyType[] = ['normal', 'fast', 'tank'];
        return rotation[(waveIndex - 1) % rotation.length];
    }
    if (level === 5) {
        // 第 5 关 Boss 关：前期普通+快速，中后期重甲为主
        if (waveIndex <= 3) return waveIndex % 2 === 0 ? 'fast' : 'normal';
        if (waveIndex <= 6) return 'tank';
        return waveIndex % 2 === 0 ? 'tank' : 'normal';
    }
    // 第 1~3 关：以 meta.main 为主，奇数波混入少量次级怪
    if (waveIndex >= 4 && waveIndex % 2 === 1) {
        return level === 1 ? 'fast' : level === 2 ? 'normal' : 'fast';
    }
    return meta.main;
}

/** 生成单波出兵组（确定性算法，不依赖随机数） */
function buildWaveSpawns(level: number, waveIndex: number): SpawnGroupDef[] {
    const meta = LEVEL_META[level];
    const spawns: SpawnGroupDef[] = [];

    if (waveIndex === BOSS_WAVE_INDEX) {
        // 第 10 波：Boss（延迟 2.5s 出场，给玩家准备时间）+ 两小组护卫
        spawns.push({ type: 'boss', count: 1, interval: 1, delay: 2.5 });
        const guardType: EnemyType = level === 2 || level === 4 ? 'fast' : 'normal';
        spawns.push({ type: guardType, count: 2 + Math.floor(level / 2), interval: 0.7, delay: 1.0 });
        spawns.push({ type: level === 3 || level === 5 ? 'tank' : 'fast', count: 2, interval: 0.9, delay: 4.0 });
        return spawns;
    }

    // 常规波：数量随波次线性增长（前 3 波偏少，第 4~9 波递增）
    const waveGrowth = 1 + 0.12 * (waveIndex - 1);
    const count = Math.max(2, Math.round(meta.baseCount * waveGrowth));
    const main = mainEnemyFor(level, waveIndex);

    // 出兵间隔随波次略微压缩（下限 0.45s，避免同屏瞬间压力过大）
    const interval = Math.max(0.45, 0.95 - 0.05 * (waveIndex - 1));

    // 第一组：主线怪（占 60%~100%）
    const mainCount = waveIndex <= 3 ? count : Math.max(2, Math.round(count * 0.6));
    spawns.push({ type: main, count: mainCount, interval, delay: 0 });

    // 第二组：次级混编（第 4 波起出现，以不同怪种制造策略压力）
    const secondaryCount = count - mainCount;
    if (waveIndex >= 4 && secondaryCount > 0) {
        const secondary: EnemyType = main === 'normal' ? 'fast' : main === 'fast' ? 'normal' : 'fast';
        spawns.push({
            type: secondary,
            count: secondaryCount,
            interval: interval * 1.1,
            delay: Math.min(3.5, 1.2 + 0.15 * waveIndex),
        });
    }

    // 第 3 关起：第 6/8 波额外混入重甲作为小高潮；第 2 关起第 8 波额外混入快速
    if (level === 2 && waveIndex === 8 && main !== 'fast') {
        spawns.push({ type: 'fast', count: 4, interval: 0.5, delay: 2.0 });
    }
    if (level >= 3 && (waveIndex === 6 || waveIndex === 8) && main !== 'tank') {
        spawns.push({ type: 'tank', count: 2, interval: 1.0, delay: 2.0 });
    }
    if (level === 5 && waveIndex === 9) {
        spawns.push({ type: 'tank', count: 4, interval: 0.8, delay: 2.5 });
    }

    return spawns;
}

/** 递归冻结对象（就地冻结并返回），防止调用方误改缓存的关卡配置 */
function deepFreeze<T>(obj: T): T {
    if (obj && typeof obj === 'object' && !Object.isFrozen(obj)) {
        Object.freeze(obj);
        for (const key of Object.keys(obj as Record<string, unknown>)) {
            deepFreeze((obj as Record<string, unknown>)[key]);
        }
    }
    return obj;
}

/** 关卡配置缓存（按需构建并深冻结，保证同一关卡多次调用返回同一不可变对象） */
const LEVEL_CACHE = new Map<number, LevelConfig>();

/**
 * 生成某关的波次定义（确定性纯函数）。
 * @param level 关卡编号 1~5；非法值会抛出 RangeError
 */
export function buildLevelWaves(level: number): WaveDef[] {
    if (!Number.isInteger(level) || level < 1 || level > LEVEL_COUNT) {
        throw new RangeError(`无效的关卡编号: ${level}（应为 1~${LEVEL_COUNT} 的整数）`);
    }
    const meta = LEVEL_META[level];
    const baseHp = BASE_HP_SCALE + HP_SCALE_PER_LEVEL * (level - 1);
    const waves: WaveDef[] = [];
    for (let w = 1; w <= WAVES_PER_LEVEL; w++) {
        const isBossWave = w === BOSS_WAVE_INDEX;
        // 波内血量倍率：随波次缓慢增长（每波 +4%），Boss 波使用关卡专属倍率
        const hpScale = isBossWave
            ? Number((baseHp * meta.bossHpScale).toFixed(4))
            : Number((baseHp * (1 + 0.04 * (w - 1))).toFixed(4));
        // 速度倍率：关卡基础 +0.05/关，波内 +1.5%/波（Boss 出场速度不再额外提高，保持可读性）
        const speedScale = isBossWave
            ? Number((1 + 0.05 * (level - 1)).toFixed(4))
            : Number((1 + 0.05 * (level - 1) + 0.015 * (w - 1)).toFixed(4));
        waves.push({
            waveIndex: w,
            spawns: buildWaveSpawns(level, w),
            hpScale,
            speedScale,
        });
    }
    return waves;
}

/** 获取某关完整配置（level 1~5） */
export function getLevelConfig(level: number): LevelConfig {
    const cached = LEVEL_CACHE.get(level);
    if (cached) {
        return cached;
    }
    const meta = LEVEL_META[level];
    if (!meta) {
        throw new RangeError(`无效的关卡编号: ${level}（应为 1~${LEVEL_COUNT} 的整数）`);
    }
    const cfg: LevelConfig = deepFreeze({
        level,
        name: meta.name,
        desc: meta.desc,
        waves: buildLevelWaves(level),
    });
    LEVEL_CACHE.set(level, cfg);
    return cfg;
}

/** 获取关卡总数（=5） */
export function getLevelCount(): number {
    return LEVEL_COUNT;
}

/**
 * 判断某关是否已解锁（线性解锁）：
 *  - 第 1 关永远解锁；
 *  - 第 N 关需要 clearedLevels 包含 N-1；
 *  - 非法关卡编号返回 false。
 */
export function isLevelUnlocked(level: number, clearedLevels: readonly number[]): boolean {
    if (!Number.isInteger(level) || level < 1 || level > LEVEL_COUNT) {
        return false;
    }
    if (level === 1) {
        return true;
    }
    return clearedLevels.includes(level - 1);
}

/** 第 1~3 波标记为简单波（供 UI 提示或测试使用） */
export function isEasyWave(waveIndex: number): boolean {
    return waveIndex >= 1 && waveIndex <= 3;
}
