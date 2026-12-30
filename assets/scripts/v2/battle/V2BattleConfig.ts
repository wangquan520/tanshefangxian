/**
 * v2 正式关卡战斗配置（G2）。
 *
 * 六关均定义 8 波、最后一波为 Boss 波。G2 的数值是“可运行占位”：
 * 基于 GameConfig 敌人属性与 6 关主题（普通→快速→坦克→混合→高压→Boss），
 * 正式数值在 G4 通过多种子模拟与平衡实验后定稿。
 *
 * 纯 TS，不依赖 'cc'。
 */

import type { EnemyType } from '../../core/ConfigManager';
import { V2_PRODUCTION_RULES } from '../config/V2GameConfig';
import { V2_ECONOMY_CONFIG } from '../config/V2EconomyConfig';
import { V2_LEVEL_THEMES } from '../config/V2LevelConfig';
import type { V2BattleLevelConfig, V2BattleSpawnEntry, V2BattleWave } from './V2BattleTypes';

/** 默认同类型敌人生成间隔（秒） */
export const V2_BATTLE_SPAWN_INTERVAL_SEC = 0.6;
/** 默认每波清空能量 */
export const V2_BATTLE_WAVE_CLEAR_ENERGY = V2_ECONOMY_CONFIG.waveIncome;
/** 默认波间间隔（秒） */
export const V2_BATTLE_WAVE_INTERVAL_SEC = 2.0;

interface SpawnGroup {
    type: EnemyType;
    count: number;
    /** 组内间隔（秒），默认 V2_BATTLE_SPAWN_INTERVAL_SEC */
    intervalSec?: number;
    /** 本组开始前的额外延迟（秒） */
    startDelaySec?: number;
    /** 可选生命倍率（条目级，乘在关卡缩放之上） */
    hpScale?: number;
}

function buildEntries(groups: readonly SpawnGroup[]): V2BattleSpawnEntry[] {
    const entries: V2BattleSpawnEntry[] = [];
    let cursor = 0;
    let index = 0;
    for (const g of groups) {
        const interval = g.intervalSec ?? V2_BATTLE_SPAWN_INTERVAL_SEC;
        cursor += g.startDelaySec ?? 0;
        for (let i = 0; i < g.count; i += 1) {
            entries.push({
                type: g.type,
                delaySec: Math.round(cursor * 1000) / 1000,
                index,
                isBoss: g.type === 'boss',
                ...(g.hpScale !== undefined ? { hpScale: g.hpScale } : {}),
            });
            index += 1;
            cursor += interval;
        }
    }
    return entries;
}

function buildWaves(plan: readonly (readonly SpawnGroup[])[]): V2BattleWave[] {
    return plan.map((groups, i) => {
        const wave = i + 1;
        const isBossWave = wave === V2_PRODUCTION_RULES.wavesPerLevel;
        return {
            wave,
            entries: buildEntries(groups),
            isBossWave,
            clearEnergy: V2_BATTLE_WAVE_CLEAR_ENERGY,
        };
    });
}

