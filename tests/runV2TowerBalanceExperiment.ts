/**
 * v2 第二阶段 C：多种子、多关卡、多布局与等级平衡验证。
 *
 * 运行：
 *   npm run build:test
 *   node .test-build/tests/runV2TowerBalanceExperiment.js
 *
 * 实验边界：
 *  - 不修改敌人属性、路径、波次、正式炮塔数值、GameManager、存档或 UI。
 *  - 每一组 seed/level/layout 都使用独立 RNG 和独立 BattleSimulation。
 *  - v2 炮塔索敌、冷却和命中本身无随机；seed 仅用于既有技能/暴击随机流。
 *  - 炮塔工作时间按 0.05s 固定步长在实验侧采样；非战斗波次间隔不计入。
 *  - 飞行中目标死亡由发射时目标 ID、碰撞事件、击杀事件和销毁事件关联推断；
 *    当前 trace 没有直接的“目标死亡导致子弹失效”字段，因此该指标是实验推断值。
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { BattleSimulation } from '../assets/scripts/battle/BattleSimulation';
import { DEFAULT_BATTLEFIELD } from '../assets/scripts/battle/BattlefieldConfig';
import { applyUpgradesToConfig } from '../assets/scripts/progression/UpgradeManager';
import {
    TowerCombatStatsCollector,
    type TowerCombatSnapshot,
} from '../assets/scripts/battle/TowerCombatStats';
import {
    createFireProfile,
    type TowerFireProfile,
} from '../assets/scripts/battle/TowerFireProfile';
import {
    selectTowerTarget,
    type TowerCombatEnemy,
    type V2TowerDeployment,
} from '../assets/scripts/battle/TowerCombatSystem';
import type { ProjectileTraceEvent, ProjectileTraceSink } from '../assets/scripts/battle/ProjectileAttribution';
import type {
    BattleCombatStatsSink,
    BulletSpawnedStatsEvent,
    DamageDealtStatsEvent,
    EnemyKilledStatsEvent,
    EnemyLeakedStatsEvent,
    EnemySpawnStatsEvent,
} from '../assets/scripts/battle/BattleStats';
import type { TowerLevel, TowerTypeId } from '../assets/scripts/battle/TowerConfig';

const OUTPUT_DIR = 'docs/gameplay/simulation-results/20261229-v2-tower-balance';
const SEED_BASE = 20261229;
const SEED_COUNT = 30;
const LEVELS = [1, 2, 3] as const;
const DT = 0.05;
const MAX_SIM_SEC = 900;
const TIME_EPS = 1e-6;
const PATH = DEFAULT_BATTLEFIELD.enemyPath;

type LevelId = (typeof LEVELS)[number];
type ExperimentGroup = 'main-layout' | 'level-solo' | 'level-combo';
type LayoutId =
    | 'A' | 'B' | 'C' | 'D'
    | 'E1' | 'C1' | 'E2'
    | 'rapid-lv1-solo' | 'rapid-lv2-solo' | 'rapid-lv3-solo'
    | 'heavy-lv1-solo' | 'heavy-lv2-solo' | 'heavy-lv3-solo'
    | 'rapid-lv1-combo' | 'rapid-lv2-combo' | 'rapid-lv3-combo'
    | 'heavy-lv1-combo' | 'heavy-lv2-combo' | 'heavy-lv3-combo';

interface Position { x: number; y: number }
const POSITIONS: Record<'E1' | 'M1' | 'C1' | 'E2', Position> = {
    E1: { x: 330, y: 72 },
    M1: { x: 215, y: 10 },
    C1: { x: -100, y: -190 },
    E2: { x: -332, y: -190 },
};

function createSeededRng(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
        state += 0x6D2B79F5;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function rate(numerator: number, denominator: number): number | null {
    if (denominator <= 0) return null;
    return numerator / denominator;
}

function round3(value: number | null | undefined): number | null {
    if (value === null || value === undefined || !Number.isFinite(value)) return null;
    return Math.round(value * 1000) / 1000;
}

function towerDeployment(
    layoutId: string,
    slotId: string,
    typeId: TowerTypeId,
    level: TowerLevel,
    position: Position,
): V2TowerDeployment {
    const profile = createFireProfile(typeId, level);
    return {
        towerId: `${layoutId}-${slotId}`,
        typeId,
        level,
        slotId,
        x: position.x,
        y: position.y,
        range: profile.range,
    };
}

function mainLayoutDeployments(layoutId: 'A' | 'B' | 'C' | 'D'): V2TowerDeployment[] {
    const rapid = (slot: 'slot-1' | 'slot-3', position: Position) =>
        towerDeployment(layoutId, slot, 'rapid', 1, position);
    const heavy = () => towerDeployment(layoutId, 'slot-2', 'heavy', 1, POSITIONS.C1);

    switch (layoutId) {
        case 'A':
            return [rapid('slot-1', POSITIONS.E1), heavy(), rapid('slot-3', POSITIONS.E2)];
        case 'B':
            return [rapid('slot-1', POSITIONS.M1), heavy(), rapid('slot-3', POSITIONS.E2)];
        case 'C':
            return [rapid('slot-1', POSITIONS.E1), heavy()];
        case 'D':
            return [heavy(), rapid('slot-3', POSITIONS.E2)];
    }
}

function singleDeployment(layoutId: 'E1' | 'C1' | 'E2'): V2TowerDeployment[] {
    if (layoutId === 'C1') {
        return [towerDeployment(layoutId, 'slot-2', 'heavy', 1, POSITIONS.C1)];
    }
    if (layoutId === 'E1') {
        return [towerDeployment(layoutId, 'slot-1', 'rapid', 1, POSITIONS.E1)];
    }
    return [towerDeployment(layoutId, 'slot-3', 'rapid', 1, POSITIONS.E2)];
}

function levelDeployments(
    group: 'solo' | 'combo',
    typeId: TowerTypeId,
    level: TowerLevel,
): V2TowerDeployment[] {
    if (group === 'solo') {
        const position = typeId === 'rapid' ? POSITIONS.E1 : POSITIONS.C1;
        const slotId = typeId === 'rapid' ? 'slot-1' : 'slot-2';
        return [towerDeployment(`${typeId}-lv${level}-solo`, slotId, typeId, level, position)];
    }

    const deployments: V2TowerDeployment[] = [
        towerDeployment('level-combo-slot-1', 'slot-1', 'rapid', 1, POSITIONS.E1),
        towerDeployment('level-combo-slot-2', 'slot-2', 'heavy', 1, POSITIONS.C1),
        towerDeployment('level-combo-slot-3', 'slot-3', 'rapid', 1, POSITIONS.E2),
    ];
    const targetSlot = typeId === 'rapid' ? 'slot-1' : 'slot-2';
    const targetPosition = typeId === 'rapid' ? POSITIONS.E1 : POSITIONS.C1;
    const index = deployments.findIndex((tower) => tower.slotId === targetSlot);
    deployments[index] = towerDeployment(
        `level-combo-${typeId}-lv${level}`,
        targetSlot,
        typeId,
        level,
        targetPosition,
    );
    return deployments;
}

interface EnemyTypeCounts {
    spawned: number;
    killed: number;
    leaked: number;
}

class BalanceStatsCollector implements BattleCombatStatsSink {
    readonly towers = new TowerCombatStatsCollector();
    readonly byType: Record<string, EnemyTypeCounts> = {};
    readonly leaksByWave = new Map<number, number>();

    private ensure(type: string): EnemyTypeCounts {
        if (!this.byType[type]) {
            this.byType[type] = { spawned: 0, killed: 0, leaked: 0 };
        }
        return this.byType[type];
    }

    onEnemySpawned(event: EnemySpawnStatsEvent): void {
        this.ensure(event.type).spawned += 1;
    }

    onEnemyKilled(event: EnemyKilledStatsEvent): void {
        this.ensure(event.type).killed += 1;
        this.towers.onEnemyKilled?.(event);
    }

    onEnemyLeaked(event: EnemyLeakedStatsEvent): void {
        this.ensure(event.type).leaked += 1;
        this.leaksByWave.set(event.wave, (this.leaksByWave.get(event.wave) ?? 0) + 1);
        this.towers.onEnemyLeaked?.(event);
    }

    onDamageDealt(event: DamageDealtStatsEvent): void {
        this.towers.onDamageDealt?.(event);
    }

    onBulletSpawned(event: BulletSpawnedStatsEvent): void {
        this.towers.onBulletSpawned?.(event);
    }
}

interface BulletRecord {
    id: number;
    towerId: string;
    targetId: number | null;
    speed: number | null;
    enemyType: string | null;
    hit: boolean;
    destroyed: boolean;
    flightSec: number | null;
    destroyReason: string | null;
    targetKilledBeforeHit: boolean;
}

interface QualityAccumulator {
    fired: number;
    directHits: number;
    flightSum: number;
    flightCount: number;
    hitFlightSum: number;
    hitFlightCount: number;
    timeout: number;
    outOfBounds: number;
    otherDestroy: number;
    targetDiedInFlight: number;
}

function speedBin(speed: number | null): string {
    if (speed === null) return 'unknown';
    if (speed < 40) return '<40';
    if (speed < 70) return '40-69';
    if (speed < 100) return '70-99';
    return '>=100';
}

class ProjectileQualityTracker implements ProjectileTraceSink {
    private readonly bullets = new Map<number, BulletRecord>();
    private readonly enemySpeed = new Map<number, number>();
    private readonly enemyType = new Map<number, string>();
    private readonly targetBullets = new Map<number, Set<number>>();
    private readonly accumulators = new Map<string, QualityAccumulator>();

    onProjectileEvent(event: ProjectileTraceEvent): void {
        if (event.eventType === 'enemy_spawn') {
            this.enemySpeed.set(event.enemyId, event.speed);
            this.enemyType.set(event.enemyId, event.enemyType);
            return;
        }

        if (event.eventType === 'projectile_spawn') {
            if (!event.sourceTowerId) return;
            this.bullets.set(event.projectileId, {
                id: event.projectileId,
                towerId: event.sourceTowerId,
                targetId: null,
                speed: null,
                enemyType: null,
                hit: false,
                destroyed: false,
                flightSec: null,
                destroyReason: null,
                targetKilledBeforeHit: false,
            });
            return;
        }

        if (event.eventType === 'projectile_collision') {
            if (event.collisionType !== 'direct') return;
            const bullet = this.bullets.get(event.projectileId);
            if (bullet) bullet.hit = true;
            return;
        }

        if (event.eventType === 'enemy_kill') {
            const ids = this.targetBullets.get(event.enemyId);
            if (!ids) return;
            for (const bulletId of ids) {
                const bullet = this.bullets.get(bulletId);
                if (bullet && !bullet.hit) bullet.targetKilledBeforeHit = true;
            }
            return;
        }

        if (event.eventType === 'projectile_destroy') {
            const bullet = this.bullets.get(event.projectileId);
            if (!bullet || bullet.destroyed) return;
            bullet.destroyed = true;
            bullet.flightSec = event.ageSec;
            bullet.destroyReason = event.destroyReason;
        }
    }

    assignTarget(towerId: string, targetId: number | null): void {
        if (targetId === null) return;
        for (const bullet of this.bullets.values()) {
            if (bullet.towerId !== towerId || bullet.targetId !== null) continue;
            bullet.targetId = targetId;
            bullet.speed = this.enemySpeed.get(targetId) ?? null;
            bullet.enemyType = this.enemyType.get(targetId) ?? null;
            let set = this.targetBullets.get(targetId);
            if (!set) {
                set = new Set<number>();
                this.targetBullets.set(targetId, set);
            }
            set.add(bullet.id);
        }
    }

    private accumulator(key: string): QualityAccumulator {
        let acc = this.accumulators.get(key);
        if (!acc) {
            acc = {
                fired: 0,
                directHits: 0,
                flightSum: 0,
                flightCount: 0,
                hitFlightSum: 0,
                hitFlightCount: 0,
                timeout: 0,
                outOfBounds: 0,
                otherDestroy: 0,
                targetDiedInFlight: 0,
            };
            this.accumulators.set(key, acc);
        }
        return acc;
    }

    finalize(towerMeta: Map<string, { typeId: TowerTypeId; level: TowerLevel; slotId: string }>): Array<{
        towerId: string;
        towerType: string;
        towerLevel: number;
        slotId: string;
        groupKind: string;
        groupValue: string;
        fired: number;
        directHits: number;
        hitRate: number | null;
        avgFlightSec: number | null;
        avgHitFlightSec: number | null;
        timeoutCount: number;
        outOfBoundsCount: number;
        otherDestroyCount: number;
        targetDiedInFlightCount: number;
    }> {
        const rows: Array<{
            towerId: string;
            towerType: string;
            towerLevel: number;
            slotId: string;
            groupKind: string;
            groupValue: string;
            fired: number;
            directHits: number;
            hitRate: number | null;
            avgFlightSec: number | null;
            avgHitFlightSec: number | null;
            timeoutCount: number;
            outOfBoundsCount: number;
            otherDestroyCount: number;
            targetDiedInFlightCount: number;
        }> = [];

        const add = (bullet: BulletRecord, groupKind: string, groupValue: string) => {
            const meta = towerMeta.get(bullet.towerId);
            if (!meta) return;
            const key = `${bullet.towerId}|${groupKind}|${groupValue}`;
            const acc = this.accumulator(key);
            acc.fired += 1;
            if (bullet.hit) acc.directHits += 1;
            if (bullet.flightSec !== null) {
                acc.flightSum += bullet.flightSec;
                acc.flightCount += 1;
                if (bullet.hit) {
                    acc.hitFlightSum += bullet.flightSec;
                    acc.hitFlightCount += 1;
                }
            }
            if (bullet.destroyReason === 'lifetime-expired') acc.timeout += 1;
            else if (bullet.destroyReason === 'offscreen') acc.outOfBounds += 1;
            else if (bullet.destroyed) acc.otherDestroy += 1;
            if (bullet.targetKilledBeforeHit) acc.targetDiedInFlight += 1;
        };

        for (const bullet of this.bullets.values()) {
            add(bullet, 'all', 'all');
            add(bullet, 'speed_bin', speedBin(bullet.speed));
            add(bullet, 'speed_exact', bullet.speed === null ? 'unknown' : String(bullet.speed));
            if (bullet.enemyType) add(bullet, 'enemy_type', bullet.enemyType);
        }

        for (const [key, acc] of this.accumulators) {
            const [towerId, groupKind, groupValue] = key.split('|');
            const meta = towerMeta.get(towerId);
            if (!meta) continue;
            rows.push({
                towerId,
                towerType: meta.typeId,
                towerLevel: meta.level,
                slotId: meta.slotId,
                groupKind,
                groupValue,
                fired: acc.fired,
                directHits: acc.directHits,
                hitRate: rate(acc.directHits, acc.fired),
                avgFlightSec: acc.flightCount > 0 ? acc.flightSum / acc.flightCount : null,
                avgHitFlightSec: acc.hitFlightCount > 0 ? acc.hitFlightSum / acc.hitFlightCount : null,
                timeoutCount: acc.timeout,
                outOfBoundsCount: acc.outOfBounds,
                otherDestroyCount: acc.otherDestroy,
                targetDiedInFlightCount: acc.targetDiedInFlight,
            });
        }

        return rows.sort((a, b) =>
            `${a.towerId}|${a.groupKind}|${a.groupValue}`.localeCompare(
                `${b.towerId}|${b.groupKind}|${b.groupValue}`,
            ),
        );
    }
}

interface UptimeAccumulator {
    targetInRangeSec: number;
    coolingSec: number;
    readyFiredSec: number;
    readyNoFireSec: number;
    noTargetSec: number;
    activeSampleSec: number;
    volleys: number;
    projectiles: number;
}

interface RunScenarioInput {
    seed: number;
    level: LevelId;
    group: ExperimentGroup;
    layoutId: LayoutId;
    label: string;
    deployments: V2TowerDeployment[];
}

interface TowerRunResult {
    towerId: string;
    typeId: TowerTypeId;
    level: TowerLevel;
    slotId: string;
    damage: number;
    kills: number;
    projectiles: number;
    directHits: number;
    hitRate: number | null;
    damageByEnemyType: Record<string, number>;
    killsByEnemyType: Record<string, number>;
}

interface UptimeRow {
    seed: number;
    level: number;
    group: string;
    layoutId: string;
    towerId: string;
    towerType: string;
    towerLevel: number;
    slotId: string;
    wave: number;
    activeSampleSec: number;
    targetInRangeSec: number;
    coolingSec: number;
    readyFiredSec: number;
    readyNoFireSec: number;
    noTargetSec: number;
    volleys: number;
    projectiles: number;
    directHits: number;
}

interface QualityRow {
    seed: number;
    level: number;
    group: string;
    layoutId: string;
    towerId: string;
    towerType: string;
    towerLevel: number;
    slotId: string;
    groupKind: string;
    groupValue: string;
    fired: number;
    directHits: number;
    hitRate: number | null;
    avgFlightSec: number | null;
    avgHitFlightSec: number | null;
    timeoutCount: number;
    outOfBoundsCount: number;
    otherDestroyCount: number;
    targetDiedInFlightCount: number;
}

interface RunResult {
    seed: number;
    level: number;
    group: ExperimentGroup;
    layoutId: LayoutId;
    label: string;
    status: string;
    phase: string;
    durationSec: number;
    wave: number;
    livesRemaining: number;
    maxLives: number;
    kills: number;
    leaks: number;
    spawned: number;
    damage: number;
    projectiles: number;
    directHits: number;
    hitRate: number | null;
    win: boolean;
    timeout: boolean;
    enemyTypes: Record<string, EnemyTypeCounts>;
    towers: TowerRunResult[];
    uptime: UptimeRow[];
    quality: QualityRow[];
    leaksByWave: Array<{ wave: number; leaks: number }>;
}

function createUptimeMap(): Map<string, UptimeAccumulator> {
    return new Map();
}

function uptimeKey(towerId: string, wave: number): string {
    return `${towerId}|${wave}`;
}

function runScenario(input: RunScenarioInput): RunResult {
    const stats = new BalanceStatsCollector();
    const qualityTracker = new ProjectileQualityTracker();
    const rng = createSeededRng(input.seed);
    const sim = new BattleSimulation({
        level: input.level,
        derived: applyUpgradesToConfig({}),
        rng,
        critRng: rng,
        skillDrawRng: rng,
        stats,
        projectileTrace: qualityTracker,
        towerCombat: {
            enabled: true,
            deployments: input.deployments,
            mainCannonEnabled: false,
        },
    });

    const profileCache = new Map<string, TowerFireProfile>();
    const uptimeMap = createUptimeMap();
    const towerMeta = new Map<string, { typeId: TowerTypeId; level: TowerLevel; slotId: string }>();
    for (const tower of input.deployments) {
        towerMeta.set(tower.towerId, {
            typeId: tower.typeId,
            level: tower.level,
            slotId: tower.slotId,
        });
        profileCache.set(`${tower.typeId}|${tower.level}`, createFireProfile(tower.typeId, tower.level));
    }

    let elapsed = 0;
    let skillChoices = 0;

    while (sim.phase !== 'won' && sim.phase !== 'lost' && elapsed < MAX_SIM_SEC) {
        const choices = sim.getPendingSkillChoices();
        if (choices.length > 0) {
            sim.applySkill(choices[0].id);
            skillChoices += 1;
            continue;
        }

        const activePhase = sim.phase === 'spawning' || sim.phase === 'clearing';
        const beforeRuntimes = sim.getV2TowerRuntimes();
        const beforeCounts = new Map<string, { projectiles: number; volleys: number }>();
        const beforeTargets = new Map<string, {
            hasTarget: boolean;
            cooling: boolean;
            targetId: number | null;
        }>();

        if (activePhase) {
            const enemies: TowerCombatEnemy[] = sim.getRenderState().enemies;
            for (const runtime of beforeRuntimes) {
                beforeCounts.set(runtime.towerId, {
                    projectiles: runtime.projectileCount,
                    volleys: runtime.volleyCount,
                });
                const profile = profileCache.get(`${runtime.typeId}|${runtime.level}`)!;
                const target = selectTowerTarget(runtime, enemies, PATH, profile);
                beforeTargets.set(runtime.towerId, {
                    hasTarget: target !== null,
                    cooling: runtime.cooldownSec > TIME_EPS,
                    targetId: target?.enemy.id ?? null,
                });
            }
        }

        sim.update(DT);
        elapsed += DT;

        if (activePhase) {
            const wave = sim.waveIndex;
            const afterRuntimes = sim.getV2TowerRuntimes();
            for (const runtime of afterRuntimes) {
                const before = beforeTargets.get(runtime.towerId);
                const beforeCount = beforeCounts.get(runtime.towerId);
                if (!before || !beforeCount) continue;

                const key = uptimeKey(runtime.towerId, wave);
                let acc = uptimeMap.get(key);
                if (!acc) {
                    acc = {
                        targetInRangeSec: 0,
                        coolingSec: 0,
                        readyFiredSec: 0,
                        readyNoFireSec: 0,
                        noTargetSec: 0,
                        activeSampleSec: 0,
                        volleys: 0,
                        projectiles: 0,
                    };
                    uptimeMap.set(key, acc);
                }

                acc.activeSampleSec += DT;
                const fired = runtime.projectileCount > beforeCount.projectiles;
                if (!before.hasTarget) {
                    acc.noTargetSec += DT;
                } else if (before.cooling) {
                    acc.targetInRangeSec += DT;
                    acc.coolingSec += DT;
                } else if (fired) {
                    acc.targetInRangeSec += DT;
                    acc.readyFiredSec += DT;
                } else {
                    acc.targetInRangeSec += DT;
                    acc.readyNoFireSec += DT;
                }

                acc.volleys += Math.max(0, runtime.volleyCount - beforeCount.volleys);
                acc.projectiles += Math.max(0, runtime.projectileCount - beforeCount.projectiles);
                qualityTracker.assignTarget(runtime.towerId, before.targetId);
            }
        }
    }

    const snapshot: TowerCombatSnapshot = stats.towers.snapshot();
    const uptime: UptimeRow[] = [];
    for (const [key, acc] of uptimeMap.entries()) {
        const [towerId, waveText] = key.split('|');
        const meta = towerMeta.get(towerId);
        const towerStat = snapshot.towers.find((tower) => tower.towerId === towerId);
        if (!meta) continue;
        uptime.push({
            seed: input.seed,
            level: input.level,
            group: input.group,
            layoutId: input.layoutId,
            towerId,
            towerType: meta.typeId,
            towerLevel: meta.level,
            slotId: meta.slotId,
            wave: Number(waveText),
            ...acc,
            directHits: towerStat?.directHits ?? 0,
        });
    }

    const qualityRows = qualityTracker.finalize(towerMeta).map((row) => ({
        seed: input.seed,
        level: input.level,
        group: input.group,
        layoutId: input.layoutId,
        ...row,
    }));

    const enemyTypes: Record<string, EnemyTypeCounts> = {};
    for (const [type, counts] of Object.entries(stats.byType)) {
        enemyTypes[type] = { ...counts };
    }

    const spawned = Object.values(enemyTypes).reduce((sum, item) => sum + item.spawned, 0);
    const killed = snapshot.totalKills;
    const leaks = snapshot.leaksByWave.reduce((sum, wave) => sum + wave.leaks, 0);
    const durationSec = sim.getBattleTime();
    const timeout = sim.phase !== 'won' && sim.phase !== 'lost';

    return {
        seed: input.seed,
        level: input.level,
        group: input.group,
        layoutId: input.layoutId,
        label: input.label,
        status: sim.status,
        phase: sim.phase,
        durationSec: round3(durationSec) ?? 0,
        wave: sim.waveIndex,
        livesRemaining: sim.lives,
        maxLives: sim.maxLives,
        kills: killed,
        leaks,
        spawned,
        damage: snapshot.totalDamage,
        projectiles: snapshot.totalProjectiles,
        directHits: snapshot.totalDirectHits,
        hitRate: rate(snapshot.totalDirectHits, snapshot.totalProjectiles),
        win: sim.phase === 'won',
        timeout,
        enemyTypes,
        towers: snapshot.towers.map((tower) => ({
            towerId: tower.towerId,
            typeId: tower.typeId,
            level: tower.level,
            slotId: tower.slotId,
            damage: tower.damage,
            kills: tower.kills,
            projectiles: tower.projectiles,
            directHits: tower.directHits,
            hitRate: rate(tower.directHits, tower.projectiles),
            damageByEnemyType: { ...tower.damageByEnemyType },
            killsByEnemyType: { ...tower.killsByEnemyType },
        })),
        uptime,
        quality: qualityRows,
        leaksByWave: snapshot.leaksByWave.map((wave) => ({ wave: wave.wave, leaks: wave.leaks })),
    };
}

function canonicalResult(result: RunResult): unknown {
    return {
        status: result.status,
        phase: result.phase,
        durationSec: result.durationSec,
        wave: result.wave,
        livesRemaining: result.livesRemaining,
        kills: result.kills,
        leaks: result.leaks,
        spawned: result.spawned,
        damage: result.damage,
        projectiles: result.projectiles,
        directHits: result.directHits,
        enemyTypes: result.enemyTypes,
        towers: result.towers,
        uptime: result.uptime,
        quality: result.quality,
        leaksByWave: result.leaksByWave,
    };
}

function csvCell(value: unknown): string {
    if (value === null || value === undefined) return '';
    const text = typeof value === 'number' ? String(value) : String(value);
    if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
    return text;
}

function writeCsv<T extends object>(
    filePath: string,
    rows: T[],
    columns: Array<keyof T & string>,
): void {
    const lines = [columns.join(',')];
    for (const row of rows) {
        lines.push(columns.map((column) => csvCell((row as Record<string, unknown>)[column])).join(','));
    }
    writeFileSync(filePath, `﻿${lines.join('\r\n')}`, 'utf8');
}

function mean(values: number[]): number | null {
    if (values.length === 0) return null;
    return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function sum(values: number[]): number {
    return values.reduce((sum, value) => sum + value, 0);
}

function buildScenarioInputs(seed: number, level: LevelId): RunScenarioInput[] {
    const inputs: RunScenarioInput[] = [];
    const add = (
        group: ExperimentGroup,
        layoutId: LayoutId,
        label: string,
        deployments: V2TowerDeployment[],
    ) => {
        inputs.push({ seed, level, group, layoutId, label, deployments });
    };

    const mainLabels: Record<'A' | 'B' | 'C' | 'D', string> = {
        A: 'E1+C1+E2',
        B: 'M1+C1+E2',
        C: 'E1+C1',
        D: 'C1+E2',
    };
    for (const id of ['A', 'B', 'C', 'D'] as const) {
        add('main-layout', id, mainLabels[id], mainLayoutDeployments(id));
    }
    for (const id of ['E1', 'C1', 'E2'] as const) {
        add('main-layout', id, `${id}单塔`, singleDeployment(id));
    }

    for (const typeId of ['rapid', 'heavy'] as const) {
        for (const towerLevel of [1, 2, 3] as TowerLevel[]) {
            const levelText = `Lv${towerLevel}`;
            add(
                'level-solo',
                `${typeId}-lv${towerLevel}-solo` as LayoutId,
                `${typeId} ${levelText} 单塔`,
                levelDeployments('solo', typeId, towerLevel),
            );
            add(
                'level-combo',
                `${typeId}-lv${towerLevel}-combo` as LayoutId,
                `A组合：${typeId} ${levelText}`,
                levelDeployments('combo', typeId, towerLevel),
            );
        }
    }

    return inputs;
}

function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
    const map = new Map<string, T[]>();
    for (const item of items) {
        const value = key(item);
        const list = map.get(value) ?? [];
        list.push(item);
        map.set(value, list);
    }
    return map;
}

function buildSummaryRows(runs: RunResult[]): {
    seedSummary: Array<Record<string, unknown>>;
    levelSummary: Array<Record<string, unknown>>;
} {
    const seedGroups = groupBy(runs, (run) => `${run.seed}|${run.level}|${run.group}`);
    const seedSummary = Array.from(seedGroups.entries()).map(([key, rows]) => {
        const [seed, level, group] = key.split('|');
        const spawned = sum(rows.map((run) => run.spawned));
        const leaks = sum(rows.map((run) => run.leaks));
        return {
            seed: Number(seed),
            level: Number(level),
            experimentGroup: group,
            runs: rows.length,
            wins: rows.filter((run) => run.win).length,
            losses: rows.filter((run) => run.phase === 'lost').length,
            timeouts: rows.filter((run) => run.timeout).length,
            spawned,
            kills: sum(rows.map((run) => run.kills)),
            leaks,
            leakRate: rate(leaks, spawned),
            avgLivesRemaining: round3(mean(rows.map((run) => run.livesRemaining))),
            avgDurationSec: round3(mean(rows.map((run) => run.durationSec))),
            avgDamage: round3(mean(rows.map((run) => run.damage))),
            avgProjectiles: round3(mean(rows.map((run) => run.projectiles))),
            avgHitRate: round3(mean(rows.map((run) => run.hitRate ?? 0))),
        };
    });

    const levelGroups = groupBy(runs, (run) => `${run.level}|${run.group}`);
    const levelSummary = Array.from(levelGroups.entries()).map(([key, rows]) => {
        const [level, group] = key.split('|');
        const spawned = sum(rows.map((run) => run.spawned));
        const leaks = sum(rows.map((run) => run.leaks));
        return {
            level: Number(level),
            experimentGroup: group,
            runs: rows.length,
            wins: rows.filter((run) => run.win).length,
            winRate: rate(rows.filter((run) => run.win).length, rows.length),
            losses: rows.filter((run) => run.phase === 'lost').length,
            timeouts: rows.filter((run) => run.timeout).length,
            spawned,
            kills: sum(rows.map((run) => run.kills)),
            leaks,
            leakRate: rate(leaks, spawned),
            avgLivesRemaining: round3(mean(rows.map((run) => run.livesRemaining))),
            avgDurationSec: round3(mean(rows.map((run) => run.durationSec))),
            avgDamage: round3(mean(rows.map((run) => run.damage))),
            avgProjectiles: round3(mean(rows.map((run) => run.projectiles))),
            avgHitRate: round3(mean(rows.map((run) => run.hitRate ?? 0))),
        };
    });

    const allGroups = groupBy(runs, (run) => `${run.level}|all`);
    for (const [key, rows] of allGroups.entries()) {
        const [level] = key.split('|');
        const spawned = sum(rows.map((run) => run.spawned));
        const leaks = sum(rows.map((run) => run.leaks));
        levelSummary.push({
            level: Number(level),
            experimentGroup: 'all',
            runs: rows.length,
            wins: rows.filter((run) => run.win).length,
            winRate: rate(rows.filter((run) => run.win).length, rows.length),
            losses: rows.filter((run) => run.phase === 'lost').length,
            timeouts: rows.filter((run) => run.timeout).length,
            spawned,
            kills: sum(rows.map((run) => run.kills)),
            leaks,
            leakRate: rate(leaks, spawned),
            avgLivesRemaining: round3(mean(rows.map((run) => run.livesRemaining))),
            avgDurationSec: round3(mean(rows.map((run) => run.durationSec))),
            avgDamage: round3(mean(rows.map((run) => run.damage))),
            avgProjectiles: round3(mean(rows.map((run) => run.projectiles))),
            avgHitRate: round3(mean(rows.map((run) => run.hitRate ?? 0))),
        });
    }

    return { seedSummary, levelSummary };
}

function buildMarginalRows(runs: RunResult[]): Array<Record<string, unknown>> {
    const index = new Map<string, RunResult>();
    for (const run of runs) {
        if (run.group === 'main-layout') {
            index.set(`${run.seed}|${run.level}|${run.layoutId}`, run);
        }
    }

    const pairs = [
        { added: 'E1', base: 'C1', combined: 'C', context: 'C1' },
        { added: 'E2', base: 'C1', combined: 'D', context: 'C1' },
        { added: 'E2', base: 'C', combined: 'A', context: 'E1+C1' },
        { added: 'M1', base: 'D', combined: 'B', context: 'C1+E2' },
    ] as const;

    const rows: Array<Record<string, unknown>> = [];
    for (let seedIndex = 1; seedIndex <= SEED_COUNT; seedIndex += 1) {
        const seed = SEED_BASE + seedIndex;
        for (const level of LEVELS) {
            for (const pair of pairs) {
                const base = index.get(`${seed}|${level}|${pair.base}`);
                const combined = index.get(`${seed}|${level}|${pair.combined}`);
                if (!base || !combined) continue;

                const addedTower = combined.towers.find((tower) => {
                    if (pair.added === 'E1' || pair.added === 'M1') return tower.slotId === 'slot-1';
                    return tower.slotId === 'slot-3';
                });
                const baseC1 = base.towers.find((tower) => tower.slotId === 'slot-2');
                const combinedC1 = combined.towers.find((tower) => tower.slotId === 'slot-2');

                rows.push({
                    seed,
                    level,
                    addedTower: pair.added,
                    context: pair.context,
                    baseLayout: pair.base,
                    combinedLayout: pair.combined,
                    baseDamage: base.damage,
                    combinedDamage: combined.damage,
                    damageDelta: combined.damage - base.damage,
                    damageDeltaPct: rate(combined.damage - base.damage, base.damage),
                    baseKills: base.kills,
                    combinedKills: combined.kills,
                    killsDelta: combined.kills - base.kills,
                    baseLeaks: base.leaks,
                    combinedLeaks: combined.leaks,
                    leakDelta: combined.leaks - base.leaks,
                    baseDurationSec: base.durationSec,
                    combinedDurationSec: combined.durationSec,
                    durationDeltaSec: round3(combined.durationSec - base.durationSec),
                    addedTowerDamage: addedTower?.damage ?? 0,
                    addedTowerKills: addedTower?.kills ?? 0,
                    addedDamageShare: rate(addedTower?.damage ?? 0, combined.damage),
                    addedKillShare: rate(addedTower?.kills ?? 0, combined.kills),
                    baseC1Damage: baseC1?.damage ?? 0,
                    combinedC1Damage: combinedC1?.damage ?? 0,
                    c1DamageDelta: (combinedC1?.damage ?? 0) - (baseC1?.damage ?? 0),
                    baseC1Kills: baseC1?.kills ?? 0,
                    combinedC1Kills: combinedC1?.kills ?? 0,
                    c1KillsDelta: (combinedC1?.kills ?? 0) - (baseC1?.kills ?? 0),
                });
            }
        }
    }
    return rows;
}

function main(): void {
    mkdirSync(OUTPUT_DIR, { recursive: true });

    const runs: RunResult[] = [];
    const repeatChecks: Array<Record<string, unknown>> = [];
    let scenarioCount = 0;

    for (let seedIndex = 1; seedIndex <= SEED_COUNT; seedIndex += 1) {
        const seed = SEED_BASE + seedIndex;
        for (const level of LEVELS) {
            const inputs = buildScenarioInputs(seed, level);
            for (const input of inputs) {
                const result = runScenario(input);
                runs.push(result);
                scenarioCount += 1;

                if (seedIndex === 1 && (input.group === 'main-layout' || input.layoutId === 'rapid-lv1-solo' || input.layoutId === 'heavy-lv1-solo')) {
                    const repeat = runScenario(input);
                    const same = JSON.stringify(canonicalResult(result)) === JSON.stringify(canonicalResult(repeat));
                    repeatChecks.push({
                        seed,
                        level,
                        layoutId: input.layoutId,
                        same,
                        firstDurationSec: result.durationSec,
                        repeatDurationSec: repeat.durationSec,
                        firstDamage: result.damage,
                        repeatDamage: repeat.damage,
                    });
                    if (!same) {
                        throw new Error(`固定种子重复运行不一致：${seed}/${level}/${input.layoutId}`);
                    }
                }
            }
        }
        console.log(`[v2-balance] seed ${seedIndex}/${SEED_COUNT} done, scenarios=${scenarioCount}`);
    }

    const layoutRows = runs.map((run) => ({
        seed: run.seed,
        level: run.level,
        experimentGroup: run.group,
        layoutId: run.layoutId,
        label: run.label,
        status: run.status,
        phase: run.phase,
        durationSec: run.durationSec,
        wave: run.wave,
        livesRemaining: run.livesRemaining,
        maxLives: run.maxLives,
        kills: run.kills,
        leaks: run.leaks,
        spawned: run.spawned,
        damage: run.damage,
        projectiles: run.projectiles,
        directHits: run.directHits,
        hitRate: run.hitRate,
        win: run.win,
        timeout: run.timeout,
    }));

    const towerRows = runs.flatMap((run) => run.towers.map((tower) => ({
        ...tower,
        seed: run.seed,
        level: run.level,
        experimentGroup: run.group,
        layoutId: run.layoutId,
        damageByEnemyType: JSON.stringify(tower.damageByEnemyType),
        killsByEnemyType: JSON.stringify(tower.killsByEnemyType),
    })));

    const uptimeRows = runs.flatMap((run) => run.uptime);
    const qualityRows = runs.flatMap((run) =>
        run.quality.map((row) => ({
            ...row,
            seed: run.seed,
            level: run.level,
            group: run.group,
            layoutId: run.layoutId,
        })),
    );

    const enemyRows = runs.flatMap((run) =>
        Object.entries(run.enemyTypes).map(([enemyType, counts]) => ({
            seed: run.seed,
            level: run.level,
            experimentGroup: run.group,
            layoutId: run.layoutId,
            enemyType,
            spawned: counts.spawned,
            killed: counts.killed,
            leaked: counts.leaked,
            remaining: counts.spawned - counts.killed - counts.leaked,
            killRate: rate(counts.killed, counts.spawned),
            leakRate: rate(counts.leaked, counts.spawned),
        })),
    );

    const marginalRows = buildMarginalRows(runs);
    const { seedSummary, levelSummary } = buildSummaryRows(runs);

    writeCsv(`${OUTPUT_DIR}/layout-summary.csv`, layoutRows, [
        'seed', 'level', 'experimentGroup', 'layoutId', 'label', 'status', 'phase',
        'durationSec', 'wave', 'livesRemaining', 'maxLives', 'kills', 'leaks', 'spawned',
        'damage', 'projectiles', 'directHits', 'hitRate', 'win', 'timeout',
    ]);
    writeCsv(`${OUTPUT_DIR}/tower-summary.csv`, towerRows, [
        'seed', 'level', 'experimentGroup', 'layoutId', 'towerId', 'typeId', 'level', 'slotId',
        'damage', 'kills', 'projectiles', 'directHits', 'hitRate',
        'damageByEnemyType', 'killsByEnemyType',
    ]);
    writeCsv(`${OUTPUT_DIR}/tower-uptime.csv`, uptimeRows, [
        'seed', 'level', 'group', 'layoutId', 'towerId', 'towerType', 'towerLevel', 'slotId', 'wave',
        'activeSampleSec', 'targetInRangeSec', 'coolingSec', 'readyFiredSec', 'readyNoFireSec',
        'noTargetSec', 'volleys', 'projectiles', 'directHits',
    ]);
    writeCsv(`${OUTPUT_DIR}/tower-marginal-contribution.csv`, marginalRows, [
        'seed', 'level', 'addedTower', 'context', 'baseLayout', 'combinedLayout',
        'baseDamage', 'combinedDamage', 'damageDelta', 'damageDeltaPct',
        'baseKills', 'combinedKills', 'killsDelta', 'baseLeaks', 'combinedLeaks', 'leakDelta',
        'baseDurationSec', 'combinedDurationSec', 'durationDeltaSec',
        'addedTowerDamage', 'addedTowerKills', 'addedDamageShare', 'addedKillShare',
        'baseC1Damage', 'combinedC1Damage', 'c1DamageDelta',
        'baseC1Kills', 'combinedC1Kills', 'c1KillsDelta',
    ]);
    writeCsv(`${OUTPUT_DIR}/enemy-type-summary.csv`, enemyRows, [
        'seed', 'level', 'experimentGroup', 'layoutId', 'enemyType', 'spawned', 'killed',
        'leaked', 'remaining', 'killRate', 'leakRate',
    ]);
    writeCsv(`${OUTPUT_DIR}/projectile-quality.csv`, qualityRows, [
        'seed', 'level', 'group', 'layoutId', 'towerId', 'towerType', 'towerLevel', 'slotId',
        'groupKind', 'groupValue', 'fired', 'directHits', 'hitRate', 'avgFlightSec',
        'avgHitFlightSec', 'timeoutCount', 'outOfBoundsCount', 'otherDestroyCount',
        'targetDiedInFlightCount',
    ]);
    writeCsv(`${OUTPUT_DIR}/seed-summary.csv`, seedSummary, [
        'seed', 'level', 'experimentGroup', 'runs', 'wins', 'losses', 'timeouts', 'spawned',
        'kills', 'leaks', 'leakRate', 'avgLivesRemaining', 'avgDurationSec', 'avgDamage',
        'avgProjectiles', 'avgHitRate',
    ]);
    writeCsv(`${OUTPUT_DIR}/level-summary.csv`, levelSummary, [
        'level', 'experimentGroup', 'runs', 'wins', 'winRate', 'losses', 'timeouts', 'spawned',
        'kills', 'leaks', 'leakRate', 'avgLivesRemaining', 'avgDurationSec', 'avgDamage',
        'avgProjectiles', 'avgHitRate',
    ]);

    const results = {
        schemaVersion: 1,
        generatedBy: 'runV2TowerBalanceExperiment.ts',
        seedBase: SEED_BASE,
        seedCount: SEED_COUNT,
        seeds: Array.from({ length: SEED_COUNT }, (_, index) => SEED_BASE + index + 1),
        levels: LEVELS,
        dt: DT,
        maxSimSec: MAX_SIM_SEC,
        outputDir: OUTPUT_DIR,
        scenarioCount,
        repeatChecks,
        repeatCheckPassed: repeatChecks.every((item) => item.same),
        levelSummary,
        seedSummary,
        marginalSummary: aggregateMarginal(marginalRows),
        runs: layoutRows,
    };
    writeFileSync(`${OUTPUT_DIR}/results.json`, JSON.stringify(results, null, 2), 'utf8');

    console.log('[v2-balance] complete');
    console.log(JSON.stringify({
        scenarioCount,
        repeatChecks: repeatChecks.length,
        repeatCheckPassed: results.repeatCheckPassed,
        levelSummary,
    }, null, 2));
}

function aggregateMarginal(rows: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
    const groups = groupBy(rows, (row) => `${row.addedTower}|${row.context}|${row.level}`);
    return Array.from(groups.entries()).map(([key, values]) => {
        const [addedTower, context, level] = key.split('|');
        const num = (field: string) => mean(values.map((row) => Number(row[field] ?? 0)));
        return {
            level: Number(level),
            addedTower,
            context,
            samples: values.length,
            avgDamageDelta: round3(num('damageDelta')),
            avgDamageDeltaPct: round3(num('damageDeltaPct')),
            avgKillsDelta: round3(num('killsDelta')),
            avgLeakDelta: round3(num('leakDelta')),
            avgDurationDeltaSec: round3(num('durationDeltaSec')),
            avgAddedDamage: round3(num('addedTowerDamage')),
            avgAddedKills: round3(num('addedTowerKills')),
            avgAddedDamageShare: round3(num('addedDamageShare')),
            avgAddedKillShare: round3(num('addedKillShare')),
            avgC1DamageDelta: round3(num('c1DamageDelta')),
            avgC1KillsDelta: round3(num('c1KillsDelta')),
        };
    });
}

main();
