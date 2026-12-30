/**
 * SkillConfig —— 局内 Roguelike 技能配置与抽取逻辑（纯 TS，不依赖 'cc'）
 *
 * 对应 sign.md 第四章「Roguelike 局内成长系统」：
 *  - 4.1 规划 12 种技能（本文件全部定义）；
 *  - 4.2 稀有度：普通(common) / 稀有(rare) / 史诗(epic)，权重 60 / 30 / 10；
 *  - 第一版实现 10 种局内技能（v1=true）：
 *      强力弹、穿透弹、分裂弹、爆炸弹、连锁闪电、弹射强化、反射增伤、暴击强化、多重射击、子弹回旋；
 *    其余 2 种（极速弹、暴击伤害）v1=false，保留数据结构供后续版本启用。
 *    反射增伤与子弹回旋已接入：回旋延迟需晚于子弹从炮塔到达镜面的时间，
 *    使子弹先完成首次反射，再在界内折返并回到镜面形成二次反射。
 *
 * 数值含义约定（levelValues 为「达到该等级后的累计值」，索引 0 = 1 级）：
 *  - 比例类字段（如 attackBonus、intervalReduction）统一用小数表示：0.2 表示 20%；
 *  - 所有数值均为第一版平衡初稿，可在不改代码结构的前提下调整。
 */

/** 技能稀有度 */
export type SkillRarity = 'common' | 'rare' | 'epic';

/** 技能方向（对应 sign.md 4.1 表格「方向」列） */
export type SkillDirection = '输出' | '清屏' | '弹道';

/** 技能 id 联合类型 */
export type SkillId =
    | 'strong_bullet'
    | 'rapid_bullet'
    | 'pierce_bullet'
    | 'split_bullet'
    | 'explosive_bullet'
    | 'chain_lightning'
    | 'bounce_up'
    | 'reflect_damage'
    | 'crit_up'
    | 'crit_damage'
    | 'multi_shot'
    | 'boomerang';

/**
 * 各技能每级参数（数组索引 0 对应 1 级，长度等于 maxLevel）。
 * 不同类型技能字段含义不同，战斗层按 id 读取对应字段：
 * - strong_bullet:  attackBonus      攻击力加成比例（叠加到最终攻击）
 * - rapid_bullet:   intervalReduction 发射间隔减少比例（乘法叠加：interval *= (1 - r)）
 * - pierce_bullet:  pierce           额外穿透次数（可穿过的敌人数量）
 * - split_bullet:   splitCount       命中后分裂出的额外子弹数量
 * - explosive_bullet: explosionRadius 爆炸半径(px)；explosionDamageRatio 爆炸伤害占本体伤害比例
 * - chain_lightning: chainTargets 连锁目标数；chainDamageRatio 每跳伤害占本体伤害比例
 * - bounce_up:      extraBounces     额外反弹次数
 * - reflect_damage: reflectDamageBonus 反弹后伤害加成比例（每次反弹后叠加）
 * - crit_up:        critRateBonus    暴击率加成（绝对值，0.06 表示 +6%）
 * - crit_damage:    critMultiplierBonus 暴击倍率加成（绝对值，0.4 表示 +0.4 倍）
 * - multi_shot:     extraShots       一次发射额外子弹数量
 * - boomerang:      boomerangCount   子弹回旋次数（存活一段时间后折返再次攻击）
 */
export type SkillLevelParams = Record<string, number>;

/** 技能定义 */
export interface SkillDef {
    /** 唯一 id（英文 snake_case，与素材文件名 skill_<id> 对应） */
    id: SkillId;
    /** 中文名称 */
    name: string;
    /** 中文效果说明 */
    desc: string;
    /** 稀有度 */
    rarity: SkillRarity;
    /** 方向：输出 / 清屏 / 弹道 */
    direction: SkillDirection;
    /** 最大叠加等级（达到后不再出现在技能选择池中） */
    maxLevel: number;
    /** 每级参数（长度必须等于 maxLevel，索引 0 = 1 级） */
    levelValues: readonly SkillLevelParams[];
    /** 第一版是否必须实现（v1=true 共 10 个） */
    v1: boolean;
}

/** 稀有度权重（出现概率权重，越高越常见） */
export const RARITY_WEIGHT: Readonly<Record<SkillRarity, number>> = Object.freeze({
    common: 60,
    rare: 30,
    epic: 10,
});

/** 深冻结技能定义（冻结技能对象本身与 levelValues 数组及其中的参数对象） */
function freezeSkill(skill: SkillDef): SkillDef {
    for (const lv of skill.levelValues) {
        Object.freeze(lv);
    }
    Object.freeze(skill.levelValues);
    return Object.freeze(skill);
}

