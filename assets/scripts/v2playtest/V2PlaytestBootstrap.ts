/**
 * F 阶段隔离 v2 可玩原型场景入口。
 *
 * 该组件只挂载在独立的 V2Playtest.scene 中，不修改 Main.scene、旧 GameManager
 * 启动流程、V2FeatureFlags 默认值或正式入口。
 */

import { _decorator, Component } from 'cc';
import { V2PlaytestView } from './V2PlaytestView';

const { ccclass } = _decorator;

@ccclass('V2PlaytestBootstrap')
export class V2PlaytestBootstrap extends Component {
    private view: V2PlaytestView | null = null;

    protected onLoad(): void {
        this.view = new V2PlaytestView(this.node);
        this.view.start();
    }

    protected update(dt: number): void {
        this.view?.update(dt);
    }

    protected onDestroy(): void {
        this.view?.destroy();
        this.view = null;
    }
}
