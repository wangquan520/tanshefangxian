/**
 * 镜面角度、自动旋转、槽位切换和技能策略无头实验入口。
 *
 * 运行：
 *   npm run build:test
 *   npm run sim:angle
 *
 * 可选：
 *   EXPERIMENT_SUITE=angle|rotation|slot-angle|slot-strategy|switch|skills|all
 *   EXPERIMENT_RUNS=100
 *   EXPERIMENT_DT=0.05
 *
 * 结果写入 docs/gameplay/simulation-results/20261228-angle-strategy/。
 * 本脚本不修改正式关卡、默认镜面、炮塔、路径、数值、技能、UI、广告、结算或存档。
 */

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { EventBus } from '../assets/scripts/core/EventManager';
import { GameConfig } from '../assets/scripts/core/ConfigManager';
import { BattleSimulation } from '../assets/scripts/battle/BattleSimulation';
import { BattleStatsCollector, type BattleStats, type PathSegmentId } from '../assets/scripts/battle/BattleStats';
import {
    computeSlotGeometry,
    createSeededRng,
    validateSlot,
    type MirrorSlot,
} from '../assets/scripts/battle/MirrorLayoutExperiment';
import {
    ANGLE_SCAN_DEGREES,
    ANGLE_STRATEGIES,
    createExperimentSlots,
    ExperimentController,
    chooseSkill,
    type AngleStrategyId,
    type SkillPolicyId,
    type SlotPolicyId,
} from '../assets/scripts/battle/AngleStrategyExperiment';
import { applyUpgradesToConfig } from '../assets/scripts/progression/UpgradeManager';
import type { EnemyType } from '../assets/scripts/core/ConfigManager';

const LEVEL = 1;
const DEFAULT_RUNS = 100;
const DEFAULT_DT = 0.05;
const MAX_SIM_WALL_SEC = 600;
const OUTPUT_DIR = resolve(__dirname, '..', '..', 'docs/gameplay/simulation-results/20261228-angle-strategy');
const SEGMENTS: PathSegmentId[] = ['S1', 'S2', 'S3', 'S4'];
const ENEMY_TYPES: EnemyType[] = ['normal', 'fast', 'tank', 'boss'];

interface GroupSpec {
    suite: SuiteId;
    groupId: string;
    label: string;
    slotId: 'B' | 'C' | 'D';
    initialAngleDeg: number;
    angleStrategy: AngleStrategyId;
    slotPolicy: SlotPolicyId;
    switchCostSec?: number;
    skillPolicy: SkillPolicyId;
}

type SuiteId = 'angle' | 'rotation' | 'slot-angle' | 'slot-strategy' | 'switch' | 'skills';

interface RunRecord {
    runId: string;
    suite: SuiteId;
    groupId: string;
    label: string;
    seed: number;
    slotId: 'B' | 'C' | 'D';
    initialAngleDeg: number;
    angleStrategy: AngleStrategyId;
    slotPolicy: SlotPolicyId;
    switchCostSec: number | null;
    skillPolicy: SkillPolicyId;
    codeHash: string;
    configHash: string;
    stats: BattleStats;
}

interface EnemyAggregate {
    spawned: number;
    killed: number;
    leaked: number;
    remaining: number;
    killRate: number;
    leakRate: number;
    avgKillTimeSec: number | null;
    bossKilled: number;
    damageAmount: number;
    damageEvents: number;
}

interface SegmentAggregate {
    damageEvents: number;
    damageAmount: number;
    kills: number;
    avgDamageEventsPerRun: number;
    avgDamageAmountPerRun: number;
    avgKillsPerRun: number;
}

interface WaveAggregate {
    wave: number;
    runs: number;
    avgStartLives: number;
    avgEndLives: number;
    avgLeaks: number;
    avgKills: number;
    segmentKills: Record<PathSegmentId, number>;
}

