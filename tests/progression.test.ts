/**
 * 局外成长测试：SaveManager（存档读写/校验/金币/解锁/升级持久化）+ UpgradeManager（规则/价格/派生数值）
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    SAVE_KEY,
    SAVE_VERSION,
    SaveManager,
    createDefaultSave,
    createMemoryStorage,
    sanitizeSave,
    type SaveData,
    type StorageLike,
} from '../assets/scripts/progression/SaveManager';
import {
    MIN_FIRE_INTERVAL,
    UPGRADE_DEFS,
    UPGRADE_IDS,
    applyUpgrades,
    applyUpgradesToConfig,
    getDefaultBaseStats,
    getMaxLevel,
    getUpgradeCost,
    getUpgradeDef,
    isUpgradeId,
    tryUpgrade,
} from '../assets/scripts/progression/UpgradeManager';
import { GameConfig } from '../assets/scripts/core/ConfigManager';

/** 预先写入指定文本的存储，便于测试损坏 JSON */
function storageWithText(text: string): StorageLike {
    return createMemoryStorage({ [SAVE_KEY]: text });
}

describe('SaveManager 读写（内存 Storage）', () => {
    it('空存储首次 load 返回默认存档并已落盘 key 正确', () => {
        const storage = createMemoryStorage();
        const mgr = new SaveManager(storage);
        const data = mgr.load();
        assert.deepEqual(data, createDefaultSave());
        assert.equal(data.version, SAVE_VERSION);
        assert.equal(data.gold, 0);
        assert.deepEqual(data.clearedLevels, []);
        assert.deepEqual(data.upgrades, { attack: 0, fireSpeed: 0, life: 0 });
        assert.equal(data.totalKills, 0);
        assert.equal(data.bestLevel, 1);
        // 存储 key 统一为 tance_save_v1
        assert.equal(SAVE_KEY, 'tance_save_v1');

        // save 后可被另一个实例读出
        data.gold = 77;
        assert.equal(mgr.save(), true);
        const mgr2 = new SaveManager(storage);
        assert.equal(mgr2.load().gold, 77);
        const raw = storage.getItem(SAVE_KEY);
        assert.ok(raw && raw.includes('"gold":77'));
    });

    it('getData 在未 load 时自动加载；addGold / spendGold 修改内存，save 后持久化', () => {
        const storage = createMemoryStorage();
        const mgr = new SaveManager(storage);
        assert.equal(mgr.getData().gold, 0);
        assert.equal(mgr.addGold(100), 100);
        assert.equal(mgr.addGold(25), 125);
        assert.equal(mgr.spendGold(50), true);
        assert.equal(mgr.getData().gold, 75);
        // 未 save 前新实例读不到
        assert.equal(new SaveManager(storage).load().gold, 0);
        mgr.save();
        assert.equal(new SaveManager(storage).load().gold, 75);
    });

    it('addGold 负数/非数忽略，结果不为负；spendGold 不足或负数返回 false 不扣款', () => {
        const mgr = new SaveManager(createMemoryStorage());
        assert.equal(mgr.addGold(-50), 0);
        assert.equal(mgr.addGold(NaN), 0);
        assert.equal(mgr.addGold(30), 30);
        assert.equal(mgr.spendGold(31), false);
        assert.equal(mgr.getData().gold, 30);
        assert.equal(mgr.spendGold(-5), false);
        assert.equal(mgr.getData().gold, 30);
        assert.equal(mgr.spendGold(30), true);
        assert.equal(mgr.getData().gold, 0);
        assert.equal(mgr.spendGold(1), false);
        // 浮点/小数金额向下取整
        mgr.addGold(10.9);
        assert.equal(mgr.getData().gold, 10);
        assert.equal(mgr.spendGold(3.7), true);
        assert.equal(mgr.getData().gold, 7);
    });

    it('reset 恢复默认并清空存储', () => {
        const storage = createMemoryStorage();
        const mgr = new SaveManager(storage);
        mgr.addGold(500);
        mgr.markLevelCleared(2);
        mgr.save();
        const reset = mgr.reset();
        assert.deepEqual(reset, createDefaultSave());
        assert.equal(storage.getItem(SAVE_KEY), null);
        assert.equal(new SaveManager(storage).load().gold, 0);
    });

    it('markLevelCleared：记录去重升序、更新 bestLevel、非法关卡忽略', () => {
        const mgr = new SaveManager(createMemoryStorage());
        assert.equal(mgr.markLevelCleared(1), true);
        assert.equal(mgr.markLevelCleared(1), false, '重复通关返回 false');
        assert.equal(mgr.markLevelCleared(3), true);
        assert.equal(mgr.markLevelCleared(2), true);
        assert.equal(mgr.markLevelCleared(0), false);
        assert.equal(mgr.markLevelCleared(6), false);
        assert.equal(mgr.markLevelCleared(1.5), false);
        const data = mgr.getData();
        assert.deepEqual(data.clearedLevels, [1, 2, 3]);
        assert.equal(data.bestLevel, 4, '通关第 3 关后到达第 4 关');
        mgr.markLevelCleared(5);
        assert.equal(data.bestLevel, 5, 'bestLevel 不超过 5');
    });

    it('addKills 累加非负整数，setUpgradeLevel clamp 到等级上限', () => {
        const mgr = new SaveManager(createMemoryStorage());
        assert.equal(mgr.addKills(3), 3);
        assert.equal(mgr.addKills(2.9), 5);
        assert.equal(mgr.addKills(-10), 5);
        assert.equal(mgr.setUpgradeLevel('attack', 99), 5);
        assert.equal(mgr.setUpgradeLevel('life', -3), 0);
        assert.equal(mgr.setUpgradeLevel('fireSpeed', 2), 2);
        assert.equal(mgr.getUpgradeLevel('fireSpeed'), 2);
    });

    it('原型键 id（toString / constructor / __proto__）不会污染 upgrades，也不会抛错', () => {
        const mgr = new SaveManager(createMemoryStorage());
        for (const bad of ['toString', 'constructor', 'hasOwnProperty', '__proto__', 'valueOf']) {
            assert.doesNotThrow(() => mgr.getUpgradeLevel(bad));
            assert.equal(mgr.getUpgradeLevel(bad), 0, `getUpgradeLevel(${bad}) 应返回 0`);
            assert.doesNotThrow(() => mgr.setUpgradeLevel(bad, 1));
            assert.equal(mgr.setUpgradeLevel(bad, 1), 0, `setUpgradeLevel(${bad}) 应被忽略`);
            const r = mgr.upgrade(bad);
            assert.equal(r.ok, false);
            assert.equal(r.reason, 'unknown_id');
        }
        const data = mgr.load();
        assert.deepEqual(Object.keys(data.upgrades).sort(), ['attack', 'fireSpeed', 'life']);
        assert.equal((data.upgrades as unknown as Record<string, unknown>).toString, Object.prototype.toString, '未写入 toString 自有属性');
        assert.equal(Object.getPrototypeOf(data.upgrades), Object.prototype, '原型未被改动');
        assert.equal(({} as Record<string, unknown>).polluted, undefined, '未发生原型污染');
        // 合法 id 仍正常
        assert.equal(mgr.setUpgradeLevel('attack', 3), 3);
        assert.equal(mgr.getUpgradeLevel('attack'), 3);
    });

    it('markLevelCleared 后 save() 正确落盘（clearedLevels / bestLevel 可被新实例读回）', () => {
        const storage = createMemoryStorage();
        const mgr = new SaveManager(storage);
        mgr.markLevelCleared(1);
        mgr.markLevelCleared(2);
        assert.equal(mgr.save(), true);
        const raw = storage.getItem(SAVE_KEY);
        assert.ok(raw);
        const parsed = JSON.parse(raw) as { clearedLevels: number[]; bestLevel: number };
        assert.deepEqual(parsed.clearedLevels, [1, 2]);
        assert.equal(parsed.bestLevel, 3);

        const reloaded = new SaveManager(storage).load();
        assert.deepEqual(reloaded.clearedLevels, [1, 2]);
        assert.equal(reloaded.bestLevel, 3);
    });
});

