/**
 * 真人操作原型实验：场景定义、操作事件、逐发战斗事件归因和本地导出。
 *
 * 本模块只依赖纯 TS 战斗事件与路径几何，不依赖 Cocos、不修改 BattleSimulation、
 * 不包含自动瞄准、自动选角或推荐角度。正式游戏默认不启用。
 */

import { getRemainingPathLength } from '../battle/PathGeometry';
import type { EnemyState } from '../battle/BattleSimulation';
import type { ProjectileTraceEvent } from '../battle/ProjectileAttribution';

export type HumanScenarioId = 'A' | 'B' | 'C';
export type HumanPlaytestMode = 'human' | 'fixed135' | 'c-baseline';
export type HumanInputType = 'drag' | 'click' | 'wheel';
export type HumanSessionStatus = 'running' | 'completed' | 'timeout' | 'aborted';

export interface HumanSpawnPlanItem {
    timeSec: number;
    enemyType: 'fast';
    x: number;
    y: number;
    pathIndex: number;
    label: string;
}

export interface HumanScenarioDefinition {
    id: HumanScenarioId;
    title: string;
    description: string;
    seed: number;
    durationSec: number;
    spawns: readonly HumanSpawnPlanItem[];
}

export interface HumanPlaytestConfig {
    enabled: boolean;
    scenarioId: HumanScenarioId;
    mode: HumanPlaytestMode;
    seed: number;
    sessionId?: string;
}

export interface HumanEnemySnapshot {
    enemyId: number;
    enemyType: string;
    x: number;
    y: number;
    hp: number;
    maxHp: number;
    speed: number;
    pathIndex: number;
    remainingPathLength: number;
}

export interface HumanMirrorOperation {
    operationId: number;
    sessionId: string;
    scenarioId: HumanScenarioId;
    mode: HumanPlaytestMode;
    inputType: HumanInputType;
    pointerId: number | null;
    startedAtSec: number;
    endedAtSec: number | null;
    durationSec: number | null;
    beforeAngleDeg: number;
    afterAngleDeg: number | null;
    finalAngleDeltaDeg: number | null;
    transientAngleApplied: boolean;
    firstEffectiveAtSec: number | null;
    cancelled: boolean;
    moved: boolean;
    startUiX: number | null;
    startUiY: number | null;
    beforeEnemies: HumanEnemySnapshot[];
    afterEnemies: HumanEnemySnapshot[];
    windowDirectHits: number;
    windowDamageAmount: number;
    firstHitAtSec: number | null;
    firstHitDelaySec: number | null;
    directDamageProjectileIds: number[];
    postEffectiveBounceDamageProjectileIds: number[];
    killedEnemyIds: number[];
    leakedEnemyIds: number[];
    angleChanged: boolean;
    noObservedDamage: boolean;
    notes: string[];
}

export interface HumanEnemyResult {
    enemyId: number;
    enemyType: string;
    spawnTimeSec: number | null;
    spawnX: number | null;
    spawnY: number | null;
    initialHp: number | null;
    firstDamageTimeSec: number | null;
    lastDamageTimeSec: number | null;
    firstDamageRemainingPath: number | null;
    lastDamageRemainingPath: number | null;
    damageAmount: number;
    damageEventCount: number;
    killTimeSec: number | null;
    leakTimeSec: number | null;
    remainingHpAtResolution: number | null;
    result: 'killed' | 'leaked' | 'unresolved';
}

export interface HumanPlaytestSummary {
    durationSec: number;
    status: HumanSessionStatus;
    operations: number;
    angleChangedOperations: number;
    movedDragOperations: number;
    averageOperationDurationSec: number | null;
    averageDragDurationSec: number | null;
    operationsWithDirectDamage: number;
    operationsWithoutObservedDamage: number;
    directHitsAfterEffectiveAngle: number;
    damageAfterEffectiveAngle: number;
    averageFirstHitDelaySec: number | null;
    medianFirstHitDelaySec: number | null;
    fastSpawned: number;
    fastKilled: number;
    fastLeaked: number;
    fastKillRate: number | null;
    fastLeakRate: number | null;
    finalLives: number | null;
    totalLeaks: number;
    killCount: number;
    scenarioCompleted: boolean;
    cDecisionCount: number;
}

