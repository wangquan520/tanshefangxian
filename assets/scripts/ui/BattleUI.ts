/**
 * BattleUI —— 战斗界面（顶部：关卡 / 波次 / 生命 / 金币；底部：当前技能列表 / 暂停按钮；暂停遮罩）
 *
 * 对应 sign.md 9.2 战斗界面、9.3 战斗界面布局、10.2 ui/BattleUI.ts。
 * 全部用 Node + Graphics + Label 运行时构建（不依赖预制体）。
 * 数据刷新：GameManager 每帧调用 refresh(state, ownedSkillsText)；内部缓存上一次字符串，仅在变化时改 Label。
 * 暂停遮罩：暂停时显示半透明遮罩 + 继续 / 重新开始 / 返回主菜单 按钮（由 GameManager 通过 showPauseOverlay 控制）。
 */

import { _decorator, Color, Component, Graphics, Label, Node, Sprite, UIOpacity } from 'cc';
import type { BattleRenderState } from '../battle/BattleSimulation';
import {
    DESIGN_HEIGHT,
    DESIGN_WIDTH,
    HUD_LAYOUT,
    computeComboVisual,
    formatGold,
    formatLevelTitle,
    formatLife,
    formatWave,
    getBossState,
} from '../core/BattleViewHelpers';
import type { TutorialHint } from '../core/TutorialConfig';
import { clearChildren, createButton, createGraphicsNode, createLabel, createUINode, drawPanel, toColor, type UIButton } from './uiWidgets';
import { addArtSprite } from './ArtSprites';
import { getSkillIconPath } from './SkillIcons';

const { ccclass } = _decorator;

export interface OwnedSkillHudEntry {
    id: string;
    name: string;
    level: number;
}

export interface BattleUICallbacks {
    /** 点击暂停按钮（进入 Paused 状态） */
    onPause: () => void;
    /** 暂停遮罩：继续 */
    onResume: () => void;
    /** 暂停遮罩：重新开始本关 */
    onRestart: () => void;
    /** 暂停遮罩：返回主菜单 */
    onExit: () => void;
}

const TOP_BAR_HEIGHT = HUD_LAYOUT.topBarHeight;
const BOTTOM_BAR_HEIGHT = HUD_LAYOUT.bottomBarHeight;

/**
 * Boss 顶部血条与新手引导提示条的几何常量统一来自 BattleViewHelpers.HUD_LAYOUT（纯逻辑，有几何不重叠单测）：
 *  - 顶栏 [264, 320]；Boss host（高 40）中心 242 → [222, 262]；引导条（高 36）中心 202 → [184, 220]。
 */
const BOSS_BAR_WIDTH = HUD_LAYOUT.bossBar.width;
const BOSS_BAR_HEIGHT = HUD_LAYOUT.bossBar.height;
const BOSS_BAR_Y = HUD_LAYOUT.bossBar.y;
const TUTORIAL_BAR_WIDTH = HUD_LAYOUT.tutorialBar.width;
const TUTORIAL_BAR_HEIGHT = HUD_LAYOUT.tutorialBar.height;
const TUTORIAL_BAR_Y = HUD_LAYOUT.tutorialBar.y;

@ccclass('BattleUI')
export class BattleUI extends Component {
    private callbacks: BattleUICallbacks | null = null;
    private built = false;

    private levelLabel: Label | null = null;
    private waveLabel: Label | null = null;
    private lifeLabel: Label | null = null;
    private goldLabel: Label | null = null;
    private skillsLabel: Label | null = null;
    private skillChipRoot: Node | null = null;
    private lifeFill: Sprite | null = null;
    private pauseBtn: UIButton | null = null;
    private pauseOverlay: Node | null = null;
    private bossBarRoot: Node | null = null;
    private bossBar: Graphics | null = null;
    private bossLabel: Label | null = null;
    private tutorialRoot: Node | null = null;
    private tutorialLabel: Label | null = null;

    // 连击反馈
    private comboRoot: Node | null = null;
    private comboGlow: Graphics | null = null;
    private comboLabel: Label | null = null;
    private comboRewardLabel: Label | null = null;
    private comboOpacity: UIOpacity | null = null;
    private comboVisible = false;
    private comboLastValue = 0;
    private comboPulseTimer = 0;
    private comboPulseDuration = 0.18;
    private comboLastKey = '';

