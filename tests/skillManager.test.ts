/**
 * SkillManager 单元测试
 *
 * 覆盖：
 *  - computeSkillModifiers：12 个技能单独生效的数值、多技能叠加；
 *  - rapid_bullet (1-0.12)^level 与 reflect_damage 1.15^level 乘法叠加；
 *  - 满级 / 非法值 / 未知 id / 原型键防污染；
 *  - SkillManager：getOwned 副本、getLevel、addOrLevelUp、canUpgrade、getChoices 确定性、缓存失效。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    SkillManager,
    computeSkillModifiers,
    type SkillModifiers,
} from '../assets/scripts/skill/SkillManager';
import { SKILLS, getSkillById, type SkillDef } from '../assets/scripts/skill/SkillConfig';

/** 浮点比较容差 */
const EPS = 1e-9;

/** 断言数值近似相等 */
function assertNear(actual: number, expected: number, message?: string): void {
    assert.ok(
        Math.abs(actual - expected) <= EPS,
        `${message ?? '数值不相等'}：期望 ${expected}，实际 ${actual}`,
    );
}

/** 全 0 修正值 */
function emptyModifiers(): SkillModifiers {
    return computeSkillModifiers({});
}

describe('computeSkillModifiers 单技能派生', () => {
    it('未拥有任何技能时全部字段为 0', () => {
        const mods = emptyModifiers();
        for (const [key, value] of Object.entries(mods)) {
            assert.equal(value, 0, `${key} 应为 0`);
        }
    });

    it('strong_bullet：1/2/3 级 attackBonus 为 0.2/0.4/0.6', () => {
        assertNear(computeSkillModifiers({ strong_bullet: 1 }).attackBonus, 0.2);
        assertNear(computeSkillModifiers({ strong_bullet: 2 }).attackBonus, 0.4);
        assertNear(computeSkillModifiers({ strong_bullet: 3 }).attackBonus, 0.6);
    });

    it('rapid_bullet：intervalReduction = 1 - 0.88^level（乘法叠加）', () => {
        assertNear(computeSkillModifiers({ rapid_bullet: 1 }).intervalReduction, 0.12, '1 级');
        assertNear(computeSkillModifiers({ rapid_bullet: 2 }).intervalReduction, 1 - Math.pow(1 - 0.12, 2), '2 级');
        assertNear(computeSkillModifiers({ rapid_bullet: 3 }).intervalReduction, 1 - Math.pow(1 - 0.12, 3), '3 级');
        // 直接核对数值：1-0.88^2=0.2256，1-0.88^3=0.318528
        assertNear(computeSkillModifiers({ rapid_bullet: 2 }).intervalReduction, 0.2256);
        assertNear(computeSkillModifiers({ rapid_bullet: 3 }).intervalReduction, 0.318528);
        // 与「简单相加 0.12*level」不同（2 级为 0.2256 而非 0.24）
        assert.ok(Math.abs(computeSkillModifiers({ rapid_bullet: 2 }).intervalReduction - 0.24) > 1e-4);
    });

    it('pierce_bullet：extraPierce 为 1/2/3', () => {
        assert.equal(computeSkillModifiers({ pierce_bullet: 1 }).extraPierce, 1);
        assert.equal(computeSkillModifiers({ pierce_bullet: 2 }).extraPierce, 2);
        assert.equal(computeSkillModifiers({ pierce_bullet: 3 }).extraPierce, 3);
    });

    it('split_bullet：1 级 splitCount=1 / 0.6，2 级 splitCount=2 / 0.6', () => {
        const m1 = computeSkillModifiers({ split_bullet: 1 });
        assert.equal(m1.splitCount, 1);
        assert.equal(m1.splitDamageRatio, 0.6);
        const m2 = computeSkillModifiers({ split_bullet: 2 });
        assert.equal(m2.splitCount, 2);
        assert.equal(m2.splitDamageRatio, 0.6);
    });

    it('explosive_bullet：1 级 60px/0.5，2 级 90px/0.8', () => {
        const m1 = computeSkillModifiers({ explosive_bullet: 1 });
        assert.equal(m1.explosionRadius, 60);
        assert.equal(m1.explosionDamageRatio, 0.5);
        const m2 = computeSkillModifiers({ explosive_bullet: 2 });
        assert.equal(m2.explosionRadius, 90);
        assert.equal(m2.explosionDamageRatio, 0.8);
    });

    it('chain_lightning：1 级 1 目标/0.4/180px，2 级 2 目标/0.6/180px', () => {
        const m1 = computeSkillModifiers({ chain_lightning: 1 });
        assert.equal(m1.chainTargets, 1);
        assert.equal(m1.chainDamageRatio, 0.4);
        assert.equal(m1.chainRange, 180);
        const m2 = computeSkillModifiers({ chain_lightning: 2 });
        assert.equal(m2.chainTargets, 2);
        assert.equal(m2.chainDamageRatio, 0.6);
        assert.equal(m2.chainRange, 180);
    });

    it('bounce_up：extraBounces 为 1/2/3', () => {
        assert.equal(computeSkillModifiers({ bounce_up: 1 }).extraBounces, 1);
        assert.equal(computeSkillModifiers({ bounce_up: 2 }).extraBounces, 2);
        assert.equal(computeSkillModifiers({ bounce_up: 3 }).extraBounces, 3);
    });

    it('reflect_damage：reflectDamageBonus = 1.15^level - 1（乘法叠加）', () => {
        assertNear(computeSkillModifiers({ reflect_damage: 1 }).reflectDamageBonus, 0.15);
        assertNear(computeSkillModifiers({ reflect_damage: 2 }).reflectDamageBonus, Math.pow(1.15, 2) - 1);
        assertNear(computeSkillModifiers({ reflect_damage: 3 }).reflectDamageBonus, Math.pow(1.15, 3) - 1);
        // 直接核对数值：1.15^2-1=0.3225，1.15^3-1=0.520875
        assertNear(computeSkillModifiers({ reflect_damage: 2 }).reflectDamageBonus, 0.3225);
        assertNear(computeSkillModifiers({ reflect_damage: 3 }).reflectDamageBonus, 0.520875);
        // 每次反弹后的乘数 = 1 + bonus = 1.15^level
        assertNear(1 + computeSkillModifiers({ reflect_damage: 3 }).reflectDamageBonus, Math.pow(1.15, 3));
    });

    it('crit_up：critRateBonus 为 0.06/0.12/0.18', () => {
        assertNear(computeSkillModifiers({ crit_up: 1 }).critRateBonus, 0.06);
        assertNear(computeSkillModifiers({ crit_up: 2 }).critRateBonus, 0.12);
        assertNear(computeSkillModifiers({ crit_up: 3 }).critRateBonus, 0.18);
    });

    it('crit_damage：critMultiplierBonus 为 0.4/0.8/1.2', () => {
        assertNear(computeSkillModifiers({ crit_damage: 1 }).critMultiplierBonus, 0.4);
        assertNear(computeSkillModifiers({ crit_damage: 2 }).critMultiplierBonus, 0.8);
        assertNear(computeSkillModifiers({ crit_damage: 3 }).critMultiplierBonus, 1.2);
    });

    it('multi_shot：1 级 extraShots=1/spreadDeg=10，2 级 2/12', () => {
        const m1 = computeSkillModifiers({ multi_shot: 1 });
        assert.equal(m1.extraShots, 1);
        assert.equal(m1.spreadDeg, 10);
        const m2 = computeSkillModifiers({ multi_shot: 2 });
        assert.equal(m2.extraShots, 2);
        assert.equal(m2.spreadDeg, 12);
    });

    it('boomerang：boomerangCount=1，boomerangDelaySec=0.8', () => {
        const m = computeSkillModifiers({ boomerang: 1 });
        assert.equal(m.boomerangCount, 1);
        assert.equal(m.boomerangDelaySec, 0.8);
    });

    it('每个技能单独拥有 1 级时只有对应字段非 0（其余 11 个技能字段保持 0）', () => {
        // 技能 id → 该技能会写入的字段列表
        const fieldMap: Record<string, Array<keyof SkillModifiers>> = {
            strong_bullet: ['attackBonus'],
            rapid_bullet: ['intervalReduction'],
            pierce_bullet: ['extraPierce'],
            split_bullet: ['splitCount', 'splitDamageRatio'],
            explosive_bullet: ['explosionRadius', 'explosionDamageRatio'],
            chain_lightning: ['chainTargets', 'chainDamageRatio', 'chainRange'],
            bounce_up: ['extraBounces'],
            reflect_damage: ['reflectDamageBonus'],
            crit_up: ['critRateBonus'],
            crit_damage: ['critMultiplierBonus'],
            multi_shot: ['extraShots', 'spreadDeg'],
            boomerang: ['boomerangCount', 'boomerangDelaySec'],
        };
        const allFields = Object.keys(emptyModifiers()) as Array<keyof SkillModifiers>;
        for (const skill of SKILLS) {
            const mods = computeSkillModifiers({ [skill.id]: 1 });
            const own = new Set(fieldMap[skill.id]);
            for (const field of allFields) {
                if (own.has(field)) {
                    assert.notEqual(mods[field], 0, `${skill.id} 应使 ${field} 非 0`);
                } else {
                    assert.equal(mods[field], 0, `${skill.id} 不应影响 ${field}`);
                }
            }
        }
    });
});

