/**
 * AudioManager（组件层，依赖 'cc'）单元测试 —— 借助 tests/mocks/ccMock + tests/helpers/ccHook
 *
 * 覆盖（Step 5 评审 M1 / M4 / m3 / m4）：
 *  - 懒加载：首次 playSfx 触发一次加载但不播放；加载完成后下一次播放成功；加载中不重复请求；
 *  - 失败记忆：加载失败（null）后不再重试（只尝试一次）；
 *  - 预热 preloadAll：对全部 13 个音效各尝试一次，不重复；
 *  - 节流间隔：按音效最小间隔（shoot 70ms / hit 45ms / win 200ms）拦截同音效重复播放，不同音效互不影响；
 *  - 静音/音量 0：不加载也不播放；setMuted(true) 后 playSfx 返回 false；
 *  - 音量语义（M1）：AudioSource.volume 固定为 1；playOneShot 的 volumeScale = 全局 volume × 调用方倍率
 *    （已 clamp）；mock 记录 effectiveVolume = source.volume × volumeScale；
 *  - 无 source（init(null) 或未 init）/ 无 clip / 未知音效：安全 no-op 返回 false 不抛；
 *  - dispose 后：playSfx 返回 false；迟到的加载回调不写入 clips/failed（m3）；preloadAll 不再触发加载；
 *  - 无 muted 属性：AudioSource 不存在 muted 字段（M1），静音完全由 AudioState 控制。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { installCcMock } from './helpers/ccHook';

// 必须在加载任何依赖 'cc' 的模块之前安装 hook
installCcMock();

const cc = require('cc') as any;
const { AudioManager } = require('../assets/scripts/core/AudioManager') as typeof import('../assets/scripts/core/AudioManager');
const { SFX_NAMES } = require('../assets/scripts/core/AudioState') as typeof import('../assets/scripts/core/AudioState');

/** 可控制的加载器：手动触发回调，记录每次请求 */
interface ControlledLoader {
    calls: Array<{ name: string; path: string; done: (clip: any) => void }>;
    loader: (name: string, path: string, onDone: (clip: any) => void) => void;
    complete(index: number, clip: any): void;
    reset(): void;
}

function makeLoader(): ControlledLoader {
    const calls: ControlledLoader['calls'] = [];
    return {
        calls,
        loader(name: string, path: string, onDone: (clip: any) => void): void {
            calls.push({ name, path, done: onDone });
        },
        complete(index: number, clip: any): void {
            calls[index].done(clip);
        },
        reset(): void {
            calls.length = 0;
        },
    };
}

/** 构造 AudioManager + 挂 AudioSource 的节点 + 假时钟 */
function setup(settings?: { muted?: boolean; volume?: number }): {
    mgr: any;
    node: any;
    source: any;
    loader: ControlledLoader;
    clock: { now: number; set(t: number): void };
} {
    const loader = makeLoader();
    const node = new cc.Node('Canvas');
    const mgr = new AudioManager(settings ?? {});
    mgr.setLoader(loader.loader);
    const clock = {
        now: 1000,
        set(t: number): void {
            clock.now = t;
        },
    };
    mgr.setClock(() => clock.now);
    mgr.init(node, settings);
    const source = node.getComponent(cc.AudioSource);
    return { mgr, node, source, loader, clock };
}

