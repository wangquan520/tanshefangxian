/**
 * 历史无头模拟数据审计脚本（只读）。
 *
 * 用法：node tests/auditHistoricalSimulationData.mjs
 * 输出：docs/gameplay/simulation-results/20261228-threat-strategy/historical-audit.json
 *
 * 不修改任何游戏代码或历史结果；仅校验 JSON 结构、种子覆盖、出生前缀一致性、
 * 统计守恒和反射计数关系。
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outputDir = resolve(root, 'docs/gameplay/simulation-results/20261228-threat-strategy');
mkdirSync(outputDir, { recursive: true });

const datasets = [
    {
        label: '20261228-mirror-layout',
        dir: resolve(root, 'docs/gameplay/simulation-results/20261228-mirror-layout'),
        summaryFile: 'summary.json',
        rawFile: 'raw-runs.json',
        expectedGroups: 4,
        expectedRuns: 400,
        groupKey: 'layout',
    },
    {
        label: '20261228-angle-strategy',
        dir: resolve(root, 'docs/gameplay/simulation-results/20261228-angle-strategy'),
        summaryFile: 'summary.json',
        rawFile: 'raw-runs.json',
        expectedGroups: 53,
        expectedRuns: 5300,
        groupKey: 'groupId',
    },
];

function readJson(file) {
    return JSON.parse(readFileSync(file, 'utf8'));
}

function isPrefix(a, b) {
    if (a.length > b.length) return false;
    for (let i = 0; i < a.length; i++) {
        const x = a[i];
        const y = b[i];
        if (x.time !== y.time || x.wave !== y.wave || x.type !== y.type) return false;
    }
    return true;
}

function auditDataset(dataset) {
    const summary = readJson(resolve(dataset.dir, dataset.summaryFile));
    const raw = readJson(resolve(dataset.dir, dataset.rawFile));
    const runs = Array.isArray(raw) ? raw : raw.runs;
    const groups = Array.isArray(summary.groups)
        ? summary.groups
        : Array.isArray(summary.aggregates)
            ? summary.aggregates
            : [];

    const issues = [];
    const runIds = new Set();
    const rawRunIds = new Set();
    let rawRunIdCollisions = 0;
    const groupMap = new Map();
    const seedSpawnMap = new Map();
    const hashValues = new Set();
    const configHashValues = new Set();
    const seedByGroup = new Map();

    if (runs.length !== dataset.expectedRuns) {
        issues.push(`run count ${runs.length} != expected ${dataset.expectedRuns}`);
    }
    if (groups.length !== dataset.expectedGroups) {
        issues.push(`group count ${groups.length} != expected ${dataset.expectedGroups}`);
    }

    let doubleCountedParentBullets = 0;
    let runIdCollisions = 0;
    for (const run of runs) {
        const stats = run.stats ?? run;
        if (!stats) {
            issues.push(`${run.runId ?? run.id ?? 'unknown'} missing stats`);
            continue;
        }

        const suite = run.suite ?? 'legacy';
        const rawRunId = run.runId ?? `${run.groupId ?? run.layout ?? 'unknown'}-seed-${run.seed}`;
        const runId = `${suite}:${rawRunId}`;
        if (runIds.has(runId)) {
            issues.push(`duplicate composite runId ${runId}`);
        }
        runIds.add(runId);
        if (rawRunIds.has(rawRunId)) rawRunIdCollisions++;
        rawRunIds.add(rawRunId);

        const groupId = `${suite}:${run.groupId ?? run.layout ?? stats.layout}`;
        if (!groupMap.has(groupId)) groupMap.set(groupId, { runs: 0, seeds: new Set(), statuses: {} });
        const group = groupMap.get(groupId);
        group.runs++;
        group.seeds.add(run.seed);
        group.statuses[stats.status] = (group.statuses[stats.status] ?? 0) + 1;

        if (!seedByGroup.has(groupId)) seedByGroup.set(groupId, new Map());
        const seedMap = seedByGroup.get(groupId);
        if (seedMap.has(run.seed)) issues.push(`duplicate seed ${run.seed} in ${groupId}`);
        seedMap.set(run.seed, runId);

        if (run.codeHash) hashValues.add(run.codeHash);
        if (run.configHash) configHashValues.add(run.configHash);
        if (summary.codeHash && run.codeHash && summary.codeHash !== run.codeHash) {
            issues.push(`code hash mismatch in ${runId}`);
        }
        if (summary.configHash && run.configHash && summary.configHash !== run.configHash) {
            issues.push(`config hash mismatch in ${runId}`);
        }

        const b = stats.bullet;
        const correctedTotalSpawned = b.parentFired + b.splitSpawned;
        if (b.totalSpawned !== correctedTotalSpawned) {
            // 旧采集器同时监听 bulletFired 与 onBulletSpawned，父弹会被计两次。
            // 这是已确认的历史统计口径问题；审计保留原值并给出修正分母，不覆盖原始数据。
            doubleCountedParentBullets++;
            if (b.totalSpawned !== b.parentFired * 2 + b.splitSpawned) {
                issues.push(`${runId}: unexpected totalSpawned ${b.totalSpawned}, corrected ${correctedTotalSpawned}`);
            }
        }
        if (b.distinctHitBullets > b.totalSpawned) {
            issues.push(`${run.runId}: distinctHitBullets > totalSpawned`);
        }
        if (b.secondOrLaterReflectionEvents > b.reflectionEvents) {
            issues.push(`${run.runId}: second reflections > all reflections`);
        }
        if (b.bulletsWithAtLeastTwoReflections > b.secondOrLaterReflectionEvents) {
            issues.push(`${run.runId}: two-reflection bullets > second reflection events`);
        }
        if (b.consecutiveReflectionEvents > b.reflectionEvents) {
            issues.push(`${run.runId}: consecutive reflections > all reflections`);
        }

        for (const type of ['normal', 'fast', 'tank', 'boss']) {
            const e = stats.enemies?.[type];
            if (!e) {
                issues.push(`${run.runId}: missing enemy stats ${type}`);
                continue;
            }
            const accounted = e.killed + e.leaked + e.remaining;
            if (accounted !== e.spawned) {
                issues.push(`${run.runId}: ${type} spawned ${e.spawned} != killed+leaked+remaining ${accounted}`);
            }
            if (e.killTimeCount > e.killed) {
                issues.push(`${run.runId}: ${type} kill time count > killed`);
            }
        }

        const spawns = stats.spawnEvents ?? [];
        if (!seedSpawnMap.has(run.seed)) seedSpawnMap.set(run.seed, []);
        seedSpawnMap.get(run.seed).push({ groupId, spawns, runId: run.runId });
    }

    const seedCoverage = [];
    for (const [groupId, seedMap] of seedByGroup) {
        const seeds = [...seedMap.keys()].sort((a, b) => a - b);
        const expectedSeeds = Array.from({ length: dataset.expectedRuns / dataset.expectedGroups }, (_, i) => i + 1);
        if (seeds.length !== expectedSeeds.length || seeds.some((s, i) => s !== expectedSeeds[i])) {
            issues.push(`${groupId}: seed coverage is not 1..${expectedSeeds.length}`);
        }
        seedCoverage.push({ groupId, runs: seeds.length, minSeed: seeds[0] ?? null, maxSeed: seeds.at(-1) ?? null });
    }

    const spawnPrefixIssues = [];
    let comparedSeedCount = 0;
    for (const [seed, entries] of seedSpawnMap) {
        comparedSeedCount++;
        let shortest = entries[0];
        for (const entry of entries) {
            if (entry.spawns.length < shortest.spawns.length) shortest = entry;
        }
        for (const entry of entries) {
            if (!isPrefix(shortest.spawns, entry.spawns)) {
                spawnPrefixIssues.push({
                    seed,
                    shortestGroup: shortest.groupId,
                    otherGroup: entry.groupId,
                    shortestCount: shortest.spawns.length,
                    otherCount: entry.spawns.length,
                });
            }
        }
    }
    if (spawnPrefixIssues.length > 0) {
        issues.push(`${spawnPrefixIssues.length} seed(s) have inconsistent spawn prefixes`);
    }

    const correctedTotalSpawned = runs.reduce((sum, run) => {
        const b = (run.stats ?? run).bullet;
        return sum + (b.parentFired ?? 0) + (b.splitSpawned ?? 0);
    }, 0);
    const distinctHitBullets = runs.reduce((sum, run) => {
        const b = (run.stats ?? run).bullet;
        return sum + (b.distinctHitBullets ?? 0);
    }, 0);

    const groupSummary = groups.map((g) => ({
        groupId: g.groupId ?? g.layout,
        label: g.label,
        runs: g.runs,
        wins: g.wins,
        losses: g.losses,
        timeouts: g.timeouts,
        winRate: g.winRate,
        avgLeaks: g.avgLeaks,
        avgKills: g.avgKills,
        avgBattleTimeSec: g.avgBattleTimeSec ?? g.avgActiveCombatSec,
        anomalies: g.anomalies ?? 0,
    }));

    return {
        label: dataset.label,
        summaryGeneratedAt: summary.generatedAt,
        codeHash: summary.codeHash ?? [...hashValues][0] ?? null,
        configHash: summary.configHash ?? [...configHashValues][0] ?? null,
        codeHashDistinct: [...hashValues],
        configHashDistinct: [...configHashValues],
        expected: { groups: dataset.expectedGroups, runs: dataset.expectedRuns },
        actual: { groups: groups.length, runs: runs.length, uniqueRunIds: runIds.size },
        seedCoverage,
        knownStatisticsIssues: {
            doubleCountedParentBulletRuns: doubleCountedParentBullets,
            rawRunIdCollisionsAcrossSuites: rawRunIdCollisions,
            uniqueCompositeRunIds: runIds.size,
            noteId: '历史 runId 未带 suite 前缀，跨 suite 复用 groupId 时会重名；用 suite+runId 可唯一追溯。',
            correctedTotalSpawned,
            distinctHitBullets,
            correctedHitBulletRate: correctedTotalSpawned ? distinctHitBullets / correctedTotalSpawned : 0,
            note: '历史 totalSpawned 对父弹重复计数；命中率报告应使用 parentFired+splitSpawned 作为分母，或等新一轮修复后的实验结果。',
        },
        spawnConsistency: {
            seedsCompared: comparedSeedCount,
            prefixMismatches: spawnPrefixIssues.length,
            examples: spawnPrefixIssues.slice(0, 10),
        },
        groups: groupSummary,
        issueCount: issues.length,
        issues: issues.slice(0, 100),
    };
}

const result = {
    generatedAt: new Date().toISOString(),
    script: 'tests/auditHistoricalSimulationData.mjs',
    datasets: datasets.map(auditDataset),
};

writeFileSync(resolve(outputDir, 'historical-audit.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
if (result.datasets.some((d) => d.issueCount > 0)) process.exitCode = 1;
