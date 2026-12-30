/**
 * v2 正式战斗数据模型（G2）。
 *
 * 纯 TS，不依赖 'cc'。集中定义战斗状态、波次配置结构、战斗结果、统计和
 * 视图快照结构；所有条件状态转换由 V2BattleController 统一入口驱动，
 * 任何其他模块不得直接修改战斗状态。
 */

import type { EnemyType } from '../../core/ConfigManager';
import type { TowerTypeId } from '../../battle/TowerConfig';

/** 战斗状态统一枚举（字符串枚举便于日志与测试） */
export const V2BattleState = {
    PREPARING: 'PREPARING',
    RUNNING: 'RUNNING',
    WAVE_CLEAR: 'WAVE_CLEAR',
    VICTORY: 'VICTORY',
    DEFEAT: 'DEFEAT',
    SETTLEMENT: 'SETTLEMENT',
} as const;

export type V2BattleStateValue = (typeof V2BattleState)[keyof typeof V2BattleState];

/** 单次敌人生成项 */
export interface V2BattleSpawnEntry {
    type: EnemyType;
    /** 相对波次开始的出生延迟（秒） */
    delaySec: number;
    /** 同波出生序号（用于沿路径起点错开位置） */
    index: number;
    /** 可选属性倍率（关卡/波次/Boss 覆盖） */
    hpScale?: number;
    speedScale?: number;
    /** 是否为 Boss（仅用于统计/事件） */
    isBoss?: boolean;
}

/** 单波配置 */
export interface V2BattleWave {
    /** 1-based 波次序号 */
    wave: number;
    entries: readonly V2BattleSpawnEntry[];
    /** 是否 Boss 波 */
    isBossWave: boolean;
    /** 波次清空后获得的能量（可用关卡覆盖） */
    clearEnergy: number;
}

/** 关卡战斗配置（G2 只定义结构与最小可用默认值；G4 填六关数值） */
export interface V2BattleLevelConfig {
    id: string;
    order: number;
    name: string;
    /** 敌人生命倍率 */
    enemyHpScale: number;
    enemySpeedScale: number;
    /** 每波之间间隔（秒） */
    waveIntervalSec: number;
    /** 初始能量（覆盖 V2_ECONOMY_CONFIG.initialEnergy） */
    initialEnergy?: number;
    /** 基地生命（不填用规则初始生命） */
    baseLives?: number;
    /** 8 波配置（最后一波必须为 Boss 波） */
    waves: readonly V2BattleWave[];
    /** 星级阈值覆盖 */
    starThresholds?: { twoStarLifeRatio: number; threeStarLifeRatio: number };
}

/** 战斗结果 */
export interface V2BattleResult {
    levelId: string;
    levelOrder: number;
    /** 是否胜利 */
    victory: boolean;
    /** 星级：0（失败）或 1..3 */
    stars: number;
    kills: number;
    leaks: number;
    /** 到达的波次（1-based；失败时为当前波） */
    waveReached: number;
    waveCount: number;
    /** 战斗耗时（秒，不含暂停时间近似） */
    durationSec: number;
    livesRemaining: number;
    maxLives: number;
    /** Boss 是否被击败 */
    bossDefeated: boolean;
    /** 本局击杀获得的局内金币（敌人金币总和；不计入永久金币） */
    battleGold: number;
    /** 本局通过通关/首通发放的永久金币 */
    rewardCoins: number;
    /** 首通奖励是否在本次结算中发放 */
    firstClearRewardGranted: boolean;
    /** G4 奖励明细（重复通关/首通/首次三星/Boss 首杀）；G2 旧模式为 undefined */
    g4Rewards?: {
        repeatClearCoins: number;
        firstClearCoins: number;
        threeStarBonusCoins: number;
        firstBossKillCoins: number;
    };
    /** G4：观看胜利广告（gold_double）额外获得的金币；未观看为 0/undefined */
    adGoldBonusCoins?: number;
    /** 结算是否已持久化成功 */
    saved: boolean;
    /** 存档失败时的原因 */
    saveError?: string;
}

/** 战斗统计（与 V2BattleResult 同步，便于 UI 展示） */
export interface V2BattleStats {
    kills: number;
    leaks: number;
    waveReached: number;
    durationSec: number;
    livesRemaining: number;
    maxLives: number;
    bossDefeated: boolean;
    battleGold: number;
}

/** 槽位快照（视图用） */
export interface V2BattleSlotSnapshot {
    slotId: string;
    x: number;
    y: number;
    occupied: boolean;
    uid: string | null;
    typeId: TowerTypeId | null;
    level: number | null;
    selected: boolean;
    mergeable: boolean;
    hasTarget: boolean;
}

/** 招募选项快照 */
export interface V2BattleOfferSnapshot {
    offerId: string;
    typeId: TowerTypeId;
    cost: number;
}

/** 合并确认快照 */
export interface V2BattleMergeConfirmSnapshot {
    uidA: string;
    uidB: string;
    typeId: TowerTypeId;
    fromLevel: number;
    toLevel: number;
    cost: number;
    targetSlotId: string | null;
    freedSlotIds: readonly string[];
}

/** 招募/刷新可用性 */
export type V2BattleRefreshBlockReason =
    | 'ended'
    | 'pending-deployment'
    | 'has-offers'
    | 'slots-full'
    | 'insufficient-energy';

/** 界面快照（只读数据，视图不得直接改状态） */
export interface V2BattleSnapshot {
    state: V2BattleStateValue;
    levelId: string;
    levelName: string;
    levelOrder: number;
    waveIndex: number;
    waveCount: number;
    /** G4：当前战斗耗时（秒，不含暂停） */
    durationSec: number;
    isBossWave: boolean;
    isBossAlive: boolean;
    energy: number;
    lives: number;
    maxLives: number;
    kills: number;
    leaks: number;
    enemyCount: number;
    pendingSpawnCount: number;
    battleGold: number;
    deployedCount: number;
    pendingDeploymentUid: string | null;
    selectedUid: string | null;
    offers: readonly V2BattleOfferSnapshot[];
    mergeConfirm: V2BattleMergeConfirmSnapshot | null;
    message: string;
    canRecruit: boolean;
    canDeploy: boolean;
    canStartNextWave: boolean;
    canConfirmMerge: boolean;
    canRefreshOffers: boolean;
    refreshBlockReason: V2BattleRefreshBlockReason | null;
    refreshEnergyShortfall: number;
    nextWaveLabel: string;
    slots: readonly V2BattleSlotSnapshot[];
    result: V2BattleResult | null;
    paused: boolean;
    /** 暂停时用于取消暂停 */
    canResume: boolean;
}
