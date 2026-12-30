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
        [{ type: 'normal', count: 6, startDelaySec: 0.5 }, { type: 'fast', count: 8, startDelaySec: 1.0 }, { type: 'boss', count: 1, startDelaySec: 2.5 }],
    ],
    'level-06': [
        [{ type: 'normal', count: 10 }, { type: 'fast', count: 6 }],
        [{ type: 'fast', count: 10 }, { type: 'tank', count: 4 }],
        [{ type: 'normal', count: 10 }, { type: 'tank', count: 5 }],
        [{ type: 'fast', count: 12 }, { type: 'tank', count: 5 }],
        [{ type: 'normal', count: 10 }, { type: 'fast', count: 10 }, { type: 'tank', count: 4 }],
        [{ type: 'normal', count: 10 }, { type: 'tank', count: 6 }],
        [{ type: 'fast', count: 14 }, { type: 'tank', count: 6 }],
        [{ type: 'normal', count: 8, startDelaySec: 0.5 }, { type: 'fast', count: 10, startDelaySec: 1.0 }, { type: 'tank', count: 3, startDelaySec: 1.5 }, { type: 'boss', count: 1, startDelaySec: 2.5 }],
    ],
};

/** 六关基础缩放（G2 可运行占位：关卡越高敌人越强） */
const LEVEL_SCALES: Readonly<Record<string, { hp: number; speed: number }>> = {
    'level-01': { hp: 1.0, speed: 1.0 },
    'level-02': { hp: 1.15, speed: 1.0 },
    'level-03': { hp: 1.3, speed: 1.02 },
    'level-04': { hp: 1.45, speed: 1.08 },
    'level-05': { hp: 1.6, speed: 1.1 },
    'level-06': { hp: 1.8, speed: 1.15 },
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

/** 获取关卡战斗配置；未知关卡返回 null */
export function getV2BattleLevelConfig(levelId: string): V2BattleLevelConfig | null {
    return V2_BATTLE_LEVELS[levelId] ?? null;
}

/** 全部六关配置列表（按 order 升序） */
export function listV2BattleLevelConfigs(): V2BattleLevelConfig[] {
    return Object.values(V2_BATTLE_LEVELS).sort((a, b) => a.order - b.order);
}
