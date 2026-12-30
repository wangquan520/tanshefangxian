/**
 * AudioManager —— 轻量音效管理（Cocos 组件层，依赖 'cc'；纯逻辑状态在 core/AudioState.ts）
 *
 * 设计目标（sign.md 阶段五「音效」）：
 *  - 仓库当前没有音频素材文件：本模块在无素材时**完全安全**地降级为 no-op（不抛异常、不阻断游戏）；
 *  - 音效通过 `resources.load('audio/<name>', AudioClip, cb)` 懒加载，每个音效只尝试加载一次
 *    （成功缓存在 clips，失败记入 failed 永不再试，避免重复刷引擎错误日志）；
 *  - 播放走挂在节点上的 AudioSource.playOneShot(clip, volumeScale)（短音效可叠加）；
 *    真实引擎中 `playOneShot` 的最终音量为 `source.volume × volumeScale`，因此 attachNode 时把
 *    `source.volume` 固定为 1（约定），全局音量 × 单次倍率统一通过 `volumeScale` 传入（已 clamp 到 0~1）；
 *    若 AudioSource 不可用或没有 clip，直接返回 false，不抛；
 *  - 静音 / 音量状态由 AudioState 管理，并由 GameManager 持久化到存档 settings.muted / settings.volume；
 *  - `preloadAll()` 用于启动后预热全部音效（GameManager.start 中调用），避免首次播放时因 clip 尚未加载而被吞；
 *  - 高频音效（shoot / hit / reflect 等）带最小播放间隔节流，避免同一帧多次触发刺耳；
 *  - 支持外部注入 clip（registerClip）与 loader（便于测试/预热或在编辑器里拖拽绑定）。
 *
 * 音效名与资源路径映射见 AudioState.SFX_NAMES / resolveSfx（如 shoot → audio/shoot）。
 * ⚠ 未在 Cocos Creator 编辑器实机验证：AudioSource 在 Canvas 子节点上的行为、微信小游戏音频格式
 *   （mp3/aac/ogg）与并发数限制需实机确认（见 README「待实机验证清单」）。
 */

import { AudioClip, AudioSource, Node, resources } from 'cc';
import {
    AudioState,
    SFX_NAMES,
    resolveSfx,
    type AudioSettings,
    type AudioSettingsInput,
    type SfxName,
} from './AudioState';

/** 各音效最小播放间隔（毫秒）；未列出的用 DEFAULT_THROTTLE_MS */
const THROTTLE_MS: Readonly<Partial<Record<SfxName, number>>> = Object.freeze({
    shoot: 70,
    hit: 45,
    crit: 60,
    reflect: 50,
    explode: 70,
    chain: 70,
    enemy_die: 45,
    enemy_reach: 80,
    click: 40,
    win: 200,
    lose: 200,
    skill_pick: 60,
    upgrade: 60,
});

/** 默认最小播放间隔（毫秒） */
const DEFAULT_THROTTLE_MS = 50;

/** 外部可注入的音频加载器：把音效加载为 AudioClip（失败回调 null） */
export type AudioLoader = (name: SfxName, path: string, onDone: (clip: AudioClip | null) => void) => void;

/** 默认加载器：Cocos resources.load('audio/<name>', AudioClip) */
function defaultLoader(_name: SfxName, path: string, onDone: (clip: AudioClip | null) => void): void {
    try {
        // 先查已加载缓存（避免重复请求；未加载过时返回 null）
        const cached = resources.get(path, AudioClip);
        if (cached) {
            onDone(cached);
            return;
        }
    } catch {
        // resources.get 不可用时继续走 load
    }
    try {
        resources.load(path, AudioClip, (err: Error | null, clip: AudioClip) => {
            onDone(err || !clip ? null : clip);
        });
    } catch {
        onDone(null);
    }
}

export class AudioManager {
    /** 纯逻辑状态（静音/音量）；外部可直接读取 */
    readonly state: AudioState;

    private source: AudioSource | null = null;
    private loader: AudioLoader = defaultLoader;
    private readonly clips = new Map<SfxName, AudioClip>();
    private readonly loading = new Set<SfxName>();
    private readonly failed = new Set<SfxName>();
    private readonly lastPlayAt = new Map<SfxName, number>();
    /** 时间源（毫秒），测试可注入；默认 Date.now */
    private nowFn: () => number = () => Date.now();
    /** 累计实际触发播放次数（调试/测试用） */
    private playedCount = 0;
    /** 是否已启用（init 后为 true；未启用时 playSfx 直接 no-op） */
    private enabled = false;
    /** 是否已 dispose（dispose 后迟到加载回调不写入 clips，也不播放） */
    private disposed = false;
    /** 是否调用过 preloadAll（调试/测试用） */
    private preloaded = false;

