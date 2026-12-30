/**
 * ThreatStrategyExperiment —— 威胁优先级拦截策略的无头实验规则。
 *
 * 仅用于自动化实验：
 *  - fixed135：固定 135°；
 *  - segment：沿用路径段数量策略；
 *  - threat：按当前存活敌人的漏怪紧迫度、损失和拦截可行性评分；
 *  - oracle：仅诊断用，允许使用“已出生敌人”的确定性后续路径，但仍只能旋转镜面，
 *    不能生成伤害、不能跳过真实子弹飞行/碰撞，也不能读取未出生敌人或本局最终结果。
 *
 * 正式游戏不引用本文件。
 */

import { GameConfig } from '../core/ConfigManager';
import { DEFAULT_BATTLEFIELD } from './BattlefieldConfig';
import type { BattleSimulation } from './BattleSimulation';
import {
    pathSegmentFromPathIndex,
    type AngleDecisionRecord,
    type AngleDecisionScoreParts,
    type BattleStatsCollector,
    type PathSegmentId,
    type ThreatStrategyId,
} from './BattleStats';
import { advanceAlongPath, getRemainingPathLength } from './PathGeometry';
import { circleVsMirror, reflectVelocity, type MirrorShape } from './ReflectMath';
import {
    ANGLE_SCAN_DEGREES,
    SEGMENT_TARGETS,
    dominantSegment,
} from './AngleStrategyExperiment';

export const THREAT_DECISION_INTERVAL_SEC = 0.25;
export const THREAT_MIN_ANGLE_INTERVAL_SEC = 0.5;
export const ORACLE_DECISION_INTERVAL_SEC = 0.1;
export const ORACLE_MIN_ANGLE_INTERVAL_SEC = 0.1;
export const ORACLE_ANGLE_STEP_DEG = 1;
export const THREAT_URGENCY_HORIZON_SEC = 5;
export const THREAT_INTERCEPT_IMPROVEMENT_SEC = 0.1;
export const THREAT_CLOSEST_IMPROVEMENT_PX = 10;

export const THREAT_STRATEGY_PARAMETERS = {
    decisionIntervalSec: THREAT_DECISION_INTERVAL_SEC,
    minAngleIntervalSec: THREAT_MIN_ANGLE_INTERVAL_SEC,
    angleStepsDeg: [...ANGLE_SCAN_DEGREES],
    urgencyHorizonSec: THREAT_URGENCY_HORIZON_SEC,
    interceptImprovementSec: THREAT_INTERCEPT_IMPROVEMENT_SEC,
    closestImprovementPx: THREAT_CLOSEST_IMPROVEMENT_PX,
    scoreWeights: {
        urgency: 40,
        leakLoss: 20,
        interceptOpportunity: 20,
        currentFailure: 20,
    },
    oracle: {
        allowedFutureInformation: 'only already-spawned enemies and their deterministic movement along the existing path',
        decisionIntervalSec: ORACLE_DECISION_INTERVAL_SEC,
        minAngleIntervalSec: ORACLE_MIN_ANGLE_INTERVAL_SEC,
        angleStepDeg: ORACLE_ANGLE_STEP_DEG,
        note: 'Diagnostic upper bound only; not a human-player or formal-game strategy.',
    },
} as const;

interface AliveEnemySnapshot {
    id: number;
    type: string;
    x: number;
    y: number;
    hp: number;
    maxHp: number;
    speed: number;
    radius: number;
    pathIndex: number;
    leakDamage: number;
}

export interface ActiveProjectileEstimate {
    x: number;
    y: number;
    vx: number;
    vy: number;
    age: number;
}

interface AngleInterceptEstimate {
    angleDeg: number;
    source: 'next-shot' | 'active-bullet';
    hit: boolean;
    interceptEtaSec: number | null;
    closestDistance: number;
    closestEtaSec: number | null;
    mirrorTravelSec: number;
    reflectedX: number;
    reflectedY: number;
    reflectedVx: number;
    reflectedVy: number;
}

interface EnemyEvaluation {
    enemy: AliveEnemySnapshot;
    segment: PathSegmentId;
    remainingPath: number;
    etaEndSec: number | null;
    current: AngleInterceptEstimate;
    best: AngleInterceptEstimate;
    candidates: AngleInterceptEstimate[];
    score: number;
    parts: AngleDecisionScoreParts;
}

