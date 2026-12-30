/**
 * v2 第二阶段 B：固定种子双炮塔战斗内核实验。
 *
 * 运行：
 *   npm run build:test
 *   node .test-build/tests/runV2TowerCombatExperiment.js
 *
 * 实验口径：
 *  - 使用正式 Level 1 固定波次和敌人属性，不修改路径、敌人、波次或数值；
 *  - v2 炮塔为 rapid Lv1（边缘位）与 heavy Lv1（C1），旧主炮默认关闭；
 *  - 固定种子只用于技能抽取/暴击等既有随机流；v2 炮塔索敌与冷却本身无随机；
 *  - A-D 仅改变部署位组合，不改变敌人、波次、炮塔配置或攻击参数。
 *
 * 本脚本只写无头实验结果，不接入 UI、正式入口、存档或广告。
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { BattleSimulation } from '../assets/scripts/battle/BattleSimulation';
import { DEFAULT_BATTLEFIELD } from '../assets/scripts/battle/BattlefieldConfig';
import { applyUpgradesToConfig } from '../assets/scripts/progression/UpgradeManager';
import {
    V2_EXPERIMENT_DT,
    V2_EXPERIMENT_LEVEL,
    V2_EXPERIMENT_MAX_SIM_SEC,
    V2_EXPERIMENT_SEED,
    V2_TOWER_EXPERIMENT_LAYOUTS,
    type V2ExperimentLayoutId,
} from '../assets/scripts/battle/TowerBattleLayouts';
import {
    TowerCombatStatsCollector,
    summarizeTowerHitRate,
    type TowerCombatSnapshot,
} from '../assets/scripts/battle/TowerCombatStats';
import type { V2TowerDeployment } from '../assets/scripts/battle/TowerCombatSystem';
import type { EnemyType } from '../assets/scripts/core/ConfigManager';

interface LayoutResult {
    layoutId: V2ExperimentLayoutId;
    label: string;
    status: string;
    battleTimeSec: number;
    wave: number;
    livesRemaining: number;
    maxLives: number;
    killCount: number;
    leakCount: number;
    totalDamage: number;
    totalProjectiles: number;
    totalDirectHits: number;
    hitRate: number | null;
    towers: Array<{
        towerId: string;
        typeId: string;
        level: number;
        slotId: string;
        damage: number;
        kills: number;
        projectiles: number;
        directHits: number;
        hitRate: number | null;
        damageByEnemyType: Record<string, number>;
        killsByEnemyType: Record<string, number>;
    }>;
    slots: Array<{ slotId: string; damage: number; kills: number; projectiles: number }>;
    damageByEnemyType: Record<string, number>;
    killsByEnemyType: Record<string, number>;
    leaksByWave: Array<{ wave: number; leaks: number; leakedByEnemyType: Record<string, number> }>;
    c1: {
        towerId: string;
        damage: number;
        kills: number;
        damageShare: number | null;
        killShare: number | null;
        hitRate: number | null;
    } | null;
}

interface MixedTypeProbeResult {
    layoutId: V2ExperimentLayoutId;
    durationSec: number;
    status: string;
    spawned: number;
    kills: number;
    leaks: number;
    damageByEnemyType: Record<string, number>;
    killsByEnemyType: Record<string, number>;
    towerDamage: Array<{ towerId: string; typeId: string; slotId: string; damage: number; kills: number }>;
}

interface MergeWindowResult {
    phase: 'before' | 'after';
    durationSec: number;
    damage: number;
    kills: number;
    projectiles: number;
    directHits: number;
    hitRate: number | null;
    towerDamage: Record<string, number>;
    towerKills: Record<string, number>;
    towerProjectiles: Record<string, number>;
}

interface MergeExperimentResult {
    scenario: string;
    spawnPoint: { x: number; y: number };
    spawnIntervalSec: number;
    mergeAtSec: number;
    before: MergeWindowResult;
    after: MergeWindowResult;
    newTower: {
        towerId: string;
        typeId: string;
        level: number;
        damage: number;
        kills: number;
        projectiles: number;
        directHits: number;
        hitRate: number | null;
    };
    oldUidRetainedDamageAfterMerge: number;
}

interface ExperimentOutput {
    schemaVersion: 1;
    generatedBy: string;
    seed: number;
    level: number;
    dtSec: number;
    maxSimSec: number;
    mainCannonEnabled: boolean;
    note: string;
    layouts: LayoutResult[];
    mixedTypeProbes: MixedTypeProbeResult[];
    mergeExperiment: MergeExperimentResult;
}

function createSeededRng(seed: number): () => number {
    let a = seed >>> 0;
    return function next(): number {
        a |= 0;
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function addMap(target: Record<string, number>, source: Record<string, number>): void {
    for (const [key, value] of Object.entries(source)) {
        target[key] = (target[key] ?? 0) + value;
    }
}

function rate(numerator: number, denominator: number): number | null {
    return denominator > 0 ? numerator / denominator : null;
}

function snapshotToLayoutResult(
    layoutId: V2ExperimentLayoutId,
    label: string,
    sim: BattleSimulation,
    collector: TowerCombatStatsCollector,
    elapsed: number,
): LayoutResult {
    const state = sim.getRenderState();
    const snapshot: TowerCombatSnapshot = collector.snapshot();

    const damageByEnemyType: Record<string, number> = {};
    const killsByEnemyType: Record<string, number> = {};
    for (const tower of snapshot.towers) {
        addMap(damageByEnemyType, tower.damageByEnemyType);
        addMap(killsByEnemyType, tower.killsByEnemyType);
    }

    const c1Tower = snapshot.towers.find((tower) => tower.slotId === 'slot-2' && tower.typeId === 'heavy') ?? null;
    const leakCount = snapshot.leaksByWave.reduce((sum, wave) => sum + wave.leaks, 0);

    return {
        layoutId,
        label,
        status: sim.status,
        battleTimeSec: Number(sim.getBattleTime().toFixed(3)),
        wave: sim.waveIndex,
        livesRemaining: state.lives,
        maxLives: state.maxLives,
        killCount: state.killCount,
        leakCount,
        totalDamage: snapshot.totalDamage,
        totalProjectiles: snapshot.totalProjectiles,
        totalDirectHits: snapshot.totalDirectHits,
        hitRate: summarizeTowerHitRate({
            directHits: snapshot.totalDirectHits,
            projectiles: snapshot.totalProjectiles,
        }),
        towers: snapshot.towers.map((tower) => ({
            towerId: tower.towerId,
            typeId: tower.typeId,
            level: tower.level,
            slotId: tower.slotId,
            damage: tower.damage,
            kills: tower.kills,
            projectiles: tower.projectiles,
            directHits: tower.directHits,
            hitRate: summarizeTowerHitRate(tower),
            damageByEnemyType: { ...tower.damageByEnemyType },
            killsByEnemyType: { ...tower.killsByEnemyType },
        })),
        slots: collector.getSlotContributions().map((slot) => ({ ...slot })),
        damageByEnemyType,
        killsByEnemyType,
        leaksByWave: (() => {
            const byWave = new Map<number, { wave: number; leaks: number; leakedByEnemyType: Record<string, number> }>();
            for (let wave = 1; wave <= sim.totalWaves; wave += 1) {
                byWave.set(wave, { wave, leaks: 0, leakedByEnemyType: {} });
            }
            for (const wave of snapshot.leaksByWave) {
                byWave.set(wave.wave, {
                    wave: wave.wave,
                    leaks: wave.leaks,
                    leakedByEnemyType: { ...wave.leakedByEnemyType },
                });
            }
            return Array.from(byWave.values()).sort((a, b) => a.wave - b.wave);
        })(),
        c1: c1Tower
            ? {
                  towerId: c1Tower.towerId,
                  damage: c1Tower.damage,
                  kills: c1Tower.kills,
                  damageShare: rate(c1Tower.damage, snapshot.totalDamage),
                  killShare: rate(c1Tower.kills, snapshot.totalKills),
                  hitRate: summarizeTowerHitRate(c1Tower),
              }
            : null,
    };
}

function runLayout(layoutId: V2ExperimentLayoutId): LayoutResult {
    const layout = V2_TOWER_EXPERIMENT_LAYOUTS[layoutId];
    const collector = new TowerCombatStatsCollector();
    const rng = createSeededRng(V2_EXPERIMENT_SEED);
    const sim = new BattleSimulation({
        level: V2_EXPERIMENT_LEVEL,
        derived: applyUpgradesToConfig({}),
        rng,
        critRng: rng,
        skillDrawRng: rng,
        stats: collector,
        towerCombat: {
            enabled: true,
            deployments: layout.deployments,
            mainCannonEnabled: false,
        },
    });

    let elapsed = 0;
    let skillChoices = 0;
    while (
        sim.phase !== 'won' &&
        sim.phase !== 'lost' &&
        elapsed < V2_EXPERIMENT_MAX_SIM_SEC
    ) {
        const choices = sim.getPendingSkillChoices();
        if (choices.length > 0) {
            sim.applySkill(choices[0].id);
            skillChoices += 1;
            continue;
        }
        sim.update(V2_EXPERIMENT_DT);
        elapsed += V2_EXPERIMENT_DT;
    }

    if (sim.phase !== 'won' && sim.phase !== 'lost') {
        // 超时不伪造通关；保留当前统计供排查。
        console.warn(`[v2-combat] ${layoutId} 超时，phase=${sim.phase}，skillChoices=${skillChoices}`);
    }

    return snapshotToLayoutResult(layoutId, layout.label, sim, collector, elapsed);
}

const MIXED_TYPE_SEQUENCE: EnemyType[] = [
    'normal',
    'fast',
    'tank',
    'normal',
    'fast',
    'tank',
    'normal',
    'fast',
    'tank',
    'boss',
];

function runMixedTypeProbe(layoutId: V2ExperimentLayoutId): MixedTypeProbeResult {
    const layout = V2_TOWER_EXPERIMENT_LAYOUTS[layoutId];
    const collector = new TowerCombatStatsCollector();
    const rng = createSeededRng(V2_EXPERIMENT_SEED + 100);
    const sim = new BattleSimulation({
        level: V2_EXPERIMENT_LEVEL,
        derived: applyUpgradesToConfig({}),
        rng,
        critRng: rng,
        skillDrawRng: rng,
        stats: collector,
        towerCombat: {
            enabled: true,
            deployments: layout.deployments,
            mainCannonEnabled: false,
        },
    });
    sim.startExperimentalManualScenario();

    const spawnIntervalSec = 1.5;
    let elapsed = 0;
    let spawned = 0;
    let nextSpawnAt = 0;

    while (elapsed < 240 && sim.phase !== 'lost') {
        if (spawned < MIXED_TYPE_SEQUENCE.length && elapsed >= nextSpawnAt) {
            const type = MIXED_TYPE_SEQUENCE[spawned];
            const start = DEFAULT_BATTLEFIELD.enemyPath[0];
            sim.spawnEnemyAt(type, start.x, start.y, { pathIndex: 1 });
            spawned += 1;
            nextSpawnAt += spawnIntervalSec;
        }

        sim.update(V2_EXPERIMENT_DT);
        elapsed += V2_EXPERIMENT_DT;

        const state = sim.getRenderState();
        if (spawned === MIXED_TYPE_SEQUENCE.length && state.enemies.length === 0) {
            break;
        }
    }
    sim.completeExperimentalV2Scenario();

    const snapshot = collector.snapshot();
    const damageByEnemyType: Record<string, number> = {};
    const killsByEnemyType: Record<string, number> = {};
    for (const tower of snapshot.towers) {
        addMap(damageByEnemyType, tower.damageByEnemyType);
        addMap(killsByEnemyType, tower.killsByEnemyType);
    }

    return {
        layoutId,
        durationSec: Number(elapsed.toFixed(3)),
        status: sim.status,
        spawned,
        kills: snapshot.totalKills,
        leaks: snapshot.leaksByWave.reduce((sum, wave) => sum + wave.leaks, 0),
        damageByEnemyType,
        killsByEnemyType,
        towerDamage: snapshot.towers.map((tower) => ({
            towerId: tower.towerId,
            typeId: tower.typeId,
            slotId: tower.slotId,
            damage: tower.damage,
            kills: tower.kills,
        })),
    };
}

interface MergeWindowState {
    damage: number;
    kills: number;
    projectiles: number;
    directHits: number;
    towerDamage: Record<string, number>;
    towerKills: Record<string, number>;
    towerProjectiles: Record<string, number>;
}

function windowState(snapshot: TowerCombatSnapshot): MergeWindowState {
    const towerDamage: Record<string, number> = {};
    const towerKills: Record<string, number> = {};
    const towerProjectiles: Record<string, number> = {};
    for (const tower of snapshot.towers) {
        towerDamage[tower.towerId] = tower.damage;
        towerKills[tower.towerId] = tower.kills;
        towerProjectiles[tower.towerId] = tower.projectiles;
    }
    return {
        damage: snapshot.totalDamage,
        kills: snapshot.totalKills,
        projectiles: snapshot.totalProjectiles,
        directHits: snapshot.totalDirectHits,
        towerDamage,
        towerKills,
        towerProjectiles,
    };
}

function subtractMaps(a: Record<string, number>, b: Record<string, number>): Record<string, number> {
    const result: Record<string, number> = {};
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        result[key] = (a[key] ?? 0) - (b[key] ?? 0);
    }
    return result;
}

function runMergeExperiment(): MergeExperimentResult {
    const spawnPoint = { x: 300, y: 80 };
    const spawnIntervalSec = 0.25;
    const mergeAtSec = 8;
    const durationSec = 16;

    const beforeDeployments: V2TowerDeployment[] = [
        { towerId: 'merge-rapid-a', typeId: 'rapid', level: 1, slotId: 'slot-1', x: 330, y: 72, range: 130 },
        { towerId: 'merge-rapid-b', typeId: 'rapid', level: 1, slotId: 'slot-2', x: 215, y: 10, range: 130 },
    ];
    const mergedDeployment: V2TowerDeployment = {
        towerId: 'merge-rapid-c',
        typeId: 'rapid',
        level: 2,
        slotId: 'slot-1',
        x: 330,
        y: 72,
        range: 138,
    };

    const collector = new TowerCombatStatsCollector();
    const rng = createSeededRng(V2_EXPERIMENT_SEED + 1);
    const sim = new BattleSimulation({
        level: V2_EXPERIMENT_LEVEL,
        derived: applyUpgradesToConfig({}),
        rng,
        critRng: rng,
        skillDrawRng: rng,
        stats: collector,
        towerCombat: {
            enabled: true,
            deployments: beforeDeployments,
            mainCannonEnabled: false,
        },
    });
    sim.startExperimentalManualScenario();

    let elapsed = 0;
    let nextSpawnAt = 0;
    let merged = false;
    const beforeStart = windowState(collector.snapshot());
    let beforeEnd: MergeWindowState | null = null;

    while (elapsed < durationSec) {
        if (elapsed >= nextSpawnAt) {
            // 固定位置、速度 0，仅用于制造可重复的持续目标；不修改敌人基础属性。
            sim.spawnEnemyAt('normal', spawnPoint.x, spawnPoint.y, {
                speed: 0,
                pathIndex: 1,
            });
            nextSpawnAt += spawnIntervalSec;
        }

        sim.update(V2_EXPERIMENT_DT);
        elapsed += V2_EXPERIMENT_DT;

        if (!merged && elapsed >= mergeAtSec) {
            beforeEnd = windowState(collector.snapshot());
            sim.removeV2Tower('merge-rapid-a');
            sim.removeV2Tower('merge-rapid-b');
            sim.upsertV2Tower(mergedDeployment);
            merged = true;
        }
    }

    const finalSnapshot = collector.snapshot();
    const finalState = windowState(finalSnapshot);
    if (!beforeEnd) {
        throw new Error('合并实验未在 8 秒处完成快照');
    }

    const before: MergeWindowResult = {
        phase: 'before',
        durationSec: mergeAtSec,
        damage: beforeEnd.damage - (beforeStart?.damage ?? 0),
        kills: beforeEnd.kills - (beforeStart?.kills ?? 0),
        projectiles: beforeEnd.projectiles - (beforeStart?.projectiles ?? 0),
        directHits: beforeEnd.directHits - (beforeStart?.directHits ?? 0),
        hitRate: rate(
            beforeEnd.directHits - (beforeStart?.directHits ?? 0),
            beforeEnd.projectiles - (beforeStart?.projectiles ?? 0),
        ),
        towerDamage: subtractMaps(beforeEnd.towerDamage, beforeStart?.towerDamage ?? {}),
        towerKills: subtractMaps(beforeEnd.towerKills, beforeStart?.towerKills ?? {}),
        towerProjectiles: subtractMaps(beforeEnd.towerProjectiles, beforeStart?.towerProjectiles ?? {}),
    };

    const after: MergeWindowResult = {
        phase: 'after',
        durationSec: durationSec - mergeAtSec,
        damage: finalState.damage - beforeEnd.damage,
        kills: finalState.kills - beforeEnd.kills,
        projectiles: finalState.projectiles - beforeEnd.projectiles,
        directHits: finalState.directHits - beforeEnd.directHits,
        hitRate: rate(
            finalState.directHits - beforeEnd.directHits,
            finalState.projectiles - beforeEnd.projectiles,
        ),
        towerDamage: subtractMaps(finalState.towerDamage, beforeEnd.towerDamage),
        towerKills: subtractMaps(finalState.towerKills, beforeEnd.towerKills),
        towerProjectiles: subtractMaps(finalState.towerProjectiles, beforeEnd.towerProjectiles),
    };

    const newTower = finalSnapshot.towers.find((tower) => tower.towerId === mergedDeployment.towerId);
    const oldUidRetainedDamageAfterMerge =
        (finalState.towerDamage['merge-rapid-a'] ?? 0) - (beforeEnd.towerDamage['merge-rapid-a'] ?? 0) +
        (finalState.towerDamage['merge-rapid-b'] ?? 0) - (beforeEnd.towerDamage['merge-rapid-b'] ?? 0);

    return {
        scenario: 'fixed stationary normal targets; two rapid Lv1 merged into one rapid Lv2 at 8s',
        spawnPoint,
        spawnIntervalSec,
        mergeAtSec,
        before,
        after,
        newTower: newTower
            ? {
                  towerId: newTower.towerId,
                  typeId: newTower.typeId,
                  level: newTower.level,
                  damage: after.towerDamage[mergedDeployment.towerId] ?? 0,
                  kills: after.towerKills[mergedDeployment.towerId] ?? 0,
                  projectiles: after.towerProjectiles[mergedDeployment.towerId] ?? 0,
                  directHits: newTower.directHits,
                  hitRate: summarizeTowerHitRate(newTower),
              }
            : {
                  towerId: mergedDeployment.towerId,
                  typeId: mergedDeployment.typeId,
                  level: mergedDeployment.level,
                  damage: 0,
                  kills: 0,
                  projectiles: 0,
                  directHits: 0,
                  hitRate: null,
              },
        oldUidRetainedDamageAfterMerge,
    };
}

function csvEscape(value: unknown): string {
    const text = value === null || value === undefined ? '' : String(value);
    if (/[",\n]/.test(text)) {
        return `"${text.replace(/"/g, '""')}"`;
    }
    return text;
}

function writeCsv(filePath: string, rows: Array<Record<string, unknown>>): void {
    if (rows.length === 0) {
        return;
    }
    const headers = Object.keys(rows[0]);
    const lines = [
        headers.join(','),
        ...rows.map((row) => headers.map((header) => csvEscape(row[header])).join(',')),
    ];
    writeFileSync(filePath, `\uFEFF${lines.join('\n')}\n`, 'utf8');
}

function main(): void {
    const layouts = (Object.keys(V2_TOWER_EXPERIMENT_LAYOUTS) as V2ExperimentLayoutId[]).map(runLayout);
    const mixedTypeProbes = (Object.keys(V2_TOWER_EXPERIMENT_LAYOUTS) as V2ExperimentLayoutId[]).map(
        runMixedTypeProbe,
    );
    const mergeExperiment = runMergeExperiment();
    const output: ExperimentOutput = {
        schemaVersion: 1,
        generatedBy: 'tests/runV2TowerCombatExperiment.ts',
        seed: V2_EXPERIMENT_SEED,
        level: V2_EXPERIMENT_LEVEL,
        dtSec: V2_EXPERIMENT_DT,
        maxSimSec: V2_EXPERIMENT_MAX_SIM_SEC,
        mainCannonEnabled: false,
        note: '固定 Level1 波次与敌人属性；v2 炮塔独立冷却/索敌；旧主炮关闭；技能随机流固定，但 v2 子弹不接入旧技能效果。mixedTypeProbes 是额外的固定混合类型出生序列，不替代正式波次。',
        layouts,
        mixedTypeProbes,
        mergeExperiment,
    };

    const outDir = 'docs/gameplay/simulation-results/20261229-v2-tower-combat';
    mkdirSync(outDir, { recursive: true });
    writeFileSync(`${outDir}/results.json`, JSON.stringify(output, null, 2), 'utf8');

    writeCsv(
        `${outDir}/layout-summary.csv`,
        layouts.map((row) => ({
            layout: row.layoutId,
            label: row.label,
            status: row.status,
            battleTimeSec: row.battleTimeSec,
            wave: row.wave,
            livesRemaining: row.livesRemaining,
            maxLives: row.maxLives,
            kills: row.killCount,
            leaks: row.leakCount,
            damage: row.totalDamage,
            projectiles: row.totalProjectiles,
            directHits: row.totalDirectHits,
            hitRate: row.hitRate === null ? '' : row.hitRate.toFixed(6),
            c1Damage: row.c1?.damage ?? 0,
            c1Kills: row.c1?.kills ?? 0,
            c1DamageShare: row.c1?.damageShare === null || row.c1?.damageShare === undefined ? '' : row.c1.damageShare.toFixed(6),
            c1KillShare: row.c1?.killShare === null || row.c1?.killShare === undefined ? '' : row.c1.killShare.toFixed(6),
        })),
    );

    writeCsv(
        `${outDir}/tower-summary.csv`,
        layouts.flatMap((layout) =>
            layout.towers.map((tower) => ({
                layout: layout.layoutId,
                towerId: tower.towerId,
                type: tower.typeId,
                level: tower.level,
                slot: tower.slotId,
                damage: tower.damage,
                kills: tower.kills,
                projectiles: tower.projectiles,
                directHits: tower.directHits,
                hitRate: tower.hitRate === null ? '' : tower.hitRate.toFixed(6),
            })),
        ),
    );

    writeCsv(
        `${outDir}/enemy-type-damage.csv`,
        layouts.flatMap((layout) =>
            Object.entries(layout.damageByEnemyType).map(([type, damage]) => ({
                layout: layout.layoutId,
                enemyType: type,
                damage,
                kills: layout.killsByEnemyType[type] ?? 0,
            })),
        ),
    );

    writeCsv(
        `${outDir}/mixed-type-probes.csv`,
        mixedTypeProbes.flatMap((probe) =>
            Object.entries(probe.damageByEnemyType).map(([type, damage]) => ({
                layout: probe.layoutId,
                durationSec: probe.durationSec,
                status: probe.status,
                spawned: probe.spawned,
                kills: probe.kills,
                leaks: probe.leaks,
                enemyType: type,
                damage,
                killsByType: probe.killsByEnemyType[type] ?? 0,
            })),
        ),
    );

    console.log(JSON.stringify(output, null, 2));
}

main();