    private lastLevelText = '';
    private lastWaveText = '';
    private lastLifeText = '';
    private lastGoldText = '';
    private lastSkillsText = '';
    private lastLife = -1;
    private lastMaxLife = -1;
    private bossVisible = false;
    private lastBossKey = '';
    private lastTutorialKey = '';

    /** 初始化并构建全部界面（this.node 为 960×640 的 UI 容器节点，由 GameManager 创建并放在 UIRoot 下） */
    init(callbacks: BattleUICallbacks): void {
        this.callbacks = callbacks;
        if (this.built) {
            return;
        }
        this.built = true;

        const root = createUINode('BattleUIRoot', this.node, DESIGN_WIDTH, DESIGN_HEIGHT);
        root.setPosition(0, 0, 0);

        // ---------- 顶部栏 ----------
        const topBar = createGraphicsNode('TopBar', root, DESIGN_WIDTH, TOP_BAR_HEIGHT, 0, DESIGN_HEIGHT / 2 - TOP_BAR_HEIGHT / 2);
        topBar.fillColor = new Color(8, 20, 44, 220);
        topBar.rect(-DESIGN_WIDTH / 2, -TOP_BAR_HEIGHT / 2, DESIGN_WIDTH, TOP_BAR_HEIGHT);
        topBar.fill();
        topBar.strokeColor = new Color(70, 130, 190, 160);
        topBar.lineWidth = 2;
        topBar.moveTo(-DESIGN_WIDTH / 2, -TOP_BAR_HEIGHT / 2);
        topBar.lineTo(DESIGN_WIDTH / 2, -TOP_BAR_HEIGHT / 2);
        topBar.stroke();
        addArtSprite(topBar.node, 'TopHudPanelArt', 'textures/ui/panels/bar_track_dark', {
            width: 912,
            height: 52,
            x: 0,
            y: 0,
            cover: true,
            opacity: 232,
        });

        const topY = DESIGN_HEIGHT / 2 - TOP_BAR_HEIGHT / 2;
        // 顶栏四段互不重叠：关卡 [-470,-170] / 波次 [-140,100] / 生命 [105,255] / 金币 [265,435]
        this.levelLabel = createLabel('LevelLabel', root, formatLevelTitle(1), 22, '#E6F4FF', 300, TOP_BAR_HEIGHT - 12, -DESIGN_WIDTH / 2 + 160, topY, true);
        this.waveLabel = createLabel('WaveLabel', root, formatWave(0, 10), 22, '#9FD8FF', 240, TOP_BAR_HEIGHT - 12, -20, topY, true);
        this.lifeLabel = createLabel('LifeLabel', root, formatLife(5, 5), 22, '#FF8A80', 150, TOP_BAR_HEIGHT - 12, 180, topY, true);
        this.goldLabel = createLabel('GoldLabel', root, formatGold(0), 22, '#FFD54F', 170, TOP_BAR_HEIGHT - 12, 350, topY, true);
        addArtSprite(root, 'LifeIcon', 'textures/ui/icons/icon_heart', {
            width: 26,
            height: 26,
            x: 112,
            y: topY,
            behindChildren: false,
        });
        addArtSprite(root, 'GoldIcon', 'textures/ui/icons/icon_coin', {
            width: 28,
            height: 28,
            x: 296,
            y: topY,
            behindChildren: false,
        });
        addArtSprite(root, 'LifeBarTrack', 'textures/ui/panels/bar_track_dark', {
            width: 104,
            height: 12,
            x: 180,
            y: topY - 19,
            cover: true,
            opacity: 235,
            behindChildren: false,
        });
        this.lifeFill = addArtSprite(root, 'LifeBarFill', 'textures/ui/panels/bar_health_fill_red', {
            width: 96,
            height: 7,
            x: 180,
            y: topY - 19,
            cover: true,
            behindChildren: false,
        });

        // ---------- 底部栏 ----------
        const bottomY = -DESIGN_HEIGHT / 2 + BOTTOM_BAR_HEIGHT / 2;
        const bottomBar = createGraphicsNode('BottomBar', root, DESIGN_WIDTH, BOTTOM_BAR_HEIGHT, 0, bottomY);
        bottomBar.fillColor = new Color(8, 20, 44, 210);
        bottomBar.rect(-DESIGN_WIDTH / 2, -BOTTOM_BAR_HEIGHT / 2, DESIGN_WIDTH, BOTTOM_BAR_HEIGHT);
        bottomBar.fill();
        bottomBar.strokeColor = new Color(70, 130, 190, 160);
        bottomBar.lineWidth = 2;
        bottomBar.moveTo(-DESIGN_WIDTH / 2, BOTTOM_BAR_HEIGHT / 2);
        bottomBar.lineTo(DESIGN_WIDTH / 2, BOTTOM_BAR_HEIGHT / 2);
        bottomBar.stroke();

        this.skillsLabel = createLabel(
            'SkillsLabel',
            root,
            '当前技能：暂无',
            20,
            '#CFE8FF',
            DESIGN_WIDTH - 180,
            BOTTOM_BAR_HEIGHT - 12,
            -60,
            bottomY,
            false,
        );
        this.skillsLabel.horizontalAlign = Label.HorizontalAlign.LEFT;
        this.skillsLabel.node.active = false;

        addArtSprite(root, 'SkillBarPanelArt', 'textures/ui/panels/bar_track_dark', {
            width: 660,
            height: 56,
            x: -118,
            y: bottomY,
            cover: true,
            opacity: 226,
        });
        this.skillChipRoot = createUINode('SkillChipRoot', root, 632, 48, -118, bottomY);

        this.pauseBtn = createButton(
            'PauseButton',
            root,
            '暂停',
            {
                width: 110,
                height: 42,
                fill: '#2B6CB0',
                fillPressed: '#3F8FCC',
                border: '#7FC4FF',
                fontSize: 22,
                artPath: 'textures/ui/panels/button_primary_blue',
            },
            () => this.callbacks?.onPause(),
            DESIGN_WIDTH / 2 - 70,
            bottomY,
        );
        if (this.pauseBtn) {
            this.pauseBtn.label.node.setPosition(12, 0);
            addArtSprite(this.pauseBtn.node, 'PauseIcon', 'textures/ui/icons/icon_pause', {
                width: 22,
                height: 22,
                x: -36,
                y: 0,
                behindChildren: false,
            });
        }

        // ---------- 暂停遮罩 ----------
        this.pauseOverlay = this.buildPauseOverlay(root);
        this.pauseOverlay.active = false;

        // ---------- Boss 顶部血条（Boss 出场时显示；默认隐藏） ----------
        this.buildBossBar(root);

        // ---------- 新手引导提示条（第 1 关首次进入显示；默认隐藏） ----------
        this.buildTutorialBar(root);

        // ---------- 连击提示（右上空白区；连击 >= 2 时显示） ----------
        this.buildCombo(root);

        this.setVisible(false);
    }

