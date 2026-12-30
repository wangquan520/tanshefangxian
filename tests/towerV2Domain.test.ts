import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    TOWER_CONFIGS,
    TOWER_TYPE_IDS,
    type TowerTypeId,
} from '../assets/scripts/battle/TowerConfig';
import {
    TowerRoster,
    type TowerInstance,
} from '../assets/scripts/battle/TowerRoster';
import { TowerRecruitSystem } from '../assets/scripts/battle/TowerRecruitSystem';
import { TowerMergeSystem } from '../assets/scripts/battle/TowerMergeSystem';
import { createTowerRng, type TowerRng } from '../assets/scripts/battle/TowerRandom';
import { parseV2FeatureFlags } from '../assets/scripts/core/V2FeatureFlags';

const FIXED_SEED = 20261229;

function createRoster(energy = 1000): TowerRoster {
    return new TowerRoster({ initialEnergy: energy });
}

function createRecruitSystem(
    roster: TowerRoster,
    seed: number = FIXED_SEED,
    rng?: TowerRng,
): TowerRecruitSystem {
    return new TowerRecruitSystem(roster, seed, rng);
}

function recruitFirst(
    roster: TowerRoster,
    seed: number = FIXED_SEED,
    rng?: TowerRng,
    index = 0,
) {
    const system = createRecruitSystem(roster, seed, rng);
    const started = system.startRecruit();
    assert.equal(started.ok, true, started.message);
    assert.ok(started.offers);
    const chosen = system.chooseOffer(started.offers!, index);
    assert.equal(chosen.ok, true, chosen.message);
    assert.ok(chosen.tower);
    return { system, offers: started.offers!, tower: chosen.tower!, record: chosen.record! };
}

function constantRng(typeIndex = 0): TowerRng {
    return {
        next: () => typeIndex / TOWER_TYPE_IDS.length + 0.01,
        getState: () => 0,
    };
}

function snapshot(roster: TowerRoster) {
    return JSON.stringify(roster.getSnapshot());
}

