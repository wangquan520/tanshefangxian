/**
 * V2Panel —— G3 通用面板（圆角底图 + 可选九宫格/底图素材 + 标题）。
 * 只负责视觉容器；子组件由调用方挂载到 panel.node。
 */

import { Graphics, Node } from 'cc';
import { createGraphicsNode, createLabel, createUINode, drawPanel } from '../../../ui/uiWidgets';
import { addArtSprite } from '../../../ui/ArtSprites';

export interface V2PanelOptions {
    name: string;
    parent: Node;
    width: number;
    height: number;
    x?: number;
    y?: number;
    fill?: string;
    border?: string;
    radius?: number;
    alpha?: number;
    /** 可选底图资源路径（textures/... 不含 /spriteFrame） */
    artPath?: string;
    /** 可选标题 */
    title?: string;
    titleSize?: number;
    titleColor?: string;
    titleY?: number;
}

export class V2Panel {
    readonly node: Node;
    readonly bg: Graphics;
    readonly titleLabel: ReturnType<typeof createLabel> | null;

    constructor(options: V2PanelOptions) {
        const {
            name,
            parent,
            width,
            height,
            x = 0,
            y = 0,
            fill = '#132A50',
            border = '#5AA9E6',
            radius = 14,
            alpha = 245,
            artPath,
            title,
            titleSize = 18,
            titleColor = '#93c5fd',
            titleY,
        } = options;

        this.node = createUINode(name, parent, width, height, x, y);
        this.bg = createGraphicsNode(`${name}Bg`, this.node, width, height, 0, 0);
        drawPanel(this.bg, width, height, fill, border, radius, 2, alpha);

        if (artPath) {
            addArtSprite(this.node, `${name}Art`, artPath, {
                width,
                height,
                cover: false,
                behindChildren: true,
            });
        }

        if (title) {
            const yTitle = titleY ?? height / 2 - 32;
            this.titleLabel = createLabel(`${name}Title`, this.node, title, titleSize, titleColor, width - 24, titleSize + 12, 0, yTitle, true);
        } else {
            this.titleLabel = null;
        }
    }

    setTitle(text: string): void {
        if (this.titleLabel && this.titleLabel.string !== text) {
            this.titleLabel.string = text;
        }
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
