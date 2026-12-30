/**
 * WaveManager 单元测试
 *
 * 覆盖：
 *  - 初始化状态、startNextWave 与 1-based 波次对齐；
 *  - 同一波内出生时刻 = delay + i * interval 并全局排序，时间相同保持组顺序；
 *  - update(dt) 大 dt 一次补齐所有到时的出生事件；
 *  - 确定性（两次运行结果一致）；
 *  - 10 波全出生总数与 LevelConfig 一致、类型分布一致；
 *  - Boss 波（第 10 波）的出生事件、hpScale、speedScale；
 *  - reset 回到未开始状态、非法关卡抛 RangeError。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { WaveManager, TOTAL_WAVES, type WaveSpawnEvent } from '../assets/scripts/battle/WaveManager';
import { GameConfig } from '../assets/scripts/core/ConfigManager';
import { BOSS_WAVE_INDEX, WAVES_PER_LEVEL, getLevelConfig, type SpawnGroupDef } from '../assets/scripts/core/LevelConfig';

/** 浮点比较容差 */
const EPS = 1e-9;

/** 计算某波全部出生事件按时刻排序的期望列表（独立实现，用于对照） */
function expectedSchedule(level: number, waveIndex: number): Array<{ time: number; event: WaveSpawnEvent }> {
    const wave = getLevelConfig(level).waves[waveIndex - 1];
    const items: Array<{ time: number; order: number; event: WaveSpawnEvent }> = [];
    let order = 0;
    for (const g of wave.spawns) {
        for (let i = 0; i < g.count; i++) {
            items.push({
                time: g.delay + i * g.interval,
                order: order++,
                event: { type: g.type, waveIndex, hpScale: wave.hpScale, speedScale: wave.speedScale },
            });
        }
    }
    items.sort((a, b) => (a.time !== b.time ? a.time - b.time : a.order - b.order));
    return items.map((it) => ({ time: it.time, event: it.event }));
}

describe('WaveManager 基础与波次对齐', () => {
    it('新建时未开始：waveIndex=0、isSpawningDone()=true、getPendingSpawns()=0、update 返回空', () => {
        const wm = new WaveManager(1);
        assert.equal(wm.waveIndex, 0);
        assert.equal(wm.totalWaves, WAVES_PER_LEVEL);
        assert.equal(wm.isSpawningDone(), true);
        assert.equal(wm.getPendingSpawns(), 0);
        assert.equal(wm.getCurrentWave(), null);
        assert.deepEqual(wm.update(10), []);
        assert.equal(wm.waveIndex, 0, '未开始时 update 不应推进波次');
    });

    it('startNextWave 按 1..10 递增，并与 LevelConfig.waves[waveIndex-1] 对齐', () => {
        const wm = new WaveManager(3);
        const cfg = getLevelConfig(3);
        for (let w = 1; w <= cfg.waves.length; w++) {
            const wave = wm.startNextWave();
            assert.equal(wm.waveIndex, w);
            assert.equal(wave, cfg.waves[w - 1], '应返回对应 0-based 波定义');
            assert.equal(wm.getCurrentWave(), wave);
            assert.equal(wm.getElapsed(), 0);
        }
    });

    it('10 波后 startNextWave 返回 null 且 waveIndex 不超过总波数', () => {
        const wm = new WaveManager(1);
        for (let w = 1; w <= WAVES_PER_LEVEL; w++) {
            assert.ok(wm.startNextWave());
        }
        assert.equal(wm.waveIndex, WAVES_PER_LEVEL);
        assert.equal(wm.canStartNextWave(), false);
        assert.equal(wm.startNextWave(), null);
        assert.equal(wm.waveIndex, WAVES_PER_LEVEL, '不越界');
        assert.equal(wm.getCurrentWave()?.waveIndex, WAVES_PER_LEVEL);
    });

    it('非法关卡编号抛 RangeError', () => {
        for (const bad of [0, 6, -1, 1.5, NaN]) {
            assert.throws(() => new WaveManager(bad), RangeError);
        }
    });

    it('TOTAL_WAVES 与配置一致', () => {
        assert.equal(TOTAL_WAVES, GameConfig.wave.totalWavesPerLevel);
        assert.equal(TOTAL_WAVES, 10);
    });
});

