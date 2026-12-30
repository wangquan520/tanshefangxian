/**
 * UpgradeManager —— 永久升级规则与价格计算（纯 TS，不依赖 'cc'）
 *
 * 对应 sign.md 5.1「永久升级项目」：第一版只开放前三项（避免成长系统过于复杂）：
 *  - attack    炮塔攻击：每级基础伤害 +2，最多 5 级，花费 [50,100,200,400,800]
 *  - fireSpeed 攻击速度：每级发射间隔 -4%，最多 5 级，花费 [50,100,200,400,800]
 *  - life      初始生命：每级 +1，最多 3 级，花费 [60,150,350]
 *
 * 职责划分：
 *  - UpgradeManager：升级规则、价格计算、派生数值（applyUpgrades / tryUpgrade）；
 *  - SaveManager：持久化存档，内部调用 tryUpgrade 并落盘。
 * 其余三项（子弹速度、初始反弹、金币奖励）保留给后续版本。
 */

import { GameConfig } from '../core/ConfigManager';
import type { SaveData, SaveUpgrades } from './SaveManager';

/** 第一版开放的永久升级项 id */
export type UpgradeId = keyof SaveUpgrades;

/** 单项升级定义 */
export interface UpgradeDef {
    id: UpgradeId;
    /** 中文名称（UI 展示用） */
    name: string;
    /** 中文效果说明（UI 展示用） */
    desc: string;
    /** 最大等级 */
    maxLevel: number;
    /** 各等级升到下一级的花费：costs[currentLevel] 表示从 currentLevel 升到 currentLevel+1 的价格 */
    costs: readonly number[];
    /** 每级效果数值（含义见 desc/注释） */
    effectPerLevel: number;
}

/** 第一版 3 项永久升级定义（深冻结，顺序即 UI 展示顺序） */
export const UPGRADE_DEFS: Readonly<Record<UpgradeId, UpgradeDef>> = Object.freeze({
    attack: Object.freeze({
        id: 'attack' as UpgradeId,
        name: '炮塔攻击',
        desc: '每级基础伤害 +2',
        maxLevel: 5,
        costs: Object.freeze([50, 100, 200, 400, 800]) as readonly number[],
        effectPerLevel: 2,
    }),
    fireSpeed: Object.freeze({
        id: 'fireSpeed' as UpgradeId,
        name: '攻击速度',
        desc: '每级发射间隔 -4%',
        maxLevel: 5,
        costs: Object.freeze([50, 100, 200, 400, 800]) as readonly number[],
        effectPerLevel: 0.04,
    }),
    life: Object.freeze({
        id: 'life' as UpgradeId,
        name: '初始生命',
        desc: '每级初始生命 +1',
        maxLevel: 3,
        costs: Object.freeze([60, 150, 350]) as readonly number[],
        effectPerLevel: 1,
    }),
});

/** 第一版开放的升级项列表（按展示顺序） */
export const UPGRADE_IDS: readonly UpgradeId[] = Object.freeze(['attack', 'fireSpeed', 'life'] as UpgradeId[]);

/** 发射间隔下限（秒）：升级叠加后不得低于该值，防止攻速溢出 */
export const MIN_FIRE_INTERVAL = 0.2;

/** 判断 id 是否为第一版开放的升级项（用白名单而非 in/属性访问，避免 'toString'/'__proto__' 等原型键误命中） */
export function isUpgradeId(id: string): id is UpgradeId {
    return (UPGRADE_IDS as readonly string[]).includes(id);
}

/** 校验并返回合法的升级项定义；未知 id（含原型键）返回 undefined */
export function getUpgradeDef(id: string): UpgradeDef | undefined {
    if (!isUpgradeId(id)) {
        return undefined;
    }
    return UPGRADE_DEFS[id];
}

/** 获取某升级项的最大等级；未知 id 返回 0 */
export function getMaxLevel(id: string): number {
    return getUpgradeDef(id)?.maxLevel ?? 0;
}

/**
 * 获取从 currentLevel 升到下一级的花费。
 * - 未知 id、currentLevel 非法或已满级时返回 null。
 */
export function getUpgradeCost(id: string, currentLevel: number): number | null {
    const def = getUpgradeDef(id);
    if (!def) {
        return null;
    }
    const level = Math.floor(currentLevel);
    if (!Number.isFinite(level) || level < 0 || level >= def.maxLevel) {
        return null;
    }
    return def.costs[level];
}

/** applyUpgrades 的基础输入（通常来自 GameConfig.tower / GameConfig.defense） */
export interface UpgradeBaseStats {
    /** 炮塔基础攻击力 */
    attack: number;
    /** 炮塔基础发射间隔（秒） */
    fireInterval: number;
    /** 防线基础生命 */
    baseLife: number;
}

