/**
 * 《弹射防线》2.0 第三阶段 E：经济压力、构筑决策与合成桥接实验。
 *
 * 隔离边界：
 * - 不接入正式 GameManager、游戏入口、UI、广告、存档或局外成长；
 * - 不修改正式炮塔数值、敌人属性、路径、波次、TowerRoster/TowerMergeSystem 业务规则；
 * - 经济参数、压力怪数量、手动出生位置均为测试侧实验参数，不是正式配置；
 * - 主实验复用第二阶段 D 的真实 BattleSimulation、TowerRoster、TowerMergeSystem、
 *   波次收入/招募/合成适配器和固定随机流。
 */

import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { BattleSimulation } from '../assets/scripts/battle/BattleSimulation';
import { DEFAULT_BATTLEFIELD } from '../assets/scripts/battle/BattlefieldConfig';
import { TowerCombatStatsCollector } from '../assets/scripts/battle/TowerCombatStats';
import { createFireProfile } from '../assets/scripts/battle/TowerFireProfile';
import {
    selectTowerTarget,
    type TowerCombatEnemy,
    type V2TowerDeployment,
} from '../assets/scripts/battle/TowerCombatSystem';
import { TowerMergeSystem } from '../assets/scripts/battle/TowerMergeSystem';
import { TowerRoster } from '../assets/scripts/battle/TowerRoster';
import { createDefaultSlotLayout } from '../assets/scripts/battle/TowerLayoutConfig';
import { applyUpgradesToConfig } from '../assets/scripts/progression/UpgradeManager';
import type { TowerLevel, TowerTypeId } from '../assets/scripts/battle/TowerConfig';
import {
    aggregateRows,
    buildRunSummary,
    buildScenarios,
    canonicalContext,
    defaultEconomy,
    runScenario,
} from './runV2MergeEconomyExperiment';

const OUTPUT_DIR = 'docs/gameplay/simulation-results/20261229-v2-economy-pressure';
const SEED_BASE = 20261231;
const SEED_COUNT = 30;
const LEVELS = [1, 2, 3] as const;
const DT = 0.05;
const MAX_SIM_SEC = 900;
const TOTAL_WAVES = 10;
const PATH = DEFAULT_BATTLEFIELD.enemyPath;
const SLOT_POSITIONS: Record<string, { x: number; y: number }> = {
    'slot-1': { x: 330, y: 72 },
    'slot-2': { x: -100, y: -190 },
    'slot-3': { x: -332, y: -190 },
};
const ENEMY_TYPES = ['normal', 'fast', 'tank', 'boss'] as const;
type EnemyType = (typeof ENEMY_TYPES)[number];
type LevelId = (typeof LEVELS)[number];
type PolicyId = 'recruit-first' | 'merge-first' | 'retain-low' | 'dynamic';
type Scenario = ReturnType<typeof buildScenarios>[number];
type RunContext = ReturnType<typeof runScenario>;

interface EconomyConfig {
    economyId: string;
    label: string;
    initialEnergy: number;
    waveIncome: number;
    mergeCost: number;
    recruitCosts: Record<TowerTypeId, number>;
    offerCount: number;
    typeProbabilities: Record<TowerTypeId, number>;
    dynamic: {
        heavyTankMin: number;
        heavyBossMin: number;
        rapidFastMin: number;
        rapidNormalMin: number;
    };
}

interface RunRow extends Record<string, unknown> {
    seed: number;
    level: number;
    economyId: string;
    economyLabel: string;
    policy: PolicyId;
}

interface CompositionRow {
    seed: number;
    level: number;
    economyId: string;
    policy: PolicyId;
    sequenceHash: string;
    logicalActionCount: number;
    firstDecisionWave: number | null;
    recruitCount: number;
    mergeCount: number;
    levelDistribution: string;
    slotOccupancy: string;
    finalEnergy: number;
    towerCount: number;
    emptySlots: number;
}

interface EnemyTypeRow {
    seed: number;
    level: number;
    economyId: string;
    policy: PolicyId;
    enemyType: EnemyType;
    damage: number;
    kills: number;
    leaks: number;
}

interface SlotEnemyRow {
    seed: number;
    level: number;
    economyId: string;
    policy: PolicyId;
    towerId: string;
    towerType: TowerTypeId;
    towerLevel: TowerLevel;
    slotId: string;
    damage: number;
    kills: number;
    projectiles: number;
    directHits: number;
    damageByEnemyType: string;
    killsByEnemyType: string;
}

interface PressureCase {
    caseId: string;
    pressure: 'fast' | 'tank' | 'boss' | 'boss-mixed';
    enemyType: EnemyType;
    enemyCount: number;
    extraEnemies: Partial<Record<EnemyType, number>>;
    towers: Array<{ typeId: TowerTypeId; level: TowerLevel; slotId: string }>;
    mergeTiming: 'before-spawn' | 'after-2-sec' | 'none';
    recruitAfterMerge?: TowerTypeId;
    description: string;
}

interface PressureRow {
    seed: number;
    caseId: string;
    pressure: string;
    enemyType: EnemyType;
    enemyCount: number;
    towerSpec: string;
    mergeTiming: string;
    recruitAfterMerge: string;
    cleared: boolean;
    zeroLeakClear: boolean;
    status: string;
    durationSec: number;
    kills: number;
    leaks: number;
    unresolvedCount: number;
    truncated: boolean;
    damage: number;
    damageByEnemyType: string;
    killsByEnemyType: string;
    mergeSucceeded: boolean;
    replacementRecruitSucceeded: boolean;
    oldUidRetired: boolean;
    newUidActive: boolean;
    energyAfter: number;
}

