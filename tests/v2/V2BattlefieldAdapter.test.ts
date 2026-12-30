import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_BATTLEFIELD } from '../../assets/scripts/battle/BattlefieldConfig';
import { GameConfig } from '../../assets/scripts/core/ConfigManager';
import { EventBus, type GameEvents } from '../../assets/scripts/core/EventManager';
import { TowerRoster } from '../../assets/scripts/battle/TowerRoster';
import {
    V2BattlefieldAdapter,
    V2_BATTLE_SLOT_POSITIONS,
    buildTowerDamageOverrides,
    getBattleSlotPosition,
} from '../../assets/scripts/v2/battle/V2BattlefieldAdapter';
import { createFireProfile } from '../../assets/scripts/battle/TowerFireProfile';
import { V2_TOWER_BALANCE_OVERRIDES, getV2BattleLevelConfig } from '../../assets/scripts/v2/battle/V2BattleConfig';

function makeAdapter(levelId = 'level-01', opts: { maxLives?: number; towerDamageBonus?: number; bus?: EventBus<GameEvents> } = {}) {
    const config = getV2BattleLevelConfig(levelId)!;
    const adapter = new V2BattlefieldAdapter({
        levelConfig: config,
        maxLives: opts.maxLives ?? 5,
        towerDamageBonus: opts.towerDamageBonus ?? 0,
        rng: () => 0.5,
        bus: opts.bus,
    });
    return { adapter, config };
}

