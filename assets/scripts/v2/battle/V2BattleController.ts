/**
 * v2 正式战斗控制器（G2）。
 *
 * 只负责编排：接收关卡配置与存档上下文，协调战场适配器（BattleSimulation）、
 * V2WaveManager、TowerRoster/TowerMergeSystem（招募/部署/合成）、结算与快照。
 * 不计算敌人移动/碰撞/伤害（全部由 BattleSimulation + TowerCombatSystem 完成）。
 *
 * 状态机（唯一入口，胜负互斥）：
 *   PREPARING → RUNNING → WAVE_CLEAR → RUNNING → ... → VICTORY → SETTLEMENT
 *                      ↘ DEFEAT → SETTLEMENT
 *
 * 纯 TS，不依赖 'cc'。
 */

import { TowerRoster, type TowerInstance } from '../../battle/TowerRoster';
import { TowerMergeSystem, type TowerMergePlan } from '../../battle/TowerMergeSystem';
import { createTowerRng, type TowerRng } from '../../battle/TowerRandom';
import type { TowerTypeId } from '../../battle/TowerConfig';
import { EventBus, type GameEvents } from '../../core/EventManager';
import { V2_ECONOMY_CONFIG, V2_PERMANENT_UPGRADE_EFFECTS } from '../config/V2EconomyConfig';
import { V2_PRODUCTION_RULES } from '../config/V2GameConfig';
import { getV2BattleLevelConfig } from './V2BattleConfig';
import { V2BattlefieldAdapter, getBattleSlotPosition, type V2BattlefieldAdapterOptions } from './V2BattlefieldAdapter';
import { V2WaveManager } from './V2WaveManager';
import { settleBattleResult } from './V2BattleSettlement';
import {
    V2BattleState,
    type V2BattleLevelConfig,
    type V2BattleMergeConfirmSnapshot,
    type V2BattleOfferSnapshot,
    type V2BattleRefreshBlockReason,
    type V2BattleResult,
    type V2BattleSlotSnapshot,
    type V2BattleSnapshot,
    type V2BattleStateValue,
} from './V2BattleTypes';
import type { V2Progression } from '../progression/V2Progression';
import type { V2SaveAdapter } from '../adapters/V2SaveAdapter';
import { V2AdService } from '../ads/V2AdService';
import { V2_REVIVE_RULE } from '../config/V2EconomyConfig';
import type { BattleCombatStatsSink } from '../../battle/BattleStats';

export interface V2BattleControllerOptions {
    levelId: string;
    progression: V2Progression;
    save: V2SaveAdapter;
    seed?: number;
    /** 测试注入：自定义关卡配置（默认从 V2BattleConfig 读取） */
    levelConfig?: V2BattleLevelConfig;
    /** 测试注入：自定义随机流 */
    rng?: TowerRng;
    offerRng?: TowerRng;
    /** 测试注入：是否跳过自动开局 */
    autoStart?: boolean;
    /** 普通通关奖励（G2 默认 0；G4 不传时按关卡奖励表结算） */
    clearRewardCoins?: number;
    /** 是否发放首通奖励（默认 true） */
    grantFirstClearReward?: boolean;
    /** G4：是否使用关卡奖励表（默认 true；G2 测试传 clearRewardCoins 时走旧模式） */
    useLevelRewardTable?: boolean;
    /** G4：失败后是否停留 DEFEAT 等待玩家决定是否看广告复活（默认 false，失败立即结算，兼容 G2 行为） */
    enableReviveFlow?: boolean;
    /** G4：广告服务（默认使用 Stub 适配器；仅 enableReviveFlow 或广告奖励调用时使用） */
    adService?: V2AdService;
    /** G4：可选战斗统计钩子（模拟/统计用，不影响战斗规则） */
    stats?: BattleCombatStatsSink;
}

const DEFAULT_SEED = 20261230;

export class V2BattleController {
    readonly levelConfig: V2BattleLevelConfig;
    readonly roster: TowerRoster;