interface BridgeCheckRow {
    seed: number;
    checkId: string;
    passed: boolean;
    detail: string;
}

function round3(value: number): number {
    return Math.round(value * 1000) / 1000;
}

function csvCell(value: unknown): string {
    if (value === null || value === undefined) return '';
    const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function writeCsv(filePath: string, rows: Array<Record<string, unknown>>, columns: string[]): void {
    const body = rows.map((row) => columns.map((column) => csvCell(row[column])).join(','));
    writeFileSync(filePath, `﻿${[columns.join(','), ...body].join('\r\n')}`, 'utf8');
}

function ensureDir(path: string): void {
    mkdirSync(path, { recursive: true });
}

function createEconomies(): EconomyConfig[] {
    const base = defaultEconomy();
    return [
        {
            economyId: 'd-baseline',
            label: 'D阶段基准：初始120/波收入30/合成10/rapid20-heavy30',
            ...base,
        },
        {
            economyId: 'loose',
            label: '宽松：初始180/波收入45/合成5/rapid15-heavy25',
            ...base,
            initialEnergy: 180,
            waveIncome: 45,
            mergeCost: 5,
            recruitCosts: { rapid: 15, heavy: 25, scatter: 20 },
        },
        {
            economyId: 'moderate',
            label: '适中：初始100/波收入24/合成12/rapid22-heavy32',
            ...base,
            initialEnergy: 100,
            waveIncome: 24,
            mergeCost: 12,
            recruitCosts: { rapid: 22, heavy: 32, scatter: 27 },
        },
        {
            economyId: 'tight',
            label: '紧张：初始60/波收入14/合成20/rapid28-heavy40',
            ...base,
            initialEnergy: 60,
            waveIncome: 14,
            mergeCost: 20,
            recruitCosts: { rapid: 28, heavy: 40, scatter: 34 },
        },
    ];
}

function logicalActionHash(ctx: RunContext): string {
    const text = ctx.actions
        .filter((action) => action.kind !== 'income')
        .map((action) => [
            action.wave,
            action.kind,
            action.success,
            action.reason,
            action.typeId ?? '',
            action.slotId ?? '',
        ].join('|'))
        .join(';;');
    return createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 16);
}

function firstDecisionWave(ctx: RunContext): number | null {
    const waves = ctx.actions
        .filter((action) => action.kind !== 'income')
        .map((action) => action.wave)
        .filter((wave) => Number.isFinite(wave));
    return waves.length ? Math.min(...waves) : null;
}

function addEconomyFields(row: Record<string, unknown>, economy: EconomyConfig, policy: PolicyId): Record<string, unknown> {
    return {
        ...row,
        economyId: economy.economyId,
        economyLabel: economy.label,
        policy,
    };
}

function buildPressureCases(): PressureCase[] {
    const pair = (typeId: TowerTypeId): PressureCase['towers'] => [
        { typeId, level: 1, slotId: 'slot-1' },
        { typeId, level: 1, slotId: 'slot-3' },
    ];
    const merged = (typeId: TowerTypeId): PressureCase['towers'] => [
        { typeId, level: 2, slotId: 'slot-1' },
    ];
    const make = (
        caseId: string,
        pressure: PressureCase['pressure'],
        enemyType: EnemyType,
        enemyCount: number,
        towers: PressureCase['towers'],
        mergeTiming: PressureCase['mergeTiming'],
        description: string,
        extraEnemies: Partial<Record<EnemyType, number>> = {},
        recruitAfterMerge?: TowerTypeId,
    ): PressureCase => ({
        caseId,
        pressure,
        enemyType,
        enemyCount,
        extraEnemies,
        towers,
        mergeTiming,
        recruitAfterMerge,
        description,
    });

    const cases: PressureCase[] = [];
    for (const [pressure, type, count] of [
        ['fast', 'fast', 12],
        ['tank', 'tank', 8],
    ] as const) {
        cases.push(make(`${pressure}-rapid-pair`, pressure, type, count, pair('rapid'), 'none', `${type}压力：rapid双Lv1`));
        cases.push(make(`${pressure}-rapid-lv2`, pressure, type, count, merged('rapid'), 'none', `${type}压力：rapid Lv2`));
        cases.push(make(`${pressure}-heavy-pair`, pressure, type, count, pair('heavy'), 'none', `${type}压力：heavy双Lv1`));
        cases.push(make(`${pressure}-heavy-lv2`, pressure, type, count, merged('heavy'), 'none', `${type}压力：heavy Lv2`));
    }

    cases.push(make(
        'boss-heavy-pair',
        'boss-mixed',
        'boss',
        1,
        pair('heavy'),
        'none',
        'Boss波混合压力：heavy双Lv1',
        { normal: 4 },
    ));
    cases.push(make(
        'boss-heavy-lv2-before',
        'boss-mixed',
        'boss',
        1,
        pair('heavy'),
        'before-spawn',
        'Boss波混合压力：heavy波前合成Lv2',
        { normal: 4 },
    ));
    cases.push(make(
        'boss-heavy-lv2-after-2s',
        'boss-mixed',
        'boss',
        1,
        pair('heavy'),
        'after-2-sec',
        'Boss出场后2秒合成Lv2，观察已开火子弹与短期火力损失',
        { normal: 4 },
    ));
    cases.push(make(
        'tank-heavy-merge-rapid-fill',
        'tank',
        'tank',
        8,
        pair('heavy'),
        'before-spawn',
        'tank压力：heavy合成后空出E2并补rapid',
        {},
        'rapid',
    ));
    return cases;
}

