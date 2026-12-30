/**
 * WeChatAdapter 平台适配层测试
 *
 * 覆盖：
 *  - 非微信环境：isWeChat()=false、showRewardedVideo 返回 {ok:false,reason:'unavailable'} 不抛、storage 回退可用；
 *  - 模拟全局 wx：onClose isEnded 成功/失败、load 失败、load 抛错、create 抛错、未配置广告位、并发 busy；
 *  - 广告监听器在结束后被移除；wx storage 包装异常不抛。
 *
 * 注意：所有修改 (globalThis as any).wx 的用例都在 finally 中恢复原值并 resetAdCache()。
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
    AD_PLACEMENTS,
    AD_UNIT_IDS,
    DEFAULT_AD_TIMEOUT_MS,
    configureAdUnitIds,
    createPlatformStorage,
    createWxStorage,
    getAdUnitIds,
    getGlobalAdConfig,
    getPlatformAdapter,
    getSystemInfo,
    isWeChat,
    onAppHide,
    onAppShow,
    resetAdCache,
    resetAdUnitIds,
    setAdUnitIds,
    showRewardedVideo,
    vibrateShort,
    wechatAdapter,
    type AdPlacement,
    type RewardedVideoResult,
} from '../assets/scripts/platform/WeChatAdapter';
import { createMemoryStorage, SaveManager } from '../assets/scripts/progression/SaveManager';

/** 原始 wx 值（可能为 undefined） */
const originalWx = (globalThis as { wx?: unknown }).wx;
/** 原始 __TANCE_CONFIG__ 值（可能为 undefined） */
const originalTanceConfig = (globalThis as { __TANCE_CONFIG__?: unknown }).__TANCE_CONFIG__;
/** 原始 document 值（Node 环境通常为 undefined） */
const originalDocument = (globalThis as { document?: unknown }).document;

/** 设置/删除 globalThis.__TANCE_CONFIG__ */
function setTanceConfig(value: unknown): void {
    if (value === undefined) {
        delete (globalThis as { __TANCE_CONFIG__?: unknown }).__TANCE_CONFIG__;
    } else {
        (globalThis as { __TANCE_CONFIG__?: unknown }).__TANCE_CONFIG__ = value;
    }
}

/** 设置/删除 globalThis.document（用于模拟浏览器 visibilitychange） */
function setDocument(value: unknown): void {
    if (value === undefined) {
        delete (globalThis as { document?: unknown }).document;
    } else {
        (globalThis as { document?: unknown }).document = value;
    }
}

/** 构造带 addEventListener / removeEventListener 的假 document */
function makeFakeDocument(initialHidden: boolean): {
    doc: any;
    setHidden(hidden: boolean): void;
    listenerCount(): number;
} {
    let hidden = initialHidden;
    const listeners = new Set<() => void>();
    const doc: any = {
        get hidden(): boolean {
            return hidden;
        },
        get visibilityState(): string {
            return hidden ? 'hidden' : 'visible';
        },
        addEventListener(type: string, cb: () => void): void {
            if (type === 'visibilitychange') listeners.add(cb);
        },
        removeEventListener(type: string, cb: () => void): void {
            if (type === 'visibilitychange') listeners.delete(cb);
        },
    };
    return {
        doc,
        setHidden(next: boolean): void {
            hidden = next;
            for (const cb of Array.from(listeners)) cb();
        },
        listenerCount(): number {
            return listeners.size;
        },
    };
}

/** 设置全局 wx（传 undefined 即删除） */
function setWx(value: unknown): void {
    if (value === undefined) {
        delete (globalThis as { wx?: unknown }).wx;
    } else {
        (globalThis as { wx?: unknown }).wx = value;
    }
}

/** 广告位 ID 测试映射（模块常量默认为空，测试通过 options 注入） */
const TEST_IDS: Record<AdPlacement, string> = {
    revive: 'adunit-test-revive',
    gold_double: 'adunit-test-gold',
    skill_refresh: 'adunit-test-skill',
};

/** 可观察的假广告对象：记录监听与调用次数 */
interface FakeAd {
    ad: any;
    state: {
        created: number;
        loaded: number;
        shown: number;
        closeHandlers: Array<(res: any) => void>;
        errorHandlers: Array<(err: any) => void>;
    };
    triggerClose(res: any): void;
    triggerError(err: any): void;
}

/**
 * 构造一个假激励视频广告实例。
 * load 默认 resolve；show 默认 resolve 并在下一 tick 触发 onClose({ isEnded })。
 */
function makeFakeAd(options?: {
    loadResult?: 'resolve' | 'reject' | 'throw';
    showResult?: 'resolve-close-ended' | 'resolve-close-aborted' | 'resolve-close-undefined' | 'reject' | 'throw';
    closeEnded?: boolean;
    autoClose?: boolean;
}): FakeAd {
    const opts = options ?? {};
    const loadResult = opts.loadResult ?? 'resolve';
    const showResult = opts.showResult ?? (opts.closeEnded === false ? 'resolve-close-aborted' : 'resolve-close-ended');
    const autoClose = opts.autoClose ?? true;
    const state: FakeAd['state'] = {
        created: 0,
        loaded: 0,
        shown: 0,
        closeHandlers: [],
        errorHandlers: [],
    };
    const ad: any = {
        onClose(cb: (res: any) => void): void {
            state.closeHandlers.push(cb);
        },
        offClose(cb: (res: any) => void): void {
            const i = state.closeHandlers.indexOf(cb);
            if (i >= 0) state.closeHandlers.splice(i, 1);
        },
        onError(cb: (err: any) => void): void {
            state.errorHandlers.push(cb);
        },
        offError(cb: (err: any) => void): void {
            const i = state.errorHandlers.indexOf(cb);
            if (i >= 0) state.errorHandlers.splice(i, 1);
        },
        load(): Promise<void> {
            state.loaded++;
            if (loadResult === 'throw') {
                throw new Error('load threw');
            }
            if (loadResult === 'reject') {
                return Promise.reject(new Error('load failed'));
            }
            return Promise.resolve();
        },
        show(): Promise<void> {
            state.shown++;
            if (showResult === 'throw') {
                throw new Error('show threw');
            }
            if (showResult === 'reject') {
                return Promise.reject(new Error('show failed'));
            }
            if (autoClose) {
                // 模拟真机：show 成功后用户关闭广告，回调 onClose
                setTimeout(() => {
                    if (showResult === 'resolve-close-ended') {
                        state.closeHandlers.slice().forEach((cb) => cb({ isEnded: true }));
                    } else if (showResult === 'resolve-close-aborted') {
                        state.closeHandlers.slice().forEach((cb) => cb({ isEnded: false }));
                    } else {
                        // 旧版基础库：res 为 undefined
                        state.closeHandlers.slice().forEach((cb) => cb(undefined));
                    }
                }, 0);
            }
            return Promise.resolve();
        },
    };
    return {
        ad,
        state,
        triggerClose(res: any): void {
            state.closeHandlers.slice().forEach((cb) => cb(res));
        },
        triggerError(err: any): void {
            state.errorHandlers.slice().forEach((cb) => cb(err));
        },
    };
}

