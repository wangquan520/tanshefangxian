/**
 * ConfigManager —— 集中配置模块（纯 TS，不依赖 'cc'）
 *
 * 对应 sign.md 10.3「关键游戏参数集中配置，便于平衡调整」。
 * 说明：
 *  - 所有数值均为第一版（v1）平衡初稿，后续可通过试玩数据统一调整；
 *  - 时间单位：秒（s）；距离/速度单位：逻辑像素（px）与 px/s；
 *  - 角度单位：度（deg），需要弧度时由使用方自行换算；
 *  - GameConfig 通过 deepFreeze 深冻结，运行时不可被意外修改。
 */

/** 炮塔基础属性 */
export interface TowerConfig {
    /** 每颗子弹的基础攻击力（伤害点） */
    baseAttack: number;
    /** 两次发射之间的时间间隔（秒），越小射速越快 */
    fireInterval: number;
    /** 子弹初速度（px/s） */
    bulletSpeed: number;
    /** 暴击率（0~1） */
    critRate: number;
    /** 暴击伤害倍率（暴击时伤害 = 基础伤害 × 该值） */
    critMultiplier: number;
    /** 基础穿透次数（0 表示不穿透，命中第一个敌人后消失） */
    basePierce: number;
    /** 基础反弹次数（子弹最多可被反射镜反弹的次数） */
    baseBounce: number;
    /** 炮管长度（px）：子弹出生点相对炮塔中心的偏移距离 */
    barrelLength: number;
}

/** 子弹基础属性 */
export interface BulletConfig {
    /** 子弹碰撞半径（px） */
    radius: number;
    /** 反弹次数硬上限（防止技能叠加溢出；例如基础 3 + 弹射强化最多 +3，仍应留有后续扩展余量） */
    maxBounces: number;
    /** 子弹最长存活时间（秒），超时自动销毁，防止子弹永久飞行 */
    maxLifeSec: number;
    /** 出界余量（px）：超出战场边界该距离后销毁 */
    offscreenMargin: number;
    /**
     * 每次被反射镜反弹后额外获得的穿透次数（连续命中体验）。
     * 普通子弹未反弹时命中 1 个敌人后消失；经过反射镜反弹后可继续命中后续敌人，
     * 且与「穿透弹」技能的额外穿透次数叠加。
     */
    reflectPierceBonus: number;
}

/** 连击反馈配置 */
export interface ComboConfig {
    /** 连击窗口（秒）：距上次有效命中超过该时间后连击清零 */
    windowSec: number;
    /** 连击数达到该值才在战斗界面显示连击提示（避免单次命中闪烁） */
    minDisplay: number;
    /** 连击里程碑步长：每达到该倍数的连击数触发一次强化反馈（缩放脉冲/震动） */
    milestoneStep: number;
    /** 每个里程碑提供的直接命中伤害加成（0.1 = +10%） */
    damageBonusPerMilestone: number;
    /** 伤害加成最多生效的里程碑层数，避免高连击无限膨胀 */
    maxDamageBonusMilestones: number;
    /** 每个里程碑提供的击杀金币加成比例（0.2 = +20%，按基础金币四舍五入） */
    killGoldBonusPerMilestone: number;
    /** 金币加成最多生效的里程碑层数 */
    maxKillGoldBonusMilestones: number;
}

/** 反射镜配置 */
export interface MirrorConfig {
    /** 镜面半长（沿长边方向，px），与 ReflectMath.MirrorShape.halfLength 一致 */
    halfLength: number;
    /** 镜面半厚（沿短边方向，px），与 ReflectMath.MirrorShape.halfThickness 一致 */
    halfThickness: number;
    /** 每次点击/拖拽旋转的最小步进角度（度） */
    rotateStepDeg: number;
    /** 点击命中判定额外容差（px），方便触屏操作 */
    clickPadding: number;
    /** 同一颗子弹对同一面镜子的碰撞冷却时间（秒），防止卡在镜面反复触发 */
    hitCooldownSec: number;
    /** 第一版默认反射镜类型（普通反射镜） */
    defaultValue: MirrorKind;
}

