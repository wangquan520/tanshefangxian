/**
 * v2 正式战斗视图（G2，Cocos 组件层）。
 *
 * 由 V2BattleBootstrap 在 V2Battle.scene 中创建。只负责展示与输入：
 *  - 读取 V2BattleController 快照，驱动 HUD、槽位、招募/合成面板、结算面板；
 *  - 全部数据与事务在 V2BattleController / V2BattlefieldAdapter 中，视图不直接读写存档；
 *  - 场景跳转走 V2SceneNavigator。
 *
 * 布局为 960×640 横屏：左侧/中部战场（复用 v1 敌人路径与伪 3D 俯视绘制），
 * 右侧招募/合成面板；顶部 HUD；底部重启/返回；结束显示结算面板。
 */

import { Color, Graphics, Node, UITransform } from 'cc';
import {
    clearChildren,
    createButton,
    createGraphicsNode,
    createLabel,
    createUINode,
    drawPanel,
    toColor,
    type UIButton,
} from '../../ui/uiWidgets';
import { addArtSprite } from '../../ui/ArtSprites';
import { DEFAULT_BATTLEFIELD } from '../../battle/BattlefieldConfig';
import type { BattleFx } from '../../battle/BattleSimulation';
import { V2_DESIGN_HEIGHT, V2_DESIGN_WIDTH, V2_SCENES } from '../config/V2GameConfig';
import { V2AppRuntime } from '../app/V2AppContext';
import { createCocosSceneLoader } from '../navigation/V2CocosSceneLoader';
import { V2SceneNavigator, type V2SceneLoader } from '../navigation/V2SceneNavigator';
import { V2BattleController } from '../battle/V2BattleController';
import { V2BattleState, type V2BattleSnapshot } from '../battle/V2BattleTypes';
import { formatBattleResultSummary, starsLabel } from '../battle/V2BattleResult';
import { getV2BattleLevelConfig } from '../battle/V2BattleConfig';
import { V2_BATTLE_SLOT_POSITIONS } from '../battle/V2BattlefieldAdapter';
import { towerDisplayName } from '../../v2playtest/V2PlaytestEconomy';

export interface V2BattleViewDeps {
    runtime?: V2AppRuntime;
    loader?: V2SceneLoader;
    /** 测试注入：覆盖关卡配置 */
    levelId?: string;
    seed?: number;
}

const W = V2_DESIGN_WIDTH;
const H = V2_DESIGN_HEIGHT;
/** 战场绘制缩放（逻辑 960×640 → 视图约 690×460） */
const BATTLE_SCALE = 0.70;
const BATTLE_X = -122;
const BATTLE_Y = 4;

interface ActiveEffect {
    x: number;
    y: number;
    age: number;
    life: number;
    radius: number;
    kind: BattleFx['kind'];
}

export class V2BattleView {
    readonly root: Node;

    private readonly runtime: V2AppRuntime;
    private readonly navigator: V2SceneNavigator;
    private readonly controller: V2BattleController;
    private readonly levelId: string;

    private readonly battleRoot: Node;
    private readonly artRoot: Node;
    private readonly mapGraphics: Graphics;
    private readonly battleGraphics: Graphics;
    private readonly fxRoot: Node;

    private waveLabel: ReturnType<typeof createLabel> | null = null;
    private lifeLabel: ReturnType<typeof createLabel> | null = null;
    private killLabel: ReturnType<typeof createLabel> | null = null;
    private energyLabel: ReturnType<typeof createLabel> | null = null;
    private goldLabel: ReturnType<typeof createLabel> | null = null;
    private bossLabel: ReturnType<typeof createLabel> | null = null;
    private messageLabel: ReturnType<typeof createLabel> | null = null;
    private mergeLabel: ReturnType<typeof createLabel> | null = null;

