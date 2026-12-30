/**
 * BattleStats —— 无头战斗模拟统计模块（纯 TS，不依赖 Cocos）
 *
 * 仅用于自动化实验：
 *  - 订阅既有战斗事件（发射、反射、生命、波次、技能选择、胜负）；
 *  - 接收 BattleSimulation 在不改变战斗行为的前提下抛出的额外统计回调；
 *  - 汇总子弹、敌人、波次、技能和结算数据。
 *
 * 统计口径：
 *  - 一次子弹与一个敌人的直接碰撞记为一次 direct damage event；穿透弹可在多帧/多个敌人上产生多次。
 *  - 爆炸、连锁对每个受伤敌人分别记一次 derivative damage event。
 *  - 击杀数、漏怪数与命中次数分开统计，不能互相替代。
 */

import type { EnemyType } from '../core/ConfigManager';
import type { EventBus, GameEvents } from '../core/EventManager';
import type { TowerLevel, TowerTypeId } from './TowerConfig';

export type LayoutId = 'A' | 'B' | 'C' | 'D';
export type BattleResultStatus = 'won' | 'lost' | 'timeout' | 'unknown';
export type DamageSource = 'direct' | 'explosion' | 'chain';
export type PathSegmentId = 'S1' | 'S2' | 'S3' | 'S4';

export interface EnemySpawnStatsEvent {
    time: number;
    wave: number;
    enemyId: number;
    type: EnemyType;
    hp?: number;
    maxHp?: number;
    speed?: number;
    radius?: number;
    leakDamage?: number;
}

export interface EnemyKilledStatsEvent {
    time: number;
    wave: number;
    enemyId: number;
    type: EnemyType;
    pathSegment: PathSegmentId;
    x?: number;
    y?: number;
    remainingPathLength?: number;
    /** v2 炮塔击杀来源；旧主炮/技能击杀为 null 或 undefined。 */
    sourceTowerId?: string | null;
    sourceTowerType?: TowerTypeId | null;
    sourceTowerLevel?: TowerLevel | null;
    sourceSlotId?: string | null;
}

export interface EnemyLeakedStatsEvent {
    time: number;
    wave: number;
    enemyId: number;
    type: EnemyType;
    pathSegment: PathSegmentId;
    remainingPathLength?: number;
}

export interface EnemyEvaluationStats {
    time: number;
    etaEndSec: number | null;
    currentInterceptEtaSec: number | null;
    bestInterceptEtaSec: number | null;
    bestAngleDeg: number | null;
    feasible: boolean;
    threatScore?: number;
}

export interface EnemyInstanceStats {
    enemyId: number;
    type: EnemyType;
    spawnTime: number;
    wave: number;
    maxHp: number;
    speed: number;
    radius: number;
    leakDamage: number;
    firstDamageTime: number | null;
    firstDamageRemainingPathLength: number | null;
    lastDamageTime: number | null;
    lastDamageRemainingPathLength: number | null;
    damageAmount: number;
    damageEventCount: number;
    killTime: number | null;
    killRemainingPathLength: number | null;
    leakTime: number | null;
    leakRemainingPathLength: number | null;
    leakPathSegment: PathSegmentId | null;
    latestEvaluation: EnemyEvaluationStats | null;
}

export interface AngleDecisionScoreParts {
    urgency: number;
    leakLoss: number;
    interceptOpportunity: number;
    currentFailure: number;
}

export type ThreatStrategyId = 'fixed135' | 'segment' | 'threat' | 'oracle';

export interface AngleDecisionRecord {
    time: number;
    wave: number;
    strategy: ThreatStrategyId;
    targetEnemyId: number | null;
    targetEnemyType: EnemyType | null;
    targetPathSegment: PathSegmentId | null;
    remainingPathLength: number | null;
    speed: number | null;
    hp: number | null;
    maxHp: number | null;
    etaEndSec: number | null;
    currentAngleDeg: number;
    currentInterceptEtaSec: number | null;
    nextShotWaitSec: number | null;
    rotationWaitSec: number | null;
    bestAngleDeg: number | null;
    bestInterceptEtaSec: number | null;
    threatScore: number | null;
    scoreParts: AngleDecisionScoreParts | null;
    action: 'applied' | 'cooldown' | 'hold' | 'no-improvement' | 'no-target' | 'no-feasible-angle';
    angleChanged: boolean;
    reason: string;
}

