/**
 * SaveManager —— 本地存档读写与校验（纯 TS，不依赖 'cc'）
 *
 * 对应 sign.md 10.3「保存关卡进度和升级数据」「数据存储：微信本地 Storage」。
 * 职责：只负责存档的序列化、反序列化、字段校验与持久化；
 *       升级规则与价格由 UpgradeManager 提供。
 *
 * 设计：
 *  - StorageLike 由构造注入，便于测试与平台适配：
 *      微信环境由 WeChatAdapter 传入 wx.getStorageSync/setStorageSync 包装；
 *      浏览器/编辑器用 localStorage；
 *      都没有时回退到内存 Map（进程内有效，重启丢失）。
 *  - 存储 key 统一为 tance_save_v1。
 *  - 读取时若 JSON 损坏或字段缺失/非法，回退默认值并与合法字段合并，绝不抛异常。
 */

import { LEVEL_COUNT } from '../core/ConfigManager';
import {
    UPGRADE_DEFS,
    UPGRADE_IDS,
    isUpgradeId,
    tryUpgrade,
    type UpgradeId,
    type UpgradeResult,
} from './UpgradeManager';

/** 存档存储 key */
export const SAVE_KEY = 'tance_save_v1';

/** 存档结构版本号（结构不兼容变更时递增） */
export const SAVE_VERSION = 1;

/** 最小存储接口（localStorage 与微信 storage 包装都满足） */
export interface StorageLike {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem?(key: string): void;
}

/** 永久升级等级（与 UpgradeManager 的 3 项对应） */
export interface SaveUpgrades {
    attack: number;
    fireSpeed: number;
    life: number;
}

/**
 * 玩家设置（第一版：音效/震动开关；Step 5 扩展可选 muted/volume）。
 * muted 与 volume 为可选字段：旧存档没有这两个字段时不写入默认值，保持 sanitize 结果与旧测试兼容。
 */
export interface SaveSettings {
    sound: boolean;
    vibrate: boolean;
    /** 静音（可选；缺省视为 false）。由 AudioState / GameManager 维护 */
    muted?: boolean;
    /** 音量 0~1（可选；缺省视为 1） */
    volume?: number;
}

/** 存档数据结构 */
export interface SaveData {
    /** 存档版本 */
    version: number;
    /** 已通关的关卡编号列表（1~5，升序、去重） */
    clearedLevels: number[];
    /** 当前金币（非负整数） */
    gold: number;
    /** 永久升级等级 */
    upgrades: SaveUpgrades;
    /** 累计击杀数（非负整数） */
    totalKills: number;
    /** 到达过的最高关卡（1~5；未开始过为 1） */
    bestLevel: number;
    /** 玩家设置 */
    settings: SaveSettings;
    /** 第 1 关新手引导是否已完成（Step 5 新增；旧存档缺省为 false） */
    tutorialDone: boolean;
}

/** 创建空白默认存档 */
export function createDefaultSave(): SaveData {
    return {
        version: SAVE_VERSION,
        clearedLevels: [],
        gold: 0,
        upgrades: { attack: 0, fireSpeed: 0, life: 0 },
        totalKills: 0,
        bestLevel: 1,
        settings: { sound: true, vibrate: true },
        tutorialDone: false,
    };
}

/** 把未知值规整为非负整数；只接受 number 类型（boolean/null/字符串等一律回退 fallback） */
function toNonNegInt(value: unknown, fallback: number = 0): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        return fallback;
    }
    return Math.max(0, Math.floor(value));
}

/** 把未知值规整到 [min, max] 的整数；只接受 number 类型（其他类型回退 fallback） */
function toClampedInt(value: unknown, min: number, max: number, fallback: number): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        return fallback;
    }
    return Math.max(min, Math.min(max, Math.floor(value)));
}

/** 解析 clearedLevels 的单一项：接受 number，或可完整转为数字的非空字符串；其他返回 NaN */
function parseClearedLevelItem(item: unknown): number {
    if (typeof item === 'number') {
        return item;
    }
    if (typeof item === 'string' && item.trim() !== '') {
        return Number(item);
    }
    return NaN;
}

/**
 * 校验并把任意输入规整为合法 SaveData（与默认值合并）。
 * 对损坏的 JSON 根值（null / 数组 / 基本类型）直接返回默认存档。
 */
