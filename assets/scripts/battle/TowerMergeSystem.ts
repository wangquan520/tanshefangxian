/**
 * v2 同类型、同等级炮塔合成。
 *
 * 所有失败分支都在修改 roster 之前返回；只有完整校验通过后才执行：
 * 释放旧槽位 → 移除旧实例 → 创建并加入新实例 → 占用目标槽位。
 *
 * 若两个源炮塔都已部署，保留第一个参数所在槽位；另一个槽位释放。
 * 若只有第二个参数已部署，则保留第二个参数所在槽位。
 * 若都在库存中，新炮塔也进入库存。
 */

import {
    nextTowerLevel,
    type TowerLevel,
    type TowerTypeId,
} from './TowerConfig';
import {
    TowerRoster,
    type TowerInstance,
    type TowerLocation,
} from './TowerRoster';

export type TowerMergeFailureReason =
    | 'same-tower'
    | 'tower-not-found'
    | 'different-type'
    | 'different-level'
    | 'max-level'
    | 'invalid-level'
    | 'commit-failed';

export interface TowerMergeResult {
    ok: boolean;
    reason?: TowerMergeFailureReason;
    message?: string;
    newTower?: TowerInstance;
    targetSlotId?: string | null;
    freedSlotIds?: string[];
    sourceUidA?: string;
    sourceUidB?: string;
}

export interface TowerMergePlan {
    ok: true;
    sourceUidA: string;
    sourceUidB: string;
    typeId: TowerTypeId;
    fromLevel: TowerLevel;
    toLevel: TowerLevel;
    targetSlotId: string | null;
    sourceSlotIds: string[];
    freedSlotIds: string[];
}

export class TowerMergeSystem {
    private readonly roster: TowerRoster;

    constructor(roster: TowerRoster) {
        this.roster = roster;
    }

    /** 只校验并生成合成计划，不修改任何状态。 */
    evaluate(uidA: string, uidB: string): TowerMergePlan | TowerMergeResult {
        if (uidA === uidB) {
            return {
                ok: false,
                reason: 'same-tower',
                message: '不能使用同一个炮塔进行合成。',
                sourceUidA: uidA,
                sourceUidB: uidB,
            };
        }

        const towerA = this.roster.findActiveTower(uidA);
        const towerB = this.roster.findActiveTower(uidB);
        if (!towerA || !towerB) {
            return {
                ok: false,
                reason: 'tower-not-found',
                message: '合成源中存在已销毁或不存在的炮塔。',
                sourceUidA: uidA,
                sourceUidB: uidB,
            };
        }

        if (towerA.typeId !== towerB.typeId) {
            return {
                ok: false,
                reason: 'different-type',
                message: '只有相同类型的炮塔可以合成。',
                sourceUidA: uidA,
                sourceUidB: uidB,
            };
        }

        if (towerA.level !== towerB.level) {
            return {
                ok: false,
                reason: 'different-level',
                message: '只有相同等级的炮塔可以合成。',
                sourceUidA: uidA,
                sourceUidB: uidB,
            };
        }

        const toLevel = nextTowerLevel(towerA.level);
        if (!toLevel) {
            return {
                ok: false,
                reason: 'max-level',
                message: 'Lv3 炮塔已经达到最高等级，不能继续合成。',
                sourceUidA: uidA,
                sourceUidB: uidB,
            };
        }

        const locationA = this.roster.getLocation(uidA);
        const locationB = this.roster.getLocation(uidB);
        const sourceSlotIds = [locationA, locationB]
            .filter((location): location is { kind: 'slot'; slotId: string } => location?.kind === 'slot')
            .map((location) => location.slotId)
            .filter((slotId, index, all) => all.indexOf(slotId) === index);

        const targetSlotId =
            locationA?.kind === 'slot'
                ? locationA.slotId
                : locationB?.kind === 'slot'
                  ? locationB.slotId
                  : null;

        return {
            ok: true,
            sourceUidA: uidA,
            sourceUidB: uidB,
            typeId: towerA.typeId,
            fromLevel: towerA.level,
            toLevel,
            targetSlotId,
            sourceSlotIds,
            freedSlotIds: sourceSlotIds.filter((slotId) => slotId !== targetSlotId),
        };
    }

    /** 执行合成；任何校验失败均不修改原始数据。 */
    merge(uidA: string, uidB: string): TowerMergeResult {
        const evaluated = this.evaluate(uidA, uidB);
        if (!evaluated.ok) {
            return evaluated;
        }
        const plan = evaluated as TowerMergePlan;

        // 提交前再次确认源炮塔仍有效，避免外部调用在同步流程外改变状态。
        const towerA = this.roster.findActiveTower(plan.sourceUidA);
        const towerB = this.roster.findActiveTower(plan.sourceUidB);
        if (!towerA || !towerB) {
            return {
                ok: false,
                reason: 'tower-not-found',
                message: '合成前源炮塔状态发生变化，合成已取消。',
                sourceUidA: plan.sourceUidA,
                sourceUidB: plan.sourceUidB,
            };
        }

        for (const slotId of plan.sourceSlotIds) {
            const slot = this.roster.getSlot(slotId);
            if (!slot || (slot.towerUid !== plan.sourceUidA && slot.towerUid !== plan.sourceUidB)) {
                return {
                    ok: false,
                    reason: 'commit-failed',
                    message: `部署位 ${slotId} 的源炮塔归属不一致，合成已取消。`,
                    sourceUidA: plan.sourceUidA,
                    sourceUidB: plan.sourceUidB,
                };
            }
            this.roster.clearSlotForMerge(slotId, slot.towerUid);
        }

        const removed = this.roster.removeActiveTowers([plan.sourceUidA, plan.sourceUidB]);
        if (!removed) {
            return {
                ok: false,
                reason: 'commit-failed',
                message: '移除旧炮塔失败，合成已取消。',
                sourceUidA: plan.sourceUidA,
                sourceUidB: plan.sourceUidB,
            };
        }

        const newUid = this.roster.generateUid();
        const created = this.roster.createTower(plan.typeId, plan.toLevel, {
            uid: newUid,
            mergedFrom: [plan.sourceUidA, plan.sourceUidB],
        });
        if (!created.ok || !created.tower) {
            return {
                ok: false,
                reason: 'commit-failed',
                message: created.message ?? '创建合成炮塔失败。',
                sourceUidA: plan.sourceUidA,
                sourceUidB: plan.sourceUidB,
            };
        }

        if (plan.targetSlotId) {
            const occupy = this.roster.occupySlot(plan.targetSlotId, created.tower.uid);
            if (!occupy.ok) {
                return {
                    ok: false,
                    reason: 'commit-failed',
                    message: occupy.message ?? '新炮塔占用部署位失败。',
                    newTower: created.tower,
                    targetSlotId: plan.targetSlotId,
                    sourceUidA: plan.sourceUidA,
                    sourceUidB: plan.sourceUidB,
                };
            }
        }

        return {
            ok: true,
            newTower: created.tower,
            targetSlotId: plan.targetSlotId,
            freedSlotIds: plan.freedSlotIds,
            sourceUidA: plan.sourceUidA,
            sourceUidB: plan.sourceUidB,
        };
    }
}
