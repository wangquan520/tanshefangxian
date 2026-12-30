import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { V2WaveManager } from '../../assets/scripts/v2/battle/V2WaveManager';
import {
    V2_BATTLE_SPAWN_INTERVAL_SEC,
    V2_BATTLE_WAVE_CLEAR_ENERGY,
    getV2BattleLevelConfig,
    listV2BattleLevelConfigs,
} from '../../assets/scripts/v2/battle/V2BattleConfig';
import { V2_LEVEL_IDS } from '../../assets/scripts/v2/config/V2LevelConfig';
import { V2_PRODUCTION_RULES } from '../../assets/scripts/v2/config/V2GameConfig';

describe('v2 G2 V2WaveManager 与关卡战斗配置', () => {
    it('六关均配置 8 波，最后一波为 Boss 波', () => {
        const configs = listV2BattleLevelConfigs();
        assert.equal(configs.length, 6);
        assert.deepEqual(configs.map((c) => c.id), [...V2_LEVEL_IDS]);
        assert.deepEqual(configs.map((c) => c.order), [1, 2, 3, 4, 5, 6]);
        for (const cfg of configs) {
            assert.equal(cfg.waves.length, V2_PRODUCTION_RULES.wavesPerLevel);
            assert.deepEqual(cfg.waves.map((w) => w.wave), [1, 2, 3, 4, 5, 6, 7, 8]);
            for (const w of cfg.waves.slice(0, 7)) {
                assert.equal(w.isBossWave, false, `${cfg.id} 第 ${w.wave} 波不应是 Boss 波`);
                assert.equal(w.entries.some((e) => e.type === 'boss'), false);
            }
            const bossWave = cfg.waves[7];
            assert.equal(bossWave.isBossWave, true);
            assert.equal(bossWave.entries.some((e) => e.type === 'boss' && e.isBoss), true);
            for (const w of cfg.waves) {
                assert.equal(w.clearEnergy, V2_BATTLE_WAVE_CLEAR_ENERGY);
                assert.equal(w.entries.length > 0, true);
                for (const e of w.entries) {
                    assert.equal(typeof e.delaySec, 'number');
                    assert.equal(e.delaySec >= 0, true);
                }
            }
            // 出生顺序按 delay 非降（配置构造即有序）
            for (const w of cfg.waves) {
                for (let i = 1; i < w.entries.length; i++) {
                    assert.equal(w.entries[i].delaySec >= w.entries[i - 1].delaySec, true);
                }
            }
        }
        assert.equal(getV2BattleLevelConfig('level-01')?.order, 1);
        assert.equal(getV2BattleLevelConfig('level-99'), null);
    });

    it('8 波顺序推进，无跳波；同波出生数量与配置一致', () => {
        const cfg = getV2BattleLevelConfig('level-01')!;
        const wm = new V2WaveManager(cfg);
        assert.equal(wm.waveIndex, 0);
        assert.equal(wm.waveCount, 8);
        assert.equal(wm.isWaveActive(), false);
        assert.equal(wm.startNextWave(), true);
        assert.equal(wm.waveIndex, 1);
        assert.equal(wm.isWaveActive(), true);
        assert.equal(wm.startNextWave(), false, '进行中不能重复开始下一波');

        const spawnedAll: string[] = [];
        let guard = 0;
        // 推进 60 秒直到当前波出生全部完成
        while (wm.getPendingSpawnCount() > 0 && guard < 1000) {
            wm.update(0.1, (e) => spawnedAll.push(e.type));
            guard += 1;
        }
        assert.equal(spawnedAll.length, cfg.waves[0].entries.length);
        assert.equal(wm.getPendingSpawnCount(), 0);

        wm.finishCurrentWave();
        assert.equal(wm.isWaveActive(), false);
        assert.equal(wm.startNextWave(), true);
        assert.equal(wm.waveIndex, 2);

        // 依次推进到第 8 波
        for (let wave = 2; wave <= 8; wave++) {
            assert.equal(wm.waveIndex, wave);
            assert.equal(wm.isBossWave(), wave === 8);
            guard = 0;
            while (wm.getPendingSpawnCount() > 0 && guard < 1000) {
                wm.update(0.1, () => undefined);
                guard += 1;
            }
            assert.equal(wm.getPendingSpawnCount(), 0);
            wm.finishCurrentWave();
            if (wave < 8) {
                assert.equal(wm.startNextWave(), true);
            } else {
                assert.equal(wm.startNextWave(), false, '8 波之后不再生成第 9 波');
            }
        }
        assert.equal(wm.waveIndex, 8);
        assert.equal(wm.isBossWave(8), true);
        assert.equal(wm.isBossWave(7), false);
        wm.destroy();
    });

    it('大 dt 一次补齐所有到期出生事件；暂停时不推进出生', () => {
        const cfg = getV2BattleLevelConfig('level-02')!;
        const wm = new V2WaveManager(cfg);
        wm.startNextWave();
        const total = cfg.waves[0].entries.length;
        wm.update(1000, () => undefined);
        assert.equal(wm.getPendingSpawnCount(), 0, '大 dt 应一次出完当前波');
        wm.finishCurrentWave();

        wm.startNextWave();
        assert.equal(wm.waveIndex, 2);
        const total2 = cfg.waves[1].entries.length;
        assert.equal(total2, total + 2);
        wm.pause();
        let spawned = 0;
        wm.update(100, () => {
            spawned += 1;
        });
        assert.equal(spawned, 0);
        assert.equal(wm.getPendingSpawnCount(), total2);
        wm.resume();
        wm.update(100, () => {
            spawned += 1;
        });
        assert.equal(spawned, total2);
        wm.destroy();
    });

    it('同 delay 出生项保持配置顺序；update 返回的 spawned 与回调一致', () => {
        const wm = new V2WaveManager({
            waves: [
                {
                    wave: 1,
                    isBossWave: false,
                    clearEnergy: 10,
                    entries: [
                        { type: 'normal', delaySec: 0.2, index: 0 },
                        { type: 'fast', delaySec: 0.1, index: 1 },
                        { type: 'normal', delaySec: 0.2, index: 2 },
                        { type: 'tank', delaySec: 0.2, index: 3 },
                    ],
                },
            ],
        });
        wm.startNextWave();
        const order: string[] = [];
        const all: string[] = [];
        let guard = 0;
        while (wm.getPendingSpawnCount() > 0 && guard < 100) {
            const res = wm.update(0.1, (e) => all.push(e.type));
            for (const e of res.spawned) {
                order.push(e.type);
            }
            guard += 1;
        }
        assert.deepEqual(order, ['fast', 'normal', 'normal', 'tank']);
        assert.deepEqual(all, order);
        wm.destroy();
    });

    it('reset / destroy 后状态与操作安全', () => {
        const cfg = getV2BattleLevelConfig('level-03')!;
        const wm = new V2WaveManager(cfg);
        wm.startNextWave();
        wm.reset();
        assert.equal(wm.waveIndex, 0);
        assert.equal(wm.isWaveActive(), false);
        assert.equal(wm.getPendingSpawnCount(), 0);
        assert.equal(wm.startNextWave(), true);
        wm.destroy();
        assert.equal(wm.startNextWave(), false);
        const res = wm.update(10, () => undefined);
        assert.equal(res.spawned.length, 0);
        assert.equal(wm.getWaveSpawnCount(1), cfg.waves[0].entries.length);
        assert.equal(wm.getWaveSpawnCount(99), 0);
        assert.equal(wm.getTotalSpawnCount(), cfg.waves.reduce((s, w) => s + w.entries.length, 0));
        assert.equal(V2_BATTLE_SPAWN_INTERVAL_SEC > 0, true);
    });
});
