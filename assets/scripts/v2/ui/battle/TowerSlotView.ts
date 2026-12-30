/**
 * TowerSlotView —— G3 单个部署槽位视图（空位 / 待部署高亮 / 已占用 / 选中 / 可合成）。
 * 只负责显示和点击回调；部署/合成事务由 V2BattleController 处理。
 */

import type { Node } from 'cc';
import { createButton, toColor, type UIButton } from '../../../ui/uiWidgets';
import { addArtSprite } from '../../../ui/ArtSprites';
import type { V2BattleSlotSnapshot } from '../../battle/V2BattleTypes';

export interface TowerSlotViewOptions {
    slotId: string;
    parent: Node;
    x: number;
    y: number;
    onClick: (slotId: string) => void;
    onSound?: (event: string) => void;
}

export class TowerSlotView {
    readonly slotId: string;
    readonly button: UIButton;
    private readonly icon: Node | null;
    private lastStateKey = '';
    private lastLevel = 1;

    constructor(options: TowerSlotViewOptions) {
        this.slotId = options.slotId;
        const button = createButton(
            `V2BattleSlot_${options.slotId}`,
            options.parent,
            '空部署位',
            {
                width: 114,
                height: 78,
                fill: '#132a48',
                border: '#475569',
                fontSize: 13,
                radius: 12,
            },
            () => {
                options.onSound?.('deploy');
                options.onClick(options.slotId);
            },
            options.x,
            options.y,
        );
        this.button = button;
        // 炮塔图标占位（槽位已占用时显示，使用通用 tower_basic）
        const sprite = addArtSprite(button.node, `SlotIcon_${options.slotId}`, 'textures/towers/tower_basic', {
            width: 30,
            height: 30,
            x: 0,
            y: 22,
            opacity: 0,
            behindChildren: true,
        });
        this.icon = sprite?.node ?? null;
    }

    update(slot: V2BattleSlotSnapshot | undefined, pendingDeployment: boolean): void {
        if (!slot) {
            return;
        }
        const level = slot.level ?? 1;
        const typeName = slot.typeId === 'heavy' ? '重炮' : slot.typeId === 'rapid' ? '连射' : '炮塔';
        const status = slot.hasTarget ? '攻击中' : '搜索目标';
        let text: string;
        let fill: string;
        let border: string;
        if (!slot.occupied) {
            text = pendingDeployment ? '空位\n点击部署' : '空部署位';
            fill = pendingDeployment ? '#14532d' : '#132a48';
            border = pendingDeployment ? '#22c55e' : '#475569';
        } else {
            text = `${typeName} Lv${level}\n${status}${slot.mergeable ? '\n可合成' : ''}`;
            if (slot.selected) {
                fill = '#1e40af';
                border = '#60a5fa';
            } else if (slot.mergeable) {
                fill = '#14532d';
                border = '#22c55e';
            } else {
                fill = slot.typeId === 'heavy' ? '#3a2208' : '#0b2b4a';
                border = slot.typeId === 'heavy' ? '#fb923c' : '#38bdf8';
            }
        }
        if (this.button.label.string !== text) {
            this.button.setText(text);
        }
        this.button.setFill(fill);
        this.button.setBorder(border);

        if (this.icon) {
            const visible = slot.occupied;
            this.icon.active = visible;
            if (visible) {
                const tint = slot.typeId === 'heavy' ? toColor('#fdba74') : toColor('#86efac');
                const comp = this.icon.getComponent('cc.Sprite') as { color?: unknown } | null;
                if (comp) {
                    comp.color = tint;
                }
                if (level !== this.lastLevel) {
                    const s = 0.9 + 0.12 * (level - 1);
                    this.icon.setScale(s, s, 1);
                    this.lastLevel = level;
                }
            }
        }
        this.lastStateKey = `${slot.uid ?? ''}:${slot.occupied}:${slot.selected}:${slot.mergeable}:${pendingDeployment}`;
    }

    getStateKey(): string {
        return this.lastStateKey;
    }

    setVisible(visible: boolean): void {
        if (this.button.node.active !== visible) {
            this.button.node.active = visible;
        }
    }

    destroy(): void {
        if (this.button.node && this.button.node.isValid !== false) {
            this.button.node.destroy();
        }
    }
}
