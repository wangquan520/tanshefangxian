/**
 * V2SceneLoader 的 Cocos 实现（G1，依赖 'cc'）。
 *
 * 只做一件事：调用 director.loadScene(sceneName, callback) 并统一转换为
 * (err: Error | null) 回调；引擎不可用/场景不存在时回调错误，绝不抛出未捕获异常。
 */

import { director } from 'cc';
import type { V2SceneLoader } from './V2SceneNavigator';

export function createCocosSceneLoader(): V2SceneLoader {
    return {
        loadScene(sceneName: string, onDone?: (err: Error | null) => void): void {
            const d = director as { loadScene?: (name: string, cb?: (err?: Error | null) => void) => void } | null;
            if (!d || typeof d.loadScene !== 'function') {
                onDone?.(new Error('[V2] director.loadScene 不可用'));
                return;
            }
            try {
                d.loadScene(sceneName, (err?: Error | null) => {
                    onDone?.(err ?? null);
                });
            } catch (err) {
                onDone?.(err instanceof Error ? err : new Error(String(err)));
            }
        },
    };
}