    private readonly progression: V2Progression;
    private readonly save: V2SaveAdapter;
    private readonly waveManager: V2WaveManager;
    private readonly adapter: V2BattlefieldAdapter;
    private readonly mergeSystem: TowerMergeSystem;
    private readonly offerRng: TowerRng;
    private readonly clearRewardCoins: number | undefined;
    private readonly grantFirstClearReward: boolean;
    private readonly useLevelRewardTable: boolean;
    private readonly enableReviveFlow: boolean;
    private readonly adService: V2AdService;
    private revivedThisRun = false;
    private goldDoubleClaimedThisRun = false;
    private reviveInProgress = false;

    private state: V2BattleStateValue = V2BattleState.PREPARING;
    private waveSettled = false;
    private waveIndex = 0;
    private waveStarted = false;
    private battleElapsedSec = 0;
    private paused = false;
    private message = '招募并部署炮塔后，开始第一波。';
    private pendingDeploymentUid: string | null = null;
    private selectedUid: string | null = null;
    private mergeConfirm: V2BattleMergeConfirmSnapshot | null = null;
    private offers: V2BattleOfferSnapshot[] = [];
    private offerCounter = 0;
    private result: V2BattleResult | null = null;
    private settled = false;
    private destroyed = false;
    private upgradeBonusApplied = false;

    constructor(options: V2BattleControllerOptions) {
        const config = options.levelConfig ?? getV2BattleLevelConfig(options.levelId);
        if (!config) {
            throw new RangeError(`未知的 v2 关卡配置：${options.levelId}`);
        }
        this.levelConfig = config;
        this.progression = options.progression;
        this.save = options.save;
        this.clearRewardCoins = options.clearRewardCoins;
        this.grantFirstClearReward = options.grantFirstClearReward !== false;
        this.useLevelRewardTable = options.useLevelRewardTable ?? true;
        this.enableReviveFlow = options.enableReviveFlow === true;
        this.adService = options.adService ?? new V2AdService();

        const seed = options.seed ?? DEFAULT_SEED;
        this.offerRng = options.offerRng ?? createTowerRng(seed);
        const battleRng = options.rng ?? createTowerRng(seed + 1);

        const upgradeLevels = this.save.getData().upgrades;
        const startingEnergy = V2_ECONOMY_CONFIG.initialEnergy
            + (config.initialEnergy !== undefined ? config.initialEnergy - V2_ECONOMY_CONFIG.initialEnergy : 0)
            + Math.max(0, Math.floor(upgradeLevels.startingEnergy)) * V2_PERMANENT_UPGRADE_EFFECTS.startingEnergyPerLevel;
        const baseLives = config.baseLives ?? V2_PRODUCTION_RULES.initialLives;
        const maxLives = baseLives + Math.max(0, Math.floor(upgradeLevels.baseHealth)) * V2_PERMANENT_UPGRADE_EFFECTS.baseHealthPerLevel;
        const damageBonus = Math.max(0, Math.floor(upgradeLevels.towerDamage)) * V2_PERMANENT_UPGRADE_EFFECTS.towerDamageBonusPerLevel;

        this.waveManager = new V2WaveManager(config);

        const bus = new EventBus<GameEvents>();
        const adapterOptions: V2BattlefieldAdapterOptions = {
            levelConfig: config,
            maxLives,
            towerDamageBonus: damageBonus,
            rng: () => battleRng.next(),
            bus,
            stats: options.stats,
        };
        this.adapter = new V2BattlefieldAdapter(adapterOptions);
        this.roster = new TowerRoster({
            initialEnergy: Math.max(0, Math.floor(startingEnergy)),
            uidPrefix: 'v2-battle',
            slotLayout: V2_PRODUCTION_RULES.slotCount === 3
                ? [{ slotId: 'slot-1' }, { slotId: 'slot-2' }, { slotId: 'slot-3' }]
                : undefined,
        });
        this.mergeSystem = new TowerMergeSystem(this.roster);
        this.upgradeBonusApplied = damageBonus > 0;

        // 首组招募选项（若能量足够）
        if (this.getRefreshAvailability().canRefresh) {
            this.offers = this.rollOffers();
            if (this.offers.length > 0) {
                this.message = '选择一个招募选项，然后点击空槽部署。';
            }
        } else if (this.roster.getEnergy() < this.getMinimumRecruitCost()) {
            this.message = '能量不足：至少需要 ' + this.getMinimumRecruitCost() + ' 点能量才能招募。';
        }
    }

    // ------------------------------------------------------------------
    // 只读查询
    // ------------------------------------------------------------------

