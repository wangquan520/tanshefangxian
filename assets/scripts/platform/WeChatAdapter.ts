/**
 * WeChatAdapter —— 平台适配层（纯 TS，不依赖 'cc'）
 *
 * 对应 sign.md 10.3「广告接口通过平台适配层封装」与第八章 IAA 激励视频广告：
 *  - 封装存储（微信 wx.getStorageSync/setStorageSync，非微信回退 localStorage/内存）；
 *  - 封装激励视频广告 showRewardedVideo(placement)，处理 onClose(res.isEnded)、
 *    加载失败、未配置广告位 ID、非微信环境等所有失败分支，绝不抛未捕获异常；
 *  - 可选短震动 vibrateShort。
 *
 * 微信全局对象通过动态读取 globalThis.wx 访问（每调用一次实时检测），
 * 这样在 Node 测试中可以临时替换 (globalThis as any).wx 进行模拟。
 *
 * Step 5 扩展：
 *  - 广告位 ID 支持运行时注入：configureAdUnitIds / setAdUnitIds / getAdUnitIds / resetAdUnitIds，
 *    并读取 globalThis.__TANCE_CONFIG__?.adUnitIds（上线时可在入口脚本注入，无需改源码）；
 *  - showRewardedVideo 增加超时保护（默认 18s，可 options.timeoutMs 覆盖），超时 resolve {ok:false,reason:'timeout'}
 *    并释放 busy 锁；展示期间若 wx.onHide/onShow 存在则登记（仅观察，不改变结果），结束/超时后移除；
 *  - 新增 onAppHide / onAppShow（微信 wx.onHide/onShow；非微信监听 document visibilitychange；不可用返回空函数）；
 *  - 新增 getSystemInfo（wx.getWindowInfo / wx.getSystemInfoSync 包装，异常返回 null），含安全区归一化。
 */

import { createMemoryStorage, getDefaultStorage, type StorageLike } from '../progression/SaveManager';

/** 激励视频广告位场景 */
export type AdPlacement = 'revive' | 'gold_double' | 'skill_refresh';

/** 全部广告位场景（固定顺序） */
export const AD_PLACEMENTS: readonly AdPlacement[] = Object.freeze(['revive', 'gold_double', 'skill_refresh'] as AdPlacement[]);

/** 激励视频展示结果 */
export interface RewardedVideoResult {
    /** 是否完整观看并获得奖励（onClose res.isEnded === true） */
    ok: boolean;
    /**
     * 失败原因：
     * - unavailable        非微信环境或 wx 不支持激励视频
     * - not_configured     对应场景未配置广告位 ID
     * - busy               已有广告正在展示
     * - create_failed      wx.createRewardedVideoAd 抛错/返回空
     * - load_failed        广告加载失败
     * - show_failed        广告展示失败
     * - aborted            用户中途关闭（isEnded 为 false）
     * - timeout            超时未收到 onClose/onError（默认 18s，可 options.timeoutMs 覆盖）
     * - error              其他未预期异常
     */
    reason?: string;
}

/** 平台适配接口（便于后续接入其他平台或测试 mock） */
export interface PlatformAdapter {
    /** 本地存储（满足 SaveManager 的 StorageLike） */
    readonly storage: StorageLike;
    /** 是否处于微信小游戏环境 */
    isWeChat(): boolean;
    /** 展示激励视频广告；永不 reject */
    showRewardedVideo(placement: AdPlacement): Promise<RewardedVideoResult>;
    /** 短震动（可选能力，非微信或失败时无操作） */
    vibrateShort?(): void;
    /** 订阅切后台事件，返回取消订阅函数（非微信可回退 document visibilitychange 或返回空函数） */
    onAppHide?(cb: () => void): () => void;
    /** 订阅回到前台事件，返回取消订阅函数 */
    onAppShow?(cb: () => void): () => void;
    /** 系统/窗口信息（含安全区），不可用时返回 null */
    getSystemInfo?(): SystemInfoLike | null;
}

/**
 * 各广告场景的默认广告位 ID 配置（保持冻结与全空默认，兼容既有测试与「未配置隐藏入口」逻辑）。
 * 空字符串表示未配置（微信后台申请到广告位后，用 configureAdUnitIds / setAdUnitIds 或
 * globalThis.__TANCE_CONFIG__.adUnitIds 在运行时注入真实 'adunit-...'，见 README）。
 * 未配置时 showRewardedVideo 直接返回 { ok: false, reason: 'not_configured' }，UI 应隐藏广告入口或走普通流程。
 */