export interface ThreatCandidateEtaRecord {
    angleDeg: number;
    source: 'next-shot' | 'active-bullet';
    hit: boolean;
    interceptEtaSec: number | null;
    closestDistance: number;
    closestEtaSec: number | null;
    mirrorTravelSec: number;
    reflectedX: number;
    reflectedY: number;
    reflectedVx: number;
    reflectedVy: number;
}

export interface ThreatDecisionTraceEvent {
    timeSec: number;
    wave: number;
    strategy: ThreatStrategyId;
    targetEnemyId: number | null;
    targetEnemyType: string | null;
    targetPathSegment: PathSegmentId | null;
    targetHp: number | null;
    targetMaxHp: number | null;
    targetSpeed: number | null;
    targetRemainingPathLength: number | null;
    etaEndSec: number | null;
    nextShotWaitSec: number | null;
    rotationWaitSec: number | null;
    currentAngleDeg: number;
    currentInterceptEtaSec: number | null;
    bestAngleDeg: number | null;
    bestInterceptEtaSec: number | null;
    threatScore: number | null;
    scoreParts: AngleDecisionScoreParts | null;
    action: AngleDecisionRecord['action'];
    angleChanged: boolean;
    angleEffectiveTimeSec: number | null;
    reason: string;
    candidates: ThreatCandidateEtaRecord[];
}

export interface ThreatDecisionTraceSink {
    onThreatDecision(event: ThreatDecisionTraceEvent): void;
}

const MIRROR_HALF_LENGTH = GameConfig.mirror.halfLength;
const MIRROR_HALF_THICKNESS = GameConfig.mirror.halfThickness;
const BULLET_RADIUS = GameConfig.bullet.radius;
const BULLET_SPEED = GameConfig.tower.bulletSpeed;
const BULLET_LIFE_SEC = GameConfig.bullet.maxLifeSec;
const MUZZLE_X = DEFAULT_BATTLEFIELD.tower.x + Math.cos(0) * GameConfig.tower.barrelLength;
const MUZZLE_Y = DEFAULT_BATTLEFIELD.tower.y;

const contactCache = new Map<number, { x: number; y: number; nx: number; ny: number; distance: number } | null>();

function clamp01(value: number): number {
    if (!Number.isFinite(value)) {
        return 0;
    }
    return Math.max(0, Math.min(1, value));
}

function getHorizontalMirrorContact(angleDeg: number) {
    const key = Math.round(angleDeg * 1000) / 1000;
    if (contactCache.has(key)) {
        return contactCache.get(key) ?? null;
    }

    const shape: MirrorShape = {
        cx: 0,
        cy: 0,
        angleRad: angleDeg * Math.PI / 180,
        halfLength: MIRROR_HALF_LENGTH,
        halfThickness: MIRROR_HALF_THICKNESS,
    };

    let result: { x: number; y: number; nx: number; ny: number; distance: number } | null = null;
    // 从炮口沿水平射线按 1px 步进；镜面尺寸固定，成本可忽略。
    for (let x = MUZZLE_X; x <= 0; x += 1) {
        const hit = circleVsMirror(x, MUZZLE_Y, BULLET_RADIUS, shape);
        if (hit.hit) {
            result = {
                x,
                y: MUZZLE_Y,
                nx: hit.normalX,
                ny: hit.normalY,
                distance: Math.hypot(x - MUZZLE_X, MUZZLE_Y - MUZZLE_Y),
            };
            break;
        }
    }
    contactCache.set(key, result);
    return result;
}

interface MirrorRayContact {
    x: number;
    y: number;
    nx: number;
    ny: number;
    travelSec: number;
}

/** 射线与镜面中心线的解析交点；用于已在飞行中的子弹。 */
function getRayMirrorContact(
    x: number,
    y: number,
    vx: number,
    vy: number,
    angleDeg: number,
    speed: number,
): MirrorRayContact | null {
    if (speed <= 1e-9) {
        return null;
    }

    const angleRad = angleDeg * Math.PI / 180;
    const tangentX = Math.cos(angleRad);
    const tangentY = Math.sin(angleRad);
    const normalX = -tangentY;
    const normalY = tangentX;
    const velocityNormal = vx * normalX + vy * normalY;
    if (velocityNormal >= -1e-9) {
        return null;
    }

    const timeToLine = -(x * normalX + y * normalY) / velocityNormal;
    if (timeToLine < -1e-9) {
        return null;
    }

    const contactX = x + vx * timeToLine;
    const contactY = y + vy * timeToLine;
    const alongMirror = contactX * tangentX + contactY * tangentY;
    const effectiveHalfLength = MIRROR_HALF_LENGTH + MIRROR_HALF_THICKNESS + BULLET_RADIUS;
    if (Math.abs(alongMirror) > effectiveHalfLength) {
        return null;
    }

    return {
        x: contactX,
        y: contactY,
        nx: normalX,
        ny: normalY,
        travelSec: Math.max(0, timeToLine),
    };
}