    getState(): V2BattleStateValue {
        return this.state;
    }

    getResult(): V2BattleResult | null {
        return this.result;
    }

    getWaveManager(): V2WaveManager {
        return this.waveManager;
    }

    getAdapter(): V2BattlefieldAdapter {
        return this.adapter;
    }

    isDestroyed(): boolean {
        return this.destroyed;
    }

    // ------------------------------------------------------------------
    // 招募 / 部署 / 合成（复用 F 阶段已验证事务结构）
    // ------------------------------------------------------------------

    getMinimumRecruitCost(): number {
        return Math.min(...V2_ECONOMY_CONFIG.allowedTowerTypes.map((t) => this.getTowerCost(t)));
    }

    getTowerCost(typeId: TowerTypeId): number {
        const costs = V2_ECONOMY_CONFIG.recruitCosts as Readonly<Record<string, number>>;
        const cost = costs[typeId];
        return typeof cost === 'number' ? cost : 0;
    }

    getRefreshAvailability(): {
        canRefresh: boolean;
        reason: V2BattleRefreshBlockReason | null;
        energyShortfall: number;
    } {
        const minimumCost = this.getMinimumRecruitCost();
        const energyShortfall = Math.max(0, minimumCost - this.roster.getEnergy());
        if (this.state === V2BattleState.VICTORY || this.state === V2BattleState.DEFEAT || this.state === V2BattleState.SETTLEMENT) {
            return { canRefresh: false, reason: 'ended', energyShortfall };
        }
        if (this.pendingDeploymentUid) {
            return { canRefresh: false, reason: 'pending-deployment', energyShortfall };
        }
        if (this.offers.length > 0) {
            return { canRefresh: false, reason: 'has-offers', energyShortfall };
        }
        const hasEmptySlot = this.roster.getSlots().some((slot) => !slot.towerUid);
        if (!hasEmptySlot) {
            return { canRefresh: false, reason: 'slots-full', energyShortfall };
        }
        if (energyShortfall > 0) {
            return { canRefresh: false, reason: 'insufficient-energy', energyShortfall };
        }
        return { canRefresh: true, reason: null, energyShortfall: 0 };
    }

    private rollOffers(): V2BattleOfferSnapshot[] {
        const allowed = V2_ECONOMY_CONFIG.allowedTowerTypes;
        return Array.from({ length: V2_ECONOMY_CONFIG.recruitOptionCount }, () => {
            const typeId = allowed[Math.floor(this.offerRng.next() * allowed.length)] ?? allowed[0];
            this.offerCounter += 1;
            return {
                offerId: `battle-offer-${String(this.offerCounter).padStart(4, '0')}`,
                typeId,
                cost: this.getTowerCost(typeId),
            };
        });
    }

    generateOffers(): boolean {
        if (this.destroyed) {
            return false;
        }
        const availability = this.getRefreshAvailability();
        if (availability.reason === 'ended') {
            this.message = '本局已结束，不能继续招募。';
            return false;
        }
        if (availability.reason === 'pending-deployment') {
            this.message = '请先把已招募炮塔部署到空位。';
            return false;
        }
        if (availability.reason === 'has-offers') {
            this.message = '当前已有招募选项，请先选择一个。';
            return false;
        }
        if (availability.reason === 'slots-full') {
            this.message = '部署位已满，请先合成释放空位。';
            return false;
        }
        if (availability.reason === 'insufficient-energy') {
            this.message = `能量不足：至少需要 ${this.getMinimumRecruitCost()} 点能量才能招募。`;
            return false;
        }
        this.offers = this.rollOffers();
        this.message = '选择一个招募选项，然后点击空槽部署。';
        return true;
    }

