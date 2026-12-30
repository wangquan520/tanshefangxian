import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createMemoryStorage, SAVE_KEY } from '../../assets/scripts/progression/SaveManager';
import { V2SaveAdapter } from '../../assets/scripts/v2/adapters/V2SaveAdapter';
import { V2_SAVE_KEY, V2_SAVE_VERSION, createDefaultV2Save, sanitizeV2Save } from '../../assets/scripts/v2/config/V2SaveSchema';

describe('v2 G1 V2SaveAdapter 与持久化', () => {
    it('损坏/非法 v2 存档安全回退默认值', () => {
        const storage = createMemoryStorage({ [V2_SAVE_KEY]: '{broken json' });
        const adapter = new V2SaveAdapter(storage);
        assert.deepEqual(adapter.getData(), createDefaultV2Save());
        assert.equal(adapter.getVersion(), V2_SAVE_VERSION);

        storage.setItem(V2_SAVE_KEY, JSON.stringify({ unlockedLevel: 'x', totalCoins: 'not-a-number', upgrades: 'bad' }));
        const reloaded = adapter.load();
        assert.equal(reloaded.unlockedLevel, 1);
        assert.equal(reloaded.totalCoins, 0);
        assert.deepEqual(reloaded.upgrades, { startingEnergy: 0, towerDamage: 0, baseHealth: 0 });
    });

    it('读写与重启恢复：金币、星级、解锁、升级、首通、统计全部保留', () => {
        const storage = createMemoryStorage();
        const adapter = new V2SaveAdapter(storage);
        adapter.addCoins(300);
        adapter.spendCoins(50);
        adapter.setLevelStars('level-01', 3);
        adapter.unlockLevel(3);
        adapter.getData().upgrades.startingEnergy = 2;
        adapter.markFirstClearClaimed('level-01');
        adapter.recordWin();
        adapter.recordLoss();
        adapter.recordBossKill();
        assert.equal(adapter.save(), true);

        // 模拟重启：新实例从同一存储读取
        const restarted = new V2SaveAdapter(storage);
        assert.equal(restarted.getData().totalCoins, 250);
        assert.equal(restarted.getLevelStars('level-01'), 3);
        assert.equal(restarted.getData().unlockedLevel, 3);
        assert.equal(restarted.getData().upgrades.startingEnergy, 2);
        assert.deepEqual(restarted.getData().firstClearClaimed, ['level-01']);
        assert.deepEqual(restarted.getData().statistics, { totalWins: 1, totalLosses: 1, totalBossKills: 1 });
    });

    it('spendCoins 拒绝非法金额与超额扣款', () => {
        const adapter = new V2SaveAdapter(createMemoryStorage());
        assert.equal(adapter.spendCoins(10), false);
        adapter.addCoins(20);
        assert.equal(adapter.spendCoins(-5), false);
        assert.equal(adapter.spendCoins(1.5), false);
        assert.equal(adapter.spendCoins(21), false);
        assert.equal(adapter.getData().totalCoins, 20);
        assert.equal(adapter.spendCoins(20), true);
        assert.equal(adapter.getData().totalCoins, 0);
    });

    it('星级只升不降、解锁只增不减', () => {
        const adapter = new V2SaveAdapter(createMemoryStorage());
        assert.equal(adapter.setLevelStars('level-02', 2), 2);
        assert.equal(adapter.setLevelStars('level-02', 1), 2);
        assert.equal(adapter.getLevelStars('level-02'), 2);
        adapter.unlockLevel(4);
        adapter.unlockLevel(2);
        assert.equal(adapter.getData().unlockedLevel, 4);
    });

    it('v2 存档与 v1 存档完全隔离，不触碰 v1 数据', () => {
        const v1Raw = JSON.stringify({ version: 1, gold: 1234, clearedLevels: [1, 2], upgrades: { attack: 2, fireSpeed: 1, life: 1 } });
        const storage = createMemoryStorage({ [SAVE_KEY]: v1Raw });
        const adapter = new V2SaveAdapter(storage);
        adapter.addCoins(999);
        adapter.setLevelStars('level-01', 3);
        adapter.unlockLevel(2);
        adapter.save();
        assert.equal(storage.getItem(SAVE_KEY), v1Raw);
        assert.notEqual(V2_SAVE_KEY, SAVE_KEY);

        // v1 写入也不影响 v2
        storage.setItem(SAVE_KEY, JSON.stringify({ version: 1, gold: 1 }));
        const again = new V2SaveAdapter(storage);
        assert.equal(again.getData().totalCoins, 999);
    });

    it('sanitizeV2Save 对越界数据裁剪', () => {
        const fixed = sanitizeV2Save({
            unlockedLevel: 99,
            levelStars: { 'level-01': 3, 'level-02': 5, 'level-03': 0 },
            upgrades: { startingEnergy: 9, towerDamage: -3, baseHealth: 4 },
            totalCoins: 12.9,
        });
        assert.equal(fixed.unlockedLevel, 6);
        assert.deepEqual(fixed.levelStars, { 'level-01': 3 });
        assert.deepEqual(fixed.upgrades, { startingEnergy: 5, towerDamage: 0, baseHealth: 4 });
        assert.equal(fixed.totalCoins, 12);
    });
});
