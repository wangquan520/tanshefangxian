import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { V2SaveAdapter } from '../../assets/scripts/v2/adapters/V2SaveAdapter';
import { createMemoryStorage } from '../../assets/scripts/progression/SaveManager';
import { V2_PERMANENT_UPGRADE_MAX_LEVEL } from '../../assets/scripts/v2/config/V2EconomyConfig';
import {
    V2_UPGRADE_COSTS,
    V2_UPGRADE_IDS,
    V2UpgradeSystem,
    getV2UpgradeCosts,
    getV2UpgradeEffectText,
    isV2UpgradeId,
} from '../../assets/scripts/v2/progression/V2UpgradeSystem';

function freshUpgradeSystem(coins = 0): { sys: V2UpgradeSystem; adapter: V2SaveAdapter } {
    const storage = createMemoryStorage();
    const adapter = new V2SaveAdapter(storage);
    if (coins > 0) {
        adapter.addCoins(coins);
    }
    return { sys: new V2UpgradeSystem(adapter), adapter };
}

describe('v2 G1 V2UpgradeSystem', () => {
    it('正式价格表：每项 5 级，总价 1550 / 1860 / 2170，合计 5580', () => {
        assert.equal(V2_PERMANENT_UPGRADE_MAX_LEVEL, 5);
        assert.deepEqual([...V2_UPGRADE_COSTS.startingEnergy], [50, 100, 200, 400, 800]);
        assert.deepEqual([...V2_UPGRADE_COSTS.towerDamage], [60, 120, 240, 480, 960]);
        assert.deepEqual([...V2_UPGRADE_COSTS.baseHealth], [70, 140, 280, 560, 1120]);
        const sum = (arr: readonly number[]): number => arr.reduce((a, b) => a + b, 0);
        assert.equal(sum(V2_UPGRADE_COSTS.startingEnergy), 1550);
        assert.equal(sum(V2_UPGRADE_COSTS.towerDamage), 1860);
        assert.equal(sum(V2_UPGRADE_COSTS.baseHealth), 2170);
        assert.equal(
            sum(V2_UPGRADE_COSTS.startingEnergy) + sum(V2_UPGRADE_COSTS.towerDamage) + sum(V2_UPGRADE_COSTS.baseHealth),
            5580,
        );
        assert.deepEqual(getV2UpgradeCosts('startingEnergy'), V2_UPGRADE_COSTS.startingEnergy);
        assert.equal(isV2UpgradeId('startingEnergy'), true);
        assert.equal(isV2UpgradeId('bad'), false);
        assert.equal(getV2UpgradeEffectText('startingEnergy', 2), '初始能量 140（+20）');
        assert.equal(getV2UpgradeEffectText('towerDamage', 3), '炮塔攻击 +15%');
        assert.equal(getV2UpgradeEffectText('baseHealth', 5), '基地生命 +5');
    });

    it('初始等级 0，价格/等级/可购买状态查询正确', () => {
        const { sys } = freshUpgradeSystem(0);
        for (const id of V2_UPGRADE_IDS) {
            assert.equal(sys.getUpgradeLevel(id), 0);
            assert.equal(sys.canUpgrade(id), false);
        }
        assert.equal(sys.getUpgradeCost('startingEnergy'), 50);
        assert.equal(sys.getUpgradeCost('towerDamage'), 60);
        assert.equal(sys.getUpgradeCost('baseHealth'), 70);
        assert.equal(sys.getUpgradeCost('bad'), null);
        assert.equal(sys.getUpgradeLevel('bad'), 0);
        assert.equal(sys.canUpgrade('bad'), false);
        const views = sys.getUpgradeViews();
        assert.equal(views.length, 3);
        assert.equal(views[0].nextCost, 50);
        assert.equal(views[0].maxed, false);
        assert.equal(views[1].name, '炮塔攻击');
    });

    it('金币不足不能购买，不扣币不升级', () => {
        const { sys, adapter } = freshUpgradeSystem(49);
        const result = sys.purchaseUpgrade('startingEnergy');
        assert.equal(result.ok, false);
        assert.equal(result.reason, 'insufficient-coins');
        assert.equal(result.level, 0);
        assert.equal(result.spent, 0);
        assert.equal(adapter.getData().totalCoins, 49);
        assert.equal(sys.getUpgradeLevel('startingEnergy'), 0);

        // 刚好够
        adapter.addCoins(1);
        const ok = sys.purchaseUpgrade('startingEnergy');
        assert.equal(ok.ok, true);
        assert.equal(ok.level, 1);
        assert.equal(ok.spent, 50);
        assert.equal(ok.coins, 0);
        assert.equal(sys.getUpgradeLevel('startingEnergy'), 1);
        assert.equal(sys.getUpgradeCost('startingEnergy'), 100);
    });

    it('满级后不允许继续购买（每种 5 级）', () => {
        // 给足全部满级所需金币 5580
        const { sys, adapter } = freshUpgradeSystem(5580);
        for (const id of V2_UPGRADE_IDS) {
            for (let i = 0; i < 5; i++) {
                const r = sys.purchaseUpgrade(id);
                assert.equal(r.ok, true, `${id} 第 ${i + 1} 级应能购买`);
                assert.equal(r.level, i + 1);
            }
            assert.equal(sys.getUpgradeLevel(id), 5);
            assert.equal(sys.getUpgradeCost(id), null);
            assert.equal(sys.canUpgrade(id), false);
            const blocked = sys.purchaseUpgrade(id);
            assert.equal(blocked.ok, false);
            assert.equal(blocked.reason, 'max-level');
            assert.equal(blocked.spent, 0);
            assert.equal(sys.getUpgradeLevel(id), 5);
        }
        assert.equal(adapter.getData().totalCoins, 0);

        const views = sys.getUpgradeViews();
        for (const v of views) {
            assert.equal(v.maxed, true);
            assert.equal(v.nextCost, null);
            assert.equal(v.affordable, false);
        }
    });

    it('非法 id 不扣款不改状态', () => {
        const { sys, adapter } = freshUpgradeSystem(100);
        const r = sys.purchaseUpgrade('unknown');
        assert.equal(r.ok, false);
        assert.equal(r.reason, 'invalid-id');
        assert.equal(adapter.getData().totalCoins, 100);
        assert.equal(r.spent, 0);
    });

    it('连续购买：等级与金币变化正确', () => {
        const { sys, adapter } = freshUpgradeSystem(1000);
        assert.equal(sys.purchaseUpgrade('towerDamage').coins, 940);
        assert.equal(sys.purchaseUpgrade('towerDamage').coins, 820);
        assert.equal(sys.purchaseUpgrade('baseHealth').coins, 750);
        assert.equal(sys.getUpgradeLevel('towerDamage'), 2);
        assert.equal(sys.getUpgradeLevel('baseHealth'), 1);
        assert.equal(adapter.getData().totalCoins, 750);
        assert.equal(sys.getUpgradeCost('towerDamage'), 240);
    });

    it('写入失败时扣款与升级整体回滚（事务原子性）', () => {
        const storage = createMemoryStorage();
        const adapter = new V2SaveAdapter(storage);
        adapter.addCoins(500);
        const sys = new V2UpgradeSystem(adapter);
        const originalSetItem = storage.setItem;
        storage.setItem = () => {
            throw new Error('disk full');
        };
        const r = sys.purchaseUpgrade('startingEnergy');
        assert.equal(r.ok, false);
        assert.equal(r.reason, 'save-failed');
        assert.equal(r.spent, 0);
        assert.equal(adapter.getData().totalCoins, 500);
        assert.equal(sys.getUpgradeLevel('startingEnergy'), 0);

        storage.setItem = originalSetItem;
        const ok = sys.purchaseUpgrade('startingEnergy');
        assert.equal(ok.ok, true);
        assert.equal(adapter.getData().totalCoins, 450);
        assert.equal(sys.getUpgradeLevel('startingEnergy'), 1);
    });
});