    chooseOffer(index: number): boolean {
        if (this.destroyed) {
            return false;
        }
        if (this.isEnded()) {
            this.message = '本局已结束，不能继续招募。';
            return false;
        }
        if (this.pendingDeploymentUid) {
            this.message = '请先部署当前已招募炮塔。';
            return false;
        }
        const offer = this.offers[index];
        if (!offer) {
            this.message = '招募选项无效。';
            return false;
        }
        const cost = this.getTowerCost(offer.typeId);
        if (offer.cost !== cost) {
            this.message = '招募选项费用与配置不一致。';
            return false;
        }
        if (!this.roster.canAfford(cost)) {
            this.message = `能量不足：招募需要 ${cost} 点能量。`;
            return false;
        }
        const deduct = this.roster.deductEnergy(cost);
        if (!deduct.ok) {
            this.message = deduct.message ?? '招募扣费失败。';
            return false;
        }
        const created = this.roster.createTower(offer.typeId, 1);
        if (!created.ok || !created.tower) {
            this.roster.addEnergy(cost);
            this.message = created.message ?? '炮塔创建失败，费用已回滚。';
            return false;
        }
        this.pendingDeploymentUid = created.tower.uid;
        this.offers = [];
        this.selectedUid = null;
        this.mergeConfirm = null;
        this.message = `已招募${offer.typeId === 'rapid' ? '连射' : '重炮'} Lv1，请点击一个空槽部署。`;
        return true;
    }

    handleSlotClick(slotId: string): void {
        if (this.destroyed || this.isEnded()) {
            return;
        }
        const slot = this.roster.getSlot(slotId);
        if (!slot) {
            this.message = `部署位不存在：${slotId}`;
            return;
        }
        if (this.pendingDeploymentUid) {
            const uid = this.pendingDeploymentUid;
            const deployed = this.roster.deployTower(uid, slotId);
            if (!deployed.ok) {
                this.message = deployed.message ?? '部署失败。';
                return;
            }
            this.pendingDeploymentUid = null;
            this.syncTowers();
            this.message = '炮塔已部署，将自动攻击射程内敌人。';
            return;
        }
        if (!slot.towerUid) {
            this.selectedUid = null;
            this.mergeConfirm = null;
            this.message = '这是一个空部署位；招募后会出现在这里。';
            return;
        }
        if (this.selectedUid === slot.towerUid) {
            this.selectedUid = null;
            this.mergeConfirm = null;
            this.message = '已取消选择。';
            return;
        }
        if (this.selectedUid) {
            this.requestMerge(this.selectedUid, slot.towerUid);
            return;
        }
        this.selectedUid = slot.towerUid;
        this.mergeConfirm = null;
        const tower = this.roster.getTower(slot.towerUid);
        this.message = tower
            ? `已选择${tower.typeId === 'rapid' ? '连射' : '重炮'} Lv${tower.level}，再点击同类型同等级炮塔进行合成。`
            : '已选择炮塔。';
    }

    cancelSelection(): void {
        this.selectedUid = null;
        this.mergeConfirm = null;
        this.message = '已取消合成选择。';
    }

    requestMerge(uidA: string, uidB: string): boolean {
        const evaluated = this.mergeSystem.evaluate(uidA, uidB);
        if (!evaluated.ok) {
            this.mergeConfirm = null;
            this.selectedUid = null;
            this.message = (evaluated as { message?: string }).message ?? '当前两座炮塔不能合成。';
            return false;
        }
        if (!this.roster.canAfford(V2_ECONOMY_CONFIG.mergeCost)) {
            this.mergeConfirm = null;
            this.selectedUid = null;
            this.message = `能量不足：合成需要 ${V2_ECONOMY_CONFIG.mergeCost} 点能量。`;
            return false;
        }
        const plan = evaluated as TowerMergePlan;
        this.mergeConfirm = {
            uidA: plan.sourceUidA,
            uidB: plan.sourceUidB,
            typeId: plan.typeId,
            fromLevel: plan.fromLevel,
            toLevel: plan.toLevel,
            targetSlotId: plan.targetSlotId,
            freedSlotIds: [...plan.freedSlotIds],
            cost: V2_ECONOMY_CONFIG.mergeCost,
        };
        this.selectedUid = uidA;
        this.message = `确认合成：Lv${plan.fromLevel} → Lv${plan.toLevel}，消耗 ${V2_ECONOMY_CONFIG.mergeCost} 能量。`;
        return true;
    }

