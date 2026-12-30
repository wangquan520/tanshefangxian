/**
 * ResultPanel —— G3 结算面板（胜负横幅 + 星级 + 统计 + 奖励 + 返回关卡选择）。
 * 只显示 V2BattleResult；存档失败时明确提示，不显示已保存假象。
 */

import type { Node } from 'cc';
import { createGraphicsNode, createLabel, createUINode, drawPanel, toColor } from '../../../ui/uiWidgets';
import { addArtSprite } from '../../../ui/ArtSprites';
import type { V2BattleResult } from '../../battle/V2BattleTypes';
import { formatBattleResultSummary, starsLabel } from '../../battle/V2BattleResult';
import { V2Button } from '../common/V2Button';

export interface ResultPanelCallbacks {
    onBackToLevelSelect: () => void;
    /** G4：胜利后看广告领取额外金币（基础奖励 50%） */
    onWatchGoldAd?: () => void;
    /** G4：失败后看广告复活 */
    onWatchReviveAd?: () => void;
    /** G4：失败后放弃复活（按失败结算） */
    onGiveUpRevive?: () => void;
    onSound?: (event: string) => void;
}

/** 结算面板显示的广告/复活可用性状态 */
export interface ResultPanelAdState {
    /** 胜利：是否可看广告领额外金币 & 已否领取 & 预览额外金币 */
    canGoldDouble: boolean;
    goldDoubleClaimed: boolean;
    goldDoubleBonus: number;
    /** 失败：是否处于等待复活决策（enableReviveFlow 且尚未结算） */
    awaitingRevive: boolean;
    reviveUsed: boolean;
}

export class ResultPanel {
    readonly node: Node;
    private readonly bgGraphics: ReturnType<typeof createGraphicsNode>;
    private readonly bannerArt: Node | null;
    private readonly titleLabel: ReturnType<typeof createLabel>;
    private readonly starsLabel: ReturnType<typeof createLabel>;
    private readonly statsLabel: ReturnType<typeof createLabel>;
    private readonly rewardLabel: ReturnType<typeof createLabel>;
    private readonly adHintLabel: ReturnType<typeof createLabel>;
    private readonly backButton: V2Button;
    private readonly goldAdButton: V2Button;
    private readonly reviveAdButton: V2Button;
    private readonly giveUpButton: V2Button;
    private lastKey = '';
    private readonly callbacks: ResultPanelCallbacks;
    private lastAdKey = '';

