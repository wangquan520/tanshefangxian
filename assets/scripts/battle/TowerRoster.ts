/**
 * v2 炮塔库存、能量、部署槽和招募历史的唯一权威状态。
 *
 * 炮塔是否在库存或已部署，不由额外的 inventory/deployed 数组重复维护：
 * 所有有效炮塔都在 `towers` 中，部署位置由 `slots[].towerUid` 派生。
 * 这样不会出现“库存数量和槽位数量不一致”的双数据源问题。
 */

import {
    isTowerLevel,
    isTowerTypeId,
    TOWER_LEVELS,
    type TowerLevel,
    type TowerTypeId,
} from './TowerConfig';
import {
    createDefaultSlotLayout,
    type TowerSlotLayout,
} from './TowerLayoutConfig';

export interface TowerInstance {
    /** 全局唯一、单调递增且销毁后不复用的炮塔 UID。 */
    uid: string;
    typeId: TowerTypeId;
    level: TowerLevel;
    /** 合成来源 UID；普通招募为空数组。 */
    mergedFrom?: readonly string[];
}

export class TowerSlot {
    readonly slotId: string;
    towerUid: string | null;

    constructor(slotId: string, towerUid: string | null = null) {
        this.slotId = slotId;
        this.towerUid = towerUid;
    }

    get occupied(): boolean {
        return this.towerUid !== null;
    }
}

export type TowerLocation =
    | { kind: 'inventory' }
    | { kind: 'slot'; slotId: string };

export type TowerRosterFailureReason =
    | 'invalid-energy'
    | 'insufficient-energy'
    | 'tower-not-found'
    | 'tower-retired'
    | 'invalid-tower-type'
    | 'invalid-tower-level'
    | 'duplicate-uid'
    | 'slot-not-found'
    | 'slot-occupied'
    | 'tower-already-deployed'
    | 'tower-not-deployed';

export interface TowerOperationResult {
    ok: boolean;
    reason?: TowerRosterFailureReason;
    message?: string;
    towerUid?: string;
    slotId?: string;
}

export type RecruitStatus = 'completed' | 'cancelled';

export interface RecruitRecord {
    recordId: string;
    status: RecruitStatus;
    seed: number;
    offers: readonly TowerTypeId[];
    selectedIndex: number | null;
    selectedTypeId: TowerTypeId | null;
    cost: number | null;
    towerUid: string | null;
}

export interface TowerSlotSnapshot {
    slotId: string;
    towerUid: string | null;
    occupied: boolean;
}

export interface TowerRosterSnapshot {
    energy: number;
    towers: TowerInstance[];
    slots: TowerSlotSnapshot[];
    recruitHistory: RecruitRecord[];
    retiredUids: string[];
}

export interface TowerRosterOptions {
    initialEnergy?: number;
    slotLayout?: readonly TowerSlotLayout[];
    uidPrefix?: string;
    initialUidCounter?: number;
}

export class TowerRoster {
    private energy: number;
    private readonly towers: TowerInstance[] = [];
    private readonly retiredUids = new Set<string>();
    private readonly slots: TowerSlot[];
    private readonly recruitHistory: RecruitRecord[] = [];
    private readonly uidPrefix: string;
    private uidCounter: number;
    private recruitCounter = 0;

    constructor(options: TowerRosterOptions = {}) {
        this.energy = TowerRoster.normalizeNonNegativeInt(options.initialEnergy ?? 0);
        this.uidPrefix = options.uidPrefix?.trim() || 'tower';
        this.uidCounter = Math.max(0, Math.floor(options.initialUidCounter ?? 0));
        const layout = options.slotLayout ?? createDefaultSlotLayout();
        this.slots = layout.map((slot) => new TowerSlot(slot.slotId));
    }

    getEnergy(): number {
        return this.energy;
    }

    addEnergy(amount: number): TowerOperationResult {
        if (!Number.isFinite(amount) || amount <= 0 || !Number.isInteger(amount)) {
            return {
                ok: false,
                reason: 'invalid-energy',
                message: '能量增加量必须是正整数。',
            };
        }
        this.energy += amount;
        return { ok: true };
    }

    canAfford(cost: number): boolean {
        return Number.isInteger(cost) && cost >= 0 && this.energy >= cost;
    }

    /** 招募系统在完成选项校验后调用；扣费失败时不修改能量。 */
    deductEnergy(cost: number): TowerOperationResult {
        if (!Number.isInteger(cost) || cost < 0) {
            return {
                ok: false,
                reason: 'invalid-energy',
                message: '招募费用必须是非负整数。',
            };
        }
        if (this.energy < cost) {
            return {
                ok: false,
                reason: 'insufficient-energy',
                message: '能量不足，无法完成招募。',
            };
        }
        this.energy -= cost;
        return { ok: true };
    }