    confirmMerge(): boolean {
        const pending = this.mergeConfirm;
        if (!pending) {
            this.message = '当前没有待确认的合成。';
            return false;
        }
        if (this.destroyed || this.isEnded()) {
            this.message = '本局已结束，不能合成。';
            return false;
        }
        if (!this.roster.canAfford(pending.cost)) {
            this.mergeConfirm = null;
            this.message = `能量不足：合成需要 ${pending.cost} 点能量。`;
            return false;
        }
        const deduct = this.roster.deductEnergy(pending.cost);
        if (!deduct.ok) {
            this.mergeConfirm = null;
            this.message = deduct.message ?? '合成扣费失败。';
            return false;
        }
        const result = this.mergeSystem.merge(pending.uidA, pending.uidB);
        if (!result.ok || !result.newTower) {
            this.roster.addEnergy(pending.cost);
            this.mergeConfirm = null;
            this.selectedUid = null;
            this.message = (result as { message?: string }).message ?? '合成失败，能量已退回，原炮塔保留。';
            return false;
        }
        this.syncTowers();
        this.mergeConfirm = null;
        this.selectedUid = null;
        this.message = `合成成功：${result.newTower.typeId === 'rapid' ? '连射' : '重炮'} Lv${result.newTower.level}，释放一个部署位。`;
        return true;
    }

    cancelMerge(): void {
        this.mergeConfirm = null;
        this.selectedUid = null;
        this.message = '已取消合成，炮塔和能量未改变。';
    }

    syncTowers(): boolean {
        return this.adapter.syncTowers(this.roster);
    }

    // ------------------------------------------------------------------
    // 波次与主循环
    // ------------------------------------------------------------------

    /** 开始下一波（首波在 PREPARING/WAVE_CLEAR 状态下允许） */
    startNextWave(): boolean {
        if (this.destroyed) {
            return false;
        }
        if (this.state === V2BattleState.RUNNING) {
            return false;
        }
        if (this.isEnded()) {
            this.message = '本局已结束，请返回关卡选择。';
            return false;
        }
        if (this.roster.listDeployed().length === 0) {
            this.message = '请至少部署一座炮塔后再开始波次。';
            return false;
        }
        if (!this.waveManager.startNextWave()) {
            this.message = '没有可开始的下一波。';
            return false;
        }
        this.waveIndex = this.waveManager.waveIndex;
        this.waveSettled = false;
        this.waveStarted = true;
        this.state = V2BattleState.RUNNING;
        this.message = `第 ${this.waveIndex} 波开始：敌人沿固定路径移动，炮塔自动攻击。`;
        return true;
    }

    /** 推进战斗；视图每帧调用 */
    update(dtSec: number): void {
        if (this.destroyed) {
            return;
        }
        // G4：DEFEAT 等待复活决策时视为暂停（enableReviveFlow）
        if (this.state === V2BattleState.DEFEAT && this.enableReviveFlow && this.paused) {
            return;
        }
        if (this.state !== V2BattleState.RUNNING) {
            return;
        }
        const dt = Number.isFinite(dtSec) ? Math.min(Math.max(dtSec, 0), 0.1) : 0;
        if (dt <= 0) {
            return;
        }
        if (this.paused) {
            return;
        }
        this.battleElapsedSec += dt;

        // 1) 波次出生
        this.waveManager.update(dt, (entry) => this.adapter.spawnEnemy(entry));

        // 2) 战场推进（子弹/敌人/炮塔攻击）
        this.adapter.update(dt);

        // 3) 失败优先：生命归零立即结束
        if (this.adapter.isLost()) {
            this.finishDefeat();
            return;
        }

        // 4) 清场判定：当前波出生队列为空 + 场上无存活敌人
        if (
            this.waveStarted &&
            !this.waveSettled &&
            this.waveManager.getPendingSpawnCount() === 0 &&
            this.adapter.getAliveEnemyCount() === 0
        ) {
            this.settleWave();
        }
    }

    private settleWave(): void {
        this.waveSettled = true;
        this.waveStarted = false;
        const finished = this.waveIndex;
        this.waveManager.finishCurrentWave();

        if (finished >= this.waveManager.waveCount) {
            this.finishVictory();
            return;
        }

        const energy = this.waveManager.getWaveClearEnergy();
        if (energy > 0) {
            this.roster.addEnergy(energy);
        }
        this.state = V2BattleState.WAVE_CLEAR;
        this.message = `第 ${finished} 波清空，获得 ${energy} 点能量。可继续招募/合成，然后开始下一波。`;
    }

