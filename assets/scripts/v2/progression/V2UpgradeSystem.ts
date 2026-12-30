/**
 * v2 永久成长系统（G1）。
 *
 * 三种永久成长：
 *  - startingEnergy：初始能量 +10/级（价格 50/100/200/400/800）
 *  - towerDamage：炮塔攻击 +5%/级（价格 60/120/240/480/960）
 *  - baseHealth：基地生命 +1/级（价格 70/140/280/560/1120）
 * 每项最高 5 级；价格表由 V2EconomyConfig 统一管理（G1 定稿）。
 *
 * 事务要求：购买成功时扣金币与升级等级必须同时成功；金币不足/满级/非法 id 时
 * 不扣款、不改等级。购买完成后写回 V2SaveAdapter。纯 TS，不依赖 'cc'。
 */

import type { V2SaveAdapter } from '../adapters/V2SaveAdapter';
import {
    V2_ECONOMY_CONFIG,
    V2_PERMANENT_UPGRADE_EFFECTS,
    V2_PERMANENT_UPGRADE_MAX_LEVEL,
    type V2PermanentUpgradeCosts,
} from '../config/V2EconomyConfig';

export type V2UpgradeId = 'startingEnergy' | 'towerDamage' | 'baseHealth';

export const V2_UPGRADE_IDS: readonly V2UpgradeId[] = Object.freeze([
    'startingEnergy',
    'towerDamage',
    'baseHealth',
] as V2UpgradeId[]);

export interface V2UpgradeMeta {
    id: V2UpgradeId;
    /** 中文名称 */
    name: string;
    /** 效果说明（当前等级） */
    description: string;
}

export type V2UpgradePurchaseFailureReason =
    | 'invalid-id'
    | 'max-level'
    | 'insufficient-coins'
    | 'save-failed';

export interface V2UpgradePurchaseResult {
    ok: boolean;
    id: V2UpgradeId | null;
    /** 购买失败原因（ok 为 false 时有值） */
    reason?: V2UpgradePurchaseFailureReason;
    /** 购买后的等级 */
    level: number;
    /** 实际消耗的金币（失败为 0） */
    spent: number;
    /** 购买后的金币余额 */
    coins: number;
}

export interface V2UpgradeView {
    id: V2UpgradeId;
    name: string;
    level: number;
    maxLevel: number;
    /** 下一级价格；满级时为 null */
    nextCost: number | null;
    /** 当前等级效果说明 */
    description: string;
    maxed: boolean;
    affordable: boolean;
}

/** 布局与说明用的统一价格表（来自 V2EconomyConfig） */
export const V2_UPGRADE_COSTS: V2PermanentUpgradeCosts = Object.freeze({
    startingEnergy: [50, 100, 200, 400, 800] as const,
    towerDamage: [60, 120, 240, 480, 960] as const,
    baseHealth: [70, 140, 280, 560, 1120] as const,
});

export function isV2UpgradeId(id: string): id is V2UpgradeId {
    return (V2_UPGRADE_IDS as readonly string[]).includes(id);
}

export function getV2UpgradeCosts(id: V2UpgradeId): readonly number[] {
    return V2_UPGRADE_COSTS[id];
}

export function getV2UpgradeName(id: V2UpgradeId): string {
    switch (id) {
        case 'startingEnergy':
            return '初始能量';
        case 'towerDamage':
            return '炮塔攻击';
        case 'baseHealth':
            return '基地生命';
    }
}

/** 某等级下该升级的累计效果描述 */
export function getV2UpgradeEffectText(id: V2UpgradeId, level: number): string {
    const lv = Math.max(0, Math.min(V2_PERMANENT_UPGRADE_MAX_LEVEL, Math.floor(level)));
    switch (id) {
        case 'startingEnergy': {
            const base = V2_ECONOMY_CONFIG.initialEnergy;
            const bonus = lv * V2_PERMANENT_UPGRADE_EFFECTS.startingEnergyPerLevel;
            return `初始能量 ${base + bonus}（+${bonus}）`;
        }
        case 'towerDamage': {
            const pct = Math.round(lv * V2_PERMANENT_UPGRADE_EFFECTS.towerDamageBonusPerLevel * 100);
            return `炮塔攻击 +${pct}%`;
        }
        case 'baseHealth': {
            const bonus = lv * V2_PERMANENT_UPGRADE_EFFECTS.baseHealthPerLevel;
            return `基地生命 +${bonus}`;
        }
    }
}