export const AD_UNIT_IDS: Readonly<Record<AdPlacement, string>> = Object.freeze({
    revive: '',
    gold_double: '',
    skill_refresh: '',
});

/** 运行时覆盖的广告位 ID（仅记录非空字符串；configureAdUnitIds 注入） */
const configuredAdUnitIds: Partial<Record<AdPlacement, string>> = {};

/** 激励视频默认超时时间（毫秒）：超时后 resolve { ok:false, reason:'timeout' } 并释放 busy 锁 */
export const DEFAULT_AD_TIMEOUT_MS = 18000;

/** 判断字符串是否为合法的非空广告位 ID（trim 后非空） */
function normalizeAdUnitId(value: unknown): string {
    if (typeof value !== 'string') {
        return '';
    }
    const trimmed = value.trim();
    if (trimmed === '' || trimmed === 'undefined' || trimmed === 'null') {
        return '';
    }
    return trimmed;
}

/** 读取 globalThis.__TANCE_CONFIG__.adUnitIds（不存在/非法时返回空对象） */
export function getGlobalAdConfig(): Partial<Record<AdPlacement, string>> {
    try {
        const g = globalThis as { __TANCE_CONFIG__?: { adUnitIds?: unknown } };
        const raw = g.__TANCE_CONFIG__?.adUnitIds;
        if (!raw || typeof raw !== 'object') {
            return {};
        }
        const src = raw as Record<string, unknown>;
        const out: Partial<Record<AdPlacement, string>> = {};
        for (const placement of AD_PLACEMENTS) {
            const id = normalizeAdUnitId(src[placement]);
            if (id !== '') {
                out[placement] = id;
            }
        }
        return out;
    } catch {
        return {};
    }
}

/**
 * 注入/覆盖广告位 ID（只接受字符串；空字符串表示清除该场景配置；未知 key 忽略）。
 * 不传任何参数 / undefined 时无操作。返回合并后的当前配置（副本）。
 */
export function configureAdUnitIds(partial?: Partial<Record<AdPlacement, string>> | null): Record<AdPlacement, string> {
    if (partial && typeof partial === 'object') {
        for (const placement of AD_PLACEMENTS) {
            if (!(placement in partial)) {
                continue;
            }
            const raw = (partial as Record<string, unknown>)[placement];
            if (raw === undefined || raw === null) {
                delete configuredAdUnitIds[placement];
                continue;
            }
            const id = normalizeAdUnitId(raw);
            if (id === '') {
                delete configuredAdUnitIds[placement];
            } else {
                configuredAdUnitIds[placement] = id;
            }
        }
    }
    return getAdUnitIds();
}

/** configureAdUnitIds 的别名（更贴合「set」语义） */
export function setAdUnitIds(partial?: Partial<Record<AdPlacement, string>> | null): Record<AdPlacement, string> {
    return configureAdUnitIds(partial);
}

/**
 * 当前生效的广告位配置（合并顺序：默认空 AD_UNIT_IDS → globalThis.__TANCE_CONFIG__.adUnitIds → 运行时注入）。
 * 即显式 configureAdUnitIds/setAdUnitIds 优先级最高，其次是全局配置对象。
 * 注意与旧的 AD_UNIT_IDS 常量区分：判断「是否已配置」请调用本函数而不是读常量。
 */
export function getAdUnitIds(): Record<AdPlacement, string> {
    const globalCfg = getGlobalAdConfig();
    const merged = (p: AdPlacement): string => configuredAdUnitIds[p] || globalCfg[p] || AD_UNIT_IDS[p];
    return {
        revive: merged('revive'),
        gold_double: merged('gold_double'),
        skill_refresh: merged('skill_refresh'),
    };
}

/** 清除运行时注入的广告位配置（恢复默认空；测试清理用） */
export function resetAdUnitIds(): void {
    for (const placement of AD_PLACEMENTS) {
        delete configuredAdUnitIds[placement];
    }
}