    private finishVictory(): void {
        if (this.isEnded()) {
            return;
        }
        // 让模拟内核也进入 won（复用 completeExperimentalV2Scenario；失败则忽略，状态以控制器为准）
        this.adapter.completeVictory();
        this.state = V2BattleState.VICTORY;
        this.message = 'Boss 已被击败，战斗胜利。';
        this.settleOnce(true);
    }

    private finishDefeat(): void {
        if (this.isEnded()) {
            return;
        }
        this.state = V2BattleState.DEFEAT;
        if (this.enableReviveFlow && !this.revivedThisRun) {
            // G4：停留 DEFEAT 等待玩家选择「看广告复活」或「放弃」；不结算、不写失败统计
            this.paused = true;
            this.message = `防线被突破，战斗失败于第 ${this.waveIndex} 波。可看广告复活一次（+${V2_REVIVE_RULE.reviveLives} 生命），或结束本局。`;
            return;
        }
        this.message = `防线被突破，战斗失败于第 ${this.waveIndex} 波。`;
        this.settleOnce(false);
    }

    /**
     * G4：失败时请求看激励视频复活（每局最多 1 次；成功后恢复 2 生命，不超过最大生命，从当前波次继续）。
     * 仅当 enableReviveFlow 且处于 DEFEAT（未结算、未复活过）时可用。
     * 广告失败/取消/未完整播放不复活、不扣任何数据；完成后返回统一结果。
     */
    async requestRevive(): Promise<import('../ads/V2AdService').V2RewardedAdResult> {
        const placement = 'revive' as const;
        if (this.destroyed || !this.enableReviveFlow || this.state !== V2BattleState.DEFEAT || this.revivedThisRun || this.settled) {
            return { ok: false, status: 'not_available' as const, reason: 'revive-not-allowed', placement };
        }
        if (this.reviveInProgress) {
            return { ok: false, status: 'busy' as const, reason: 'busy', placement };
        }
        this.reviveInProgress = true;
        try {
            const result = await this.adService.show('revive');
            if (!result.ok) {
                return result;
            }
            const livesBefore = this.adapter.getLives();
            const maxLives = this.adapter.getMaxLives();
            const revivedLives = V2AdService.computeReviveLives(livesBefore, maxLives);
            if (!this.adapter.reviveWithLives(revivedLives)) {
                return { ok: false, status: 'failed', reason: 'revive-failed', placement };
            }
            this.revivedThisRun = true;
            this.paused = false;
            this.state = V2BattleState.RUNNING;
            this.message = `复活成功！生命恢复至 ${this.adapter.getLives()}/${maxLives}，从第 ${this.waveIndex} 波继续。`;
            return result;
        } catch {
            return { ok: false, status: 'failed', reason: 'exception', placement };
        } finally {
            this.reviveInProgress = false;
        }
    }

    /** G4：放弃复活，立即按失败结算（只记录失败统计，不发奖励） */
    abandonAfterDefeat(): boolean {
        if (this.destroyed || this.state !== V2BattleState.DEFEAT || this.settled) {
            return false;
        }
        this.paused = false;
        this.message = '已放弃复活，按失败结算。';
        this.settleOnce(false);
        return true;
    }

    getReviveState(): { canRevive: boolean; reviveUsed: boolean; reviveInProgress: boolean } {
        return {
            canRevive: this.enableReviveFlow && this.state === V2BattleState.DEFEAT && !this.revivedThisRun && !this.settled,
            reviveUsed: this.revivedThisRun,
            reviveInProgress: this.reviveInProgress,
        };
    }

