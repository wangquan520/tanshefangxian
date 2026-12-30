/**
 * v2 正式关卡选择视图（G1）。
 *
 * 由 V2LevelSelectBootstrap 在 V2LevelSelect.scene 中创建。
 * 展示六关（序号/名称/主题/解锁状态/历史最高星级/首通奖励），支持：
 *  - 点击已解锁关卡：选中并在底部显示信息；
 *  - 点击未解锁关卡：显示锁定提示，不可选中；
 *  - 开始挑战：G1 只记录 V2RuntimeConfig 并显示“战斗系统将在后续版本（G2）接入”，
 *    不伪造战斗结果、不发放任何奖励；
 *  - 返回：回到 V2Main。
 *
 * 数据只从 V2AppRuntime（progression）读取；场景跳转只走 V2SceneNavigator。
 */

import { Color, Graphics, Node, UITransform } from 'cc';
import {
    clearChildren,
    createButton,
    createGraphicsNode,
    createLabel,
    createUINode,
    drawPanel,
    wrapText,
    type UIButton,
} from '../../ui/uiWidgets';
import { addArtSprite } from '../../ui/ArtSprites';
import { V2_DESIGN_HEIGHT, V2_DESIGN_WIDTH } from '../config/V2GameConfig';
import type { V2LevelSummaryView } from '../progression/V2Progression';
import { V2AppRuntime } from '../app/V2AppContext';
import { createCocosSceneLoader } from '../navigation/V2CocosSceneLoader';
import { V2SceneNavigator, type V2SceneLoader } from '../navigation/V2SceneNavigator';

export interface V2LevelSelectViewDeps {
    runtime?: V2AppRuntime;
    loader?: V2SceneLoader;
    seed?: number;
}

const W = V2_DESIGN_WIDTH;
const H = V2_DESIGN_HEIGHT;
const CARD_W = 270;
const CARD_H = 150;
const GAP_X = 20;
const GAP_Y = 16;

function starsText(stars: number): string {
    const s = Math.max(0, Math.min(3, Math.floor(stars)));
    return '★'.repeat(s) + '☆'.repeat(3 - s);
}

export class V2LevelSelectView {
    readonly root: Node;

    private readonly runtime: V2AppRuntime;
    private readonly navigator: V2SceneNavigator;

    private cardsHost: Node | null = null;
    private goldLabel: ReturnType<typeof createLabel> | null = null;
    private infoLabel: ReturnType<typeof createLabel> | null = null;
    private messageLabel: ReturnType<typeof createLabel> | null = null;
    private diffLabel: ReturnType<typeof createLabel> | null = null;
    private rewardLabel: ReturnType<typeof createLabel> | null = null;
    private startButton: UIButton | null = null;

    private selectedLevelId: string | null = null;
    private message = '请选择一个已解锁的关卡';

    constructor(parent: Node, deps?: V2LevelSelectViewDeps) {
        this.runtime = deps?.runtime ?? V2AppRuntime.getInstance();
        this.navigator = new V2SceneNavigator(
            this.runtime,
            deps?.loader ?? createCocosSceneLoader(),
            deps?.seed,
        );

        this.root = createUINode('V2LevelSelectRoot', parent, W, H, 0, 0);
        this.root.getComponent(UITransform)?.setContentSize(W, H);

        this.buildBackground();
        this.buildHeader();
        this.cardsHost = createUINode('V2LevelCards', this.root, W, 350, 0, 42);
        this.buildBottomBar();
        this.refresh();
    }

    start(): void {
        this.refresh();
    }

    getSelectedLevelId(): string | null {
        return this.selectedLevelId;
    }

    getMessage(): string {
        return this.message;
    }

    getRuntime(): V2AppRuntime {
        return this.runtime;
    }

    destroy(): void {
        if (this.root && this.root.isValid !== false) {
            this.root.destroy();
        }
    }

    // ------------------------------------------------------------------
    // 背景 / 头部 / 底部
    // ------------------------------------------------------------------

    private buildBackground(): void {
        const bg = createGraphicsNode('V2LevelSelectBg', this.root, W, H, 0, 0);
        bg.fillColor = new Color(8, 18, 40, 255);
        bg.rect(-W / 2, -H / 2, W, H);
        bg.fill();
        bg.strokeColor = new Color(40, 90, 150, 70);
        bg.lineWidth = 1;
        for (let x = -W / 2; x <= W / 2; x += 60) {
            bg.moveTo(x, -H / 2);
            bg.lineTo(x, H / 2);
        }
        for (let y = -H / 2; y <= H / 2; y += 60) {
            bg.moveTo(-W / 2, y);
            bg.lineTo(W / 2, y);
        }
        bg.stroke();

        addArtSprite(this.root, 'V2LevelSelectSplash', 'textures/startup/splash_background', {
            width: W,
            height: H,
            cover: true,
            behindChildren: true,
        });
        const dim = createGraphicsNode('V2LevelSelectDim', this.root, W, H, 0, 0);
        dim.fillColor = new Color(5, 13, 31, 178);
        dim.rect(-W / 2, -H / 2, W, H);
        dim.fill();
        bg.node.setSiblingIndex(0);
        dim.node.setSiblingIndex(1);
    }