    private readonly slotButtons: Array<{ slotId: string; button: UIButton }> = [];
    private readonly offerButtons: UIButton[] = [];
    private refreshButton: UIButton | null = null;
    private confirmButton: UIButton | null = null;
    private cancelMergeButton: UIButton | null = null;
    private startButton: UIButton | null = null;
    private pauseButton: UIButton | null = null;
    private backButton: UIButton | null = null;

    private pauseOverlay: Node | null = null;
    private resumeButton: UIButton | null = null;

    private resultPanel: Node | null = null;
    private resultLabel: ReturnType<typeof createLabel> | null = null;
    private resultBackButton: UIButton | null = null;

    private readonly towerArt = new Map<string, Node>();
    private readonly enemyArt = new Map<number, Node>();
    private effects: ActiveEffect[] = [];
    private readonly fillState = new WeakMap<Node, string>();
    private destroyed = false;
    private lastResultKey = '';

    constructor(parent: Node, deps?: V2BattleViewDeps) {
        this.runtime = deps?.runtime ?? V2AppRuntime.getInstance();
        this.navigator = new V2SceneNavigator(
            this.runtime,
            deps?.loader ?? createCocosSceneLoader(),
            deps?.seed,
        );
        this.levelId = deps?.levelId ?? this.resolveLevelId();

        this.root = createUINode('V2BattleRoot', parent, W, H, 0, 0);
        this.root.getComponent(UITransform)?.setContentSize(W, H);

        this.drawBackground();

        this.battleRoot = createUINode('BattleRoot', this.root, W, H, BATTLE_X, BATTLE_Y);
        this.battleRoot.setScale(BATTLE_SCALE, BATTLE_SCALE, 1);
        this.mapGraphics = createGraphicsNode('MapGraphics', this.battleRoot, W, H, 0, 0);
        this.drawMap();
        this.artRoot = createUINode('BattleArt', this.battleRoot, W, H, 0, 0);
        this.fxRoot = createUINode('BattleFx', this.battleRoot, W, H, 0, 0);
        this.battleGraphics = createGraphicsNode('BattleGraphics', this.battleRoot, W, H, 0, 0);

        this.buildTopHud();
        this.buildSlotButtons();
        this.buildRightPanel();
        this.buildBottomBar();
        this.buildPauseOverlay();
        this.buildResultPanel();

        this.controller = new V2BattleController({
            levelId: this.levelId,
            progression: this.runtime.progression,
            save: this.runtime.save,
            seed: deps?.seed,
        });
        this.refresh(0);
    }

    /** 从 V2RuntimeConfig 读取 levelId；无效/未解锁时回退 level-01 */
    private resolveLevelId(): string {
        const cfg = this.runtime.getRuntimeConfig();
        if (cfg.mode === 'production' && getV2BattleLevelConfig(cfg.levelId) && this.runtime.progression.isLevelUnlocked(cfg.levelId)) {
            return cfg.levelId;
        }
        return 'level-01';
    }

    start(): void {
        this.update(0);
    }

    getController(): V2BattleController {
        return this.controller;
    }

    getRuntime(): V2AppRuntime {
        return this.runtime;
    }

    update(dtSec: number): void {
        if (this.destroyed) {
            return;
        }
        // 帧推进（视图 update 被 Bootstrap 每帧调用）
        this.controller.update(dtSec);
        this.syncVisuals(dtSec);
    }

    destroy(): void {
        if (this.destroyed) {
            return;
        }
        this.destroyed = true;
        this.controller.destroy();
        this.clearArt();
        if (this.root && this.root.isValid !== false) {
            this.root.destroy();
        }
    }

    // ------------------------------------------------------------------
    // 背景 / 地图
    // ------------------------------------------------------------------

    private drawBackground(): void {
        const bg = createGraphicsNode('V2BattleBg', this.root, W, H, 0, 0);
        bg.fillColor = new Color(8, 18, 40, 255);
        bg.rect(-W / 2, -H / 2, W, H);
        bg.fill();
        bg.strokeColor = new Color(40, 90, 150, 60);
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
    }