    /** 构建连击提示节点（位于右侧空白区：不覆盖顶栏/引导条/镜面/炮塔/底部栏） */
    private buildCombo(root: Node): void {
        const L = HUD_LAYOUT.combo;
        const host = createUINode('ComboRoot', root, L.width, L.height, L.x, L.y);
        this.comboRoot = host;
        host.active = false;
        this.comboOpacity = host.addComponent(UIOpacity);
        this.comboOpacity.opacity = 0;

        // 光晕底圈（随连击档位变色）
        const glow = createGraphicsNode('ComboGlow', host, L.width, L.height, 0, 0);
        this.comboGlow = glow;

        // 主文案：`N 连击`
        this.comboLabel = createLabel('ComboLabel', host, '', 30, '#8FE3FF', L.width - 16, 34, 0, 8, true);
        // 连击收益：里程碑后显示当前伤害加成
        this.comboRewardLabel = createLabel(
            'ComboRewardLabel',
            host,
            '',
            14,
            '#FFD54F',
            L.width - 12,
            18,
            0,
            -15,
            true,
        );
        this.comboRewardLabel.node.active = false;
    }

    /** 每帧刷新连击提示：文本/档位配色/缩放随连击数逐渐增强，窗口末尾淡出 */
    private refreshCombo(state: Pick<BattleRenderState, 'combo' | 'comboTimer'>, dt: number): void {
        const root = this.comboRoot;
        const label = this.comboLabel;
        const glow = this.comboGlow;
        if (!root || !label || !glow) {
            return;
        }
        const vis = computeComboVisual(state.combo, state.comboTimer);
        if (!vis.visible) {
            if (this.comboVisible) {
                this.comboVisible = false;
                root.active = false;
                this.comboLastKey = '';
            }
            if (this.comboRewardLabel) {
                this.comboRewardLabel.node.active = false;
                this.comboRewardLabel.string = '';
            }
            this.comboLastValue = vis.combo;
            this.comboPulseTimer = 0;
            return;
        }
        if (!this.comboVisible) {
            this.comboVisible = true;
            root.active = true;
        }
        // 连击增长时触发缩放脉冲（里程碑更强）
        if (vis.combo > this.comboLastValue) {
            this.comboPulseDuration = vis.milestone ? 0.28 : 0.16;
            this.comboPulseTimer = this.comboPulseDuration;
        }
        this.comboLastValue = vis.combo;

        const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
        this.comboPulseTimer = Math.max(0, this.comboPulseTimer - step);
        const pulse = this.comboPulseDuration > 0 ? this.comboPulseTimer / this.comboPulseDuration : 0;
        const scale = vis.scale * (1 + 0.18 * pulse);
        root.setScale(scale, scale, 1);

        // 透明度：前 65% 窗口全亮，后 35% 逐渐淡出
        const fade = vis.timerRatio < 0.35 ? Math.max(0, vis.timerRatio / 0.35) : 1;
        if (this.comboOpacity) {
            this.comboOpacity.opacity = Math.round(255 * fade);
        }
        const key = `${vis.combo}:${vis.tier}:${vis.milestone}`;
        if (key !== this.comboLastKey) {
            this.comboLastKey = key;
            label.string = vis.text;
            label.fontSize = vis.tier === 'high' ? 36 : vis.tier === 'mid' ? 32 : 28;
            label.color = toColor(vis.color);
            if (this.comboRewardLabel) {
                this.comboRewardLabel.string = vis.rewardText;
                this.comboRewardLabel.node.active = vis.rewardText.length > 0;
            }
            const c = toColor(vis.color);
            // 光晕/外圈：档位越高越亮越大；里程碑额外加一圈冲击环
            glow.clear();
            const ringR = 26 + Math.min(14, vis.combo * 0.6) + (vis.milestone ? 6 : 0);
            glow.strokeColor = new Color(c.r, c.g, c.b, vis.milestone ? 235 : 180);
            glow.lineWidth = vis.milestone ? 4 : 3;
            glow.circle(0, 0, ringR);
            glow.stroke();
            if (vis.milestone) {
                glow.fillColor = new Color(c.r, c.g, c.b, 46);
                glow.circle(0, 0, ringR - 2);
                glow.fill();
            }
        }
    }

