import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { V2LevelUnlockSystem, levelIdOfOrder, orderOf } from '../../assets/scripts/v2/progression/V2LevelUnlockSystem';
import { V2_LEVEL_IDS, V2_LEVEL_THEMES } from '../../assets/scripts/v2/config/V2LevelConfig';

describe('v2 G1 V2LevelUnlockSystem', () => {
    it('第 1 关默认解锁，其余关卡随 unlockOrder 逐步解锁', () => {
        let unlocked = 1;
        const sys = new V2LevelUnlockSystem(() => unlocked);
        assert.equal(sys.getUnlockedLevelOrder(), 1);
        assert.equal(sys.getUnlockedLevel(), 'level-01');
        assert.equal(sys.isLevelUnlocked('level-01'), true);
        for (let order = 2; order <= 6; order++) {
            assert.equal(sys.isLevelUnlocked(V2_LEVEL_IDS[order - 1]), false);
        }

        unlocked = 3;
        assert.equal(sys.getUnlockedLevel(), 'level-03');
        assert.equal(sys.isLevelUnlocked('level-01'), true);
        assert.equal(sys.isLevelUnlocked('level-02'), true);
        assert.equal(sys.isLevelUnlocked('level-03'), true);
        assert.equal(sys.isLevelUnlocked('level-04'), false);
        assert.equal(sys.isLevelUnlocked('level-06'), false);

        unlocked = 6;
        assert.equal(sys.getUnlockedLevel(), 'level-06');
        for (const id of V2_LEVEL_IDS) {
            assert.equal(sys.isLevelUnlocked(id), true);
        }
    });

    it('非法 levelId / 非法 unlockOrder 安全处理', () => {
        const sys = new V2LevelUnlockSystem(() => 999);
        assert.equal(sys.getUnlockedLevelOrder(), 6);
        assert.equal(sys.isLevelUnlocked('level-07'), false);
        assert.equal(sys.isLevelUnlocked(''), false);
        assert.equal(sys.isLevelUnlocked('playtest'), false);

        const sysLow = new V2LevelUnlockSystem(() => 0);
        assert.equal(sysLow.getUnlockedLevelOrder(), 1);
        assert.equal(sysLow.isLevelUnlocked('level-01'), true);
        assert.equal(sysLow.isLevelUnlocked('level-02'), false);

        const sysNaN = new V2LevelUnlockSystem(() => NaN);
        assert.equal(sysNaN.getUnlockedLevelOrder(), 1);

        const sysNeg = new V2LevelUnlockSystem(() => -5);
        assert.equal(sysNeg.getUnlockedLevelOrder(), 1);
    });

    it('关卡 id 与序号互转', () => {
        assert.equal(V2_LEVEL_THEMES.length, 6);
        for (let order = 1; order <= 6; order++) {
            const id = levelIdOfOrder(order);
            assert.equal(id, V2_LEVEL_IDS[order - 1]);
            assert.equal(orderOf(id as string), order);
        }
        assert.equal(levelIdOfOrder(0), null);
        assert.equal(levelIdOfOrder(7), null);
        assert.equal(orderOf('bad'), null);
    });
});
