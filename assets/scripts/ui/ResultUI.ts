/**
 * ResultUI —— 胜利 / 失败结算界面（sign.md 9.2 核心界面 5/6，10.2 ResultUI.ts）
 *
 * 显示内容（数据由 GameManager 用 computeResultSummary 计算后传入）：
 *  - 胜利：关卡名、击杀数、击杀金币、通关奖励、（翻倍后）广告翻倍、本局总金币、当前金币；
 *    按钮：下一关（若解锁）/ 再玩一次（重开本关）/ 返回主菜单 / 「看广告金币翻倍」（仅当激励视频广告位已配置且尚未翻倍时显示）。
 *  - 失败：所在关卡、已到达波次、击杀数、本局获得金币、当前金币；
 *    按钮：重新挑战 / 返回主菜单。
 *    说明：BattleSimulation 第一版没有 revive（加命继续）API，金币/广告复活留到后续版本，
 *    本界面不伪造复活功能。
 *
 * 广告按钮隐藏规则：AD_UNIT_IDS.gold_double 为空（默认）时 GameManager 传入 adAvailable=false，
 * 本组件不创建/不显示翻倍按钮；避免用户点击后只得到 not_configured 失败。
 *
 * 布局：所有纵向坐标来自 BattleViewHelpers.RESULT_PANEL_LAYOUT（测试校验 6 行数据不与按钮重叠）。
 */

import { _decorator, Color, Component, Graphics, Label, Node } from 'cc';
import type { ResultSummary } from '../core/BattleViewHelpers';
import {
    DESIGN_HEIGHT,
    DESIGN_WIDTH,
    RESULT_PANEL_LAYOUT,
    resultRowY,
} from '../core/BattleViewHelpers';
import { clearChildren, createButton, createGraphicsNode, createLabel, createUINode, drawPanel, type UIButton } from './uiWidgets';
import { addArtSprite } from './ArtSprites';

const { ccclass } = _decorator;

export interface ResultUICallbacks {
    onNextLevel: (level: number) => void;
    onRestart: (level: number) => void;
    onExit: () => void;
    /** 点击金币翻倍广告：GameManager 调 wechatAdapter.showRewardedVideo('gold_double') 成功后追加金币并再次调用 showResult */
    onGoldDouble: () => void;
}

/** 三按钮行（下一关 / 再玩一次 / 返回主菜单）的按钮宽度与间距 */
const BTN_W_THREE = 156;
const BTN_GAP_THREE = 10;

@ccclass('ResultUI')
export class ResultUI extends Component {
    private callbacks: ResultUICallbacks | null = null;
    private adAvailable = false;
    private built = false;

    private overlay: Node | null = null;
    private content: Node | null = null;
    private goldDoubleBtn: UIButton | null = null;

    init(callbacks: ResultUICallbacks, adAvailable: boolean): void {
        this.callbacks = callbacks;
        this.adAvailable = adAvailable;
        if (this.built) {
            return;
        }
        this.built = true;

        const overlay = createUINode('ResultOverlay', this.node, DESIGN_WIDTH, DESIGN_HEIGHT);
        this.overlay = overlay;

        const dim = createGraphicsNode('ResultDim', overlay, DESIGN_WIDTH, DESIGN_HEIGHT);
        dim.fillColor = new Color(4, 10, 24, 200);
        dim.rect(-DESIGN_WIDTH / 2, -DESIGN_HEIGHT / 2, DESIGN_WIDTH, DESIGN_HEIGHT);
        dim.fill();
        overlay.on(Node.EventType.TOUCH_START, (ev: { propagationStopped?: boolean }) => {
            if (ev) {
                ev.propagationStopped = true;
            }
        });

        this.content = createUINode('ResultContent', overlay, DESIGN_WIDTH, DESIGN_HEIGHT);
        overlay.active = false;
    }