    private buildBossBar(root: Node): void {
        const L = HUD_LAYOUT.bossBar;
        const host = createUINode('BossBarRoot', root, L.hostWidth, L.hostHeight, 0, BOSS_BAR_Y);
        this.bossBarRoot = host;
        host.active = false;

        const g = createGraphicsNode('BossBarGfx', host, BOSS_BAR_WIDTH, BOSS_BAR_HEIGHT, 0, 0);
        this.bossBar = g;

        // 标题「Boss」放在血条左侧（不重叠：血条宽 420 居中 [-210,210]，标题在 -270 附近宽 90）
        createLabel('BossTitle', host, 'BOSS', 18, '#FF8A5C', L.titleWidth, 24, -(BOSS_BAR_WIDTH / 2) - L.titleGap, 0, true);
        this.bossLabel = createLabel('BossHpLabel', host, '', 14, '#FFFFFF', BOSS_BAR_WIDTH - 16, BOSS_BAR_HEIGHT, 0, 0, true);
        this.bossLabel.horizontalAlign = Label.HorizontalAlign.CENTER;
    }

    private buildTutorialBar(root: Node): void {
        const host = createUINode('TutorialBar', root, TUTORIAL_BAR_WIDTH, TUTORIAL_BAR_HEIGHT, 0, TUTORIAL_BAR_Y);
        this.tutorialRoot = host;
        host.active = false;

        const g = createGraphicsNode('TutorialBg', host, TUTORIAL_BAR_WIDTH, TUTORIAL_BAR_HEIGHT, 0, 0);
        drawPanel(g, TUTORIAL_BAR_WIDTH, TUTORIAL_BAR_HEIGHT, '#0F2C52', '#5AA9E6', 12, 2, 235);

        this.tutorialLabel = createLabel(
            'TutorialLabel',
            host,
            '',
            18,
            '#FFE9A8',
            TUTORIAL_BAR_WIDTH - 28,
            TUTORIAL_BAR_HEIGHT - 6,
            0,
            0,
            false,
        );
    }