describe('computeSkillModifiers 叠加、边界与非法输入', () => {
    it('v1 技能（除 rapid_bullet、crit_damage 外的 10 个 v1 技能）同时满级时逐字段正确派生', () => {
        // 10 个 v1 技能：strong_bullet、pierce_bullet、split_bullet、explosive_bullet、
        // chain_lightning、bounce_up、reflect_damage、crit_up、multi_shot、boomerang —— 全部拉满
        const owned: Record<string, number> = {
            strong_bullet: 3,
            pierce_bullet: 3,
            split_bullet: 2,
            explosive_bullet: 2,
            chain_lightning: 2,
            bounce_up: 3,
            reflect_damage: 3,
            crit_up: 3,
            multi_shot: 2,
            boomerang: 1,
        };
        const mods = computeSkillModifiers(owned);
        assertNear(mods.attackBonus, 0.6);
        assert.equal(mods.extraPierce, 3);
        assert.equal(mods.splitCount, 2);
        assert.equal(mods.splitDamageRatio, 0.6);
        assert.equal(mods.explosionRadius, 90);
        assert.equal(mods.explosionDamageRatio, 0.8);
        assert.equal(mods.chainTargets, 2);
        assert.equal(mods.chainDamageRatio, 0.6);
        assert.equal(mods.chainRange, 180);
        assert.equal(mods.extraBounces, 3);
        assertNear(mods.reflectDamageBonus, Math.pow(1.15, 3) - 1);
        assertNear(mods.critRateBonus, 0.18);
        assert.equal(mods.extraShots, 2);
        assert.equal(mods.spreadDeg, 12);
        assert.equal(mods.boomerangCount, 1);
        assert.equal(mods.boomerangDelaySec, 0.8);
        // 未拥有的非 v1 技能保持为 0
        assert.equal(mods.intervalReduction, 0);
        assert.equal(mods.critMultiplierBonus, 0);
    });

    it('全部 12 个技能同时满级：叠加结果等于各技能独立满级结果的并集', () => {
        const allMax: Record<string, number> = {};
        for (const s of SKILLS) {
            allMax[s.id] = s.maxLevel;
        }
        const mods = computeSkillModifiers(allMax);
        assertNear(mods.attackBonus, 0.6);
        assertNear(mods.intervalReduction, 1 - Math.pow(0.88, 3));
        assert.equal(mods.extraPierce, 3);
        assert.equal(mods.splitCount, 2);
        assert.equal(mods.splitDamageRatio, 0.6);
        assert.equal(mods.explosionRadius, 90);
        assert.equal(mods.explosionDamageRatio, 0.8);
        assert.equal(mods.chainTargets, 2);
        assert.equal(mods.chainDamageRatio, 0.6);
        assert.equal(mods.chainRange, 180);
        assert.equal(mods.extraBounces, 3);
        assertNear(mods.reflectDamageBonus, Math.pow(1.15, 3) - 1);
        assertNear(mods.critRateBonus, 0.18);
        assertNear(mods.critMultiplierBonus, 1.2);
        assert.equal(mods.extraShots, 2);
        assert.equal(mods.spreadDeg, 12);
        assert.equal(mods.boomerangCount, 1);
        assert.equal(mods.boomerangDelaySec, 0.8);
    });

    it('多技能叠加：strong_bullet + rapid_bullet + crit_up + multi_shot 互不干扰', () => {
        const mods = computeSkillModifiers({ strong_bullet: 2, rapid_bullet: 2, crit_up: 1, multi_shot: 1 });
        assertNear(mods.attackBonus, 0.4);
        assertNear(mods.intervalReduction, 1 - 0.88 * 0.88);
        assertNear(mods.critRateBonus, 0.06);
        assert.equal(mods.extraShots, 1);
        assert.equal(mods.spreadDeg, 10);
        assert.equal(mods.extraPierce, 0);
        assert.equal(mods.splitCount, 0);
    });

    it('等级超过 maxLevel 时 clamp 到 maxLevel', () => {
        const mods = computeSkillModifiers({ strong_bullet: 99, pierce_bullet: 10, rapid_bullet: 100, boomerang: 5 });
        assertNear(mods.attackBonus, 0.6);
        assert.equal(mods.extraPierce, 3);
        assertNear(mods.intervalReduction, 1 - Math.pow(0.88, 3));
        assert.equal(mods.boomerangCount, 1);
    });

    it('等级向下取整（2.9 视为 2 级）', () => {
        assertNear(computeSkillModifiers({ strong_bullet: 2.9 }).attackBonus, 0.4);
        assert.equal(computeSkillModifiers({ pierce_bullet: 1.99 }).extraPierce, 1);
    });

    it('非法值（负数 / NaN / Infinity / 字符串 / 布尔 / null）按 0 处理', () => {
        const bad: Record<string, unknown> = {
            strong_bullet: -3,
            pierce_bullet: NaN,
            crit_up: Infinity,
            multi_shot: -Infinity,
            split_bullet: 0,
            // 非 number 类型一律视为非法：字符串 '2'、布尔 true、null、对象
            bounce_up: '2',
            explode: true,
            boomerang: null,
            chain_lightning: { level: 2 },
            crit_damage: [1],
        };
        const mods = computeSkillModifiers(bad as Record<string, number>);
        // 所有技能字段都应为 0（字符串 '2' 不再被 Number() 转成 2 级）
        for (const [key, value] of Object.entries(mods)) {
            assert.equal(value, 0, `${key} 应为 0`);
        }
    });

    it('数字字符串 / 布尔值不会被隐式转换（true → 1、\'2\' → 2 均视为非法按 0）', () => {
        const mods = computeSkillModifiers({
            strong_bullet: true,
            pierce_bullet: '3',
            crit_up: '0.5',
            multi_shot: false,
        } as unknown as Record<string, number>);
        assert.equal(mods.attackBonus, 0, 'true 不应变为 1 级');
        assert.equal(mods.extraPierce, 0, "'3' 不应变为 3 级");
        assert.equal(mods.critRateBonus, 0, "'0.5' 不应被解析");
        assert.equal(mods.extraShots, 0);
        // SkillManager 构造与 add 同样遵循该规则
        const mgr = new SkillManager({
            strong_bullet: true,
            pierce_bullet: '2',
            crit_up: 2,
        } as unknown as Record<string, number>);
        assert.equal(mgr.getLevel('strong_bullet'), 0);
        assert.equal(mgr.getLevel('pierce_bullet'), 0);
        assert.equal(mgr.getLevel('crit_up'), 2, '合法 number 仍正常生效');
        assert.deepEqual(mgr.getOwned(), { crit_up: 2 });
    });

    it('未知 skill id 被忽略，不产生任何字段', () => {
        const mods = computeSkillModifiers({
            not_a_skill: 3,
            '': 5,
            strong_bullet_typo: 2,
        } as Record<string, number>);
        for (const [key, value] of Object.entries(mods)) {
            assert.equal(value, 0, `${key} 应为 0`);
        }
    });

    it('原型键（__proto__ / toString / constructor / hasOwnProperty）不会生效，也不抛错', () => {
        // 1. 通过 JSON.parse 构造含自有 __proto__ 属性的对象（普通对象字面量中的 __proto__ 会改原型而非自有属性）
        const withProtoKey = JSON.parse('{"__proto__": {"attackBonus": 5}, "toString": 3, "constructor": 2, "hasOwnProperty": 1}') as Record<string, number>;
        const mods = computeSkillModifiers(withProtoKey);
        for (const [key, value] of Object.entries(mods)) {
            assert.equal(value, 0, `${key} 不应被原型键污染`);
        }
        // 2. 对象原型上被污染时仍不应生效
        const polluted = Object.create({ strong_bullet: 3 }) as Record<string, number>;
        const mods2 = computeSkillModifiers(polluted);
        assert.equal(mods2.attackBonus, 0, '继承自原型的等级不应生效');
        // 3. 普通空对象不会因 toString 等原型方法抛错
        assert.doesNotThrow(() => computeSkillModifiers({} as Record<string, number>));
        assert.doesNotThrow(() => computeSkillModifiers({ toString: 1 } as unknown as Record<string, number>));
    });
});

