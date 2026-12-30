/**
 * v2 炮塔攻击参数（第二阶段 B）。
 *
 * 该文件只包含纯数值配置和纯函数，不依赖 Cocos Creator，也不读取正式战斗数值。
 * 所有数值均为 v2 实验初始值，不是最终平衡结论；实验脚本可以通过 overrides
 * 进行显式覆盖，但不会修改本文件中的冻结基线。
 */

import type { TowerLevel, TowerTypeId } from './TowerConfig';

/** 炮塔子弹的伤害结算类型；splash 只用于重炮 Lv2+ 的附加范围伤害。 */
export type TowerDamageKind = 'direct' | 'splash';

/** 发射时写入子弹的来源快照。炮塔升级/合成后，已飞行子弹仍保留这些字段。 */
export interface TowerProjectileSource {
    towerId: string;
    towerType: TowerTypeId;
    towerLevel: TowerLevel;
    slotId: string;
    damageKind: TowerDamageKind;
    /** 仅重炮范围伤害使用；0/undefined 表示本次命中不产生附加爆炸。 */
    splashRadius?: number;
    /** 附加范围伤害相对于直接命中伤害的比例。 */
    splashDamageRatio?: number;
}

export interface TowerFireProfile {
    /** 炮塔中心到炮口的距离（px），仅用于出生位置，不影响索敌距离。 */
    muzzleOffset: number;
    /** 索敌半径（px，按炮塔中心到敌人中心计算）。 */
    range: number;
    /** 子弹飞行速度（px/s）。 */
    projectileSpeed: number;
    /** 单发/单颗弹丸的直接伤害。 */
    damage: number;
    /** 两次完整攻击之间的冷却时间（秒）。 */
    fireIntervalSec: number;
    /** 子弹碰撞半径（px）。 */
    projectileRadius: number;
    /** 多弹丸对称散射的总夹角（度）；单弹丸时为 0。 */
    spreadAngleDeg: number;
    /** 一次攻击发射的弹丸数量。 */
    projectileCount: number;
    /** 子弹穿透次数；第一阶段实验均为 0。 */
    pierceLeft: number;
    /** 重炮 Lv2+ 的范围伤害半径（px）；0 表示无范围伤害。 */
    splashRadius: number;
    /** 范围伤害比例；0 表示无范围伤害。 */
    splashDamageRatio: number;
}

export type TowerFireProfileOverrides = Partial<Record<TowerTypeId, Partial<Record<TowerLevel, Partial<TowerFireProfile>>>>>;

interface FireProfileBaseline {
    range: number;
    muzzleOffset: number;
    projectileSpeed: number;
    damage: number;
    fireIntervalSec: number;
    projectileRadius: number;
    spreadAngleDeg: number;
    projectileCount: number;
    pierceLeft: number;
    splashRadius: number;
    splashDamageRatio: number;
}

const RAPID_BASE: Record<TowerLevel, FireProfileBaseline> = {
    1: {
        range: 130,
        muzzleOffset: 42,
        projectileSpeed: 680,
        damage: 9,
        fireIntervalSec: 0.34,
        projectileRadius: 5,
        spreadAngleDeg: 0,
        projectileCount: 1,
        pierceLeft: 0,
        splashRadius: 0,
        splashDamageRatio: 0,
    },
    2: {
        range: 138,
        muzzleOffset: 42,
        projectileSpeed: 680,
        damage: 8,
        fireIntervalSec: 0.30,
        projectileRadius: 5,
        spreadAngleDeg: 7,
        projectileCount: 2,
        pierceLeft: 0,
        splashRadius: 0,
        splashDamageRatio: 0,
    },
    3: {
        range: 146,
        muzzleOffset: 44,
        projectileSpeed: 720,
        damage: 7,
        fireIntervalSec: 0.24,
        projectileRadius: 5,
        spreadAngleDeg: 13,
        projectileCount: 3,
        pierceLeft: 0,
        splashRadius: 0,
        splashDamageRatio: 0,
    },
};

