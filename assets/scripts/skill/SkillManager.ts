/**
 * SkillManager —— 局内技能状态与派生数值管理（纯 TS，不依赖 'cc'）
 *
 * 职责：
 *  - 保存已拥有技能的等级（只允许 SkillConfig 中定义的 12 个 id，防原型键污染）；
 *  - addOrLevelUp 升级技能、canUpgrade 判断、getChoices 按注入 rng 抽取候选；
 *  - computeSkillModifiers 把 owned 等级映射为一份扁平的数值派生（SkillModifiers），
 *    供战斗模拟每帧使用；拥有状态变更时缓存失效重算。
 *
 * 数值语义（与 SkillConfig.ts 注释一致，levelValues 为「达到该等级后的累计值」）：
 *  - levelValues[level-1][field] 直接取值；未拥有为 0；
 *  - rapid_bullet.intervalReduction：每级按 (1 - r) 乘法叠加，最终 = 1 - Π(1 - r_i)
 *    （r_i = 0.12 → 1 级 0.12，2 级 1-0.88²=0.2256，3 级 1-0.88³=0.318528）；
 *  - reflect_damage.reflectDamageBonus：每级按 (1 + b) 乘法叠加，最终 = Π(1 + b_i) - 1
 *    （b_i = 0.15 → 1 级 0.15，2 级 1.15²-1=0.3225，3 级 1.15³-1=0.520875）；
 *    战斗层每次反弹把子弹伤害乘以 (1 + reflectDamageBonus) = 1.15^level。
 */

import {
    SKILLS,
    getSkillById,
    rollSkillChoices,
    type Rng,
    type SkillDef,
    type SkillId,
} from './SkillConfig';

/** 由局内技能派生的全部战斗修正值（未拥有 = 0） */
export interface SkillModifiers {
    /** 攻击力加成比例（strong_bullet）：0.2 / 0.4 / 0.6 */
    attackBonus: number;
    /** 发射间隔减少比例（rapid_bullet）：1 - 0.88^level */
    intervalReduction: number;
    /** 额外穿透次数（pierce_bullet）：1 / 2 / 3 */
    extraPierce: number;
    /** 额外反弹次数（bounce_up）：1 / 2 / 3 */
    extraBounces: number;
    /** 分裂出的额外子弹数量（split_bullet）：1 / 2 */
    splitCount: number;
    /** 分裂子弹伤害占本体比例（split_bullet）：0.6 */
    splitDamageRatio: number;
    /** 爆炸半径 px（explosive_bullet）：60 / 90 */
    explosionRadius: number;
    /** 爆炸伤害占本体比例（explosive_bullet）：0.5 / 0.8 */
    explosionDamageRatio: number;
    /** 连锁目标数（chain_lightning）：1 / 2 */
    chainTargets: number;
    /** 每跳连锁伤害占本体比例（chain_lightning）：0.4 / 0.6 */
    chainDamageRatio: number;
    /** 连锁搜索半径 px（chain_lightning）：180 */
    chainRange: number;
    /** 每次反弹后的伤害加成比例（reflect_damage）：1.15^level - 1 */
    reflectDamageBonus: number;
    /** 暴击率加成（crit_up）：0.06 / 0.12 / 0.18 */
    critRateBonus: number;
    /** 暴击倍率加成（crit_damage）：0.4 / 0.8 / 1.2 */
    critMultiplierBonus: number;
    /** 每次发射的额外子弹数（multi_shot）：1 / 2 */
    extraShots: number;
    /** 额外子弹的散射角（度）（multi_shot）：10 / 12（按 BattleSimulation.computeShotOffsets 对称分布：n=2 为 ±s/2，n=3 为 0/±s，n>3 等分） */
    spreadDeg: number;
    /** 子弹回旋次数（boomerang）：1 */
    boomerangCount: number;
    /** 回旋触发延迟秒（boomerang）：0.8 */
    boomerangDelaySec: number;
}