/** 构造带 createRewardedVideoAd 的假 wx 对象 */
function makeFakeWx(factory: (opts: { adUnitId: string }) => any): { wx: any; createdIds: string[] } {
    const createdIds: string[] = [];
    const wx = {
        createRewardedVideoAd(opts: { adUnitId: string }): any {
            createdIds.push(opts.adUnitId);
            return factory(opts);
        },
    };
    return { wx, createdIds };
}

afterEach(() => {
    setWx(originalWx);
    setTanceConfig(originalTanceConfig);
    resetAdCache();
    resetAdUnitIds();
});

describe('非微信环境', () => {
    it('没有全局 wx 时 isWeChat() = false', () => {
        setWx(undefined);
        assert.equal(isWeChat(), false);
        assert.equal(wechatAdapter.isWeChat(), false);
    });

    it('wx 存在但没有任何可识别 API 时 isWeChat() = false', () => {
        setWx({});
        assert.equal(isWeChat(), false);
        setWx({ foo: 1 });
        assert.equal(isWeChat(), false);
    });

    it('showRewardedVideo 直接 resolve { ok:false, reason:"unavailable" }，不抛异常', async () => {
        setWx(undefined);
        for (const placement of ['revive', 'gold_double', 'skill_refresh'] as AdPlacement[]) {
            const result = await showRewardedVideo(placement);
            assert.deepEqual(result, { ok: false, reason: 'unavailable' });
            const viaAdapter = await wechatAdapter.showRewardedVideo(placement);
            assert.deepEqual(viaAdapter, { ok: false, reason: 'unavailable' });
        }
    });

    it('wx 存在但无 createRewardedVideoAd 时返回 unavailable', async () => {
        setWx({ getSystemInfoSync: () => ({ platform: 'devtools' }) });
        assert.equal(isWeChat(), true, '有 getSystemInfoSync 视为微信环境');
        const result = await showRewardedVideo('revive', { adUnitIds: TEST_IDS });
        assert.equal(result.ok, false);
        assert.equal(result.reason, 'unavailable');
    });

    it('storage 回退可用（localStorage 或内存），可正常存取', () => {
        setWx(undefined);
        const storage = createPlatformStorage();
        storage.setItem('k1', 'v1');
        assert.equal(storage.getItem('k1'), 'v1');
        assert.equal(storage.getItem('not-exist'), null);
        storage.removeItem?.('k1');
        assert.equal(storage.getItem('k1'), null);
        // 能配合 SaveManager 使用
        const mgr = new SaveManager(storage);
        mgr.addGold(12);
        assert.equal(mgr.save(), true);
        assert.equal(new SaveManager(storage).load().gold, 12);
    });

    it('wechatAdapter / getPlatformAdapter 为同一个单例且暴露接口', () => {
        assert.equal(getPlatformAdapter(), wechatAdapter);
        assert.equal(typeof wechatAdapter.isWeChat, 'function');
        assert.equal(typeof wechatAdapter.showRewardedVideo, 'function');
        assert.equal(typeof wechatAdapter.vibrateShort, 'function');
        assert.ok(wechatAdapter.storage && typeof wechatAdapter.storage.getItem === 'function');
    });

    it('非微信环境 vibrateShort 静默无操作', () => {
        setWx(undefined);
        assert.doesNotThrow(() => vibrateShort());
        assert.doesNotThrow(() => wechatAdapter.vibrateShort?.());
    });

    it('AD_UNIT_IDS 默认为空字符串（未配置广告位）且冻结', () => {
        for (const placement of ['revive', 'gold_double', 'skill_refresh'] as AdPlacement[]) {
            assert.equal(AD_UNIT_IDS[placement], '');
        }
        assert.ok(Object.isFrozen(AD_UNIT_IDS));
    });
});