    private buildHeader(): void {
        createLabel('V2LevelSelectTitle', this.root, '关卡选择', 44, '#E6F4FF', 420, 60, 0, 284, true);
        addArtSprite(this.root, 'V2LevelSelectGoldIcon', 'textures/ui/icons/icon_coin', {
            width: 30,
            height: 30,
            x: 268,
            y: 284,
            behindChildren: true,
        });
        this.goldLabel = createLabel('V2LevelSelectGold', this.root, '金币 0', 22, '#FFD54F', 180, 34, 360, 284, true);
    }

    private buildBottomBar(): void {
        this.infoLabel = createLabel('V2LevelInfo', this.root, '', 20, '#CFE8FF', 860, 32, 0, -168, false);
        this.messageLabel = createLabel('V2LevelMessage', this.root, '', 20, '#FDE68A', 860, 30, 0, -202, false);
        this.diffLabel = createLabel('V2LevelInfoDiff', this.root, '', 15, '#9FD8FF', 860, 22, 0, -230, false);
        this.rewardLabel = createLabel('V2LevelInfoReward', this.root, '', 15, '#FFD54F', 860, 22, 0, -254, false);

        this.startButton = createButton(
            'V2LevelStartButton',
            this.root,
            '开始挑战',
            {
                width: 280,
                height: 58,
                fill: '#2F80ED',
                fillPressed: '#4A9BFF',
                border: '#8CCBFF',
                fontSize: 26,
                fillDisabled: '#4A5568',
                textDisabled: '#A0AEC0',
            },
            () => this.handleStart(),
            140,
            -262,
        );
        createButton(
            'V2LevelBackButton',
            this.root,
            '返回主菜单',
            {
                width: 240,
                height: 58,
                fill: '#2B6CB0',
                fillPressed: '#3F8FCC',
                border: '#7FC4FF',
                fontSize: 24,
            },
            () => {
                if (this.navigator.isLoading()) {
                    return;
                }
                this.navigator.enterV2Main((result) => {
                    if (!result.ok) {
                        this.setMessage(result.message);
                    }
                });
            },
            -160,
            -262,
        );
    }

    // ------------------------------------------------------------------
    // 关卡卡片
    // ------------------------------------------------------------------

    private rebuildCards(): void {
        const host = this.cardsHost;
        if (!host) {
            return;
        }
        clearChildren(host);
        const levels = this.runtime.progression.getLevelSummaries();
        const cols = 3;
        const rows = Math.ceil(levels.length / cols);
        const totalW = cols * CARD_W + (cols - 1) * GAP_X;
        const totalH = rows * CARD_H + (rows - 1) * GAP_Y;
        for (let i = 0; i < levels.length; i++) {
            const col = i % cols;
            const row = Math.floor(i / cols);
            const x = -totalW / 2 + CARD_W / 2 + col * (CARD_W + GAP_X);
            const y = totalH / 2 - CARD_H / 2 - row * (CARD_H + GAP_Y);
            this.buildCard(host, levels[i], x, y);
        }
    }

