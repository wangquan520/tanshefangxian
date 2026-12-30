/**
 * v2 炮塔类型与等级配置（第一轮领域层）。
 *
 * 本轮只定义招募、合成和等级行为所需的静态配置，不实现真实攻击、射程、
 * 弹道、伤害或战斗模拟。数值均为领域原型占位值，不代表正式平衡结论。
 */

export const TOWER_LEVELS = [1, 2, 3] as const;
export type TowerLevel = (typeof TOWER_LEVELS)[number];

export const TOWER_TYPE_IDS = ['rapid', 'heavy', 'scatter'] as const;
export type TowerTypeId = (typeof TOWER_TYPE_IDS)[number];

export interface TowerLevelConfig {
    /** 等级，从 1 开始。 */
    level: TowerLevel;
    /** 该等级的展示名称后缀，例如“强化”“特殊机制”。 */
    title: string;
    /** 第一轮只记录行为设计目标；真实攻击逻辑在后续战斗内核阶段实现。 */
    behaviorId: string;
    description: string;
}

export interface TowerTypeConfig {
    id: TowerTypeId;
    displayName: string;
    /** 基础招募费用；选择不同类型时按该类型费用扣除。 */
    baseRecruitCost: number;
    maxLevel: TowerLevel;
    levels: Record<TowerLevel, TowerLevelConfig>;
}

function levelConfig(
    level: TowerLevel,
    title: string,
    behaviorId: string,
    description: string,
): TowerLevelConfig {
    return { level, title, behaviorId, description };
}

export const TOWER_CONFIGS: Readonly<Record<TowerTypeId, TowerTypeConfig>> = {
    rapid: {
        id: 'rapid',
        displayName: '连射炮塔',
        baseRecruitCost: 20,
        maxLevel: 3,
        levels: {
            1: levelConfig(1, '基础连射', 'rapid-basic', '高频、低单发伤害的基础连射。'),
            2: levelConfig(2, '双管强化', 'rapid-twin-shot', '提升射速与弹幕密度；具体弹丸数和伤害后续接入战斗。'),
            3: levelConfig(3, '爆发弹幕', 'rapid-burst-volley', '解锁短时间高密度爆发行为，形成明显的 Lv3 攻击差异。'),
        },
    },
    heavy: {
        id: 'heavy',
        displayName: '重炮炮塔',
        baseRecruitCost: 30,
        maxLevel: 3,
        levels: {
            1: levelConfig(1, '基础重炮', 'heavy-direct-shot', '低频、高单发伤害的基础重炮。'),
            2: levelConfig(2, '范围爆破', 'heavy-splash', '攻击命中后产生范围伤害；范围参数后续接入。'),
            3: levelConfig(3, '重型爆轰', 'heavy-large-blast', '扩大爆炸范围并提升单次爆发，形成更强的群体清理行为。'),
        },
    },
    scatter: {
        id: 'scatter',
        displayName: '散射炮塔',
        baseRecruitCost: 25,
        maxLevel: 3,
        levels: {
            1: levelConfig(1, '基础散射', 'scatter-three-pellets', '一次发射三枚扇形弹丸，覆盖更宽的正面区域。'),
            2: levelConfig(2, '五向散射', 'scatter-five-pellets', '增加弹丸数量和扇形覆盖。'),
            3: levelConfig(3, '穿透散射', 'scatter-piercing-volley', '散射弹丸获得穿透能力，可连续命中多个目标。'),
        },
    },
};

export function isTowerTypeId(value: unknown): value is TowerTypeId {
    return typeof value === 'string' && (TOWER_TYPE_IDS as readonly string[]).includes(value);
}

export function isTowerLevel(value: unknown): value is TowerLevel {
    return typeof value === 'number' && (TOWER_LEVELS as readonly number[]).includes(value);
}

export function getTowerConfig(typeId: TowerTypeId): TowerTypeConfig {
    return TOWER_CONFIGS[typeId];
}

export function getTowerLevelConfig(typeId: TowerTypeId, level: TowerLevel): TowerLevelConfig {
    return TOWER_CONFIGS[typeId].levels[level];
}

export function canUpgradeLevel(level: TowerLevel): boolean {
    return level < TOWER_LEVELS[TOWER_LEVELS.length - 1];
}

export function nextTowerLevel(level: TowerLevel): TowerLevel | null {
    if (!canUpgradeLevel(level)) {
        return null;
    }
    return (level + 1) as TowerLevel;
}