function mergeEstimate(
    current: AngleInterceptEstimate,
    candidate: AngleInterceptEstimate,
): AngleInterceptEstimate {
    if (candidate.interceptEtaSec !== null && current.interceptEtaSec !== null) {
        return candidate.interceptEtaSec < current.interceptEtaSec - 1e-9
            ? candidate
            : current;
    }
    if (candidate.interceptEtaSec !== null) {
        return candidate;
    }
    if (current.interceptEtaSec !== null) {
        return current;
    }
    return candidate.closestDistance < current.closestDistance
        ? candidate
        : current;
}

function estimateAfterReflection(
    enemy: AliveEnemySnapshot,
    angleDeg: number,
    source: AngleInterceptEstimate['source'],
    contact: { x: number; y: number; nx: number; ny: number },
    arrivalSec: number,
    bulletX: number,
    bulletY: number,
    bulletVx: number,
    bulletVy: number,
    bulletAgeSec: number,
    path: readonly { x: number; y: number }[],
): AngleInterceptEstimate {
    const enemyAtReflection = advanceAlongPath(
        path,
        enemy.x,
        enemy.y,
        enemy.pathIndex,
        enemy.speed * arrivalSec,
    );
    const hitRadius = enemy.radius + BULLET_RADIUS;
    const postReflectionLife = Math.max(
        0,
        BULLET_LIFE_SEC - bulletAgeSec - arrivalSec,
    );

    // 敌人在每个折线段上匀速运动，子弹反射后也匀速运动；对每段直接解二次距离方程。
    // 这是决策用近似，真实命中仍由 BattleSimulation 的 0.05s 子步和碰撞系统结算。
    let earliestTau: number | null = null;
    let closestDistance = Infinity;
    let closestTau: number | null = null;
    let ex = enemyAtReflection.x;
    let ey = enemyAtReflection.y;
    let segmentIndex = enemyAtReflection.pathIndex;
    let elapsedBeforeSegment = 0;

    while (segmentIndex < path.length &&
        elapsedBeforeSegment < postReflectionLife - 1e-9) {
        const target = path[segmentIndex];
        const dx = target.x - ex;
        const dy = target.y - ey;
        const segmentLength = Math.hypot(dx, dy);
        if (segmentLength <= 1e-9) {
            segmentIndex++;
            continue;
        }

        const segmentDuration = segmentLength / enemy.speed;
        const availableSec = Math.min(
            segmentDuration,
            postReflectionLife - elapsedBeforeSegment,
        );
        if (availableSec <= 1e-9) {
            break;
        }

        const enemyVx = dx / segmentLength * enemy.speed;
        const enemyVy = dy / segmentLength * enemy.speed;
        const relX = ex - bulletX;
        const relY = ey - bulletY;
        const relativeVx = enemyVx - bulletVx;
        const relativeVy = enemyVy - bulletVy;
        const a = relativeVx * relativeVx + relativeVy * relativeVy;
        const b = 2 * (relX * relativeVx + relY * relativeVy);
        const c = relX * relX + relY * relY - hitRadius * hitRadius;

        if (a > 1e-12) {
            const discriminant = b * b - 4 * a * c;
            if (discriminant >= 0) {
                const sqrtD = Math.sqrt(discriminant);
                const roots = [(-b - sqrtD) / (2 * a), (-b + sqrtD) / (2 * a)];
                for (const tau of roots) {
                    if (tau >= -1e-7 && tau <= availableSec + 1e-7) {
                        const clampedTau = Math.max(0, tau);
                        if (earliestTau === null || clampedTau < earliestTau) {
                            earliestTau = clampedTau;
                        }
                    }
                }
            }

            const localClosestTau = Math.max(
                0,
                Math.min(availableSec, -b / (2 * a)),
            );
            const enemyClosestX = ex + enemyVx * localClosestTau;
            const enemyClosestY = ey + enemyVy * localClosestTau;
            const bulletClosestX = bulletX + bulletVx * localClosestTau;
            const bulletClosestY = bulletY + bulletVy * localClosestTau;
            const distance = Math.hypot(
                enemyClosestX - bulletClosestX,
                enemyClosestY - bulletClosestY,
            );
            if (distance < closestDistance) {
                closestDistance = distance;
                closestTau = elapsedBeforeSegment + localClosestTau;
            }
        } else {
            const distance = Math.hypot(relX, relY);
            if (distance < closestDistance) {
                closestDistance = distance;
                closestTau = elapsedBeforeSegment;
            }
        }

        if (earliestTau !== null) {
            break;
        }
        if (availableSec < segmentDuration - 1e-9) {
            break;
        }

        ex = target.x;
        ey = target.y;
        bulletX += bulletVx * segmentDuration;
        bulletY += bulletVy * segmentDuration;
        segmentIndex++;
        elapsedBeforeSegment += segmentDuration;
    }

    const interceptEtaSec = earliestTau === null
        ? null
        : arrivalSec + earliestTau;

    return {
        angleDeg,
        source,
        hit: interceptEtaSec !== null,
        interceptEtaSec,
        closestDistance,
        closestEtaSec: closestTau === null ? null : arrivalSec + closestTau,
        mirrorTravelSec: arrivalSec,
        reflectedX: contact.x,
        reflectedY: contact.y,
        reflectedVx: bulletVx,
        reflectedVy: bulletVy,
    };
}