export interface DamageDealtStatsEvent {
    time: number;
    enemyId: number;
    enemyType: EnemyType;
    amount: number;
    source: DamageSource;
    pathSegment: PathSegmentId;
    remainingPathLength?: number;
    bulletId?: number;
    isCrit?: boolean;
    /** 本次命中结算前剩余穿透次数；>0 表示本次命中后仍可继续穿透 */
    pierceLeftBefore?: number;
    isSplit?: boolean;
    /** v2 炮塔子弹来源快照；旧主炮/技能伤害为空。 */
    sourceTowerId?: string | null;
    sourceTowerType?: TowerTypeId | null;
    sourceTowerLevel?: TowerLevel | null;
    sourceSlotId?: string | null;
    /** direct 表示子弹直接命中；splash 表示重炮附加范围伤害。 */
    sourceDamageKind?: 'direct' | 'splash' | 'pierce' | 'chain' | string | null;
}

export interface BulletSpawnedStatsEvent {
    time: number;
    bulletId: number;
    isSplit: boolean;
    sourceTowerId?: string | null;
    sourceTowerType?: TowerTypeId | null;
    sourceTowerLevel?: TowerLevel | null;
    sourceSlotId?: string | null;
}

export interface SkillEffectStatsEvent {
    time: number;
    skillId: string;
    /** 本次技能实际影响的敌人/衍生子弹数量；没有目标时为 0 */
    affectedCount: number;
}

/** BattleSimulation 可可选实现的只读统计钩子；任何回调异常都不应影响战斗 */
export interface BattleCombatStatsSink {
    onEnemySpawned?(event: EnemySpawnStatsEvent): void;
    onEnemyKilled?(event: EnemyKilledStatsEvent): void;
    onEnemyLeaked?(event: EnemyLeakedStatsEvent): void;
    onDamageDealt?(event: DamageDealtStatsEvent): void;
    onBulletSpawned?(event: BulletSpawnedStatsEvent): void;
    onSkillEffect?(event: SkillEffectStatsEvent): void;
}

export interface EnemyTypeStats {
    spawned: number;
    killed: number;
    leaked: number;
    /** 战斗结束时仍存活的数量；失败会立即停止，因此可能大于 0 */
    remaining: number;
    killTimeSumSec: number;
    killTimeCount: number;
    bossKilled: number;
}

export interface WaveStats {
    wave: number;
    startLives: number;
    endLives: number;
    spawned: number;
    killed: number;
    leaked: number;
    segmentKills: SegmentStatsMap;
}

export interface SegmentStats {
    damageEvents: number;
    damageAmount: number;
    kills: number;
}

export type SegmentStatsMap = Record<PathSegmentId, SegmentStats>;

export interface SkillChoiceRecord {
    wave: number;
    offeredIds: string[];
    chosenId: string | null;
    chosenLevel: number | null;
}

export interface ControlEvent {
    time: number;
    wave: number;
    type: 'angle' | 'slot_switch';
    fromAngleDeg?: number;
    toAngleDeg?: number;
    fromSlot?: string;
    toSlot?: string;
    reason: string;
    /** 切换/旋转锁定耗时；仅实验策略记录，不改变正式战斗 */
    costSec?: number;
    activeBulletsAtSwitch?: number;
    targetEnemyId?: number | null;
    targetEnemyType?: EnemyType | null;
    targetPathSegment?: PathSegmentId | null;
    threatScore?: number | null;
    /** 本次角度变化后，到下一次角度变化前的直接命中数（统计归因，非实时 UI） */
    directHitCount?: number;
    damageAmount?: number;
    derivativeDamageAmount?: number;
    firstDirectHitDelaySec?: number | null;
}

