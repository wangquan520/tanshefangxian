/**
 * G4 自动平衡模拟入口（命令行）：
 *   npm run build:test && node .test-build/tests/simulation/v2/runV2BalanceSimulation.js [--runs N]
 * 默认运行 6 关 × 50 种子 × 3 策略 = 900 组；可通过 --seed-base / --seeds 覆盖。
 * 输出 JSON 到 docs/gameplay/g4/simulation-results/v2-balance-simulation.json 并在控制台打印汇总表。
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { buildV2SimulationScenarios, type V2SimulationScenario } from './V2SimulationScenario';
import { runV2SimulationScenarioWithStats } from './V2SimulationRunner';
import { aggregateSimulationResults, type V2SimulationAggregate, type V2SimulationRunResult } from './V2SimulationMetrics';

export interface V2BalanceReport {
    generatedAt: string;
    totalRuns: number;
    seedBase: number;
    levelIds: string[];
    strategies: string[];
    aggregates: V2SimulationAggregate[];
    summary: {
        levelId: string;
        overallWinRate: number;
        byStrategy: Record<string, number>;
    }[];
}

function parseArgs(argv: string[]): { seeds: number; seedBase: number } {
    let seeds = 50;
    let seedBase = 20261230;
    for (let i = 0; i < argv.length; i += 1) {
        if (argv[i] === '--seeds' && argv[i + 1]) {
            seeds = Math.max(1, Math.floor(Number(argv[i + 1])));
            i += 1;
        } else if (argv[i] === '--seed-base' && argv[i + 1]) {
            seedBase = Math.floor(Number(argv[i + 1]));
            i += 1;
        }
    }
    return { seeds, seedBase };
}

export function runBalanceSimulation(options: { seeds?: number; seedBase?: number } = {}): V2BalanceReport {
    const seeds = options.seeds ?? 50;
    const seedBase = options.seedBase ?? 20261230;
    const all = buildV2SimulationScenarios(seedBase);
    // buildV2SimulationScenarios 固定 50 种子；按需截断每个 (level, build) 的种子数
    const perPair = 50;
    const scenarios: V2SimulationScenario[] = [];
    for (let i = 0; i < all.length; i += perPair) {
        scenarios.push(...all.slice(i, i + seeds));
    }
    const results: V2SimulationRunResult[] = [];
    for (const scenario of scenarios) {
        const { run } = runV2SimulationScenarioWithStats(scenario);
        results.push(run);
    }
    return buildReport(results, seeds, seedBase);
}

export function buildReport(results: readonly V2SimulationRunResult[], seeds: number, seedBase: number): V2BalanceReport {
    const groups = new Map<string, V2SimulationRunResult[]>();
    for (const r of results) {
        const key = `${r.levelId}|${r.build}`;
        const list = groups.get(key) ?? [];
        list.push(r);
        groups.set(key, list);
    }
    const aggregates: V2SimulationAggregate[] = [];
    const levelIds = Array.from(new Set(results.map((r) => r.levelId))).sort();
    const strategies = Array.from(new Set(results.map((r) => r.build)));
    for (const levelId of levelIds) {
        for (const build of strategies) {
            const list = groups.get(`${levelId}|${build}`);
            if (list && list.length > 0) {
                aggregates.push(aggregateSimulationResults(list));
            }
        }
    }
    const summary = levelIds.map((levelId) => {
        const levelRuns = results.filter((r) => r.levelId === levelId);
        const byStrategy: Record<string, number> = {};
        for (const build of strategies) {
            const rs = levelRuns.filter((r) => r.build === build);
            byStrategy[build] = rs.length === 0 ? 0 : rs.filter((r) => r.victory).length / rs.length;
        }
        return {
            levelId,
            overallWinRate: levelRuns.length === 0 ? 0 : levelRuns.filter((r) => r.victory).length / levelRuns.length,
            byStrategy,
        };
    });
    return {
        generatedAt: new Date().toISOString(),
        totalRuns: results.length,
        seedBase,
        levelIds,
        strategies,
        aggregates,
        summary,
    };
}

export function formatReportTable(report: V2BalanceReport): string {
    const lines: string[] = [];
    lines.push('level     build    win%   stars  lives  leaks   dur(s)  esLeft  rec  merge  refresh  reward  bossKill');
    for (const a of report.aggregates) {
        lines.push(
            [
                a.levelId.padEnd(9),
                a.build.padEnd(8),
                (a.winRate * 100).toFixed(1).padStart(5),
                a.avgStars.toFixed(2).padStart(6),
                a.avgLivesRemaining.toFixed(2).padStart(6),
                a.avgLeaks.toFixed(2).padStart(6),
                a.avgDurationSec.toFixed(1).padStart(8),
                a.avgEnergyLeft.toFixed(1).padStart(7),
                a.avgRecruits.toFixed(1).padStart(4),
                a.avgMerges.toFixed(1).padStart(6),
                a.avgRefreshes.toFixed(1).padStart(8),
                a.avgRewardCoins.toFixed(1).padStart(7),
                a.bossKillRate.toFixed(2).padStart(8),
            ].join(' '),
        );
    }
    lines.push('');
    lines.push('Overall win rate by level (strategies share):');
    for (const s of report.summary) {
        lines.push(
            `  ${s.levelId}: ${(s.overallWinRate * 100).toFixed(1)}%  rapid=${(s.byStrategy.rapid * 100).toFixed(1)}% heavy=${(s.byStrategy.heavy * 100).toFixed(1)}% mixed=${(s.byStrategy.mixed * 100).toFixed(1)}%`,
        );
    }
    return lines.join('\n');
}

function main(): void {
    const { seeds, seedBase } = parseArgs(process.argv.slice(2));
    const t0 = Date.now();
    const report = runBalanceSimulation({ seeds, seedBase });
    const outDir = path.resolve(__dirname, '../../../../docs/gameplay/g4/simulation-results');
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'v2-balance-simulation.json'), JSON.stringify(report, null, 2), 'utf8');
    console.log(formatReportTable(report));
    console.log(`\nTotal runs: ${report.totalRuns} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

if (require.main === module) {
    main();
}
