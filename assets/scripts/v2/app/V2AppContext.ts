/**
 * v2 正式运行时上下文（G0/G1 产品契约）。
 *
 * - G0 定义的 V2AppContext 接口（Save/Audio/Ad 适配器形状）继续保留，供测试桩与后续阶段引用。
 * - G1 在此实现应用级单例 V2AppRuntime（导出别名 V2AppContext），统一持有：
 *     V2SaveAdapter（独立 key tance_save_v2，不触碰 v1 存档）
 *     V2Progression（关卡进度/星级/首通奖励）
 *     V2UpgradeSystem（永久成长）
 *     V2RuntimeAudio（Noop）/ V2AdAdapter（G5：微信环境委托 WeChatAdapter；默认不可用，绝不 Mock 成功）
 *     当前 V2RuntimeConfig（不写入永久存档）
 *
 * 生命周期：第一次进入 V2 时创建；场景切换复用同一实例；重启后从本地存储恢复；
 * 单元测试通过 resetForTests() 重置，通过 createForTests() 注入内存存储。
 */

import type { StorageLike } from '../../progression/SaveManager';
import { createPlatformStorage, isWeChat, wechatAdapter } from '../../platform/WeChatAdapter';
import { V2SaveAdapter } from '../adapters/V2SaveAdapter';
import { V2_DEFAULT_RUNTIME_CONFIG, type V2RuntimeConfig } from '../config/V2GameConfig';
import type { V2SaveData } from '../config/V2SaveSchema';
import { V2Progression } from '../progression/V2Progression';
import { V2UpgradeSystem } from '../progression/V2UpgradeSystem';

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

/** G0 产品契约：v2 运行时服务形状（测试桩可只提供 save/audio/ads） */
export interface V2AppContext {
    save: V2SaveAdapter;
    audio: V2AudioAdapter;
    ads: V2AdAdapter;
    /** G1 新增：进度系统（单例运行时时始终存在） */
    progression?: V2Progression;
    /** G1 新增：永久成长系统（单例运行时时始终存在） */
    upgradeSystem?: V2UpgradeSystem;
    setRuntimeConfig?(config: V2RuntimeConfig): void;
    getRuntimeConfig?(): V2RuntimeConfig;
}

/** 空音频桩：不播放任何声音，供测试与无音频环境使用 */
export function createNoopAudioAdapter(): V2AudioAdapter {
    return {
        playSfx: () => false,
        setMuted: () => true,
        setVolume: () => 1,
    };
}

/**
 * 模拟广告桩：仅供单元测试/开发诊断显式注入。
 * G5 发布安全：生产运行时默认不再使用该桩（见 createUnavailableAdAdapter）。
 */
export function createStubAdAdapter(alwaysOk = true): V2AdAdapter {
    return {
        showRewardedVideo: async () => (alwaysOk ? { ok: true } : { ok: false, reason: 'not_available' }),
    };
}

/**
 * 生产安全默认广告适配器（G5）：不发放任何奖励，统一返回 not_available。
 * 正式环境未注入真实微信适配器（或未配置广告位）时，游戏仍可正常运行但不会误发奖励/复活。
 */
export function createUnavailableAdAdapter(): V2AdAdapter {
    return {
        showRewardedVideo: async () => ({ ok: false, reason: 'not_available' }),
    };
}

/**
 * 正式默认广告适配器（G5）：微信环境委托 WeChatAdapter（真实激励视频，广告位由
 * __TANCE_CONFIG__ / configureAdUnitIds 注入；未配置返回 not_configured → not_available）；
 * 非微信环境返回 unavailable → not_available。任何异常都降级为失败，绝不抛出。
 * 不使用 Mock/Stub 冒充成功结果；测试需要成功时请显式注入 createStubAdAdapter / 自定义适配器。
 */