    private buildCard(host: Node, level: V2LevelSummaryView, x: number, y: number): void {
        const card = createUINode(`V2LevelCard_${level.id}`, host, CARD_W, CARD_H, x, y);
        const bg = card.addComponent(Graphics);
        const locked = !level.unlocked;
        const selected = this.selectedLevelId === level.id;
        const fill = locked ? '#1A2230' : selected ? '#1E4B7A' : level.cleared ? '#14532D' : '#1E3A5F';
        const border = locked ? '#4A5568' : selected ? '#FFD54F' : level.cleared ? '#4ADE80' : '#5AA9E6';
        drawPanel(bg, CARD_W, CARD_H, fill, border, 14, selected ? 4 : 3, locked ? 190 : 255);

        const titleColor = locked ? '#7A869A' : '#FFFFFF';
        const subColor = locked ? '#6B778A' : '#CFE8FF';

        createLabel(`V2LevelNumber_${level.id}`, card, `第 ${level.order} 关`, 20, locked ? '#8A94A6' : '#8CCBFF', 200, 26, 0, 48, true);
        createLabel(`V2LevelName_${level.id}`, card, level.name, 24, titleColor, CARD_W - 24, 34, 0, 16, true);
        const descLabel = createLabel(
            `V2LevelTheme_${level.id}`,
            card,
            wrapText(level.theme, 11),
            15,
            subColor,
            CARD_W - 28,
            40,
            0,
            -20,
            false,
        );
        descLabel.lineHeight = 19;

        const statusText = locked
            ? '未解锁'
            : level.cleared
              ? `${starsText(level.stars)}  已通关`
              : `${starsText(level.stars)}  可挑战`;
        createLabel(
            `V2LevelStatus_${level.id}`,
            card,
            statusText,
            17,
            locked ? '#7A869A' : level.cleared ? '#4ADE80' : '#FFD54F',
            CARD_W - 20,
            26,
            0,
            -50,
            true,
        );

        if (locked) {
            createLabel(
                `V2LevelHint_${level.id}`,
                card,
                '通关上一关后解锁',
                14,
                '#6B778A',
                CARD_W - 24,
                22,
                0,
                -66,
                false,
            );
        } else {
            const claimText = level.firstClearClaimed
                ? '首通奖励已领取'
                : `首通奖励 ${level.firstClearReward} 金币`;
            createLabel(
                `V2LevelReward_${level.id}`,
                card,
                claimText,
                14,
                level.firstClearClaimed ? '#9CA3AF' : '#FFD54F',
                CARD_W - 24,
                22,
                0,
                -66,
                false,
            );
        }

        card.on(Node.EventType.TOUCH_END, () => this.handleCardClick(level));
    }

    private handleCardClick(level: V2LevelSummaryView): void {
        if (!level.unlocked) {
            this.setMessage(`第 ${level.order} 关尚未解锁：请先通关第 ${level.order - 1} 关`);
            return;
        }
        this.selectedLevelId = level.id;
        this.setMessage(`已选择：第 ${level.order} 关 · ${level.name}`);
        this.refresh();
    }

    // ------------------------------------------------------------------
    // 开始挑战 / 刷新
    // ------------------------------------------------------------------

    private handleStart(): void {
        const levelId = this.selectedLevelId;
        if (!levelId) {
            this.setMessage('请先选择一个已解锁的关卡');
            return;
        }
        if (this.navigator.isLoading()) {
            return;
        }
        this.setMessage(`正在进入第 ${this.runtime.progression.getLevelSummaries().find((l) => l.id === levelId)?.order ?? 1} 关…`);
        this.navigator.startBattle(levelId, (result) => {
            if (!result.ok) {
                this.setMessage(result.message);
                this.refresh();
            }
        });
        this.refresh();
    }

    setMessage(text: string): void {
        this.message = text;
        if (this.messageLabel) {
            this.messageLabel.string = text;
        }
    }

    refresh(): void {
        const coins = this.runtime.progression.getTotalCoins();
        if (this.goldLabel) {
            this.goldLabel.string = `金币 ${coins}`;
        }
        this.rebuildCards();

        const levels = this.runtime.progression.getLevelSummaries();
        if (this.selectedLevelId) {
            const selected = levels.find((l) => l.id === this.selectedLevelId);
            if (selected && selected.unlocked) {
                if (this.infoLabel) {
                    this.infoLabel.string = `当前选择：第 ${selected.order} 关 · ${selected.name} · 历史最高 ${starsText(selected.stars)}`;
                }
                if (this.diffLabel) {
                    const difficulty = selected.order <= 2 ? '普通' : selected.order <= 4 ? '困难' : '极难';
                    this.diffLabel.string = `难度：${difficulty} · 主题：${selected.theme}`;
                }
                if (this.rewardLabel) {
                    this.rewardLabel.string = selected.firstClearClaimed ? '首通奖励：已领取' : `首通奖励：${selected.firstClearReward} 金币`;
                }
                if (this.startButton) {
                    this.startButton.setEnabled(true);
                }
            } else {
                // 关卡被锁定或不存在时清空选择
                this.selectedLevelId = null;
                this.updateUnselectedInfo();
            }
        } else {
            this.updateUnselectedInfo();
        }
        if (this.messageLabel) {
            this.messageLabel.string = this.message;
        }
    }

    private updateUnselectedInfo(): void {
        if (this.infoLabel) {
            this.infoLabel.string = '未选择关卡';
        }
        if (this.diffLabel) {
            this.diffLabel.string = '请选择一个已解锁的关卡';
        }
        if (this.rewardLabel) {
            this.rewardLabel.string = '';
        }
        if (this.startButton) {
            this.startButton.setEnabled(false);
        }
    }
}
