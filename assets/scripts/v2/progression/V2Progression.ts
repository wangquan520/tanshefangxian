/**
 * v2 进度系统（G1）。
 *
 * 负责：金币读取、关卡解锁判断、星级读取、通关记录、首通奖励领取。
 * 由 V2Progression 持有 V2SaveAdapter，负责进度和奖励事务；View 不允许直接修改存档。
 *
 * 关键约束（ChatGPT G1 任务书）：
 *  - completeLevel(levelId, stars, reward) 与 claimFirstClearReward(levelId) 必须明确区分：
 *    通关记录不等于领取奖励；首通奖励只能由后者发放一次，且重复通关不重复发放。
 *  - 星级记录采用历史最高值（降低不会覆盖）。
 *  - 通关后解锁下一关；最后一关通关不能生成第七关。
 *  - 所有扣币/加币/解锁/首通标记必须持久化，失败时回滚，保持事务一致性。
 *  - 纯 TS，不依赖 'cc'。
 */

import type { V2SaveAdapter } from '../adapters/V2SaveAdapter';
import {
    V2_LEVEL_IDS,
    V2_LEVEL_THEMES,
    getV2FirstClearReward,
    getV2LevelThemeById,
    getV2LevelThemeByOrder,
} from '../config/V2LevelConfig';
import { V2_PRODUCTION_RULES } from '../config/V2GameConfig';
import { getV2LevelReward } from '../config/V2EconomyConfig';
import {
    V2LevelUnlockSystem,
    levelIdOfOrder,
    orderOf,
    type V2LevelUnlockSystemLike,
} from './V2LevelUnlockSystem';

export interface V2LevelSummaryView {
    id: string;
    order: number;
    name: string;
    theme: string;
    unlocked: boolean;
    stars: number;
    /** 首通奖励金币（关卡配置） */
    firstClearReward: number;
    /** 首通奖励是否已领取 */
    firstClearClaimed: boolean;
    /** 是否已通关（历史最高星级 > 0） */
    cleared: boolean;
}

export interface V2CompleteLevelResult {
    ok: boolean;
    reason?: 'invalid-level' | 'invalid-stars' | 'invalid-reward' | 'save-failed';
    /** 记录后的最高星级 */
    stars: number;
    /** 本次通关解锁的下一关 id；未解锁新关卡为 null */
    unlockedLevelId: string | null;
    /** 本次通关实际发放的即时奖励金币（reward 参数） */
    rewardCoins: number;
}

export class V2Progression {
    private readonly save: V2SaveAdapter;
    private readonly unlockSystem: V2LevelUnlockSystem;

    constructor(save: V2SaveAdapter) {
        this.save = save;
        this.unlockSystem = new V2LevelUnlockSystem(() => this.save.getData().unlockedLevel);
    }

    /** 当前 v2 独立金币 */
    getTotalCoins(): number {
        return this.save.getData().totalCoins;
    }

    /** 面向 UI 的统一解锁规则对象（只读判断） */
    getUnlockSystem(): V2LevelUnlockSystemLike {
        return this.unlockSystem;
    }

    /** 当前已解锁到第几关（序号 1..6） */
    getUnlockedLevelOrder(): number {
        return this.unlockSystem.getUnlockedLevelOrder();
    }

    /** 当前已解锁到第几关的 id */
    getUnlockedLevelId(): string {
        return this.unlockSystem.getUnlockedLevel();
    }

    /** 某关是否解锁（接受 levelId） */
    isLevelUnlocked(levelId: string): boolean {
        return this.unlockSystem.isLevelUnlocked(levelId);
    }

    /** 某关历史最高星级（0..3） */
    getLevelStars(levelId: string): number {
        return this.save.getLevelStars(levelId);
    }

    /** 某关首通奖励是否已领取 */
    isFirstClearClaimed(levelId: string): boolean {
        return this.save.getData().firstClearClaimed.includes(levelId);
    }

    /** 某关首通奖励金币（关卡配置） */
    getFirstClearReward(levelId: string): number {
        return getV2FirstClearReward(levelId);
    }

    /** 六关摘要列表（固定 6 关，按 order 升序） */
    getLevelSummaries(): V2LevelSummaryView[] {
        return V2_LEVEL_THEMES.map((theme) => {
            const stars = this.getLevelStars(theme.id);
            return {
                id: theme.id,
                order: theme.order,
                name: theme.name,
                theme: theme.theme,
                unlocked: this.isLevelUnlocked(theme.id),
                stars,
                firstClearReward: getV2FirstClearReward(theme.id),
                firstClearClaimed: this.isFirstClearClaimed(theme.id),
                cleared: stars > 0,
            };
        });
    }

