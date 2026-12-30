/**
 * v2 场景导航服务（G1）。
 *
 * 统一封装场景跳转与运行时配置维护，View 不再各自编写场景加载逻辑：
 *  - enterV2Main()      进入 V2 主界面（V2Main）
 *  - enterLevelSelect() 进入关卡选择（V2LevelSelect）
 *  - returnToLegacy()   返回旧版主菜单（Main）
 *  - startLevel()       G1 暂不进入战斗，只校验并记录 V2RuntimeConfig，返回占位状态；
 *                       G2 接入正式 V2Battle 场景后由本服务继续负责跳转。
 *
 * 纯 TS，不直接依赖 'cc'：场景加载通过注入的 V2SceneLoader 完成（Cocos 实现在
 * V2CocosSceneLoader.ts，单元测试注入内存假实现）。
 */

import type { V2RuntimeConfig } from '../config/V2GameConfig';
import { V2_DEFAULT_RUNTIME_CONFIG, V2_SCENES } from '../config/V2GameConfig';
import { getV2LevelThemeById } from '../config/V2LevelConfig';
import type { V2Progression } from '../progression/V2Progression';

/** 场景加载抽象：sceneName 与 Cocos 场景资源名一致 */
export interface V2SceneLoader {
    /** 加载场景；完成（成功或失败）时调用 onDone，err 为 null 表示成功 */
    loadScene(sceneName: string, onDone?: (err: Error | null) => void): void;
}

/** 导航所需的最小运行时形状（V2AppRuntime 满足） */
export interface V2NavigationRuntime {
    progression: V2Progression;
    setRuntimeConfig(config: V2RuntimeConfig): void;
    getRuntimeConfig(): V2RuntimeConfig;
}

export type V2NavigationFailureReason = 'load-failed' | 'not-available' | 'invalid-level' | 'locked';

export interface V2NavigationResult {
    ok: boolean;
    /** 涉及的目标场景名（startLevel 为 null，因为 G1 不进入战斗） */
    scene: string | null;
    reason?: V2NavigationFailureReason;
    /** 面向玩家的提示文案 */
    message: string;
}

export interface V2StartLevelResult extends V2NavigationResult {
    levelId: string | null;
    /** G2 接入后为 true；G1 恒为 false */
    battleReady: boolean;
    /** 记录下来的运行时配置（失败时为 null） */
    config: V2RuntimeConfig | null;
}

/** 旧版主菜单场景名（Main.scene） */
export const V2_LEGACY_MAIN_SCENE = 'Main';

/** G1 中“开始挑战”的占位提示 */
export const V2_G1_BATTLE_PENDING_MESSAGE = '战斗系统将在后续版本（G2）接入';

/** 场景加载失败的统一提示 */
export const V2_SCENE_LOAD_FAILED_MESSAGE = '场景加载失败，请稍后重试';

/**
 * 记录所选关卡配置并校验是否为已解锁关卡。
 * 独立于场景加载，便于 G2 与测试复用。
 */
export function buildProductionRuntimeConfig(levelId: string, seed = V2_DEFAULT_RUNTIME_CONFIG.seed): V2RuntimeConfig | null {
    const theme = getV2LevelThemeById(levelId);
    if (!theme) {
        return null;
    }
    return { mode: 'production', levelId: theme.id, seed };
}

export class V2SceneNavigator {
    private readonly runtime: V2NavigationRuntime;
    private readonly loader: V2SceneLoader;
    private readonly seed: number;
    private loadingScene: string | null = null;

    constructor(runtime: V2NavigationRuntime, loader: V2SceneLoader, seed = V2_DEFAULT_RUNTIME_CONFIG.seed) {
        this.runtime = runtime;
        this.loader = loader;
        this.seed = seed;
    }

    /** 当前是否正在加载场景（防止重复点击触发多次加载） */
    isLoading(): boolean {
        return this.loadingScene !== null;
    }

    /** 进入 v2 主菜单 */
    enterV2Main(onResult?: (result: V2NavigationResult) => void): void {
        this.loadScene(V2_SCENES.main, onResult);
    }

    /** 进入关卡选择场景 */
    enterLevelSelect(onResult?: (result: V2NavigationResult) => void): void {
        this.loadScene(V2_SCENES.levelSelect, onResult);
    }

    /** 返回旧版主菜单 */
    returnToLegacy(onResult?: (result: V2NavigationResult) => void): void {
        this.loadScene(V2_LEGACY_MAIN_SCENE, onResult);
    }