/** 六关 8 波出生计划（G2 可运行占位；G4 再平衡） */
const LEVEL_WAVE_PLANS: Readonly<Record<string, readonly (readonly SpawnGroup[])[]>> = {
    'level-01': [
        [{ type: 'normal', count: 6 }],
        [{ type: 'normal', count: 8 }],
        [{ type: 'normal', count: 6 }, { type: 'fast', count: 4 }],
        [{ type: 'normal', count: 6 }, { type: 'fast', count: 6 }],
        [{ type: 'normal', count: 5 }, { type: 'fast', count: 5 }, { type: 'tank', count: 2 }],
        [{ type: 'normal', count: 6 }, { type: 'tank', count: 3 }],
        [{ type: 'fast', count: 8 }, { type: 'tank', count: 4 }],
        [{ type: 'normal', count: 6 }, { type: 'fast', count: 6, startDelaySec: 1.0 }, { type: 'boss', count: 1, startDelaySec: 2.0 }],
    ],
    'level-02': [
        [{ type: 'normal', count: 8 }],
        [{ type: 'normal', count: 10 }],
        [{ type: 'normal', count: 8 }, { type: 'fast', count: 5 }],
        [{ type: 'normal', count: 8 }, { type: 'fast', count: 6 }],
        [{ type: 'normal', count: 8 }, { type: 'fast', count: 6 }, { type: 'tank', count: 2 }],
        [{ type: 'normal', count: 8 }, { type: 'tank', count: 3 }],
        [{ type: 'fast', count: 10 }, { type: 'tank', count: 4 }],
        [{ type: 'normal', count: 8 }, { type: 'fast', count: 6, startDelaySec: 1.0 }, { type: 'boss', count: 1, startDelaySec: 2.0 }],
    ],
    'level-03': [
        [{ type: 'normal', count: 6 }, { type: 'tank', count: 2 }],
        [{ type: 'normal', count: 6 }, { type: 'tank', count: 3 }],
        [{ type: 'normal', count: 6 }, { type: 'fast', count: 4 }, { type: 'tank', count: 2 }],
        [{ type: 'tank', count: 4 }, { type: 'fast', count: 5 }],
        [{ type: 'normal', count: 6 }, { type: 'tank', count: 4 }],
        [{ type: 'fast', count: 8 }, { type: 'tank', count: 4 }],
        [{ type: 'normal', count: 6 }, { type: 'tank', count: 6 }],
        [{ type: 'tank', count: 4, startDelaySec: 0.8 }, { type: 'boss', count: 1, startDelaySec: 2.0 }, { type: 'normal', count: 4, startDelaySec: 3.0 }],
    ],
    'level-04': [
        [{ type: 'fast', count: 10 }],
        [{ type: 'fast', count: 12 }],
        [{ type: 'normal', count: 6 }, { type: 'fast', count: 8 }],
        [{ type: 'fast', count: 12 }, { type: 'normal', count: 4 }],
        [{ type: 'fast', count: 10 }, { type: 'tank', count: 3 }],
        [{ type: 'fast', count: 12 }, { type: 'tank', count: 4 }],
        [{ type: 'normal', count: 8 }, { type: 'fast', count: 12 }, { type: 'tank', count: 4 }],
        [{ type: 'fast', count: 8, startDelaySec: 0.5 }, { type: 'boss', count: 1, startDelaySec: 2.0 }, { type: 'tank', count: 3, startDelaySec: 3.0 }],
    ],
    'level-05': [
        [{ type: 'normal', count: 8 }, { type: 'fast', count: 6 }],
        [{ type: 'fast', count: 8 }, { type: 'tank', count: 3 }],
        [{ type: 'normal', count: 8 }, { type: 'tank', count: 4 }],
        [{ type: 'fast', count: 10 }, { type: 'tank', count: 4 }],
        [{ type: 'normal', count: 8 }, { type: 'fast', count: 8 }, { type: 'tank', count: 3 }],
        [{ type: 'normal', count: 8 }, { type: 'tank', count: 5 }],
        [{ type: 'fast', count: 12 }, { type: 'tank', count: 5 }],
        [{ type: 'normal', count: 6, startDelaySec: 0.5 }, { type: 'fast', count: 9, startDelaySec: 1.0 }, { type: 'tank', count: 2, startDelaySec: 1.5 }, { type: 'boss', count: 1, startDelaySec: 2.5 }],
    ],
    'level-06': [
        [{ type: 'normal', count: 8 }, { type: 'fast', count: 6 }],
        [{ type: 'fast', count: 10 }, { type: 'tank', count: 3 }],
        [{ type: 'normal', count: 9 }, { type: 'tank', count: 4 }],
        [{ type: 'fast', count: 12 }, { type: 'tank', count: 4 }],
        [{ type: 'normal', count: 9 }, { type: 'fast', count: 8 }, { type: 'tank', count: 5 }],
        [{ type: 'normal', count: 9 }, { type: 'tank', count: 6, hpScale: 1.15 }],
        [{ type: 'fast', count: 13 }, { type: 'tank', count: 6 }],
        [{ type: 'normal', count: 6, startDelaySec: 0.5 }, { type: 'fast', count: 10, startDelaySec: 1.0 }, { type: 'tank', count: 3, startDelaySec: 1.5 }, { type: 'boss', count: 1, startDelaySec: 2.5 }],
    ],
};