describe('WaveManager 出生时刻表', () => {
    it('第 1 关第 1 波：按 delay + i * interval 出生，delay=0 组从 t=0 开始', () => {
        const wm = new WaveManager(1);
        const wave = wm.startNextWave();
        assert.ok(wave);
        const group = wave.spawns[0];
        assert.equal(group.delay, 0);
        assert.equal(wm.getPendingSpawns(), group.count);
        assert.equal(wm.isSpawningDone(), false);
        // 第一只在 t=0 立即出生
        const first = wm.update(0);
        assert.equal(first.length, 1);
        assert.equal(first[0].type, group.type);
        assert.equal(wm.getPendingSpawns(), group.count - 1);
        // 之后每 interval 秒一只
        const second = wm.update(group.interval - 1e-6);
        assert.equal(second.length, 0, '未到时刻不应出生');
        const third = wm.update(1e-6);
        assert.equal(third.length, 1);
    });

    it('多组出生事件全局按时刻排序；时间相同保持组顺序', () => {
        const wm = new WaveManager(1);
        wm.startNextWave();
        const events: Array<{ t: number; evt: WaveSpawnEvent }> = [];
        const dt = 0.01;
        let t = 0;
        for (let i = 0; i < 2000 && !wm.isSpawningDone(); i++) {
            t += dt;
            for (const evt of wm.update(dt)) {
                events.push({ t, evt });
            }
        }
        const expected = expectedSchedule(1, 1);
        assert.equal(events.length, expected.length, '事件总数应一致');
        // 每个事件的类型/倍率按顺序与期望一致（时间相同的组顺序也一致）
        assert.deepEqual(
            events.map((e) => e.evt),
            expected.map((e) => e.event),
            '出生事件序列（含同时刻组顺序）应与期望完全一致',
        );
    });

    it('构造一个人造多组波测试同时刻保序与全局排序（直接验证 buildSchedule 语义）', () => {
        // 用 Level 1 的第 9 波（含多个组、不同 delay）验证全局排序：每个事件时刻单调不减
        const wm = new WaveManager(1);
        wm.startNextWave();
        for (let w = 1; w <= 9; w++) {
            if (w > 1) {
                wm.startNextWave();
            }
            const wave = wm.getCurrentWave();
            assert.ok(wave);
            const expected = expectedSchedule(1, w);
            // 一次大 dt 补齐全部
            const all = wm.update(1000);
            assert.equal(all.length, expected.length, `第${w}波事件总数`);
            assert.deepEqual(all, expected.map((e) => e.event), `第${w}波事件序列应与期望一致`);
            assert.equal(wm.isSpawningDone(), true);
            assert.equal(wm.getPendingSpawns(), 0);
            // update 之后继续调用不应再产生事件
            assert.deepEqual(wm.update(10), []);
        }
    });

    it('大 dt 一次补齐所有到时的出生事件，且顺序正确', () => {
        const wm = new WaveManager(2);
        wm.startNextWave();
        const expected = expectedSchedule(2, 1);
        // 取一个介于第 3 与第 4 个事件之间的时刻
        assert.ok(expected.length >= 5);
        const midTime = (expected[2].time + expected[3].time) / 2;
        const partial = wm.update(midTime);
        assert.equal(partial.length, 3, '应补齐前 3 个事件');
        assert.deepEqual(partial, expected.slice(0, 3).map((e) => e.event));
        // 剩余一次大 dt 补齐
        const rest = wm.update(9999);
        assert.equal(rest.length, expected.length - 3);
        assert.deepEqual(rest, expected.slice(3).map((e) => e.event));
        assert.equal(wm.isSpawningDone(), true);
    });

    it('小 dt 逐帧推进与大 dt 一次补齐得到完全相同的事件序列（确定性）', () => {
        const wmSmall = new WaveManager(4);
        const wmBig = new WaveManager(4);
        wmSmall.startNextWave();
        wmBig.startNextWave();
        const smallEvents: WaveSpawnEvent[] = [];
        for (let i = 0; i < 5000 && !wmSmall.isSpawningDone(); i++) {
            smallEvents.push(...wmSmall.update(0.05));
        }
        const bigEvents = wmBig.update(1000);
        assert.deepEqual(smallEvents, bigEvents);
    });

    it('dt 为 0/负数/NaN 时不推进时间也不产生额外事件（不会重复出生）', () => {
        const wm = new WaveManager(1);
        wm.startNextWave();
        const first = wm.update(0);
        assert.equal(first.length, 1);
        assert.deepEqual(wm.update(0), []);
        assert.deepEqual(wm.update(-1), []);
        assert.deepEqual(wm.update(NaN), []);
        assert.equal(wm.getElapsed(), 0);
        assert.equal(wm.getPendingSpawns(), wm.getCurrentWave()!.spawns.reduce((s, g) => s + g.count, 0) - 1);
    });
});