/** 获取当前全局 wx 对象（不存在时返回 undefined） */
function getWx(): any {
    const g = globalThis as { wx?: any };
    return typeof g.wx !== 'undefined' ? g.wx : undefined;
}

/** 判断当前是否微信小游戏环境（动态检测全局 wx） */
export function isWeChat(): boolean {
    const wx = getWx();
    if (!wx) {
        return false;
    }
    // wx.createRewardedVideoAd 或 wx.getSystemInfoSync 存在即视为微信小游戏环境
    // （真机一定具备 createRewardedVideoAd；测试 mock 可能只提供部分 API）
    return (
        typeof wx.createRewardedVideoAd === 'function' ||
        typeof wx.getSystemInfoSync === 'function' ||
        typeof wx.getStorageSync === 'function'
    );
}

/** 把微信同步存储 API 包装为 StorageLike（值统一以 JSON 字符串存取） */
export function createWxStorage(wx: any): StorageLike {
    const storage: StorageLike = {
        getItem(key: string): string | null {
            try {
                const val = wx.getStorageSync(key);
                if (val === '' || val === undefined || val === null) {
                    return null;
                }
                // 约定写入的就是字符串；若外部写入了对象则序列化返回
                return typeof val === 'string' ? val : JSON.stringify(val);
            } catch (err) {
                console.warn('[WeChatAdapter] wx.getStorageSync 失败:', err);
                return null;
            }
        },
        setItem(key: string, value: string): void {
            try {
                wx.setStorageSync(key, String(value));
            } catch (err) {
                console.error('[WeChatAdapter] wx.setStorageSync 失败:', err);
            }
        },
        removeItem(key: string): void {
            try {
                if (typeof wx.removeStorageSync === 'function') {
                    wx.removeStorageSync(key);
                } else {
                    wx.setStorageSync(key, '');
                }
            } catch (err) {
                console.warn('[WeChatAdapter] wx.removeStorageSync 失败:', err);
            }
        },
    };
    return storage;
}

/** 根据当前环境选择存储：微信 → wx storage；否则 localStorage；再否则内存 */
export function createPlatformStorage(): StorageLike {
    const wx = getWx();
    if (wx && typeof wx.getStorageSync === 'function' && typeof wx.setStorageSync === 'function') {
        return createWxStorage(wx);
    }
    return getDefaultStorage() ?? createMemoryStorage();
}

/** 已创建的广告实例缓存（同一广告位复用，微信建议不要重复创建） */
const adCache = new Map<string, { ad: any; wxRef: any }>();

/** 正在展示中的场景（防止并发重复调用） */
let showingPlacement: AdPlacement | null = null;

/** 清理并移除缓存的广告实例（换 wx 对象 / 测试清理时使用） */
export function resetAdCache(): void {
    adCache.clear();
    showingPlacement = null;
}

/**
 * 获取（或创建）某广告位实例。
 * 若全局 wx 对象发生变化（如测试替换 mock），旧缓存失效并重新创建。
 */
function getOrCreateAd(wx: any, adUnitId: string): any {
    const cached = adCache.get(adUnitId);
    if (cached && cached.wxRef === wx) {
        return cached.ad;
    }
    const ad = wx.createRewardedVideoAd({ adUnitId });
    if (!ad) {
        return null;
    }
    adCache.set(adUnitId, { ad, wxRef: wx });
    return ad;
}

/**
 * 展示激励视频广告内部实现（依赖注入的 wx、广告位映射，便于测试）。
 * 流程：校验环境/配置 → 创建或复用 Ad → load().then(show) → 等待 onClose 判定 isEnded。
 * 监听器在结束后（resolve/reject 之前）通过 off* 移除，避免重复触发。
 */