    /** 生成下一个单调递增且不会复用的 UID。 */
    generateUid(): string {
        this.uidCounter += 1;
        return `${this.uidPrefix}-${String(this.uidCounter).padStart(4, '0')}`;
    }

    /** 创建但不放置炮塔；调用方负责扣费、记录招募和部署。 */
    createTower(
        typeId: TowerTypeId,
        level: TowerLevel,
        options: { uid?: string; mergedFrom?: readonly string[] } = {},
    ): TowerOperationResult & { tower?: TowerInstance } {
        if (!isTowerTypeId(typeId)) {
            return { ok: false, reason: 'invalid-tower-type', message: '炮塔类型无效。' };
        }
        if (!isTowerLevel(level)) {
            return { ok: false, reason: 'invalid-tower-level', message: '炮塔等级无效。' };
        }

        const uid = options.uid?.trim() || this.generateUid();
        if (this.retiredUids.has(uid) || this.towers.some((tower) => tower.uid === uid)) {
            return {
                ok: false,
                reason: 'duplicate-uid',
                message: `炮塔 UID 已存在或已销毁：${uid}`,
                towerUid: uid,
            };
        }

        const tower: TowerInstance = {
            uid,
            typeId,
            level,
            ...(options.mergedFrom ? { mergedFrom: [...options.mergedFrom] } : {}),
        };
        this.towers.push(tower);
        return { ok: true, towerUid: uid, tower };
    }

    /** 仅供同模块战斗/合成系统在已完成校验后使用。 */
    findActiveTower(uid: string): TowerInstance | null {
        if (this.retiredUids.has(uid)) {
            return null;
        }
        return this.towers.find((tower) => tower.uid === uid) ?? null;
    }

    getTower(uid: string): TowerInstance | null {
        const tower = this.findActiveTower(uid);
        return tower ? { ...tower, mergedFrom: tower.mergedFrom ? [...tower.mergedFrom] : undefined } : null;
    }

    isTowerUidActive(uid: string): boolean {
        return this.findActiveTower(uid) !== null;
    }

    getLocation(uid: string): TowerLocation | null {
        if (!this.isTowerUidActive(uid)) {
            return null;
        }
        const slot = this.getSlotForTower(uid);
        return slot ? { kind: 'slot', slotId: slot.slotId } : { kind: 'inventory' };
    }

    listInventory(): TowerInstance[] {
        const deployedUids = new Set(
            this.slots.map((slot) => slot.towerUid).filter((uid): uid is string => uid !== null),
        );
        return this.towers
            .filter((tower) => !deployedUids.has(tower.uid))
            .map((tower) => ({ ...tower, mergedFrom: tower.mergedFrom ? [...tower.mergedFrom] : undefined }));
    }

    listDeployed(): TowerInstance[] {
        const deployed: TowerInstance[] = [];
        for (const slot of this.slots) {
            if (!slot.towerUid) {
                continue;
            }
            const tower = this.findActiveTower(slot.towerUid);
            if (tower) {
                deployed.push({
                    ...tower,
                    mergedFrom: tower.mergedFrom ? [...tower.mergedFrom] : undefined,
                });
            }
        }
        return deployed;
    }

    getSlots(): readonly TowerSlot[] {
        return this.slots;
    }

    getSlot(slotId: string): TowerSlot | null {
        return this.slots.find((slot) => slot.slotId === slotId) ?? null;
    }

    getSlotForTower(uid: string): TowerSlot | null {
        return this.slots.find((slot) => slot.towerUid === uid) ?? null;
    }

    deployTower(uid: string, slotId: string): TowerOperationResult {
        const tower = this.findActiveTower(uid);
        if (!tower) {
            return {
                ok: false,
                reason: this.retiredUids.has(uid) ? 'tower-retired' : 'tower-not-found',
                message: '只能部署当前有效炮塔。',
                towerUid: uid,
            };
        }

        const existingSlot = this.getSlotForTower(uid);
        if (existingSlot) {
            return {
                ok: false,
                reason: 'tower-already-deployed',
                message: `炮塔已部署在 ${existingSlot.slotId}。`,
                towerUid: uid,
                slotId: existingSlot.slotId,
            };
        }

        const slot = this.getSlot(slotId);
        if (!slot) {
            return {
                ok: false,
                reason: 'slot-not-found',
                message: `部署位不存在：${slotId}`,
                towerUid: uid,
                slotId,
            };
        }
        if (slot.occupied) {
            return {
                ok: false,
                reason: 'slot-occupied',
                message: `部署位已被占用：${slotId}`,
                towerUid: uid,
                slotId,
            };
        }

        slot.towerUid = uid;
        return { ok: true, towerUid: uid, slotId };
    }

