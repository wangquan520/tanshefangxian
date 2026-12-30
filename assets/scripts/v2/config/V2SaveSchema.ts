/**
 * v2 正式版存档结构（G0 产品契约）。
 *
 * - 使用独立存储 key（tance_save_v2），不修改 v1 的 tance_save_v1 存档结构。
 * - 存档数据校验/补齐函数与 v1 的 sanitizeSave 思路一致：对损坏数据回退默认值，不抛异常。
 */

export const V2_SAVE_KEY = 'tance_save_v2';
export const V2_SAVE_VERSION = 1;

export interface V2SaveUpgrades {
    startingEnergy: number;
    towerDamage: number;
    baseHealth: number;
}

export interface V2SaveStatistics {
    totalWins: number;
    totalLosses: number;
    /** 累计击败 Boss 次数（用于首次 Boss 奖励） */
    totalBossKills: number;
}

export interface V2SaveData {
    version: number;
    /** 已解锁到第几关（1..6；第 1 关始终解锁） */
    unlockedLevel: number;
    /** 关卡星级：levelId → 0..3 */
    levelStars: Record<string, number>;
    /** v2 独立金币 */
    totalCoins: number;
    /** 永久成长等级（每项 0..5） */
    upgrades: V2SaveUpgrades;
    /** 已领取过首通奖励的关卡 id */
    firstClearClaimed: string[];
    /** G4：已领取过 Boss 首杀奖励的关卡 id（向后兼容可选字段） */
    bossFirstKillClaimed?: string[];
    /** G4：已领取过首次三星奖励的关卡 id（向后兼容可选字段） */
    threeStarBonusClaimed?: string[];
    /** 玩家设置 */
    settings: {
        sound: boolean;
        vibrate: boolean;
        muted: boolean;
        volume: number;
    };
    /** 第 1 关新手引导是否完成 */
    tutorialDone: boolean;
    statistics: V2SaveStatistics;
}

export function createDefaultV2Save(): V2SaveData {
    return {
        version: V2_SAVE_VERSION,
        unlockedLevel: 1,
        levelStars: {},
        totalCoins: 0,
        upgrades: { startingEnergy: 0, towerDamage: 0, baseHealth: 0 },
        firstClearClaimed: [],
        bossFirstKillClaimed: [],
        threeStarBonusClaimed: [],
        settings: { sound: true, vibrate: true, muted: false, volume: 1 },
        tutorialDone: false,
        statistics: { totalWins: 0, totalLosses: 0, totalBossKills: 0 },
    };
}

function toNonNegInt(value: unknown, fallback = 0): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        return fallback;
    }
    return Math.max(0, Math.floor(value));
}

function toClampedInt(value: unknown, min: number, max: number, fallback: number): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        return fallback;
    }
    return Math.max(min, Math.min(max, Math.floor(value)));
}

const V2_MAX_LEVEL_COUNT = 6;
const V2_MAX_UPGRADE_LEVEL = 5;

/** 校验并规整 v2 存档；损坏数据回退到默认值 */
export function sanitizeV2Save(raw: unknown): V2SaveData {
    const def = createDefaultV2Save();
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
        return def;
    }
    const src = raw as Record<string, unknown>;

    const levelStars: Record<string, number> = {};
    if (typeof src.levelStars === 'object' && src.levelStars !== null && !Array.isArray(src.levelStars)) {
        for (const [k, v] of Object.entries(src.levelStars as Record<string, unknown>)) {
            if (v === 1 || v === 2 || v === 3) {
                levelStars[k] = v;
            }
        }
    }

    const upSrc = (typeof src.upgrades === 'object' && src.upgrades !== null ? src.upgrades : {}) as Record<string, unknown>;
    const upgrades: V2SaveUpgrades = {
        startingEnergy: toClampedInt(upSrc.startingEnergy, 0, V2_MAX_UPGRADE_LEVEL, 0),
        towerDamage: toClampedInt(upSrc.towerDamage, 0, V2_MAX_UPGRADE_LEVEL, 0),
        baseHealth: toClampedInt(upSrc.baseHealth, 0, V2_MAX_UPGRADE_LEVEL, 0),
    };

    const statSrc = (typeof src.statistics === 'object' && src.statistics !== null ? src.statistics : {}) as Record<string, unknown>;
    const statistics: V2SaveStatistics = {
        totalWins: toNonNegInt(statSrc.totalWins, 0),
        totalLosses: toNonNegInt(statSrc.totalLosses, 0),
        totalBossKills: toNonNegInt(statSrc.totalBossKills, 0),
    };

    const setSrc = (typeof src.settings === 'object' && src.settings !== null ? src.settings : {}) as Record<string, unknown>;
    const settings = {
        sound: typeof setSrc.sound === 'boolean' ? setSrc.sound : def.settings.sound,
        vibrate: typeof setSrc.vibrate === 'boolean' ? setSrc.vibrate : def.settings.vibrate,
        muted: typeof setSrc.muted === 'boolean' ? setSrc.muted : def.settings.muted,
        volume:
            typeof setSrc.volume === 'number' && Number.isFinite(setSrc.volume)
                ? Math.round(Math.max(0, Math.min(1, setSrc.volume)) * 1000) / 1000
                : def.settings.volume,
    };

    const firstClearClaimed = Array.isArray(src.firstClearClaimed)
        ? Array.from(new Set(src.firstClearClaimed.filter((x): x is string => typeof x === 'string')))
        : [];
    const bossFirstKillClaimed = Array.isArray(src.bossFirstKillClaimed)
        ? Array.from(new Set(src.bossFirstKillClaimed.filter((x): x is string => typeof x === 'string')))
        : [];
    const threeStarBonusClaimed = Array.isArray(src.threeStarBonusClaimed)
        ? Array.from(new Set(src.threeStarBonusClaimed.filter((x): x is string => typeof x === 'string')))
        : [];

    return {
        version: V2_SAVE_VERSION,
        unlockedLevel: toClampedInt(src.unlockedLevel, 1, V2_MAX_LEVEL_COUNT, def.unlockedLevel),
        levelStars,
        totalCoins: toNonNegInt(src.totalCoins, def.totalCoins),
        upgrades,
        firstClearClaimed,
        bossFirstKillClaimed,
        threeStarBonusClaimed,
        settings,
        tutorialDone: typeof src.tutorialDone === 'boolean' ? src.tutorialDone : def.tutorialDone,
        statistics,
    };
}