describe('微信环境模拟：广告成功/失败分支', () => {
    it('onClose({ isEnded: true }) → { ok: true }，只创建一次广告并已加载展示', async () => {
        const fake = makeFakeAd({ closeEnded: true });
        const { wx, createdIds } = makeFakeWx(() => fake.ad);
        setWx(wx);
        assert.equal(isWeChat(), true);

        const result = await showRewardedVideo('revive', { adUnitIds: TEST_IDS });
        assert.deepEqual(result, { ok: true });
        assert.deepEqual(createdIds, [TEST_IDS.revive]);
        assert.equal(fake.state.loaded, 1);
        assert.equal(fake.state.shown, 1);
        // 结束后监听器已清理
        assert.equal(fake.state.closeHandlers.length, 0);
        assert.equal(fake.state.errorHandlers.length, 0);
    });

    it('onClose({ isEnded: false }) → { ok:false, reason:"aborted" }', async () => {
        const fake = makeFakeAd({ closeEnded: false });
        const { wx } = makeFakeWx(() => fake.ad);
        setWx(wx);
        const result = await showRewardedVideo('gold_double', { adUnitIds: TEST_IDS });
        assert.deepEqual(result, { ok: false, reason: 'aborted' });
        assert.equal(fake.state.closeHandlers.length, 0);
    });

    it('onClose(undefined)（旧版基础库）→ 按未完成处理 aborted', async () => {
        const fake = makeFakeAd({ closeEnded: false, showResult: 'resolve-close-undefined' });
        const { wx } = makeFakeWx(() => fake.ad);
        setWx(wx);
        const result = await showRewardedVideo('skill_refresh', { adUnitIds: TEST_IDS });
        assert.deepEqual(result, { ok: false, reason: 'aborted' });
    });

    it('广告 load 失败（reject）→ { ok:false, reason:"load_failed" }，不调用 show', async () => {
        const fake = makeFakeAd({ loadResult: 'reject' });
        const { wx } = makeFakeWx(() => fake.ad);
        setWx(wx);
        const result = await showRewardedVideo('revive', { adUnitIds: TEST_IDS });
        assert.deepEqual(result, { ok: false, reason: 'load_failed' });
        assert.equal(fake.state.shown, 0);
        assert.equal(fake.state.closeHandlers.length, 0, '失败后应清理监听器');
    });

    it('广告 load 同步抛错 → { ok:false, reason:"load_failed" }', async () => {
        const fake = makeFakeAd({ loadResult: 'throw' });
        const { wx } = makeFakeWx(() => fake.ad);
        setWx(wx);
        const result = await showRewardedVideo('revive', { adUnitIds: TEST_IDS });
        assert.deepEqual(result, { ok: false, reason: 'load_failed' });
        assert.equal(fake.state.shown, 0);
        assert.equal(fake.state.closeHandlers.length, 0);
    });

    it('ad.show() 拒绝 → { ok:false, reason:"show_failed" }', async () => {
        const fake = makeFakeAd({ showResult: 'reject' });
        const { wx } = makeFakeWx(() => fake.ad);
        setWx(wx);
        const result = await showRewardedVideo('revive', { adUnitIds: TEST_IDS });
        assert.deepEqual(result, { ok: false, reason: 'show_failed' });
    });

    it('ad.show() 同步抛错 → { ok:false, reason:"show_failed" }', async () => {
        const fake = makeFakeAd({ showResult: 'throw' });
        const { wx } = makeFakeWx(() => fake.ad);
        setWx(wx);
        const result = await showRewardedVideo('revive', { adUnitIds: TEST_IDS });
        assert.deepEqual(result, { ok: false, reason: 'show_failed' });
    });

    it('createRewardedVideoAd 抛错或返回 null → { ok:false, reason:"create_failed" }', async () => {
        setWx({
            createRewardedVideoAd(): any {
                throw new Error('create boom');
            },
        });
        assert.deepEqual(await showRewardedVideo('revive', { adUnitIds: TEST_IDS }), { ok: false, reason: 'create_failed' });

        setWx({ createRewardedVideoAd: () => null });
        assert.deepEqual(await showRewardedVideo('revive', { adUnitIds: TEST_IDS }), { ok: false, reason: 'create_failed' });
    });

    it('onError 回调触发 → { ok:false, reason:"error" }', async () => {
        const fake = makeFakeAd({ autoClose: false });
        const { wx } = makeFakeWx(() => fake.ad);
        setWx(wx);
        const pending = showRewardedVideo('revive', { adUnitIds: TEST_IDS });
        // 等 load/show 完成后触发错误回调
        await new Promise((r) => setTimeout(r, 5));
        assert.equal(fake.state.errorHandlers.length, 1);
        fake.triggerError({ errCode: 1004, errMsg: 'no advertisement' });
        assert.deepEqual(await pending, { ok: false, reason: 'error' });
        assert.equal(fake.state.errorHandlers.length, 0);
    });

    it('onClose 与 onError 先后触发时只 resolve 一次', async () => {
        const fake = makeFakeAd({ autoClose: false });
        const { wx } = makeFakeWx(() => fake.ad);
        setWx(wx);
        const pending = showRewardedVideo('revive', { adUnitIds: TEST_IDS });
        await new Promise((r) => setTimeout(r, 5));
        // 先保存回调引用再触发，模拟极端情况
        const closeCb = fake.state.closeHandlers[0];
        const errorCb = fake.state.errorHandlers[0];
        closeCb({ isEnded: true });
        errorCb({ errMsg: 'late error' });
        assert.deepEqual(await pending, { ok: true });
    });

    it('未配置广告位 ID → { ok:false, reason:"not_configured" }，不创建广告', async () => {
        const fake = makeFakeAd();
        const { wx, createdIds } = makeFakeWx(() => fake.ad);
        setWx(wx);
        // 不传 adUnitIds，使用模块默认空字符串
        const result = await showRewardedVideo('revive');
        assert.deepEqual(result, { ok: false, reason: 'not_configured' });
        assert.equal(createdIds.length, 0);
    });

    it('只配置了部分场景时，未配置的场景返回 not_configured', async () => {
        const fake = makeFakeAd();
        const { wx, createdIds } = makeFakeWx(() => fake.ad);
        setWx(wx);
        const result = await showRewardedVideo('skill_refresh', { adUnitIds: { revive: 'adunit-only-revive' } });
        assert.deepEqual(result, { ok: false, reason: 'not_configured' });
        assert.equal(createdIds.length, 0);
    });

    it('同一广告位实例被缓存复用；不同广告位各自创建', async () => {
        const fakes = new Map<string, FakeAd>();
        const { wx, createdIds } = makeFakeWx(({ adUnitId }) => {
            let f = fakes.get(adUnitId);
            if (!f) {
                f = makeFakeAd({ closeEnded: true });
                fakes.set(adUnitId, f);
            }
            return f.ad;
        });
        setWx(wx);

        assert.deepEqual(await showRewardedVideo('revive', { adUnitIds: TEST_IDS }), { ok: true });
        assert.deepEqual(await showRewardedVideo('revive', { adUnitIds: TEST_IDS }), { ok: true });
        assert.equal(createdIds.length, 1, '同广告位第二次应复用缓存');
        assert.equal(fakes.get(TEST_IDS.revive)?.state.shown, 2);

        assert.deepEqual(await showRewardedVideo('gold_double', { adUnitIds: TEST_IDS }), { ok: true });
        assert.equal(createdIds.length, 2, '不同广告位应各自创建');
    });

    it('展示进行中再次调用返回 busy，完成后恢复可调用', async () => {
        const fake = makeFakeAd({ autoClose: false });
        const { wx } = makeFakeWx(() => fake.ad);
        setWx(wx);
        const first = showRewardedVideo('revive', { adUnitIds: TEST_IDS });
        const second = await showRewardedVideo('revive', { adUnitIds: TEST_IDS });
        assert.deepEqual(second, { ok: false, reason: 'busy' });

        await new Promise((r) => setTimeout(r, 5));
        fake.triggerClose({ isEnded: true });
        assert.deepEqual(await first, { ok: true });

        // 完成后可再次展示：本次手动触发关闭
        const third = showRewardedVideo('revive', { adUnitIds: TEST_IDS });
        await new Promise((r) => setTimeout(r, 5));
        assert.equal(fake.state.closeHandlers.length, 1, '新一次展示应重新注册 onClose');
        fake.triggerClose({ isEnded: true });
        assert.deepEqual(await third, { ok: true });
    });

    it('loading 失败后状态复位，下一次调用不受 busy 影响', async () => {
        const broken = makeFakeAd({ loadResult: 'reject' });
        const good = makeFakeAd({ closeEnded: true });
        // 同一广告位：首次 load 失败，之后（换 wx 使缓存失效）可正常展示
        setWx(makeFakeWx(() => broken.ad).wx);
        assert.deepEqual(await showRewardedVideo('revive', { adUnitIds: TEST_IDS }), { ok: false, reason: 'load_failed' });
        setWx(makeFakeWx(() => good.ad).wx);
        assert.deepEqual(await showRewardedVideo('revive', { adUnitIds: TEST_IDS }), { ok: true });
    });

    it('ad.load() 返回非原生 thenable（then 同步抛错）→ resolve load_failed，不 reject，且释放 busy 锁', async () => {
        const brokenThenable = makeFakeAd();
        // 覆盖 load：返回 { then() { throw ... } } 之类的异常 thenable（非原生 Promise）
        brokenThenable.ad.load = () => ({
            then(): void {
                throw new Error('then boom');
            },
        });
        const good = makeFakeAd({ closeEnded: true });
        let call = 0;
        const { wx } = makeFakeWx(() => {
            call++;
            return call === 1 ? brokenThenable.ad : good.ad;
        });
        setWx(wx);
        const originalWarn = console.warn;
        console.warn = (): void => undefined;
        try {
            // 必须正常 resolve 而不是 reject/挂起
            const first = await showRewardedVideo('revive', { adUnitIds: TEST_IDS });
            assert.deepEqual(first, { ok: false, reason: 'load_failed' });
            assert.equal(brokenThenable.state.shown, 0, '异常 thenable 不应调用 show');
            assert.equal(brokenThenable.state.closeHandlers.length, 0, '应清理监听器');
            // busy 锁已释放：再次调用能进入正常流程（而不是返回 busy）
            const second = await showRewardedVideo('gold_double', { adUnitIds: TEST_IDS });
            assert.deepEqual(second, { ok: true });
        } finally {
            console.warn = originalWarn;
        }
    });

    it('ad.load() 返回 then 读取即抛错的 getter 对象 → resolve load_failed 不抛', async () => {
        const bad = makeFakeAd();
        bad.ad.load = () => ({
            get then(): never {
                throw new Error('then getter boom');
            },
        });
        setWx(makeFakeWx(() => bad.ad).wx);
        const originalWarn = console.warn;
        console.warn = (): void => undefined;
        try {
            const result = await showRewardedVideo('revive', { adUnitIds: TEST_IDS });
            assert.deepEqual(result, { ok: false, reason: 'load_failed' });
        } finally {
            console.warn = originalWarn;
        }
    });

    it('ad.show() 返回非原生 thenable（then 同步抛错）→ resolve show_failed，不 reject，且释放 busy 锁', async () => {
        const brokenShow = makeFakeAd();
        brokenShow.ad.show = () => ({
            then(): void {
                throw new Error('show then boom');
            },
        });
        const good = makeFakeAd({ closeEnded: true });
        let call = 0;
        const { wx } = makeFakeWx(() => {
            call++;
            return call === 1 ? brokenShow.ad : good.ad;
        });
        setWx(wx);
        const originalWarn = console.warn;
        console.warn = (): void => undefined;
        try {
            const first = await showRewardedVideo('revive', { adUnitIds: TEST_IDS });
            assert.deepEqual(first, { ok: false, reason: 'show_failed' });
            assert.equal(brokenShow.state.closeHandlers.length, 0, 'show 失败后应清理监听器');
            // busy 锁已释放
            const second = await showRewardedVideo('gold_double', { adUnitIds: TEST_IDS });
            assert.deepEqual(second, { ok: true });
        } finally {
            console.warn = originalWarn;
        }
    });
});

