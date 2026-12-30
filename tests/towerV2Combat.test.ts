import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BattleSimulation } from '../assets/scripts/battle/BattleSimulation';
import { DEFAULT_BATTLEFIELD } from '../assets/scripts/battle/BattlefieldConfig';
import { applyUpgradesToConfig } from '../assets/scripts/progression/UpgradeManager';
import {
    TowerCombatSystem,
    selectTowerTarget,
    type TowerCombatEnemy,
} from '../assets/scripts/battle/TowerCombatSystem';
import { createFireProfile } from '../assets/scripts/battle/TowerFireProfile';
import { TowerCombatStatsCollector, summarizeTowerHitRate } from '../assets/scripts/battle/TowerCombatStats';
import type { V2TowerDeployment } from '../assets/scripts/battle/TowerCombatSystem';
import type { TowerLevel } from '../assets/scripts/battle/TowerConfig';

const SEED = 20261229;
const PATH = DEFAULT_BATTLEFIELD.enemyPath;

function rapid(towerId: string, slotId: string, x = 330, y = 72, level: TowerLevel = 1): V2TowerDeployment {
    return { towerId, typeId: 'rapid', level, slotId, x, y, range: 130 };
}

function heavy(towerId: string, slotId: string, x = 330, y = 72): V2TowerDeployment {
    return { towerId, typeId: 'heavy', level: 1, slotId, x, y, range: 170 };
}

function makeSim(deployments: V2TowerDeployment[], collector?: TowerCombatStatsCollector) {
    const stats = collector ?? new TowerCombatStatsCollector();
    const rng = mulberry32(SEED);
    const sim = new BattleSimulation({
        level: 1,
        derived: applyUpgradesToConfig({}),
        rng,
        critRng: rng,
        skillDrawRng: rng,
        stats,
        towerCombat: {
            enabled: true,
            deployments,
            mainCannonEnabled: false,
        },
    });
    sim.startExperimentalManualScenario();
    return { sim, stats };
}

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

function enemy(id: number, x: number, y: number, pathIndex = 1, alive = true): TowerCombatEnemy {
    return { id, x, y, pathIndex, alive };
}

describe('v2 炮塔攻击参数', () => {
    it('rapid 与 heavy 的 Lv1-Lv3 有真实且不同的攻击参数', () => {
        const rapid1 = createFireProfile('rapid', 1);
        const rapid2 = createFireProfile('rapid', 2);
        const rapid3 = createFireProfile('rapid', 3);
        const heavy1 = createFireProfile('heavy', 1);
        const heavy2 = createFireProfile('heavy', 2);
        const heavy3 = createFireProfile('heavy', 3);

        assert.equal(rapid1.projectileCount, 1);
        assert.equal(rapid2.projectileCount, 2);
        assert.equal(rapid3.projectileCount, 3);
        assert.ok(rapid2.fireIntervalSec < rapid1.fireIntervalSec);
        assert.ok(rapid3.fireIntervalSec < rapid2.fireIntervalSec);
        assert.ok(heavy1.damage > rapid1.damage * 4);
        assert.equal(heavy1.splashRadius, 0);
        assert.ok(heavy2.splashRadius > 0);
        assert.ok(heavy3.splashRadius > heavy2.splashRadius);
        assert.ok(heavy3.damage > heavy2.damage);
    });

    it('覆盖参数不会修改默认 profile，非法参数会抛错', () => {
        const base = createFireProfile('rapid', 1);
        const overridden = createFireProfile('rapid', 1, { damage: 99 });
        assert.equal(base.damage, 9);
        assert.equal(overridden.damage, 99);
        assert.throws(() => createFireProfile('rapid', 1, { range: 0 }));
        assert.throws(() => createFireProfile('scatter', 1));
    });
});

describe('v2 炮塔索敌与冷却', () => {
    it('选择射程内剩余路径最短的有效敌人', () => {
        const system = new TowerCombatSystem([rapid('tower', 'slot-1')]);
        const profile = system.getProfile('rapid', 1);
        const targets = [
            enemy(1, 330, 70),
            enemy(2, 330, 0),
            enemy(3, 330, -100),
        ];

        const selected = selectTowerTarget(
            { x: 330, y: 72, range: 130 },
            targets,
            PATH,
            profile,
        );
        assert.ok(selected);
        assert.equal(selected?.enemy.id, 2);
    });

    it('已死亡或已漏怪敌人不会成为目标', () => {
        const system = new TowerCombatSystem([rapid('tower', 'slot-1')]);
        const profile = system.getProfile('rapid', 1);
        const selected = selectTowerTarget(
            { x: 330, y: 72, range: 130 },
            [enemy(1, 330, 70, 1, false)],
            PATH,
            profile,
        );
        assert.equal(selected, null);
    });

    it('每座炮塔独立冷却，同一帧不会重复发射', () => {
        const system = new TowerCombatSystem([
            rapid('a', 'slot-1'),
            rapid('b', 'slot-2'),
        ]);
        const enemies = [enemy(1, 330, 70)];

        const first = system.update(0.05, enemies, PATH);
        assert.equal(first.length, 2);
        assert.equal(first[0].projectiles.length, 1);

        const second = system.update(0.05, enemies, PATH);
        assert.equal(second.length, 0);

        const runtimeA = system.getRuntime('a');
        assert.ok(runtimeA);
        assert.ok((runtimeA?.cooldownSec ?? 0) > 0);
    });

    it('大 dt 不会无限补发，单帧发射批次有上限', () => {
        const system = new TowerCombatSystem([rapid('tower', 'slot-1')]);
        const volleys = system.update(10, [enemy(1, 330, 70)], PATH);
        assert.ok(volleys.length <= 8);
        assert.ok(volleys.every((volley) => volley.projectiles.length === 1));
    });

    it('移除或合成旧 UID 后，旧炮塔立即停止发射', () => {
        const system = new TowerCombatSystem([rapid('old', 'slot-1')]);
        assert.equal(system.remove('old'), true);
        assert.equal(system.getRuntime('old'), null);
        const volleys = system.update(0.1, [enemy(1, 330, 70)], PATH);
        assert.equal(volleys.length, 0);
    });
});