    private drawMap(): void {
        const g = this.mapGraphics;
        g.clear();
        const path = DEFAULT_BATTLEFIELD.enemyPath;
        g.lineWidth = 58;
        g.strokeColor = toColor('#2a3548');
        g.moveTo(path[0].x, path[0].y);
        for (let i = 1; i < path.length; i += 1) {
            g.lineTo(path[i].x, path[i].y);
        }
        g.stroke();
        g.lineWidth = 4;
        g.strokeColor = toColor('#64748b');
        g.moveTo(path[0].x, path[0].y);
        for (let i = 1; i < path.length; i += 1) {
            g.lineTo(path[i].x, path[i].y);
        }
        g.stroke();
        const start = path[0];
        const end = path[path.length - 1];
        g.fillColor = toColor('#22c55e');
        g.circle(start.x, start.y, 18);
        g.fill();
        g.fillColor = toColor('#ef4444');
        g.circle(end.x, end.y, 18);
        g.fill();
        for (const slot of V2_BATTLE_SLOT_POSITIONS) {
            g.fillColor = toColor('#1f2937', 210);
            g.circle(slot.x, slot.y, 42);
            g.fill();
            g.strokeColor = toColor('#64748b', 180);
            g.lineWidth = 3;
            g.circle(slot.x, slot.y, 42);
            g.stroke();
        }
    }

    // ------------------------------------------------------------------
    // HUD / 面板构建
    // ------------------------------------------------------------------

    private buildTopHud(): void {
        const panel = createGraphicsNode('TopHudPanel', this.root, 920, 48, 0, 296);
        drawPanel(panel, 920, 48, '#111827', '#334155', 12, 2, 235);

        this.waveLabel = createLabel('V2BattleWave', this.root, '波次 0/8', 19, '#e5e7eb', 150, 28, -385, 296, true);
        this.lifeLabel = createLabel('V2BattleLife', this.root, '生命 5/5', 19, '#fca5a5', 130, 28, -235, 296, true);
        this.killLabel = createLabel('V2BattleKill', this.root, '击杀 0 漏怪 0', 17, '#bbf7d0', 180, 28, -80, 296, true);
        this.energyLabel = createLabel('V2BattleEnergy', this.root, '能量 120', 19, '#fde68a', 130, 28, 75, 296, true);
        this.goldLabel = createLabel('V2BattleGold', this.root, '金币 0', 19, '#FFD54F', 130, 28, 210, 296, true);
        this.bossLabel = createLabel('V2BattleBoss', this.root, '', 18, '#f87171', 180, 28, 370, 296, true);
    }

    private buildSlotButtons(): void {
        for (const position of V2_BATTLE_SLOT_POSITIONS) {
            const screen = this.worldToScreen(position.x, position.y);
            const button = createButton(
                `V2BattleSlot_${position.slotId}`,
                this.root,
                '空部署位',
                {
                    width: 110,
                    height: 76,
                    fill: '#1f2937',
                    border: '#475569',
                    fontSize: 14,
                    radius: 12,
                },
                () => this.controller.handleSlotClick(position.slotId),
                screen.x,
                screen.y,
            );
            this.slotButtons.push({ slotId: position.slotId, button });
        }
    }