describe('SaveManager 损坏数据回退与校验', () => {
    it('损坏 JSON 回退默认存档，不抛异常', () => {
        const storage = storageWithText('{ not valid json !!!');
        const mgr = new SaveManager(storage);
        assert.doesNotThrow(() => mgr.load());
        assert.deepEqual(mgr.load(), createDefaultSave());
    });

    it('存储读/写抛异常时不崩溃，回退默认/返回 false', () => {
        const throwing: StorageLike = {
            getItem(): string | null {
                throw new Error('storage unavailable');
            },
            setItem(): void {
                throw new Error('quota exceeded');
            },
        };
        const originalError = console.error;
        const originalWarn = console.warn;
        console.error = (): void => undefined;
        console.warn = (): void => undefined;
        try {
            const mgr = new SaveManager(throwing);
            assert.deepEqual(mgr.load(), createDefaultSave());
            assert.equal(mgr.save(), false);
        } finally {
            console.error = originalError;
            console.warn = originalWarn;
        }
    });

    it('字段缺失时用默认值补齐；部分字段合法则保留', () => {
        const raw = JSON.stringify({ gold: 120, clearedLevels: [1, 2] });
        const data = new SaveManager(storageWithText(raw)).load();
        assert.equal(data.gold, 120);
        assert.deepEqual(data.clearedLevels, [1, 2]);
        assert.deepEqual(data.upgrades, { attack: 0, fireSpeed: 0, life: 0 });
        assert.equal(data.totalKills, 0);
        assert.equal(data.bestLevel, 1);
        assert.deepEqual(data.settings, { sound: true, vibrate: true });
        assert.equal(data.version, SAVE_VERSION);
    });

    it('非法字段被校验/clamp：非数组/越界关卡/负金币/超上限升级/类型错误', () => {
        const raw = JSON.stringify({
            version: 999,
            clearedLevels: [0, 1, 1, 2, 9, '3', 2.5, null, 'x'],
            gold: -50,
            upgrades: { attack: 99, fireSpeed: -3, life: 1.9, hack: 100 },
            totalKills: 'abc',
            bestLevel: 100,
            settings: { sound: 'yes', vibrate: false },
        });
        const data = sanitizeSave(JSON.parse(raw));
        assert.equal(data.version, SAVE_VERSION);
        assert.deepEqual(data.clearedLevels, [1, 2, 3], '只保留 1..5 整数并去重升序');
        assert.equal(data.gold, 0, '负金币 clamp 到 0');
        assert.deepEqual(data.upgrades, { attack: 5, fireSpeed: 0, life: 1 });
        assert.equal(data.totalKills, 0);
        assert.equal(data.bestLevel, 5);
        assert.deepEqual(data.settings, { sound: true, vibrate: false }, '非 boolean 回退默认');
    });

    it('非对象根值（null / 数组 / 字符串 / 数字）回退默认', () => {
        for (const text of ['null', '[]', '[1,2,3]', '"hello"', '42', 'true', '']) {
            const data = new SaveManager(storageWithText(text)).load();
            assert.deepEqual(data, createDefaultSave(), `输入 ${text} 应回退默认`);
        }
    });

    it('boolean / 数组等非数字不被强转：true 不会变成 1，[2] 不会变成 2', () => {
        const raw = JSON.stringify({
            gold: true,
            totalKills: false,
            bestLevel: true,
            clearedLevels: [true, false, [2], ['3'], '4', '0', '6', '2.5', '', '  ', null, {}],
            upgrades: { attack: true, fireSpeed: [2], life: '2' },
        });
        const data = sanitizeSave(JSON.parse(raw));
        assert.equal(data.gold, 0, 'gold:true 应回退 0');
        assert.equal(data.totalKills, 0, 'totalKills:false 应回退 0');
        assert.equal(data.bestLevel, 1, 'bestLevel:true 应回退 1');
        // 只接受 number 与数字字符串；true/false/[2]/['3']/null/{} 全部丢弃
        assert.deepEqual(data.clearedLevels, [4]);
        // upgrades 只接受 number；boolean / 数组 / 字符串回退 0
        assert.deepEqual(data.upgrades, { attack: 0, fireSpeed: 0, life: 0 });
    });
});