/** 12 种技能原始定义（未冻结，仅模块内部用于构造冻结后的 SKILLS） */
const RAW_SKILLS: SkillDef[] = [
    {
        id: 'strong_bullet',
        name: '强力弹',
        desc: '基础攻击力提升 20%（可叠加 3 级）',
        rarity: 'common',
        direction: '输出',
        maxLevel: 3,
        // 1 级 +20%、2 级 +40%、3 级 +60%
        levelValues: [{ attackBonus: 0.2 }, { attackBonus: 0.4 }, { attackBonus: 0.6 }],
        v1: true,
    },
    {
        id: 'rapid_bullet',
        name: '极速弹',
        desc: '攻击间隔缩短 12%（可叠加 3 级）',
        rarity: 'rare',
        direction: '输出',
        maxLevel: 3,
        // 每级 -12% 发射间隔（乘法叠加：0.88^level）
        levelValues: [{ intervalReduction: 0.12 }, { intervalReduction: 0.12 }, { intervalReduction: 0.12 }],
        v1: false,
    },
    {
        id: 'pierce_bullet',
        name: '穿透弹',
        desc: '子弹可额外穿透 1 个敌人（可叠加 3 级）',
        rarity: 'common',
        direction: '清屏',
        maxLevel: 3,
        // 1 级 +1 穿透、2 级 +2、3 级 +3
        levelValues: [{ pierce: 1 }, { pierce: 2 }, { pierce: 3 }],
        v1: true,
    },
    {
        id: 'split_bullet',
        name: '分裂弹',
        desc: '命中敌人后分裂出 1 颗额外子弹（可叠加 2 级）',
        rarity: 'rare',
        direction: '清屏',
        maxLevel: 2,
        // 1 级分裂 1 颗、2 级分裂 2 颗；分裂子弹伤害为本体的 60%
        levelValues: [
            { splitCount: 1, splitDamageRatio: 0.6 },
            { splitCount: 2, splitDamageRatio: 0.6 },
        ],
        v1: true,
    },
    {
        id: 'explosive_bullet',
        name: '爆炸弹',
        desc: '命中后产生范围爆炸，对周围敌人造成 50% 伤害（可叠加 2 级）',
        rarity: 'epic',
        direction: '清屏',
        maxLevel: 2,
        // 1 级半径 60px / 50% 伤害；2 级半径 90px / 80% 伤害
        levelValues: [
            { explosionRadius: 60, explosionDamageRatio: 0.5 },
            { explosionRadius: 90, explosionDamageRatio: 0.8 },
        ],
        v1: true,
    },
    {
        id: 'chain_lightning',
        name: '连锁闪电',
        desc: '命中后闪电弹射至附近敌人，造成 40% 伤害（可叠加 2 级）',
        rarity: 'epic',
        direction: '清屏',
        maxLevel: 2,
        // 1 级连锁 1 个目标 / 40% 伤害；2 级连锁 2 个目标 / 60% 伤害；连锁搜索半径 180px
        levelValues: [
            { chainTargets: 1, chainDamageRatio: 0.4, chainRange: 180 },
            { chainTargets: 2, chainDamageRatio: 0.6, chainRange: 180 },
        ],
        v1: true,
    },
    {
        id: 'bounce_up',
        name: '弹射强化',
        desc: '子弹最大反弹次数 +1（可叠加 3 级）',
        rarity: 'common',
        direction: '弹道',
        maxLevel: 3,
        // 1 级 +1、2 级 +2、3 级 +3 次反弹
        levelValues: [{ extraBounces: 1 }, { extraBounces: 2 }, { extraBounces: 3 }],
        v1: true,
    },
    {
        id: 'reflect_damage',
        name: '反射增伤',
        desc: '子弹每次经过反射镜反弹后伤害 +15%（可叠加 3 级）',
        rarity: 'rare',
        direction: '弹道',
        maxLevel: 3,
        // 每级 +15% 反弹后伤害（乘法叠加：1.15^level）
        levelValues: [{ reflectDamageBonus: 0.15 }, { reflectDamageBonus: 0.15 }, { reflectDamageBonus: 0.15 }],
        v1: true,
    },
    {
        id: 'crit_up',
        name: '暴击强化',
        desc: '暴击率 +6%（可叠加 3 级）',
        rarity: 'common',
        direction: '输出',
        maxLevel: 3,
        // 1 级 +6%、2 级 +12%、3 级 +18%（加在 5% 基础暴击率上，最终由战斗层 clamp 到 1）
        levelValues: [{ critRateBonus: 0.06 }, { critRateBonus: 0.12 }, { critRateBonus: 0.18 }],
        v1: true,
    },
    {
        id: 'crit_damage',
        name: '暴击伤害',
        desc: '暴击倍率 +0.4（可叠加 3 级）',
        rarity: 'rare',
        direction: '输出',
        maxLevel: 3,
        // 1 级 2.4 倍、2 级 2.8 倍、3 级 3.2 倍（加在 2.0 基础倍率上）
        levelValues: [{ critMultiplierBonus: 0.4 }, { critMultiplierBonus: 0.8 }, { critMultiplierBonus: 1.2 }],
        v1: false,
    },
    {
        id: 'multi_shot',
        name: '多重射击',
        desc: '每次发射额外增加 1 颗子弹（可叠加 2 级）',
        rarity: 'epic',
        direction: '清屏',
        maxLevel: 2,
        // 1 级 +1 颗、2 级 +2 颗；额外子弹以固定散射角发射
        levelValues: [
            { extraShots: 1, spreadDeg: 10 },
            { extraShots: 2, spreadDeg: 12 },
        ],
        v1: true,
    },
    {
        id: 'boomerang',
        name: '子弹回旋',
        desc: '子弹飞行一段距离后折返，可再次命中敌人或回到反射镜（1 级）',
        rarity: 'rare',
        direction: '弹道',
        maxLevel: 1,
        // 炮塔到镜面约 320px / 600px/s ≈ 0.53s；0.8s 时已完成首次反射，
        // 折返后仍可在默认战场内回到镜面。
        levelValues: [{ boomerangCount: 1, boomerangDelaySec: 0.8 }],
        v1: true,
    },
];

