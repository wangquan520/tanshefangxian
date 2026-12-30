/**
 * BattleSimulation —— 纯逻辑战斗模拟核心（纯 TS，不依赖 'cc'）
 *
 * 职责：炮塔自动发射、子弹子步运动与反射镜/敌人碰撞、技能效果结算、怪物沿路径移动、
 * 波次推进与技能三选一流程、事件派发（通过注入的 EventBus）以及渲染层快照。
 * 不包含任何 Cocos 节点/组件操作；渲染层每帧调用 update(dt) 后读取 getRenderState() 与 drainFx()。
 *
 * 坐标与单位（与 BattlefieldConfig 一致）：
 *  - Cocos Canvas 本地坐标，原点在画布中心，x 向右、y 向上；
 *  - 角度用度（逆时针为正），内部速度/方向用弧度；时间秒；距离 px；速度 px/s。
 *
 * 阶段状态机（phase）：
 *   preparing --(firstWaveDelaySec)--> spawning --(全部出生)--> clearing --(敌人清空)-->
 *       ├─ 非最后一波且该触发技能选择：skill_select --(applySkill)--> interval
 *       ├─ 非最后一波且不触发技能：interval --(waveIntervalSec)--> spawning（下一波）
 *       └─ 最后一波清空：won
 *   clearing 期间若 lives <= 0：lost（不再更新）
 *
 * 关键规则决定（详见各方法注释）：
 *  - 暴击在「发射时」对每颗子弹独立判定一次；子弹伤害在发射时即结算为
 *    isCrit ? round(round(attack*(1+attackBonus)) * critMultiplier) : round(attack*(1+attackBonus))；
 *    之后反射增伤等只乘在 bullet.damage 上（不重新取整）；
 *  - 分裂弹：沿入射方向对称分布（1 颗=0°，2 颗=±30°），伤害 = round(父弹伤害×splitDamageRatio)，
 *    继承父弹剩余 bounces（但 isSplit=true 不再分裂），pierceLeft=0，hitIds 预置命中敌人；
 *  - 爆炸/连锁：以直接命中时的 bullet.damage 为基准乘比例取整，伤害只结算一次且不会递归触发任何打击技能；
 *  - 反弹：仅 vn<0 且该子弹对同一镜子已过 hitCooldownSec 且 bouncesLeft>0 时反射并扣次数；
 *    bouncesLeft<=0 且 vn<0 撞镜直接销毁；vn>=0（远离中）只推出不反射不扣次数；
 *  - 子弹 age 超过 maxLifeSec 或出界销毁；分裂弹不触发回旋。
 */

import {
    GameConfig,
    getClearBonus,
    shouldOfferSkillChoice,
    type EnemyConfig,
    type EnemyType,
    type MirrorKind,
} from '../core/ConfigManager';
import { eventBus, type EventBus, type GameEvents } from '../core/EventManager';
import { type DerivedStats, MIN_FIRE_INTERVAL } from '../progression/UpgradeManager';
import { getSkillById, type SkillDef } from '../skill/SkillConfig';
import { SkillManager, type SkillModifiers } from '../skill/SkillManager';
import {
    DEFAULT_BATTLEFIELD,
    cloneBattlefield,
    type BattlefieldConfig,
    type MirrorPlacement,
    type TowerPlacement,
    type Vec2,
} from './BattlefieldConfig';
import {
    findAoeTargets,
    findChainTargets,
    findFirstBulletHit,
} from './CollisionManager';
import {
    circleVsMirror,
    pushOutAlongNormal,
    reflectVelocity,
    type MirrorShape,
} from './ReflectMath';
import { predictBallisticPath, type PredictedTrajectory } from './BallisticPredictor';
import { WaveManager, type WaveSpawnEvent } from './WaveManager';
import { getRemainingPathLength } from './PathGeometry';
import {
    pathSegmentFromPathIndex,
    type BattleCombatStatsSink,
    type DamageDealtStatsEvent,
    type DamageSource,
} from './BattleStats';
import type {
    EnemyDamageTraceEvent,
    ProjectileDestroyReason,
    ProjectileTraceSink,
} from './ProjectileAttribution';
import {
    TowerCombatSystem,
    type TowerFireVolley,
    type V2TowerDeployment,
} from './TowerCombatSystem';
import type { TowerFireProfileOverrides, TowerProjectileSource } from './TowerFireProfile';

/** 渲染层特效事件（由 drainFx 取出后清空） */
export type BattleFx =
    | { kind: 'explosion'; x: number; y: number; radius: number }
    | { kind: 'chain'; points: Vec2[] }
    | { kind: 'split'; x: number; y: number }
    | { kind: 'reflect'; x: number; y: number; mirrorIndex: number }
    | { kind: 'hit'; x: number; y: number; isCrit: boolean }
    | { kind: 'enemyDeath'; x: number; y: number; enemyType: EnemyType }
    | { kind: 'enemyReachEnd'; x: number; y: number; enemyType: EnemyType };

/** 对外只读的子弹状态（getRenderState 中 bullets 的元素） */
export interface BulletState {
    id: number;
    x: number;
    y: number;
    vx: number;
    vy: number;
    radius: number;
    /** 当前伤害（发射时已结算暴击；每次反射再乘 (1 + reflectDamageBonus)） */
    damage: number;
    pierceLeft: number;
    bouncesLeft: number;
    /** 存活时间（秒） */
    age: number;
    isCrit: boolean;
    isSplit: boolean;
    /** 已命中/已分裂过的敌人 id 列表 */
    hitIds: number[];
    /** 最近一次被反射镜反弹的模拟时刻（秒；用于渲染层反弹闪光/拖尾，未反射过为 -Infinity） */
    lastBounceAt: number;
    boomerangLeft: number;
    /** 距下一次回旋触发剩余秒数（无回旋时为 0） */
    boomerangTimer: number;
}

/** 对外只读的敌人状态（getRenderState 中 enemies 的元素） */
export interface EnemyState {
    id: number;
    type: EnemyType;
    x: number;
    y: number;
    hp: number;
    maxHp: number;
    radius: number;
    /** 当前移动速度（px/s，已乘波次 speedScale） */
    speed: number;
    /** 当前目标路径点索引（enemyPath 的 0-based 下标；到达 path.length 即抵达终点） */
    pathIndex: number;
    gold: number;
    damage: number;
    alive: boolean;
}

/** 战斗总状态（getRenderState().status） */
export type BattleStatus = 'running' | 'skill_select' | 'paused' | 'won' | 'lost';

/** 战斗阶段 */
export type BattlePhase = 'preparing' | 'spawning' | 'clearing' | 'interval' | 'skill_select' | 'won' | 'lost';

/** 渲染层每帧读取的纯数据快照 */
export interface BattleRenderState {
    tower: TowerPlacement;
    mirrors: MirrorPlacement[];
    bullets: BulletState[];
    enemies: EnemyState[];
    lives: number;
    maxLives: number;
    waveIndex: number;
    totalWaves: number;
    phase: BattlePhase;
    status: BattleStatus;
    /** 是否暂停（含 skill_select 阶段） */
    paused: boolean;
    battleGold: number;
    killCount: number;
    level: number;
    pendingSkillChoices: SkillDef[];
    /** 通关奖励（仅 won 后有效，否则 0） */
    rewardGold: number;
    /** 当前连击数（连续命中累计；窗口超时后归零） */
    combo: number;
    /** 当前连击剩余显示时间（秒；无连击时为 0） */
    comboTimer: number;
}

/** 战斗模拟构造选项 */
export interface BattleSimulationOptions {
    /** 关卡编号（1~5） */
    level: number;
    /** 来自 applyUpgradesToConfig 的永久升级派生属性 */
    derived: DerivedStats;
    /** 初始已拥有的局内技能等级 */
    ownedSkills?: Record<string, number>;
    /** 战场布局，缺省 DEFAULT_BATTLEFIELD */
    battlefield?: BattlefieldConfig;
    /** 随机数函数（历史兼容：暴击、技能抽取共用），缺省 Math.random */
    rng?: () => number;
    /** 暴击独立随机流；未提供时回退到 rng，保持旧测试/旧脚本行为 */
    critRng?: () => number;
    /** 技能候选抽取独立随机流；未提供时回退到 rng，保持旧测试/旧脚本行为 */
    skillDrawRng?: () => number;
    /** 事件总线，缺省全局 eventBus */
    bus?: EventBus<GameEvents>;
    /** 可选的无头战斗统计钩子；不影响正式战斗行为 */
    stats?: BattleCombatStatsSink;
    /** 可选的逐发弹道归因钩子；仅实验脚本使用，不影响正式战斗行为 */
    projectileTrace?: ProjectileTraceSink;
    /**
     * v2 多炮塔实验配置。仅当 enabled=true 且外部显式传入部署时生效；
     * 不传该字段时，正式主炮和旧战斗行为保持不变。
     */
    towerCombat?: V2TowerCombatOptions;
}

export interface V2TowerCombatOptions {
    enabled: boolean;
    deployments: V2TowerDeployment[];
    /** 实验中是否保留旧主炮自动射击；默认 false，避免污染双炮塔对照。 */
    mainCannonEnabled?: boolean;
    /** 仅用于固定实验的攻击数值覆盖；不写回正式配置。 */
    profileOverrides?: TowerFireProfileOverrides;
}