describe('UpgradeManager 规则与价格', () => {
    it('第一版开放 3 项升级，定义与 sign.md 5.1 一致', () => {
        assert.deepEqual([...UPGRADE_IDS], ['attack', 'fireSpeed', 'life']);
        assert.deepEqual(Object.keys(UPGRADE_DEFS).sort(), ['attack', 'fireSpeed', 'life']);
        assert.deepEqual([...UPGRADE_DEFS.attack.costs], [50, 100, 200, 400, 800]);
        assert.deepEqual([...UPGRADE_DEFS.fireSpeed.costs], [50, 100, 200, 400, 800]);
        assert.deepEqual([...UPGRADE_DEFS.life.costs], [60, 150, 350]);
        assert.deepEqual(UPGRADE_DEFS.attack.costs.length, UPGRADE_DEFS.attack.maxLevel);
        assert.deepEqual(UPGRADE_DEFS.fireSpeed.costs.length, UPGRADE_DEFS.fireSpeed.maxLevel);
        assert.deepEqual(UPGRADE_DEFS.life.costs.length, UPGRADE_DEFS.life.maxLevel);
        assert.equal(getMaxLevel('attack'), 5);
        assert.equal(getMaxLevel('fireSpeed'), 5);
        assert.equal(getMaxLevel('life'), 3);
        assert.equal(getMaxLevel('unknown'), 0);
        assert.equal(getUpgradeDef('unknown'), undefined);
    });

    it('getUpgradeCost 逐级价格正确，满级/未知/非法等级返回 null', () => {
        for (let lv = 0; lv < 5; lv++) {
            assert.equal(getUpgradeCost('attack', lv), [50, 100, 200, 400, 800][lv]);
            assert.equal(getUpgradeCost('fireSpeed', lv), [50, 100, 200, 400, 800][lv]);
        }
        assert.equal(getUpgradeCost('life', 0), 60);
        assert.equal(getUpgradeCost('life', 1), 150);
        assert.equal(getUpgradeCost('life', 2), 350);
        assert.equal(getUpgradeCost('attack', 5), null, '满级返回 null');
        assert.equal(getUpgradeCost('life', 3), null);
        assert.equal(getUpgradeCost('attack', -1), null);
        assert.equal(getUpgradeCost('attack', 1.9), 100, '小数等级向下取整');
        assert.equal(getUpgradeCost('attack', NaN), null);
        assert.equal(getUpgradeCost('unknown', 0), null);
    });

    it('applyUpgrades：默认基础值（无升级）与 GameConfig 一致', () => {
        const base = getDefaultBaseStats();
        const d = applyUpgrades(base, { attack: 0, fireSpeed: 0, life: 0 });
        assert.deepEqual(d, { attack: 10, fireInterval: 0.8, life: 5 });
        assert.deepEqual(applyUpgradesToConfig({}), d);
    });

    it('applyUpgrades：攻击每级 +2（保留一位小数），生命每级 +1，间隔每级 -4%（保留三位小数）', () => {
        // 攻击
        assert.equal(applyUpgradesToConfig({ attack: 1 }).attack, 12);
        assert.equal(applyUpgradesToConfig({ attack: 5 }).attack, 20);
        // 间隔：0.8 * (1 - 0.04 * lv)
        assert.equal(applyUpgradesToConfig({ fireSpeed: 1 }).fireInterval, 0.768);
        assert.equal(applyUpgradesToConfig({ fireSpeed: 2 }).fireInterval, 0.736);
        assert.equal(applyUpgradesToConfig({ fireSpeed: 3 }).fireInterval, 0.704);
        assert.equal(applyUpgradesToConfig({ fireSpeed: 5 }).fireInterval, 0.64);
        // 生命
        assert.equal(applyUpgradesToConfig({ life: 1 }).life, 6);
        assert.equal(applyUpgradesToConfig({ life: 3 }).life, 8);
    });

    it('applyUpgrades：全满级组合 + 等级越界 clamp + 非法值按 0', () => {
        const all = applyUpgradesToConfig({ attack: 5, fireSpeed: 5, life: 3 });
        assert.deepEqual(all, { attack: 20, fireInterval: 0.64, life: 8 });
        // 超出上限按上限
        assert.deepEqual(applyUpgradesToConfig({ attack: 99, fireSpeed: 99, life: 99 }), all);
        // 负数 / NaN / 小数
        const weird = applyUpgradesToConfig({ attack: -5, fireSpeed: NaN, life: 2.9 });
        assert.equal(weird.attack, 10);
        assert.equal(weird.fireInterval, 0.8);
        assert.equal(weird.life, 7);
    });

    it('applyUpgrades：fireInterval 保底 0.2s（自定义基础间隔很小/为 0 时不越界）', () => {
        const tiny = applyUpgrades({ attack: 10, fireInterval: 0.2, baseLife: 5 }, { fireSpeed: 5 });
        assert.equal(tiny.fireInterval, MIN_FIRE_INTERVAL);
        assert.equal(tiny.fireInterval, 0.2);
        const zero = applyUpgrades({ attack: 10, fireInterval: 0.05, baseLife: 5 }, { fireSpeed: 3 });
        assert.equal(zero.fireInterval, 0.2);
    });

    it('getDefaultBaseStats 直接取自 GameConfig', () => {
        const base = getDefaultBaseStats();
        assert.equal(base.attack, GameConfig.tower.baseAttack);
        assert.equal(base.fireInterval, GameConfig.tower.fireInterval);
        assert.equal(base.baseLife, GameConfig.defense.baseLife);
    });

    it('applyUpgrades 省略 baseStats 时使用 GameConfig 默认基础值', () => {
        assert.deepEqual(applyUpgrades(undefined, { attack: 1, fireSpeed: 1, life: 1 }), {
            attack: 12,
            fireInterval: 0.768,
            life: 6,
        });
        assert.deepEqual(applyUpgrades(), { attack: 10, fireInterval: 0.8, life: 5 });
    });

    it('UPGRADE_DEFS 及其 costs 已深冻结', () => {
        assert.ok(Object.isFrozen(UPGRADE_DEFS));
        for (const id of UPGRADE_IDS) {
            assert.ok(Object.isFrozen(UPGRADE_DEFS[id]), `${id} 定义应冻结`);
            assert.ok(Object.isFrozen(UPGRADE_DEFS[id].costs), `${id}.costs 应冻结`);
        }
        assert.throws(() => {
            (UPGRADE_DEFS.attack.costs as number[])[0] = 1;
        }, TypeError);
        assert.throws(() => {
            (UPGRADE_DEFS.attack as { maxLevel: number }).maxLevel = 99;
        }, TypeError);
    });

    it('原型键 id 对 getUpgradeDef / getMaxLevel / getUpgradeCost / isUpgradeId 不抛错且视为未知', () => {
        for (const bad of ['toString', 'constructor', '__proto__', 'hasOwnProperty', 'valueOf']) {
            assert.equal(isUpgradeId(bad), false);
            assert.equal(getUpgradeDef(bad), undefined);
            assert.equal(getMaxLevel(bad), 0);
            assert.doesNotThrow(() => getUpgradeCost(bad, 0));
            assert.equal(getUpgradeCost(bad, 0), null);
        }
        assert.equal(isUpgradeId('attack'), true);
        assert.equal(isUpgradeId('life'), true);
        assert.equal(isUpgradeId('fireSpeed'), true);
        assert.equal(isUpgradeId('bulletSpeed'), false);
    });
});