export interface BattleStats {
    schemaVersion: 1;
    layout: LayoutId;
    seed: number;
    level: number;
    status: BattleResultStatus;
    endWave: number;
    finalLives: number;
    maxLives: number;
    killCount: number;
    battleGold: number;
    wallClockSec: number;
    activeCombatSec: number;
    bullet: {
        parentFired: number;
        splitSpawned: number;
        totalSpawned: number;
        directDamageEvents: number;
        distinctHitBullets: number;
        critDirectHits: number;
        pierceContinuationHits: number;
        splitDirectDamageEvents: number;
        reflectionEvents: number;
        secondOrLaterReflectionEvents: number;
        bulletsWithAtLeastTwoReflections: number;
        /** 同一颗子弹在两次敌人命中之间连续发生的镜面反射事件数（第 2 次起计数） */
        consecutiveReflectionEvents: number;
        bulletsWithAtLeastTwoConsecutiveReflections: number;
    };
    spawnEvents: Array<{ time: number; wave: number; type: EnemyType }>;
    damage: {
        /** 所有实际造成的伤害量（含直接、爆炸、连锁） */
        total: number;
        /** 以下 direct/explosion/chain 保留为“伤害事件数”，不是伤害量 */
        direct: number;
        explosion: number;
        chain: number;
        byEnemyType: Record<EnemyType, number>;
        amountBySource: { direct: number; explosion: number; chain: number };
        amountByEnemyType: Record<EnemyType, number>;
    };
    controls: ControlEvent[];
    decisions: AngleDecisionRecord[];
    enemyInstances: Record<number, EnemyInstanceStats>;
    segments: SegmentStatsMap;
    enemies: Record<EnemyType, EnemyTypeStats>;
    waves: WaveStats[];
    skills: {
        choices: SkillChoiceRecord[];
        triggerExecutions: Record<string, number>;
        affectedCounts: Record<string, number>;
    };
    anomalies: string[];
}

function createEmptyEnemyStats(): EnemyTypeStats {
    return {
        spawned: 0,
        killed: 0,
        leaked: 0,
        remaining: 0,
        killTimeSumSec: 0,
        killTimeCount: 0,
        bossKilled: 0,
    };
}

function createEnemyStatsMap(): Record<EnemyType, EnemyTypeStats> {
    return {
        normal: createEmptyEnemyStats(),
        fast: createEmptyEnemyStats(),
        tank: createEmptyEnemyStats(),
        boss: createEmptyEnemyStats(),
    };
}

function createSegmentStatsMap(): SegmentStatsMap {
    return {
        S1: { damageEvents: 0, damageAmount: 0, kills: 0 },
        S2: { damageEvents: 0, damageAmount: 0, kills: 0 },
        S3: { damageEvents: 0, damageAmount: 0, kills: 0 },
        S4: { damageEvents: 0, damageAmount: 0, kills: 0 },
    };
}

export function pathSegmentFromPathIndex(pathIndex: number): PathSegmentId {
    const index = Math.max(0, Math.min(3, pathIndex - 1));
    return (['S1', 'S2', 'S3', 'S4'] as const)[index];
}

export interface BattleStatsCollectorOptions {
    layout: LayoutId;
    seed: number;
    level?: number;
    maxLives: number;
}

/**
 * 统计收集器。
 * 事件监听器通过箭头函数绑定，dispose 时可精确移除。
 */
export class BattleStatsCollector implements BattleCombatStatsSink {
    readonly stats: BattleStats;
    private readonly bus: EventBus<GameEvents>;
    private readonly spawnTimes = new Map<number, number>();
    private readonly reflectionCounts = new Map<number, number>();
    private readonly consecutiveReflectionCounts = new Map<number, number>();
    private readonly hitBulletIds = new Set<number>();
    private currentWave = 0;
    private waveStartLives: number;
    private currentWaveSpawned = 0;
    private currentWaveKilled = 0;
    private currentWaveLeaked = 0;
    private currentWaveSegmentKills = createSegmentStatsMap();
    private disposed = false;

