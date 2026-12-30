/**
 * G5 T3 存档专项 + T5 生命周期/稳定性专项测试（纯 Node，无真实引擎依赖）。
 *
 * 覆盖：
 *  - 首次启动创建新存档；通关退出重进（金币/解锁/星级保持）；
 *  - 首通 / 三星 / Boss 首杀奖励不重复；
 *  - 旧 v2 存档（缺 G4 字段）读取与字段缺失兼容；
 *  - 损坏存档、读取抛错、写入失败（不产生重复奖励、失败回滚）；
 *  - v1 存档 tance_save_v1 完全不受影响；
 *  - 连续创建/销毁战斗控制器与视图，无节点/控制器残留；
 *  - 场景切换导航不重复创建运行时。
 */
import { installCcMock } from '../helpers/ccHook';
installCcMock();

import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { createMemoryStorage, SAVE_KEY, type StorageLike } from '../../assets/scripts/progression/SaveManager';

const { V2AppRuntime } = require('../../assets/scripts/v2/app/V2AppContext') as typeof import('../../assets/scripts/v2/app/V2AppContext');
const { V2SaveAdapter } = require('../../assets/scripts/v2/adapters/V2SaveAdapter') as typeof import('../../assets/scripts/v2/adapters/V2SaveAdapter');
const { V2_SAVE_KEY, createDefaultV2Save } = require('../../assets/scripts/v2/config/V2SaveSchema') as typeof import('../../assets/scripts/v2/config/V2SaveSchema');
const { V2BattleController } = require('../../assets/scripts/v2/battle/V2BattleController') as typeof import('../../assets/scripts/v2/battle/V2BattleController');
const { V2BattleState } = require('../../assets/scripts/v2/battle/V2BattleTypes') as typeof import('../../assets/scripts/v2/battle/V2BattleTypes');
const { settleBattleResult } = require('../../assets/scripts/v2/battle/V2BattleSettlement') as typeof import('../../assets/scripts/v2/battle/V2BattleSettlement');
const { createUINode } = require('../../assets/scripts/ui/uiWidgets') as typeof import('../../assets/scripts/ui/uiWidgets');
const { V2BattleView } = require('../../assets/scripts/v2/views/V2BattleView') as typeof import('../../assets/scripts/v2/views/V2BattleView');
const { V2SceneNavigator } = require('../../assets/scripts/v2/navigation/V2SceneNavigator') as typeof import('../../assets/scripts/v2/navigation/V2SceneNavigator');

function countByName(node: any, name: string): number {
    let n = node.name === name ? 1 : 0;
    for (const c of node.children || []) {
        n += countByName(c, name);
    }
    return n;
}

/** 可注入失败的存储（保留供后续测试扩展） */
function failingStorage(failOnWrite: boolean, initial?: Record<string, string>): StorageLike {
    const base = createMemoryStorage(initial);
    return {
        getItem: (k: string) => base.getItem(k),
        setItem: (k: string, v: string) => {
            if (failOnWrite) {
                throw new Error('simulated storage write failure');
            }
            base.setItem(k, v);
        },
        removeItem: (k: string) => base.removeItem?.(k),
    };
}
void failingStorage;

function settlementInput(overrides: Record<string, unknown> = {}) {
    return {
        levelId: 'level-01',
        levelOrder: 1,
        victory: true,
        waveCount: 8,
        stats: {
            kills: 40,
            leaks: 0,
            waveReached: 8,
            durationSec: 60,
            livesRemaining: 5,
            maxLives: 5,
            bossDefeated: true,
            battleGold: 120,
        },
        ...overrides,
    } as Parameters<typeof settleBattleResult>[0];
}