    /**
     * 开始某关（G1 占位）：
     *  - 校验关卡存在且已解锁；
     *  - 记录 V2RuntimeConfig(mode:'production', levelId, seed) 到应用上下文；
     *  - G1 不进入战斗、不发放任何奖励，仅返回待接入提示。
     */
    startLevel(levelId: string, onResult?: (result: V2StartLevelResult) => void): V2StartLevelResult {
        const theme = getV2LevelThemeById(levelId);
        if (!theme) {
            const result: V2StartLevelResult = {
                ok: false,
                scene: null,
                reason: 'invalid-level',
                message: '关卡不存在',
                levelId: null,
                battleReady: false,
                config: null,
            };
            onResult?.(result);
            return result;
        }
        if (!this.runtime.progression.isLevelUnlocked(theme.id)) {
            const result: V2StartLevelResult = {
                ok: false,
                scene: null,
                reason: 'locked',
                message: `第 ${theme.order} 关尚未解锁，请先通关上一关`,
                levelId: theme.id,
                battleReady: false,
                config: null,
            };
            onResult?.(result);
            return result;
        }

        const config = buildProductionRuntimeConfig(theme.id, this.seed);
        if (!config) {
            const result: V2StartLevelResult = {
                ok: false,
                scene: null,
                reason: 'invalid-level',
                message: '关卡不存在',
                levelId: theme.id,
                battleReady: false,
                config: null,
            };
            onResult?.(result);
            return result;
        }
        this.runtime.setRuntimeConfig(config);
        const result: V2StartLevelResult = {
            ok: true,
            scene: null,
            message: V2_G1_BATTLE_PENDING_MESSAGE,
            levelId: theme.id,
            battleReady: false,
            config,
        };
        onResult?.(result);
        return result;
    }

    /**
     * G2：进入正式战斗场景（V2Battle.scene）。
     * 校验关卡存在且已解锁 → 记录 V2RuntimeConfig(mode:'production', levelId, seed) →
     * director.loadScene('V2Battle')。G1 的 startLevel 保持原占位语义不变。
     */
    startBattle(levelId: string, onResult?: (result: V2NavigationResult) => void): V2NavigationResult {
        const theme = getV2LevelThemeById(levelId);
        if (!theme) {
            const result: V2NavigationResult = {
                ok: false,
                scene: V2_SCENES.battle,
                reason: 'invalid-level',
                message: '关卡不存在',
            };
            onResult?.(result);
            return result;
        }
        if (!this.runtime.progression.isLevelUnlocked(theme.id)) {
            const result: V2NavigationResult = {
                ok: false,
                scene: V2_SCENES.battle,
                reason: 'locked',
                message: `第 ${theme.order} 关尚未解锁，请先通关上一关`,
            };
            onResult?.(result);
            return result;
        }
        const config = buildProductionRuntimeConfig(theme.id, this.seed);
        if (!config) {
            const result: V2NavigationResult = {
                ok: false,
                scene: V2_SCENES.battle,
                reason: 'invalid-level',
                message: '关卡不存在',
            };
            onResult?.(result);
            return result;
        }
        this.runtime.setRuntimeConfig(config);
        this.loadScene(V2_SCENES.battle, onResult);
        return {
            ok: !this.isLoading() || this.loadingScene === V2_SCENES.battle,
            scene: V2_SCENES.battle,
            message: `正在进入第 ${theme.order} 关`,
        };
    }

    private loadScene(sceneName: string, onResult?: (result: V2NavigationResult) => void): void {
        if (this.loadingScene !== null) {
            const busy: V2NavigationResult = {
                ok: false,
                scene: sceneName,
                reason: 'not-available',
                message: V2_SCENE_LOAD_FAILED_MESSAGE,
            };
            onResult?.(busy);
            return;
        }
        this.loadingScene = sceneName;
        let finished = false;
        const finish = (err: Error | null): void => {
            if (finished) {
                return;
            }
            finished = true;
            this.loadingScene = null;
            if (err) {
                onResult?.({
                    ok: false,
                    scene: sceneName,
                    reason: 'load-failed',
                    message: V2_SCENE_LOAD_FAILED_MESSAGE,
                });
                return;
            }
            onResult?.({
                ok: true,
                scene: sceneName,
                message: `已进入 ${sceneName}`,
            });
        };
        try {
            this.loader.loadScene(sceneName, finish);
        } catch (err) {
            finish(err instanceof Error ? err : new Error(String(err)));
        }
    }
}
