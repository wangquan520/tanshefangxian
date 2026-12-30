import { createHash } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
    buildTimelines,
    computeCodeHash,
    extractTargetResult,
    hashObject,
    runCScenario,
    toCsv,
    type EnemyTimeline,
    type RunResult,
} from './runProjectileAttributionExperiment';

const DEFAULT_RUNS = 100;
const DEFAULT_OUTPUT_DIR = resolve(__dirname, '..', '..', 'docs/gameplay/simulation-results/20261229-interception-window');
const OUTPUT_DIR = process.env.INTERCEPTION_OUTPUT_DIR
    ? resolve(process.env.INTERCEPTION_OUTPUT_DIR)
    : DEFAULT_OUTPUT_DIR;
const SEED_START = Number(process.env.INTERCEPTION_SEED_START ?? 1);
const SEED_END = Number(process.env.INTERCEPTION_SEED_END ?? DEFAULT_RUNS);
const SHARD_INDEX = Number(process.env.INTERCEPTION_SHARD_INDEX ?? 0);
const SHARD_COUNT = Number(process.env.INTERCEPTION_SHARD_COUNT ?? 1);
const OLD_DIR = resolve(__dirname, '..', '..', 'docs/gameplay/simulation-results/20261229-projectile-attribution');
const DT = 0.05;
const ANGLES = Array.from({ length: 12 }, (_, i) => i * 15);
const PATH_FRACTIONS = [0.25, 0.5, 0.75];
const DELAYS = [0, 0.25, 0.5, 1];
const MERGE_WINDOW_SEC = 0.1;
const PRE_FIRST_HIT_FALLBACK_SEC = DT;
const LAST_INTERVENTION_FALLBACK_SEC = DT;
const PREVIOUS_CODE_HASH = '426beddeafb19495671629762c185ba1010bdcf425723d3d19746c32011467cc';

interface Moment {
    momentId: string;
    stage: string;
    timeSec: number;
    remainingPathPct: number | null;
    traveledPathPct: number | null;
    remainingPath: number | null;
    pathSource: string;
    source: string;
    requestedMomentIds: string[];
    mergedMomentIds: string[];
    decisionTimeSec: number | null;
    currentAngleDeg: number | null;
}

interface EnemyWindow {
    seed: number;
    enemyId: number;
    timeline: EnemyTimeline;
    baseline: RunResult;
    baselineTarget: Record<string, unknown>;
    moments: Moment[];
}

interface BranchRow extends Record<string, unknown> {
    [key: string]: unknown;
}

function csvWrite(name: string, rows: BranchRow[]): void {
    writeFileSync(resolve(OUTPUT_DIR, name), toCsv(rows));
}

function sha256File(file: string): Promise<string> {
    return new Promise((resolveHash, reject) => {
        const hash = createHash('sha256');
        const stream = require('node:fs').createReadStream(file);
        stream.on('data', (chunk: Buffer) => hash.update(chunk));
        stream.on('end', () => resolveHash(hash.digest('hex')));
        stream.on('error', reject);
    });
}

function clamp(value: number, min: number, max: number): number {
    return Math.max(min, Math.min(max, value));
}

function mean(values: number[]): number | null {
    return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
}

function percentile(sorted: number[], q: number): number {
    if (!sorted.length) return NaN;
    const pos = (sorted.length - 1) * q;
    const base = Math.floor(pos);
    const rest = pos - base;
    return sorted[base + 1] === undefined
        ? sorted[base]
        : sorted[base] + rest * (sorted[base + 1] - sorted[base]);
}