describe('v2 G5 T3 存档专项', () => {
    afterEach(() => {
        V2AppRuntime.resetForTests();
    });

    it('首次启动创建新存档；通关退出重进后金币/解锁/星级保持', () => {
        const storage = createMemoryStorage();
        const first = V2AppRuntime.createForTests({ storage });
        assert.deepEqual(first.save.getData(), createDefaultV2Save());

        first.progression.completeLevel('level-01', 3, 40);
        first.progression.claimFirstClearReward('level-01');
        assert.equal(first.progression.getTotalCoins(), 140);
        assert.equal(first.progression.getLevelStars('level-01'), 3);
        assert.equal(first.progression.isLevelUnlocked('level-02'), true);

        // 退出重进（同一存储新实例）
        V2AppRuntime.resetForTests();
        const second = V2AppRuntime.createForTests({ storage });
        assert.equal(second.progression.getTotalCoins(), 140);
        assert.equal(second.progression.getLevelStars('level-01'), 3);
        assert.equal(second.progression.isLevelUnlocked('level-02'), true);
        assert.equal(second.progression.getUnlockedLevelOrder(), 2);
        assert.equal(second.progression.isFirstClearClaimed('level-01'), true);
    });

    it('首通/三星/Boss 首杀奖励在存读与重复通关下不重复发放', () => {
        const storage = createMemoryStorage();
        const runtime = V2AppRuntime.createForTests({ storage });
        const opt = { progression: runtime.progression, save: runtime.save, levelConfig: { id: 'level-01', order: 1 } };

        const r1 = settleBattleResult(settlementInput(), opt);
        assert.equal(r1.rewardCoins, 190); // 重复 40 + 首通 100 + 三星 30 + Boss 首杀 20
        assert.equal(runtime.progression.getTotalCoins(), 190);

        // 重复通关：只发重复奖励 40
        const r2 = settleBattleResult(settlementInput(), opt);
        assert.equal(r2.rewardCoins, 40);
        assert.equal(runtime.progression.getTotalCoins(), 230);

        // 模拟重启后再通关：仍只发重复 40
        V2AppRuntime.resetForTests();
        const restarted = V2AppRuntime.createForTests({ storage });
        const opt2 = { progression: restarted.progression, save: restarted.save, levelConfig: { id: 'level-01', order: 1 } };
        const r3 = settleBattleResult(settlementInput(), opt2);
        assert.equal(r3.rewardCoins, 40);
        assert.equal(restarted.progression.getTotalCoins(), 270);
    });

    it('旧 v2 存档（无 G4 字段）可读取并补齐；字段缺失/非法值安全回退', () => {
        const oldSave = JSON.stringify({
            version: 1,
            unlockedLevel: 2,
            levelStars: { 'level-01': 2 },
            totalCoins: 60,
            upgrades: { startingEnergy: 1 },
            firstClearClaimed: ['level-01'],
            settings: { sound: false },
            tutorialDone: false,
            statistics: { totalWins: 2 },
        });
        const storage = createMemoryStorage({ [V2_SAVE_KEY]: oldSave });
        const adapter = new V2SaveAdapter(storage);
        const data = adapter.getData();
        assert.equal(data.totalCoins, 60);
        assert.equal(data.unlockedLevel, 2);
        assert.deepEqual(data.bossFirstKillClaimed, []);
        assert.deepEqual(data.threeStarBonusClaimed, []);
        assert.deepEqual(data.upgrades, { startingEnergy: 1, towerDamage: 0, baseHealth: 0 });
        assert.equal(data.settings.volume, 1);
        assert.equal(data.statistics.totalLosses, 0);
        assert.equal(data.statistics.totalBossKills, 0);
    });

    it('损坏存档/读取抛错时回退默认值，不抛异常', () => {
        const storage = createMemoryStorage({ [V2_SAVE_KEY]: '{broken' });
        const adapter = new V2SaveAdapter(storage);
        assert.deepEqual(adapter.getData(), createDefaultV2Save());

        const throwing: StorageLike = {
            getItem: () => {
                throw new Error('read boom');
            },
            setItem: () => {
                throw new Error('write boom');
            },
            removeItem: () => undefined,
        };
        const a2 = new V2SaveAdapter(throwing);
        assert.deepEqual(a2.getData(), createDefaultV2Save());
        assert.equal(a2.save(), false);
    });

    it('写入失败不产生重复奖励、事务整体回滚（结算 saved=false 且金币为 0）', () => {
        // 可切换写入失败的存储：初始可读默认值，save() 时抛错
        const base = createMemoryStorage();
        let failWrites = false;
        const storage: StorageLike = {
            getItem: (k: string) => base.getItem(k),
            setItem: (k: string, v: string) => {
                if (failWrites) {
                    throw new Error('simulated storage write failure');
                }
                base.setItem(k, v);
            },
            removeItem: (k: string) => base.removeItem?.(k),
        };
        const runtime = V2AppRuntime.createForTests({ storage });
        failWrites = true;
        const opt = { progression: runtime.progression, save: runtime.save, levelConfig: { id: 'level-01', order: 1 } };
        const r = settleBattleResult(settlementInput(), opt);
        assert.equal(r.saved, false);
        assert.equal(r.rewardCoins, 0);
        assert.equal(runtime.save.getData().totalCoins, 0);
        assert.equal(runtime.progression.getLevelStars('level-01'), 0);
        assert.equal(runtime.progression.isFirstClearClaimed('level-01'), false);
        assert.equal(runtime.progression.isBossFirstKillClaimed('level-01'), false);
        assert.equal(runtime.progression.isThreeStarBonusClaimed('level-01'), false);
        // 恢复写入后再结算可正常保存，且不会重复发放（此前失败未落盘）
        failWrites = false;
        const r2 = settleBattleResult(settlementInput(), opt);
        assert.equal(r2.saved, true);
        assert.equal(r2.rewardCoins, 190);
        assert.equal(runtime.save.getData().totalCoins, 190);
    });

    it('v1 存档 tance_save_v1 完全不受 v2 读写影响', () => {
        const v1Raw = JSON.stringify({
            version: 1,
            gold: 4321,
            clearedLevels: [1, 2, 3],
            upgrades: { attack: 2, fireSpeed: 1, life: 1 },
            totalKills: 99,
            bestLevel: 3,
            settings: { sound: false, vibrate: true },
            tutorialDone: true,
        });
        const storage = createMemoryStorage({ [SAVE_KEY]: v1Raw });
        const runtime = V2AppRuntime.createForTests({ storage });
        runtime.progression.completeLevel('level-01', 3, 100);
        runtime.progression.claimFirstClearReward('level-01');
        runtime.save.save();
        assert.equal(storage.getItem(SAVE_KEY), v1Raw);
        assert.notEqual(V2_SAVE_KEY, SAVE_KEY);
    });
});