function estimateMuzzleShot(
    enemy: AliveEnemySnapshot,
    angleDeg: number,
    nextShotWaitSec: number,
    path: readonly { x: number; y: number }[],
): AngleInterceptEstimate {
    const contact = getHorizontalMirrorContact(angleDeg);
    const empty: AngleInterceptEstimate = {
        angleDeg,
        source: 'next-shot',
        hit: false,
        interceptEtaSec: null,
        closestDistance: Infinity,
        closestEtaSec: null,
        mirrorTravelSec: 0,
        reflectedX: 0,
        reflectedY: 0,
        reflectedVx: 0,
        reflectedVy: 0,
    };
    if (!contact || path.length < 2) {
        return empty;
    }

    const arrivalSec = nextShotWaitSec + contact.distance / BULLET_SPEED;
    const reflected = reflectVelocity(1, 0, contact.nx, contact.ny);
    return estimateAfterReflection(
        enemy,
        angleDeg,
        'next-shot',
        contact,
        arrivalSec,
        contact.x,
        contact.y,
        reflected.x * BULLET_SPEED,
        reflected.y * BULLET_SPEED,
        0,
        path,
    );
}

function estimateActiveProjectile(
    enemy: AliveEnemySnapshot,
    angleDeg: number,
    projectile: ActiveProjectileEstimate,
    path: readonly { x: number; y: number }[],
): AngleInterceptEstimate | null {
    const speed = Math.hypot(projectile.vx, projectile.vy);
    const contact = getRayMirrorContact(
        projectile.x,
        projectile.y,
        projectile.vx,
        projectile.vy,
        angleDeg,
        speed,
    );
    if (!contact || path.length < 2) {
        return null;
    }

    const reflected = reflectVelocity(
        projectile.vx,
        projectile.vy,
        contact.nx,
        contact.ny,
    );
    return estimateAfterReflection(
        enemy,
        angleDeg,
        'active-bullet',
        contact,
        contact.travelSec,
        contact.x,
        contact.y,
        reflected.x,
        reflected.y,
        projectile.age,
        path,
    );
}

/**
 * 估算指定角度下最早命中该敌人的时间。
 * 来源包括当前已在飞行且可反射的子弹，以及下一发水平主弹。
 * 这是纯几何预测：不代表实际子弹一定不被其他敌人/镜子/技能阻挡。
 */
export function estimateIntercept(
    enemy: AliveEnemySnapshot,
    angleDeg: number,
    now: number,
    nextShotWaitSec: number,
    path: readonly { x: number; y: number }[],
    activeProjectiles: ActiveProjectileEstimate[] = [],
): AngleInterceptEstimate {
    void now;
    let best = estimateMuzzleShot(enemy, angleDeg, nextShotWaitSec, path);
    for (const projectile of activeProjectiles) {
        const candidate = estimateActiveProjectile(
            enemy,
            angleDeg,
            projectile,
            path,
        );
        if (candidate) {
            best = mergeEstimate(best, candidate);
        }
    }
    return best;
}