describe('AudioManager 懒加载、失败记忆与预热', () => {
    it('首次 playSfx 只触发加载（返回 false 不播放）；加载完成后下一次播放成功；加载中不重复请求', () => {
        const { mgr, source, loader } = setup();
        const clip = new cc.AudioClip('shoot', 0.2);

        // 第一次：触发加载，不播放
        assert.equal(mgr.playSfx('shoot'), false, '首次调用只触发加载不播放');
        assert.equal(loader.calls.length, 1);
        assert.equal(loader.calls[0].name, 'shoot');
        assert.equal(loader.calls[0].path, 'audio/shoot');
        assert.equal(mgr.getLoadingCount(), 1);
        assert.equal(source.oneShotCalls.length, 0);

        // 加载中再次调用：不重复请求，也不播放
        assert.equal(mgr.playSfx('shoot'), false);
        assert.equal(mgr.playSfx('shoot'), false);
        assert.equal(loader.calls.length, 1, '加载中不应重复请求');
        assert.equal(mgr.getLoadingCount(), 1);

        // 加载完成
        loader.complete(0, clip);
        assert.equal(mgr.hasClip('shoot'), true);
        assert.equal(mgr.getLoadingCount(), 0);
        assert.equal(mgr.getLoadedClipCount(), 1);

        // 下一次播放成功，走 playOneShot
        assert.equal(mgr.playSfx('shoot'), true);
        assert.equal(source.oneShotCalls.length, 1);
        assert.equal(source.oneShotCalls[0].clip, clip);
        assert.equal(source.oneShotCalls[0].volumeScale, 1);
        assert.equal(mgr.getPlayedCount(), 1);

        // 已加载后再次调用不会重新加载
        assert.equal(loader.calls.length, 1, '已加载后不应再次请求');
    });

    it('加载失败（null）被记忆：之后不再重试（只尝试一次），playSfx 始终 no-op 返回 false', () => {
        const { mgr, loader, source } = setup();
        assert.equal(mgr.playSfx('hit'), false);
        assert.equal(loader.calls.length, 1);
        loader.complete(0, null);
        assert.equal(mgr.hasClip('hit'), false);
        assert.equal(mgr.getFailedCount(), 1);
        assert.equal(mgr.getLoadingCount(), 0);

        // 多次调用都不再触发加载
        for (let i = 0; i < 5; i++) {
            assert.equal(mgr.playSfx('hit'), false);
        }
        assert.equal(loader.calls.length, 1, '失败的音效只尝试加载一次');
        assert.equal(source.oneShotCalls.length, 0);
        assert.equal(mgr.getPlayedCount(), 0);
    });

    it('加载器同步抛错：记为失败不抛异常', () => {
        const node = new cc.Node('Canvas');
        const mgr = new AudioManager();
        mgr.setLoader(() => {
            throw new Error('loader boom');
        });
        const originalWarn = console.warn;
        console.warn = (): void => undefined;
        try {
            mgr.init(node);
            assert.doesNotThrow(() => mgr.playSfx('shoot'));
            assert.equal(mgr.getFailedCount(), 1);
            assert.equal(mgr.getLoadingCount(), 0);
        } finally {
            console.warn = originalWarn;
        }
    });

    it('preloadAll：对全部 13 个音效各触发一次加载；重复调用不重复请求；未 init 时 no-op', () => {
        const { mgr, loader } = setup();
        mgr.preloadAll();
        assert.equal(mgr.isPreloaded(), true);
        assert.equal(loader.calls.length, SFX_NAMES.length, '13 个音效各加载一次');
        assert.equal(loader.calls.length, 13);
        const names = loader.calls.map((c: any) => c.name).sort();
        assert.deepEqual(names, [...SFX_NAMES].sort());
        for (const c of loader.calls) {
            assert.equal(c.path, `audio/${c.name}`);
        }

        mgr.preloadAll();
        assert.equal(loader.calls.length, 13, '重复 preloadAll 不重复请求');
        assert.equal(mgr.getLoadingCount(), 13);

        // 全部完成（成功一个、其余失败）：之后懒加载不再请求
        loader.complete(0, new cc.AudioClip(loader.calls[0].name, 0.2));
        for (let i = 1; i < 13; i++) {
            loader.complete(i, null);
        }
        assert.equal(mgr.getLoadedClipCount(), 1);
        assert.equal(mgr.getFailedCount(), 12);
        assert.equal(mgr.getLoadingCount(), 0);
        assert.equal(mgr.playSfx('win' as any), false);
        assert.equal(loader.calls.length, 13);

        // 未 init 的实例 preloadAll no-op
        const raw = new AudioManager();
        let called = 0;
        raw.setLoader(() => {
            called++;
        });
        raw.preloadAll();
        assert.equal(called, 0, '未 init 时 preloadAll 不加载');
        assert.equal(raw.isPreloaded(), false);
    });

    it('setLoader 重置失败记忆，允许重新尝试此前失败的音效', () => {
        const { mgr, loader } = setup();
        mgr.playSfx('crit');
        loader.complete(0, null);
        assert.equal(mgr.getFailedCount(), 1);
        const loader2 = makeLoader();
        mgr.setLoader(loader2.loader);
        assert.equal(mgr.getFailedCount(), 0, '换 loader 后清除失败记忆');
        mgr.playSfx('crit');
        assert.equal(loader2.calls.length, 1);
    });
});