    constructor(input?: AudioSettingsInput | null) {
        this.state = new AudioState(input);
    }

    // ------------------------------------------------------------------
    // 初始化与配置
    // ------------------------------------------------------------------

    /**
     * 初始化：保存设置并把 AudioSource 挂到指定节点（node 为 null 时仅保留状态，播放 no-op）。
     * 可重复调用（重新绑定节点/重新读取设置）；dispose 后再次 init 会重新启用。
     */
    init(node: Node | null, input?: AudioSettingsInput | null): void {
        if (input !== undefined) {
            this.state.load(input);
        }
        this.disposed = false;
        this.attachNode(node);
        this.enabled = true;
    }

    /**
     * 绑定/解绑 AudioSource 所在节点（解绑后播放 no-op）。
     * 约定：`source.volume` 固定为 1，全局音量 × 单次倍率通过 `playOneShot(clip, volumeScale)` 传入
     * （真实引擎最终音量 = source.volume × volumeScale；没有 muted 属性，静音由 AudioState 控制不调用播放）。
     */
    attachNode(node: Node | null): void {
        if (!node) {
            this.source = null;
            return;
        }
        try {
            const existing = node.getComponent(AudioSource);
            const source: AudioSource = existing ?? node.addComponent(AudioSource);
            // 基线音量固定 1：最终音量完全由 volumeScale（= 全局 volume × 调用方倍率，已 clamp）决定
            source.volume = 1;
            this.source = source;
        } catch (err) {
            console.warn('[AudioManager] 创建 AudioSource 失败，音效将 no-op:', err);
            this.source = null;
        }
    }

    /** 注入自定义加载器（测试/预热用）；传 null 恢复默认 */
    setLoader(loader: AudioLoader | null): void {
        this.loader = loader ?? defaultLoader;
        // 换加载器后允许重新尝试此前失败的音效
        this.failed.clear();
    }

    /** 注入时间源（毫秒），便于测试节流；传 null 恢复 Date.now */
    setClock(nowFn: (() => number) | null): void {
        this.nowFn = nowFn ?? (() => Date.now());
    }

    /** 直接注册一个已加载的 AudioClip（编辑器拖拽绑定 / 测试注入用）；传 null 清除 */
    registerClip(name: SfxName, clip: AudioClip | null | undefined): void {
        if (!resolveSfx(name)) {
            return;
        }
        if (clip) {
            this.clips.set(name, clip);
            this.failed.delete(name);
        } else {
            this.clips.delete(name);
        }
    }

    /** 音频系统是否已启用（init 之后） */
    isEnabled(): boolean {
        return this.enabled;
    }

    // ------------------------------------------------------------------
    // 静音 / 音量
    // ------------------------------------------------------------------

    setMuted(muted: boolean): boolean {
        return this.state.setMuted(muted);
    }

    isMuted(): boolean {
        return this.state.isMuted();
    }

    setVolume(volume: number): number {
        return this.state.setVolume(volume);
    }

    getVolume(): number {
        return this.state.getVolume();
    }

    /** 当前音频设置（muted/volume） */
    getSettings(): AudioSettings {
        return this.state.getSettings();
    }

    /** 从设置输入重新载入（示例：存档重读后调用） */
    loadSettings(input?: AudioSettingsInput | null): AudioSettings {
        return this.state.load(input);
    }

    // ------------------------------------------------------------------
    // 加载与播放
    // ------------------------------------------------------------------

    /**
     * 预热全部音效（GameManager.start() 中调用；失败静默，不阻塞）。
     * 首次播放前先触发加载，避免第一发音效因 clip 尚未加载而被吞掉（懒加载完成前 playSfx 返回 false）。
     * 无素材时每个音效最多尝试一次，之后不再重复加载；未 init / 已 dispose 时 no-op。
     */
    preloadAll(): void {
        if (!this.enabled || this.disposed) {
            return;
        }
        this.preloaded = true;
        for (const name of SFX_NAMES) {
            this.ensureClip(name);
        }
    }

    /** 是否调用过 preloadAll（调试/测试用） */
    isPreloaded(): boolean {
        return this.preloaded;
    }

    /** 查询某音效是否已加载出 clip（调试/测试用） */
    hasClip(name: SfxName): boolean {
        return this.clips.has(name);
    }

