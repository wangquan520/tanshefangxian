import { test } from 'node:test';
import assert from 'node:assert/strict';

import { EventBus, type GameEvents } from '../assets/scripts/core/EventManager';
import { BattleSimulation } from '../assets/scripts/battle/BattleSimulation';
import { BattleStatsCollector } from '../assets/scripts/battle/BattleStats';
import {
    computeSlotGeometry,
    createMirrorSlots,
    createSeededRng,
    validateSlot,
} from '../assets/scripts/battle/MirrorLayoutExperiment';
import { applyUpgradesToConfig } from '../assets/scripts/progression/UpgradeManager';
import { DEFAULT_BATTLEFIELD } from '../assets/scripts/battle/BattlefieldConfig';

test('BattleStatsCollector 分开统计出生、命中、击杀、漏怪、反射和波次', () => {
    const bus = new EventBus<GameEvents>();
    const collector = new BattleStatsCollector(bus, {
        layout: 'A',
        seed: 42,
        level: 1,
        maxLives: 5,
    });

    collector.recordSkillChoices(2, ['split_bullet', 'explosive_bullet']);
    collector.onEnemySpawned({ time: 0, wave: 1, enemyId: 1, type: 'normal' });
    collector.onEnemySpawned({ time: 1, wave: 1, enemyId: 2, type: 'fast' });
    collector.onDamageDealt({
        time: 2,
        enemyId: 1,
        enemyType: 'normal',
        amount: 10,
        source: 'direct',
        pathSegment: 'S3',
        bulletId: 100,
        isCrit: true,
        pierceLeftBefore: 1,
        isSplit: true,
    });
    collector.onDamageDealt({
        time: 2.1,
        enemyId: 1,
        enemyType: 'normal',
        amount: 5,
        source: 'explosion',
        pathSegment: 'S3',
    });
    collector.onEnemyKilled({
        time: 2.2,
        wave: 1,
        enemyId: 1,
        type: 'normal',
        pathSegment: 'S3',
    });
    collector.onSkillEffect({ time: 2.2, skillId: 'split_bullet', affectedCount: 1 });

    bus.emit('bulletFired', 1, 0, 0, 0);
    bus.emit('bulletFired', 2, 0, 0, 0);
    bus.emit('bulletReflected', 100, 0, 2);
    bus.emit('bulletReflected', 100, 0, 1);
    bus.emit('bulletReflected', 200, 0, 2);
    bus.emit('waveStart', 1, 10);
    bus.emit('enemyReachedEnd', 'fast', 1);
    bus.emit('lifeChanged', 4, -1);
    bus.emit('waveEnd', 1);
    bus.emit('skillChosen', 'split_bullet', 1);

    const stats = collector.finish({ wallClockSec: 10, activeCombatSec: 8, status: 'lost' });

    assert.equal(stats.enemies.normal.spawned, 1);
    assert.equal(stats.enemies.normal.killed, 1);
    assert.equal(stats.enemies.normal.remaining, 0);
    assert.equal(stats.enemies.normal.killTimeSumSec, 2.2);
    assert.equal(stats.spawnEvents.length, 2);
    assert.equal(stats.spawnEvents[0].type, 'normal');
    assert.equal(stats.enemies.fast.spawned, 1);
    assert.equal(stats.enemies.fast.leaked, 1);
    assert.equal(stats.enemies.fast.remaining, 0);
    assert.equal(stats.damage.direct, 1);
    assert.equal(stats.damage.explosion, 1);
    assert.equal(stats.segments.S3.damageEvents, 2);
    assert.equal(stats.segments.S3.kills, 1);
    assert.equal(stats.bullet.parentFired, 2);
    assert.equal(stats.bullet.directDamageEvents, 1);
    assert.equal(stats.bullet.distinctHitBullets, 1);
    assert.equal(stats.bullet.critDirectHits, 1);
    assert.equal(stats.bullet.pierceContinuationHits, 1);
    assert.equal(stats.bullet.splitDirectDamageEvents, 1);
    assert.equal(stats.bullet.reflectionEvents, 3);
    assert.equal(stats.bullet.secondOrLaterReflectionEvents, 1);
    assert.equal(stats.bullet.bulletsWithAtLeastTwoReflections, 1);
    assert.equal(stats.bullet.consecutiveReflectionEvents, 1);
    assert.equal(stats.bullet.bulletsWithAtLeastTwoConsecutiveReflections, 1);
    assert.equal(stats.finalLives, 4);
    assert.equal(stats.waves.length, 1);
    assert.equal(stats.waves[0].leaked, 1);
    assert.equal(stats.skills.choices[0].chosenId, 'split_bullet');
    assert.equal(stats.skills.triggerExecutions.split_bullet, 1);
    assert.equal(stats.status, 'lost');
});

test('实验槽位由炮口、镜面尺寸和边界计算，A/C 与默认坐标一致', () => {
    const geometry = computeSlotGeometry();
    assert.equal(geometry.muzzleX, -320);
    assert.equal(geometry.spacing, 140);
    assert.ok(geometry.minCenterX < -140);
    assert.ok(geometry.maxCenterX > 140);

    const slots = createMirrorSlots(geometry);
    assert.deepEqual(slots.map((slot) => slot.id), ['A', 'B', 'C', 'D']);
    assert.equal(slots[0].x, DEFAULT_BATTLEFIELD.mirror.x);
    assert.equal(slots[2].x, DEFAULT_BATTLEFIELD.mirror.x);
    assert.equal(slots[1].x, -140);
    assert.equal(slots[3].x, 140);
    assert.equal(slots[0].angleDeg, 135);

    for (const slot of slots) {
        const validation = validateSlot(slot, geometry);
        assert.deepEqual(validation.errors, [], `${slot.id} should be valid`);
        assert.equal(validation.valid, true);
    }
});

test('无头模拟可通过统计钩子记录真实出生、伤害、死亡和漏怪', () => {
    const bus = new EventBus<GameEvents>();
    const collector = new BattleStatsCollector(bus, {
        layout: 'A',
        seed: 7,
        level: 1,
        maxLives: 5,
    });
    const sim = new BattleSimulation({
        level: 1,
        derived: applyUpgradesToConfig({}),
        rng: createSeededRng(7),
        bus,
        stats: collector,
    });

    let steps = 0;
    while (sim.phase !== 'won' && sim.phase !== 'lost' && steps < 20000) {
        if (sim.phase === 'skill_select') {
            const choices = sim.getPendingSkillChoices();
            collector.recordSkillChoices(sim.waveIndex, choices.map((choice) => choice.id));
            if (choices.length > 0) {
                sim.applySkill(choices[0].id);
            } else {
                sim.update(0.05);
            }
        } else {
            sim.update(0.05);
        }
        steps++;
    }

    const stats = collector.finish({
        wallClockSec: sim.getBattleTime(),
        activeCombatSec: sim.getBattleTime(),
        status: sim.phase === 'won' ? 'won' : sim.phase === 'lost' ? 'lost' : 'timeout',
    });

    assert.ok(stats.enemies.normal.spawned > 0);
    assert.ok(stats.bullet.parentFired > 0);
    assert.ok(stats.waves.length > 0);
    assert.equal(stats.anomalies.length, 0);
    assert.ok(stats.status === 'won' || stats.status === 'lost');
});
