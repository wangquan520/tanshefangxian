import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { createMemoryStorage } from '../../assets/scripts/progression/SaveManager';
import { V2AppRuntime } from '../../assets/scripts/v2/app/V2AppContext';
import { V2_SCENES } from '../../assets/scripts/v2/config/V2GameConfig';
import {
    V2_G1_BATTLE_PENDING_MESSAGE,
    V2_LEGACY_MAIN_SCENE,
    V2_SCENE_LOAD_FAILED_MESSAGE,
    V2SceneNavigator,
    buildProductionRuntimeConfig,
    type V2NavigationResult,
    type V2SceneLoader,
    type V2StartLevelResult,
} from '../../assets/scripts/v2/navigation/V2SceneNavigator';

function makeLoader(behavior?: (scene: string, cb: (err: Error | null) => void) => void): {
    loader: V2SceneLoader;
    calls: string[];
} {
    const calls: string[] = [];
    const loader: V2SceneLoader = {
        loadScene(sceneName, cb) {
            calls.push(sceneName);
            if (behavior) {
                behavior(sceneName, cb as (err: Error | null) => void);
                return;
            }
            cb?.(null);
        },
    };
    return { loader, calls };
}

describe('v2 G1 V2SceneNavigator', () => {
    afterEach(() => {
        V2AppRuntime.resetForTests();
    });

    it('enterV2Main / enterLevelSelect / returnToLegacy 调用对应场景名', () => {
        const runtime = V2AppRuntime.createForTests({ storage: createMemoryStorage() });
        const { loader, calls } = makeLoader();
        const nav = new V2SceneNavigator(runtime, loader);

        const results: V2NavigationResult[] = [];
        nav.enterV2Main((r) => results.push(r));
        assert.deepEqual(calls, [V2_SCENES.main]);
        assert.equal(results[0].ok, true);
        assert.equal(results[0].scene, 'V2Main');

        nav.enterLevelSelect((r) => results.push(r));
        assert.equal(calls[1], V2_SCENES.levelSelect);
        assert.equal(results[1].ok, true);

        nav.returnToLegacy((r) => results.push(r));
        assert.equal(calls[2], V2_LEGACY_MAIN_SCENE);
        assert.equal(calls[2], 'Main');
        assert.equal(results[2].ok, true);
        assert.equal(nav.isLoading(), false);
    });

    it('startLevel：已解锁关卡记录 production 运行时配置，但 G1 不进入战斗', () => {
        const runtime = V2AppRuntime.createForTests({ storage: createMemoryStorage() });
        const { loader, calls } = makeLoader();
        const nav = new V2SceneNavigator(runtime, loader, 20260101);

        const result = nav.startLevel('level-01');
        assert.equal(result.ok, true);
        assert.equal(result.battleReady, false);
        assert.equal(result.message, V2_G1_BATTLE_PENDING_MESSAGE);
        assert.equal(result.levelId, 'level-01');
        assert.deepEqual(result.config, { mode: 'production', levelId: 'level-01', seed: 20260101 });
        assert.deepEqual(runtime.getRuntimeConfig(), { mode: 'production', levelId: 'level-01', seed: 20260101 });
        // G1 不触发场景加载，不伪造战斗结果
        assert.deepEqual(calls, []);
    });

    it('startLevel：未解锁关卡与非法关卡被拒绝，不修改运行时配置', () => {
        const runtime = V2AppRuntime.createForTests({ storage: createMemoryStorage() });
        const { loader } = makeLoader();
        const nav = new V2SceneNavigator(runtime, loader);
        runtime.setRuntimeConfig({ mode: 'playtest', levelId: 'playtest', seed: 1 });

        const locked = nav.startLevel('level-02');
        assert.equal(locked.ok, false);
        assert.equal(locked.reason, 'locked');
        assert.equal(locked.config, null);
        assert.deepEqual(runtime.getRuntimeConfig(), { mode: 'playtest', levelId: 'playtest', seed: 1 });

        const invalid = nav.startLevel('level-99');
        assert.equal(invalid.ok, false);
        assert.equal(invalid.reason, 'invalid-level');

        // 通关后同一关可以开始
        runtime.progression.completeLevel('level-01', 3, 0);
        const unlocked = nav.startLevel('level-02');
        assert.equal(unlocked.ok, true);
        assert.deepEqual(unlocked.config, { mode: 'production', levelId: 'level-02', seed: rtSeed(runtime) });
    });

    it('场景加载失败：回调错误并给出统一提示，不破坏运行时数据', () => {
        const runtime = V2AppRuntime.createForTests({ storage: createMemoryStorage() });
        runtime.progression.addCoinsForReward(321);
        const { loader } = makeLoader((_scene, cb) => cb(new Error('scene missing')));
        const nav = new V2SceneNavigator(runtime, loader);
        const results: V2NavigationResult[] = [];
        nav.enterV2Main((r) => results.push(r));
        assert.equal(results.length, 1);
        assert.equal(results[0].ok, false);
        assert.equal(results[0].reason, 'load-failed');
        assert.equal(results[0].message, V2_SCENE_LOAD_FAILED_MESSAGE);
        assert.equal(nav.isLoading(), false);
        assert.equal(runtime.progression.getTotalCoins(), 321);
    });

    it('loader 抛异常与重复点击：异常被捕获，加载中重复请求被拒绝', () => {
        const runtime = V2AppRuntime.createForTests({ storage: createMemoryStorage() });
        const pendingCallbacks: Array<(err: Error | null) => void> = [];
        const loader: V2SceneLoader = {
            loadScene(_scene, cb) {
                if (cb) {
                    pendingCallbacks.push(cb as (err: Error | null) => void);
                }
            },
        };
        const nav = new V2SceneNavigator(runtime, loader);
        const first: V2NavigationResult[] = [];
        const second: V2NavigationResult[] = [];
        nav.enterV2Main((r) => first.push(r));
        assert.equal(nav.isLoading(), true);
        nav.enterLevelSelect((r) => second.push(r));
        assert.equal(second.length, 1);
        assert.equal(second[0].ok, false);
        assert.equal(second[0].reason, 'not-available');
        assert.equal(pendingCallbacks.length, 1);
        pendingCallbacks[0](null);
        assert.equal(first[0].ok, true);
        assert.equal(nav.isLoading(), false);

        const throwing: V2SceneLoader = {
            loadScene() {
                throw new Error('boom');
            },
        };
        const nav2 = new V2SceneNavigator(runtime, throwing);
        const results: V2NavigationResult[] = [];
        nav2.returnToLegacy((r) => results.push(r));
        assert.equal(results[0].ok, false);
        assert.equal(results[0].reason, 'load-failed');
        assert.equal(nav2.isLoading(), false);
    });

    it('buildProductionRuntimeConfig 只接受 6 关 id', () => {
        assert.deepEqual(buildProductionRuntimeConfig('level-06', 7), { mode: 'production', levelId: 'level-06', seed: 7 });
        assert.equal(buildProductionRuntimeConfig('level-07', 7), null);
        assert.equal(buildProductionRuntimeConfig('playtest', 7), null);
    });

    it('startLevel 回调结果与返回值一致', () => {
        const runtime = V2AppRuntime.createForTests({ storage: createMemoryStorage() });
        const nav = new V2SceneNavigator(runtime, makeLoader().loader);
        let callbackResult: V2StartLevelResult | null = null;
        const returned = nav.startLevel('level-01', (r) => {
            callbackResult = r;
        });
        assert.deepEqual(callbackResult, returned);
    });

    it('G2 startBattle：已解锁关卡记录配置并进入 V2Battle；锁定/非法关卡拒绝', () => {
        const runtime = V2AppRuntime.createForTests({ storage: createMemoryStorage() });
        const { loader, calls } = makeLoader();
        const nav = new V2SceneNavigator(runtime, loader, 20260102);
        const results: V2NavigationResult[] = [];
        const res = nav.startBattle('level-01', (r) => results.push(r));
        assert.equal(res.ok, true);
        assert.deepEqual(calls, [V2_SCENES.battle]);
        assert.equal(results[0].ok, true);
        assert.equal(results[0].scene, 'V2Battle');
        assert.deepEqual(runtime.getRuntimeConfig(), { mode: 'production', levelId: 'level-01', seed: 20260102 });

        const locked = nav.startBattle('level-02');
        assert.equal(locked.ok, false);
        assert.equal(locked.reason, 'locked');
        assert.equal(calls.length, 1);

        const invalid = nav.startBattle('level-99');
        assert.equal(invalid.ok, false);
        assert.equal(invalid.reason, 'invalid-level');
        assert.equal(calls.length, 1);
    });
});

function rtSeed(_runtime: V2AppRuntime): number {
    return 20261230;
}
