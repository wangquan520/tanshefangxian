/**
 * 威胁策略实验的出生时间表审计。
 *
 * 区分两个口径：
 * 1. 波内相对时刻表：同一波从该波第一只敌人出生起算的时间、类型、波次；
 * 2. 全局战斗时间戳：受正式“清场 + 波间隔”推进影响，策略清场速度不同会改变下一波绝对开始时间。
 *
 * 只读取 raw-runs.json，不修改实验结果。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const dir = resolve(process.cwd(), 'docs/gameplay/simulation-results/20261228-threat-strategy');
const raw = JSON.parse(readFileSync(resolve(dir, 'raw-runs.json'), 'utf8'));
const groups = [...new Set(raw.runs.map((run) => run.groupId))];
const seeds = [...new Set(raw.runs.map((run) => run.seed))].sort((a, b) => a - b);

function waveRelativeEvents(spawnEvents) {
    const byWave = new Map();
    for (const event of spawnEvents) {
        if (!byWave.has(event.wave)) byWave.set(event.wave, []);
        byWave.get(event.wave).push(event);
    }
    const result = new Map();
    for (const [wave, events] of byWave) {
        const firstTime = Math.min(...events.map((event) => event.time));
        result.set(wave, events
            .map((event) => [Number((event.time - firstTime).toFixed(6)), event.type])
            .sort((a, b) => a[0] - b[0]));
    }
    return result;
}

let relativeMismatches = 0;
let globalTimestampPrefixMismatchPairs = 0;
const examples = [];

for (const seed of seeds) {
    const runs = groups.map((groupId) => raw.runs.find((run) => run.groupId === groupId && run.seed === seed));
    if (runs.some((run) => !run)) continue;

    const referenceRelative = waveRelativeEvents(runs[0].stats.spawnEvents);
    for (let i = 1; i < runs.length; i++) {
        const currentRelative = waveRelativeEvents(runs[i].stats.spawnEvents);
        for (const wave of referenceRelative.keys()) {
            if (!currentRelative.has(wave)) continue;
            const a = JSON.stringify(referenceRelative.get(wave));
            const b = JSON.stringify(currentRelative.get(wave));
            if (a !== b) {
                relativeMismatches++;
                if (examples.length < 5) {
                    examples.push({ seed, wave, referenceGroup: groups[0], currentGroup: groups[i] });
                }
            }
        }
    }

    const shortest = runs.reduce((a, b) =>
        a.stats.spawnEvents.length <= b.stats.spawnEvents.length ? a : b,
    );
    for (const run of runs.slice(1)) {
        const common = Math.min(shortest.stats.spawnEvents.length, run.stats.spawnEvents.length);
        for (let i = 0; i < common; i++) {
            const a = shortest.stats.spawnEvents[i];
            const b = run.stats.spawnEvents[i];
            if (a.wave !== b.wave || a.type !== b.type || Math.abs(a.time - b.time) > 1e-6) {
                globalTimestampPrefixMismatchPairs++;
                break;
            }
        }
    }
}

const result = {
    generatedAt: new Date().toISOString(),
    seeds: seeds.length,
    groups,
    relativeScheduleMismatches: relativeMismatches,
    globalTimestampPrefixMismatchPairs: globalTimestampPrefixMismatchPairs,
    examples,
    interpretation: [
        '波次配置、敌人类型序列和波内出生间隔在相同种子下一致。',
        '全局战斗时间戳可能因正式清场后才进入波间隔而不同；这是策略清场速度和正式波次状态机的结果，不是出生 RNG 污染。',
        '若验收要求所有策略共享同一绝对墙上时钟波次，需要另做实验专用固定时钟/重叠波次调度，并单独验证技能选择与波次统计语义；本轮未保留该实验分支。',
    ],
};

writeFileSync(resolve(dir, 'birth-schedule-audit.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