    /**
     * 记录一次通关：
     *  - 校验 levelId（必须是 6 关之一）、stars（0..3 整数）、reward（非负有限数）；
     *  - 更新历史最高星级（只升不降）；
     *  - 立即发放本次通关奖励金币 reward（奖励由调用方/关卡配置给出）；
     *  - 解锁下一关（最后一关不会再生成第 7 关）；
     *  - 记录胜利统计并持久化；持久化失败时整体回滚。
     * 注意：这里不标记首通奖励领取；首通奖励只能通过 claimFirstClearReward 领取。
     */
    completeLevel(levelId: string, stars: number, reward: number): V2CompleteLevelResult {
        const theme = getV2LevelThemeById(levelId);
        if (!theme) {
            return { ok: false, reason: 'invalid-level', stars: 0, unlockedLevelId: null, rewardCoins: 0 };
        }
        if (!Number.isInteger(stars) || stars < 0 || stars > 3) {
            return { ok: false, reason: 'invalid-stars', stars: this.getLevelStars(levelId), unlockedLevelId: null, rewardCoins: 0 };
        }
        if (typeof reward !== 'number' || !Number.isFinite(reward) || reward < 0) {
            return { ok: false, reason: 'invalid-reward', stars: this.getLevelStars(levelId), unlockedLevelId: null, rewardCoins: 0 };
        }

        const data = this.save.getData();
        const prevCoins = data.totalCoins;
        const prevStars = data.levelStars[levelId] ?? 0;
        const prevUnlocked = data.unlockedLevel;
        const prevWins = data.statistics.totalWins;

        const nextStars = this.save.setLevelStars(levelId, stars);
        const rewardInt = Math.floor(reward);
        if (rewardInt > 0) {
            this.save.addCoins(rewardInt);
        }

        let unlockedLevelId: string | null = null;
        const nextOrder = theme.order + 1;
        if (nextOrder <= V2_PRODUCTION_RULES.levelCount) {
            const nextId = levelIdOfOrder(nextOrder);
            if (nextId && nextOrder > data.unlockedLevel) {
                this.save.unlockLevel(nextOrder);
                unlockedLevelId = nextId;
            }
        }
        this.save.recordWin();

        const saved = this.save.save();
        if (!saved) {
            // 回滚内存状态
            data.totalCoins = prevCoins;
            if (prevStars > 0) {
                data.levelStars[levelId] = prevStars;
            } else {
                delete data.levelStars[levelId];
            }
            data.unlockedLevel = prevUnlocked;
            data.statistics.totalWins = prevWins;
            return { ok: false, reason: 'save-failed', stars: prevStars, unlockedLevelId: null, rewardCoins: 0 };
        }

        return {
            ok: true,
            stars: nextStars,
            unlockedLevelId,
            rewardCoins: rewardInt,
        };
    }

    /**
     * 领取某关首通奖励（只能领取一次）：
     *  - 关卡必须存在且已通关（历史最高星级 > 0）；
     *  - 未领取过；奖励金币来自关卡配置；
     *  - 标记已领取并加金币，持久化；持久化失败时回滚。
     */
    claimFirstClearReward(levelId: string): boolean {
        const theme = getV2LevelThemeById(levelId);
        if (!theme) {
            return false;
        }
        const data = this.save.getData();
        if (data.firstClearClaimed.includes(levelId)) {
            return false;
        }
        if (this.save.getLevelStars(levelId) <= 0) {
            return false;
        }
        const reward = getV2FirstClearReward(levelId);
        const prevCoins = data.totalCoins;
        const prevClaimedLen = data.firstClearClaimed.length;

        if (reward > 0) {
            this.save.addCoins(reward);
        }
        this.save.markFirstClearClaimed(levelId);

        const saved = this.save.save();
        if (!saved) {
            data.totalCoins = prevCoins;
            data.firstClearClaimed.length = prevClaimedLen;
            return false;
        }
        return true;
    }

    /** G4：Boss 首杀奖励是否已领取 */
    isBossFirstKillClaimed(levelId: string): boolean {
        return this.save.isBossFirstKillClaimed(levelId);
    }

    /** G4：首次三星奖励是否已领取 */
    isThreeStarBonusClaimed(levelId: string): boolean {
        return this.save.isThreeStarBonusClaimed(levelId);
    }