    private buildRightPanel(): void {
        const panel = createGraphicsNode('RightPanel', this.root, 250, 520, 348, -8);
        drawPanel(panel, 250, 520, '#111827', '#334155', 16, 2, 242);

        createLabel('V2RecruitTitle', this.root, '招募选项', 16, '#93c5fd', 110, 24, 298, 240, true);
        this.refreshButton = createButton(
            'V2RefreshOffers',
            this.root,
            '刷新',
            { width: 84, height: 26, fill: '#1e3a8a', border: '#3b82f6', fontSize: 12, radius: 8 },
            () => this.controller.generateOffers(),
            428,
            240,
        );

        for (let i = 0; i < 3; i += 1) {
            const button = createButton(
                `V2Offer_${i}`,
                this.root,
                '等待招募',
                { width: 212, height: 40, fill: '#1e3a8a', border: '#3b82f6', fontSize: 15, radius: 9 },
                () => this.controller.chooseOffer(i),
                348,
                198 - i * 48,
            );
            this.offerButtons.push(button);
        }

        this.mergeLabel = createLabel('V2MergeInfo', this.root, '', 13, '#cbd5e1', 216, 70, 348, 76);
        this.confirmButton = createButton(
            'V2ConfirmMerge',
            this.root,
            '确认合成',
            { width: 102, height: 34, fill: '#166534', border: '#22c55e', fontSize: 14, radius: 9 },
            () => this.controller.confirmMerge(),
            294,
            18,
        );
        this.cancelMergeButton = createButton(
            'V2CancelMerge',
            this.root,
            '取消',
            { width: 102, height: 34, fill: '#374151', border: '#6b7280', fontSize: 14, radius: 9 },
            () => this.controller.cancelMerge(),
            402,
            18,
        );

        this.startButton = createButton(
            'V2StartWave',
            this.root,
            '开始第一波',
            { width: 212, height: 42, fill: '#1d4ed8', border: '#60a5fa', fontSize: 17, radius: 10 },
            () => this.controller.startNextWave(),
            348,
            -44,
        );

        this.messageLabel = createLabel('V2BattleMessage', this.root, '', 13, '#fde68a', 220, 76, 348, -112);

        this.pauseButton = createButton(
            'V2PauseButton',
            this.root,
            '暂停',
            { width: 102, height: 34, fill: '#7c3aed', border: '#c4b5fd', fontSize: 14, radius: 9 },
            () => {
                this.controller.pause();
            },
            294,
            -196,
        );
        this.backButton = createButton(
            'V2BattleBackButton',
            this.root,
            '返回关卡',
            { width: 102, height: 34, fill: '#2B6CB0', border: '#7FC4FF', fontSize: 14, radius: 9 },
            () => this.goToLevelSelect(),
            402,
            -196,
        );
    }

    private buildBottomBar(): void {
        createLabel('V2BattleHint', this.root, '选择敌人路径上的炮塔：同类型同级可合成；炮塔自动攻击射程内敌人', 13, '#94a3b8', 600, 22, -122, -296);
    }

    private buildPauseOverlay(): void {
        const overlay = createUINode('V2PauseOverlay', this.root, W, H, 0, 0);
        const dim = overlay.addComponent(Graphics);
        dim.fillColor = new Color(2, 6, 18, 200);
        dim.rect(-W / 2, -H / 2, W, H);
        dim.fill();
        createLabel('V2PauseTitle', overlay, '已暂停', 42, '#E6F4FF', 400, 56, 0, 90, true);
        createLabel('V2PauseHint', overlay, '暂停期间波次与战斗不会推进', 18, '#9FD8FF', 460, 28, 0, 38, false);
        this.resumeButton = createButton(
            'V2ResumeButton',
            overlay,
            '继续战斗',
            { width: 240, height: 56, fill: '#2F80ED', fillPressed: '#4A9BFF', border: '#8CCBFF', fontSize: 24 },
            () => {
                this.controller.resume();
            },
            0,
            -40,
        );
        const exit = createButton(
            'V2PauseExitButton',
            overlay,
            '返回关卡选择',
            { width: 240, height: 50, fill: '#4A5568', fillPressed: '#5F6B7D', border: '#A0AEC0', fontSize: 20 },
            () => this.goToLevelSelect(),
            0,
            -112,
        );
        void exit;
        overlay.active = false;
        this.pauseOverlay = overlay;
    }