/** 全 0 修正值（未拥有任何技能） */
function createEmptyModifiers(): SkillModifiers {
    return {
        attackBonus: 0,
        intervalReduction: 0,
        extraPierce: 0,
        extraBounces: 0,
        splitCount: 0,
        splitDamageRatio: 0,
        explosionRadius: 0,
        explosionDamageRatio: 0,
        chainTargets: 0,
        chainDamageRatio: 0,
        chainRange: 0,
        reflectDamageBonus: 0,
        critRateBonus: 0,
        critMultiplierBonus: 0,
        extraShots: 0,
        spreadDeg: 0,
        boomerangCount: 0,
        boomerangDelaySec: 0,
    };
}

/** 安全读取对象自有属性（避免 Object.prototype 上的键如 toString/__proto__ 被当成等级） */
function readOwn(obj: Record<string, number> | undefined | null, key: string): unknown {
    if (!obj || typeof obj !== 'object') {
        return undefined;
    }
    return Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined;
}

/**
 * 把任意输入等级规整为 [0, maxLevel] 的整数。
 * 只接受 typeof raw === 'number' 且有限的值；其余（字符串 '2'、布尔 true、null、对象、NaN、Infinity）一律按 0 处理。
 */
function normalizeLevel(raw: unknown, maxLevel: number): number {
    if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) {
        return 0;
    }
    return Math.min(maxLevel, Math.floor(raw));
}

/**
 * 根据已拥有技能等级计算全部派生修正值（纯函数）。
 * - 未知/非法 skill id 忽略；原型键（如 '__proto__'、'toString'）不会生效；
 * - 等级取整并 clamp 到 [0, maxLevel]；非有限值按 0 处理；
 * - rapid_bullet / reflect_damage 按乘法叠加，其余技能按 levelValues[level-1] 取值。
 */
export function computeSkillModifiers(owned: Record<string, number>): SkillModifiers {
    const mods = createEmptyModifiers();
    for (const skill of SKILLS) {
        const level = normalizeLevel(readOwn(owned, skill.id), skill.maxLevel);
        if (level <= 0) {
            continue;
        }
        switch (skill.id as SkillId) {
            case 'strong_bullet':
                mods.attackBonus = skill.levelValues[level - 1].attackBonus ?? 0;
                break;
            case 'rapid_bullet': {
                // 每级按 (1 - r) 乘法叠加：最终减少比例 = 1 - Π(1 - r_i)
                let remain = 1;
                for (let i = 0; i < level; i++) {
                    remain *= 1 - (skill.levelValues[i].intervalReduction ?? 0);
                }
                mods.intervalReduction = 1 - remain;
                break;
            }
            case 'pierce_bullet':
                mods.extraPierce = skill.levelValues[level - 1].pierce ?? 0;
                break;
            case 'split_bullet':
                mods.splitCount = skill.levelValues[level - 1].splitCount ?? 0;
                mods.splitDamageRatio = skill.levelValues[level - 1].splitDamageRatio ?? 0;
                break;
            case 'explosive_bullet':
                mods.explosionRadius = skill.levelValues[level - 1].explosionRadius ?? 0;
                mods.explosionDamageRatio = skill.levelValues[level - 1].explosionDamageRatio ?? 0;
                break;
            case 'chain_lightning':
                mods.chainTargets = skill.levelValues[level - 1].chainTargets ?? 0;
                mods.chainDamageRatio = skill.levelValues[level - 1].chainDamageRatio ?? 0;
                mods.chainRange = skill.levelValues[level - 1].chainRange ?? 0;
                break;
            case 'bounce_up':
                mods.extraBounces = skill.levelValues[level - 1].extraBounces ?? 0;
                break;
            case 'reflect_damage': {
                // 每级按 (1 + b) 乘法叠加：最终加成 = Π(1 + b_i) - 1
                let factor = 1;
                for (let i = 0; i < level; i++) {
                    factor *= 1 + (skill.levelValues[i].reflectDamageBonus ?? 0);
                }
                mods.reflectDamageBonus = factor - 1;
                break;
            }
            case 'crit_up':
                mods.critRateBonus = skill.levelValues[level - 1].critRateBonus ?? 0;
                break;
            case 'crit_damage':
                mods.critMultiplierBonus = skill.levelValues[level - 1].critMultiplierBonus ?? 0;
                break;
            case 'multi_shot':
                mods.extraShots = skill.levelValues[level - 1].extraShots ?? 0;
                mods.spreadDeg = skill.levelValues[level - 1].spreadDeg ?? 0;
                break;
            case 'boomerang':
                mods.boomerangCount = skill.levelValues[level - 1].boomerangCount ?? 0;
                mods.boomerangDelaySec = skill.levelValues[level - 1].boomerangDelaySec ?? 0;
                break;
            default:
                // SKILLS 中不会出现未知 id，这里做穷尽兜底
                break;
        }
    }
    return mods;
}

