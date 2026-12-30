/**
 * InventoryPanel —— G3 已拥有炮塔/合成容量面板（显示三个槽位统计与已部署炮塔列表）。
 * 只读快照；不修改战斗数据。
 */

import type { Node } from 'cc';
import { createLabel } from '../../../ui/uiWidgets';
import type { V2BattleSnapshot } from '../../battle/V2BattleTypes';
import { V2Panel } from '../common/V2Panel';

export class InventoryPanel {
    readonly panel: V2Panel;
    private readonly lines: Array<ReturnType<typeof createLabel>> = [];

    constructor(parent: Node) {
        this.panel = new V2Panel({
            name: 'InventoryPanel',
            parent,
            width: 250,
            height: 84,
            x: 348,
            y: -252,
            fill: '#0f1b33',
            border: '#334155',
            radius: 14,
            alpha: 242,
            title: '已部署炮塔',
            titleSize: 13,
            titleColor: '#93c5fd',
            titleY: 28,
        });
        for (let i = 0; i < 3; i += 1) {
            const line = createLabel(`V2InventoryLine_${i}`, this.panel.node, '', 12, '#cbd5e1', 226, 16, 0, 8 - i * 16, false);
            this.lines.push(line);
        }
    }

    update(s: V2BattleSnapshot): void {
        for (let i = 0; i < this.lines.length; i += 1) {
            const slot = s.slots[i];
            const line = this.lines[i];
            let text: string;
            if (!slot) {
                text = '';
            } else if (!slot.occupied) {
                text = `${slot.slotId}：空槽位${s.pendingDeploymentUid ? '（待部署）' : ''}`;
            } else {
                const typeName = slot.typeId === 'heavy' ? '重炮' : slot.typeId === 'rapid' ? '连射' : '炮塔';
                const status = slot.hasTarget ? '攻击中' : '搜索目标';
                text = `${slot.slotId}：${typeName} Lv${slot.level ?? 1} · ${status}${slot.mergeable ? ' · 可合成' : ''}`;
            }
            if (line.string !== text) {
                line.string = text;
            }
        }
    }

    setVisible(visible: boolean): void {
        this.panel.setVisible(visible);
    }

    destroy(): void {
        this.panel.destroy();
    }
}