describe('v2 炮塔战斗接入', () => {
    it('直接命中、伤害、击杀、敌人类型和命中率进入统计', () => {
        const { sim, stats } = makeSim([rapid('rapid-1', 'slot-1')]);
        sim.spawnEnemyAt('normal', 300, 80, { hp: 9, maxHp: 9, speed: 0, pathIndex: 1 });

        sim.update(0.12);

        const snapshot = stats.snapshot();
        assert.equal(snapshot.totalProjectiles, 1);
        assert.equal(snapshot.totalDirectHits, 1);
        assert.equal(snapshot.totalDamage, 9);
        assert.equal(snapshot.totalKills, 1);
        const tower = snapshot.towers[0];
        assert.equal(tower?.damage, 9);
        assert.equal(tower?.kills, 1);
        assert.equal(tower?.damageByEnemyType.normal, 9);
        assert.equal(tower?.killsByEnemyType.normal, 1);
        assert.equal(summarizeTowerHitRate(tower ?? { directHits: 0, projectiles: 0 }), 1);
    });

    it('重炮 Lv2 的附加范围伤害归属于同一炮塔且不计入直接命中', () => {
        const { sim, stats } = makeSim([
            { ...heavy('heavy-1', 'slot-2'), level: 2, range: 178 },
        ]);
        sim.spawnEnemyAt('normal', 300, 80, { hp: 1000, maxHp: 1000, speed: 0, pathIndex: 1 });
        sim.spawnEnemyAt('normal', 350, 80, { hp: 1000, maxHp: 1000, speed: 0, pathIndex: 1 });

        sim.update(0.15);

        const tower = stats.snapshot().towers[0];
        assert.ok(tower);
        assert.equal(tower?.directHits, 1);
        assert.ok((tower?.damage ?? 0) >= 64 + Math.round(64 * 0.55));
        assert.equal(tower?.damageByEnemyType.normal, tower?.damage);
    });

    it('漏怪按波次记录；手动固定序列使用 wave=0', () => {
        const { sim, stats } = makeSim([rapid('rapid-1', 'slot-1')]);
        const end = PATH[PATH.length - 1];
        sim.spawnEnemyAt('normal', end.x, end.y, { pathIndex: PATH.length, speed: 0 });

        sim.update(0.05);

        const snapshot = stats.snapshot();
        assert.equal(snapshot.leaksByWave.length, 1);
        assert.equal(snapshot.leaksByWave[0]?.wave, 0);
        assert.equal(snapshot.leaksByWave[0]?.leaks, 1);
    });

    it('合成移除旧 UID 后，已发射子弹仍保留旧来源并完成伤害归因', () => {
        const { sim, stats } = makeSim([rapid('old-uid', 'slot-1')]);
        sim.spawnEnemyAt('normal', 300, 80, { hp: 1000, maxHp: 1000, speed: 0, pathIndex: 1 });

        // 只推进到子弹已生成但尚未命中。
        sim.update(0.01);
        assert.equal(sim.getV2TowerRuntimes().length, 1);

        sim.removeV2Tower('old-uid');
        sim.upsertV2Tower(rapid('new-uid', 'slot-1', 330, 72, 2));
        assert.equal(sim.getV2TowerRuntimes().some((tower) => tower.towerId === 'old-uid'), false);

        sim.update(0.12);

        const snapshot = stats.snapshot();
        const oldTower = snapshot.towers.find((tower) => tower.towerId === 'old-uid');
        const newTower = snapshot.towers.find((tower) => tower.towerId === 'new-uid');
        assert.ok(oldTower);
        assert.equal(oldTower?.damage, 9);
        assert.equal(oldTower?.projectiles, 1);
        // 新 UID 只归因合并后发射的子弹；旧子弹的 9 点伤害不能改记到新 UID。
        assert.ok((newTower?.damage ?? 0) > 0);
        assert.equal((newTower?.damage ?? 0) % 8, 0);
    });

    it('部署位贡献可按 slotId 聚合', () => {
        const { sim, stats } = makeSim([
            rapid('a', 'slot-1'),
            heavy('b', 'slot-2'),
        ]);
        sim.spawnEnemyAt('normal', 300, 80, { hp: 1000, maxHp: 1000, speed: 0, pathIndex: 1 });
        sim.update(0.2);

        const slots = stats.getSlotContributions();
        assert.deepEqual(slots.map((slot) => slot.slotId).sort(), ['slot-1', 'slot-2']);
        assert.ok(slots.some((slot) => slot.damage > 0));
    });
});
