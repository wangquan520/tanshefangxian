import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { V2PlaytestController } from '../assets/scripts/v2playtest/V2PlaytestController';
import { V2_PLAYTEST_ECONOMY } from '../assets/scripts/v2playtest/V2PlaytestEconomy';
import type { TowerTypeId } from '../assets/scripts/battle/TowerConfig';
import type { TowerFireProfileOverrides } from '../assets/scripts/battle/TowerFireProfile';

const ALWAYS_RAPID_RNG = {
    next: () => 0,
    getState: () => 0,
};

function sequenceRng(values: number[]) {
    let index = 0;
    return {
        next: () => values[index++ % values.length],
        getState: () => index,
    };
}

const STRONG_FIRE_OVERRIDES: TowerFireProfileOverrides = {
    rapid: {
        1: { damage: 1000, fireIntervalSec: 0.05, range: 500, projectileSpeed: 900 },
        2: { damage: 1000, fireIntervalSec: 0.05, range: 500, projectileSpeed: 900 },
        3: { damage: 1000, fireIntervalSec: 0.05, range: 500, projectileSpeed: 900 },
    },
    heavy: {
        1: { damage: 1000, fireIntervalSec: 0.05, range: 500, projectileSpeed: 900 },
        2: { damage: 1000, fireIntervalSec: 0.05, range: 500, projectileSpeed: 900 },
        3: { damage: 1000, fireIntervalSec: 0.05, range: 500, projectileSpeed: 900 },
    },
};

function recruitAndDeploy(
    controller: V2PlaytestController,
    slotId: string,
    typeId: TowerTypeId = 'rapid',
): string {
    const snapshotBefore = controller.getSnapshot();
    if (!snapshotBefore.offers.some((offer) => offer.typeId === typeId)) {
        controller.generateOffers();
    }
    const snapshot = controller.getSnapshot();
    const index = snapshot.offers.findIndex((offer) => offer.typeId === typeId);
    assert.ok(index >= 0, `应能招募 ${typeId}`);
    assert.equal(controller.chooseOffer(index), true);
    const pendingUid = controller.getSnapshot().pendingDeploymentUid;
    assert.ok(pendingUid, '招募后应有待部署炮塔');
    controller.handleSlotClick(slotId);
    const afterDeploy = controller.getSnapshot();
    assert.equal(afterDeploy.pendingDeploymentUid, null);
    assert.ok(afterDeploy.slots.find((slot) => slot.slotId === slotId)?.occupied);
    return pendingUid;
}