    /**
     * G4：胜利结算后看激励视频领取额外金币（基础金币奖励的 50%，每次胜利最多一次）。
     * 仅当已胜利结算且 saved=true、本次尚未领取时可用；广告失败/取消/重复回调不发奖励。
     */
    async claimVictoryGoldDouble(): Promise<import('../ads/V2AdService').V2RewardedAdResult> {
        const placement = 'gold_double' as const;
        if (
            this.destroyed ||
            this.result === null ||
            !this.result.victory ||
            this.result.saved === false ||
            this.goldDoubleClaimedThisRun
        ) {
            return { ok: false, status: 'not_available' as const, reason: 'gold-double-not-allowed', placement };
        }
        const result = await this.adService.show('gold_double');
        if (!result.ok) {
            return result;
        }
        // 重复回调保护：广告服务串行 + 再次检查标记
        if (this.goldDoubleClaimedThisRun) {
            return { ok: false, status: 'failed', reason: 'already-claimed', placement };
        }
        const base = this.result.rewardCoins;
        const bonus = V2AdService.computeGoldDoubleBonus(base);
        if (bonus <= 0) {
            return { ok: true, status: 'success', placement };
        }
        this.goldDoubleClaimedThisRun = true;
        this.result.adGoldBonusCoins = bonus;
        this.result.rewardCoins = base + bonus;
        const added = this.progression.addCoinsForReward(bonus);
        if (!added) {
            this.result.adGoldBonusCoins = 0;
            this.result.rewardCoins = base;
            this.goldDoubleClaimedThisRun = false;
            return { ok: false, status: 'failed', reason: 'save-failed', placement };
        }
        this.message = `观看广告成功：额外获得 ${bonus} 金币。`;
        return result;
    }

    getVictoryGoldDoubleState(): { canClaim: boolean; claimed: boolean; bonus: number } {
        const base = this.result && this.result.victory ? this.result.rewardCoins - (this.result.adGoldBonusCoins ?? 0) : 0;
        return {
            canClaim: this.result !== null && this.result.victory && this.result.saved !== false && !this.goldDoubleClaimedThisRun,
            claimed: this.goldDoubleClaimedThisRun,
            bonus: V2AdService.computeGoldDoubleBonus(base),
        };
    }

    /** 结算只执行一次 */
    private settleOnce(victory: boolean): void {
        if (this.settled) {
            return;
        }
        this.settled = true;
        this.state = V2BattleState.SETTLEMENT;

        const stats = {
            kills: this.adapter.getKills(),
            leaks: this.adapter.getLeaks(),
            waveReached: this.waveIndex,
            durationSec: Math.round(this.battleElapsedSec * 1000) / 1000,
            livesRemaining: this.adapter.getLives(),
            maxLives: this.adapter.getMaxLives(),
            bossDefeated: victory || this.adapter.isBossDefeated(),
            battleGold: this.adapter.getBattleGold(),
        };
        this.result = settleBattleResult(
            {
                levelId: this.levelConfig.id,
                levelOrder: this.levelConfig.order,
                victory,
                stats,
                waveCount: this.waveManager.waveCount,
            },
            {
                progression: this.progression,
                save: this.save,
                levelConfig: this.levelConfig,
                clearRewardCoins: this.clearRewardCoins,
                grantFirstClearReward: this.grantFirstClearReward,
                useLevelRewardTable: this.useLevelRewardTable,
            },
        );
        if (victory) {
            this.message = this.result.saved
                ? `战斗胜利：${this.result.stars} 星，获得奖励 ${this.result.rewardCoins} 金币。`
                : '战斗胜利，但奖励保存失败，请稍后重试。';
        } else {
            this.message = '战斗失败，不发放通关奖励。';
        }
    }

    // ------------------------------------------------------------------
    // 暂停 / 恢复
    // ------------------------------------------------------------------

    pause(): boolean {
        if (this.destroyed || this.state !== V2BattleState.RUNNING || this.paused) {
            return false;
        }
        this.paused = true;
        this.adapter.pause();
        this.waveManager.pause();
        this.message = '已暂停。';
        return true;
    }

    resume(): boolean {
        if (this.destroyed || this.state !== V2BattleState.RUNNING || !this.paused) {
            return false;
        }
        this.paused = false;
        this.adapter.resume();
        this.waveManager.resume();
        this.message = '继续战斗。';
        return true;
    }

    isPaused(): boolean {
        return this.paused;
    }

    isEnded(): boolean {
        return (
            this.state === V2BattleState.VICTORY ||
            this.state === V2BattleState.DEFEAT ||
            this.state === V2BattleState.SETTLEMENT
        );
    }

    // ------------------------------------------------------------------
    // 快照
    // ------------------------------------------------------------------

