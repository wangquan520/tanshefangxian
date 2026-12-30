/**
 * GameManager —— 游戏流程总控组件（挂载在 Canvas 节点上，sign.md 10.2 core/GameManager.ts）
 *
 * 职责：
 *  - 全局状态：GameState / SaveManager / 当前关卡 / BattleSimulation 实例 / 当前派生属性（applyUpgradesToConfig）；
 *  - 运行时节点构建：Canvas 下分 BattleRoot（bg → mirror → enemies → bullets → tower → fx）与 UIRoot（MainUI / BattleUI / SkillUI / ResultUI）；
 *  - 流程：MainMenu（开始游戏 / 关卡选择 / 炮塔升级）→ Battle → SkillSelect（覆盖层）→ Result（胜/败）→ 下一关 / 重新开始 / 回主菜单；
 *  - 输入：点击反射镜旋转（触摸点 → 仿真坐标 → 命中旋转矩形 → sim.rotateMirror(rotateStepDeg) + 镜面 flash 反馈）；
 *  - 每帧：Battle 状态下 sim.update(min(dt,0.1)) → 读取 getRenderState() 刷新渲染 → drainFx() 播放特效；
 *  - 对象池：敌人与子弹通过 ObjectPool<Enemy>/ObjectPool<Bullet> 复用节点；
 *  - 暂停：监听 pauseChanged，暂停时 sim.update 不再推进并显示暂停遮罩；
 *  - 清理：onDestroy 取消全部 eventBus 监听并停止一切状态更新。
 *
 * 坐标系：Canvas 本地坐标原点在画布中心、x 向右、y 向上；设计分辨率 960×640 与 BattlefieldConfig 一致。
 * 注意：本机没有 Cocos Creator 编辑器，本组件只通过 types/cc.d.ts 做类型检查，未在编辑器实机验证。
 */

import {
    _decorator,
    Color,
    Component,
    EventMouse,
    EventTouch,
    Graphics,
    Layers,
    Node,
    resources,
    Sprite,
    SpriteFrame,
    UITransform,
    profiler,
} from 'cc';
import {
    GameConfig,
    LEVEL_COUNT,
    type EnemyType,
} from './ConfigManager';
import { eventBus, GameState } from './EventManager';
import {
    ANIM_SPECS,
    DESIGN_HEIGHT,
    DESIGN_WIDTH,
    MIRROR_DRAG_MIN_RADIUS,
    MIRROR_DRAG_THRESHOLD_PX,
    adGoldDoubleExtra,
    clampDt,
    computeResultSummary,
    dragMirrorAngle,
    pickHitMirror,
    pointerAngleDeg,
    pointerDistance,
    uiToSim,
    validateCanvasSize,
    type ResultSummary,
} from './BattleViewHelpers';
import { ObjectPool } from './ObjectPool';
import { assetProvider, type AssetProvider } from './AssetProvider';
import { AudioManager } from './AudioManager';
import { isDebugStatsEnabled } from './DebugConfig';
import { getTutorialHint, shouldShowTutorial, type TutorialHint } from './TutorialConfig';
import { applyUpgradesToConfig, type DerivedStats, type UpgradeResult } from '../progression/UpgradeManager';
import { SaveManager, type SaveData } from '../progression/SaveManager';
import { wechatAdapter, getAdUnitIds } from '../platform/WeChatAdapter';
import { getSkillById } from '../skill/SkillConfig';
import { BattleSimulation, type BattleFx, type BattleRenderState, type BulletState, type EnemyState } from '../battle/BattleSimulation';
import { DEFAULT_BATTLEFIELD, type MirrorPlacement } from '../battle/BattlefieldConfig';
import { Mirror } from '../battle/Mirror';
import { Tower } from '../battle/Tower';
import { Bullet } from '../battle/Bullet';
import { Enemy } from '../battle/Enemy';
import { MainUI } from '../ui/MainUI';
import { BattleUI, type OwnedSkillHudEntry } from '../ui/BattleUI';
import { SkillUI } from '../ui/SkillUI';
import { ResultUI } from '../ui/ResultUI';
import { createUINode } from '../ui/uiWidgets';
import { buildBattlefieldArt } from '../render/BattlefieldArt';
import { TrajectoryPreview } from '../render/TrajectoryPreview';
import {
    HUMAN_SCENARIOS,
    HumanPlaytestController,
    createHumanRng,
    parseHumanPlaytestConfig,
    snapshotEnemies,
    operationsToCsv,
    enemyResultsToCsv,
    damageEventsToCsv,
    type HumanPlaytestConfig,
    type HumanPlaytestSession,
    type HumanScenarioId,
    type HumanPlaytestMode,
} from '../experimental/HumanPlaytest';
import { HumanPlaytestPanel, type HumanPanelState } from '../experimental/HumanPlaytestPanel';
import { ProjectileAttributionCollector } from '../battle/ProjectileAttributionCollector';
import { BattleStatsCollector } from '../battle/BattleStats';
import {
    ThreatController,
    THREAT_DECISION_INTERVAL_SEC,
    THREAT_MIN_ANGLE_INTERVAL_SEC,
} from '../battle/ThreatStrategyExperiment';

const { ccclass, property } = _decorator;

/** 单帧最大模拟步长（与 clampDt 一致） */
const MAX_DT = 0.1;

/** 内部特效类型 */
type FxKind = 'explosion' | 'chain' | 'split' | 'reflect' | 'hit' | 'reachEnd' | 'deathBurst' | 'hitSpark' | 'shockwave';

/** 反射镜拖拽旋转状态（触摸/鼠标按住镜面后记录） */
interface MirrorDragState {
    mirrorIndex: number;
    pointerId: number;
    /** 按下时的 UI 坐标（用于拖动阈值判定） */
    startUiX: number;
    startUiY: number;
    /** 上一次有效指针极角（度，相对镜心；指针距镜心过近时保持上一次有效值） */
    lastPointerDeg: number;
    /** 按下瞬间（步进旋转之前）的镜面角度，进入拖动模式时撤销这次步进，避免跳变 */
    angleBeforeStep: number;
    /** 是否已判定为拖动（位移超过阈值） */
    moved: boolean;
}

interface ActiveFx {
    root: Node;
    sprite: Sprite;
    gfx: Graphics;
    kind: FxKind;
    frames: SpriteFrame[];
    fps: number;
    elapsed: number;
    duration: number;
    x: number;
    y: number;
    /** 帧/占位最终显示边长 */
    size: number;
    /** 暴击/反射等颜色 */
    color: Color;
    /** 连锁折线点（world/sim 坐标） */
    points: { x: number; y: number }[];
    /** 是否已配置贴图（false 走 Graphics 回退） */
    useFrames: boolean;
}

/** GameManager：挂在 Canvas 上，运行时构建全部战斗与 UI 节点（sign.md 10.2） */
@ccclass('GameManager')
export class GameManager extends Component {
    // ---------------- 全局状态 ----------------
    private saveManager!: SaveManager;
    private save!: SaveData;
    private state: GameState = GameState.Boot;
    private level = 1;
    private sim: BattleSimulation | null = null;
    private derived: DerivedStats | null = null;

    // ---------------- 节点层级 ----------------
    private sceneBuilt = false;
    private battleRoot: Node | null = null;
    private bgLayer: Node | null = null;
    private mirrorLayer: Node | null = null;
    private enemyLayer: Node | null = null;
    private bulletLayer: Node | null = null;
    private trajectoryLayer: Node | null = null;
    private towerLayer: Node | null = null;
    private fxLayer: Node | null = null;
    private uiRoot: Node | null = null;
    private mainUiNode: Node | null = null;
    private battleUiNode: Node | null = null;
    private skillUiNode: Node | null = null;
    private resultUiNode: Node | null = null;
    private skillFlash: Sprite | null = null;
    private skillFlashTimer = 0;
    private readonly skillFlashDuration = 0.42;

    // ---------------- 组件引用 ----------------
    private mirrorViews: Mirror[] = [];
    private towerView: Tower | null = null;
    private trajectoryPreview: TrajectoryPreview | null = null;
    private lastTrajectoryKey = '';
    private mainUI: MainUI | null = null;
    private battleUI: BattleUI | null = null;
    private skillUI: SkillUI | null = null;
    private resultUI: ResultUI | null = null;

    // ---------------- 对象池与渲染映射 ----------------
    private bulletPool: ObjectPool<Bullet> | null = null;
    private enemyPool: ObjectPool<Enemy> | null = null;
    private activeBullets = new Map<number, Bullet>();
    private activeEnemies = new Map<number, Enemy>();
    private lastEnemyStates = new Map<number, EnemyState>();
    private dyingEnemies = new Set<Enemy>();

    // ---------------- 特效 ----------------
    private activeFx: ActiveFx[] = [];
    private idleFxNodes: Node[] = [];
    private fxNodeParts = new Map<Node, { sprite: Sprite; gfx: Graphics }>();

    // ---------------- 战斗结果与广告状态 ----------------
    private battleResolved = false;
    private goldDoubled = false;
    private resultBase: {
        won: boolean;
        level: number;
        waveIndex: number;
        killCount: number;
        battleGold: number;
        rewardGold: number;
    } | null = null;
    private adBusy = false;

    // ---------------- Step 5：音频 / 引导 / 生命周期 ----------------
    private audio: AudioManager | null = null;
    /** 本局是否已旋转过反射镜（新手引导步骤判断用） */
    private tutorialRotated = false;
    /** 本局是否已选择过技能（新手引导步骤判断用） */
    private tutorialSkillChosen = false;
    /** 当前引导提示（缓存，避免每帧重复计算） */
    private tutorialHint: TutorialHint = { visible: false, step: 'done', text: '' };
    /** 切后台自动保存：onAppHide 返回的取消订阅函数 */
    private offAppHide: (() => void) | null = null;
    /** 切后台自动保存：onAppShow 返回的取消订阅函数 */
    private offAppShow: (() => void) | null = null;
    /** 因切后台而自动暂停的次数（调试/测试用） */
    private autoPausedCount = 0;
    /** 是否曾经保存过（用于幂等/调试） */
    private lastSaveOk = true;
    /** 组件是否已销毁（onDestroy 置 true；迟到回调据此安全返回） */
    private destroyed = false;
    /** 当前正在进行的反射镜拖拽（null 表示无） */
    private mirrorDrag: MirrorDragState | null = null;
    /** 开发调试面板是否已开启（默认 false；正式画面不显示 FPS 面板） */
    private debugStatsEnabled = false;

    // ---------------- 真人操作原型（仅开发开关启用） ----------------
    private humanConfig: HumanPlaytestConfig | null = null;
    private humanController: HumanPlaytestController | null = null;
    private humanPanel: HumanPlaytestPanel | null = null;
    private humanTraceCollector: ProjectileAttributionCollector | null = null;
    private humanStatsCollector: BattleStatsCollector | null = null;
    private humanThreatController: ThreatController | null = null;
    private humanSpawnCursor = 0;
    private humanTraceCursor = 0;
    private humanSessionFinalized = false;
    private humanLastExport: HumanPlaytestSession | null = null;

    // ---------------- 其他 ----------------
    private skillsTextDirty = true;
    private skillsTextCache = '';
    private skillsEntriesCache: OwnedSkillHudEntry[] = [];
    private unsubs: Array<() => void> = [];
    private canvasWidth = DESIGN_WIDTH;
    private canvasHeight = DESIGN_HEIGHT;

    // ------------------------------------------------------------------
    // 生命周期
    // ------------------------------------------------------------------