    private buildResultPanel(): void {
        const panel = createUINode('V2ResultPanel', this.root, 460, 300, 0, 10);
        const bg = panel.addComponent(Graphics);
        drawPanel(bg, 460, 300, '#0f172a', '#60a5fa', 22, 3, 250);
        createLabel('V2ResultTitle', panel, '战斗结算', 18, '#93c5fd', 200, 26, 0, 118, true);
        this.resultLabel = createLabel('V2ResultLabel', panel, '', 22, '#ffffff', 420, 130, 0, 24, true);
        this.resultBackButton = createButton(
            'V2ResultBackButton',
            panel,
            '返回关卡选择',
            { width: 240, height: 52, fill: '#2F80ED', fillPressed: '#4A9BFF', border: '#8CCBFF', fontSize: 22 },
            () => this.goToLevelSelect(),
            0,
            -100,
        );
        panel.active = false;
        this.resultPanel = panel;
    }

    // ------------------------------------------------------------------
    // 每帧刷新
    // ------------------------------------------------------------------

    private syncVisuals(dtSec: number): void {
        const snapshot = this.controller.getSnapshot();
        this.updateHud(snapshot);
        this.updateSlots(snapshot);
        this.updateOffers(snapshot);
        this.updateActions(snapshot);
        this.updatePause(snapshot);
        this.updateResult(snapshot);
        this.updateArt(snapshot);
        this.updateEffects(dtSec);
        this.drawBattle(snapshot);
    }

    private updateHud(s: V2BattleSnapshot): void {
        const set = (label: ReturnType<typeof createLabel> | null, text: string): void => {
            if (label && label.string !== text) {
                label.string = text;
            }
        };
        set(this.waveLabel, `波次 ${s.waveIndex}/${s.waveCount}${s.isBossWave ? ' · BOSS' : ''}`);
        set(this.lifeLabel, `生命 ${s.lives}/${s.maxLives}`);
        set(this.killLabel, `击杀 ${s.kills} 漏怪 ${s.leaks}`);
        set(this.energyLabel, `能量 ${s.energy}`);
        set(this.goldLabel, `金币 ${s.battleGold}`);
        set(this.bossLabel, s.isBossAlive ? 'BOSS 出现！' : s.isBossWave && s.waveIndex > 0 && !s.isBossAlive ? 'BOSS 已击败' : '');
        set(this.messageLabel, s.message);
    }

    private updateSlots(s: V2BattleSnapshot): void {
        for (const item of this.slotButtons) {
            const slot = s.slots.find((c) => c.slotId === item.slotId);
            if (!slot) {
                continue;
            }
            let text: string;
            let fill = '#1f2937';
            let border = '#475569';
            if (!slot.occupied) {
                text = s.pendingDeploymentUid ? '空位\n点击部署' : '空部署位';
                fill = s.pendingDeploymentUid ? '#14532d' : '#1f2937';
                border = s.pendingDeploymentUid ? '#22c55e' : '#475569';
            } else {
                const typeName = slot.typeId ? towerDisplayName(slot.typeId) : '炮塔';
                const status = slot.hasTarget ? '攻击中' : '搜索目标';
                text = `${typeName} Lv${slot.level ?? 1}\n${status}${slot.mergeable ? '\n可合成' : ''}`;
                if (slot.selected) {
                    fill = '#1e40af';
                    border = '#60a5fa';
                } else if (slot.mergeable) {
                    fill = '#14532d';
                    border = '#22c55e';
                } else {
                    fill = '#374151';
                    border = '#6b7280';
                }
            }
            if (item.button.label.string !== text) {
                item.button.setText(text);
            }
            this.setButtonFill(item.button, fill, border);
        }
    }