describe('v2 G2 V2BattlefieldAdapter', () => {
    it('复用 DEFAULT_BATTLEFIELD 敌人路径，不修改默认配置；槽位坐标稳定', () => {
        assert.equal(DEFAULT_BATTLEFIELD.enemyPath[0].x, 430);
        assert.equal(DEFAULT_BATTLEFIELD.enemyPath[0].y, 250);
        assert.equal(V2_BATTLE_SLOT_POSITIONS.length, 3);
        assert.deepEqual(getBattleSlotPosition('slot-1'), { x: 330, y: 72 });
        assert.deepEqual(getBattleSlotPosition('slot-2'), { x: -100, y: -190 });
        assert.deepEqual(getBattleSlotPosition('slot-3'), { x: -332, y: -190 });
        assert.equal(getBattleSlotPosition('slot-9'), null);
        const { adapter } = makeAdapter();
        assert.deepEqual(adapter.sim.battlefield.enemyPath, DEFAULT_BATTLEFIELD.enemyPath);
        assert.equal(adapter.sim.isExperimentalManualScenario(), true);
        adapter.destroy();
    });

    it('spawnEnemy 应用关卡倍率/波次倍率/Boss 覆盖，出生位置沿起点错开', () => {
        const { adapter, config } = makeAdapter('level-03');
        adapter.spawnEnemy({ type: 'normal', delaySec: 0, index: 0 });
        adapter.spawnEnemy({ type: 'fast', delaySec: 0, index: 1 });
        adapter.spawnEnemy({ type: 'boss', delaySec: 0, index: 2, isBoss: true });
        const render = adapter.getRenderState();
        assert.equal(render.enemies.length, 3);
        const normal = render.enemies.find((e) => e.type === 'normal')!;
        const fast = render.enemies.find((e) => e.type === 'fast')!;
        const boss = render.enemies.find((e) => e.type === 'boss')!;
        assert.equal(normal.x, 430);
        assert.equal(normal.y, 250);
        assert.equal(Math.round(normal.hp), Math.round(GameConfig.enemies.normal.hp * config.enemyHpScale));
        assert.equal(fast.y, 250 - 18);
        assert.equal(boss.y, 250 - 36);
        assert.equal(adapter.hasBossSpawned(), true);
        assert.equal(adapter.isBossDefeated(), false);
        adapter.destroy();
    });

    it('生命上限来自 maxLives；炮塔攻击成长通过 profile 覆盖生效', () => {
        const { adapter } = makeAdapter('level-01', { maxLives: 7 });
        assert.equal(adapter.getMaxLives(), 7);
        assert.equal(adapter.getLives(), 7);
        adapter.destroy();

        const baseRapid = createFireProfile('rapid', 1);
        const overrides = buildTowerDamageOverrides(0.1);
        assert.ok(overrides.rapid?.[1]?.damage !== undefined);
        // G4：基础伤害来自正式平衡覆盖表 V2_TOWER_BALANCE_OVERRIDES，再乘成长倍率
        const rapidL1Balance = V2_TOWER_BALANCE_OVERRIDES.rapid[1];
        assert.ok(Math.abs((overrides.rapid?.[1]?.damage as number) - rapidL1Balance.damage * 1.1) < 1e-6);
        assert.equal(overrides.rapid?.[1]?.range, rapidL1Balance.range);
        assert.equal(overrides.rapid?.[1]?.fireIntervalSec, rapidL1Balance.fireIntervalSec);
        assert.ok(overrides.heavy?.[3]?.damage !== undefined);
        const heavy3Balance = V2_TOWER_BALANCE_OVERRIDES.heavy[3];
        assert.ok(Math.abs((overrides.heavy?.[3]?.damage as number) - heavy3Balance.damage * 1.1) < 1e-6);
        // 0 加成：仍返回平衡覆盖表（damage 不乘成长倍率），不再是空对象
        const zero = buildTowerDamageOverrides(0);
        assert.equal(zero.rapid?.[1]?.damage, rapidL1Balance.damage);
        assert.equal(zero.heavy?.[3]?.damage, heavy3Balance.damage);
        void baseRapid;

        const { adapter: noBonus } = makeAdapter('level-01', { towerDamageBonus: 0 });
        assert.equal(noBonus.getLives(), 5);
        noBonus.destroy();
    });

    it('同步炮塔部署并驱动战斗：子弹生成、击杀计数、金币与漏怪统计', () => {
        const bus = new EventBus<GameEvents>();
        const { adapter, config } = makeAdapter('level-01');
        const roster = new TowerRoster({ initialEnergy: 0, slotLayout: [{ slotId: 'slot-1' }] });
        const rapid = roster.createTower('rapid', 1);
        assert.equal(rapid.ok, true);
        assert.equal(roster.deployTower(rapid.tower!.uid, 'slot-1').ok, true);
        assert.equal(adapter.syncTowers(roster), true);
        assert.equal(adapter.sim.getV2TowerRuntimes().length, 1);

        // 在炮塔射程内生成一个低血量普通敌人（槽位 slot-1 在 (330,72)，路径经过 (430,-90)→(0,-90)）
        adapter.spawnEnemy({ type: 'normal', delaySec: 0, index: 0, hpScale: 0.1 });
        let kills = 0;
        let lastKilledType = '';
        // 注意：适配器内部通过自身 EventBus 发出事件；这里直接由 adapter.bus 监听
        adapter.bus.on('enemyKilled', (type) => {
            kills += 1;
            lastKilledType = type;
        });
        void bus;
        let elapsed = 0;
        while (elapsed < 15 && adapter.getKills() === 0) {
            adapter.update(0.05);
            elapsed += 0.05;
        }
        assert.equal(adapter.getKills() >= 1, true, '射程内敌人应被炮塔击杀');
        assert.equal(kills, 1);
        assert.equal(lastKilledType, 'normal');
        assert.equal(adapter.getBattleGold() >= GameConfig.enemies.normal.gold, true);
        assert.equal(adapter.getDurationSec() > 0, true);
        // G4：level-01 的正式敌人生命缩放（V2BattleConfig.LEVEL_SCALES）
        assert.equal(config.enemyHpScale > 1, true);
        adapter.destroy();
    });

    it('漏怪与失败：敌人到达终点扣血，生命归零后 isLost 且不再推进', () => {
        const { adapter } = makeAdapter('level-01', { maxLives: 2 });
        adapter.spawnEnemy({ type: 'boss', delaySec: 0, index: 0, hpScale: 1000, speedScale: 10 });
        let steps = 0;
        while (steps < 2000 && !adapter.isLost()) {
            adapter.update(0.05);
            steps += 1;
        }
        assert.equal(adapter.isLost(), true);
        assert.equal(adapter.getLives(), 0);
        assert.equal(adapter.getLeaks(), 1);
        // 失败后 update 不再造成变化
        const before = adapter.getRenderState().enemies.length;
        adapter.update(1);
        assert.equal(adapter.getRenderState().enemies.length, before);
        adapter.destroy();
    });

    it('暂停/恢复与 destroy 后安全 no-op', () => {
        const { adapter } = makeAdapter('level-01');
        adapter.pause();
        assert.equal(adapter.isPaused(), true);
        adapter.spawnEnemy({ type: 'normal', delaySec: 0, index: 0 });
        const y0 = adapter.getRenderState().enemies[0].y;
        adapter.update(1);
        assert.equal(adapter.getRenderState().enemies[0].y, y0);
        adapter.resume();
        adapter.update(0.5);
        assert.equal(adapter.getRenderState().enemies[0].y !== y0, true);
        adapter.destroy();
        adapter.destroy();
        adapter.spawnEnemy({ type: 'normal', delaySec: 0, index: 0 });
        adapter.update(1);
        assert.equal(adapter.completeVictory(), false);
    });
});