/** 内部子弹（hitIds 用 Set 便于 O(1) 查询） */
interface InternalBullet {
    id: number;
    x: number;
    y: number;
    vx: number;
    vy: number;
    radius: number;
    damage: number;
    pierceLeft: number;
    bouncesLeft: number;
    age: number;
    isCrit: boolean;
    isSplit: boolean;
    parentProjectileId: number | null;
    hitIds: Set<number>;
    boomerangLeft: number;
    /** 回旋触发延迟（秒） */
    boomerangDelay: number;
    /** 下一次回旋触发的 age 阈值（秒；无剩余回旋时为 Infinity），防止在同一子步或连续子步重复翻转 */
    boomerangNextAt: number;
    /** 每面镜子最近一次反射的模拟时刻（秒），用于 hitCooldownSec 判定 */
    lastBounceTimes: number[];
    /** 最近一次被反射镜反弹的模拟时刻（秒；未反射过为 -Infinity） */
    lastBounceAt: number;
    /** v2 炮塔来源快照；旧主炮子弹为 undefined。 */
    source?: TowerProjectileSource;
    alive: boolean;
}

/** 内部反射镜状态 */
interface InternalMirror {
    x: number;
    y: number;
    angleDeg: number;
    kind: MirrorKind;
}

/** 调试/测试用的敌人生成覆盖参数 */
export interface SpawnEnemyOverrides {
    hp?: number;
    maxHp?: number;
    speed?: number;
    radius?: number;
    gold?: number;
    damage?: number;
    /** 默认指向最后一个路径点（即朝防线终点移动） */
    pathIndex?: number;
}

/** 调试/测试用的子弹生成参数（debugSpawnBullet） */
export interface DebugSpawnBulletOptions {
    x: number;
    y: number;
    /** 飞行方向角（度，逆时针为正） */
    angleDeg: number;
    speed?: number;
    damage?: number;
    radius?: number;
    bouncesLeft?: number;
    pierceLeft?: number;
    isSplit?: boolean;
    isCrit?: boolean;
    /** 预置已命中过的敌人 id */
    hitIds?: number[];
    boomerangLeft?: number;
    boomerangDelaySec?: number;
}

/** 浮点比较容差（时间/冷却） */
const TIME_EPS = 1e-9;
/** 度 → 弧度换算系数 */
const DEG2RAD = Math.PI / 180;

/**
 * 计算一次齐射各颗子弹相对炮塔朝向的角度偏移（弧度），保证关于 0° 主轴严格对称：
 *  - n=1 → [0]；
 *  - n=2 → [-s/2, +s/2]（对称，总跨度 s）；
 *  - n=3 → [0, +s, -s]（主弹居中）；
 *  - n>3 → 等分对称分布：(i - (n-1)/2) * s（如 n=4 → -1.5s, -0.5s, +0.5s, +1.5s，相邻间隔 s）。
 * 纯函数，导出便于单元测试覆盖 n>3 的对称性。
 */
export function computeShotOffsets(shots: number, spreadRad: number): number[] {
    const n = Math.max(1, Math.floor(shots));
    if (!Number.isFinite(n)) {
        return [0];
    }
    const s = Number.isFinite(spreadRad) ? spreadRad : 0;
    if (n === 1) {
        return [0];
    }
    if (n === 2) {
        return [-s / 2, s / 2];
    }
    if (n === 3) {
        return [0, s, -s];
    }
    const offsets: number[] = [];
    for (let i = 0; i < n; i++) {
        offsets.push((i - (n - 1) / 2) * s);
    }
    return offsets;
}

export class BattleSimulation {
    /** 关卡编号 */
    readonly level: number;
    /** 战场布局（内部副本，可安全读取） */
    readonly battlefield: BattlefieldConfig;
    /** 波次管理器 */
    readonly waveManager: WaveManager;
    /** 技能管理器 */
    readonly skillManager: SkillManager;
    /** 初始/最大防线生命 */
    readonly maxLives: number;

    /** 当前防线生命 */
    lives: number;
    /** 当局击杀金币（击杀获得；通关奖励单独记在 rewardGold） */
    battleGold = 0;
    /** 击杀数 */
    killCount = 0;
    /** 通关奖励金币（仅 won 后为 getClearBonus(level)，否则 0） */
    rewardGold = 0;
    /** 当前连击数（0 = 无连击） */
    combo = 0;
    /** 距上一次有效命中经过的秒数（仅在非暂停/非技能选择阶段由 update 推进） */
    private comboElapsed = 0;

    /** 当前阶段（内部可写，对外只读 getter） */
    private _phase: BattlePhase = 'preparing';
    /** 当前技能三选一候选（仅 skill_select 阶段非空；对外通过 getPendingSkillChoices 取副本） */
    private _pendingSkillChoices: SkillDef[] = [];

    /** 永久升级派生属性（副本） */
    private readonly derived: DerivedStats;
    /** 历史兼容随机数函数 */
    private readonly rng: () => number;
    /** 暴击随机流 */
    private readonly critRng: () => number;
    /** 技能抽取随机流 */
    private readonly skillDrawRng: () => number;
    /** 事件总线 */
    private readonly bus: EventBus<GameEvents>;
    /** 可选战斗统计钩子 */
    private readonly stats?: BattleCombatStatsSink;
    /** 可选逐发弹道归因钩子 */
    private readonly projectileTrace?: ProjectileTraceSink;

    /** 炮塔摆放（副本） */
    private readonly tower: TowerPlacement;
    /** 反射镜（可变，支持旋转） */
    private readonly mirrors: InternalMirror[];
    /** 当前反射镜几何缓存（随角度变化在 getMirrorShape 中重建） */
    private readonly mirrorShapes: MirrorShape[];

    /** 活着（含已移动）的子弹列表 */
    private bullets: InternalBullet[] = [];
    /** 存活的敌人列表（死亡/抵达后由 alive 标记并压缩） */
    private enemies: EnemyState[] = [];

    /** 暂停标记（pause/resume 控制） */
    private paused = false;
    /** 当前阶段计时器：preparing/interval 的已等待时间 */
    private phaseTimer = 0;
    /** 炮塔发射计时器（累加到 fireInterval 触发发射） */
    private fireTimer = 0;
    /** 全局模拟时间（秒，用于镜子碰撞冷却） */
    private battleTime = 0;
    /** 下一颗子弹 id */
    private nextBulletId = 1;
    /** 下一个敌人 id */
    private nextEnemyId = 1;
    /** 待渲染特效队列 */
    private fxQueue: BattleFx[] = [];
    /** 技能派生修正缓存 */
    private modifiers: SkillModifiers;
    /** 真人原型实验：使用外部固定出生计划，不推进正式波次。默认 false，正式行为不变。 */
    private experimentalManualScenario = false;
    /** v2 独立炮塔战斗内核；未启用时为 null。 */
    private readonly towerCombatSystem: TowerCombatSystem | null = null;
    /** v2 实验中是否保留旧主炮；仅在 towerCombatSystem 启用时有意义。 */
    private readonly v2MainCannonEnabled: boolean = true;

    /**
     * 构造即进入 preparing 阶段（无需调用 start() 也会正常推进；
     * start() 为幂等空操作，保留给外部显式调用以保持流程语义清晰）。
     */
    constructor(options: BattleSimulationOptions) {
        this.level = options.level;
        this.derived = { ...options.derived };
        this.rng = options.rng ?? Math.random;
        this.critRng = options.critRng ?? this.rng;
        this.skillDrawRng = options.skillDrawRng ?? this.rng;
        this.bus = options.bus ?? eventBus;
        this.stats = options.stats;
        this.projectileTrace = options.projectileTrace;

        if (options.towerCombat?.enabled) {
            this.towerCombatSystem = new TowerCombatSystem(
                options.towerCombat.deployments,
                options.towerCombat.profileOverrides,
            );
            this.v2MainCannonEnabled = options.towerCombat.mainCannonEnabled === true;
        }

        this.battlefield = cloneBattlefield(options.battlefield ?? DEFAULT_BATTLEFIELD);
        if (this.battlefield.enemyPath.length < 2) {
            throw new RangeError('BattlefieldConfig.enemyPath 至少需要 2 个路径点');
        }
        this.tower = { ...this.battlefield.tower };
        const m = this.battlefield.mirror;
        this.mirrors = [{ x: m.x, y: m.y, angleDeg: m.angleDeg, kind: m.kind ?? GameConfig.mirror.defaultValue }];
        this.mirrorShapes = this.mirrors.map(() => ({
            cx: 0,
            cy: 0,
            angleRad: 0,
            halfLength: GameConfig.mirror.halfLength,
            halfThickness: GameConfig.mirror.halfThickness,
        }));
        this.syncMirrorShapes();

        this.skillManager = new SkillManager(options.ownedSkills, this.skillDrawRng);
        this.modifiers = this.skillManager.getModifiers();
        this.waveManager = new WaveManager(options.level);

        this.maxLives = Math.max(1, Math.round(this.derived.life));
        this.lives = this.maxLives;

        this.battleTime = 0;
        this.phaseTimer = 0;
        this.fireTimer = 0;
        this._phase = 'preparing';
    }