describe('AudioManager 节流间隔', () => {
    it('shoot 最小间隔 70ms：间隔内重复调用被拦截，到达间隔后恢复', () => {
        const { mgr, source, clock } = setup();
        mgr.registerClip('shoot', new cc.AudioClip('shoot', 0.2));
        assert.equal(mgr.playSfx('shoot'), true);
        clock.now += 69;
        assert.equal(mgr.playSfx('shoot'), false, '69ms < 70ms 应被节流');
        clock.now += 1; // 共 70ms
        assert.equal(mgr.playSfx('shoot'), true, '70ms 到达间隔后允许播放');
        assert.equal(source.oneShotCalls.length, 2);
    });

    it('hit 45ms / win 200ms / crit 60ms / explode 70ms 的节流阈值与边界', () => {
        const { mgr } = setup();
        mgr.registerClip('hit', new cc.AudioClip('hit', 0.2));
        mgr.registerClip('win', new cc.AudioClip('win', 0.2));
        mgr.registerClip('crit', new cc.AudioClip('crit', 0.2));
        mgr.registerClip('chain', new cc.AudioClip('chain', 0.2));

        assert.equal(mgr.playSfx('hit'), true);
        mgr.setClock(() => 1000 + 44);
        assert.equal(mgr.playSfx('hit'), false, 'hit 44ms < 45ms 节流');
        mgr.setClock(() => 1000 + 45);
        assert.equal(mgr.playSfx('hit'), true, 'hit 45ms 边界允许');

        mgr.setClock(() => 2000);
        assert.equal(mgr.playSfx('win'), true);
        mgr.setClock(() => 2000 + 199);
        assert.equal(mgr.playSfx('win'), false, 'win 199ms < 200ms 节流');
        mgr.setClock(() => 2000 + 200);
        assert.equal(mgr.playSfx('win'), true, 'win 200ms 边界允许');

        mgr.setClock(() => 2500);
        assert.equal(mgr.playSfx('crit'), true);
        mgr.setClock(() => 2500 + 59);
        assert.equal(mgr.playSfx('crit'), false, 'crit 59ms < 60ms 节流');
        mgr.setClock(() => 2500 + 60);
        assert.equal(mgr.playSfx('crit'), true, 'crit 60ms 边界允许');

        mgr.setClock(() => 3000);
        assert.equal(mgr.playSfx('chain' as any), true);
        mgr.setClock(() => 3000 + 69);
        assert.equal(mgr.playSfx('chain' as any), false, 'chain 69ms < 70ms 节流');
        mgr.setClock(() => 3000 + 70);
        assert.equal(mgr.playSfx('chain' as any), true, 'chain 70ms 边界允许');
    });

    it('不同音效互不影响；resetThrottle 清空计时；被节流的调用不计数', () => {
        const { mgr, source } = setup();
        mgr.registerClip('shoot', new cc.AudioClip('shoot', 0.2));
        mgr.registerClip('hit', new cc.AudioClip('hit', 0.2));
        // 同一时钟（setup 默认 now=1000）
        assert.equal(mgr.playSfx('shoot'), true);
        assert.equal(mgr.playSfx('hit'), true, '不同音效独立节流');
        assert.equal(mgr.playSfx('shoot'), false);
        assert.equal(mgr.getPlayedCount(), 2, '被节流的不计入播放次数');
        assert.equal(source.oneShotCalls.length, 2);

        mgr.resetThrottle();
        assert.equal(mgr.playSfx('shoot'), true, '重置节流后可立即播放');
        assert.equal(mgr.getPlayedCount(), 3);
    });

    it('时钟回退（now < last）不导致永久节流', () => {
        const { mgr } = setup();
        mgr.registerClip('hit', new cc.AudioClip('hit', 0.2));
        mgr.setClock(() => 5000);
        assert.equal(mgr.playSfx('hit'), true);
        mgr.setClock(() => 1000); // 回退
        assert.equal(mgr.playSfx('hit'), true, '时钟回退时按可播放处理');
    });
});

