import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    HUMAN_SCENARIOS,
    HumanPlaytestController,
    operationsToCsv,
    parseHumanPlaytestConfig,
} from '../assets/scripts/experimental/HumanPlaytest';
import type { ProjectileTraceEvent } from '../assets/scripts/battle/ProjectileAttribution';

function event(event: ProjectileTraceEvent): { event: ProjectileTraceEvent } {
    return { event };
}

describe('真人操作原型实验', () => {
    it('只在显式开发开关下启用，并解析固定场景与模式', () => {
        const disabled = parseHumanPlaytestConfig({
            search: '?scenario=B&mode=fixed135&seed=42',
            storage: { getItem: () => null },
            globalObj: {},
        });
        assert.equal(disabled.enabled, false);

        const enabled = parseHumanPlaytestConfig({
            search: '?humanPlaytest=1&scenario=C&mode=c-baseline&seed=77',
            storage: { getItem: () => null },
            globalObj: {},
        });
        assert.equal(enabled.enabled, true);
        assert.equal(enabled.scenarioId, 'C');
        assert.equal(enabled.mode, 'c-baseline');
        assert.equal(enabled.seed, 77);
    });

    it('三个场景都有固定出生计划且不使用随机出生时间', () => {
        assert.equal(HUMAN_SCENARIOS.A.spawns.length, 1);
        assert.equal(HUMAN_SCENARIOS.B.spawns.length, 2);
        assert.equal(HUMAN_SCENARIOS.C.spawns.length, 4);
        for (const scenario of Object.values(HUMAN_SCENARIOS)) {
            assert.ok(scenario.durationSec > 0);
            for (const spawn of scenario.spawns) {
                assert.equal(spawn.enemyType, 'fast');
                assert.ok(Number.isFinite(spawn.x) && Number.isFinite(spawn.y));
                assert.ok(spawn.pathIndex >= 1);
            }
        }
    });

    it('按操作生效时间归因命中、伤害和击杀，并区分未命中操作', () => {
        const path = [
            { x: 430, y: 250 },
            { x: 430, y: -90 },
            { x: 0, y: -90 },
        ];
        const controller = new HumanPlaytestController(
            'test-session',
            {
                enabled: true,
                scenarioId: 'A',
                mode: 'human',
                seed: 1,
                sessionId: 'test-session',
            },
            HUMAN_SCENARIOS.A,
            path,
        );

        controller.ingestTraceRecords([
            event({
                eventType: 'enemy_spawn',
                timeSec: 0,
                enemyId: 101,
                enemyType: 'fast',
                x: 430,
                y: 250,
                hp: 18,
                maxHp: 18,
                speed: 110,
                radius: 20,
                leakDamage: 1,
                pathIndex: 1,
                remainingPathLength: 340,
            }),
            event({
                eventType: 'projectile_bounce',
                timeSec: 0.15,
                projectileId: 7,
                mirrorId: 0,
                mirrorAngleDeg: 120,
                contactX: 0,
                contactY: 0,
                normalX: 1,
                normalY: 0,
                reflectedVx: 0,
                reflectedVy: -1,
                remainingBounces: 2,
                remainingPierce: 0,
            }),
            event({
                eventType: 'enemy_damage',
                timeSec: 0.3,
                enemyId: 101,
                enemyType: 'fast',
                projectileId: 7,
                parentProjectileId: null,
                damageSource: 'direct',
                damageAmount: 10,
                hpBefore: 18,
                hpAfter: 8,
                killed: false,
                critical: false,
                isSplit: false,
                remainingPathLength: 300,
                pathSegment: 'S1',
                x: 430,
                y: -90,
            }),
            event({
                eventType: 'enemy_damage',
                timeSec: 0.8,
                enemyId: 101,
                enemyType: 'fast',
                projectileId: 7,
                parentProjectileId: null,
                damageSource: 'direct',
                damageAmount: 10,
                hpBefore: 8,
                hpAfter: 0,
                killed: true,
                critical: false,
                isSplit: false,
                remainingPathLength: 260,
                pathSegment: 'S1',
                x: 430,
                y: -130,
            }),
            event({
                eventType: 'enemy_kill',
                timeSec: 0.8,
                enemyId: 101,
                enemyType: 'fast',
                remainingPathLength: 260,
                x: 430,
                y: -130,
            }),
        ]);
        controller.markSpawned(101);

        const op = controller.startOperation({
            timeSec: 0,
            inputType: 'drag',
            beforeAngleDeg: 135,
            beforeEnemies: [],
        });
        assert.ok(op);
        controller.markAngleApplied(0.1, 120);
        controller.finishOperation({
            timeSec: 1,
            moved: true,
            afterAngleDeg: 120,
            afterEnemies: [],
        });

        const session = controller.complete({
            timeSec: 1,
            status: 'completed',
            finalLives: 5,
            killCount: 1,
        });

        assert.equal(session.operations.length, 1);
        assert.equal(session.operations[0].angleChanged, true);
        assert.equal(session.operations[0].windowDirectHits, 2);
        assert.equal(session.operations[0].windowDamageAmount, 20);
        assert.ok(Math.abs((session.operations[0].firstHitDelaySec ?? 0) - 0.2) < 1e-9);
        assert.deepEqual(session.operations[0].killedEnemyIds, [101]);
        assert.equal(session.enemyResults[0].result, 'killed');
        assert.equal(session.summary.fastKilled, 1);
        assert.equal(session.summary.fastKillRate, 1);

        const csv = operationsToCsv(session);
        assert.match(csv, /operationId,startedAtSec/);
        assert.match(csv, /101/);
    });

    it('把没有角度变化或窗口内伤害的操作标记为未观察到伤害', () => {
        const path = [{ x: 0, y: 0 }, { x: 100, y: 0 }];
        const controller = new HumanPlaytestController(
            'noop-session',
            {
                enabled: true,
                scenarioId: 'A',
                mode: 'human',
                seed: 1,
                sessionId: 'noop-session',
            },
            HUMAN_SCENARIOS.A,
            path,
        );
        const op = controller.startOperation({
            timeSec: 1,
            inputType: 'click',
            beforeAngleDeg: 135,
            beforeEnemies: [],
        });
        assert.ok(op);
        controller.finishOperation({
            timeSec: 1.1,
            moved: false,
            afterAngleDeg: 135,
            afterEnemies: [],
        });
        const session = controller.complete({
            timeSec: 2,
            status: 'timeout',
            finalLives: 5,
            killCount: 0,
        });
        assert.equal(session.operations[0].angleChanged, false);
        assert.equal(session.operations[0].noObservedDamage, true);
        assert.equal(session.summary.operationsWithoutObservedDamage, 1);
    });
});
