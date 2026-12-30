import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { EventBus } from '../assets/scripts/core/EventManager';
import { BattleSimulation } from '../assets/scripts/battle/BattleSimulation';
import { BattleStatsCollector } from '../assets/scripts/battle/BattleStats';
import { DEFAULT_BATTLEFIELD } from '../assets/scripts/battle/BattlefieldConfig';
import { createSeededRng } from '../assets/scripts/battle/MirrorLayoutExperiment';
import { estimateIntercept, ThreatController } from '../assets/scripts/battle/ThreatStrategyExperiment';
import { applyUpgradesToConfig } from '../assets/scripts/progression/UpgradeManager';

function makeSim(seed = 1, initialAngleDeg = 135) {
    const bus = new EventBus();
    const collector = new BattleStatsCollector(bus, {
        layout: 'C',
        seed,
        level: 1,
        maxLives: 5,
    });
    const rng = createSeededRng(seed);
    const sim = new BattleSimulation({
        level: 1,
        derived: applyUpgradesToConfig({}),
        rng,
        critRng: rng,
        skillDrawRng: rng,
        bus,
        stats: collector,
    });
    sim.setExperimentalMirrorPosition(0, 0, initialAngleDeg);
    // 测试中手动放置敌人，不模拟开局首弹等待；令下一发可立即发射。
    (sim as unknown as { fireTimer: number }).fireTimer = 0.8;
    return { sim, collector, bus };
}

describe('威胁拦截几何估算', () => {
    it('对 S3 下行敌人给出 135° 拦截时间，对水平反射角给出不可达结果', () => {
        const enemy = {
            id: 1,
            type: 'fast' as const,
            x: 0,
            y: -150,
            hp: 18,
            maxHp: 18,
            speed: 110,
            radius: 20,
            pathIndex: 3,
            leakDamage: 1,
        };

        const reachable = estimateIntercept(
            enemy,
            135,
            0,
            0,
            DEFAULT_BATTLEFIELD.enemyPath,
        );
        const unreachable = estimateIntercept(
            enemy,
            0,
            0,
            0,
            DEFAULT_BATTLEFIELD.enemyPath,
        );

        assert.equal(reachable.hit, true);
        assert.ok(reachable.interceptEtaSec !== null && reachable.interceptEtaSec > 0);
        assert.equal(unreachable.interceptEtaSec, null);
    });
});

describe('威胁策略决策日志', () => {
    it('当前角度不可拦截时选择几何上更早的角度，并记录目标、评分和原因', () => {
        const { sim, collector } = makeSim(1, 0);
        sim.spawnEnemyAt('fast', 0, -200, { pathIndex: 3 });

        const controller = new ThreatController(sim, collector, {
            strategy: 'threat',
            path: DEFAULT_BATTLEFIELD.enemyPath,
            initialAngleDeg: 0,
        });
        const changed = controller.tick();

        assert.equal(changed, true);
        assert.equal(collector.stats.decisions.length, 1);
        const decision = collector.stats.decisions[0];
        assert.equal(decision.action, 'applied');
        assert.equal(decision.angleChanged, true);
        assert.equal(decision.targetEnemyId, 1);
        assert.equal(decision.targetPathSegment, 'S3');
        assert.ok(decision.threatScore !== null && decision.threatScore > 0);
        assert.ok(decision.scoreParts);
        assert.equal(decision.scoreParts?.urgency > 0, true);
        assert.equal(decision.bestAngleDeg, 135);
        assert.ok(decision.reason.includes('threat-score'));
        assert.equal(collector.stats.controls.filter((c) => c.type === 'angle').length, 1);
    });

    it('固定135策略不会因为威胁评分而旋转', () => {
        const { sim, collector } = makeSim(1, 135);
        sim.spawnEnemyAt('fast', 0, -200, { pathIndex: 3 });

        const controller = new ThreatController(sim, collector, {
            strategy: 'fixed135',
            path: DEFAULT_BATTLEFIELD.enemyPath,
            initialAngleDeg: 135,
        });

        assert.equal(controller.tick(), false);
        assert.equal(collector.stats.decisions[0]?.action, 'hold');
        assert.equal(collector.stats.decisions[0]?.angleChanged, false);
        assert.equal(collector.stats.decisions[0]?.reason.includes('fixed135'), true);
        assert.equal(
            collector.stats.controls.filter((control) => control.type === 'angle').length,
            0,
        );
    });

    it('同一平行模拟的决策序列可复现', () => {
        const run = () => {
            const { sim, collector } = makeSim(42);
            sim.spawnEnemyAt('fast', 200, -90, { pathIndex: 2 });
            const controller = new ThreatController(sim, collector, {
                strategy: 'threat',
                path: DEFAULT_BATTLEFIELD.enemyPath,
            });
            for (let i = 0; i < 80; i++) {
                controller.tick();
                sim.update(0.05);
            }
            return collector.stats.decisions;
        };

        const first = run();
        const second = run();
        assert.deepEqual(second, first);
    });

    it('只使用当前快照：没有存活敌人时记录 no-target，不读取未来出生', () => {
        const { sim, collector } = makeSim();
        const controller = new ThreatController(sim, collector, {
            strategy: 'oracle',
            path: DEFAULT_BATTLEFIELD.enemyPath,
        });

        const changed = controller.tick();
        assert.equal(changed, false);
        assert.equal(collector.stats.decisions[0].action, 'no-target');
        assert.equal(collector.stats.decisions[0].targetEnemyId, null);
        assert.equal(collector.stats.spawnEvents.length, 0);
    });
});

describe('敌人首次受击和漏怪路径统计', () => {
    it('记录首次受击、击杀剩余路径和漏怪剩余路径', () => {
        const { collector } = makeSim();
        collector.onEnemySpawned?.({
            time: 1,
            wave: 1,
            enemyId: 7,
            type: 'fast',
            hp: 18,
            maxHp: 18,
            speed: 110,
            radius: 20,
            leakDamage: 1,
        });
        collector.onDamageDealt?.({
            time: 1.2,
            enemyId: 7,
            enemyType: 'fast',
            amount: 10,
            source: 'direct',
            pathSegment: 'S2',
            remainingPathLength: 120,
            bulletId: 100,
        });
        collector.onEnemyKilled?.({
            time: 2,
            wave: 1,
            enemyId: 7,
            type: 'fast',
            pathSegment: 'S3',
            remainingPathLength: 40,
        });

        const instance = collector.stats.enemyInstances[7];
        assert.equal(instance.firstDamageTime, 1.2);
        assert.equal(instance.firstDamageRemainingPathLength, 120);
        assert.equal(instance.killTime, 2);
        assert.equal(instance.killRemainingPathLength, 40);
    });

    it('漏怪时写入终点剩余路径 0 和漏怪时间', () => {
        const { collector } = makeSim();
        collector.onEnemySpawned?.({
            time: 1,
            wave: 1,
            enemyId: 8,
            type: 'fast',
        });
        collector.onEnemyLeaked?.({
            time: 5,
            wave: 1,
            enemyId: 8,
            type: 'fast',
            pathSegment: 'S4',
            remainingPathLength: 0,
        });

        const instance = collector.stats.enemyInstances[8];
        assert.equal(instance.leakTime, 5);
        assert.equal(instance.leakRemainingPathLength, 0);
        assert.equal(instance.leakPathSegment, 'S4');
    });
});
