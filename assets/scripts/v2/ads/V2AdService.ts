/**
 * G4 广告服务（纯 TS，不依赖 'cc'，不直接调用微信广告 API）。
 *
 * 通过 V2AdAdapter（G5 默认不可用；正式运行时由 V2AppContext.createProductionAdAdapter 包装 WeChatAdapter；
 * 测试显式注入 Stub/自定义适配器）
 * 提供两个点位：
 *  - 'gold_double'：胜利结算后观看激励视频，获得本次基础金币奖励的 50%（每次胜利最多一次）。
 *  - 'revive'：失败结算时观看激励视频，复活一次（每局最多 1 次，恢复 2 生命，不超过最大生命，从当前波次继续）。
 *
 * 统一结果 V2RewardedAdResult：success / cancelled / failed / not_available / busy / timeout。
 * 广告加载/播放/成功/失败/取消/关闭均有明确状态，重复回调不重复发奖。
 */

import type { V2AdAdapter, V2AdResult, V2AppContext } from '../app/V2AppContext';
import { createUnavailableAdAdapter } from '../app/V2AppContext';
import { V2_AD_GOLD_DOUBLE_RATIO, V2_REVIVE_RULE } from '../config/V2EconomyConfig';

export type V2RewardedAdStatus = 'success' | 'cancelled' | 'failed' | 'not_available' | 'busy' | 'timeout';

export interface V2RewardedAdResult {
    ok: boolean;
    status: V2RewardedAdStatus;
    /** 失败原因（来自适配器或本地） */
    reason?: string;
    placement: 'revive' | 'gold_double';
}

export type V2AdPlacementV2 = 'revive' | 'gold_double';

/** 把适配器结果统一为 V2RewardedAdResult */
export function normalizeAdResult(placement: V2AdPlacementV2, raw: V2AdResult | null | undefined): V2RewardedAdResult {
    if (!raw) {
        return { ok: false, status: 'failed', reason: 'empty_result', placement };
    }
    if (raw.ok) {
        return { ok: true, status: 'success', placement };
    }
    const reason = raw.reason ?? 'failed';
    let status: V2RewardedAdStatus;
    switch (reason) {
        case 'cancelled':
        case 'aborted':
            status = 'cancelled';
            break;
        case 'not_available':
        case 'unavailable':
        case 'not_configured':
            status = 'not_available';
            break;
        case 'busy':
            status = 'busy';
            break;
        case 'timeout':
            status = 'timeout';
            break;
        default:
            status = 'failed';
            break;
    }
    return { ok: false, status, reason, placement };
}

/** 微信环境适配器：包装 WeChatAdapter.showRewardedVideo，不直接把 wx API 暴露给业务层 */
export function createWeChatAdAdapter(show: (placement: 'revive' | 'gold_double' | 'skill_refresh') => Promise<{ ok: boolean; reason?: string }>): V2AdAdapter {
    return {
        async showRewardedVideo(placement) {
            try {
                const result = await show(placement);
                return { ok: Boolean(result && result.ok), reason: result?.reason };
            } catch (err) {
                return { ok: false, reason: 'error' };
            }
        },
    };
}

export class V2AdService {
    private readonly adapter: V2AdAdapter;
    private busy = false;
    private lastResult: V2RewardedAdResult | null = null;

    constructor(adapter?: V2AdAdapter) {
        // G5 发布安全：未注入适配器时返回 not_available，绝不默认成功
        this.adapter = adapter ?? createUnavailableAdAdapter();
    }

    /** 展示激励视频（统一状态；同一时刻只允许一个广告展示） */
    async show(placement: V2AdPlacementV2): Promise<V2RewardedAdResult> {
        if (this.busy) {
            const busy: V2RewardedAdResult = { ok: false, status: 'busy', reason: 'busy', placement };
            this.lastResult = busy;
            return busy;
        }
        this.busy = true;
        try {
            const raw = await this.adapter.showRewardedVideo(placement);
            const result = normalizeAdResult(placement, raw);
            this.lastResult = result;
            return result;
        } catch {
            const result: V2RewardedAdResult = { ok: false, status: 'failed', reason: 'exception', placement };
            this.lastResult = result;
            return result;
        } finally {
            this.busy = false;
        }
    }

    getLastResult(): V2RewardedAdResult | null {
        return this.lastResult;
    }

    isBusy(): boolean {
        return this.busy;
    }

    /** 胜利额外金币 = 基础金币奖励的 50%（向下取整） */
    static computeGoldDoubleBonus(baseRewardCoins: number): number {
        if (!Number.isFinite(baseRewardCoins) || baseRewardCoins <= 0) {
            return 0;
        }
        return Math.floor(baseRewardCoins * V2_AD_GOLD_DOUBLE_RATIO);
    }

    /** 复活可恢复生命（不超过最大生命） */
    static computeReviveLives(livesRemaining: number, maxLives: number): number {
        const base = Math.max(1, Math.floor(maxLives));
        if (!Number.isFinite(livesRemaining)) {
            return base;
        }
        return Math.max(0, Math.min(base, Math.floor(livesRemaining) + V2_REVIVE_RULE.reviveLives));
    }
}

/** 从 V2AppContext 构造（使用其 ads 适配器） */
export function createV2AdServiceFromContext(context: Pick<V2AppContext, 'ads'>): V2AdService {
    return new V2AdService(context.ads);
}