describe('SkillManager 状态管理', () => {
    it('构造时可传初始状态；getOwned 返回副本，修改副本不影响内部', () => {
        const mgr = new SkillManager({ strong_bullet: 2, pierce_bullet: 1 });
        assert.equal(mgr.getLevel('strong_bullet'), 2);
        assert.equal(mgr.getLevel('pierce_bullet'), 1);
        const owned = mgr.getOwned();
        assert.deepEqual(owned, { strong_bullet: 2, pierce_bullet: 1 });
        owned.strong_bullet = 99;
        delete (owned as Record<string, number | undefined>).pierce_bullet;
        assert.equal(mgr.getLevel('strong_bullet'), 2, '修改副本不应影响内部状态');
        assert.equal(mgr.getLevel('pierce_bullet'), 1);
    });

    it('构造时非法等级/未知 id/原型键被规整与忽略', () => {
        const polluted = JSON.parse('{"__proto__": {"strong_bullet": 3}}') as Record<string, number>;
        const mgr = new SkillManager({
            ...polluted,
            strong_bullet: 99,
            pierce_bullet: -2,
            crit_up: NaN,
            unknown_skill: 5,
        } as Record<string, number>);
        assert.equal(mgr.getLevel('strong_bullet'), 3, '超上限 clamp 到 maxLevel');
        assert.equal(mgr.getLevel('pierce_bullet'), 0);
        assert.equal(mgr.getLevel('crit_up'), 0);
        assert.equal(mgr.getLevel('unknown_skill'), 0);
        assert.deepEqual(mgr.getOwned(), { strong_bullet: 3 });
    });

    it('getLevel：未知 id 返回 0', () => {
        const mgr = new SkillManager();
        assert.equal(mgr.getLevel('nope'), 0);
        assert.equal(mgr.getLevel('__proto__'), 0);
        assert.equal(mgr.getLevel('toString'), 0);
    });

    it('addOrLevelUp：逐级提升并返回新等级；未知 id 返回 0；满级后返回当前等级', () => {
        const mgr = new SkillManager();
        assert.equal(mgr.addOrLevelUp('strong_bullet'), 1);
        assert.equal(mgr.addOrLevelUp('strong_bullet'), 2);
        assert.equal(mgr.addOrLevelUp('strong_bullet'), 3);
        assert.equal(mgr.addOrLevelUp('strong_bullet'), 3, '满级后不再增加');
        assert.equal(mgr.getLevel('strong_bullet'), 3);
        assert.equal(mgr.addOrLevelUp('unknown'), 0);
        assert.equal(mgr.addOrLevelUp('__proto__'), 0);
        // 单级技能 boomerang
        assert.equal(mgr.addOrLevelUp('boomerang'), 1);
        assert.equal(mgr.addOrLevelUp('boomerang'), 1);
    });

    it('canUpgrade：未满级为 true，满级/未知/原型键为 false', () => {
        const mgr = new SkillManager();
        assert.equal(mgr.canUpgrade('strong_bullet'), true);
        mgr.addOrLevelUp('strong_bullet');
        mgr.addOrLevelUp('strong_bullet');
        assert.equal(mgr.canUpgrade('strong_bullet'), true);
        mgr.addOrLevelUp('strong_bullet');
        assert.equal(mgr.canUpgrade('strong_bullet'), false);
        assert.equal(mgr.canUpgrade('not_exist'), false);
        assert.equal(mgr.canUpgrade('toString'), false);
        const mgr2 = new SkillManager({ boomerang: 1 });
        assert.equal(mgr2.canUpgrade('boomerang'), false);
    });

    it('getModifiers：初始缓存正确，升级后失效并重算', () => {
        const mgr = new SkillManager();
        assert.equal(mgr.getModifiers().attackBonus, 0);
        // 返回对象应是同一引用（缓存）；升级后换新对象
        const first = mgr.getModifiers();
        assert.equal(mgr.getModifiers(), first, '未变化时应返回缓存');
        mgr.addOrLevelUp('strong_bullet');
        const second = mgr.getModifiers();
        assert.notEqual(second, first, '升级后应重算');
        assertNear(second.attackBonus, 0.2);
        mgr.addOrLevelUp('strong_bullet');
        assertNear(mgr.getModifiers().attackBonus, 0.4);
    });

    it('getChoices：只从 v1 未满级技能中抽取且不重复；注入 rng 时确定性', () => {
        // 固定 rng = 0：每次选权重累计中第一个（common 60 权重范围内的第一个）
        const mgr = new SkillManager({}, () => 0);
        const choices = mgr.getChoices(3);
        assert.equal(choices.length, 3);
        assert.equal(new Set(choices.map((c) => c.id)).size, 3, '候选不重复');
        for (const c of choices) {
            assert.equal(c.v1, true, '只抽 v1 技能');
            assert.equal(getSkillById(c.id), c);
        }
        // 两次调用结果一致（确定性）
        const again = mgr.getChoices(3);
        assert.deepEqual(again.map((c) => c.id), choices.map((c) => c.id));
        // 同一个 rng 序列下，新实例结果相同
        const seq = [0.1, 0.5, 0.9];
        const makeRng = (): (() => number) => {
            let i = 0;
            return () => seq[i++ % seq.length];
        };
        const a = new SkillManager({}, makeRng()).getChoices(3);
        const b = new SkillManager({}, makeRng()).getChoices(3);
        assert.deepEqual(a.map((c) => c.id), b.map((c) => c.id));
    });

    it('getChoices：满级的 v1 技能不再出现在候选中；全部满级时返回空数组', () => {
        const owned: Record<string, number> = {};
        for (const s of SKILLS) {
            if (s.v1) {
                owned[s.id] = s.maxLevel;
            }
        }
        const mgr = new SkillManager(owned);
        assert.deepEqual(mgr.getChoices(3), []);

        // 只留一个未满级：multi_shot 1 级
        const owned2 = { ...owned };
        owned2.multi_shot = 1;
        const mgr2 = new SkillManager(owned2);
        const choices = mgr2.getChoices(3);
        assert.equal(choices.length, 1);
        assert.equal(choices[0].id, 'multi_shot');
    });

    it('getChoices 结果元素是 SKILLS 中的冻结定义对象', () => {
        const mgr = new SkillManager({}, () => 0);
        const choices: SkillDef[] = mgr.getChoices(3);
        for (const c of choices) {
            assert.ok(Object.isFrozen(c), `${c.id} 应为冻结定义`);
            assert.ok(SKILLS.includes(c), '应来自 SKILLS');
        }
    });
});
