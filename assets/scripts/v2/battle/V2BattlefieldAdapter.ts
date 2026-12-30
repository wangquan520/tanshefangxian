/**
 * v2 战场适配器（G2）——V2 业务层与 BattleSimulation / v1 敌人路径之间的隔离层。
 *
 * 职责：
 *  - 创建与持有 BattleSimulation（experimental manual scenario + v2 炮塔系统开启）；
 *  - 复用 DEFAULT_BATTLEFIELD 敌人路径与 GameConfig 敌人属性，按关卡/波次倍率生成敌人；
 *  - 向控制器提供生命、击杀、漏怪、存活敌人数、渲染快照、暂停/恢复；
 *  - 统一负责销毁战斗内核并解绑事件。
 *
 * 不负责：波次编排、经济、招募/部署/合成、胜负状态机、存档。
 * 纯 TS，不依赖 'cc'。
 */

import { BattleSimulation, type BattleRenderState, type BattleSimulationOptions } from '../../battle/BattleSimulation';
import { DEFAULT_BATTLEFIELD } from '../../battle/BattlefieldConfig';
import { GameConfig, type EnemyType } from '../../core/ConfigManager';
import { EventBus, type GameEvents } from '../../core/EventManager';
import { TowerRoster } from '../../battle/TowerRoster';
import type { V2TowerDeployment } from '../../battle/TowerCombatSystem';
import { createFireProfile, type TowerFireProfileOverrides } from '../../battle/TowerFireProfile';
import type { V2BattleLevelConfig, V2BattleSpawnEntry } from './V2BattleTypes';
import type { BattleCombatStatsSink } from '../../battle/BattleStats';
import { V2_TOWER_BALANCE_OVERRIDES } from './V2BattleConfig';

/** 正式战场槽位坐标（与 F 阶段原型一致的 3 个候选槽位；G3 可替换为正式美术落点） */
export const V2_BATTLE_SLOT_POSITIONS: readonly { slotId: string; x: number; y: number }[] = Object.freeze([
    { slotId: 'slot-1', x: 330, y: 72 },
    { slotId: 'slot-2', x: -100, y: -190 },
    { slotId: 'slot-3', x: -332, y: -190 },
]);

/** 敌人在路径起点的生成 x 坐标（与 DEFAULT_BATTLEFIELD.enemyPath[0] 一致） */
const SPAWN_START_X = DEFAULT_BATTLEFIELD.enemyPath[0].x;
const SPAWN_START_Y = DEFAULT_BATTLEFIELD.enemyPath[0].y;
/** 同波出生沿首段路径的错开间距（px，与 F 阶段一致） */
const SPAWN_STAGGER_PX = 18;
/** 错开上限，避免同波大量敌人挤到路径拐点以下 */
const SPAWN_STAGGER_MAX_PX = 280;
/** 起点生成后指向的路径点索引（跳过起点自身，直接走向第 2 个点） */
const SPAWN_PATH_INDEX = 1;

export function getBattleSlotPosition(slotId: string): { x: number; y: number } | null {
    const found = V2_BATTLE_SLOT_POSITIONS.find((s) => s.slotId === slotId);
    return found ? { x: found.x, y: found.y } : null;
}

export interface V2BattlefieldAdapterOptions {
    levelConfig: V2BattleLevelConfig;
    /** 基地生命上限（5 + baseHealth 成长等级） */
    maxLives: number;
    /** 炮塔攻击成长倍率增量（towerDamage 等级 × 0.05） */
    towerDamageBonus?: number;
    /** 随机数（固定种子可复现） */
    rng?: () => number;
    /** 额外的事件总线回调监听（控制器订阅用） */
    bus?: EventBus<GameEvents>;
    /** G4 模拟/统计用的可选战斗统计钩子（不影响战斗规则） */
    stats?: BattleCombatStatsSink;
}

