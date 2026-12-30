/**
 * v2 正式战斗视图（G3：UI 组件组合入口）。
 *
 * 结构：
 *   V2BattleRoot
 *     ├── BattleRoot（缩放/定位的战场容器）
 *     │     ├── BattlefieldView（v1 BattlefieldArt 地图 + 兜底道路）
 *     │     ├── V2TowerView（炮塔外观/等级/开火后坐）
 *     │     ├── EnemyView（敌人移动定位/受击闪白/Boss 光环）
 *     │     ├── ProjectileView（弹丸/拖尾）
 *     │     └── EffectView（命中/爆炸/死亡/合成/升级/Boss/波次/胜负特效，对象池）
 *     ├── V2BattleHUD
 *     ├── RecruitPanel
 *     ├── MergePreview
 *     ├── InventoryPanel
 *     ├── TowerSlotView × 3
 *     ├── V2StartWave / V2BattleMessage / V2PauseButton / V2BattleBackButton
 *     ├── PausePanel（遮罩 + 继续/重开二次确认/返回/音效开关）
 *     └── ResultPanel（胜负/星级/统计/奖励/返回）
 *
 * 视图只负责显示与输入：所有业务事务调用 V2BattleController；不直接改存档
 * （音效开关与暂停面板设置读写 v2 存档 settings，属最小 UI 设置能力）。
 */

import { Color, Graphics, Node, UITransform } from 'cc';
import { createGraphicsNode, createLabel, createUINode, drawPanel, toColor } from '../../ui/uiWidgets';
import { addArtSprite } from '../../ui/ArtSprites';
import { V2_DESIGN_HEIGHT, V2_DESIGN_WIDTH } from '../config/V2GameConfig';
import { V2AppRuntime } from '../app/V2AppContext';
import { V2AdService } from '../ads/V2AdService';
import { createCocosSceneLoader } from '../navigation/V2CocosSceneLoader';
import { V2SceneNavigator, type V2SceneLoader } from '../navigation/V2SceneNavigator';
import { V2BattleController } from '../battle/V2BattleController';
import { V2BattleState, type V2BattleSnapshot } from '../battle/V2BattleTypes';
import { getV2BattleLevelConfig } from '../battle/V2BattleConfig';
import { V2_BATTLE_SLOT_POSITIONS } from '../battle/V2BattlefieldAdapter';
import { V2AudioBridge } from '../audio/V2AudioBridge';
import { V2BattleHUD } from '../ui/battle/V2BattleHUD';
import { RecruitPanel } from '../ui/battle/RecruitPanel';
import { InventoryPanel } from '../ui/battle/InventoryPanel';
import { TowerSlotView } from '../ui/battle/TowerSlotView';
import { MergePreview } from '../ui/battle/MergePreview';
import { PausePanel } from '../ui/battle/PausePanel';
import { ResultPanel } from '../ui/battle/ResultPanel';
import { V2BattleTutorial } from '../ui/battle/V2BattleTutorial';
import { V2Button } from '../ui/common/V2Button';
import { BattlefieldView } from './battle/BattlefieldView';
import { V2TowerView } from './battle/V2TowerView';
import { EnemyView } from './battle/EnemyView';
import { ProjectileView } from './battle/ProjectileView';
import { EffectView } from './battle/EffectView';

export interface V2BattleViewDeps {
    runtime?: V2AppRuntime;
    loader?: V2SceneLoader;
    /** 测试注入：覆盖关卡配置 */
    levelId?: string;
    seed?: number;
}

const W = V2_DESIGN_WIDTH;
const H = V2_DESIGN_HEIGHT;
const BATTLE_SCALE = 0.70;
const BATTLE_X = -122;
const BATTLE_Y = 4;

export class V2BattleView {
    readonly root: Node;

    private readonly runtime: V2AppRuntime;
    private readonly navigator: V2SceneNavigator;
    private readonly levelId: string;
    private readonly seed: number | undefined;
    private readonly audio: V2AudioBridge;

