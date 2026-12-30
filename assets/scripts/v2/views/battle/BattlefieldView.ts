/**
 * BattlefieldView —— G3 战斗地图视觉层（背景/道路/槽位装饰/底图）。
 *
 * 复用 v1 的 BattlefieldArt（只摆素材，不参与路径/碰撞/移动），并保留 Graphics 道路兜底；
 * 不修改 DEFAULT_BATTLEFIELD 与战斗逻辑。
 */

import type { Node } from 'cc';
import { buildBattlefieldArt } from '../../../render/BattlefieldArt';
import { createGraphicsNode, createUINode, drawPanel, toColor } from '../../../ui/uiWidgets';
import { DEFAULT_BATTLEFIELD } from '../../../battle/BattlefieldConfig';
import { V2_BATTLE_SLOT_POSITIONS } from '../../battle/V2BattlefieldAdapter';

export class BattlefieldView {
    readonly node: Node;

    constructor(parent: Node) {
        const width = DEFAULT_BATTLEFIELD.width;
        const height = DEFAULT_BATTLEFIELD.height;
        this.node = createUINode('BattlefieldView', parent, width, height, 0, 0);

        // 底层兜底：深色底 + 路径描边（资源未加载时仍可辨识战场）
        const bg = createGraphicsNode('BattlefieldFallback', this.node, width, height, 0, 0);
        drawPanel(bg, width, height, '#0b1220', undefined, 0, 0, 255);
        this.drawPathFallback(bg);

        // v1 地图美术（石板地面、道路瓦片、转角、装饰）
        try {
            buildBattlefieldArt(this.node, DEFAULT_BATTLEFIELD.enemyPath, width, height);
        } catch (err) {
            // 资源/节点异常时保留兜底绘制
            console.warn('[V2Battle] BattlefieldArt 构建失败，使用兜底地图:', err);
        }

        // 槽位底座（空槽位视觉；槽位按钮单独由 TowerSlotView 叠加）
        const slots = createGraphicsNode('SlotBases', this.node, width, height, 0, 0);
        for (const slot of V2_BATTLE_SLOT_POSITIONS) {
            slots.fillColor = toColor('#1f2937', 200);
            slots.circle(slot.x, slot.y, 46);
            slots.fill();
            slots.strokeColor = toColor('#64748b', 200);
            slots.lineWidth = 3;
            slots.circle(slot.x, slot.y, 46);
            slots.stroke();
        }
    }

    private drawPathFallback(g: ReturnType<typeof createGraphicsNode>): void {
        const path = DEFAULT_BATTLEFIELD.enemyPath;
        g.lineWidth = 58;
        g.strokeColor = toColor('#2a3548');
        g.moveTo(path[0].x, path[0].y);
        for (let i = 1; i < path.length; i += 1) {
            g.lineTo(path[i].x, path[i].y);
        }
        g.stroke();
        g.lineWidth = 4;
        g.strokeColor = toColor('#64748b');
        g.moveTo(path[0].x, path[0].y);
        for (let i = 1; i < path.length; i += 1) {
            g.lineTo(path[i].x, path[i].y);
        }
        g.stroke();
        const start = path[0];
        const end = path[path.length - 1];
        g.fillColor = toColor('#22c55e');
        g.circle(start.x, start.y, 18);
        g.fill();
        g.fillColor = toColor('#ef4444');
        g.circle(end.x, end.y, 18);
        g.fill();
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
