import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { clusterBootstrap, extractMomentData } from './runInterceptionWindowExperiment';

describe('interception window moment extraction', () => {
    it('merges moments within one fixed step and preserves requested labels', () => {
        const timeline = {
            spawnTime: 0,
            initialRemainingPath: 1000,
            speed: 100,
            angleDecisions: [
                { timeSec: 1, currentAngleDeg: 135, targetRemainingPathLength: 900 },
            ],
            damageEvents: [
                { time: 5, remainingPath: 500, amount: 10 },
            ],
        } as any;

        const moments = extractMomentData(1, 24, timeline, 10);
        const first = moments.find((m) => m.requestedMomentIds.includes('first_evaluable'));
        const preDamage = moments.find((m) => m.requestedMomentIds.includes('pre_first_damage'));

        assert.ok(first);
        assert.equal(first?.timeSec, 1);
        assert.ok(preDamage);
        assert.equal(preDamage?.timeSec, 1);
        assert.deepEqual([...(preDamage?.requestedMomentIds ?? [])].sort(), [
            'first_evaluable',
            'last_intervention',
            'pre_first_damage',
        ].sort());
        assert.ok(moments.some((m) => m.requestedMomentIds.includes('traveled_25pct')));
        assert.ok(moments.some((m) => m.requestedMomentIds.includes('first_damage')));
        assert.ok(moments.some((m) => m.requestedMomentIds.includes('last_intervention')));
    });

    it('uses last evaluation as pre-hit window for never-damaged enemies', () => {
        const timeline = {
            spawnTime: 0,
            initialRemainingPath: 1400,
            speed: 110,
            angleDecisions: [
                { timeSec: 8, currentAngleDeg: 165, targetRemainingPathLength: 100 },
            ],
            damageEvents: [],
        } as any;

        const moments = extractMomentData(2, 29, timeline, 12.7);
        const pre = moments.find((m) => m.requestedMomentIds.includes('pre_first_damage'));
        assert.ok(pre);
        assert.equal(pre?.timeSec, 8);
        assert.deepEqual([...(pre?.requestedMomentIds ?? [])].sort(), [
            'first_evaluable',
            'last_intervention',
            'never_damaged_last_evaluation',
            'pre_first_damage',
        ].sort());
    });

    it('clusters bootstrap statistics by seed', () => {
        const rows = [
            { seed: 1, value: 1 },
            { seed: 1, value: 0 },
            { seed: 2, value: 1 },
            { seed: 2, value: 1 },
        ];
        const result = clusterBootstrap(rows as any, (r) => Number(r.value), 'seed', 500);
        assert.equal(result.nSeeds, 2);
        assert.equal(result.nObservations, 4);
        assert.equal(result.mean, 0.75);
        assert.ok(result.ciLow !== null && result.ciHigh !== null);
        assert.ok(result.ciLow <= result.mean! && result.ciHigh >= result.mean!);
    });
});