/** 全部 12 种技能定义（顺序与 sign.md 4.1 表格一致，已深冻结） */
export const SKILLS: readonly SkillDef[] = Object.freeze(RAW_SKILLS.map(freezeSkill));

/** 按 id 索引的技能表 */
const SKILL_BY_ID: ReadonlyMap<string, SkillDef> = new Map(SKILLS.map((s) => [s.id, s] as const));

/** 按 id 查找技能定义；不存在返回 undefined */
export function getSkillById(id: string): SkillDef | undefined {
    return SKILL_BY_ID.get(id);
}

/** 全部技能定义（返回冻结数组的拷贝引用，避免调用方误改） */
export function getAllSkills(): readonly SkillDef[] {
    return SKILLS;
}

/** 第一版必须实现的技能列表（正好 10 个） */
export function getV1Skills(): SkillDef[] {
    return SKILLS.filter((s) => s.v1);
}

/** 技能是否已满级（owned 中记录的是当前等级；未拥有为 0 或 undefined） */
export function isSkillMaxed(skill: SkillDef, owned: Record<string, number>): boolean {
    const level = owned[skill.id] ?? 0;
    return level >= skill.maxLevel;
}

/**
 * 可升级（仍在随机池中）的技能：v1=true 且未满级。
 * 注意：owned 中的等级会被向下取整并 clamp 到 [0, maxLevel]。
 */
export function getUpgradableSkills(owned: Record<string, number>): SkillDef[] {
    return SKILLS.filter((skill) => {
        if (!skill.v1) {
            return false;
        }
        const raw = Number(owned[skill.id] ?? 0);
        const level = Number.isFinite(raw) ? Math.max(0, Math.floor(raw)) : 0;
        return level < skill.maxLevel;
    });
}

/** 随机数函数类型（返回 [0, 1)），可注入以便测试 */
export type Rng = () => number;

/**
 * 按稀有度权重从候选技能中抽取 count 个不重复技能。
 * - 候选池 = getUpgradableSkills(owned)（v1 且未满级）；
 * - 每轮按 weight 做加权随机选 1 个并移出候选池，再抽下一个；
 * - 候选不足 count 时返回实际数量，候选为空返回 []；
 * - rng 可注入确定性函数用于单元测试；权重全为 0 时退化为等概率。
 */
export function rollSkillChoices(
    owned: Record<string, number>,
    count: number = 3,
    rng: Rng = Math.random,
): SkillDef[] {
    const want = Math.max(0, Math.floor(count));
    const pool = getUpgradableSkills(owned);
    const picked: SkillDef[] = [];
    while (picked.length < want && pool.length > 0) {
        let total = 0;
        for (const skill of pool) {
            total += RARITY_WEIGHT[skill.rarity];
        }
        let r = rng();
        if (!Number.isFinite(r)) {
            r = 0;
        }
        // 将 r 限制在 [0, 1) 内（允许测试传入 1 时落在最后一个）
        const roll = Math.min(Math.max(r, 0), 1) * total;
        let acc = 0;
        let pickIdx = pool.length - 1;
        for (let i = 0; i < pool.length; i++) {
            acc += RARITY_WEIGHT[pool[i].rarity];
            if (roll < acc) {
                pickIdx = i;
                break;
            }
        }
        picked.push(pool[pickIdx]);
        pool.splice(pickIdx, 1);
    }
    return picked;
}