    retrieveTower(uid: string): TowerOperationResult {
        const tower = this.findActiveTower(uid);
        if (!tower) {
            return {
                ok: false,
                reason: this.retiredUids.has(uid) ? 'tower-retired' : 'tower-not-found',
                message: '只能收回当前有效炮塔。',
                towerUid: uid,
            };
        }

        const slot = this.getSlotForTower(uid);
        if (!slot) {
            return {
                ok: false,
                reason: 'tower-not-deployed',
                message: '炮塔当前在库存中，无需收回。',
                towerUid: uid,
            };
        }

        slot.towerUid = null;
        return { ok: true, towerUid: uid, slotId: slot.slotId };
    }

    /** 合成系统在所有校验完成后调用：清空指定槽位的旧 UID。 */
    clearSlotForMerge(slotId: string, expectedUid: string): boolean {
        const slot = this.getSlot(slotId);
        if (!slot || slot.towerUid !== expectedUid) {
            return false;
        }
        slot.towerUid = null;
        return true;
    }

    /** 合成系统在旧炮塔移除后调用：把新 UID 放到已清空的目标槽位。 */
    occupySlot(slotId: string, uid: string): TowerOperationResult {
        const slot = this.getSlot(slotId);
        if (!slot) {
            return { ok: false, reason: 'slot-not-found', message: `部署位不存在：${slotId}` };
        }
        if (slot.occupied) {
            return { ok: false, reason: 'slot-occupied', message: `部署位仍被占用：${slotId}` };
        }
        if (!this.findActiveTower(uid)) {
            return { ok: false, reason: 'tower-not-found', message: '新炮塔不存在，无法占用部署位。' };
        }
        slot.towerUid = uid;
        return { ok: true, towerUid: uid, slotId };
    }

    /** 合成事务提交时移除旧炮塔并加入退休 UID；调用前必须完成全部校验。 */
    removeActiveTowers(uids: readonly string[]): boolean {
        const uniqueUids = [...new Set(uids)];
        for (const uid of uniqueUids) {
            const index = this.towers.findIndex((tower) => tower.uid === uid);
            if (index < 0 || this.retiredUids.has(uid)) {
                return false;
            }
        }

        for (const uid of uniqueUids) {
            const index = this.towers.findIndex((tower) => tower.uid === uid);
            this.towers.splice(index, 1);
            this.retiredUids.add(uid);
        }
        return true;
    }

    addTower(tower: TowerInstance): TowerOperationResult {
        if (!isTowerTypeId(tower.typeId) || !isTowerLevel(tower.level)) {
            return { ok: false, reason: 'invalid-tower-type', message: '炮塔数据无效。' };
        }
        if (this.retiredUids.has(tower.uid) || this.towers.some((item) => item.uid === tower.uid)) {
            return { ok: false, reason: 'duplicate-uid', message: `炮塔 UID 重复或已销毁：${tower.uid}` };
        }
        this.towers.push({ ...tower, mergedFrom: tower.mergedFrom ? [...tower.mergedFrom] : undefined });
        return { ok: true, towerUid: tower.uid };
    }

    addRecruitRecord(record: Omit<RecruitRecord, 'recordId'>): RecruitRecord {
        this.recruitCounter += 1;
        const full: RecruitRecord = {
            ...record,
            recordId: `recruit-${String(this.recruitCounter).padStart(4, '0')}`,
            offers: [...record.offers],
        };
        this.recruitHistory.push(full);
        return full;
    }

    getRecruitHistory(): RecruitRecord[] {
        return this.recruitHistory.map((record) => ({
            ...record,
            offers: [...record.offers],
        }));
    }

    getSnapshot(): TowerRosterSnapshot {
        return {
            energy: this.energy,
            towers: this.towers.map((tower) => ({
                ...tower,
                mergedFrom: tower.mergedFrom ? [...tower.mergedFrom] : undefined,
            })),
            slots: this.slots.map((slot) => ({
                slotId: slot.slotId,
                towerUid: slot.towerUid,
                occupied: slot.occupied,
            })),
            recruitHistory: this.getRecruitHistory(),
            retiredUids: [...this.retiredUids],
        };
    }

    private static normalizeNonNegativeInt(value: number): number {
        if (!Number.isFinite(value) || value < 0) {
            return 0;
        }
        return Math.floor(value);
    }
}

export function isTowerLevelValue(value: unknown): value is TowerLevel {
    return isTowerLevel(value);
}

export function getMaxTowerLevel(): TowerLevel {
    return TOWER_LEVELS[TOWER_LEVELS.length - 1];
}