    // ------------------------------------------------------------------
    // 生命周期与状态
    // ------------------------------------------------------------------

    /** 幂等启动：构造时已自动进入 preparing 阶段，本方法可安全重复调用 */
    start(): void {
        // 构造即自动开始；保留方法以满足外部显式调用 start() 的流程约定
    }

    /**
     * 仅开发隔离的真人操作原型使用：跳过正式波次倒计时和自动波次推进，
     * 由外部按固定出生计划调用 spawnEnemyAt。不改变敌人、炮塔、子弹或技能数值。
     */
    startExperimentalManualScenario(): void {
        this.experimentalManualScenario = true;
        this._phase = 'spawning';
        this.phaseTimer = 0;
        this.fireTimer = this.getFireInterval();
    }

    isExperimentalManualScenario(): boolean {
        return this.experimentalManualScenario;
    }

    /**
     * 同步 v2 炮塔部署。合成、回收或部署变更后调用；旧 UID 会立即从战斗内核移除，
     * 已生成子弹仍保留发射时的来源快照。
     */
    syncV2Towers(deployments: readonly V2TowerDeployment[]): boolean {
        if (!this.towerCombatSystem) {
            return false;
        }
        this.towerCombatSystem.sync(deployments);
        return true;
    }

    upsertV2Tower(deployment: V2TowerDeployment): boolean {
        if (!this.towerCombatSystem) {
            return false;
        }
        this.towerCombatSystem.upsert(deployment);
        return true;
    }

    removeV2Tower(towerId: string): boolean {
        return this.towerCombatSystem?.remove(towerId) ?? false;
    }

    getV2TowerRuntimes(): ReadonlyArray<ReturnType<TowerCombatSystem['getRuntimes']>[number]> {
        return this.towerCombatSystem?.getRuntimes() ?? [];
    }

    /**
     * 仅固定出生序列实验使用：外部计划结束且场上无敌人时，将手动场景标记为胜利。
     * 正式波次流程不会调用此方法。
     */
    completeExperimentalV2Scenario(): boolean {
        if (!this.experimentalManualScenario || !this.towerCombatSystem) {
            return false;
        }
        if (this.enemies.length > 0 || this.phase === 'lost') {
            return false;
        }
        this._phase = 'won';
        this.emit('battleWin', this.level, 0);
        return true;
    }

    /** 当前阶段（只读；内部用 _phase 写入） */
    get phase(): BattlePhase {
        return this._phase;
    }

    /** 当前波次序号（0 = 未开始，1..totalWaves） */
    get waveIndex(): number {
        return this.waveManager.waveIndex;
    }

    /** 本关总波数 */
    get totalWaves(): number {
        return this.waveManager.totalWaves;
    }

    /** 战斗总状态（由阶段与暂停标记推导） */
    get status(): BattleStatus {
        if (this.phase === 'won') {
            return 'won';
        }
        if (this.phase === 'lost') {
            return 'lost';
        }
        if (this.phase === 'skill_select') {
            return 'skill_select';
        }
        if (this.paused) {
            return 'paused';
        }
        return 'running';
    }

    /** 是否视为暂停（手动暂停或处于技能选择界面；won/lost 不是暂停而是结束） */
    isPaused(): boolean {
        return this.paused || this.phase === 'skill_select';
    }

    /**
     * 请求暂停；已暂停/已结束/skill_select 阶段时不生效（不 emit、不改 paused）。
     * skill_select 阶段本身即视为暂停（isPaused() 为 true），由 applySkill 退出，不与手动 pause 叠加。
     * 成功时 emit pauseChanged(true)。
     */
    pause(): void {
        if (this.phase === 'won' || this.phase === 'lost' || this.phase === 'skill_select') {
            return;
        }
        if (this.paused) {
            return;
        }
        this.paused = true;
        this.emit('pauseChanged', true);
    }

    /** 恢复运行；未暂停时忽略。成功 emit pauseChanged(false)。skill_select 阶段恢复后仍需 applySkill 才会继续 */
    resume(): void {
        if (!this.paused) {
            return;
        }
        this.paused = false;
        this.emit('pauseChanged', false);
    }

    /** 取出并清空待渲染特效队列 */
    drainFx(): BattleFx[] {
        const out = this.fxQueue;
        this.fxQueue = [];
        return out;
    }

    /** 当前派生修正的副本（外部修改返回值不影响内部状态） */
    getSkillModifiers(): SkillModifiers {
        return { ...this.modifiers };
    }

    /** 永久升级派生属性副本 */
    getDerivedStats(): DerivedStats {
        return { ...this.derived };
    }

    /** 仅战斗进行中的模拟时间（不含开局准备、波间等待和技能选择暂停） */
    getBattleTime(): number {
        return this.battleTime;
    }

    /** 当前有效发射间隔（秒）= max(MIN_FIRE_INTERVAL, derived.fireInterval × (1 - intervalReduction)) */
    getFireInterval(): number {
        const raw = this.derived.fireInterval * (1 - this.modifiers.intervalReduction);
        return Math.max(MIN_FIRE_INTERVAL, raw);
    }

    /** 距下一次主弹发射的模拟时间；仅实验决策估算使用，不改变发射计时。 */
    getNextShotInSec(): number {
        return Math.max(0, this.getFireInterval() - this.fireTimer);
    }

    /**
     * 当前仍可能参与镜面反射的子弹快照。
     * 仅用于实验策略的只读几何估算；不推进 age、不修改子弹或镜面状态。
     */
    getActiveProjectilesForEstimation(): Array<{
        x: number;
        y: number;
        vx: number;
        vy: number;
        age: number;
        lastBounceAt: number;
    }> {
        const mirrorCooldown = GameConfig.mirror.hitCooldownSec;
        return this.bullets
            .filter((bullet) => bullet.alive &&
                this.battleTime - bullet.lastBounceAt >= mirrorCooldown - TIME_EPS)
            .map((bullet) => ({
                x: bullet.x,
                y: bullet.y,
                vx: bullet.vx,
                vy: bullet.vy,
                age: bullet.age,
                lastBounceAt: bullet.lastBounceAt,
            }));
    }

    /** 当前技能三选一候选副本（仅 skill_select 阶段非空） */
    getPendingSkillChoices(): SkillDef[] {
        return this._pendingSkillChoices.slice();
    }

    // ------------------------------------------------------------------
    // 反射镜操作
    // ------------------------------------------------------------------

    /** 反射镜当前几何（MirrorShape[]，与 mirrors 顺序一致；返回副本） */
    getMirrorShapes(): MirrorShape[] {
        return this.mirrorShapes.map((s) => ({ ...s }));
    }

    /**
     * 预测炮塔下一颗主弹的几何轨迹。
     * 只读：不生成子弹、不推进 age/cooldown、不修改镜子或技能状态。
     * 多发散射时仅预测与实际主弹相同的 0° 基准弹。
     */
    predictNextTrajectory(): PredictedTrajectory | null {
        if (!this.tower || !this.battlefield) {
            return null;
        }

        const baseAngle = this.tower.angleDeg * DEG2RAD;
        const startX = this.tower.x + Math.cos(baseAngle) * this.tower.barrelLength;
        const startY = this.tower.y + Math.sin(baseAngle) * this.tower.barrelLength;
        const bounces = Math.min(
            GameConfig.tower.baseBounce + Math.max(0, Math.floor(this.modifiers.extraBounces)),
            GameConfig.bullet.maxBounces,
        );

        return predictBallisticPath({
            startX,
            startY,
            angleRad: baseAngle,
            speed: GameConfig.tower.bulletSpeed,
            radius: GameConfig.bullet.radius,
            mirrors: this.mirrorShapes,
            width: this.battlefield.width,
            height: this.battlefield.height,
            offscreenMargin: GameConfig.bullet.offscreenMargin,
            maxBounces: bounces,
            maxLifeSec: GameConfig.bullet.maxLifeSec,
            hitCooldownSec: GameConfig.mirror.hitCooldownSec,
            walls: this.battlefield.walls ?? [],
            boomerangCount: Math.max(0, Math.floor(this.modifiers.boomerangCount)),
            boomerangDelaySec: this.modifiers.boomerangDelaySec,
        });
    }

    /** 顺时针旋转反射镜 deltaDeg 度（angleDeg -= deltaDeg；与原型点击一次减 15° 一致） */
    rotateMirror(deltaDeg: number, mirrorIndex: number = 0): void {
        const mirror = this.mirrors[mirrorIndex];
        if (!mirror || !Number.isFinite(deltaDeg)) {
            return;
        }
        mirror.angleDeg -= deltaDeg;
        this.syncMirrorShapes();
    }

    /** 直接设置反射镜角度（度，逆时针为正） */
    setMirrorAngle(angleDeg: number, mirrorIndex: number = 0): void {
        const mirror = this.mirrors[mirrorIndex];
        if (!mirror || !Number.isFinite(angleDeg)) {
            return;
        }
        mirror.angleDeg = angleDeg;
        this.syncMirrorShapes();
    }

