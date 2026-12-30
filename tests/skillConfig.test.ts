/**
 * SkillConfig 抽取逻辑测试
 *
 * 覆盖：getV1Skills / getUpgradableSkills / rollSkillChoices：
 *  - 注入确定性 rng 时返回 3 个不重复且不含已满级；
 *  - 稀有度权重边界；
 *  - 可选不足 3 个时返回实际数量；
 *  - 满级池为空时返回 []；
 *  - 统计分布：同一候选池下 common 被抽中次数显著多于 rare 多于 epic。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    RARITY_WEIGHT,
    SKILLS,
    getSkillById,
    getUpgradableSkills,
    getV1Skills,
    isSkillMaxed,
    rollSkillChoices,
    type SkillDef,
} from '../assets/scripts/skill/SkillConfig';

/** 构造一个按固定序列依次返回的确定性 rng（序列耗尽后循环） */
function seqRng(values: number[]): () => number {
    let i = 0;
    return () => {
        const v = values[i % values.length];
        i++;
        return v;
    };
}

/** 固定返回同一个值的 rng */
function constRng(v: number): () => number {
    return () => v;
}

describe('getV1Skills / getUpgradableSkills', () => {
    it('getV1Skills 正好 10 个且全部 v1=true', () => {
        const v1 = getV1Skills();
        assert.equal(v1.length, 10);
        assert.ok(v1.every((s) => s.v1));
        assert.ok(v1.every((s) => getSkillById(s.id) === s));
    });

    it('owned 为空时，可选池正好是 v1 的 10 个技能', () => {
        const pool = getUpgradableSkills({});
        assert.deepEqual(pool.map((s) => s.id).sort(), getV1Skills().map((s) => s.id).sort());
    });

    it('v1=false 的技能即使未满级也不在可选池中', () => {
        const pool = getUpgradableSkills({});
        const ids = new Set(pool.map((s) => s.id));
        for (const s of SKILLS) {
            if (!s.v1) {
                assert.equal(ids.has(s.id), false, `${s.id} v1=false 不应进入可选池`);
            }
        }
    });

    it('已满级或超过 maxLevel 的技能被排除', () => {
        const pool = getUpgradableSkills({ strong_bullet: 3, pierce_bullet: 5, boomerang: 0 });
        const ids = pool.map((s) => s.id);
        assert.equal(ids.includes('strong_bullet'), false);
        assert.equal(ids.includes('pierce_bullet'), false);
        assert.equal(pool.length, 8);
    });

    it('等级非法值（负数/小数/NaN）按 0 处理，未开始叠加仍可选', () => {
        const pool = getUpgradableSkills({ strong_bullet: -1, crit_up: NaN, multi_shot: 0.9 });
        const ids = new Set(pool.map((s) => s.id));
        assert.ok(ids.has('strong_bullet'));
        assert.ok(ids.has('crit_up'));
        assert.ok(ids.has('multi_shot'));
        assert.equal(pool.length, 10);
    });

    it('isSkillMaxed 判断正确', () => {
        const multi = getSkillById('multi_shot') as SkillDef;
        assert.equal(isSkillMaxed(multi, {}), false);
        assert.equal(isSkillMaxed(multi, { multi_shot: 1 }), false);
        assert.equal(isSkillMaxed(multi, { multi_shot: 2 }), true);
    });
});

