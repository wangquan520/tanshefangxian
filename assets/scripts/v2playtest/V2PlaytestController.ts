/**
 * F 阶段隔离可玩原型控制器。
 *
 * 本文件不依赖 Cocos，也不模拟伤害、敌人移动、子弹命中或击杀；这些行为全部由
 * BattleSimulation + TowerCombatSystem 完成。控制器只负责原型操作流程、经济、
 * 招募/部署/合成事务与 UI 快照。
 */

import { BattleSimulation } from '../battle/BattleSimulation';
import { TowerMergeSystem, type TowerMergePlan } from '../battle/TowerMergeSystem';
import { TowerRecruitSystem, type TowerRecruitOffer } from '../battle/TowerRecruitSystem';
import { TowerRoster, type TowerInstance } from '../battle/TowerRoster';
import { createFireProfile, type TowerFireProfileOverrides } from '../battle/TowerFireProfile';
import { getTowerConfig } from '../battle/TowerConfig';
import { createTowerRng, type TowerRng } from '../battle/TowerRandom';
import { applyUpgradesToConfig } from '../progression/UpgradeManager';
import { EventBus, type GameEvents } from '../core/EventManager';
import type { EnemyType } from '../core/ConfigManager';
import {
    V2_PLAYTEST_ECONOMY,
    V2_PLAYTEST_SLOT_POSITIONS,
    getSlotPosition,
    getV2PlaytestWave,
    type V2PlaytestWaveSpawnEntry,
} from './V2PlaytestEconomy';

export type V2PlaytestPhase = 'ready' | 'running' | 'wave_cleared' | 'won' | 'lost';

export interface V2PlaytestSlotSnapshot {
    slotId: string;
    x: number;
    y: number;
    occupied: boolean;
    uid: string | null;
    typeId: TowerInstance['typeId'] | null;
    level: TowerInstance['level'] | null;
    selected: boolean;
    mergeable: boolean;
    cooldownSec: number;
    hasTarget: boolean;
    volleyCount: number;
}

export interface V2PlaytestMergeConfirm {
    uidA: string;
    uidB: string;
    typeId: TowerInstance['typeId'];
    fromLevel: TowerInstance['level'];
    toLevel: TowerInstance['level'];
    targetSlotId: string | null;
    freedSlotIds: string[];
    cost: number;
}

export interface V2PlaytestSnapshot {
    phase: V2PlaytestPhase;
    waveIndex: number;
    waveCount: number;
    energy: number;
    lives: number;
    maxLives: number;
    kills: number;
    leaks: number;
    enemyCount: number;
    pendingSpawnCount: number;
    deployedCount: number;
    pendingDeploymentUid: string | null;
    selectedUid: string | null;
    offers: readonly TowerRecruitOffer[];
    mergeConfirm: V2PlaytestMergeConfirm | null;
    message: string;
    canRecruit: boolean;
    canDeploy: boolean;
    canStartNextWave: boolean;
    canConfirmMerge: boolean;
    /** 是否可以生成/刷新下一组招募选项（业务规则在控制器统一判断，UI 只负责展示）。 */
    canRefreshOffers: boolean;
    /** 不能刷新时的原因；可刷新时为 null。 */
    refreshBlockReason: V2PlaytestRefreshBlockReason | null;
    /** 距离下一次可招募还差多少能量；已够时为 0。 */
    refreshEnergyShortfall: number;
    nextWaveLabel: string;
    slots: readonly V2PlaytestSlotSnapshot[];
}

export type V2PlaytestRefreshBlockReason =
    | 'ended'
    | 'pending-deployment'
    | 'has-offers'
    | 'slots-full'
    | 'insufficient-energy';

export interface V2PlaytestControllerOptions {
    seed?: number;
    initialEnergy?: number;
    waveIncome?: number;
    mergeCost?: number;
    profileOverrides?: TowerFireProfileOverrides;
    rng?: TowerRng;
    offerRng?: TowerRng;
}

export class V2PlaytestController {
    private readonly roster: TowerRoster;
    private readonly recruitSystem: TowerRecruitSystem;
    private readonly mergeSystem: TowerMergeSystem;
    private readonly sim: BattleSimulation;
    private readonly bus: EventBus<GameEvents>;
    private readonly rng: TowerRng;
    private readonly offerRng: TowerRng;
    private readonly waveIncome: number;
    private readonly mergeCost: number;
    private readonly unsubscribers: Array<() => void> = [];

    private phase: V2PlaytestPhase = 'ready';
    private waveIndex = 0;
    private waveActive = false;
    private spawnQueue: Array<{ entry: V2PlaytestWaveSpawnEntry; dueSec: number }> = [];
    private spawnElapsed = 0;
    private kills = 0;
    private leaks = 0;
    private message = '招募并部署炮塔后，开始第一波。';
    private pendingDeploymentUid: string | null = null;
    private selectedUid: string | null = null;
    private mergeConfirm: V2PlaytestMergeConfirm | null = null;
    private offers: TowerRecruitOffer[] = [];