    /**
     * 仅用于无头镜面槽位实验的瞬时位置设置。
     * 正式游戏没有槽位移动 API；此方法不改变默认关卡、不触发任何 UI 或存档逻辑。
     * 已生成子弹继续使用当前速度和碰撞冷却，下一物理子步按新镜面几何检测。
     */
    setExperimentalMirrorPosition(x: number, y: number, angleDeg?: number, mirrorIndex: number = 0): void {
        const mirror = this.mirrors[mirrorIndex];
        if (!mirror || !Number.isFinite(x) || !Number.isFinite(y)) {
            return;
        }
        mirror.x = x;
        mirror.y = y;
        if (angleDeg !== undefined && Number.isFinite(angleDeg)) {
            mirror.angleDeg = angleDeg;
        }
        this.syncMirrorShapes();
    }

    /** 当前飞行子弹数量；用于记录战斗中移动镜面时仍在飞行的子弹 */
    getActiveBulletCount(): number {
        return this.bullets.length;
    }

    // ------------------------------------------------------------------
    // 技能选择
    // ------------------------------------------------------------------

    /**
     * 应用一个局内技能。
     * 规则：
     *  - 已结束（won/lost）阶段：一律返回 false，不 emit skillChosen；
     *  - 技能必须可升级（已知 id 且未满级）；
     *  - skill_select 阶段：必须在该阶段的 pendingSkillChoices 中，否则返回 false；
     *    成功后清空候选、退出 skill_select 并进入 interval（waveIntervalSec 后下一波）；
     *  - 非 skill_select 阶段（且未结束）：允许任意可升级技能（便于测试/调试直接施加技能），不改变阶段。
     * @returns 是否生效
     */
    applySkill(skillId: string): boolean {
        if (this.phase === 'won' || this.phase === 'lost') {
            return false;
        }
        if (!this.skillManager.canUpgrade(skillId)) {
            return false;
        }
        if (this.phase === 'skill_select') {
            const offered = this._pendingSkillChoices.some((s) => s.id === skillId);
            if (!offered) {
                return false;
            }
        }
        const level = this.skillManager.addOrLevelUp(skillId);
        this.modifiers = this.skillManager.getModifiers();
        this.emit('skillChosen', skillId, level);
        if (this.phase === 'skill_select') {
            this._pendingSkillChoices = [];
            this._phase = 'interval';
            this.phaseTimer = 0;
        }
        return true;
    }

    // ------------------------------------------------------------------
    // 主更新
    // ------------------------------------------------------------------

    /** 推进模拟。dt 秒；暂停/技能选择/已结束时不做任何事。 */
    update(dt: number): void {
        if (!Number.isFinite(dt) || dt <= 0) {
            return;
        }
        if (this.isPaused() || this.phase === 'won' || this.phase === 'lost') {
            return;
        }

        // 连击窗口独立于战斗阶段推进（波间 interval / 准备阶段也正常衰减；暂停与技能选择时冻结）
        if (this.combo > 0) {
            this.comboElapsed += dt;
            if (this.comboElapsed > GameConfig.combo.windowSec + TIME_EPS) {
                this.combo = 0;
                this.comboElapsed = 0;
                this.emit('comboChanged', 0, false);
            }
        }

        let simDt = dt;

        // 1. 开局准备 / 波间间隔计时
        if (this.phase === 'preparing' || this.phase === 'interval') {
            const delay =
                this.phase === 'preparing' ? GameConfig.wave.firstWaveDelaySec : GameConfig.wave.waveIntervalSec;
            this.phaseTimer += dt;
            if (this.phaseTimer < delay - TIME_EPS) {
                return;
            }
            simDt = Math.min(dt, Math.max(0, this.phaseTimer - delay));
            this.phaseTimer = 0;
            this.beginNextWave();
        }

        if (this.phase !== 'spawning' && this.phase !== 'clearing') {
            return;
        }

        // 2. 出怪
        if (this.phase === 'spawning') {
            if (!this.experimentalManualScenario) {
                const due = this.waveManager.update(simDt);
                for (const evt of due) {
                    this.spawnEnemyFromEvent(evt);
                }
                if (this.waveManager.isSpawningDone()) {
                    this._phase = 'clearing';
                }
            }
        }

        // 3. 发射、子弹、敌人
        this.simulate(simDt);
    }

    /** 进入下一波并 emit waveStart */
    private beginNextWave(): void {
        const wave = this.waveManager.startNextWave();
        if (!wave) {
            // 防御分支：正常流程中 preparing/interval 只在 waveIndex < totalWaves 时才会走到这里，
            // 因此不可达。若配置异常（如 totalWaves = 0）导致无波次可开，则按胜利安全收尾（结算奖励并 emit battleWin），
            // 避免模拟卡死在 interval/preparing 中。
            if (this.phase !== 'won') {
                this._phase = 'won';
                this.rewardGold = getClearBonus(this.level);
                this.emit('battleWin', this.level, this.rewardGold);
            }
            return;
        }
        this._phase = 'spawning';
        // 让第一颗子弹在本波开始的第一帧立即发射（之后每 fireInterval 秒一发）
        this.fireTimer = this.getFireInterval();
        this.emit('waveStart', this.waveIndex, this.totalWaves);
    }

    /** 一帧内的模拟：计时发射 → 子弹推进 → 敌人移动 → 清场/失败判定 */
    private simulate(simDt: number): void {
        this.battleTime += simDt;

        if (this.towerCombatSystem) {
            const volleys = this.towerCombatSystem.update(
                simDt,
                this.enemies,
                this.battlefield.enemyPath,
            );
            for (const volley of volleys) {
                this.spawnTowerVolley(volley);
            }
        }

        // v2 实验默认关闭旧主炮，避免旧反射/暴击/技能链路污染双炮塔对照。
        if (!this.towerCombatSystem || this.v2MainCannonEnabled) {
            // 炮塔发射（支持大 dt 一次补发多颗）
            this.fireTimer += simDt;
            const interval = this.getFireInterval();
            let safety = 0;
            while (this.fireTimer + TIME_EPS >= interval && safety < 1000) {
                this.fireTimer -= interval;
                if (this.fireTimer < 0) {
                    this.fireTimer = 0;
                }
                this.fireVolley();
                safety++;
            }
        }

        this.stepBullets(simDt);
        this.stepEnemies(simDt);

        // 压缩已死亡/抵达的敌人
        if (this.enemies.some((e) => !e.alive)) {
            this.enemies = this.enemies.filter((e) => e.alive);
        }
        if (this.phase === 'lost') {
            return;
        }
        if (this.phase === 'clearing' && this.enemies.length === 0) {
            this.completeCurrentWave();
        }
    }

    /** 一波清空后的结算与阶段切换 */
    private completeCurrentWave(): void {
        if (this.experimentalManualScenario) {
            return;
        }
        const finished = this.waveIndex;
        this.emit('waveEnd', finished);
        // 本波残留子弹一并清除，避免带入下一波
        this.bullets = [];
        this.fireTimer = 0;

        if (finished >= this.totalWaves) {
            this._phase = 'won';
            this.rewardGold = getClearBonus(this.level);
            this.emit('battleWin', this.level, this.rewardGold);
            return;
        }
        if (shouldOfferSkillChoice(finished)) {
            const choices = this.skillManager.getChoices(3);
            if (choices.length > 0) {
                this._pendingSkillChoices = choices;
                this._phase = 'skill_select';
                return;
            }
        }
        this._phase = 'interval';
        this.phaseTimer = 0;
    }

    // ------------------------------------------------------------------
    // 发射
    // ------------------------------------------------------------------