    constructor(parent: Node, callbacks: ResultPanelCallbacks) {
        this.callbacks = callbacks;
        this.node = createUINode('V2ResultPanel', parent, 500, 420, 0, 6);
        this.bgGraphics = createGraphicsNode('V2ResultBg', this.node, 500, 420, 0, 0);
        drawPanel(this.bgGraphics, 500, 420, '#0f172a', '#60a5fa', 22, 3, 252);

        const banner = addArtSprite(this.node, 'V2ResultBanner', 'textures/ui/panels/victory_banner_gold', {
            width: 460,
            height: 86,
            x: 0,
            y: 160,
            opacity: 210,
            behindChildren: true,
        });
        this.bannerArt = banner?.node ?? null;
        addArtSprite(this.node, 'V2ResultStarsArt', 'textures/ui/flow/level_complete_stars', {
            width: 200,
            height: 54,
            x: 0,
            y: 92,
            opacity: 230,
            behindChildren: true,
        });

        createLabel('V2ResultHeader', this.node, '战斗结算', 15, '#93c5fd', 200, 22, 0, 196, true);
        this.titleLabel = createLabel('V2ResultTitle', this.node, '胜利', 40, '#ffffff', 380, 52, 0, 154, true);
        this.starsLabel = createLabel('V2ResultStars', this.node, '', 30, '#FFD54F', 300, 40, 0, 96, true);
        this.statsLabel = createLabel('V2ResultStats', this.node, '', 17, '#cbd5e1', 440, 64, 0, 30, false);
        this.rewardLabel = createLabel('V2ResultReward', this.node, '', 19, '#FFD54F', 440, 30, 0, -28, true);
        this.adHintLabel = createLabel('V2ResultAdHint', this.node, '', 13, '#94a3b8', 440, 22, 0, -58, false);

        this.goldAdButton = new V2Button({
            name: 'V2ResultGoldAdButton',
            parent: this.node,
            text: '看广告 额外金币 +50%',
            style: { width: 250, height: 44, fill: '#b45309', fillPressed: '#d97706', border: '#fbbf24', fontSize: 17 },
            onClick: () => callbacks.onWatchGoldAd?.(),
            x: 0,
            y: -96,
            onSound: callbacks.onSound,
        });
        this.reviveAdButton = new V2Button({
            name: 'V2ResultReviveButton',
            parent: this.node,
            text: '看广告 复活并继续',
            style: { width: 250, height: 44, fill: '#166534', fillPressed: '#15803d', border: '#4ade80', fontSize: 17 },
            onClick: () => callbacks.onWatchReviveAd?.(),
            x: 0,
            y: -96,
            onSound: callbacks.onSound,
        });
        this.giveUpButton = new V2Button({
            name: 'V2ResultGiveUpButton',
            parent: this.node,
            text: '放弃复活 · 结束本局',
            style: { width: 180, height: 36, fill: '#374151', fillPressed: '#4b5563', border: '#9ca3af', fontSize: 14 },
            onClick: () => callbacks.onGiveUpRevive?.(),
            x: 0,
            y: -144,
            onSound: callbacks.onSound,
        });
        this.backButton = new V2Button({
            name: 'V2ResultBackButton',
            parent: this.node,
            text: '返回关卡选择',
            style: { width: 220, height: 46, fill: '#2F80ED', fillPressed: '#4A9BFF', border: '#8CCBFF', fontSize: 19 },
            onClick: () => callbacks.onBackToLevelSelect(),
            x: 0,
            y: -186,
            onSound: callbacks.onSound,
        });
        // 保留与 G2 相同的节点名，便于验收脚本读取
        this.node.name = 'V2ResultPanel';
        this.setVisible(false);
    }

    /**
     * @param result 结算结果；null 时隐藏
     * @returns 是否在本帧从隐藏变为显示（用于触发一次胜利/失败音效）
     */
    update(result: V2BattleResult | null, adState?: ResultPanelAdState): { becameVisible: boolean; victory: boolean } {
        if (!result) {
            this.setVisible(false);
            this.lastKey = '';
            this.lastAdKey = '';
            return { becameVisible: false, victory: false };
        }
        const key = `${result.levelId}:${result.victory}:${result.stars}:${result.kills}:${result.leaks}:${result.rewardCoins}:${result.saved}:${result.saveError ?? ''}:${adState ? JSON.stringify(adState) : ''}`;
        const becameVisible = this.node.active === false || this.lastKey === '';
        if (this.lastKey !== key) {
            this.lastKey = key;
            this.setVisible(true);
            this.applyResult(result, adState);
        } else if (this.node.active === false) {
            this.setVisible(true);
        }
        this.applyAdState(result, adState);
        return { becameVisible, victory: result.victory };
    }

    private applyResult(r: V2BattleResult, _adState?: ResultPanelAdState): void {
        // 底图与横幅随胜负切换
        drawPanel(this.bgGraphics, 500, 420, '#0f172a', r.victory ? '#fbbf24' : '#ef4444', 22, 3, 252);
        this.titleLabel.string = r.victory ? '胜利' : '失败';
        this.titleLabel.color = toColor(r.victory ? '#fde68a' : '#fecaca');
        this.starsLabel.string = r.victory ? starsLabel(r.stars) : '☆☆☆';
        const summary = formatBattleResultSummary(r);
        void summary;
        const lines = [
            `第 ${r.levelOrder} 关 · 击杀 ${r.kills} · 漏怪 ${r.leaks}`,
            `到达第 ${r.waveReached}/${r.waveCount} 波 · 剩余生命 ${r.livesRemaining}/${r.maxLives}`,
            `耗时 ${r.durationSec.toFixed(1)}s · Boss ${r.bossDefeated ? '已击败' : '未击败'}`,
        ];
        this.statsLabel.string = lines.join('\n');
        this.refreshRewardText(r);
        if (this.bannerArt) {
            const tintComp = this.bannerArt.getComponent('cc.Sprite') as { color?: unknown } | null;
            if (tintComp) {
                tintComp.color = toColor(r.victory ? '#ffd966' : '#ef4444');
            }
        }
    }