    start(): void {
        try {
            this.saveManager = new SaveManager(wechatAdapter.storage);
            this.save = this.saveManager.load();
        } catch (err) {
            console.error('[GameManager] 存档初始化失败，使用内存回退:', err);
            this.saveManager = new SaveManager();
            this.save = this.saveManager.load();
        }

        // Canvas 尺寸校验：BattlefieldConfig / 场景节点固定 960×640；若 Canvas UITransform 尺寸不一致给出警告，
        // 并始终以设计分辨率 960×640 作为 uiToSim 的换算基准（避免触摸点整体偏移；详见 README「Canvas 适配策略」）
        const canvasUi = this.node.getComponent(UITransform);
        const rawW = canvasUi ? canvasUi.width : NaN;
        const rawH = canvasUi ? canvasUi.height : NaN;
        const fit = validateCanvasSize(rawW, rawH);
        if (!fit.matches) {
            console.warn(`[GameManager] ${fit.warning}`);
        }
        this.canvasWidth = fit.simWidth;
        this.canvasHeight = fit.simHeight;

        // 调试面板开关（第 7 项）：正式游戏画面默认隐藏引擎 FPS/性能统计面板；
        // 仅当显式打开开发调试开关（__TANCE_DEBUG__ / ?debug=1 / tance_debug_stats）时才调用 profiler.showStats()
        this.applyDebugStatsSetting();

        this.buildScene();
        this.bindEvents();
        this.bindLifecycle();
        this.enterMainMenu();
        this.initHumanPlaytest();

        // 音频管理（无音频素材时全部 no-op；设置来自存档 settings.muted / volume，缺省不静音、音量 1）
        this.audio = new AudioManager({
            muted: this.save.settings?.muted,
            volume: this.save.settings?.volume,
        });
        this.audio.init(this.node);
        // 启动后立即预热全部音效（每个音效只尝试加载一次，失败静默），避免首次播放时因 clip 尚未加载而被吞掉
        this.audio.preloadAll();

        // 预加载贴图（不阻塞主界面；完成后刷新炮塔/反射镜/池内 Enemy 与 Bullet 贴图）
        assetProvider.preload((available) => {
            // m3：组件销毁后异步回调可能到达，isValid / node.isValid / destroyed 任一为 false 直接返回
            if (this.destroyed || !this.isValid || !this.node || !this.node.isValid) {
                return;
            }
            this.refreshBattleTextures();
            this.mainUI?.refresh();
        });
    }

    /**
     * 第 7 项：按开发调试开关显示/隐藏引擎 FPS 性能统计面板。
     *  - 默认（正式画面）：profiler.hideStats()，确保左下角不显示 FPS/DrawCall 调试面板；
     *  - 开发开关打开：profiler.showStats()；
     *  - profiler 不可用（如非完整引擎/测试环境）时静默跳过，不抛异常。
     */
    private applyDebugStatsSetting(): void {
        let enabled = false;
        try {
            enabled = isDebugStatsEnabled({ storage: this.saveManager ? wechatAdapter.storage : undefined });
        } catch {
            enabled = false;
        }
        this.debugStatsEnabled = enabled;
        try {
            if (profiler) {
                if (enabled) {
                    profiler.showStats();
                } else {
                    profiler.hideStats();
                }
            }
        } catch (err) {
            console.warn('[GameManager] 切换性能统计面板失败（忽略）:', err);
        }
    }

    update(dt: number): void {
        // m3 / m12：组件已销毁（或节点已失效）时不再推进任何逻辑
        if (this.destroyed || !this.isValid || !this.node || !this.node.isValid) {
            return;
        }
        const step = clampDt(dt);
        if (this.sim && (this.state === GameState.Battle || this.state === GameState.SkillSelect)) {
            if (step > 0 && this.state === GameState.Battle) {
                this.updateHumanSpawnSchedule();
                this.humanThreatController?.tick();
                this.sim.update(Math.min(step, MAX_DT));
                this.humanController?.updateElapsed(step);
                this.ingestHumanTrace();
                this.updateHumanSessionAfterStep();
            }
            if (this.sim) {
                this.syncRender(step);
            }
        }
        // m10：暂停（及结算）时冻结特效推进（死亡动画等由各组件自身 update 播放，不受影响）
        if (this.state !== GameState.Paused && this.state !== GameState.Result) {
            this.updateFx(step);
        }
        this.updateSkillReleaseFlash(step);
    }

    onDestroy(): void {
        for (const u of this.unsubs) {
            try {
                u();
            } catch {
                // ignore
            }
        }
        this.unsubs = [];
        // 取消切后台/回前台订阅（onAppHide/onAppShow 返回的取消函数）
        try {
            if (this.offAppHide) this.offAppHide();
        } catch {
            // ignore
        }
        this.offAppHide = null;
        try {
            if (this.offAppShow) this.offAppShow();
        } catch {
            // ignore
        }
        this.offAppShow = null;
        try {
            eventBus.clearTarget(this);
        } catch {
            // ignore
        }
        // m3：销毁后任何迟到的异步回调（资源预加载、广告 Promise 等）都应安全返回
        this.destroyed = true;
        this.mirrorDrag = null;
        this.humanPanel?.destroy();
        this.humanPanel = null;
        this.disposeHumanBattleCollectors();
        try {
            this.audio?.dispose();
        } catch {
            // ignore
        }
        this.audio = null;
        this.sim = null;
        this.activeBullets.clear();
        this.activeEnemies.clear();
        this.lastEnemyStates.clear();
        this.dyingEnemies.clear();
        this.activeFx = [];
        this.idleFxNodes = [];
        this.fxNodeParts.clear();
        this.mirrorViews = [];
        this.towerView = null;
        this.trajectoryPreview = null;
        this.lastTrajectoryKey = '';
        this.bulletPool = null;
        this.enemyPool = null;
        // m3：置空 UI 引用，防止迟到的异步回调通过它们访问已销毁组件
        this.mainUI = null;
        this.battleUI = null;
        this.skillUI = null;
        this.resultUI = null;
        this.battleRoot = null;
        this.bgLayer = null;
        this.mirrorLayer = null;
        this.enemyLayer = null;
        this.bulletLayer = null;
        this.towerLayer = null;
        this.fxLayer = null;
        this.uiRoot = null;
        this.mainUiNode = null;
        this.battleUiNode = null;
        this.skillUiNode = null;
        this.resultUiNode = null;
    }

    // ------------------------------------------------------------------
    // 场景构建
    // ------------------------------------------------------------------

    private buildScene(): void {
        if (this.sceneBuilt) {
            return;
        }
        this.sceneBuilt = true;
        const canvas = this.node;
        const w = this.canvasWidth;
        const h = this.canvasHeight;

        // 1) 战斗根节点（在最底层）：bg → mirror → enemies → bullets → tower → fx
        const battleRoot = this.makeFullScreenNode('BattleRoot', canvas, w, h);
        battleRoot.on(Node.EventType.TOUCH_START, (ev: EventTouch) => this.onBattleTouchStart(ev));
        battleRoot.on(Node.EventType.TOUCH_MOVE, (ev: EventTouch) => this.onBattleTouchMove(ev));
        battleRoot.on(Node.EventType.TOUCH_END, (ev: EventTouch) => this.onBattleTouchEnd(ev, false));
        battleRoot.on(Node.EventType.TOUCH_CANCEL, (ev: EventTouch) => this.onBattleTouchEnd(ev, true));
        // 桌面端鼠标：Cocos 会把鼠标按下/移动/抬起模拟成 TOUCH_* 事件（触屏与鼠标共用同一套旋转逻辑），
        // 额外监听滚轮：在镜面上滚动一格按 rotateStepDeg 步进旋转（不重复监听 MOUSE_DOWN/MOVE/UP，避免与模拟触摸双倍触发）
        battleRoot.on(Node.EventType.MOUSE_WHEEL, (ev: EventMouse) => this.onBattleMouseWheel(ev));
        this.battleRoot = battleRoot;

        this.bgLayer = this.makeFullScreenNode('BackgroundLayer', battleRoot, w, h);
        this.mirrorLayer = this.makeFullScreenNode('MirrorLayer', battleRoot, w, h);
        this.enemyLayer = this.makeFullScreenNode('EnemyLayer', battleRoot, w, h);
        this.bulletLayer = this.makeFullScreenNode('BulletLayer', battleRoot, w, h);
        this.trajectoryLayer = this.makeFullScreenNode('TrajectoryLayer', battleRoot, w, h);
        this.towerLayer = this.makeFullScreenNode('TowerLayer', battleRoot, w, h);
        this.fxLayer = this.makeFullScreenNode('FxLayer', battleRoot, w, h);

        const trajectoryNode = this.makeFullScreenNode('TrajectoryPreview', this.trajectoryLayer, w, h);
        this.trajectoryPreview = trajectoryNode.addComponent(TrajectoryPreview);
        this.trajectoryPreview.setup();

        this.drawBackground();
        this.addBaseGateArt();

        // 炮塔（单实例，跨局复用，每局 setup 重置）
        const towerNode = this.makeFullScreenNode('Tower', this.towerLayer, w, h);
        const tower = towerNode.addComponent(Tower);
        this.towerView = tower;

        // 对象池：子弹 / 敌人
        const provider: AssetProvider = assetProvider;
        this.bulletPool = new ObjectPool<Bullet>({
            create: () => {
                const n = this.makeFullScreenNode('Bullet', this.bulletLayer as Node, w, h);
                const b = n.addComponent(Bullet);
                b.init(provider);
                return b;
            },
            onRelease: (b) => b.hide(),
            // m11：池满被丢弃的节点销毁，避免泄漏
            onDispose: (b) => {
                if (b.node && b.node.isValid) {
                    b.node.destroy();
                }
            },
            maxIdle: 128,
        });
        this.enemyPool = new ObjectPool<Enemy>({
            create: () => {
                const n = this.makeFullScreenNode('Enemy', this.enemyLayer as Node, w, h);
                const e = n.addComponent(Enemy);
                e.init(provider);
                e.onDeathAnimDone = (enemy) => {
                    // 只有仍在死亡集合中才回收，避免与 clearBattleEntities 重复 release
                    if (this.dyingEnemies.delete(enemy)) {
                        this.enemyPool?.release(enemy);
                    }
                };
                return e;
            },
            onRelease: (e) => e.hide(),
            onDispose: (e) => {
                if (e.node && e.node.isValid) {
                    e.node.destroy();
                }
            },
            maxIdle: 64,
        });

        // 2) UI 根节点（在最上层）
        this.uiRoot = this.makeFullScreenNode('UIRoot', canvas, w, h);

        this.mainUiNode = this.makeFullScreenNode('MainUI', this.uiRoot, w, h);
        this.mainUI = this.mainUiNode.addComponent(MainUI);
        this.mainUI.init({
            getSaveData: () => this.saveManager.getData(),
            onStartLevel: (level: number) => this.startLevel(level),
            onUpgrade: (id: string, expectedCost: number) => this.onUpgradeRequested(id, expectedCost),
        });

        this.battleUiNode = this.makeFullScreenNode('BattleUI', this.uiRoot, w, h);
        this.battleUI = this.battleUiNode.addComponent(BattleUI);
        this.battleUI.init({
            onPause: () => this.requestPause(),
            onResume: () => this.requestResume(),
            onRestart: () => this.startLevel(this.level),
            onExit: () => this.enterMainMenu(),
        });

        this.skillUiNode = this.makeFullScreenNode('SkillUI', this.uiRoot, w, h);
        this.skillUI = this.skillUiNode.addComponent(SkillUI);
        // 刷新技能广告：BattleSimulation 第一版没有重抽候选的公开 API（pendingSkillChoices 内部固定），
        // 因此即使配置了广告位也不提供「刷新」按钮；adAvailable 固定 false，待后续 sim 支持再开放。
        this.skillUI.init(
            {
                onPickSkill: (skillId: string) => this.onSkillPicked(skillId),
            },
            false,
        );

        this.resultUiNode = this.makeFullScreenNode('ResultUI', this.uiRoot, w, h);
        this.resultUI = this.resultUiNode.addComponent(ResultUI);
        // 广告位可用性：读取运行时配置（默认空 → 按钮隐藏；configureAdUnitIds / __TANCE_CONFIG__ 注入后显示）
        const adIds = getAdUnitIds();
        this.resultUI.init(
            {
                onNextLevel: (level: number) => this.startLevel(level),
                onRestart: (level: number) => this.startLevel(level),
                onExit: () => this.enterMainMenu(),
                onGoldDouble: () => this.requestGoldDouble(),
            },
            adIds.gold_double !== '',
        );

        this.buildSkillReleaseFlash(w, h);
    }