    /** 一次齐射：主弹 0°，额外弹围绕 0° 对称散射；每颗子弹独立判定暴击并 emit bulletFired */
    private fireVolley(): void {
        const mods = this.modifiers;
        const baseDamage = Math.round(this.derived.attack * (1 + mods.attackBonus));
        const critRate = Math.max(0, Math.min(1, GameConfig.tower.critRate + mods.critRateBonus));
        const critMultiplier = GameConfig.tower.critMultiplier + mods.critMultiplierBonus;
        const baseAngle = this.tower.angleDeg * DEG2RAD;
        const shots = 1 + Math.max(0, Math.floor(mods.extraShots));
        const spreadRad = mods.spreadDeg * DEG2RAD;
        const offsets = computeShotOffsets(shots, spreadRad);

        const pierce = GameConfig.tower.basePierce + Math.max(0, Math.floor(mods.extraPierce));
        const bounces = Math.min(
            GameConfig.tower.baseBounce + Math.max(0, Math.floor(mods.extraBounces)),
            GameConfig.bullet.maxBounces,
        );
        const speed = GameConfig.tower.bulletSpeed;
        const startX = this.tower.x + Math.cos(baseAngle) * this.tower.barrelLength;
        const startY = this.tower.y + Math.sin(baseAngle) * this.tower.barrelLength;
        const boomerangLeft = Math.max(0, Math.floor(mods.boomerangCount));
        const boomerangDelay = boomerangLeft > 0 ? mods.boomerangDelaySec : 0;

        for (const off of offsets) {
            // 暴击在发射时独立判定（每颗子弹调用一次 rng）
            const isCrit = this.critRng() < critRate;
            // 发射时即把暴击倍率结算进 damage：暴击伤害 = round(基础伤害 × 暴击倍率)
            const damage = isCrit ? Math.round(baseDamage * critMultiplier) : baseDamage;
            const ang = baseAngle + off;
            const id = this.nextBulletId++;
            const bullet: InternalBullet = {
                id,
                x: startX,
                y: startY,
                vx: Math.cos(ang) * speed,
                vy: Math.sin(ang) * speed,
                radius: GameConfig.bullet.radius,
                damage,
                pierceLeft: pierce,
                bouncesLeft: bounces,
                age: 0,
                isCrit,
                isSplit: false,
                parentProjectileId: null,
                hitIds: new Set<number>(),
                boomerangLeft,
                boomerangDelay,
                boomerangNextAt: boomerangLeft > 0 ? boomerangDelay : Infinity,
                lastBounceTimes: this.mirrors.map(() => -Infinity),
                lastBounceAt: -Infinity,
                alive: true,
            };
            this.bullets.push(bullet);
            this.emit('bulletFired', id, startX, startY, ang);
            this.stats?.onBulletSpawned?.({ time: this.battleTime, bulletId: id, isSplit: false });
            this.projectileTrace?.onProjectileEvent({
                eventType: 'projectile_spawn',
                timeSec: this.battleTime,
                projectileId: id,
                parentProjectileId: null,
                spawnX: startX,
                spawnY: startY,
                initialVx: Math.cos(ang) * speed,
                initialVy: Math.sin(ang) * speed,
                damage,
                critical: isCrit,
                remainingBounces: bounces,
                remainingPierce: pierce,
                isSplit: false,
                skillModifiers: { ...this.modifiers },
            });
        }
    }

    /** 生成 v2 炮塔一次攻击中的全部弹丸；来源在发射瞬间固化到子弹上。 */
    private spawnTowerVolley(volley: TowerFireVolley): void {
        for (const projectile of volley.projectiles) {
            const angleRad = (projectile.angleDeg * Math.PI) / 180;
            const id = this.nextBulletId++;
            const source: TowerProjectileSource = {
                towerId: volley.towerId,
                towerType: volley.typeId,
                towerLevel: volley.level,
                slotId: volley.slotId,
                damageKind: 'direct',
                splashRadius: projectile.splashRadius,
                splashDamageRatio: projectile.splashDamageRatio,
            };
            const bullet: InternalBullet = {
                id,
                x: projectile.originX,
                y: projectile.originY,
                vx: Math.cos(angleRad) * projectile.speed,
                vy: Math.sin(angleRad) * projectile.speed,
                radius: projectile.radius,
                damage: projectile.damage,
                pierceLeft: projectile.pierceLeft,
                bouncesLeft: 0,
                age: 0,
                isCrit: false,
                isSplit: false,
                parentProjectileId: null,
                hitIds: new Set<number>(),
                boomerangLeft: 0,
                boomerangDelay: 0,
                boomerangNextAt: Infinity,
                lastBounceTimes: this.mirrors.map(() => -Infinity),
                lastBounceAt: -Infinity,
                source,
                alive: true,
            };
            this.bullets.push(bullet);
            this.emit('bulletFired', id, projectile.originX, projectile.originY, projectile.angleDeg);
            this.stats?.onBulletSpawned?.({
                time: this.battleTime,
                bulletId: id,
                isSplit: false,
                sourceTowerId: source.towerId,
                sourceTowerType: source.towerType,
                sourceTowerLevel: source.towerLevel,
                sourceSlotId: source.slotId,
            });
            this.projectileTrace?.onProjectileEvent({
                eventType: 'projectile_spawn',
                timeSec: this.battleTime,
                projectileId: id,
                parentProjectileId: null,
                spawnX: projectile.originX,
                spawnY: projectile.originY,
                initialVx: Math.cos(angleRad) * projectile.speed,
                initialVy: Math.sin(angleRad) * projectile.speed,
                damage: projectile.damage,
                critical: false,
                remainingBounces: 0,
                remainingPierce: projectile.pierceLeft,
                isSplit: false,
                skillModifiers: { ...this.modifiers },
                sourceTowerId: source.towerId,
                sourceTowerType: source.towerType,
                sourceTowerLevel: source.towerLevel,
                sourceSlotId: source.slotId,
                sourceDamageKind: 'direct',
            });
        }
    }

    // ------------------------------------------------------------------
    // 子弹推进
    // ------------------------------------------------------------------

    /**
     * 按子步推进全部子弹。
     * 子步位移上限 = radius*0.5（2.5px），保证高速子弹不会穿过薄镜面（半厚 4px）或敌人；
     * 每颗子弹按自身速度换算子步数与每步时间 h，保证 |v|*h <= maxStep。
     */
    private stepBullets(dt: number): void {
        const maxStep = GameConfig.bullet.radius * 0.5;
        const additions: InternalBullet[] = [];
        for (const bullet of this.bullets) {
            const speed = Math.hypot(bullet.vx, bullet.vy);
            const steps = Math.max(1, Math.ceil((speed * dt) / maxStep));
            const h = dt / steps;
            for (let s = 0; s < steps && bullet.alive; s++) {
                this.advanceBullet(bullet, h, additions);
            }
        }
        if (additions.length > 0) {
            this.bullets.push(...additions);
        }
        if (this.bullets.some((b) => !b.alive)) {
            this.bullets = this.bullets.filter((b) => b.alive);
        }
    }

    /** 单个子弹推进一个子步：回旋 → 移动 → 镜子 → 出界/寿命 → 敌人 */
    private advanceBullet(b: InternalBullet, h: number, additions: InternalBullet[]): void {
        // 回旋：到达下一次触发阈值后反转速度并清空 hitIds（不回退 age，仍受 maxLifeSec 约束）。
        // 用 boomerangNextAt 记录下一次触发时刻（触发后重新计时），避免 boomerangLeft>1 时每个子步连续翻转。
        if (b.boomerangLeft > 0 && b.age + TIME_EPS >= b.boomerangNextAt) {
            b.vx = -b.vx;
            b.vy = -b.vy;
            b.boomerangLeft--;
            b.hitIds.clear();
            b.boomerangNextAt = b.boomerangLeft > 0 ? b.age + b.boomerangDelay : Infinity;
        }

        b.x += b.vx * h;
        b.y += b.vy * h;
        b.age += h;

        // 反射镜（按 mirrors 顺序检测）
        for (let mi = 0; mi < this.mirrors.length && b.alive; mi++) {
            const shape = this.mirrorShapes[mi];
            const hit = circleVsMirror(b.x, b.y, b.radius, shape);
            if (!hit.hit) {
                continue;
            }
            const vn = b.vx * hit.normalX + b.vy * hit.normalY;
            if (vn < 0) {
                // 朝向镜面运动
                if (b.bouncesLeft <= 0) {
                    // 没有剩余反弹次数：撞镜即毁，不得穿透镜子
                    this.destroyBullet(b, 'mirror-bounces-exhausted');
                    break;
                }
                const last = b.lastBounceTimes[mi];
                if (this.battleTime - last >= GameConfig.mirror.hitCooldownSec - TIME_EPS) {
                    // 反射：速度按法线镜像（速度大小不变），扣次数、冷却、反射增伤
                    const reflected = reflectVelocity(b.vx, b.vy, hit.normalX, hit.normalY);
                    b.vx = reflected.x;
                    b.vy = reflected.y;
                    b.bouncesLeft--;
                    b.lastBounceTimes[mi] = this.battleTime;
                    b.lastBounceAt = this.battleTime;
                    b.damage *= 1 + this.modifiers.reflectDamageBonus;
                    // 连续命中体验：经反射镜反弹后额外获得穿透次数，避免反弹后的子弹命中第一个敌人即消失
                    const reflectPierce = Math.max(0, Math.floor(GameConfig.bullet.reflectPierceBonus));
                    b.pierceLeft += reflectPierce;
                    const pushed = pushOutAlongNormal(hit, b.radius);
                    b.x = pushed.x;
                    b.y = pushed.y;
                    this.emit('bulletReflected', b.id, mi, b.bouncesLeft);
                    this.projectileTrace?.onProjectileEvent({
                        eventType: 'projectile_bounce',
                        timeSec: this.battleTime,
                        projectileId: b.id,
                        mirrorId: mi,
                        mirrorAngleDeg: this.mirrors[mi].angleDeg,
                        contactX: hit.contactX,
                        contactY: hit.contactY,
                        normalX: hit.normalX,
                        normalY: hit.normalY,
                        reflectedVx: b.vx,
                        reflectedVy: b.vy,
                        remainingBounces: b.bouncesLeft,
                        remainingPierce: b.pierceLeft,
                    });
                    this.fxQueue.push({ kind: 'reflect', x: hit.contactX, y: hit.contactY, mirrorIndex: mi });
                    continue;
                }
            }
            // 未反射（远离中或冷却中）：只沿法线推出，保证下一子步不重叠
            const pushed = pushOutAlongNormal(hit, b.radius);
            b.x = pushed.x;
            b.y = pushed.y;
        }
        if (!b.alive) {
            return;
        }

        // 出界销毁
        const halfW = this.battlefield.width / 2 + GameConfig.bullet.offscreenMargin;
        const halfH = this.battlefield.height / 2 + GameConfig.bullet.offscreenMargin;
        if (Math.abs(b.x) > halfW || Math.abs(b.y) > halfH) {
            this.destroyBullet(b, 'offscreen');
            return;
        }
        // 寿命到期销毁
        if (b.age > GameConfig.bullet.maxLifeSec) {
            this.destroyBullet(b, 'lifetime-expired');
            return;
        }

        // 敌人碰撞（列表中第一个未命中过且存活的相交敌人）
        const enemy = findFirstBulletHit(b, this.enemies, {
            onDedupedHit: (dedupedEnemy) => {
                this.projectileTrace?.onProjectileEvent({
                    eventType: 'projectile_collision',
                    timeSec: this.battleTime,
                    projectileId: b.id,
                    enemyId: dedupedEnemy.id,
                    collisionType: 'deduped-hit-id',
                    collisionX: b.x,
                    collisionY: b.y,
                    enemyX: dedupedEnemy.x,
                    enemyY: dedupedEnemy.y,
                    enemyRadius: dedupedEnemy.radius,
                    hitIdsDeduped: true,
                    pierceLeftBefore: b.pierceLeft,
                    bouncesLeftBefore: b.bouncesLeft,
                    bulletAliveAfterCollision: b.alive,
                });
            },
        });
        if (enemy) {
            this.projectileTrace?.onProjectileEvent({
                eventType: 'projectile_collision',
                timeSec: this.battleTime,
                projectileId: b.id,
                enemyId: enemy.id,
                collisionType: 'direct',
                collisionX: b.x,
                collisionY: b.y,
                enemyX: enemy.x,
                enemyY: enemy.y,
                enemyRadius: enemy.radius,
                hitIdsDeduped: false,
                pierceLeftBefore: b.pierceLeft,
                bouncesLeftBefore: b.bouncesLeft,
                bulletAliveAfterCollision: b.pierceLeft > 0,
            });
            this.handleBulletHit(b, enemy, additions);
        }
    }

