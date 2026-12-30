import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    V2_DEFAULT_RUNTIME_CONFIG,
    V2_PRODUCTION_RULES,
    V2_STAR_THRESHOLDS,
    computeV2StarRating,
} from '../assets/scripts/v2/config/V2GameConfig';
import {
    V2_ECONOMY_CONFIG,
    V2_PERMANENT_UPGRADE_EFFECTS,
    V2_PERMANENT_UPGRADE_MAX_LEVEL,
    V2_REVIVE_RULE,
} from '../assets/scripts/v2/config/V2EconomyConfig';
import {
    V2_LEVEL_IDS,
    V2_LEVEL_THEMES,
    getV2StarThresholds,
    isV2LevelUnlocked,
} from '../assets/scripts/v2/config/V2LevelConfig';
import {
    V2_SAVE_KEY,
    V2_SAVE_VERSION,
    createDefaultV2Save,
    sanitizeV2Save,
} from '../assets/scripts/v2/config/V2SaveSchema';
import { V2SaveAdapter } from '../assets/scripts/v2/adapters/V2SaveAdapter';
import { createMemoryStorage, SAVE_KEY } from '../assets/scripts/progression/SaveManager';
import {
    createNoopAudioAdapter,
    createStubAdAdapter,
    type V2AppContext,
} from '../assets/scripts/v2/app/V2AppContext';
import { V2_PLAYTEST_ECONOMY } from '../assets/scripts/v2playtest/V2PlaytestEconomy';

