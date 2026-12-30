/**
 * SkillUI —— 技能三选一覆盖层（sign.md 4.2 / 9.2 / 10.2 ui/SkillUI.ts）
 *
 * 显示时机：BattleSimulation.phase === 'skill_select'（status === 'skill_select'），
 * 由 shouldOfferSkillChoice 在每完成 2 波（第 2/4/6/8 波后，且非最后一波）触发。
 *  - 半透明遮罩尽量少遮挡战场（不铺满全屏纯色，面板集中在中间）；
 *  - 3 张技能卡片：名称、稀有度（common 蓝 / rare 紫 / epic 金，含稀有度文案）、方向标签、描述、最高等级；
 *  - 整张卡片可点击（带按下缩放/高亮反馈），点击调用 onPickSkill(skillId)（由 GameManager 转发到 sim.applySkill）；
 *  - 非 skill_select 阶段隐藏（GameManager 每帧 syncChoices(state.phase, state.pendingSkillChoices) 控制）；
 *  - 刷新技能广告按钮：第一版不提供（BattleSimulation 没有重抽候选的公开 API；adAvailable 恒为 false 时隐藏）。
 *    若后续 adAvailable=true 且传入 onRefreshSkills，则显示按钮并走激励视频流程。
 *
 * 布局：纵向坐标来自 BattleViewHelpers.SKILL_CARD_LAYOUT（测试校验色带/名称/分隔线/描述/等级/按钮互不重叠）。
 */

import { _decorator, Color, Component, EventTouch, Graphics, Label, Node } from 'cc';
import type { BattlePhase } from '../battle/BattleSimulation';
import type { SkillDef } from '../skill/SkillConfig';
import {
    DESIGN_HEIGHT,
    DESIGN_WIDTH,
    SKILL_CARD_LAYOUT,
    skillChoiceHintText,
    toSkillCardData,
    type SkillCardData,
} from '../core/BattleViewHelpers';
import {
    clearChildren,
    createButton,
    createGraphicsNode,
    createLabel,
    createUINode,
    drawPanel,
    toColor,
    wrapText,
    type UIButton,
} from './uiWidgets';
import { addArtSprite } from './ArtSprites';
import { getSkillIconPath } from './SkillIcons';

const { ccclass } = _decorator;

export interface SkillUICallbacks {
    onPickSkill: (skillId: string) => void;
    /** 可选：激励视频刷新（仅当广告位已配置时显示按钮） */
    onRefreshSkills?: () => void;
}

const CARD_W = SKILL_CARD_LAYOUT.width;
const CARD_H = SKILL_CARD_LAYOUT.height;
const CARD_GAP = 18;

@ccclass('SkillUI')
export class SkillUI extends Component {
    private callbacks: SkillUICallbacks | null = null;
    private built = false;
    private visible = false;

    private overlay: Node | null = null;
    private cardsHost: Node | null = null;
    private refreshBtn: UIButton | null = null;

    /** 当前展示的候选（用于避免重复重建） */
    private currentIds = '';

