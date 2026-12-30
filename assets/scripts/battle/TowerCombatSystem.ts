/**
 * v2 多炮塔战斗内核（第二阶段 B）。
 *
 * 职责边界：
 *  - 维护每座炮塔的独立冷却、瞄准角和最近目标；
 *  - 按“射程内最接近终点”的规则选择有效敌人；
 *  - 生成发射请求和每颗弹丸的初始角度/位置；
 *  - 炮塔合成、移除或同步部署时清理运行时状态。
 *
 * 本模块不推进敌人移动、不做碰撞、不结算伤害、不创建 Cocos 节点。
 * 子弹推进、命中、伤害、击杀和漏怪仍由 BattleSimulation 复用现有机制。
 */

import { getRemainingPathLength } from './PathGeometry';
import type { TowerLevel, TowerTypeId } from './TowerConfig';
import {
    createFireProfile,
    createFireProfileTable,
    type TowerFireProfile,
    type TowerFireProfileOverrides,
} from './TowerFireProfile';

/** 部署位上的炮塔实例。UID 必须来自第一轮 TowerRoster，不允许在战斗层另造。 */
export interface V2TowerDeployment {
    towerId: string;
    typeId: TowerTypeId;
    level: TowerLevel;
    slotId: string;
    x: number;
    y: number;
    /** 可选射程覆盖；未提供时使用 createFireProfile 的实验初始值。 */
    range?: number;
}

/** 战斗层运行时状态；不持久化，合成/移除后可直接丢弃。 */
export interface TowerCombatRuntime extends V2TowerDeployment {
    /** 距离下一次可发射的剩余冷却（秒）。 */
    cooldownSec: number;
    aimAngleDeg: number | null;
    lastTargetId: number | null;
    /** 累计发射的攻击批次（多弹丸算一次齐射）。 */
    volleyCount: number;
    /** 累计生成的弹丸数。 */
    projectileCount: number;
}

export interface TowerCombatEnemy {
    id: number;
    x: number;
    y: number;
    pathIndex: number;
    alive: boolean;
}

/** 一颗待由 BattleSimulation 生成的弹丸。 */
export interface TowerFireProjectile {
    angleDeg: number;
    originX: number;
    originY: number;
    damage: number;
    speed: number;
    radius: number;
    pierceLeft: number;
    splashRadius: number;
    splashDamageRatio: number;
}

/** 一次炮塔攻击批次；rapid Lv2/Lv3 可能包含多颗弹丸。 */
export interface TowerFireVolley {
    towerId: string;
    typeId: TowerTypeId;
    level: TowerLevel;
    slotId: string;
    baseAngleDeg: number;
    projectiles: TowerFireProjectile[];
}

export interface TowerTargetSelection {
    enemy: TowerCombatEnemy;
    remainingPathLength: number;
    distance: number;
}

const DEG2RAD = Math.PI / 180;
const TIME_EPS = 1e-9;
/** 单帧最多补发的攻击批次，防止异常大 dt 造成无限循环。 */
const MAX_CATCHUP_VOLLEYS_PER_UPDATE = 8;

/** 与 BattleSimulation.computeShotOffsets 相同的对称扇形规则，避免跨模块私有函数耦合。 */
export function computeTowerShotOffsets(shotCount: number, spreadDeg: number): number[] {
    const n = Math.max(1, Math.floor(shotCount));
    const spreadRad = Number.isFinite(spreadDeg) ? spreadDeg * DEG2RAD : 0;
    if (n === 1) {
        return [0];
    }
    if (n === 2) {
        return [-spreadRad / 2, spreadRad / 2];
    }
    if (n === 3) {
        return [0, spreadRad, -spreadRad];
    }
    const offsets: number[] = [];
    for (let i = 0; i < n; i++) {
        offsets.push((i - (n - 1) / 2) * spreadRad);
    }
    return offsets;
}

export function aimAngleDeg(fromX: number, fromY: number, toX: number, toY: number): number {
    return (Math.atan2(toY - fromY, toX - fromX) * 180) / Math.PI;
}