    getSnapshot(): V2BattleSnapshot {
        const render = this.adapter.getRenderState();
        const slots: V2BattleSlotSnapshot[] = this.roster.getSlots().map((slot) => {
            const position = getBattleSlotPosition(slot.slotId) ?? { x: 0, y: 0 };
            const tower: TowerInstance | null = slot.towerUid ? this.roster.getTower(slot.towerUid) : null;
            const runtime = slot.towerUid
                ? this.adapter.sim.getV2TowerRuntimes().find((item) => item.towerId === slot.towerUid)
                : null;
            const mergeable = this.canMergeWithSelection(slot.towerUid);
            return {
                slotId: slot.slotId,
                x: position.x,
                y: position.y,
                occupied: Boolean(slot.towerUid),
                uid: slot.towerUid,
                typeId: tower?.typeId ?? null,
                level: tower?.level ?? null,
                selected: Boolean(slot.towerUid && slot.towerUid === this.selectedUid),
                mergeable,
                hasTarget: runtime?.lastTargetId != null,
            };
        });
        const refresh = this.getRefreshAvailability();
        const deployedCount = this.roster.listDeployed().length;
        const minimumCost = this.getMinimumRecruitCost();
        return {
            state: this.state,
            levelId: this.levelConfig.id,
            levelName: this.levelConfig.name,
            levelOrder: this.levelConfig.order,
            waveIndex: this.waveIndex,
            waveCount: this.waveManager.waveCount,
            durationSec: Math.round(this.battleElapsedSec * 1000) / 1000,
            isBossWave: this.waveManager.isBossWave(this.waveIndex),
            isBossAlive: this.adapter.hasBossSpawned() && !this.adapter.isBossDefeated(),
            energy: this.roster.getEnergy(),
            lives: render.lives,
            maxLives: render.maxLives,
            kills: this.adapter.getKills(),
            leaks: this.adapter.getLeaks(),
            enemyCount: render.enemies.length,
            pendingSpawnCount: this.waveManager.getPendingSpawnCount(),
            battleGold: render.battleGold,
            deployedCount,
            pendingDeploymentUid: this.pendingDeploymentUid,
            selectedUid: this.selectedUid,
            offers: this.offers.map((o) => ({ ...o })),
            mergeConfirm: this.mergeConfirm ? { ...this.mergeConfirm, freedSlotIds: [...this.mergeConfirm.freedSlotIds] } : null,
            message: this.message,
            canRecruit:
                !this.isEnded() &&
                this.pendingDeploymentUid === null &&
                this.roster.canAfford(minimumCost),
            canDeploy: this.pendingDeploymentUid !== null,
            canStartNextWave:
                (this.state === V2BattleState.PREPARING || this.state === V2BattleState.WAVE_CLEAR) &&
                deployedCount > 0,
            canConfirmMerge: this.mergeConfirm !== null && this.roster.canAfford(this.mergeConfirm.cost),
            canRefreshOffers: refresh.canRefresh,
            refreshBlockReason: refresh.reason,
            refreshEnergyShortfall: refresh.energyShortfall,
            nextWaveLabel: this.getNextWaveLabel(),
            slots,
            result: this.result,
            paused: this.paused,
            canResume: this.paused && this.state === V2BattleState.RUNNING,
        };
    }

    private canMergeWithSelection(uid: string | null): boolean {
        if (!uid || !this.selectedUid || uid === this.selectedUid) {
            return false;
        }
        return this.mergeSystem.evaluate(this.selectedUid, uid).ok;
    }

    private getNextWaveLabel(): string {
        if (this.state === V2BattleState.PREPARING) {
            return '开始第一波';
        }
        if (this.state === V2BattleState.WAVE_CLEAR) {
            return `开始第 ${this.waveManager.waveIndex + 1} 波`;
        }
        if (this.state === V2BattleState.RUNNING) {
            return `第 ${this.waveIndex} 波进行中`;
        }
        if (this.state === V2BattleState.VICTORY) {
            return '已胜利';
        }
        if (this.state === V2BattleState.DEFEAT) {
            return '已失败';
        }
        return '结算中';
    }

    /** 销毁：解绑适配器事件、清理波次队列；之后所有操作安全 no-op */
    destroy(): void {
        if (this.destroyed) {
            return;
        }
        this.destroyed = true;
        this.waveManager.destroy();
        this.adapter.destroy();
        this.offers = [];
        this.pendingDeploymentUid = null;
        this.selectedUid = null;
        this.mergeConfirm = null;
    }
}