describe('AudioManager 静音/音量与 AudioSource 语义（M1）', () => {
    it('AudioSource 没有 muted 属性（真实引擎无此成员）；attachNode 把 volume 固定为 1', () => {
        const { source } = setup();
        assert.equal('muted' in source, false, 'mock 的 AudioSource 不应有 muted 属性');
        assert.equal('mute' in source, false);
        assert.equal(source.volume, 1, 'attachNode 设置 source.volume = 1');
        assert.equal(source.loop, false, 'AudioSource 默认不循环（短音效）');
    });

    it('source.volume 的 setter clamp 到 [0,1]；playOneShot 最终音量 = volume × volumeScale', () => {
        const node = new cc.Node('Canvas');
        const source = node.addComponent(cc.AudioSource);
        source.volume = 2;
        assert.equal(source.volume, 1);
        source.volume = -1;
        assert.equal(source.volume, 0);
        source.volume = 0.5;
        const clip = new cc.AudioClip('x', 0.1);
        source.playOneShot(clip, 0.5);
        source.playOneShot(clip); // 缺省 scale=1
        source.playOneShot(clip, 4); // 超出 clamp 到 1
        assert.equal(source.oneShotCalls.length, 3);
        assert.equal(source.oneShotCalls[0].volumeScale, 0.5);
        assert.equal(source.oneShotCalls[0].effectiveVolume, 0.25);
        assert.equal(source.oneShotCalls[1].volumeScale, 1);
        assert.equal(source.oneShotCalls[1].effectiveVolume, 0.5);
        assert.equal(source.oneShotCalls[2].effectiveVolume, 1, 'effectiveVolume clamp 到 1');
    });

    it('静音或音量 0：playSfx 返回 false，不触发加载也不播放', () => {
        const { mgr, loader, source } = setup({ muted: true });
        mgr.registerClip('hit', new cc.AudioClip('hit', 0.2));
        assert.equal(mgr.playSfx('hit'), false, '静音时不播放');
        assert.equal(source.oneShotCalls.length, 0);
        assert.equal(loader.calls.length, 0, '静音且未加载时也不触发加载');

        mgr.setMuted(false);
        mgr.setVolume(0);
        assert.equal(mgr.playSfx('hit'), false, '音量 0 时不播放');
        assert.equal(source.oneShotCalls.length, 0);

        mgr.setVolume(1);
        assert.equal(mgr.playSfx('hit'), true, '取消静音且音量>0 后恢复播放');
        assert.equal(source.oneShotCalls.length, 1);
    });

    it('音量倍率传入：全局 volume × volumeScale clamp 到 [0,1] 作为 playOneShot 的 volumeScale', () => {
        const { mgr, source } = setup({ volume: 0.8 });
        mgr.registerClip('shoot', new cc.AudioClip('shoot', 0.2));
        mgr.playSfx('shoot', 0.5);
        assert.equal(source.oneShotCalls.length, 1);
        // source.volume 固定 1 → effectiveVolume = 1 × (0.8 × 0.5) = 0.4
        assert.ok(Math.abs(source.oneShotCalls[0].volumeScale - 0.4) < 1e-9);
        assert.ok(Math.abs(source.oneShotCalls[0].effectiveVolume - 0.4) < 1e-9);

        mgr.setVolume(0.9);
        mgr.resetThrottle();
        mgr.playSfx('shoot', 3); // 0.9 × 3 = 2.7 → clamp 1
        assert.equal(source.oneShotCalls[1].volumeScale, 1);
        assert.equal(source.oneShotCalls[1].effectiveVolume, 1);
        assert.equal(source.volume, 1, 'source.volume 始终保持 1');
    });

    it('setMuted/isMuted/setVolume/getVolume/getSettings/loadSettings 与 AudioState 同步', () => {
        const { mgr } = setup({ muted: true, volume: 0.6 });
        assert.equal(mgr.isMuted(), true);
        assert.equal(mgr.getVolume(), 0.6);
        assert.deepEqual(mgr.getSettings(), { muted: true, volume: 0.6 });

        assert.equal(mgr.setMuted(false), false);
        assert.equal(mgr.setVolume(1.5), 1);
        assert.deepEqual(mgr.getSettings(), { muted: false, volume: 1 });

        assert.deepEqual(mgr.loadSettings({ muted: true, volume: -1 }), { muted: true, volume: 0 });
        assert.deepEqual(mgr.getSettings(), { muted: true, volume: 0 });
    });
});

