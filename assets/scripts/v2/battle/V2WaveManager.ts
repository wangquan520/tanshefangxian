/**
 * v2 正式 8 波管理器（G2）。
 *
 * 职责：
 *  - 管理关卡配置中的 8 波出生队列（按 delaySec 排序、到点触发生成回调）；
 *  - 记录当前波次、Boss 波信息、是否已全部生成；
 *  - 提供暂停/恢复/重置/销毁。
 * 不负责：敌人移动、伤害、清场判定（由 V2BattleController 依据战场存活敌人数判断）、
 * 胜负状态（由 V2BattleController 维护）。
 *
 * 纯 TS，不依赖 'cc'。
 */

import type { V2BattleLevelConfig, V2BattleSpawnEntry, V2BattleWave } from './V2BattleTypes';

export interface V2WaveUpdateResult {
    /** 本次 update 触发生成的出生项 */
    spawned: V2BattleSpawnEntry[];
    /** 当前波出生队列是否已全部生成 */
    spawningDone: boolean;
}

export class V2WaveManager {
    private readonly waves: readonly V2BattleWave[];
    private currentWave = 0;
    private elapsed = 0;
    private queue: V2BattleSpawnEntry[] = [];
    private waveActive = false;
    private paused = false;
    private destroyed = false;

    constructor(config: Pick<V2BattleLevelConfig, 'waves'>) {
        this.waves = config.waves.map((w) => ({ ...w, entries: w.entries.map((e) => ({ ...e })) }));
    }

    get waveCount(): number {
        return this.waves.length;
    }

    /** 当前波次（0 = 尚未开始；1..N） */
    get waveIndex(): number {
        return this.currentWave;
    }

    isWaveActive(): boolean {
        return this.waveActive;
    }

    isPaused(): boolean {
        return this.paused;
    }

    /** 获取指定波次配置（1-based）；不存在返回 null */
    getWave(waveIndex: number): V2BattleWave | null {
        if (!Number.isInteger(waveIndex) || waveIndex < 1 || waveIndex > this.waves.length) {
            return null;
        }
        return this.waves[waveIndex - 1];
    }

    getCurrentWave(): V2BattleWave | null {
        return this.getWave(this.currentWave);
    }

    isBossWave(waveIndex: number = this.currentWave): boolean {
        const wave = this.getWave(waveIndex);
        return wave ? wave.isBossWave : false;
    }

    /** 当前波尚未生成的敌人数量 */
    getPendingSpawnCount(): number {
        return this.queue.length;
    }

    /** 某波总出生数（配置校验/测试用） */
    getWaveSpawnCount(waveIndex: number): number {
        const wave = this.getWave(waveIndex);
        return wave ? wave.entries.length : 0;
    }

    /** 全部波次总出生数 */
    getTotalSpawnCount(): number {
        return this.waves.reduce((sum, w) => sum + w.entries.length, 0);
    }

    /** 当前波清空后获得的能量（无波次返回 0） */
    getWaveClearEnergy(): number {
        const wave = this.getCurrentWave();
        return wave ? wave.clearEnergy : 0;
    }

    pause(): void {
        this.paused = true;
    }

    resume(): void {
        this.paused = false;
    }

    /**
     * 开始下一波：初始化该波出生队列并按 delaySec 升序排序（同 delay 保持配置顺序）。
     * @returns 是否成功开始（已到最后一波/已销毁/已有进行中波次时返回 false）
     */
    startNextWave(): boolean {
        if (this.destroyed || this.waveActive) {
            return false;
        }
        if (this.currentWave >= this.waves.length) {
            return false;
        }
        this.currentWave += 1;
        const wave = this.waves[this.currentWave - 1];
        this.queue = wave.entries
            .map((entry, idx) => ({ entry, idx }))
            .sort((a, b) => (a.entry.delaySec - b.entry.delaySec) || (a.idx - b.idx))
            .map((item) => ({ ...item.entry }));
        this.elapsed = 0;
        this.waveActive = true;
        return true;
    }

    /** 标记当前波已清场，可开始下一波 */
    finishCurrentWave(): void {
        this.waveActive = false;
        this.queue = [];
    }

    /**
     * 推进出生计时：到点的出生项通过 spawnFn 生成并放入返回值。
     * 暂停/销毁/无进行中波次时不做任何事。
     */
    update(dtSec: number, spawnFn: (entry: V2BattleSpawnEntry) => void): V2WaveUpdateResult {
        const spawned: V2BattleSpawnEntry[] = [];
        if (this.destroyed || this.paused || !this.waveActive) {
            return { spawned, spawningDone: this.queue.length === 0 };
        }
        const dt = Number.isFinite(dtSec) ? Math.max(dtSec, 0) : 0;
        if (dt <= 0) {
            return { spawned, spawningDone: this.queue.length === 0 };
        }
        this.elapsed += dt;
        while (this.queue.length > 0 && this.queue[0].delaySec <= this.elapsed + 1e-9) {
            const entry = this.queue.shift();
            if (!entry) {
                break;
            }
            spawned.push(entry);
            spawnFn(entry);
        }
        return { spawned, spawningDone: this.queue.length === 0 };
    }

    /** 重置到未开始状态（重新挑战时使用） */
    reset(): void {
        this.currentWave = 0;
        this.elapsed = 0;
        this.queue = [];
        this.waveActive = false;
        this.paused = false;
    }

    /** 销毁：清空队列并拒绝后续操作 */
    destroy(): void {
        this.destroyed = true;
        this.queue = [];
        this.waveActive = false;
    }
}