describe('v2 G5 T5 生命周期与稳定性', () => {
    afterEach(() => {
        V2AppRuntime.resetForTests();
    });

    it('连续创建/销毁战斗视图无节点残留，控制器可安全重复销毁', () => {
        const storage = createMemoryStorage();
        const runtime = V2AppRuntime.createForTests({ storage });
        runtime.save.getData().unlockedLevel = 6;
        runtime.setRuntimeConfig({ mode: 'production', levelId: 'level-01', seed: 7 });

        for (let i = 0; i < 3; i += 1) {
            const root = createUINode('BattleParent', null, 960, 640, 0, 0);
            const view = new V2BattleView(root, { runtime, levelId: 'level-01', seed: 7 });
            assert.equal(countByName(root, 'V2BattleRoot'), 1);
            view.update(0.1);
            view.destroy();
            view.destroy(); // 幂等
            assert.equal(countByName(root, 'V2BattleRoot'), 0);
            assert.equal(view.getController().getSnapshot().state, 'PREPARING');
            root.destroy();
        }
        // 运行时单例不变，存档未被销毁流程破坏
        assert.equal(V2AppRuntime.getInstance(), runtime);
        assert.equal(runtime.save.getData().unlockedLevel, 6);
    });

    it('场景导航：连续进入关卡选择/战斗复用同一运行时，不重复实例化', () => {
        const storage = createMemoryStorage();
        const runtime = V2AppRuntime.createForTests({ storage });
        runtime.save.getData().unlockedLevel = 6;
        const nav = new V2SceneNavigator(runtime, { loadScene: (_name, cb) => cb?.(null) }, 11);
        nav.enterV2Main();
        nav.enterLevelSelect();
        nav.startBattle('level-02');
        assert.equal(V2AppRuntime.getInstance(), runtime);
        assert.equal(runtime.getRuntimeConfig().levelId, 'level-02');
        assert.equal(runtime.getRuntimeConfig().mode, 'production');
    });

    it('多波次战斗控制器反复创建/推进/销毁无泄漏且状态互不串扰', () => {
        const storage = createMemoryStorage();
        const runtime = V2AppRuntime.createForTests({ storage });
        for (let i = 0; i < 3; i += 1) {
            const ctrl = new V2BattleController({
                levelId: 'level-01',
                progression: runtime.progression,
                save: runtime.save,
                seed: 100 + i,
            });
            ctrl.update(0.05);
            assert.equal(ctrl.getState(), V2BattleState.PREPARING);
            ctrl.destroy();
            ctrl.destroy();
            assert.equal(ctrl.getSnapshot().state, V2BattleState.PREPARING);
            assert.equal(ctrl.getSnapshot().result, null);
        }
    });
});
