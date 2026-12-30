/**
 * WaveManager —— 纯波次调度（纯 TS，不依赖 'cc'）
 *
 * 职责边界：
 *  - 只负责某一波内「出生时刻表」：对每个 spawn 组，第 i 只（i 从 0 开始）的出生时刻 = delay + i * interval，
 *    将全部组的全部出生事件合并后按时刻全局排序（时刻相同保持组的原始顺序、同组保序）；
 *  - 波次 1-based，与 getLevelConfig(level).waves[waveIndex - 1] 对齐；
 *  - 何时开始下一波由上层（BattleSimulation）在开局延迟/波间隔结束时调用 startNextWave()，
 *    本类不关心敌人何时清空（由模拟判断）。
 *
 * 约定：
 *  - waveIndex = 0 表示尚未开始任何波；
 *  - update(dt) 推进本波已过去的时间，大 dt 时一次补齐所有到时的出生事件（按时刻顺序）；
 *  - 出生事件载荷包含 type/waveIndex/hpScale/speedScale，由模拟换算为实际 hp/speed。
 */

import { GameConfig, type EnemyType } from '../core/ConfigManager';
import { getLevelConfig, type LevelConfig, type WaveDef } from '../core/LevelConfig';

/** 单个出生事件（由 WaveManager 产出，供模拟创建敌人） */
export interface WaveSpawnEvent {
    /** 怪物类型 */
    type: EnemyType;
    /** 所属波次（1-based） */
    waveIndex: number;
    /** 本波生命倍率 */
    hpScale: number;
    /** 本波速度倍率 */
    speedScale: number;
}

/** 内部出生时刻表条目 */
interface ScheduledSpawn {
    /** 相对本波开始的出生时刻（秒） */
    time: number;
    /** 全局序号（时间相同按组顺序 + 组内顺序） */
    order: number;
    /** 出生事件载荷 */
    event: WaveSpawnEvent;
}

export class WaveManager {
    /** 本关配置（已深冻结） */
    readonly levelConfig: LevelConfig;
    /** 本关总波数（=10） */
    readonly totalWaves: number;
    /** 当前波次：0 = 未开始，1..totalWaves */
    waveIndex = 0;
    /** 当前波内已经过去的时间（秒，自 startNextWave 起算） */
    private elapsed = 0;
    /** 当前待出生的时刻表（按 time、order 升序） */
    private pending: ScheduledSpawn[] = [];
    /** 下一批待出生在 pending 中的起始下标 */
    private cursor = 0;
    /** 当前波定义（waveIndex=0 时为 null） */
    private currentWave: WaveDef | null = null;

    /**
     * @param level 关卡编号 1~5（非法值由 getLevelConfig 抛出 RangeError）
     */
    constructor(level: number) {
        this.levelConfig = getLevelConfig(level);
        this.totalWaves = this.levelConfig.waves.length;
    }

    /** 是否还有下一波可开始 */
    canStartNextWave(): boolean {
        return this.waveIndex < this.totalWaves;
    }

    /**
     * 进入下一波并构建出生时刻表。
     * @returns 成功返回本波定义；已在最后一波（或波次非法）返回 null
     */
    startNextWave(): WaveDef | null {
        if (!Number.isInteger(this.waveIndex)) {
            this.waveIndex = 0;
        }
        if (!this.canStartNextWave()) {
            return null;
        }
        const nextIndex = this.waveIndex + 1;
        const wave = this.levelConfig.waves[nextIndex - 1];
        if (!wave) {
            return null;
        }
        this.waveIndex = nextIndex;
        this.currentWave = wave;
        this.elapsed = 0;
        this.cursor = 0;
        this.pending = this.buildSchedule(wave);
        return wave;
    }

    /** 构建某波的出生时刻表：每只怪时刻 = delay + i * interval，全局按时刻排序（相同保持组顺序） */
    private buildSchedule(wave: WaveDef): ScheduledSpawn[] {
        const list: ScheduledSpawn[] = [];
        let order = 0;
        for (const group of wave.spawns) {
            const count = Math.max(0, Math.floor(group.count));
            const interval = Math.max(0, group.interval);
            const delay = Math.max(0, group.delay);
            for (let i = 0; i < count; i++) {
                list.push({
                    time: delay + i * interval,
                    order: order++,
                    event: {
                        type: group.type,
                        waveIndex: wave.waveIndex,
                        hpScale: wave.hpScale,
                        speedScale: wave.speedScale,
                    },
                });
            }
        }
        // 显式比较器保证稳定排序：先按时刻，时刻相同按 order（组顺序 + 组内顺序）
        list.sort((a, b) => {
            if (a.time !== b.time) {
                return a.time - b.time;
            }
            return a.order - b.order;
        });
        return list;
    }

    /**
     * 推进本波时间，返回本次 dt 内所有到时的出生事件（按时刻顺序，大 dt 一次补齐）。
     * 未开始任何波时返回空数组。
     */
    update(dt: number): WaveSpawnEvent[] {
        if (!this.currentWave) {
            return [];
        }
        const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
        this.elapsed += step;
        // 浮点累加（0.1 + 0.1 + ...）可能略小于理论时刻，加微小容差避免同帧事件被推迟到下一帧
        const eps = 1e-9;
        const due: WaveSpawnEvent[] = [];
        while (this.cursor < this.pending.length && this.pending[this.cursor].time <= this.elapsed + eps) {
            due.push(this.pending[this.cursor].event);
            this.cursor++;
        }
        return due;
    }

    /** 本波是否已全部出生（尚未开始任何波时视为 true） */
    isSpawningDone(): boolean {
        if (!this.currentWave) {
            return true;
        }
        return this.cursor >= this.pending.length;
    }

    /** 当前波还剩多少只未出生 */
    getPendingSpawns(): number {
        if (!this.currentWave) {
            return 0;
        }
        return Math.max(0, this.pending.length - this.cursor);
    }

    /** 当前波定义（未开始时为 null） */
    getCurrentWave(): WaveDef | null {
        return this.currentWave;
    }

    /** 当前波内已过去的时间（秒，未开始时为 0） */
    getElapsed(): number {
        return this.elapsed;
    }

    /** 重置到未开始状态（waveIndex=0） */
    reset(): void {
        this.waveIndex = 0;
        this.elapsed = 0;
        this.pending = [];
        this.cursor = 0;
        this.currentWave = null;
    }
}

/** 当前配置下每关波次总数（便捷访问，= GameConfig.wave.totalWavesPerLevel） */
export const TOTAL_WAVES: number = GameConfig.wave.totalWavesPerLevel;