describe('v2 G0 产品契约', () => {
    it('正式规则与 F 阶段实验配置隔离：实验参数不被修改', () => {
        assert.equal(V2_PLAYTEST_ECONOMY.initialEnergy, 120);
        assert.equal(V2_PLAYTEST_ECONOMY.waveIncome, 30);
        assert.equal(V2_PLAYTEST_ECONOMY.mergeCost, 10);
        assert.equal(V2_PLAYTEST_ECONOMY.waveCount, 5);
        assert.deepEqual([...V2_PLAYTEST_ECONOMY.allowedTowerTypes], ['rapid', 'heavy']);

        assert.equal(V2_PRODUCTION_RULES.levelCount, 6);
        assert.equal(V2_PRODUCTION_RULES.wavesPerLevel, 8);
        assert.equal(V2_PRODUCTION_RULES.slotCount, 3);
        assert.equal(V2_PRODUCTION_RULES.recruitOptionCount, 3);
        assert.equal(V2_PRODUCTION_RULES.maxTowerLevel, 3);
        assert.equal(V2_PRODUCTION_RULES.initialLives, 5);
        assert.equal(V2_PRODUCTION_RULES.endless, false);
        assert.equal(V2_PRODUCTION_RULES.mirrorEnabled, false);
        assert.equal(V2_PRODUCTION_RULES.legacySkillsEnabled, false);
        assert.equal(V2_PRODUCTION_RULES.comboEnabled, false);
        assert.deepEqual([...V2_PRODUCTION_RULES.allowedTowerTypes], ['rapid', 'heavy']);
        assert.equal(V2_DEFAULT_RUNTIME_CONFIG.mode, 'playtest');
    });

    it('三星评价按基地剩余生命比例计算，阈值可被关卡覆盖', () => {
        assert.equal(V2_STAR_THRESHOLDS.twoStarLifeRatio, 0.4);
        assert.equal(V2_STAR_THRESHOLDS.threeStarLifeRatio, 0.8);

        assert.equal(computeV2StarRating(5, 5), 3);
        assert.equal(computeV2StarRating(4, 5), 3); // 80%
        assert.equal(computeV2StarRating(3, 5), 2); // 60%
        assert.equal(computeV2StarRating(2, 5), 2); // 40%
        assert.equal(computeV2StarRating(1, 5), 1); // 20%
        assert.equal(computeV2StarRating(0, 5), 0);
        assert.equal(computeV2StarRating(5, 0), 0);

        assert.equal(computeV2StarRating(3, 5, { twoStarLifeRatio: 0.5, threeStarLifeRatio: 0.9 }), 2);
        assert.equal(computeV2StarRating(5, 5, { twoStarLifeRatio: 0.5, threeStarLifeRatio: 0.9 }), 3);
        assert.deepEqual(
            getV2StarThresholds({ starThresholds: { twoStarLifeRatio: 0.5, threeStarLifeRatio: 0.9 } }),
            { twoStarLifeRatio: 0.5, threeStarLifeRatio: 0.9 },
        );
        assert.deepEqual(getV2StarThresholds(), V2_STAR_THRESHOLDS);
    });

    it('关卡列表固定 6 关，解锁规则为上一关通关', () => {
        assert.equal(V2_LEVEL_IDS.length, 6);
        assert.equal(V2_LEVEL_THEMES.length, 6);
        assert.deepEqual(V2_LEVEL_IDS, [...V2_LEVEL_THEMES.map((t) => t.id)]);
        assert.equal(new Set(V2_LEVEL_IDS).size, 6);
        assert.deepEqual(V2_LEVEL_THEMES.map((t) => t.order), [1, 2, 3, 4, 5, 6]);

        assert.equal(isV2LevelUnlocked(1, 1), true);
        assert.equal(isV2LevelUnlocked(2, 1), false);
        assert.equal(isV2LevelUnlocked(2, 2), true);
        assert.equal(isV2LevelUnlocked(6, 5), false);
        assert.equal(isV2LevelUnlocked(6, 6), true);
        assert.equal(isV2LevelUnlocked(7, 6), false);
        assert.equal(isV2LevelUnlocked(0, 6), false);
    });

    it('正式经济与成长契约值', () => {
        assert.equal(V2_ECONOMY_CONFIG.initialEnergy, 120);
        assert.equal(V2_ECONOMY_CONFIG.waveIncome, 30);
        assert.equal(V2_ECONOMY_CONFIG.mergeCost, 10);
        assert.equal(V2_ECONOMY_CONFIG.recruitOptionCount, 3);
        assert.equal(V2_ECONOMY_CONFIG.recruitCosts.rapid, 30);
        assert.equal(V2_ECONOMY_CONFIG.recruitCosts.heavy, 40);
        assert.equal(V2_ECONOMY_CONFIG.maxTowerLevel, 3);
        assert.deepEqual([...V2_ECONOMY_CONFIG.allowedTowerTypes], ['rapid', 'heavy']);

        assert.equal(V2_PERMANENT_UPGRADE_MAX_LEVEL, 5);
        assert.equal(V2_PERMANENT_UPGRADE_EFFECTS.startingEnergyPerLevel, 10);
        assert.equal(V2_PERMANENT_UPGRADE_EFFECTS.towerDamageBonusPerLevel, 0.05);
        assert.equal(V2_PERMANENT_UPGRADE_EFFECTS.baseHealthPerLevel, 1);
        assert.equal(V2_REVIVE_RULE.maxRevivesPerRun, 1);
        assert.equal(V2_REVIVE_RULE.reviveLives, 2);
    });

    it('v2 存档使用独立 key，与 v1 存档互不影响', () => {
        assert.notEqual(V2_SAVE_KEY, SAVE_KEY);
        assert.equal(V2_SAVE_KEY, 'tance_save_v2');

        const storage = createMemoryStorage({
            [SAVE_KEY]: JSON.stringify({ version: 1, gold: 999, clearedLevels: [1, 2] }),
        });
        const adapter = new V2SaveAdapter(storage);
        // 读取 v2 存档不触碰 v1 数据
        assert.equal(adapter.getData().totalCoins, 0);
        assert.equal(adapter.getData().unlockedLevel, 1);
        adapter.addCoins(200);
        adapter.save();
        const v1Raw = JSON.parse(storage.getItem(SAVE_KEY) as string);
        assert.equal(v1Raw.gold, 999);
        assert.deepEqual(v1Raw.clearedLevels, [1, 2]);
        assert.equal(storage.getItem(V2_SAVE_KEY) ? true : false, true);
    });

    it('存档脏数据安全回退到默认值', () => {
        assert.deepEqual(sanitizeV2Save(null), createDefaultV2Save());
        assert.deepEqual(sanitizeV2Save([]), createDefaultV2Save());
        assert.deepEqual(sanitizeV2Save('bad'), createDefaultV2Save());
        assert.deepEqual(sanitizeV2Save(123), createDefaultV2Save());

        const fixed = sanitizeV2Save({
            version: 99,
            unlockedLevel: 100,
            levelStars: { 'level-01': 3, 'level-02': 9, 'level-03': 0, bad: 'x' },
            totalCoins: -50,
            upgrades: { startingEnergy: 99, towerDamage: -1, baseHealth: 2.7 },
            firstClearClaimed: ['level-01', 'level-01', 42],
            settings: { sound: false, volume: 5 },
            statistics: { totalWins: -3, totalLosses: 2.9, totalBossKills: 1 },
            tutorialDone: 'yes',
        });
        assert.equal(fixed.version, V2_SAVE_VERSION);
        assert.equal(fixed.unlockedLevel, 6);
        assert.deepEqual(fixed.levelStars, { 'level-01': 3 });
        assert.equal(fixed.totalCoins, 0);
        assert.deepEqual(fixed.upgrades, { startingEnergy: 5, towerDamage: 0, baseHealth: 2 });
        assert.deepEqual(fixed.firstClearClaimed, ['level-01']);
        assert.equal(fixed.settings.sound, false);
        assert.equal(fixed.settings.vibrate, true);
        assert.equal(fixed.settings.muted, false);
        assert.equal(fixed.settings.volume, 1);
        assert.deepEqual(fixed.statistics, { totalWins: 0, totalLosses: 2, totalBossKills: 1 });
        assert.equal(fixed.tutorialDone, false);
    });

    it('V2SaveAdapter 的星级/解锁/金币/首通奖励事务正确', () => {
        const storage = createMemoryStorage({ [V2_SAVE_KEY]: 'not-json' });
        const adapter = new V2SaveAdapter(storage);
        assert.deepEqual(adapter.getData(), createDefaultV2Save());

        assert.equal(adapter.addCoins(120), 120);
        assert.equal(adapter.spendCoins(50), true);
        assert.equal(adapter.spendCoins(1000), false);
        assert.equal(adapter.getData().totalCoins, 70);

        adapter.setLevelStars('level-01', 2);
        assert.equal(adapter.getLevelStars('level-01'), 2);
        adapter.setLevelStars('level-01', 1); // 不降低已有星级
        assert.equal(adapter.getLevelStars('level-01'), 2);
        adapter.setLevelStars('level-01', 3);
        assert.equal(adapter.getLevelStars('level-01'), 3);
        assert.equal(adapter.getLevelStars('level-02'), 0);

        adapter.unlockLevel(2);
        assert.equal(adapter.getData().unlockedLevel, 2);
        adapter.unlockLevel(1); // 不回退解锁进度
        assert.equal(adapter.getData().unlockedLevel, 2);

        assert.equal(adapter.markFirstClearClaimed('level-01'), true);
        assert.equal(adapter.markFirstClearClaimed('level-01'), false);

        adapter.recordWin();
        adapter.recordLoss();
        adapter.recordBossKill();
        assert.deepEqual(adapter.getData().statistics, { totalWins: 1, totalLosses: 1, totalBossKills: 1 });

        assert.equal(adapter.save(), true);
        const reloaded = new V2SaveAdapter(storage);
        assert.equal(reloaded.getData().totalCoins, 70);
        assert.equal(reloaded.getLevelStars('level-01'), 3);
        assert.equal(reloaded.getData().unlockedLevel, 2);
        assert.deepEqual(reloaded.getData().firstClearClaimed, ['level-01']);
    });

    it('AppContext 桩实现只在测试/开发中使用，不改变任何战斗状态', async () => {
        const storage = createMemoryStorage();
        const ctx: V2AppContext = {
            save: new V2SaveAdapter(storage),
            audio: createNoopAudioAdapter(),
            ads: createStubAdAdapter(true),
        };
        assert.equal(ctx.audio.playSfx('any'), false);
        assert.equal(ctx.audio.setMuted(true), true);
        assert.equal(ctx.audio.setVolume(0.5), 1);
        const ok = await ctx.ads.showRewardedVideo('revive');
        assert.equal(ok.ok, true);
        const failed = await createStubAdAdapter(false).showRewardedVideo('gold_double');
        assert.equal(failed.ok, false);
        assert.equal(failed.reason, 'not_available');
    });
});