export interface ThreatControllerOptions {
    strategy: ThreatStrategyId;
    path: readonly { x: number; y: number }[];
    initialAngleDeg?: number;
    decisionIntervalSec?: number;
    minAngleIntervalSec?: number;
    angleStepDeg?: number;
    /** 仅实验归因使用；记录每个目标的全部候选角度 ETA，不改变评分或选择。 */
    decisionTrace?: ThreatDecisionTraceSink;
}

/**
 * 单局中央镜面决策控制器。
 * 仅在 sim.update() 前调用；技能选择暂停时不推进计时。
 */
export class ThreatController {
    private currentAngleDeg = 135;
    private lastDecisionTime = -Infinity;
    private lastAngleAppliedTime = -Infinity;
    private readonly angleCandidates: number[];
    private experimentalOverride: {
        angleDeg: number;
        untilSec: number | null;
        targetEnemyId: number | null;
    } | null = null;

    constructor(
        private readonly sim: BattleSimulation,
        private readonly collector: BattleStatsCollector,
        private readonly options: ThreatControllerOptions,
    ) {
        this.currentAngleDeg = options.initialAngleDeg ?? 135;
        if (options.strategy === 'oracle') {
            const step = options.angleStepDeg ?? ORACLE_ANGLE_STEP_DEG;
            this.angleCandidates = Array.from(
                { length: Math.round(180 / step) + 1 },
                (_, i) => i * step,
            );
        } else {
            this.angleCandidates = [...ANGLE_SCAN_DEGREES];
        }
    }

    get angleDeg(): number {
        return this.currentAngleDeg;
    }

    /**
     * 固定种子反事实回放专用：在指定时刻强制候选角度。
     * 不参与正常评分、候选遍历或动作门控；仅用于实验分支，正式游戏不调用。
     */
    experimentalForceAngle(
        angleDeg: number,
        options: { holdSec?: number; targetEnemyId?: number | null } = {},
    ): void {
        const now = this.sim.getBattleTime();
        this.currentAngleDeg = angleDeg;
        this.lastAngleAppliedTime = now;
        this.sim.setMirrorAngle(angleDeg);
        this.experimentalOverride = {
            angleDeg,
            untilSec: options.holdSec === undefined ? null : now + options.holdSec,
            targetEnemyId: options.targetEnemyId ?? null,
        };
    }

    experimentalClearOverride(): void {
        this.experimentalOverride = null;
    }

    experimentalOverrideActive(now = this.sim.getBattleTime()): boolean {
        if (!this.experimentalOverride) {
            return false;
        }
        if (this.experimentalOverride.untilSec !== null && now >= this.experimentalOverride.untilSec) {
            this.experimentalOverride = null;
            return false;
        }
        if (this.experimentalOverride.targetEnemyId !== null) {
            const targetAlive = this.sim.getRenderState().enemies.some(
                (enemy) => enemy.id === this.experimentalOverride?.targetEnemyId && enemy.alive,
            );
            if (!targetAlive) {
                this.experimentalOverride = null;
                return false;
            }
        }
        return true;
    }

