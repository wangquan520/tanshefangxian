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
    onSound?: (event: string) => void;
}

export class ResultPanel {
    readonly node: Node;
    private readonly bgGraphics: ReturnType<typeof createGraphicsNode>;
    private readonly bannerArt: Node | null;
    private readonly titleLabel: ReturnType<typeof createLabel>;
    private readonly starsLabel: ReturnType<typeof createLabel>;
    private readonly statsLabel: ReturnType<typeof createLabel>;
    private readonly rewardLabel: ReturnType<typeof createLabel>;
    private readonly backButton: V2Button;
    private lastKey = '';
    private readonly callbacks: ResultPanelCallbacks;

    constructor(parent: Node, callbacks: ResultPanelCallbacks) {
        this.callbacks = callbacks;
        this.node = createUINode('V2ResultPanel', parent, 500, 360, 0, 6);
        this.bgGraphics = createGraphicsNode('V2ResultBg', this.node, 500, 360, 0, 0);
        drawPanel(this.bgGraphics, 500, 360, '#0f172a', '#60a5fa', 22, 3, 252);

        const banner = addArtSprite(this.node, 'V2ResultBanner', 'textures/ui/panels/victory_banner_gold', {
            width: 460,
            height: 86,
            x: 0,
            y: 132,
            opacity: 210,
            behindChildren: true,
        });
        this.bannerArt = banner?.node ?? null;
        addArtSprite(this.node, 'V2ResultStarsArt', 'textures/ui/flow/level_complete_stars', {
            width: 200,
            height: 54,
            x: 0,
            y: 62,
            opacity: 230,
            behindChildren: true,
        });

        createLabel('V2ResultHeader', this.node, '战斗结算', 15, '#93c5fd', 200, 22, 0, 166, true);
        this.titleLabel = createLabel('V2ResultTitle', this.node, '胜利', 40, '#ffffff', 380, 52, 0, 126, true);
        this.starsLabel = createLabel('V2ResultStars', this.node, '', 30, '#FFD54F', 300, 40, 0, 68, true);
        this.statsLabel = createLabel('V2ResultStats', this.node, '', 17, '#cbd5e1', 440, 64, 0, -4, false);
        this.rewardLabel = createLabel('V2ResultReward', this.node, '', 19, '#FFD54F', 440, 30, 0, -56, true);
        this.backButton = new V2Button({
            name: 'V2ResultBackButton',
            parent: this.node,
            text: '返回关卡选择',
            style: { width: 250, height: 52, fill: '#2F80ED', fillPressed: '#4A9BFF', border: '#8CCBFF', fontSize: 21 },
            onClick: () => callbacks.onBackToLevelSelect(),
            x: 0,
            y: -126,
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
    update(result: V2BattleResult | null): { becameVisible: boolean; victory: boolean } {
        if (!result) {
            this.setVisible(false);
            this.lastKey = '';
            return { becameVisible: false, victory: false };
        }
        const key = `${result.levelId}:${result.victory}:${result.stars}:${result.kills}:${result.leaks}:${result.rewardCoins}:${result.saved}:${result.saveError ?? ''}`;
        const becameVisible = this.node.active === false || this.lastKey === '';
        if (this.lastKey !== key) {
            this.lastKey = key;
            this.setVisible(true);
            this.applyResult(result);
        } else if (this.node.active === false) {
            this.setVisible(true);
        }
        return { becameVisible, victory: result.victory };
    }

    private applyResult(r: V2BattleResult): void {
        // 底图与横幅随胜负切换
        drawPanel(this.bgGraphics, 500, 360, '#0f172a', r.victory ? '#fbbf24' : '#ef4444', 22, 3, 252);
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
        if (r.victory) {
            if (r.saved) {
                this.rewardLabel.string = `获得金币 +${r.rewardCoins}${r.firstClearRewardGranted ? '（含首通奖励）' : ''}`;
                this.rewardLabel.color = toColor('#FFD54F');
            } else {
                this.rewardLabel.string = `奖励保存失败${r.saveError ? `（${r.saveError}）` : ''}`;
                this.rewardLabel.color = toColor('#fca5a5');
            }
        } else {
            this.rewardLabel.string = '失败不发放通关奖励';
            this.rewardLabel.color = toColor('#fca5a5');
        }
        if (this.bannerArt) {
            const tintComp = this.bannerArt.getComponent('cc.Sprite') as { color?: unknown } | null;
            if (tintComp) {
                tintComp.color = toColor(r.victory ? '#ffd966' : '#ef4444');
            }
        }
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
