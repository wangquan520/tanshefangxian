/**
 * 《弹射防线》2.0 第二阶段 D：合成与经济决策无头实验。
 *
 * 仅用于自动化实验：
 * - 不接入正式 GameManager / 游戏入口 / UI / 广告 / 存档 / 局外成长；
 * - 不修改正式炮塔参数、敌人配置、波次、TowerRoster、TowerMergeSystem 或招募系统；
 * - 合成费用、波次收入、自定义招募费用、选项数和出现概率均为测试侧实验参数；
 * - 真实合成事务仍由 TowerMergeSystem 执行，真实炮塔状态仍由 TowerRoster 管理；
 * - 波次间通过 BattleSimulation.syncV2Towers 同步，模拟正式运行时的合成桥接缺口。
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { BattleSimulation } from '../assets/scripts/battle/BattleSimulation';
import { DEFAULT_BATTLEFIELD } from '../assets/scripts/battle/BattlefieldConfig';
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
import { TowerMergeSystem } from '../assets/scripts/battle/TowerMergeSystem';
import { TowerRoster } from '../assets/scripts/battle/TowerRoster';
import { createDefaultSlotLayout } from '../assets/scripts/battle/TowerLayoutConfig';
import { applyUpgradesToConfig } from '../assets/scripts/progression/UpgradeManager';
import { getLevelConfig } from '../assets/scripts/core/LevelConfig';
import type { TowerLevel, TowerTypeId } from '../assets/scripts/battle/TowerConfig';

const OUTPUT_DIR = 'docs/gameplay/simulation-results/20261229-v2-merge-economy';
const REPORT_PATH = 'docs/design/v2-phase2-merge-economy-report.md';
const SEED_BASE = 20261230;
const SEED_COUNT = 30;
const LEVELS = [1, 2, 3] as const;
const DT = 0.05;
const MAX_SIM_SEC = 900;
const TOTAL_WAVES = 10;
const TIME_EPS = 1e-6;

const PATH = DEFAULT_BATTLEFIELD.enemyPath;
const SLOT_POSITIONS: Record<string, { x: number; y: number }> = {
    'slot-1': { x: 330, y: 72 },
    'slot-2': { x: -100, y: -190 },
    'slot-3': { x: -332, y: -190 },
};

type LevelId = (typeof LEVELS)[number];
type PolicyId = 'recruit-first' | 'merge-first' | 'retain-low' | 'dynamic';
type ScenarioGroup = 'A-merge-compare' | 'B-slot-economy' | 'C-merge-timing' | 'D-policy-economy';
type EnemyType = 'normal' | 'fast' | 'tank' | 'boss';

interface EconomyConfig {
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

interface Offer {
    type: TowerTypeId;
    cost: number;
}

interface InitialTowerSpec {
    slotId: string;
    typeId: TowerTypeId;
}

interface ScenarioSpec {
    scenarioId: string;
    group: ScenarioGroup;
    label: string;
    towerType: TowerTypeId | 'mixed';
    initialSlots: InitialTowerSpec[];
    mergeAfterWave: number | null;
    mergeTargetSlot?: string;
    recruitAfterWave: number | null;
    recruitType?: TowerTypeId;
    recruitSlot?: string;
    policy?: PolicyId;
    mergeTimingLabel?: string;
}

interface TowerMeta {
    uid: string;
    typeId: TowerTypeId;
    level: TowerLevel;
    slotId: string;
    createdWave: number;
    mergedFrom: string[];
}

interface CumulativeTowerStat {
    damage: number;
    kills: number;
    projectiles: number;
    directHits: number;
}

interface TargetAccumulator {
    samples: number;
    byType: Record<string, number>;
}

interface WaveTowerRow {
    seed: number;
    level: number;
    scenarioId: string;
    group: ScenarioGroup;
    wave: number;
    towerId: string;
    towerType: TowerTypeId;
    towerLevel: TowerLevel;
    slotId: string;
    activeWaveSec: number;
    damage: number;
    kills: number;
    projectiles: number;
    directHits: number;
    damagePerActiveSec: number | null;
    targetSamples: number;
    targetByType: string;
}

interface OccupancyRow {
    seed: number;
    level: number;
    scenarioId: string;
    group: ScenarioGroup;
    wave: number;
    phase: string;
    slotId: string;
    occupied: boolean;
    towerId: string;
    towerType: string;
    towerLevel: number | null;
    x: number | null;
    y: number | null;
    inventoryCount: number;
    emptySlotCount: number;
}

interface EconomyWaveRow {
    seed: number;
    level: number;
    scenarioId: string;
    group: ScenarioGroup;
    wave: number;
    phase: string;
    energyBeforeIncome: number;
    income: number;
    energyBeforeActions: number;
    recruitCount: number;
    mergeCount: number;
    recruitSpend: number;
    mergeSpend: number;
    energyAfterActions: number;
    nextWaveComposition: string;
    nextWavePressure: string;
    actions: string;
}

interface ActionLog {
    seed: number;
    level: number;
    scenarioId: string;
    group: ScenarioGroup;
    wave: number;
    kind: 'recruit' | 'merge' | 'income' | 'decision';
    success: boolean;
    reason: string;
    typeId?: string;
    slotId?: string;
    towerUid?: string;
    sourceUids?: string;
    newTowerUid?: string;
    cost?: number;
    energyBefore?: number;
    energyAfter?: number;
    detail?: string;
}

interface MergeEvent {
    seed: number;
    level: number;
    scenarioId: string;
    group: ScenarioGroup;
    mergeWave: number;
    timingLabel: string;
    towerType: TowerTypeId;
    fromLevel: TowerLevel;
    toLevel: TowerLevel;
    targetSlotId: string;
    freedSlotIds: string;
    sourceUids: string;
    newTowerUid: string;
    mergeCost: number;
    preWave: number | null;
    postWave: number | null;
    preDamage: number;
    preActiveSec: number;
    preDps: number | null;
    postDamage: number;
    postActiveSec: number;
    postDps: number | null;
    replacementTowerUid: string | null;
    replacementDamage: number;
    replacementActiveSec: number;
    replacementDps: number | null;
}

interface TargetDistributionRow {
    seed: number;
    level: number;
    scenarioId: string;
    group: ScenarioGroup;
    towerId: string;
    towerType: TowerTypeId;
    towerLevel: TowerLevel;
    slotId: string;
    targetSamples: number;
    targetByType: string;
}

interface RunSummary {
    seed: number;
    level: number;
    scenarioId: string;
    group: ScenarioGroup;
    label: string;
    policy: string;
    mergeTiming: string;
    towerType: string;
    status: string;
    phase: string;
    win: boolean;
    timeout: boolean;
    durationSec: number;
    activeCombatSec: number;
    completedWaves: number;
    reachedWave: number;
    livesRemaining: number;
    maxLives: number;
    kills: number;
    leaks: number;
    damage: number;
    projectiles: number;
    directHits: number;
    hitRate: number | null;
    activeDps: number | null;
    recruitCount: number;
    mergeCount: number;
    recruitSpend: number;
    mergeSpend: number;
    finalEnergy: number;
    towerCount: number;
    levelDistribution: string;
    slotOccupancy: string;
    inventoryCount: number;
    emptySlots: number;
    decisionCounts: string;
    actionsJson: string;
}

interface RunContext {
    seed: number;
    level: LevelId;
    scenario: ScenarioSpec;
    economy: EconomyConfig;
    rng: () => number;
    sim: BattleSimulation;
    stats: TowerCombatStatsCollector;
    roster: TowerRoster;
    mergeSystem: TowerMergeSystem;
    offerQueues: Map<number, Offer[][]>;
    towerMeta: Map<string, TowerMeta>;
    cumulative: Map<string, CumulativeTowerStat>;
    targetAcc: Map<string, TargetAccumulator>;
    waveRows: WaveTowerRow[];
    occupancyRows: OccupancyRow[];
    economyRows: EconomyWaveRow[];
    actions: ActionLog[];
    mergeEvents: MergeEvent[];
    targetRows: TargetDistributionRow[];
    completedWaves: number;
    totalActiveSec: number;
    recruitSpend: number;
    mergeSpend: number;
}

function createSeededRng(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
        state += 0x6d2b79f5;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function round3(value: number): number {
    return Math.round(value * 1000) / 1000;
}

function rate(numerator: number, denominator: number): number | null {
    if (denominator <= 0) return null;
    return round3(numerator / denominator);
}

function csvCell(value: unknown): string {
    if (value === null || value === undefined) return '';
    const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
    if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
    return text;
}

function writeCsv(filePath: string, rows: Array<Record<string, unknown>>, columns: string[]): void {
    const header = columns.join(',');
    const body = rows.map((row) => columns.map((column) => csvCell(row[column])).join(','));
    writeFileSync(filePath, `﻿${[header, ...body].join('\r\n')}`, 'utf8');
}

function ensureDir(path: string): void {
    mkdirSync(path, { recursive: true });
}

export function defaultEconomy(): EconomyConfig {
    return {
        initialEnergy: 120,
        waveIncome: 30,
        mergeCost: 10,
        recruitCosts: { rapid: 20, heavy: 30, scatter: 25 },
        offerCount: 3,
        typeProbabilities: { rapid: 0.6, heavy: 0.4, scatter: 0 },
        dynamic: {
            heavyTankMin: 2,
            heavyBossMin: 1,
            rapidFastMin: 5,
            rapidNormalMin: 8,
        },
    };
}

function createOfferQueue(seed: number, level: number, economy: EconomyConfig): Map<number, Offer[][]> {
    const rng = createSeededRng(seed * 100003 + level * 977 + 17);
    const queue = new Map<number, Offer[][]>();
    for (let wave = 1; wave <= TOTAL_WAVES; wave += 1) {
        const triples: Offer[][] = [];
        for (let tripleIndex = 0; tripleIndex < 12; tripleIndex += 1) {
            const offers: Offer[] = [];
            for (let i = 0; i < economy.offerCount; i += 1) {
                const roll = rng();
                const p = economy.typeProbabilities;
                const type: TowerTypeId = roll < p.rapid
                    ? 'rapid'
                    : roll < p.rapid + p.heavy
                        ? 'heavy'
                        : 'scatter';
                offers.push({ type, cost: economy.recruitCosts[type] });
            }
            triples.push(offers);
        }
        queue.set(wave, triples);
    }
    return queue;
}

export function getNextWaveComposition(level: number, wave: number): Record<string, number> {
    const config = getLevelConfig(level);
    const def = config.waves.find((item) => item.waveIndex === wave);
    const composition: Record<string, number> = { normal: 0, fast: 0, tank: 0, boss: 0 };
    if (!def) return composition;
    for (const group of def.spawns) {
        composition[group.type] = (composition[group.type] ?? 0) + group.count;
    }
    return composition;
}

function compositionText(composition: Record<string, number>): string {
    return Object.entries(composition)
        .filter(([, count]) => count > 0)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([type, count]) => `${type}:${count}`)
        .join('|');
}

export function pressureText(composition: Record<string, number>, economy: EconomyConfig): string {
    const d = economy.dynamic;
    if ((composition.boss ?? 0) >= d.heavyBossMin || (composition.tank ?? 0) >= d.heavyTankMin) {
        return 'heavy-pressure';
    }
    if ((composition.fast ?? 0) >= d.rapidFastMin || (composition.normal ?? 0) >= d.rapidNormalMin) {
        return 'rapid-pressure';
    }
    return 'balanced';
}

function preferredTypeForLevel(level: number): TowerTypeId {
    return level === 3 ? 'heavy' : 'rapid';
}

function preferredSlots(type: TowerTypeId): string[] {
    if (type === 'heavy') return ['slot-2', 'slot-1', 'slot-3'];
    return ['slot-1', 'slot-3', 'slot-2'];
}

function emptySlotIds(roster: TowerRoster): string[] {
    return roster.getSlots().filter((slot) => !slot.towerUid).map((slot) => slot.slotId);
}

function findTowerByUid(roster: TowerRoster, uid: string) {
    return roster.getTower(uid);
}

function addAction(ctx: RunContext, action: Omit<ActionLog, 'seed' | 'level' | 'scenarioId' | 'group'>): void {
    ctx.actions.push({
        seed: ctx.seed,
        level: ctx.level,
        scenarioId: ctx.scenario.scenarioId,
        group: ctx.scenario.group,
        ...action,
    });
}

function registerTower(ctx: RunContext, uid: string, typeId: TowerTypeId, level: TowerLevel, slotId: string, wave: number, mergedFrom: string[] = []): void {
    ctx.towerMeta.set(uid, { uid, typeId, level, slotId, createdWave: wave, mergedFrom });
    ctx.cumulative.set(uid, { damage: 0, kills: 0, projectiles: 0, directHits: 0 });
}

function getOfferForWave(ctx: RunContext, wave: number): Offer[] {
    const key = Math.max(1, Math.min(TOTAL_WAVES, wave));
    const queue = ctx.offerQueues.get(key);
    if (!queue || queue.length === 0) {
        return [{ type: 'rapid', cost: ctx.economy.recruitCosts.rapid }];
    }
    const offers = queue.shift();
    return offers ?? [{ type: 'rapid', cost: ctx.economy.recruitCosts.rapid }];
}

function recruitTower(
    ctx: RunContext,
    options: {
        wave: number;
        typeId: TowerTypeId;
        slotId?: string;
        reason: string;
        offers?: Offer[];
        selectedIndex?: number;
        synthetic?: boolean;
    },
): string | null {
    const { roster, economy } = ctx;
    const beforeEnergy = roster.getEnergy();
    const slotId = options.slotId && emptySlotIds(roster).includes(options.slotId)
        ? options.slotId
        : preferredSlots(options.typeId).find((id) => emptySlotIds(roster).includes(id));

    if (!slotId) {
        addAction(ctx, {
            wave: options.wave,
            kind: 'recruit',
            success: false,
            reason: 'no-empty-slot',
            typeId: options.typeId,
            energyBefore: beforeEnergy,
            detail: options.reason,
        });
        return null;
    }

    const cost = economy.recruitCosts[options.typeId];
    if (!roster.canAfford(cost)) {
        addAction(ctx, {
            wave: options.wave,
            kind: 'recruit',
            success: false,
            reason: 'insufficient-energy',
            typeId: options.typeId,
            slotId,
            cost,
            energyBefore: beforeEnergy,
            detail: options.reason,
        });
        return null;
    }

    const deduct = roster.deductEnergy(cost);
    if (!deduct.ok) {
        addAction(ctx, {
            wave: options.wave,
            kind: 'recruit',
            success: false,
            reason: deduct.reason ?? 'deduct-failed',
            typeId: options.typeId,
            slotId,
            cost,
            energyBefore: beforeEnergy,
            detail: deduct.message,
        });
        return null;
    }

    const created = roster.createTower(options.typeId, 1);
    if (!created.ok || !created.tower) {
        roster.addEnergy(cost);
        addAction(ctx, {
            wave: options.wave,
            kind: 'recruit',
            success: false,
            reason: created.reason ?? 'create-failed',
            typeId: options.typeId,
            slotId,
            cost,
            energyBefore: beforeEnergy,
            energyAfter: roster.getEnergy(),
            detail: created.message,
        });
        return null;
    }

    const deploy = roster.deployTower(created.tower.uid, slotId);
    if (!deploy.ok) {
        roster.addEnergy(cost);
        addAction(ctx, {
            wave: options.wave,
            kind: 'recruit',
            success: false,
            reason: deploy.reason ?? 'deploy-failed',
            typeId: options.typeId,
            slotId,
            towerUid: created.tower.uid,
            cost,
            energyBefore: beforeEnergy,
            energyAfter: roster.getEnergy(),
            detail: deploy.message,
        });
        return null;
    }

    const offers = options.offers ?? [{ type: options.typeId, cost }];
    roster.addRecruitRecord({
        status: 'completed',
        seed: ctx.seed,
        offers: offers.map((offer) => offer.type),
        selectedIndex: options.selectedIndex ?? 0,
        selectedTypeId: options.typeId,
        cost,
        towerUid: created.tower.uid,
    });

    registerTower(ctx, created.tower.uid, options.typeId, 1, slotId, options.wave);
    ctx.recruitSpend += cost;
    addAction(ctx, {
        wave: options.wave,
        kind: 'recruit',
        success: true,
        reason: options.reason,
        typeId: options.typeId,
        slotId,
        towerUid: created.tower.uid,
        cost,
        energyBefore: beforeEnergy,
        energyAfter: roster.getEnergy(),
        detail: options.synthetic ? 'explicit-experiment-recruit' : 'policy-offer-recruit',
    });
    return created.tower.uid;
}

function findMergePair(ctx: RunContext, typeId?: TowerTypeId): [string, string] | null {
    const deployed = ctx.roster.listDeployed();
    const levelOne = deployed.filter((tower) => tower.level === 1 && (!typeId || tower.typeId === typeId));
    if (levelOne.length < 2) return null;
    return [levelOne[0].uid, levelOne[1].uid];
}

function mergePair(
    ctx: RunContext,
    options: { wave: number; typeId?: TowerTypeId; targetSlotId?: string; reason: string; timingLabel?: string },
): MergeEvent | null {
    let pair = findMergePair(ctx, options.typeId);
    if (!pair) {
        addAction(ctx, {
            wave: options.wave,
            kind: 'merge',
            success: false,
            reason: 'no-level-one-pair',
            typeId: options.typeId,
            detail: options.reason,
        });
        return null;
    }

    let [uidA, uidB] = pair;
    if (options.targetSlotId) {
        const targetUid = ctx.roster.getSlots().find((slot) => slot.slotId === options.targetSlotId && slot.towerUid)?.towerUid;
        if (targetUid === uidB) [uidA, uidB] = [uidB, uidA];
        if (targetUid && targetUid !== uidA && targetUid !== uidB) {
            addAction(ctx, {
                wave: options.wave,
                kind: 'merge',
                success: false,
                reason: 'target-slot-does-not-match-pair',
                slotId: options.targetSlotId,
                detail: options.reason,
            });
            return null;
        }
    }

    const beforeEnergy = ctx.roster.getEnergy();
    const mergeCost = ctx.economy.mergeCost;
    if (!ctx.roster.canAfford(mergeCost)) {
        addAction(ctx, {
            wave: options.wave,
            kind: 'merge',
            success: false,
            reason: 'insufficient-energy',
            typeId: ctx.roster.getTower(uidA)?.typeId,
            sourceUids: `${uidA}|${uidB}`,
            cost: mergeCost,
            energyBefore: beforeEnergy,
            detail: options.reason,
        });
        return null;
    }

    const deduct = ctx.roster.deductEnergy(mergeCost);
    if (!deduct.ok) {
        addAction(ctx, {
            wave: options.wave,
            kind: 'merge',
            success: false,
            reason: deduct.reason ?? 'deduct-failed',
            sourceUids: `${uidA}|${uidB}`,
            cost: mergeCost,
            energyBefore: beforeEnergy,
            detail: deduct.message,
        });
        return null;
    }

    const result = ctx.mergeSystem.merge(uidA, uidB);
    if (!result.ok || !result.newTower) {
        ctx.roster.addEnergy(mergeCost);
        addAction(ctx, {
            wave: options.wave,
            kind: 'merge',
            success: false,
            reason: result.reason ?? 'merge-failed',
            sourceUids: `${uidA}|${uidB}`,
            cost: mergeCost,
            energyBefore: beforeEnergy,
            energyAfter: ctx.roster.getEnergy(),
            detail: result.message,
        });
        return null;
    }

    const sourceType = result.newTower.typeId;
    const targetSlot = result.targetSlotId ?? 'slot-1';
    registerTower(ctx, result.newTower.uid, sourceType, result.newTower.level, targetSlot, options.wave, [uidA, uidB]);
    ctx.mergeSpend += mergeCost;

    const preWave = options.wave > 0 ? options.wave : null;
    const postWave = options.wave < TOTAL_WAVES ? options.wave + 1 : null;
    const oldRows = ctx.waveRows.filter((row) => row.wave === preWave && [uidA, uidB].includes(row.towerId));
    const preDamage = oldRows.reduce((sum, row) => sum + row.damage, 0);
    const preSec = oldRows.reduce((sum, row) => sum + row.activeWaveSec, 0);

    const event: MergeEvent = {
        seed: ctx.seed,
        level: ctx.level,
        scenarioId: ctx.scenario.scenarioId,
        group: ctx.scenario.group,
        mergeWave: options.wave,
        timingLabel: options.timingLabel ?? `after-wave-${options.wave}`,
        towerType: sourceType,
        fromLevel: 1,
        toLevel: 2,
        targetSlotId: targetSlot,
        freedSlotIds: (result.freedSlotIds ?? []).join('|'),
        sourceUids: `${uidA}|${uidB}`,
        newTowerUid: result.newTower.uid,
        mergeCost,
        preWave,
        postWave,
        preDamage,
        preActiveSec: round3(preSec),
        preDps: preSec > 0 ? round3(preDamage / preSec) : null,
        postDamage: 0,
        postActiveSec: 0,
        postDps: null,
        replacementTowerUid: null,
        replacementDamage: 0,
        replacementActiveSec: 0,
        replacementDps: null,
    };
    ctx.mergeEvents.push(event);

    addAction(ctx, {
        wave: options.wave,
        kind: 'merge',
        success: true,
        reason: options.reason,
        typeId: sourceType,
        slotId: targetSlot,
        towerUid: result.newTower.uid,
        sourceUids: `${uidA}|${uidB}`,
        newTowerUid: result.newTower.uid,
        cost: mergeCost,
        energyBefore: beforeEnergy,
        energyAfter: ctx.roster.getEnergy(),
        detail: `freed=${(result.freedSlotIds ?? []).join(',') || 'none'}`,
    });
    return event;
}

function choosePolicyType(ctx: RunContext, nextWave: number): TowerTypeId {
    const composition = getNextWaveComposition(ctx.level, nextWave);
    const pressure = pressureText(composition, ctx.economy);
    if (ctx.scenario.policy === 'dynamic') {
        return pressure === 'heavy-pressure' ? 'heavy' : 'rapid';
    }
    if (ctx.scenario.policy === 'merge-first') {
        return preferredTypeForLevel(ctx.level);
    }
    return preferredTypeForLevel(ctx.level);
}

function policyRecruit(ctx: RunContext, wave: number, reason: string): string | null {
    const nextWave = Math.min(TOTAL_WAVES, wave + 1);
    const preferred = choosePolicyType(ctx, nextWave);
    const offers = getOfferForWave(ctx, nextWave);
    const preferredIndex = offers.findIndex((offer) => offer.type === preferred);
    let selectedIndex = preferredIndex;
    if (selectedIndex < 0) {
        selectedIndex = offers.findIndex((offer) => ctx.roster.canAfford(offer.cost));
    }
    if (selectedIndex < 0) {
        addAction(ctx, {
            wave,
            kind: 'recruit',
            success: false,
            reason: 'no-affordable-offer',
            typeId: preferred,
            detail: `offers=${offers.map((o) => `${o.type}:${o.cost}`).join(',')}`,
        });
        return null;
    }
    const offer = offers[selectedIndex];
    return recruitTower(ctx, {
        wave,
        typeId: offer.type,
        reason,
        offers,
        selectedIndex,
    });
}

function runPolicyDecisions(ctx: RunContext, wave: number): void {
    const policy = ctx.scenario.policy;
    if (!policy) return;
    const nextWave = Math.min(TOTAL_WAVES, wave + 1);

    if (policy === 'merge-first') {
        for (let guard = 0; guard < 6; guard += 1) {
            const type = preferredTypeForLevel(ctx.level);
            const pair = findMergePair(ctx, type);
            if (!pair) break;
            const event = mergePair(ctx, { wave, typeId: type, reason: 'merge-first' });
            if (!event) break;
        }
        for (let guard = 0; guard < 4; guard += 1) {
            if (emptySlotIds(ctx.roster).length === 0) break;
            const uid = policyRecruit(ctx, wave, 'merge-first-recruit');
            if (!uid) break;
        }
        return;
    }

    if (policy === 'recruit-first') {
        for (let guard = 0; guard < 4; guard += 1) {
            if (emptySlotIds(ctx.roster).length > 0) {
                const uid = policyRecruit(ctx, wave, 'recruit-first-fill-slot');
                if (!uid) break;
            } else {
                const type = preferredTypeForLevel(ctx.level);
                const pair = findMergePair(ctx, type);
                if (!pair) break;
                const event = mergePair(ctx, { wave, typeId: type, reason: 'recruit-first-full-slot-merge' });
                if (!event) break;
            }
        }
        return;
    }

    if (policy === 'retain-low') {
        for (let guard = 0; guard < 4; guard += 1) {
            if (emptySlotIds(ctx.roster).length === 0) break;
            const uid = policyRecruit(ctx, wave, 'retain-low-fill-slot');
            if (!uid) break;
        }
        return;
    }

    // dynamic：先处理下一波压力对应的同级合成，再补空位；不做无条件合成。
    const composition = getNextWaveComposition(ctx.level, nextWave);
    const pressure = pressureText(composition, ctx.economy);
    const mergeType: TowerTypeId | undefined = pressure === 'heavy-pressure'
        ? 'heavy'
        : pressure === 'rapid-pressure'
            ? 'rapid'
            : undefined;
    if (mergeType) {
        const pair = findMergePair(ctx, mergeType);
        if (pair) mergePair(ctx, { wave, typeId: mergeType, reason: `dynamic-${pressure}` });
    }
    for (let guard = 0; guard < 4; guard += 1) {
        if (emptySlotIds(ctx.roster).length === 0) break;
        const uid = policyRecruit(ctx, wave, `dynamic-${pressure}-recruit`);
        if (!uid) break;
    }
}

function executePlannedDecisions(ctx: RunContext, wave: number): void {
    const scenario = ctx.scenario;
    if (scenario.mergeAfterWave === wave) {
        mergePair(ctx, {
            wave,
            typeId: scenario.towerType === 'mixed' ? undefined : scenario.towerType,
            targetSlotId: scenario.mergeTargetSlot,
            reason: `planned-merge-${scenario.mergeTimingLabel ?? wave}`,
            timingLabel: scenario.mergeTimingLabel,
        });
    }
    if (scenario.recruitAfterWave === wave && scenario.recruitType) {
        recruitTower(ctx, {
            wave,
            typeId: scenario.recruitType,
            slotId: scenario.recruitSlot,
            reason: 'planned-recruit',
            synthetic: true,
        });
    }
}

function syncCombat(ctx: RunContext): void {
    const deployments: V2TowerDeployment[] = ctx.roster.listDeployed().map((tower) => {
        const slot = ctx.roster.getSlotForTower(tower.uid);
        const slotId = slot?.slotId ?? 'slot-1';
        const position = SLOT_POSITIONS[slotId] ?? { x: 0, y: 0 };
        const profile: TowerFireProfile = createFireProfile(tower.typeId, tower.level);
        return {
            towerId: tower.uid,
            typeId: tower.typeId,
            level: tower.level,
            slotId,
            x: position.x,
            y: position.y,
            range: profile.range,
        };
    });
    ctx.sim.syncV2Towers(deployments);
}

function recordOccupancy(ctx: RunContext, wave: number, phase: string): void {
    const inventoryCount = ctx.roster.listInventory().length;
    const emptyCount = emptySlotIds(ctx.roster).length;
    for (const slot of ctx.roster.getSlots()) {
        const tower = slot.towerUid ? findTowerByUid(ctx.roster, slot.towerUid) : null;
        const position = SLOT_POSITIONS[slot.slotId] ?? { x: null, y: null };
        ctx.occupancyRows.push({
            seed: ctx.seed,
            level: ctx.level,
            scenarioId: ctx.scenario.scenarioId,
            group: ctx.scenario.group,
            wave,
            phase,
            slotId: slot.slotId,
            occupied: slot.towerUid !== null,
            towerId: slot.towerUid ?? '',
            towerType: tower?.typeId ?? '',
            towerLevel: tower?.level ?? null,
            x: position.x,
            y: position.y,
            inventoryCount,
            emptySlotCount: emptyCount,
        });
    }
}

function snapshotCumulative(ctx: RunContext): void {
    const snapshot: TowerCombatSnapshot = ctx.stats.snapshot();
    for (const tower of snapshot.towers) {
        const current = ctx.cumulative.get(tower.towerId) ?? { damage: 0, kills: 0, projectiles: 0, directHits: 0 };
        ctx.cumulative.set(tower.towerId, {
            damage: tower.damage,
            kills: tower.kills,
            projectiles: tower.projectiles,
            directHits: tower.directHits,
        });
        void current;
    }
}

function finalizeWave(ctx: RunContext, wave: number, activeSec: number): void {
    const snapshot: TowerCombatSnapshot = ctx.stats.snapshot();
    const snapshotById = new Map(snapshot.towers.map((tower) => [tower.towerId, tower]));

    for (const meta of ctx.towerMeta.values()) {
        const current = snapshotById.get(meta.uid);
        const previous = ctx.cumulative.get(meta.uid) ?? { damage: 0, kills: 0, projectiles: 0, directHits: 0 };
        const damage = Math.max(0, (current?.damage ?? 0) - previous.damage);
        const kills = Math.max(0, (current?.kills ?? 0) - previous.kills);
        const projectiles = Math.max(0, (current?.projectiles ?? 0) - previous.projectiles);
        const directHits = Math.max(0, (current?.directHits ?? 0) - previous.directHits);
        const target = ctx.targetAcc.get(`${wave}|${meta.uid}`);
        const targetByType = target?.byType ?? {};
        ctx.waveRows.push({
            seed: ctx.seed,
            level: ctx.level,
            scenarioId: ctx.scenario.scenarioId,
            group: ctx.scenario.group,
            wave,
            towerId: meta.uid,
            towerType: meta.typeId,
            towerLevel: meta.level,
            slotId: meta.slotId,
            activeWaveSec: round3(activeSec),
            damage: round3(damage),
            kills,
            projectiles,
            directHits,
            damagePerActiveSec: activeSec > TIME_EPS ? round3(damage / activeSec) : null,
            targetSamples: target?.samples ?? 0,
            targetByType: JSON.stringify(targetByType),
        });

        ctx.cumulative.set(meta.uid, {
            damage: current?.damage ?? previous.damage,
            kills: current?.kills ?? previous.kills,
            projectiles: current?.projectiles ?? previous.projectiles,
            directHits: current?.directHits ?? previous.directHits,
        });
    }
    ctx.completedWaves = Math.max(ctx.completedWaves, wave);
}

function finalizeTargetDistribution(ctx: RunContext): void {
    const snapshot = ctx.stats.snapshot();
    const snapshotById = new Map(snapshot.towers.map((tower) => [tower.towerId, tower]));
    for (const meta of ctx.towerMeta.values()) {
        let samples = 0;
        const byType: Record<string, number> = {};
        for (const [key, acc] of ctx.targetAcc.entries()) {
            if (!key.endsWith(`|${meta.uid}`)) continue;
            samples += acc.samples;
            for (const [type, count] of Object.entries(acc.byType)) {
                byType[type] = (byType[type] ?? 0) + count;
            }
        }
        const stat = snapshotById.get(meta.uid);
        if (samples === 0 && !stat) continue;
        ctx.targetRows.push({
            seed: ctx.seed,
            level: ctx.level,
            scenarioId: ctx.scenario.scenarioId,
            group: ctx.scenario.group,
            towerId: meta.uid,
            towerType: meta.typeId,
            towerLevel: meta.level,
            slotId: meta.slotId,
            targetSamples: samples,
            targetByType: JSON.stringify(byType),
        });
    }
}

function enrichMergePostWave(ctx: RunContext): void {
    for (const event of ctx.mergeEvents) {
        if (event.postWave === null) continue;
        const postRows = ctx.waveRows.filter((row) => row.wave === event.postWave && row.towerId === event.newTowerUid);
        event.postDamage = postRows.reduce((sum, row) => sum + row.damage, 0);
        event.postActiveSec = round3(postRows.reduce((sum, row) => sum + row.activeWaveSec, 0));
        event.postDps = event.postActiveSec > 0 ? round3(event.postDamage / event.postActiveSec) : null;

        const replacementAction = [...ctx.actions].reverse().find((action) =>
            action.kind === 'recruit' &&
            action.success &&
            action.wave === event.mergeWave &&
            action.towerUid &&
            action.towerUid !== event.newTowerUid,
        );
        if (replacementAction?.towerUid) {
            event.replacementTowerUid = replacementAction.towerUid;
            const replacementRows = ctx.waveRows.filter((row) =>
                row.wave > event.mergeWave && row.towerId === replacementAction.towerUid,
            );
            event.replacementDamage = replacementRows.reduce((sum, row) => sum + row.damage, 0);
            event.replacementActiveSec = round3(replacementRows.reduce((sum, row) => sum + row.activeWaveSec, 0));
            event.replacementDps = event.replacementActiveSec > 0
                ? round3(event.replacementDamage / event.replacementActiveSec)
                : null;
        }
    }
}

export function runScenario(input: {
    seed: number;
    level: LevelId;
    scenario: ScenarioSpec;
    economy: EconomyConfig;
}): RunContext {
    const { seed, level, scenario, economy } = input;
    const rng = createSeededRng(seed * 1000003 + level * 1009 + scenario.scenarioId.length * 31);
    const stats = new TowerCombatStatsCollector();
    const sim = new BattleSimulation({
        level,
        derived: applyUpgradesToConfig({}),
        rng,
        critRng: rng,
        skillDrawRng: rng,
        stats,
        towerCombat: {
            enabled: true,
            deployments: [],
            mainCannonEnabled: false,
        },
    });

    const roster = new TowerRoster({
        initialEnergy: economy.initialEnergy,
        slotLayout: createDefaultSlotLayout(),
        uidPrefix: `d-${level}-${scenario.scenarioId.replace(/[^a-z0-9]+/gi, '')}`,
    });
    const mergeSystem = new TowerMergeSystem(roster);
    const ctx: RunContext = {
        seed,
        level,
        scenario,
        economy,
        rng,
        sim,
        stats,
        roster,
        mergeSystem,
        offerQueues: createOfferQueue(seed, level, economy),
        towerMeta: new Map(),
        cumulative: new Map(),
        targetAcc: new Map(),
        waveRows: [],
        occupancyRows: [],
        economyRows: [],
        actions: [],
        mergeEvents: [],
        targetRows: [],
        completedWaves: 0,
        totalActiveSec: 0,
        recruitSpend: 0,
        mergeSpend: 0,
    };

    // 初始固定部署；显式招募费用和记录仍由实验适配器处理。
    for (const spec of scenario.initialSlots) {
        const before = roster.getEnergy();
        const cost = economy.recruitCosts[spec.typeId];
        if (roster.canAfford(cost)) {
            const created = roster.createTower(spec.typeId, 1);
            if (created.ok && created.tower) {
                roster.deductEnergy(cost);
                roster.deployTower(created.tower.uid, spec.slotId);
                roster.addRecruitRecord({
                    status: 'completed',
                    seed,
                    offers: [spec.typeId],
                    selectedIndex: 0,
                    selectedTypeId: spec.typeId,
                    cost,
                    towerUid: created.tower.uid,
                });
                registerTower(ctx, created.tower.uid, spec.typeId, 1, spec.slotId, 0);
                ctx.recruitSpend += cost;
                addAction(ctx, {
                    wave: 0,
                    kind: 'recruit',
                    success: true,
                    reason: 'initial-fixed-deployment',
                    typeId: spec.typeId,
                    slotId: spec.slotId,
                    towerUid: created.tower.uid,
                    cost,
                    energyBefore: before,
                    energyAfter: roster.getEnergy(),
                });
            }
        }
    }

    if (scenario.policy) {
        runPolicyDecisions(ctx, 0);
    } else if (scenario.mergeAfterWave === 0) {
        executePlannedDecisions(ctx, 0);
    }

    syncCombat(ctx);
    recordOccupancy(ctx, 0, 'initial');

    let elapsed = 0;
    let lastHandledWave = 0;
    let activeWaveSec = 0;

    while (sim.phase !== 'won' && sim.phase !== 'lost' && elapsed < MAX_SIM_SEC) {
        const choices = sim.getPendingSkillChoices();
        if (choices.length > 0) {
            sim.applySkill(choices[0].id);
            continue;
        }

        const activePhase = sim.phase === 'spawning' || sim.phase === 'clearing';
        const beforeRuntimes = activePhase ? sim.getV2TowerRuntimes() : [];
        const targetIds = new Map<string, number | null>();

        if (activePhase) {
            const enemies: TowerCombatEnemy[] = sim.getRenderState().enemies;
            for (const runtime of beforeRuntimes) {
                const profile = createFireProfile(runtime.typeId, runtime.level);
                const target = selectTowerTarget(runtime, enemies, PATH, profile);
                targetIds.set(runtime.towerId, target?.enemy.id ?? null);
            }
        }

        sim.update(DT);
        elapsed += DT;

        if (activePhase) {
            activeWaveSec += DT;
            const enemyTypeById = new Map<number, string>();
            for (const enemy of sim.getRenderState().enemies) {
                enemyTypeById.set(enemy.id, (enemy as { type?: string }).type ?? 'unknown');
            }
            for (const runtime of beforeRuntimes) {
                const targetId = targetIds.get(runtime.towerId);
                if (targetId === null || targetId === undefined) continue;
                const key = `${sim.waveIndex}|${runtime.towerId}`;
                let acc = ctx.targetAcc.get(key);
                if (!acc) {
                    acc = { samples: 0, byType: {} };
                    ctx.targetAcc.set(key, acc);
                }
                acc.samples += 1;
                const type = enemyTypeById.get(targetId) ?? 'unknown';
                acc.byType[type] = (acc.byType[type] ?? 0) + 1;
            }
        }

        const waveEnded = (sim.phase === 'interval' || sim.phase === 'skill_select') && sim.waveIndex > lastHandledWave;
        if (waveEnded) {
            const wave = sim.waveIndex;
            finalizeWave(ctx, wave, activeWaveSec);
            snapshotCumulative(ctx);

            const energyBeforeIncome = roster.getEnergy();
            const canContinue = wave < TOTAL_WAVES;
            let income = 0;
            if (canContinue) {
                income = economy.waveIncome;
                roster.addEnergy(income);
                addAction(ctx, {
                    wave,
                    kind: 'income',
                    success: true,
                    reason: 'completed-wave-income',
                    cost: income,
                    energyBefore: energyBeforeIncome,
                    energyAfter: roster.getEnergy(),
                });
            }

            const energyBeforeActions = roster.getEnergy();
            const recruitBefore = ctx.actions.filter((a) => a.kind === 'recruit' && a.wave === wave && a.success).length;
            const mergeBefore = ctx.actions.filter((a) => a.kind === 'merge' && a.wave === wave && a.success).length;
            if (canContinue) {
                if (scenario.policy) {
                    runPolicyDecisions(ctx, wave);
                } else {
                    executePlannedDecisions(ctx, wave);
                }
                syncCombat(ctx);
            }

            const recruitAfter = ctx.actions.filter((a) => a.kind === 'recruit' && a.wave === wave && a.success).length;
            const mergeAfter = ctx.actions.filter((a) => a.kind === 'merge' && a.wave === wave && a.success).length;
            const nextComposition = wave < TOTAL_WAVES ? getNextWaveComposition(level, wave + 1) : {};
            ctx.economyRows.push({
                seed,
                level,
                scenarioId: scenario.scenarioId,
                group: scenario.group,
                wave,
                phase: sim.phase,
                energyBeforeIncome,
                income,
                energyBeforeActions,
                recruitCount: recruitAfter - recruitBefore,
                mergeCount: mergeAfter - mergeBefore,
                recruitSpend: ctx.recruitSpend,
                mergeSpend: ctx.mergeSpend,
                energyAfterActions: roster.getEnergy(),
                nextWaveComposition: compositionText(nextComposition),
                nextWavePressure: pressureText(nextComposition, economy),
                actions: JSON.stringify(ctx.actions.filter((a) => a.wave === wave).map((a) => ({
                    kind: a.kind,
                    success: a.success,
                    reason: a.reason,
                    type: a.typeId,
                    slot: a.slotId,
                    uid: a.towerUid ?? a.newTowerUid,
                }))),
            });

            recordOccupancy(ctx, wave, sim.phase);
            lastHandledWave = wave;
            activeWaveSec = 0;
        }
    }

    if (lastHandledWave < sim.waveIndex) {
        finalizeWave(ctx, sim.waveIndex, activeWaveSec);
        recordOccupancy(ctx, sim.waveIndex, sim.phase);
    }

    ctx.totalActiveSec = ctx.waveRows.reduce((sum, row) => sum + row.activeWaveSec, 0);
    finalizeTargetDistribution(ctx);
    enrichMergePostWave(ctx);
    return ctx;
}

export function buildRunSummary(ctx: RunContext): RunSummary {
    const snapshot = ctx.stats.snapshot();
    const leaks = snapshot.leaksByWave.reduce((sum, wave) => sum + wave.leaks, 0);
    const levelDistribution: Record<string, number> = {};
    for (const tower of ctx.roster.listDeployed()) {
        const key = `${tower.typeId}-Lv${tower.level}`;
        levelDistribution[key] = (levelDistribution[key] ?? 0) + 1;
    }
    const occupancy = ctx.roster.getSlots().map((slot) => {
        const tower = slot.towerUid ? ctx.roster.getTower(slot.towerUid) : null;
        return `${slot.slotId}:${tower ? `${tower.typeId}-Lv${tower.level}` : 'empty'}`;
    });
    const decisionCounts: Record<string, number> = {};
    for (const action of ctx.actions) {
        if (action.kind === 'income') continue;
        const key = `${action.kind}:${action.success ? 'success' : 'failed'}:${action.reason}`;
        decisionCounts[key] = (decisionCounts[key] ?? 0) + 1;
    }

    const mergeTiming = ctx.scenario.mergeTimingLabel
        ?? (ctx.scenario.mergeAfterWave === null ? 'none' : `after-wave-${ctx.scenario.mergeAfterWave}`);

    return {
        seed: ctx.seed,
        level: ctx.level,
        scenarioId: ctx.scenario.scenarioId,
        group: ctx.scenario.group,
        label: ctx.scenario.label,
        policy: ctx.scenario.policy ?? 'fixed',
        mergeTiming,
        towerType: ctx.scenario.towerType,
        status: ctx.sim.status,
        phase: ctx.sim.phase,
        win: ctx.sim.phase === 'won',
        timeout: ctx.sim.phase !== 'won' && ctx.sim.phase !== 'lost',
        durationSec: round3(ctx.sim.getBattleTime()),
        activeCombatSec: round3(ctx.totalActiveSec),
        completedWaves: ctx.completedWaves,
        reachedWave: ctx.sim.waveIndex,
        livesRemaining: ctx.sim.lives,
        maxLives: ctx.sim.maxLives,
        kills: snapshot.totalKills,
        leaks,
        damage: round3(snapshot.totalDamage),
        projectiles: snapshot.totalProjectiles,
        directHits: snapshot.totalDirectHits,
        hitRate: rate(snapshot.totalDirectHits, snapshot.totalProjectiles),
        activeDps: ctx.totalActiveSec > 0 ? round3(snapshot.totalDamage / ctx.totalActiveSec) : null,
        recruitCount: ctx.actions.filter((a) => a.kind === 'recruit' && a.success).length,
        mergeCount: ctx.actions.filter((a) => a.kind === 'merge' && a.success).length,
        recruitSpend: ctx.recruitSpend,
        mergeSpend: ctx.mergeSpend,
        finalEnergy: ctx.roster.getEnergy(),
        towerCount: ctx.roster.listDeployed().length,
        levelDistribution: JSON.stringify(levelDistribution),
        slotOccupancy: occupancy.join('|'),
        inventoryCount: ctx.roster.listInventory().length,
        emptySlots: emptySlotIds(ctx.roster).length,
        decisionCounts: JSON.stringify(decisionCounts),
        actionsJson: JSON.stringify(ctx.actions),
    };
}

export function buildScenarios(): ScenarioSpec[] {
    const scenarios: ScenarioSpec[] = [];
    const add = (scenario: ScenarioSpec): void => {
        scenarios.push(scenario);
    };

    // 实验 A：两个 Lv1 与一个 Lv2；目标槽位明确区分。
    add({
        scenarioId: 'A-rapid-pair-e1-e2',
        group: 'A-merge-compare',
        label: 'rapid 双 Lv1：E1+E2',
        towerType: 'rapid',
        initialSlots: [{ slotId: 'slot-1', typeId: 'rapid' }, { slotId: 'slot-3', typeId: 'rapid' }],
        mergeAfterWave: null,
        recruitAfterWave: null,
    });
    add({
        scenarioId: 'A-rapid-merge-target-e1',
        group: 'A-merge-compare',
        label: 'rapid 合成 Lv2，保留 E1 槽',
        towerType: 'rapid',
        initialSlots: [{ slotId: 'slot-1', typeId: 'rapid' }, { slotId: 'slot-3', typeId: 'rapid' }],
        mergeAfterWave: 0,
        mergeTargetSlot: 'slot-1',
        recruitAfterWave: null,
    });
    add({
        scenarioId: 'A-rapid-merge-target-e2',
        group: 'A-merge-compare',
        label: 'rapid 合成 Lv2，保留 E2 槽',
        towerType: 'rapid',
        initialSlots: [{ slotId: 'slot-3', typeId: 'rapid' }, { slotId: 'slot-1', typeId: 'rapid' }],
        mergeAfterWave: 0,
        mergeTargetSlot: 'slot-3',
        recruitAfterWave: null,
    });

    for (const [pairId, firstSlot, secondSlot, targetSlot] of [
        ['c1-e1', 'slot-2', 'slot-1', 'slot-2'],
        ['c1-e2', 'slot-2', 'slot-3', 'slot-2'],
    ] as const) {
        add({
            scenarioId: `A-heavy-pair-${pairId}`,
            group: 'A-merge-compare',
            label: `heavy 双 Lv1：${pairId}`,
            towerType: 'heavy',
            initialSlots: [{ slotId: firstSlot, typeId: 'heavy' }, { slotId: secondSlot, typeId: 'heavy' }],
            mergeAfterWave: null,
            recruitAfterWave: null,
        });
        add({
            scenarioId: `A-heavy-merge-${pairId}-target-c1`,
            group: 'A-merge-compare',
            label: `heavy 合成 Lv2，保留 C1 槽：${pairId}`,
            towerType: 'heavy',
            initialSlots: [{ slotId: firstSlot, typeId: 'heavy' }, { slotId: secondSlot, typeId: 'heavy' }],
            mergeAfterWave: 0,
            mergeTargetSlot: 'slot-2',
            recruitAfterWave: null,
        });
        add({
            scenarioId: `A-heavy-merge-${pairId}-target-other`,
            group: 'A-merge-compare',
            label: `heavy 合成 Lv2，保留另一槽：${pairId}`,
            towerType: 'heavy',
            initialSlots: [{ slotId: secondSlot, typeId: 'heavy' }, { slotId: firstSlot, typeId: 'heavy' }],
            mergeAfterWave: 0,
            mergeTargetSlot: secondSlot,
            recruitAfterWave: null,
        });
    }

    // 实验 B：合成、空槽、空槽补其他类型、保留低等级继续招募。
    add({
        scenarioId: 'B-rapid-retain-recruit-third',
        group: 'B-slot-economy',
        label: 'rapid 保留双 Lv1，并在第1波后招募第三座',
        towerType: 'rapid',
        initialSlots: [{ slotId: 'slot-1', typeId: 'rapid' }, { slotId: 'slot-3', typeId: 'rapid' }],
        mergeAfterWave: null,
        recruitAfterWave: 1,
        recruitType: 'rapid',
        recruitSlot: 'slot-2',
    });
    add({
        scenarioId: 'B-rapid-merge-empty-slot',
        group: 'B-slot-economy',
        label: 'rapid 第1波后合成，空出 E2',
        towerType: 'rapid',
        initialSlots: [{ slotId: 'slot-1', typeId: 'rapid' }, { slotId: 'slot-3', typeId: 'rapid' }],
        mergeAfterWave: 1,
        mergeTargetSlot: 'slot-1',
        recruitAfterWave: null,
    });
    add({
        scenarioId: 'B-rapid-merge-recruit-heavy',
        group: 'B-slot-economy',
        label: 'rapid 第1波后合成，空位补 heavy',
        towerType: 'rapid',
        initialSlots: [{ slotId: 'slot-1', typeId: 'rapid' }, { slotId: 'slot-3', typeId: 'rapid' }],
        mergeAfterWave: 1,
        mergeTargetSlot: 'slot-1',
        recruitAfterWave: 1,
        recruitType: 'heavy',
        recruitSlot: 'slot-3',
    });
    add({
        scenarioId: 'B-heavy-retain-recruit-third',
        group: 'B-slot-economy',
        label: 'heavy 保留双 Lv1，并在第1波后招募第三座',
        towerType: 'heavy',
        initialSlots: [{ slotId: 'slot-2', typeId: 'heavy' }, { slotId: 'slot-1', typeId: 'heavy' }],
        mergeAfterWave: null,
        recruitAfterWave: 1,
        recruitType: 'heavy',
        recruitSlot: 'slot-3',
    });
    add({
        scenarioId: 'B-heavy-merge-empty-slot',
        group: 'B-slot-economy',
        label: 'heavy 第1波后合成，空出 E1',
        towerType: 'heavy',
        initialSlots: [{ slotId: 'slot-2', typeId: 'heavy' }, { slotId: 'slot-1', typeId: 'heavy' }],
        mergeAfterWave: 1,
        mergeTargetSlot: 'slot-2',
        recruitAfterWave: null,
    });
    add({
        scenarioId: 'B-heavy-merge-recruit-rapid',
        group: 'B-slot-economy',
        label: 'heavy 第1波后合成，空位补 rapid',
        towerType: 'heavy',
        initialSlots: [{ slotId: 'slot-2', typeId: 'heavy' }, { slotId: 'slot-1', typeId: 'heavy' }],
        mergeAfterWave: 1,
        mergeTargetSlot: 'slot-2',
        recruitAfterWave: 1,
        recruitType: 'rapid',
        recruitSlot: 'slot-1',
    });

    // 实验 C：合成时机。
    const timings: Array<{ wave: number; label: string }> = [
        { wave: 0, label: 'before-wave-1' },
        { wave: 1, label: 'after-wave-1' },
        { wave: 3, label: 'after-wave-3' },
        { wave: 5, label: 'after-wave-5' },
        { wave: 7, label: 'after-wave-7' },
    ];
    for (const timing of timings) {
        add({
            scenarioId: `C-rapid-merge-${timing.label}`,
            group: 'C-merge-timing',
            label: `rapid 合成时机：${timing.label}`,
            towerType: 'rapid',
            initialSlots: [{ slotId: 'slot-1', typeId: 'rapid' }, { slotId: 'slot-3', typeId: 'rapid' }],
            mergeAfterWave: timing.wave,
            mergeTargetSlot: 'slot-1',
            mergeTimingLabel: timing.label,
            recruitAfterWave: null,
        });
        add({
            scenarioId: `C-heavy-merge-${timing.label}`,
            group: 'C-merge-timing',
            label: `heavy 合成时机：${timing.label}`,
            towerType: 'heavy',
            initialSlots: [{ slotId: 'slot-2', typeId: 'heavy' }, { slotId: 'slot-1', typeId: 'heavy' }],
            mergeAfterWave: timing.wave,
            mergeTargetSlot: 'slot-2',
            mergeTimingLabel: timing.label,
            recruitAfterWave: null,
        });
    }

    // 实验 D：独立经济模型下的策略。
    for (const policy of ['recruit-first', 'merge-first', 'retain-low', 'dynamic'] as PolicyId[]) {
        add({
            scenarioId: `D-${policy}`,
            group: 'D-policy-economy',
            label: `经济策略：${policy}`,
            towerType: 'mixed',
            initialSlots: [],
            mergeAfterWave: null,
            recruitAfterWave: null,
            policy,
        });
    }

    return scenarios;
}

export function aggregateRows(rows: Array<Record<string, unknown>>, keys: string[], numericColumns: string[]): Array<Record<string, unknown>> {
    const groups = new Map<string, Array<Record<string, unknown>>>();
    for (const row of rows) {
        const key = keys.map((k) => String(row[k] ?? '')).join('|');
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key)!.push(row);
    }
    const result: Array<Record<string, unknown>> = [];
    for (const [key, groupRows] of groups) {
        const first = groupRows[0];
        const output: Record<string, unknown> = {
            groupKey: key,
            sampleCount: groupRows.length,
        };
        for (const k of keys) output[k] = first[k];
        for (const column of numericColumns) {
            const values = groupRows.map((row) => Number(row[column])).filter((value) => Number.isFinite(value));
            if (values.length === 0) {
                output[`avg_${column}`] = null;
                output[`median_${column}`] = null;
                output[`sum_${column}`] = 0;
                continue;
            }
            const sorted = [...values].sort((a, b) => a - b);
            const median = sorted.length % 2 === 1
                ? sorted[(sorted.length - 1) / 2]
                : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
            output[`avg_${column}`] = round3(values.reduce((sum, value) => sum + value, 0) / values.length);
            output[`median_${column}`] = round3(median);
            output[`sum_${column}`] = round3(values.reduce((sum, value) => sum + value, 0));
        }
        result.push(output);
    }
    return result.sort((a, b) => String(a.groupKey).localeCompare(String(b.groupKey)));
}

export function canonicalContext(ctx: RunContext): unknown {
    return {
        summary: buildRunSummary(ctx),
        waves: ctx.waveRows,
        occupancy: ctx.occupancyRows,
        economy: ctx.economyRows,
        actions: ctx.actions,
        merges: ctx.mergeEvents,
        targets: ctx.targetRows,
    };
}

function main(): void {
    ensureDir(OUTPUT_DIR);
    const economy = defaultEconomy();
    const scenarios = buildScenarios();
    const seedList = Array.from({ length: SEED_COUNT }, (_, index) => SEED_BASE + index);

    const summaries: RunSummary[] = [];
    const waveRows: WaveTowerRow[] = [];
    const occupancyRows: OccupancyRow[] = [];
    const economyRows: EconomyWaveRow[] = [];
    const actionRows: ActionLog[] = [];
    const mergeEvents: MergeEvent[] = [];
    const targetRows: TargetDistributionRow[] = [];
    const repeatChecks: Array<Record<string, unknown>> = [];

    let runCount = 0;
    for (const level of LEVELS) {
        for (const seed of seedList) {
            for (const scenario of scenarios) {
                const ctx = runScenario({ seed, level, scenario, economy });
                summaries.push(buildRunSummary(ctx));
                waveRows.push(...ctx.waveRows);
                occupancyRows.push(...ctx.occupancyRows);
                economyRows.push(...ctx.economyRows);
                actionRows.push(...ctx.actions);
                mergeEvents.push(...ctx.mergeEvents);
                targetRows.push(...ctx.targetRows);
                runCount += 1;

                if (seed === SEED_BASE && level === 1) {
                    const repeat = runScenario({ seed, level, scenario, economy });
                    const same = JSON.stringify(canonicalContext(ctx)) === JSON.stringify(canonicalContext(repeat));
                    repeatChecks.push({
                        seed,
                        level,
                        scenarioId: scenario.scenarioId,
                        repeatPassed: same,
                    });
                    if (!same) {
                        throw new Error(`固定种子重复结果不一致：${seed}/${level}/${scenario.scenarioId}`);
                    }
                }
            }
        }
        console.log(`level ${level} completed: ${runCount} runs`);
    }

    const summaryColumns: string[] = [
        'seed', 'level', 'scenarioId', 'group', 'label', 'policy', 'mergeTiming', 'towerType',
        'status', 'phase', 'win', 'timeout', 'durationSec', 'activeCombatSec', 'completedWaves',
        'reachedWave', 'livesRemaining', 'maxLives', 'kills', 'leaks', 'damage', 'projectiles',
        'directHits', 'hitRate', 'activeDps', 'recruitCount', 'mergeCount', 'recruitSpend',
        'mergeSpend', 'finalEnergy', 'towerCount', 'levelDistribution', 'slotOccupancy',
        'inventoryCount', 'emptySlots', 'decisionCounts', 'actionsJson',
    ];
    writeCsv(`${OUTPUT_DIR}/seed-summary.csv`, summaries as unknown as Array<Record<string, unknown>>, summaryColumns);

    const mergeComparisonColumns = [
        'seed', 'level', 'scenarioId', 'group', 'label', 'towerType', 'mergeTiming', 'policy',
        'win', 'leaks', 'kills', 'damage', 'activeDps', 'durationSec', 'completedWaves',
        'livesRemaining', 'recruitCount', 'mergeCount', 'finalEnergy', 'towerCount', 'slotOccupancy',
        'mergeWave', 'targetSlotId', 'freedSlotIds', 'sourceUids', 'newTowerUid', 'mergeCost',
        'preWave', 'preDamage', 'preActiveSec', 'preDps', 'postWave', 'postDamage', 'postActiveSec',
        'postDps', 'replacementTowerUid', 'replacementDamage', 'replacementActiveSec', 'replacementDps',
    ];
    const mergeRunRows = summaries
        .filter((row) => row.group === 'A-merge-compare' || row.group === 'B-slot-economy' || row.group === 'C-merge-timing')
        .map((summary) => {
            const event = mergeEvents.find((item) =>
                item.seed === summary.seed &&
                item.level === summary.level &&
                item.scenarioId === summary.scenarioId,
            );
            return {
                ...summary,
                mergeWave: event?.mergeWave ?? null,
                targetSlotId: event?.targetSlotId ?? '',
                freedSlotIds: event?.freedSlotIds ?? '',
                sourceUids: event?.sourceUids ?? '',
                newTowerUid: event?.newTowerUid ?? '',
                mergeCost: event?.mergeCost ?? 0,
                preWave: event?.preWave ?? null,
                preDamage: event?.preDamage ?? 0,
                preActiveSec: event?.preActiveSec ?? 0,
                preDps: event?.preDps ?? null,
                postWave: event?.postWave ?? null,
                postDamage: event?.postDamage ?? 0,
                postActiveSec: event?.postActiveSec ?? 0,
                postDps: event?.postDps ?? null,
                replacementTowerUid: event?.replacementTowerUid ?? '',
                replacementDamage: event?.replacementDamage ?? 0,
                replacementActiveSec: event?.replacementActiveSec ?? 0,
                replacementDps: event?.replacementDps ?? null,
            };
        });
    writeCsv(`${OUTPUT_DIR}/merge-comparison.csv`, mergeRunRows as unknown as Array<Record<string, unknown>>, mergeComparisonColumns);

    const timingRows = mergeRunRows.filter((row) => row.group === 'C-merge-timing');
    writeCsv(`${OUTPUT_DIR}/merge-timing.csv`, timingRows as unknown as Array<Record<string, unknown>>, mergeComparisonColumns);

    const economyRowsCsv = summaries.filter((row) => row.group === 'D-policy-economy');
    writeCsv(`${OUTPUT_DIR}/economy-summary.csv`, economyRowsCsv as unknown as Array<Record<string, unknown>>, summaryColumns);

    writeCsv(`${OUTPUT_DIR}/tower-output.csv`, waveRows as unknown as Array<Record<string, unknown>>, [
        'seed', 'level', 'scenarioId', 'group', 'wave', 'towerId', 'towerType', 'towerLevel',
        'slotId', 'activeWaveSec', 'damage', 'kills', 'projectiles', 'directHits',
        'damagePerActiveSec', 'targetSamples', 'targetByType',
    ]);
    writeCsv(`${OUTPUT_DIR}/deployment-occupancy.csv`, occupancyRows as unknown as Array<Record<string, unknown>>, [
        'seed', 'level', 'scenarioId', 'group', 'wave', 'phase', 'slotId', 'occupied',
        'towerId', 'towerType', 'towerLevel', 'x', 'y', 'inventoryCount', 'emptySlotCount',
    ]);
    writeCsv(`${OUTPUT_DIR}/economy-wave.csv`, economyRows as unknown as Array<Record<string, unknown>>, [
        'seed', 'level', 'scenarioId', 'group', 'wave', 'phase', 'energyBeforeIncome', 'income',
        'energyBeforeActions', 'recruitCount', 'mergeCount', 'recruitSpend', 'mergeSpend',
        'energyAfterActions', 'nextWaveComposition', 'nextWavePressure', 'actions',
    ]);
    writeCsv(`${OUTPUT_DIR}/merge-events.csv`, mergeEvents as unknown as Array<Record<string, unknown>>, [
        'seed', 'level', 'scenarioId', 'group', 'mergeWave', 'timingLabel', 'towerType',
        'fromLevel', 'toLevel', 'targetSlotId', 'freedSlotIds', 'sourceUids', 'newTowerUid',
        'mergeCost', 'preWave', 'preDamage', 'preActiveSec', 'preDps', 'postWave', 'postDamage',
        'postActiveSec', 'postDps', 'replacementTowerUid', 'replacementDamage',
        'replacementActiveSec', 'replacementDps',
    ]);
    writeCsv(`${OUTPUT_DIR}/actions.csv`, actionRows as unknown as Array<Record<string, unknown>>, [
        'seed', 'level', 'scenarioId', 'group', 'wave', 'kind', 'success', 'reason', 'typeId',
        'slotId', 'towerUid', 'sourceUids', 'newTowerUid', 'cost', 'energyBefore', 'energyAfter', 'detail',
    ]);
    writeCsv(`${OUTPUT_DIR}/target-distribution.csv`, targetRows as unknown as Array<Record<string, unknown>>, [
        'seed', 'level', 'scenarioId', 'group', 'towerId', 'towerType', 'towerLevel', 'slotId',
        'targetSamples', 'targetByType',
    ]);

    const aggregateKeys = ['level', 'group', 'scenarioId'];
    const aggregateNumeric = [
        'win', 'leaks', 'kills', 'damage', 'activeDps', 'durationSec', 'completedWaves',
        'livesRemaining', 'recruitCount', 'mergeCount', 'finalEnergy', 'towerCount',
        'emptySlots', 'recruitSpend', 'mergeSpend',
    ];
    const aggregate = aggregateRows(summaries as unknown as Array<Record<string, unknown>>, aggregateKeys, aggregateNumeric);
    writeCsv(`${OUTPUT_DIR}/aggregate-summary.csv`, aggregate, [
        'groupKey', 'sampleCount', ...aggregateKeys,
        ...aggregateNumeric.flatMap((column) => [`avg_${column}`, `median_${column}`, `sum_${column}`]),
    ]);

    const economyAggregate = aggregateRows(
        economyRowsCsv as unknown as Array<Record<string, unknown>>,
        ['level', 'policy'],
        aggregateNumeric,
    );
    writeCsv(`${OUTPUT_DIR}/economy-aggregate.csv`, economyAggregate, [
        'groupKey', 'sampleCount', 'level', 'policy',
        ...aggregateNumeric.flatMap((column) => [`avg_${column}`, `median_${column}`, `sum_${column}`]),
    ]);

    const mergeAggregate = aggregateRows(
        mergeRunRows as unknown as Array<Record<string, unknown>>,
        ['level', 'group', 'scenarioId', 'mergeTiming'],
        ['win', 'leaks', 'kills', 'damage', 'activeDps', 'completedWaves', 'livesRemaining', 'preDps', 'postDps', 'replacementDps'],
    );
    writeCsv(`${OUTPUT_DIR}/merge-aggregate.csv`, mergeAggregate, [
        'groupKey', 'sampleCount', 'level', 'group', 'scenarioId', 'mergeTiming',
        ...['win', 'leaks', 'kills', 'damage', 'activeDps', 'completedWaves', 'livesRemaining', 'preDps', 'postDps', 'replacementDps']
            .flatMap((column) => [`avg_${column}`, `median_${column}`, `sum_${column}`]),
    ]);

    const repeatPassed = repeatChecks.every((row) => row.repeatPassed);
    const results = {
        meta: {
            experiment: 'v2-phase2-d-merge-economy',
            generatedAt: new Date().toISOString(),
            seedBase: SEED_BASE,
            seedCount: SEED_COUNT,
            levels: LEVELS,
            dt: DT,
            maxSimSec: MAX_SIM_SEC,
            totalWaves: TOTAL_WAVES,
            scenarioCount: scenarios.length,
            runCount,
            economy: {
                ...economy,
                note: '测试侧实验参数；不是正式 TowerConfig、TowerRecruitSystem 或 TowerMergeSystem 数值。',
            },
            positionMap: SLOT_POSITIONS,
            repeatCheckPassed: repeatPassed,
            repeatCheckCount: repeatChecks.length,
            productionCodeModified: false,
            formalEntryModified: false,
            scatterEnabled: false,
        },
        repeatChecks,
        runs: summaries,
        mergeEvents,
        economyWaves: economyRows,
        actions: actionRows,
        aggregate,
        economyAggregate,
        mergeAggregate,
        rowCounts: {
            summaries: summaries.length,
            towerOutput: waveRows.length,
            occupancy: occupancyRows.length,
            economyWaves: economyRows.length,
            actions: actionRows.length,
            mergeEvents: mergeEvents.length,
            targetDistribution: targetRows.length,
        },
    };
    writeFileSync(`${OUTPUT_DIR}/results.json`, JSON.stringify(results, null, 2), 'utf8');

    console.log(JSON.stringify({
        outputDir: OUTPUT_DIR,
        runCount,
        repeatPassed,
        rowCounts: results.rowCounts,
    }, null, 2));
}

if (typeof require !== 'undefined' && require.main === module) {
    main();
}