describe('SaveManager.upgrade / tryUpgrade 升级扣费与等级上限', () => {
    it('升级成功扣费、等级 +1 并自动落盘', () => {
        const storage = createMemoryStorage();
        const mgr = new SaveManager(storage);
        mgr.addGold(70);
        const r = mgr.upgrade('attack');
        assert.deepEqual(r, { ok: true, cost: 50, level: 1 });
        assert.equal(mgr.getData().gold, 20);
        assert.equal(mgr.getUpgradeLevel('attack'), 1);
        // 已落盘
        const reloaded = new SaveManager(storage).load();
        assert.equal(reloaded.gold, 20);
        assert.equal(reloaded.upgrades.attack, 1);
    });

    it('金币不足时返回 not_enough_gold 且不扣费不升级', () => {
        const mgr = new SaveManager(createMemoryStorage());
        mgr.addGold(49);
        const r = mgr.upgrade('attack');
        assert.equal(r.ok, false);
        assert.equal(r.reason, 'not_enough_gold');
        assert.equal(mgr.getData().gold, 49);
        assert.equal(mgr.getUpgradeLevel('attack'), 0);
    });

    it('未知升级项返回 unknown_id', () => {
        const mgr = new SaveManager(createMemoryStorage());
        mgr.addGold(1000);
        const r = mgr.upgrade('bulletSpeed');
        assert.equal(r.ok, false);
        assert.equal(r.reason, 'unknown_id');
        assert.equal(mgr.getData().gold, 1000);
    });

    it('可连续升到满级，总花费等于价格表之和；满级后返回 max_level 不再扣费', () => {
        const mgr = new SaveManager(createMemoryStorage());
        mgr.addGold(5000);
        // attack 满级总花费 50+100+200+400+800 = 1550
        let spent = 0;
        for (let lv = 1; lv <= 5; lv++) {
            const r = mgr.upgrade('attack');
            assert.equal(r.ok, true);
            assert.equal(r.level, lv);
            spent += r.cost;
        }
        assert.equal(spent, 1550);
        assert.equal(mgr.getData().gold, 5000 - 1550);
        const over = mgr.upgrade('attack');
        assert.equal(over.ok, false);
        assert.equal(over.reason, 'max_level');
        assert.equal(mgr.getData().gold, 5000 - 1550);
        assert.equal(mgr.getUpgradeLevel('attack'), 5);

        // life 满级总花费 60+150+350 = 560
        let lifeSpent = 0;
        for (let lv = 1; lv <= 3; lv++) {
            const r = mgr.upgrade('life');
            assert.equal(r.ok, true);
            lifeSpent += r.cost;
        }
        assert.equal(lifeSpent, 560);
        const lifeOver = mgr.upgrade('life');
        assert.equal(lifeOver.reason, 'max_level');
    });

    it('expectedCost 与当前价格不符时拒绝（invalid_cost）', () => {
        const mgr = new SaveManager(createMemoryStorage());
        mgr.addGold(1000);
        const r = mgr.upgrade('attack', 999);
        assert.equal(r.ok, false);
        assert.equal(r.reason, 'invalid_cost');
        assert.equal(mgr.getData().gold, 1000);
        const ok = mgr.upgrade('attack', 50);
        assert.equal(ok.ok, true);
        assert.equal(ok.cost, 50);
    });

    it('tryUpgrade 直接修改传入的 save（纯规则，不依赖 Storage）', () => {
        const save: SaveData = createDefaultSave();
        save.gold = 300;
        const r1 = tryUpgrade(save, 'fireSpeed');
        assert.deepEqual(r1, { ok: true, cost: 50, level: 1 });
        assert.equal(save.gold, 250);
        assert.equal(save.upgrades.fireSpeed, 1);
        const r2 = tryUpgrade(save, 'fireSpeed', 100);
        assert.equal(r2.ok, true);
        assert.equal(save.gold, 150);
        assert.equal(save.upgrades.fireSpeed, 2);
        const r3 = tryUpgrade(save, 'fireSpeed');
        assert.equal(r3.ok, false);
        assert.equal(r3.reason, 'not_enough_gold');
        assert.equal(save.gold, 150, '失败不扣费');
        assert.equal(save.upgrades.fireSpeed, 2, '失败不升级');
    });

    it('存档中的升级等级经 applyUpgrades 得到派生属性（端到端）', () => {
        const mgr = new SaveManager(createMemoryStorage());
        mgr.addGold(10000);
        mgr.upgrade('attack'); // 50
        mgr.upgrade('attack'); // 100 -> lv2
        mgr.upgrade('fireSpeed'); // 50 -> lv1
        mgr.upgrade('life'); // 60 -> lv1
        const derived = applyUpgradesToConfig(mgr.getData().upgrades);
        assert.equal(derived.attack, 14);
        assert.equal(derived.fireInterval, 0.768);
        assert.equal(derived.life, 6);
        assert.equal(mgr.getData().gold, 10000 - 50 - 100 - 50 - 60);
    });
});