describe('rollSkillChoices 确定性抽取', () => {
    it('默认抽取 3 个，不重复，且全部来自 v1 未满级池', () => {
        const owned = { strong_bullet: 0 };
        const picks = rollSkillChoices(owned, 3, seqRng([0.1, 0.5, 0.9]));
        assert.equal(picks.length, 3);
        const ids = new Set(picks.map((s) => s.id));
        assert.equal(ids.size, 3, '3 个技能不能重复');
        for (const s of picks) {
            assert.equal(s.v1, true);
            assert.equal(isSkillMaxed(s, owned), false);
        }
    });

    it('不传 count 时默认 count=3；不传 rng 时使用 Math.random 仍返回 3 个不重复', () => {
        const picks = rollSkillChoices({});
        assert.equal(picks.length, 3);
        assert.equal(new Set(picks.map((s) => s.id)).size, 3);
    });

    it('注入固定 rng=0 时按候选池顺序取前 3 个，且不重复', () => {
        // 候选池顺序与 SKILLS 一致：v1 技能为 strong, pierce, split, explosive, chain, bounce, crit_up, multi
        const picks = rollSkillChoices({}, 3, constRng(0));
        assert.deepEqual(picks.map((s) => s.id), ['strong_bullet', 'pierce_bullet', 'split_bullet']);
    });

    it('注入 rng 接近 1 时选中候选池最后一个，第二轮选倒数第二个（不重复）', () => {
        const picks = rollSkillChoices({}, 3, constRng(0.999999));
        // 当前 v1 总权重 360：common 240、rare 90（split/reflect/boomerang）、epic 30。
        // 加权不重复抽样在 rng≈1 时依次取候选池尾部：boomerang → multi_shot → crit_up。
        assert.equal(picks.length, 3);
        assert.equal(new Set(picks.map((s) => s.id)).size, 3);
        assert.deepEqual(picks.map((s) => s.id), ['boomerang', 'multi_shot', 'crit_up']);
    });

    it('rng 返回 1 时也不越界（落在最后一个元素）', () => {
        const picks = rollSkillChoices({}, 3, constRng(1));
        assert.equal(picks.length, 3);
        assert.equal(new Set(picks.map((s) => s.id)).size, 3);
    });

    it('rng 返回非法值 NaN 时按 0 处理不崩溃', () => {
        const picks = rollSkillChoices({}, 3, constRng(NaN));
        assert.equal(picks.length, 3);
        assert.equal(new Set(picks.map((s) => s.id)).size, 3);
    });

    it('已满级技能不会出现在结果中', () => {
        // 把前 5 个 v1 技能全部满级，只剩 bounce_up, crit_up, multi_shot
        const owned = {
            strong_bullet: 3,
            pierce_bullet: 3,
            split_bullet: 2,
            explosive_bullet: 2,
            chain_lightning: 2,
        };
        const picks = rollSkillChoices(owned, 3, seqRng([0, 0.5, 0.99]));
        assert.deepEqual(picks.map((s) => s.id).sort(), ['boomerang', 'bounce_up', 'crit_up']);
    });

    it('可选不足 3 个时返回实际数量（2 个、1 个）', () => {
        const eightMaxed = {
            strong_bullet: 3, pierce_bullet: 3, split_bullet: 2,
            explosive_bullet: 2, chain_lightning: 2, bounce_up: 3,
            reflect_damage: 3, boomerang: 1,
        };
        const two = rollSkillChoices(eightMaxed, 3, constRng(0.3));
        assert.equal(two.length, 2);
        assert.deepEqual(two.map((s) => s.id).sort(), ['crit_up', 'multi_shot']);

        const nineMaxed = { ...eightMaxed, crit_up: 3 };
        const one = rollSkillChoices(nineMaxed, 3, constRng(0.3));
        assert.equal(one.length, 1);
        assert.equal(one[0].id, 'multi_shot');
    });

    it('满级池为空时返回 []', () => {
        const allMaxed: Record<string, number> = {};
        for (const s of SKILLS) {
            allMaxed[s.id] = s.maxLevel;
        }
        assert.deepEqual(rollSkillChoices(allMaxed, 3, constRng(0.5)), []);
        assert.deepEqual(rollSkillChoices(allMaxed, 3), []);
    });

    it('count=0 或负数时返回 []', () => {
        assert.deepEqual(rollSkillChoices({}, 0, constRng(0.5)), []);
        assert.deepEqual(rollSkillChoices({}, -2, constRng(0.5)), []);
    });

    it('count 大于候选数时返回全部候选（10 个），顺序随机但不重复', () => {
        const picks = rollSkillChoices({}, 20, seqRng([0.25, 0.75, 0.1, 0.9, 0.4, 0.6, 0.05, 0.95, 0.2, 0.8]));
        assert.equal(picks.length, 10);
        assert.equal(new Set(picks.map((s) => s.id)).size, 10);
        assert.deepEqual(picks.map((s) => s.id).sort(), getV1Skills().map((s) => s.id).sort());
    });
});