interface GroupAggregate {
    groupId: string;
    label: string;
    suite: SuiteId;
    slotId: string;
    initialAngleDeg: number;
    angleStrategy: AngleStrategyId;
    slotPolicy: SlotPolicyId;
    switchCostSec: number | null;
    skillPolicy: SkillPolicyId;
    runs: number;
    wins: number;
    losses: number;
    timeouts: number;
    winRate: number;
    avgFinalLives: number;
    avgLeaks: number;
    avgKills: number;
    avgTotalDamage: number;
    avgHitBulletRate: number;
    avgDirectDamageEvents: number;
    avgCritHits: number;
    avgPierceHits: number;
    avgSplitDamageEvents: number;
    avgExplosionDamageEvents: number;
    avgChainDamageEvents: number;
    avgReflectionEvents: number;
    avgSecondOrLaterReflectionEvents: number;
    avgBulletsWithAtLeastTwoReflections: number;
    avgConsecutiveReflectionEvents: number;
    avgBulletsWithAtLeastTwoConsecutiveReflections: number;
    avgWinTimeSec: number | null;
    avgBattleTimeSec: number;
    avgAngleChanges: number;
    avgSlotSwitches: number;
    recordedSwitchCostSec: number;
    activeBulletsAtSwitches: number;
    enemies: Record<EnemyType, EnemyAggregate>;
    segments: Record<PathSegmentId, SegmentAggregate>;
    waves: WaveAggregate[];
    skillTriggers: Record<string, number>;
    skillAffected: Record<string, number>;
    skillChoices: number;
    anomalies: number;
}

interface SuiteOutput {
    suite: SuiteId;
    generatedAt: string;
    command: string;
    level: number;
    runsPerGroup: number;
    dt: number;
    seedRange: [number, number];
    rng: 'mulberry32';
    enemySpawnRandom: 'deterministic-level-schedule';
    streamSeeds: Record<string, string>;
    groups: GroupAggregate[];
    runs: RunRecord[];
}

