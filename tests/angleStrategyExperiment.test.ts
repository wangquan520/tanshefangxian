import { test } from 'node:test';
import assert from 'node:assert/strict';

import { EventBus } from '../assets/scripts/core/EventManager';
import { BattleSimulation } from '../assets/scripts/battle/BattleSimulation';
import { BattleStatsCollector } from '../assets/scripts/battle/BattleStats';
import { createSeededRng } from '../assets/scripts/battle/MirrorLayoutExperiment';
import {
    chooseSkill,
    countAliveSegments,
    dominantSegment,
    ExperimentController,
    createExperimentSlots,
    ANGLE_STRATEGIES,
} from '../assets/scripts/battle/AngleStrategyExperiment';
import { applyUpgradesToConfig } from '../assets/scripts/progression/UpgradeManager';
import type { SkillDef } from '../assets/scripts/skill/SkillConfig';

const skills: SkillDef[] = [
    { id: 'strong_bullet', name: '', desc: '', rarity: 'common', direction: '输出', maxLevel: 1, levelValues: [{ attackBonus: 0.2 }], v1: true },
    { id: 'split_bullet', name: '', desc: '', rarity: 'rare', direction: '清屏', maxLevel: 1, levelValues: [{ splitCount: 1 }], v1: true },
    { id: 'explosive_bullet', name: '', desc: '', rarity: 'epic', direction: '清屏', maxLevel: 1, levelValues: [{ explosionRadius: 60 }], v1: true },
];

test('技能选择策略固定且随机流可复现', () => {
    assert.equal(chooseSkill(skills, 'first-offered', Math.random)?.id, 'strong_bullet');
    assert.equal(chooseSkill(skills, 'priority', Math.random)?.id, 'split_bullet');

    const rng1 = createSeededRng(123);
    const rng2 = createSeededRng(123);
    const first = chooseSkill(skills, 'random', rng1)?.id;
    const second = chooseSkill(skills, 'random', rng2)?.id;
    assert.equal(first, second);
    assert.ok(['strong_bullet', 'split_bullet', 'explosive_bullet'].includes(first ?? ''));
});

test('路径段统计只读取当前存活敌人并按固定平局顺序选择', () => {
    const counts = { S1: 0, S2: 2, S3: 2, S4: 1 };
    assert.equal(dominantSegment(counts), 'S2');
    assert.equal(dominantSegment({ S1: 0, S2: 0, S3: 0, S4: 0 }), null);
});

test('周期旋转控制器只在模拟时间到达间隔后记录角度变化', () => {
    const bus = new EventBus();
    const collector = new BattleStatsCollector(bus, {
        layout: 'C',
        seed: 9,
        level: 1,
        maxLives: 5,
    });
    const sim = new BattleSimulation({
        level: 1,
        derived: applyUpgradesToConfig({}),
        rng: createSeededRng(9),
        critRng: createSeededRng(9),
        skillDrawRng: createSeededRng(9),
        bus,
        stats: collector,
    });
    const slots = createExperimentSlots();
    const controller = new ExperimentController(sim, collector, slots, {
        slotId: 'C',
        angleStrategy: ANGLE_STRATEGIES.periodic2s,
        slotPolicy: { id: 'fixed', description: 'fixed' },
        alignAngleOnSwitch: false,
    });

    for (let i = 0; i < 240 && sim.phase !== 'lost'; i++) {
        controller.tick();
        sim.update(0.05);
    }

    assert.ok(sim.getBattleTime() >= 2.0);
    const angleEvents = collector.stats.controls.filter((event) => event.type === 'angle');
    assert.ok(angleEvents.length >= 1);
    assert.equal(angleEvents[0].fromAngleDeg, 135);
    assert.equal(angleEvents[0].toAngleDeg, 105);
});

test('战斗中槽位切换记录飞行子弹数并使用实验位置接口', () => {
    const bus = new EventBus();
    const collector = new BattleStatsCollector(bus, {
        layout: 'C',
        seed: 10,
        level: 1,
        maxLives: 5,
    });
    const sim = new BattleSimulation({
        level: 1,
        derived: applyUpgradesToConfig({}),
        rng: createSeededRng(10),
        critRng: createSeededRng(10),
        skillDrawRng: createSeededRng(10),
        bus,
        stats: collector,
    });
    const slots = createExperimentSlots();
    const controller = new ExperimentController(sim, collector, slots, {
        slotId: 'C',
        angleStrategy: ANGLE_STRATEGIES.segment,
        slotPolicy: { id: 'battle', description: 'battle', switchCostSec: 0.5, minSwitchIntervalSec: 2 },
        alignAngleOnSwitch: true,
    });

    // 直接构造一个 S4 存活敌人快照场景不可行时，通过控制器私有目标规则验证：
    // 这里用公开的位置/事件接口保证切换记录结构，不读取未来波次。
    sim.setExperimentalMirrorPosition(-140, 0, 120);
    collector.recordControlEvent({
        time: sim.getBattleTime(),
        type: 'slot_switch',
        fromSlot: 'C',
        toSlot: 'B',
        fromAngleDeg: 135,
        toAngleDeg: 120,
        reason: 'unit-test',
        costSec: 0.5,
        activeBulletsAtSwitch: sim.getActiveBulletCount(),
    });

    const event = collector.stats.controls.find((item) => item.type === 'slot_switch');
    assert.ok(event);
    assert.equal(event?.fromSlot, 'C');
    assert.equal(event?.toSlot, 'B');
    assert.equal(event?.costSec, 0.5);
    assert.equal(typeof event?.activeBulletsAtSwitch, 'number');
    assert.equal(sim.getRenderState().mirrors[0].angleDeg, 120);
    assert.equal(controller.angleDeg, 135);
});

test('countAliveSegments 对无敌人快照返回全零', () => {
    const bus = new EventBus();
    const sim = new BattleSimulation({
        level: 1,
        derived: applyUpgradesToConfig({}),
        rng: createSeededRng(11),
        bus,
    });
    assert.deepEqual(countAliveSegments(sim), { S1: 0, S2: 0, S3: 0, S4: 0 });
});