    constructor(bus: EventBus<GameEvents>, options: BattleStatsCollectorOptions) {
        this.bus = bus;
        this.waveStartLives = options.maxLives;
        this.stats = {
            schemaVersion: 1,
            layout: options.layout,
            seed: options.seed,
            level: options.level ?? 1,
            status: 'unknown',
            endWave: 0,
            finalLives: options.maxLives,
            maxLives: options.maxLives,
            killCount: 0,
            battleGold: 0,
            wallClockSec: 0,
            activeCombatSec: 0,
            bullet: {
                parentFired: 0,
                splitSpawned: 0,
                totalSpawned: 0,
                directDamageEvents: 0,
                distinctHitBullets: 0,
                critDirectHits: 0,
                pierceContinuationHits: 0,
                splitDirectDamageEvents: 0,
                reflectionEvents: 0,
                secondOrLaterReflectionEvents: 0,
                bulletsWithAtLeastTwoReflections: 0,
                consecutiveReflectionEvents: 0,
                bulletsWithAtLeastTwoConsecutiveReflections: 0,
            },
            spawnEvents: [],
            damage: {
                total: 0,
                direct: 0,
                explosion: 0,
                chain: 0,
                byEnemyType: { normal: 0, fast: 0, tank: 0, boss: 0 },
                amountBySource: { direct: 0, explosion: 0, chain: 0 },
                amountByEnemyType: { normal: 0, fast: 0, tank: 0, boss: 0 },
            },
            controls: [],
            decisions: [],
            enemyInstances: {},
            segments: createSegmentStatsMap(),
            enemies: createEnemyStatsMap(),
            waves: [],
            skills: {
                choices: [],
                triggerExecutions: {},
                affectedCounts: {},
            },
            anomalies: [],
        };

        bus.on('waveStart', this.handleWaveStart);
        bus.on('waveEnd', this.handleWaveEnd);
        bus.on('enemyReachedEnd', this.handleEnemyReachedEnd);
        bus.on('bulletFired', this.handleBulletFired);
        bus.on('bulletReflected', this.handleBulletReflected);
        bus.on('lifeChanged', this.handleLifeChanged);
        bus.on('skillChosen', this.handleSkillChosen);
        bus.on('goldChanged', this.handleGoldChanged);
        bus.on('battleWin', this.handleBattleWin);
        bus.on('battleLose', this.handleBattleLose);
    }

    recordSkillChoices(wave: number, offeredIds: readonly string[]): void {
        this.stats.skills.choices.push({
            wave,
            offeredIds: [...offeredIds],
            chosenId: null,
            chosenLevel: null,
        });
    }

    recordControlEvent(event: Omit<ControlEvent, 'time' | 'wave' | 'directHitCount' | 'damageAmount' | 'derivativeDamageAmount' | 'firstDirectHitDelaySec'> & {
        time?: number;
        wave?: number;
        directHitCount?: number;
        damageAmount?: number;
        derivativeDamageAmount?: number;
        firstDirectHitDelaySec?: number | null;
    }): void {
        this.stats.controls.push({
            time: event.time ?? this.stats.activeCombatSec,
            wave: event.wave ?? this.currentWave,
            type: event.type,
            fromAngleDeg: event.fromAngleDeg,
            toAngleDeg: event.toAngleDeg,
            fromSlot: event.fromSlot,
            toSlot: event.toSlot,
            reason: event.reason,
            costSec: event.costSec,
            activeBulletsAtSwitch: event.activeBulletsAtSwitch,
            targetEnemyId: event.targetEnemyId,
            targetEnemyType: event.targetEnemyType,
            targetPathSegment: event.targetPathSegment,
            threatScore: event.threatScore,
            directHitCount: event.directHitCount ?? 0,
            damageAmount: event.damageAmount ?? 0,
            derivativeDamageAmount: event.derivativeDamageAmount ?? 0,
            firstDirectHitDelaySec: event.firstDirectHitDelaySec ?? null,
        });
    }

