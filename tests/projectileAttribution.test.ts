import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { EventBus } from '../assets/scripts/core/EventManager';
import { BattleSimulation } from '../assets/scripts/battle/BattleSimulation';
import { BattleStatsCollector } from '../assets/scripts/battle/BattleStats';
import { DEFAULT_BATTLEFIELD } from '../assets/scripts/battle/BattlefieldConfig';
import { createSeededRng } from '../assets/scripts/battle/MirrorLayoutExperiment';
import { ProjectileAttributionCollector } from '../assets/scripts/battle/ProjectileAttributionCollector';
import {
    ThreatController,
    type ThreatDecisionTraceEvent,
    type ThreatDecisionTraceSink,
} from '../assets/scripts/battle/ThreatStrategyExperiment';
import { applyUpgradesToConfig } from '../assets/scripts/progression/UpgradeManager';

function makeSim(seed = 1) {
    const bus = new EventBus();
    const collector = new BattleStatsCollector(bus, {
        layout: 'C',
        seed,
        level: 1,
        maxLives: 5,
    });
    const trace = new ProjectileAttributionCollector(`test-${seed}`, seed);
    const rng = createSeededRng(seed);
    const sim = new BattleSimulation({
        level: 1,
        derived: applyUpgradesToConfig({}),
        rng,
        critRng: rng,
        skillDrawRng: rng,
        bus,
        stats: collector,
        projectileTrace: trace,
    });
    sim.setExperimentalMirrorPosition(0, 0, 135);
    (sim as unknown as { fireTimer: number }).fireTimer = 0.8;
    return { sim, collector, trace };
}

class DecisionTraceCollector implements ThreatDecisionTraceSink {
    readonly events: ThreatDecisionTraceEvent[] = [];
    onThreatDecision(event: ThreatDecisionTraceEvent): void {
        this.events.push(event);
    }
}

describe('逐发弹道归因事件', () => {
    it('用稳定 projectileId 关联出生、碰撞、伤害、销毁和击杀', () => {
        const { sim, trace } = makeSim();
        sim.spawnEnemyAt('fast', 100, 0, { speed: 0, pathIndex: 3 });
        sim.setExperimentalMirrorPosition(0, -2000, 135);

        for (let i = 0; i < 120; i++) {
            sim.update(0.05);
        }

        const events = trace.records.map((record) => record.event);
        const spawn = events.find((event) => event.eventType === 'projectile_spawn');
        const collision = events.find((event) => event.eventType === 'projectile_collision' && event.projectileId === spawn?.projectileId);
        const damage = events.find((event) => event.eventType === 'enemy_damage' && event.projectileId === spawn?.projectileId);
        const destroy = events.find((event) => event.eventType === 'projectile_destroy' && event.projectileId === spawn?.projectileId);
        const kill = events.find((event) => event.eventType === 'enemy_kill');

        assert.ok(spawn, '应记录子弹出生');
        assert.ok(collision, '应记录真实碰撞');
        assert.ok(damage, '应记录伤害');
        assert.ok(destroy, '应记录子弹销毁');
        assert.ok(kill, '应记录击杀');

        assert.equal(collision?.eventType, 'projectile_collision');
        if (collision?.eventType === 'projectile_collision') {
            assert.equal(collision.projectileId, spawn?.projectileId);
            assert.equal(collision.enemyId, 1);
            assert.equal(collision.hitIdsDeduped, false);
        }
        if (damage?.eventType === 'enemy_damage') {
            assert.equal(damage.projectileId, spawn?.projectileId);
            assert.equal(damage.enemyId, 1);
            assert.equal(damage.hpBefore, 18);
            assert.equal(damage.hpAfter, 18 - damage.damageAmount);
            assert.equal(damage.killed, false);
            assert.equal(damage.remainingPathLength > 0, true);
        }
        if (destroy?.eventType === 'projectile_destroy') {
            assert.equal(destroy.projectileId, spawn?.projectileId);
            assert.equal(destroy.destroyReason, 'pierce-exhausted');
        }
        if (kill?.eventType === 'enemy_kill') {
            assert.equal(kill.enemyId, 1);
        }
    });
});

describe('C 组全候选决策 trace', () => {
    it('每个目标决策记录 12 个角度且不改变原选择结果', () => {
        const { sim, collector } = makeSim(7);
        sim.spawnEnemyAt('fast', 0, -200, { pathIndex: 3 });
        const decisionTrace = new DecisionTraceCollector();
        const controller = new ThreatController(sim, collector, {
            strategy: 'threat',
            path: DEFAULT_BATTLEFIELD.enemyPath,
            initialAngleDeg: 0,
            decisionTrace,
        });

        controller.tick();

        assert.equal(decisionTrace.events.length, 1);
        const event = decisionTrace.events[0];
        assert.equal(event.targetEnemyId, 1);
        assert.equal(event.candidates.length, 12);
        assert.equal(event.angleChanged, true);
        assert.equal(event.angleEffectiveTimeSec, event.timeSec);
        assert.equal(collector.stats.decisions[0]?.bestAngleDeg, event.bestAngleDeg);
        assert.deepEqual(
            event.scoreParts,
            collector.stats.decisions[0]?.scoreParts,
        );
    });

    it('实验覆盖接口只在显式调用时强制角度，不修改评分', () => {
        const { sim, collector } = makeSim(9);
        sim.spawnEnemyAt('fast', 0, -200, { pathIndex: 3 });
        const controller = new ThreatController(sim, collector, {
            strategy: 'threat',
            path: DEFAULT_BATTLEFIELD.enemyPath,
            initialAngleDeg: 0,
        });

        for (let i = 0; i < 24; i++) sim.update(0.05);
        controller.experimentalForceAngle(150, { holdSec: 0.5 });
        assert.equal(controller.angleDeg, 150);
        assert.ok(Math.abs((sim.getMirrorShapes()[0]?.angleRad ?? 0) - 150 * Math.PI / 180) < 1e-9);
        assert.equal(controller.experimentalOverrideActive(), true);

        for (let i = 0; i < 12; i++) {
            sim.update(0.05);
            controller.tick();
        }
        assert.equal(controller.experimentalOverrideActive(), false);
    });
});