    init(callbacks: SkillUICallbacks, adAvailable: boolean): void {
        this.callbacks = callbacks;
        if (this.built) {
            return;
        }
        this.built = true;

        const overlay = createUINode('SkillOverlay', this.node, DESIGN_WIDTH, DESIGN_HEIGHT);
        overlay.setPosition(0, 0, 0);
        this.overlay = overlay;

        // 半透明遮罩（不完全遮挡战场，透明度较低）
        const dim = createGraphicsNode('SkillDim', overlay, DESIGN_WIDTH, DESIGN_HEIGHT);
        dim.fillColor = new Color(4, 10, 24, 120);
        dim.rect(-DESIGN_WIDTH / 2, -DESIGN_HEIGHT / 2, DESIGN_WIDTH, DESIGN_HEIGHT);
        dim.fill();
        // 拦截触摸，防止穿透到战场反射镜
        overlay.on(Node.EventType.TOUCH_START, (ev: { propagationStopped?: boolean }) => {
            if (ev) {
                ev.propagationStopped = true;
            }
        });
        overlay.on(Node.EventType.TOUCH_END, (ev: { propagationStopped?: boolean }) => {
            if (ev) {
                ev.propagationStopped = true;
            }
        });

        const panelW = CARD_W * 3 + CARD_GAP * 2 + 48;
        const panelH = CARD_H + 132;
        const panelBg = createGraphicsNode('SkillPanelBg', overlay, panelW, panelH, 0, 0);
        drawPanel(panelBg, panelW, panelH, '#0E2038', '#5AA9E6', 20, 3, 238);

        // 标题盒 [156, 204]；副标题盒 [124, 152]（间距 4）；卡片顶 132（间距 8），互不重叠
        createLabel('SkillTitle', overlay, '选择一项强化', 32, '#FFFFFF', panelW - 40, 48, 0, panelH / 2 - 36, true);
        createLabel(
            'SkillSubTitle',
            overlay,
            skillChoiceHintText(),
            18,
            '#9FD8FF',
            panelW - 40,
            28,
            0,
            panelH / 2 - 78,
            false,
        );

        this.cardsHost = createUINode('SkillCards', overlay, panelW, CARD_H, 0, -18);

        // 广告刷新按钮（仅当广告位已配置时显示；第一版 GameManager 传 adAvailable=false）
        if (adAvailable && callbacks.onRefreshSkills) {
            this.refreshBtn = createButton(
                'SkillRefreshButton',
                overlay,
                '看广告刷新技能',
                { width: 240, height: 44, fill: '#B7791F', fillPressed: '#D69E2E', border: '#F6E05E', fontSize: 20 },
                () => this.callbacks?.onRefreshSkills?.(),
                0,
                -panelH / 2 - 36,
            );
        }

        this.overlay.active = false;
        this.visible = false;
    }

    /** 每帧由 GameManager 调用：根据阶段与候选列表显示/隐藏并重建卡片 */
    syncChoices(phase: BattlePhase, choices: readonly SkillDef[]): void {
        const shouldShow = phase === 'skill_select' && choices.length > 0;
        if (!shouldShow) {
            if (this.visible && this.overlay) {
                this.overlay.active = false;
                this.visible = false;
                this.currentIds = '';
            }
            return;
        }
        const ids = choices.map((c) => c.id).join(',');
        if (this.visible && ids === this.currentIds) {
            return;
        }
        this.currentIds = ids;
        this.visible = true;
        if (this.overlay) {
            this.overlay.active = true;
        }
        this.rebuildCards(choices);
    }

    private rebuildCards(choices: readonly SkillDef[]): void {
        const host = this.cardsHost;
        if (!host) {
            return;
        }
        clearChildren(host);
        const n = choices.length;
        const totalW = n * CARD_W + Math.max(0, n - 1) * CARD_GAP;
        for (let i = 0; i < n; i++) {
            const data = toSkillCardData(choices[i]);
            const x = -totalW / 2 + CARD_W / 2 + i * (CARD_W + CARD_GAP);
            this.buildCard(host, data, x);
        }
    }