describe('微信环境模拟：storage 与震动', () => {
    it('createWxStorage 使用 wx.getStorageSync/setStorageSync/removeStorageSync', () => {
        const map = new Map<string, string>();
        const wx = {
            getStorageSync(key: string): string {
                return map.get(key) ?? '';
            },
            setStorageSync(key: string, value: string): void {
                map.set(key, value);
            },
            removeStorageSync(key: string): void {
                map.delete(key);
            },
        };
        const storage = createWxStorage(wx);
        assert.equal(storage.getItem('a'), null, '微信空字符串视为不存在');
        storage.setItem('a', 'hello');
        assert.equal(storage.getItem('a'), 'hello');
        storage.removeItem?.('a');
        assert.equal(storage.getItem('a'), null);
        assert.equal(map.size, 0);
    });

    it('createWxStorage 包装异常：get 返回 null、set 不抛', () => {
        const wx = {
            getStorageSync(): string {
                throw new Error('get fail');
            },
            setStorageSync(): void {
                throw new Error('set fail');
            },
            removeStorageSync(): void {
                throw new Error('remove fail');
            },
        };
        const originalWarn = console.warn;
        const originalError = console.error;
        console.warn = (): void => undefined;
        console.error = (): void => undefined;
        try {
            const storage = createWxStorage(wx);
            assert.equal(storage.getItem('x'), null);
            assert.doesNotThrow(() => storage.setItem('x', '1'));
            assert.doesNotThrow(() => storage.removeItem?.('x'));
        } finally {
            console.warn = originalWarn;
            console.error = originalError;
        }
    });

    it('createWxStorage 在无 removeStorageSync 时用 setStorageSync(key, "") 降级清除', () => {
        const map = new Map<string, string>();
        const storage = createWxStorage({
            getStorageSync: (k: string) => map.get(k) ?? '',
            setStorageSync: (k: string, v: string) => {
                map.set(k, v);
            },
        });
        storage.setItem('k', 'v');
        storage.removeItem?.('k');
        assert.equal(map.get('k'), '');
    });

    it('createPlatformStorage 在微信环境返回 wx storage，并可与 SaveManager 配合', () => {
        const map = new Map<string, string>();
        setWx({
            getStorageSync: (k: string) => map.get(k) ?? '',
            setStorageSync: (k: string, v: string) => {
                map.set(k, v);
            },
            removeStorageSync: (k: string) => {
                map.delete(k);
            },
        });
        const storage = createPlatformStorage();
        const mgr = new SaveManager(storage);
        mgr.addGold(88);
        mgr.save();
        assert.ok(map.has('tance_save_v1'), '存档写入 wx storage');
        assert.equal(new SaveManager(storage).load().gold, 88);
    });

    it('wx 对象被替换后（测试 mock 切换）缓存失效并重建广告实例', async () => {
        const fake1 = makeFakeAd({ closeEnded: true });
        const wx1 = makeFakeWx(() => fake1.ad);
        setWx(wx1.wx);
        assert.deepEqual(await showRewardedVideo('revive', { adUnitIds: TEST_IDS }), { ok: true });

        const fake2 = makeFakeAd({ closeEnded: true });
        const wx2 = makeFakeWx(() => fake2.ad);
        setWx(wx2.wx);
        assert.deepEqual(await showRewardedVideo('revive', { adUnitIds: TEST_IDS }), { ok: true });
        assert.equal(wx1.createdIds.length, 1);
        assert.equal(wx2.createdIds.length, 1);
    });

    it('vibrateShort 在微信环境调用 wx.vibrateShort；抛错时静默', () => {
        let calls = 0;
        setWx({
            getSystemInfoSync: () => ({}),
            vibrateShort(opts: { type: string }): void {
                calls++;
                assert.equal(opts.type, 'light');
            },
        });
        vibrateShort();
        assert.equal(calls, 1);

        setWx({
            vibrateShort(): void {
                throw new Error('vibrate fail');
            },
        });
        assert.doesNotThrow(() => vibrateShort());
    });

    it('通过 wechatAdapter.showRewardedVideo 走全局 wx 与默认配置（未配置 → not_configured）', async () => {
        const fake = makeFakeAd({ closeEnded: true });
        const { wx, createdIds } = makeFakeWx(() => fake.ad);
        setWx(wx);
        const result: RewardedVideoResult = await wechatAdapter.showRewardedVideo('revive');
        assert.deepEqual(result, { ok: false, reason: 'not_configured' });
        assert.equal(createdIds.length, 0);
        assert.equal(wechatAdapter.isWeChat(), true);
    });
});