    /**
     * G4：领取 Boss 首杀奖励（每关仅一次）：
     *  - 关卡存在、已通关（星级>0）、本次/历史 Boss 已击败（由调用方通过 markBossKillClaim 关联，
     *    这里以 totalBossKills>0 或关卡已通关为准——更严格地由 settle 流程传入 bossDefeated）；
     *  - 使用独立标记集 `bossFirstKillClaimed`，不依赖 totalBossKills 的累计值。
     */
    claimBossFirstKillReward(levelId: string, bossDefeated: boolean): boolean {
        const theme = getV2LevelThemeById(levelId);
        if (!theme || !bossDefeated) {
            return false;
        }
        if (this.save.getLevelStars(levelId) <= 0) {
            return false;
        }
        if (this.save.isBossFirstKillClaimed(levelId)) {
            return false;
        }
        const reward = getV2LevelReward(levelId).firstBossKillCoins;
        const data = this.save.getData();
        const prevCoins = data.totalCoins;
        const prevLen = (data.bossFirstKillClaimed ?? []).length;
        if (reward > 0) {
            this.save.addCoins(reward);
        }
        this.save.markBossFirstKillClaimed(levelId);
        const saved = this.save.save();
        if (!saved) {
            data.totalCoins = prevCoins;
            if (data.bossFirstKillClaimed) {
                data.bossFirstKillClaimed.length = prevLen;
            }
            return false;
        }
        return true;
    }

    /** G4：当前历史最高星级（用于判断是否首次获得三星） */
    getHistoricalStars(levelId: string): number {
        return this.save.getLevelStars(levelId);
    }

    /**
     * G4：领取首次三星奖励（每关仅一次）：
     *  - 本次结算星级必须为 3（历史最高星级必须由本次或既往达到 3 星，即 getLevelStars===3）；
     *    调用方应在 completeLevel 之前记录“通关前历史星级”，以便只对“首次达到三星”的那一次发放；
     *  - 使用独立标记集 `threeStarBonusClaimed`；已领取过返回 false。
     */
    claimThreeStarBonus(levelId: string, currentStars: number): boolean {
        const theme = getV2LevelThemeById(levelId);
        if (!theme || currentStars < 3) {
            return false;
        }
        if (this.save.getLevelStars(levelId) < 3) {
            return false;
        }
        if (this.save.isThreeStarBonusClaimed(levelId)) {
            return false;
        }
        const reward = getV2LevelReward(levelId).threeStarBonusCoins;
        const data = this.save.getData();
        const prevCoins = data.totalCoins;
        const prevLen = (data.threeStarBonusClaimed ?? []).length;
        if (reward > 0) {
            this.save.addCoins(reward);
        }
        this.save.markThreeStarBonusClaimed(levelId);
        const saved = this.save.save();
        if (!saved) {
            data.totalCoins = prevCoins;
            if (data.threeStarBonusClaimed) {
                data.threeStarBonusClaimed.length = prevLen;
            }
            return false;
        }
        return true;
    }

    /**
     * 只记录通关（不发放金币、不发首通奖励），供 G2 战斗结算或测试预置进度使用。
     * 仍会更新星级、解锁下一关、记录胜利并持久化。
     */
    recordLevelClear(levelId: string, stars: number): V2CompleteLevelResult {
        return this.completeLevel(levelId, stars, 0);
    }

    /**
     * 直接在当前 V2SaveAdapter 上调整金币（仅供 G2 奖励结算/测试预置使用，UI 不得调用）。
     * 返回是否成功并持久化。
     */
    addCoinsForReward(amount: number): boolean {
        if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
            return false;
        }
        this.save.addCoins(Math.floor(amount));
        const saved = this.save.save();
        if (!saved) {
            this.save.getData().totalCoins = Math.max(0, this.save.getData().totalCoins - Math.floor(amount));
            return false;
        }
        return true;
    }

    /** 便捷方法：当前已解锁关卡序号对应的 id 列表（1..unlockedOrder） */
    getUnlockedLevelIds(): string[] {
        const order = this.getUnlockedLevelOrder();
        const out: string[] = [];
        for (const id of V2_LEVEL_IDS) {
            const o = orderOf(id);
            if (o !== null && o <= order) {
                out.push(id);
            }
        }
        return out;
    }

    /** 按序号获取关卡主题 */
    getLevelTheme(order: number): { id: string; order: number; name: string; theme: string } | null {
        return getV2LevelThemeByOrder(order);
    }
}
