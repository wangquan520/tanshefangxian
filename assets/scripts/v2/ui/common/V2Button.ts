/**
 * V2Button —— G3 通用按钮封装（基于 uiWidgets.createButton，统一三态与点击音效）。
 * 只负责显示与交互，不包含业务逻辑。
 */

import type { Node } from 'cc';
import { createButton, type ButtonStyle, type UIButton } from '../../../ui/uiWidgets';

export interface V2ButtonOptions {
    name: string;
    parent: Node;
    text: string;
    style: ButtonStyle;
    onClick: () => void;
    x?: number;
    y?: number;
    /** 点击音效回调（由 V2BattleView 注入 audio bridge） */
    onSound?: (event: string) => void;
    /** 是否默认可用 */
    enabled?: boolean;
}

export class V2Button {
    readonly button: UIButton;
    private readonly onSound: (event: string) => void;

    constructor(options: V2ButtonOptions) {
        this.onSound = options.onSound ?? (() => undefined);
        this.button = createButton(
            options.name,
            options.parent,
            options.text,
            options.style,
            () => {
                this.onSound('ui_button');
                options.onClick();
            },
            options.x ?? 0,
            options.y ?? 0,
        );
        if (options.enabled === false) {
            this.button.setEnabled(false);
        }
    }

    get node(): Node {
        return this.button.node;
    }

    setText(text: string): void {
        if (this.button.label.string !== text) {
            this.button.setText(text);
        }
    }

    setEnabled(enabled: boolean): void {
        if (this.button.isEnabled() !== enabled) {
            this.button.setEnabled(enabled);
        }
    }

    setFill(fill: string, border?: string): void {
        this.button.setFill(fill);
        if (border !== undefined) {
            this.button.setBorder(border);
        }
    }

    setVisible(visible: boolean): void {
        if (this.node.active !== visible) {
            this.node.active = visible;
        }
    }

    isEnabled(): boolean {
        return this.button.isEnabled();
    }

    destroy(): void {
        if (this.node && this.node.isValid !== false) {
            this.node.destroy();
        }
    }
}