    recordDecision(event: AngleDecisionRecord): void {
        if (this.disposed) {
            return;
        }
        this.stats.decisions.push(event);
    }

    recordEnemyEvaluation(enemyId: number, evaluation: EnemyEvaluationStats): void {
        if (this.disposed) {
            return;
        }
        const instance = this.stats.enemyInstances[enemyId];
        if (instance) {
            instance.latestEvaluation = evaluation;
        }
    }

    onEnemySpawned(event: EnemySpawnStatsEvent): void {
        if (this.disposed) {
            return;
        }
        this.spawnTimes.set(event.enemyId, event.time);
        this.stats.spawnEvents.push({ time: event.time, wave: event.wave, type: event.type });
        this.stats.enemies[event.type].spawned++;
        this.stats.enemies[event.type].remaining++;
        this.currentWaveSpawned++;
        this.stats.enemyInstances[event.enemyId] = {
            enemyId: event.enemyId,
            type: event.type,
            spawnTime: event.time,
            wave: event.wave,
            maxHp: event.maxHp ?? event.hp ?? 0,
            speed: event.speed ?? 0,
            radius: event.radius ?? 0,
            leakDamage: event.leakDamage ?? 0,
            firstDamageTime: null,
            firstDamageRemainingPathLength: null,
            lastDamageTime: null,
            lastDamageRemainingPathLength: null,
            damageAmount: 0,
            damageEventCount: 0,
            killTime: null,
            killRemainingPathLength: null,
            leakTime: null,
            leakRemainingPathLength: null,
            leakPathSegment: null,
            latestEvaluation: null,
        };
    }

    onEnemyKilled(event: EnemyKilledStatsEvent): void {
        if (this.disposed) {
            return;
        }
        const typeStats = this.stats.enemies[event.type];
        typeStats.killed++;
        typeStats.remaining = Math.max(0, typeStats.remaining - 1);
        this.currentWaveKilled++;
        this.currentWaveSegmentKills[event.pathSegment].kills++;
        this.stats.segments[event.pathSegment].kills++;
        this.stats.killCount++;
        if (event.type === 'boss') {
            typeStats.bossKilled++;
        }
        const spawnTime = this.spawnTimes.get(event.enemyId);
        if (spawnTime === undefined) {
            this.stats.anomalies.push(`killed enemy ${event.enemyId} missing spawn time`);
        } else {
            typeStats.killTimeSumSec += Math.max(0, event.time - spawnTime);
            typeStats.killTimeCount++;
        }
        const instance = this.stats.enemyInstances[event.enemyId];
        if (instance) {
            instance.killTime = event.time;
            instance.killRemainingPathLength = event.remainingPathLength ?? null;
        }
    }

    onEnemyLeaked(event: EnemyLeakedStatsEvent): void {
        if (this.disposed) {
            return;
        }
        const instance = this.stats.enemyInstances[event.enemyId];
        if (instance) {
            instance.leakTime = event.time;
            instance.leakRemainingPathLength = event.remainingPathLength ?? 0;
            instance.leakPathSegment = event.pathSegment;
        }
    }