export class V2BattlefieldAdapter {
    readonly sim: BattleSimulation;
    readonly bus: EventBus<GameEvents>;
    private readonly levelConfig: V2BattleLevelConfig;
    private readonly unsubs: Array<() => void> = [];
    private destroyed = false;
    private bossSpawned = false;
    private bossDefeated = false;
    private leaked = 0;
    private killed = 0;

    constructor(options: V2BattlefieldAdapterOptions) {
        this.levelConfig = options.levelConfig;
        this.bus = options.bus ?? new EventBus<GameEvents>();

        const derived = {
            attack: GameConfig.tower.baseAttack,
            fireInterval: GameConfig.tower.fireInterval,
            life: Math.max(1, Math.round(options.maxLives)),
        };
        const simOptions: BattleSimulationOptions = {
            // v1 WaveManager 只接受 1..5 关编号；v2 使用手动出生场景，不依赖 v1 关卡波次配置
            level: 1,
            derived,
            battlefield: DEFAULT_BATTLEFIELD,
            rng: options.rng,
            critRng: options.rng,
            skillDrawRng: options.rng,
            bus: this.bus,
            stats: options.stats,
            towerCombat: {
                enabled: true,
                deployments: [],
                mainCannonEnabled: false,
                profileOverrides: buildTowerDamageOverrides(options.towerDamageBonus ?? 0),
            },
        };
        this.sim = new BattleSimulation(simOptions);
        // 复用 F 阶段已验证的手动出生场景：不推进 v1 WaveManager、不触发旧技能/镜面/连击
        this.sim.startExperimentalManualScenario();

        this.unsubs.push(
            this.bus.on('enemyKilled', (enemyType) => {
                this.killed += 1;
                if (enemyType === 'boss') {
                    this.bossDefeated = true;
                }
            }),
            this.bus.on('enemyReachedEnd', () => {
                this.leaked += 1;
            }),
        );
    }

    getMaxLives(): number {
        return this.sim.maxLives;
    }

    getLives(): number {
        return this.sim.lives;
    }

    isLost(): boolean {
        return this.sim.status === 'lost';
    }

    isWon(): boolean {
        return this.sim.status === 'won';
    }

    getKills(): number {
        return Math.max(this.killed, this.sim.getRenderState().killCount);
    }

    getLeaks(): number {
        return this.leaked;
    }

    getBattleGold(): number {
        return this.sim.getRenderState().battleGold;
    }

    getDurationSec(): number {
        return this.sim.getBattleTime();
    }

    hasBossSpawned(): boolean {
        return this.bossSpawned;
    }

    isBossDefeated(): boolean {
        return this.bossDefeated;
    }

    getAliveEnemyCount(): number {
        return this.sim.getRenderState().enemies.length;
    }

    getRenderState(): BattleRenderState {
        return this.sim.getRenderState();
    }

    /**
     * 按出生项生成敌人：位置、pathIndex、生命/速度倍率与 Boss 覆盖。
     * 复用 v1 敌人配置与路径；不修改 DEFAULT_BATTLEFIELD。
     */
    spawnEnemy(entry: V2BattleSpawnEntry): void {
        if (this.destroyed) {
            return;
        }
        const base = GameConfig.enemies[entry.type as EnemyType];
        if (!base) {
            return;
        }
        const hp = Math.max(1, Math.round(base.hp * this.levelConfig.enemyHpScale * (entry.hpScale ?? 1)));
        const speed = Math.max(1, base.speed * this.levelConfig.enemySpeedScale * (entry.speedScale ?? 1));
        const stagger = Math.min(entry.index * SPAWN_STAGGER_PX, SPAWN_STAGGER_MAX_PX);
        const y = SPAWN_START_Y - stagger;
        if (entry.type === 'boss') {
            this.bossSpawned = true;
        }
        this.sim.spawnEnemyAt(entry.type, SPAWN_START_X, y, {
            hp,
            maxHp: hp,
            speed,
            radius: base.radius,
            gold: base.gold,
            damage: base.damage,
            pathIndex: SPAWN_PATH_INDEX,
        });
    }