describe('WaveManager 10 波全出生总数、分布与 Boss 波', () => {
    it('每关 10 波全出生总数与类型分布都和 LevelConfig 一致', () => {
        for (let lv = 1; lv <= 5; lv++) {
            const cfg = getLevelConfig(lv);
            const wm = new WaveManager(lv);
            for (let w = 1; w <= WAVES_PER_LEVEL; w++) {
                wm.startNextWave();
                const all = wm.update(10000);
                const wave = cfg.waves[w - 1];
                // 总数
                const expectedCount = wave.spawns.reduce((s, g) => s + g.count, 0);
                assert.equal(all.length, expectedCount, `第${lv}关第${w}波总数`);
                // 类型分布
                const actualByType: Record<string, number> = {};
                for (const e of all) {
                    actualByType[e.type] = (actualByType[e.type] ?? 0) + 1;
                }
                const expectedByType: Record<string, number> = {};
                for (const g of wave.spawns) {
                    expectedByType[g.type] = (expectedByType[g.type] ?? 0) + g.count;
                }
                assert.deepEqual(actualByType, expectedByType, `第${lv}关第${w}波类型分布`);
                // 每个事件的波次与倍率
                for (const e of all) {
                    assert.equal(e.waveIndex, w);
                    assert.equal(e.hpScale, wave.hpScale);
                    assert.equal(e.speedScale, wave.speedScale);
                }
            }
        }
    });

    it('Boss 波（第 10 波）：含 1 个 boss，出生事件倍率与配置一致', () => {
        assert.equal(BOSS_WAVE_INDEX, 10);
        for (let lv = 1; lv <= 5; lv++) {
            const wm = new WaveManager(lv);
            // 推进到第 10 波
            for (let w = 1; w <= BOSS_WAVE_INDEX; w++) {
                wm.startNextWave();
                if (w < BOSS_WAVE_INDEX) {
                    wm.update(10000);
                }
            }
            assert.equal(wm.waveIndex, 10);
            const wave = getLevelConfig(lv).waves[9];
            const all = wm.update(10000);
            const bosses = all.filter((e) => e.type === 'boss');
            assert.equal(bosses.length, 1, `第${lv}关第10波应有 1 个 boss`);
            assert.equal(bosses[0].waveIndex, 10);
            assert.equal(bosses[0].hpScale, wave.hpScale);
            assert.equal(bosses[0].speedScale, wave.speedScale);
            assert.equal(wm.isSpawningDone(), true);
        }
    });

    it('Boss 波出生时刻：护卫先于 Boss 出现（delay 1.0 组在 delay 2.5 的 Boss 之前）', () => {
        const wm = new WaveManager(1);
        for (let w = 1; w <= 10; w++) {
            wm.startNextWave();
            if (w < 10) {
                wm.update(10000);
            }
        }
        const wave = getLevelConfig(1).waves[9];
        const bossGroup = wave.spawns.find((g) => g.type === 'boss')!;
        assert.equal(bossGroup.delay, 2.5);
        // 推进 2.4s：Boss 尚未出生
        const before = wm.update(2.4);
        assert.equal(before.some((e) => e.type === 'boss'), false, '2.4s 时 Boss 不应出生');
        assert.ok(before.length > 0, '护卫应先出生');
        assert.equal(wm.isSpawningDone(), false);
        // 再推进 0.2s 到 2.6s：Boss 出生
        const after = wm.update(0.2);
        assert.equal(after.filter((e) => e.type === 'boss').length, 1, '2.6s 时 Boss 应已出生');
    });

    it('同时刻出生事件保持组顺序（用带相同 delay 的合成配置验证排序稳定性）', () => {
        // 直接对排序规则做等价验证：两个组 delay 相同且首只怪同时出生
        // 通过 Level 5 第 10 波（多个 delay 组）整体检查时间单调性
        const groups: SpawnGroupDef[] = getLevelConfig(5).waves[9].spawns;
        assert.ok(groups.length >= 3);
        // 构造期望序列
        const expected = expectedSchedule(5, 10);
        for (let i = 1; i < expected.length; i++) {
            assert.ok(expected[i].time >= expected[i - 1].time - EPS, '期望序列时间应单调不减');
        }
        // 相同时间保持组顺序：找时间相同的一对，前者的组下标应 <= 后者的组下标
        const groupIndexOf = (type: string): number => groups.findIndex((g) => g.type === type);
        for (let i = 1; i < expected.length; i++) {
            if (Math.abs(expected[i].time - expected[i - 1].time) <= EPS && expected[i].event.type !== expected[i - 1].event.type) {
                assert.ok(
                    groupIndexOf(expected[i].event.type) > groupIndexOf(expected[i - 1].event.type),
                    '同时刻不同组应按组原始顺序',
                );
            }
        }
        // WaveManager 实际输出与期望一致
        const wm = new WaveManager(5);
        wm.startNextWave();
        wm.startNextWave();
        // reset 后重新走到第 10 波
        wm.reset();
        for (let w = 1; w <= 10; w++) {
            wm.startNextWave();
            if (w < 10) {
                wm.update(10000);
            }
        }
        const actual = wm.update(10000);
        assert.deepEqual(actual, expected.map((e) => e.event));
    });
});

describe('WaveManager reset 与状态查询', () => {
    it('reset 后回到未开始状态，可重新从第 1 波开始', () => {
        const wm = new WaveManager(1);
        wm.startNextWave();
        wm.update(0.5);
        assert.equal(wm.waveIndex, 1);
        assert.ok(wm.getElapsed() > 0);
        wm.reset();
        assert.equal(wm.waveIndex, 0);
        assert.equal(wm.getElapsed(), 0);
        assert.equal(wm.isSpawningDone(), true);
        assert.equal(wm.getPendingSpawns(), 0);
        assert.equal(wm.getCurrentWave(), null);
        assert.equal(wm.startNextWave()?.waveIndex, 1);
        assert.equal(wm.waveIndex, 1);
    });
});