    onDamageDealt(event: DamageDealtStatsEvent): void {
        if (this.disposed) {
            return;
        }
        this.stats.damage.byEnemyType[event.enemyType]++;
        this.stats.damage.amountByEnemyType[event.enemyType] += event.amount;
        this.stats.damage.total += event.amount;
        this.stats.segments[event.pathSegment].damageEvents++;
        this.stats.segments[event.pathSegment].damageAmount += event.amount;

        const instance = this.stats.enemyInstances[event.enemyId];
        if (instance) {
            instance.damageAmount += event.amount;
            instance.damageEventCount++;
            instance.lastDamageTime = event.time;
            instance.lastDamageRemainingPathLength = event.remainingPathLength ?? null;
            if (instance.firstDamageTime === null) {
                instance.firstDamageTime = event.time;
                instance.firstDamageRemainingPathLength = event.remainingPathLength ?? null;
            }
        }

        const latestAngleControl = [...this.stats.controls]
            .reverse()
            .find((control) => control.type === 'angle' && control.time <= event.time);
        if (latestAngleControl) {
            latestAngleControl.damageAmount = (latestAngleControl.damageAmount ?? 0) + event.amount;
            if (event.source !== 'direct') {
                latestAngleControl.derivativeDamageAmount =
                    (latestAngleControl.derivativeDamageAmount ?? 0) + event.amount;
            }
            if (event.source === 'direct') {
                latestAngleControl.directHitCount = (latestAngleControl.directHitCount ?? 0) + 1;
                if (latestAngleControl.firstDirectHitDelaySec === null ||
                    latestAngleControl.firstDirectHitDelaySec === undefined) {
                    latestAngleControl.firstDirectHitDelaySec =
                        Math.max(0, event.time - latestAngleControl.time);
                }
            }
        }

        if (event.source === 'direct') {
            this.stats.damage.direct++;
            this.stats.damage.amountBySource.direct += event.amount;
            this.stats.bullet.directDamageEvents++;
            if (event.bulletId !== undefined) {
                this.hitBulletIds.add(event.bulletId);
                // 敌人命中中断“连续镜面反射”计数；后续反射从 0 重新累计。
                this.consecutiveReflectionCounts.set(event.bulletId, 0);
            }
            if (event.isCrit) {
                this.stats.bullet.critDirectHits++;
            }
            if ((event.pierceLeftBefore ?? 0) > 0) {
                this.stats.bullet.pierceContinuationHits++;
            }
            if (event.isSplit) {
                this.stats.bullet.splitDirectDamageEvents++;
            }
        } else if (event.source === 'explosion') {
            this.stats.damage.explosion++;
            this.stats.damage.amountBySource.explosion += event.amount;
        } else if (event.source === 'chain') {
            this.stats.damage.chain++;
            this.stats.damage.amountBySource.chain += event.amount;
        }
    }

    onBulletSpawned(event: BulletSpawnedStatsEvent): void {
        if (this.disposed) {
            return;
        }
        if (event.isSplit) {
            this.stats.bullet.splitSpawned++;
        }
        this.stats.bullet.totalSpawned++;
    }

    onSkillEffect(event: SkillEffectStatsEvent): void {
        if (this.disposed) {
            return;
        }
        this.stats.skills.triggerExecutions[event.skillId] =
            (this.stats.skills.triggerExecutions[event.skillId] ?? 0) + 1;
        this.stats.skills.affectedCounts[event.skillId] =
            (this.stats.skills.affectedCounts[event.skillId] ?? 0) + event.affectedCount;
    }

    finish(options: { wallClockSec: number; activeCombatSec: number; status?: BattleResultStatus }): BattleStats {
        this.stats.wallClockSec = options.wallClockSec;
        this.stats.activeCombatSec = options.activeCombatSec;
        if (options.status) {
            this.stats.status = options.status;
        }
        this.stats.bullet.distinctHitBullets = this.hitBulletIds.size;
        this.stats.finalLives = this.stats.finalLives;
        this.dispose();
        return this.stats;
    }

    dispose(): void {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        this.bus.off('waveStart', this.handleWaveStart);
        this.bus.off('waveEnd', this.handleWaveEnd);
        this.bus.off('enemyReachedEnd', this.handleEnemyReachedEnd);
        this.bus.off('bulletFired', this.handleBulletFired);
        this.bus.off('bulletReflected', this.handleBulletReflected);
        this.bus.off('lifeChanged', this.handleLifeChanged);
        this.bus.off('skillChosen', this.handleSkillChosen);
        this.bus.off('goldChanged', this.handleGoldChanged);
        this.bus.off('battleWin', this.handleBattleWin);
        this.bus.off('battleLose', this.handleBattleLose);
    }

    private readonly handleWaveStart = (waveIndex: number): void => {
        this.currentWave = waveIndex;
        this.waveStartLives = this.stats.finalLives;
        this.currentWaveSpawned = 0;
        this.currentWaveKilled = 0;
        this.currentWaveLeaked = 0;
        this.currentWaveSegmentKills = createSegmentStatsMap();
        this.stats.endWave = waveIndex;
    };