/** 应用永久升级后的派生属性 */
export interface DerivedStats {
    /** 最终基础攻击力（基础 + 2×等级，保留一位小数，如 12 → 14 → ... → 20） */
    attack: number;
    /** 最终发射间隔（秒）= 基础 × (1 - 0.04×等级)，保底 MIN_FIRE_INTERVAL，保留 3 位小数 */
    fireInterval: number;
    /** 初始防线生命（基础 + 等级） */
    life: number;
}

/** 保留 n 位小数（四舍五入，消除浮点误差） */
function roundTo(value: number, digits: number): number {
    const factor = Math.pow(10, digits);
    return Math.round(value * factor) / factor;
}

/**
 * 根据永久升级等级计算派生后的炮塔属性与初始生命。
 * 等级会先 clamp 到 [0, maxLevel]，非法值按 0 处理；
 * baseStats 可省略（或传 undefined），此时使用 GameConfig 中的基础值。
 */
export function applyUpgrades(
    baseStats?: UpgradeBaseStats,
    upgrades: Partial<SaveUpgrades> = {},
): DerivedStats {
    const base = baseStats ?? getDefaultBaseStats();
    const clampLevel = (id: UpgradeId): number => {
        const raw = Number(upgrades[id] ?? 0);
        const level = Number.isFinite(raw) ? Math.floor(raw) : 0;
        return Math.max(0, Math.min(getMaxLevel(id), level));
    };
    const attackLv = clampLevel('attack');
    const fireLv = clampLevel('fireSpeed');
    const lifeLv = clampLevel('life');

    const attack = roundTo(base.attack + UPGRADE_DEFS.attack.effectPerLevel * attackLv, 1);
    const rawInterval = base.fireInterval * (1 - UPGRADE_DEFS.fireSpeed.effectPerLevel * fireLv);
    const fireInterval = roundTo(Math.max(MIN_FIRE_INTERVAL, rawInterval), 3);
    const life = Math.round(base.baseLife + UPGRADE_DEFS.life.effectPerLevel * lifeLv);

    return { attack, fireInterval, life };
}

/** 默认基础属性（直接取自 GameConfig） */
export function getDefaultBaseStats(): UpgradeBaseStats {
    return {
        attack: GameConfig.tower.baseAttack,
        fireInterval: GameConfig.tower.fireInterval,
        baseLife: GameConfig.defense.baseLife,
    };
}

/** 便捷方法：使用 GameConfig 默认基础值应用升级 */
export function applyUpgradesToConfig(upgrades: Partial<SaveUpgrades>): DerivedStats {
    return applyUpgrades(getDefaultBaseStats(), upgrades);
}

/** 升级尝试结果 */
export interface UpgradeResult {
    ok: boolean;
    /** 失败原因：unknown_id / max_level / not_enough_gold / invalid_cost */
    reason?: 'unknown_id' | 'max_level' | 'not_enough_gold' | 'invalid_cost';
    /** 本次花费（成功时有效，失败为 0） */
    cost: number;
    /** 升级后的等级（失败时保持原等级） */
    level: number;
}

/**
 * 尝试对存档数据执行一次永久升级（纯规则 + 就地修改 save，不做持久化）。
 * 成功时扣除金币并提升等级；失败时 save 不变。
 * 调用方（SaveManager）负责在成功后调用 save() 落盘。
 *
 * @param save 存档对象（直接修改其 gold 与 upgrades）
 * @param id 升级项 id
 * @param expectedCost 可选：调用方预期的价格（例如 UI 展示价）。若与当前规则价格不符则拒绝，防止旧价格误扣。
 */
export function tryUpgrade(save: SaveData, id: string, expectedCost?: number): UpgradeResult {
    const def = getUpgradeDef(id);
    if (!def) {
        return { ok: false, reason: 'unknown_id', cost: 0, level: 0 };
    }
    const rawCurrent = save.upgrades[def.id];
    const current = Number.isFinite(rawCurrent) ? Math.max(0, Math.floor(rawCurrent)) : 0;
    const cost = getUpgradeCost(def.id, current);
    if (cost === null) {
        return { ok: false, reason: 'max_level', cost: 0, level: current };
    }
    if (expectedCost !== undefined && expectedCost !== cost) {
        return { ok: false, reason: 'invalid_cost', cost: 0, level: current };
    }
    if (save.gold < cost) {
        return { ok: false, reason: 'not_enough_gold', cost: 0, level: current };
    }
    save.gold -= cost;
    save.upgrades[def.id] = current + 1;
    return { ok: true, cost, level: current + 1 };
}
