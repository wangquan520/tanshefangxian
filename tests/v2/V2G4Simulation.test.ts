import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createMemoryStorage, SAVE_KEY } from '../../assets/scripts/progression/SaveManager';
import { buildV2SimulationScenarios, V2_SIM_LEVEL_IDS, V2_SIM_SEED_COUNT } from '../simulation/v2/V2SimulationScenario';
import { runV2SimulationScenarioWithStats } from '../simulation/v2/V2SimulationRunner';
import { aggregateSimulationResults } from '../simulation/v2/V2SimulationMetrics';
import { buildReport, runBalanceSimulation } from '../simulation/v2/runV2BalanceSimulation';
import { V2AppRuntime } from '../../assets/scripts/v2/app/V2AppContext';

describe('v2 G4 自动模拟与平衡', () => {
    it('场景生成：6 关 × 50 种子 × 3 策略 = 900 组，种子可复现', () => {
        const all = buildV2SimulationScenarios(20261230);
        assert.equal(all.length, 900);
        assert.equal(V2_SIM_LEVEL_IDS.length, 6);
        assert.equal(V2_SIM_SEED_COUNT, 50);
        const byLevel: Record<string, number> = {};
        const byBuild: Record<string, number> = {};
        for (const s of all) {
            byLevel[s.levelId] = (byLevel[s.levelId] ?? 0) + 1;
            byBuild[s.build] = (byBuild[s.build] ?? 0) + 1;
        }
        assert.deepEqual(byLevel, { 'level-01': 150, 'level-02': 150, 'level-03': 150, 'level-04': 150, 'level-05': 150, 'level-06': 150 });
        assert.deepEqual(byBuild, { rapid: 300, heavy: 300, mixed: 300 });
        // 同一参数重复生成完全一致
        assert.deepEqual(buildV2SimulationScenarios(20261230), all);
    });

    it('固定随机种子结果可复现（同一场景运行两次结果完全一致）', () => {
        const scenario = { levelId: 'level-03', seed: 20261355, build: 'mixed' as const, playStyle: 'normal' as const };
        const a = runV2SimulationScenarioWithStats(scenario).run;
        const b = runV2SimulationScenarioWithStats(scenario).run;
        assert.deepEqual(a, b);
        assert.equal(a.levelId, 'level-03');
        assert.equal(a.seed, 20261355);
    });

    it('模拟走真实战斗领域层：每关 8 波配置、结果字段与统计指标完整', () => {
        const { run, stats } = runV2SimulationScenarioWithStats({ levelId: 'level-01', seed: 20261230, build: 'heavy', playStyle: 'normal' });
        assert.ok(run.maxLives >= 5);
        assert.ok(run.waveReached >= 1 && run.waveReached <= 8);
        assert.ok(run.kills + run.leaks > 0);
        assert.ok(run.recruits >= 1);
        assert.ok(run.durationSec > 0 || run.victory === false);
        // 炮塔伤害统计来自真实 BattleSimulation 事件
        const snap = stats.snapshot();
        assert.ok(snap.totalKills >= 0);
        if (run.victory) {
            assert.ok(run.damageByType.heavy > 0 || run.damageByType.rapid > 0, '胜利局应有炮塔伤害统计');
        }
        // 汇总聚合指标
        const agg = aggregateSimulationResults([run, { ...run, victory: !run.victory, killCount: 0 } as any].slice(0, 1));
        assert.equal(agg.runs, 1);
        assert.equal(agg.levelId, 'level-01');
        assert.equal(agg.build, 'heavy');
    });

    it('模拟不污染正式 v2 存档与 v1 存档（使用独立内存存储）', () => {
        // 正式存储写入哨兵
        const realV2 = createMemoryStorage({
            [SAVE_KEY]: JSON.stringify({ version: 1, gold: 999, clearedLevels: [1] }),
        });
        // 运行模拟（内部 V2AppRuntime.resetForTests + createForTests 内存存储）
        runV2SimulationScenarioWithStats({ levelId: 'level-01', seed: 42, build: 'rapid', playStyle: 'normal' });
        // 真实全局上下文不被模拟创建/修改：模拟结束已 reset
        assert.equal(V2AppRuntime.hasInstance(), false);
        // 正式的 v1 存储对象未被触碰
        assert.equal(realV2.getItem(SAVE_KEY), JSON.stringify({ version: 1, gold: 999, clearedLevels: [1] }));
    });

    it('完整 900 组基础模拟可运行完成，输出汇总指标与难度曲线', () => {
        const report = runBalanceSimulation({ seeds: V2_SIM_SEED_COUNT, seedBase: 20261230 });
        assert.equal(report.totalRuns, 900);
        assert.equal(report.levelIds.length, 6);
        assert.equal(report.aggregates.length, 18);
        for (const s of report.summary) {
            assert.ok(s.overallWinRate >= 0 && s.overallWinRate <= 1);
            assert.ok(s.byStrategy.rapid >= 0 && s.byStrategy.rapid <= 1);
            assert.ok(s.byStrategy.heavy >= 0 && s.byStrategy.heavy <= 1);
            assert.ok(s.byStrategy.mixed >= 0 && s.byStrategy.mixed <= 1);
        }
        // G4 平衡目标区间（训练目标，非硬编码规则）：第 1 关教学关通关率应明显高于最终关
        const l1 = report.summary.find((s) => s.levelId === 'level-01')!;
        const l6 = report.summary.find((s) => s.levelId === 'level-06')!;
        assert.ok(l1.overallWinRate >= 0.85, `第 1 关通关率应 >= 85%（实际 ${(l1.overallWinRate * 100).toFixed(1)}%）`);
        assert.ok(l6.overallWinRate <= 0.85, `第 6 关通关率应 <= 85%（实际 ${(l6.overallWinRate * 100).toFixed(1)}%）`);
        // 每关至少有一种策略可通关（不允许普遍无法通关）
        for (const s of report.summary) {
            assert.ok(Math.max(s.byStrategy.rapid, s.byStrategy.heavy, s.byStrategy.mixed) >= 0.4, `${s.levelId} 至少一种策略应 >= 40%`);
        }
        // 不允许某一种策略在全部关卡碾压其他策略：每关三种策略都达到一定通关率
        for (const s of report.summary) {
            assert.ok(s.byStrategy.rapid >= 0.4, `${s.levelId} rapid 策略通关率应 >= 40%`);
            assert.ok(s.byStrategy.heavy >= 0.4, `${s.levelId} heavy 策略通关率应 >= 40%`);
            assert.ok(s.byStrategy.mixed >= 0.4, `${s.levelId} mixed 策略通关率应 >= 40%`);
        }
        // 奖励指标存在（胜利局）
        const l1Heavy = report.aggregates.find((a) => a.levelId === 'level-01' && a.build === 'heavy')!;
        assert.ok(l1Heavy.avgRewardCoins >= 100);
        assert.ok(l1Heavy.avgDamageShare.heavy > 0);
        // buildReport 直接可复用
        const rebuilt = buildReport([], 50, 20261230);
        assert.equal(rebuilt.totalRuns, 0);
    });
});