export function sanitizeSave(raw: unknown): SaveData {
    const def = createDefaultSave();
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
        return def;
    }
    const src = raw as Record<string, unknown>;

    // clearedLevels：只保留 1..LEVEL_COUNT 的整数并去重升序（接受数字字符串，拒绝 boolean/小数/null 等）
    let cleared: number[] = [];
    if (Array.isArray(src.clearedLevels)) {
        const set = new Set<number>();
        for (const item of src.clearedLevels) {
            const n = parseClearedLevelItem(item);
            if (Number.isInteger(n) && n >= 1 && n <= LEVEL_COUNT) {
                set.add(n);
            }
        }
        cleared = Array.from(set).sort((a, b) => a - b);
    }

    // upgrades：逐项读取并 clamp 到 [0, maxLevel]
    const upSrc = (typeof src.upgrades === 'object' && src.upgrades !== null ? src.upgrades : {}) as Record<string, unknown>;
    const upgrades: SaveUpgrades = { attack: 0, fireSpeed: 0, life: 0 };
    for (const id of UPGRADE_IDS) {
        upgrades[id] = toClampedInt(upSrc[id], 0, UPGRADE_DEFS[id].maxLevel, 0);
    }

    // settings：缺省时用默认值，类型非 boolean 也回退默认
    // muted/volume 为可选扩展字段：仅在输入提供合法值时保留，否则不写出（保持旧存档 sanitize 结果不变）
    const setSrc = (typeof src.settings === 'object' && src.settings !== null ? src.settings : {}) as Record<string, unknown>;
    const settings: SaveSettings = {
        sound: typeof setSrc.sound === 'boolean' ? setSrc.sound : def.settings.sound,
        vibrate: typeof setSrc.vibrate === 'boolean' ? setSrc.vibrate : def.settings.vibrate,
    };
    if (typeof setSrc.muted === 'boolean') {
        settings.muted = setSrc.muted;
    }
    if (typeof setSrc.volume === 'number' && Number.isFinite(setSrc.volume)) {
        settings.volume = Math.round(Math.max(0, Math.min(1, setSrc.volume)) * 1000) / 1000;
    }

    return {
        version: SAVE_VERSION,
        clearedLevels: cleared,
        gold: toNonNegInt(src.gold, def.gold),
        upgrades,
        totalKills: toNonNegInt(src.totalKills, def.totalKills),
        bestLevel: toClampedInt(src.bestLevel, 1, LEVEL_COUNT, def.bestLevel),
        settings,
        // 旧存档没有 tutorialDone：若已通关第 1 关（clearedLevels 含 1）则视为已完成，避免老玩家重新看到引导
        tutorialDone: typeof src.tutorialDone === 'boolean' ? src.tutorialDone : cleared.includes(1),
    };
}

/** 内存存储（测试与无持久化环境的回退实现） */
export function createMemoryStorage(initial?: Record<string, string>): StorageLike {
    const map = new Map<string, string>(initial ? Object.entries(initial) : []);
    return {
        getItem(key: string): string | null {
            return map.has(key) ? (map.get(key) as string) : null;
        },
        setItem(key: string, value: string): void {
            map.set(key, String(value));
        },
        removeItem(key: string): void {
            map.delete(key);
        },
    };
}

/** 尝试获取当前环境的 localStorage；不可用或访问抛错时返回 null */
export function getDefaultStorage(): StorageLike | null {
    try {
        const g = globalThis as { localStorage?: StorageLike };
        if (g.localStorage && typeof g.localStorage.getItem === 'function') {
            return g.localStorage;
        }
    } catch {
        // 某些隐私模式/小程序环境访问 localStorage 会抛错，忽略并回退
    }
    return null;
}

/**
 * 存档管理器。
 * 典型用法：
 *   const save = new SaveManager(adapter.storage);
 *   const data = save.load();        // 读取并校验
 *   save.addGold(30);                // 修改金币（不自动落盘）
 *   save.save();                     // 落盘
 * 会自动落盘的高层方法：upgrade（成功后自动 save）；markLevelCleared 只修改内存，
 * 调用后需显式调用 save() 才会持久化（或由 GameManager 统一落盘）。
 */
export class SaveManager {
    private readonly storage: StorageLike;
    private data: SaveData;
    private loaded = false;

    constructor(storage?: StorageLike) {
        this.storage = storage ?? getDefaultStorage() ?? createMemoryStorage();
        this.data = createDefaultSave();
    }

    /** 当前使用的存储（只读） */
    getStorage(): StorageLike {
        return this.storage;
    }

    /**
     * 从存储读取并校验存档，缓存在实例内并返回其引用。
     * 存储为空 / JSON 损坏 / 字段异常时回退默认值并合并合法字段，不抛异常。
     */
    load(): SaveData {
        let text: string | null = null;
        try {
            text = this.storage.getItem(SAVE_KEY);
        } catch (err) {
            console.error('[SaveManager] 读取存档失败，使用默认存档:', err);
            text = null;
        }
        let parsed: unknown = null;
        if (text !== null && text !== undefined && text !== '') {
            try {
                parsed = JSON.parse(text);
            } catch (err) {
                console.warn('[SaveManager] 存档 JSON 损坏，已回退默认存档:', err);
                parsed = null;
            }
        }
        this.data = sanitizeSave(parsed);
        this.loaded = true;
        return this.data;
    }

    /** 确保已加载（首次访问时自动 load） */
    private ensureLoaded(): SaveData {
        if (!this.loaded) {
            this.load();
        }
        return this.data;
    }

    /** 获取当前内存中的存档引用（首次访问自动 load） */
    getData(): SaveData {
        return this.ensureLoaded();
    }

