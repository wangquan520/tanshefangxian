/**
 * v2 正式关卡选择场景入口（G1）。
 *
 * 挂载在 V2LevelSelect.scene 的 Canvas 上；仿照 V2PlaytestBootstrap 的生命周期。
 * 只做场景生命周期转发，不含业务逻辑。
 */

import { _decorator, Component } from 'cc';
import { V2LevelSelectView } from '../views/V2LevelSelectView';

const { ccclass } = _decorator;

@ccclass('V2LevelSelectBootstrap')
export class V2LevelSelectBootstrap extends Component {
    view: V2LevelSelectView | null = null;

    protected onLoad(): void {
        this.view = new V2LevelSelectView(this.node);
        this.view.start();
    }

    getView(): V2LevelSelectView | null {
        return this.view;
    }

    protected onDestroy(): void {
        this.view?.destroy();
        this.view = null;
    }
}