/**
 * 在射程内选择最接近终点的存活敌人。
 *
 * 距离严格使用炮塔中心和敌人中心的直线距离，不额外加入敌人半径。
 * 已死亡、已漏怪（alive=false）或不在射程内的敌人不会成为目标。
 */
export function selectTowerTarget(
    tower: Pick<V2TowerDeployment, 'x' | 'y' | 'range'>,
    enemies: readonly TowerCombatEnemy[],
    path: readonly { x: number; y: number }[],
    profile: TowerFireProfile,
): TowerTargetSelection | null {
    const range = tower.range ?? profile.range;
    let best: TowerTargetSelection | null = null;

    for (const enemy of enemies) {
        if (!enemy.alive) {
            continue;
        }
        const distance = Math.hypot(enemy.x - tower.x, enemy.y - tower.y);
        if (distance > range + TIME_EPS) {
            continue;
        }
        const remainingPathLength = getRemainingPathLength(path, enemy.x, enemy.y, enemy.pathIndex);
        if (!best || remainingPathLength < best.remainingPathLength - TIME_EPS) {
            best = { enemy, remainingPathLength, distance };
        }
    }
    return best;
}

export class TowerCombatSystem {
    private readonly runtimes = new Map<string, TowerCombatRuntime>();
    private readonly profiles: ReturnType<typeof createFireProfileTable>;

    constructor(
        deployments: readonly V2TowerDeployment[] = [],
        profileOverrides: TowerFireProfileOverrides = {},
    ) {
        this.profiles = createFireProfileTable(profileOverrides);
        for (const deployment of deployments) {
            this.upsert(deployment);
        }
    }

    /** 原子同步全部部署；用于招募/部署/合成后的外部状态变更。 */
    sync(deployments: readonly V2TowerDeployment[]): void {
        const next = new Map<string, TowerCombatRuntime>();
        for (const deployment of deployments) {
            const existing = this.runtimes.get(deployment.towerId);
            if (existing && existing.typeId === deployment.typeId && existing.level === deployment.level) {
                next.set(deployment.towerId, {
                    ...existing,
                    ...deployment,
                    range: deployment.range ?? existing.range,
                });
            } else {
                next.set(deployment.towerId, this.createRuntime(deployment));
            }
        }
        this.runtimes.clear();
        for (const [id, runtime] of next) {
            this.runtimes.set(id, runtime);
        }
    }

    upsert(deployment: V2TowerDeployment): TowerCombatRuntime {
        const existing = this.runtimes.get(deployment.towerId);
        if (existing && existing.typeId === deployment.typeId && existing.level === deployment.level) {
            const updated: TowerCombatRuntime = {
                ...existing,
                ...deployment,
                range: deployment.range ?? existing.range,
            };
            this.runtimes.set(deployment.towerId, updated);
            return updated;
        }
        const runtime = this.createRuntime(deployment);
        this.runtimes.set(deployment.towerId, runtime);
        return runtime;
    }

    /** 合成/回收/移除后调用；旧 UID 立即停止索敌和发射。 */
    remove(towerId: string): boolean {
        return this.runtimes.delete(towerId);
    }

    clear(): void {
        this.runtimes.clear();
    }

    getRuntime(towerId: string): TowerCombatRuntime | null {
        return this.runtimes.get(towerId) ?? null;
    }

    getRuntimes(): TowerCombatRuntime[] {
        return Array.from(this.runtimes.values()).map((runtime) => ({ ...runtime }));
    }

    getProfile(typeId: TowerTypeId, level: TowerLevel): TowerFireProfile {
        if (typeId !== 'rapid' && typeId !== 'heavy') {
            throw new RangeError(`第二阶段 B 尚未实现 ${typeId} 的真实攻击`);
        }
        return { ...this.profiles[typeId][level] };
    }

