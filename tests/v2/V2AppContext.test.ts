import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { createMemoryStorage, SAVE_KEY } from '../../assets/scripts/progression/SaveManager';
import { V2AppContext, V2AppRuntime } from '../../assets/scripts/v2/app/V2AppContext';
import { V2_SAVE_KEY } from '../../assets/scripts/v2/config/V2SaveSchema';
import { V2_DEFAULT_RUNTIME_CONFIG } from '../../assets/scripts/v2/config/V2GameConfig';

describe('v2 G1 V2AppContext 单例与依赖注入', () => {
    afterEach(() => {
        V2AppRuntime.resetForTests();
    });

    it('getInstance 返回同一实例；createForTests 注入依赖并安装为单例', () => {
        assert.equal(V2AppRuntime.hasInstance(), false);
        const a = V2AppRuntime.getInstance();
        const b = V2AppRuntime.getInstance();
        assert.equal(a, b);
        assert.equal(V2AppRuntime.hasInstance(), true);
        assert.equal(V2AppContext.getInstance(), a);

        const storage = createMemoryStorage();
        const injected = V2AppRuntime.createForTests({ storage });
        assert.equal(V2AppRuntime.getInstance(), injected);
        assert.equal(injected.getStorage(), storage);
        assert.equal(injected.progression.getTotalCoins(), 0);
        assert.equal(injected.upgradeSystem.getUpgradeLevel('startingEnergy'), 0);
        assert.equal(injected.getRuntimeConfig().mode, V2_DEFAULT_RUNTIME_CONFIG.mode);
        assert.deepEqual(injected.getRuntimeConfig(), { ...V2_DEFAULT_RUNTIME_CONFIG });
    });

    it('resetForTests 后重新创建并可从存储恢复数据（模拟重启）', () => {
        const storage = createMemoryStorage();
        const first = V2AppRuntime.createForTests({ storage });
        first.progression.completeLevel('level-01', 3, 0);
        first.progression.claimFirstClearReward('level-01'); // +100
        first.progression.addCoinsForReward(200);
        assert.equal(first.upgradeSystem.purchaseUpgrade('startingEnergy').ok, true); // -50
        assert.equal(V2AppRuntime.getInstance().progression.getTotalCoins(), 250);

        // 模拟关闭游戏重新进入：reset 后用同一存储重新创建
        V2AppRuntime.resetForTests();
        assert.equal(V2AppRuntime.hasInstance(), false);
        const second = V2AppRuntime.createForTests({ storage });
        assert.notEqual(second, first);
        assert.equal(second.progression.getTotalCoins(), 250); // 300 - 50
        assert.equal(second.progression.getLevelStars('level-01'), 3);
        assert.equal(second.progression.isLevelUnlocked('level-02'), true);
        assert.equal(second.progression.isFirstClearClaimed('level-01'), true);
        assert.equal(second.upgradeSystem.getUpgradeLevel('startingEnergy'), 1);
    });

    it('场景切换复用同一实例（连续两次 getInstance 不重复初始化存档）', () => {
        const storage = createMemoryStorage();
        const installed = V2AppRuntime.createForTests({ storage });
        // 模拟 V2Main → V2LevelSelect → V2Main 的 Bootstrap 获取
        const view1 = V2AppRuntime.getInstance();
        const view2 = V2AppRuntime.getInstance();
        const view3 = V2AppRuntime.getInstance();
        assert.equal(view1, installed);
        assert.equal(view2, installed);
        assert.equal(view3, installed);
        assert.equal(view1.save, view2.save);
        assert.equal(view1.progression, view2.progression);
        assert.equal(view1.upgradeSystem, view2.upgradeSystem);
    });

    it('runtimeConfig 不写入永久存档；set/get 返回副本', () => {
        const storage = createMemoryStorage();
        const runtime = V2AppRuntime.createForTests({ storage });
        runtime.setRuntimeConfig({ mode: 'production', levelId: 'level-03', seed: 42 });
        const cfg = runtime.getRuntimeConfig();
        assert.deepEqual(cfg, { mode: 'production', levelId: 'level-03', seed: 42 });
        cfg.levelId = 'mutated';
        assert.equal(runtime.getRuntimeConfig().levelId, 'level-03');

        // 非 v2 业务数据不落盘：只保存 v2 存档 key
        runtime.saveNow();
        const raw = JSON.parse(storage.getItem(V2_SAVE_KEY) as string);
        assert.equal('runtimeConfig' in raw, false);
        assert.equal(storage.getItem(SAVE_KEY), null);
    });

    it('初始化不覆盖已有 v2 存档，音频默认 Noop、广告默认生产安全适配器', async () => {
        const existing = JSON.stringify({
            version: 1,
            unlockedLevel: 4,
            levelStars: { 'level-01': 2 },
            totalCoins: 888,
            upgrades: { startingEnergy: 2, towerDamage: 1, baseHealth: 0 },
            firstClearClaimed: ['level-01'],
            settings: { sound: true, vibrate: true, muted: false, volume: 1 },
            tutorialDone: false,
            statistics: { totalWins: 1, totalLosses: 0, totalBossKills: 0 },
        });
        const storage = createMemoryStorage({ [V2_SAVE_KEY]: existing });
        const runtime = V2AppRuntime.createForTests({ storage });
        assert.equal(runtime.progression.getTotalCoins(), 888);
        assert.equal(runtime.progression.getUnlockedLevelOrder(), 4);
        assert.equal(runtime.upgradeSystem.getUpgradeLevel('startingEnergy'), 2);
        assert.equal(runtime.audio.playSfx('click'), false);
        assert.equal(runtime.audio.setMuted(true), true);
        assert.equal(runtime.audio.setVolume(0.5), 1);
        const ad = await runtime.ads.showRewardedVideo('revive');
        // G5：默认广告适配器为生产安全实现，非微信环境 / 未配置广告位不得返回成功
        assert.equal(ad.ok, false);
        assert.equal(ad.reason, 'unavailable');
    });

    it('reloadFromStorage 重新读取并校验存档', () => {
        const storage = createMemoryStorage();
        const runtime = V2AppRuntime.createForTests({ storage });
        storage.setItem(
            V2_SAVE_KEY,
            JSON.stringify({ version: 1, unlockedLevel: 2, totalCoins: 123, levelStars: { 'level-01': 1 } }),
        );
        const data = runtime.reloadFromStorage();
        assert.equal(data.totalCoins, 123);
        assert.equal(data.unlockedLevel, 2);
        assert.equal(runtime.progression.getTotalCoins(), 123);
    });
});