export interface HumanPlaytestSession {
    schemaVersion: 1;
    sessionId: string;
    scenarioId: HumanScenarioId;
    scenarioTitle: string;
    mode: HumanPlaytestMode;
    seed: number;
    startedAtIso: string;
    endedAtIso: string | null;
    elapsedSec: number;
    status: HumanSessionStatus;
    config: HumanPlaytestConfig;
    spawns: readonly HumanSpawnPlanItem[];
    operations: HumanMirrorOperation[];
    enemyResults: HumanEnemyResult[];
    damageEvents: ProjectileTraceEvent[];
    projectileEvents: ProjectileTraceEvent[];
    decisions: unknown[];
    summary: HumanPlaytestSummary;
    limitations: string[];
}

export interface HumanOperationStartInput {
    timeSec: number;
    inputType: HumanInputType;
    pointerId?: number | null;
    startUiX?: number | null;
    startUiY?: number | null;
    beforeAngleDeg: number;
    beforeEnemies: HumanEnemySnapshot[];
}

export interface HumanOperationFinishInput {
    timeSec: number;
    cancelled?: boolean;
    moved?: boolean;
    afterAngleDeg: number;
    afterEnemies: HumanEnemySnapshot[];
}

const HUMAN_QUERY_KEYS = ['humanPlaytest', 'humanTest'];
const HUMAN_STORAGE_KEY = 'tance_human_playtest';

export const HUMAN_SCENARIOS: Record<HumanScenarioId, HumanScenarioDefinition> = {
    A: {
        id: 'A',
        title: '单目标操作',
        description: '一个快速敌人沿默认路径移动；玩家可自由调整中央镜面，观察预测线、真实反射、命中、伤害和击杀。',
        seed: 20261229,
        durationSec: 16,
        spawns: [
            { timeSec: 0, enemyType: 'fast', x: 430, y: 250, pathIndex: 1, label: 'single-fast-from-entry' },
        ],
    },
    B: {
        id: 'B',
        title: '双目标竞争',
        description: '两个快速敌人位于不同路径位置；只有一面镜子，玩家需要自行选择攻击方向并观察取舍。',
        seed: 20261230,
        durationSec: 18,
        spawns: [
            { timeSec: 0, enemyType: 'fast', x: 430, y: 250, pathIndex: 1, label: 'fast-vertical-segment' },
            { timeSec: 0, enemyType: 'fast', x: 430, y: -90, pathIndex: 2, label: 'fast-horizontal-segment' },
        ],
    },
    C: {
        id: 'C',
        title: '连续快速敌人',
        description: '固定出生计划连续出现四个快速敌人；不提供自动瞄准、推荐角度或自动旋转。',
        seed: 20261231,
        durationSec: 22,
        spawns: [0, 2.2, 4.4, 6.6].map((timeSec, index) => ({
            timeSec,
            enemyType: 'fast' as const,
            x: 430,
            y: 250,
            pathIndex: 1,
            label: `continuous-fast-${index + 1}`,
        })),
    },
};

