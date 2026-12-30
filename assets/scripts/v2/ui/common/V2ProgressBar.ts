/**
 * V2ProgressBar —— G3 通用进度条（轨道 + 按比例填充 + 可选数值文本）。
 */

import { Graphics, Node } from 'cc';
import { createGraphicsNode, createLabel, createUINode, drawPanel, toColor } from '../../../ui/uiWidgets';

export interface V2ProgressBarOptions {
    name: string;
    parent: Node;
    width: number;
    height: number;
    x?: number;
    y?: number;
    trackColor?: string;
    fillColor?: string;
    lowColor?: string;
    borderColor?: string;
}

export class V2ProgressBar {
    readonly node: Node;
    private readonly fillGraphics: Graphics;
    private readonly label: ReturnType<typeof createLabel> | null;
    private readonly width: number;
    private readonly height: number;
    private readonly fillColor: string;
    private readonly lowColor: string;
    private ratio = 1;

    constructor(options: V2ProgressBarOptions) {
        const {
            name,
            parent,
            width,
            height,
            x = 0,
            y = 0,
            trackColor = '#1e293b',
            fillColor = '#22c55e',
            lowColor = '#ef4444',
            borderColor = '#475569',
        } = options;
        this.width = width;
        this.height = height;
        this.fillColor = fillColor;
        this.lowColor = lowColor;

        this.node = createUINode(name, parent, width, height, x, y);
        const track = createGraphicsNode(`${name}Track`, this.node, width, height, 0, 0);
        drawPanel(track, width, height, trackColor, borderColor, Math.min(4, height / 2), 1, 230);

        this.fillGraphics = createGraphicsNode(`${name}Fill`, this.node, width, height, 0, 0);
        this.label = createLabel(`${name}Label`, this.node, '', Math.max(10, Math.round(height * 0.75)), '#ffffff', width, height, 0, 0, true);
        this.setRatio(1);
    }

    setRatio(ratio: number): void {
        const r = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0));
        this.ratio = r;
        const g = this.fillGraphics;
        g.clear();
        if (r <= 0) {
            return;
        }
        const w = Math.max(1, this.width * r);
        g.fillColor = toColor(r <= 0.35 ? this.lowColor : this.fillColor);
        g.roundRect(-this.width / 2, -this.height / 2, w, this.height, Math.min(4, this.height / 2));
        g.fill();
    }

    setLabel(text: string): void {
        if (this.label && this.label.string !== text) {
            this.label.string = text;
        }
    }

    setVisible(visible: boolean): void {
        if (this.node.active !== visible) {
            this.node.active = visible;
        }
    }

    getRatio(): number {
        return this.ratio;
    }

    destroy(): void {
        if (this.node && this.node.isValid !== false) {
            this.node.destroy();
        }
    }
}
