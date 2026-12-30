/**
 * DebugConfig —— 开发调试开关（纯 TS，不依赖 'cc'，可在 Node 中单测）
 *
 * 目的（第 7 项：隐藏正式游戏画面中的 FPS / 性能调试面板，但保留开发调试开关）：
 *  - 正式游戏（默认）：GameManager 启动时调用 profiler.hideStats()，隐藏引擎左下角的 FPS/性能统计面板；
 *  - 开发调试：通过下列任一方式显式打开开关后，GameManager 调用 profiler.showStats() 显示引擎性能面板
 *    （或业务方后续接入自定义调试 HUD）：
 *      1) 全局变量 globalThis.__TANCE_DEBUG__ = true 或 { showStats: true }
 *      2) 浏览器 URL 查询参数 ?debug=1 或 ?showStats=1（仅存在 location.search 时读取）
 *      3) 本地存储键 'tance_debug_stats' 的值为 '1'（localStorage，或微信存储）
 *  - 所有读取都做异常保护（隐私模式/非浏览器/Storage 抛错均视为未开启）。
 */

/** 本地存储中开启调试面板的键名 */
export const DEBUG_STATS_STORAGE_KEY = 'tance_debug_stats';

/** 查询参数名（?debug=1 / ?showStats=1） */
export const DEBUG_STATS_QUERY_KEYS: readonly string[] = Object.freeze(['debug', 'showStats']);

/** 解析全局配置对象 __TANCE_DEBUG__ 的显示开关：boolean 或 { showStats?: boolean } */
export function readGlobalDebugFlag(globalObj: unknown = globalThis): boolean {
    try {
        const g = globalObj as { __TANCE_DEBUG__?: unknown } | null;
        const raw = g?.__TANCE_DEBUG__;
        if (raw === true) {
            return true;
        }
        if (raw && typeof raw === 'object') {
            const obj = raw as { showStats?: unknown; stats?: unknown };
            return obj.showStats === true || obj.stats === true;
        }
        return false;
    } catch {
        return false;
    }
}

/** 解析 URL 查询参数（location.search）：?debug=1 / ?debug=true / ?showStats=1 */
export function readQueryDebugFlag(search: unknown): boolean {
    if (typeof search !== 'string' || search.length === 0) {
        return false;
    }
    try {
        const query = search.startsWith('?') ? search.slice(1) : search;
        for (const part of query.split('&')) {
            if (!part) {
                continue;
            }
            const eq = part.indexOf('=');
            const key = eq >= 0 ? part.slice(0, eq) : part;
            const value = eq >= 0 ? part.slice(eq + 1) : '';
            if (DEBUG_STATS_QUERY_KEYS.includes(key)) {
                return value === '1' || value === 'true' || value === '';
            }
        }
        return false;
    } catch {
        return false;
    }
}

/** 解析本地存储开关：getItem(DEBUG_STATS_STORAGE_KEY) === '1'；storage 可为 localStorage / wx storage */
export function readStorageDebugFlag(storage: unknown): boolean {
    try {
        const s = storage as { getItem?: (key: string) => unknown } | null;
        if (!s || typeof s.getItem !== 'function') {
            return false;
        }
        const value = s.getItem(DEBUG_STATS_STORAGE_KEY);
        return value === '1' || value === 'true';
    } catch {
        return false;
    }
}

/** 读取浏览器全局 location.search（非浏览器 / 无 location 时返回空串） */
function readLocationSearch(globalObj: unknown): string {
    try {
        const g = globalObj as { location?: { search?: unknown } } | null;
        const search = g?.location?.search;
        return typeof search === 'string' ? search : '';
    } catch {
        return '';
    }
}

/** 读取浏览器全局 localStorage（不可用时返回 null） */
function readGlobalLocalStorage(globalObj: unknown): unknown {
    try {
        const g = globalObj as { localStorage?: unknown } | null;
        return g?.localStorage ?? null;
    } catch {
        return null;
    }
}

/** 供外部注入的调试开关输入（测试或调用方显式覆盖） */
export interface DebugFlagInput {
    /** 强制开关：true 显示 / false 隐藏；缺省时按全局变量、URL、存储依次判断 */
    enabled?: boolean;
    /** 全局对象（缺省 globalThis） */
    globalObj?: unknown;
    /** 额外存储（如 wechatAdapter.storage；缺省读取 globalThis.localStorage） */
    storage?: unknown;
}

/**
 * 判断是否开启 FPS/性能调试面板。
 * 优先顺序：显式 enabled（boolean）→ __TANCE_DEBUG__ → URL ?debug=1/showStats=1 → storage[DEBUG_STATS_STORAGE_KEY] === '1'。
 * 默认返回 false（正式游戏画面不显示 FPS/性能面板）。
 */
export function isDebugStatsEnabled(input?: DebugFlagInput): boolean {
    if (input && typeof input.enabled === 'boolean') {
        return input.enabled;
    }
    const g = input?.globalObj ?? globalThis;
    if (readGlobalDebugFlag(g)) {
        return true;
    }
    if (readQueryDebugFlag(readLocationSearch(g))) {
        return true;
    }
    const storage = input?.storage ?? readGlobalLocalStorage(g);
    if (readStorageDebugFlag(storage)) {
        return true;
    }
    return false;
}

/** 写入/清除本地存储调试开关（供开发者在控制台调用：setDebugStatsStored(true) 后刷新页面生效） */
export function setDebugStatsStored(storage: unknown, enabled: boolean): boolean {
    try {
        const s = storage as { setItem?: (key: string, value: string) => void; removeItem?: (key: string) => void } | null;
        if (!s) {
            return false;
        }
        if (enabled) {
            if (typeof s.setItem !== 'function') {
                return false;
            }
            s.setItem(DEBUG_STATS_STORAGE_KEY, '1');
            return true;
        }
        if (typeof s.removeItem === 'function') {
            s.removeItem(DEBUG_STATS_STORAGE_KEY);
            return true;
        }
        if (typeof s.setItem === 'function') {
            s.setItem(DEBUG_STATS_STORAGE_KEY, '0');
            return true;
        }
        return false;
    } catch {
        return false;
    }
}