describe('广告位配置注入（configureAdUnitIds / setAdUnitIds / __TANCE_CONFIG__）', () => {
    it('默认 AD_UNIT_IDS 与 getAdUnitIds 全空；AD_PLACEMENTS 含三个场景', () => {
        assert.deepEqual([...AD_PLACEMENTS], ['revive', 'gold_double', 'skill_refresh']);
        assert.deepEqual(getAdUnitIds(), { revive: '', gold_double: '', skill_refresh: '' });
        for (const placement of AD_PLACEMENTS) {
            assert.equal(AD_UNIT_IDS[placement], '');
        }
    });

    it('configureAdUnitIds 注入后 getAdUnitIds 返回；空字符串/非字符串/未知 key 被忽略或清除', () => {
        const merged = configureAdUnitIds({
            gold_double: ' adunit-gold-1 ',
            revive: 'adunit-revive-1',
            // 非法值：非字符串或空白应被忽略
            skill_refresh: 123 as unknown as string,
        });
        assert.deepEqual(merged, { revive: 'adunit-revive-1', gold_double: 'adunit-gold-1', skill_refresh: '' });
        assert.equal(merged.gold_double, 'adunit-gold-1', '应 trim 两侧空白');

        // 未知 key 不影响已知项
        configureAdUnitIds({ hack: 'adunit-hack' } as unknown as Partial<Record<AdPlacement, string>>);
        assert.deepEqual(getAdUnitIds(), { revive: 'adunit-revive-1', gold_double: 'adunit-gold-1', skill_refresh: '' });

        // 传入空字符串清除该场景
        configureAdUnitIds({ gold_double: '' });
        assert.deepEqual(getAdUnitIds(), { revive: 'adunit-revive-1', gold_double: '', skill_refresh: '' });

        // 传 undefined / null 无操作
        assert.deepEqual(configureAdUnitIds(undefined), { revive: 'adunit-revive-1', gold_double: '', skill_refresh: '' });
        assert.deepEqual(configureAdUnitIds(null), { revive: 'adunit-revive-1', gold_double: '', skill_refresh: '' });
    });

    it('setAdUnitIds 是 configureAdUnitIds 的别名；resetAdUnitIds 恢复默认全空', () => {
        setAdUnitIds({ gold_double: 'adunit-gd' });
        assert.equal(getAdUnitIds().gold_double, 'adunit-gd');
        assert.equal(getAdUnitIds().revive, '');
        resetAdUnitIds();
        assert.deepEqual(getAdUnitIds(), { revive: '', gold_double: '', skill_refresh: '' });
    });

    it('globalThis.__TANCE_CONFIG__.adUnitIds 可被读取；显式注入优先级更高；清除注入后回落到全局配置', () => {
        setTanceConfig({ adUnitIds: { gold_double: 'adunit-global-gd', revive: 'adunit-global-revive', skill_refresh: 42 } });
        assert.deepEqual(getGlobalAdConfig(), { gold_double: 'adunit-global-gd', revive: 'adunit-global-revive' });
        assert.deepEqual(getAdUnitIds(), {
            revive: 'adunit-global-revive',
            gold_double: 'adunit-global-gd',
            skill_refresh: '',
        });

        // 运行时显式注入覆盖全局
        setAdUnitIds({ gold_double: 'adunit-runtime-gd' });
        assert.equal(getAdUnitIds().gold_double, 'adunit-runtime-gd');
        assert.equal(getAdUnitIds().revive, 'adunit-global-revive');

        // 清除运行时注入后回落到全局配置
        resetAdUnitIds();
        assert.equal(getAdUnitIds().gold_double, 'adunit-global-gd');
    });

    it('__TANCE_CONFIG__ 非法（非对象 / adUnitIds 非对象）时安全返回空配置', () => {
        for (const bad of [null, 42, 'str', [], { adUnitIds: 'x' }, { adUnitIds: null }, { adUnitIds: [] }]) {
            setTanceConfig(bad);
            assert.deepEqual(getGlobalAdConfig(), {}, `输入 ${JSON.stringify(bad)} 应返回空对象`);
            assert.deepEqual(getAdUnitIds(), { revive: '', gold_double: '', skill_refresh: '' });
        }
    });

    it('showRewardedVideo 未显式传 adUnitIds 时使用运行时注入的配置（非微信环境仍返回 unavailable）', async () => {
        setWx(undefined);
        configureAdUnitIds({ gold_double: 'adunit-gd' });
        assert.deepEqual(await showRewardedVideo('gold_double'), { ok: false, reason: 'unavailable' });

        // 微信环境 + 注入的广告位：使用注入的 adUnitId 创建广告
        const fake = makeFakeAd({ closeEnded: true });
        const { wx, createdIds } = makeFakeWx(() => fake.ad);
        setWx(wx);
        assert.deepEqual(await showRewardedVideo('gold_double'), { ok: true });
        assert.deepEqual(createdIds, ['adunit-gd']);
        // 另一场景未配置 → not_configured
        assert.deepEqual(await showRewardedVideo('revive'), { ok: false, reason: 'not_configured' });
        assert.equal(createdIds.length, 1);
    });

    it('通过 __TANCE_CONFIG__ 注入后 wechatAdapter.showRewardedVideo 可使用（无需源码改动）', async () => {
        setTanceConfig({ adUnitIds: { skill_refresh: 'adunit-from-global' } });
        const fake = makeFakeAd({ closeEnded: true });
        const { wx, createdIds } = makeFakeWx(() => fake.ad);
        setWx(wx);
        assert.deepEqual(await wechatAdapter.showRewardedVideo('skill_refresh'), { ok: true });
        assert.deepEqual(createdIds, ['adunit-from-global']);
    });

    it('m2 显式 options.adUnitIds 含该 placement 的 key 时优先（显式空串 = 视为未配置，不回退 base）', async () => {
        // base（运行时注入）已配置 gold_double
        configureAdUnitIds({ gold_double: 'adunit-base-gold', revive: 'adunit-base-revive' });
        const fake = makeFakeAd({ closeEnded: true });
        const { wx, createdIds } = makeFakeWx(() => fake.ad);
        setWx(wx);

        // 显式空串：应视为未配置，不回退 base 的 adunit-base-gold，也不创建广告
        assert.deepEqual(await showRewardedVideo('gold_double', { adUnitIds: { gold_double: '' } }), {
            ok: false,
            reason: 'not_configured',
        });
        assert.equal(createdIds.length, 0, '显式空串不应回退到 base 配置创建广告');

        // 显式 null：同样视为未配置
        assert.deepEqual(
            await showRewardedVideo('gold_double', { adUnitIds: { gold_double: null as unknown as string } }),
            { ok: false, reason: 'not_configured' },
        );
        assert.equal(createdIds.length, 0);

        // override 未提供该 placement 的 key：回退 base
        assert.deepEqual(await showRewardedVideo('revive', { adUnitIds: { gold_double: '' } }), { ok: true });
        assert.deepEqual(createdIds, ['adunit-base-revive']);

        // 显式非空值覆盖 base
        assert.deepEqual(await showRewardedVideo('gold_double', { adUnitIds: { gold_double: 'adunit-override-gold' } }), {
            ok: true,
        });
        assert.deepEqual(createdIds, ['adunit-base-revive', 'adunit-override-gold']);
    });
});