    private updateOffers(s: V2BattleSnapshot): void {
        for (let i = 0; i < this.offerButtons.length; i += 1) {
            const button = this.offerButtons[i];
            const offer = s.offers[i];
            if (offer) {
                button.setText(`${towerDisplayName(offer.typeId)}  ${offer.cost}能量`);
                const enabled = s.canRecruit && s.energy >= offer.cost;
                this.setButtonEnabled(button, enabled);
                this.setButtonFill(button, enabled ? '#1e3a8a' : '#374151', enabled ? '#3b82f6' : '#4b5563');
            } else {
                button.setText(s.pendingDeploymentUid ? '待部署' : s.canRefreshOffers ? '点击刷新' : '无选项');
                this.setButtonEnabled(button, false);
                this.setButtonFill(button, '#1f2937', '#374151');
            }
        }
        if (this.refreshButton) {
            const can = s.canRefreshOffers;
            this.setButtonEnabled(this.refreshButton, can);
            this.setButtonFill(this.refreshButton, can ? '#1e3a8a' : '#374151', can ? '#3b82f6' : '#4b5563');
            const text = (() => {
                switch (s.refreshBlockReason) {
                    case 'has-offers': return '已有选项';
                    case 'pending-deployment': return '先部署';
                    case 'slots-full': return '部署位满';
                    case 'insufficient-energy': return '能量不足';
                    case 'ended': return '本局结束';
                    default: return '刷新选项';
                }
            })();
            if (this.refreshButton.label.string !== text) {
                this.refreshButton.setText(text);
            }
        }
    }

    private updateActions(s: V2BattleSnapshot): void {
        const mergeVisible = s.mergeConfirm !== null;
        if (this.confirmButton) {
            this.confirmButton.node.active = mergeVisible;
            if (s.mergeConfirm) {
                this.setButtonEnabled(this.confirmButton, s.canConfirmMerge);
                this.setButtonFill(
                    this.confirmButton,
                    s.canConfirmMerge ? '#166534' : '#374151',
                    s.canConfirmMerge ? '#22c55e' : '#4b5563',
                );
            }
        }
        if (this.cancelMergeButton) {
            this.cancelMergeButton.node.active = mergeVisible;
        }
        if (this.mergeLabel) {
            const text = s.mergeConfirm
                ? `合成确认\n${towerDisplayName(s.mergeConfirm.typeId)} Lv${s.mergeConfirm.fromLevel} → Lv${s.mergeConfirm.toLevel}\n费用 ${s.mergeConfirm.cost}，释放一个槽位`
                : s.pendingDeploymentUid
                  ? '请点击高亮空槽完成部署。'
                  : '选择两个同类型、同等级炮塔进行合成。';
            if (this.mergeLabel.string !== text) {
                this.mergeLabel.string = text;
            }
        }
        if (this.startButton) {
            if (this.startButton.label.string !== s.nextWaveLabel) {
                this.startButton.setText(s.nextWaveLabel);
            }
            const canStart = s.canStartNextWave;
            this.setButtonEnabled(this.startButton, canStart);
            this.setButtonFill(this.startButton, canStart ? '#1d4ed8' : '#374151', canStart ? '#60a5fa' : '#4b5563');
        }
        if (this.pauseButton) {
            const canPause = s.state === V2BattleState.RUNNING && !s.paused;
            this.setButtonEnabled(this.pauseButton, canPause);
        }
    }

    private updatePause(s: V2BattleSnapshot): void {
        if (this.pauseOverlay) {
            this.pauseOverlay.active = s.paused;
        }
        if (this.resumeButton) {
            this.setButtonEnabled(this.resumeButton, s.canResume);
        }
    }

    private updateResult(s: V2BattleSnapshot): void {
        const ended = s.result !== null && (s.state === V2BattleState.SETTLEMENT || s.state === V2BattleState.VICTORY || s.state === V2BattleState.DEFEAT);
        if (this.resultPanel) {
            this.resultPanel.active = ended;
        }
        if (ended && s.result && this.resultLabel) {
            const key = `${s.result.levelId}:${s.result.victory}:${s.result.stars}:${s.result.kills}:${s.result.rewardCoins}:${s.result.saved}:${s.result.saveError ?? ''}`;
            if (key !== this.lastResultKey) {
                this.lastResultKey = key;
                const lines = [
                    formatBattleResultSummary(s.result),
                    `击杀 ${s.result.kills} · 耗时 ${s.result.durationSec.toFixed(1)}s${s.result.bossDefeated ? ' · Boss 已击败' : ''}`,
                ];
                if (s.result.victory) {
                    lines.push(s.result.saved
                        ? `获得金币 +${s.result.rewardCoins}${s.result.firstClearRewardGranted ? '（含首通奖励）' : ''}`
                        : `奖励保存失败${s.result.saveError ? `（${s.result.saveError}）` : ''}`);
                } else {
                    lines.push('失败不发放通关奖励');
                }
                this.resultLabel.string = lines.join('\n');
            }
            if (this.resultBackButton && s.result.saved === false) {
                // 存档失败仍允许返回，但按钮文案提示
                this.resultBackButton.setText('返回关卡选择');
            }
        }
    }

