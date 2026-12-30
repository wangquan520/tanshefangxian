/**
 * AudioState —— 音效配置与状态（纯 TS，不依赖 'cc'，可在 Node 中单测）
 *
 * 职责划分：
 *  - AudioState：音效名列表、资源路径映射、静音/音量状态与 clamp、是否允许播放；
 *  - AudioManager（core/AudioManager.ts）：依赖 'cc'，负责 AudioSource / resources.load 与真正播放；
 *  - SaveManager：通过 settings.muted / settings.volume 持久化（均为可选字段，旧存档缺省时回退默认值）。
 *
 * 资源约定：音效文件放在 `assets/resources/audio/<name>`（例如 audio/hit），由
 * AudioManager 通过 `resources.load('audio/<name>', AudioClip)` 懒加载；文件不存在时静默 no-op。
 * 当前仓库尚未生产音频素材（见 README「已知未完成项」），无素材时整个游戏流程仍可完整运行。
 */

/** 当前版本定义的全部音效名（与 GameManager 中的触发点一一对应） */
export type SfxName =
    | 'shoot'
    | 'hit'
    | 'crit'
    | 'reflect'
    | 'explode'
    | 'chain'
    | 'enemy_die'
    | 'enemy_reach'
    | 'click'
    | 'win'
    | 'lose'
    | 'skill_pick'
    | 'upgrade';

/** 全部音效名（固定顺序；测试与预加载共用） */
export const SFX_NAMES: readonly SfxName[] = Object.freeze([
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
]);

/** 音效资源根目录（位于 assets/resources/ 下） */
export const SFX_RESOURCE_ROOT = 'audio';

/** 默认音量（0~1） */
export const DEFAULT_VOLUME = 1;

/** 默认静音状态 */
export const DEFAULT_MUTED = false;

/** 判断字符串是否为已知音效名 */
export function isSfxName(name: unknown): name is SfxName {
    return typeof name === 'string' && (SFX_NAMES as readonly string[]).includes(name);
}

/**
 * 音效名 → resources 资源路径（不含扩展名，如 'audio/hit'）。
 * 未知音效名返回 null（调用方应视为 no-op）。
 */
export function resolveSfx(name: string): string | null {
    if (!isSfxName(name)) {
        return null;
    }
    return `${SFX_RESOURCE_ROOT}/${name}`;
}

/**
 * 把音量规整到 [0, 1]：非 number / 非有限值回退 fallback（默认 DEFAULT_VOLUME）。
 * 保留 3 位小数，避免浮点噪声持久化。
 */
export function clampVolume(value: unknown, fallback: number = DEFAULT_VOLUME): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        const fb = typeof fallback === 'number' && Number.isFinite(fallback) ? fallback : DEFAULT_VOLUME;
        return Math.max(0, Math.min(1, fb));
    }
    const clamped = Math.max(0, Math.min(1, value));
    return Math.round(clamped * 1000) / 1000;
}

/** 音频设置（可持久化到存档 settings.muted / settings.volume） */
export interface AudioSettings {
    muted: boolean;
    volume: number;
}

/** 可作为初始化输入的最小设置结构（兼容 SaveManager.SaveSettings 的可选字段） */
export interface AudioSettingsInput {
    muted?: unknown;
    volume?: unknown;
}

/**
 * 音效状态（纯逻辑）：静音开关 + 音量（0~1）。
 * 不持有任何资源或 AudioSource；音频播放由 AudioManager 读取本状态决定是否播放与播放音量。
 */
export class AudioState {
    private muted: boolean;
    private volume: number;

    constructor(input?: AudioSettingsInput | null) {
        this.muted = input && typeof input.muted === 'boolean' ? input.muted : DEFAULT_MUTED;
        // clampVolume 对 undefined/非法值回退 DEFAULT_VOLUME（1），对数值 clamp 到 [0, 1]
        this.volume = clampVolume(input ? input.volume : DEFAULT_VOLUME);
    }

    /** 从设置输入重新载入状态（例如存档重新读取后） */
    load(input?: AudioSettingsInput | null): AudioSettings {
        this.muted = input && typeof input.muted === 'boolean' ? input.muted : DEFAULT_MUTED;
        this.volume = clampVolume(input ? input.volume : DEFAULT_VOLUME);
        return this.getSettings();
    }

    /** 设置静音状态（非 boolean 按 false 处理），返回设置后的状态 */
    setMuted(muted: boolean): boolean {
        this.muted = muted === true;
        return this.muted;
    }

    /** 当前是否静音 */
    isMuted(): boolean {
        return this.muted;
    }

    /** 设置音量（自动 clamp 到 [0, 1]；非法值回退默认 1），返回规整后的音量 */
    setVolume(volume: number): number {
        this.volume = clampVolume(volume, DEFAULT_VOLUME);
        return this.volume;
    }

    /** 当前音量（0~1） */
    getVolume(): number {
        return this.volume;
    }

    /** 当前是否允许发声：未静音且音量大于 0 */
    shouldPlay(): boolean {
        return !this.muted && this.volume > 0;
    }

    /** 计算实际播放音量 = clamp(volume × scale)，静音时返回 0 */
    getEffectiveVolume(scale: number = 1): number {
        if (!this.shouldPlay()) {
            return 0;
        }
        const s = typeof scale === 'number' && Number.isFinite(scale) ? scale : 1;
        return clampVolume(this.volume * s);
    }

    /** 导出可持久化的设置（用于写入 SaveManager settings） */
    getSettings(): AudioSettings {
        return { muted: this.muted, volume: this.volume };
    }
}