    /**
     * 推进所有炮塔冷却并生成发射请求。
     *
     * 大 dt 最多补发固定数量的攻击批次；达到上限后保留剩余冷却，避免无限循环。
     * 没有目标时冷却归零，因此目标进入射程后会尽快发射，但不会在无目标时产生子弹。
     */
    update(
        dt: number,
        enemies: readonly TowerCombatEnemy[],
        path: readonly { x: number; y: number }[],
    ): TowerFireVolley[] {
        if (!Number.isFinite(dt) || dt <= 0) {
            return [];
        }

        const volleys: TowerFireVolley[] = [];
        for (const runtime of Array.from(this.runtimes.values())) {
            const profile = this.getProfile(runtime.typeId, runtime.level);
            let remainingDt = dt;
            let catchupCount = 0;

            while (remainingDt > TIME_EPS && catchupCount < MAX_CATCHUP_VOLLEYS_PER_UPDATE) {
                if (runtime.cooldownSec > TIME_EPS) {
                    const wait = Math.min(remainingDt, runtime.cooldownSec);
                    runtime.cooldownSec -= wait;
                    remainingDt -= wait;
                    if (runtime.cooldownSec > TIME_EPS) {
                        break;
                    }
                }

                const target = selectTowerTarget(runtime, enemies, path, profile);
                if (!target) {
                    runtime.cooldownSec = 0;
                    runtime.aimAngleDeg = null;
                    runtime.lastTargetId = null;
                    break;
                }

                const angle = aimAngleDeg(runtime.x, runtime.y, target.enemy.x, target.enemy.y);
                runtime.aimAngleDeg = angle;
                runtime.lastTargetId = target.enemy.id;
                volleys.push(this.createVolley(runtime, profile, angle));

                runtime.volleyCount += 1;
                runtime.projectileCount += profile.projectileCount;
                runtime.cooldownSec = profile.fireIntervalSec;
                remainingDt = Math.max(0, remainingDt - profile.fireIntervalSec);
                catchupCount += 1;
            }

            // 异常大 dt 达到补发上限时，不保留一个可能为负的冷却；下一帧从完整间隔重新计时。
            if (catchupCount >= MAX_CATCHUP_VOLLEYS_PER_UPDATE && remainingDt > TIME_EPS) {
                runtime.cooldownSec = profile.fireIntervalSec;
            }
        }

        return volleys;
    }

    private createRuntime(deployment: V2TowerDeployment): TowerCombatRuntime {
        return {
            ...deployment,
            cooldownSec: 0,
            aimAngleDeg: null,
            lastTargetId: null,
            volleyCount: 0,
            projectileCount: 0,
        };
    }

    private createVolley(
        runtime: TowerCombatRuntime,
        profile: TowerFireProfile,
        baseAngleDeg: number,
    ): TowerFireVolley {
        const offsets = computeTowerShotOffsets(profile.projectileCount, profile.spreadAngleDeg);
        const projectiles: TowerFireProjectile[] = offsets.map((offsetRad) => {
            const angleDeg = baseAngleDeg + (offsetRad * 180) / Math.PI;
            const angleRad = angleDeg * DEG2RAD;
            return {
                angleDeg,
                originX: runtime.x + Math.cos(angleRad) * profile.muzzleOffset,
                originY: runtime.y + Math.sin(angleRad) * profile.muzzleOffset,
                damage: profile.damage,
                speed: profile.projectileSpeed,
                radius: profile.projectileRadius,
                pierceLeft: profile.pierceLeft,
                splashRadius: profile.splashRadius,
                splashDamageRatio: profile.splashDamageRatio,
            };
        });

        return {
            towerId: runtime.towerId,
            typeId: runtime.typeId,
            level: runtime.level,
            slotId: runtime.slotId,
            baseAngleDeg,
            projectiles,
        };
    }
}

/** 供实验/测试直接构造 profile 的便捷封装。 */
export function createV2TowerFireProfile(
    typeId: TowerTypeId,
    level: TowerLevel,
    overrides?: Partial<TowerFireProfile>,
): TowerFireProfile {
    return createFireProfile(typeId, level, overrides);
}