    private readonly handleWaveEnd = (waveIndex: number): void => {
        this.stats.waves.push({
            wave: waveIndex,
            startLives: this.waveStartLives,
            endLives: this.stats.finalLives,
            spawned: this.currentWaveSpawned,
            killed: this.currentWaveKilled,
            leaked: this.currentWaveLeaked,
            segmentKills: {
                S1: { ...this.currentWaveSegmentKills.S1 },
                S2: { ...this.currentWaveSegmentKills.S2 },
                S3: { ...this.currentWaveSegmentKills.S3 },
                S4: { ...this.currentWaveSegmentKills.S4 },
            },
        });
    };

    private readonly handleEnemyReachedEnd = (type: string): void => {
        const enemyType = type as EnemyType;
        if (!this.stats.enemies[enemyType]) {
            this.stats.anomalies.push(`unknown enemy type on reach end: ${type}`);
            return;
        }
        const typeStats = this.stats.enemies[enemyType];
        typeStats.leaked++;
        typeStats.remaining = Math.max(0, typeStats.remaining - 1);
        this.currentWaveLeaked++;
    };

    private readonly handleBulletFired = (): void => {
        // 仅统计发射动作；父弹总数统一由 onBulletSpawned 计入，避免重复。
        this.stats.bullet.parentFired++;
    };

    private readonly handleBulletReflected = (bulletId: number): void => {
        this.stats.bullet.reflectionEvents++;
        const count = (this.reflectionCounts.get(bulletId) ?? 0) + 1;
        this.reflectionCounts.set(bulletId, count);
        if (count >= 2) {
            this.stats.bullet.secondOrLaterReflectionEvents++;
        }
        if (count === 2) {
            this.stats.bullet.bulletsWithAtLeastTwoReflections++;
        }

        const consecutiveCount = (this.consecutiveReflectionCounts.get(bulletId) ?? 0) + 1;
        this.consecutiveReflectionCounts.set(bulletId, consecutiveCount);
        if (consecutiveCount >= 2) {
            this.stats.bullet.consecutiveReflectionEvents++;
        }
        if (consecutiveCount === 2) {
            this.stats.bullet.bulletsWithAtLeastTwoConsecutiveReflections++;
        }
    };

    private readonly handleLifeChanged = (life: number): void => {
        this.stats.finalLives = life;
    };

    private readonly handleSkillChosen = (skillId: string, level: number): void => {
        const record = [...this.stats.skills.choices].reverse().find((item) => item.chosenId === null);
        if (!record) {
            this.stats.anomalies.push(`skill chosen without pending choice record: ${skillId}`);
            return;
        }
        record.chosenId = skillId;
        record.chosenLevel = level;
    };

    private readonly handleGoldChanged = (gold: number): void => {
        this.stats.battleGold = gold;
    };

    private readonly handleBattleWin = (level: number): void => {
        this.stats.status = 'won';
        this.stats.endWave = 10;
        this.stats.level = level;
    };

    private readonly handleBattleLose = (level: number, waveIndex: number): void => {
        this.stats.status = 'lost';
        this.stats.endWave = waveIndex;
        this.stats.level = level;
        if (!this.stats.waves.some((wave) => wave.wave === waveIndex)) {
            this.stats.waves.push({
                wave: waveIndex,
                startLives: this.waveStartLives,
                endLives: this.stats.finalLives,
                spawned: this.currentWaveSpawned,
                killed: this.currentWaveKilled,
                leaked: this.currentWaveLeaked,
                segmentKills: {
                    S1: { ...this.currentWaveSegmentKills.S1 },
                    S2: { ...this.currentWaveSegmentKills.S2 },
                    S3: { ...this.currentWaveSegmentKills.S3 },
                    S4: { ...this.currentWaveSegmentKills.S4 },
                },
            });
        }
    };
}
