/**
 * 自动化战斗模拟与镜面布局实验入口。
 *
 * 运行：
 *   npm run build:test
 *   node .test-build/tests/runBattleSimulationExperiment.js
 *
 * 可选环境变量：
 *   EXPERIMENT_RUNS=100  每组种子数（默认 100）
 *   EXPERIMENT_DT=0.05   固定步长（秒，默认 0.05）
 *
 * 本脚本只使用无头 BattleSimulation，不启动 Cocos/浏览器，不修改默认战场。
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { EventBus } from '../assets/scripts/core/EventManager';
import { BattleSimulation } from '../assets/scripts/battle/BattleSimulation';
import { BattleStatsCollector, type BattleStats, type LayoutId, type PathSegmentId } from '../assets/scripts/battle/BattleStats';
import {
    computeSlotGeometry,
    createExperimentBattlefield,
    createMirrorSlots,
    createSeededRng,
    validateSlot,
    type MirrorSlot,
    type SlotGeometry,
} from '../assets/scripts/battle/MirrorLayoutExperiment';
import { applyUpgradesToConfig } from '../assets/scripts/progression/UpgradeManager';
import type { EnemyType } from '../assets/scripts/core/ConfigManager';

const LEVEL = 1;
const DEFAULT_RUNS = 100;
const DEFAULT_DT = 0.05;
const MAX_SIM_WALL_SEC = 600;
const SEGMENTS: PathSegmentId[] = ['S1', 'S2', 'S3', 'S4'];
const ENEMY_TYPES: EnemyType[] = ['normal', 'fast', 'tank', 'boss'];

interface RunOptions {
    layout: LayoutId;
    slot: MirrorSlot;
    seed: number;
    dt: number;
}

interface AggregatedEnemyType {
    spawned: number;
    killed: number;
    leaked: number;
    remaining: number;
    killRate: number;
    leakRate: number;
    avgKillTimeSec: number | null;
    bossKilled: number;
}

interface AggregatedSegment {
    damageEvents: number;
    kills: number;
    avgDamageEventsPerRun: number;
    avgKillsPerRun: number;
}

interface AggregatedWave {
    wave: number;
    runs: number;
    avgEndLives: number;
    avgLeaks: number;
    avgKills: number;
}

interface LayoutAggregate {
    layout: LayoutId;
    label: string;
    runs: number;
    winRate: number;
    avgFinalLives: number;
    avgLeaks: number;
    avgKills: number;
    avgKillCount: number;
    avgHitBulletRate: number;
    avgDirectHitEventsPerBullet: number;
    avgCritHits: number;
    avgPierceHits: number;
    avgSplitDamageEvents: number;
    avgExplosionDamageEvents: number;
    avgChainDamageEvents: number;
    avgReflectionEvents: number;
    avgSecondOrLaterReflectionEvents: number;
    avgBulletsWithAtLeastTwoReflections: number;
    avgWinTimeSec: number | null;
    wins: number;
    losses: number;
    timeouts: number;
    avgActiveCombatSec: number;
    enemies: Record<EnemyType, AggregatedEnemyType>;
    segments: Record<PathSegmentId, AggregatedSegment>;
    waves: AggregatedWave[];
    skillTriggerExecutions: Record<string, number>;
    skillTriggerAffected: Record<string, number>;
    choiceCount: number;
    anomalies: number;
}

interface ExperimentOutput {
    generatedAt: string;
    command: string;
    level: number;
    runsPerLayout: number;
    dt: number;
    maxSimWallSec: number;
    seedRange: [number, number];
    rng: 'mulberry32';
    skillPolicy: 'fixed-first-offered';
    mirrorAngleDeg: number;
    geometry: SlotGeometry;
    slots: MirrorSlot[];
    validation: Array<{ layout: LayoutId; valid: boolean; errors: string[] }>;
    determinism: Array<{ layout: LayoutId; seed: number; identical: boolean }>;
    aggregates: LayoutAggregate[];
    runs: BattleStats[];
}

function mean(values: number[]): number {
    if (values.length === 0) {
        return 0;
    }
    return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function safeRate(numerator: number, denominator: number): number {
    return denominator > 0 ? numerator / denominator : 0;
}

function runOne(options: RunOptions): BattleStats {
    const bus = new EventBus();
    const collector = new BattleStatsCollector(bus, {
        layout: options.layout,
        seed: options.seed,
        level: LEVEL,
        maxLives: 5,
    });

    const battlefield = createExperimentBattlefield(options.slot);
    const sim = new BattleSimulation({
        level: LEVEL,
        derived: applyUpgradesToConfig({}),
        rng: createSeededRng(options.seed),
        bus,
        battlefield,
        stats: collector,
    });

    let wallClockSec = 0;
    let activeCombatSec = 0;
    let status: BattleStats['status'] = 'unknown';

    while (sim.phase !== 'won' && sim.phase !== 'lost' && wallClockSec < MAX_SIM_WALL_SEC) {
        if (sim.phase === 'skill_select') {
            const choices = sim.getPendingSkillChoices();
            collector.recordSkillChoices(sim.waveIndex, choices.map((choice) => choice.id));
            if (choices.length === 0) {
                sim.update(options.dt);
            } else {
                // 固定策略：每个技能选择节点都选择候选列表第一项。
                // 这不是玩家策略优化，只保证四组布局使用同一确定性自动决策规则。
                sim.applySkill(choices[0].id);
            }
        } else {
            sim.update(options.dt);
            wallClockSec += options.dt;
            activeCombatSec = sim.getBattleTime();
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

    return collector.finish({
        wallClockSec,
        activeCombatSec,
        status,
    });
}

function aggregate(layout: LayoutId, label: string, runs: BattleStats[]): LayoutAggregate {
    const wins = runs.filter((run) => run.status === 'won').length;
    const losses = runs.filter((run) => run.status === 'lost').length;
    const timeouts = runs.filter((run) => run.status === 'timeout').length;

    const enemies = {} as Record<EnemyType, AggregatedEnemyType>;
    for (const type of ENEMY_TYPES) {
        const spawned = runs.reduce((sum, run) => sum + run.enemies[type].spawned, 0);
        const killed = runs.reduce((sum, run) => sum + run.enemies[type].killed, 0);
        const leaked = runs.reduce((sum, run) => sum + run.enemies[type].leaked, 0);
        const remaining = runs.reduce((sum, run) => sum + run.enemies[type].remaining, 0);
        const killTimeSum = runs.reduce((sum, run) => sum + run.enemies[type].killTimeSumSec, 0);
        const killTimeCount = runs.reduce((sum, run) => sum + run.enemies[type].killTimeCount, 0);
        const bossKilled = runs.reduce((sum, run) => sum + run.enemies[type].bossKilled, 0);
        enemies[type] = {
            spawned,
            killed,
            leaked,
            remaining,
            killRate: safeRate(killed, spawned),
            leakRate: safeRate(leaked, spawned),
            avgKillTimeSec: killTimeCount > 0 ? killTimeSum / killTimeCount : null,
            bossKilled,
        };
    }

    const segments = {} as Record<PathSegmentId, AggregatedSegment>;
    for (const segment of SEGMENTS) {
        const damageEvents = runs.reduce((sum, run) => sum + run.segments[segment].damageEvents, 0);
        const kills = runs.reduce((sum, run) => sum + run.segments[segment].kills, 0);
        segments[segment] = {
            damageEvents,
            kills,
            avgDamageEventsPerRun: damageEvents / runs.length,
            avgKillsPerRun: kills / runs.length,
        };
    }

    const waveMap = new Map<number, { endLives: number[]; leaks: number[]; kills: number[] }>();
    for (const run of runs) {
        for (const wave of run.waves) {
            const entry = waveMap.get(wave.wave) ?? { endLives: [], leaks: [], kills: [] };
            entry.endLives.push(wave.endLives);
            entry.leaks.push(wave.leaked);
            entry.kills.push(wave.killed);
            waveMap.set(wave.wave, entry);
        }
    }
    const waves: AggregatedWave[] = [...waveMap.entries()]
        .sort(([a], [b]) => a - b)
        .map(([wave, values]) => ({
            wave,
            runs: values.endLives.length,
            avgEndLives: mean(values.endLives),
            avgLeaks: mean(values.leaks),
            avgKills: mean(values.kills),
        }));

    const skillTriggerExecutions: Record<string, number> = {};
    const skillTriggerAffected: Record<string, number> = {};
    for (const run of runs) {
        for (const [skillId, count] of Object.entries(run.skills.triggerExecutions)) {
            skillTriggerExecutions[skillId] = (skillTriggerExecutions[skillId] ?? 0) + count;
        }
        for (const [skillId, count] of Object.entries(run.skills.affectedCounts)) {
            skillTriggerAffected[skillId] = (skillTriggerAffected[skillId] ?? 0) + count;
        }
    }

    return {
        layout,
        label,
        runs: runs.length,
        winRate: safeRate(wins, runs.length),
        avgFinalLives: mean(runs.map((run) => run.finalLives)),
        avgLeaks: mean(runs.map((run) => Object.values(run.enemies).reduce((sum, item) => sum + item.leaked, 0))),
        avgKills: mean(runs.map((run) => run.killCount)),
        avgKillCount: mean(runs.map((run) => run.killCount)),
        avgHitBulletRate: mean(
            runs.map((run) =>
                safeRate(run.bullet.distinctHitBullets, run.bullet.totalSpawned),
            ),
        ),
        avgDirectHitEventsPerBullet: mean(
            runs.map((run) => safeRate(run.bullet.directDamageEvents, run.bullet.totalSpawned)),
        ),
        avgCritHits: mean(runs.map((run) => run.bullet.critDirectHits)),
        avgPierceHits: mean(runs.map((run) => run.bullet.pierceContinuationHits)),
        avgSplitDamageEvents: mean(runs.map((run) => run.bullet.splitDirectDamageEvents)),
        avgExplosionDamageEvents: mean(runs.map((run) => run.damage.explosion)),
        avgChainDamageEvents: mean(runs.map((run) => run.damage.chain)),
        avgReflectionEvents: mean(runs.map((run) => run.bullet.reflectionEvents)),
        avgSecondOrLaterReflectionEvents: mean(
            runs.map((run) => run.bullet.secondOrLaterReflectionEvents),
        ),
        avgBulletsWithAtLeastTwoReflections: mean(
            runs.map((run) => run.bullet.bulletsWithAtLeastTwoReflections),
        ),
        avgWinTimeSec: wins > 0 ? mean(runs.filter((run) => run.status === 'won').map((run) => run.wallClockSec)) : null,
        wins,
        losses,
        timeouts,
        avgActiveCombatSec: mean(runs.map((run) => run.activeCombatSec)),
        enemies,
        segments,
        waves,
        skillTriggerExecutions,
        skillTriggerAffected,
        choiceCount: runs.reduce((sum, run) => sum + run.skills.choices.length, 0),
        anomalies: runs.reduce((sum, run) => sum + run.anomalies.length, 0),
    };
}

function toCsv(rows: BattleStats[]): string {
    const headers = [
        'layout', 'seed', 'status', 'endWave', 'finalLives', 'killCount', 'wallClockSec', 'activeCombatSec',
        'parentFired', 'splitSpawned', 'totalSpawned', 'directDamageEvents', 'distinctHitBullets',
        'critDirectHits', 'pierceContinuationHits', 'splitDirectDamageEvents',
        'reflectionEvents', 'secondOrLaterReflectionEvents', 'bulletsWithAtLeastTwoReflections',
        'explosionDamage', 'chainDamage', 'normalSpawned', 'normalKilled', 'normalLeaked', 'normalRemaining',
        'fastSpawned', 'fastKilled', 'fastLeaked', 'fastRemaining',
        'tankSpawned', 'tankKilled', 'tankLeaked', 'tankRemaining',
        'bossSpawned', 'bossKilled', 'bossLeaked', 'bossRemaining',
    ];
    const lines = [headers.join(',')];
    for (const run of rows) {
        lines.push([
            run.layout,
            run.seed,
            run.status,
            run.endWave,
            run.finalLives,
            run.killCount,
            run.wallClockSec.toFixed(3),
            run.activeCombatSec.toFixed(3),
            run.bullet.parentFired,
            run.bullet.splitSpawned,
            run.bullet.totalSpawned,
            run.bullet.directDamageEvents,
            run.bullet.distinctHitBullets,
            run.bullet.critDirectHits,
            run.bullet.pierceContinuationHits,
            run.bullet.splitDirectDamageEvents,
            run.bullet.reflectionEvents,
            run.bullet.secondOrLaterReflectionEvents,
            run.bullet.bulletsWithAtLeastTwoReflections,
            run.damage.explosion,
            run.damage.chain,
            run.enemies.normal.spawned,
            run.enemies.normal.killed,
            run.enemies.normal.leaked,
            run.enemies.normal.remaining,
            run.enemies.fast.spawned,
            run.enemies.fast.killed,
            run.enemies.fast.leaked,
            run.enemies.fast.remaining,
            run.enemies.tank.spawned,
            run.enemies.tank.killed,
            run.enemies.tank.leaked,
            run.enemies.tank.remaining,
            run.enemies.boss.spawned,
            run.enemies.boss.killed,
            run.enemies.boss.leaked,
            run.enemies.boss.remaining,
        ].join(','));
    }
    return lines.join('\n');
}

function main(): void {
    const runsPerLayout = Number(process.env.EXPERIMENT_RUNS ?? DEFAULT_RUNS);
    const dt = Number(process.env.EXPERIMENT_DT ?? DEFAULT_DT);
    if (!Number.isInteger(runsPerLayout) || runsPerLayout <= 0) {
        throw new Error(`EXPERIMENT_RUNS 必须是正整数，当前为 ${process.env.EXPERIMENT_RUNS}`);
    }
    if (!Number.isFinite(dt) || dt <= 0) {
        throw new Error(`EXPERIMENT_DT 必须是正数，当前为 ${process.env.EXPERIMENT_DT}`);
    }

    const geometry = computeSlotGeometry();
    const slots = createMirrorSlots(geometry);
    const validation = slots.map((slot) => validateSlot(slot, geometry));
    const invalid = validation.filter((item) => !item.valid);
    if (invalid.length > 0) {
        throw new Error(`槽位几何校验失败：${JSON.stringify(invalid, null, 2)}`);
    }

    const allRuns: BattleStats[] = [];
    const aggregates: LayoutAggregate[] = [];
    const determinism: ExperimentOutput['determinism'] = [];

    for (const slot of slots) {
        const runs: BattleStats[] = [];
        for (let seed = 1; seed <= runsPerLayout; seed++) {
            runs.push(runOne({ layout: slot.id, slot, seed, dt }));
        }

        // 固定种子可复现性检查：每布局用 seed=1 再跑一次，比较完整统计 JSON。
        const first = runs[0];
        const repeated = runOne({ layout: slot.id, slot, seed: 1, dt });
        determinism.push({
            layout: slot.id,
            seed: 1,
            identical: JSON.stringify(first) === JSON.stringify(repeated),
        });

        allRuns.push(...runs);
        aggregates.push(aggregate(slot.id, slot.label, runs));
    }

    const output: ExperimentOutput = {
        generatedAt: new Date().toISOString(),
        command: 'node .test-build/tests/runBattleSimulationExperiment.js',
        level: LEVEL,
        runsPerLayout,
        dt,
        maxSimWallSec: MAX_SIM_WALL_SEC,
        seedRange: [1, runsPerLayout],
        rng: 'mulberry32',
        skillPolicy: 'fixed-first-offered',
        mirrorAngleDeg: geometry.angleDeg,
        geometry,
        slots,
        validation: validation.map((item) => ({ layout: item.slot.id, valid: item.valid, errors: item.errors })),
        determinism,
        aggregates,
        runs: allRuns,
    };

    const outputDir = resolve(
        process.cwd(),
        'docs/gameplay/simulation-results/20261228-mirror-layout',
    );
    mkdirSync(outputDir, { recursive: true });
    writeFileSync(resolve(outputDir, 'raw-runs.json'), JSON.stringify(output, null, 2), 'utf8');
    writeFileSync(resolve(outputDir, 'raw-runs.csv'), toCsv(allRuns), 'utf8');
    writeFileSync(
        resolve(outputDir, 'summary.json'),
        JSON.stringify({
            generatedAt: output.generatedAt,
            level: output.level,
            runsPerLayout: output.runsPerLayout,
            geometry: output.geometry,
            slots: output.slots,
            validation: output.validation,
            determinism: output.determinism,
            aggregates: output.aggregates,
        }, null, 2),
        'utf8',
    );

    console.log(JSON.stringify({
        outputDir,
        runs: allRuns.length,
        determinism,
        aggregates: aggregates.map((item) => ({
            layout: item.layout,
            winRate: item.winRate,
            avgFinalLives: item.avgFinalLives,
            avgLeaks: item.avgLeaks,
            avgKills: item.avgKills,
            avgHitBulletRate: item.avgHitBulletRate,
            avgReflectionEvents: item.avgReflectionEvents,
            avgSecondOrLaterReflectionEvents: item.avgSecondOrLaterReflectionEvents,
        })),
    }, null, 2));
}

main();