    /** 显示结算面板（每次调用重建内容，确保翻倍后金币/按钮更新） */
    showResult(summary: ResultSummary): void {
        if (!this.overlay || !this.content) {
            return;
        }
        this.overlay.active = true;
        clearChildren(this.content);
        this.goldDoubleBtn = null;

        const L = RESULT_PANEL_LAYOUT;
        const won = summary.won;
        const panelW = L.panelW;
        const panelH = L.panelH;
        const bg = createGraphicsNode('ResultPanel', this.content, panelW, panelH, 0, 0);
        const border = won ? '#F6E05E' : '#FF6B6B';
        drawPanel(bg, panelW, panelH, won ? '#12284A' : '#2A1418', border, 20, 4, 250);
        addArtSprite(bg.node, won ? 'VictoryPanelArt' : 'DefeatPanelArt', won ? 'textures/ui/panels/panel_large_blue' : 'textures/ui/flow/defeat_panel', {
            width: panelW,
            height: panelH,
            cover: true,
        });

        const titleColor = won ? '#FFE066' : '#FF8A80';
        createLabel('ResultTitle', this.content, summary.title, 42, titleColor, panelW - 40, L.titleH, 0, L.titleY, true);
        createLabel('ResultLevel', this.content, summary.levelName, 22, '#CFE8FF', panelW - 40, L.levelH, 0, L.levelY, false);

        // 数据行（最多 6 行：击杀/击杀金币/通关奖励/广告翻倍/本局总金币/当前金币）
        const rows: Array<[string, string]> = [];
        if (won) {
            rows.push(['击杀敌人', `${summary.killCount}`]);
            rows.push(['击杀金币', `+${summary.battleGold}`]);
            rows.push(['通关奖励', `+${summary.rewardGold}`]);
            if (summary.doubleExtraGold > 0) {
                rows.push(['广告翻倍', `+${summary.doubleExtraGold}`]);
            }
            rows.push(['本局总金币', `+${summary.totalGold}`]);
            rows.push(['当前金币', `${summary.saveGold}`]);
        } else {
            rows.push(['已到达波次', `第 ${summary.reachedWave ?? 0} 波`]);
            rows.push(['击杀敌人', `${summary.killCount}`]);
            rows.push(['本局获得金币', `+${summary.battleGold}`]);
            rows.push(['当前金币', `${summary.saveGold}`]);
        }

        const rowCount = Math.min(rows.length, L.maxRows);
        for (let i = 0; i < rowCount; i++) {
            const y = resultRowY(i);
            const [k, v] = rows[i];
            const keyLabel = createLabel(`ResultKey${i}`, this.content, k, 22, '#9FD8FF', 220, L.rowH, -110, y, false);
            keyLabel.horizontalAlign = Label.HorizontalAlign.LEFT;
            const valLabel = createLabel(`ResultVal${i}`, this.content, v, 24, i === rowCount - 1 ? '#FFD54F' : '#FFFFFF', 220, L.rowH, 110, y, true);
            valLabel.horizontalAlign = Label.HorizontalAlign.RIGHT;
            if (k.includes('金币')) {
                addArtSprite(this.content, `ResultCoinIcon${i}`, 'textures/ui/icons/icon_coin', {
                    width: 24,
                    height: 24,
                    x: 238,
                    y,
                    cover: true,
                });
            }
        }

        // 按钮区
        const btnH = L.btnH;
        const btnY1 = L.btnY1;
        const btnY2 = L.btnY2;

        if (won) {
            const hasNext = summary.canNextLevel && summary.nextLevel !== null;
            if (hasNext) {
                // 三按钮行：下一关 / 再玩一次 / 返回主菜单
                const nextLevel = summary.nextLevel as number;
                const span = BTN_W_THREE + BTN_GAP_THREE;
                createButton(
                    'NextLevelButton',
                    this.content,
                    '下一关',
                    { width: BTN_W_THREE, height: btnH, fill: '#2F80ED', fillPressed: '#4A9BFF', border: '#8CCBFF', fontSize: 23, artPath: 'textures/ui/panels/button_primary_blue' },
                    () => this.callbacks?.onNextLevel(nextLevel),
                    -span,
                    btnY1,
                );
                createButton(
                    'ReplayWonButton',
                    this.content,
                    '再玩一次',
                    { width: BTN_W_THREE, height: btnH, fill: '#2B6CB0', fillPressed: '#3F8FCC', border: '#7FC4FF', fontSize: 23, artPath: 'textures/ui/panels/button_primary_blue' },
                    () => this.callbacks?.onRestart(summary.level),
                    0,
                    btnY1,
                );
                createButton(
                    'ExitWinButton',
                    this.content,
                    '返回主菜单',
                    { width: BTN_W_THREE, height: btnH, fill: '#4A5568', fillPressed: '#667085', border: '#A0AEC0', fontSize: 23, artPath: 'textures/ui/panels/button_primary_blue' },
                    () => this.callbacks?.onExit(),
                    span,
                    btnY1,
                );
            } else {
                // 最后一关 / 无下一关：再玩一次 + 返回主菜单
                const btnW = L.btnW;
                createButton(
                    'ReplayWonButton',
                    this.content,
                    '再玩一次',
                    { width: btnW, height: btnH, fill: '#2B6CB0', fillPressed: '#3F8FCC', border: '#7FC4FF', fontSize: 24, artPath: 'textures/ui/panels/button_primary_blue' },
                    () => this.callbacks?.onRestart(summary.level),
                    -btnW / 2 - 12,
                    btnY1,
                );
                createButton(
                    'ExitWinButton',
                    this.content,
                    '返回主菜单',
                    { width: btnW, height: btnH, fill: '#4A5568', fillPressed: '#667085', border: '#A0AEC0', fontSize: 24, artPath: 'textures/ui/panels/button_primary_blue' },
                    () => this.callbacks?.onExit(),
                    btnW / 2 + 12,
                    btnY1,
                );
            }

            // 第二行：金币翻倍广告（仅在广告位已配置且尚未翻倍时显示）
            if (this.adAvailable && !summary.goldDoubled && summary.rewardGold > 0) {
                this.goldDoubleBtn = createButton(
                    'GoldDoubleButton',
                    this.content,
                    '看广告金币翻倍',
                    { width: panelW - 80, height: btnH, fill: '#B7791F', fillPressed: '#D69E2E', border: '#F6E05E', fontSize: 24, artPath: 'textures/ui/panels/button_primary_gold' },
                    () => this.callbacks?.onGoldDouble(),
                    0,
                    btnY2,
                );
            } else if (summary.goldDoubled) {
                createLabel('GoldDoubledTip', this.content, '通关奖励已翻倍', 18, '#F6E05E', panelW - 80, L.rowH, 0, btnY2, false);
            }
        } else {
            const btnW = L.btnW;
            createButton(
                'RetryButton',
                this.content,
                '重新挑战',
                { width: btnW, height: btnH, fill: '#C53030', fillPressed: '#E53E3E', border: '#FEB2B2', fontSize: 24 },
                () => this.callbacks?.onRestart(summary.level),
                -btnW / 2 - 12,
                btnY1,
            );
            createButton(
                'ExitLoseButton',
                this.content,
                '返回主菜单',
                { width: btnW, height: btnH, fill: '#4A5568', fillPressed: '#667085', border: '#A0AEC0', fontSize: 24, artPath: 'textures/ui/panels/button_primary_blue' },
                () => this.callbacks?.onExit(),
                btnW / 2 + 12,
                btnY1,
            );
            createLabel(
                'ReviveTip',
                this.content,
                '提示：失败不发放通关奖励，已击杀敌人的金币仍会保留',
                17,
                '#C7A6A6',
                panelW - 60,
                44,
                0,
                btnY2,
                false,
            );
        }
    }

    hide(): void {
        if (this.overlay) {
            this.overlay.active = false;
        }
    }

    isShowing(): boolean {
        return !!this.overlay && this.overlay.active;
    }
}

export default ResultUI;