export function createProductionAdAdapter(): V2AdAdapter {
    return {
        async showRewardedVideo(placement) {
            try {
                if (!isWeChat()) {
                    return { ok: false, reason: 'unavailable' };
                }
                const result = await wechatAdapter.showRewardedVideo(placement);
                return { ok: Boolean(result && result.ok), reason: result?.reason };
            } catch (err) {
                return { ok: false, reason: 'error' };
            }
        },
    };
}

export interface V2AppRuntimeOptions {
    /** 存储后端；默认复用 v1 平台的 createPlatformStorage()（微信 storage / localStorage / 内存回退） */
    storage?: StorageLike;
    audio?: V2AudioAdapter;
    ads?: V2AdAdapter;
    runtimeConfig?: V2RuntimeConfig;
}

/**
 * v2 应用级单例运行时上下文。
 * 同一个进程内只应存在一个实例；场景切换（V2Main / V2LevelSelect / 旧版 Main）复用同一实例。
 */
export class V2AppRuntime implements V2AppContext {
    private static instance: V2AppRuntime | null = null;

    /** 获取（首次创建）应用级唯一上下文 */
    static getInstance(): V2AppRuntime {
        if (!V2AppRuntime.instance) {
            V2AppRuntime.instance = new V2AppRuntime();
        }
        return V2AppRuntime.instance;
    }

    /** 单元测试用：销毁单例，下次 getInstance 重新创建 */
    static resetForTests(): void {
        V2AppRuntime.instance = null;
    }

    /** 单元测试用：用注入的存储与依赖创建并安装单例 */
    static createForTests(options?: V2AppRuntimeOptions): V2AppRuntime {
        const runtime = new V2AppRuntime(options);
        V2AppRuntime.instance = runtime;
        return runtime;
    }

    /** 是否已经创建单例（测试/诊断用） */
    static hasInstance(): boolean {
        return V2AppRuntime.instance !== null;
    }

    readonly save: V2SaveAdapter;
    readonly progression: V2Progression;
    readonly upgradeSystem: V2UpgradeSystem;
    readonly audio: V2AudioAdapter;
    readonly ads: V2AdAdapter;

    private readonly storage: StorageLike;
    private runtimeConfig: V2RuntimeConfig;

    constructor(options?: V2AppRuntimeOptions) {
        this.storage = options?.storage ?? createPlatformStorage();
        this.save = new V2SaveAdapter(this.storage);
        this.progression = new V2Progression(this.save);
        this.upgradeSystem = new V2UpgradeSystem(this.save);
        this.audio = options?.audio ?? createNoopAudioAdapter();
        // G5 发布安全：正式默认走微信真实广告适配器（未配置/非微信环境 → not_available），绝不默认成功
        this.ads = options?.ads ?? createProductionAdAdapter();
        const cfg = options?.runtimeConfig ?? V2_DEFAULT_RUNTIME_CONFIG;
        this.runtimeConfig = { mode: cfg.mode, levelId: cfg.levelId, seed: cfg.seed };
    }

    /** 设置当前运行时配置（G2 战斗读取；不写入永久存档） */
    setRuntimeConfig(config: V2RuntimeConfig): void {
        this.runtimeConfig = { mode: config.mode, levelId: config.levelId, seed: config.seed };
    }

    /** 读取当前运行时配置的副本 */
    getRuntimeConfig(): V2RuntimeConfig {
        return { ...this.runtimeConfig };
    }

    /** 暴露存储后端（诊断/测试用；业务层请使用 save/progression/upgradeSystem） */
    getStorage(): StorageLike {
        return this.storage;
    }

    /** 立即把当前存档写回存储（诊断/测试用；业务操作已自动写回） */
    saveNow(): boolean {
        return this.save.save();
    }

    /** 从存储重新读取并校验存档（诊断/测试用） */
    reloadFromStorage(): V2SaveData {
        return this.save.load();
    }
}

/** 值别名：V2AppContext.getInstance() 等价于 V2AppRuntime.getInstance()；类型仍为上方接口 */
export const V2AppContext = V2AppRuntime;