/** 局内技能管理器：维护已拥有等级、升级与候选抽取、派生修正缓存 */
export class SkillManager {
    /** 已拥有技能等级（仅保存 level > 0 的已知技能） */
    private readonly levels = new Map<SkillId, number>();
    /** 注入的随机数函数（用于技能抽取） */
    private readonly rng: Rng;
    /** 派生修正缓存（拥有状态变化时置 null） */
    private cachedModifiers: SkillModifiers | null = null;

    /**
     * @param states 初始已拥有技能等级（可以是存档/上局传入的 Record，非法值会被规整）
     * @param rng 随机数函数，默认 Math.random；测试可注入确定性 rng
     */
    constructor(states?: Record<string, number>, rng: Rng = Math.random) {
        this.rng = rng;
        if (states) {
            for (const skill of SKILLS) {
                const level = normalizeLevel(readOwn(states, skill.id), skill.maxLevel);
                if (level > 0) {
                    this.levels.set(skill.id, level);
                }
            }
        }
    }

    /** 返回当前拥有技能等级的副本（仅包含 level > 0 的已知技能） */
    getOwned(): Record<string, number> {
        const out: Record<string, number> = {};
        for (const skill of SKILLS) {
            const lv = this.levels.get(skill.id);
            if (lv !== undefined && lv > 0) {
                out[skill.id] = lv;
            }
        }
        return out;
    }

    /** 获取某技能当前等级；未知 id 返回 0 */
    getLevel(id: string): number {
        const def = getSkillById(id);
        if (!def) {
            return 0;
        }
        return this.levels.get(def.id) ?? 0;
    }

    /** 是否还能升级（已知 id 且当前等级 < maxLevel） */
    canUpgrade(id: string): boolean {
        const def = getSkillById(id);
        if (!def) {
            return false;
        }
        return this.getLevel(id) < def.maxLevel;
    }

    /**
     * 添加技能或升 1 级，返回升级后的等级。
     * - 未知 id 返回 0；
     * - 已满级返回当前等级（不再增加）。
     */
    addOrLevelUp(id: string): number {
        const def = getSkillById(id);
        if (!def) {
            return 0;
        }
        const current = this.levels.get(def.id) ?? 0;
        if (current >= def.maxLevel) {
            return current;
        }
        const next = current + 1;
        this.levels.set(def.id, next);
        this.cachedModifiers = null;
        return next;
    }

    /** 获取派生修正值（有缓存，等级变化后重算） */
    getModifiers(): SkillModifiers {
        if (!this.cachedModifiers) {
            this.cachedModifiers = computeSkillModifiers(this.getOwned());
        }
        return this.cachedModifiers;
    }

    /** 随机抽取 count 个不重复的可升级候选技能（v1 且未满级），使用注入的 rng */
    getChoices(count: number = 3): SkillDef[] {
        return rollSkillChoices(this.getOwned(), count, this.rng);
    }
}