/** 反射镜类型（第一版仅实现普通，其余保留给后续版本） */
export type MirrorKind = '普通' | '强化' | '分裂';

/** 防线配置 */
export interface DefenseConfig {
    /** 防线初始生命值（怪物抵达终点扣除） */
    baseLife: number;
}

/** 经济配置 */
export interface EconomyConfig {
    /** 击杀各怪种获得的金币 */
    killGold: Record<EnemyType, number>;
    /** 通关每关获得的金币奖励，索引 0 对应第 1 关（共 5 关：40/60/80/100/150） */
    clearBonus: readonly number[];
    /** 金币复活参考价格（广告复活不可用时，可用金币复活一次） */
    reviveGold: number;
    /** 通关结算金币翻倍广告的倍率 */
    adGoldDoubleMultiplier: number;
}

/** 怪物类型 */
export type EnemyType = 'normal' | 'fast' | 'tank' | 'boss';

/** 怪物基础属性 */
export interface EnemyConfig {
    /** 基础生命值（实际生命 = 基础 × 波次/关卡 hpScale） */
    hp: number;
    /** 移动速度（px/s） */
    speed: number;
    /** 碰撞半径（px） */
    radius: number;
    /** 击杀获得金币（与 economy.killGold 保持一致） */
    gold: number;
    /** 抵达终点扣除的防线生命 */
    damage: number;
}

/** 波次配置 */
export interface WaveConfig {
    /** 每关波次总数 */
    totalWavesPerLevel: number;
    /** 波与波之间的间隔时间（秒） */
    waveIntervalSec: number;
    /** 开局进入第 1 波前的准备时间（秒） */
    firstWaveDelaySec: number;
    /** 技能选择间隔：每完成 N 波触发一次技能三选一 */
    skillChoiceEveryWaves: number;
    /** 是否只在非最后一波后触发技能选择（波次 < totalWaves） */
    skillChoiceBeforeLastWave: boolean;
}

/** 游戏总配置结构 */
export interface GameConfigShape {
    tower: TowerConfig;
    bullet: BulletConfig;
    mirror: MirrorConfig;
    defense: DefenseConfig;
    economy: EconomyConfig;
    enemies: Record<EnemyType, EnemyConfig>;
    wave: WaveConfig;
    combo: ComboConfig;
}

/** 递归只读类型 */
type DeepReadonly<T> = {
    readonly [K in keyof T]: T[K] extends readonly (infer U)[]
        ? readonly DeepReadonly<U>[]
        : T[K] extends object
          ? DeepReadonly<T[K]>
          : T[K];
};

/** 递归冻结对象（就地冻结并返回），防止运行时误改配置 */
function deepFreeze<T>(obj: T): T {
    if (obj && typeof obj === 'object' && !Object.isFrozen(obj)) {
        Object.freeze(obj);
        for (const key of Object.keys(obj as Record<string, unknown>)) {
            deepFreeze((obj as Record<string, unknown>)[key]);
        }
    }
    return obj;
}