const HEAVY_BASE: Record<TowerLevel, FireProfileBaseline> = {
    1: {
        range: 170,
        muzzleOffset: 46,
        projectileSpeed: 520,
        damage: 48,
        fireIntervalSec: 1.30,
        projectileRadius: 7,
        spreadAngleDeg: 0,
        projectileCount: 1,
        pierceLeft: 0,
        splashRadius: 0,
        splashDamageRatio: 0,
    },
    2: {
        range: 178,
        muzzleOffset: 46,
        projectileSpeed: 520,
        damage: 64,
        fireIntervalSec: 1.42,
        projectileRadius: 8,
        spreadAngleDeg: 0,
        projectileCount: 1,
        pierceLeft: 0,
        splashRadius: 72,
        splashDamageRatio: 0.55,
    },
    3: {
        range: 186,
        muzzleOffset: 48,
        projectileSpeed: 540,
        damage: 86,
        fireIntervalSec: 1.52,
        projectileRadius: 9,
        spreadAngleDeg: 0,
        projectileCount: 1,
        pierceLeft: 0,
        splashRadius: 104,
        splashDamageRatio: 0.70,
    },
};

function finiteNumber(value: unknown, field: string): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new RangeError(`TowerFireProfile.${field} 必须是有限数值`);
    }
    return value;
}

function validateProfile(profile: TowerFireProfile): void {
    const numericFields: Array<keyof TowerFireProfile> = [
        'muzzleOffset',
        'range',
        'projectileSpeed',
        'damage',
        'fireIntervalSec',
        'projectileRadius',
        'spreadAngleDeg',
        'projectileCount',
        'pierceLeft',
        'splashRadius',
        'splashDamageRatio',
    ];
    for (const field of numericFields) {
        finiteNumber(profile[field], field);
    }
    if (profile.range <= 0) {
        throw new RangeError('TowerFireProfile.range 必须大于 0');
    }
    if (profile.projectileSpeed <= 0) {
        throw new RangeError('TowerFireProfile.projectileSpeed 必须大于 0');
    }
    if (profile.damage < 0) {
        throw new RangeError('TowerFireProfile.damage 不能为负数');
    }
    if (profile.fireIntervalSec <= 0) {
        throw new RangeError('TowerFireProfile.fireIntervalSec 必须大于 0');
    }
    if (profile.projectileCount < 1 || !Number.isInteger(profile.projectileCount)) {
        throw new RangeError('TowerFireProfile.projectileCount 必须是正整数');
    }
    if (profile.pierceLeft < 0 || !Number.isInteger(profile.pierceLeft)) {
        throw new RangeError('TowerFireProfile.pierceLeft 必须是非负整数');
    }
    if (profile.splashRadius < 0 || profile.splashDamageRatio < 0) {
        throw new RangeError('TowerFireProfile 范围伤害参数不能为负数');
    }
}

/**
 * 生成指定炮塔类型/等级的攻击参数。
 *
 * @param overrides 仅用于无头实验的显式覆盖；不会写回默认表。
 */
export function createFireProfile(
    typeId: TowerTypeId,
    level: TowerLevel,
    overrides: Partial<TowerFireProfile> = {},
): TowerFireProfile {
    const baseline = typeId === 'rapid' ? RAPID_BASE[level] : typeId === 'heavy' ? HEAVY_BASE[level] : undefined;
    if (!baseline) {
        throw new RangeError(`第二阶段 B 仅支持 rapid/heavy 的真实攻击，收到：${typeId}`);
    }
    const profile: TowerFireProfile = { ...baseline, ...overrides };
    validateProfile(profile);
    return profile;
}

export function createFireProfileTable(
    overrides: TowerFireProfileOverrides = {},
): Record<'rapid' | 'heavy', Record<TowerLevel, TowerFireProfile>> {
    return {
        rapid: {
            1: createFireProfile('rapid', 1, overrides.rapid?.[1]),
            2: createFireProfile('rapid', 2, overrides.rapid?.[2]),
            3: createFireProfile('rapid', 3, overrides.rapid?.[3]),
        },
        heavy: {
            1: createFireProfile('heavy', 1, overrides.heavy?.[1]),
            2: createFireProfile('heavy', 2, overrides.heavy?.[2]),
            3: createFireProfile('heavy', 3, overrides.heavy?.[3]),
        },
    };
}