    /** 把当前存档写入存储；写入失败只打印错误不抛出，返回是否成功 */
    save(): boolean {
        try {
            this.storage.setItem(SAVE_KEY, JSON.stringify(this.data));
            return true;
        } catch (err) {
            console.error('[SaveManager] 写入存档失败:', err);
            return false;
        }
    }

    /** 重置为默认存档并写入存储，返回新的默认存档 */
    reset(): SaveData {
        this.data = createDefaultSave();
        this.loaded = true;
        try {
            if (typeof this.storage.removeItem === 'function') {
                this.storage.removeItem(SAVE_KEY);
            } else {
                this.storage.setItem(SAVE_KEY, JSON.stringify(this.data));
            }
        } catch (err) {
            console.error('[SaveManager] 重置存档失败:', err);
        }
        return this.data;
    }

    /**
     * 增加金币（负数会被忽略，结果不小于 0）。
     * @returns 变化后的金币
     */
    addGold(amount: number): number {
        const data = this.ensureLoaded();
        const delta = Number.isFinite(amount) ? Math.floor(amount) : 0;
        if (delta > 0) {
            data.gold = Math.max(0, data.gold + delta);
        }
        return data.gold;
    }

    /**
     * 花费金币（金币不足或金额非法时返回 false 且不扣款）。
     * @returns 是否扣除成功
     */
    spendGold(amount: number): boolean {
        const data = this.ensureLoaded();
        const cost = Number.isFinite(amount) ? Math.floor(amount) : -1;
        if (cost < 0 || data.gold < cost) {
            return false;
        }
        data.gold -= cost;
        return true;
    }

    /**
     * 标记某关已通关（幂等）：记录到 clearedLevels，并更新 bestLevel。
     * @returns 本次是否为首次通关该关
     */
    markLevelCleared(level: number): boolean {
        const data = this.ensureLoaded();
        if (!Number.isInteger(level) || level < 1 || level > LEVEL_COUNT) {
            return false;
        }
        const isNew = !data.clearedLevels.includes(level);
        if (isNew) {
            data.clearedLevels.push(level);
            data.clearedLevels.sort((a, b) => a - b);
        }
        // 通关 level 后解锁到 level+1（不超过 LEVEL_COUNT）
        const reached = Math.min(LEVEL_COUNT, level + 1);
        if (reached > data.bestLevel) {
            data.bestLevel = reached;
        }
        return isNew;
    }

    /** 读取某项永久升级的当前等级；未知 id（含原型键）返回 0 */
    getUpgradeLevel(id: string): number {
        if (!isUpgradeId(id)) {
            return 0;
        }
        return this.ensureLoaded().upgrades[id] ?? 0;
    }

    /**
     * 直接设置某项永久升级等级（clamp 到 [0, maxLevel]，不扣费，供调试/测试使用）。
     * 未知 id（含 'toString'/'__proto__' 等原型键）会被忽略并返回 0，不会写入 upgrades。
     */
    setUpgradeLevel(id: string, level: number): number {
        if (!isUpgradeId(id)) {
            return 0;
        }
        const data = this.ensureLoaded();
        const def = UPGRADE_DEFS[id];
        const next = toClampedInt(level, 0, def.maxLevel, data.upgrades[id] ?? 0);
        data.upgrades[id] = next;
        return next;
    }

    /** 累加击杀数 */
    addKills(count: number): number {
        const data = this.ensureLoaded();
        const delta = Number.isFinite(count) ? Math.floor(count) : 0;
        if (delta > 0) {
            data.totalKills += delta;
        }
        return data.totalKills;
    }

    /**
     * 标记第 1 关新手引导已完成（幂等）。
     * @returns 本次是否由未完成变为已完成
     */
    markTutorialDone(): boolean {
        const data = this.ensureLoaded();
        if (data.tutorialDone) {
            return false;
        }
        data.tutorialDone = true;
        return true;
    }

    /** 第 1 关新手引导是否已完成（旧存档 compat：clearedLevels 含 1 也视为已完成，由 sanitizeSave 保证） */
    isTutorialDone(): boolean {
        return this.ensureLoaded().tutorialDone === true;
    }

    /**
     * 更新音频设置（muted / volume，自动规整）到内存存档（不自动落盘；调用方按需 save()）。
     * @returns 规整后的设置副本
     */
    setAudioSettings(muted: boolean, volume: number): { muted: boolean; volume: number } {
        const data = this.ensureLoaded();
        const m = muted === true;
        const v = typeof volume === 'number' && Number.isFinite(volume) ? Math.round(Math.max(0, Math.min(1, volume)) * 1000) / 1000 : 1;
        data.settings.muted = m;
        data.settings.volume = v;
        return { muted: m, volume: v };
    }

    /**
     * 按 UpgradeManager 规则尝试永久升级，成功后自动落盘。
     * @param id 升级项 id
     * @param expectedCost 可选：UI 展示价格，价格不符时拒绝
     */
    upgrade(id: string, expectedCost?: number): UpgradeResult {
        const data = this.ensureLoaded();
        const result = tryUpgrade(data, id, expectedCost);
        if (result.ok) {
            this.save();
        }
        return result;
    }
}