describe('F 阶段隔离可玩原型控制器', () => {
    it('只生成 rapid/heavy 选项，并在能量不足时拒绝招募', () => {
        const controller = new V2PlaytestController({
            initialEnergy: 10,
            rng: ALWAYS_RAPID_RNG,
        });

        const snapshot = controller.getSnapshot();
        assert.equal(snapshot.offers.length, 0);
        assert.equal(snapshot.canRecruit, false);
        assert.match(snapshot.message, /能量不足/);

        const poorController = new V2PlaytestController({
            initialEnergy: 120,
            rng: ALWAYS_RAPID_RNG,
        });
        const offers = poorController.getSnapshot().offers;
        assert.equal(offers.length, V2_PLAYTEST_ECONOMY.recruitOptionCount);
        assert.deepEqual(
            offers.every((offer) => offer.typeId === 'rapid' || offer.typeId === 'heavy'),
            true,
        );
        assert.equal(offers.some((offer) => offer.typeId === 'scatter'), false);
        controller.destroy();
        poorController.destroy();
    });

    it('招募、部署、合成、旧 UID 退休、新 UID 入槽和空位补招形成真实闭环', () => {
        const controller = new V2PlaytestController({ rng: ALWAYS_RAPID_RNG });

        const uidA = recruitAndDeploy(controller, 'slot-1', 'rapid');
        const uidB = recruitAndDeploy(controller, 'slot-2', 'rapid');
        const energyBeforeMerge = controller.getSnapshot().energy;

        controller.handleSlotClick('slot-1');
        controller.handleSlotClick('slot-2');
        const pending = controller.getSnapshot().mergeConfirm;
        assert.ok(pending, '两个同级同类型炮塔应出现合成确认');
        assert.equal(pending?.fromLevel, 1);
        assert.equal(pending?.toLevel, 2);
        assert.equal(pending?.cost, V2_PLAYTEST_ECONOMY.mergeCost);
        assert.deepEqual(pending?.freedSlotIds, ['slot-2']);

        assert.equal(controller.confirmMerge(), true);
        const afterMerge = controller.getSnapshot();
        assert.equal(afterMerge.energy, energyBeforeMerge - V2_PLAYTEST_ECONOMY.mergeCost);
        assert.equal(afterMerge.mergeConfirm, null);
        assert.equal(afterMerge.slots[0].occupied, true);
        assert.equal(afterMerge.slots[0].level, 2);
        assert.equal(afterMerge.slots[1].occupied, false);
        assert.equal(controller.getRoster().isTowerUidActive(uidA), false);
        assert.equal(controller.getRoster().isTowerUidActive(uidB), false);

        const runtimes = controller.getSimulation().getV2TowerRuntimes();
        assert.equal(runtimes.length, 1);
        assert.equal(runtimes[0].towerId, afterMerge.slots[0].uid);
        assert.equal(runtimes[0].level, 2);

        const uidC = recruitAndDeploy(controller, 'slot-2', 'rapid');
        assert.ok(uidC);
        assert.equal(controller.getSnapshot().slots[1].occupied, true);
        assert.equal(controller.getSimulation().getV2TowerRuntimes().length, 2);

        controller.destroy();
    });

    it('不同类型合成失败时不扣费、不改变槽位和 UID', () => {
        const controller = new V2PlaytestController({ rng: ALWAYS_RAPID_RNG });
        const rapidUid = recruitAndDeploy(controller, 'slot-1', 'rapid');

        // 直接构造一个已部署 heavy，用于验证合成系统的类型校验；不经过招募费用。
        const heavy = controller.getRoster().createTower('heavy', 1);
        assert.ok(heavy.ok && heavy.tower);
        assert.equal(controller.getRoster().deployTower(heavy.tower.uid, 'slot-2').ok, true);
        controller.syncTowers();

        const energyBefore = controller.getSnapshot().energy;
        controller.handleSlotClick('slot-1');
        controller.handleSlotClick('slot-2');

        const snapshot = controller.getSnapshot();
        assert.equal(snapshot.mergeConfirm, null);
        assert.match(snapshot.message, /相同类型/);
        assert.equal(snapshot.energy, energyBefore);
        assert.equal(controller.getRoster().isTowerUidActive(rapidUid), true);
        assert.equal(controller.getRoster().isTowerUidActive(heavy.tower.uid), true);
        assert.equal(snapshot.slots[0].level, 1);
        assert.equal(snapshot.slots[1].level, 1);

        controller.destroy();
    });

    it('能量不足时合成确认不可提交，且不产生扣费或状态变更', () => {
        const controller = new V2PlaytestController({
            initialEnergy: 40,
            mergeCost: 10,
            rng: ALWAYS_RAPID_RNG,
        });
        recruitAndDeploy(controller, 'slot-1', 'rapid');
        recruitAndDeploy(controller, 'slot-2', 'rapid');
        assert.equal(controller.getSnapshot().energy, 0);

        controller.handleSlotClick('slot-1');
        controller.handleSlotClick('slot-2');

        const snapshot = controller.getSnapshot();
        assert.equal(snapshot.mergeConfirm, null);
        assert.match(snapshot.message, /能量不足/);
        assert.equal(snapshot.energy, 0);
        assert.equal(snapshot.slots[0].occupied, true);
        assert.equal(snapshot.slots[1].occupied, true);

        controller.destroy();
    });

    it('刷新可用性由控制器统一判断：待部署/已有选项/满槽/能量不足/已结束', () => {
        const controller = new V2PlaytestController({ initialEnergy: 120, rng: ALWAYS_RAPID_RNG });
        // 已有默认三选一选项 → has-offers
        let snapshot = controller.getSnapshot();
        assert.equal(snapshot.canRefreshOffers, false);
        assert.equal(snapshot.refreshBlockReason, 'has-offers');
        assert.equal(controller.generateOffers(), false);

        // 招募后待部署 → pending-deployment
        assert.equal(controller.chooseOffer(0), true);
        snapshot = controller.getSnapshot();
        assert.equal(snapshot.canRefreshOffers, false);
        assert.equal(snapshot.refreshBlockReason, 'pending-deployment');
        assert.equal(controller.generateOffers(), false);

        // 部署两座 rapid 填满 3 个槽位之前还有空位；这里直接构造填满 3 槽
        controller.handleSlotClick('slot-1');
        assert.equal(controller.getSnapshot().canRefreshOffers, true);
        assert.equal(controller.getSnapshot().refreshBlockReason, null);
        // 生成新选项 → has-offers
        assert.equal(controller.generateOffers(), true);
        assert.equal(controller.getSnapshot().refreshBlockReason, 'has-offers');
        assert.equal(controller.chooseOffer(0), true);
        controller.handleSlotClick('slot-2');
        assert.equal(controller.generateOffers(), true);
        assert.equal(controller.chooseOffer(0), true);
        controller.handleSlotClick('slot-3');
        snapshot = controller.getSnapshot();
        assert.equal(snapshot.deployedCount, 3);
        assert.equal(snapshot.canRefreshOffers, false);
        assert.equal(snapshot.refreshBlockReason, 'slots-full');
        assert.equal(controller.generateOffers(), false);
        assert.match(controller.getSnapshot().message, /部署位已满/);
        controller.destroy();

        // 能量不足 → insufficient-energy，且带缺口
        const zero = new V2PlaytestController({
            initialEnergy: 20,
            rng: ALWAYS_RAPID_RNG,
            offerRng: ALWAYS_RAPID_RNG,
        });
        assert.equal(zero.chooseOffer(0), true);
        zero.handleSlotClick('slot-1'); // 能量 0，slot-1 占用，还有空槽
        const z = zero.getSnapshot();
        assert.equal(z.energy, 0);
        assert.equal(z.canRefreshOffers, false);
        assert.equal(z.refreshBlockReason, 'insufficient-energy');
        assert.equal(z.refreshEnergyShortfall, 20);
        assert.equal(zero.generateOffers(), false);
        assert.match(zero.getSnapshot().message, /能量不足/);
        zero.destroy();
    });

    it('生命归零时进入失败结算并停止生成敌人和攻击', () => {
        const zeroDamageOverrides: TowerFireProfileOverrides = {
            rapid: { 1: { damage: 0 }, 2: { damage: 0 }, 3: { damage: 0 } },
            heavy: { 1: { damage: 0 }, 2: { damage: 0 }, 3: { damage: 0 } },
        };
        const controller = new V2PlaytestController({
            initialEnergy: 120,
            rng: ALWAYS_RAPID_RNG,
            offerRng: ALWAYS_RAPID_RNG,
            profileOverrides: zeroDamageOverrides,
        });
        recruitAndDeploy(controller, 'slot-1', 'rapid');
        assert.equal(controller.startNextWave(), true);

        let guard = 0;
        while (controller.getSnapshot().phase === 'running' && guard < 40000) {
            controller.update(0.05);
            guard += 1;
        }
        const snapshot = controller.getSnapshot();
        assert.equal(snapshot.phase, 'lost');
        assert.equal(snapshot.lives, 0);
        assert.ok(snapshot.leaks >= snapshot.maxLives, '至少漏掉等于初始生命的敌人数');
        assert.equal(controller.getSimulation().status, 'lost');
        assert.match(snapshot.message, /失败/);
        // 失败后不能再开始下一波/招募/合成
        assert.equal(controller.startNextWave(), false);
        assert.equal(controller.generateOffers(), false);
        assert.equal(snapshot.canStartNextWave, false);
        // 继续推进不会产生更多击杀或敌人
        const leaksAtLost = snapshot.leaks;
        for (let i = 0; i < 100; i += 1) {
            controller.update(0.05);
        }
        assert.equal(controller.getSnapshot().leaks, leaksAtLost);
        controller.destroy();
    });

    it('固定短局可以推进出生、攻击、漏怪结算、波次收入和最终胜利', () => {
        const controller = new V2PlaytestController({
            rng: sequenceRng([0, 0, 0, 0.99, 0.99, 0.99]),
            offerRng: sequenceRng([0, 0, 0, 0.99, 0.99, 0.99]),
            profileOverrides: STRONG_FIRE_OVERRIDES,
        });
        recruitAndDeploy(controller, 'slot-1', 'rapid');
        recruitAndDeploy(controller, 'slot-2', 'heavy');

        assert.equal(controller.startNextWave(), true);
        let guard = 0;
        while (controller.getSnapshot().phase === 'running' && guard < 20000) {
            controller.update(0.05);
            guard += 1;
        }

        let snapshot = controller.getSnapshot();
        assert.equal(snapshot.phase, 'wave_cleared');
        assert.equal(snapshot.waveIndex, 1);
        assert.ok(snapshot.kills > 0);
        assert.equal(snapshot.lives, snapshot.maxLives);
        const energyAfterFirst = snapshot.energy;

        for (let wave = 2; wave <= V2_PLAYTEST_ECONOMY.waveCount; wave += 1) {
            assert.equal(controller.startNextWave(), true);
            guard = 0;
            while (controller.getSnapshot().phase === 'running' && guard < 20000) {
                controller.update(0.05);
                guard += 1;
            }
            snapshot = controller.getSnapshot();
            if (wave < V2_PLAYTEST_ECONOMY.waveCount) {
                assert.equal(snapshot.phase, 'wave_cleared');
            }
        }

        assert.equal(snapshot.phase, 'won');
        assert.equal(snapshot.waveIndex, V2_PLAYTEST_ECONOMY.waveCount);
        assert.equal(snapshot.lives, snapshot.maxLives);
        assert.ok(snapshot.energy > energyAfterFirst);
        assert.equal(controller.getSimulation().status, 'won');

        controller.destroy();
    });
});