describe('激励视频超时保护与切后台处理', () => {
    it('广告永不回调 onClose → 注入 timeoutMs 小值后 resolve {ok:false,reason:"timeout"} 并释放 busy 锁', async () => {
        const fake = makeFakeAd({ autoClose: false });
        const { wx } = makeFakeWx(() => fake.ad);
        setWx(wx);
        const originalWarn = console.warn;
        console.warn = (): void => undefined;
        try {
            const pending = showRewardedVideo('revive', { adUnitIds: TEST_IDS, timeoutMs: 15 });
            // 展示中再次调用 → busy
            assert.deepEqual(await showRewardedVideo('revive', { adUnitIds: TEST_IDS, timeoutMs: 15 }), {
                ok: false,
                reason: 'busy',
            });
            assert.deepEqual(await pending, { ok: false, reason: 'timeout' });
            // 超时后监听器被清理
            assert.equal(fake.state.closeHandlers.length, 0, '超时后应移除 onClose');
            assert.equal(fake.state.errorHandlers.length, 0, '超时后应移除 onError');
        } finally {
            console.warn = originalWarn;
        }

        // busy 锁已释放：可再次展示并成功
        const good = makeFakeAd({ autoClose: false });
        setWx(makeFakeWx(() => good.ad).wx);
        const second = showRewardedVideo('revive', { adUnitIds: TEST_IDS, timeoutMs: 500 });
        await new Promise((r) => setTimeout(r, 5));
        good.triggerClose({ isEnded: true });
        assert.deepEqual(await second, { ok: true });
    });

    it('超时后迟到的 onClose 不再改变结果，也不抛错', async () => {
        const fake = makeFakeAd({ autoClose: false });
        const { wx } = makeFakeWx(() => fake.ad);
        setWx(wx);
        const originalWarn = console.warn;
        console.warn = (): void => undefined;
        try {
            const closeCbRef: Array<(res: any) => void> = [];
            const origOnClose = fake.ad.onClose.bind(fake.ad);
            fake.ad.onClose = (cb: (res: any) => void): void => {
                closeCbRef.push(cb);
                origOnClose(cb);
            };
            const pending = showRewardedVideo('revive', { adUnitIds: TEST_IDS, timeoutMs: 10 });
            await new Promise((r) => setTimeout(r, 5));
            assert.equal(closeCbRef.length, 1);
            const result = await pending;
            assert.deepEqual(result, { ok: false, reason: 'timeout' });
            // 模拟真机迟到回调（即使监听器已被 off，直接调用闭包引用也不应抛错或重复 resolve）
            assert.doesNotThrow(() => closeCbRef[0]({ isEnded: true }));
            assert.deepEqual(result, { ok: false, reason: 'timeout' });
        } finally {
            console.warn = originalWarn;
        }
    });

    it('m1 超时后迟到的 load resolve 不再调用 ad.show()（show 次数为 0）', async () => {
        const fake = makeFakeAd({ autoClose: false });
        let resolveLoad: (() => void) | null = null;
        fake.ad.load = () =>
            new Promise<void>((resolve) => {
                resolveLoad = resolve;
            });
        const { wx } = makeFakeWx(() => fake.ad);
        setWx(wx);
        const originalWarn = console.warn;
        console.warn = (): void => undefined;
        try {
            const pending = showRewardedVideo('revive', { adUnitIds: TEST_IDS, timeoutMs: 10 });
            // 等超时：此时 load 仍未 resolve
            assert.deepEqual(await pending, { ok: false, reason: 'timeout' });
            assert.equal(fake.state.shown, 0, '超时前不应 show');
            // 超时后 load 才 resolve：doShow 应因 settled 直接返回，不得调用 ad.show()
            assert.ok(resolveLoad, 'load 应已被调用');
            (resolveLoad as () => void)();
            await new Promise((r) => setTimeout(r, 10));
            assert.equal(fake.state.shown, 0, '超时后迟到 load resolve 不应调用 ad.show()');
            assert.equal(fake.state.closeHandlers.length, 0, '不应重新注册 onClose');

            // busy 锁已释放：可再次正常展示（同一广告位换 load 为 resolve）
            fake.ad.load = () => Promise.resolve();
            const second = showRewardedVideo('revive', { adUnitIds: TEST_IDS, timeoutMs: 500 });
            await new Promise((r) => setTimeout(r, 5));
            assert.equal(fake.state.shown, 1, '第二次调用应正常 show');
            fake.triggerClose({ isEnded: true });
            assert.deepEqual(await second, { ok: true });
        } finally {
            console.warn = originalWarn;
        }
    });

    it('m1 超时后迟到的 load reject 不再覆盖 timeout 结果，也不重复 resolve', async () => {
        const fake = makeFakeAd({ autoClose: false });
        let rejectLoad: ((err: Error) => void) | null = null;
        fake.ad.load = () =>
            new Promise<void>((_resolve, reject) => {
                rejectLoad = reject;
            });
        const { wx } = makeFakeWx(() => fake.ad);
        setWx(wx);
        const originalWarn = console.warn;
        console.warn = (): void => undefined;
        try {
            const pending = showRewardedVideo('revive', { adUnitIds: TEST_IDS, timeoutMs: 10 });
            assert.deepEqual(await pending, { ok: false, reason: 'timeout' });
            assert.ok(rejectLoad);
            assert.doesNotThrow(() => (rejectLoad as (e: Error) => void)(new Error('late load reject')));
            await new Promise((r) => setTimeout(r, 10));
            assert.equal(fake.state.shown, 0);
        } finally {
            console.warn = originalWarn;
        }
    });

    it('timeoutMs 缺省 / 非法值时使用 DEFAULT_AD_TIMEOUT_MS（18s）；非法值不导致立即超时', async () => {
        assert.equal(DEFAULT_AD_TIMEOUT_MS, 18000);
        const fake = makeFakeAd({ autoClose: false });
        const { wx } = makeFakeWx(() => fake.ad);
        setWx(wx);
        try {
            const pending = showRewardedVideo('revive', {
                adUnitIds: TEST_IDS,
                timeoutMs: -1, // 非法：应回退默认 18s，而不是立即超时
            });
            // 等一小段：不应被判定 timeout
            await new Promise((r) => setTimeout(r, 15));
            assert.deepEqual(await showRewardedVideo('revive', { adUnitIds: TEST_IDS }), { ok: false, reason: 'busy' });
            fake.triggerClose({ isEnded: true });
            assert.deepEqual(await pending, { ok: true });
        } finally {
            // 清理可能残留的状态
            resetAdCache();
        }
    });

    it('展示期间 wx.onHide/onShow 被登记并在结束后 offHide/offShow 移除（不改变结果）', async () => {
        const fake = makeFakeAd({ autoClose: false });
        const hideHandlers = new Set<() => void>();
        const showHandlers = new Set<() => void>();
        const wx: any = {
            createRewardedVideoAd: () => fake.ad,
            onHide(cb: () => void): void {
                hideHandlers.add(cb);
            },
            offHide(cb: () => void): void {
                hideHandlers.delete(cb);
            },
            onShow(cb: () => void): void {
                showHandlers.add(cb);
            },
            offShow(cb: () => void): void {
                showHandlers.delete(cb);
            },
        };
        setWx(wx);
        const pending = showRewardedVideo('revive', { adUnitIds: TEST_IDS, timeoutMs: 500 });
        await new Promise((r) => setTimeout(r, 5));
        assert.equal(hideHandlers.size, 1, '展示期间应登记 onHide');
        assert.equal(showHandlers.size, 1, '展示期间应登记 onShow');
        // 切后台再回来（不触发 onClose）：不应抛错；随后正常关闭成功
        assert.doesNotThrow(() => hideHandlers.forEach((cb) => cb()));
        assert.doesNotThrow(() => showHandlers.forEach((cb) => cb()));
        fake.triggerClose({ isEnded: true });
        assert.deepEqual(await pending, { ok: true });
        assert.equal(hideHandlers.size, 0, '结束后应 offHide');
        assert.equal(showHandlers.size, 0, '结束后应 offShow');
    });

    it('展示期间 onHide 后超时 → 仍 resolve timeout 并清理 onHide/onShow（不残留监听）', async () => {
        const fake = makeFakeAd({ autoClose: false });
        const hideHandlers = new Set<() => void>();
        const showHandlers = new Set<() => void>();
        const wx: any = {
            createRewardedVideoAd: () => fake.ad,
            onHide(cb: () => void): void {
                hideHandlers.add(cb);
            },
            offHide(cb: () => void): void {
                hideHandlers.delete(cb);
            },
            onShow(cb: () => void): void {
                showHandlers.add(cb);
            },
            offShow(cb: () => void): void {
                showHandlers.delete(cb);
            },
        };
        setWx(wx);
        const originalWarn = console.warn;
        console.warn = (): void => undefined;
        try {
            const pending = showRewardedVideo('gold_double', { adUnitIds: TEST_IDS, timeoutMs: 10 });
            await new Promise((r) => setTimeout(r, 2));
            hideHandlers.forEach((cb) => cb());
            assert.deepEqual(await pending, { ok: false, reason: 'timeout' });
            assert.equal(hideHandlers.size, 0);
            assert.equal(showHandlers.size, 0);
        } finally {
            console.warn = originalWarn;
        }
    });

    it('wx 无 offHide/offShow 或 onHide 抛错时广告流程不受影响', async () => {
        const fake = makeFakeAd({ closeEnded: true, autoClose: false });
        let hideCalls = 0;
        let showCalls = 0;
        setWx({
            createRewardedVideoAd: () => fake.ad,
            onHide(): void {
                hideCalls++;
                throw new Error('onHide throw');
            },
            onShow(): void {
                showCalls++;
            },
        });
        const pending = showRewardedVideo('revive', { adUnitIds: TEST_IDS, timeoutMs: 500 });
        await new Promise((r) => setTimeout(r, 5));
        assert.equal(hideCalls, 1);
        assert.equal(showCalls, 1);
        fake.triggerClose({ isEnded: true });
        assert.deepEqual(await pending, { ok: true });
    });
});

