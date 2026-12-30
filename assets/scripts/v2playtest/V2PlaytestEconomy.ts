/**
 * F 阶段可玩原型的集中实验参数。
 *
 * 这些数值只用于隔离的 v2 短局操作验收，不是正式经济配置、正式关卡数值或平衡结论。
 * 不写入 GameConfig、TowerConfig、正式关卡配置或存档。
 */

import type { EnemyType } from '../core/ConfigManager';
import type { TowerLevel, TowerTypeId } from '../battle/TowerConfig';

export const V2_PLAYTEST_PROTOTYPE_VERSION = 'f-20261230';

export interface V2PlaytestEconomyConfig {
    initialEnergy: number;
    waveIncome: number;
    mergeCost: number;
    recruitOptionCount: number;
    allowedTowerTypes: readonly TowerTypeId[];
    seed: number;
    waveCount: number;
    spawnIntervalSec: number;
    /** 同波出生队列沿首段路径错开的纵向间距。 */
    spawnStaggerPx: number;
}

export const V2_PLAYTEST_ECONOMY: V2PlaytestEconomyConfig = Object.freeze({
    // 沿用 D 阶段实验基准的方向，但仅作为原型默认值。
    initialEnergy: 120,
    waveIncome: 30,
    mergeCost: 10,
    recruitOptionCount: 3,
    // F 阶段只开放真实攻击行为已接入的两类炮塔；scatter 不进入选项。
    allowedTowerTypes: ['rapid', 'heavy'] as const,
    seed: 20261230,
    waveCount: 5,
    spawnIntervalSec: 0.55,
    spawnStaggerPx: 18,
});

export interface V2PlaytestSlotPosition {
    slotId: string;
    x: number;
    y: number;
}

/**
 * 与第二阶段实验布局一致的三个候选槽位。
 * 这里仍是原型几何，不是正式美术落点或最终平衡布局。
 */
export const V2_PLAYTEST_SLOT_POSITIONS: readonly V2PlaytestSlotPosition[] = Object.freeze([
    { slotId: 'slot-1', x: 330, y: 72 },
    { slotId: 'slot-2', x: -100, y: -190 },
    { slotId: 'slot-3', x: -332, y: -190 },
]);

export interface V2PlaytestWaveSpawnEntry {
    type: EnemyType;
    /** 相对波次开始的出生时间（秒）。 */
    delaySec: number;
    /** 同波出生序号，用于沿首段路径错开。 */
    index: number;
}

function buildWave(
    waveIndex: number,
    composition: ReadonlyArray<readonly [EnemyType, number]>,
): V2PlaytestWaveSpawnEntry[] {
    const entries: V2PlaytestWaveSpawnEntry[] = [];
    let index = 0;
    for (const [type, count] of composition) {
        for (let i = 0; i < count; i += 1) {
            entries.push({
                type,
                delaySec: index * V2_PLAYTEST_ECONOMY.spawnIntervalSec,
                index,
            });
            index += 1;
        }
    }
    return entries;
}

/**
 * 固定短局出生计划。使用正式敌人基础属性与路径，但波次组成是 F 阶段操作验收用的原型计划，
 * 不是正式关卡生成器或正式难度曲线。
 */
export const V2_PLAYTEST_WAVES: readonly V2PlaytestWaveSpawnEntry[][] = Object.freeze([
    buildWave(1, [['normal', 6]]),
    buildWave(2, [['fast', 8]]),
    buildWave(3, [
        ['normal', 4],
        ['fast', 5],
    ]),
    buildWave(4, [
        ['fast', 5],
        ['normal', 4],
        ['tank', 2],
    ]),
    buildWave(5, [
        ['fast', 6],
        ['tank', 3],
    ]),
]);

export function getV2PlaytestWave(waveIndex1Based: number): readonly V2PlaytestWaveSpawnEntry[] {
    if (!Number.isInteger(waveIndex1Based) || waveIndex1Based < 1 || waveIndex1Based > V2_PLAYTEST_WAVES.length) {
        return [];
    }
    return V2_PLAYTEST_WAVES[waveIndex1Based - 1];
}

export function getSlotPosition(slotId: string): V2PlaytestSlotPosition | null {
    return V2_PLAYTEST_SLOT_POSITIONS.find((slot) => slot.slotId === slotId) ?? null;
}

export function towerDisplayName(typeId: TowerTypeId): string {
    return typeId === 'rapid' ? '连射' : '重炮';
}

export function towerLevelLabel(level: TowerLevel): string {
    return `Lv${level}`;
}