    private buildSkillReleaseFlash(width: number, height: number): void {
        if (!this.uiRoot) {
            return;
        }
        const flashNode = this.makeFullScreenNode('SkillReleaseFlash', this.uiRoot, width, height);
        flashNode.active = false;
        const sprite = flashNode.addComponent(Sprite);
        sprite.sizeMode = Sprite.SizeMode.CUSTOM;
        sprite.trim = false;
        this.skillFlash = sprite;
        resources.load(
            'textures/ui/feedback/skill_release_fullscreen_flash/spriteFrame',
            SpriteFrame,
            (err, frame) => {
                if (!err && frame && this.skillFlash) {
                    this.skillFlash.spriteFrame = frame;
                }
            },
        );
    }

    private playSkillReleaseFlash(): void {
        if (!this.skillFlash) {
            return;
        }
        this.skillFlash.node.active = true;
        this.skillFlash.node.setScale(1, 1, 1);
        this.skillFlash.color = new Color(255, 255, 255, 210);
        this.skillFlashTimer = this.skillFlashDuration;
    }

    private updateSkillReleaseFlash(dt: number): void {
        if (!this.skillFlash || this.skillFlashTimer <= 0) {
            return;
        }
        this.skillFlashTimer = Math.max(0, this.skillFlashTimer - dt);
        const progress = 1 - this.skillFlashTimer / this.skillFlashDuration;
        const alpha = Math.round(210 * (1 - progress));
        this.skillFlash.color = new Color(255, 255, 255, alpha);
        const scale = 1 + progress * 0.08;
        this.skillFlash.node.setScale(scale, scale, 1);
        if (this.skillFlashTimer <= 0) {
            this.skillFlash.node.active = false;
        }
    }

    private makeFullScreenNode(name: string, parent: Node, width: number, height: number): Node {
        const n = createUINode(name, parent, width, height, 0, 0);
        n.layer = Layers.Enum.UI_2D;
        return n;
    }

    /** 用 Graphics 绘制深蓝底色 + 网格 + 边界 + 怪物路径（参考原型 GameManager.buildBackground） */
    private drawBackground(): void {
        const layer = this.bgLayer;
        if (!layer) {
            return;
        }
        const g = layer.addComponent(Graphics);
        const hw = DESIGN_WIDTH / 2;
        const hh = DESIGN_HEIGHT / 2;

        // 底色
        g.fillColor = new Color(9, 20, 44, 255);
        g.rect(-hw, -hh, DESIGN_WIDTH, DESIGN_HEIGHT);
        g.fill();

        // 网格
        g.strokeColor = new Color(28, 62, 110, 90);
        g.lineWidth = 1;
        for (let x = -hw + 40; x < hw; x += 40) {
            g.moveTo(x, -hh);
            g.lineTo(x, hh);
        }
        for (let y = -hh + 40; y < hh; y += 40) {
            g.moveTo(-hw, y);
            g.lineTo(hw, y);
        }
        g.stroke();

        // 边界
        g.strokeColor = new Color(60, 130, 200, 220);
        g.lineWidth = 3;
        g.rect(-hw + 3, -hh + 3, DESIGN_WIDTH - 6, DESIGN_HEIGHT - 6);
        g.stroke();

        // 怪物路径
        const path = DEFAULT_BATTLEFIELD.enemyPath;
        if (path.length >= 2) {
            g.strokeColor = new Color(70, 140, 215, 150);
            g.lineWidth = 18;
            g.lineCap = 1;
            g.moveTo(path[0].x, path[0].y);
            for (let i = 1; i < path.length; i++) {
                g.lineTo(path[i].x, path[i].y);
            }
            g.stroke();

            g.strokeColor = new Color(160, 220, 255, 200);
            g.lineWidth = 2;
            g.moveTo(path[0].x, path[0].y);
            for (let i = 1; i < path.length; i++) {
                g.lineTo(path[i].x, path[i].y);
            }
            g.stroke();

            // 出怪点与防线终点标记
            const start = path[0];
            const end = path[path.length - 1];
            g.fillColor = new Color(255, 130, 100, 220);
            g.circle(start.x, start.y, 10);
            g.fill();
            g.strokeColor = new Color(255, 200, 170, 240);
            g.lineWidth = 2;
            g.circle(start.x, start.y, 10);
            g.stroke();

            g.strokeColor = new Color(80, 230, 140, 230);
            g.lineWidth = 4;
            g.circle(end.x, end.y, 16);
            g.stroke();
            g.moveTo(end.x - 10, end.y - 10);
            g.lineTo(end.x + 10, end.y + 10);
            g.moveTo(end.x + 10, end.y - 10);
            g.lineTo(end.x - 10, end.y + 10);
            g.stroke();
        }

        // 石板、道路贴图、转角平台和边缘装饰只负责视觉；路径坐标仍来自上方 DEFAULT_BATTLEFIELD。
        buildBattlefieldArt(layer, path, DESIGN_WIDTH, DESIGN_HEIGHT);
    }

    private addBaseGateArt(): void {
        if (!this.bgLayer) {
            return;
        }
        const end = DEFAULT_BATTLEFIELD.enemyPath[DEFAULT_BATTLEFIELD.enemyPath.length - 1];
        if (!end) {
            return;
        }

        const gate = createUINode('BaseGateArt', this.bgLayer, 132, 132, end.x, end.y - 8);
        const sprite = gate.addComponent(Sprite);
        sprite.sizeMode = Sprite.SizeMode.CUSTOM;
        resources.load('textures/maps/base_gate/spriteFrame', SpriteFrame, (err, frame) => {
            if (err || !frame || !gate.isValid) {
                return;
            }
            sprite.spriteFrame = frame;
        });
    }

    // ------------------------------------------------------------------
    // 事件绑定
    // ------------------------------------------------------------------

    private bindEvents(): void {
        this.unsubs.push(
            eventBus.on('bulletFired', (_id: number, _x: number, _y: number, _angle: number) => {
                this.towerView?.playFire();
                this.audio?.playSfx('shoot');
            }, this),
        );
        this.unsubs.push(
            eventBus.on('skillChosen', () => {
                this.skillsTextDirty = true;
                this.tutorialSkillChosen = true;
                this.audio?.playSfx('skill_pick');
            }, this),
        );
        this.unsubs.push(
            eventBus.on('pauseChanged', (paused: boolean) => {
                this.onPauseChanged(paused);
            }, this),
        );
        this.unsubs.push(
            eventBus.on('battleWin', (level: number, rewardGold: number) => {
                this.onBattleWin(level, rewardGold);
            }, this),
        );
        this.unsubs.push(
            eventBus.on('battleLose', (level: number, waveIndex: number) => {
                this.onBattleLose(level, waveIndex);
            }, this),
        );
        // 音效：命中 / 反弹（反射）/ 击杀 / 敌人抵达终点（节流由 AudioManager 内部处理）
        this.unsubs.push(
            eventBus.on('bulletHit', (_bid: number, _eid: number, _dmg: number, isCrit: boolean) => {
                this.audio?.playSfx(isCrit ? 'crit' : 'hit');
                if (isCrit) {
                    this.pulseVibrate();
                }
            }, this),
        );
        this.unsubs.push(
            eventBus.on('bulletReflected', (_bulletId: number, mirrorIndex: number) => {
                this.audio?.playSfx('reflect');
                this.mirrorViews[mirrorIndex]?.playBounce();
            }, this),
        );
        this.unsubs.push(
            eventBus.on('enemyReachedEnd', () => {
                this.audio?.playSfx('enemy_reach');
            }, this),
        );
        this.unsubs.push(
            eventBus.on('enemyKilled', (type: string) => {
                this.audio?.playSfx('enemy_die');
                if (type === 'boss') {
                    this.audio?.playSfx('explode');
                    this.pulseVibrate();
                }
            }, this),
        );
        // 连击里程碑（每 5 连）：轻微震动反馈（受 settings.vibrate 门控与 200ms 节流）
        this.unsubs.push(
            eventBus.on('comboChanged', (_combo: number, milestone: boolean) => {
                if (milestone) {
                    this.pulseVibrate();
                }
            }, this),
        );
    }

    /**
     * 绑定应用生命周期（切后台自动保存 + 暂停）：
     *  - onAppHide：保存当前存档（幂等），若正在战斗/技能选择则自动暂停（显示暂停遮罩，回前台保留暂停）；
     *  - onAppShow：仅执行轻量逻辑（不自动恢复战斗，由玩家点击「继续游戏」恢复，避免回前台被怪物偷袭）；
     *  - 均通过 wechatAdapter.onAppHide/onAppShow（微信 wx.onHide/onShow，非微信回退 document visibilitychange）。
     * 若适配器未实现 onAppHide（例如测试替换的极简 mock），安全跳过。
     */
    private bindLifecycle(): void {
        try {
            if (typeof wechatAdapter.onAppHide === 'function') {
                this.offAppHide = wechatAdapter.onAppHide(() => this.handleAppHide());
            }
        } catch (err) {
            console.warn('[GameManager] 订阅切后台事件失败（忽略）:', err);
            this.offAppHide = null;
        }
        try {
            if (typeof wechatAdapter.onAppShow === 'function') {
                this.offAppShow = wechatAdapter.onAppShow(() => this.handleAppShow());
            }
        } catch (err) {
            console.warn('[GameManager] 订阅回前台事件失败（忽略）:', err);
            this.offAppShow = null;
        }
    }

    /** 切后台：自动保存 + 战斗/技能选择时自动暂停（保留暂停遮罩，回前台不自动恢复） */
    handleAppHide(): void {
        if (this.destroyed || !this.isValid || !this.node || !this.node.isValid) {
            return;
        }
        this.persistSave();
        // 战斗进行中（含技能选择阶段）：自动暂停，避免后台期间模拟继续/回前台突袭
        if (this.sim && (this.state === GameState.Battle || this.state === GameState.SkillSelect)) {
            if (this.state === GameState.Battle) {
                this.autoPausedCount++;
                this.sim.pause(); // 成功时 emit pauseChanged(true) → Paused + 暂停遮罩
            }
            // SkillSelect 阶段本身即暂停（isPaused()=true），无需额外操作
        }
    }

    /** 回前台：保留暂停遮罩，让玩家手动点击「继续游戏」；技能选择界面保持原样 */
    handleAppShow(): void {
        if (this.destroyed || !this.isValid || !this.node || !this.node.isValid) {
            return;
        }
        // 无需恢复逻辑：暂停状态保留（玩家点击继续），并确保暂停遮罩处于正确显示
        if (this.state === GameState.Paused) {
            this.battleUI?.showPauseOverlay(true);
        }
    }

    /** 统一落盘（幂等；存储失败只记录不抛） */
    private persistSave(): boolean {
        try {
            this.lastSaveOk = this.saveManager.save();
            if (this.lastSaveOk) {
                this.save = this.saveManager.getData();
            }
            return this.lastSaveOk;
        } catch (err) {
            this.lastSaveOk = false;
            console.error('[GameManager] 自动保存失败:', err);
            return false;
        }
    }

    /**
     * 低频震动（暴击/击杀 Boss 等瞬间）。
     * 统一门控：受存档 settings.vibrate 控制（settings.vibrate === false 时一律不震）；200ms 内最多一次。
     */
    private vibrateAt = 0;
    private pulseVibrate(): void {
        if (this.save.settings?.vibrate === false) {
            return;
        }
        const now = Date.now();
        if (now - this.vibrateAt < 200) {
            return;
        }
        this.vibrateAt = now;
        wechatAdapter.vibrateShort?.();
    }