describe('onAppHide / onAppShow 生命周期包装', () => {
    afterEach(() => {
        setDocument(originalDocument);
    });

    it('微信环境：使用 wx.onHide/onShow 并可通过 offHide/offShow 取消订阅；回调异常被隔离', () => {
        const hideHandlers = new Set<() => void>();
        const showHandlers = new Set<() => void>();
        setWx({
            // 让 isWeChat() 识别为微信环境（真机 wx 必定具备这些 API）
            getSystemInfoSync: () => ({}),
            onHide(cb: () => void): void {
                hideHandlers.add(cb);
            },
            offHide(cb: () => void): void {
                hideHandlers.delete(cb);
            },
            onShow(cb: () => void): void {
                showHandlers.add(cb);
            },
            offShow(cb: () => void): void {
                showHandlers.delete(cb);
            },
        });
        let hideCalls = 0;
        let showCalls = 0;
        const offHide = onAppHide(() => {
            hideCalls++;
        });
        const offShow = onAppShow(() => {
            showCalls++;
        });
        assert.equal(hideHandlers.size, 1);
        assert.equal(showHandlers.size, 1);
        hideHandlers.forEach((cb) => cb());
        showHandlers.forEach((cb) => cb());
        assert.equal(hideCalls, 1);
        assert.equal(showCalls, 1);

        // wechatAdapter 同样委托
        let adapterCalls = 0;
        const offAdapter = wechatAdapter.onAppHide?.(() => {
            adapterCalls++;
        });
        assert.equal(typeof offAdapter, 'function');
        assert.equal(hideHandlers.size, 2);
        hideHandlers.forEach((cb) => cb());
        assert.equal(adapterCalls, 1);

        // 取消订阅
        offHide();
        offShow();
        offAdapter?.();
        assert.equal(hideHandlers.size, 0);
        assert.equal(showHandlers.size, 0);

        // 回调抛错不冒泡
        const originalError = console.error;
        console.error = (): void => undefined;
        try {
            onAppHide(() => {
                throw new Error('cb boom');
            });
            assert.doesNotThrow(() => hideHandlers.forEach((cb) => cb()));
        } finally {
            console.error = originalError;
        }
    });

    it('非微信环境 + document 可用：回退监听 visibilitychange（hidden→hide，visible→show）并可移除', () => {
        setWx(undefined);
        const fakeDoc = makeFakeDocument(false);
        setDocument(fakeDoc.doc);
        let hideCalls = 0;
        let showCalls = 0;
        const offHide = onAppHide(() => {
            hideCalls++;
        });
        const offShow = onAppShow(() => {
            showCalls++;
        });
        assert.equal(fakeDoc.listenerCount(), 2);

        // 当前 visible：通知 hidden=true → 只触发 hide
        fakeDoc.setHidden(true);
        assert.equal(hideCalls, 1);
        assert.equal(showCalls, 0);
        // 回到 visible → 只触发 show
        fakeDoc.setHidden(false);
        assert.equal(hideCalls, 1);
        assert.equal(showCalls, 1);

        // 重复触发 hidden=true 两次 → hide 两次
        fakeDoc.setHidden(true);
        fakeDoc.setHidden(true);
        assert.equal(hideCalls, 3);

        offHide();
        offShow();
        assert.equal(fakeDoc.listenerCount(), 0);
        fakeDoc.setHidden(false);
        assert.equal(hideCalls, 3);
        assert.equal(showCalls, 1, '取消订阅后回到前台不再触发 show');
    });

    it('wx 无 onHide/onShow 且 document 不可用：返回空函数，不抛错', () => {
        setWx(undefined);
        setDocument(undefined);
        let called = 0;
        const offHide = onAppHide(() => {
            called++;
        });
        const offShow = onAppShow(() => {
            called++;
        });
        assert.equal(typeof offHide, 'function');
        assert.equal(typeof offShow, 'function');
        assert.doesNotThrow(() => offHide());
        assert.doesNotThrow(() => offShow());
        assert.equal(called, 0);

        // wx 存在但只有 onShow（无 onHide）：onAppHide 回退 document（此处不可用 → 空函数），onAppShow 走 wx
        const showHandlers = new Set<() => void>();
        setWx({
            onShow(cb: () => void): void {
                showHandlers.add(cb);
            },
            offShow(cb: () => void): void {
                showHandlers.delete(cb);
            },
        });
        const offH = onAppHide(() => {
            called++;
        });
        let showCalls = 0;
        const offS = onAppShow(() => {
            showCalls++;
        });
        assert.equal(showHandlers.size, 1);
        showHandlers.forEach((cb) => cb());
        assert.equal(showCalls, 1);
        assert.doesNotThrow(() => offH());
        offS();
        assert.equal(showHandlers.size, 0);
    });

    it('wx.onHide 抛错时安全回退（document 不可用 → 空函数，不抛错）', () => {
        setWx({
            onHide(): void {
                throw new Error('onHide register fail');
            },
        });
        setDocument(undefined);
        let off: (() => void) | null = null;
        assert.doesNotThrow(() => {
            off = onAppHide(() => undefined);
        });
        assert.equal(typeof off, 'function');
        assert.doesNotThrow(() => off?.());
    });

    it('document.addEventListener 抛错时安全回退为空函数', () => {
        setWx(undefined);
        setDocument({
            hidden: false,
            addEventListener(): void {
                throw new Error('addEventListener fail');
            },
        });
        let off: (() => void) | null = null;
        assert.doesNotThrow(() => {
            off = onAppHide(() => undefined);
        });
        assert.equal(typeof off, 'function');
        assert.doesNotThrow(() => off?.());
    });
});

