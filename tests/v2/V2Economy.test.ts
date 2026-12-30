import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { createMemoryStorage, SAVE_KEY } from '../../assets/scripts/progression/SaveManager';
import { V2AppRuntime } from '../../assets/scripts/v2/app/V2AppContext';
import { V2_SAVE_KEY } from '../../assets/scripts/v2/config/V2SaveSchema';

describe('v2 G1 经济一致性：首通奖励 → 永久成长闭环', () => {
    afterEach(() => {
        V2AppRuntime.resetForTests();
    });

    it('六关首通奖励合计 1090（G4 正式表 100/130/160/190/230/280）；可购买初始能量前 4 级', () => {
        const runtime = V2AppRuntime.createForTests({ storage: createMemoryStorage() });
        const { progression, upgradeSystem } = runtime;

        let expectedCoins = 0;
        const rewards = [100, 130, 160, 190, 230, 280];
        for (let i = 0; i < 6; i++) {
            const levelId = `level-0${i + 1}`;
            assert.equal(progression.isLevelUnlocked(levelId), true, `${levelId} 应已解锁`);
            // 通关（战斗中即时奖励 0）+ 领取首通奖励
            assert.equal(progression.completeLevel(levelId, 2, 0).ok, true);
            assert.equal(progression.claimFirstClearReward(levelId), true);
            expectedCoins += rewards[i];
            assert.equal(progression.getTotalCoins(), expectedCoins);
            assert.equal(progression.claimFirstClearReward(levelId), false, '重复领取必须失败');
            assert.equal(progression.getTotalCoins(), expectedCoins);
        }
        assert.equal(expectedCoins, 1090);

        // 用 1090 金币购买初始能量前 3 级（50+100+200=350），第 4 级 400 仍够，买 4 级花 750，剩 340
        let spent = 0;
        for (let i = 0; i < 4; i++) {
            const before = progression.getTotalCoins();
            const r = upgradeSystem.purchaseUpgrade('startingEnergy');
            assert.equal(r.ok, true);
            spent += r.spent;
            assert.equal(progression.getTotalCoins(), before - r.spent);
        }
        assert.equal(spent, 750);
        assert.equal(upgradeSystem.getUpgradeLevel('startingEnergy'), 4);
        assert.equal(progression.getTotalCoins(), 340);
        // 第 5 级 800 金币，340 不足
        const failed = upgradeSystem.purchaseUpgrade('startingEnergy');
        assert.equal(failed.ok, false);
        assert.equal(failed.reason, 'insufficient-coins');
        assert.equal(progression.getTotalCoins(), 340);
        assert.equal(upgradeSystem.getUpgradeLevel('startingEnergy'), 4);
    });

    it('同一金币不能重复消费：连续购买失败不扣款', () => {
        const runtime = V2AppRuntime.createForTests({ storage: createMemoryStorage() });
        runtime.progression.addCoinsForReward(60);
        const { upgradeSystem, progression } = runtime;
        // 60 只能买 towerDamage 第 1 级（60）；再买就失败
        assert.equal(upgradeSystem.purchaseUpgrade('towerDamage').ok, true);
        assert.equal(progression.getTotalCoins(), 0);
        for (let i = 0; i < 5; i++) {
            const r = upgradeSystem.purchaseUpgrade('towerDamage');
            assert.equal(r.ok, false);
            assert.equal(r.reason, 'insufficient-coins');
        }
        assert.equal(progression.getTotalCoins(), 0);
        assert.equal(upgradeSystem.getUpgradeLevel('towerDamage'), 1);
    });

    it('持久化后重启：金币、升级、解锁、星级、首通状态与 v1 存档一致', () => {
        const storage = createMemoryStorage();
        const v1Raw = JSON.stringify({ version: 1, gold: 42, clearedLevels: [1] });
        storage.setItem(SAVE_KEY, v1Raw);

        const first = V2AppRuntime.createForTests({ storage });
        first.progression.completeLevel('level-01', 3, 0);
        first.progression.claimFirstClearReward('level-01');
        first.upgradeSystem.purchaseUpgrade('baseHealth'); // 70
        assert.equal(first.progression.getTotalCoins(), 30);

        V2AppRuntime.resetForTests();
        const second = V2AppRuntime.createForTests({ storage });
        assert.equal(second.progression.getTotalCoins(), 30);
        assert.equal(second.upgradeSystem.getUpgradeLevel('baseHealth'), 1);
        assert.equal(second.progression.getLevelStars('level-01'), 3);
        assert.equal(second.progression.isLevelUnlocked('level-02'), true);
        assert.equal(second.progression.isFirstClearClaimed('level-01'), true);
        assert.equal(second.progression.claimFirstClearReward('level-01'), false);
        assert.equal(storage.getItem(SAVE_KEY), v1Raw);

        const saved = JSON.parse(storage.getItem(V2_SAVE_KEY) as string);
        assert.equal(saved.totalCoins, 30);
        assert.deepEqual(saved.upgrades, { startingEnergy: 0, towerDamage: 0, baseHealth: 1 });
        assert.equal(saved.unlockedLevel, 2);
    });

    it('损坏的 v2 存档不影响经济系统初始化，也不改写 v1', () => {
        const v1Raw = JSON.stringify({ version: 1, gold: 7 });
        const storage = createMemoryStorage({ [V2_SAVE_KEY]: '{bad', [SAVE_KEY]: v1Raw });
        const runtime = V2AppRuntime.createForTests({ storage });
        assert.equal(runtime.progression.getTotalCoins(), 0);
        assert.equal(runtime.upgradeSystem.purchaseUpgrade('startingEnergy').ok, false);
        assert.equal(storage.getItem(SAVE_KEY), v1Raw);
    });
});