export function createHumanRng(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a += 0x6D2B79F5;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function readQueryValue(search: unknown, keys: readonly string[]): string | null {
    if (typeof search !== 'string' || search.length === 0) {
        return null;
    }
    try {
        const query = search.startsWith('?') ? search.slice(1) : search;
        for (const part of query.split('&')) {
            const eq = part.indexOf('=');
            const key = eq >= 0 ? part.slice(0, eq) : part;
            if (keys.includes(key)) {
                return eq >= 0 ? decodeURIComponent(part.slice(eq + 1)) : '';
            }
        }
    } catch {
        return null;
    }
    return null;
}

function readGlobalFlag(globalObj: unknown): boolean {
    try {
        const g = globalObj as {
            __TANCE_HUMAN_PLAYTEST__?: unknown;
            __TANCE_DEBUG__?: unknown;
        } | null;
        const raw = g?.__TANCE_HUMAN_PLAYTEST__;
        if (raw === true) {
            return true;
        }
        if (raw && typeof raw === 'object') {
            const obj = raw as { enabled?: unknown; humanPlaytest?: unknown };
            return obj.enabled === true || obj.humanPlaytest === true;
        }
        if (g?.__TANCE_DEBUG__ === true) {
            return true;
        }
        if (g?.__TANCE_DEBUG__ && typeof g.__TANCE_DEBUG__ === 'object') {
            const debug = g.__TANCE_DEBUG__ as { humanPlaytest?: unknown };
            return debug.humanPlaytest === true;
        }
    } catch {
        return false;
    }
    return false;
}

function readStorageFlag(storage: unknown): boolean {
    try {
        const s = storage as { getItem?: (key: string) => unknown } | null;
        const value = s?.getItem?.(HUMAN_STORAGE_KEY);
        return value === '1' || value === 'true';
    } catch {
        return false;
    }
}

export interface HumanEnabledInput {
    enabled?: boolean;
    globalObj?: unknown;
    search?: unknown;
    storage?: unknown;
}

export function isHumanPlaytestEnabled(input: HumanEnabledInput = {}): boolean {
    if (typeof input.enabled === 'boolean') {
        return input.enabled;
    }
    if (readGlobalFlag(input.globalObj ?? globalThis)) {
        return true;
    }
    const queryValue = readQueryValue(input.search, HUMAN_QUERY_KEYS);
    if (queryValue !== null) {
        return queryValue !== '0' && queryValue !== 'false';
    }
    return readStorageFlag(input.storage);
}

function normalizeScenario(value: string | null): HumanScenarioId {
    return value === 'B' || value === 'C' ? value : 'A';
}

function normalizeMode(value: string | null): HumanPlaytestMode {
    if (value === 'fixed135' || value === 'c-baseline') {
        return value;
    }
    return 'human';
}

export function parseHumanPlaytestConfig(input: {
    search?: unknown;
    storage?: unknown;
    globalObj?: unknown;
    sessionId?: string;
} = {}): HumanPlaytestConfig {
    const enabled = isHumanPlaytestEnabled({
        globalObj: input.globalObj,
        search: input.search,
        storage: input.storage,
    });
    const scenarioRaw = readQueryValue(input.search, ['scenario']);
    const modeRaw = readQueryValue(input.search, ['mode']);
    const seedRaw = readQueryValue(input.search, ['seed']);
    const seedNumber = Number(seedRaw);
    return {
        enabled,
        scenarioId: normalizeScenario(scenarioRaw),
        mode: normalizeMode(modeRaw),
        seed: Number.isFinite(seedNumber) && seedNumber > 0
            ? Math.floor(seedNumber)
            : HUMAN_SCENARIOS[normalizeScenario(scenarioRaw)].seed,
        sessionId: input.sessionId,
    };
}

export function snapshotEnemies(
    enemies: readonly EnemyState[],
    path: readonly { x: number; y: number }[],
): HumanEnemySnapshot[] {
    return enemies.map((enemy) => ({
        enemyId: enemy.id,
        enemyType: enemy.type,
        x: enemy.x,
        y: enemy.y,
        hp: enemy.hp,
        maxHp: enemy.maxHp,
        speed: enemy.speed,
        pathIndex: enemy.pathIndex,
        remainingPathLength: getRemainingPathLength(path, enemy.x, enemy.y, enemy.pathIndex),
    }));
}

function median(values: number[]): number | null {
    if (values.length === 0) {
        return null;
    }
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 1
        ? sorted[mid]
        : (sorted[mid - 1] + sorted[mid]) / 2;
}

function createEnemyResult(enemyId: number, enemyType: string): HumanEnemyResult {
    return {
        enemyId,
        enemyType,
        spawnTimeSec: null,
        spawnX: null,
        spawnY: null,
        initialHp: null,
        firstDamageTimeSec: null,
        lastDamageTimeSec: null,
        firstDamageRemainingPath: null,
        lastDamageRemainingPath: null,
        damageAmount: 0,
        damageEventCount: 0,
        killTimeSec: null,
        leakTimeSec: null,
        remainingHpAtResolution: null,
        result: 'unresolved',
    };
}

export class HumanPlaytestController {
    readonly operations: HumanMirrorOperation[] = [];
    readonly traceEvents: ProjectileTraceEvent[] = [];
    readonly decisions: unknown[] = [];
    private currentOperation: HumanMirrorOperation | null = null;
    private nextOperationId = 1;
    private readonly spawnedIds = new Set<number>();
    private liveLeakCount = 0;
    private elapsedSec = 0;
    private status: HumanSessionStatus = 'running';
    private readonly startedAtIso = new Date().toISOString();
    private endedAtIso: string | null = null;

    constructor(
        readonly sessionId: string,
        readonly config: HumanPlaytestConfig,
        readonly scenario: HumanScenarioDefinition,
        private readonly path: readonly { x: number; y: number }[],
    ) {}

    get currentTimeSec(): number {
        return this.elapsedSec;
    }

    get isRunning(): boolean {
        return this.status === 'running';
    }

    hasAllSpawnedResolved(): boolean {
        if (this.spawnedIds.size === 0) {
            return false;
        }
        const results = this.buildEnemyResults();
        return [...this.spawnedIds].every((enemyId) => results.get(enemyId)?.result !== 'unresolved');
    }

    addDecision(decision: unknown): void {
        this.decisions.push(decision);
    }

    ingestTraceRecords(records: readonly { event: ProjectileTraceEvent }[]): void {
        for (const record of records) {
            this.traceEvents.push(record.event);
            if (record.event.eventType === 'enemy_leak') {
                this.liveLeakCount += 1;
            }
        }
    }

    get leakCount(): number {
        return this.liveLeakCount;
    }

    markSpawned(enemyId: number): void {
        this.spawnedIds.add(enemyId);
    }

    updateElapsed(dtSec: number): void {
        if (this.status === 'running' && Number.isFinite(dtSec) && dtSec > 0) {
            this.elapsedSec += dtSec;
        }
    }

    startOperation(input: HumanOperationStartInput): HumanMirrorOperation | null {
        if (this.config.mode !== 'human' || this.status !== 'running') {
            return null;
        }
        if (this.currentOperation) {
            this.finishOperation({
                timeSec: input.timeSec,
                cancelled: true,
                moved: this.currentOperation.moved,
                afterAngleDeg: this.currentOperation.afterAngleDeg ?? input.beforeAngleDeg,
                afterEnemies: input.beforeEnemies,
            });
        }
        const operation: HumanMirrorOperation = {
            operationId: this.nextOperationId++,
            sessionId: this.sessionId,
            scenarioId: this.config.scenarioId,
            mode: this.config.mode,
            inputType: input.inputType,
            pointerId: input.pointerId ?? null,
            startedAtSec: input.timeSec,
            endedAtSec: null,
            durationSec: null,
            beforeAngleDeg: input.beforeAngleDeg,
            afterAngleDeg: null,
            finalAngleDeltaDeg: null,
            transientAngleApplied: false,
            firstEffectiveAtSec: null,
            cancelled: false,
            moved: input.inputType === 'drag' ? false : true,
            startUiX: input.startUiX ?? null,
            startUiY: input.startUiY ?? null,
            beforeEnemies: input.beforeEnemies,
            afterEnemies: [],
            windowDirectHits: 0,
            windowDamageAmount: 0,
            firstHitAtSec: null,
            firstHitDelaySec: null,
            directDamageProjectileIds: [],
            postEffectiveBounceDamageProjectileIds: [],
            killedEnemyIds: [],
            leakedEnemyIds: [],
            angleChanged: false,
            noObservedDamage: true,
            notes: [],
        };
        this.currentOperation = operation;
        this.operations.push(operation);
        return operation;
    }

    markAngleApplied(timeSec: number, angleDeg: number): void {
        const op = this.currentOperation;
        if (!op) {
            return;
        }
        op.transientAngleApplied = true;
        if (op.firstEffectiveAtSec === null) {
            op.firstEffectiveAtSec = timeSec;
        }
        op.afterAngleDeg = angleDeg;
    }

    finishOperation(input: HumanOperationFinishInput): HumanMirrorOperation | null {
        const op = this.currentOperation;
        if (!op) {
            return null;
        }
        op.endedAtSec = input.timeSec;
        op.durationSec = Math.max(0, input.timeSec - op.startedAtSec);
        op.cancelled = input.cancelled === true;
        if (typeof input.moved === 'boolean') {
            op.moved = input.moved;
        }
        op.afterAngleDeg = input.afterAngleDeg;
        op.finalAngleDeltaDeg = input.afterAngleDeg - op.beforeAngleDeg;
        op.angleChanged = Math.abs(op.finalAngleDeltaDeg) > 1e-6;
        op.afterEnemies = input.afterEnemies;
        if (op.firstEffectiveAtSec === null && op.transientAngleApplied) {
            op.firstEffectiveAtSec = op.startedAtSec;
        }
        this.currentOperation = null;
        return op;
    }

    cancelOperation(timeSec: number, afterAngleDeg: number, afterEnemies: HumanEnemySnapshot[]): void {
        this.finishOperation({
            timeSec,
            cancelled: true,
            afterAngleDeg,
            afterEnemies,
        });
    }

    private buildEnemyResults(): Map<number, HumanEnemyResult> {
        const map = new Map<number, HumanEnemyResult>();
        const ensure = (enemyId: number, enemyType: string): HumanEnemyResult => {
            let item = map.get(enemyId);
            if (!item) {
                item = createEnemyResult(enemyId, enemyType);
                map.set(enemyId, item);
            }
            return item;
        };

        for (const event of this.traceEvents) {
            if (event.eventType === 'enemy_spawn') {
                const item = ensure(event.enemyId, event.enemyType);
                item.spawnTimeSec = event.timeSec;
                item.spawnX = event.x;
                item.spawnY = event.y;
                item.initialHp = event.hp;
                item.remainingHpAtResolution = event.hp;
            } else if (event.eventType === 'enemy_damage') {
                const item = ensure(event.enemyId, event.enemyType);
                item.damageAmount += event.damageAmount;
                item.damageEventCount += 1;
                item.remainingHpAtResolution = event.hpAfter;
                if (item.firstDamageTimeSec === null) {
                    item.firstDamageTimeSec = event.timeSec;
                    item.firstDamageRemainingPath = event.remainingPathLength;
                }
                item.lastDamageTimeSec = event.timeSec;
                item.lastDamageRemainingPath = event.remainingPathLength;
                if (event.killed) {
                    item.killTimeSec = event.timeSec;
                    item.result = 'killed';
                }
            } else if (event.eventType === 'enemy_kill') {
                const item = ensure(event.enemyId, event.enemyType);
                item.killTimeSec = event.timeSec;
                item.remainingHpAtResolution = 0;
                item.result = 'killed';
            } else if (event.eventType === 'enemy_leak') {
                const item = ensure(event.enemyId, event.enemyType);
                item.leakTimeSec = event.timeSec;
                if (item.remainingHpAtResolution === null) {
                    item.remainingHpAtResolution = 0;
                }
                item.result = 'leaked';
            }
        }
        return map;
    }

    private attributeOperations(enemyResults: Map<number, HumanEnemyResult>): void {
        const directDamage = this.traceEvents.filter(
            (event): event is Extract<ProjectileTraceEvent, { eventType: 'enemy_damage' }> =>
                event.eventType === 'enemy_damage' && event.damageSource === 'direct',
        );
        const bounces = this.traceEvents.filter(
            (event): event is Extract<ProjectileTraceEvent, { eventType: 'projectile_bounce' }> =>
                event.eventType === 'projectile_bounce',
        );

        this.operations.forEach((op, index) => {
            const endTime = index + 1 < this.operations.length
                ? this.operations[index + 1].startedAtSec
                : (op.endedAtSec ?? this.elapsedSec);
            const effectiveTime = op.firstEffectiveAtSec ?? op.startedAtSec;
            const windowEvents = directDamage.filter((event) =>
                event.timeSec >= effectiveTime - 1e-9 && event.timeSec <= endTime + 1e-9);

            op.windowDirectHits = windowEvents.length;
            op.windowDamageAmount = windowEvents.reduce((sum, event) => sum + event.damageAmount, 0);
            op.directDamageProjectileIds = [...new Set(
                windowEvents
                    .map((event) => event.projectileId)
                    .filter((id): id is number => typeof id === 'number'),
            )];
            op.postEffectiveBounceDamageProjectileIds = [...new Set(
                windowEvents
                    .filter((damage) => {
                        if (typeof damage.projectileId !== 'number') {
                            return false;
                        }
                        return bounces.some((bounce) =>
                            bounce.projectileId === damage.projectileId &&
                            bounce.timeSec >= effectiveTime - 1e-9);
                    })
                    .map((damage) => damage.projectileId as number),
            )];

            const first = windowEvents.sort((a, b) => a.timeSec - b.timeSec)[0];
            op.firstHitAtSec = first ? first.timeSec : null;
            op.firstHitDelaySec = first ? Math.max(0, first.timeSec - effectiveTime) : null;
            op.noObservedDamage = op.windowDirectHits === 0;

            const killed = new Set<number>();
            const leaked = new Set<number>();
            for (const event of this.traceEvents) {
                if (event.timeSec < effectiveTime - 1e-9 || event.timeSec > endTime + 1e-9) {
                    continue;
                }
                if (event.eventType === 'enemy_kill') {
                    killed.add(event.enemyId);
                }
                if (event.eventType === 'enemy_leak') {
                    leaked.add(event.enemyId);
                }
            }
            op.killedEnemyIds = [...killed];
            op.leakedEnemyIds = [...leaked];
        });
    }

    complete(input: {
        timeSec?: number;
        status?: HumanSessionStatus;
        finalLives: number;
        killCount: number;
    }): HumanPlaytestSession {
        this.elapsedSec = input.timeSec ?? this.elapsedSec;
        this.status = input.status ?? 'completed';
        this.endedAtIso = new Date().toISOString();

        const enemyResultsMap = this.buildEnemyResults();
        this.attributeOperations(enemyResultsMap);
        const enemyResults = [...enemyResultsMap.values()].sort((a, b) => a.enemyId - b.enemyId);

        const fastResults = enemyResults.filter((item) => item.enemyType === 'fast');
        const fastKilled = fastResults.filter((item) => item.result === 'killed').length;
        const fastLeaked = fastResults.filter((item) => item.result === 'leaked').length;
        const durations = this.operations
            .map((op) => op.durationSec)
            .filter((value): value is number => typeof value === 'number');
        const dragDurations = this.operations
            .filter((op) => op.moved && typeof op.durationSec === 'number')
            .map((op) => op.durationSec as number);
        const hitDelays = this.operations
            .map((op) => op.firstHitDelaySec)
            .filter((value): value is number => typeof value === 'number');
        const totalLeaks = enemyResults.filter((item) => item.result === 'leaked').length;
        const allSpawnedResolved = this.spawnedIds.size > 0 &&
            [...this.spawnedIds].every((id) => enemyResultsMap.get(id)?.result !== 'unresolved');
        const scenarioCompleted = this.status === 'completed' && allSpawnedResolved;

        const summary: HumanPlaytestSummary = {
            durationSec: this.elapsedSec,
            status: this.status,
            operations: this.operations.length,
            angleChangedOperations: this.operations.filter((op) => op.angleChanged).length,
            movedDragOperations: dragDurations.length,
            averageOperationDurationSec: durations.length
                ? durations.reduce((a, b) => a + b, 0) / durations.length
                : null,
            averageDragDurationSec: dragDurations.length
                ? dragDurations.reduce((a, b) => a + b, 0) / dragDurations.length
                : null,
            operationsWithDirectDamage: this.operations.filter((op) => op.windowDirectHits > 0).length,
            operationsWithoutObservedDamage: this.operations.filter((op) => op.noObservedDamage).length,
            directHitsAfterEffectiveAngle: this.operations.reduce((sum, op) => sum + op.windowDirectHits, 0),
            damageAfterEffectiveAngle: this.operations.reduce((sum, op) => sum + op.windowDamageAmount, 0),
            averageFirstHitDelaySec: hitDelays.length
                ? hitDelays.reduce((a, b) => a + b, 0) / hitDelays.length
                : null,
            medianFirstHitDelaySec: median(hitDelays),
            fastSpawned: fastResults.length,
            fastKilled,
            fastLeaked,
            fastKillRate: fastResults.length ? fastKilled / fastResults.length : null,
            fastLeakRate: fastResults.length ? fastLeaked / fastResults.length : null,
            finalLives: input.finalLives,
            totalLeaks,
            killCount: input.killCount,
            scenarioCompleted,
            cDecisionCount: this.decisions.length,
        };

        return {
            schemaVersion: 1,
            sessionId: this.sessionId,
            scenarioId: this.config.scenarioId,
            scenarioTitle: this.scenario.title,
            mode: this.config.mode,
            seed: this.config.seed,
            startedAtIso: this.startedAtIso,
            endedAtIso: this.endedAtIso,
            elapsedSec: this.elapsedSec,
            status: this.status,
            config: this.config,
            spawns: this.scenario.spawns,
            operations: this.operations,
            enemyResults,
            damageEvents: this.traceEvents.filter((event) => event.eventType === 'enemy_damage'),
            projectileEvents: this.traceEvents,
            decisions: this.decisions,
            summary,
            limitations: [
                '浏览器自动化操作不等同于真人反应、理解或主观体验验收。',
                '操作窗口伤害是按时间和子弹事件归因；已有子弹可能在换角前发射，不能全部视为换角因果收益。',
                '固定场景只验证指定出生计划，不代表完整关卡难度、多目标压力或长期留存。',
                'C 基线仅在开发隔离模式中复用既有 ThreatController；不修改 C 算法、权重或正式数值。',
            ],
        };
    }
}

export function toCsv(rows: readonly Record<string, unknown>[]): string {
    if (rows.length === 0) {
        return '';
    }
    const headers = Array.from(new Set(rows.flatMap((row) => Object.keys(row))));
    const escape = (value: unknown): string => {
        if (value === null || value === undefined) {
            return '';
        }
        const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
        return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    return [
        headers.join(','),
        ...rows.map((row) => headers.map((header) => escape(row[header])).join(',')),
    ].join('\n');
}

export function operationsToCsv(session: HumanPlaytestSession): string {
    return toCsv(session.operations.map((op) => ({
        operationId: op.operationId,
        startedAtSec: op.startedAtSec,
        endedAtSec: op.endedAtSec,
        durationSec: op.durationSec,
        inputType: op.inputType,
        beforeAngleDeg: op.beforeAngleDeg,
        afterAngleDeg: op.afterAngleDeg,
        finalAngleDeltaDeg: op.finalAngleDeltaDeg,
        transientAngleApplied: op.transientAngleApplied,
        firstEffectiveAtSec: op.firstEffectiveAtSec,
        cancelled: op.cancelled,
        moved: op.moved,
        angleChanged: op.angleChanged,
        windowDirectHits: op.windowDirectHits,
        windowDamageAmount: op.windowDamageAmount,
        firstHitAtSec: op.firstHitAtSec,
        firstHitDelaySec: op.firstHitDelaySec,
        directDamageProjectileIdsJson: JSON.stringify(op.directDamageProjectileIds),
        postEffectiveBounceDamageProjectileIdsJson: JSON.stringify(op.postEffectiveBounceDamageProjectileIds),
        killedEnemyIdsJson: JSON.stringify(op.killedEnemyIds),
        leakedEnemyIdsJson: JSON.stringify(op.leakedEnemyIds),
        beforeEnemiesJson: JSON.stringify(op.beforeEnemies),
        afterEnemiesJson: JSON.stringify(op.afterEnemies),
    })));
}

export function enemyResultsToCsv(session: HumanPlaytestSession): string {
    return toCsv(session.enemyResults as unknown as Record<string, unknown>[]);
}

export function damageEventsToCsv(session: HumanPlaytestSession): string {
    return toCsv(session.damageEvents as unknown as Record<string, unknown>[]);
}
