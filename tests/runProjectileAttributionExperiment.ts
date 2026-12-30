/**
 * 逐发弹道归因 + 固定种子反事实回放实验。
 *
 * 运行：
 *   npm run build:test
 *   npm run sim:attribution
 *
 * 仅使用实验专用事件钩子和 ThreatController 的实验覆盖接口；不修改正式玩法、数值、
 * 技能、关卡、镜面默认位置、UI、广告、结算或存档。原始 20261228 数据目录只读。
 */

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { EventBus } from '../assets/scripts/core/EventManager';
import { GameConfig } from '../assets/scripts/core/ConfigManager';
import { BattleSimulation } from '../assets/scripts/battle/BattleSimulation';
import {
    BattleStatsCollector,
    type BattleStats,
} from '../assets/scripts/battle/BattleStats';
import { DEFAULT_BATTLEFIELD } from '../assets/scripts/battle/BattlefieldConfig';
import { createSeededRng } from '../assets/scripts/battle/MirrorLayoutExperiment';
import { chooseSkill } from '../assets/scripts/battle/AngleStrategyExperiment';
import {
    THREAT_DECISION_INTERVAL_SEC,
    THREAT_MIN_ANGLE_INTERVAL_SEC,
    THREAT_STRATEGY_PARAMETERS,
    ThreatController,
    type ThreatDecisionTraceEvent,
    type ThreatDecisionTraceSink,
} from '../assets/scripts/battle/ThreatStrategyExperiment';
import { ProjectileAttributionCollector } from '../assets/scripts/battle/ProjectileAttributionCollector';
import type { ProjectileTraceEvent } from '../assets/scripts/battle/ProjectileAttribution';
import { applyUpgradesToConfig } from '../assets/scripts/progression/UpgradeManager';

const LEVEL = 1;
const DEFAULT_RUNS = Number(process.env.EXPERIMENT_RUNS ?? 100);
const COUNTERFACTUAL_LIMIT = Number(process.env.COUNTERFACTUAL_LIMIT ?? Number.POSITIVE_INFINITY);
const DT = 0.05;
const MAX_WALL_SEC = 600;
const OUTPUT_DIR = resolve(__dirname, '..', '..', 'docs/gameplay/simulation-results/20261229-projectile-attribution');
const ANGLES = Array.from({ length: 12 }, (_, i) => i * 15);
const LATE_FIRST_HIT_REMAINING_PATH_PX = 250;
const LATE_FIRST_HIT_SEC_BEFORE_LEAK = 1.0;
const COUNTERFACTUAL_HOLD_SEC = 0.5;

const CODE_FILES = [
    'assets/scripts/battle/BattleSimulation.ts',
    'assets/scripts/battle/BattleStats.ts',
    'assets/scripts/battle/CollisionManager.ts',
    'assets/scripts/battle/ThreatStrategyExperiment.ts',
    'assets/scripts/battle/ProjectileAttribution.ts',
    'assets/scripts/battle/ProjectileAttributionCollector.ts',
    'assets/scripts/battle/AngleStrategyExperiment.ts',
    'assets/scripts/battle/MirrorLayoutExperiment.ts',
    'assets/scripts/core/ConfigManager.ts',
    'assets/scripts/progression/UpgradeManager.ts',
    'tests/runProjectileAttributionExperiment.ts',
    'tests/runInterceptionWindowExperiment.ts',
];

export class DecisionCollector implements ThreatDecisionTraceSink {
    readonly events: ThreatDecisionTraceEvent[] = [];
    onThreatDecision(event: ThreatDecisionTraceEvent): void {
        this.events.push(event);
    }
}

export interface BranchSpec {
    timeSec: number;
    angleDeg: number;
    holdSec?: number;
    targetEnemyId?: number;
    stopWhenTargetResolved?: boolean;
    effectiveDelaySec?: number;
    mode: 'scan-hold-until-resolved' | 'short-restore' | 'long-hold-until-resolved'
        | 'interception-immediate' | 'interception-delayed';
}

export interface RunResult {
    runId: string;
    seed: number;
    codeHash: string;
    configHash: string;
    stats: BattleStats;
    trace: ProjectileAttributionCollector;
    decisions: DecisionCollector;
    status: string;
    wallClockSec: number;
    branchApplied: boolean;
    branchEffectiveTimeSec: number | null;
    branchClearedReason: string | null;
}

interface BranchPoint {
    momentId: 'last-damage' | 'last-evaluation';
    timeSec: number;
    prescribedAngle: number;
}

export interface EnemyTimeline {
    enemyId: number;
    type: string;
    initialRemainingPath: number | null;
    spawnTime: number | null;
    leakTime: number | null;
    killTime: number | null;
    firstDamageTime: number | null;
    firstDamageRemainingPath: number | null;
    lastDamageTime: number | null;
    lastDamageRemainingPath: number | null;
    damageAmount: number;
    maxHp: number;
    speed: number;
    remainingHpAtLeak: number | null;
    damageEvents: Array<{
        time: number;
        projectileId: number | null;
        parentProjectileId: number | null;
        source: string;
        amount: number;
        hpBefore: number;
        hpAfter: number;
        killed: boolean;
        remainingPath: number;
        critical: boolean;
        isSplit: boolean;
    }>;
    collisionEvents: Array<{
        time: number;
        projectileId: number;
        otherEnemyId: number;
        deduped: boolean;
        pierceLeftBefore: number;
    }>;
    destroyEvents: Array<{
        time: number;
        projectileId: number;
        reason: string;
    }>;
    angleDecisions: ThreatDecisionTraceEvent[];
}