    /** 已成功加载的音效数量 */
    getLoadedClipCount(): number {
        return this.clips.size;
    }

    /** 加载失败（已记忆、不再重试）的音效数量 */
    getFailedCount(): number {
        return this.failed.size;
    }

    /** 正在加载中的音效数量 */
    getLoadingCount(): number {
        return this.loading.size;
    }

    /**
     * 播放音效（受静音/音量/节流控制；无 clip 或未启用时安全 no-op）。
     * @param name 音效名（未知名字直接忽略）
     * @param volumeScale 额外音量倍率（0~1+，乘在全局 volume 上）
     * @returns 是否实际触发了播放（无 clip / 静音 / 节流 / 未知名字返回 false）
     */
    playSfx(name: SfxName, volumeScale: number = 1): boolean {
        if (!this.enabled) {
            return false;
        }
        const path = resolveSfx(name);
        if (!path) {
            return false;
        }
        // 静音或音量为 0：不加载也不播放
        if (!this.state.shouldPlay()) {
            return false;
        }
        const clip = this.ensureClip(name);
        if (!clip) {
            return false;
        }
        // 节流：同一音效在最小间隔内只触发一次
        const now = this.nowFn();
        const last = this.lastPlayAt.get(name);
        const gap = THROTTLE_MS[name] ?? DEFAULT_THROTTLE_MS;
        if (last !== undefined && now - last >= 0 && now - last < gap) {
            return false;
        }
        const vol = this.state.getEffectiveVolume(volumeScale);
        if (vol <= 0) {
            return false;
        }
        const ok = this.playClip(clip, vol);
        if (ok) {
            this.lastPlayAt.set(name, now);
            this.playedCount++;
        }
        return ok;
    }

    /** playSfx 的别名 */
    play(name: SfxName, volumeScale: number = 1): boolean {
        return this.playSfx(name, volumeScale);
    }

    /** 累计实际触发播放次数（调试/测试用） */
    getPlayedCount(): number {
        return this.playedCount;
    }

    /** 清空节流计时（重新开局/切换界面时可选调用） */
    resetThrottle(): void {
        this.lastPlayAt.clear();
    }

    /** 清理全部已加载 clip 与计时（组件销毁时调用；不销毁 AudioSource 节点）；之后迟到的加载回调会被忽略 */
    dispose(): void {
        this.disposed = true;
        this.preloaded = false;
        this.clips.clear();
        this.loading.clear();
        this.failed.clear();
        this.lastPlayAt.clear();
        this.source = null;
        this.enabled = false;
    }

    /** 取已加载 clip；未加载且未失败时触发一次懒加载，返回 null（本次不播放） */
    private ensureClip(name: SfxName): AudioClip | null {
        if (this.disposed) {
            return null;
        }
        const existing = this.clips.get(name);
        if (existing) {
            return existing;
        }
        if (this.failed.has(name) || this.loading.has(name)) {
            return null;
        }
        const path = resolveSfx(name);
        if (!path) {
            return null;
        }
        this.loading.add(name);
        try {
            this.loader(name, path, (clip) => {
                this.loading.delete(name);
                // m3：dispose 后迟到的加载回调不再写入 clips/failed（避免已销毁的 AudioManager 持有资源或误判）
                if (this.disposed) {
                    return;
                }
                if (clip) {
                    this.clips.set(name, clip);
                } else {
                    this.failed.add(name);
                }
            });
        } catch (err) {
            this.loading.delete(name);
            if (!this.disposed) {
                this.failed.add(name);
            }
            console.warn(`[AudioManager] 加载音效失败: ${path}`, err);
        }
        return null;
    }

    /**
     * 通过 AudioSource 播放一次；任何异常都吞掉并返回 false。
     * 真实引擎 `playOneShot(clip, volumeScale)` 的最终音量 = `source.volume × volumeScale`；
     * attachNode 已把 source.volume 固定为 1，因此这里传入的 volume（= 全局 volume × 调用方倍率）即最终音量。
     */
    private playClip(clip: AudioClip, volume: number): boolean {
        const source = this.source;
        if (!source || !source.isValid || this.disposed) {
            return false;
        }
        try {
            if (typeof source.playOneShot === 'function') {
                source.playOneShot(clip, volume);
                return true;
            }
            // 回退：老版本/测试桩没有 playOneShot 时，临时设置 clip + volume 后 play
            source.clip = clip;
            source.volume = volume;
            source.play();
            return true;
        } catch (err) {
            console.warn('[AudioManager] 播放音效失败（已忽略）:', err);
            return false;
        }
    }
}