    private destroyBullet(bullet: InternalBullet, reason: ProjectileDestroyReason): void {
        if (!bullet.alive) {
            return;
        }
        bullet.alive = false;
        this.projectileTrace?.onProjectileEvent({
            eventType: 'projectile_destroy',
            timeSec: this.battleTime,
            projectileId: bullet.id,
            destroyReason: reason,
            x: bullet.x,
            y: bullet.y,
            ageSec: bullet.age,
        });
    }

    /**
     * 结算一次直接命中：扣血/事件/特效 → 分裂 → 爆炸 → 连锁 → 穿透或销毁。
     * 只有直接命中会触发打击技能；AoE 与连锁伤害不递归触发。
     */
    private handleBulletHit(b: InternalBullet, enemy: EnemyState, additions: InternalBullet[]): void {
        const isCrit = b.isCrit;
        const hitX = enemy.x;
        const hitY = enemy.y;
        const mods = this.modifiers;

        // 连击：旧主炮继续走连击；v2 炮塔实验子弹不接入旧连击倍率，避免污染对照。
        const towerSource = b.source;
        if (!towerSource) {
            this.registerComboHit();
        }
        const comboMultiplier = towerSource ? 1 : this.getComboDamageMultiplier();
        const damage = Math.round(b.damage * comboMultiplier);
        const towerAttribution = towerSource
            ? {
                  sourceTowerId: towerSource.towerId,
                  sourceTowerType: towerSource.towerType,
                  sourceTowerLevel: towerSource.towerLevel,
                  sourceSlotId: towerSource.slotId,
              }
            : {};

        // 1. 本体伤害
        this.applyDamage(enemy, damage, 'direct', {
            bulletId: b.id,
            isCrit,
            pierceLeftBefore: b.pierceLeft,
            isSplit: b.isSplit,
            ...towerAttribution,
            sourceDamageKind: towerSource ? 'direct' : undefined,
        }, {
            projectileId: b.id,
            parentProjectileId: b.parentProjectileId,
            critical: isCrit,
            isSplit: b.isSplit,
        });
        this.emit('bulletHit', b.id, enemy.id, damage, isCrit);
        this.fxQueue.push({ kind: 'hit', x: hitX, y: hitY, isCrit });

        // 2. 分裂弹：仅旧主炮技能链路使用；v2 炮塔本轮不接入旧分裂技能。
        if (!towerSource && !b.isSplit && mods.splitCount > 0) {
            const count = Math.floor(mods.splitCount);
            const speed = Math.hypot(b.vx, b.vy) || GameConfig.tower.bulletSpeed;
            const incidentAngle = Math.atan2(b.vy, b.vx);
            // 对称分布：1 颗 → 0°；2 颗 → -30°、+30°；更多颗按 ±30°、±60°… 交替对称展开
            for (let k = 0; k < count; k++) {
                let offsetDeg = 0;
                if (count > 1) {
                    const mag = 30 * (Math.floor(k / 2) + 1);
                    offsetDeg = k % 2 === 0 ? -mag : mag;
                }
                const ang = incidentAngle + offsetDeg * DEG2RAD;
                const splitDamage = Math.round(damage * mods.splitDamageRatio);
                const splitId = this.nextBulletId++;
                additions.push({
                    id: splitId,
                    x: hitX,
                    y: hitY,
                    vx: Math.cos(ang) * speed,
                    vy: Math.sin(ang) * speed,
                    radius: b.radius,
                    damage: splitDamage,
                    pierceLeft: 0,
                    // 继承父弹剩余反弹次数（isSplit=true，不再分裂，但仍可被镜子反射）
                    bouncesLeft: b.bouncesLeft,
                    age: 0,
                    isCrit: b.isCrit,
                    isSplit: true,
                    parentProjectileId: b.id,
                    hitIds: new Set<number>([enemy.id]),
                    boomerangLeft: 0,
                    boomerangDelay: 0,
                    boomerangNextAt: Infinity,
                    lastBounceTimes: this.mirrors.map(() => -Infinity),
                    lastBounceAt: -Infinity,
                    source: b.source,
                    alive: true,
                });
                this.stats?.onBulletSpawned?.({
                    time: this.battleTime,
                    bulletId: splitId,
                    isSplit: true,
                });
                this.projectileTrace?.onProjectileEvent({
                    eventType: 'projectile_spawn',
                    timeSec: this.battleTime,
                    projectileId: splitId,
                    parentProjectileId: b.id,
                    spawnX: hitX,
                    spawnY: hitY,
                    initialVx: Math.cos(ang) * speed,
                    initialVy: Math.sin(ang) * speed,
                    damage: splitDamage,
                    critical: b.isCrit,
                    remainingBounces: b.bouncesLeft,
                    remainingPierce: 0,
                    isSplit: true,
                    skillModifiers: { ...this.modifiers },
                });
            }
            this.stats?.onSkillEffect?.({
                time: this.battleTime,
                skillId: 'split_bullet',
                affectedCount: count,
            });
            this.fxQueue.push({ kind: 'split', x: hitX, y: hitY });
        }

        // 3a. v2 重炮自带范围伤害：只对直接命中目标之外的敌人生效，不接入旧爆炸技能。
        const splashRadius = towerSource?.splashRadius ?? 0;
        const splashDamageRatio = towerSource?.splashDamageRatio ?? 0;
        if (towerSource && splashRadius > 0 && splashDamageRatio > 0) {
            const targets = findAoeTargets(
                hitX,
                hitY,
                splashRadius,
                this.enemies,
                new Set([enemy.id]),
            );
            const splashDamage = Math.round(damage * splashDamageRatio);
            this.fxQueue.push({ kind: 'explosion', x: hitX, y: hitY, radius: splashRadius });
            for (const target of targets) {
                this.applyDamage(target, splashDamage, 'explosion', {
                    bulletId: b.id,
                    isCrit: false,
                    isSplit: false,
                    ...towerAttribution,
                    sourceDamageKind: 'splash',
                }, {
                    projectileId: b.id,
                    parentProjectileId: b.parentProjectileId,
                    critical: false,
                    isSplit: false,
                });
            }
        }

        // 3b. 旧爆炸技能：仅旧主炮子弹使用，保持原数值和触发条件。
        if (!towerSource && mods.explosionRadius > 0 && mods.explosionDamageRatio > 0) {
            const targets = findAoeTargets(hitX, hitY, mods.explosionRadius, this.enemies, new Set([enemy.id]));
            const aoeDamage = Math.round(damage * mods.explosionDamageRatio);
            this.fxQueue.push({ kind: 'explosion', x: hitX, y: hitY, radius: mods.explosionRadius });
            for (const target of targets) {
                this.applyDamage(target, aoeDamage, 'explosion', {}, {
                    projectileId: b.id,
                    parentProjectileId: b.parentProjectileId,
                    critical: b.isCrit,
                    isSplit: b.isSplit,
                });
            }
            this.stats?.onSkillEffect?.({
                time: this.battleTime,
                skillId: 'explosive_bullet',
                affectedCount: targets.length,
            });
        }

        // 4. 连锁闪电：仅旧主炮技能链路使用；v2 炮塔本轮不接入。
        if (!towerSource && mods.chainTargets > 0 && mods.chainRange > 0) {
            const jumps = findChainTargets(
                hitX,
                hitY,
                mods.chainTargets,
                mods.chainRange,
                this.enemies,
                new Set([enemy.id]),
            );
            if (jumps.length > 0) {
                const chainDamage = Math.round(damage * mods.chainDamageRatio);
                const points: Vec2[] = [{ x: hitX, y: hitY }];
                for (const jump of jumps) {
                    points.push({ x: jump.enemy.x, y: jump.enemy.y });
                    this.applyDamage(jump.enemy, chainDamage, 'chain', {}, {
                        projectileId: b.id,
                        parentProjectileId: b.parentProjectileId,
                        critical: b.isCrit,
                        isSplit: b.isSplit,
                    });
                }
                this.stats?.onSkillEffect?.({
                    time: this.battleTime,
                    skillId: 'chain_lightning',
                    affectedCount: jumps.length,
                });
                this.fxQueue.push({ kind: 'chain', points });
            }
        }

        // 5. 记录已命中 + 穿透扣减/销毁
        b.hitIds.add(enemy.id);
        if (b.pierceLeft > 0) {
            b.pierceLeft--;
        } else {
            this.destroyBullet(b, 'pierce-exhausted');
        }
    }