    private buildPauseOverlay(root: Node): Node {
        const overlay = createUINode('PauseOverlay', root, DESIGN_WIDTH, DESIGN_HEIGHT);
        const dim = createGraphicsNode('PauseDim', overlay, DESIGN_WIDTH, DESIGN_HEIGHT);
        dim.fillColor = new Color(4, 10, 24, 190);
        dim.rect(-DESIGN_WIDTH / 2, -DESIGN_HEIGHT / 2, DESIGN_WIDTH, DESIGN_HEIGHT);
        dim.fill();
        // 拦截下层触摸（防止点到战斗层）
        overlay.on(Node.EventType.TOUCH_START, (ev: { propagationStopped?: boolean }) => {
            if (ev) {
                ev.propagationStopped = true;
            }
        });

        const panelW = 420;
        const panelH = 380;
        const panel = createGraphicsNode('PausePanel', overlay, panelW, panelH, 0, 0);
        drawPanel(panel, panelW, panelH, '#12284A', '#5AA9E6', 18, 3, 245);
        addArtSprite(panel.node, 'PausePanelArt', 'textures/ui/panels/panel_large_blue', {
            width: panelW,
            height: panelH,
            cover: true,
        });

        createLabel('PauseTitle', overlay, '已暂停', 36, '#FFFFFF', panelW - 40, 60, 0, 125, true);

        createButton(
            'ResumeButton',
            overlay,
            '继续游戏',
            {
                width: 280,
                height: 56,
                fill: '#2F80ED',
                fillPressed: '#4A9BFF',
                border: '#8CCBFF',
                fontSize: 26,
                artPath: 'textures/ui/panels/button_upgrade_green',
            },
            () => this.callbacks?.onResume(),
            0,
            40,
        );
        createButton(
            'RestartButton',
            overlay,
            '重新开始',
            {
                width: 280,
                height: 56,
                fill: '#6B46C1',
                fillPressed: '#8A63DE',
                border: '#B794F4',
                fontSize: 26,
                artPath: 'textures/ui/panels/button_primary_blue',
            },
            () => this.callbacks?.onRestart(),
            0,
            -36,
        );
        createButton(
            'ExitButton',
            overlay,
            '返回主菜单',
            {
                width: 280,
                height: 56,
                fill: '#4A5568',
                fillPressed: '#667085',
                border: '#A0AEC0',
                fontSize: 26,
                artPath: 'textures/ui/panels/button_primary_blue',
            },
            () => this.callbacks?.onExit(),
            0,
            -112,
        );
        return overlay;
    }

    /** 显示/隐藏整个战斗 UI（战斗状态切换时由 GameManager 调用） */
    setVisible(visible: boolean): void {
        this.node.active = visible;
    }

    /** 显示/隐藏暂停遮罩 */
    showPauseOverlay(visible: boolean): void {
        if (this.pauseOverlay) {
            this.pauseOverlay.active = visible;
        }
    }

    /**
     * m2：启用/隐藏暂停按钮。
     * skill_select 阶段表现为「隐藏」按钮（避免一个可见但点击无响应的暂停入口）；
     * 其他阶段（Battle）启用并显示。
     */
    setPauseEnabled(enabled: boolean): void {
        if (!this.pauseBtn) {
            return;
        }
        this.pauseBtn.node.active = enabled;
        this.pauseBtn.setEnabled(enabled);
    }