    constructor(options: V2PlaytestControllerOptions = {}) {
        const seed = options.seed ?? V2_PLAYTEST_ECONOMY.seed;
        this.rng = options.rng ?? createTowerRng(seed + 1);
        this.offerRng = options.offerRng ?? createTowerRng(seed);
        this.waveIncome = options.waveIncome ?? V2_PLAYTEST_ECONOMY.waveIncome;
        this.mergeCost = options.mergeCost ?? V2_PLAYTEST_ECONOMY.mergeCost;

        this.bus = new EventBus();
        this.roster = new TowerRoster({
            initialEnergy: options.initialEnergy ?? V2_PLAYTEST_ECONOMY.initialEnergy,
            uidPrefix: 'v2-playtest',
        });
        this.recruitSystem = new TowerRecruitSystem(this.roster, seed);
        this.mergeSystem = new TowerMergeSystem(this.roster);

        this.sim = new BattleSimulation({
            level: 1,
            derived: applyUpgradesToConfig({}),
            rng: () => this.rng.next(),
            critRng: () => this.rng.next(),
            skillDrawRng: () => this.rng.next(),
            bus: this.bus,
            towerCombat: {
                enabled: true,
                deployments: [],
                mainCannonEnabled: false,
                profileOverrides: options.profileOverrides,
            },
        });

        this.unsubscribers.push(
            this.bus.on('battleWin', () => this.handleBattleWin()),
            this.bus.on('battleLose', () => this.handleBattleLose()),
            this.bus.on('enemyReachedEnd', () => {
                this.leaks += 1;
            }),
        );

        this.generateOffers();
    }

    destroy(): void {
        for (const unsubscribe of this.unsubscribers) {
            unsubscribe();
        }
        this.unsubscribers.length = 0;
    }

    getSimulation(): BattleSimulation {
        return this.sim;
    }

    getRoster(): TowerRoster {
        return this.roster;
    }

    getSnapshot(): V2PlaytestSnapshot {
        const render = this.sim.getRenderState();
        this.kills = Math.max(this.kills, render.killCount);

        const slots: V2PlaytestSlotSnapshot[] = this.roster.getSlots().map((slot) => {
            const position = getSlotPosition(slot.slotId) ?? { x: 0, y: 0 };
            const tower = slot.towerUid ? this.roster.getTower(slot.towerUid) : null;
            const runtime = slot.towerUid
                ? this.sim.getV2TowerRuntimes().find((item) => item.towerId === slot.towerUid)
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
                cooldownSec: runtime?.cooldownSec ?? 0,
                hasTarget: runtime?.lastTargetId != null,
                volleyCount: runtime?.volleyCount ?? 0,
            };
        });

        const deployedCount = this.roster.listDeployed().length;
        // 费用来自 TowerConfig；这里直接读取允许类型，避免依赖未公开的内部 RNG。
        const minimumCost = this.getMinimumRecruitCost();
        const refresh = this.getRefreshAvailability();

