/**
 * AudioState（纯逻辑，不依赖 'cc'）单元测试
 *
 * 覆盖：
 *  - 音效名列表 SFX_NAMES 完整性、isSfxName、resolveSfx 路径映射（已知 → audio/<name>，未知/原型键 → null）；
 *  - AudioState 默认值（未静音、音量 1）；
 *  - setMuted / isMuted / setVolume / getVolume，音量 clamp 到 [0, 1] 与非法值回退；
 *  - shouldPlay / getEffectiveVolume（静音或音量 0 返回 0）；
 *  - load(input) 从存档 settings（可能含非法字段）重新载入与 getSettings 导出；
 *  - 无 clip no-op 不抛：AudioState 本身不持有资源，未知音效名 resolveSfx 返回 null（AudioManager 据此 no-op）。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    AudioState,
    DEFAULT_MUTED,
    DEFAULT_VOLUME,
    SFX_NAMES,
    SFX_RESOURCE_ROOT,
    clampVolume,
    isSfxName,
    resolveSfx,
} from '../assets/scripts/core/AudioState';

describe('AudioState 音效名映射', () => {
    it('SFX_NAMES 包含约定的 13 个音效且无重复', () => {
        const expected = [
            'shoot',
            'hit',
            'crit',
            'reflect',
            'explode',
            'chain',
            'enemy_die',
            'enemy_reach',
            'click',
            'win',
            'lose',
            'skill_pick',
            'upgrade',
        ];
        assert.deepEqual([...SFX_NAMES], expected);
        assert.equal(new Set(SFX_NAMES).size, SFX_NAMES.length);
        assert.ok(Object.isFrozen(SFX_NAMES));
        assert.equal(SFX_RESOURCE_ROOT, 'audio');
    });

    it('resolveSfx 把已知音效映射为 audio/<name>', () => {
        for (const name of SFX_NAMES) {
            assert.equal(resolveSfx(name), `audio/${name}`);
            assert.equal(isSfxName(name), true);
        }
        assert.equal(resolveSfx('shoot'), 'audio/shoot');
        assert.equal(resolveSfx('enemy_die'), 'audio/enemy_die');
    });

    it('未知音效名 / 非字符串 / 原型键返回 null 且 isSfxName 为 false', () => {
        const bad: unknown[] = ['', 'unknown', 'SHOOT', 'audio/shoot', 'toString', 'constructor', '__proto__', 'hasOwnProperty', null, undefined, 123, {}, []];
        for (const v of bad) {
            assert.equal(isSfxName(v), false, `isSfxName(${String(v)}) 应为 false`);
            assert.equal(resolveSfx(v as string), null, `resolveSfx(${String(v)}) 应为 null`);
        }
    });
});

describe('AudioState 静音/音量状态', () => {
    it('默认：未静音、音量 1、允许播放', () => {
        const s = new AudioState();
        assert.equal(s.isMuted(), DEFAULT_MUTED);
        assert.equal(s.getVolume(), DEFAULT_VOLUME);
        assert.equal(s.shouldPlay(), true);
        assert.deepEqual(s.getSettings(), { muted: false, volume: 1 });
    });

    it('setMuted / isMuted：非 true 值按未静音处理', () => {
        const s = new AudioState();
        assert.equal(s.setMuted(true), true);
        assert.equal(s.isMuted(), true);
        assert.equal(s.shouldPlay(), false);
        assert.equal(s.setMuted(false), false);
        assert.equal(s.isMuted(), false);
        assert.equal(s.shouldPlay(), true);
        // 非 boolean 值按 false
        assert.equal(s.setMuted(1 as unknown as boolean), false);
        assert.equal(s.setMuted(true), true);
        assert.equal(s.setMuted('yes' as unknown as boolean), false);
        assert.equal(s.isMuted(), false);
    });

    it('setVolume 自动 clamp 到 [0,1] 并保留 3 位小数；非法值回退默认 1', () => {
        const s = new AudioState();
        assert.equal(s.setVolume(0.5), 0.5);
        assert.equal(s.getVolume(), 0.5);
        assert.equal(s.setVolume(1.5), 1);
        assert.equal(s.setVolume(-0.4), 0);
        assert.equal(s.getVolume(), 0);
        assert.equal(s.shouldPlay(), false, '音量为 0 时不播放');
        assert.equal(s.setVolume(0.12345), 0.123);
        assert.equal(s.setVolume(0.9999), 1);
        // 非法值回退默认 1
        assert.equal(s.setVolume(NaN), 1);
        assert.equal(s.setVolume(Infinity), 1);
        assert.equal(s.setVolume('0.3' as unknown as number), 1);
        assert.equal(s.setVolume(undefined as unknown as number), 1);
        assert.equal(s.getVolume(), 1);
    });

    it('shouldPlay 仅在未静音且音量 > 0 时为 true；getEffectiveVolume 考虑静音与倍率并 clamp', () => {
        const s = new AudioState();
        s.setVolume(0.8);
        assert.equal(s.shouldPlay(), true);
        assert.equal(s.getEffectiveVolume(), 0.8);
        assert.equal(s.getEffectiveVolume(0.5), 0.4);
        assert.equal(s.getEffectiveVolume(2), 1, '超过 1 被 clamp');
        assert.equal(s.getEffectiveVolume(0), 0);
        assert.equal(s.getEffectiveVolume(NaN), 0.8, '非法倍率按 1');

        s.setMuted(true);
        assert.equal(s.shouldPlay(), false);
        assert.equal(s.getEffectiveVolume(), 0, '静音时有效音量为 0');
        assert.equal(s.getEffectiveVolume(0.5), 0);

        s.setMuted(false);
        s.setVolume(0);
        assert.equal(s.shouldPlay(), false);
        assert.equal(s.getEffectiveVolume(), 0, '音量 0 时有效音量为 0');
    });

    it('构造函数/load 接受存档 settings（含缺失或非法字段）并安全回退默认值', () => {
        const a = new AudioState({ muted: true, volume: 0.35 });
        assert.deepEqual(a.getSettings(), { muted: true, volume: 0.35 });

        const b = new AudioState({});
        assert.deepEqual(b.getSettings(), { muted: false, volume: 1 });

        const c = new AudioState(null);
        assert.deepEqual(c.getSettings(), { muted: false, volume: 1 });

        // 非法字段：muted 非 boolean 回退 false，volume 非 number/越界回退默认或 clamp
        const d = new AudioState({ muted: 'yes', volume: 'loud' } as unknown as { muted: boolean; volume: number });
        assert.deepEqual(d.getSettings(), { muted: false, volume: 1 });

        const e = new AudioState({ muted: 1 as unknown as boolean, volume: -3 });
        assert.deepEqual(e.getSettings(), { muted: false, volume: 0 });

        const f = new AudioState({ muted: false, volume: 9 });
        assert.deepEqual(f.getSettings(), { muted: false, volume: 1 });

        // load 可重新载入
        assert.deepEqual(a.load({ muted: false, volume: 0.6 }), { muted: false, volume: 0.6 });
        assert.deepEqual(a.getSettings(), { muted: false, volume: 0.6 });
        assert.deepEqual(a.load(undefined), { muted: false, volume: 1 });
    });

    it('clampVolume 独立行为：非 number 回退 fallback，number clamp 到 [0,1]', () => {
        assert.equal(clampVolume(0.5), 0.5);
        assert.equal(clampVolume(-1), 0);
        assert.equal(clampVolume(2), 1);
        assert.equal(clampVolume(NaN), 1);
        assert.equal(clampVolume(undefined), 1);
        assert.equal(clampVolume('0.5'), 1);
        assert.equal(clampVolume(true), 1);
        assert.equal(clampVolume(NaN, 0.4), 0.4);
        assert.equal(clampVolume(undefined, 0.4), 0.4);
        assert.equal(clampVolume(5, 0.4), 1, '数值仍按 clamp');
        assert.equal(clampVolume(NaN, NaN), 1, 'fallback 也非法时回退 1');
    });
});
