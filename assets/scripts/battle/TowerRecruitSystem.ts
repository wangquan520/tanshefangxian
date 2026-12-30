/**
 * v2 随机招募系统。
 *
 * 招募流程拆成“生成选项”和“确认选择”两步：
 * 1. startRecruit 只检查当前能量并生成三选一，不扣费、不创建炮塔；
 * 2. chooseOffer 再次校验费用、选项和索引，扣费并创建唯一炮塔；
 * 3. cancelRecruit 记录取消，不扣费、不创建炮塔。
 *
 * 随机数由构造函数注入，默认使用固定种子的 Mulberry32，不污染战斗 RNG。
 */

import {
    getTowerConfig,
    TOWER_TYPE_IDS,
    type TowerTypeId,
} from './TowerConfig';
import {
    TowerRoster,
    type RecruitRecord,
    type TowerInstance,
} from './TowerRoster';
import { createTowerRng, pickRandomTowerIndex, type TowerRng } from './TowerRandom';

export interface TowerRecruitOffer {
    offerId: string;
    typeId: TowerTypeId;
    cost: number;
}

export type RecruitFailureReason =
    | 'insufficient-energy'
    | 'invalid-offers'
    | 'invalid-selected-index'
    | 'selected-type-mismatch'
    | 'energy-changed'
    | 'create-tower-failed';

export interface RecruitStartResult {
    ok: boolean;
    reason?: RecruitFailureReason;
    message?: string;
    offers?: TowerRecruitOffer[];
    seed?: number;
}

export interface RecruitChooseResult {
    ok: boolean;
    reason?: RecruitFailureReason;
    message?: string;
    tower?: TowerInstance;
    record?: RecruitRecord;
}

export interface RecruitCancelResult {
    ok: boolean;
    reason?: RecruitFailureReason;
    message?: string;
    record?: RecruitRecord;
}

export const RECRUIT_OPTION_COUNT = 3;

export class TowerRecruitSystem {
    private readonly roster: TowerRoster;
    private readonly rng: TowerRng;
    private readonly seed: number;
    private offerCounter = 0;

    constructor(roster: TowerRoster, seed: number = 20261229, rng?: TowerRng) {
        this.roster = roster;
        this.seed = seed >>> 0;
        this.rng = rng ?? createTowerRng(this.seed);
    }

    getSeed(): number {
        return this.seed;
    }

    /** 检查能量并生成三个随机选项；此方法不扣费。 */
    startRecruit(count: number = RECRUIT_OPTION_COUNT): RecruitStartResult {
        if (!Number.isInteger(count) || count <= 0) {
            return {
                ok: false,
                reason: 'invalid-offers',
                message: '招募选项数量必须是正整数。',
            };
        }

        const minCost = Math.min(...TOWER_TYPE_IDS.map((id) => getTowerConfig(id).baseRecruitCost));
        if (!this.roster.canAfford(minCost)) {
            return {
                ok: false,
                reason: 'insufficient-energy',
                message: '能量不足，无法生成招募选项。',
                seed: this.seed,
            };
        }

        const offers = this.generateOffers(count);
        return { ok: true, offers, seed: this.seed };
    }

    generateOffers(count: number = RECRUIT_OPTION_COUNT): TowerRecruitOffer[] {
        if (!Number.isInteger(count) || count <= 0) {
            throw new RangeError('招募选项数量必须是正整数。');
        }

        return Array.from({ length: count }, () => {
            const typeId = TOWER_TYPE_IDS[pickRandomTowerIndex(this.rng, TOWER_TYPE_IDS.length)];
            this.offerCounter += 1;
            return {
                offerId: `offer-${String(this.offerCounter).padStart(4, '0')}`,
                typeId,
                cost: getTowerConfig(typeId).baseRecruitCost,
            };
        });
    }

    /** 玩家确认选项：重新校验能量，扣费、创建炮塔并写入完成记录。 */
    chooseOffer(offers: readonly TowerRecruitOffer[], selectedIndex: number): RecruitChooseResult {
        const validation = this.validateOffers(offers);
        if (!validation.ok) {
            return validation;
        }
        if (!Number.isInteger(selectedIndex) || selectedIndex < 0 || selectedIndex >= offers.length) {
            return {
                ok: false,
                reason: 'invalid-selected-index',
                message: '选择的招募选项索引无效。',
            };
        }

        const selected = offers[selectedIndex];
        if (!selected || !TOWER_TYPE_IDS.includes(selected.typeId)) {
            return {
                ok: false,
                reason: 'invalid-offers',
                message: '选中的炮塔类型无效。',
            };
        }

        const cost = getTowerConfig(selected.typeId).baseRecruitCost;
        if (selected.cost !== cost) {
            return {
                ok: false,
                reason: 'selected-type-mismatch',
                message: '招募选项费用与当前配置不一致。',
            };
        }

        const deduct = this.roster.deductEnergy(cost);
        if (!deduct.ok) {
            return {
                ok: false,
                reason: deduct.reason === 'insufficient-energy' ? 'energy-changed' : 'insufficient-energy',
                message: deduct.message,
            };
        }

        const created = this.roster.createTower(selected.typeId, 1);
        if (!created.ok || !created.tower) {
            // 正常情况下扣费后创建不会失败；若发生 UID/配置异常，回滚本次扣费。
            this.roster.addEnergy(cost);
            return {
                ok: false,
                reason: 'create-tower-failed',
                message: created.message ?? '炮塔创建失败，费用已回滚。',
            };
        }

        const record = this.roster.addRecruitRecord({
            status: 'completed',
            seed: this.seed,
            offers: offers.map((offer) => offer.typeId),
            selectedIndex,
            selectedTypeId: selected.typeId,
            cost,
            towerUid: created.tower.uid,
        });

        return { ok: true, tower: created.tower, record };
    }

    /** 取消招募：不扣费、不创建炮塔，但记录本次选项和取消状态。 */
    cancelRecruit(offers: readonly TowerRecruitOffer[]): RecruitCancelResult {
        const validation = this.validateOffers(offers);
        if (!validation.ok) {
            return {
                ok: false,
                reason: validation.reason,
                message: validation.message,
            };
        }

        const record = this.roster.addRecruitRecord({
            status: 'cancelled',
            seed: this.seed,
            offers: offers.map((offer) => offer.typeId),
            selectedIndex: null,
            selectedTypeId: null,
            cost: null,
            towerUid: null,
        });

        return { ok: true, record };
    }

    private validateOffers(
        offers: readonly TowerRecruitOffer[],
    ): { ok: true } | { ok: false; reason: 'invalid-offers'; message: string } {
        if (!Array.isArray(offers) || offers.length !== RECRUIT_OPTION_COUNT) {
            return {
                ok: false,
                reason: 'invalid-offers',
                message: `必须提供 ${RECRUIT_OPTION_COUNT} 个有效招募选项。`,
            };
        }

        for (const offer of offers) {
            if (
                !offer ||
                typeof offer.offerId !== 'string' ||
                !TOWER_TYPE_IDS.includes(offer.typeId) ||
                !Number.isInteger(offer.cost) ||
                offer.cost < 0
            ) {
                return {
                    ok: false,
                    reason: 'invalid-offers',
                    message: '招募选项包含无效类型、费用或 ID。',
                };
            }
            if (offer.cost !== getTowerConfig(offer.typeId).baseRecruitCost) {
                return {
                    ok: false,
                    reason: 'invalid-offers',
                    message: '招募选项费用与配置不一致。',
                };
            }
        }

        return { ok: true };
    }
}