function showRewardedVideoWith(
    wx: any,
    adUnitId: string,
    timeoutMs: number,
): Promise<RewardedVideoResult> {
    return new Promise<RewardedVideoResult>((resolve) => {
        // 保证只 resolve 一次（关闭回调与错误回调可能先后触发）
        let settled = false;
        let onClose: ((res: any) => void) | null = null;
        let onError: ((err: any) => void) | null = null;
        let ad: any = null;
        let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
        let onHide: (() => void) | null = null;
        let onShow: (() => void) | null = null;
        /** 广告展示期间是否经历过切后台（仅用于观察/调试，不改变奖励判定） */
        let hiddenDuringAd = false;

        const cleanup = (): void => {
            if (timeoutHandle !== null) {
                clearTimeout(timeoutHandle);
                timeoutHandle = null;
            }
            try {
                if (ad && onClose && typeof ad.offClose === 'function') ad.offClose(onClose);
                if (ad && onError && typeof ad.offError === 'function') ad.offError(onError);
            } catch {
                // 忽略清理异常
            }
            // 移除广告展示期间临时登记的 wx.onHide/onShow（真机上二者可能不存在）
            try {
                if (onHide && typeof wx.offHide === 'function') wx.offHide(onHide);
                if (onShow && typeof wx.offShow === 'function') wx.offShow(onShow);
            } catch {
                // 忽略清理异常
            }
        };
        const finish = (result: RewardedVideoResult): void => {
            if (settled) {
                return;
            }
            settled = true;
            cleanup();
            if (hiddenDuringAd && result.ok === false && result.reason === 'timeout') {
                // 展示期间切过后台后超时：微信激励视频在切后台回来时可能不回调 onClose，按超时失败处理即可
                console.warn('[WeChatAdapter] 激励视频展示期间切入后台后超时，按 timeout 结束');
            }
            resolve(result);
        };

        // 超时保护：15~20s（默认 18s）未收到 onClose/onError 时结束等待并释放 busy 锁。
        // 真机上若用户长时间停留在广告页或回调丢失，可避免 Promise 永久 pending 导致广告入口卡死。
        timeoutHandle = setTimeout(() => {
            timeoutHandle = null;
            finish({ ok: false, reason: 'timeout' });
        }, timeoutMs);

        // 广告展示期间登记 wx.onHide/onShow（存在时）：记录切后台行为，不干预广告结果；
        // offHide/offShow 在 cleanup 中移除。真机上用于排查「切后台回来不回 onClose」问题。
        // onHide 与 onShow 分别 try/catch，任一注册失败不影响另一个及广告流程。
        try {
            if (typeof wx.onHide === 'function') {
                onHide = (): void => {
                    hiddenDuringAd = true;
                };
                wx.onHide(onHide);
            }
        } catch {
            onHide = null;
        }
        try {
            if (typeof wx.onShow === 'function') {
                onShow = (): void => {
                    // 回到前台：广告仍在展示中；若此后一直无回调，由 timeout 兜底
                };
                wx.onShow(onShow);
            }
        } catch {
            onShow = null;
        }

        try {
            ad = getOrCreateAd(wx, adUnitId);
        } catch (err) {
            console.error('[WeChatAdapter] 创建激励视频失败:', err);
            finish({ ok: false, reason: 'create_failed' });
            return;
        }
        if (!ad) {
            finish({ ok: false, reason: 'create_failed' });
            return;
        }

        onClose = (res: any): void => {
            // 微信文档：res 存在且 res.isEnded === true 才发放奖励；旧版基础库 res 为 undefined 时按未完成处理
            const ended = !!(res && res.isEnded === true);
            finish(ended ? { ok: true } : { ok: false, reason: 'aborted' });
        };
        onError = (err: any): void => {
            console.warn('[WeChatAdapter] 激励视频出错:', err);
            finish({ ok: false, reason: 'error' });
        };

        try {
            if (typeof ad.onClose === 'function') ad.onClose(onClose);
            if (typeof ad.onError === 'function') ad.onError(onError);
        } catch (err) {
            console.error('[WeChatAdapter] 注册广告监听失败:', err);
            finish({ ok: false, reason: 'error' });
            return;
        }

        const doShow = (): void => {
            // m1：已结束（超时 / 取消 / 出错）后不再展示——防止超时后迟到的 load resolve 仍调用 ad.show()
            if (settled) {
                return;
            }
            try {
                const shown = ad.show();
                if (shown !== undefined && shown !== null && typeof shown.then === 'function') {
                    // 用 Promise.resolve 归一化（吞掉原生 Promise 并包装非原生 thenable）；同步抛错也在 try 内
                    Promise.resolve(shown).then(undefined, (err: any) => {
                        console.warn('[WeChatAdapter] 激励视频 show 失败:', err);
                        finish({ ok: false, reason: 'show_failed' });
                    });
                }
            } catch (err) {
                console.warn('[WeChatAdapter] 激励视频 show 异常:', err);
                finish({ ok: false, reason: 'show_failed' });
            }
        };

        let loaded: any;
        try {
            loaded = typeof ad.load === 'function' ? ad.load() : undefined;
            // 读取 .then 也可能抛错（异常 getter / Proxy），一并纳入 try
            const isThenable = loaded !== undefined && loaded !== null && typeof loaded.then === 'function';
            if (isThenable) {
                // 归一化为原生 Promise：即使 load 返回 { then() { throw ... } } 之类的异常 thenable，
                // 也会走 reject 分支而不是同步抛出导致外层 Promise 永远 pending、busy 锁不释放
                Promise.resolve(loaded).then(
                    () => {
                        if (settled) {
                            return;
                        }
                        doShow();
                    },
                    (err: any) => {
                        if (settled) {
                            return;
                        }
                        console.warn('[WeChatAdapter] 激励视频加载失败:', err);
                        finish({ ok: false, reason: 'load_failed' });
                    },
                );
            } else {
                doShow();
            }
        } catch (err) {
            console.warn('[WeChatAdapter] 激励视频 load 异常:', err);
            finish({ ok: false, reason: 'load_failed' });
        }
    });
}