    // ------------------------------------------------------------------
    // 美术与绘制
    // ------------------------------------------------------------------

    private updateArt(_s: V2BattleSnapshot): void {
        const currentTowers = new Set<string>();
        for (const slot of this.controller.getSnapshot().slots) {
            if (!slot.uid || !slot.typeId) {
                continue;
            }
            currentTowers.add(slot.uid);
            const position = this.worldToScreen(slot.x, slot.y);
            let node: Node | null = this.towerArt.get(slot.uid) ?? null;
            if (!node) {
                const tint = slot.typeId === 'rapid' ? new Color(134, 239, 172, 255) : new Color(253, 186, 116, 255);
                const sprite = addArtSprite(this.artRoot, `V2TowerArt-${slot.uid}`, 'towers/tower_basic', {
                    width: 54,
                    height: 54,
                    x: position.x,
                    y: position.y,
                    tint,
                });
                node = sprite?.node ?? null;
                if (node) {
                    this.towerArt.set(slot.uid, node);
                }
            }
            if (node) {
                node.setPosition(position.x, position.y, 0);
                const scale = 1 + 0.1 * ((slot.level ?? 1) - 1);
                node.setScale(scale, scale, 1);
            }
        }
        for (const [uid, node] of this.towerArt) {
            if (!currentTowers.has(uid)) {
                node.removeFromParent();
                node.destroy();
                this.towerArt.delete(uid);
            }
        }

        const render = this.controller.getAdapter().getRenderState();
        const currentEnemies = new Set<number>();
        for (const enemy of render.enemies) {
            currentEnemies.add(enemy.id);
            const path = this.enemyArtPath(enemy.type);
            let node: Node | null = this.enemyArt.get(enemy.id) ?? null;
            if (!node) {
                const sprite = addArtSprite(this.artRoot, `V2EnemyArt-${enemy.id}`, path, {
                    width: enemy.radius * 2.2,
                    height: enemy.radius * 2.2,
                    x: enemy.x,
                    y: enemy.y,
                });
                node = sprite?.node ?? null;
                if (node) {
                    this.enemyArt.set(enemy.id, node);
                }
            }
            if (node) {
                node.setPosition(enemy.x, enemy.y, 0);
            }
        }
        for (const [id, node] of this.enemyArt) {
            if (!currentEnemies.has(id)) {
                node.removeFromParent();
                node.destroy();
                this.enemyArt.delete(id);
            }
        }
    }

    private enemyArtPath(type: string): string {
        if (type === 'fast') {
            return 'enemies/enemy_fast_purple';
        }
        if (type === 'tank') {
            return 'enemies/enemy_tank_blue';
        }
        if (type === 'boss') {
            return 'enemies/enemy_boss_red';
        }
        return 'enemies/enemy_normal_green';
    }

    private updateEffects(dt: number): void {
        const fx = this.controller.getAdapter().drainFx();
        for (const item of fx) {
            if (item.kind === 'hit') {
                this.effects.push({ x: item.x, y: item.y, age: 0, life: 0.18, radius: item.isCrit ? 22 : 14, kind: item.kind });
            } else if (item.kind === 'explosion') {
                this.effects.push({ x: item.x, y: item.y, age: 0, life: 0.32, radius: item.radius, kind: item.kind });
            } else if (item.kind === 'enemyDeath') {
                this.effects.push({ x: item.x, y: item.y, age: 0, life: 0.24, radius: 20, kind: item.kind });
            }
        }
        for (const effect of this.effects) {
            effect.age += dt;
        }
        this.effects = this.effects.filter((effect) => effect.age < effect.life);
    }