    // ------------------------------------------------------------------
    // 状态切换
    // ------------------------------------------------------------------

    private setState(next: GameState): void {
        if (this.state === next) {
            return;
        }
        const from = this.state;
        this.state = next;
        eventBus.emit('gameStateChanged', from, next);
    }

    /** 回主菜单：清空战斗与对象池，显示 MainUI */
    private enterMainMenu(): void {
        this.clearBattleEntities();
        this.mirrorDrag = null;
        this.sim = null;
        this.resultBase = null;
        this.battleResolved = false;
        this.tutorialRotated = false;
        this.tutorialSkillChosen = false;
        this.tutorialHint = { visible: false, step: 'done', text: '' };
        this.audio?.playSfx('click');
        if (this.resultUI) {
            this.resultUI.hide();
        }
        if (this.battleUI) {
            this.battleUI.showPauseOverlay(false);
            this.battleUI.setPauseEnabled(true);
            this.battleUI.hideTutorialHint();
            this.battleUI.setVisible(false);
        }
        if (this.skillUI) {
            this.skillUI.syncChoices('won', []);
        }
        if (this.battleRoot) {
            this.battleRoot.active = false;
        }
        if (this.mainUiNode) {
            this.mainUiNode.active = true;
        }
        this.mainUI?.showView('main');
        this.setState(GameState.MainMenu);
    }

    /** 开始（或重开）某关；humanSession 仅用于开发隔离的真人原型场景 */
    private startLevel(
        levelInput: number,
        humanSession?: { config: HumanPlaytestConfig; controller: HumanPlaytestController },
    ): void {
        const level = Math.max(1, Math.min(LEVEL_COUNT, Math.floor(Number(levelInput) || 1)));
        this.level = level;
        this.disposeHumanBattleCollectors();
        this.humanConfig = humanSession?.config ?? null;
        this.humanController = humanSession?.controller ?? null;
        if (!humanSession) {
            this.humanPanel?.destroy();
            this.humanPanel = null;
        }
        this.humanSpawnCursor = 0;
        this.humanTraceCursor = 0;
        this.humanSessionFinalized = false;
        this.humanLastExport = null;

        // 清理上一局
        this.clearBattleEntities();
        this.mirrorDrag = null;
        this.sim = null;
        this.resultBase = null;
        this.battleResolved = false;
        this.goldDoubled = false;
        this.skillsTextDirty = true;
        this.skillsTextCache = '';
        this.skillsEntriesCache = [];
        this.tutorialRotated = false;
        this.tutorialSkillChosen = false;
        this.tutorialHint = { visible: false, step: 'done', text: '' };
        this.audio?.resetThrottle();
        this.audio?.playSfx('click');
        if (this.resultUI) {
            this.resultUI.hide();
        }
        if (this.battleUI) {
            this.battleUI.showPauseOverlay(false);
            this.battleUI.setPauseEnabled(true);
            this.battleUI.hideTutorialHint();
            this.battleUI.setVisible(true);
        }

        // 派生属性与模拟实例
        this.derived = applyUpgradesToConfig(this.saveManager.getData().upgrades);
        const human = this.humanConfig?.enabled ? this.humanConfig : null;
        const humanRng = human ? createHumanRng(human.seed) : undefined;
        const humanCritRng = human ? createHumanRng((human.seed ^ 0xc717) >>> 0) : undefined;
        const humanSkillRng = human ? createHumanRng((human.seed ^ 0x5111) >>> 0) : undefined;
        const humanTrace = human
            ? new ProjectileAttributionCollector(`human-${human.scenarioId}-${human.mode}-${human.seed}`, human.seed)
            : undefined;
        const humanStats = human
            ? new BattleStatsCollector(eventBus, { layout: 'A', seed: human.seed, maxLives: 5, level })
            : undefined;
        this.humanTraceCollector = humanTrace ?? null;
        this.humanStatsCollector = humanStats ?? null;
        const sim = new BattleSimulation({
            level,
            derived: this.derived,
            bus: eventBus,
            rng: humanRng,
            critRng: humanCritRng,
            skillDrawRng: humanSkillRng,
            stats: humanStats,
            projectileTrace: humanTrace,
        });
        this.sim = sim;
        sim.start();

        if (human && this.humanController) {
            sim.startExperimentalManualScenario();
            if (human.mode === 'c-baseline' && humanStats) {
                this.humanThreatController = new ThreatController(sim, humanStats, {
                    strategy: 'threat',
                    path: DEFAULT_BATTLEFIELD.enemyPath,
                    decisionIntervalSec: THREAT_DECISION_INTERVAL_SEC,
                    minAngleIntervalSec: THREAT_MIN_ANGLE_INTERVAL_SEC,
                    decisionTrace: {
                        onThreatDecision: (event) => this.humanController?.addDecision(event),
                    },
                });
            } else {
                this.humanThreatController = null;
            }
        } else {
            this.humanThreatController = null;
        }

        // 重置场景显示
        if (this.mainUiNode) {
            this.mainUiNode.active = false;
        }
        if (this.battleRoot) {
            this.battleRoot.active = true;
        }

        const initial = sim.getRenderState();
        this.setupBattleViews(initial, true);
        // 新手引导：第 1 关首次进入且尚未通关时显示提示条（首帧即刷新）
        this.refreshTutorialHint(initial);
        this.battleUI?.setTutorialHint(this.tutorialHint);

        this.setState(GameState.Battle);
        this.syncRender(0);
    }

    /** 计算并缓存当前新手引导提示（仅第 1 关首次进入；通关/离开后自动隐藏） */
    private refreshTutorialHint(state: Pick<BattleRenderState, 'level' | 'waveIndex'>): TutorialHint {
        if (!shouldShowTutorial(state.level, this.save.clearedLevels, this.save.tutorialDone === true)) {
            this.tutorialHint = { visible: false, step: 'done', text: '' };
            return this.tutorialHint;
        }
        this.tutorialHint = getTutorialHint(
            state.level,
            this.save.clearedLevels,
            this.tutorialRotated,
            this.tutorialSkillChosen,
            state.waveIndex,
            this.save.tutorialDone === true,
        );
        return this.tutorialHint;
    }

    /** 初始化（或重新初始化）炮塔/反射镜视图，并清空子弹/敌人显示 */
    private setupBattleViews(state: BattleRenderState, resetPools: boolean): void {
        if (this.towerView) {
            this.towerView.setup(state.tower, assetProvider);
        }
        // 反射镜：第一版 1 面，按 mirrors 数量重建
        this.rebuildMirrors(state.mirrors);
        if (resetPools) {
            this.clearBattleEntities();
            this.skillsTextDirty = true;
        }
    }

    /**
     * 资源预加载完成后刷新炮塔/反射镜/池内 Enemy 与 Bullet 的贴图与序列帧（不改变当前战斗状态）。
     * M1：不仅刷新在用实体，也刷新对象池中的空闲（idle）实例，避免首批复用实例仍停留在占位绘制。
     */
    private refreshBattleTextures(): void {
        // 池内全部实例（在用 + 空闲）刷新 provider 并清空缓存
        for (const b of this.activeBullets.values()) {
            b.refreshProvider(assetProvider);
        }
        this.bulletPool?.forEachIdle((b) => b.refreshProvider(assetProvider));
        for (const e of this.activeEnemies.values()) {
            e.refreshProvider(assetProvider);
        }
        for (const e of this.dyingEnemies) {
            e.refreshProvider(assetProvider);
        }
        this.enemyPool?.forEachIdle((e) => e.refreshProvider(assetProvider));

        // 炮塔/反射镜仅在战斗可见时重建（主菜单期间不创建战斗节点）
        if (!this.sim || !this.battleRoot || !this.battleRoot.active) {
            return;
        }
        const st = this.sim.getRenderState();
        if (this.towerView) {
            this.towerView.setup(st.tower, assetProvider);
        }
        this.rebuildMirrors(st.mirrors);
    }

    private rebuildMirrors(mirrors: readonly MirrorPlacement[]): void {
        const layer = this.mirrorLayer;
        if (!layer) {
            return;
        }
        // 确保 Mirror 节点数量与状态一致
        while (this.mirrorViews.length < mirrors.length) {
            const idx = this.mirrorViews.length;
            const n = this.makeFullScreenNode(`Mirror_${idx}`, layer, DESIGN_WIDTH, DESIGN_HEIGHT);
            const m = n.addComponent(Mirror);
            this.mirrorViews.push(m);
        }
        for (let i = 0; i < mirrors.length; i++) {
            const view = this.mirrorViews[i];
            view.setup(i, mirrors[i], assetProvider);
        }
        // 多余的（理论上不会出现）隐藏
        for (let i = mirrors.length; i < this.mirrorViews.length; i++) {
            this.mirrorViews[i].node.active = false;
        }
    }

    // ------------------------------------------------------------------
    // 输入：反射镜旋转（触屏/鼠标模拟触摸：点击步进 15° + 按住拖动连续旋转；鼠标滚轮步进）
    // ------------------------------------------------------------------

    /** 当前输入是否可操作反射镜（战斗中且未暂停/未结束） */
    private canRotateMirror(): boolean {
        if (this.humanConfig?.enabled && (this.humanConfig.mode !== 'human' || this.humanSessionFinalized)) {
            return false;
        }
        return this.state === GameState.Battle && !!this.sim && !this.sim.isPaused();
    }

    private markTrajectoryInteraction(): void {
        this.lastTrajectoryKey = '';
        this.trajectoryPreview?.notifyInteraction();
    }

    private rotateMirrorFeedback(idx: number): void {
        this.tutorialRotated = true;
        this.audio?.playSfx('reflect');
        this.markTrajectoryInteraction();
        const view = this.mirrorViews[idx];
        if (view) {
            view.flash();
        }
        if (this.save.settings.vibrate) {
            wechatAdapter.vibrateShort?.();
        }
    }

    private onBattleTouchStart(ev: EventTouch): void {
        if (!this.canRotateMirror()) {
            return;
        }
        const ui = ev.getUILocation();
        const pos = uiToSim(ui.x, ui.y, this.canvasWidth, this.canvasHeight);
        const shapes = this.sim!.getMirrorShapes();
        const idx = pickHitMirror(pos.x, pos.y, shapes, GameConfig.mirror.clickPadding);
        if (idx < 0) {
            return;
        }
        const shape = shapes[idx];
        const angleBeforeStep = shape.angleRad * (180 / Math.PI);
        const beforeEnemies = this.currentHumanEnemySnapshots();
        this.humanController?.startOperation({
            timeSec: this.sim!.getBattleTime(),
            inputType: 'drag',
            pointerId: typeof ev.getID === 'function' ? ev.getID() : 0,
            startUiX: ui.x,
            startUiY: ui.y,
            beforeAngleDeg: angleBeforeStep,
            beforeEnemies,
        });
        // 点击即步进：顺时针旋转 rotateStepDeg（sim.rotateMirror 内部 angleDeg -= deltaDeg）
        this.sim!.rotateMirror(GameConfig.mirror.rotateStepDeg, idx);
        const appliedShape = this.sim!.getMirrorShapes()[idx];
        const appliedAngle = appliedShape ? appliedShape.angleRad * 180 / Math.PI : angleBeforeStep;
        this.humanController?.markAngleApplied(this.sim!.getBattleTime(), appliedAngle);
        this.rotateMirrorFeedback(idx);
        // 记录拖拽起点：若后续移动超过阈值则进入拖动模式（撤销上面的一次步进，改为跟随指针连续旋转）
        this.mirrorDrag = {
            mirrorIndex: idx,
            pointerId: typeof ev.getID === 'function' ? ev.getID() : 0,
            startUiX: ui.x,
            startUiY: ui.y,
            lastPointerDeg: pointerAngleDeg(pos.x, pos.y, shape.cx, shape.cy),
            angleBeforeStep,
            moved: false,
        };
        ev.propagationStopped = true;
    }

