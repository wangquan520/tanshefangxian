import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BattleSimulation } from '../assets/scripts/battle/BattleSimulation';
import { DEFAULT_BATTLEFIELD } from '../assets/scripts/battle/BattlefieldConfig';
import { TowerCombatStatsCollector } from '../assets/scripts/battle/TowerCombatStats';
import { createFireProfile } from '../assets/scripts/battle/TowerFireProfile';
import { TowerMergeSystem } from '../assets/scripts/battle/TowerMergeSystem';
import { TowerRoster } from '../assets/scripts/battle/TowerRoster';
import { createDefaultSlotLayout } from '../assets/scripts/battle/TowerLayoutConfig';
import { applyUpgradesToConfig } from '../assets/scripts/progression/UpgradeManager';
import type { V2TowerDeployment } from '../assets/scripts/battle/TowerCombatSystem';
import type { TowerLevel, TowerTypeId } from '../assets/scripts/battle/TowerConfig';

const PATH = DEFAULT_BATTLEFIELD.enemyPath;
const SLOT_POSITIONS: Record<string, { x: number; y: number }> = {
    'slot-1': { x: 330, y: 72 },
    'slot-2': { x: -100, y: -190 },
    'slot-3': { x: -332, y: -190 },
};

function mulberry32(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a |= 0;
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function deploymentFor(uid: string, typeId: TowerTypeId, level: TowerLevel, slotId: string): V2TowerDeployment {
    const position = SLOT_POSITIONS[slotId];
    const profile = createFireProfile(typeId, level);
    return {
        towerId: uid,
        typeId,
        level,
        slotId,
        x: position.x,
        y: position.y,
        range: profile.range,
    };
}

function createSim(stats: TowerCombatStatsCollector, deployments: V2TowerDeployment[]): BattleSimulation {
    const rng = mulberry32(20261231);
    const sim = new BattleSimulation({
        level: 1,
        derived: applyUpgradesToConfig({}),
        rng,
        critRng: rng,
        skillDrawRng: rng,
        stats,
        towerCombat: { enabled: true, deployments, mainCannonEnabled: false },
    });
    sim.startExperimentalManualScenario();
    return sim;
}

function syncRoster(sim: BattleSimulation, roster: TowerRoster): void {
    const deployments = roster.listDeployed().map((tower) => {
        const slot = roster.getSlotForTower(tower.uid);
        const slotId = slot?.slotId ?? 'slot-1';
        return deploymentFor(tower.uid, tower.typeId, tower.level, slotId);
    });
    sim.syncV2Towers(deployments);
}

describe('v2 合成运行时桥接', () => {
    it('旧 UID 退休后，在途子弹仍保留旧来源并完成归因', () => {
        const stats = new TowerCombatStatsCollector();
        const roster = new TowerRoster({ initialEnergy: 100, uidPrefix: 'bridge-source' });
        const oldTower = roster.createTower('rapid', 1).tower!;
        roster.deployTower(oldTower.uid, 'slot-1');
        const sim = createSim(stats, [deploymentFor(oldTower.uid, 'rapid', 1, 'slot-1')]);
        sim.spawnEnemyAt('normal', 250, 80, {
            hp: 1000,
            maxHp: 1000,
            speed: 0,
            pathIndex: 1,
        });

        sim.update(0.01);
        const internal = sim as unknown as {
            bullets: Array<{ source?: { towerId?: string } }>;
        };
        assert.equal(internal.bullets[0]?.source?.towerId, oldTower.uid);

        const merge = new TowerMergeSystem(roster);
        const second = roster.createTower('rapid', 1).tower!;
        roster.deployTower(second.uid, 'slot-3');
        const result = merge.merge(oldTower.uid, second.uid);
        assert.equal(result.ok, true, result.message);
        syncRoster(sim, roster);

        assert.equal(roster.isTowerUidActive(oldTower.uid), false);
        assert.equal(roster.isTowerUidActive(second.uid), false);
        assert.equal(roster.isTowerUidActive(result.newTower!.uid), true);
        assert.equal(
            sim.getV2TowerRuntimes().some((runtime) => runtime.towerId === oldTower.uid),
            false,
        );

        sim.update(0.12);
        const snapshot = stats.snapshot();
        const oldStat = snapshot.towers.find((tower) => tower.towerId === oldTower.uid);
        const newStat = snapshot.towers.find((tower) => tower.towerId === result.newTower!.uid);
        assert.ok(oldStat);
        assert.equal(oldStat?.damage, 9);
        assert.equal(oldStat?.projectiles, 1);
        assert.ok((newStat?.damage ?? 0) > 0);
    });

    it('非法合成失败时领域状态和运行时部署均不改变', () => {
        const stats = new TowerCombatStatsCollector();
        const roster = new TowerRoster({ initialEnergy: 100, uidPrefix: 'bridge-fail' });
        const rapid = roster.createTower('rapid', 1).tower!;
        const heavy = roster.createTower('heavy', 1).tower!;
        roster.deployTower(rapid.uid, 'slot-1');
        roster.deployTower(heavy.uid, 'slot-2');
        const before = JSON.stringify(roster.getSnapshot());
        const sim = createSim(stats, [
            deploymentFor(rapid.uid, 'rapid', 1, 'slot-1'),
            deploymentFor(heavy.uid, 'heavy', 1, 'slot-2'),
        ]);

        const result = new TowerMergeSystem(roster).merge(rapid.uid, heavy.uid);
        assert.equal(result.ok, false);
        assert.equal(result.reason, 'different-type');
        assert.equal(JSON.stringify(roster.getSnapshot()), before);
        assert.deepEqual(
            sim.getV2TowerRuntimes().map((runtime) => runtime.towerId).sort(),
            [heavy.uid, rapid.uid].sort(),
        );
    });

    it('连续合成、招募补位和部署后，旧 UID 不恢复且新 UID 与补位 UID 同时运行', () => {
        const stats = new TowerCombatStatsCollector();
        const roster = new TowerRoster({ initialEnergy: 120, uidPrefix: 'bridge-seq' });
        const merge = new TowerMergeSystem(roster);
        const a = roster.createTower('rapid', 1).tower!;
        const b = roster.createTower('rapid', 1).tower!;
        roster.deployTower(a.uid, 'slot-1');
        roster.deployTower(b.uid, 'slot-3');
        const sim = createSim(stats, []);
        syncRoster(sim, roster);

        const merged = merge.merge(a.uid, b.uid);
        assert.equal(merged.ok, true, merged.message);
        const freedSlot = merged.freedSlotIds?.[0];
        assert.ok(freedSlot);
        const replacement = roster.createTower('rapid', 1).tower!;
        const deploy = roster.deployTower(replacement.uid, freedSlot);
        assert.equal(deploy.ok, true, deploy.message);
        syncRoster(sim, roster);

        const runtimeIds = sim.getV2TowerRuntimes().map((runtime) => runtime.towerId).sort();
        assert.deepEqual(runtimeIds, [merged.newTower!.uid, replacement.uid].sort());
        assert.equal(roster.getSlot('slot-1')?.towerUid, merged.newTower!.uid);
        assert.equal(roster.getSlot(freedSlot)?.towerUid, replacement.uid);

        // 两个静止高血量目标分别落在两个存活槽位的射程内，避免补位塔因无目标而没有统计条目。
        sim.spawnEnemyAt('fast', 330, 112, {
            hp: 1000,
            maxHp: 1000,
            speed: 0,
            pathIndex: 1,
        });
        sim.spawnEnemyAt('fast', -332, -150, {
            hp: 1000,
            maxHp: 1000,
            speed: 0,
            pathIndex: 1,
        });
        sim.update(0.3);
        const snapshot = stats.snapshot();
        assert.ok(snapshot.towers.some((tower) => tower.towerId === merged.newTower!.uid));
        assert.ok(snapshot.towers.some((tower) => tower.towerId === replacement.uid));
    });

    it('Lv2 连续合成 Lv3 时释放一个槽位并退休两个源 UID', () => {
        const roster = new TowerRoster({ initialEnergy: 120, uidPrefix: 'bridge-lv3' });
        const merge = new TowerMergeSystem(roster);
        const a = roster.createTower('heavy', 2).tower!;
        const b = roster.createTower('heavy', 2).tower!;
        roster.deployTower(a.uid, 'slot-2');
        roster.deployTower(b.uid, 'slot-1');

        const result = merge.merge(a.uid, b.uid);
        assert.equal(result.ok, true, result.message);
        assert.equal(result.newTower?.level, 3);
        assert.equal(roster.isTowerUidActive(a.uid), false);
        assert.equal(roster.isTowerUidActive(b.uid), false);
        assert.equal(roster.getSlots().filter((slot) => slot.towerUid).length, 1);
        assert.deepEqual(createDefaultSlotLayout().map((slot) => slot.slotId), [
            'slot-1',
            'slot-2',
            'slot-3',
        ]);
    });
});
