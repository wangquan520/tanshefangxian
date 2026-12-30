/**
 * 威胁优先级拦截策略无头实验入口。
 *
 * 运行：
 *   npm run build:test
 *   npm run sim:threat
 *
 * 可选：
 *   EXPERIMENT_RUNS=100
 *   EXPERIMENT_DT=0.05
 *
 * 结果目录：docs/gameplay/simulation-results/20261228-threat-strategy/
 * 本脚本只新增实验策略和统计，不修改正式关卡、数值、技能、UI、结算或存档。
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
    type EnemyInstanceStats,
    type PathSegmentId,
    type ThreatStrategyId,
} from '../assets/scripts/battle/BattleStats';
import { DEFAULT_BATTLEFIELD } from '../assets/scripts/battle/BattlefieldConfig';
import { createSeededRng } from '../assets/scripts/battle/MirrorLayoutExperiment';
import { chooseSkill } from '../assets/scripts/battle/AngleStrategyExperiment';
import {
    ORACLE_ANGLE_STEP_DEG,
    ORACLE_DECISION_INTERVAL_SEC,
    ORACLE_MIN_ANGLE_INTERVAL_SEC,
    THREAT_DECISION_INTERVAL_SEC,
    THREAT_MIN_ANGLE_INTERVAL_SEC,
    THREAT_STRATEGY_PARAMETERS,
    ThreatController,
} from '../assets/scripts/battle/ThreatStrategyExperiment';
import { applyUpgradesToConfig } from '../assets/scripts/progression/UpgradeManager';
import type { EnemyType } from '../assets/scripts/core/ConfigManager';

const LEVEL = 1;
const DEFAULT_RUNS = 100;
const DEFAULT_DT = 0.05;
const MAX_SIM_WALL_SEC = 600;
const OUTPUT_DIR = resolve(__dirname, '..', '..', 'docs/gameplay/simulation-results/20261228-threat-strategy');
const SEGMENTS: PathSegmentId[] = ['S1', 'S2', 'S3', 'S4'];
const ENEMY_TYPES: EnemyType[] = ['normal', 'fast', 'tank', 'boss'];

interface GroupSpec {
    groupId: string;
    label: string;
    strategy: ThreatStrategyId;
}

interface RunRecord {
    runId: string;
    groupId: string;
    label: string;
    strategy: ThreatStrategyId;
    seed: number;
    codeHash: string;
    configHash: string;
    stats: BattleStats;
}

interface FastEnemyAggregate {
    spawned: number;
    killed: number;
    leaked: number;
    leakRate: number;
    killRate: number;
    avgKillTimeSec: number | null;
    firstDamagedCount: number;
    avgFirstHitRemainingPath: number | null;
    avgKillRemainingPath: number | null;
    killRemainingSamples: number;
    leakNeverDamaged: number;
    leakDamagedButNotKilled: number;
    leakLastEvaluationInfeasible: number;
    leakLastEvaluationFeasible: number;
    leakNoEvaluation: number;
    leakReasonCounts: Record<string, number>;
}

interface AngleOperationAggregate {
    changes: number;
    avgChangesPerRun: number;
    totalDirectHitsAttributed: number;
    totalDamageAttributed: number;
    totalDerivativeDamageAttributed: number;
    avgDirectHitsPerChange: number;
    avgDamagePerChange: number;
    firstHitDelaySamples: number;
    avgFirstHitDelaySec: number | null;
    zeroDirectHitChanges: number;
    zeroDamageChanges: number;
}

interface GroupAggregate {
    groupId: string;
    label: string;
    strategy: ThreatStrategyId;
    runs: number;
    wins: number;
    losses: number;
    timeouts: number;
    winRate: number;
    winRateCi95: [number, number];
    avgFinalLives: number;
    avgLeaks: number;
    avgKills: number;
    avgTotalDamage: number;
    avgHitBulletRate: number;
    avgDirectDamageEvents: number;
    avgReflectionEvents: number;
    avgSecondReflectionEvents: number;
    avgConsecutiveReflectionEvents: number;
    avgBattleTimeSec: number;
    avgWinTimeSec: number | null;
    avgEndWave: number;
    waveCompletion: Array<{
        wave: number;
        enteredRuns: number;
        survivedRuns: number;
        survivalRate: number;
        avgEndLives: number;
        avgLeaks: number;
        avgKills: number;
    }>;
    enemies: Record<EnemyType, {
        spawned: number;
        killed: number;
        leaked: number;
        remaining: number;
        leakRate: number;
        killRate: number;
        avgKillTimeSec: number | null;
        bossKilled: number;
        damageAmount: number;
    }>;
    fast: FastEnemyAggregate;
    angleOperations: AngleOperationAggregate;
    decisionActions: Record<string, number>;
    targetTypes: Record<string, number>;
    skillChoices: number;
    skillTriggers: Record<string, number>;
    skillAffected: Record<string, number>;
    damageBySource: { direct: number; explosion: number; chain: number };
    anomalies: number;
}

function mean(values: number[]): number {
    return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

function rate(numerator: number, denominator: number): number {
    return denominator > 0 ? numerator / denominator : 0;
}

function wilsonCi(k: number, n: number, z = 1.96): [number, number] {
    if (n === 0) return [0, 0];
    const p = k / n;
    const denom = 1 + z * z / n;
    const center = (p + z * z / (2 * n)) / denom;
    const half = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / denom;
    return [Math.max(0, center - half), Math.min(1, center + half)];
}

function hashObject(value: unknown): string {
    return createHash('sha256')
        .update(JSON.stringify(value, (_key, item) => (typeof item === 'function' ? '[function]' : item)))
        .digest('hex');
}

const CODE_FILES = [
    'assets/scripts/battle/BattleSimulation.ts',
    'assets/scripts/battle/BattleStats.ts',
    'assets/scripts/battle/PathGeometry.ts',
    'assets/scripts/battle/ThreatStrategyExperiment.ts',
    'assets/scripts/battle/AngleStrategyExperiment.ts',
    'assets/scripts/battle/MirrorLayoutExperiment.ts',
    'assets/scripts/core/ConfigManager.ts',
    'assets/scripts/progression/UpgradeManager.ts',
    'tests/runThreatStrategyExperiment.ts',
];

function computeCodeHash(): string {
    const hash = createHash('sha256');
    for (const file of CODE_FILES) {
        hash.update(file);
        hash.update(readFileSync(resolve(__dirname, '..', '..', file)));
    }
    return hash.digest('hex');
}

function streamSeed(seed: number, salt: number): number {
    return (seed ^ salt) >>> 0;
}

const GROUPS: GroupSpec[] = [
    { groupId: 'A-fixed135-priority', label: 'A 固定135° + 统一技能优先级', strategy: 'fixed135' },
    { groupId: 'B-segment-priority', label: 'B 现有路径段策略 + 统一技能优先级', strategy: 'segment' },
    { groupId: 'C-threat-priority', label: 'C 威胁优先级拦截 + 统一技能优先级', strategy: 'threat' },
    { groupId: 'D-oracle-priority', label: 'D 已出生敌人轨迹理想上限（诊断） + 统一技能优先级', strategy: 'oracle' },
];

function runOne(group: GroupSpec, seed: number, codeHash: string, configHash: string): RunRecord {
    const bus = new EventBus();
    const collector = new BattleStatsCollector(bus, {
        layout: 'C',
        seed,
        level: LEVEL,
        maxLives: 5,
    });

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
    });
    sim.setExperimentalMirrorPosition(0, 0, 135);

    const controller = new ThreatController(sim, collector, {
        strategy: group.strategy,
        path: DEFAULT_BATTLEFIELD.enemyPath,
        decisionIntervalSec: group.strategy === 'oracle' ? ORACLE_DECISION_INTERVAL_SEC : THREAT_DECISION_INTERVAL_SEC,
        minAngleIntervalSec: group.strategy === 'oracle' ? ORACLE_MIN_ANGLE_INTERVAL_SEC : THREAT_MIN_ANGLE_INTERVAL_SEC,
        angleStepDeg: ORACLE_ANGLE_STEP_DEG,
    });

    let wallClockSec = 0;
    let status: BattleStats['status'] = 'unknown';
    while (sim.phase !== 'won' && sim.phase !== 'lost' && wallClockSec < MAX_SIM_WALL_SEC) {
        if (sim.phase === 'skill_select') {
            const choices = sim.getPendingSkillChoices();
            collector.recordSkillChoices(sim.waveIndex, choices.map((choice) => choice.id));
            if (choices.length === 0) {
                sim.update(DEFAULT_DT);
                wallClockSec += DEFAULT_DT;
            } else {
                const chosen = chooseSkill(choices, 'priority', skillChoiceRng);
                if (!chosen || !sim.applySkill(chosen.id)) {
                    throw new Error(`failed to apply skill ${chosen?.id ?? '<none>'} at wave ${sim.waveIndex}`);
                }
            }
        } else {
            controller.tick();
            sim.update(DEFAULT_DT);
            wallClockSec += DEFAULT_DT;
        }
    }

    if (wallClockSec >= MAX_SIM_WALL_SEC && sim.phase !== 'won' && sim.phase !== 'lost') {
        status = 'timeout';
        collector.stats.anomalies.push(`simulation timed out after ${MAX_SIM_WALL_SEC}s`);
    } else if (sim.phase === 'won') {
        status = 'won';
    } else if (sim.phase === 'lost') {
        status = 'lost';
    }

    const stats = collector.finish({
        wallClockSec,
        activeCombatSec: sim.getBattleTime(),
        status,
    });

    return {
        runId: `${group.groupId}-seed-${seed}`,
        groupId: group.groupId,
        label: group.label,
        strategy: group.strategy,
        seed,
        codeHash,
        configHash,
        stats,
    };
}

function aggregateFast(instances: EnemyInstanceStats[]): FastEnemyAggregate {
    const fast = instances.filter((item) => item.type === 'fast');
    const killed = fast.filter((item) => item.killTime !== null);
    const leaked = fast.filter((item) => item.leakTime !== null);
    const firstDamaged = fast.filter((item) => item.firstDamageRemainingPathLength !== null);
    const killRemaining = killed
        .map((item) => item.killRemainingPathLength)
        .filter((value): value is number => value !== null);

    const reasonCounts: Record<string, number> = {
        never_damaged: 0,
        damaged_but_not_killed: 0,
        last_evaluation_infeasible: 0,
        last_evaluation_feasible: 0,
        no_evaluation: 0,
    };

    for (const enemy of leaked) {
        if (enemy.damageAmount <= 0) reasonCounts.never_damaged++;
        else reasonCounts.damaged_but_not_killed++;

        if (!enemy.latestEvaluation) {
            reasonCounts.no_evaluation++;
        } else if (!enemy.latestEvaluation.feasible) {
            reasonCounts.last_evaluation_infeasible++;
        } else {
            reasonCounts.last_evaluation_feasible++;
        }
    }

    return {
        spawned: fast.length,
        killed: killed.length,
        leaked: leaked.length,
        leakRate: rate(leaked.length, fast.length),
        killRate: rate(killed.length, fast.length),
        avgKillTimeSec: killed.length
            ? mean(killed.map((item) => (item.killTime ?? 0) - item.spawnTime))
            : null,
        firstDamagedCount: firstDamaged.length,
        avgFirstHitRemainingPath: firstDamaged.length
            ? mean(firstDamaged.map((item) => item.firstDamageRemainingPathLength ?? 0))
            : null,
        avgKillRemainingPath: killRemaining.length ? mean(killRemaining) : null,
        killRemainingSamples: killRemaining.length,
        leakNeverDamaged: reasonCounts.never_damaged,
        leakDamagedButNotKilled: reasonCounts.damaged_but_not_killed,
        leakLastEvaluationInfeasible: reasonCounts.last_evaluation_infeasible,
        leakLastEvaluationFeasible: reasonCounts.last_evaluation_feasible,
        leakNoEvaluation: reasonCounts.no_evaluation,
        leakReasonCounts: reasonCounts,
    };
}

function aggregateAngleOperations(records: RunRecord[]): AngleOperationAggregate {
    const controls = records.flatMap((record) => record.stats.controls.filter((control) => control.type === 'angle'));
    const firstDelays = controls
        .map((control) => control.firstDirectHitDelaySec)
        .filter((value): value is number => value !== null && value !== undefined);
    const zeroDirect = controls.filter((control) => (control.directHitCount ?? 0) === 0).length;
    const zeroDamage = controls.filter((control) =>
        (control.damageAmount ?? 0) === 0 && (control.derivativeDamageAmount ?? 0) === 0,
    ).length;

    return {
        changes: controls.length,
        avgChangesPerRun: rate(controls.length, records.length),
        totalDirectHitsAttributed: controls.reduce((sum, control) => sum + (control.directHitCount ?? 0), 0),
        totalDamageAttributed: controls.reduce((sum, control) => sum + (control.damageAmount ?? 0), 0),
        totalDerivativeDamageAttributed: controls.reduce((sum, control) => sum + (control.derivativeDamageAmount ?? 0), 0),
        avgDirectHitsPerChange: rate(
            controls.reduce((sum, control) => sum + (control.directHitCount ?? 0), 0),
            controls.length,
        ),
        avgDamagePerChange: rate(
            controls.reduce((sum, control) => sum + (control.damageAmount ?? 0), 0),
            controls.length,
        ),
        firstHitDelaySamples: firstDelays.length,
        avgFirstHitDelaySec: firstDelays.length ? mean(firstDelays) : null,
        zeroDirectHitChanges: zeroDirect,
        zeroDamageChanges: zeroDamage,
    };
}

function aggregateGroup(group: GroupSpec, records: RunRecord[]): GroupAggregate {
    const runs = records.length;
    const wins = records.filter((record) => record.stats.status === 'won').length;
    const losses = records.filter((record) => record.stats.status === 'lost').length;
    const timeouts = records.filter((record) => record.stats.status === 'timeout').length;
    const winTimes = records
        .filter((record) => record.stats.status === 'won')
        .map((record) => record.stats.activeCombatSec);

    const enemies = {} as GroupAggregate['enemies'];
    for (const type of ENEMY_TYPES) {
        const spawned = records.reduce((sum, record) => sum + record.stats.enemies[type].spawned, 0);
        const killed = records.reduce((sum, record) => sum + record.stats.enemies[type].killed, 0);
        const leaked = records.reduce((sum, record) => sum + record.stats.enemies[type].leaked, 0);
        const remaining = records.reduce((sum, record) => sum + record.stats.enemies[type].remaining, 0);
        const killTimeSum = records.reduce((sum, record) => sum + record.stats.enemies[type].killTimeSumSec, 0);
        const killTimeCount = records.reduce((sum, record) => sum + record.stats.enemies[type].killTimeCount, 0);
        const bossKilled = records.reduce((sum, record) => sum + record.stats.enemies[type].bossKilled, 0);
        const damageAmount = records.reduce((sum, record) => sum + record.stats.damage.amountByEnemyType[type], 0);
        enemies[type] = {
            spawned,
            killed,
            leaked,
            remaining,
            leakRate: rate(leaked, spawned),
            killRate: rate(killed, spawned),
            avgKillTimeSec: killTimeCount ? killTimeSum / killTimeCount : null,
            bossKilled,
            damageAmount,
        };
    }

    const waveMap = new Map<number, {
        entered: number;
        survived: number;
        ends: number[];
        leaks: number[];
        kills: number[];
    }>();
    for (const record of records) {
        for (const wave of record.stats.waves) {
            let item = waveMap.get(wave.wave);
            if (!item) {
                item = { entered: 0, survived: 0, ends: [], leaks: [], kills: [] };
                waveMap.set(wave.wave, item);
            }
            item.entered++;
            item.ends.push(wave.endLives);
            item.leaks.push(wave.leaked);
            item.kills.push(wave.killed);
            if (wave.endLives > 0) item.survived++;
        }
    }
    const waveCompletion = [...waveMap.entries()].sort(([a], [b]) => a - b).map(([wave, item]) => ({
        wave,
        enteredRuns: item.entered,
        survivedRuns: item.survived,
        survivalRate: rate(item.survived, item.entered),
        avgEndLives: mean(item.ends),
        avgLeaks: mean(item.leaks),
        avgKills: mean(item.kills),
    }));

    const decisionActions: Record<string, number> = {};
    const targetTypes: Record<string, number> = {};
    for (const record of records) {
        for (const decision of record.stats.decisions) {
            decisionActions[decision.action] = (decisionActions[decision.action] ?? 0) + 1;
            if (decision.targetEnemyType) {
                targetTypes[decision.targetEnemyType] = (targetTypes[decision.targetEnemyType] ?? 0) + 1;
            }
        }
    }

    const skillTriggers: Record<string, number> = {};
    const skillAffected: Record<string, number> = {};
    let skillChoices = 0;
    for (const record of records) {
        skillChoices += record.stats.skills.choices.length;
        for (const [id, count] of Object.entries(record.stats.skills.triggerExecutions)) {
            skillTriggers[id] = (skillTriggers[id] ?? 0) + count;
        }
        for (const [id, count] of Object.entries(record.stats.skills.affectedCounts)) {
            skillAffected[id] = (skillAffected[id] ?? 0) + count;
        }
    }

    const totalBullets = records.reduce((sum, record) => sum + record.stats.bullet.totalSpawned, 0);
    const hitBullets = records.reduce((sum, record) => sum + record.stats.bullet.distinctHitBullets, 0);

    return {
        groupId: group.groupId,
        label: group.label,
        strategy: group.strategy,
        runs,
        wins,
        losses,
        timeouts,
        winRate: rate(wins, runs),
        winRateCi95: wilsonCi(wins, runs),
        avgFinalLives: mean(records.map((record) => record.stats.finalLives)),
        avgLeaks: mean(records.map((record) =>
            ENEMY_TYPES.reduce((sum, type) => sum + record.stats.enemies[type].leaked, 0),
        )),
        avgKills: mean(records.map((record) => record.stats.killCount)),
        avgTotalDamage: mean(records.map((record) => record.stats.damage.total)),
        avgHitBulletRate: rate(hitBullets, totalBullets),
        avgDirectDamageEvents: mean(records.map((record) => record.stats.damage.direct)),
        avgReflectionEvents: mean(records.map((record) => record.stats.bullet.reflectionEvents)),
        avgSecondReflectionEvents: mean(records.map((record) => record.stats.bullet.secondOrLaterReflectionEvents)),
        avgConsecutiveReflectionEvents: mean(records.map((record) => record.stats.bullet.consecutiveReflectionEvents)),
        avgBattleTimeSec: mean(records.map((record) => record.stats.activeCombatSec)),
        avgWinTimeSec: winTimes.length ? mean(winTimes) : null,
        avgEndWave: mean(records.map((record) => record.stats.endWave)),
        waveCompletion,
        enemies,
        fast: aggregateFast(records.flatMap((record) => Object.values(record.stats.enemyInstances))),
        angleOperations: aggregateAngleOperations(records),
        decisionActions,
        targetTypes,
        skillChoices,
        skillTriggers,
        skillAffected,
        damageBySource: {
            direct: records.reduce((sum, record) => sum + record.stats.damage.amountBySource.direct, 0),
            explosion: records.reduce((sum, record) => sum + record.stats.damage.amountBySource.explosion, 0),
            chain: records.reduce((sum, record) => sum + record.stats.damage.amountBySource.chain, 0),
        },
        anomalies: records.reduce((sum, record) => sum + record.stats.anomalies.length, 0),
    };
}

function csvEscape(value: unknown): string {
    const text = value === null || value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
    return `"${text.replace(/"/g, '""')}"`;
}

function toCsv(rows: Array<Record<string, unknown>>): string {
    if (rows.length === 0) return '';
    const headers = Object.keys(rows[0]);
    return [
        headers.join(','),
        ...rows.map((row) => headers.map((header) => csvEscape(row[header])).join(',')),
    ].join('\n');
}

function runCsv(records: RunRecord[]): string {
    return toCsv(records.map((record) => ({
        runId: record.runId,
        groupId: record.groupId,
        strategy: record.strategy,
        seed: record.seed,
        status: record.stats.status,
        endWave: record.stats.endWave,
        finalLives: record.stats.finalLives,
        kills: record.stats.killCount,
        leaks: ENEMY_TYPES.reduce((sum, type) => sum + record.stats.enemies[type].leaked, 0),
        damage: record.stats.damage.total,
        totalSpawnedBullets: record.stats.bullet.totalSpawned,
        distinctHitBullets: record.stats.bullet.distinctHitBullets,
        reflections: record.stats.bullet.reflectionEvents,
        secondReflections: record.stats.bullet.secondOrLaterReflectionEvents,
        consecutiveReflections: record.stats.bullet.consecutiveReflectionEvents,
        angleChanges: record.stats.controls.filter((c) => c.type === 'angle').length,
        battleTimeSec: record.stats.activeCombatSec,
        codeHash: record.codeHash,
        configHash: record.configHash,
    })));
}

function decisionsCsv(records: RunRecord[]): string {
    const rows = records.flatMap((record) => record.stats.decisions.map((decision) => ({
        runId: record.runId,
        groupId: record.groupId,
        seed: record.seed,
        ...decision,
        scoreParts: decision.scoreParts ? JSON.stringify(decision.scoreParts) : '',
    })));
    return toCsv(rows);
}

function enemyInstancesCsv(records: RunRecord[]): string {
    const rows = records.flatMap((record) => Object.values(record.stats.enemyInstances).map((enemy) => ({
        runId: record.runId,
        groupId: record.groupId,
        seed: record.seed,
        ...enemy,
        latestEvaluation: enemy.latestEvaluation ? JSON.stringify(enemy.latestEvaluation) : '',
    })));
    return toCsv(rows);
}

function main(): void {
    const runsPerGroup = Number(process.env.EXPERIMENT_RUNS ?? DEFAULT_RUNS);
    const dt = Number(process.env.EXPERIMENT_DT ?? DEFAULT_DT);
    if (!Number.isFinite(runsPerGroup) || runsPerGroup <= 0 || !Number.isFinite(dt) || dt <= 0) {
        throw new Error('EXPERIMENT_RUNS and EXPERIMENT_DT must be positive numbers');
    }

    mkdirSync(OUTPUT_DIR, { recursive: true });
    const generatedAt = new Date().toISOString();
    const codeHash = computeCodeHash();
    const params = {
        level: LEVEL,
        runsPerGroup,
        dt,
        maxSimWallSec: MAX_SIM_WALL_SEC,
        seedRange: [1, runsPerGroup],
        rng: 'mulberry32',
        enemySpawnRandom: 'deterministic-level-schedule',
        streamSeeds: {
            crit: 'seed ^ 0xc717',
            skillDraw: 'seed ^ 0x5111',
            skillChoice: 'seed ^ 0xc401ce',
        },
        skillPolicy: 'priority',
        skillPriority: [
            'split_bullet', 'explosive_bullet', 'chain_lightning', 'pierce_bullet',
            'bounce_up', 'reflect_damage', 'strong_bullet', 'crit_up', 'multi_shot', 'boomerang',
        ],
        centralMirror: { x: 0, y: 0, initialAngleDeg: 135 },
        strategyParameters: THREAT_STRATEGY_PARAMETERS,
        geometry: DEFAULT_BATTLEFIELD,
        gameConfig: GameConfig,
    };
    const configHash = hashObject(params);

    const allRuns: RunRecord[] = [];
    const groups: GroupAggregate[] = [];
    const started = Date.now();

    for (const group of GROUPS) {
        const groupRuns: RunRecord[] = [];
        for (let seed = 1; seed <= runsPerGroup; seed++) {
            const record = runOne(group, seed, codeHash, configHash);
            groupRuns.push(record);
            allRuns.push(record);
        }
        const aggregate = aggregateGroup(group, groupRuns);
        groups.push(aggregate);
        process.stdout.write(
            `[${group.groupId}] wins=${aggregate.wins}/${aggregate.runs}, ` +
            `lives=${aggregate.avgFinalLives.toFixed(2)}, leaks=${aggregate.avgLeaks.toFixed(2)}, ` +
            `fastLeak=${aggregate.fast.leaked}, kills=${aggregate.avgKills.toFixed(2)}\n`,
        );
    }

    writeFileSync(resolve(OUTPUT_DIR, 'summary.json'), JSON.stringify({
        generatedAt,
        command: 'npm run sim:threat',
        codeHash,
        configHash,
        params,
        totalRuns: allRuns.length,
        groups,
    }, null, 2));
    writeFileSync(resolve(OUTPUT_DIR, 'raw-runs.json'), JSON.stringify({
        generatedAt,
        codeHash,
        configHash,
        runs: allRuns,
    }, null, 2));
    writeFileSync(resolve(OUTPUT_DIR, 'runs.csv'), runCsv(allRuns));
    writeFileSync(resolve(OUTPUT_DIR, 'decisions.csv'), decisionsCsv(allRuns));
    writeFileSync(resolve(OUTPUT_DIR, 'enemy-instances.csv'), enemyInstancesCsv(allRuns));

    for (const group of groups) {
        writeFileSync(
            resolve(OUTPUT_DIR, `summary-${group.strategy}.json`),
            JSON.stringify(group, null, 2),
        );
        const groupRuns = allRuns.filter((run) => run.groupId === group.groupId);
        writeFileSync(resolve(OUTPUT_DIR, `runs-${group.strategy}.csv`), runCsv(groupRuns));
        writeFileSync(resolve(OUTPUT_DIR, `decisions-${group.strategy}.csv`), decisionsCsv(groupRuns));
        writeFileSync(resolve(OUTPUT_DIR, `enemy-instances-${group.strategy}.csv`), enemyInstancesCsv(groupRuns));
    }

    process.stdout.write(`ALL DONE: ${allRuns.length} runs in ${((Date.now() - started) / 1000).toFixed(1)}s -> ${OUTPUT_DIR}\n`);
}

main();