    private refreshRewardText(r: V2BattleResult): void {
        if (r.victory) {
            if (r.saved) {
                const adPart = r.adGoldBonusCoins && r.adGoldBonusCoins > 0 ? `（含广告额外 +${r.adGoldBonusCoins}）` : '';
                this.rewardLabel.string = `获得金币 +${r.rewardCoins}${r.firstClearRewardGranted ? '（含首通奖励）' : ''}${adPart}`;
                this.rewardLabel.color = toColor('#FFD54F');
            } else {
                this.rewardLabel.string = `奖励保存失败${r.saveError ? `（${r.saveError}）` : ''}`;
                this.rewardLabel.color = toColor('#fca5a5');
            }
        } else {
            this.rewardLabel.string = '失败不发放通关奖励';
            this.rewardLabel.color = toColor('#fca5a5');
        }
    }

    private applyAdState(r: V2BattleResult, adState?: ResultPanelAdState): void {
        const canGold = r.victory && adState?.canGoldDouble === true;
        const goldClaimed = adState?.goldDoubleClaimed === true;
        const awaiting = !r.victory && adState?.awaitingRevive === true;
        this.goldAdButton.setVisible(r.victory && adState !== undefined && !goldClaimed);
        this.goldAdButton.setEnabled(canGold);
        this.reviveAdButton.setVisible(awaiting);
        this.giveUpButton.setVisible(awaiting);
        this.reviveAdButton.setEnabled(awaiting);
        this.giveUpButton.setEnabled(awaiting);
        this.backButton.setVisible(!awaiting && !(r.victory && adState !== undefined && !goldClaimed));
        // 等待复活时隐藏返回按钮；胜利结算有广告按钮时，返回按钮移动到下方更小位置
        if (r.victory && adState !== undefined && !goldClaimed) {
            this.backButton.setVisible(true);
            this.backButton.node.setPosition(0, -148);
            this.goldAdButton.node.setPosition(0, -96);
            this.adHintLabel.node.setPosition(0, -58);
        } else {
            this.backButton.node.setPosition(0, -96);
            this.adHintLabel.node.setPosition(0, -58);
        }
        if (adState) {
            const hint = r.victory
                ? goldClaimed
                    ? `已领取广告额外金币 +${r.adGoldBonusCoins ?? adState.goldDoubleBonus}`
                    : canGold
                      ? `看广告可额外获得 ${adState.goldDoubleBonus} 金币（基础奖励 50%）`
                      : r.saved
                        ? ''
                        : '奖励保存失败，暂不可领取广告奖励'
                : awaiting
                  ? '可选择看广告复活一次（恢复 2 生命，从当前波次继续），或放弃结束本局'
                  : '';
            if (this.adHintLabel.string !== hint) {
                this.adHintLabel.string = hint;
            }
        }
    }

    /** 广告状态变化时强制刷新奖励文案（金币翻倍到账等） */
    refreshForAd(result: V2BattleResult, adState?: ResultPanelAdState): void {
        this.refreshRewardText(result);
        this.applyAdState(result, adState);
        this.lastKey = '';
    }

    setVisible(visible: boolean): void {
        if (this.node.active !== visible) {
            this.node.active = visible;
        }
        if (visible) {
            // 结算面板置顶
            if (this.node.parent) {
                this.node.setSiblingIndex(this.node.parent.children.length);
            }
        }
    }

    isVisible(): boolean {
        return this.node.active;
    }

    getBackButtonNode(): Node {
        return this.backButton.node;
    }

    destroy(): void {
        if (this.node && this.node.isValid !== false) {
            this.node.destroy();
        }
    }
}
