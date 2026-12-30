/**
 * RecruitPanel —— G3 招募面板（三选一卡片 + 刷新 + 费用）。
 * 只负责显示与回调控制器；不修改任何战斗数据。
 */

import { Color, Graphics, Node } from 'cc';
import { createGraphicsNode, createLabel, drawPanel, toColor, type UIButton } from '../../../ui/uiWidgets';
import { addArtSprite } from '../../../ui/ArtSprites';
import type { V2BattleRefreshBlockReason, V2BattleSnapshot } from '../../battle/V2BattleTypes';
import { V2Button } from '../common/V2Button';
import { V2Panel } from '../common/V2Panel';

export interface RecruitPanelCallbacks {
    onRefresh: () => void;
    onChooseOffer: (index: number) => void;
    onSound?: (event: string) => void;
}

interface OfferCard {
    node: Node;
    bg: Graphics;
    icon: Node;
    title: ReturnType<typeof createLabel>;
    desc: ReturnType<typeof createLabel>;
    cost: ReturnType<typeof createLabel>;
    button: V2Button;
    lastType: string;
    lastEnabled: boolean | null;
}

const CARD_W = 220;
const CARD_H = 46;

function typeColor(typeId: string): { fill: string; border: string; text: string } {
    if (typeId === 'heavy') {
        return { fill: '#3a2208', border: '#fb923c', text: '#fed7aa' };
    }
    return { fill: '#0b2b4a', border: '#38bdf8', text: '#bae6fd' };
}

function refreshBlockText(s: V2BattleSnapshot): string {
    switch (s.refreshBlockReason) {
        case 'has-offers':
            return '已有选项';
        case 'pending-deployment':
            return '请先部署';
        case 'slots-full':
            return '部署位已满';
        case 'insufficient-energy':
            return '能量不足';
        case 'ended':
            return '本局结束';
        default:
            return '刷新选项';
    }
}

export class RecruitPanel {
    readonly panel: V2Panel;
    private readonly refreshButton: V2Button;
    private readonly cards: OfferCard[] = [];
    private readonly blockReasonLabel: ReturnType<typeof createLabel>;

    constructor(parent: Node, callbacks: RecruitPanelCallbacks) {
        this.panel = new V2Panel({
            name: 'RecruitPanel',
            parent,
            width: 250,
            height: 236,
            x: 348,
            y: 150,
            fill: '#0f1b33',
            border: '#334155',
            radius: 14,
            alpha: 242,
        });
        const node = this.panel.node;

        createLabel('V2RecruitTitle', node, '招募选项', 16, '#93c5fd', 110, 24, -62, 98, true);
        this.refreshButton = new V2Button({
            name: 'V2RefreshOffers',
            parent: node,
            text: '刷新',
            style: { width: 92, height: 28, fill: '#1e3a8a', border: '#3b82f6', fontSize: 12, radius: 8 },
            onClick: () => callbacks.onRefresh(),
            x: 70,
            y: 98,
            onSound: callbacks.onSound,
        });

        // 卡片底图复用 v1 skill_card_blue / skill_card_orange
        for (let i = 0; i < 3; i += 1) {
            const y = 56 - i * 54;
            const cardNode = createLabelCard(node, i, y, callbacks);
            this.cards.push(cardNode);
        }

        this.blockReasonLabel = createLabel('V2RecruitHint', node, '', 12, '#94a3b8', 216, 20, 0, -100, false);
    }