/**
 * 展示激励视频广告（永不 reject、永不抛出）。
 * 非微信环境返回 { ok:false, reason:'unavailable' }；
 * 未配置广告位返回 { ok:false, reason:'not_configured' }；
 * 加载失败返回 { ok:false, reason:'load_failed' }；
 * 用户中途关闭返回 { ok:false, reason:'aborted' }；完整观看返回 { ok:true }；
 * 超时（默认 18s，可 options.timeoutMs 覆盖）返回 { ok:false, reason:'timeout' }。
 *
 * options.adUnitIds 显式传入时优先于运行时配置（configureAdUnitIds / __TANCE_CONFIG__）：
 *  - 若 override 中包含该 placement 的 key（`placement in override`），以 override 的值为准；
 *    显式传空字符串 / null 表示「该场景按未配置处理」（返回 not_configured，不回退 base 配置）；
 *  - 若 override 未提供该 placement 的 key，则回退到运行时配置 getAdUnitIds()。
 */
export function showRewardedVideo(
    placement: AdPlacement,
    options?: { adUnitIds?: Partial<Record<AdPlacement, string>>; wx?: any; timeoutMs?: number },
): Promise<RewardedVideoResult> {
    try {
        const wx = options?.wx ?? getWx();
        if (!wx || typeof wx.createRewardedVideoAd !== 'function') {
            return Promise.resolve({ ok: false, reason: 'unavailable' });
        }
        const override = options?.adUnitIds ?? {};
        const hasExplicit = Object.prototype.hasOwnProperty.call(override, placement);
        const adUnitId = hasExplicit ? normalizeAdUnitId(override[placement]) : normalizeAdUnitId(getAdUnitIds()[placement]);
        if (!adUnitId) {
            return Promise.resolve({ ok: false, reason: 'not_configured' });
        }
        if (showingPlacement !== null) {
            return Promise.resolve({ ok: false, reason: 'busy' });
        }
        const rawTimeout = options?.timeoutMs;
        const timeoutMs =
            typeof rawTimeout === 'number' && Number.isFinite(rawTimeout) && rawTimeout > 0
                ? Math.floor(rawTimeout)
                : DEFAULT_AD_TIMEOUT_MS;
        showingPlacement = placement;
        let inner: Promise<RewardedVideoResult>;
        try {
            inner = showRewardedVideoWith(wx, adUnitId, timeoutMs);
        } catch (err) {
            showingPlacement = null;
            console.error('[WeChatAdapter] 激励视频启动异常:', err);
            return Promise.resolve({ ok: false, reason: 'error' });
        }
        // 兜底：无论内部成功/失败/异常，都释放 busy 锁并 resolve，绝不 reject
        return inner.then(
            (result) => {
                showingPlacement = null;
                return result;
            },
            (err) => {
                showingPlacement = null;
                console.error('[WeChatAdapter] 激励视频内部异常:', err);
                return { ok: false, reason: 'error' };
            },
        );
    } catch (err) {
        showingPlacement = null;
        console.error('[WeChatAdapter] showRewardedVideo 异常:', err);
        return Promise.resolve({ ok: false, reason: 'error' });
    }
}