    private buildCard(host: Node, data: SkillCardData, x: number): void {
        const L = SKILL_CARD_LAYOUT;
        const card = createUINode(`SkillCard_${data.id}`, host, CARD_W, CARD_H, x, 0);
        const rarityColor = toColor(data.rarityColor);
        const borderColor = toColor(data.rarityColor);

        const bg = card.addComponent(Graphics);
        drawPanel(bg, CARD_W, CARD_H, '#132A50', data.rarityColor, 16, 4, 255);
        const cardArtPath = data.rarity === 'epic'
            ? 'textures/ui/panels/skill_card_purple'
            : data.rarity === 'rare'
                ? 'textures/ui/panels/skill_card_orange'
                : 'textures/ui/panels/skill_card_blue';
        addArtSprite(card, 'SkillCardArt', cardArtPath, {
            width: CARD_W,
            height: CARD_H,
            cover: true,
        });

        // 顶部稀有度色带
        const band = createGraphicsNode('RarityBand', card, CARD_W - 24, L.bandH, 0, L.bandY);
        band.fillColor = new Color(rarityColor.r, rarityColor.g, rarityColor.b, 220);
        band.roundRect(-(CARD_W - 24) / 2, -L.bandH / 2, CARD_W - 24, L.bandH, 10);
        band.fill();
        createLabel('RarityLabel', card, `${data.rarityLabel} · ${data.direction}`, 18, '#FFFFFF', CARD_W - 40, 30, 0, L.bandY, true);

        // 技能图标 + 名称（名称右移，给左侧图标留位；不改变稀有度/描述/按钮坐标）
        addArtSprite(card, 'SkillIcon', getSkillIconPath(data.id), {
            width: 44,
            height: 44,
            x: -CARD_W / 2 + 48,
            y: L.nameY,
            cover: true,
        });
        createLabel('SkillName', card, data.name, 28, '#FFFFFF', CARD_W - 96, L.nameH, 22, L.nameY, true);

        // 分隔线（y=24，高 2 → 覆盖 [23, 25]；名称盒底部 58-22=36，描述盒顶部 -26+42=16，均不相交）
        const line = createGraphicsNode('SkillLine', card, CARD_W - 40, L.dividerH, 0, L.dividerY);
        line.fillColor = new Color(borderColor.r, borderColor.g, borderColor.b, 160);
        line.rect(-(CARD_W - 40) / 2, -L.dividerH / 2, CARD_W - 40, L.dividerH);
        line.fill();

        // 描述：盒中心 descY=-26，高 descH=84 → 覆盖 [-68, 16]；verticalAlign TOP 从盒顶 (16) 向下绘制，不压分隔线
        const desc = createLabel('SkillDesc', card, wrapText(data.desc, 11), 18, '#CFE8FF', CARD_W - 36, L.descH, 0, L.descY, false);
        desc.lineHeight = 24;
        desc.overflow = Label.Overflow.SHRINK;
        desc.verticalAlign = Label.VerticalAlign.TOP;

        // 等级提示：盒中心 levelY=-86，高 levelH=24 → 覆盖 [-98, -74]；描述盒底部 -68，间隔 6
        createLabel('SkillLevel', card, data.levelText, 16, '#8FB8DD', CARD_W - 40, L.levelH, 0, L.levelY, false);

        // 「选择」按钮：中心 buttonY=-124、高 buttonH=42 → 覆盖 [-145, -103]；等级盒底部 -98，间隔 5；按钮底 -145 在卡片内 (-150)
        // 按下态用深色（#1B3A66）保持白字对比度，避免白底白字
        createButton(
            'SkillPickBtn',
            card,
            '选择',
            {
                width: CARD_W - 44,
                height: L.buttonH,
                fill: data.rarityColor,
                fillPressed: '#1B3A66',
                border: '#FFFFFF',
                // 文字统一用深色，保证 epic 金色等亮色底上的可读性
                textColor: data.rarity === 'epic' ? '#3A2400' : '#FFFFFF',
                fontSize: 22,
                artPath: 'textures/ui/panels/button_primary_blue',
            },
            () => this.callbacks?.onPickSkill(data.id),
            0,
            L.buttonY,
        );

        // m6：整张卡片也可点击（按钮以外的区域），点击带按下缩放/高亮反馈。
        // 按钮自身在 TOUCH_START/END 中会 stopPropagation，因此点按钮时卡片不会收到这两个事件，避免重复触发。
        let pressed = false;
        const setCardPressed = (p: boolean): void => {
            if (pressed === p) {
                return;
            }
            pressed = p;
            const s = p ? 0.96 : 1;
            card.setScale(s, s, 1);
            drawPanel(bg, CARD_W, CARD_H, p ? '#1C3F72' : '#132A50', data.rarityColor, 16, 4, 255);
        };
        card.on(Node.EventType.TOUCH_START, () => setCardPressed(true));
        card.on(Node.EventType.TOUCH_CANCEL, () => setCardPressed(false));
        card.on(Node.EventType.TOUCH_END, (ev: EventTouch) => {
            const wasPressed = pressed;
            setCardPressed(false);
            if (ev) {
                (ev as unknown as { propagationStopped?: boolean }).propagationStopped = true;
            }
            if (wasPressed) {
                this.callbacks?.onPickSkill(data.id);
            }
        });
    }
}

export default SkillUI;