/** 未冻结的原始配置（仅模块内部使用，不导出） */
const RAW_CONFIG: GameConfigShape = {
    // 炮塔：默认 0.8s 一发，单发 10 伤害，平均 DPS 约 12.5（不含暴击）
    tower: {
        baseAttack: 10,
        fireInterval: 0.8,
        bulletSpeed: 600,
        critRate: 0.05,
        critMultiplier: 2.0,
        basePierce: 0,
        baseBounce: 3,
        barrelLength: 40,
    },
    // 子弹：半径 5px，反弹次数硬上限 12（= 基础 3 + 弹射强化最多 3 级 × 3 的余量，防止技能叠加溢出），8 秒后自动销毁
    // 每次经反射镜反弹后额外获得 1 次穿透，使反弹后的子弹能连续命中多个敌人
    bullet: {
        radius: 5,
        maxBounces: 12,
        maxLifeSec: 8,
        offscreenMargin: 24,
        reflectPierceBonus: 1,
    },
    // 反射镜几何参数与 ReflectMath 的默认镜面（半长 70、半厚 4）保持一致
    mirror: {
        halfLength: 70,
        halfThickness: 4,
        rotateStepDeg: 15,
        clickPadding: 20,
        hitCooldownSec: 0.08,
        defaultValue: '普通',
    },
    // 防线：初始 5 点生命
    defense: {
        baseLife: 5,
    },
    // 经济：击杀金币 + 通关奖励；通关奖励按 1~5 关递增
    economy: {
        killGold: {
            normal: 3,
            fast: 3,
            tank: 6,
            boss: 60,
        },
        clearBonus: [40, 60, 80, 100, 150],
        reviveGold: 50,
        adGoldDoubleMultiplier: 2,
    },
    // 怪物：普通均衡、快速脆且快、重甲厚且慢、Boss 血厚伤害高
    enemies: {
        normal: { hp: 30, speed: 60, radius: 26, gold: 3, damage: 1 },
        fast: { hp: 18, speed: 110, radius: 20, gold: 3, damage: 1 },
        tank: { hp: 90, speed: 35, radius: 34, gold: 6, damage: 1 },
        boss: { hp: 600, speed: 25, radius: 46, gold: 60, damage: 5 },
    },
    // 波次：每关 10 波，波间隔 2.5s，每 2 波（2/4/6/8 波后）触发一次技能三选一
    wave: {
        totalWavesPerLevel: 10,
        waveIntervalSec: 2.5,
        firstWaveDelaySec: 1.0,
        skillChoiceEveryWaves: 2,
        skillChoiceBeforeLastWave: true,
    },
    // 连击反馈：1.5s 内连续命中累计连击，2 连起显示，每 5 连触发一次强化反馈
    combo: {
        windowSec: 1.5,
        minDisplay: 2,
        milestoneStep: 5,
        damageBonusPerMilestone: 0.1,
        maxDamageBonusMilestones: 5,
        killGoldBonusPerMilestone: 0.2,
        maxKillGoldBonusMilestones: 5,
    },
};

/** 全局只读配置（已深冻结，运行时不可修改） */
export const GameConfig: DeepReadonly<GameConfigShape> = deepFreeze(RAW_CONFIG);

/**
 * 获取全局配置（与直接使用 GameConfig 等价，提供函数式访问入口）。
 * 返回的对象已深冻结，调用方只需读取，不要尝试写入。
 */
export function getConfig(): DeepReadonly<GameConfigShape> {
    return GameConfig;
}

/** 关卡编号范围（1~5） */
export const LEVEL_COUNT = 5;

/** 判断某波完成后是否应触发技能选择（纯函数，便于战斗层复用） */
export function shouldOfferSkillChoice(waveIndex: number): boolean {
    const { totalWavesPerLevel, skillChoiceEveryWaves, skillChoiceBeforeLastWave } = GameConfig.wave;
    if (waveIndex <= 0) {
        return false;
    }
    if (skillChoiceBeforeLastWave && waveIndex >= totalWavesPerLevel) {
        return false;
    }
    return waveIndex % skillChoiceEveryWaves === 0;
}

/**
 * 获取通关第 level 关的金币奖励（level 从 1 开始，超界时取首/末值）。
 * 非有限数字（NaN / Infinity）返回首档奖励（第 1 关奖励），保证返回值始终是 number。
 */
export function getClearBonus(level: number): number {
    const list = GameConfig.economy.clearBonus;
    if (!Number.isFinite(level)) {
        return list[0];
    }
    const idx = Math.max(0, Math.min(list.length - 1, Math.floor(level) - 1));
    return list[idx];
}