        return {
            phase: this.phase,
            waveIndex: this.waveIndex,
            waveCount: V2_PLAYTEST_ECONOMY.waveCount,
            energy: this.roster.getEnergy(),
            lives: render.lives,
            maxLives: render.maxLives,
            kills: this.kills,
            leaks: this.leaks,
            enemyCount: render.enemies.length,
            pendingSpawnCount: this.spawnQueue.length,
            deployedCount,
            pendingDeploymentUid: this.pendingDeploymentUid,
            selectedUid: this.selectedUid,
            offers: this.offers.map((offer) => ({ ...offer })),
            mergeConfirm: this.mergeConfirm ? { ...this.mergeConfirm } : null,
            message: this.message,
            canRecruit:
                this.phase !== 'won' &&
                this.phase !== 'lost' &&
                this.pendingDeploymentUid === null &&
                this.roster.canAfford(minimumCost),
            canDeploy: this.pendingDeploymentUid !== null,
            canStartNextWave:
                (this.phase === 'ready' || this.phase === 'wave_cleared') && deployedCount > 0,
            canConfirmMerge:
                this.mergeConfirm !== null && this.roster.canAfford(this.mergeConfirm.cost),
            canRefreshOffers: refresh.canRefresh,
            refreshBlockReason: refresh.reason,
            refreshEnergyShortfall: refresh.energyShortfall,
            nextWaveLabel: this.getNextWaveLabel(),
            slots,
        };
    }

    /**
     * 统一的“刷新招募选项”可用性判断（业务规则在控制器层，UI 只负责展示）。
     * 顺序：已结束 → 待部署 → 已有选项 → 部署位已满 → 能量不足。
     */
    getRefreshAvailability(): {
        canRefresh: boolean;
        reason: V2PlaytestRefreshBlockReason | null;
        energyShortfall: number;
    } {
        const minimumCost = this.getMinimumRecruitCost();
        const energyShortfall = Math.max(0, minimumCost - this.roster.getEnergy());
        if (this.phase === 'won' || this.phase === 'lost') {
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

    private getMinimumRecruitCost(): number {
        return Math.min(
            ...V2_PLAYTEST_ECONOMY.allowedTowerTypes.map((typeId) => this.getTowerCost(typeId)),
        );
    }

    /** 生成三选一招募选项；只开放 rapid/heavy。 */
    generateOffers(): boolean {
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

        const minimumCost = this.getMinimumRecruitCost();
        if (!this.roster.canAfford(minimumCost)) {
            this.message = `能量不足：至少需要 ${minimumCost} 点能量才能招募。`;
            return false;
        }

        this.offers = Array.from({ length: V2_PLAYTEST_ECONOMY.recruitOptionCount }, () => {
            const typeId =
                V2_PLAYTEST_ECONOMY.allowedTowerTypes[
                    Math.floor(this.offerRng.next() * V2_PLAYTEST_ECONOMY.allowedTowerTypes.length)
                ];
            return {
                offerId: `playtest-offer-${String(this.roster.getRecruitHistory().length + this.offers.length + 1).padStart(4, '0')}`,
                typeId,
                cost: this.getTowerCost(typeId),
            };
        });
        this.message = '选择一个招募选项，然后点击空槽部署。';
        return true;
    }

    chooseOffer(index: number): boolean {
        if (this.phase === 'won' || this.phase === 'lost') {
            this.message = '本局已结束，不能继续招募。';
            return false;
        }
        if (this.pendingDeploymentUid) {
            this.message = '请先部署当前已招募炮塔。';
            return false;
        }
        const result = this.recruitSystem.chooseOffer(this.offers, index);
        if (!result.ok || !result.tower) {
            this.message = result.message ?? '招募失败，请重试。';
            return false;
        }

        this.pendingDeploymentUid = result.tower.uid;
        this.offers = [];
        this.selectedUid = null;
        this.mergeConfirm = null;
        this.message = `已招募${result.tower.typeId === 'rapid' ? '连射' : '重炮'} Lv1，请点击一个空槽部署。`;
        return true;
    }

    /** 点击部署位：有待部署炮塔时优先部署，否则处理选中/合成。 */
    handleSlotClick(slotId: string): void {
        if (this.phase === 'won' || this.phase === 'lost') {
            return;
        }

        const slot = this.roster.getSlot(slotId);
        if (!slot) {
            this.message = `部署位不存在：${slotId}`;
            return;
        }

        if (this.pendingDeploymentUid) {
            this.deployPendingToSlot(slotId);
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
            this.message = evaluated.message ?? '当前两座炮塔不能合成。';
            return false;
        }

        if (!this.roster.canAfford(this.mergeCost)) {
            this.mergeConfirm = null;
            this.selectedUid = null;
            this.message = `能量不足：合成需要 ${this.mergeCost} 点能量。`;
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
            freedSlotIds: plan.freedSlotIds,
            cost: this.mergeCost,
        };
        this.selectedUid = uidA;
        this.message = `确认合成：Lv${plan.fromLevel} → Lv${plan.toLevel}，消耗 ${this.mergeCost} 能量。`;
        return true;
    }

    confirmMerge(): boolean {
        const pending = this.mergeConfirm;
        if (!pending) {
            this.message = '当前没有待确认的合成。';
            return false;
        }
        if (this.phase === 'won' || this.phase === 'lost') {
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
            this.message = result.message ?? '合成失败，能量已退回，原炮塔保留。';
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

    startNextWave(): boolean {
        if (this.phase === 'running') {
            return false;
        }
        if (this.phase === 'won' || this.phase === 'lost') {
            this.message = '本局已结束，请重新开始。';
            return false;
        }
        if (this.roster.listDeployed().length === 0) {
            this.message = '请至少部署一座炮塔后再开始波次。';
            return false;
        }

        if (this.phase === 'ready') {
            this.waveIndex = 1;
        } else {
            this.waveIndex += 1;
        }
        this.phase = 'running';
        this.waveActive = true;
        this.spawnElapsed = 0;
        this.spawnQueue = getV2PlaytestWave(this.waveIndex).map((entry) => ({
            entry,
            dueSec: entry.delaySec,
        }));
        this.sim.startExperimentalManualScenario();
        this.message = `第 ${this.waveIndex} 波开始：敌人沿固定路径移动，炮塔自动攻击。`;
        return true;
    }

    /** 推进战斗；视图每帧调用。 */
    update(dtSec: number): void {
        if (this.phase !== 'running') {
            return;
        }

        const dt = Number.isFinite(dtSec) ? Math.min(Math.max(dtSec, 0), 0.1) : 0;
        if (dt <= 0) {
            return;
        }

        this.spawnElapsed += dt;
        while (this.spawnQueue.length > 0 && this.spawnQueue[0].dueSec <= this.spawnElapsed) {
            const item = this.spawnQueue.shift();
            if (!item) {
                break;
            }
            this.spawnEnemy(item.entry);
        }

        this.sim.update(dt);
        const render = this.sim.getRenderState();
        this.kills = Math.max(this.kills, render.killCount);

        if (this.sim.status === 'lost') {
            this.handleBattleLose();
            return;
        }

        if (
            this.waveActive &&
            this.spawnQueue.length === 0 &&
            render.enemies.length === 0 &&
            this.sim.status !== 'skill_select'
        ) {
            this.settleWave();
        }
    }

    syncTowers(): boolean {
        const deployments = this.roster.listDeployed().map((tower) => {
            const slot = this.roster.getSlotForTower(tower.uid);
            const position = slot ? getSlotPosition(slot.slotId) : null;
            if (!slot || !position) {
                throw new Error(`已部署炮塔缺少槽位坐标：${tower.uid}`);
            }
            return {
                towerId: tower.uid,
                typeId: tower.typeId,
                level: tower.level,
                slotId: slot.slotId,
                x: position.x,
                y: position.y,
                // 射程由 TowerFireProfile 按类型/等级提供，避免在原型控制器复制数值。
            };
        });
        return this.sim.syncV2Towers(deployments);
    }

    private deployPendingToSlot(slotId: string): void {
        const uid = this.pendingDeploymentUid;
        if (!uid) {
            return;
        }
        const result = this.roster.deployTower(uid, slotId);
        if (!result.ok) {
            this.message = result.message ?? '部署失败。';
            return;
        }

        this.pendingDeploymentUid = null;
        this.syncTowers();
        this.message = '炮塔已部署，将自动攻击射程内敌人。';
    }

    private settleWave(): void {
        this.waveActive = false;
        if (this.waveIndex >= V2_PLAYTEST_ECONOMY.waveCount) {
            this.phase = 'won';
            this.sim.completeExperimentalV2Scenario();
            this.message = '全部原型波次完成，战斗胜利。';
            return;
        }

        const added = this.roster.addEnergy(this.waveIncome);
        if (added.ok) {
            this.phase = 'wave_cleared';
            this.message = `第 ${this.waveIndex} 波清空，获得 ${this.waveIncome} 点原型能量。`;
        } else {
            this.phase = 'wave_cleared';
            this.message = `第 ${this.waveIndex} 波清空，但能量发放失败：${added.message ?? ''}`;
        }
    }

    private spawnEnemy(entry: V2PlaytestWaveSpawnEntry): void {
        const x = 430;
        const y = 250 - Math.min(entry.index * V2_PLAYTEST_ECONOMY.spawnStaggerPx, 280);
        this.sim.spawnEnemyAt(entry.type as EnemyType, x, y, { pathIndex: 1 });
    }

    private handleBattleWin(): void {
        if (this.phase !== 'won') {
            this.phase = 'won';
            this.message = '战斗胜利。';
        }
    }

    private handleBattleLose(): void {
        this.phase = 'lost';
        this.waveActive = false;
        this.mergeConfirm = null;
        this.selectedUid = null;
        this.message = `防线被突破，战斗失败于第 ${this.waveIndex} 波。`;
    }

    private canMergeWithSelection(uid: string | null): boolean {
        if (!uid || !this.selectedUid || uid === this.selectedUid) {
            return false;
        }
        return this.mergeSystem.evaluate(this.selectedUid, uid).ok;
    }

    private getTowerCost(typeId: TowerInstance['typeId']): number {
        return getTowerConfig(typeId).baseRecruitCost;
    }

    private getNextWaveLabel(): string {
        if (this.phase === 'ready') {
            return '开始第一波';
        }
        if (this.phase === 'wave_cleared') {
            return `开始第 ${this.waveIndex + 1} 波`;
        }
        if (this.phase === 'running') {
            return `第 ${this.waveIndex} 波进行中`;
        }
        return this.phase === 'won' ? '已胜利' : '已失败';
    }
}

export function createPlaytestFireProfileOverrides(): TowerFireProfileOverrides {
    // F 阶段不调整战斗数值；保留入口给测试或后续隔离调参，默认返回空覆盖。
    return {};
}

export function getPlaytestTowerProfile(typeId: TowerInstance['typeId'], level: TowerInstance['level']) {
    return createFireProfile(typeId, level);
}