    /** 每帧刷新战斗数据（内部做字符串缓存，避免频繁改 Label）；dt 用于连击脉冲/淡出计时 */
    refresh(
        state: BattleRenderState,
        ownedSkillsText: string,
        dt: number = 0.016,
        skillEntries?: readonly OwnedSkillHudEntry[],
    ): void {
        // 关卡
        const levelText = formatLevelTitle(state.level);
        if (levelText !== this.lastLevelText && this.levelLabel) {
            this.lastLevelText = levelText;
            this.levelLabel.string = levelText;
        }
        // 波次
        const waveText = formatWave(state.waveIndex, state.totalWaves);
        if (waveText !== this.lastWaveText && this.waveLabel) {
            this.lastWaveText = waveText;
            this.waveLabel.string = waveText;
        }
        // 生命
        if (state.lives !== this.lastLife || state.maxLives !== this.lastMaxLife) {
            this.lastLife = state.lives;
            this.lastMaxLife = state.maxLives;
            const lifeText = formatLife(state.lives, state.maxLives);
            if (this.lifeLabel) {
                this.lifeLabel.string = lifeText;
                // 低血量变红闪烁提示
                this.lifeLabel.color = toLifeColor(state.lives, state.maxLives);
            }
            if (this.lifeFill) {
                const ratio = state.maxLives > 0
                    ? Math.max(0, Math.min(1, state.lives / state.maxLives))
                    : 0;
                this.lifeFill.node.setScale(ratio, 1, 1);
                this.lifeFill.color = new Color(
                    ratio <= 0.34 ? 255 : 232,
                    ratio <= 0.34 ? 92 : 92,
                    ratio <= 0.34 ? 72 : 80,
                    255,
                );
            }
        }
        // 金币
        const goldText = formatGold(state.battleGold);
        if (goldText !== this.lastGoldText && this.goldLabel) {
            this.lastGoldText = goldText;
            this.goldLabel.string = goldText;
        }
        // 技能列表
        const skillsText = `当前技能：${ownedSkillsText || '暂无'}`;
        if (skillsText !== this.lastSkillsText) {
            this.lastSkillsText = skillsText;
            if (this.skillsLabel) {
                this.skillsLabel.string = skillsText;
            }
            this.renderSkillChips(skillEntries ?? this.parseSkillEntries(ownedSkillsText));
        }
        // Boss 血条（Boss 波且存在存活 Boss 时显示）
        this.refreshBossBar(state);
        // 连击提示
        this.refreshCombo(state, dt);
    }

    private parseSkillEntries(text: string): OwnedSkillHudEntry[] {
        if (!text.trim()) {
            return [];
        }
        return text.split('、').map((part) => {
            const match = part.trim().match(/^(.+?)\s*Lv(\d+)$/);
            if (!match) {
                return { id: '', name: part.trim(), level: 1 };
            }
            return { id: '', name: match[1].trim(), level: Number(match[2]) };
        }).filter((entry) => entry.name.length > 0);
    }

    private renderSkillChips(entries: readonly OwnedSkillHudEntry[]): void {
        const root = this.skillChipRoot;
        if (!root) {
            return;
        }
        clearChildren(root);

        const chipW = 188;
        const chipH = 44;
        const gap = 10;
        const list = entries.slice(0, 3);

        if (list.length === 0) {
            const chip = createUINode('EmptySkillChip', root, chipW, chipH, 0, 0);
            addArtSprite(chip, 'EmptySkillChipBg', 'textures/ui/panels/bar_track_dark', {
                width: chipW,
                height: chipH,
                cover: true,
                opacity: 220,
            });
            addArtSprite(chip, 'EmptySkillIcon', 'textures/ui/icons/icon_star', {
                width: 28,
                height: 28,
                x: -68,
                y: 0,
                cover: true,
                opacity: 180,
            });
            const label = createLabel('EmptySkillText', chip, '暂无技能', 17, '#9FC7E8', 110, 24, 10, 0, false);
            label.horizontalAlign = Label.HorizontalAlign.LEFT;
            return;
        }

        const totalW = list.length * chipW + (list.length - 1) * gap;
        list.forEach((entry, index) => {
            const x = -totalW / 2 + chipW / 2 + index * (chipW + gap);
            const chip = createUINode(`SkillChip_${index}`, root, chipW, chipH, x, 0);
            addArtSprite(chip, `SkillChipBg_${index}`, 'textures/ui/panels/bar_track_dark', {
                width: chipW,
                height: chipH,
                cover: true,
                opacity: 238,
            });
            addArtSprite(
                chip,
                `SkillIcon_${index}`,
                entry.id ? getSkillIconPath(entry.id) : 'textures/ui/icons/icon_star',
                { width: 32, height: 32, x: -72, y: 0, cover: true },
            );
            const nameLabel = createLabel(
                `SkillName_${index}`,
                chip,
                entry.name,
                15,
                '#E8F6FF',
                82,
                24,
                -18,
                0,
                false,
            );
            nameLabel.horizontalAlign = Label.HorizontalAlign.LEFT;
            createLabel(
                `SkillLevel_${index}`,
                chip,
                `Lv${entry.level}`,
                14,
                '#FFD54F',
                42,
                22,
                68,
                0,
                true,
            );
        });
    }

