/**
 * ProjectileView —— G3 弹丸表现层（快速/重炮弹丸外观与飞行拖尾）。
 *
 * 弹丸位置来自 BattleSimulation.getRenderState().bullets；只读绘制，不改伤害/碰撞。
 */

import { Color, Graphics, Node } from 'cc';
import { createGraphicsNode, toColor } from '../../../ui/uiWidgets';

interface BulletLike {
    id: number;
    x: number;
    y: number;
    vx: number;
    vy: number;
    radius: number;
}

export class ProjectileView {
    readonly node: Node;
    private readonly g: Graphics;
    private readonly trail: Graphics;

    constructor(parent: Node) {
        this.node = createGraphicsNode('V2ProjectileView', parent, 960, 640, 0, 0).node;
        this.trail = createGraphicsNode('BulletTrail', this.node, 960, 640, 0, 0);
        this.g = createGraphicsNode('BulletBody', this.node, 960, 640, 0, 0);
    }

    update(bullets: readonly BulletLike[]): void {
        const g = this.g;
        const trail = this.trail;
        g.clear();
        trail.clear();
        for (const b of bullets) {
            const speed = Math.hypot(b.vx, b.vy) || 1;
            const nx = b.vx / speed;
            const ny = b.vy / speed;
            const isHeavy = b.radius >= 6.5;
            const coreColor = isHeavy ? '#fdba74' : '#fde68a';
            const glowColor = isHeavy ? '#fb923c' : '#38bdf8';
            const r = Math.max(3, b.radius);
            // 拖尾
            trail.strokeColor = toColor(glowColor, 130);
            trail.lineWidth = isHeavy ? 4 : 2;
            trail.moveTo(b.x - nx * r * 4, b.y - ny * r * 4);
            trail.lineTo(b.x, b.y);
            trail.stroke();
            // 光晕 + 弹体
            g.fillColor = toColor(glowColor, 90);
            g.circle(b.x, b.y, r * 1.9);
            g.fill();
            g.fillColor = toColor(coreColor, 255);
            g.circle(b.x, b.y, r);
            g.fill();
            if (isHeavy) {
                g.strokeColor = toColor('#fef3c7', 220);
                g.lineWidth = 1.5;
                g.circle(b.x, b.y, r + 2);
                g.stroke();
            }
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

void Color;
