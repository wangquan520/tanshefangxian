/**
 * V2BattleHUD —— G3 战斗顶部 HUD 组件（只负责显示）。
 *
 * 显示：关卡名/波次 x/8/BOSS 标记、基地生命（进度条）、击杀/漏怪、能量、战斗金币、BOSS 状态。
 * 数据全部来自 V2BattleSnapshot。
 */

import type { Node } from 'cc';
import { createGraphicsNode, createLabel, drawPanel } from '../../../ui/uiWidgets';
import { addArtSprite } from '../../../ui/ArtSprites';
import type { V2BattleSnapshot } from '../../battle/V2BattleTypes';
import { V2ProgressBar } from '../common/V2ProgressBar';

export class V2BattleHUD {
    readonly node: Node;
    private readonly levelLabel: ReturnType<typeof createLabel>;
    private readonly waveLabel: ReturnType<typeof createLabel>;
    private readonly lifeLabel: ReturnType<typeof createLabel>;
    private readonly killLabel: ReturnType<typeof createLabel>;
    private readonly energyLabel: ReturnType<typeof createLabel>;
    private readonly goldLabel: ReturnType<typeof createLabel>;
    private readonly bossLabel: ReturnType<typeof createLabel>;
    private readonly lifeBar: V2ProgressBar;

    constructor(parent: Node) {
        const panel = createGraphicsNode('TopHudPanel', parent, 924, 58, 0, 290);
        drawPanel(panel, 924, 58, '#0f1b33', '#334155', 14, 2, 240);
        this.node = panel.node;

        addArtSprite(this.node, 'HudCoinIcon', 'textures/ui/icons/icon_coin', { width: 24, height: 24, x: 272, y: 0 });
        addArtSprite(this.node, 'HudHeartIcon', 'textures/ui/icons/icon_heart', { width: 22, height: 22, x: -262, y: 0 });

        this.levelLabel = createLabel('V2BattleLevelName', this.node, '关卡', 15, '#93c5fd', 130, 22, -394, 12, true);
        this.waveLabel = createLabel('V2BattleWave', this.node, '波次 0/8', 18, '#e5e7eb', 150, 24, -394, -12, true);
        this.lifeLabel = createLabel('V2BattleLife', this.node, '生命 5/5', 15, '#fecaca', 100, 22, -205, 12, true);
        this.lifeBar = new V2ProgressBar({
            name: 'V2BattleLifeBar',
            parent: this.node,
            width: 104,
            height: 12,
            x: -205,
            y: -12,
            fillColor: '#ef4444',
            lowColor: '#ef4444',
        });
        this.killLabel = createLabel('V2BattleKill', this.node, '击杀 0 漏怪 0', 16, '#bbf7d0', 170, 24, -40, 0, true);
        addArtSprite(this.node, 'HudEnergyIcon', 'textures/ui/icons/icon_gem', { width: 22, height: 22, x: 106, y: 0 });
        this.energyLabel = createLabel('V2BattleEnergy', this.node, '能量 120', 17, '#fde68a', 110, 24, 172, 0, true);
        this.goldLabel = createLabel('V2BattleGold', this.node, '金币 0', 16, '#FFD54F', 90, 24, 302, 0, true);
        this.bossLabel = createLabel('V2BattleBoss', this.node, '', 15, '#f87171', 130, 24, 394, 0, true);
    }

    update(s: V2BattleSnapshot): void {
        const set = (label: ReturnType<typeof createLabel>, text: string): void => {
            if (label.string !== text) {
                label.string = text;
            }
        };
        set(this.levelLabel, `第 ${s.levelOrder} 关 · ${s.levelName}`);
        set(this.waveLabel, `波次 ${s.waveIndex}/${s.waveCount}${s.isBossWave ? ' · BOSS' : ''}`);
        set(this.lifeLabel, `生命 ${s.lives}/${s.maxLives}`);
        this.lifeBar.setRatio(s.maxLives > 0 ? s.lives / s.maxLives : 0);
        set(this.killLabel, `击杀 ${s.kills} · 漏怪 ${s.leaks}`);
        set(this.energyLabel, `能量 ${s.energy}`);
        set(this.goldLabel, `金币 ${s.battleGold}`);
        set(
            this.bossLabel,
            s.isBossAlive ? 'BOSS 出现！' : s.isBossWave && s.waveIndex > 0 && !s.isBossAlive ? 'BOSS 已击败' : '',
        );
    }

    setVisible(visible: boolean): void {
        if (this.node.active !== visible) {
            this.node.active = visible;
        }
    }

    destroy(): void {
        this.lifeBar.destroy();
        if (this.node && this.node.isValid !== false) {
            this.node.destroy();
        }
    }
}