describe('rollSkillChoices 稀有度权重', () => {
    /** 简易可复现 LCG（避免依赖 Math.random，保证测试确定） */
    function makeLcg(seed: number): () => number {
        let state = seed >>> 0;
        return () => {
            state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
            return state / 0x100000000;
        };
    }

    it('权重边界：rng 落在 common 的权重区间内选中对应技能，区间起点边界正确', () => {
        // 当前候选池顺序：strong(60) pierce(60) split(30) explosive(10) chain(10)
        // bounce(60) reflect(30) crit_up(60) multi(10) boomerang(30)；总权重 360。
        assert.equal(rollSkillChoices({}, 1, constRng(0))[0].id, 'strong_bullet');
        assert.equal(rollSkillChoices({}, 1, constRng(59.9 / 360))[0].id, 'strong_bullet');
        assert.equal(rollSkillChoices({}, 1, constRng(60 / 360))[0].id, 'pierce_bullet');
        assert.equal(rollSkillChoices({}, 1, constRng(119.9 / 360))[0].id, 'pierce_bullet');
        assert.equal(rollSkillChoices({}, 1, constRng(260 / 360))[0].id, 'crit_up');
        assert.equal(rollSkillChoices({}, 1, constRng(319.9 / 360))[0].id, 'crit_up');
    });

    it('权重边界：rare 区间（30 宽）选中对应稀有技能，epic 区间（各 10 宽）选中史诗技能', () => {
        // split 为 rare（权重 30，区间 120-150）
        assert.equal(rollSkillChoices({}, 1, constRng(120 / 360))[0].id, 'split_bullet');
        assert.equal(rollSkillChoices({}, 1, constRng(149.9 / 360))[0].id, 'split_bullet');
        assert.equal(rollSkillChoices({}, 1, constRng(120 / 360))[0].rarity, 'rare');
        // explosive / chain / multi 为 epic（权重各 10）
        assert.equal(rollSkillChoices({}, 1, constRng(150 / 360))[0].id, 'explosive_bullet');
        assert.equal(rollSkillChoices({}, 1, constRng(159.9 / 360))[0].id, 'explosive_bullet');
        assert.equal(rollSkillChoices({}, 1, constRng(160 / 360))[0].id, 'chain_lightning');
        assert.equal(rollSkillChoices({}, 1, constRng(320 / 360))[0].id, 'multi_shot');
        assert.equal(rollSkillChoices({}, 1, constRng(329.9 / 360))[0].id, 'multi_shot');
        // reflect/boomerang 为新增 rare 技能；用区间内侧值避免浮点边界误差。
        assert.equal(rollSkillChoices({}, 1, constRng((230 + 0.1) / 360))[0].id, 'reflect_damage');
        assert.equal(rollSkillChoices({}, 1, constRng((330 + 0.1) / 360))[0].id, 'boomerang');
    });

    it('候选池中各稀有度总权重按 RARITY_WEIGHT 计算（统计 6000 次单选，频率近似权重比例）', () => {
        const rng = makeLcg(12345);
        const counts: Record<string, number> = { common: 0, rare: 0, epic: 0 };
        const N = 6000;
        for (let i = 0; i < N; i++) {
            const picks = rollSkillChoices({}, 1, rng);
            assert.equal(picks.length, 1);
            counts[picks[0].rarity]++;
        }
        // 当前 v1 中 common 4 个、rare 3 个、epic 3 个：理论占比 240/360、90/360、30/360。
        assert.ok(Math.abs(counts.common / N - 240 / 360) < 0.03, `common 占比 ${counts.common / N}`);
        assert.ok(Math.abs(counts.rare / N - 90 / 360) < 0.03, `rare 占比 ${counts.rare / N}`);
        assert.ok(Math.abs(counts.epic / N - 30 / 360) < 0.03, `epic 占比 ${counts.epic / N}`);
        assert.ok(counts.common > counts.rare && counts.common > counts.epic);
    });

    it('单个技能被抽中的概率与其稀有度权重成正比（common 技能远高于 epic 技能）', () => {
        // 构造只保留 1 个 v1 技能的场景无法直接控制池子，改为看「epic 技能 multi_shot 被三选一选中」的统计：
        // 8 个候选，3 轮加权不重复抽样，遍历多次后统计各技能出现次数，common 应明显高于 epic。
        const rng = makeLcg(987654321);
        const seen: Record<string, number> = {};
        const ROUNDS = 3000;
        for (let i = 0; i < ROUNDS; i++) {
            const picks = rollSkillChoices({}, 3, rng);
            assert.equal(picks.length, 3);
            for (const s of picks) {
                seen[s.id] = (seen[s.id] ?? 0) + 1;
            }
        }
        const commonTotal = ['strong_bullet', 'pierce_bullet', 'bounce_up', 'crit_up']
            .reduce((sum, id) => sum + (seen[id] ?? 0), 0);
        const epicTotal = ['explosive_bullet', 'chain_lightning', 'multi_shot']
            .reduce((sum, id) => sum + (seen[id] ?? 0), 0);
        const rareTotal = ['split_bullet', 'reflect_damage', 'boomerang']
            .reduce((sum, id) => sum + (seen[id] ?? 0), 0);
        assert.equal(commonTotal + epicTotal + rareTotal, ROUNDS * 3);
        assert.ok(commonTotal > epicTotal * 3, `common=${commonTotal} 应远高于 epic=${epicTotal}`);
        assert.equal(RARITY_WEIGHT.common, 60);
    });
});