    /**
     * 刷新 Boss 血条（顶部单独血条）：读取 state.enemies 中 type==='boss' 的 hp/maxHp（getBossState 纯函数）。
     * 无 Boss 时隐藏；重绘条件只看量化比例 `pct = round(ratio × bossPctSteps)`（200 步 → 0.5% 粒度）
     * 与 maxHp / id：key = `id:pct:maxHp`（不包含原始 hp），因此同一 0.5% 区间内的 hp 微降不触发重绘，
     * 文字与填充宽度随 pct 跨档时一起更新（最多滞后 0.5% 血量）。
     */
    refreshBossBar(state: Pick<BattleRenderState, 'enemies'>): void {
        const boss = getBossState(state.enemies);
        const root = this.bossBarRoot;
        const g = this.bossBar;
        if (!root || !g) {
            return;
        }
        if (!boss.visible) {
            if (this.bossVisible) {
                this.bossVisible = false;
                root.active = false;
                this.lastBossKey = '';
            }
            return;
        }
        if (!this.bossVisible) {
            this.bossVisible = true;
            root.active = true;
        }
        const steps = HUD_LAYOUT.bossPctSteps;
        const pct = Math.round(boss.ratio * steps); // 0.5% 粒度
        const key = `${boss.id}:${pct}:${boss.maxHp}`;
        if (key === this.lastBossKey) {
            return;
        }
        this.lastBossKey = key;

        const w = BOSS_BAR_WIDTH;
        const h = BOSS_BAR_HEIGHT;
        const x0 = -w / 2;
        const y0 = -h / 2;
        g.clear();
        // 底槽
        g.fillColor = new Color(8, 18, 40, 235);
        g.roundRect(x0 - 2, y0 - 2, w + 4, h + 4, 5);
        g.fill();
        g.strokeColor = new Color(255, 140, 90, 220);
        g.lineWidth = 2;
        g.roundRect(x0 - 2, y0 - 2, w + 4, h + 4, 5);
        g.stroke();
        // 血量填充（Boss 用橙红 → 低血量更红；阈值来自 HUD_LAYOUT）
        const fill = pct / steps;
        const fillColor =
            fill > HUD_LAYOUT.bossHpHighRatio
                ? new Color(255, 122, 74, 255)
                : fill > HUD_LAYOUT.bossHpLowRatio
                  ? new Color(255, 170, 60, 255)
                  : new Color(255, 70, 70, 255);
        g.fillColor = fillColor;
        g.roundRect(x0, y0, Math.max(2, w * fill), h, 3);
        g.fill();
        // 血量文字（与量化比例同步，仅 pct 跨档时更新）
        if (this.bossLabel) {
            this.bossLabel.string = `BOSS  ${Math.max(0, Math.ceil(boss.hp))} / ${Math.max(0, Math.ceil(boss.maxHp))}`;
        }
    }

    /**
     * 设置新手引导顶部提示条（由 GameManager 根据 TutorialConfig.getTutorialHint 计算传入）。
     * 仅文案变化时更新 Label；visible=false 时隐藏提示条。
     */
    setTutorialHint(hint: TutorialHint): void {
        const root = this.tutorialRoot;
        if (!root) {
            return;
        }
        if (!hint.visible || !hint.text) {
            if (this.lastTutorialKey !== '') {
                this.lastTutorialKey = '';
                root.active = false;
            }
            return;
        }
        const key = `${hint.step}:${hint.text}`;
        if (key === this.lastTutorialKey) {
            return;
        }
        this.lastTutorialKey = key;
        root.active = true;
        if (this.tutorialLabel) {
            this.tutorialLabel.string = hint.text;
        }
    }

    /** 隐藏新手引导提示条（离开战斗/重新开始时可调用） */
    hideTutorialHint(): void {
        if (this.tutorialRoot && this.lastTutorialKey !== '') {
            this.lastTutorialKey = '';
            this.tutorialRoot.active = false;
        }
    }
}

function toLifeColor(life: number, maxLives: number): Color {
    if (life <= 1) {
        return new Color(255, 80, 80, 255);
    }
    if (maxLives > 0 && life <= Math.max(1, Math.ceil(maxLives * 0.4))) {
        return new Color(255, 160, 80, 255);
    }
    return new Color(255, 138, 128, 255);
}

export default BattleUI;