function streamSeed(seed: number, salt: number): number {
    return (seed ^ salt) >>> 0;
}

export function hashObject(value: unknown): string {
    return createHash('sha256')
        .update(JSON.stringify(value, (_key, item) => (typeof item === 'function' ? '[function]' : item)))
        .digest('hex');
}

export function computeCodeHash(): string {
    const hash = createHash('sha256');
    for (const file of CODE_FILES) {
        hash.update(file);
        hash.update(readFileSync(resolve(__dirname, '..', '..', file)));
    }
    return hash.digest('hex');
}

export function csvEscape(value: unknown): string {
    if (value === null || value === undefined) return '';
    const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(rows: Array<Record<string, unknown>>): string {
    if (rows.length === 0) return '';
    const headers = Array.from(new Set(rows.flatMap((row) => Object.keys(row))));
    return [
        headers.join(','),
        ...rows.map((row) => headers.map((header) => csvEscape(row[header])).join(',')),
    ].join('\n');
}

export function writeCsv(name: string, rows: Array<Record<string, unknown>>): void {
    writeFileSync(resolve(OUTPUT_DIR, name), toCsv(rows));
}

export function mean(values: number[]): number | null {
    return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
}

export function quantile(sorted: number[], q: number): number | null {
    if (!sorted.length) return null;
    const pos = (sorted.length - 1) * q;
    const base = Math.floor(pos);
    const rest = pos - base;
    return sorted[base + 1] === undefined
        ? sorted[base]
        : sorted[base] + rest * (sorted[base + 1] - sorted[base]);
}

export function runCScenario(
    seed: number,
    codeHash: string,
    configHash: string,
    branch?: BranchSpec,
    runLabel = 'C-threat',
): RunResult {
    const runId = `${runLabel}-seed-${seed}${branch ? `-${branch.mode}-t${branch.timeSec.toFixed(2)}-a${branch.angleDeg}` : ''}`;
    const bus = new EventBus();
    const collector = new BattleStatsCollector(bus, {
        layout: 'C',
        seed,
        level: LEVEL,
        maxLives: 5,
    });
    const trace = new ProjectileAttributionCollector(runId, seed);
    const decisions = new DecisionCollector();

    const critRng = createSeededRng(streamSeed(seed, 0xc717));
    const skillDrawRng = createSeededRng(streamSeed(seed, 0x5111));
    const skillChoiceRng = createSeededRng(streamSeed(seed, 0xc401ce));

    const sim = new BattleSimulation({
        level: LEVEL,
        derived: applyUpgradesToConfig({}),
        rng: critRng,
        critRng,
        skillDrawRng,
        bus,
        stats: collector,
        projectileTrace: trace,
    });
    sim.setExperimentalMirrorPosition(0, 0, 135);

    const controller = new ThreatController(sim, collector, {
        strategy: 'threat',
        path: DEFAULT_BATTLEFIELD.enemyPath,
        decisionIntervalSec: THREAT_DECISION_INTERVAL_SEC,
        minAngleIntervalSec: THREAT_MIN_ANGLE_INTERVAL_SEC,
        decisionTrace: decisions,
    });

    let wallClockSec = 0;
    let status = 'unknown';
    let branchApplied = false;
    let branchEffectiveTimeSec: number | null = null;
    let branchClearedReason: string | null = null;
    let targetResolved = false;
    const branchEffectiveDelaySec = branch?.effectiveDelaySec ?? 0;
    const branchEffectiveAtSec = branch ? branch.timeSec + branchEffectiveDelaySec : Infinity;

    while (sim.phase !== 'won' && sim.phase !== 'lost' && wallClockSec < MAX_WALL_SEC) {
        if (sim.phase === 'skill_select') {
            const choices = sim.getPendingSkillChoices();
            collector.recordSkillChoices(sim.waveIndex, choices.map((choice) => choice.id));
            if (choices.length === 0) {
                sim.update(DT);
                wallClockSec += DT;
            } else {
                const chosen = chooseSkill(choices, 'priority', skillChoiceRng);
                if (!chosen || !sim.applySkill(chosen.id)) {
                    throw new Error(`failed to apply skill ${chosen?.id ?? '<none>'} at wave ${sim.waveIndex}`);
                }
            }
            continue;
        }

        if (branch && !branchApplied && sim.getBattleTime() + 1e-9 >= branch.timeSec
            && sim.getBattleTime() + 1e-9 >= branchEffectiveAtSec) {
            const targetAlive = branch.targetEnemyId === undefined
                || sim.getRenderState().enemies.some((enemy) => enemy.id === branch.targetEnemyId && enemy.alive);
            if (targetAlive) {
                controller.experimentalForceAngle(branch.angleDeg, {
                    holdSec: branch.holdSec,
                    targetEnemyId: branch.targetEnemyId,
                });
                branchApplied = true;
                branchEffectiveTimeSec = sim.getBattleTime();
            } else {
                branchClearedReason = 'target-resolved-before-effective';
            }
        }

        controller.tick();
        sim.update(DT);
        wallClockSec += DT;

        if (branch?.stopWhenTargetResolved && branch.targetEnemyId !== undefined
            && sim.getBattleTime() + 1e-9 >= branch.timeSec) {
            const target = sim.getRenderState().enemies.find((enemy) => enemy.id === branch.targetEnemyId);
            if (!target || !target.alive) {
                targetResolved = true;
                branchClearedReason = branchApplied
                    ? (target ? 'target-not-alive-after-update' : 'target-removed')
                    : 'target-resolved-before-delayed-effective-time';
                break;
            }
        }

        if (branchApplied && branch && branch.holdSec === undefined && branch.targetEnemyId !== undefined) {
            const active = controller.experimentalOverrideActive();
            if (!active) {
                branchClearedReason = 'target-resolved';
            }
        }
    }

    if (wallClockSec >= MAX_WALL_SEC && sim.phase !== 'won' && sim.phase !== 'lost') {
        status = 'timeout';
        collector.stats.anomalies.push(`simulation timed out after ${MAX_WALL_SEC}s`);
    } else if (sim.phase === 'won') {
        status = 'won';
    } else if (sim.phase === 'lost') {
        status = 'lost';
    } else if (targetResolved) {
        status = 'target-resolved';
    }

    const stats = collector.finish({
        wallClockSec,
        activeCombatSec: sim.getBattleTime(),
        status: status === 'target-resolved' ? 'unknown' : status as BattleStats['status'],
    });

    return {
        runId,
        seed,
        codeHash,
        configHash,
        stats,
        trace,
        decisions,
        status,
        wallClockSec,
        branchApplied,
        branchEffectiveTimeSec,
        branchClearedReason,
    };
}

function eventRow(record: { eventId: number; runId: string; seed: number; event: ProjectileTraceEvent }): Record<string, unknown> {
    return {
        eventId: record.eventId,
        runId: record.runId,
        seed: record.seed,
        ...record.event,
    };
}

export function buildTimelines(result: RunResult): Map<number, EnemyTimeline> {
    const map = new Map<number, EnemyTimeline>();
    const ensure = (enemyId: number, type = 'unknown'): EnemyTimeline => {
        let item = map.get(enemyId);
        if (!item) {
            item = {
                enemyId,
                type,
                initialRemainingPath: null,
                spawnTime: null,
                leakTime: null,
                killTime: null,
                firstDamageTime: null,
                firstDamageRemainingPath: null,
                lastDamageTime: null,
                lastDamageRemainingPath: null,
                damageAmount: 0,
                maxHp: 0,
                speed: 0,
                remainingHpAtLeak: null,
                damageEvents: [],
                collisionEvents: [],
                destroyEvents: [],
                angleDecisions: [],
            };
            map.set(enemyId, item);
        }
        return item;
    };

    for (const record of result.trace.records) {
        const e = record.event;
        if (e.eventType === 'enemy_spawn') {
            const item = ensure(e.enemyId, e.enemyType);
            item.spawnTime = e.timeSec;
            item.initialRemainingPath = e.remainingPathLength ?? item.initialRemainingPath;
            item.maxHp = e.maxHp;
            item.speed = e.speed;
        } else if (e.eventType === 'enemy_damage') {
            const item = ensure(e.enemyId, e.enemyType);
            item.damageAmount += e.damageAmount;
            item.firstDamageTime ??= e.timeSec;
            item.firstDamageRemainingPath ??= e.remainingPathLength;
            item.lastDamageTime = e.timeSec;
            item.lastDamageRemainingPath = e.remainingPathLength;
            item.damageEvents.push({
                time: e.timeSec,
                projectileId: e.projectileId,
                parentProjectileId: e.parentProjectileId,
                source: e.damageSource,
                amount: e.damageAmount,
                hpBefore: e.hpBefore,
                hpAfter: e.hpAfter,
                killed: e.killed,
                remainingPath: e.remainingPathLength,
                critical: e.critical,
                isSplit: e.isSplit,
            });
        } else if (e.eventType === 'enemy_kill') {
            const item = ensure(e.enemyId, e.enemyType);
            item.killTime = e.timeSec;
        } else if (e.eventType === 'enemy_leak') {
            const item = ensure(e.enemyId, e.enemyType);
            item.leakTime = e.timeSec;
            const last = item.damageEvents[item.damageEvents.length - 1];
            item.remainingHpAtLeak = last ? last.hpAfter : item.maxHp;
        } else if (e.eventType === 'projectile_collision') {
            // 碰撞事件按“被碰撞敌人”归属；跨敌人的提前阻挡在分类时按 projectileId 全局关联。
            const item = ensure(e.enemyId);
            item.collisionEvents.push({
                time: e.timeSec,
                projectileId: e.projectileId,
                otherEnemyId: e.enemyId,
                deduped: e.hitIdsDeduped,
                pierceLeftBefore: e.pierceLeftBefore,
            });
        }
    }

    for (const decision of result.decisions.events) {
        if (decision.targetEnemyId !== null) {
            const item = ensure(decision.targetEnemyId, decision.targetEnemyType ?? 'unknown');
            item.angleDecisions.push(decision);
        }
    }

    return map;
}

function classifyLeak(
    timeline: EnemyTimeline,
    result: RunResult,
    counterfactualKilledAngles: Set<number>,
): { primaryReason: string; labels: string[]; evidence: Record<string, unknown> } {
    const labels = new Set<string>();
    const evidence: Record<string, unknown> = {};
    const leakTime = timeline.leakTime ?? result.stats.enemyInstances[timeline.enemyId]?.leakTime ?? null;
    const firstDamage = timeline.damageEvents[0] ?? null;
    const lastDamage = timeline.damageEvents[timeline.damageEvents.length - 1] ?? null;

    if (timeline.damageAmount <= 0) {
        labels.add('never_damaged');
    }
    if (firstDamage && leakTime !== null) {
        const pathLate = firstDamage.remainingPath <= LATE_FIRST_HIT_REMAINING_PATH_PX;
        const timeLate = leakTime - firstDamage.time <= LATE_FIRST_HIT_SEC_BEFORE_LEAK;
        if (pathLate || timeLate) {
            labels.add('first_hit_late');
            evidence.firstHitRemainingPath = firstDamage.remainingPath;
            evidence.firstHitToLeakSec = leakTime - firstDamage.time;
        }
    }
    if (timeline.damageAmount > 0 && (timeline.remainingHpAtLeak ?? 0) > 0) {
        labels.add('damaged_but_not_killed');
        labels.add('actual_damage_output_below_hp');
        evidence.damageAmount = timeline.damageAmount;
        evidence.remainingHpAtLeak = timeline.remainingHpAtLeak;
        evidence.maxHp = timeline.maxHp;
    }

    // 同一子弹在首次伤害目标前先撞其他敌人，且该子弹在命中目标前销毁。
    if (firstDamage) {
        const firstTargetHitTime = firstDamage.time;
        const targetProjectileIds = new Set(
            timeline.damageEvents
                .map((d) => d.projectileId)
                .filter((id): id is number => id !== null),
        );
        const earlierOtherCollisions: Array<{ time: number; projectileId: number; enemyId: number }> = [];
        for (const record of result.trace.records) {
            const e = record.event;
            if (e.eventType !== 'projectile_collision' || e.hitIdsDeduped) continue;
            if (e.enemyId === timeline.enemyId) continue;
            if (!targetProjectileIds.has(e.projectileId)) continue;
            if (e.timeSec < firstTargetHitTime) {
                earlierOtherCollisions.push({
                    time: e.timeSec,
                    projectileId: e.projectileId,
                    enemyId: e.enemyId,
                });
            }
        }
        evidence.earlierOtherCollisionCount = earlierOtherCollisions.length;
        if (earlierOtherCollisions.length > 0) {
            labels.add('other_enemy_collision_before_target');
        }
        const destroyedBeforeTarget = new Set<number>();
        for (const record of result.trace.records) {
            const e = record.event;
            if (e.eventType !== 'projectile_destroy') continue;
            if (e.timeSec >= firstTargetHitTime) continue;
            const collided = earlierOtherCollisions.some((c) => c.projectileId === e.projectileId);
            if (collided) {
                destroyedBeforeTarget.add(e.projectileId);
            }
        }
        if (destroyedBeforeTarget.size > 0) {
            labels.add('blocked_by_other_enemy_confirmed');
            evidence.consumedProjectileIds = [...destroyedBeforeTarget];
        }
    }

    // 目标最后一次受伤后，C 组仍发生过角度切换；这只能证明“切换后未再命中该目标”，
    // 不能单独证明切换导致了中断，因为也可能是几何上已经无法命中。
    if (leakTime !== null && lastDamage) {
        const switchesAfterLastDamage = timeline.angleDecisions
            .filter((d) => d.action === 'applied' && d.angleChanged &&
                d.timeSec > lastDamage.time && d.timeSec <= leakTime)
            .sort((a, b) => b.timeSec - a.timeSec);
        if (switchesAfterLastDamage.length > 0) {
            labels.add('possible_angle_switch_after_final_damage');
            evidence.switchesAfterLastDamage = switchesAfterLastDamage.map((d) => ({
                timeSec: d.timeSec,
                fromAngle: d.currentAngleDeg,
                toAngle: d.bestAngleDeg,
                action: d.action,
                reason: d.reason,
            }));
            evidence.lastDamageTime = lastDamage.time;
        }
    }

    if (counterfactualKilledAngles.size > 0) {
        labels.add('counterfactual_other_angle_can_kill');
        evidence.counterfactualKilledAngles = [...counterfactualKilledAngles];
    }

    // 仅能证明“伤害来源没有覆盖目标”，不能单独证明技能是漏怪原因。
    const targetDamageSources = new Set(timeline.damageEvents.map((d) => d.source));
    if (timeline.damageAmount > 0 && !targetDamageSources.has('explosion') && !targetDamageSources.has('chain')) {
        labels.add('no_aoe_or_chain_damage_to_target');
    }
    if (timeline.damageEvents.some((d) => d.critical)) {
        labels.add('critical_damage_to_target');
    }
    if (timeline.damageEvents.some((d) => d.isSplit)) {
        labels.add('split_damage_to_target');
    }

    if (labels.size === 0) {
        labels.add('existing_events_insufficient');
    }

    let primaryReason = 'undetermined';
    const priority = [
        'never_damaged',
        'counterfactual_other_angle_can_kill',
        'blocked_by_other_enemy_confirmed',
        'possible_angle_switch_after_final_damage',
        'first_hit_late',
        'damaged_but_not_killed',
        'actual_damage_output_below_hp',
        'other_enemy_collision_before_target',
        'no_aoe_or_chain_damage_to_target',
        'existing_events_insufficient',
    ];
    for (const candidate of priority) {
        if (labels.has(candidate)) {
            primaryReason = candidate;
            break;
        }
    }

    return { primaryReason, labels: [...labels], evidence };
}

export function extractTargetResult(result: RunResult, enemyId: number): Record<string, unknown> {
    const instance = result.stats.enemyInstances[enemyId];
    const damageEvents = result.trace.records.filter(
        (record) => record.event.eventType === 'enemy_damage' && record.event.enemyId === enemyId,
    );
    const lastDamageRecord = damageEvents[damageEvents.length - 1]?.event;
    const lastDamage = lastDamageRecord?.eventType === 'enemy_damage' ? lastDamageRecord : null;
    return {
        targetEnemyId: enemyId,
        targetType: instance?.type ?? 'fast',
        targetSpawnTime: instance?.spawnTime ?? null,
        targetKillTime: instance?.killTime ?? null,
        targetLeakTime: instance?.leakTime ?? null,
        targetFirstDamageTime: instance?.firstDamageTime ?? null,
        targetDamageAmount: instance?.damageAmount ?? 0,
        targetRemainingHpAtLeak: lastDamage && instance?.leakTime !== null ? lastDamage.hpAfter : null,
        targetDamageEventCount: damageEvents.length,
        targetKilled: instance?.killTime !== null && instance?.killTime !== undefined,
        targetLeaked: instance?.leakTime !== null && instance?.leakTime !== undefined,
        finalLives: result.stats.finalLives,
        totalLeaks: Object.values(result.stats.enemies).reduce((sum, item) => sum + item.leaked, 0),
        totalKills: result.stats.killCount,
        status: result.status,
        endWave: result.stats.endWave,
        battleTime: result.stats.activeCombatSec,
    };
}

function main(): void {
    mkdirSync(OUTPUT_DIR, { recursive: true });
    const generatedAt = new Date().toISOString();
    const codeHash = computeCodeHash();
    const params = {
        level: LEVEL,
        runs: DEFAULT_RUNS,
        dt: DT,
        maxWallSec: MAX_WALL_SEC,
        seedRange: [1, DEFAULT_RUNS],
        strategy: 'C-threat',
        decisionIntervalSec: THREAT_DECISION_INTERVAL_SEC,
        minAngleIntervalSec: THREAT_MIN_ANGLE_INTERVAL_SEC,
        angleCandidates: ANGLES,
        urgencyHorizonSec: 5,
        scoreWeights: { urgency: 40, leakLoss: 20, interceptOpportunity: 20, currentFailure: 20 },
        lateFirstHitRemainingPathPx: LATE_FIRST_HIT_REMAINING_PATH_PX,
        lateFirstHitSecBeforeLeak: LATE_FIRST_HIT_SEC_BEFORE_LEAK,
        counterfactual: {
            modeA: 'original C strategy',
            modeB: `force candidate angle for ${COUNTERFACTUAL_HOLD_SEC}s, then restore C strategy`,
            modeC: 'force candidate angle until target kill/leak, then restore C strategy',
            angleScan: ANGLES,
            stateReplay: 'deterministic seed prefix replay; no class/closure memory snapshot',
            randomStreams: {
                crit: 'seed ^ 0xc717',
                skillDraw: 'seed ^ 0x5111',
                skillChoice: 'seed ^ 0xc401ce',
            },
        },
    };
    const configHash = hashObject(params);

    const baseline: RunResult[] = [];
    for (let seed = 1; seed <= DEFAULT_RUNS; seed++) {
        baseline.push(runCScenario(seed, codeHash, configHash));
        if (seed % 10 === 0) process.stdout.write(`baseline ${seed}/${DEFAULT_RUNS}\n`);
    }

    const seedList = baseline.map((r) => r.seed);
    writeFileSync(resolve(OUTPUT_DIR, 'seed-list.json'), JSON.stringify(seedList, null, 2));
    writeFileSync(resolve(OUTPUT_DIR, 'codeHash.txt'), codeHash);
    writeFileSync(resolve(OUTPUT_DIR, 'configHash.txt'), configHash);

    const projectileRows: Array<Record<string, unknown>> = [];
    const enemyEventRows: Array<Record<string, unknown>> = [];
    const damageRows: Array<Record<string, unknown>> = [];
    const decisionRows: Array<Record<string, unknown>> = [];

    for (const result of baseline) {
        for (const record of result.trace.records) {
            const row = eventRow(record);
            projectileRows.push(row);
            if (record.event.eventType.startsWith('enemy_')) enemyEventRows.push(row);
            if (record.event.eventType === 'enemy_damage') damageRows.push(row);
        }
        for (const decision of result.decisions.events) {
            decisionRows.push({
                runId: result.runId,
                seed: result.seed,
                codeHash,
                configHash,
                ...decision,
                candidatesJson: JSON.stringify(decision.candidates),
                scorePartsJson: JSON.stringify(decision.scoreParts),
            });
        }
    }

    writeCsv('projectile-events.csv', projectileRows);
    writeCsv('enemy-events.csv', enemyEventRows);
    writeCsv('damage-events.csv', damageRows);
    writeCsv('decisions.csv', decisionRows);

    // 快速敌人漏怪样本与反事实分支点。
    const leakSamples: Array<{
        result: RunResult;
        enemyId: number;
        timeline: EnemyTimeline;
        branchPoints: BranchPoint[];
    }> = [];

    for (const result of baseline) {
        const timelines = buildTimelines(result);
        for (const instance of Object.values(result.stats.enemyInstances)) {
            if (instance.type !== 'fast' || instance.leakTime === null) continue;
            const timeline = timelines.get(instance.enemyId);
            if (!timeline || instance.leakTime === null) continue;
            const leakTime = instance.leakTime;
            const targetDecisions = timeline.angleDecisions
                .filter((d) => d.timeSec <= leakTime)
                .sort((a, b) => b.timeSec - a.timeSec);
            const decisionAtOrBefore = (time: number) =>
                targetDecisions.find((d) => d.timeSec <= time + 1e-9) ?? targetDecisions[0];
            const angleFromDecision = (decision: ThreatDecisionTraceEvent | undefined): number => {
                if (!decision) return 135;
                const feasible = decision.candidates
                    .filter((c) => c.interceptEtaSec !== null &&
                        (decision.etaEndSec === null || c.interceptEtaSec <= decision.etaEndSec))
                    .sort((a, b) => (a.interceptEtaSec ?? Infinity) - (b.interceptEtaSec ?? Infinity));
                const closest = decision.candidates
                    .slice()
                    .sort((a, b) => a.closestDistance - b.closestDistance)[0];
                return feasible[0]?.angleDeg ?? closest?.angleDeg ?? decision.bestAngleDeg ?? 135;
            };

            const branchPoints: BranchPoint[] = [];
            if (timeline.damageEvents.length > 0) {
                const lastDamageTime = timeline.damageEvents[timeline.damageEvents.length - 1].time;
                branchPoints.push({
                    momentId: 'last-damage',
                    timeSec: lastDamageTime,
                    prescribedAngle: angleFromDecision(decisionAtOrBefore(lastDamageTime)),
                });
            } else {
                const last = targetDecisions[0];
                branchPoints.push({
                    momentId: 'last-evaluation',
                    timeSec: last?.timeSec ?? Math.max(0, leakTime - DT),
                    prescribedAngle: angleFromDecision(last),
                });
            }
            leakSamples.push({ result, enemyId: instance.enemyId, timeline, branchPoints });
        }
    }

    const classificationRows: Array<Record<string, unknown>> = [];
    const counterfactualRows: Array<Record<string, unknown>> = [];
    const determinismChecks: Array<Record<string, unknown>> = [];
    const killedAnglesByEnemy = new Map<string, Set<number>>();

    let cfCount = 0;
    let processedLeakSamples = 0;
    for (const sample of leakSamples) {
        if (processedLeakSamples >= COUNTERFACTUAL_LIMIT) break;
        processedLeakSamples++;
        const key = `${sample.result.seed}:${sample.enemyId}`;
        const killedAngles = new Set<number>();

        for (const point of sample.branchPoints) {
            // 全部 12 个候选角：保持到目标击杀/漏怪，只跑到目标结算，避免无关局尾放大成本。
            for (const angle of ANGLES) {
                const branch = runCScenario(sample.result.seed, codeHash, configHash, {
                    timeSec: point.timeSec,
                    angleDeg: angle,
                    targetEnemyId: sample.enemyId,
                    stopWhenTargetResolved: true,
                    mode: 'scan-hold-until-resolved',
                }, `cf-${sample.result.seed}-${sample.enemyId}-${point.momentId}`);
                const target = extractTargetResult(branch, sample.enemyId);
                if (target.targetKilled) killedAngles.add(angle);
                counterfactualRows.push({
                    runId: branch.runId,
                    seed: sample.result.seed,
                    enemyId: sample.enemyId,
                    momentId: point.momentId,
                    branchTimeSec: point.timeSec,
                    angleDeg: angle,
                    mode: 'scan-hold-until-resolved',
                    globalScope: 'target-resolution',
                    baselineLeakTime: sample.timeline.leakTime,
                    ...target,
                    branchApplied: branch.branchApplied,
                    branchClearedReason: branch.branchClearedReason,
                });
                cfCount++;

                if (cfCount <= 36) {
                    const repeat = runCScenario(sample.result.seed, codeHash, configHash, {
                        timeSec: point.timeSec,
                        angleDeg: angle,
                        targetEnemyId: sample.enemyId,
                        stopWhenTargetResolved: true,
                        mode: 'scan-hold-until-resolved',
                    }, `cf-repeat-${sample.result.seed}-${sample.enemyId}-${point.momentId}`);
                    const repeatTarget = extractTargetResult(repeat, sample.enemyId);
                    determinismChecks.push({
                        seed: sample.result.seed,
                        enemyId: sample.enemyId,
                        momentId: point.momentId,
                        angleDeg: angle,
                        statusMatch: branch.status === repeat.status,
                        targetKilledMatch: target.targetKilled === repeatTarget.targetKilled,
                        targetLeakedMatch: target.targetLeaked === repeatTarget.targetLeaked,
                        finalLivesMatch: branch.stats.finalLives === repeat.stats.finalLives,
                        damageMatch: target.targetDamageAmount === repeatTarget.targetDamageAmount,
                        eventCountMatch: branch.trace.records.length === repeat.trace.records.length,
                    });
                }
            }

            // B：候选角保持 0.5 秒后恢复原策略；C：保持到目标结算。均跑完整局。
            for (const mode of ['short-restore', 'long-hold-until-resolved'] as const) {
                const branch = runCScenario(sample.result.seed, codeHash, configHash, {
                    timeSec: point.timeSec,
                    angleDeg: point.prescribedAngle,
                    holdSec: mode === 'short-restore' ? COUNTERFACTUAL_HOLD_SEC : undefined,
                    targetEnemyId: mode === 'long-hold-until-resolved' ? sample.enemyId : undefined,
                    mode,
                }, `cf-${sample.result.seed}-${sample.enemyId}-${point.momentId}`);
                const target = extractTargetResult(branch, sample.enemyId);
                counterfactualRows.push({
                    runId: branch.runId,
                    seed: sample.result.seed,
                    enemyId: sample.enemyId,
                    momentId: point.momentId,
                    branchTimeSec: point.timeSec,
                    angleDeg: point.prescribedAngle,
                    mode,
                    globalScope: 'full-game',
                    baselineLeakTime: sample.timeline.leakTime,
                    baselineFinalLives: sample.result.stats.finalLives,
                    baselineTotalLeaks: Object.values(sample.result.stats.enemies).reduce((sum, item) => sum + item.leaked, 0),
                    baselineStatus: sample.result.status,
                    ...target,
                    branchApplied: branch.branchApplied,
                    branchClearedReason: branch.branchClearedReason,
                });
                cfCount++;
            }
        }
        killedAnglesByEnemy.set(key, killedAngles);

        const classification = classifyLeak(sample.timeline, sample.result, killedAngles);
        classificationRows.push({
            seed: sample.result.seed,
            enemyId: sample.enemyId,
            branchMomentsJson: JSON.stringify(sample.branchPoints),
            leakTimeSec: sample.timeline.leakTime,
            spawnTimeSec: sample.timeline.spawnTime,
            firstDamageTimeSec: sample.timeline.firstDamageTime,
            firstDamageRemainingPath: sample.timeline.firstDamageRemainingPath,
            lastDamageTimeSec: sample.timeline.lastDamageTime,
            damageAmount: sample.timeline.damageAmount,
            maxHp: sample.timeline.maxHp,
            remainingHpAtLeak: sample.timeline.remainingHpAtLeak,
            primaryReason: classification.primaryReason,
            labelsJson: JSON.stringify(classification.labels),
            evidenceJson: JSON.stringify(classification.evidence),
            counterfactualKilledAnglesJson: JSON.stringify([...killedAngles]),
        });
    }

    writeCsv('failure-classification.csv', classificationRows);
    writeCsv('counterfactual-results.csv', counterfactualRows);
    writeCsv('determinism-checks.csv', determinismChecks);

    // 汇总指标。
    const fastInstances = baseline.flatMap((r) => Object.values(r.stats.enemyInstances).filter((e) => e.type === 'fast'));
    const leakedFast = fastInstances.filter((e) => e.leakTime !== null);
    const neverDamaged = leakedFast.filter((e) => e.damageAmount <= 0);
    const damagedNotKilled = leakedFast.filter((e) => e.damageAmount > 0);
    const firstHitPaths = leakedFast.map((e) => e.firstDamageRemainingPathLength).filter((v): v is number => v !== null).sort((a, b) => a - b);
    const firstHitTimes = leakedFast.map((e) => e.firstDamageTime).filter((v): v is number => v !== null).sort((a, b) => a - b);
    const injuredKillDurations = fastInstances
        .filter((e) => e.killTime !== null && e.firstDamageTime !== null)
        .map((e) => (e.killTime ?? 0) - (e.firstDamageTime ?? 0));
    const injuredLeakDurations = leakedFast
        .filter((e) => e.firstDamageTime !== null)
        .map((e) => (e.leakTime ?? 0) - (e.firstDamageTime ?? 0));

    const primaryCounts: Record<string, number> = {};
    const labelCounts: Record<string, number> = {};
    for (const row of classificationRows) {
        primaryCounts[row.primaryReason as string] = (primaryCounts[row.primaryReason as string] ?? 0) + 1;
        for (const label of JSON.parse(row.labelsJson as string) as string[]) {
            labelCounts[label] = (labelCounts[label] ?? 0) + 1;
        }
    }

    const fullCf = counterfactualRows.filter((r) => r.globalScope === 'full-game');
    const shortCf = fullCf.filter((r) => r.mode === 'short-restore');
    const longCf = fullCf.filter((r) => r.mode === 'long-hold-until-resolved');
    const aggregateCf = (rows: Array<Record<string, unknown>>) => ({
        runs: rows.length,
        targetKilled: rows.filter((r) => r.targetKilled).length,
        targetLeaked: rows.filter((r) => r.targetLeaked).length,
        avgFinalLives: mean(rows.map((r) => Number(r.finalLives))),
        avgLeaks: mean(rows.map((r) => Number(r.totalLeaks))),
        wins: rows.filter((r) => r.status === 'won').length,
        winRate: rows.filter((r) => r.status === 'won').length / Math.max(1, rows.length),
        avgDeltaLivesVsBaseline: mean(rows.map((r) => Number(r.finalLives) - Number(r.baselineFinalLives))),
        avgDeltaLeaksVsBaseline: mean(rows.map((r) => Number(r.totalLeaks) - Number(r.baselineTotalLeaks))),
    });

    const angleSwitchRows: Array<Record<string, unknown>> = [];
    for (const result of baseline) {
        const applied = result.decisions.events
            .filter((d) => d.action === 'applied' && d.angleChanged)
            .sort((a, b) => a.timeSec - b.timeSec);
        for (let i = 0; i < applied.length; i++) {
            const current = applied[i];
            const nextTime = applied[i + 1]?.timeSec ?? Infinity;
            const after = result.trace.records.filter((r) => {
                if (r.event.eventType !== 'enemy_damage') return false;
                return r.event.timeSec >= current.timeSec && r.event.timeSec < nextTime;
            });
            const before = result.trace.records.filter((r) => {
                if (r.event.eventType !== 'enemy_damage') return false;
                return r.event.timeSec >= (applied[i - 1]?.timeSec ?? 0) && r.event.timeSec < current.timeSec;
            });
            angleSwitchRows.push({
                seed: result.seed,
                timeSec: current.timeSec,
                fromAngle: current.currentAngleDeg,
                toAngle: current.bestAngleDeg,
                targetEnemyId: current.targetEnemyId,
                beforeDamage: before.reduce((s, r) => s + (r.event.eventType === 'enemy_damage' ? r.event.damageAmount : 0), 0),
                afterDamage: after.reduce((s, r) => s + (r.event.eventType === 'enemy_damage' ? r.event.damageAmount : 0), 0),
                afterDamageEvents: after.length,
                afterDirectHits: after.filter((r) => r.event.eventType === 'enemy_damage' && r.event.damageSource === 'direct').length,
            });
        }
    }
    writeCsv('angle-switch-damage.csv', angleSwitchRows);

    const summary = {
        generatedAt,
        command: 'npm run sim:attribution',
        codeHash,
        configHash,
        params,
        deterministicReplay: {
            checks: determinismChecks.length,
            allMatch: determinismChecks.every((r) => r.statusMatch && r.targetKilledMatch && r.targetLeakedMatch && r.finalLivesMatch && r.damageMatch && r.eventCountMatch),
        },
        baseline: {
            runs: baseline.length,
            wins: baseline.filter((r) => r.stats.status === 'won').length,
            avgFinalLives: mean(baseline.map((r) => r.stats.finalLives)),
            avgLeaks: mean(baseline.map((r) => Object.values(r.stats.enemies).reduce((s, e) => s + e.leaked, 0))),
            fastSpawned: fastInstances.length,
            fastKilled: fastInstances.filter((e) => e.killTime !== null).length,
            fastLeaked: leakedFast.length,
            neverDamaged: neverDamaged.length,
            damagedButNotKilled: damagedNotKilled.length,
        },
        firstHit: {
            sampleCount: firstHitPaths.length,
            avgRemainingPath: mean(firstHitPaths),
            medianRemainingPath: quantile(firstHitPaths, 0.5),
            p25RemainingPath: quantile(firstHitPaths, 0.25),
            p75RemainingPath: quantile(firstHitPaths, 0.75),
            avgTime: mean(firstHitTimes),
            medianTime: quantile(firstHitTimes, 0.5),
        },
        injuryDurations: {
            killAfterFirstHit: {
                sampleCount: injuredKillDurations.length,
                avgSec: mean(injuredKillDurations),
                medianSec: quantile(injuredKillDurations.sort((a, b) => a - b), 0.5),
            },
            leakAfterFirstHit: {
                sampleCount: injuredLeakDurations.length,
                avgSec: mean(injuredLeakDurations),
                medianSec: quantile(injuredLeakDurations.sort((a, b) => a - b), 0.5),
            },
        },
        failureClassification: {
            uniqueLeakedEnemies: classificationRows.length,
            primaryCounts,
            multiLabelCounts: labelCounts,
            thresholdNote: `first-hit-late uses remainingPath<=${LATE_FIRST_HIT_REMAINING_PATH_PX}px OR first-hit-to-leak<=${LATE_FIRST_HIT_SEC_BEFORE_LEAK}s; this is an analysis threshold, not game parameter.`,
        },
        angleSwitch: {
            changes: angleSwitchRows.length,
            avgBeforeDamage: mean(angleSwitchRows.map((r) => Number(r.beforeDamage))),
            avgAfterDamage: mean(angleSwitchRows.map((r) => Number(r.afterDamage))),
            zeroAfterDamageChanges: angleSwitchRows.filter((r) => Number(r.afterDamage) === 0).length,
        },
        counterfactual: {
            leakSamples: leakSamples.length,
            angleScanRuns: counterfactualRows.filter((r) => r.mode === 'scan-hold-until-resolved').length,
            fullGameBranches: fullCf.length,
            scanKilledTargetCount: counterfactualRows.filter((r) => r.mode === 'scan-hold-until-resolved' && r.targetKilled).length,
            uniqueEnemiesWithAtLeastOneKillingAngle: killedAnglesByEnemy.size
                ? [...killedAnglesByEnemy.values()].filter((set) => set.size > 0).length
                : 0,
            shortRestore: aggregateCf(shortCf),
            longHold: aggregateCf(longCf),
            note: 'B/C full-game branches are paired interventions per leaked enemy; branch-level averages are not independent seed-level estimates. Angle scan stops at target resolution and does not claim full-game win impact.',
        },
        eventCounts: {
            projectile: projectileRows.length,
            enemy: enemyEventRows.length,
            damage: damageRows.length,
            decisions: decisionRows.length,
            counterfactual: counterfactualRows.length,
        },
        limitations: [
            '未做完整内存/闭包快照克隆；使用同种子、同 RNG 流、同固定步长和原始 C 决策前缀重放到分支时刻，并对少量分支做重复确定性校验。',
            '事件不能证明某颗无目标碰撞的子弹原本“瞄准”哪个敌人；阻挡/寿命/反弹分类采用保守的同子弹、同时间窗关联，可能是间接证据。',
            '反事实只改变镜面角度与保持策略，不改变敌人、血量、速度、路径、炮塔、技能、随机流或正式 C 评分；分支后技能抽取和选择可能随清场时间变化，这是真实进程差异。',
            '离线选择的候选角只用于诊断；C 组在线评分和选择逻辑未修改。',
        ],
    };

    writeFileSync(resolve(OUTPUT_DIR, 'summary.json'), JSON.stringify(summary, null, 2));
    writeFileSync(resolve(OUTPUT_DIR, 'raw-runs.json'), JSON.stringify({
        generatedAt,
        codeHash,
        configHash,
        runs: baseline.map((r) => ({
            runId: r.runId,
            seed: r.seed,
            status: r.status,
            wallClockSec: r.wallClockSec,
            stats: r.stats,
        })),
    }, null, 2));

    process.stdout.write(`DONE: ${baseline.length} baseline runs, ${counterfactualRows.length} counterfactual rows, ${classificationRows.length} leaks\n`);
    process.stdout.write(`OUTPUT: ${OUTPUT_DIR}\n`);
}

if (require.main === module) {
    void main();
}
