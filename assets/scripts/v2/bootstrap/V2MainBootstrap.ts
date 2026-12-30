/**
 * v2 正式主菜单场景入口（G1）。
 *
 * 挂载在 V2Main.scene 的 Canvas 上；仿照 V2PlaytestBootstrap 的生命周期：
 * onLoad 创建 V2MainView，onDestroy 清理。只做场景生命周期转发，不含业务逻辑。
 */

import { _decorator, Component } from 'cc';
import { V2MainView } from '../views/V2MainView';

const { ccclass } = _decorator;

@ccclass('V2MainBootstrap')
export class V2MainBootstrap extends Component {
    view: V2MainView | null = null;

    protected onLoad(): void {
        this.view = new V2MainView(this.node);
        this.view.start();
    }

    getView(): V2MainView | null {
        return this.view;
    }

    protected onDestroy(): void {
        this.view?.destroy();
        this.view = null;
    }
}