    private onBattleTouchMove(ev: EventTouch): void {
        const drag = this.mirrorDrag;
        if (!drag || !this.canRotateMirror()) {
            return;
        }
        if (typeof ev.getID === 'function' && ev.getID() !== drag.pointerId) {
            return;
        }
        const ui = ev.getUILocation();
        const pos = uiToSim(ui.x, ui.y, this.canvasWidth, this.canvasHeight);
        // 位移超过阈值才判定为拖动（避免点击时的微小抖动撤销步进）
        if (!drag.moved) {
            const movedDist = Math.hypot(ui.x - drag.startUiX, ui.y - drag.startUiY);
            if (movedDist < MIRROR_DRAG_THRESHOLD_PX) {
                return;
            }
            drag.moved = true;
            // 撤销按下瞬间的步进旋转，从按下前角度开始平滑跟随指针
            this.sim!.setMirrorAngle(drag.angleBeforeStep, drag.mirrorIndex);
        }
        const shapes = this.sim!.getMirrorShapes();
        const shape = shapes[drag.mirrorIndex];
        if (!shape) {
            return;
        }
        const radius = pointerDistance(pos.x, pos.y, shape.cx, shape.cy);
        if (radius < MIRROR_DRAG_MIN_RADIUS) {
            // 指针过于靠近旋转轴：极角不稳定，跳过本次更新（保留上一次有效极角）
            return;
        }
        const pointerDeg = pointerAngleDeg(pos.x, pos.y, shape.cx, shape.cy);
        const currentAngle = shape.angleRad * (180 / Math.PI);
        const res = dragMirrorAngle(currentAngle, drag.lastPointerDeg, pointerDeg, radius, MIRROR_DRAG_MIN_RADIUS);
        if (res.applied) {
            this.sim!.setMirrorAngle(res.angleDeg, drag.mirrorIndex);
            this.humanController?.markAngleApplied(this.sim!.getBattleTime(), res.angleDeg);
            drag.lastPointerDeg = pointerDeg;
            this.tutorialRotated = true;
            this.markTrajectoryInteraction();
        }
        ev.propagationStopped = true;
    }

    private onBattleTouchEnd(ev: EventTouch, cancelled = false): void {
        const drag = this.mirrorDrag;
        if (!drag) {
            return;
        }
        if (typeof ev.getID === 'function' && ev.getID() !== drag.pointerId) {
            return;
        }
        this.mirrorDrag = null;
        if (drag.moved) {
            // 拖动结束：给一次镜面反馈（拖动过程本身已实时跟随）
            this.rotateMirrorFeedback(drag.mirrorIndex);
        }
        const finalShape = this.sim?.getMirrorShapes()[drag.mirrorIndex];
        const finalAngle = finalShape
            ? finalShape.angleRad * 180 / Math.PI
            : drag.angleBeforeStep;
        this.humanController?.finishOperation({
            timeSec: this.sim?.getBattleTime() ?? 0,
            cancelled,
            moved: drag.moved,
            afterAngleDeg: finalAngle,
            afterEnemies: this.currentHumanEnemySnapshots(),
        });
        ev.propagationStopped = true;
    }

    /** 鼠标滚轮：在镜面上滚动一格按 rotateStepDeg 步进旋转（向上滚逆时针、向下滚顺时针） */
    private onBattleMouseWheel(ev: EventMouse): void {
        if (!this.canRotateMirror()) {
            return;
        }
        const scrollY = typeof ev.getScrollY === 'function' ? ev.getScrollY() : 0;
        if (!Number.isFinite(scrollY) || scrollY === 0) {
            return;
        }
        const ui = ev.getUILocation();
        const pos = uiToSim(ui.x, ui.y, this.canvasWidth, this.canvasHeight);
        const shapes = this.sim!.getMirrorShapes();
        const idx = pickHitMirror(pos.x, pos.y, shapes, GameConfig.mirror.clickPadding);
        if (idx < 0) {
            return;
        }
        // scrollY > 0（滚轮向上）→ 逆时针；scrollY < 0（滚轮向下）→ 顺时针
        const delta = scrollY > 0 ? -GameConfig.mirror.rotateStepDeg : GameConfig.mirror.rotateStepDeg;
        const beforeShape = this.sim!.getMirrorShapes()[idx];
        const beforeAngle = beforeShape ? beforeShape.angleRad * 180 / Math.PI : 135;
        const beforeEnemies = this.currentHumanEnemySnapshots();
        this.humanController?.startOperation({
            timeSec: this.sim!.getBattleTime(),
            inputType: 'wheel',
            beforeAngleDeg: beforeAngle,
            beforeEnemies,
        });
        this.sim!.rotateMirror(delta, idx);
        const afterShape = this.sim!.getMirrorShapes()[idx];
        const afterAngle = afterShape ? afterShape.angleRad * 180 / Math.PI : beforeAngle;
        this.humanController?.markAngleApplied(this.sim!.getBattleTime(), afterAngle);
        this.humanController?.finishOperation({
            timeSec: this.sim!.getBattleTime(),
            moved: true,
            afterAngleDeg: afterAngle,
            afterEnemies: this.currentHumanEnemySnapshots(),
        });
        this.rotateMirrorFeedback(idx);
        ev.propagationStopped = true;
    }

    // ------------------------------------------------------------------
    // 真人操作原型（开发隔离）
    // ------------------------------------------------------------------

    private initHumanPlaytest(): void {
        let search = '';
        let storage: Storage | null = null;
        try {
            search = typeof window !== 'undefined' ? window.location.search : '';
            storage = typeof window !== 'undefined' ? window.localStorage : null;
        } catch {
            search = '';
            storage = null;
        }
        this.humanConfig = parseHumanPlaytestConfig({ search, storage, globalObj: globalThis });
        if (!this.humanConfig.enabled) {
            this.humanPanel?.destroy();
            this.humanPanel = null;
            return;
        }

        if (!this.humanPanel) {
            this.humanPanel = new HumanPlaytestPanel({
                onStart: (scenarioId, mode, seed) => this.startHumanScenario(scenarioId, mode, seed),
                onExport: () => this.exportHumanData(),
                onStop: () => this.finalizeHumanSession('manual-stop'),
            });
        }
        this.humanPanel.mount();
        this.registerHumanDebugApi();
        this.startHumanScenario(this.humanConfig.scenarioId, this.humanConfig.mode, this.humanConfig.seed);
    }

    private registerHumanDebugApi(): void {
        const api = {
            start: (scenarioId: HumanScenarioId, mode: HumanPlaytestMode, seed: number) =>
                this.startHumanScenario(scenarioId, mode, seed),
            exportData: () => this.exportHumanData(),
            finalize: () => this.finalizeHumanSession('manual-stop'),
            getState: () => this.getHumanPanelState(),
            getSession: () => this.humanLastExport,
            getPayload: () => this.buildHumanExportPayload(),
            advance: (seconds: number) => this.advanceHumanSimulation(seconds),
        };
        (globalThis as unknown as { __TANCE_HUMAN_PLAYTEST__?: typeof api }).__TANCE_HUMAN_PLAYTEST__ = api;
    }

    private startHumanScenario(
        scenarioId: HumanScenarioId,
        mode: HumanPlaytestMode,
        seed: number,
    ): void {
        if (!this.humanConfig?.enabled) {
            return;
        }
        const scenario = HUMAN_SCENARIOS[scenarioId];
        const sessionId = `hp-${scenarioId}-${mode}-${seed}-${Date.now()}`;
        const config: HumanPlaytestConfig = {
            ...this.humanConfig,
            scenarioId,
            mode,
            seed: Number.isFinite(seed) && seed > 0 ? Math.floor(seed) : scenario.seed,
            sessionId,
        };
        const controller = new HumanPlaytestController(
            sessionId,
            config,
            scenario,
            DEFAULT_BATTLEFIELD.enemyPath,
        );
        this.startLevel(1, { config, controller });
        this.humanPanel?.update(this.getHumanPanelState('场景已开始；仅记录真实操作，不显示推荐角度。'));
    }

    private disposeHumanBattleCollectors(): void {
        try {
            this.humanStatsCollector?.dispose();
        } catch {
            // 实验收集器销毁失败不影响正式流程。
        }
        this.humanStatsCollector = null;
        this.humanTraceCollector = null;
        this.humanThreatController = null;
    }

    private currentHumanEnemySnapshots() {
        if (!this.sim) {
            return [];
        }
        return snapshotEnemies(this.sim.getRenderState().enemies, this.sim.battlefield.enemyPath);
    }

    private updateHumanSpawnSchedule(): void {
        const controller = this.humanController;
        const sim = this.sim;
        if (!controller || !sim || this.humanSessionFinalized) {
            return;
        }
        const now = sim.getBattleTime();
        const spawns = controller.scenario.spawns;
        while (this.humanSpawnCursor < spawns.length && spawns[this.humanSpawnCursor].timeSec <= now + 1e-6) {
            const item = spawns[this.humanSpawnCursor];
            const enemy = sim.spawnEnemyAt('fast', item.x, item.y, { pathIndex: item.pathIndex });
            controller.markSpawned(enemy.id);
            this.humanSpawnCursor += 1;
        }
    }

    private ingestHumanTrace(): void {
        const collector = this.humanTraceCollector;
        const controller = this.humanController;
        if (!collector || !controller) {
            return;
        }
        const records = collector.records.slice(this.humanTraceCursor);
        this.humanTraceCursor = collector.records.length;
        controller.ingestTraceRecords(records);
    }

    private updateHumanSessionAfterStep(): void {
        if (this.humanSessionFinalized || !this.humanController || !this.sim) {
            return;
        }
        const controller = this.humanController;
        const duration = controller.scenario.durationSec;
        if (controller.hasAllSpawnedResolved()) {
            this.finalizeHumanSession('completed');
            return;
        }
        if (controller.currentTimeSec >= duration) {
            this.finalizeHumanSession('timeout');
            return;
        }
        this.humanPanel?.update(this.getHumanPanelState('战斗进行中。'));
    }

    /**
     * 仅用于开发浏览器验证：按固定 1/60s 步长推进真实 BattleSimulation。
     * 不改变数值、不自动操作；真人反应时间仍以真实帧时间为准，不能用此方法替代体验验收。
     */
    private advanceHumanSimulation(seconds: number): number {
        const controller = this.humanController;
        const sim = this.sim;
        if (!controller || !sim || this.humanSessionFinalized || !Number.isFinite(seconds) || seconds <= 0) {
            return sim?.getBattleTime() ?? controller?.currentTimeSec ?? 0;
        }
        const dt = 1 / 60;
        const targetTime = sim.getBattleTime() + seconds;
        let guard = 0;
        const maxSteps = Math.ceil(seconds / dt) + 120;
        while (!this.humanSessionFinalized && sim.getBattleTime() < targetTime && guard < maxSteps) {
            this.updateHumanSpawnSchedule();
            this.humanThreatController?.tick();
            sim.update(dt);
            controller.updateElapsed(dt);
            this.ingestHumanTrace();
            this.updateHumanSessionAfterStep();
            guard += 1;
        }
        this.humanPanel?.update(this.getHumanPanelState());
        return sim.getBattleTime();
    }

    private finalizeHumanSession(
        reason: 'completed' | 'timeout' | 'manual-stop' | 'battle-lost' = 'manual-stop',
    ): HumanPlaytestSession | null {
        const controller = this.humanController;
        const sim = this.sim;
        if (!controller || !sim) {
            return null;
        }
        this.ingestHumanTrace();
        if (this.humanSessionFinalized && this.humanLastExport) {
            return this.humanLastExport;
        }

        const allResolved = controller.hasAllSpawnedResolved();
        const status = reason === 'timeout'
            ? 'timeout'
            : reason === 'battle-lost' || reason === 'manual-stop'
                ? (allResolved ? 'completed' : 'aborted')
                : 'completed';
        const session = controller.complete({
            timeSec: sim.getBattleTime(),
            status,
            finalLives: sim.lives,
            killCount: sim.killCount,
        });
        this.humanSessionFinalized = true;
        this.humanLastExport = session;
        this.humanPanel?.update(this.getHumanPanelState(`已结束（${status}）。可导出 JSON/CSV。`));
        return session;
    }

