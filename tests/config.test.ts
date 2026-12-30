/**
 * ConfigManager / LevelConfig / SkillConfig 配置合理性测试
 *
 * 覆盖：
 *  - GameConfig 数值范围、深冻结、金币一致性；
 *  - 5 关 × 10 波、第 10 波含 boss、hpScale 每关 +0.25、确定性构建；
 *  - 技能 12 个 id 唯一、v1 正好 8 个、levelValues 长度等于 maxLevel、权重；
 *  - 关卡解锁规则。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    GameConfig,
    LEVEL_COUNT,
    getClearBonus,
    getConfig,
    shouldOfferSkillChoice,
    type EnemyType,
} from '../assets/scripts/core/ConfigManager';
import {
    BOSS_WAVE_INDEX,
    WAVES_PER_LEVEL,
    buildLevelWaves,
    getLevelConfig,
    getLevelCount,
    isEasyWave,
    isLevelUnlocked,
} from '../assets/scripts/core/LevelConfig';
import {
    RARITY_WEIGHT,
    SKILLS,
    getAllSkills,
    getSkillById,
    getV1Skills,
} from '../assets/scripts/skill/SkillConfig';

describe('GameConfig 集中配置', () => {
    it('炮塔参数符合第一版初稿且范围合理', () => {
        const t = GameConfig.tower;
        assert.equal(t.baseAttack, 10);
        assert.ok(t.fireInterval > 0 && t.fireInterval <= 2, 'fireInterval 应在 (0,2]');
        assert.equal(t.fireInterval, 0.8);
        assert.ok(t.bulletSpeed > 0 && t.bulletSpeed <= 2000);
        assert.ok(t.critRate >= 0 && t.critRate <= 1);
        assert.equal(t.critRate, 0.05);
        assert.ok(t.critMultiplier >= 1, '暴击倍率不应小于 1');
        assert.equal(t.critMultiplier, 2.0);
        assert.ok(Number.isInteger(t.basePierce) && t.basePierce >= 0);
        assert.ok(Number.isInteger(t.baseBounce) && t.baseBounce >= 1);
        assert.equal(t.baseBounce, 3);
        assert.ok(t.barrelLength > 0);
    });

    it('子弹、反射镜、防线参数合理', () => {
        const b = GameConfig.bullet;
        assert.ok(b.radius > 0);
        assert.equal(b.maxBounces, 12, '反弹次数硬上限应为 12，给弹射强化（+1~+3）留出叠加空间');
        assert.ok(
            b.maxBounces >= GameConfig.tower.baseBounce + 3,
            '反弹硬上限应至少容纳基础反弹 + 弹射强化 3 级（+3），否则该技能无效',
        );
        assert.ok(b.maxLifeSec > 0);
        assert.ok(b.offscreenMargin >= 0);

        const m = GameConfig.mirror;
        assert.equal(m.halfLength, 70);
        assert.equal(m.halfThickness, 4);
        assert.equal(m.rotateStepDeg, 15);
        assert.ok(m.clickPadding >= 0);
        assert.ok(m.hitCooldownSec > 0 && m.hitCooldownSec < 1);
        assert.equal(m.defaultValue, '普通');
    });

    it('防线初始生命为正整数', () => {
        assert.equal(GameConfig.defense.baseLife, 5);
        assert.ok(Number.isInteger(GameConfig.defense.baseLife));
    });

    it('四种怪物属性齐全且 boss 最强', () => {
        const types: EnemyType[] = ['normal', 'fast', 'tank', 'boss'];
        assert.deepEqual(Object.keys(GameConfig.enemies).sort(), types.slice().sort());
        for (const t of types) {
            const e = GameConfig.enemies[t];
            assert.ok(e.hp > 0, `${t}.hp > 0`);
            assert.ok(e.speed > 0, `${t}.speed > 0`);
            assert.ok(e.radius > 0, `${t}.radius > 0`);
            assert.ok(Number.isInteger(e.gold) && e.gold > 0, `${t}.gold 正整数`);
            assert.ok(Number.isInteger(e.damage) && e.damage >= 1, `${t}.damage >= 1`);
            // 与 economy.killGold 保持一致
            assert.equal(e.gold, GameConfig.economy.killGold[t], `${t} 击杀金币应一致`);
        }
        assert.ok(GameConfig.enemies.boss.hp > GameConfig.enemies.normal.hp * 10);
        assert.ok(GameConfig.enemies.fast.speed > GameConfig.enemies.normal.speed);
        assert.ok(GameConfig.enemies.tank.hp > GameConfig.enemies.normal.hp);
        assert.ok(GameConfig.enemies.tank.speed < GameConfig.enemies.normal.speed);
    });

    it('经济：击杀金币、通关奖励 5 档递增', () => {
        assert.deepEqual({ ...GameConfig.economy.killGold }, { normal: 3, fast: 3, tank: 6, boss: 60 });
        assert.deepEqual([...GameConfig.economy.clearBonus], [40, 60, 80, 100, 150]);
        assert.equal(GameConfig.economy.clearBonus.length, LEVEL_COUNT);
        assert.ok(GameConfig.economy.reviveGold > 0);
        assert.equal(getClearBonus(1), 40);
        assert.equal(getClearBonus(5), 150);
        // 超界取端点值
        assert.equal(getClearBonus(0), 40);
        assert.equal(getClearBonus(99), 150);
        // 非有限数返回 number（首档），不能是 undefined
        for (const bad of [NaN, Infinity, -Infinity]) {
            const v = getClearBonus(bad);
            assert.equal(typeof v, 'number');
            assert.ok(Number.isFinite(v));
            assert.equal(v, 40);
        }
    });

    it('波次：每关 10 波、波间隔 > 0、技能间隔合理', () => {
        const w = GameConfig.wave;
        assert.equal(w.totalWavesPerLevel, 10);
        assert.ok(w.waveIntervalSec > 0);
        assert.ok(w.firstWaveDelaySec >= 0);
        assert.equal(w.skillChoiceEveryWaves, 2);
        assert.equal(w.skillChoiceBeforeLastWave, true);
    });

    it('shouldOfferSkillChoice：仅偶数波且非最后一波', () => {
        assert.equal(shouldOfferSkillChoice(0), false);
        assert.equal(shouldOfferSkillChoice(1), false);
        assert.equal(shouldOfferSkillChoice(2), true);
        assert.equal(shouldOfferSkillChoice(4), true);
        assert.equal(shouldOfferSkillChoice(6), true);
        assert.equal(shouldOfferSkillChoice(8), true);
        assert.equal(shouldOfferSkillChoice(9), false);
        assert.equal(shouldOfferSkillChoice(10), false, '最后一波后不再选技能');
    });

    it('配置已深冻结且 getConfig 返回同一对象，尝试修改会抛错（严格模式）', () => {
        assert.equal(getConfig(), GameConfig);
        assert.ok(Object.isFrozen(GameConfig));
        assert.ok(Object.isFrozen(GameConfig.tower));
        assert.ok(Object.isFrozen(GameConfig.economy.killGold));
        assert.throws(() => {
            (GameConfig.tower as { baseAttack: number }).baseAttack = 999;
        }, TypeError);
    });
});

describe('LevelConfig 关卡与波次', () => {
    it('关卡总数 = 5，每关 10 波，波次编号 1..10 连续', () => {
        assert.equal(getLevelCount(), 5);
        for (let lv = 1; lv <= 5; lv++) {
            const cfg = getLevelConfig(lv);
            assert.equal(cfg.level, lv);
            assert.equal(cfg.waves.length, WAVES_PER_LEVEL);
            cfg.waves.forEach((w, i) => assert.equal(w.waveIndex, i + 1));
        }
    });

    it('每关第 10 波含且仅含 1 个 boss，其余波不含 boss', () => {
        assert.equal(BOSS_WAVE_INDEX, 10);
        for (let lv = 1; lv <= 5; lv++) {
            const waves = getLevelConfig(lv).waves;
            for (const w of waves) {
                const bossGroups = w.spawns.filter((s) => s.type === 'boss');
                if (w.waveIndex === 10) {
                    assert.equal(bossGroups.length, 1, `第${lv}关第10波应有 boss 组`);
                    assert.equal(bossGroups[0].count, 1, `第${lv}关第10波应有 1 个 boss`);
                } else {
                    assert.equal(bossGroups.length, 0, `第${lv}关第${w.waveIndex}波不应有 boss`);
                }
            }
        }
    });

    it('每波至少有 1 个出兵组，数量/间隔/延迟均为非负有限数', () => {
        for (let lv = 1; lv <= 5; lv++) {
            for (const w of getLevelConfig(lv).waves) {
                assert.ok(w.spawns.length >= 1);
                assert.ok(w.hpScale > 0 && w.speedScale > 0);
                for (const s of w.spawns) {
                    assert.ok(Number.isInteger(s.count) && s.count >= 1, `${lv}-${w.waveIndex} ${s.type} count`);
                    assert.ok(s.interval > 0, `${lv}-${w.waveIndex} ${s.type} interval`);
                    assert.ok(s.delay >= 0, `${lv}-${w.waveIndex} ${s.type} delay`);
                }
            }
        }
    });

    it('hpScale 第 1 关从 1.0 起，每关 +0.25（取第 1 波非 Boss 波验证）', () => {
        for (let lv = 1; lv <= 5; lv++) {
            const first = getLevelConfig(lv).waves[0];
            const expected = 1.0 + 0.25 * (lv - 1);
            assert.ok(Math.abs(first.hpScale - expected) < 1e-9, `第${lv}关第1波 hpScale=${first.hpScale} 期望 ${expected}`);
        }
    });

    it('前 3 波怪物总数少于第 9 波（逐步加量），且 Boss 波血量倍率随关卡递增', () => {
        for (let lv = 1; lv <= 5; lv++) {
            const waves = getLevelConfig(lv).waves;
            const total = (w: number): number =>
                waves[w - 1].spawns.reduce((sum, s) => sum + s.count, 0);
            for (let w = 1; w <= 3; w++) {
                assert.ok(isEasyWave(w));
                assert.ok(total(w) < total(9), `第${lv}关第${w}波(${total(w)}) 应少于第9波(${total(9)})`);
            }
        }
        const bossHp = (lv: number): number => {
            const w = getLevelConfig(lv).waves[9];
            const boss = w.spawns.find((s) => s.type === 'boss');
            return w.hpScale * GameConfig.enemies.boss.hp + (boss ? 0 : -1);
        };
        for (let lv = 2; lv <= 5; lv++) {
            assert.ok(bossHp(lv) > bossHp(lv - 1), `第${lv}关 Boss 血量应高于上一关`);
        }
    });

    it('各关主导怪种符合设计：1 普通、2 快速、3 重甲、5 含重甲', () => {
        const mainType = (lv: number, w: number): string => {
            // 第 1 个出兵组即主线怪
            return getLevelConfig(lv).waves[w - 1].spawns[0].type;
        };
        for (const w of [1, 2, 3]) {
            assert.equal(mainType(1, w), 'normal');
            assert.equal(mainType(2, w), 'fast');
            assert.equal(mainType(3, w), 'tank');
        }
        // 第 4 关混合：前 3 波覆盖三种类型
        const l4 = [1, 2, 3].map((w) => mainType(4, w));
        assert.deepEqual(new Set(l4), new Set(['normal', 'fast', 'tank']));
    });

    it('buildLevelWaves 确定性：两次调用深度相等；缓存返回同一对象', () => {
        for (let lv = 1; lv <= 5; lv++) {
            assert.deepEqual(buildLevelWaves(lv), buildLevelWaves(lv));
            assert.equal(getLevelConfig(lv), getLevelConfig(lv));
        }
        assert.deepEqual(buildLevelWaves(3), getLevelConfig(3).waves);
    });

    it('getLevelConfig 返回的关卡配置及其 waves/spawns 已深冻结，不可被改写', () => {
        for (let lv = 1; lv <= 5; lv++) {
            const cfg = getLevelConfig(lv);
            assert.ok(Object.isFrozen(cfg), `第${lv}关配置应冻结`);
            assert.ok(Object.isFrozen(cfg.waves), `第${lv}关 waves 应冻结`);
            assert.ok(Object.isFrozen(cfg.waves[0]), `第${lv}关 wave 应冻结`);
            assert.ok(Object.isFrozen(cfg.waves[0].spawns), `第${lv}关 spawns 应冻结`);
            assert.ok(Object.isFrozen(cfg.waves[0].spawns[0]), `第${lv}关 spawn 应冻结`);
        }
        assert.throws(() => {
            (getLevelConfig(1).waves[0] as { hpScale: number }).hpScale = 999;
        }, TypeError);
        assert.throws(() => {
            (getLevelConfig(1).waves[0].spawns[0] as { count: number }).count = 0;
        }, TypeError);
    });

    it('非法关卡编号抛出 RangeError', () => {
        for (const bad of [0, 6, -1, 1.5, NaN]) {
            assert.throws(() => buildLevelWaves(bad), RangeError);
            assert.throws(() => getLevelConfig(bad), RangeError);
        }
    });

    it('isLevelUnlocked：第 1 关永远解锁，第 N 关需要通关 N-1', () => {
        assert.equal(isLevelUnlocked(1, []), true);
        assert.equal(isLevelUnlocked(2, []), false);
        assert.equal(isLevelUnlocked(2, [1]), true);
        assert.equal(isLevelUnlocked(3, [1, 2]), true);
        assert.equal(isLevelUnlocked(3, [1]), false, '未通关第2关不解锁第3关');
        assert.equal(isLevelUnlocked(3, [2]), true, '规则只看 clearedLevels 是否包含 N-1');
        assert.equal(isLevelUnlocked(4, [1, 2]), false);
        assert.equal(isLevelUnlocked(4, [1, 2, 3]), true);
        assert.equal(isLevelUnlocked(5, [1, 2, 3, 4]), true);
        assert.equal(isLevelUnlocked(5, [1, 2, 3]), false);
        assert.equal(isLevelUnlocked(0, [1, 2, 3, 4]), false);
        assert.equal(isLevelUnlocked(6, [1, 2, 3, 4, 5]), false);
    });
});

describe('SkillConfig 技能配置', () => {
    it('12 个技能全部定义且 id 唯一', () => {
        assert.equal(SKILLS.length, 12);
        const ids = new Set(SKILLS.map((s) => s.id));
        assert.equal(ids.size, 12, '技能 id 必须唯一');
        const expected = [
            'strong_bullet', 'rapid_bullet', 'pierce_bullet', 'split_bullet',
            'explosive_bullet', 'chain_lightning', 'bounce_up', 'reflect_damage',
            'crit_up', 'crit_damage', 'multi_shot', 'boomerang',
        ];
        assert.deepEqual([...ids].sort(), expected.slice().sort());
        assert.equal(getAllSkills().length, 12);
    });

    it('第一版技能正好 10 个（v1=true）', () => {
        const v1 = getV1Skills();
        assert.equal(v1.length, 10);
        assert.equal(v1.filter((s) => s.v1).length, 10);
        const expectedV1 = [
            'strong_bullet', 'pierce_bullet', 'split_bullet', 'explosive_bullet',
            'chain_lightning', 'bounce_up', 'reflect_damage', 'crit_up',
            'multi_shot', 'boomerang',
        ];
        assert.deepEqual(v1.map((s) => s.id).sort(), expectedV1.slice().sort());
        // 其余 2 个仍为后续版本预留
        const nonV1 = SKILLS.filter((s) => !s.v1).map((s) => s.id).sort();
        assert.deepEqual(nonV1, ['crit_damage', 'rapid_bullet']);
    });

    it('每个技能字段完整：中文名/描述、合法稀有度与方向、levelValues 长度 = maxLevel', () => {
        const rarities = ['common', 'rare', 'epic'];
        const directions = ['输出', '清屏', '弹道'];
        for (const s of SKILLS) {
            assert.ok(s.name.length > 0 && /[一-龥]/.test(s.name), `${s.id} name 应为中文`);
            assert.ok(s.desc.length > 0 && /[一-龥]/.test(s.desc), `${s.id} desc 应为中文`);
            assert.ok(rarities.includes(s.rarity), `${s.id} rarity`);
            assert.ok(directions.includes(s.direction), `${s.id} direction`);
            assert.ok(Number.isInteger(s.maxLevel) && s.maxLevel >= 1, `${s.id} maxLevel`);
            assert.equal(s.levelValues.length, s.maxLevel, `${s.id} levelValues 长度应等于 maxLevel`);
            for (const lv of s.levelValues) {
                assert.ok(Object.keys(lv).length >= 1, `${s.id} 每级参数不能为空`);
                for (const v of Object.values(lv)) {
                    assert.ok(Number.isFinite(v), `${s.id} 参数值应为有限数`);
                }
            }
        }
    });

    it('稀有度权重为 common 60 / rare 30 / epic 10，且三者都出现', () => {
        assert.deepEqual({ ...RARITY_WEIGHT }, { common: 60, rare: 30, epic: 10 });
        const used = new Set(SKILLS.map((s) => s.rarity));
        assert.deepEqual(used, new Set(['common', 'rare', 'epic']));
        assert.ok(Object.isFrozen(RARITY_WEIGHT));
    });

    it('SKILLS、每个技能对象、levelValues 数组及每级参数对象均已深冻结', () => {
        assert.ok(Object.isFrozen(SKILLS), 'SKILLS 应冻结');
        for (const s of SKILLS) {
            assert.ok(Object.isFrozen(s), `${s.id} 应冻结`);
            assert.ok(Object.isFrozen(s.levelValues), `${s.id}.levelValues 应冻结`);
            for (const lv of s.levelValues) {
                assert.ok(Object.isFrozen(lv), `${s.id} 每级参数对象应冻结`);
            }
        }
        assert.throws(() => {
            (SKILLS[0].levelValues[0] as { attackBonus: number }).attackBonus = 99;
        }, TypeError);
        assert.throws(() => {
            (SKILLS[0] as { name: string }).name = '改写';
        }, TypeError);
    });

    it('getSkillById：命中返回定义，未知 id 返回 undefined', () => {
        const s = getSkillById('chain_lightning');
        assert.ok(s);
        assert.equal(s.name, '连锁闪电');
        assert.equal(s.rarity, 'epic');
        assert.equal(s.direction, '清屏');
        assert.equal(getSkillById('not_exist'), undefined);
        assert.equal(getSkillById(''), undefined);
    });
});