function createManualSim(seed: number, towers: V2TowerDeployment[]): {
    sim: BattleSimulation;
    stats: TowerCombatStatsCollector;
} {
    const rng = (() => {
        let state = seed >>> 0;
        return () => {
            state += 0x6d2b79f5;
            let t = state;
            t = Math.imul(t ^ (t >>> 15), t | 1);
            t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    })();
    const stats = new TowerCombatStatsCollector();
    const sim = new BattleSimulation({
        level: 1,
        derived: applyUpgradesToConfig({}),
        rng,
        critRng: rng,
        skillDrawRng: rng,
        stats,
        towerCombat: { enabled: true, deployments: towers, mainCannonEnabled: false },
    });
    sim.startExperimentalManualScenario();
    return { sim, stats };
}

function deploymentFor(tower: { typeId: TowerTypeId; level: TowerLevel; slotId: string }): V2TowerDeployment {
    const position = SLOT_POSITIONS[tower.slotId] ?? { x: 0, y: 0 };
    const profile = createFireProfile(tower.typeId, tower.level);
    return {
        towerId: `${tower.typeId}-${tower.level}-${tower.slotId}`,
        typeId: tower.typeId,
        level: tower.level,
        slotId: tower.slotId,
        x: position.x,
        y: position.y,
        range: profile.range,
    };
}

function runPressureCase(seed: number, testCase: PressureCase): PressureRow {
    const initialDeployments = testCase.towers.map(deploymentFor);
    const { sim, stats } = createManualSim(seed, initialDeployments);

    const roster = new TowerRoster({ initialEnergy: 120, uidPrefix: `e-pressure-${seed}` });
    const mergeSystem = new TowerMergeSystem(roster);
    const uids: string[] = [];
    for (const tower of testCase.towers) {
        const created = roster.createTower(tower.typeId, tower.level);
        if (created.ok && created.tower) {
            roster.deployTower(created.tower.uid, tower.slotId);
            uids.push(created.tower.uid);
        }
    }

    const sync = (): void => {
        const deployments = roster.listDeployed().map((tower) => {
            const slot = roster.getSlotForTower(tower.uid);
            const slotId = slot?.slotId ?? 'slot-1';
            const position = SLOT_POSITIONS[slotId] ?? { x: 0, y: 0 };
            const profile = createFireProfile(tower.typeId, tower.level);
            return {
                towerId: tower.uid,
                typeId: tower.typeId,
                level: tower.level,
                slotId,
                x: position.x,
                y: position.y,
                range: profile.range,
            } satisfies V2TowerDeployment;
        });
        sim.syncV2Towers(deployments);
    };

    let mergeSucceeded = false;
    let replacementSucceeded = false;
    let oldUidRetired = false;
    let newUidActive = false;
    let mergedUid: string | null = null;

    const doMerge = (): void => {
        if (testCase.mergeTiming === 'none' || uids.length < 2) return;
        const result = mergeSystem.merge(uids[0], uids[1]);
        if (!result.ok || !result.newTower) return;
        mergeSucceeded = true;
        mergedUid = result.newTower.uid;
        oldUidRetired = !roster.isTowerUidActive(uids[0]) && !roster.isTowerUidActive(uids[1]);
        newUidActive = roster.isTowerUidActive(mergedUid);
        sync();

        if (testCase.recruitAfterMerge) {
            const freedSlot = result.freedSlotIds?.[0];
            if (freedSlot) {
                const created = roster.createTower(testCase.recruitAfterMerge, 1);
                if (created.ok && created.tower) {
                    const deploy = roster.deployTower(created.tower.uid, freedSlot);
                    replacementSucceeded = deploy.ok;
                    if (deploy.ok) sync();
                }
            }
        }
    };

    if (testCase.mergeTiming === 'before-spawn') {
        doMerge();
    }

    // 手动压力场景把出生点沿首段路径错开，避免所有敌人完全重叠后夸大溅射收益。
    const firstPoint = PATH[0];
    const secondPoint = PATH[1];
    const firstSegmentLength = Math.hypot(secondPoint.x - firstPoint.x, secondPoint.y - firstPoint.y);
    let spawnIndex = 0;
    const spawnAlongFirstSegment = (type: EnemyType): void => {
        const offset = Math.min(spawnIndex * 24, Math.max(0, firstSegmentLength - 24));
        const ratio = firstSegmentLength > 0 ? offset / firstSegmentLength : 0;
        const x = firstPoint.x + (secondPoint.x - firstPoint.x) * ratio;
        const y = firstPoint.y + (secondPoint.y - firstPoint.y) * ratio;
        sim.spawnEnemyAt(type, x, y, { pathIndex: 1 });
        spawnIndex += 1;
    };
    for (let i = 0; i < testCase.enemyCount; i += 1) {
        spawnAlongFirstSegment(testCase.enemyType);
    }
    for (const [type, count] of Object.entries(testCase.extraEnemies) as Array<[EnemyType, number]>) {
        for (let i = 0; i < count; i += 1) {
            spawnAlongFirstSegment(type);
        }
    }

    let elapsed = 0;
    let mergeAfter2SecDone = false;
    while (elapsed < 180 && sim.phase !== 'lost') {
        sim.update(DT);
        elapsed += DT;
        if (testCase.mergeTiming === 'after-2-sec' && !mergeAfter2SecDone && elapsed >= 2) {
            mergeAfter2SecDone = true;
            doMerge();
        }
        if (sim.getRenderState().enemies.length === 0) break;
    }

    const totalSpawned = testCase.enemyCount
        + Object.values(testCase.extraEnemies).reduce((sum, count) => sum + count, 0);
    const snapshot = stats.snapshot();
    const damageByEnemyType: Record<string, number> = {};
    const killsByEnemyType: Record<string, number> = {};
    for (const enemyType of ENEMY_TYPES) {
        damageByEnemyType[enemyType] = snapshot.towers.reduce(
            (sum, tower) => sum + (tower.damageByEnemyType[enemyType] ?? 0),
            0,
        );
        killsByEnemyType[enemyType] = snapshot.towers.reduce(
            (sum, tower) => sum + (tower.killsByEnemyType[enemyType] ?? 0),
            0,
        );
    }
    const leaks = snapshot.leaksByWave.reduce((sum, wave) => sum + wave.leaks, 0);
    const unresolvedCount = Math.max(0, totalSpawned - snapshot.totalKills - leaks);
    const truncated = sim.phase === 'lost'
        || elapsed >= 180
        || sim.getRenderState().enemies.length > 0;
    const zeroLeakClear = !truncated && leaks === 0 && unresolvedCount === 0;

    return {
        seed,
        caseId: testCase.caseId,
        pressure: testCase.pressure,
        enemyType: testCase.enemyType,
        enemyCount: totalSpawned,
        towerSpec: testCase.towers.map((t) => `${t.typeId}-Lv${t.level}@${t.slotId}`).join('|'),
        mergeTiming: testCase.mergeTiming,
        recruitAfterMerge: testCase.recruitAfterMerge ?? '',
        cleared: sim.phase !== 'lost' && sim.getRenderState().enemies.length === 0,
        zeroLeakClear,
        status: sim.phase,
        durationSec: round3(sim.getBattleTime()),
        kills: snapshot.totalKills,
        leaks,
        unresolvedCount,
        truncated,
        damage: round3(snapshot.totalDamage),
        damageByEnemyType: JSON.stringify(damageByEnemyType),
        killsByEnemyType: JSON.stringify(killsByEnemyType),
        mergeSucceeded,
        replacementRecruitSucceeded: replacementSucceeded,
        oldUidRetired,
        newUidActive,
        energyAfter: roster.getEnergy(),
    };
}

function runBridgeChecks(seed: number): BridgeCheckRow[] {
    const rows: BridgeCheckRow[] = [];
    const record = (checkId: string, passed: boolean, detail: string): void => {
        rows.push({ seed, checkId, passed, detail });
    };

    // 1. 旧 UID 发射后、命中前移除；在途弹保留旧来源，新 UID 不继承伤害。
    {
        const stats = new TowerCombatStatsCollector();
        const rng = (() => {
            let state = seed >>> 0;
            return () => {
                state = (state + 0x6d2b79f5) >>> 0;
                return state / 4294967296;
            };
        })();
        const sim = new BattleSimulation({
            level: 1,
            derived: applyUpgradesToConfig({}),
            rng,
            critRng: rng,
            skillDrawRng: rng,
            stats,
            towerCombat: {
                enabled: true,
                mainCannonEnabled: false,
                deployments: [{
                    towerId: 'bridge-old', typeId: 'rapid', level: 1, slotId: 'slot-1', x: 330, y: 72,
                }],
            },
        });
        sim.startExperimentalManualScenario();
        sim.spawnEnemyAt('normal', 250, 80, { hp: 1000, maxHp: 1000, speed: 0, pathIndex: 1 });
        sim.update(0.01);
        const internal = sim as unknown as { bullets: Array<{ source?: { towerId?: string } }> };
        const bulletSource = internal.bullets[0]?.source?.towerId ?? null;
        sim.removeV2Tower('bridge-old');
        sim.upsertV2Tower({
            towerId: 'bridge-new', typeId: 'rapid', level: 2, slotId: 'slot-1', x: 330, y: 72,
        });
        sim.update(0.12);
        const snapshot = stats.snapshot();
        const oldStat = snapshot.towers.find((tower) => tower.towerId === 'bridge-old');
        const newStat = snapshot.towers.find((tower) => tower.towerId === 'bridge-new');
        const passed = bulletSource === 'bridge-old'
            && oldStat?.damage === 9
            && oldStat.projectiles === 1
            && (newStat?.damage ?? 0) > 0
            && sim.getV2TowerRuntimes().every((runtime) => runtime.towerId !== 'bridge-old');
        record('inflight-source-and-attribution', passed, JSON.stringify({
            bulletSource,
            oldDamage: oldStat?.damage ?? 0,
            newDamage: newStat?.damage ?? 0,
            runtimeIds: sim.getV2TowerRuntimes().map((r) => r.towerId),
        }));
    }

    // 2. 非法合成不修改 roster；测试适配器的扣费退款由调用方负责，这里验证领域事务本身。
    {
        const roster = new TowerRoster({ initialEnergy: 100, uidPrefix: `bridge-fail-${seed}` });
        const merge = new TowerMergeSystem(roster);
        const rapid = roster.createTower('rapid', 1).tower!;
        const heavy = roster.createTower('heavy', 1).tower!;
        const before = JSON.stringify(roster.getSnapshot());
        const result = merge.merge(rapid.uid, heavy.uid);
        const after = JSON.stringify(roster.getSnapshot());
        record('failed-merge-no-mutation', !result.ok && result.reason === 'different-type' && before === after,
            result.reason ?? 'unexpected-success');
    }

    // 3. 连续：合成释放槽位、招募补位、战斗同步，旧 UID 不恢复，新 UID 与补位 UID 同时运行。
    {
        const roster = new TowerRoster({ initialEnergy: 120, uidPrefix: `bridge-seq-${seed}` });
        const merge = new TowerMergeSystem(roster);
        const a = roster.createTower('rapid', 1).tower!;
        const b = roster.createTower('rapid', 1).tower!;
        roster.deployTower(a.uid, 'slot-1');
        roster.deployTower(b.uid, 'slot-3');
        const merged = merge.merge(a.uid, b.uid);
        const replacement = roster.createTower('rapid', 1).tower!;
        const freedSlot = merged.ok ? merged.freedSlotIds?.[0] : undefined;
        const deploy = freedSlot ? roster.deployTower(replacement.uid, freedSlot) : { ok: false };
        const { sim } = createManualSim(seed, []);
        const deployments = roster.listDeployed().map((tower) => {
            const slot = roster.getSlotForTower(tower.uid);
            const slotId = slot?.slotId ?? 'slot-1';
            const p = SLOT_POSITIONS[slotId];
            return {
                towerId: tower.uid, typeId: tower.typeId, level: tower.level, slotId, x: p.x, y: p.y,
            } satisfies V2TowerDeployment;
        });
        sim.syncV2Towers(deployments);
        const runtimes = sim.getV2TowerRuntimes();
        const passed = merged.ok
            && deploy.ok
            && !roster.isTowerUidActive(a.uid)
            && !roster.isTowerUidActive(b.uid)
            && roster.isTowerUidActive(merged.newTower!.uid)
            && roster.isTowerUidActive(replacement.uid)
            && runtimes.length === 2
            && runtimes.some((r) => r.towerId === merged.newTower!.uid)
            && runtimes.some((r) => r.towerId === replacement.uid);
        record('merge-recruit-deploy-sequential', passed, JSON.stringify({
            targetSlot: merged.targetSlotId,
            freedSlot,
            runtimeIds: runtimes.map((r) => r.towerId),
        }));
    }

    // 4. Lv2 连续合成 Lv3：UID 单调、槽位释放、旧等级 UID 全部退休。
    {
        const roster = new TowerRoster({ initialEnergy: 120, uidPrefix: `bridge-lv3-${seed}` });
        const merge = new TowerMergeSystem(roster);
        const a = roster.createTower('heavy', 2).tower!;
        const b = roster.createTower('heavy', 2).tower!;
        roster.deployTower(a.uid, 'slot-2');
        roster.deployTower(b.uid, 'slot-1');
        const result = merge.merge(a.uid, b.uid);
        const passed = result.ok
            && result.newTower?.level === 3
            && !roster.isTowerUidActive(a.uid)
            && !roster.isTowerUidActive(b.uid)
            && roster.getSlots().filter((slot) => slot.towerUid).length === 1;
        record('continuous-lv3-merge', passed, result.ok ? `newLevel=${result.newTower?.level}` : result.reason ?? 'failed');
    }

    return rows;
}

function main(): void {
    ensureDir(OUTPUT_DIR);
    const economies = createEconomies();
    const policyScenarios = buildScenarios().filter((scenario) => scenario.group === 'D-policy-economy');
    const seeds = Array.from({ length: SEED_COUNT }, (_, index) => SEED_BASE + index);

    const summaries: Array<Record<string, unknown>> = [];
    const compositions: CompositionRow[] = [];
    const economyWaves: Array<Record<string, unknown>> = [];
    const towerOutput: Array<Record<string, unknown>> = [];
    const waveCombatRows: Array<Record<string, unknown>> = [];
    const targetRows: Array<Record<string, unknown>> = [];
    const actionRows: Array<Record<string, unknown>> = [];
    const enemyRows: EnemyTypeRow[] = [];
    const slotRows: SlotEnemyRow[] = [];
    const sequenceRows: Array<Record<string, unknown>> = [];
    const pairwiseRows: Array<Record<string, unknown>> = [];
    const repeatChecks: Array<Record<string, unknown>> = [];

    let runCount = 0;
    for (const level of LEVELS) {
        for (const seed of seeds) {
            for (const economy of economies) {
                for (const scenario of policyScenarios) {
                    const policy = scenario.scenarioId.replace('D-', '') as PolicyId;
                    const ctx = runScenario({ seed, level, scenario, economy });
                    const summary = buildRunSummary(ctx);
                    const row = addEconomyFields(summary as unknown as Record<string, unknown>, economy, policy);
                    summaries.push(row);
                    runCount += 1;

                    compositions.push({
                        seed,
                        level,
                        economyId: economy.economyId,
                        policy,
                        sequenceHash: logicalActionHash(ctx),
                        logicalActionCount: ctx.actions.filter((a) => a.kind !== 'income').length,
                        firstDecisionWave: firstDecisionWave(ctx),
                        recruitCount: summary.recruitCount,
                        mergeCount: summary.mergeCount,
                        levelDistribution: summary.levelDistribution,
                        slotOccupancy: summary.slotOccupancy,
                        finalEnergy: summary.finalEnergy,
                        towerCount: summary.towerCount,
                        emptySlots: summary.emptySlots,
                    });

                    for (const wave of ctx.economyRows) {
                        economyWaves.push(addEconomyFields(wave as unknown as Record<string, unknown>, economy, policy));
                    }
                    for (const item of ctx.waveRows) {
                        towerOutput.push(addEconomyFields(item as unknown as Record<string, unknown>, economy, policy));
                    }
                    for (const item of ctx.targetRows) {
                        targetRows.push(addEconomyFields(item as unknown as Record<string, unknown>, economy, policy));
                    }
                    for (const action of ctx.actions) {
                        actionRows.push(addEconomyFields(action as unknown as Record<string, unknown>, economy, policy));
                    }

                    const snapshot = ctx.stats.snapshot();
                    const waveCombatMap = new Map<number, {
                        wave: number;
                        finalized: boolean;
                        towerIds: Set<string>;
                        activeWaveSec: number;
                        damage: number;
                        kills: number;
                        projectiles: number;
                        directHits: number;
                        leaks: number;
                        leakedByEnemyType: Record<string, number>;
                    }>();
                    const ensureWaveCombat = (wave: number) => {
                        let row = waveCombatMap.get(wave);
                        if (!row) {
                            row = {
                                wave,
                                finalized: false,
                                towerIds: new Set<string>(),
                                activeWaveSec: 0,
                                damage: 0,
                                kills: 0,
                                projectiles: 0,
                                directHits: 0,
                                leaks: 0,
                                leakedByEnemyType: {},
                            };
                            waveCombatMap.set(wave, row);
                        }
                        return row;
                    };
                    for (const item of ctx.waveRows) {
                        const wave = Number(item.wave);
                        const row = ensureWaveCombat(wave);
                        row.finalized = true;
                        row.towerIds.add(String(item.towerId));
                        row.activeWaveSec += Number(item.activeWaveSec ?? 0);
                        row.damage += Number(item.damage ?? 0);
                        row.kills += Number(item.kills ?? 0);
                        row.projectiles += Number(item.projectiles ?? 0);
                        row.directHits += Number(item.directHits ?? 0);
                    }
                    for (const leakWave of snapshot.leaksByWave) {
                        const row = ensureWaveCombat(leakWave.wave);
                        row.leaks += leakWave.leaks;
                        for (const [enemyType, count] of Object.entries(leakWave.leakedByEnemyType)) {
                            row.leakedByEnemyType[enemyType] = (row.leakedByEnemyType[enemyType] ?? 0) + count;
                        }
                    }
                    for (const row of Array.from(waveCombatMap.values()).sort((a, b) => a.wave - b.wave)) {
                        waveCombatRows.push({
                            seed,
                            level,
                            economyId: economy.economyId,
                            policy,
                            wave: row.wave,
                            combatFinalized: row.finalized,
                            towerCount: row.towerIds.size,
                            activeWaveSec: round3(row.activeWaveSec),
                            damage: round3(row.damage),
                            kills: row.kills,
                            projectiles: row.projectiles,
                            directHits: row.directHits,
                            leaks: row.leaks,
                            leakedByEnemyType: JSON.stringify(row.leakedByEnemyType),
                        });
                    }

                    for (const enemyType of ENEMY_TYPES) {
                        enemyRows.push({
                            seed,
                            level,
                            economyId: economy.economyId,
                            policy,
                            enemyType,
                            damage: snapshot.towers.reduce((sum, tower) => sum + (tower.damageByEnemyType[enemyType] ?? 0), 0),
                            kills: snapshot.towers.reduce((sum, tower) => sum + (tower.killsByEnemyType[enemyType] ?? 0), 0),
                            leaks: snapshot.leaksByWave.reduce((sum, wave) => sum + (wave.leakedByEnemyType[enemyType] ?? 0), 0),
                        });
                    }

                    for (const tower of snapshot.towers) {
                        slotRows.push({
                            seed,
                            level,
                            economyId: economy.economyId,
                            policy,
                            towerId: tower.towerId,
                            towerType: tower.typeId,
                            towerLevel: tower.level,
                            slotId: tower.slotId,
                            damage: tower.damage,
                            kills: tower.kills,
                            projectiles: tower.projectiles,
                            directHits: tower.directHits,
                            damageByEnemyType: JSON.stringify(tower.damageByEnemyType),
                            killsByEnemyType: JSON.stringify(tower.killsByEnemyType),
                        });
                    }

                    sequenceRows.push({
                        seed,
                        level,
                        economyId: economy.economyId,
                        policy,
                        sequenceHash: logicalActionHash(ctx),
                        logicalActionCount: ctx.actions.filter((a) => a.kind !== 'income').length,
                        firstDecisionWave: firstDecisionWave(ctx),
                    });

                    if (seed === SEED_BASE && level === 1) {
                        const repeatCtx = runScenario({ seed, level, scenario, economy });
                        const same = JSON.stringify(canonicalContext(ctx)) === JSON.stringify(canonicalContext(repeatCtx));
                        repeatChecks.push({
                            seed, level, economyId: economy.economyId, policy, repeatPassed: same,
                        });
                        if (!same) throw new Error(`固定种子重复结果不一致：${seed}/${level}/${economy.economyId}/${policy}`);
                    }
                }
            }
        }
        console.log(`level ${level} completed: ${runCount} runs`);
    }

    // 策略序列两两比较：只比较逻辑操作，不比较 UID、能量数值和耗时。
    const byGroup = new Map<string, Array<Record<string, unknown>>>();
    for (const row of sequenceRows) {
        const key = `${row.economyId}|${row.level}|${row.seed}`;
        const list = byGroup.get(key) ?? [];
        list.push(row);
        byGroup.set(key, list);
    }
    const policies: PolicyId[] = ['recruit-first', 'merge-first', 'retain-low', 'dynamic'];
    for (const list of byGroup.values()) {
        for (let i = 0; i < policies.length; i += 1) {
            for (let j = i + 1; j < policies.length; j += 1) {
                const a = list.find((row) => row.policy === policies[i]);
                const b = list.find((row) => row.policy === policies[j]);
                pairwiseRows.push({
                    economyId: a?.economyId ?? '',
                    level: a?.level ?? '',
                    seed: a?.seed ?? '',
                    policyA: policies[i],
                    policyB: policies[j],
                    sameLogicalSequence: a?.sequenceHash === b?.sequenceHash,
                    actionCountA: a?.logicalActionCount ?? 0,
                    actionCountB: b?.logicalActionCount ?? 0,
                });
            }
        }
    }

    // 敌人压力手动场景。
    const pressureCases = buildPressureCases();
    const pressureRows: PressureRow[] = [];
    for (const seed of seeds) {
        for (const testCase of pressureCases) {
            pressureRows.push(runPressureCase(seed, testCase));
        }
    }

    // 合成运行时桥接。
    const bridgeRows: BridgeCheckRow[] = [];
    for (const seed of seeds) {
        bridgeRows.push(...runBridgeChecks(seed));
    }

    const summaryColumns = [
        'seed', 'level', 'economyId', 'economyLabel', 'policy', 'scenarioId', 'group', 'label',
        'status', 'phase', 'win', 'timeout', 'durationSec', 'activeCombatSec', 'completedWaves',
        'reachedWave', 'livesRemaining', 'maxLives', 'kills', 'leaks', 'damage', 'projectiles',
        'directHits', 'hitRate', 'activeDps', 'recruitCount', 'mergeCount', 'recruitSpend',
        'mergeSpend', 'finalEnergy', 'towerCount', 'levelDistribution', 'slotOccupancy',
        'inventoryCount', 'emptySlots', 'decisionCounts', 'actionsJson',
    ];
    writeCsv(`${OUTPUT_DIR}/seed-summary.csv`, summaries, summaryColumns);

    writeCsv(`${OUTPUT_DIR}/strategy-composition.csv`, compositions as unknown as Array<Record<string, unknown>>, [
        'seed', 'level', 'economyId', 'policy', 'sequenceHash', 'logicalActionCount',
        'firstDecisionWave', 'recruitCount', 'mergeCount', 'levelDistribution', 'slotOccupancy',
        'finalEnergy', 'towerCount', 'emptySlots',
    ]);

    writeCsv(`${OUTPUT_DIR}/economy-wave.csv`, economyWaves, [
        'seed', 'level', 'economyId', 'policy', 'scenarioId', 'group', 'wave', 'phase',
        'energyBeforeIncome', 'income', 'energyBeforeActions', 'recruitCount', 'mergeCount',
        'recruitSpend', 'mergeSpend', 'energyAfterActions', 'nextWaveComposition',
        'nextWavePressure', 'actions',
    ]);

    writeCsv(`${OUTPUT_DIR}/tower-output.csv`, towerOutput, [
        'seed', 'level', 'economyId', 'policy', 'scenarioId', 'group', 'wave', 'towerId',
        'towerType', 'towerLevel', 'slotId', 'activeWaveSec', 'damage', 'kills', 'projectiles',
        'directHits', 'damagePerActiveSec', 'targetSamples', 'targetByType',
    ]);

    writeCsv(`${OUTPUT_DIR}/wave-combat.csv`, waveCombatRows, [
        'seed', 'level', 'economyId', 'policy', 'wave', 'combatFinalized', 'towerCount',
        'activeWaveSec', 'damage', 'kills', 'projectiles', 'directHits', 'leaks',
        'leakedByEnemyType',
    ]);

    writeCsv(`${OUTPUT_DIR}/target-distribution.csv`, targetRows, [
        'seed', 'level', 'economyId', 'policy', 'scenarioId', 'group', 'towerId', 'towerType',
        'towerLevel', 'slotId', 'targetSamples', 'targetByType',
    ]);

    writeCsv(`${OUTPUT_DIR}/action-log.csv`, actionRows, [
        'seed', 'level', 'economyId', 'policy', 'scenarioId', 'group', 'wave', 'kind',
        'success', 'reason', 'typeId', 'slotId', 'towerUid', 'sourceUids', 'newTowerUid',
        'cost', 'energyBefore', 'energyAfter', 'detail',
    ]);

    writeCsv(`${OUTPUT_DIR}/enemy-type-summary.csv`, enemyRows as unknown as Array<Record<string, unknown>>, [
        'seed', 'level', 'economyId', 'policy', 'enemyType', 'damage', 'kills', 'leaks',
    ]);

    writeCsv(`${OUTPUT_DIR}/slot-enemy-summary.csv`, slotRows as unknown as Array<Record<string, unknown>>, [
        'seed', 'level', 'economyId', 'policy', 'towerId', 'towerType', 'towerLevel', 'slotId',
        'damage', 'kills', 'projectiles', 'directHits', 'damageByEnemyType', 'killsByEnemyType',
    ]);

    writeCsv(`${OUTPUT_DIR}/strategy-sequences.csv`, sequenceRows, [
        'seed', 'level', 'economyId', 'policy', 'sequenceHash', 'logicalActionCount', 'firstDecisionWave',
    ]);

    writeCsv(`${OUTPUT_DIR}/strategy-pairwise.csv`, pairwiseRows, [
        'economyId', 'level', 'seed', 'policyA', 'policyB', 'sameLogicalSequence',
        'actionCountA', 'actionCountB',
    ]);

    writeCsv(`${OUTPUT_DIR}/enemy-pressure.csv`, pressureRows as unknown as Array<Record<string, unknown>>, [
        'seed', 'caseId', 'pressure', 'enemyType', 'enemyCount', 'towerSpec', 'mergeTiming',
        'recruitAfterMerge', 'cleared', 'zeroLeakClear', 'status', 'durationSec', 'kills', 'leaks',
        'unresolvedCount', 'truncated', 'damage',
        'damageByEnemyType', 'killsByEnemyType', 'mergeSucceeded', 'replacementRecruitSucceeded',
        'oldUidRetired', 'newUidActive', 'energyAfter',
    ]);

    writeCsv(`${OUTPUT_DIR}/merge-bridge-checks.csv`, bridgeRows as unknown as Array<Record<string, unknown>>, [
        'seed', 'checkId', 'passed', 'detail',
    ]);

    const aggregateNumeric = [
        'win', 'leaks', 'kills', 'damage', 'activeDps', 'durationSec', 'completedWaves',
        'livesRemaining', 'recruitCount', 'mergeCount', 'recruitSpend', 'mergeSpend',
        'finalEnergy', 'towerCount', 'emptySlots',
    ];
    const economyAggregate = aggregateRows(
        summaries as unknown as Array<Record<string, unknown>>,
        ['economyId', 'level', 'policy'],
        aggregateNumeric,
    );
    writeCsv(`${OUTPUT_DIR}/economy-aggregate.csv`, economyAggregate, [
        'groupKey', 'sampleCount', 'economyId', 'level', 'policy',
        ...aggregateNumeric.flatMap((column) => [`avg_${column}`, `median_${column}`, `sum_${column}`]),
    ]);

    const enemyAggregate = aggregateRows(
        enemyRows as unknown as Array<Record<string, unknown>>,
        ['economyId', 'level', 'policy', 'enemyType'],
        ['damage', 'kills', 'leaks'],
    );
    writeCsv(`${OUTPUT_DIR}/enemy-type-aggregate.csv`, enemyAggregate, [
        'groupKey', 'sampleCount', 'economyId', 'level', 'policy', 'enemyType',
        ...['damage', 'kills', 'leaks'].flatMap((column) => [`avg_${column}`, `median_${column}`, `sum_${column}`]),
    ]);

    const pressureAggregate = aggregateRows(
        pressureRows as unknown as Array<Record<string, unknown>>,
        ['caseId', 'pressure', 'mergeTiming', 'recruitAfterMerge'],
        ['cleared', 'zeroLeakClear', 'kills', 'leaks', 'unresolvedCount', 'truncated', 'durationSec', 'mergeSucceeded', 'replacementRecruitSucceeded', 'oldUidRetired', 'newUidActive'],
    );
    writeCsv(`${OUTPUT_DIR}/pressure-aggregate.csv`, pressureAggregate, [
        'groupKey', 'sampleCount', 'caseId', 'pressure', 'mergeTiming', 'recruitAfterMerge',
        ...['cleared', 'zeroLeakClear', 'kills', 'leaks', 'unresolvedCount', 'truncated', 'durationSec', 'mergeSucceeded', 'replacementRecruitSucceeded', 'oldUidRetired', 'newUidActive']
            .flatMap((column) => [`avg_${column}`, `median_${column}`, `sum_${column}`]),
    ]);

    const sequenceAggregate = aggregateRows(
        sequenceRows as unknown as Array<Record<string, unknown>>,
        ['economyId', 'level', 'policy'],
        ['logicalActionCount', 'firstDecisionWave'],
    );
    // aggregateRows 不统计 unique hash；在结果 JSON 中保留完整序列，报告可直接核对。
    writeCsv(`${OUTPUT_DIR}/strategy-sequence-aggregate.csv`, sequenceAggregate, [
        'groupKey', 'sampleCount', 'economyId', 'level', 'policy',
        ...['logicalActionCount', 'firstDecisionWave'].flatMap((column) => [
            `avg_${column}`, `median_${column}`, `sum_${column}`,
        ]),
    ]);

    const repeatPassed = repeatChecks.every((item) => item.repeatPassed);
    const bridgePassed = bridgeRows.every((row) => row.passed);
    const results = {
        meta: {
            experiment: 'v2-phase3-economy-pressure-build-decision',
            generatedAt: new Date().toISOString(),
            seedBase: SEED_BASE,
            seedCount: SEED_COUNT,
            levels: LEVELS,
            dt: DT,
            maxSimSec: MAX_SIM_SEC,
            totalWaves: TOTAL_WAVES,
            runCount,
            pressureCaseCount: pressureCases.length,
            pressureRunCount: pressureRows.length,
            bridgeCheckCount: bridgeRows.length,
            repeatCheckCount: repeatChecks.length,
            repeatPassed,
            bridgePassed,
            productionCodeModified: false,
            formalEntryModified: false,
            scatterEnabled: false,
            parameterNotice: '经济参数、手动压力怪数量和出生位置均为测试侧实验参数，不是正式配置。',
        },
        economies,
        repeatChecks,
        bridgeChecks: bridgeRows,
        runs: summaries,
        compositions,
        economyWaves,
        towerOutput,
        waveCombatRows,
        targetRows,
        actions: actionRows,
        enemyRows,
        slotRows,
        sequences: sequenceRows,
        pairwiseSequences: pairwiseRows,
        pressureRows,
        rowCounts: {
            summaries: summaries.length,
            compositions: compositions.length,
            economyWaves: economyWaves.length,
            towerOutput: towerOutput.length,
            waveCombatRows: waveCombatRows.length,
            targetRows: targetRows.length,
            actions: actionRows.length,
            enemyRows: enemyRows.length,
            slotRows: slotRows.length,
            sequences: sequenceRows.length,
            pairwiseSequences: pairwiseRows.length,
            pressureRows: pressureRows.length,
            bridgeChecks: bridgeRows.length,
        },
    };
    writeFileSync(`${OUTPUT_DIR}/results.json`, JSON.stringify(results, null, 2), 'utf8');

    console.log(JSON.stringify({
        outputDir: OUTPUT_DIR,
        runCount,
        pressureRunCount: pressureRows.length,
        bridgePassed,
        repeatPassed,
        rowCounts: results.rowCounts,
    }, null, 2));
}

main();