    private getHumanPanelState(message = ''): HumanPanelState {
        const controller = this.humanController;
        const sim = this.sim;
        const lastOperation = controller?.operations[controller.operations.length - 1] ?? null;
        const render = sim?.getRenderState();
        const finalized = this.humanSessionFinalized;
        return {
            enabled: this.humanConfig?.enabled === true,
            running: !!controller && !finalized,
            scenarioId: this.humanConfig?.scenarioId ?? 'A',
            mode: this.humanConfig?.mode ?? 'human',
            seed: this.humanConfig?.seed ?? 0,
            timeSec: sim?.getBattleTime() ?? controller?.currentTimeSec ?? 0,
            angleDeg: render?.mirrors[0]?.angleDeg ?? 135,
            lastDeltaDeg: lastOperation?.finalAngleDeltaDeg ?? null,
            lastEffectiveAtSec: lastOperation?.firstEffectiveAtSec ?? null,
            lastHits: lastOperation?.windowDirectHits ?? 0,
            lastDamage: lastOperation?.windowDamageAmount ?? 0,
            lives: render?.lives ?? this.humanLastExport?.summary.finalLives ?? 0,
            kills: render?.killCount ?? this.humanLastExport?.summary.killCount ?? 0,
            leaks: this.humanLastExport?.summary.totalLeaks ?? controller?.leakCount ?? 0,
            status: finalized
                ? (this.humanLastExport?.status ?? 'completed')
                : 'running',
            message,
            sessionId: controller?.sessionId ?? this.humanConfig?.sessionId ?? '',
        };
    }

    private buildHumanExportPayload(): {
        session: HumanPlaytestSession | null;
        json: string;
        operationsCsv: string;
        enemyResultsCsv: string;
        damageEventsCsv: string;
    } {
        const session = this.humanLastExport ?? this.finalizeHumanSession('manual-stop');
        return {
            session,
            json: session ? JSON.stringify(session, null, 2) : '',
            operationsCsv: session ? operationsToCsv(session) : '',
            enemyResultsCsv: session ? enemyResultsToCsv(session) : '',
            damageEventsCsv: session ? damageEventsToCsv(session) : '',
        };
    }