/** 短震动（微信环境调用 wx.vibrateShort；失败静默忽略） */
export function vibrateShort(): void {
    const wx = getWx();
    if (!wx || typeof wx.vibrateShort !== 'function') {
        return;
    }
    try {
        wx.vibrateShort({ type: 'light' });
    } catch {
        // 忽略震动失败
    }
}

/**
 * 订阅切后台事件，返回取消订阅函数。
 *  - 微信环境：wx.onHide / wx.offHide；
 *  - 非微信：监听 document visibilitychange（document.hidden === true 时触发）；
 *  - 均不可用：返回空函数（no-op），不抛异常。
 */
export function onAppHide(cb: () => void): () => void {
    const wx = getWx();
    // 仅微信小游戏环境才走 wx 回调（纯 Node 测试/非微信环境里 wx 对象可能为模拟旧数据）
    if (wx && isWeChat() && typeof wx.onHide === 'function') {
        const handler = (): void => {
            try {
                cb();
            } catch (err) {
                console.error('[WeChatAdapter] onAppHide 回调异常:', err);
            }
        };
        try {
            wx.onHide(handler);
            return () => {
                try {
                    if (typeof wx.offHide === 'function') wx.offHide(handler);
                } catch {
                    // 忽略取消订阅异常
                }
            };
        } catch {
            // 注册失败，回退到空函数
        }
    }
    try {
        const doc = (globalThis as { document?: any }).document;
        if (doc && typeof doc.addEventListener === 'function') {
            const handler = (): void => {
                if (doc.hidden === true || doc.visibilityState === 'hidden') {
                    try {
                        cb();
                    } catch (err) {
                        console.error('[WeChatAdapter] onAppHide 回调异常:', err);
                    }
                }
            };
            doc.addEventListener('visibilitychange', handler);
            return () => {
                try {
                    if (typeof doc.removeEventListener === 'function') doc.removeEventListener('visibilitychange', handler);
                } catch {
                    // 忽略取消订阅异常
                }
            };
        }
    } catch {
        // 忽略 document 访问异常
    }
    return () => undefined;
}

/**
 * 订阅回到前台事件，返回取消订阅函数。
 *  - 微信环境：wx.onShow / wx.offShow；
 *  - 非微信：监听 document visibilitychange（document.hidden === false 时触发）；
 *  - 均不可用：返回空函数（no-op），不抛异常。
 */
export function onAppShow(cb: () => void): () => void {
    const wx = getWx();
    if (wx && typeof wx.onShow === 'function') {
        const handler = (): void => {
            try {
                cb();
            } catch (err) {
                console.error('[WeChatAdapter] onAppShow 回调异常:', err);
            }
        };
        try {
            wx.onShow(handler);
            return () => {
                try {
                    if (typeof wx.offShow === 'function') wx.offShow(handler);
                } catch {
                    // 忽略取消订阅异常
                }
            };
        } catch {
            // 注册失败，回退到空函数
        }
    }
    try {
        const doc = (globalThis as { document?: any }).document;
        if (doc && typeof doc.addEventListener === 'function') {
            const handler = (): void => {
                if (doc.hidden === false || doc.visibilityState === 'visible') {
                    try {
                        cb();
                    } catch (err) {
                        console.error('[WeChatAdapter] onAppShow 回调异常:', err);
                    }
                }
            };
            doc.addEventListener('visibilitychange', handler);
            return () => {
                try {
                    if (typeof doc.removeEventListener === 'function') doc.removeEventListener('visibilitychange', handler);
                } catch {
                    // 忽略取消订阅异常
                }
            };
        }
    } catch {
        // 忽略 document 访问异常
    }
    return () => undefined;
}

/** 安全区（相对屏幕左上角的逻辑像素矩形；与微信 safeArea 字段一致） */
export interface SafeAreaRect {
    left: number;
    top: number;
    right: number;
    bottom: number;
    /** 宽高（由 right-left / bottom-top 推导） */
    width: number;
    height: number;
}

