/**
 * v2 关卡解锁规则（G1）。
 *
 * 只负责“某关是否解锁 / 已解锁到第几关”的判断，不负责存档写入。
 * 第 1 关默认解锁；其余关卡需要上一关通关（解锁进度由 V2Progression 在通关时推进）。
 * 纯 TS，不依赖 'cc'。
 */

import { V2_LEVEL_IDS, V2_LEVEL_THEMES, isV2LevelUnlocked } from '../config/V2LevelConfig';

export interface V2LevelUnlockSystemLike {
    /** 某关是否解锁（接受 levelId，如 'level-03'） */
    isLevelUnlocked(levelId: string): boolean;
    /** 当前已解锁到的关卡 id（最高已解锁） */
    getUnlockedLevel(): string;
    /** 当前已解锁到的关卡序号（1..6） */
    getUnlockedLevelOrder(): number;
}

/**
 * 基于存档 unlockOrder 判断解锁状态。
 * @param getUnlockedOrder 返回当前已解锁到的关卡序号（1..6）；由调用方从存档读取
 */
export class V2LevelUnlockSystem implements V2LevelUnlockSystemLike {
    private readonly getUnlockedOrder: () => number;

    constructor(getUnlockedOrder: () => number) {
        this.getUnlockedOrder = getUnlockedOrder;
    }

    private unlockedOrder(): number {
        const raw = this.getUnlockedOrder();
        if (typeof raw !== 'number' || !Number.isFinite(raw)) {
            return 1;
        }
        return Math.max(1, Math.min(V2_LEVEL_THEMES.length, Math.floor(raw)));
    }

    isLevelUnlocked(levelId: string): boolean {
        const order = orderOf(levelId);
        if (order === null) {
            return false;
        }
        return isV2LevelUnlocked(order, this.unlockedOrder());
    }

    getUnlockedLevel(): string {
        const order = this.unlockedOrder();
        const theme = V2_LEVEL_THEMES.find((t) => t.order === order);
        return theme ? theme.id : V2_LEVEL_IDS[0];
    }

    getUnlockedLevelOrder(): number {
        return this.unlockedOrder();
    }
}

/** 关卡 id → 1-based 序号；非法返回 null */
export function orderOf(levelId: string): number | null {
    const theme = V2_LEVEL_THEMES.find((t) => t.id === levelId);
    return theme ? theme.order : null;
}

/** 关卡序号 → 关卡 id；非法返回 null */
export function levelIdOfOrder(order: number): string | null {
    const theme = V2_LEVEL_THEMES.find((t) => t.order === order);
    return theme ? theme.id : null;
}