/**
 * 六关基础缩放（G4 平衡参数；目标通关率 90-98/80-95/70-90/60-85/50-75/40-65）。
 * 由 tests/simulation/v2/runV2BalanceSimulation 模拟验证；可继续微调。
 */
const LEVEL_SCALES: Readonly<Record<string, { hp: number; speed: number }>> = {
    'level-01': { hp: 2.12, speed: 1.0 },
    'level-02': { hp: 2.4, speed: 1.02 },
    'level-03': { hp: 2.75, speed: 1.05 },
    'level-04': { hp: 2.78, speed: 1.08 },
    'level-05': { hp: 2.46, speed: 1.1 },
    'level-06': { hp: 2.4722, speed: 1.12 },
};

const V2_BATTLE_LEVELS: Readonly<Record<string, V2BattleLevelConfig>> = (() => {
    const out: Record<string, V2BattleLevelConfig> = {};
    for (const theme of V2_LEVEL_THEMES) {
        const scale = LEVEL_SCALES[theme.id] ?? { hp: 1, speed: 1 };
        const plan = LEVEL_WAVE_PLANS[theme.id];
        if (!plan) {
            continue;
        }
        out[theme.id] = {
            id: theme.id,
            order: theme.order,
            name: theme.name,
            enemyHpScale: scale.hp,
            enemySpeedScale: scale.speed,
            waveIntervalSec: V2_BATTLE_WAVE_INTERVAL_SEC,
            waves: buildWaves(plan),
        };
    }
    return out;
})();

/**
 * G4 正式炮塔平衡覆盖（不改动 G0 冻结的 TowerFireProfile 基线，通过 profileOverrides 生效）。
 *
 * 设计目标（由 tests/simulation/v2 模拟验证）：
 *  - rapid：高频多管、略长射程弥补 Lv1 低频伤害不足；Lv3 三连发成为爆发核心。
 *  - heavy：低频高伤+溅射、射程远；单发爆发高但 DPS 低于同资源 rapid，靠溅射清群。
 *  - 与 G2 的槽位坐标 (330,72)/(-100,-190)/(-332,-190) 和默认路径配合，slot-1 射程可覆盖路径弯道。
 */
export const V2_TOWER_BALANCE_OVERRIDES = Object.freeze({
    rapid: Object.freeze({
        1: Object.freeze({ range: 150, damage: 11, fireIntervalSec: 0.32 }),
        2: Object.freeze({ range: 162, damage: 10, fireIntervalSec: 0.28 }),
        3: Object.freeze({ range: 176, damage: 9, fireIntervalSec: 0.22 }),
    }),
    heavy: Object.freeze({
        1: Object.freeze({ range: 178, damage: 54, fireIntervalSec: 1.2 }),
        2: Object.freeze({ range: 186, damage: 74, fireIntervalSec: 1.28 }),
        3: Object.freeze({ range: 194, damage: 98, fireIntervalSec: 1.36 }),
    }),
});

/** 获取关卡战斗配置；未知关卡返回 null */
export function getV2BattleLevelConfig(levelId: string): V2BattleLevelConfig | null {
    return V2_BATTLE_LEVELS[levelId] ?? null;
}

/** 全部六关配置列表（按 order 升序） */
export function listV2BattleLevelConfigs(): V2BattleLevelConfig[] {
    return Object.values(V2_BATTLE_LEVELS).sort((a, b) => a.order - b.order);
}