/** getSystemInfo 返回值（归一化后的常用字段；缺失字段为 null/0） */
export interface SystemInfoLike {
    /** 屏幕逻辑宽度（px） */
    screenWidth: number;
    /** 屏幕逻辑高度（px） */
    screenHeight: number;
    /** 窗口逻辑宽度（px，通常等于屏幕宽度） */
    windowWidth: number;
    /** 窗口逻辑高度（px） */
    windowHeight: number;
    /** 像素比 */
    pixelRatio: number;
    /** 状态栏高度（px） */
    statusBarHeight: number;
    /** 安全区；部分基础库/平台不提供时为 null（调用方可回退为整屏） */
    safeArea: SafeAreaRect | null;
    /** 原始平台字符串（devtools / ios / android 等） */
    platform: string;
    /** 原始系统字符串 */
    system: string;
    /** 微信基础库版本 */
    SDKVersion: string;
}

/** 把 wx 返回的 safeArea 归一化（字段非法时对应项为 0；失败返回 null） */
function normalizeSafeArea(raw: any): SafeAreaRect | null {
    if (!raw || typeof raw !== 'object') {
        return null;
    }
    const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    const left = num(raw.left);
    const top = num(raw.top);
    const right = num(raw.right);
    const bottom = num(raw.bottom);
    if (right < left || bottom < top) {
        return null;
    }
    return { left, top, right, bottom, width: right - left, height: bottom - top };
}

/**
 * 获取系统/窗口信息（安全区、屏幕尺寸、像素比等）。
 * 优先 wx.getWindowInfo()（基础库 2.20.1+，微信推荐），缺失时回退 wx.getSystemInfoSync()；
 * 非微信环境或无可用 API / 调用抛错时返回 null，绝不抛出。
 */
export function getSystemInfo(): SystemInfoLike | null {
    const wx = getWx();
    if (!wx) {
        return null;
    }
    let raw: any = null;
    try {
        if (typeof wx.getWindowInfo === 'function') {
            raw = wx.getWindowInfo();
        }
    } catch (err) {
        console.warn('[WeChatAdapter] wx.getWindowInfo 失败，尝试 getSystemInfoSync:', err);
        raw = null;
    }
    if (!raw || typeof raw !== 'object') {
        try {
            if (typeof wx.getSystemInfoSync === 'function') {
                raw = wx.getSystemInfoSync();
            }
        } catch (err) {
            console.warn('[WeChatAdapter] wx.getSystemInfoSync 失败:', err);
            raw = null;
        }
    }
    if (!raw || typeof raw !== 'object') {
        return null;
    }
    const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
    const screenWidth = num(raw.screenWidth);
    const screenHeight = num(raw.screenHeight);
    return {
        screenWidth,
        screenHeight,
        windowWidth: num(raw.windowWidth) || screenWidth,
        windowHeight: num(raw.windowHeight) || screenHeight,
        pixelRatio: num(raw.pixelRatio) || 1,
        statusBarHeight: num(raw.statusBarHeight),
        safeArea: normalizeSafeArea(raw.safeArea),
        platform: typeof raw.platform === 'string' ? raw.platform : '',
        system: typeof raw.system === 'string' ? raw.system : '',
        SDKVersion: typeof wx.SDKVersion === 'string' ? wx.SDKVersion : '',
    };
}

/** 平台适配器实现 */
class WeChatPlatformAdapter implements PlatformAdapter {
    private _storage: StorageLike | null = null;

    get storage(): StorageLike {
        if (!this._storage) {
            this._storage = createPlatformStorage();
        }
        return this._storage;
    }

    isWeChat(): boolean {
        return isWeChat();
    }

    showRewardedVideo(placement: AdPlacement): Promise<RewardedVideoResult> {
        return showRewardedVideo(placement);
    }

    vibrateShort(): void {
        vibrateShort();
    }

    onAppHide(cb: () => void): () => void {
        return onAppHide(cb);
    }

    onAppShow(cb: () => void): () => void {
        return onAppShow(cb);
    }

    getSystemInfo(): SystemInfoLike | null {
        return getSystemInfo();
    }
}

/** 平台适配器单例 */
export const wechatAdapter: PlatformAdapter = new WeChatPlatformAdapter();

/** 获取平台适配器单例（与 wechatAdapter 等价） */
export function getPlatformAdapter(): PlatformAdapter {
    return wechatAdapter;
}