    private controller!: V2BattleController;
    private battleRoot!: Node;
    private battlefieldView!: BattlefieldView;
    private towerView!: V2TowerView;
    private enemyView!: EnemyView;
    private projectileView!: ProjectileView;
    private effectView!: EffectView;

    private hud!: V2BattleHUD;
    private recruitPanel!: RecruitPanel;
    private inventoryPanel!: InventoryPanel;
    private mergePreview!: MergePreview;
    private pausePanel!: PausePanel;
    private resultPanel!: ResultPanel;
    private tutorial: V2BattleTutorial | null = null;
    private lastTutorialStep = -1;
    private slotViews: TowerSlotView[] = [];
    private startButton!: V2Button;
    private pauseButton!: V2Button;
    private backButton!: V2Button;
    private messageLabel!: ReturnType<typeof createLabel>;

    private destroyed = false;
    private lastState: string = '';
    private lastWaveIndex = 0;
    private lastBossAlive = false;
    private lastResultKey = '';
    private lastKills = 0;

    constructor(parent: Node, deps?: V2BattleViewDeps) {
        this.runtime = deps?.runtime ?? V2AppRuntime.getInstance();
        this.navigator = new V2SceneNavigator(
            this.runtime,
            deps?.loader ?? createCocosSceneLoader(),
            deps?.seed,
        );
        this.levelId = deps?.levelId ?? this.resolveLevelId();
        this.seed = deps?.seed;

        this.root = createUINode('V2BattleRoot', parent, W, H, 0, 0);
        this.root.getComponent(UITransform)?.setContentSize(W, H);

        this.drawBackground();
        this.audio = new V2AudioBridge(this.root);
        this.applyAudioSettings();

        this.buildBattleLayer();
        this.buildUi();
        this.createController();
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

    private applyAudioSettings(): void {
        const settings = this.runtime.save.getData().settings;
        this.audio.applySaveSettings(settings);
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

    getAudio(): V2AudioBridge {
        return this.audio;
    }

    update(dtSec: number): void {
        if (this.destroyed) {
            return;
        }
        this.controller.update(dtSec);
        this.refresh(dtSec);
    }

    destroy(): void {
        if (this.destroyed) {
            return;
        }
        this.destroyed = true;
        this.controller.destroy();
        this.cleanupViews();
        this.audio.destroy();
        if (this.root && this.root.isValid !== false) {
            this.root.destroy();
        }
    }

    // ------------------------------------------------------------------
    // 构建
    // ------------------------------------------------------------------

    private drawBackground(): void {
        const bg = createGraphicsNode('V2BattleBg', this.root, W, H, 0, 0);
        bg.fillColor = new Color(8, 18, 40, 255);
        bg.rect(-W / 2, -H / 2, W, H);
        bg.fill();
        bg.strokeColor = new Color(40, 90, 150, 55);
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

    private buildBattleLayer(): void {
        this.battleRoot = createUINode('BattleRoot', this.root, W, H, BATTLE_X, BATTLE_Y);
        this.battleRoot.setScale(BATTLE_SCALE, BATTLE_SCALE, 1);
        this.battlefieldView = new BattlefieldView(this.battleRoot);
        this.towerView = new V2TowerView(this.battleRoot, {
            onFired: (slot, x, y) => {
                this.audio.playEvent('tower_fire', 0.5);
                this.effectView?.spawn('hit', x + 24, y + 6, { radius: 10 });
                void slot;
            },
        });
        this.enemyView = new EnemyView(this.battleRoot);
        this.projectileView = new ProjectileView(this.battleRoot);
        this.effectView = new EffectView(this.battleRoot);
    }

    private buildUi(): void {
        this.hud = new V2BattleHUD(this.root);

        // 槽位
        for (const position of V2_BATTLE_SLOT_POSITIONS) {
            const screen = this.worldToScreen(position.x, position.y);
            this.slotViews.push(
                new TowerSlotView({
                    slotId: position.slotId,
                    parent: this.root,
                    x: screen.x,
                    y: screen.y,
                    onClick: (slotId) => this.onSlotClick(slotId),
                    onSound: (event) => this.audio.playEvent(event),
                }),
            );
        }

        // 右侧面板组
        this.recruitPanel = new RecruitPanel(this.root, {
            onRefresh: () => this.onRefreshOffers(),
            onChooseOffer: (index) => this.onChooseOffer(index),
            onSound: (event) => this.audio.playEvent(event),
        });
        this.mergePreview = new MergePreview(this.root, {
            onConfirm: () => this.onConfirmMerge(),
            onCancel: () => this.onCancelMerge(),
            onSound: (event) => this.audio.playEvent(event),
        });
        this.inventoryPanel = new InventoryPanel(this.root);

        this.startButton = new V2Button({
            name: 'V2StartWave',
            parent: this.root,
            text: '开始第一波',
            style: { width: 220, height: 40, fill: '#1d4ed8', border: '#60a5fa', fontSize: 17, radius: 10 },
            onClick: () => this.onStartNextWave(),
            x: 348,
            y: -76,
            onSound: (event) => this.audio.playEvent(event),
        });

        this.messageLabel = createLabel('V2BattleMessage', this.root, '', 13, '#fde68a', 236, 46, 348, -126);

        this.pauseButton = new V2Button({
            name: 'V2PauseButton',
            parent: this.root,
            text: '暂停',
            style: { width: 102, height: 32, fill: '#7c3aed', border: '#c4b5fd', fontSize: 14, radius: 9 },
            onClick: () => this.onPause(),
            x: 294,
            y: -278,
            onSound: (event) => this.audio.playEvent(event),
        });
        this.backButton = new V2Button({
            name: 'V2BattleBackButton',
            parent: this.root,
            text: '返回关卡',
            style: { width: 102, height: 32, fill: '#2B6CB0', border: '#7FC4FF', fontSize: 14, radius: 9 },
            onClick: () => this.goToLevelSelect(),
            x: 402,
            y: -278,
            onSound: (event) => this.audio.playEvent(event),
        });

        createLabel('V2BattleHint', this.root, '点击槽位部署/选择炮塔：同类型同级可合成；炮塔自动攻击射程内敌人', 13, '#94a3b8', 560, 22, -122, -300);

        this.pausePanel = new PausePanel(this.root, {
            onResume: () => this.onResume(),
            onRestart: () => this.restartBattle(),
            onExit: () => this.goToLevelSelect(),
            onToggleMute: (muted) => this.onToggleMute(muted),
            onSound: (event) => this.audio.playEvent(event),
        });
        this.pausePanel.setMuted(this.audio.isMuted());

        this.resultPanel = new ResultPanel(this.root, {
            onBackToLevelSelect: () => this.goToLevelSelect(),
            onWatchGoldAd: () => {
                void this.onWatchGoldAd();
            },
            onWatchReviveAd: () => {
                void this.onWatchReviveAd();
            },
            onGiveUpRevive: () => this.onGiveUpRevive(),
            onSound: (event) => this.audio.playEvent(event),
        });

        // G4：第一关新手引导（只在 level-01 且 tutorialDone=false 时显示）
        this.tutorial = new V2BattleTutorial({
            parent: this.root,
            save: this.runtime.save,
            levelId: this.levelId,
            onSound: (event) => this.audio.playEvent(event),
        });
    }

    private createController(): void {
        this.controller = new V2BattleController({
            levelId: this.levelId,
            progression: this.runtime.progression,
            save: this.runtime.save,
            seed: this.seed,
            enableReviveFlow: true,
            // G5：使用运行时广告适配器（默认不可用；测试/微信环境由 V2AppRuntime 注入）
            adService: new V2AdService(this.runtime.ads),
        });
        this.lastState = '';
        this.lastWaveIndex = 0;
        this.lastBossAlive = false;
        this.lastResultKey = '';
        this.lastKills = 0;
        this.lastTutorialStep = -1;
    }

    private cleanupViews(): void {
        this.towerView?.destroy();
        this.enemyView?.destroy();
        this.projectileView?.destroy();
        this.effectView?.destroy();
        this.battlefieldView?.destroy();
        this.hud?.destroy();
        this.recruitPanel?.destroy();
        this.inventoryPanel?.destroy();
        this.mergePreview?.destroy();
        this.pausePanel?.destroy();
        this.resultPanel?.destroy();
        this.tutorial?.destroy();
        this.tutorial = null;
        for (const slot of this.slotViews) {
            slot.destroy();
        }
        this.slotViews = [];
    }

    // ------------------------------------------------------------------
    // 每帧刷新
    // ------------------------------------------------------------------

    private refresh(dtSec: number): void {
        const s = this.controller.getSnapshot();
        this.hud.update(s);
        for (const slotView of this.slotViews) {
            const slot = s.slots.find((x) => x.slotId === slotView.slotId);
            slotView.update(slot, s.pendingDeploymentUid !== null);
        }
        this.recruitPanel.update(s);
        this.inventoryPanel.update(s);
        this.mergePreview.update(s);
        this.pausePanel.update(s.paused, s.canResume);
        this.updateTopButtons(s);
        if (this.messageLabel && this.messageLabel.string !== s.message) {
            this.messageLabel.string = s.message;
        }

        // 战斗表现层
        const paused = s.paused;
        const adapter = this.controller.getAdapter();
        const render = adapter.getRenderState();
        this.enemyView.update(render.enemies, paused ? 0 : dtSec);
        this.projectileView.update(render.bullets);
        const volleyCounts = new Map<string, number>();
        for (const rt of adapter.sim.getV2TowerRuntimes()) {
            volleyCounts.set(rt.towerId, rt.volleyCount);
        }
        this.towerView.update(s.slots, volleyCounts, paused ? 0 : dtSec);

        // 事件驱动：特效 + 音效
        this.processBattleFx(paused ? 0 : dtSec, s);
        this.processStateTransitions(s);

        // 结算面板（G4：带广告/复活状态）
        const reviveState = this.controller.getReviveState();
        const goldState = this.controller.getVictoryGoldDoubleState();
        const adState = {
            canGoldDouble: goldState.canClaim,
            goldDoubleClaimed: goldState.claimed,
            goldDoubleBonus: goldState.bonus,
            awaitingRevive: reviveState.canRevive,
            reviveUsed: reviveState.reviveUsed,
        };
        const showResultPanel = s.result !== null || reviveState.canRevive;
        if (showResultPanel && s.result === null) {
            // 等待复活决策（尚未结算）：面板以失败样式显示但无结果对象
            const pendingResult = this.buildPendingDefeatResult(s);
            const panelState = this.resultPanel.update(pendingResult, adState);
            if (panelState.becameVisible && this.lastResultKey !== `${s.levelId}:defeat-pending`) {
                this.lastResultKey = `${s.levelId}:defeat-pending`;
                this.audio.playEvent('defeat');
                this.effectView.spawn('defeat', 0, 0);
            }
        } else {
            const panelState = this.resultPanel.update(s.result, adState);
            if (panelState.becameVisible && this.lastResultKey !== `${s.result?.levelId}:${s.result?.victory}`) {
                this.lastResultKey = `${s.result?.levelId}:${s.result?.victory}`;
                const victory = panelState.victory;
                this.audio.playEvent(victory ? 'victory' : 'defeat');
                this.effectView.spawn(victory ? 'victory' : 'defeat', 0, 0);
            }
        }

        // 第一关新手引导
        this.tutorial?.update(s, dtSec);
    }

    /** 等待复活决策时用于结算面板展示的「待定失败结果」（不写入存档） */
    private buildPendingDefeatResult(s: V2BattleSnapshot) {
        return {
            levelId: s.levelId,
            levelOrder: s.levelOrder,
            victory: false,
            stars: 0,
            kills: s.kills,
            leaks: s.leaks,
            waveReached: s.waveIndex,
            waveCount: s.waveCount,
            durationSec: s.durationSec,
            livesRemaining: s.lives,
            maxLives: s.maxLives,
            bossDefeated: false,
            battleGold: s.battleGold,
            rewardCoins: 0,
            firstClearRewardGranted: false,
            saved: true,
        };
    }

    private updateTopButtons(s: V2BattleSnapshot): void {
        this.startButton.setText(s.nextWaveLabel);
        const canStart = s.canStartNextWave;
        this.startButton.setEnabled(canStart);
        this.startButton.setFill(canStart ? '#1d4ed8' : '#374151', canStart ? '#60a5fa' : '#4b5563');

        const canPause = s.state === V2BattleState.RUNNING && !s.paused;
        this.pauseButton.setEnabled(canPause);
        this.pauseButton.setFill(canPause ? '#7c3aed' : '#374151', canPause ? '#c4b5fd' : '#4b5563');

        // 结算后隐藏/禁用操作按钮，避免误触
        const ended = s.result !== null;
        this.startButton.setVisible(!ended);
        this.recruitPanel.setVisible(!ended);
        this.mergePreview.setVisible(!ended);
        this.pauseButton.setVisible(!ended);
    }

    private processBattleFx(dtSec: number, s: V2BattleSnapshot): void {
        const fx = this.controller.getAdapter().drainFx();
        for (const item of fx) {
            switch (item.kind) {
                case 'hit':
                    this.effectView.spawn('hit', item.x, item.y, { radius: item.isCrit ? 18 : 12 });
                    this.audio.playEvent(item.isCrit ? 'crit' : 'hit', 0.6);
                    break;
                case 'explosion':
                    this.effectView.spawn('explosion', item.x, item.y, { radius: Math.max(40, item.radius) });
                    this.audio.playEvent('explode', 0.7);
                    break;
                case 'enemyDeath':
                    this.effectView.spawn('enemyDeath', item.x, item.y);
                    this.audio.playEvent('enemy_die', 0.7);
                    break;
                case 'enemyReachEnd':
                    this.effectView.spawn('enemyReachEnd', item.x, item.y);
                    this.audio.playEvent('leak', 0.9);
                    break;
                case 'split':
                case 'chain':
                case 'reflect':
                    // v2 正式模式不使用旧技能特效
                    break;
                default:
                    break;
            }
        }
        // 击杀额外提示：击杀数增加时不做额外音效（enemyDeath 已覆盖）
        if (s.kills > this.lastKills) {
            this.lastKills = s.kills;
        }
        this.effectView.update(dtSec, s.paused);
    }

    private processStateTransitions(s: V2BattleSnapshot): void {
        // Boss 出现
        if (s.isBossAlive && !this.lastBossAlive) {
            this.audio.playEvent('explode', 1);
            this.effectView.spawn('bossSpawn', 430, 70);
        }
        // Boss 击败（isBossAlive 从 true → false 且处于第 8 波之后/结算）
        if (!s.isBossAlive && this.lastBossAlive && (s.waveIndex >= s.waveCount || s.state === V2BattleState.SETTLEMENT)) {
            this.audio.playEvent('explode', 1);
            this.effectView.spawn('bossDeath', 200, -90);
        }
        this.lastBossAlive = s.isBossAlive;

        // 波次清空
        if (s.state === V2BattleState.WAVE_CLEAR && this.lastState !== V2BattleState.WAVE_CLEAR) {
            this.audio.playEvent('wave_clear', 0.6);
            this.effectView.spawn('waveClear', 0, 70);
        }
        // 结算前状态（胜利/失败）音效由 ResultPanel 首次显示触发，避免重复
        this.lastState = s.state;
        this.lastWaveIndex = s.waveIndex;
    }

    // ------------------------------------------------------------------
    // 交互回调（所有业务调用控制器）
    // ------------------------------------------------------------------

    private onRefreshOffers(): void {
        this.controller.generateOffers();
    }

    private onChooseOffer(index: number): void {
        const ok = this.controller.chooseOffer(index);
        if (ok) {
            this.audio.playEvent('recruit', 0.8);
        }
    }

    private onSlotClick(slotId: string): void {
        const before = this.controller.getSnapshot();
        const wasPending = before.pendingDeploymentUid !== null;
        this.controller.handleSlotClick(slotId);
        const after = this.controller.getSnapshot();
        if (wasPending && after.pendingDeploymentUid === null && after.deployedCount > before.deployedCount) {
            // 部署成功已在点击前播放 deploy 音效，这里不重复
        }
    }

    private onConfirmMerge(): void {
        const beforeSlots = this.controller.getSnapshot().slots;
        const ok = this.controller.confirmMerge();
        if (ok) {
            this.audio.playEvent('merge', 0.9);
            const merged = beforeSlots.find((x) => x.selected) ?? beforeSlots.find((x) => x.occupied);
            if (merged) {
                this.effectView.spawn('merge', merged.x, merged.y, { radius: 60 });
            }
        }
    }

    private onCancelMerge(): void {
        this.controller.cancelMerge();
    }

    private onStartNextWave(): void {
        this.controller.startNextWave();
    }

    private onPause(): void {
        if (this.controller.pause()) {
            this.pausePanel.setMuted(this.audio.isMuted());
        }
    }

    private onResume(): void {
        this.controller.resume();
    }

    private onToggleMute(muted: boolean): void {
        this.audio.setMuted(muted);
        const settings = this.runtime.save.getData().settings;
        settings.muted = muted;
        settings.sound = !muted;
        this.runtime.save.save();
    }

    /** G4：胜利后看广告领取额外金币 */
    private async onWatchGoldAd(): Promise<void> {
        const result = await this.controller.claimVictoryGoldDouble();
        if (result.ok) {
            this.audio.playEvent('ui_button');
            const s = this.controller.getSnapshot();
            if (s.result && this.resultPanel) {
                this.resultPanel.refreshForAd(s.result, this.buildAdState());
            }
        } else {
            this.messageLabel.string = `广告未完成（${result.status}），未发放额外金币`;
        }
    }

    /** G4：失败后看广告复活 */
    private async onWatchReviveAd(): Promise<void> {
        const result = await this.controller.requestRevive();
        if (result.ok) {
            this.audio.playEvent('ui_button');
            this.messageLabel.string = this.controller.getSnapshot().message;
        } else {
            this.messageLabel.string = `广告未完成（${result.status}），未复活`;
        }
    }

    /** G4：放弃复活，按失败结算 */
    private onGiveUpRevive(): void {
        if (this.controller.abandonAfterDefeat()) {
            this.audio.playEvent('ui_button');
        }
    }

    private buildAdState() {
        const reviveState = this.controller.getReviveState();
        const goldState = this.controller.getVictoryGoldDoubleState();
        return {
            canGoldDouble: goldState.canClaim,
            goldDoubleClaimed: goldState.claimed,
            goldDoubleBonus: goldState.bonus,
            awaitingRevive: reviveState.canRevive,
            reviveUsed: reviveState.reviveUsed,
        };
    }

    /** 重新开始：销毁旧控制器与战斗表现层，重建控制器与战场视图（不重复创建 UI 组件） */
    private restartBattle(): void {
        this.controller.destroy();
        // 清理战场表现层节点并重建（炮塔/敌人/弹丸/特效）
        this.towerView.destroy();
        this.enemyView.destroy();
        this.projectileView.destroy();
        this.effectView.destroy();
        const children = this.battleRoot.children.slice();
        for (const child of children) {
            child.removeFromParent();
            child.destroy();
        }
        this.battlefieldView = new BattlefieldView(this.battleRoot);
        this.towerView = new V2TowerView(this.battleRoot, {
            onFired: (_slot, x, y) => {
                this.audio.playEvent('tower_fire', 0.5);
                this.effectView?.spawn('hit', x + 24, y + 6, { radius: 10 });
            },
        });
        this.enemyView = new EnemyView(this.battleRoot);
        this.projectileView = new ProjectileView(this.battleRoot);
        this.effectView = new EffectView(this.battleRoot);
        this.createController();
        this.refresh(0);
    }

    // ------------------------------------------------------------------
    // 工具 / 导航
    // ------------------------------------------------------------------

    private worldToScreen(x: number, y: number): { x: number; y: number } {
        return { x: BATTLE_X + x * BATTLE_SCALE, y: BATTLE_Y + y * BATTLE_SCALE };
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

void drawPanel;
void addArtSprite;
void toColor;
