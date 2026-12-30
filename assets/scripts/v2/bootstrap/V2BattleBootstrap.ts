/**
 * v2 正式战斗场景入口（G2）。
 *
 * 挂载在 V2Battle.scene 的 Canvas 上；仿照 V2MainBootstrap / V2LevelSelectBootstrap。
 * 从 V2AppRuntime.getRuntimeConfig() 读取关卡（G2 启动参数），创建 V2BattleView，
 * 每帧转发 update，销毁时清理。
 */

import { _decorator, Component } from 'cc';
import { V2BattleView } from '../views/V2BattleView';
import { V2AppRuntime } from '../app/V2AppContext';

const { ccclass } = _decorator;

@ccclass('V2BattleBootstrap')
export class V2BattleBootstrap extends Component {
    view: V2BattleView | null = null;

    protected onLoad(): void {
        const runtime = V2AppRuntime.getInstance();
        if (typeof runtime.reloadFromStorage === 'function') {
            runtime.reloadFromStorage();
        }
        this.view = new V2BattleView(this.node);
        this.view.start();
    }

    protected update(dt: number): void {
        this.view?.update(dt);
    }

    getView(): V2BattleView | null {
        return this.view;
    }

    protected onDestroy(): void {
        this.view?.destroy();
        this.view = null;
    }
}