export class V2UpgradeSystem {
    private readonly save: V2SaveAdapter;

    constructor(save: V2SaveAdapter) {
        this.save = save;
    }

    /** 当前等级（0..5）；非法 id 返回 0 */
    getUpgradeLevel(id: string): number {
        if (!isV2UpgradeId(id)) {
            return 0;
        }
        const raw = this.save.getData().upgrades[id];
        if (typeof raw !== 'number' || !Number.isFinite(raw)) {
            return 0;
        }
        return Math.max(0, Math.min(V2_PERMANENT_UPGRADE_MAX_LEVEL, Math.floor(raw)));
    }

    /** 下一级价格；满级或非法 id 返回 null */
    getUpgradeCost(id: string): number | null {
        if (!isV2UpgradeId(id)) {
            return null;
        }
        const level = this.getUpgradeLevel(id);
        if (level >= V2_PERMANENT_UPGRADE_MAX_LEVEL) {
            return null;
        }
        return V2_UPGRADE_COSTS[id][level] ?? null;
    }

    /** 是否可以升级（未满级且金币足够） */
    canUpgrade(id: string): boolean {
        if (!isV2UpgradeId(id)) {
            return false;
        }
        const level = this.getUpgradeLevel(id);
        if (level >= V2_PERMANENT_UPGRADE_MAX_LEVEL) {
            return false;
        }
        const cost = V2_UPGRADE_COSTS[id][level];
        if (typeof cost !== 'number') {
            return false;
        }
        return this.save.getData().totalCoins >= cost;
    }

    /**
     * 购买升级（原子事务）：
     *  - 校验 id、满级、金币；
     *  - 先扣金币，再改等级，最后持久化；
     *  - 持久化失败时回滚内存中的金币与等级，保证不出现“扣了钱没升级/升了级没扣钱”。
     */
    purchaseUpgrade(id: string): V2UpgradePurchaseResult {
        const currentCoins = this.save.getData().totalCoins;
        if (!isV2UpgradeId(id)) {
            return { ok: false, id: null, reason: 'invalid-id', level: 0, spent: 0, coins: currentCoins };
        }
        const level = this.getUpgradeLevel(id);
        if (level >= V2_PERMANENT_UPGRADE_MAX_LEVEL) {
            return { ok: false, id, reason: 'max-level', level, spent: 0, coins: currentCoins };
        }
        const cost = V2_UPGRADE_COSTS[id][level];
        if (typeof cost !== 'number') {
            return { ok: false, id, reason: 'invalid-id', level, spent: 0, coins: currentCoins };
        }
        if (currentCoins < cost) {
            return { ok: false, id, reason: 'insufficient-coins', level, spent: 0, coins: currentCoins };
        }

        const spentOk = this.save.spendCoins(cost);
        if (!spentOk) {
            return { ok: false, id, reason: 'insufficient-coins', level, spent: 0, coins: currentCoins };
        }
        this.save.getData().upgrades[id] = level + 1;
        const saved = this.save.save();
        if (!saved) {
            // 回滚，保持内存状态与已扣款一致
            this.save.getData().upgrades[id] = level;
            this.save.addCoins(cost);
            return { ok: false, id, reason: 'save-failed', level, spent: 0, coins: currentCoins };
        }
        return { ok: true, id, level: level + 1, spent: cost, coins: this.save.getData().totalCoins };
    }

    /** 生成 UI 所需的升级列表视图（三种，固定顺序） */
    getUpgradeViews(): V2UpgradeView[] {
        const coins = this.save.getData().totalCoins;
        return V2_UPGRADE_IDS.map((id) => {
            const level = this.getUpgradeLevel(id);
            const maxed = level >= V2_PERMANENT_UPGRADE_MAX_LEVEL;
            const nextCost = maxed ? null : V2_UPGRADE_COSTS[id][level] ?? null;
            return {
                id,
                name: getV2UpgradeName(id),
                level,
                maxLevel: V2_PERMANENT_UPGRADE_MAX_LEVEL,
                nextCost,
                description: getV2UpgradeEffectText(id, level),
                maxed,
                affordable: nextCost !== null && coins >= nextCost,
            };
        });
    }
}
