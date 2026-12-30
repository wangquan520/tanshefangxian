/**
 * MergePreview —— G3 合成预览与确认面板（合成前后等级/属性变化 + 确认/取消）。
 * 只负责显示和调用控制器动作。
 */

import type { Node } from 'cc';
import { createLabel } from '../../../ui/uiWidgets';
import type { V2BattleSnapshot } from '../../battle/V2BattleTypes';
import { V2Button } from '../common/V2Button';
import { V2Panel } from '../common/V2Panel';

export interface MergePreviewCallbacks {
    onConfirm: () => void;
    onCancel: () => void;
    onSound?: (event: string) => void;
}

export class MergePreview {
    readonly panel: V2Panel;
    private readonly label: ReturnType<typeof createLabel>;
    private readonly confirmButton: V2Button;
    private readonly cancelButton: V2Button;
    private lastText = '';

    constructor(parent: Node, callbacks: MergePreviewCallbacks) {
        this.panel = new V2Panel({
            name: 'MergePreview',
            parent,
            width: 250,
            height: 116,
            x: 348,
            y: -12,
            fill: '#0f1b33',
            border: '#334155',
            radius: 14,
            alpha: 242,
        });
        const node = this.panel.node;
        this.label = createLabel('V2MergeInfo', node, '', 12, '#cbd5e1', 226, 68, 0, 14, false);
        this.confirmButton = new V2Button({
            name: 'V2ConfirmMerge',
            parent: node,
            text: '确认合成',
            style: { width: 102, height: 32, fill: '#166534', border: '#22c55e', fontSize: 13, radius: 9 },
            onClick: () => {
                callbacks.onSound?.('ui_button');
                callbacks.onConfirm();
            },
            x: -54,
            y: -38,
            onSound: callbacks.onSound,
        });
        this.cancelButton = new V2Button({
            name: 'V2CancelMerge',
            parent: node,
            text: '取消',
            style: { width: 102, height: 32, fill: '#374151', border: '#6b7280', fontSize: 13, radius: 9 },
            onClick: () => callbacks.onCancel(),
            x: 54,
            y: -38,
            onSound: callbacks.onSound,
        });
    }

    update(s: V2BattleSnapshot): void {
        const mergeVisible = s.mergeConfirm !== null;
        this.confirmButton.setVisible(mergeVisible);
        this.cancelButton.setVisible(mergeVisible);

        let text: string;
        if (s.mergeConfirm) {
            const m = s.mergeConfirm;
            const name = m.typeId === 'heavy' ? '重炮' : '连射';
            const nextName = m.toLevel === 2 ? (m.typeId === 'heavy' ? '范围爆破' : '双管强化') : m.typeId === 'heavy' ? '重型爆轰' : '爆发弹幕';
            text = `合成确认：${name} Lv${m.fromLevel} → Lv${m.toLevel}\n解锁特性：${nextName}\n消耗 ${m.cost} 能量，释放 1 个槽位`;
        } else if (s.pendingDeploymentUid) {
            text = '请点击高亮空槽完成部署。';
        } else {
            text = '选择两个同类型、同等级炮塔进行合成。';
        }
        if (this.lastText !== text) {
            this.lastText = text;
            this.label.string = text;
        }
        if (s.mergeConfirm) {
            const can = s.canConfirmMerge;
            this.confirmButton.setEnabled(can);
            this.confirmButton.setFill(can ? '#166534' : '#374151', can ? '#22c55e' : '#4b5563');
        }
    }

    setVisible(visible: boolean): void {
        this.panel.setVisible(visible);
    }

    destroy(): void {
        this.panel.destroy();
    }
}
