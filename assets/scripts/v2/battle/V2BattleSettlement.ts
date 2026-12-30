/**
 * v2 战斗结算与存档写入（G2）。
 *
 * 职责：把一场战斗的结果原子地写入 V2Progression/V2SaveAdapter：
 *  - 胜利：记录通关（历史最高星级、解锁下一关、统计胜利），首次通关时领取首通奖励；
 *    G2 普通通关奖励默认 0（G4 定稿奖励配置后传入 rewardCoins）。
 *  - 失败：只记录失败统计，不更新星级、不解锁、不发放任何通关奖励。
 *  - 同一场战斗只允许结算一次（调用方保证或由本模块标记）。
 *  - 存档失败时明确返回 saved=false 与 saveError，不产生“已保存”假象。
 *
 * 纯 TS，不依赖 'cc'。
 */

import type { V2Progression } from '../progression/V2Progression';
import type { V2SaveAdapter } from '../adapters/V2SaveAdapter';
import { buildBattleResult, type V2BattleResultInput } from './V2BattleResult';
import type { V2BattleLevelConfig, V2BattleResult } from './V2BattleTypes';

export interface V2BattleSettlementOptions {
    progression: V2Progression;
    save: V2SaveAdapter;
    levelConfig: Pick<V2BattleLevelConfig, 'id' | 'order' | 'starThresholds'>;
    /** 普通通关奖励金币（G2 默认 0；G4 使用关卡奖励配置） */
    clearRewardCoins?: number;
    /** 首通奖励是否发放（默认 true；奖励数额来自 V2Progression.getFirstClearReward） */
    grantFirstClearReward?: boolean;
}

function restoreSave(save: V2SaveAdapter, snapshot: unknown): void {
    // 直接回写内存对象字段，保证与存档结构一致；不触发额外持久化
    const data = save.getData();
    const snap = snapshot as typeof data;
    data.totalCoins = snap.totalCoins;
    data.unlockedLevel = snap.unlockedLevel;
    data.levelStars = { ...snap.levelStars };
    data.firstClearClaimed = [...snap.firstClearClaimed];
    data.statistics = { ...snap.statistics };
}

/** 结算所选关卡的战斗结果并写入进度存档 */
export function settleBattleResult(input: V2BattleResultInput, options: V2BattleSettlementOptions): V2BattleResult {
    const { progression, save, levelConfig } = options;
    const levelId = levelConfig.id;
    const threshold = levelConfig.starThresholds;
    const result = buildBattleResult(input, threshold);

    if (!input.victory) {
        // 失败：只记录失败，不发放任何通关奖励 / 不更新星级 / 不解锁
        const before = JSON.stringify(save.getData());
        save.recordLoss();
        const saved = save.save();
        if (!saved) {
            try {
                restoreSave(save, JSON.parse(before));
            } catch {
                // ignore
            }
            result.saved = false;
            result.saveError = 'save-failed';
            result.rewardCoins = 0;
            result.firstClearRewardGranted = false;
            return result;
        }
        result.saved = true;
        result.rewardCoins = 0;
        result.firstClearRewardGranted = false;
        return result;
    }

    // 胜利：记录通关（星级、解锁、统计胜利）→ 首次通关领取首通奖励
    const before = JSON.stringify(save.getData());
    const clearReward = Math.max(0, Math.floor(options.clearRewardCoins ?? 0));
    if (input.stats.bossDefeated) {
        save.recordBossKill();
    }
    const complete = progression.completeLevel(levelId, result.stars, clearReward);
    if (!complete.ok) {
        // 写入失败或关卡无效：恢复现场，明确告知未保存
        try {
            restoreSave(save, JSON.parse(before));
        } catch {
            // ignore
        }
        result.saved = false;
        result.saveError = complete.reason ?? 'save-failed';
        result.rewardCoins = 0;
        result.firstClearRewardGranted = false;
        return result;
    }

    let firstClearGranted = false;
    let firstClearFailed = false;
    const wantedFirstClear = options.grantFirstClearReward !== false;
    if (wantedFirstClear) {
        const alreadyClaimed = progression.isFirstClearClaimed(levelId);
        if (!alreadyClaimed) {
            const claimed = progression.claimFirstClearReward(levelId);
            firstClearGranted = claimed;
            if (!claimed) {
                // claimFirstClearReward 内部已回滚；通关记录本身已保存，首通奖励未发放（下次通关可再领取）
                firstClearFailed = true;
            }
        }
    }

    const firstClearCoin = firstClearGranted ? progression.getFirstClearReward(levelId) : 0;
    result.rewardCoins = clearReward + firstClearCoin;
    result.firstClearRewardGranted = firstClearGranted;
    result.saved = true;
    if (firstClearFailed) {
        result.saveError = 'first-clear-claim-failed';
    }
    return result;
}
