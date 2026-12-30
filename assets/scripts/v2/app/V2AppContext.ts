/**
 * v2 正式运行时上下文（G0 产品契约）。
 *
 * 把 v2 需要的外部能力（存档、音频、广告）抽象为适配器接口，
 * 正式实现由 G1 接入 v1 的 SaveManager / AudioManager / WeChatAdapter。
 * G0 只定义接口与内存桩（stub），不接入正式入口、不修改旧系统。
 */

export interface V2AudioAdapter {
    playSfx(name: string, volumeScale?: number): boolean;
    setMuted(muted: boolean): boolean;
    setVolume(volume: number): number;
}

export interface V2AdResult {
    ok: boolean;
    /** 失败原因，例如 'cancelled' | 'load_failed' | 'show_failed' | 'not_available' */
    reason?: string;
}

export interface V2AdAdapter {
    /** 展示激励视频；placement 复用 WeChatAdapter 的放置位 */
    showRewardedVideo(placement: 'revive' | 'gold_double' | 'skill_refresh'): Promise<V2AdResult>;
}

export interface V2AppContext {
    save: import('../adapters/V2SaveAdapter').V2SaveAdapter;
    audio: V2AudioAdapter;
    ads: V2AdAdapter;
}

/** 空音频桩：不播放任何声音，供测试与无音频环境使用 */
export function createNoopAudioAdapter(): V2AudioAdapter {
    return {
        playSfx: () => false,
        setMuted: () => true,
        setVolume: () => 1,
    };
}

/** 模拟广告桩：开发环境直接返回成功 */
export function createStubAdAdapter(alwaysOk = true): V2AdAdapter {
    return {
        showRewardedVideo: async () => (alwaysOk ? { ok: true } : { ok: false, reason: 'not_available' }),
    };
}
