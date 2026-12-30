/**
 * V2AudioBridge —— G3 音效接入层（仅做最小适配，不重写 AudioState/AudioManager）。
 *
 * 职责：
 *  - 持有唯一 AudioManager 实例（挂在 V2Battle 根节点上）；
 *  - 把 v2 战斗/UI 事件名映射到 AudioManager 已定义的 SfxName（不新增 SfxName）；
 *  - 提供 V2AudioAdapter 形状（playSfx/setMuted/setVolume）并读写 v2 存档 settings；
 *  - 无音频资源时 AudioManager 安全降级 no-op；同一事件节流由 AudioManager 负责。
 *
 * 依赖 'cc'（使用 Node/AudioSource 间接通过 AudioManager）。
 */

import type { Node } from 'cc';
import { AudioManager } from '../../core/AudioManager';
import type { SfxName } from '../../core/AudioState';
import type { V2AudioAdapter } from '../app/V2AppContext';

/** v2 事件 → AudioManager 音效名（只使用 AudioState 现有 SfxName） */
export const V2_AUDIO_EVENT_MAP: Readonly<Record<string, SfxName>> = Object.freeze({
    ui_button: 'click',
    recruit: 'skill_pick',
    deploy: 'click',
    merge: 'upgrade',
    tower_fire: 'shoot',
    hit: 'hit',
    crit: 'crit',
    explode: 'explode',
    enemy_die: 'enemy_die',
    leak: 'enemy_reach',
    wave_clear: 'upgrade',
    victory: 'win',
    defeat: 'lose',
});

export function resolveV2SfxEvent(event: string): SfxName | null {
    return V2_AUDIO_EVENT_MAP[event] ?? null;
}

export class V2AudioBridge implements V2AudioAdapter {
    private readonly manager: AudioManager | null;
    private disposed = false;
    private readonly played: Array<{ event: string; sfx: SfxName | null; ok: boolean }> = [];

    constructor(node?: Node | null, options?: { muted?: boolean; volume?: number }) {
        if (node) {
            const audio = new AudioManager({ muted: options?.muted, volume: options?.volume });
            audio.init(node);
            audio.preloadAll();
            this.manager = audio;
        } else {
            this.manager = null;
        }
    }

    /** 按 v2 事件名播放；未知事件安全忽略 */
    playEvent(event: string, volumeScale = 1): boolean {
        if (this.disposed) {
            return false;
        }
        const sfx = resolveV2SfxEvent(event);
        const ok = sfx && this.manager ? this.manager.playSfx(sfx, volumeScale) : false;
        this.played.push({ event, sfx, ok });
        if (this.played.length > 200) {
            this.played.shift();
        }
        return ok;
    }

    /** V2AudioAdapter 形状：按 SfxName 播放（name 不是 SfxName 时返回 false） */
    playSfx(name: string, volumeScale = 1): boolean {
        if (this.disposed || !this.manager) {
            return false;
        }
        return this.manager.playSfx(name as SfxName, volumeScale);
    }

    setMuted(muted: boolean): boolean {
        if (this.disposed || !this.manager) {
            return false;
        }
        return this.manager.setMuted(muted);
    }

    isMuted(): boolean {
        return this.manager ? this.manager.isMuted() : true;
    }

    setVolume(volume: number): number {
        if (this.disposed || !this.manager) {
            return 1;
        }
        return this.manager.setVolume(volume);
    }

    getVolume(): number {
        return this.manager ? this.manager.getVolume() : 1;
    }

    /** 已播放事件计数（测试/诊断） */
    getPlayedCount(): number {
        return this.played.length;
    }

    /** 最近一次播放记录 */
    getLastPlayed(): { event: string; sfx: SfxName | null; ok: boolean } | null {
        return this.played.length > 0 ? this.played[this.played.length - 1] : null;
    }

    /** 读取/应用存档 settings 到 AudioManager */
    applySaveSettings(settings?: { muted?: boolean; volume?: number; sound?: boolean } | null): void {
        if (this.disposed || !this.manager) {
            return;
        }
        const muted = settings?.muted === true || settings?.sound === false;
        this.manager.setMuted(muted);
        if (typeof settings?.volume === 'number' && Number.isFinite(settings.volume)) {
            this.manager.setVolume(settings.volume);
        }
    }

    destroy(): void {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        this.manager?.dispose();
    }
}

/** 测试/无节点场景使用的静默桥：所有播放返回 false，不创建 AudioManager */
export function createNoopV2AudioBridge(): V2AudioBridge {
    const bridge = new V2AudioBridge(null);
    return bridge;
}