describe('v2 炮塔领域层', () => {
    it('1. 固定种子下招募随机结果可复现', () => {
        const rosterA = createRoster();
        const rosterB = createRoster();
        const systemA = createRecruitSystem(rosterA, 777);
        const systemB = createRecruitSystem(rosterB, 777);

        const offersA = systemA.startRecruit().offers!;
        const offersB = systemB.startRecruit().offers!;

        assert.deepEqual(offersA.map((offer) => offer.typeId), offersB.map((offer) => offer.typeId));
        assert.deepEqual(offersA.map((offer) => offer.cost), offersB.map((offer) => offer.cost));
        assert.equal(systemA.getSeed(), 777);
        assert.equal(systemB.getSeed(), 777);

        const chosenA = systemA.chooseOffer(offersA, 1);
        const chosenB = systemB.chooseOffer(offersB, 1);
        assert.equal(chosenA.tower!.typeId, chosenB.tower!.typeId);
        assert.equal(chosenA.record!.selectedTypeId, chosenB.record!.selectedTypeId);
    });

    it('2. 能量充足和不足都有明确结果，不足时不扣费', () => {
        const rich = createRoster(100);
        const poor = createRoster(10);
        const richSystem = createRecruitSystem(rich);
        const poorSystem = createRecruitSystem(poor);

        assert.equal(richSystem.startRecruit().ok, true);
        const poorStart = poorSystem.startRecruit();
        assert.equal(poorStart.ok, false);
        assert.equal(poorStart.reason, 'insufficient-energy');
        assert.equal(poor.getEnergy(), 10);

        const offers = richSystem.startRecruit().offers!;
        poor.addEnergy(20);
        const choosePoor = poorSystem.chooseOffer(offers, 0);
        assert.equal(choosePoor.ok, true);
        assert.equal(poor.getEnergy(), 10);
    });

    it('3. 招募费用按所选炮塔类型正确扣除', () => {
        const roster = createRoster(100);
        const system = createRecruitSystem(roster, FIXED_SEED, constantRng(1));
        const start = system.startRecruit();
        assert.equal(start.ok, true);
        const selected = start.offers![0];
        assert.equal(selected.typeId, 'heavy');
        assert.equal(selected.cost, TOWER_CONFIGS.heavy.baseRecruitCost);

        const result = system.chooseOffer(start.offers!, 0);
        assert.equal(result.ok, true);
        assert.equal(roster.getEnergy(), 100 - TOWER_CONFIGS.heavy.baseRecruitCost);
    });

    it('4. 取消招募不扣费且记录取消状态', () => {
        const roster = createRoster(100);
        const system = createRecruitSystem(roster);
        const start = system.startRecruit();
        assert.equal(start.ok, true);

        const cancel = system.cancelRecruit(start.offers!);
        assert.equal(cancel.ok, true);
        assert.equal(roster.getEnergy(), 100);
        assert.equal(roster.listInventory().length, 0);
        assert.equal(cancel.record!.status, 'cancelled');
        assert.equal(cancel.record!.selectedIndex, null);
        assert.equal(cancel.record!.selectedTypeId, null);
        assert.equal(cancel.record!.cost, null);
    });

    it('5. 三选一选项均为有效类型和配置费用', () => {
        const roster = createRoster();
        const system = createRecruitSystem(roster);
        const offers = system.startRecruit().offers!;

        assert.equal(offers.length, 3);
        for (const offer of offers) {
            assert.ok(TOWER_TYPE_IDS.includes(offer.typeId));
            assert.equal(offer.cost, TOWER_CONFIGS[offer.typeId].baseRecruitCost);
            assert.match(offer.offerId, /^offer-\d{4}$/);
        }
    });

    it('6. 重复炮塔可以正常进入库存', () => {
        const roster = createRoster();
        const rng = constantRng(0);

        const first = recruitFirst(roster, FIXED_SEED, rng);
        const second = recruitFirst(roster, FIXED_SEED, rng);
        const third = recruitFirst(roster, FIXED_SEED, rng);

        assert.equal(first.tower.typeId, 'rapid');
        assert.equal(second.tower.typeId, 'rapid');
        assert.equal(third.tower.typeId, 'rapid');
        assert.equal(roster.listInventory().length, 3);
    });

    it('7. 炮塔 UID 全局唯一且销毁后不复用', () => {
        const roster = createRoster();
        const uids = new Set<string>();

        for (let i = 0; i < 10; i += 1) {
            const { tower } = recruitFirst(roster, FIXED_SEED, constantRng(i % TOWER_TYPE_IDS.length));
            assert.ok(!uids.has(tower.uid));
            uids.add(tower.uid);
        }

        const merge = new TowerMergeSystem(roster);
        const mergeA = roster.createTower('rapid', 1).tower!;
        const mergeB = roster.createTower('rapid', 1).tower!;
        const result = merge.merge(mergeA.uid, mergeB.uid);
        assert.equal(result.ok, true, result.message);
        assert.ok(!uids.has(result.newTower!.uid));
        assert.equal(roster.isTowerUidActive(mergeA.uid), false);
        assert.equal(roster.isTowerUidActive(mergeB.uid), false);

        const next = recruitFirst(roster, FIXED_SEED, constantRng(0));
        assert.ok(!uids.has(next.tower.uid));
        assert.notEqual(next.tower.uid, result.newTower!.uid);
    });

    it('8. 三个部署位可以占用、查询和释放', () => {
        const roster = createRoster();
        const towers = [0, 1, 2].map((index) => recruitFirst(roster, FIXED_SEED, constantRng(index)).tower);

        assert.equal(roster.getSlots().length, 3);
        assert.deepEqual(roster.getSlots().map((slot) => slot.slotId), ['slot-1', 'slot-2', 'slot-3']);

        for (let i = 0; i < 3; i += 1) {
            const deploy = roster.deployTower(towers[i].uid, `slot-${i + 1}`);
            assert.equal(deploy.ok, true, deploy.message);
            assert.equal(roster.getSlot(`slot-${i + 1}`)?.occupied, true);
        }

        assert.equal(roster.listDeployed().length, 3);
        assert.equal(roster.listInventory().length, 0);

        const retrieve = roster.retrieveTower(towers[1].uid);
        assert.equal(retrieve.ok, true);
        assert.equal(roster.getSlot('slot-2')?.occupied, false);
        assert.equal(roster.listInventory().length, 1);
        assert.equal(roster.listDeployed().length, 2);
    });

    it('9. 重复部署、占用槽位和部署不存在炮塔均被拒绝', () => {
        const roster = createRoster();
        const tower = recruitFirst(roster).tower;
        roster.deployTower(tower.uid, 'slot-1');

        const duplicateTower = roster.deployTower(tower.uid, 'slot-2');
        assert.equal(duplicateTower.ok, false);
        assert.equal(duplicateTower.reason, 'tower-already-deployed');

        const second = recruitFirst(roster, FIXED_SEED, constantRng(1)).tower;
        const occupied = roster.deployTower(second.uid, 'slot-1');
        assert.equal(occupied.ok, false);
        assert.equal(occupied.reason, 'slot-occupied');

        const missing = roster.deployTower('tower-9999', 'slot-2');
        assert.equal(missing.ok, false);
        assert.equal(missing.reason, 'tower-not-found');

        const retrieveMissing = roster.retrieveTower('tower-9999');
        assert.equal(retrieveMissing.ok, false);
    });

    it('10. 不同类型炮塔不能合成', () => {
        const roster = createRoster();
        const rapid = roster.createTower('rapid', 1).tower!;
        const heavy = roster.createTower('heavy', 1).tower!;
        const before = snapshot(roster);

        const result = new TowerMergeSystem(roster).merge(rapid.uid, heavy.uid);
        assert.equal(result.ok, false);
        assert.equal(result.reason, 'different-type');
        assert.equal(snapshot(roster), before);
        assert.equal(roster.isTowerUidActive(rapid.uid), true);
        assert.equal(roster.isTowerUidActive(heavy.uid), true);
    });

    it('11. 不同等级炮塔不能合成', () => {
        const roster = createRoster();
        const level1 = roster.createTower('rapid', 1).tower!;
        const level2 = roster.createTower('rapid', 2).tower!;
        const before = snapshot(roster);

        const result = new TowerMergeSystem(roster).merge(level1.uid, level2.uid);
        assert.equal(result.ok, false);
        assert.equal(result.reason, 'different-level');
        assert.equal(snapshot(roster), before);
    });

    it('12. Lv3 炮塔不能继续合成', () => {
        const roster = createRoster();
        const a = roster.createTower('scatter', 3).tower!;
        const b = roster.createTower('scatter', 3).tower!;
        const before = snapshot(roster);

        const result = new TowerMergeSystem(roster).merge(a.uid, b.uid);
        assert.equal(result.ok, false);
        assert.equal(result.reason, 'max-level');
        assert.equal(snapshot(roster), before);
    });

    it('13. 库存与已部署炮塔可以混合合成，并释放/继承槽位', () => {
        const roster = createRoster();
        const inventory = recruitFirst(roster, FIXED_SEED, constantRng(0)).tower;
        const deployed = recruitFirst(roster, FIXED_SEED, constantRng(0)).tower;
        assert.equal(roster.deployTower(deployed.uid, 'slot-2').ok, true);

        const merge = new TowerMergeSystem(roster);
        const result = merge.merge(inventory.uid, deployed.uid);
        assert.equal(result.ok, true, result.message);
        assert.equal(result.newTower!.level, 2);
        assert.equal(result.targetSlotId, 'slot-2');
        assert.deepEqual(result.freedSlotIds, []);

        assert.equal(roster.isTowerUidActive(inventory.uid), false);
        assert.equal(roster.isTowerUidActive(deployed.uid), false);
        assert.equal(roster.getSlot('slot-2')?.towerUid, result.newTower!.uid);
        assert.equal(roster.listInventory().length, 0);
        assert.equal(roster.listDeployed().length, 1);
        assert.deepEqual(result.newTower!.mergedFrom, [inventory.uid, deployed.uid]);
    });

    it('14. 所有合成失败均不改变原始数据', () => {
        const roster = createRoster();
        const rapid1 = roster.createTower('rapid', 1).tower!;
        const rapid2 = roster.createTower('rapid', 2).tower!;
        const heavy1 = roster.createTower('heavy', 1).tower!;
        roster.deployTower(rapid1.uid, 'slot-1');
        const before = snapshot(roster);

        const merge = new TowerMergeSystem(roster);
        assert.equal(merge.merge(rapid1.uid, rapid2.uid).ok, false);
        assert.equal(merge.merge(rapid1.uid, heavy1.uid).ok, false);
        assert.equal(merge.merge(rapid1.uid, rapid1.uid).ok, false);
        assert.equal(merge.merge('missing-a', 'missing-b').ok, false);

        assert.equal(snapshot(roster), before);
        assert.equal(roster.getSlot('slot-1')?.towerUid, rapid1.uid);
    });

    it('15. 合成后两个旧 UID 失效，新 UID 有效且等级提升', () => {
        const roster = createRoster();
        const a = roster.createTower('heavy', 1).tower!;
        const b = roster.createTower('heavy', 1).tower!;
        const result = new TowerMergeSystem(roster).merge(a.uid, b.uid);

        assert.equal(result.ok, true);
        assert.equal(result.newTower!.typeId, 'heavy');
        assert.equal(result.newTower!.level, 2);
        assert.equal(roster.getTower(a.uid), null);
        assert.equal(roster.getTower(b.uid), null);
        assert.equal(roster.isTowerUidActive(a.uid), false);
        assert.equal(roster.isTowerUidActive(b.uid), false);
        assert.ok(roster.getTower(result.newTower!.uid));
    });

    it('16. 固定种子下完整招募、部署和合成流程可复现', () => {
        function runFullFlow(seed: number) {
            const roster = createRoster(500);
            const system = createRecruitSystem(roster, seed);
            const recruited: TowerInstance[] = [];

            for (let i = 0; i < 4; i += 1) {
                const start = system.startRecruit();
                assert.equal(start.ok, true);
                const chosen = system.chooseOffer(start.offers!, 0);
                assert.equal(chosen.ok, true);
                recruited.push(chosen.tower!);
            }

            const byType = new Map<TowerTypeId, TowerInstance[]>();
            for (const tower of recruited) {
                const list = byType.get(tower.typeId) ?? [];
                list.push(tower);
                byType.set(tower.typeId, list);
            }
            const pair = [...byType.values()].find((list) => list.length >= 2)!;

            assert.equal(roster.deployTower(pair[0].uid, 'slot-1').ok, true);
            assert.equal(roster.deployTower(pair[1].uid, 'slot-2').ok, true);

            const merge = new TowerMergeSystem(roster);
            const result = merge.merge(pair[0].uid, pair[1].uid);
            assert.equal(result.ok, true, result.message);
            assert.equal(result.newTower!.level, 2);
            assert.equal(result.targetSlotId, 'slot-1');
            assert.deepEqual(result.freedSlotIds, ['slot-2']);

            return roster.getSnapshot();
        }

        assert.deepEqual(runFullFlow(424242), runFullFlow(424242));
    });

    it('额外：v2 开关默认关闭，显式参数才打开领域层', () => {
        assert.deepEqual(parseV2FeatureFlags(), { domain: false, battle: false, ui: false });
        const enabled = parseV2FeatureFlags({ search: '?v2=1' });
        assert.equal(enabled.domain, true);
        assert.equal(enabled.battle, false);
        assert.equal(enabled.ui, false);

        const all = parseV2FeatureFlags({
            search: '?v2=1&v2Battle=1&v2Ui=1',
        });
        assert.deepEqual(all, { domain: true, battle: true, ui: true });
    });
});