    private drawBattle(snapshot: V2BattleSnapshot): void {
        const g = this.battleGraphics;
        g.clear();
        const render = this.controller.getAdapter().getRenderState();

        for (const enemy of render.enemies) {
            const ratio = Math.max(0, Math.min(1, enemy.hp / enemy.maxHp));
            const width = Math.max(34, enemy.radius * 2);
            const y = enemy.y + enemy.radius + 9;
            g.fillColor = toColor('#111827', 220);
            g.roundRect(enemy.x - width / 2, y, width, 5, 2);
            g.fill();
            g.fillColor = ratio > 0.45 ? toColor('#22c55e') : toColor('#ef4444');
            g.roundRect(enemy.x - width / 2, y, width * ratio, 5, 2);
            g.fill();
            if (enemy.type === 'boss') {
                g.strokeColor = toColor('#fbbf24');
                g.lineWidth = 4;
                g.circle(enemy.x, enemy.y, enemy.radius + 6);
                g.stroke();
            }
        }

        for (const bullet of render.bullets) {
            g.fillColor = toColor('#fde68a');
            g.circle(bullet.x, bullet.y, Math.max(3, bullet.radius));
            g.fill();
        }

        for (const effect of this.effects) {
            const progress = effect.age / effect.life;
            const radius = effect.radius * (0.4 + progress * 0.8);
            g.strokeColor = effect.kind === 'explosion' ? toColor('#fb923c', 220) : toColor('#fef3c7', 220);
            g.lineWidth = 3;
            g.circle(effect.x, effect.y, radius);
            g.stroke();
        }

        for (const slot of snapshot.slots) {
            if (!slot.occupied) {
                continue;
            }
            const selected = slot.selected;
            const mergeable = slot.mergeable;
            g.strokeColor = selected ? toColor('#60a5fa') : mergeable ? toColor('#22c55e') : toColor('#94a3b8', 120);
            g.lineWidth = selected || mergeable ? 4 : 2;
            g.circle(slot.x, slot.y, 48);
            g.stroke();
        }
    }

    private clearArt(): void {
        for (const node of this.towerArt.values()) {
            node.removeFromParent();
            node.destroy();
        }
        for (const node of this.enemyArt.values()) {
            node.removeFromParent();
            node.destroy();
        }
        this.towerArt.clear();
        this.enemyArt.clear();
        this.effects = [];
        if (this.fxRoot && this.fxRoot.isValid !== false) {
            clearChildren(this.fxRoot);
        }
    }

    // ------------------------------------------------------------------
    // 工具 / 导航
    // ------------------------------------------------------------------

    private worldToScreen(x: number, y: number): { x: number; y: number } {
        return { x: BATTLE_X + x * BATTLE_SCALE, y: BATTLE_Y + y * BATTLE_SCALE };
    }

    private setButtonEnabled(button: UIButton, enabled: boolean): void {
        if (button.isEnabled() !== enabled) {
            button.setEnabled(enabled);
        }
    }

    private setButtonFill(button: UIButton, fill: string, border: string): void {
        const current = this.fillState.get(button.node);
        const key = `${fill}|${border}`;
        if (current !== key) {
            button.setFill(fill);
            button.setBorder(border);
            this.fillState.set(button.node, key);
        }
    }

    private refresh(dtSec: number): void {
        this.controller.update(dtSec);
        this.syncVisuals(dtSec);
    }

    private goToLevelSelect(): void {
        if (this.navigator.isLoading()) {
            return;
        }
        this.navigator.enterLevelSelect((result) => {
            if (!result.ok && this.messageLabel) {
                this.messageLabel.string = result.message;
            }
        });
    }
}