    tick(): boolean {
        const phase = this.sim.getRenderState().phase;
        if (phase === 'skill_select' || phase === 'won' || phase === 'lost') {
            return false;
        }

        const now = this.sim.getBattleTime();
        if (this.experimentalOverrideActive(now)) {
            return false;
        }

        const interval = this.options.decisionIntervalSec ??
            (this.options.strategy === 'oracle' ? ORACLE_DECISION_INTERVAL_SEC : THREAT_DECISION_INTERVAL_SEC);
        if (now - this.lastDecisionTime < interval - 1e-9) {
            return false;
        }
        this.lastDecisionTime = now;

        const enemies = this.sim.getRenderState().enemies
            .filter((enemy) => enemy.alive)
            .map<AliveEnemySnapshot>((enemy) => ({
                id: enemy.id,
                type: enemy.type,
                x: enemy.x,
                y: enemy.y,
                hp: enemy.hp,
                maxHp: enemy.maxHp,
                speed: enemy.speed,
                radius: enemy.radius,
                pathIndex: enemy.pathIndex,
                leakDamage: enemy.damage,
            }));

        if (enemies.length === 0) {
            this.recordNoTargetDecision(now);
            return false;
        }

        const nextShotWaitSec = this.sim.getNextShotInSec();
        const activeProjectiles = this.sim.getActiveProjectilesForEstimation();
        const evaluations = enemies.map((enemy) => this.evaluateOne(
            enemy,
            now,
            nextShotWaitSec,
            activeProjectiles,
        ));
        for (const evaluation of evaluations) {
            this.collector.recordEnemyEvaluation(evaluation.enemy.id, {
                time: now,
                etaEndSec: evaluation.etaEndSec,
                currentInterceptEtaSec: evaluation.current.interceptEtaSec,
                bestInterceptEtaSec: evaluation.best.interceptEtaSec,
                bestAngleDeg: evaluation.best.angleDeg,
                feasible: evaluation.best.interceptEtaSec !== null &&
                    evaluation.etaEndSec !== null &&
                    evaluation.best.interceptEtaSec <= evaluation.etaEndSec,
                threatScore: evaluation.score,
            });
        }

        let target: EnemyEvaluation;
        let desiredAngle: number;
        let reason: string;

        if (this.options.strategy === 'fixed135') {
            target = [...evaluations].sort((a, b) => {
                if (b.score !== a.score) return b.score - a.score;
                const etaA = a.etaEndSec ?? Infinity;
                const etaB = b.etaEndSec ?? Infinity;
                if (etaA !== etaB) return etaA - etaB;
                if (a.enemy.leakDamage !== b.enemy.leakDamage) {
                    return b.enemy.leakDamage - a.enemy.leakDamage;
                }
                return a.enemy.id - b.enemy.id;
            })[0];
            desiredAngle = 135;
            reason = 'fixed135';
        } else if (this.options.strategy === 'segment') {
            const counts: Record<PathSegmentId, number> = { S1: 0, S2: 0, S3: 0, S4: 0 };
            for (const evaluation of evaluations) {
                counts[evaluation.segment]++;
            }
            const segment = dominantSegment(counts) ?? 'S3';
            desiredAngle = SEGMENT_TARGETS[segment].angleDeg;
            const segmentEnemies = evaluations
                .filter((evaluation) => evaluation.segment === segment)
                .sort((a, b) => (a.etaEndSec ?? Infinity) - (b.etaEndSec ?? Infinity));
            target = segmentEnemies[0] ?? evaluations[0];
            reason = `segment-count:${segment}`;
        } else {
            target = [...evaluations].sort((a, b) => {
                if (b.score !== a.score) return b.score - a.score;
                const etaA = a.etaEndSec ?? Infinity;
                const etaB = b.etaEndSec ?? Infinity;
                if (etaA !== etaB) return etaA - etaB;
                if (a.enemy.leakDamage !== b.enemy.leakDamage) return b.enemy.leakDamage - a.enemy.leakDamage;
                return a.enemy.id - b.enemy.id;
            })[0];
            desiredAngle = target.best.angleDeg;
            reason = this.options.strategy === 'oracle'
                ? 'oracle-already-spawned-trajectory'
                : 'threat-score';
        }

        const minInterval = this.options.minAngleIntervalSec ??
            (this.options.strategy === 'oracle' ? ORACLE_MIN_ANGLE_INTERVAL_SEC : THREAT_MIN_ANGLE_INTERVAL_SEC);
        const rotationWaitSec = this.lastAngleAppliedTime < 0
            ? 0
            : Math.max(0, minInterval - (now - this.lastAngleAppliedTime));

        const shouldChange = this.shouldApplyAngle(target, desiredAngle, reason);
        if (desiredAngle === this.currentAngleDeg) {
            this.recordDecision(target, now, nextShotWaitSec, rotationWaitSec, 'hold', false,
                `${reason}:same-angle`);
            return false;
        }
        if (rotationWaitSec > 1e-9) {
            this.recordDecision(target, now, nextShotWaitSec, rotationWaitSec, 'cooldown', false,
                `${reason}:cooldown`);
            return false;
        }
        if (!shouldChange) {
            const noFeasibleAngle = target.current.interceptEtaSec === null &&
                target.best.interceptEtaSec === null;
            this.recordDecision(
                target,
                now,
                nextShotWaitSec,
                rotationWaitSec,
                noFeasibleAngle ? 'no-feasible-angle' : 'no-improvement',
                false,
                noFeasibleAngle
                    ? `${reason}:no-feasible-angle;closest-distance-not-improved`
                    : `${reason}:no-estimated-improvement`,
            );
            return false;
        }

        const fromAngle = this.currentAngleDeg;
        this.currentAngleDeg = desiredAngle;
        this.lastAngleAppliedTime = now;
        this.sim.setMirrorAngle(desiredAngle);
        this.collector.recordControlEvent({
            time: now,
            type: 'angle',
            fromAngleDeg: fromAngle,
            toAngleDeg: desiredAngle,
            reason,
            targetEnemyId: target.enemy.id,
            targetEnemyType: target.enemy.type as AngleDecisionRecord['targetEnemyType'],
            targetPathSegment: target.segment,
            threatScore: target.score,
        });
        this.recordDecision(
            target,
            now,
            nextShotWaitSec,
            rotationWaitSec,
            'applied',
            true,
            reason,
            fromAngle,
        );
        return true;
    }