    private downloadHumanText(filename: string, content: string, mime: string): void {
        try {
            const blob = new Blob([content], { type: mime });
            const url = URL.createObjectURL(blob);
            const anchor = document.createElement('a');
            anchor.href = url;
            anchor.download = filename;
            document.body.appendChild(anchor);
            anchor.click();
            anchor.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch (err) {
            console.warn('[GameManager] 真人实验数据导出失败:', err);
        }
    }

    private exportHumanData(): boolean {
        const payload = this.buildHumanExportPayload();
        if (!payload.session) {
            return false;
        }
        const base = `human-playtest-${payload.session.scenarioId}-${payload.session.mode}-${payload.session.seed}-${payload.session.sessionId}`;
        this.downloadHumanText(`${base}.json`, payload.json, 'application/json;charset=utf-8');
        this.downloadHumanText(`${base}-operations.csv`, payload.operationsCsv, 'text/csv;charset=utf-8');
        this.downloadHumanText(`${base}-enemy-results.csv`, payload.enemyResultsCsv, 'text/csv;charset=utf-8');
        this.downloadHumanText(`${base}-damage-events.csv`, payload.damageEventsCsv, 'text/csv;charset=utf-8');
        return true;
    }

    // ------------------------------------------------------------------
    // 暂停 / 恢复
    // ------------------------------------------------------------------

    private requestPause(): void {
        if (this.state !== GameState.Battle || !this.sim) {
            return;
        }
        this.sim.pause(); // 成功时 emit pauseChanged(true)
    }

    private requestResume(): void {
        if (this.state !== GameState.Paused || !this.sim) {
            return;
        }
        this.sim.resume(); // 成功时 emit pauseChanged(false)
    }

    private onPauseChanged(paused: boolean): void {
        if (paused) {
            if (this.state === GameState.Battle) {
                this.setState(GameState.Paused);
                this.battleUI?.showPauseOverlay(true);
            }
        } else if (this.state === GameState.Paused) {
            this.setState(GameState.Battle);
            this.battleUI?.showPauseOverlay(false);
        }
    }

    // ------------------------------------------------------------------
    // 技能选择
    // ------------------------------------------------------------------

    private onSkillPicked(skillId: string): void {
        if (!this.sim || this.sim.phase !== 'skill_select') {
            return;
        }
        const ok = this.sim.applySkill(skillId);
        if (!ok) {
            return;
        }
        this.playSkillReleaseFlash();
        this.skillsTextDirty = true;
        this.tutorialSkillChosen = true;
        if (this.skillUI) {
            this.skillUI.syncChoices(this.sim.phase, []);
        }
        if (this.state === GameState.SkillSelect) {
            this.setState(GameState.Battle);
        }
        this.battleUI?.setPauseEnabled(true);
        this.syncRender(0);
    }

    private buildOwnedSkillsText(): string {
        if (!this.skillsTextDirty && this.skillsTextCache !== '') {
            return this.skillsTextCache;
        }
        this.skillsTextDirty = false;
        if (!this.sim) {
            this.skillsTextCache = '';
            this.skillsEntriesCache = [];
            return '';
        }
        const owned = this.sim.skillManager.getOwned();
        const parts: string[] = [];
        const entries: OwnedSkillHudEntry[] = [];
        for (const id of Object.keys(owned)) {
            const def = getSkillById(id);
            if (def) {
                parts.push(`${def.name} Lv${owned[id]}`);
                entries.push({ id: def.id, name: def.name, level: owned[id] });
            }
        }
        this.skillsEntriesCache = entries;
        this.skillsTextCache = parts.length > 0 ? parts.join('、') : '';
        return this.skillsTextCache;
    }

    // ------------------------------------------------------------------
    // 战斗结束（事件驱动）
    // ------------------------------------------------------------------

    private onBattleWin(level: number, rewardGold: number): void {
        if (!this.sim || this.battleResolved || this.sim.level !== level) {
            return;
        }
        if (this.state !== GameState.Battle && this.state !== GameState.SkillSelect) {
            return;
        }
        if (this.humanConfig?.enabled) {
            this.finalizeHumanSession('completed');
            return;
        }
        this.battleResolved = true;
        const sim = this.sim;
        const killCount = sim.killCount;
        const battleGold = sim.battleGold;
        const reward = rewardGold;
        // 入账：击杀金币 + 通关奖励；记录通关与击杀数；必须显式 save()
        try {
            this.saveManager.addGold(battleGold + reward);
            this.saveManager.addKills(killCount);
            this.saveManager.markLevelCleared(level);
            // 第 1 关通关即视为新手引导完成（之后不再显示顶部提示条）
            if (level === 1) {
                this.saveManager.markTutorialDone();
            }
            this.saveManager.save();
            this.save = this.saveManager.getData();
        } catch (err) {
            console.error('[GameManager] 通关写入存档失败:', err);
        }
        this.audio?.playSfx('win');

        this.goldDoubled = false;
        this.resultBase = {
            won: true,
            level,
            waveIndex: sim.totalWaves,
            killCount,
            battleGold,
            rewardGold: reward,
        };
        this.showResult();
    }

    private onBattleLose(level: number, waveIndex: number): void {
        if (!this.sim || this.battleResolved || this.sim.level !== level) {
            return;
        }
        if (this.state !== GameState.Battle && this.state !== GameState.SkillSelect) {
            return;
        }
        if (this.humanConfig?.enabled) {
            this.finalizeHumanSession('battle-lost');
            return;
        }
        this.battleResolved = true;
        const sim = this.sim;
        const killCount = sim.killCount;
        const battleGold = sim.battleGold;

        // 失败：不发通关奖励，但已击杀金币仍发放并落盘
        try {
            this.saveManager.addGold(battleGold);
            this.saveManager.addKills(killCount);
            this.saveManager.save();
            this.save = this.saveManager.getData();
        } catch (err) {
            console.error('[GameManager] 失败写入存档失败:', err);
        }
        this.audio?.playSfx('lose');

        this.goldDoubled = false;
        this.resultBase = {
            won: false,
            level,
            waveIndex,
            killCount,
            battleGold,
            rewardGold: 0,
        };
        this.showResult();
    }

    /** 根据 resultBase + 最新存档 + 翻倍标记计算并展示结算界面 */
    private showResult(): void {
        if (!this.resultBase) {
            return;
        }
        this.trajectoryPreview?.hide();
        this.lastTrajectoryKey = '';
        const summary = this.computeCurrentSummary();
        this.setState(GameState.Result);
        this.tutorialHint = { visible: false, step: 'done', text: '' };
        this.battleUI?.showPauseOverlay(false);
        this.battleUI?.setPauseEnabled(false);
        this.battleUI?.hideTutorialHint();
        if (this.skillUI) {
            this.skillUI.syncChoices('won', []);
        }
        this.resultUI?.showResult(summary);
    }

    private computeCurrentSummary(): ResultSummary {
        const base = this.resultBase ?? {
            won: false,
            level: this.level,
            waveIndex: 0,
            killCount: 0,
            battleGold: 0,
            rewardGold: 0,
        };
        const save = this.saveManager.getData();
        return computeResultSummary({
            won: base.won,
            level: base.level,
            waveIndex: base.waveIndex,
            killCount: base.killCount,
            battleGold: base.battleGold,
            rewardGold: base.rewardGold,
            goldDoubled: base.won && this.goldDoubled,
            clearedLevels: save.clearedLevels,
            saveGold: save.gold,
        });
    }

    /** 结算界面「看广告金币翻倍」：调用 wechatAdapter.showRewardedVideo('gold_double') */
    private requestGoldDouble(): void {
        if (!this.resultBase || !this.resultBase.won || this.goldDoubled || this.adBusy) {
            return;
        }
        if (this.state !== GameState.Result) {
            return;
        }
        if (getAdUnitIds().gold_double === '') {
            // 广告位未配置：ResultUI 已隐藏按钮；这里再做一次防御
            return;
        }
        this.adBusy = true;
        wechatAdapter
            .showRewardedVideo('gold_double')
            .then((result) => {
                this.adBusy = false;
                // 组件已销毁/迟到回调：不访问任何节点或 UI，安全返回
                if (this.destroyed) {
                    return;
                }
                if (!result.ok) {
                    return;
                }
                if (this.goldDoubled || !this.resultBase || !this.resultBase.won || this.state !== GameState.Result) {
                    return;
                }
                const extra = adGoldDoubleExtra(this.resultBase.rewardGold);
                if (extra > 0) {
                    try {
                        this.saveManager.addGold(extra);
                        this.saveManager.save();
                        this.save = this.saveManager.getData();
                    } catch (err) {
                        console.error('[GameManager] 翻倍金币写入失败:', err);
                        return;
                    }
                }
                this.goldDoubled = true;
                this.resultUI?.showResult(this.computeCurrentSummary());
            })
            .catch((err) => {
                this.adBusy = false;
                if (this.destroyed) {
                    return;
                }
                console.error('[GameManager] 激励视频异常:', err);
            });
    }

    // ------------------------------------------------------------------
    // 永久升级
    // ------------------------------------------------------------------

    private onUpgradeRequested(id: string, expectedCost: number): UpgradeResult {
        let result: UpgradeResult;
        try {
            result = this.saveManager.upgrade(id, expectedCost); // 成功后内部自动 save()
            if (result.ok) {
                this.save = this.saveManager.getData();
                this.audio?.playSfx('upgrade');
                // 购买后核对：立即落盘一次（upgrade 内部已 save；这里幂等再确认，失败不影响购买结果）
                this.persistSave();
            }
        } catch (err) {
            console.error('[GameManager] 永久升级异常:', err);
            result = { ok: false, reason: 'invalid_cost', cost: 0, level: 0 };
        }
        return result;
    }

    // ------------------------------------------------------------------
    // 每帧渲染同步
    // ------------------------------------------------------------------

    private syncRender(dt: number): void {
        const sim = this.sim;
        if (!sim) {
            return;
        }
        const state = sim.getRenderState();
        const fxList = sim.drainFx() as (BattleFx | null)[];

        // 炮塔
        if (this.towerView) {
            this.towerView.sync(state.tower);
        }
        // 反射镜
        for (let i = 0; i < state.mirrors.length && i < this.mirrorViews.length; i++) {
            this.mirrorViews[i].node.active = true;
            this.mirrorViews[i].sync(state.mirrors[i]);
        }

        // 弹道预测：仅在玩家刚操作过镜子且淡出尚未结束时计算/重绘。
        if (this.trajectoryPreview?.isActive()) {
            const mirror = state.mirrors[0];
            const mods = sim.getSkillModifiers();
            const trajectoryKey = [
                state.tower.x,
                state.tower.y,
                state.tower.angleDeg,
                state.tower.barrelLength,
                mirror?.x ?? 0,
                mirror?.y ?? 0,
                mirror?.angleDeg ?? 0,
                mods.extraBounces,
                mods.boomerangCount,
                mods.boomerangDelaySec,
            ].join('|');

            if (trajectoryKey !== this.lastTrajectoryKey) {
                this.lastTrajectoryKey = trajectoryKey;
                this.trajectoryPreview.render(sim.predictNextTrajectory(), trajectoryKey);
            }
        }

        // 子弹（对象池）
        this.syncBullets(state.bullets);
        // 敌人（对象池 + 死亡动画）
        this.syncEnemies(state.enemies, fxList);

        // 其余特效
        this.processFx(fxList, state);

        // 技能三选一阶段切换 & 覆盖层
        if (state.phase === 'skill_select') {
            if (this.state === GameState.Battle) {
                this.setState(GameState.SkillSelect);
                // m2：skill_select 阶段隐藏/禁用暂停按钮（此时暂停无响应）
                this.battleUI?.setPauseEnabled(false);
            }
        } else if (this.state === GameState.SkillSelect) {
            this.setState(GameState.Battle);
            this.battleUI?.setPauseEnabled(true);
        }
        if (this.skillUI) {
            this.skillUI.syncChoices(state.phase, state.pendingSkillChoices);
        }

        // 战斗 UI 实时刷新
        if (this.battleUI) {
            const ownedSkillsText = this.buildOwnedSkillsText();
            this.battleUI.refresh(state, ownedSkillsText, dt, this.skillsEntriesCache);
            // 新手引导提示条（仅第 1 关未通关时；步骤随旋转/选技能/波次推进）
            const hint = this.refreshTutorialHint(state);
            this.battleUI.setTutorialHint(hint);
        }
        void dt;
    }

    private syncBullets(bullets: readonly BulletState[]): void {
        const pool = this.bulletPool;
        if (!pool) {
            return;
        }
        const seen = new Set<number>();
        for (const bs of bullets) {
            seen.add(bs.id);
            let view = this.activeBullets.get(bs.id);
            if (!view) {
                view = pool.acquire();
                view.bind(bs.id);
                this.activeBullets.set(bs.id, view);
            }
            view.setRenderState(bs);
        }
        if (this.activeBullets.size > seen.size) {
            for (const [id, view] of Array.from(this.activeBullets)) {
                if (!seen.has(id)) {
                    this.activeBullets.delete(id);
                    pool.release(view);
                }
            }
        }
    }

    private syncEnemies(enemies: readonly EnemyState[], fxList: (BattleFx | null)[]): void {
        const pool = this.enemyPool;
        if (!pool) {
            return;
        }
        // 剩余未消费的敌人相关 fx 的索引
        const enemyFxIndexes: number[] = [];
        for (let i = 0; i < fxList.length; i++) {
            const f = fxList[i];
            if (f && (f.kind === 'enemyDeath' || f.kind === 'enemyReachEnd')) {
                enemyFxIndexes.push(i);
            }
        }

        const seen = new Set<number>();
        for (const es of enemies) {
            seen.add(es.id);
            let view = this.activeEnemies.get(es.id);
            if (!view) {
                view = pool.acquire();
                view.bind(es.id, es.type);
                this.activeEnemies.set(es.id, view);
            }
            view.setRenderState(es);
            // m12：受伤闪白（hp 相比上一帧下降且仍存活时触发）
            const prev = this.lastEnemyStates.get(es.id);
            if (prev && es.hp < prev.hp && es.hp > 0) {
                view.hitFlash();
            }
            this.lastEnemyStates.set(es.id, { ...es });
        }

        // 从渲染状态中消失的敌人：区分击杀（播死亡动画）与抵达终点（直接回收）
        for (const [id, view] of Array.from(this.activeEnemies)) {
            if (seen.has(id)) {
                continue;
            }
            this.activeEnemies.delete(id);
            const last = this.lastEnemyStates.get(id);
            this.lastEnemyStates.delete(id);
            const cause = last ? this.consumeEnemyCause(fxList, enemyFxIndexes, last) : 'death';
            if (cause === 'death') {
                // 死亡爆炸特效（所有怪种都播放；Boss 更大更久）
                const pos = view.node.getPosition();
                this.spawnEnemyDeathFx(last ? last.x : pos.x, last ? last.y : pos.y, last ? last.type : view.enemyType);
                const playing = view.playDeath();
                if (playing) {
                    this.dyingEnemies.add(view);
                    continue;
                }
            }
            pool.release(view);
        }
    }

    /** 生成敌人死亡爆炸特效（大型爆炸序列帧 + 冲击环 + 碎裂闪光；Boss 更大更久） */
    private spawnEnemyDeathFx(x: number, y: number, enemyType: EnemyType): void {
        const isBoss = enemyType === 'boss';
        const size = isBoss ? 150 : 72;
        const color = isBoss ? new Color(255, 120, 60, 255) : new Color(120, 230, 140, 255);
        this.spawnFx('deathBurst', x, y, size, isBoss ? 0.6 : 0.36, color, []);
        this.spawnFx('split', x, y, isBoss ? 80 : 46, 0.28, color, []);
    }

    /**
     * 在 fxList 中按类型+位置就近匹配该敌人消失的原因（enemyDeath / enemyReachEnd），匹配后消费该条 fx。
     * 找不到时默认按击杀处理（播放死亡动画）。
     */
    private consumeEnemyCause(
        fxList: (BattleFx | null)[],
        indexes: number[],
        last: EnemyState,
    ): 'death' | 'reach' {
        let bestIdx = -1;
        let bestKind: 'death' | 'reach' = 'death';
        let bestDist = Infinity;
        for (const idx of indexes) {
            const f = fxList[idx];
            if (!f || (f.kind !== 'enemyDeath' && f.kind !== 'enemyReachEnd')) {
                continue;
            }
            if (f.enemyType !== last.type) {
                continue;
            }
            const dx = f.x - last.x;
            const dy = f.y - last.y;
            const d = dx * dx + dy * dy;
            // 优先匹配敌人死亡，其次抵达终点；容差 60px（一帧移动量 + 抖动余量）
            const tolerance = 60 * 60;
            if (d <= tolerance && d < bestDist) {
                bestDist = d;
                bestIdx = idx;
                bestKind = f.kind === 'enemyDeath' ? 'death' : 'reach';
            }
        }
        if (bestIdx >= 0) {
            fxList[bestIdx] = null;
            return bestKind;
        }
        return 'death';
    }

    // ------------------------------------------------------------------
    // 特效处理
    // ------------------------------------------------------------------

    private processFx(fxList: (BattleFx | null)[], state: BattleRenderState): void {
        for (const fx of fxList) {
            if (!fx) {
                continue;
            }
            switch (fx.kind) {
                case 'explosion':
                    this.spawnFx('explosion', fx.x, fx.y, Math.max(64, fx.radius * 2.2), 0.5, new Color(255, 180, 80, 255), []);
                    break;
                case 'chain':
                    this.spawnFx('chain', this.midX(fx.points), this.midY(fx.points), this.spanSize(fx.points), 0.5, new Color(150, 220, 255, 255), fx.points);
                    break;
                case 'split':
                    this.spawnFx('split', fx.x, fx.y, 48, 0.3, new Color(190, 120, 255, 255), []);
                    break;
                case 'reflect':
                    this.spawnFx('reflect', fx.x, fx.y, 56, 0.28, new Color(130, 220, 255, 255), []);
                    break;
                case 'hit':
                    this.spawnFx(
                        'hit',
                        fx.x,
                        fx.y,
                        fx.isCrit ? 76 : 52,
                        fx.isCrit ? 0.32 : 0.22,
                        fx.isCrit ? new Color(255, 214, 80, 255) : new Color(200, 235, 255, 255),
                        [],
                        fx.isCrit ? 'effect_critical_star' : 'effect_ice_burst',
                    );
                    // 碰撞闪光：额外叠一层受击火花序列帧 hit_spark（6 帧 15fps，暴击更大更亮；无素材时 Graphics 星芒兜底）
                    this.spawnFx(
                        'hitSpark',
                        fx.x,
                        fx.y,
                        fx.isCrit ? 96 : 60,
                        fx.isCrit ? 0.26 : 0.18,
                        fx.isCrit ? new Color(255, 230, 120, 255) : new Color(180, 225, 255, 255),
                        [],
                    );
                    break;
                case 'enemyReachEnd':
                    this.spawnFx('reachEnd', fx.x, fx.y, 80, 0.35, new Color(255, 90, 90, 255), []);
                    this.spawnFx('shockwave', fx.x, fx.y, 120, 0.4, new Color(255, 90, 90, 255), []);
                    break;
                case 'enemyDeath': {
                    // 未匹配到活跃 Enemy 视图（如同帧出生并死亡）的兜底：直接播放死亡爆炸特效
                    this.spawnEnemyDeathFx(fx.x, fx.y, fx.enemyType);
                    break;
                }
                default:
                    break;
            }
        }
        void state;
    }

    private midX(points: readonly { x: number; y: number }[]): number {
        if (points.length === 0) {
            return 0;
        }
        return (points[0].x + points[points.length - 1].x) / 2;
    }

    private midY(points: readonly { x: number; y: number }[]): number {
        if (points.length === 0) {
            return 0;
        }
        return (points[0].y + points[points.length - 1].y) / 2;
    }

    private spanSize(points: readonly { x: number; y: number }[]): number {
        if (points.length === 0) {
            return 180;
        }
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        for (const p of points) {
            minX = Math.min(minX, p.x);
            maxX = Math.max(maxX, p.x);
            minY = Math.min(minY, p.y);
            maxY = Math.max(maxY, p.y);
        }
        const span = Math.hypot(maxX - minX, maxY - minY);
        return Math.max(180, Math.min(520, span * 1.25));
    }

    /** 创建一个特效节点（从空闲列表复用或新建） */
    private acquireFxNode(): { root: Node; sprite: Sprite; gfx: Graphics } {
        let root = this.idleFxNodes.pop();
        if (!root) {
            root = createUINode('Fx', this.fxLayer as Node, 64, 64, 0, 0);
            const spriteNode = createUINode('FxSprite', root, 64, 64, 0, 0);
            const sprite = spriteNode.addComponent(Sprite);
            sprite.sizeMode = Sprite.SizeMode.CUSTOM;
            sprite.trim = false;
            sprite.node.active = false;

            const gfxNode = createUINode('FxGfx', root, 64, 64, 0, 0);
            const gfx = gfxNode.addComponent(Graphics);
            gfx.node.active = false;
            this.fxNodeParts.set(root, { sprite, gfx });
        }
        root.active = true;
        const parts = this.fxNodeParts.get(root);
        if (!parts) {
            // 理论上不会发生：重建一次兜底
            const spriteNode = createUINode('FxSprite', root, 64, 64, 0, 0);
            const sprite = spriteNode.addComponent(Sprite);
            sprite.sizeMode = Sprite.SizeMode.CUSTOM;
            sprite.trim = false;
            const gfxNode = createUINode('FxGfx', root, 64, 64, 0, 0);
            const gfx = gfxNode.addComponent(Graphics);
            this.fxNodeParts.set(root, { sprite, gfx });
            root.active = true;
            return { root, sprite, gfx };
        }
        parts.sprite.node.active = false;
        parts.gfx.node.active = false;
        parts.gfx.clear();
        return { root, sprite: parts.sprite, gfx: parts.gfx };
    }

    private releaseFxNode(root: Node): void {
        root.active = false;
        this.idleFxNodes.push(root);
    }

    /**
     * 生成一个特效：优先播放序列帧（由 GameManager.update 手动推进），否则用 Graphics 回退。
     * @param spriteName 可选：单帧特效贴图名（effect_critical_star / effect_ice_burst 等）
     */
    private spawnFx(
        kind: FxKind,
        x: number,
        y: number,
        size: number,
        duration: number,
        color: Color,
        points: { x: number; y: number }[],
        spriteName?: string,
    ): void {
        if (!this.fxLayer) {
            return;
        }
        const { root, sprite, gfx } = this.acquireFxNode();
        root.setPosition(x, y, 0);
        const ui = root.getComponent(UITransform);
        if (ui) {
            ui.setContentSize(size, size);
        }
        root.setScale(1, 1, 1);

        // 选择序列帧（新素材包：11 组动画 + effects 单帧）
        let frames: SpriteFrame[] = [];
        let fps = 16;
        if (kind === 'explosion') {
            frames = assetProvider.getAnimFrames('explosion');
            fps = ANIM_SPECS.explosion.fps;
        } else if (kind === 'chain') {
            // 连锁闪电新素材为单帧 effect_chain_lightning；GL 折线与底图叠加
            const sf = assetProvider.getSpriteFrame('effect_chain_lightning');
            if (sf) {
                frames = [sf];
            }
        } else if (kind === 'reflect') {
            // 镜面反弹：mirror_bounce 序列帧（4 帧 12fps），缺失回退 effect_ice_burst
            frames = assetProvider.getAnimFrames('mirror_bounce');
            fps = ANIM_SPECS.mirror_bounce.fps;
            if (frames.length === 0) {
                const sf = assetProvider.getSpriteFrame('effect_ice_burst');
                if (sf) {
                    frames = [sf];
                }
            }
        } else if (kind === 'hit') {
            const sf = assetProvider.getSpriteFrame(spriteName ?? 'effect_ice_burst');
            if (sf) {
                frames = [sf];
            }
        } else if (kind === 'split') {
            const sf = assetProvider.getSpriteFrame('effect_purple_ring');
            if (sf) {
                frames = [sf];
            }
        } else if (kind === 'reachEnd') {
            const sf = assetProvider.getSpriteFrame('effect_explosion');
            if (sf) {
                frames = [sf];
            }
        } else if (kind === 'deathBurst') {
            // 死亡爆炸：优先序列帧 explosion（6 帧 12fps）；缺失时回退 effect_explosion 单帧（再用 Graphics 冲击环兜底）
            frames = assetProvider.getAnimFrames('explosion');
            fps = ANIM_SPECS.explosion.fps;
            if (frames.length === 0) {
                const sf = assetProvider.getSpriteFrame('effect_explosion');
                if (sf) {
                    frames = [sf];
                }
            }
        } else if (kind === 'hitSpark') {
            // 碰撞闪光：hit_spark 序列帧（6 帧 15fps）；缺失时走 Graphics 星芒
            frames = assetProvider.getAnimFrames('hit_spark');
            fps = ANIM_SPECS.hit_spark.fps;
        } else if (kind === 'shockwave') {
            // 冲击波环：shockwave_ring 序列帧（6 帧 12fps）；缺失时 Graphics 扩散环
            frames = assetProvider.getAnimFrames('shockwave_ring');
            fps = ANIM_SPECS.shockwave_ring.fps;
        }

        const useFrames = frames.length > 0;
        if (useFrames) {
            sprite.node.active = true;
            sprite.spriteFrame = frames[0];
            sprite.color = new Color(255, 255, 255, 255);
            const sUi = sprite.node.getComponent(UITransform);
            if (sUi) {
                sUi.setContentSize(size, size);
            }
            sprite.node.setScale(0.6, 0.6, 1);
            // 连锁闪电：单帧底图叠加 Graphics 折线以表现多段连接
            if (kind === 'chain' && points.length >= 2) {
                gfx.node.active = true;
            }
        } else {
            gfx.node.active = true;
        }

        this.activeFx.push({
            root,
            sprite,
            gfx,
            kind,
            frames,
            fps,
            elapsed: 0,
            duration: Math.max(0.05, duration),
            x,
            y,
            size,
            color,
            points,
            useFrames,
        });
    }

    private updateFx(dt: number): void {
        if (this.activeFx.length === 0) {
            return;
        }
        const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
        const remain: ActiveFx[] = [];
        for (const fx of this.activeFx) {
            fx.elapsed += step;
            const t = Math.min(1, fx.elapsed / fx.duration);
            if (fx.useFrames) {
                this.updateFxFrames(fx, t);
                // 连锁闪电：单帧底图叠加折线，同步推进 Graphics 折线
                if (fx.kind === 'chain' && fx.points.length >= 2 && fx.gfx.node.active) {
                    this.updateFxGraphics(fx, t);
                }
            } else {
                this.updateFxGraphics(fx, t);
            }
            if (fx.elapsed >= fx.duration) {
                this.releaseFxNode(fx.root);
            } else {
                remain.push(fx);
            }
        }
        this.activeFx = remain;
    }

    private updateFxFrames(fx: ActiveFx, t: number): void {
        const n = fx.frames.length;
        const idx = Math.min(n - 1, Math.floor(t * n));
        fx.sprite.spriteFrame = fx.frames[idx];
        const ease = 1 - (1 - t) * (1 - t);
        const scale = n > 1 ? 0.7 + 0.45 * ease : 0.6 + 1.0 * ease;
        fx.sprite.node.setScale(scale, scale, 1);
        const alpha = n > 1 ? Math.round(255 * (1 - Math.max(0, (t - 0.7) / 0.3))) : Math.round(255 * (1 - t));
        fx.sprite.color = new Color(255, 255, 255, Math.max(0, alpha));
    }

    private updateFxGraphics(fx: ActiveFx, t: number): void {
        const g = fx.gfx;
        const c = fx.color;
        g.clear();
        const a = Math.max(0, Math.round(255 * (1 - t)));
        if (fx.kind === 'chain' && fx.points.length >= 2) {
            // 折线闪电：起点 → 各目标点，带轻微抖动
            const jitter = 6 * (1 - t);
            for (let pass = 0; pass < 2; pass++) {
                g.lineWidth = pass === 0 ? 5 : 2;
                g.strokeColor = pass === 0 ? new Color(c.r, c.g, c.b, Math.round(a * 0.6)) : new Color(255, 255, 255, a);
                for (let i = 0; i < fx.points.length - 1; i++) {
                    const p0 = fx.points[i];
                    const p1 = fx.points[i + 1];
                    const lx0 = p0.x - fx.x;
                    const ly0 = p0.y - fx.y;
                    const lx1 = p1.x - fx.x;
                    const ly1 = p1.y - fx.y;
                    g.moveTo(lx0, ly0);
                    const segs = 3;
                    for (let s = 1; s <= segs; s++) {
                        const k = s / segs;
                        const px = lx0 + (lx1 - lx0) * k + (s < segs ? Math.sin((t * 20 + i + s) * 7.3) * jitter : 0);
                        const py = ly0 + (ly1 - ly0) * k + (s < segs ? Math.cos((t * 20 + i + s) * 5.1) * jitter : 0);
                        g.lineTo(px, py);
                    }
                }
                g.stroke();
            }
            return;
        }
        // 圆形扩散/收缩环
        const baseR = fx.size * 0.32;
        const r = fx.kind === 'hit' ? baseR * (0.6 + 0.6 * t) : baseR * (0.35 + 0.9 * t);
        if (fx.kind === 'explosion' || fx.kind === 'reachEnd' || fx.kind === 'deathBurst') {
            g.fillColor = new Color(c.r, c.g, c.b, Math.round(a * 0.45));
            g.circle(0, 0, r);
            g.fill();
        }
        g.strokeColor = new Color(c.r, c.g, c.b, a);
        g.lineWidth = fx.kind === 'hit' ? 4 : 5;
        g.circle(0, 0, Math.max(2, r));
        g.stroke();
        if (fx.kind === 'split') {
            // 分裂：两条交叉小线
            g.lineWidth = 4;
            g.strokeColor = new Color(c.r, c.g, c.b, a);
            g.moveTo(-r, -r);
            g.lineTo(r, r);
            g.moveTo(r, -r);
            g.lineTo(-r, r);
            g.stroke();
        }
        if (fx.kind === 'deathBurst') {
            // 死亡爆炸：中心闪光 + 8 方向放射碎片（随时间外扩并淡出）
            g.fillColor = new Color(255, 255, 255, Math.round(a * 0.7));
            g.circle(0, 0, Math.max(2, baseR * (1 - t) * 0.8));
            g.fill();
            const spokes = 8;
            const ring2 = baseR * (0.9 + 1.1 * t);
            g.strokeColor = new Color(c.r, c.g, c.b, a);
            g.lineWidth = 3;
            for (let i = 0; i < spokes; i++) {
                const ang = (i / spokes) * Math.PI * 2 + t * 0.6;
                const inner = ring2 * 0.45;
                g.moveTo(Math.cos(ang) * inner, Math.sin(ang) * inner);
                g.lineTo(Math.cos(ang) * ring2, Math.sin(ang) * ring2);
            }
            g.stroke();
        }
        if (fx.kind === 'hit') {
            // 碰撞闪光：短促十字星芒 + 扩散环
            const cross = baseR * (0.5 + 0.9 * t);
            g.strokeColor = new Color(c.r, c.g, c.b, Math.round(a * 0.85));
            g.lineWidth = 2.5;
            g.moveTo(-cross, 0);
            g.lineTo(cross, 0);
            g.moveTo(0, -cross);
            g.lineTo(0, cross);
            g.stroke();
        }
        if (fx.kind === 'hitSpark') {
            // 碰撞星芒：8 方向放射短线，随时间外扩并缩短
            const spokes = 8;
            const inner = baseR * (0.25 + 0.5 * t);
            const outer = baseR * (0.7 + 0.8 * t);
            g.strokeColor = new Color(c.r, c.g, c.b, a);
            g.lineWidth = 2.5;
            for (let i = 0; i < spokes; i++) {
                const ang = (i / spokes) * Math.PI * 2 + 0.39;
                g.moveTo(Math.cos(ang) * inner, Math.sin(ang) * inner);
                g.lineTo(Math.cos(ang) * outer, Math.sin(ang) * outer);
            }
            g.stroke();
        }
    }

    // ------------------------------------------------------------------
    // 清理
    // ------------------------------------------------------------------

    private clearBattleEntities(): void {
        this.trajectoryPreview?.hide();
        this.lastTrajectoryKey = '';
        for (const b of this.activeBullets.values()) {
            this.bulletPool?.release(b);
        }
        this.activeBullets.clear();
        for (const e of this.activeEnemies.values()) {
            this.enemyPool?.release(e);
        }
        this.activeEnemies.clear();
        for (const e of this.dyingEnemies) {
            this.enemyPool?.release(e);
        }
        this.dyingEnemies.clear();
        this.lastEnemyStates.clear();

        for (const fx of this.activeFx) {
            this.releaseFxNode(fx.root);
        }
        this.activeFx = [];
    }
}

export default GameManager;
