/**
 * v2 存档适配器（G0 产品契约）。
 *
 * 只负责 v2 独立存档（key: tance_save_v2）的读写；不修改 v1 的 SaveManager 与 tance_save_v1 存档。
 * 存储后端复用 v1 的 StorageLike 接口（localStorage / 微信 storage 包装都满足）。
 */
import type { StorageLike } from '../../progression/SaveManager';
import {
    V2_SAVE_KEY,
    V2_SAVE_VERSION,
    createDefaultV2Save,
    sanitizeV2Save,
    type V2SaveData,
} from '../config/V2SaveSchema';

export class V2SaveAdapter {
    private readonly storage: StorageLike;
    private data: V2SaveData;

    constructor(storage: StorageLike) {
        this.storage = storage;
        this.data = this.load();
    }

    /** 从存储读取并校验；损坏数据回退默认值 */
    load(): V2SaveData {
        let raw: unknown = null;
        try {
            const text = this.storage.getItem(V2_SAVE_KEY);
            if (text) {
                raw = JSON.parse(text);
            }
        } catch {
            raw = null;
        }
        this.data = sanitizeV2Save(raw);
        return this.data;
    }

    getData(): V2SaveData {
        return this.data;
    }

    /** 写回存储；返回是否成功 */
    save(): boolean {
        try {
            this.storage.setItem(V2_SAVE_KEY, JSON.stringify(this.data));
            return true;
        } catch {
            return false;
        }
    }

    /** 重置为默认存档 */
    reset(): V2SaveData {
        this.data = createDefaultV2Save();
        this.save();
        return this.data;
    }

    addCoins(amount: number): number {
        if (!Number.isFinite(amount) || amount <= 0) {
            return this.data.totalCoins;
        }
        this.data.totalCoins = Math.floor(this.data.totalCoins + amount);
        return this.data.totalCoins;
    }

    spendCoins(amount: number): boolean {
        if (!Number.isInteger(amount) || amount < 0 || this.data.totalCoins < amount) {
            return false;
        }
        this.data.totalCoins -= amount;
        return true;
    }

    setLevelStars(levelId: string, stars: number): number {
        const clamped = Math.max(0, Math.min(3, Math.floor(stars)));
        const current = this.data.levelStars[levelId] ?? 0;
        if (clamped > current) {
            this.data.levelStars[levelId] = clamped;
        }
        return this.data.levelStars[levelId] ?? 0;
    }

    getLevelStars(levelId: string): number {
        return this.data.levelStars[levelId] ?? 0;
    }

    unlockLevel(order: number): void {
        const clamped = Math.max(1, Math.min(6, Math.floor(order)));
        if (clamped > this.data.unlockedLevel) {
            this.data.unlockedLevel = clamped;
        }
    }

    markFirstClearClaimed(levelId: string): boolean {
        if (this.data.firstClearClaimed.includes(levelId)) {
            return false;
        }
        this.data.firstClearClaimed.push(levelId);
        return true;
    }

    /** G4：Boss 首杀奖励是否已领取 */
    isBossFirstKillClaimed(levelId: string): boolean {
        return (this.data.bossFirstKillClaimed ?? []).includes(levelId);
    }

    /** G4：标记 Boss 首杀奖励已领取；重复标记返回 false */
    markBossFirstKillClaimed(levelId: string): boolean {
        if (!this.data.bossFirstKillClaimed) {
            this.data.bossFirstKillClaimed = [];
        }
        if (this.data.bossFirstKillClaimed.includes(levelId)) {
            return false;
        }
        this.data.bossFirstKillClaimed.push(levelId);
        return true;
    }

    /** G4：首次三星奖励是否已领取 */
    isThreeStarBonusClaimed(levelId: string): boolean {
        return (this.data.threeStarBonusClaimed ?? []).includes(levelId);
    }

    /** G4：标记首次三星奖励已领取；重复标记返回 false */
    markThreeStarBonusClaimed(levelId: string): boolean {
        if (!this.data.threeStarBonusClaimed) {
            this.data.threeStarBonusClaimed = [];
        }
        if (this.data.threeStarBonusClaimed.includes(levelId)) {
            return false;
        }
        this.data.threeStarBonusClaimed.push(levelId);
        return true;
    }

    recordWin(): void {
        this.data.statistics.totalWins += 1;
    }

    recordLoss(): void {
        this.data.statistics.totalLosses += 1;
    }

    recordBossKill(): void {
        this.data.statistics.totalBossKills += 1;
    }

    /** 保留版本字段（未来迁移用） */
    getVersion(): number {
        return this.data.version ?? V2_SAVE_VERSION;
    }
}