describe('getSystemInfo 安全区与异常回退', () => {
    it('无 wx / wx 无窗口 API 时返回 null', () => {
        setWx(undefined);
        assert.equal(getSystemInfo(), null);
        assert.equal(wechatAdapter.getSystemInfo?.(), null);
        setWx({});
        assert.equal(getSystemInfo(), null);
        setWx({ getStorageSync: () => '' });
        assert.equal(getSystemInfo(), null);
    });

    it('优先使用 wx.getWindowInfo，并归一化 safeArea / 字段', () => {
        setWx({
            getWindowInfo(): any {
                return {
                    screenWidth: 390,
                    screenHeight: 844,
                    windowWidth: 390,
                    windowHeight: 844,
                    pixelRatio: 3,
                    statusBarHeight: 47,
                    safeArea: { left: 0, top: 47, right: 390, bottom: 810 },
                    platform: 'ios',
                    system: 'iOS 17.0',
                };
            },
            getSystemInfoSync(): any {
                throw new Error('不应调用 getSystemInfoSync');
            },
            SDKVersion: '3.4.0',
        });
        const info = getSystemInfo();
        assert.ok(info);
        assert.equal(info?.screenWidth, 390);
        assert.equal(info?.screenHeight, 844);
        assert.equal(info?.windowWidth, 390);
        assert.equal(info?.windowHeight, 844);
        assert.equal(info?.pixelRatio, 3);
        assert.equal(info?.statusBarHeight, 47);
        assert.deepEqual(info?.safeArea, {
            left: 0,
            top: 47,
            right: 390,
            bottom: 810,
            width: 390,
            height: 763,
        });
        assert.equal(info?.platform, 'ios');
        assert.equal(info?.system, 'iOS 17.0');
        assert.equal(info?.SDKVersion, '3.4.0');
    });

    it('getWindowInfo 不存在时回退 getSystemInfoSync；windowWidth 缺失时回退 screenWidth', () => {
        setWx({
            getSystemInfoSync(): any {
                return {
                    screenWidth: 360,
                    screenHeight: 640,
                    pixelRatio: 2,
                    statusBarHeight: 20,
                    safeArea: { left: 0, top: 20, right: 360, bottom: 640 },
                    platform: 'android',
                };
            },
        });
        const info = getSystemInfo();
        assert.ok(info);
        assert.equal(info?.screenWidth, 360);
        assert.equal(info?.windowWidth, 360, 'windowWidth 缺失回退 screenWidth');
        assert.equal(info?.windowHeight, 640);
        assert.equal(info?.pixelRatio, 2);
        assert.equal(info?.platform, 'android');
        assert.equal(info?.system, '');
        assert.equal(info?.SDKVersion, '');
    });

    it('getWindowInfo 抛错时回退 getSystemInfoSync；两者都抛错返回 null 不抛', () => {
        setWx({
            getWindowInfo(): any {
                throw new Error('window info fail');
            },
            getSystemInfoSync(): any {
                return { screenWidth: 414, screenHeight: 896, pixelRatio: 3, windowWidth: 414, windowHeight: 896 };
            },
        });
        const originalWarn = console.warn;
        console.warn = (): void => undefined;
        try {
            const info = getSystemInfo();
            assert.ok(info);
            assert.equal(info?.screenWidth, 414);
            assert.equal(info?.safeArea, null, '未提供 safeArea 时为 null');

            setWx({
                getWindowInfo(): any {
                    throw new Error('win fail');
                },
                getSystemInfoSync(): any {
                    throw new Error('sync fail');
                },
            });
            assert.equal(getSystemInfo(), null);
        } finally {
            console.warn = originalWarn;
        }
    });

    it('safeArea 字段非法（非对象 / right<left / 非数字）时安全归一化为 null 或 0', () => {
        setWx({
            getWindowInfo: () => ({ screenWidth: 400, screenHeight: 800, safeArea: null }),
        });
        assert.equal(getSystemInfo()?.safeArea, null);

        setWx({
            getWindowInfo: () => ({
                screenWidth: 400,
                screenHeight: 800,
                safeArea: { left: 100, top: 50, right: 50, bottom: 40 },
            }),
        });
        assert.equal(getSystemInfo()?.safeArea, null, 'right<left 的异常 safeArea 视为无效');

        setWx({
            getWindowInfo: () => ({
                screenWidth: 400,
                screenHeight: 800,
                statusBarHeight: -5,
                pixelRatio: 0,
                safeArea: { left: 'x', top: NaN, right: 400, bottom: 800 },
            }),
        });
        const info = getSystemInfo();
        assert.ok(info);
        assert.deepEqual(info?.safeArea, { left: 0, top: 0, right: 400, bottom: 800, width: 400, height: 800 });
        assert.equal(info?.statusBarHeight, 0, '负数 statusBarHeight 规整为 0');
        assert.equal(info?.pixelRatio, 1, '非法 pixelRatio 回退 1');
    });
});
