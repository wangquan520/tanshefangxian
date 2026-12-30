/**
 * PausePanel —— G3 暂停面板（遮罩 + 继续 / 重新开始（二次确认）/ 返回关卡选择 / 音效开关）。
 * 只负责显示与回调；暂停状态由 V2BattleController 维护。
 */

import { Color, Graphics, Node } from 'cc';
import { createGraphicsNode, createLabel, createUINode, drawPanel } from '../../../ui/uiWidgets';
import { addArtSprite } from '../../../ui/ArtSprites';
import { V2Button } from '../common/V2Button';

export interface PausePanelCallbacks {
    onResume: () => void;
    onRestart: () => void;
    onExit: () => void;
    onToggleMute: (muted: boolean) => void;
    onSound?: (event: string) => void;
}

const W = 960;
const H = 640;

export class PausePanel {
    readonly node: Node;
    private readonly resumeButton: V2Button;
    private readonly restartButton: V2Button;
    private readonly confirmRestartButton: V2Button;
    private readonly cancelRestartButton: V2Button;
    private readonly exitButton: V2Button;
    private readonly muteButton: V2Button;
    private readonly confirmHint: ReturnType<typeof createLabel>;
    private confirmOpen = false;
    private muted = false;
    private readonly callbacks: PausePanelCallbacks;

    constructor(parent: Node, callbacks: PausePanelCallbacks) {
        this.callbacks = callbacks;
        this.node = createUINode('V2PauseOverlay', parent, W, H, 0, 0);
        const dim = this.node.addComponent(Graphics);
        dim.fillColor = new Color(2, 6, 18, 205);
        dim.rect(-W / 2, -H / 2, W, H);
        dim.fill();
        addArtSprite(this.node, 'V2PauseOverlayArt', 'textures/ui/flow/pause_overlay', {
            width: W,
            height: H,
            cover: true,
            opacity: 190,
            behindChildren: true,
        });

        const panel = createGraphicsNode('V2PauseCard', this.node, 380, 360, 0, 0);
        drawPanel(panel, 380, 360, '#0f1b33', '#60a5fa', 20, 3, 250);

        createLabel('V2PauseTitle', this.node, '已暂停', 40, '#E6F4FF', 300, 52, 0, 128, true);
        createLabel('V2PauseHint', this.node, '暂停期间波次与战斗不会推进', 16, '#9FD8FF', 340, 24, 0, 86, false);

        this.resumeButton = new V2Button({
            name: 'V2ResumeButton',
            parent: this.node,
            text: '继续战斗',
            style: { width: 260, height: 52, fill: '#2F80ED', fillPressed: '#4A9BFF', border: '#8CCBFF', fontSize: 22 },
            onClick: () => {
                callbacks.onSound?.('ui_button');
                callbacks.onResume();
            },
            x: 0,
            y: 30,
            onSound: callbacks.onSound,
        });
        this.restartButton = new V2Button({
            name: 'V2RestartButton',
            parent: this.node,
            text: '重新开始',
            style: { width: 260, height: 46, fill: '#7f1d1d', fillPressed: '#991b1b', border: '#ef4444', fontSize: 18 },
            onClick: () => {
                this.openConfirm(true);
            },
            x: 0,
            y: -32,
            onSound: callbacks.onSound,
        });
        this.muteButton = new V2Button({
            name: 'V2MuteButton',
            parent: this.node,
            text: '音效：开',
            style: { width: 260, height: 42, fill: '#374151', fillPressed: '#4b5563', border: '#6b7280', fontSize: 16 },
            onClick: () => {
                this.muted = !this.muted;
                this.updateMuteText();
                callbacks.onToggleMute(this.muted);
            },
            x: 0,
            y: -82,
            onSound: callbacks.onSound,
        });
        this.exitButton = new V2Button({
            name: 'V2PauseExitButton',
            parent: this.node,
            text: '返回关卡选择',
            style: { width: 260, height: 42, fill: '#374151', fillPressed: '#4b5563', border: '#6b7280', fontSize: 16 },
            onClick: () => callbacks.onExit(),
            x: 0,
            y: -130,
            onSound: callbacks.onSound,
        });
        this.confirmHint = createLabel('V2RestartConfirmHint', this.node, '确认放弃当前战斗并重新开始？', 16, '#fecaca', 320, 26, 0, -4, true);
        this.confirmRestartButton = new V2Button({
            name: 'V2RestartConfirmYes',
            parent: this.node,
            text: '确认重开',
            style: { width: 150, height: 40, fill: '#b91c1c', fillPressed: '#dc2626', border: '#fca5a5', fontSize: 16 },
            onClick: () => {
                this.openConfirm(false);
                callbacks.onRestart();
            },
            x: -84,
            y: -44,
            onSound: callbacks.onSound,
        });
        this.cancelRestartButton = new V2Button({
            name: 'V2RestartConfirmNo',
            parent: this.node,
            text: '取消',
            style: { width: 150, height: 40, fill: '#374151', fillPressed: '#4b5563', border: '#9ca3af', fontSize: 16 },
            onClick: () => this.openConfirm(false),
            x: 84,
            y: -44,
            onSound: callbacks.onSound,
        });
        this.openConfirm(false);
        this.setVisible(false);
    }

    private openConfirm(open: boolean): void {
        this.confirmOpen = open;
        this.confirmHint.node.active = open;
        this.confirmRestartButton.setVisible(open);
        this.cancelRestartButton.setVisible(open);
        this.restartButton.setVisible(!open);
        this.exitButton.setVisible(!open);
        this.muteButton.setVisible(!open);
        this.resumeButton.setVisible(!open);
    }

    private updateMuteText(): void {
        this.muteButton.setText(this.muted ? '音效：关' : '音效：开');
    }

    setMuted(muted: boolean): void {
        this.muted = muted;
        this.updateMuteText();
    }

    update(paused: boolean, canResume: boolean): void {
        this.setVisible(paused);
        if (!paused && this.confirmOpen) {
            this.openConfirm(false);
        }
        this.resumeButton.setEnabled(canResume);
    }

    setVisible(visible: boolean): void {
        if (this.node.active !== visible) {
            this.node.active = visible;
        }
    }

    destroy(): void {
        if (this.node && this.node.isValid !== false) {
            this.node.destroy();
        }
    }
}