function mulberry32(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a |= 0;
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

export function clusterBootstrap(
    rows: BranchRow[],
    valueFor: (row: BranchRow) => number,
    seedKey = 'seed',
    iterations = 2000,
): { nSeeds: number; nObservations: number; mean: number | null; ciLow: number | null; ciHigh: number | null } {
    if (!rows.length) {
        return { nSeeds: 0, nObservations: 0, mean: null, ciLow: null, ciHigh: null };
    }
    const bySeed = new Map<number, BranchRow[]>();
    for (const row of rows) {
        const seed = Number(row[seedKey]);
        if (!bySeed.has(seed)) bySeed.set(seed, []);
        bySeed.get(seed)!.push(row);
    }
    const seeds = [...bySeed.keys()].sort((a, b) => a - b);
    const seedMeans = seeds.map((seed) => mean(bySeed.get(seed)!.map(valueFor))!);
    const observed = mean(seedMeans);
    const random = mulberry32(0x1a2b3c4d);
    const boots: number[] = [];
    for (let i = 0; i < iterations; i++) {
        const sampled: number[] = [];
        for (let j = 0; j < seeds.length; j++) {
            sampled.push(seedMeans[Math.floor(random() * seeds.length)]);
        }
        boots.push(mean(sampled)!);
    }
    boots.sort((a, b) => a - b);
    return {
        nSeeds: seeds.length,
        nObservations: rows.length,
        mean: observed,
        ciLow: percentile(boots, 0.025),
        ciHigh: percentile(boots, 0.975),
    };
}

function targetDamageSplit(result: RunResult, enemyId: number, effectiveTime: number | null): {
    before: number;
    after: number;
    firstAfterTime: number | null;
    eventCount: number;
} {
    let before = 0;
    let after = 0;
    let firstAfterTime: number | null = null;
    let eventCount = 0;
    for (const record of result.trace.records) {
        const e = record.event as any;
        if (e.eventType !== 'enemy_damage' || e.enemyId !== enemyId) continue;
        eventCount++;
        const amount = Number(e.damageAmount ?? 0);
        if (effectiveTime === null || e.timeSec < effectiveTime - 1e-9) {
            before += amount;
        } else {
            after += amount;
            if (firstAfterTime === null || e.timeSec < firstAfterTime) firstAfterTime = e.timeSec;
        }
    }
    return { before, after, firstAfterTime, eventCount };
}

function enemyTypeCounts(result: RunResult): { kills: Record<string, number>; leaks: Record<string, number>; instances: number } {
    const kills: Record<string, number> = {};
    const leaks: Record<string, number> = {};
    let instances = 0;
    for (const instance of Object.values(result.stats.enemyInstances) as any[]) {
        instances++;
        const type = String(instance.type ?? 'unknown');
        if (instance.killTime !== null && instance.killTime !== undefined) {
            kills[type] = (kills[type] ?? 0) + 1;
        }
        if (instance.leakTime !== null && instance.leakTime !== undefined) {
            leaks[type] = (leaks[type] ?? 0) + 1;
        }
    }
    return { kills, leaks, instances };
}

function otherEnemySummary(result: RunResult, targetEnemyId: number): {
    otherKills: number;
    otherLeaks: number;
    otherDamage: number;
    totalDamage: number;
    killsByTypeJson: string;
    leaksByTypeJson: string;
} {
    const counts = enemyTypeCounts(result);
    let otherKills = 0;
    let otherLeaks = 0;
    let totalDamage = 0;
    let otherDamage = 0;
    for (const instance of Object.values(result.stats.enemyInstances) as any[]) {
        totalDamage += Number(instance.damageAmount ?? 0);
        if (Number(instance.enemyId) === targetEnemyId) continue;
        if (instance.killTime !== null && instance.killTime !== undefined) otherKills++;
        if (instance.leakTime !== null && instance.leakTime !== undefined) otherLeaks++;
        otherDamage += Number(instance.damageAmount ?? 0);
    }
    return {
        otherKills,
        otherLeaks,
        otherDamage,
        totalDamage,
        killsByTypeJson: JSON.stringify(counts.kills),
        leaksByTypeJson: JSON.stringify(counts.leaks),
    };
}

export function extractMomentData(
    seed: number,
    enemyId: number,
    timeline: EnemyTimeline,
    leakTime: number,
): Moment[] {
    const spawnTime = timeline.spawnTime ?? 0;
    const initialPath = timeline.initialRemainingPath ?? 1400;
    const speed = timeline.speed || 110;
    const decisions = timeline.angleDecisions
        .filter((d) => Number(d.timeSec) <= leakTime + 1e-9)
        .sort((a, b) => Number(a.timeSec) - Number(b.timeSec));
    const firstDecision = decisions[0];
    const lastDecision = decisions[decisions.length - 1];
    const firstDamage = timeline.damageEvents[0] ?? null;
    const lastDamage = timeline.damageEvents[timeline.damageEvents.length - 1] ?? null;
    const raw: Array<Omit<Moment, 'remainingPathPct' | 'traveledPathPct' | 'remainingPath' | 'pathSource' | 'currentAngleDeg'>> = [];

    const add = (
        stage: string,
        timeSec: number | null,
        source: string,
        requestedMomentIds: string[],
        decisionTimeSec: number | null = null,
    ) => {
        if (timeSec === null || !Number.isFinite(timeSec)) return;
        if (timeSec < spawnTime - 1e-9 || timeSec > leakTime + 1e-9) return;
        raw.push({
            momentId: stage,
            stage,
            timeSec: clamp(timeSec, spawnTime, leakTime),
            source,
            requestedMomentIds,
            mergedMomentIds: [...requestedMomentIds],
            decisionTimeSec,
        });
    };

    add('first_evaluable', firstDecision ? Number(firstDecision.timeSec) : spawnTime + DT, 'first C target decision', ['first_evaluable'], firstDecision ? Number(firstDecision.timeSec) : null);

    for (const p of PATH_FRACTIONS) {
        const traveled = p * initialPath;
        const time = spawnTime + traveled / speed;
        add(`path_traveled_${Math.round(p * 100)}pct`, time, `analytic path progress ${p * 100}%`, [`traveled_${Math.round(p * 100)}pct`, `remaining_${Math.round((1 - p) * 100)}pct`]);
    }

    if (firstDamage) {
        const decisionBefore = [...decisions].reverse().find((d) => Number(d.timeSec) <= firstDamage.time + 1e-9);
        add(
            'pre_first_damage',
            decisionBefore ? Number(decisionBefore.timeSec) : firstDamage.time - PRE_FIRST_HIT_FALLBACK_SEC,
            decisionBefore ? 'latest C decision at or before first damage' : 'fixed step immediately before first damage',
            ['pre_first_damage'],
            decisionBefore ? Number(decisionBefore.timeSec) : null,
        );
        add('first_damage', firstDamage.time, 'first enemy_damage event', ['first_damage']);
    } else {
        add(
            'pre_first_damage',
            lastDecision ? Number(lastDecision.timeSec) : leakTime - LAST_INTERVENTION_FALLBACK_SEC,
            'never-damaged target: latest pre-leak C decision used as pre-hit window',
            ['pre_first_damage', 'never_damaged_last_evaluation'],
            lastDecision ? Number(lastDecision.timeSec) : null,
        );
    }

    if (lastDamage) {
        add('last_damage', lastDamage.time, 'last enemy_damage event', ['last_damage']);
    }

    add(
        'last_intervention',
        lastDecision ? Number(lastDecision.timeSec) : leakTime - LAST_INTERVENTION_FALLBACK_SEC,
        lastDecision ? 'latest C decision at or before leak' : 'fixed step immediately before leak',
        ['last_intervention'],
        lastDecision ? Number(lastDecision.timeSec) : null,
    );

    raw.sort((a, b) => a.timeSec - b.timeSec || a.stage.localeCompare(b.stage));
    const merged: Moment[] = [];
    for (const item of raw) {
        const previous = merged[merged.length - 1];
        if (previous && item.timeSec - previous.timeSec <= MERGE_WINDOW_SEC + 1e-9) {
            previous.requestedMomentIds = Array.from(new Set([...previous.requestedMomentIds, ...item.requestedMomentIds]));
            previous.mergedMomentIds = Array.from(new Set([...previous.mergedMomentIds, item.stage]));
            previous.mergedMomentIds = Array.from(new Set([...previous.mergedMomentIds, ...item.requestedMomentIds]));
        } else {
            merged.push({
                ...item,
                remainingPathPct: null,
                traveledPathPct: null,
                remainingPath: null,
                pathSource: 'analytic',
                currentAngleDeg: null,
            });
        }
    }

    for (const moment of merged) {
        const remainingPath = clamp(initialPath - speed * (moment.timeSec - spawnTime), 0, initialPath);
        moment.remainingPath = remainingPath;
        moment.traveledPathPct = clamp((initialPath - remainingPath) / initialPath, 0, 1);
        moment.remainingPathPct = clamp(remainingPath / initialPath, 0, 1);
        const decision = [...decisions].reverse().find((d) => Number(d.timeSec) <= moment.timeSec + 1e-9);
        moment.currentAngleDeg = decision ? Number(decision.currentAngleDeg) : 135;
        if (moment.stage === 'first_damage' && firstDamage) {
            moment.remainingPath = firstDamage.remainingPath;
            moment.pathSource = 'first_damage_event';
        } else if (moment.stage === 'last_damage' && lastDamage) {
            moment.remainingPath = lastDamage.remainingPath;
            moment.pathSource = 'last_damage_event';
        } else if (decision?.targetRemainingPathLength != null) {
            const remainingPath = Number(decision.targetRemainingPathLength);
            moment.remainingPath = remainingPath;
            moment.pathSource = 'decision_target_remaining_path';
            moment.remainingPathPct = initialPath ? remainingPath / initialPath : null;
            moment.traveledPathPct = initialPath ? 1 - remainingPath / initialPath : null;
        }
    }
    return merged;
}

function branchRow(
    window: EnemyWindow,
    moment: Moment,
    angleDeg: number | null,
    delaySec: number | null,
    mode: string,
    scope: 'target-resolution' | 'full-game' | 'baseline',
    result: RunResult | null,
    effectiveTime: number | null,
    extra: BranchRow = {},
): BranchRow {
    const target = result ? extractTargetResult(result, window.enemyId) : window.baselineTarget;
    const split = result
        ? targetDamageSplit(result, window.enemyId, effectiveTime)
        : { before: Number(window.baselineTarget.targetDamageAmount ?? 0), after: 0, firstAfterTime: null, eventCount: Number(window.baselineTarget.targetDamageEventCount ?? 0) };
    const other = result ? otherEnemySummary(result, window.enemyId) : otherEnemySummary(window.baseline, window.enemyId);
    return {
        seed: window.seed,
        enemyId: window.enemyId,
        momentId: moment.momentId,
        stage: moment.stage,
        requestedMomentIdsJson: JSON.stringify(moment.requestedMomentIds),
        mergedMomentIdsJson: JSON.stringify(moment.mergedMomentIds),
        momentTimeSec: moment.timeSec,
        momentRemainingPath: moment.remainingPath,
        momentTraveledPathPct: moment.traveledPathPct,
        momentRemainingPathPct: moment.remainingPathPct,
        momentSource: moment.source,
        angleDeg,
        delaySec,
        interventionMode: mode,
        scope,
        branchApplied: result?.branchApplied ?? false,
        branchEffectiveTimeSec: effectiveTime,
        branchClearedReason: result?.branchClearedReason ?? null,
        runId: result?.runId ?? window.baseline.runId,
        targetKilled: target.targetKilled,
        targetLeaked: target.targetLeaked,
        targetKillTime: target.targetKillTime,
        targetLeakTime: target.targetLeakTime,
        targetDamageAmount: target.targetDamageAmount,
        targetDamageBeforeEffective: split.before,
        targetDamageAfterEffective: split.after,
        targetFirstDamageAfterEffectiveSec: split.firstAfterTime,
        targetDamageEventCount: split.eventCount,
        targetRemainingHpAtLeak: target.targetRemainingHpAtLeak,
        otherKills: other.otherKills,
        otherLeaks: other.otherLeaks,
        otherDamage: other.otherDamage,
        totalDamage: other.totalDamage,
        finalLives: target.finalLives,
        totalLeaks: target.totalLeaks,
        totalKills: target.totalKills,
        status: target.status,
        endWave: target.endWave,
        wallClockSec: result?.wallClockSec ?? window.baseline.wallClockSec,
        killsByTypeJson: other.killsByTypeJson,
        leaksByTypeJson: other.leaksByTypeJson,
        ...extra,
    };
}

function confidence(rows: BranchRow[], value: (r: BranchRow) => number): Record<string, number | null> {
    const c = clusterBootstrap(rows, value);
    return {
        nSeeds: c.nSeeds,
        nObservations: c.nObservations,
        mean: c.mean,
        ciLow: c.ciLow,
        ciHigh: c.ciHigh,
    };
}

async function main(): Promise<void> {
    mkdirSync(OUTPUT_DIR, { recursive: true });
    const generatedAt = new Date().toISOString();
    const codeHash = computeCodeHash();
    const params = {
        level: 1,
        runs: DEFAULT_RUNS,
        dt: DT,
        seeds: [1, DEFAULT_RUNS],
        strategy: 'C-threat',
        mirror: { center: [0, 0], initialAngleDeg: 135, candidates: ANGLES, stepDeg: 15 },
        pathFractionsTraveled: PATH_FRACTIONS,
        mergeWindowSec: MERGE_WINDOW_SEC,
        delaysSec: DELAYS,
        holdAfterEffective: 'until target kill/leak, then restore C strategy',
        randomStreams: {
            crit: 'seed ^ 0xc717',
            skillDraw: 'seed ^ 0x5111',
            skillChoice: 'seed ^ 0xc401ce',
        },
        snapshotLimitations: [
            'No complete runtime memory/closure snapshot is cloned. Every branch replays the same fixed-seed deterministic prefix from a fresh BattleSimulation.',
            'Delay means the original C controller and battle continue until the scheduled experimental angle becomes effective; no pause is inserted.',
            'Full-game delay branches force the diagnostic angle until the selected target resolves, then restore C. They are not an online executable policy.',
            'Delay matrix covers the best immediate-kill diagnostic angle per moment, or the current C angle when no immediate kill angle exists; it is not a full 12-angle by 4-delay matrix.',
        ],
    };
    const configHash = hashObject(params);

    process.stdout.write(`baseline seeds ${SEED_START}-${SEED_END}...\n`);
    const baseline: RunResult[] = [];
    for (let seed = SEED_START; seed <= SEED_END; seed++) {
        baseline.push(runCScenario(seed, codeHash, configHash, undefined, `window-baseline-${seed}`));
        if ((seed - SEED_START + 1) % 10 === 0) process.stdout.write(`baseline ${seed}/${SEED_END}\n`);
    }

    const windows: EnemyWindow[] = [];
    for (const result of baseline) {
        const timelines = buildTimelines(result);
        for (const instance of Object.values(result.stats.enemyInstances) as any[]) {
            if (instance.type !== 'fast' || instance.leakTime == null) continue;
            const timeline = timelines.get(Number(instance.enemyId));
            if (!timeline) continue;
            const moments = extractMomentData(result.seed, Number(instance.enemyId), timeline, Number(instance.leakTime));
            windows.push({
                seed: result.seed,
                enemyId: Number(instance.enemyId),
                timeline,
                baseline: result,
                baselineTarget: extractTargetResult(result, Number(instance.enemyId)),
                moments,
            });
        }
    }

    const enemyLimit = Number(process.env.INTERCEPTION_LIMIT ?? 0);
    const selectedWindows = enemyLimit > 0 ? windows.slice(0, enemyLimit) : windows;
    const allRows: BranchRow[] = [];
    const scanRows: BranchRow[] = [];
    const fullRows: BranchRow[] = [];
    const momentRows: BranchRow[] = [];
    const determinismRows: BranchRow[] = [];
    const enemyRows: BranchRow[] = [];
    const processedKeys = new Set<string>();

    let branchCount = 0;
    let processedEnemies = 0;
    for (const win of selectedWindows) {
        processedEnemies++;
        if (processedEnemies % 10 === 0) {
            process.stdout.write(`enemies ${processedEnemies}/${selectedWindows.length}, branches ${branchCount}\n`);
        }
        for (const moment of win.moments) {
            momentRows.push({
                seed: win.seed,
                enemyId: win.enemyId,
                momentId: moment.momentId,
                stage: moment.stage,
                timeSec: moment.timeSec,
                remainingPath: moment.remainingPath,
                remainingPathPct: moment.remainingPathPct,
                traveledPathPct: moment.traveledPathPct,
                source: moment.source,
                decisionTimeSec: moment.decisionTimeSec,
                requestedMomentIdsJson: JSON.stringify(moment.requestedMomentIds),
                mergedMomentIdsJson: JSON.stringify(moment.mergedMomentIds),
                currentAngleDeg: moment.currentAngleDeg,
                firstDamageTime: win.timeline.firstDamageTime,
                leakTime: win.timeline.leakTime,
            });

            const scanResults: Array<{ angle: number; row: BranchRow; result: RunResult }> = [];
            for (const angle of ANGLES) {
                const result = runCScenario(win.seed, codeHash, configHash, {
                    timeSec: moment.timeSec,
                    angleDeg: angle,
                    targetEnemyId: win.enemyId,
                    stopWhenTargetResolved: true,
                    effectiveDelaySec: 0,
                    mode: 'interception-immediate',
                }, `window-scan-${win.seed}-${win.enemyId}-${moment.momentId}-${angle}`);
                const row = branchRow(win, moment, angle, 0, 'angle-scan-immediate', 'target-resolution', result, result.branchEffectiveTimeSec);
                scanRows.push(row);
                allRows.push(row);
                scanResults.push({ angle, row, result });
                branchCount++;

                if (determinismRows.length < 24 && branchCount % 37 === 0) {
                    const repeat = runCScenario(win.seed, codeHash, configHash, {
                        timeSec: moment.timeSec,
                        angleDeg: angle,
                        targetEnemyId: win.enemyId,
                        stopWhenTargetResolved: true,
                        effectiveDelaySec: 0,
                        mode: 'interception-immediate',
                    }, `window-repeat-${win.seed}-${win.enemyId}-${moment.momentId}-${angle}`);
                    const repeatTarget = extractTargetResult(repeat, win.enemyId);
                    determinismRows.push({
                        seed: win.seed, enemyId: win.enemyId, momentId: moment.momentId, angleDeg: angle, delaySec: 0,
                        statusMatch: result.status === repeat.status,
                        targetKilledMatch: row.targetKilled === repeatTarget.targetKilled,
                        targetLeakedMatch: row.targetLeaked === repeatTarget.targetLeaked,
                        finalLivesMatch: result.stats.finalLives === repeat.stats.finalLives,
                        damageMatch: row.targetDamageAmount === repeatTarget.targetDamageAmount,
                        eventCountMatch: result.trace.records.length === repeat.trace.records.length,
                    });
                }
            }

            const killedScans = scanResults
                .filter((x) => x.row.targetKilled === true)
                .sort((a, b) => Number(a.row.targetKillTime) - Number(b.row.targetKillTime)
                    || Number(b.row.targetDamageAmount) - Number(a.row.targetDamageAmount));
            const bestAngle = killedScans[0]?.angle
                ?? moment.currentAngleDeg
                ?? 135;
            const selectedReason = killedScans.length
                ? 'earliest kill among immediate real-battle angle scans'
                : 'no immediate kill angle; use C current angle as diagnostic delay baseline';

            for (const delay of DELAYS) {
                const result = runCScenario(win.seed, codeHash, configHash, {
                    timeSec: moment.timeSec,
                    angleDeg: bestAngle,
                    targetEnemyId: win.enemyId,
                    stopWhenTargetResolved: false,
                    effectiveDelaySec: delay,
                    mode: delay === 0 ? 'interception-immediate' : 'interception-delayed',
                }, `window-full-${win.seed}-${win.enemyId}-${moment.momentId}-d${delay}`);
                const row = branchRow(win, moment, bestAngle, delay, delay === 0 ? 'immediate-hold-until-resolved' : `delay-${delay}s-hold-until-resolved`, 'full-game', result, result.branchEffectiveTimeSec, {
                    selectedAngleReason: selectedReason,
                    immediateKillAngleCount: killedScans.length,
                });
                fullRows.push(row);
                allRows.push(row);
                branchCount++;
            }

            const baselineRow = branchRow(win, moment, null, null, 'no-intervention-original-C', 'full-game', null, null, {
                selectedAngleReason: 'baseline original C replay',
            });
            fullRows.push(baselineRow);
            allRows.push(baselineRow);
        }

        // Enemy-level early-window synthesis.
        const firstDamage = win.timeline.firstDamageTime;
        const lateMoment = win.moments.find((m) => m.stage === 'last_damage')
            ?? win.moments.find((m) => m.stage === 'last_intervention');
        const earlyMoments = win.moments.filter((m) => firstDamage === null || m.timeSec <= firstDamage + 1e-9);
        const scanByMoment = new Map<string, BranchRow[]>();
        for (const row of scanRows.filter((r) => r.seed === win.seed && r.enemyId === win.enemyId)) {
            const list = scanByMoment.get(String(row.momentId)) ?? [];
            list.push(row);
            scanByMoment.set(String(row.momentId), list);
        }
        const killInfo = (moment: Moment | undefined) => {
            if (!moment) return { kill: false, angles: [] as number[], bestAngle: null as number | null, killTime: null as number | null };
            const rows = scanByMoment.get(moment.momentId) ?? [];
            const kills = rows.filter((r) => r.targetKilled === true)
                .sort((a, b) => Number(a.targetKillTime) - Number(b.targetKillTime));
            return {
                kill: kills.length > 0,
                angles: kills.map((r) => Number(r.angleDeg)),
                bestAngle: kills[0] ? Number(kills[0].angleDeg) : null,
                killTime: kills[0] ? Number(kills[0].targetKillTime) : null,
            };
        };
        const earlyInfos = earlyMoments.map((m) => ({ moment: m, ...killInfo(m) }));
        const earliestEarly = earlyInfos.filter((x) => x.kill).sort((a, b) => a.moment.timeSec - b.moment.timeSec)[0];
        const lateInfo = killInfo(lateMoment);
        const delayRowsForEarliest = earliestEarly
            ? fullRows.filter((r) => r.seed === win.seed && r.enemyId === win.enemyId && r.momentId === earliestEarly.moment.momentId)
            : [];
        const delayMap: Record<string, unknown> = {};
        for (const delay of DELAYS) {
            const row = delayRowsForEarliest.find((r) => Number(r.delaySec) === delay);
            delayMap[String(delay)] = row ? {
                killed: row.targetKilled,
                killTime: row.targetKillTime,
                finalLives: row.finalLives,
                totalLeaks: row.totalLeaks,
                otherLeaks: row.otherLeaks,
                status: row.status,
                effectiveTime: row.branchEffectiveTimeSec,
            } : null;
        }
        enemyRows.push({
            seed: win.seed,
            enemyId: win.enemyId,
            type: 'fast',
            spawnTime: win.timeline.spawnTime,
            leakTime: win.timeline.leakTime,
            firstDamageTime: firstDamage,
            lastDamageTime: win.timeline.lastDamageTime,
            damageAmount: win.timeline.damageAmount,
            maxHp: win.timeline.maxHp,
            remainingHpAtLeak: win.timeline.remainingHpAtLeak,
            firstDamageRemainingPath: win.timeline.firstDamageRemainingPath,
            lastDamageRemainingPath: win.timeline.lastDamageRemainingPath,
            earlyMomentCount: earlyMoments.length,
            earlyKillCount: earlyInfos.filter((x) => x.kill).length,
            killBeforeFirstDamage: Boolean(earliestEarly),
            earliestKillMomentId: earliestEarly?.moment.momentId ?? null,
            earliestKillTime: earliestEarly?.moment.timeSec ?? null,
            earliestKillRemainingPath: earliestEarly?.moment.remainingPath ?? null,
            earliestKillAngle: earliestEarly?.bestAngle ?? null,
            lateMomentId: lateMoment?.momentId ?? null,
            lateKill: lateInfo.kill,
            lateKillAnglesJson: JSON.stringify(lateInfo.angles),
            onlyEarlierWindowCanKill: Boolean(earliestEarly && !lateInfo.kill),
            delayOutcomesJson: JSON.stringify(delayMap),
            baselineKilled: win.baselineTarget.targetKilled,
            baselineFinalLives: win.baselineTarget.finalLives,
            baselineTotalLeaks: win.baselineTarget.totalLeaks,
        });
        processedKeys.add(`${win.seed}:${win.enemyId}`);
    }

    // Stage and delay aggregate tables.
    const stageSummary: BranchRow[] = [];
    const stages = Array.from(new Set(momentRows.map((r) => String(r.stage))));
    for (const stage of stages) {
        const moments = momentRows.filter((r) => r.stage === stage);
        const scans = scanRows.filter((r) => r.stage === stage);
        const killed = scans.filter((r) => r.targetKilled === true);
        stageSummary.push({
            stage,
            momentCount: moments.length,
            uniqueEnemies: new Set(moments.map((r) => `${r.seed}:${r.enemyId}`)).size,
            seedCount: new Set(moments.map((r) => r.seed)).size,
            immediateScanRows: scans.length,
            immediateKillRows: killed.length,
            immediateKillRate: confidence(scans, (r) => r.targetKilled === true ? 1 : 0),
            uniqueKillEnemies: new Set(killed.map((r) => `${r.seed}:${r.enemyId}`)).size,
            medianMomentTime: percentile(moments.map((r) => Number(r.timeSec)).sort((a, b) => a - b), 0.5),
            medianRemainingPath: percentile(moments.map((r) => Number(r.remainingPath)).sort((a, b) => a - b), 0.5),
        });
    }

    const delayComparison: BranchRow[] = [];
    const fullInterventions = fullRows.filter((r) => r.scope === 'full-game');
    for (const stage of stages) {
        for (const delay of [...DELAYS, 'none']) {
            const rows = fullInterventions.filter((r) => r.stage === stage && String(r.delaySec) === String(delay));
            if (!rows.length) continue;
            const eMap = new Map<string, BranchRow>();
            for (const r of fullInterventions.filter((x) => x.interventionMode === 'no-intervention-original-C' && x.stage === stage)) {
                eMap.set(`${r.seed}:${r.enemyId}:${r.momentId}`, r);
            }
            const paired = rows.map((r) => {
                const e = eMap.get(`${r.seed}:${r.enemyId}:${r.momentId}`);
                return { branch: r, baseline: e };
            }).filter((x) => x.baseline);
            delayComparison.push({
                stage,
                delaySec: delay,
                interventionMode: delay === 'none' ? 'no-intervention-original-C' : `delay-${delay}`,
                momentCount: rows.length,
                uniqueEnemies: new Set(rows.map((r) => `${r.seed}:${r.enemyId}`)).size,
                targetKills: rows.filter((r) => r.targetKilled === true).length,
                targetKillRate: confidence(rows, (r) => r.targetKilled === true ? 1 : 0),
                meanFinalLives: confidence(rows, (r) => Number(r.finalLives)),
                meanTotalLeaks: confidence(rows, (r) => Number(r.totalLeaks)),
                meanOtherLeaks: confidence(rows, (r) => Number(r.otherLeaks)),
                meanOtherKills: confidence(rows, (r) => Number(r.otherKills)),
                winRate: confidence(rows, (r) => r.status === 'won' ? 1 : 0),
                pairedCount: paired.length,
                targetKillDelta: confidence(paired.map((x) => ({ seed: x.branch.seed, delta: Number(x.branch.targetKilled) - Number(x.baseline!.targetKilled) })), (r) => Number(r.delta)),
                finalLivesDelta: confidence(paired.map((x) => ({ seed: x.branch.seed, delta: Number(x.branch.finalLives) - Number(x.baseline!.finalLives) })), (r) => Number(r.delta)),
                totalLeaksDelta: confidence(paired.map((x) => ({ seed: x.branch.seed, delta: Number(x.branch.totalLeaks) - Number(x.baseline!.totalLeaks) })), (r) => Number(r.delta)),
                otherLeaksDelta: confidence(paired.map((x) => ({ seed: x.branch.seed, delta: Number(x.branch.otherLeaks) - Number(x.baseline!.otherLeaks) })), (r) => Number(r.delta)),
                winDelta: confidence(paired.map((x) => ({ seed: x.branch.seed, delta: (x.branch.status === 'won' ? 1 : 0) - (x.baseline!.status === 'won' ? 1 : 0) })), (r) => Number(r.delta)),
            });
        }
    }

    // Seed-level paired output: one row per seed/stage/delay, avoiding treating multiple enemies as independent.
    const seedPaired: BranchRow[] = [];
    for (const stage of stages) {
        for (const delay of [...DELAYS, 'none']) {
            const rows = fullInterventions.filter((r) => r.stage === stage && String(r.delaySec) === String(delay));
            const bySeed = new Map<number, BranchRow[]>();
            for (const r of rows) {
                const seed = Number(r.seed);
                if (!bySeed.has(seed)) bySeed.set(seed, []);
                bySeed.get(seed)!.push(r);
            }
            for (const [seed, seedRows] of bySeed) {
                seedPaired.push({
                    seed, stage, delaySec: delay,
                    momentCount: seedRows.length,
                    targetKills: seedRows.filter((r) => r.targetKilled === true).length,
                    targetKillRate: seedRows.filter((r) => r.targetKilled === true).length / seedRows.length,
                    meanFinalLives: mean(seedRows.map((r) => Number(r.finalLives))),
                    meanTotalLeaks: mean(seedRows.map((r) => Number(r.totalLeaks))),
                    meanOtherLeaks: mean(seedRows.map((r) => Number(r.otherLeaks))),
                    wins: seedRows.filter((r) => r.status === 'won').length,
                });
            }
        }
    }

    const earlyEnemyRows = enemyRows;
    const earlyKillCount = earlyEnemyRows.filter((r) => r.killBeforeFirstDamage === true).length;
    const onlyEarlierCount = earlyEnemyRows.filter((r) => r.onlyEarlierWindowCanKill === true).length;
    const earliestStageCounts: Record<string, number> = {};
    for (const r of enemyRows) {
        const key = String(r.earliestKillMomentId ?? 'none');
        earliestStageCounts[key] = (earliestStageCounts[key] ?? 0) + 1;
    }

    const summary = {
        generatedAt,
        shardIndex: SHARD_INDEX,
        shardCount: SHARD_COUNT,
        seedStart: SEED_START,
        seedEnd: SEED_END,
        codeHash,
        previousCodeHash: PREVIOUS_CODE_HASH,
        configHash,
        params,
        baseline: {
            runs: baseline.length,
            wins: baseline.filter((r) => r.status === 'won').length,
            meanFinalLives: mean(baseline.map((r) => r.stats.finalLives)),
            meanTotalLeaks: mean(baseline.map((r) => Object.values(r.stats.enemies).reduce((s, x: any) => s + Number(x.leaked ?? 0), 0))),
            fastSpawned: baseline.reduce((s, r) => s + Object.values(r.stats.enemyInstances).filter((x: any) => x.type === 'fast').length, 0),
            fastKilled: baseline.reduce((s, r) => s + Object.values(r.stats.enemyInstances).filter((x: any) => x.type === 'fast' && x.killTime != null).length, 0),
            fastLeaked: baseline.reduce((s, r) => s + Object.values(r.stats.enemyInstances).filter((x: any) => x.type === 'fast' && x.leakTime != null).length, 0),
            decisionEventCount: baseline.reduce((s, r) => s + r.decisions.events.length, 0),
        },
        samples: {
            fastLeakEnemies: selectedWindows.length,
            allFastLeakEnemies: windows.length,
            enemyLimit: enemyLimit || null,
            moments: momentRows.length,
            uniqueSeeds: new Set(windows.map((w) => w.seed)).size,
            momentCounts: Object.fromEntries(stages.map((s) => [s, momentRows.filter((r) => r.stage === s).length])),
        },
        earlyWindow: {
            killBeforeFirstDamage: earlyKillCount,
            killBeforeFirstDamageRate: confidence(enemyRows, (r) => r.killBeforeFirstDamage === true ? 1 : 0),
            onlyEarlierThanLateWindow: onlyEarlierCount,
            onlyEarlierRate: confidence(enemyRows, (r) => r.onlyEarlierWindowCanKill === true ? 1 : 0),
            earliestKillStageCounts: earliestStageCounts,
        },
        delayComparison,
        stageSummary,
        determinism: {
            checks: determinismRows.length,
            allPassed: determinismRows.every((r) => r.statusMatch && r.targetKilledMatch && r.targetLeakedMatch && r.finalLivesMatch && r.damageMatch && r.eventCountMatch),
            rows: determinismRows,
        },
        limitations: [
            '固定种子、固定步长和独立 RNG 流；没有完整运行时对象/闭包快照，分支均为确定性前缀重放。',
            '反事实角度是离线诊断上限，不代表 C 组在线策略能读取未来位置或在真实操作延迟下完成选择。',
            '延迟期间原 C 策略继续运行；到计划生效时间才强制诊断角。延迟不是真人反应时间。',
            '完整局延迟矩阵仅覆盖每个时刻的一个诊断最优角；全部 12 角的延迟矩阵未运行。',
            '分支只改变指定目标的强制角度并保持到目标结算；可能改变后续技能、敌人出生和其他敌人轨迹，因此整局结果是配对反事实，不是独立种子样本。',
            '同一 seed 的多个敌人/时刻在种子级 bootstrap 和 seed-paired 表中聚类；不能把分支行数当独立样本。',
            '未做浏览器、真机、触屏或真人操作验证；不能据此宣称真人可达到诊断上限。',
        ],
    };

    csvWrite('moment-definitions.csv', momentRows);
    csvWrite('angle-scan-results.csv', scanRows);
    csvWrite('interception-window-results.csv', allRows);
    csvWrite('run-results.csv', fullRows);
    csvWrite('enemy-results.csv', enemyRows);
    csvWrite('delay-comparison.csv', delayComparison);
    csvWrite('stage-summary.csv', stageSummary);
    csvWrite('seed-paired-summary.csv', seedPaired);
    csvWrite('determinism-checks.csv', determinismRows);
    writeFileSync(resolve(OUTPUT_DIR, 'summary.json'), JSON.stringify(summary, null, 2));
    writeFileSync(resolve(OUTPUT_DIR, 'seed-list.json'), JSON.stringify(Array.from({ length: SEED_END - SEED_START + 1 }, (_, i) => SEED_START + i), null, 2));
    writeFileSync(resolve(OUTPUT_DIR, 'codeHash.txt'), codeHash);
    writeFileSync(resolve(OUTPUT_DIR, 'configHash.txt'), configHash);
    writeFileSync(resolve(OUTPUT_DIR, 'experiment-params.json'), JSON.stringify(params, null, 2));

    // Reuse immutable raw events from the prior audit run; new code only adds experiment outputs.
    if (SHARD_INDEX === 0) {
    const rawFiles = [
        'raw-runs.json', 'projectile-events.csv', 'enemy-events.csv', 'damage-events.csv',
        'decisions.csv', 'failure-classification.csv', 'counterfactual-results.csv',
        'seed-list.json', 'codeHash.txt', 'configHash.txt',
    ];
    const manifest: Array<{ file: string; source: string; size: number; sha256: string }> = [];
    for (const file of rawFiles) {
        const source = resolve(OLD_DIR, file);
        const target = resolve(OUTPUT_DIR, file);
        if (!existsSync(source)) continue;
        if (!existsSync(target)) {
            try { linkSync(source, target); }
            catch { require('node:fs').copyFileSync(source, target); }
        }
        const size = require('node:fs').statSync(target).size;
        const sha256 = await sha256File(target);
        manifest.push({ file, source, size, sha256 });
    }
    writeFileSync(resolve(OUTPUT_DIR, 'raw-data-manifest.json'), JSON.stringify({
        note: 'Immutable raw event files are hard-linked/copied from the prior projectile attribution run. New experiment baseline still replays same seeds and records decision count for verification.',
        sourceDir: OLD_DIR,
        files: manifest,
    }, null, 2));
    }

    process.stdout.write(`DONE: shard ${SHARD_INDEX}/${SHARD_COUNT}, seeds ${SEED_START}-${SEED_END}, ${windows.length} enemies, ${momentRows.length} moments, ${branchCount} branch simulations\n`);
    process.stdout.write(`EARLY_KILL=${earlyKillCount}; ONLY_EARLIER=${onlyEarlierCount}; DETERMINISM=${summary.determinism.allPassed}\n`);
    process.stdout.write(`OUTPUT: ${OUTPUT_DIR}\n`);
}

// 仅作为脚本直接执行时运行实验；被测试文件 import 时不触发（与
// runProjectileAttributionExperiment.ts / runV2MergeEconomyExperiment.ts 保持一致）。
if (require.main === module) {
    main().catch((error) => {
        console.error(error);
        process.exitCode = 1;
    });
}