    /** 同步炮塔部署到战斗内核（复用 F 阶段已验证的 syncV2Towers）。 */
    syncTowers(roster: TowerRoster): boolean {
        const deployments: V2TowerDeployment[] = [];
        for (const tower of roster.listDeployed()) {
            const slot = roster.getSlotForTower(tower.uid);
            const position = slot ? getBattleSlotPosition(slot.slotId) : null;
            if (!slot || !position) {
                return false;
            }
            deployments.push({
                towerId: tower.uid,
                typeId: tower.typeId,
                level: tower.level,
                slotId: slot.slotId,
                x: position.x,
                y: position.y,
            });
        }
        return this.sim.syncV2Towers(deployments);
    }

    pause(): void {
        this.sim.pause();
    }

    resume(): void {
        this.sim.resume();
    }

    isPaused(): boolean {
        return this.sim.isPaused();
    }

    update(dtSec: number): void {
        if (this.destroyed) {
            return;
        }
        this.sim.update(dtSec);
    }

    /** 标记胜利（仅当尚无敌人且未失败时；复用实验场景的 completeExperimentalV2Scenario） */
    completeVictory(): boolean {
        if (this.destroyed) {
            return false;
        }
        return this.sim.completeExperimentalV2Scenario();
    }

    /**
     * G4 复活：把生命恢复到指定值并让内核从 lost 状态回到可继续推进的 spawning 阶段。
     * 不重置敌人/波次/炮塔/子弹（复活从当前波次继续）。仅当当前处于 lost 时生效。
     */
    reviveWithLives(livesAfter: number): boolean {
        if (this.destroyed) {
            return false;
        }
        if (this.sim.status !== 'lost') {
            return false;
        }
        const target = Math.max(1, Math.min(this.sim.maxLives, Math.floor(Number.isFinite(livesAfter) ? livesAfter : 1)));
        const simAny = this.sim as unknown as { lives: number; _phase?: string };
        simAny.lives = target;
        // BattleSimulation 没有公开 revive API；与 F 阶段手动场景一致，把 phase 从 lost 恢复为 spawning
        simAny._phase = 'spawning';
        return true;
    }

    drainFx(): ReturnType<BattleSimulation['drainFx']> {
        return this.sim.drainFx();
    }

    /** 销毁：解绑事件，清空引用；之后所有操作安全 no-op */
    destroy(): void {
        if (this.destroyed) {
            return;
        }
        this.destroyed = true;
        for (const unsub of this.unsubs) {
            unsub();
        }
        this.unsubs.length = 0;
    }
}

/**
 * 生成炮塔攻击成长覆盖：炮塔攻击每级 +5%（V2_PERMANENT_UPGRADE_EFFECTS.towerDamageBonusPerLevel）。
 * 基于 G4 正式平衡覆盖表（V2_TOWER_BALANCE_OVERRIDES）的 damage 计算，再乘成长倍率；
 * 不修改冻结基线 TowerFireProfile。
 */
export function buildTowerDamageOverrides(towerDamageBonus: number): TowerFireProfileOverrides {
    const bonus = Number.isFinite(towerDamageBonus) && towerDamageBonus > 0 ? towerDamageBonus : 0;
    const multiplier = 1 + bonus;
    const overrides: Record<string, Record<number, Record<string, number>>> = {};
    for (const typeId of ['rapid', 'heavy'] as const) {
        overrides[typeId] = {};
        for (const level of [1, 2, 3] as const) {
            const balance = V2_TOWER_BALANCE_OVERRIDES[typeId][level];
            const base = createFireProfile(typeId, level);
            const damage = bonus > 0 ? balance.damage * multiplier : balance.damage;
            overrides[typeId][level] = {
                range: balance.range,
                damage,
                fireIntervalSec: balance.fireIntervalSec,
            };
            void base;
        }
    }
    return overrides as TowerFireProfileOverrides;
}