    private evaluateOne(
        enemy: AliveEnemySnapshot,
        now: number,
        nextShotWaitSec: number,
        activeProjectiles: ActiveProjectileEstimate[],
    ): EnemyEvaluation {
        const remainingPath = getRemainingPathLength(
            this.options.path,
            enemy.x,
            enemy.y,
            enemy.pathIndex,
        );
        const etaEndSec = enemy.speed > 1e-6 ? remainingPath / enemy.speed : null;

        const current = estimateIntercept(
            enemy,
            this.currentAngleDeg,
            now,
            nextShotWaitSec,
            this.options.path,
            activeProjectiles,
        );

        let best = current;
        const candidates: AngleInterceptEstimate[] = [current];
        for (const angle of this.angleCandidates) {
            if (angle === this.currentAngleDeg) continue;
            const estimate = estimateIntercept(
                enemy,
                angle,
                now,
                nextShotWaitSec,
                this.options.path,
                activeProjectiles,
            );
            candidates.push(estimate);
            if (isBetterEstimate(estimate, best)) {
                best = estimate;
            }
        }

        const urgency = etaEndSec === null
            ? 0
            : clamp01(1 - etaEndSec / THREAT_URGENCY_HORIZON_SEC);
        const leakLoss = clamp01(enemy.leakDamage / GameConfig.enemies.boss.damage);
        const interceptOpportunity = best.interceptEtaSec !== null &&
            etaEndSec !== null &&
            best.interceptEtaSec <= etaEndSec
            ? clamp01((etaEndSec - best.interceptEtaSec) / Math.max(0.5, etaEndSec))
            : 0;
        const currentFailure = current.interceptEtaSec === null ||
            etaEndSec === null ||
            current.interceptEtaSec > etaEndSec
            ? 1
            : 0;

        const parts: AngleDecisionScoreParts = {
            urgency,
            leakLoss,
            interceptOpportunity,
            currentFailure,
        };
        const score = 40 * urgency + 20 * leakLoss + 20 * interceptOpportunity + 20 * currentFailure;

        return {
            enemy,
            segment: pathSegmentFromPathIndex(enemy.pathIndex),
            remainingPath,
            etaEndSec,
            current,
            best,
            candidates,
            score,
            parts,
        };
    }

    private shouldApplyAngle(evaluation: EnemyEvaluation, desiredAngle: number, reason: string): boolean {
        if (this.options.strategy === 'fixed135') {
            return false;
        }
        if (this.options.strategy === 'segment') {
            return desiredAngle !== this.currentAngleDeg;
        }
        if (this.options.strategy === 'oracle') {
            return desiredAngle !== this.currentAngleDeg;
        }

        const currentEta = evaluation.current.interceptEtaSec;
        const bestEta = evaluation.best.interceptEtaSec;
        const etaEnd = evaluation.etaEndSec;

        if (bestEta === null) {
            return false;
        }
        if (etaEnd !== null && bestEta <= etaEnd && (currentEta === null || currentEta > etaEnd)) {
            return true;
        }
        if (currentEta !== null && bestEta < currentEta - THREAT_INTERCEPT_IMPROVEMENT_SEC) {
            return true;
        }
        if (currentEta === null && bestEta === null) {
            return evaluation.best.closestDistance <
                evaluation.current.closestDistance - THREAT_CLOSEST_IMPROVEMENT_PX;
        }
        void reason;
        return false;
    }