describe('AudioManager 安全 no-op 与 dispose', () => {
    it('未 init / init(null) / 无 AudioSource：播放安全返回 false 不抛', () => {
        const clip = new cc.AudioClip('shoot', 0.2);

        // 未 init
        const raw = new AudioManager();
        raw.registerClip('shoot', clip);
        assert.equal(raw.playSfx('shoot'), false);
        assert.equal(raw.getPlayedCount(), 0);

        // init(null)
        const none = new AudioManager();
        none.registerClip('shoot', clip);
        none.init(null);
        assert.equal(none.isEnabled(), true);
        assert.equal(none.playSfx('shoot'), false);
        // preloadAll 在 init(null) 时可用（只加载不播放）
        assert.doesNotThrow(() => none.preloadAll());

        // 仅 init(空节点)，source 存在但未注册 clip → 加载器异步失败前返回 false
        const bare = new AudioManager();
        bare.init(new cc.Node('Canvas'));
        assert.equal(bare.playSfx('shoot'), false);
    });

    it('未知音效名 / 非字符串：playSfx 返回 false 不抛', () => {
        const { mgr, loader } = setup();
        for (const bad of ['unknown', '', 'toString', '__proto__', null, undefined, 123]) {
            assert.doesNotThrow(() => mgr.playSfx(bad as any));
            assert.equal(mgr.playSfx(bad as any), false);
        }
        assert.equal(loader.calls.length, 0);
        // registerClip 对未知名字忽略
        assert.doesNotThrow(() => mgr.registerClip('unknown' as any, new cc.AudioClip('x', 1)));
        assert.equal(mgr.getLoadedClipCount(), 0);
    });

    it('AudioSource.playOneShot 抛错：吞掉并返回 false，不抛', () => {
        const { mgr, source } = setup();
        mgr.registerClip('hit', new cc.AudioClip('hit', 0.2));
        source.playOneShot = () => {
            throw new Error('audio device busy');
        };
        const originalWarn = console.warn;
        console.warn = (): void => undefined;
        try {
            assert.doesNotThrow(() => mgr.playSfx('hit'));
            assert.equal(mgr.playSfx('hit'), false);
            assert.equal(mgr.getPlayedCount(), 0);
        } finally {
            console.warn = originalWarn;
        }
    });

    it('playOneShot 不可用时回退到 clip + volume + play()', () => {
        const { mgr, source } = setup();
        mgr.registerClip('hit', new cc.AudioClip('hit', 0.2));
        (source as any).playOneShot = undefined;
        assert.equal(mgr.playSfx('hit'), true);
        assert.equal(source.clip.name, 'hit');
        assert.ok(Math.abs(source.volume - 1) < 1e-9);
        assert.equal(source.playCalls, 1);
    });

    it('m3 dispose 后：playSfx 返回 false，迟到的加载回调不写入 clips/failed，preloadAll 不再加载', () => {
        const { mgr, loader } = setup();
        // 发起两个加载（一个后续成功、一个后续失败），在回调到达前 dispose
        assert.equal(mgr.playSfx('shoot'), false);
        assert.equal(mgr.playSfx('hit'), false);
        assert.equal(loader.calls.length, 2);
        assert.equal(mgr.getLoadingCount(), 2);

        mgr.dispose();
        assert.equal(mgr.isEnabled(), false);
        assert.equal(mgr.isPreloaded(), false);
        assert.equal(mgr.getLoadingCount(), 0);
        assert.equal(mgr.getLoadedClipCount(), 0);
        assert.equal(mgr.getFailedCount(), 0);

        // 迟到回调：不得写入 clips / failed（否则已销毁的 AudioManager 会持有资源或误判）
        assert.doesNotThrow(() => loader.complete(0, new cc.AudioClip('shoot', 0.2)));
        assert.doesNotThrow(() => loader.complete(1, null));
        assert.equal(mgr.hasClip('shoot'), false, 'dispose 后迟到成功回调不写入 clips');
        assert.equal(mgr.getLoadedClipCount(), 0);
        assert.equal(mgr.getFailedCount(), 0, 'dispose 后迟到失败回调不写入 failed');
        assert.equal(mgr.getLoadingCount(), 0);

        // dispose 后播放/预热均安全 no-op
        assert.equal(mgr.playSfx('shoot'), false);
        mgr.preloadAll();
        assert.equal(loader.calls.length, 2, 'dispose 后 preloadAll 不触发加载');
        assert.equal(mgr.isPreloaded(), false);

        // 重新 init 后可恢复使用（disposed 复位）
        const node2 = new cc.Node('Canvas2');
        const loader2 = makeLoader();
        mgr.setLoader(loader2.loader);
        mgr.init(node2);
        assert.equal(mgr.isEnabled(), true);
        mgr.registerClip('hit', new cc.AudioClip('hit', 0.2));
        assert.equal(mgr.playSfx('hit'), true, '重新 init 后恢复播放');
    });

    it('dispose 后播放不受 AudioSource 影响（source 置空）', () => {
        const { mgr, source } = setup();
        mgr.registerClip('shoot', new cc.AudioClip('shoot', 0.2));
        mgr.dispose();
        assert.equal(mgr.playSfx('shoot'), false);
        assert.equal(source.oneShotCalls.length, 0);
    });
});