    /**
     * 记录一次连击命中：窗口（GameConfig.combo.windowSec）内连续命中则递增，否则从 1 重新开始。
     * 达到 combo.milestoneStep 的整数倍时 emit comboChanged(combo, true)（视觉/震动强化反馈）。
     */
    private registerComboHit(): void {
        const cfg = GameConfig.combo;
        if (this.combo > 0 && this.comboElapsed <= cfg.windowSec + TIME_EPS) {
            this.combo++;
        } else {
            this.combo = 1;
        }
        this.comboElapsed = 0;
        const step = Math.max(1, Math.floor(cfg.milestoneStep));
        const milestone = this.combo > 1 && this.combo % step === 0;
        this.emit('comboChanged', this.combo, milestone);
    }

    /** 当前连击已达成的里程碑层数（每 milestoneStep 连一层） */
    getComboMilestoneCount(): number {
        const cfg = GameConfig.combo;
        const step = Math.max(1, Math.floor(cfg.milestoneStep));
        return Math.max(0, Math.floor(this.combo / step));
    }

    /** 连击直接命中伤害倍率：每个里程碑 +damageBonusPerMilestone，并有上限 */
    getComboDamageMultiplier(): number {
        const cfg = GameConfig.combo;
        const layers = Math.min(
            this.getComboMilestoneCount(),
            Math.max(0, Math.floor(cfg.maxDamageBonusMilestones)),
        );
        return 1 + layers * cfg.damageBonusPerMilestone;
    }

    /** 击杀金币的连击奖励：按基础金币和里程碑层数计算，四舍五入到整数金币 */
    getComboKillGoldBonus(baseGold: number): number {
        const cfg = GameConfig.combo;
        const layers = Math.min(
            this.getComboMilestoneCount(),
            Math.max(0, Math.floor(cfg.maxKillGoldBonusMilestones)),
        );
        if (baseGold <= 0 || layers <= 0 || cfg.killGoldBonusPerMilestone <= 0) {
            return 0;
        }
        return Math.round(baseGold * layers * cfg.killGoldBonusPerMilestone);
    }

    // ------------------------------------------------------------------
    // 敌人
    // ------------------------------------------------------------------

    /** 按出生事件创建敌人（hp = round(cfg.hp * hpScale)，speed = cfg.speed * speedScale） */
    private spawnEnemyFromEvent(evt: WaveSpawnEvent): void {
        const cfg: EnemyConfig = GameConfig.enemies[evt.type];
        const hp = Math.round(cfg.hp * evt.hpScale);
        const speed = cfg.speed * evt.speedScale;
        const start = this.battlefield.enemyPath[0];
        const enemy: EnemyState = {
            id: this.nextEnemyId++,
            type: evt.type,
            x: start.x,
            y: start.y,
            hp,
            maxHp: hp,
            radius: cfg.radius,
            speed,
            pathIndex: 1,
            gold: cfg.gold,
            damage: cfg.damage,
            alive: true,
        };
        this.enemies.push(enemy);
        this.stats?.onEnemySpawned?.({
            time: this.battleTime,
            wave: this.waveManager.waveIndex,
            enemyId: enemy.id,
            type: enemy.type,
            hp,
            maxHp: hp,
            speed,
            radius: cfg.radius,
            leakDamage: cfg.damage,
        });
        this.projectileTrace?.onProjectileEvent({
            eventType: 'enemy_spawn',
            timeSec: this.battleTime,
            enemyId: enemy.id,
            enemyType: enemy.type,
            x: enemy.x,
            y: enemy.y,
            hp,
            maxHp: hp,
            speed,
            radius: cfg.radius,
            leakDamage: cfg.damage,
            pathIndex: enemy.pathIndex,
            remainingPathLength: getRemainingPathLength(
                this.battlefield.enemyPath,
                enemy.x,
                enemy.y,
                enemy.pathIndex,
            ),
        });
    }

    /**
     * 直接在指定坐标生成一个敌人（测试/调试辅助，也供后续特殊出怪复用）。
     * @param type 怪物类型
     * @param x 出生 x
     * @param y 出生 y
     * @param overrides 可覆盖 hp/speed/radius/gold/damage/pathIndex；speed=0 可让敌人原地不动
     */
    spawnEnemyAt(type: EnemyType, x: number, y: number, overrides: SpawnEnemyOverrides = {}): EnemyState {
        const cfg = GameConfig.enemies[type];
        const hp = overrides.hp ?? cfg.hp;
        const enemy: EnemyState = {
            id: this.nextEnemyId++,
            type,
            x,
            y,
            hp,
            maxHp: overrides.maxHp ?? hp,
            radius: overrides.radius ?? cfg.radius,
            speed: overrides.speed ?? cfg.speed,
            pathIndex: overrides.pathIndex ?? this.battlefield.enemyPath.length - 1,
            gold: overrides.gold ?? cfg.gold,
            damage: overrides.damage ?? cfg.damage,
            alive: true,
        };
        this.enemies.push(enemy);
        this.projectileTrace?.onProjectileEvent({
            eventType: 'enemy_spawn',
            timeSec: this.battleTime,
            enemyId: enemy.id,
            enemyType: enemy.type,
            x: enemy.x,
            y: enemy.y,
            hp: enemy.hp,
            maxHp: enemy.maxHp,
            speed: enemy.speed,
            radius: enemy.radius,
            leakDamage: enemy.damage,
            pathIndex: enemy.pathIndex,
            remainingPathLength: getRemainingPathLength(
                this.battlefield.enemyPath,
                enemy.x,
                enemy.y,
                enemy.pathIndex,
            ),
        });
        return enemy;
    }

    /**
     * 测试/调试辅助：直接在指定位置生成一颗子弹（不触发 bulletFired 事件），返回子弹 id。
     * 用于单测精确覆盖反射耗尽、出界、寿命、回旋等边界场景；正常游戏流程不会调用。
     */
    debugSpawnBullet(options: DebugSpawnBulletOptions): number {
        const ids = options.hitIds ?? [];
        const id = this.nextBulletId++;
        const speed = options.speed ?? GameConfig.tower.bulletSpeed;
        const ang = options.angleDeg * DEG2RAD;
        const boomerangLeft = options.boomerangLeft ?? 0;
        const boomerangDelay = options.boomerangDelaySec ?? 0;
        this.bullets.push({
            id,
            x: options.x,
            y: options.y,
            vx: Math.cos(ang) * speed,
            vy: Math.sin(ang) * speed,
            radius: options.radius ?? GameConfig.bullet.radius,
            damage: options.damage ?? this.derived.attack,
            pierceLeft: options.pierceLeft ?? GameConfig.tower.basePierce,
            bouncesLeft: options.bouncesLeft ?? GameConfig.tower.baseBounce,
            age: 0,
            isCrit: options.isCrit ?? false,
            isSplit: options.isSplit ?? false,
            parentProjectileId: null,
            hitIds: new Set<number>(ids),
            boomerangLeft,
            boomerangDelay,
            boomerangNextAt: boomerangLeft > 0 ? boomerangDelay : Infinity,
            lastBounceTimes: this.mirrors.map(() => -Infinity),
            lastBounceAt: -Infinity,
            alive: true,
        });
        return id;
    }