    private recordNoTargetDecision(now: number): void {
        const nextShotWaitSec = this.sim.getNextShotInSec();
        this.collector.recordDecision({
            time: now,
            wave: this.sim.waveIndex,
            strategy: this.options.strategy,
            targetEnemyId: null,
            targetEnemyType: null,
            targetPathSegment: null,
            remainingPathLength: null,
            speed: null,
            hp: null,
            maxHp: null,
            etaEndSec: null,
            currentAngleDeg: this.currentAngleDeg,
            currentInterceptEtaSec: null,
            nextShotWaitSec,
            rotationWaitSec: null,
            bestAngleDeg: null,
            bestInterceptEtaSec: null,
            threatScore: null,
            scoreParts: null,
            action: 'no-target',
            angleChanged: false,
            reason: 'no-alive-enemy',
        });
        this.options.decisionTrace?.onThreatDecision({
            timeSec: now,
            wave: this.sim.waveIndex,
            strategy: this.options.strategy,
            targetEnemyId: null,
            targetEnemyType: null,
            targetPathSegment: null,
            targetHp: null,
            targetMaxHp: null,
            targetSpeed: null,
            targetRemainingPathLength: null,
            etaEndSec: null,
            nextShotWaitSec,
            rotationWaitSec: null,
            currentAngleDeg: this.currentAngleDeg,
            currentInterceptEtaSec: null,
            bestAngleDeg: null,
            bestInterceptEtaSec: null,
            threatScore: null,
            scoreParts: null,
            action: 'no-target',
            angleChanged: false,
            angleEffectiveTimeSec: null,
            reason: 'no-alive-enemy',
            candidates: [],
        });
    }

    private recordDecision(
        evaluation: EnemyEvaluation,
        now: number,
        nextShotWaitSec: number,
        rotationWaitSec: number,
        action: AngleDecisionRecord['action'],
        angleChanged: boolean,
        reason: string,
        angleBeforeDeg?: number,
    ): void {
        const currentAngleDeg = angleBeforeDeg ?? this.currentAngleDeg;
        this.collector.recordDecision({
            time: now,
            wave: this.sim.waveIndex,
            strategy: this.options.strategy,
            targetEnemyId: evaluation.enemy.id,
            targetEnemyType: evaluation.enemy.type as AngleDecisionRecord['targetEnemyType'],
            targetPathSegment: evaluation.segment,
            remainingPathLength: evaluation.remainingPath,
            speed: evaluation.enemy.speed,
            hp: evaluation.enemy.hp,
            maxHp: evaluation.enemy.maxHp,
            etaEndSec: evaluation.etaEndSec,
            currentAngleDeg,
            currentInterceptEtaSec: evaluation.current.interceptEtaSec,
            nextShotWaitSec,
            rotationWaitSec,
            bestAngleDeg: evaluation.best.angleDeg,
            bestInterceptEtaSec: evaluation.best.interceptEtaSec,
            threatScore: evaluation.score,
            scoreParts: evaluation.parts,
            action,
            angleChanged,
            reason,
        });
        this.options.decisionTrace?.onThreatDecision({
            timeSec: now,
            wave: this.sim.waveIndex,
            strategy: this.options.strategy,
            targetEnemyId: evaluation.enemy.id,
            targetEnemyType: evaluation.enemy.type,
            targetPathSegment: evaluation.segment,
            targetHp: evaluation.enemy.hp,
            targetMaxHp: evaluation.enemy.maxHp,
            targetSpeed: evaluation.enemy.speed,
            targetRemainingPathLength: evaluation.remainingPath,
            etaEndSec: evaluation.etaEndSec,
            nextShotWaitSec,
            rotationWaitSec,
            currentAngleDeg,
            currentInterceptEtaSec: evaluation.current.interceptEtaSec,
            bestAngleDeg: evaluation.best.angleDeg,
            bestInterceptEtaSec: evaluation.best.interceptEtaSec,
            threatScore: evaluation.score,
            scoreParts: evaluation.parts,
            action,
            angleChanged,
            angleEffectiveTimeSec: angleChanged ? now : null,
            reason,
            candidates: evaluation.candidates.map((candidate) => ({
                angleDeg: candidate.angleDeg,
                source: candidate.source,
                hit: candidate.hit,
                interceptEtaSec: candidate.interceptEtaSec,
                closestDistance: candidate.closestDistance,
                closestEtaSec: candidate.closestEtaSec,
                mirrorTravelSec: candidate.mirrorTravelSec,
                reflectedX: candidate.reflectedX,
                reflectedY: candidate.reflectedY,
                reflectedVx: candidate.reflectedVx,
                reflectedVy: candidate.reflectedVy,
            })),
        });
    }
}

function isBetterEstimate(candidate: AngleInterceptEstimate, current: AngleInterceptEstimate): boolean {
    if (candidate.interceptEtaSec !== null && current.interceptEtaSec !== null) {
        return candidate.interceptEtaSec < current.interceptEtaSec - 1e-9;
    }
    if (candidate.interceptEtaSec !== null) {
        return true;
    }
    if (current.interceptEtaSec !== null) {
        return false;
    }
    return candidate.closestDistance < current.closestDistance - 1e-9;
}