function mean(values: number[]): number {
    if (values.length === 0) {
        return 0;
    }
    return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function rate(numerator: number, denominator: number): number {
    return denominator > 0 ? numerator / denominator : 0;
}

function hashObject(value: unknown): string {
    return createHash('sha256').update(JSON.stringify(value, (_key, item) => (typeof item === 'function' ? '[function]' : item))).digest('hex');
}

const CODE_FILES = [
    'assets/scripts/battle/BattleSimulation.ts',
    'assets/scripts/battle/BattleStats.ts',
    'assets/scripts/battle/MirrorLayoutExperiment.ts',
    'assets/scripts/battle/AngleStrategyExperiment.ts',
    'assets/scripts/skill/SkillManager.ts',
    'assets/scripts/skill/SkillConfig.ts',
    'assets/scripts/core/ConfigManager.ts',
    'assets/scripts/progression/UpgradeManager.ts',
    'tests/runAngleStrategyExperiment.ts',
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

function buildGroups(suite: SuiteId | 'all'): GroupSpec[] {
    const groups: GroupSpec[] = [];
    const add = (partial: Omit<GroupSpec, 'suite' | 'skillPolicy'> & { skillPolicy?: SkillPolicyId }): void => {
        groups.push({ skillPolicy: 'first-offered', ...partial, suite: suite as SuiteId });
    };

    if (suite === 'angle' || suite === 'all') {
        for (const angle of ANGLE_SCAN_DEGREES) {
            add({
                groupId: `C-angle-${angle}`,
                label: `中央固定 ${angle}°`,
                slotId: 'C',
                initialAngleDeg: angle,
                angleStrategy: 'fixed135',
                slotPolicy: 'fixed',
            });
        }
    }

    if (suite === 'rotation' || suite === 'all') {
        const strategies: AngleStrategyId[] = ['fixed135', 'periodic2s', 'periodic4s', 'segment'];
        for (const strategy of strategies) {
            add({
                groupId: `C-${strategy}`,
                label: `中央 ${ANGLE_STRATEGIES[strategy].description}`,
                slotId: 'C',
                initialAngleDeg: 135,
                angleStrategy: strategy,
                slotPolicy: 'fixed',
            });
        }
    }

    if (suite === 'slot-angle' || suite === 'all') {
        for (const slotId of ['B', 'D'] as const) {
            for (const angle of ANGLE_SCAN_DEGREES) {
                add({
                    groupId: `${slotId}-angle-${angle}`,
                    label: `${slotId} 槽固定 ${angle}°`,
                    slotId,
                    initialAngleDeg: angle,
                    angleStrategy: 'fixed135',
                    slotPolicy: 'fixed',
                });
            }
        }
    }

    if (suite === 'slot-strategy' || suite === 'all') {
        for (const slotId of ['B', 'C', 'D'] as const) {
            for (const strategy of ['periodic4s', 'segment'] as const) {
                add({
                    groupId: `${slotId}-${strategy}`,
                    label: `${slotId} 槽 ${ANGLE_STRATEGIES[strategy].description}`,
                    slotId,
                    initialAngleDeg: 135,
                    angleStrategy: strategy,
                    slotPolicy: 'fixed',
                });
            }
        }
    }

    if (suite === 'switch' || suite === 'all') {
        add({
            groupId: 'wave-segment-switch',
            label: '仅波间按上一波主要击杀段切换槽位/角度',
            slotId: 'C',
            initialAngleDeg: 135,
            angleStrategy: 'segment',
            slotPolicy: 'wave',
        });
        for (const cost of [0.25, 0.5, 1.0]) {
            add({
                groupId: `battle-segment-switch-cost-${cost}`,
                label: `战斗中按存活段切换，操作锁定 ${cost}s`,
                slotId: 'C',
                initialAngleDeg: 135,
                angleStrategy: 'segment',
                slotPolicy: 'battle',
                switchCostSec: cost,
            });
        }
    }

    if (suite === 'skills' || suite === 'all') {
        for (const skillPolicy of ['first-offered', 'priority', 'random'] as const) {
            add({
                groupId: `C-segment-skill-${skillPolicy}`,
                label: `中央段策略 + 技能策略 ${skillPolicy}`,
                slotId: 'C',
                initialAngleDeg: 135,
                angleStrategy: 'segment',
                slotPolicy: 'fixed',
                skillPolicy,
            });
        }
    }

    return groups;
}

function runOne(group: GroupSpec, seed: number, codeHash: string, configHash: string, slots: MirrorSlot[]): RunRecord {
    const bus = new EventBus();
    const collector = new BattleStatsCollector(bus, {
        layout: group.slotId,
        seed,
        level: LEVEL,
        maxLives: 5,
    });

    const baseSlot = slots.find((slot) => slot.id === group.slotId);
    if (!baseSlot) {
        throw new Error(`missing slot ${group.slotId}`);
    }
    const slot: MirrorSlot = { ...baseSlot, angleDeg: group.initialAngleDeg };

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

    // BattleSimulation 构造时使用默认战场；随后通过实验接口把唯一镜面放到目标槽位。
    sim.setExperimentalMirrorPosition(slot.x, slot.y, slot.angleDeg);

    const controller = new ExperimentController(sim, collector, slots, {
        slotId: group.slotId,
        angleStrategy: ANGLE_STRATEGIES[group.angleStrategy],
        slotPolicy: {
            id: group.slotPolicy,
            description: group.slotPolicy,
            switchCostSec: group.switchCostSec,
            minSwitchIntervalSec: 2,
        },
        alignAngleOnSwitch: true,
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
                const chosen = chooseSkill(choices, group.skillPolicy, skillChoiceRng);
                if (!chosen || !sim.applySkill(chosen.id)) {
                    throw new Error(`failed to apply skill ${chosen?.id ?? '<none>'} at wave ${sim.waveIndex}`);
                }
            }
        } else {
            controller.applyWaveStart();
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
        suite: group.suite,
        groupId: group.groupId,
        label: group.label,
        seed,
        slotId: group.slotId,
        initialAngleDeg: group.initialAngleDeg,
        angleStrategy: group.angleStrategy,
        slotPolicy: group.slotPolicy,
        switchCostSec: group.switchCostSec ?? null,
        skillPolicy: group.skillPolicy,
        codeHash,
        configHash,
        stats,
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

    const enemies = {} as Record<EnemyType, EnemyAggregate>;
    for (const type of ENEMY_TYPES) {
        const spawned = records.reduce((sum, record) => sum + record.stats.enemies[type].spawned, 0);
        const killed = records.reduce((sum, record) => sum + record.stats.enemies[type].killed, 0);
        const leaked = records.reduce((sum, record) => sum + record.stats.enemies[type].leaked, 0);
        const remaining = records.reduce((sum, record) => sum + record.stats.enemies[type].remaining, 0);
        const killTimeSum = records.reduce((sum, record) => sum + record.stats.enemies[type].killTimeSumSec, 0);
        const killTimeCount = records.reduce((sum, record) => sum + record.stats.enemies[type].killTimeCount, 0);
        const bossKilled = records.reduce((sum, record) => sum + record.stats.enemies[type].bossKilled, 0);
        const damageAmount = records.reduce((sum, record) => sum + record.stats.damage.amountByEnemyType[type], 0);
        const damageEvents = records.reduce((sum, record) => sum + record.stats.damage.byEnemyType[type], 0);
        enemies[type] = {
            spawned,
            killed,
            leaked,
            remaining,
            killRate: rate(killed, spawned),
            leakRate: rate(leaked, spawned),
            avgKillTimeSec: killTimeCount > 0 ? killTimeSum / killTimeCount : null,
            bossKilled,
            damageAmount,
            damageEvents,
        };
    }

    const segments = {} as Record<PathSegmentId, SegmentAggregate>;
    for (const segment of SEGMENTS) {
        const damageEvents = records.reduce((sum, record) => sum + record.stats.segments[segment].damageEvents, 0);
        const damageAmount = records.reduce((sum, record) => sum + record.stats.segments[segment].damageAmount, 0);
        const kills = records.reduce((sum, record) => sum + record.stats.segments[segment].kills, 0);
        segments[segment] = {
            damageEvents,
            damageAmount,
            kills,
            avgDamageEventsPerRun: damageEvents / runs,
            avgDamageAmountPerRun: damageAmount / runs,
            avgKillsPerRun: kills / runs,
        };
    }

    const waveMap = new Map<number, { starts: number[]; ends: number[]; leaks: number[]; kills: number[]; segmentKills: Record<PathSegmentId, number> }>();
    for (const record of records) {
        for (const wave of record.stats.waves) {
            let item = waveMap.get(wave.wave);
            if (!item) {
                item = { starts: [], ends: [], leaks: [], kills: [], segmentKills: { S1: 0, S2: 0, S3: 0, S4: 0 } };
                waveMap.set(wave.wave, item);
            }
            item.starts.push(wave.startLives);
            item.ends.push(wave.endLives);
            item.leaks.push(wave.leaked);
            item.kills.push(wave.killed);
            for (const segment of SEGMENTS) {
                item.segmentKills[segment] += wave.segmentKills[segment]?.kills ?? 0;
            }
        }
    }
    const waves: WaveAggregate[] = [...waveMap.entries()].sort(([a], [b]) => a - b).map(([wave, item]) => ({
        wave,
        runs: item.ends.length,
        avgStartLives: mean(item.starts),
        avgEndLives: mean(item.ends),
        avgLeaks: mean(item.leaks),
        avgKills: mean(item.kills),
        segmentKills: item.segmentKills,
    }));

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
    const angleChanges = records.reduce((sum, record) => sum + record.stats.controls.filter((event) => event.type === 'angle').length, 0);
    const slotSwitches = records.reduce((sum, record) => sum + record.stats.controls.filter((event) => event.type === 'slot_switch').length, 0);
    const recordedSwitchCost = records.reduce(
        (sum, record) => sum + record.stats.controls.reduce((inner, event) => inner + (event.type === 'slot_switch' ? event.costSec ?? 0 : 0), 0),
        0,
    );
    const activeBullets = records.reduce(
        (sum, record) => sum + record.stats.controls.reduce((inner, event) => inner + (event.type === 'slot_switch' ? event.activeBulletsAtSwitch ?? 0 : 0), 0),
        0,
    );

    return {
        groupId: group.groupId,
        label: group.label,
        suite: group.suite,
        slotId: group.slotId,
        initialAngleDeg: group.initialAngleDeg,
        angleStrategy: group.angleStrategy,
        slotPolicy: group.slotPolicy,
        switchCostSec: group.switchCostSec ?? null,
        skillPolicy: group.skillPolicy,
        runs,
        wins,
        losses,
        timeouts,
        winRate: rate(wins, runs),
        avgFinalLives: mean(records.map((record) => record.stats.finalLives)),
        avgLeaks: mean(records.map((record) => record.stats.enemies.normal.leaked + record.stats.enemies.fast.leaked + record.stats.enemies.tank.leaked + record.stats.enemies.boss.leaked)),
        avgKills: mean(records.map((record) => record.stats.killCount)),
        avgTotalDamage: mean(records.map((record) => record.stats.damage.total)),
        avgHitBulletRate: rate(hitBullets, totalBullets),
        avgDirectDamageEvents: mean(records.map((record) => record.stats.bullet.directDamageEvents)),
        avgCritHits: mean(records.map((record) => record.stats.bullet.critDirectHits)),
        avgPierceHits: mean(records.map((record) => record.stats.bullet.pierceContinuationHits)),
        avgSplitDamageEvents: mean(records.map((record) => record.stats.bullet.splitDirectDamageEvents)),
        avgExplosionDamageEvents: mean(records.map((record) => record.stats.damage.explosion)),
        avgChainDamageEvents: mean(records.map((record) => record.stats.damage.chain)),
        avgReflectionEvents: mean(records.map((record) => record.stats.bullet.reflectionEvents)),
        avgSecondOrLaterReflectionEvents: mean(records.map((record) => record.stats.bullet.secondOrLaterReflectionEvents)),
        avgBulletsWithAtLeastTwoReflections: mean(records.map((record) => record.stats.bullet.bulletsWithAtLeastTwoReflections)),
        avgConsecutiveReflectionEvents: mean(records.map((record) => record.stats.bullet.consecutiveReflectionEvents)),
        avgBulletsWithAtLeastTwoConsecutiveReflections: mean(records.map((record) => record.stats.bullet.bulletsWithAtLeastTwoConsecutiveReflections)),
        avgWinTimeSec: winTimes.length > 0 ? mean(winTimes) : null,
        avgBattleTimeSec: mean(records.map((record) => record.stats.activeCombatSec)),
        avgAngleChanges: angleChanges / runs,
        avgSlotSwitches: slotSwitches / runs,
        recordedSwitchCostSec: recordedSwitchCost,
        activeBulletsAtSwitches: activeBullets,
        enemies,
        segments,
        waves,
        skillTriggers,
        skillAffected,
        skillChoices,
        anomalies: records.reduce((sum, record) => sum + record.stats.anomalies.length, 0),
    };
}

function toCsv(records: RunRecord[]): string {
    const headers = [
        'runId', 'suite', 'groupId', 'seed', 'slotId', 'initialAngleDeg', 'angleStrategy',
        'slotPolicy', 'switchCostSec', 'skillPolicy', 'status', 'endWave', 'finalLives',
        'killCount', 'leaks', 'totalDamage', 'bulletsGenerated', 'distinctHitBullets',
        'hitBulletRate', 'directDamageEvents', 'reflectionEvents', 'secondReflectionEvents',
        'angleChanges', 'slotSwitches', 'battleTimeSec',
    ];
    const escape = (value: unknown): string => {
        const text = value === null || value === undefined ? '' : String(value);
        return /[",\n]/.test(text) ? `"${text.split('"').join('""')}"` : text;
    };
    const lines = [headers.join(',')];
    for (const record of records) {
        const stats = record.stats;
        const leaks = ENEMY_TYPES.reduce((sum, type) => sum + stats.enemies[type].leaked, 0);
        const bullets = stats.bullet.totalSpawned;
        const row = [
            record.runId, record.suite, record.groupId, record.seed, record.slotId,
            record.initialAngleDeg, record.angleStrategy, record.slotPolicy,
            record.switchCostSec, record.skillPolicy, stats.status, stats.endWave,
            stats.finalLives, stats.killCount, leaks, stats.damage.total, bullets,
            stats.bullet.distinctHitBullets, rate(stats.bullet.distinctHitBullets, bullets),
            stats.bullet.directDamageEvents, stats.bullet.reflectionEvents,
            stats.bullet.secondOrLaterReflectionEvents,
            stats.controls.filter((event) => event.type === 'angle').length,
            stats.controls.filter((event) => event.type === 'slot_switch').length,
            stats.activeCombatSec,
        ];
        lines.push(row.map(escape).join(','));
    }
    return `${lines.join('\n')}\n`;
}

function main(): void {
    const suiteArg = process.env.EXPERIMENT_SUITE ?? 'all';
    const suite: SuiteId | 'all' = ['angle', 'rotation', 'slot-angle', 'slot-strategy', 'switch', 'skills', 'all'].includes(suiteArg)
        ? suiteArg as SuiteId | 'all'
        : 'all';
    const runsPerGroup = Number(process.env.EXPERIMENT_RUNS ?? DEFAULT_RUNS);
    const dt = Number(process.env.EXPERIMENT_DT ?? DEFAULT_DT);
    if (!Number.isFinite(runsPerGroup) || runsPerGroup <= 0 || !Number.isFinite(dt) || dt <= 0) {
        throw new Error('EXPERIMENT_RUNS and EXPERIMENT_DT must be positive numbers');
    }

    mkdirSync(OUTPUT_DIR, { recursive: true });
    const codeHash = computeCodeHash();
    const params = {
        level: LEVEL,
        runsPerGroup,
        dt,
        maxSimWallSec: MAX_SIM_WALL_SEC,
        seedRange: [1, runsPerGroup] as [number, number],
        angleScan: ANGLE_SCAN_DEGREES,
        angleStrategies: ANGLE_STRATEGIES,
        slotPolicies: {
            wave: { description: '仅在波次开始时依据上一已完成波次的击杀段切换' },
            battle: { minSwitchIntervalSec: 2, switchCostSec: [0.25, 0.5, 1.0] },
        },
        skillPolicies: ['first-offered', 'priority', 'random'],
        skillPriority: [
            'split_bullet', 'explosive_bullet', 'chain_lightning', 'pierce_bullet',
            'bounce_up', 'reflect_damage', 'strong_bullet', 'crit_up', 'multi_shot', 'boomerang',
        ],
        gameConfig: GameConfig,
    };
    const configHash = hashObject(params);
    const slots = createExperimentSlots();
    const geometry = computeSlotGeometry();
    const validations = slots.flatMap((slot) => ANGLE_SCAN_DEGREES.map((angle) => {
        const validation = validateSlot({ ...slot, angleDeg: angle }, computeSlotGeometry(angle));
        return { slot: slot.id, angleDeg: angle, valid: validation.valid, errors: validation.errors };
    }));
    const invalid = validations.filter((item) => !item.valid);
    if (invalid.length > 0) {
        throw new Error(`slot geometry validation failed: ${JSON.stringify(invalid)}`);
    }

    const suitesToRun: SuiteId[] = suite === 'all'
        ? ['angle', 'rotation', 'slot-angle', 'slot-strategy', 'switch', 'skills']
        : [suite];

    const allSummaries: GroupAggregate[] = [];
    const allRuns: RunRecord[] = [];
    const generatedAt = new Date().toISOString();
    const command = 'npm run sim:angle';

    for (const currentSuite of suitesToRun) {
        const groups = buildGroups(currentSuite);
        const suiteRuns: RunRecord[] = [];
        const suiteAggregates: GroupAggregate[] = [];
        const started = Date.now();

        for (const group of groups) {
            const groupRuns: RunRecord[] = [];
            for (let seed = 1; seed <= runsPerGroup; seed++) {
                const record = runOne(group, seed, codeHash, configHash, slots);
                groupRuns.push(record);
                suiteRuns.push(record);
            }
            const groupAggregate = aggregateGroup(group, groupRuns);
            suiteAggregates.push(groupAggregate);
            allSummaries.push(groupAggregate);
            allRuns.push(...groupRuns);
            process.stdout.write(
                `[${currentSuite}] ${group.groupId}: ${groupAggregate.wins}/${groupAggregate.runs} wins, ` +
                `avg lives=${groupAggregate.avgFinalLives.toFixed(2)}, leaks=${groupAggregate.avgLeaks.toFixed(2)}, ` +
                `kills=${groupAggregate.avgKills.toFixed(2)}\n`,
            );
        }

        const output: SuiteOutput = {
            suite: currentSuite,
            generatedAt,
            command,
            level: LEVEL,
            runsPerGroup,
            dt,
            seedRange: [1, runsPerGroup],
            rng: 'mulberry32',
            enemySpawnRandom: 'deterministic-level-schedule',
            streamSeeds: {
                crit: 'seed ^ 0xc717',
                skillDraw: 'seed ^ 0x5111',
                skillChoice: 'seed ^ 0xc401ce',
            },
            groups: suiteAggregates,
            runs: suiteRuns,
        };

        writeFileSync(resolve(OUTPUT_DIR, `raw-${currentSuite}.json`), JSON.stringify(output, null, 2));
        writeFileSync(resolve(OUTPUT_DIR, `summary-${currentSuite}.json`), JSON.stringify({
            suite: currentSuite,
            generatedAt,
            codeHash,
            configHash,
            geometry,
            validations,
            groups: suiteAggregates,
        }, null, 2));
        writeFileSync(resolve(OUTPUT_DIR, `runs-${currentSuite}.csv`), toCsv(suiteRuns));
        process.stdout.write(`suite ${currentSuite} done in ${((Date.now() - started) / 1000).toFixed(1)}s\n`);
    }

    writeFileSync(resolve(OUTPUT_DIR, 'summary.json'), JSON.stringify({
        generatedAt,
        command,
        codeHash,
        configHash,
        params,
        geometry,
        validations,
        totalRuns: allRuns.length,
        groups: allSummaries,
    }, null, 2));
    writeFileSync(resolve(OUTPUT_DIR, 'raw-runs.json'), JSON.stringify({
        generatedAt,
        codeHash,
        configHash,
        runs: allRuns,
    }, null, 2));
    writeFileSync(resolve(OUTPUT_DIR, 'runs.csv'), toCsv(allRuns));
    process.stdout.write(`ALL DONE: ${allRuns.length} runs -> ${OUTPUT_DIR}\n`);
}

main();