    /** 敌人沿路径折线移动；到达终点扣血，生命耗尽则判负并 emit battleLose */
    private stepEnemies(dt: number): void {
        const path = this.battlefield.enemyPath;
        for (const enemy of this.enemies) {
            if (!enemy.alive) {
                continue;
            }
            let remaining = enemy.speed * dt;
            while (remaining > 0 && enemy.pathIndex < path.length) {
                const target = path[enemy.pathIndex];
                const dx = target.x - enemy.x;
                const dy = target.y - enemy.y;
                const dist = Math.hypot(dx, dy);
                if (dist <= remaining + TIME_EPS) {
                    enemy.x = target.x;
                    enemy.y = target.y;
                    remaining = Math.max(0, remaining - dist);
                    enemy.pathIndex++;
                } else {
                    const ratio = remaining / dist;
                    enemy.x += dx * ratio;
                    enemy.y += dy * ratio;
                    remaining = 0;
                }
            }
            if (enemy.pathIndex >= path.length) {
                // 抵达防线终点
                enemy.alive = false;
                const dmg = enemy.damage;
                this.lives = Math.max(0, this.lives - dmg);
                this.stats?.onEnemyLeaked?.({
                    time: this.battleTime,
                    wave: this.waveManager.waveIndex,
                    enemyId: enemy.id,
                    type: enemy.type,
                    pathSegment: pathSegmentFromPathIndex(this.battlefield.enemyPath.length),
                    remainingPathLength: 0,
                });
                this.projectileTrace?.onProjectileEvent({
                    eventType: 'enemy_leak',
                    timeSec: this.battleTime,
                    enemyId: enemy.id,
                    enemyType: enemy.type,
                    remainingPathLength: 0,
                    x: enemy.x,
                    y: enemy.y,
                });
                this.emit('enemyReachedEnd', enemy.type, dmg);
                this.emit('lifeChanged', this.lives, -dmg);
                this.fxQueue.push({ kind: 'enemyReachEnd', x: enemy.x, y: enemy.y, enemyType: enemy.type });
                if (this.lives <= 0) {
                    this._phase = 'lost';
                    this.emit('battleLose', this.level, this.waveIndex);
                    return;
                }
            }
        }
    }

    /** 结算伤害（只对存活敌人生效）；hp <= 0 时进行一次性死亡结算 */
    private applyDamage(
        enemy: EnemyState,
        amount: number,
        source: DamageSource = 'direct',
        metadata: Omit<
            DamageDealtStatsEvent,
            'time' | 'enemyId' | 'enemyType' | 'amount' | 'source' | 'pathSegment'
        > = {},
        traceContext: {
            projectileId?: number | null;
            parentProjectileId?: number | null;
            critical?: boolean;
            isSplit?: boolean;
        } = {},
    ): void {
        if (!enemy.alive || amount <= 0) {
            return;
        }
        const hpBefore = enemy.hp;
        const remainingPathLength = getRemainingPathLength(
            this.battlefield.enemyPath,
            enemy.x,
            enemy.y,
            enemy.pathIndex,
        );
        const pathSegment = pathSegmentFromPathIndex(enemy.pathIndex);
        enemy.hp -= amount;
        this.stats?.onDamageDealt?.({
            time: this.battleTime,
            enemyId: enemy.id,
            enemyType: enemy.type,
            amount,
            source,
            pathSegment,
            remainingPathLength,
            ...metadata,
        });
        const killed = enemy.hp <= 0;
        this.projectileTrace?.onProjectileEvent({
            eventType: 'enemy_damage',
            timeSec: this.battleTime,
            enemyId: enemy.id,
            enemyType: enemy.type,
            projectileId: traceContext.projectileId ?? metadata.bulletId ?? null,
            parentProjectileId: traceContext.parentProjectileId ?? null,
            damageSource: source,
            damageAmount: amount,
            hpBefore,
            hpAfter: Math.max(0, enemy.hp),
            killed,
            critical: traceContext.critical ?? metadata.isCrit ?? false,
            isSplit: traceContext.isSplit ?? metadata.isSplit ?? false,
            remainingPathLength,
            pathSegment,
            x: enemy.x,
            y: enemy.y,
            sourceTowerId: metadata.sourceTowerId ?? null,
            sourceTowerType: metadata.sourceTowerType ?? null,
            sourceTowerLevel: metadata.sourceTowerLevel ?? null,
            sourceSlotId: metadata.sourceSlotId ?? null,
            sourceDamageKind: metadata.sourceDamageKind ?? null,
        } satisfies EnemyDamageTraceEvent);
        if (killed) {
            enemy.hp = 0;
            this.killEnemy(enemy, metadata);
        }
    }

    /** 敌人死亡结算（每个敌人仅结算一次）：alive=false、击杀数、金币、事件、特效 */
    private killEnemy(
        enemy: EnemyState,
        attribution: Pick<
            DamageDealtStatsEvent,
            'sourceTowerId' | 'sourceTowerType' | 'sourceTowerLevel' | 'sourceSlotId'
        > = {},
    ): void {
        if (!enemy.alive) {
            return;
        }
        enemy.alive = false;
        this.killCount++;
        const killRemainingPathLength = getRemainingPathLength(
            this.battlefield.enemyPath,
            enemy.x,
            enemy.y,
            enemy.pathIndex,
        );
        this.stats?.onEnemyKilled?.({
            time: this.battleTime,
            wave: this.waveManager.waveIndex,
            enemyId: enemy.id,
            type: enemy.type,
            pathSegment: pathSegmentFromPathIndex(enemy.pathIndex),
            x: enemy.x,
            y: enemy.y,
            remainingPathLength: killRemainingPathLength,
            sourceTowerId: attribution.sourceTowerId ?? null,
            sourceTowerType: attribution.sourceTowerType ?? null,
            sourceTowerLevel: attribution.sourceTowerLevel ?? null,
            sourceSlotId: attribution.sourceSlotId ?? null,
        });
        this.projectileTrace?.onProjectileEvent({
            eventType: 'enemy_kill',
            timeSec: this.battleTime,
            enemyId: enemy.id,
            enemyType: enemy.type,
            remainingPathLength: killRemainingPathLength,
            x: enemy.x,
            y: enemy.y,
            sourceTowerId: attribution.sourceTowerId ?? null,
            sourceTowerType: attribution.sourceTowerType ?? null,
            sourceTowerLevel: attribution.sourceTowerLevel ?? null,
            sourceSlotId: attribution.sourceSlotId ?? null,
        });
        const comboBonusGold = this.getComboKillGoldBonus(enemy.gold);
        const goldGain = enemy.gold + comboBonusGold;
        this.battleGold += goldGain;
        this.emit('enemyKilled', enemy.type, enemy.x, enemy.y, goldGain, comboBonusGold);
        this.emit('goldChanged', this.battleGold, goldGain);
        this.fxQueue.push({ kind: 'enemyDeath', x: enemy.x, y: enemy.y, enemyType: enemy.type });
    }

    // ------------------------------------------------------------------
    // 快照
    // ------------------------------------------------------------------

    /** 返回渲染层可安全读取的纯数据快照（不含内部可变引用） */
    getRenderState(): BattleRenderState {
        return {
            tower: { ...this.tower },
            mirrors: this.mirrors.map((m) => ({ ...m })),
            bullets: this.bullets.map((b) => ({
                id: b.id,
                x: b.x,
                y: b.y,
                vx: b.vx,
                vy: b.vy,
                radius: b.radius,
                damage: b.damage,
                pierceLeft: b.pierceLeft,
                bouncesLeft: b.bouncesLeft,
                age: b.age,
                isCrit: b.isCrit,
                isSplit: b.isSplit,
                hitIds: [...b.hitIds],
                lastBounceAt: b.lastBounceAt,
                boomerangLeft: b.boomerangLeft,
                boomerangTimer: b.boomerangLeft > 0 ? Math.max(0, b.boomerangNextAt - b.age) : 0,
            })),
            enemies: this.enemies.filter((e) => e.alive).map((e) => ({ ...e })),
            lives: this.lives,
            maxLives: this.maxLives,
            waveIndex: this.waveIndex,
            totalWaves: this.totalWaves,
            phase: this.phase,
            status: this.status,
            paused: this.isPaused(),
            battleGold: this.battleGold,
            killCount: this.killCount,
            level: this.level,
            pendingSkillChoices: this._pendingSkillChoices.slice(),
            rewardGold: this.rewardGold,
            combo: this.combo,
            comboTimer: this.combo > 0 ? Math.max(0, GameConfig.combo.windowSec - this.comboElapsed) : 0,
        };
    }

    // ------------------------------------------------------------------
    // 内部工具
    // ------------------------------------------------------------------

    /** 把 mirrors 的角度同步到 MirrorShape 缓存 */
    private syncMirrorShapes(): void {
        for (let i = 0; i < this.mirrors.length; i++) {
            const m = this.mirrors[i];
            const shape = this.mirrorShapes[i];
            shape.cx = m.x;
            shape.cy = m.y;
            shape.angleRad = m.angleDeg * DEG2RAD;
            shape.halfLength = GameConfig.mirror.halfLength;
            shape.halfThickness = GameConfig.mirror.halfThickness;
        }
    }

    /** 类型安全的 emit 代理（统一走注入的 bus） */
    private emit<K extends keyof GameEvents>(event: K, ...args: GameEvents[K]): void {
        this.bus.emit(event, ...args);
    }
}

/** 便捷查询：某技能 id 是否已知（重新导出给 UI 层使用） */
export function isKnownSkillId(id: string): boolean {
    return getSkillById(id) !== undefined;
}