    update(s: V2BattleSnapshot): void {
        for (let i = 0; i < this.cards.length; i += 1) {
            const card = this.cards[i];
            const offer = s.offers[i];
            if (offer) {
                const name = offer.typeId === 'heavy' ? '重炮' : '连射';
                const desc = offer.typeId === 'heavy' ? '高伤 · 范围爆破' : '高频 · 快速射击';
                const enabled = s.canRecruit && s.energy >= offer.cost;
                if (card.lastType !== offer.typeId) {
                    card.lastType = offer.typeId;
                    card.title.string = `${name} Lv1`;
                    card.desc.string = desc;
                    const c = typeColor(offer.typeId);
                    drawPanel(card.bg, CARD_W, CARD_H, c.fill, c.border, 10, 2, 255);
                    card.title.color = toColor(c.text);
                    card.cost.color = toColor('#FFD54F');
                }
                if (card.cost.string !== `${offer.cost} 能量`) {
                    card.cost.string = `${offer.cost} 能量`;
                }
                if (card.lastEnabled !== enabled) {
                    card.lastEnabled = enabled;
                    card.button.setEnabled(enabled);
                }
                card.node.active = true;
            } else {
                card.node.active = i === 0;
                if (i === 0) {
                    const text = s.pendingDeploymentUid ? '请点击空槽部署' : s.canRefreshOffers ? '点击刷新生成选项' : `无招募选项（${refreshBlockText(s)}）`;
                    if (card.title.string !== text) {
                        card.title.string = text;
                        card.desc.string = '';
                        card.cost.string = '';
                        if (card.bg.fillColor) {
                            drawPanel(card.bg, CARD_W, CARD_H, '#111827', '#334155', 10, 2, 210);
                            card.title.color = toColor('#94a3b8');
                        }
                    }
                }
            }
        }

        const canRefresh = s.canRefreshOffers;
        this.refreshButton.setEnabled(canRefresh);
        this.refreshButton.setFill(canRefresh ? '#1e3a8a' : '#374151', canRefresh ? '#3b82f6' : '#4b5563');
        this.refreshButton.setText(refreshBlockText(s));

        const hint = s.energy < Math.min(...(s.offers.length > 0 ? s.offers.map((o) => o.cost) : [30]))
            ? `能量不足（还差 ${Math.max(0, 30 - s.energy)}）`
            : s.pendingDeploymentUid
              ? '请点击高亮空槽完成部署'
              : s.offers.length > 0
                ? '选择一张卡片招募'
                : '';
        if (this.blockReasonLabel.string !== hint) {
            this.blockReasonLabel.string = hint;
        }
    }

    setVisible(visible: boolean): void {
        this.panel.setVisible(visible);
    }

    destroy(): void {
        this.panel.destroy();
    }
}

function createLabelCard(parent: Node, index: number, y: number, callbacks: RecruitPanelCallbacks): OfferCard {
    const node = createGraphicsNodeRoot(parent, index, y);
    const bg = node.getComponent(Graphics) as Graphics;
    drawPanel(bg, CARD_W, CARD_H, '#111827', '#334155', 10, 2, 210);

    // 卡片底图（复用 v1 skill_card；由 update 时按类型切换 blue/orange，这里仅作占位）
    const art = addArtSprite(node, `OfferCardArt_${index}`, 'textures/ui/panels/skill_card_blue', {
        width: CARD_W,
        height: CARD_H,
        opacity: 60,
        behindChildren: true,
    });
    void art;
    const icon = addArtSprite(node, `OfferIcon_${index}`, 'textures/towers/tower_basic', {
        width: 30,
        height: 30,
        x: -92,
        y: 0,
        behindChildren: true,
    });
    const iconNode = icon?.node ?? createGraphicsNode('OfferIconPlaceholder', node, 1, 1, -92, 0).node;

    const title = createLabel(`OfferTitle_${index}`, node, '', 15, '#FFFFFF', 110, 20, -22, 9, true);
    const desc = createLabel(`OfferDesc_${index}`, node, '', 11, '#94a3b8', 110, 16, -22, -10, false);
    const cost = createLabel(`OfferCost_${index}`, node, '', 14, '#FFD54F', 78, 20, 66, 0, true);

    const button = new V2Button({
        name: `V2Offer_${index}`,
        parent: node,
        text: '招募',
        style: { width: 58, height: 30, fill: '#1e3a8a', border: '#3b82f6', fontSize: 13, radius: 8 },
        onClick: () => callbacks.onChooseOffer(index),
        x: 82,
        y: 0,
        onSound: callbacks.onSound,
    });

    return { node, bg, icon: iconNode, title, desc, cost, button, lastType: '', lastEnabled: null };
}

function createGraphicsNodeRoot(parent: Node, index: number, y: number): Node {
    const g = createGraphicsNode(`V2OfferCard_${index}`, parent, CARD_W, CARD_H, 0, y);
    return g.node;
}
