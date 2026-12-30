/**
 * DebugConfig 开发调试开关单元测试（纯逻辑）
 *
 * 覆盖：
 *  - 默认关闭（正式游戏画面不显示 FPS/性能面板）；
 *  - 全局 __TANCE_DEBUG__（boolean / { showStats } / { stats }）开启；
 *  - URL ?debug=1 / ?showStats=1 开启；
 *  - localStorage / 注入 storage 键 'tance_debug_stats' === '1' 开启；
 *  - 显式 enabled 覆盖优先级；异常/非法输入安全返回 false；
 *  - setDebugStatsStored 写入/清除。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    DEBUG_STATS_QUERY_KEYS,
    DEBUG_STATS_STORAGE_KEY,
    isDebugStatsEnabled,
    readGlobalDebugFlag,
    readQueryDebugFlag,
    readStorageDebugFlag,
    setDebugStatsStored,
} from '../assets/scripts/core/DebugConfig';

function makeStorage(initial: Record<string, string> = {}): {
    data: Record<string, string>;
    getItem(k: string): string | null;
    setItem(k: string, v: string): void;
    removeItem(k: string): void;
} {
    const data: Record<string, string> = { ...initial };
    return {
        data,
        getItem: (k: string) => (Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null),
        setItem: (k: string, v: string) => {
            data[k] = String(v);
        },
        removeItem: (k: string) => {
            delete data[k];
        },
    };
}

describe('DebugConfig 开发调试开关', () => {
    it('默认关闭：无任何调试开关时 isDebugStatsEnabled() === false', () => {
        assert.equal(isDebugStatsEnabled({ globalObj: {}, storage: makeStorage() }), false);
        assert.equal(isDebugStatsEnabled({ globalObj: null, storage: null }), false);
        assert.equal(isDebugStatsEnabled(), false, '真实全局环境默认也为 false');
    });

    it('显式 enabled 覆盖优先级最高', () => {
        assert.equal(isDebugStatsEnabled({ enabled: true, globalObj: {}, storage: makeStorage() }), true);
        assert.equal(
            isDebugStatsEnabled({ enabled: false, globalObj: { __TANCE_DEBUG__: true }, storage: makeStorage({ [DEBUG_STATS_STORAGE_KEY]: '1' }) }),
            false,
        );
    });

    it('readGlobalDebugFlag：__TANCE_DEBUG__ === true 或 { showStats: true } / { stats: true }', () => {
        assert.equal(readGlobalDebugFlag({ __TANCE_DEBUG__: true }), true);
        assert.equal(readGlobalDebugFlag({ __TANCE_DEBUG__: false }), false);
        assert.equal(readGlobalDebugFlag({ __TANCE_DEBUG__: { showStats: true } }), true);
        assert.equal(readGlobalDebugFlag({ __TANCE_DEBUG__: { stats: true } }), true);
        assert.equal(readGlobalDebugFlag({ __TANCE_DEBUG__: { showStats: false } }), false);
        assert.equal(readGlobalDebugFlag({ __TANCE_DEBUG__: '1' }), false, '非 boolean/对象视为关闭');
        assert.equal(readGlobalDebugFlag(null), false);
        assert.equal(readGlobalDebugFlag(undefined), false);
        // 抛异常的 getter 安全返回 false
        const bad = {};
        Object.defineProperty(bad, '__TANCE_DEBUG__', {
            get() {
                throw new Error('boom');
            },
        });
        assert.equal(readGlobalDebugFlag(bad), false);
    });

    it('readQueryDebugFlag：?debug=1 / ?showStats=1 / ?debug=true / ?debug 开启；其它值关闭', () => {
        assert.deepEqual([...DEBUG_STATS_QUERY_KEYS], ['debug', 'showStats']);
        assert.equal(readQueryDebugFlag('?debug=1'), true);
        assert.equal(readQueryDebugFlag('?showStats=1'), true);
        assert.equal(readQueryDebugFlag('?foo=1&debug=true'), true);
        assert.equal(readQueryDebugFlag('?debug'), true);
        assert.equal(readQueryDebugFlag('debug=1'), true, '不带 ? 也可解析');
        assert.equal(readQueryDebugFlag('?debug=0'), false);
        assert.equal(readQueryDebugFlag('?debug=false'), false);
        assert.equal(readQueryDebugFlag('?other=1'), false);
        assert.equal(readQueryDebugFlag(''), false);
        assert.equal(readQueryDebugFlag(null), false);
        assert.equal(readQueryDebugFlag(123), false);
    });

    it('readStorageDebugFlag：键 tance_debug_stats 值为 1/true 时开启；getItem 抛错安全关闭', () => {
        assert.equal(DEBUG_STATS_STORAGE_KEY, 'tance_debug_stats');
        assert.equal(readStorageDebugFlag(makeStorage({ tance_debug_stats: '1' })), true);
        assert.equal(readStorageDebugFlag(makeStorage({ tance_debug_stats: 'true' })), true);
        assert.equal(readStorageDebugFlag(makeStorage({ tance_debug_stats: '0' })), false);
        assert.equal(readStorageDebugFlag(makeStorage()), false);
        assert.equal(readStorageDebugFlag(null), false);
        assert.equal(readStorageDebugFlag({}), false, '无 getItem 方法安全关闭');
        assert.equal(
            readStorageDebugFlag({
                getItem() {
                    throw new Error('storage blocked');
                },
            }),
            false,
        );
    });

    it('isDebugStatsEnabled 汇总：URL / 全局 / storage 任一开启即 true', () => {
        assert.equal(isDebugStatsEnabled({ globalObj: { location: { search: '?debug=1' } }, storage: makeStorage() }), true);
        assert.equal(isDebugStatsEnabled({ globalObj: { __TANCE_DEBUG__: true }, storage: makeStorage() }), true);
        assert.equal(
            isDebugStatsEnabled({ globalObj: {}, storage: makeStorage({ [DEBUG_STATS_STORAGE_KEY]: '1' }) }),
            true,
        );
        // globalObj 自带 localStorage 时也读取
        assert.equal(
            isDebugStatsEnabled({ globalObj: { localStorage: makeStorage({ [DEBUG_STATS_STORAGE_KEY]: '1' }) } }),
            true,
        );
        // 显式 storage 优先于 globalObj.localStorage
        assert.equal(
            isDebugStatsEnabled({
                globalObj: { localStorage: makeStorage({ [DEBUG_STATS_STORAGE_KEY]: '1' }) },
                storage: makeStorage(),
            }),
            false,
        );
        // location 访问抛错安全关闭
        const badLoc = {};
        Object.defineProperty(badLoc, 'location', {
            get() {
                throw new Error('no location');
            },
        });
        assert.equal(isDebugStatsEnabled({ globalObj: badLoc, storage: makeStorage() }), false);
    });

    it('setDebugStatsStored：写入/清除调试开关', () => {
        const storage = makeStorage();
        assert.equal(setDebugStatsStored(storage, true), true);
        assert.equal(storage.data[DEBUG_STATS_STORAGE_KEY], '1');
        assert.equal(isDebugStatsEnabled({ globalObj: {}, storage }), true);
        assert.equal(setDebugStatsStored(storage, false), true);
        assert.equal(Object.prototype.hasOwnProperty.call(storage.data, DEBUG_STATS_STORAGE_KEY), false);
        assert.equal(isDebugStatsEnabled({ globalObj: {}, storage }), false);
        assert.equal(setDebugStatsStored(null, true), false);
        assert.equal(
            setDebugStatsStored(
                {
                    setItem() {
                        throw new Error('quota');
                    },
                },
                true,
            ),
            false,
        );
    });
});
