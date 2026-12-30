/**
 * 逐发弹道归因实验事件。
 *
 * 仅用于无头实验：BattleSimulation 通过可选 trace sink 上报真实推进、碰撞、伤害和销毁事件。
 * 正式游戏运行不创建 sink，也不依赖本文件；本文件不修改任何战斗数值或决策。
 */

import type { TowerLevel, TowerTypeId } from './TowerConfig';

export type ProjectileDestroyReason =
    | 'mirror-bounces-exhausted'
    | 'offscreen'
    | 'lifetime-expired'
    | 'pierce-exhausted';

export interface TowerProjectileTraceSource {
    sourceTowerId?: string | null;
    sourceTowerType?: TowerTypeId | null;
    sourceTowerLevel?: TowerLevel | null;
    sourceSlotId?: string | null;
    sourceDamageKind?: string | null;
}

export interface ProjectileSpawnTraceEvent extends TowerProjectileTraceSource {
    eventType: 'projectile_spawn';
    timeSec: number;
    projectileId: number;
    parentProjectileId: number | null;
    spawnX: number;
    spawnY: number;
    initialVx: number;
    initialVy: number;
    damage: number;
    critical: boolean;
    remainingBounces: number;
    remainingPierce: number;
    isSplit: boolean;
    skillModifiers: Record<string, number>;
}

export interface ProjectileBounceTraceEvent {
    eventType: 'projectile_bounce';
    timeSec: number;
    projectileId: number;
    mirrorId: number;
    mirrorAngleDeg: number;
    contactX: number;
    contactY: number;
    normalX: number;
    normalY: number;
    reflectedVx: number;
    reflectedVy: number;
    remainingBounces: number;
    remainingPierce: number;
}

export interface ProjectileCollisionTraceEvent {
    eventType: 'projectile_collision';
    timeSec: number;
    projectileId: number;
    enemyId: number;
    collisionType: 'direct' | 'deduped-hit-id';
    collisionX: number;
    collisionY: number;
    enemyX: number;
    enemyY: number;
    enemyRadius: number;
    hitIdsDeduped: boolean;
    pierceLeftBefore: number;
    bouncesLeftBefore: number;
    /** 该次直接碰撞后子弹是否仍存活；去重碰撞没有伤害结算，固定为 true（仅表示未在该事件销毁）。 */
    bulletAliveAfterCollision: boolean;
}

export interface ProjectileDestroyTraceEvent {
    eventType: 'projectile_destroy';
    timeSec: number;
    projectileId: number;
    destroyReason: ProjectileDestroyReason;
    x: number;
    y: number;
    ageSec: number;
}

export interface EnemySpawnTraceEvent {
    eventType: 'enemy_spawn';
    timeSec: number;
    enemyId: number;
    enemyType: string;
    x: number;
    y: number;
    hp: number;
    maxHp: number;
    speed: number;
    radius: number;
    leakDamage: number;
    pathIndex: number;
    remainingPathLength: number;
}

export interface EnemyDamageTraceEvent extends TowerProjectileTraceSource {
    eventType: 'enemy_damage';
    timeSec: number;
    enemyId: number;
    enemyType: string;
    projectileId: number | null;
    parentProjectileId: number | null;
    damageSource: 'direct' | 'explosion' | 'chain';
    damageAmount: number;
    hpBefore: number;
    hpAfter: number;
    killed: boolean;
    critical: boolean;
    isSplit: boolean;
    remainingPathLength: number;
    pathSegment: string;
    x: number;
    y: number;
}

export interface EnemyKillTraceEvent extends TowerProjectileTraceSource {
    eventType: 'enemy_kill';
    timeSec: number;
    enemyId: number;
    enemyType: string;
    remainingPathLength: number;
    x: number;
    y: number;
}

export interface EnemyLeakTraceEvent {
    eventType: 'enemy_leak';
    timeSec: number;
    enemyId: number;
    enemyType: string;
    remainingPathLength: number;
    x: number;
    y: number;
}

export type ProjectileTraceEvent =
    | ProjectileSpawnTraceEvent
    | ProjectileBounceTraceEvent
    | ProjectileCollisionTraceEvent
    | ProjectileDestroyTraceEvent
    | EnemySpawnTraceEvent
    | EnemyDamageTraceEvent
    | EnemyKillTraceEvent
    | EnemyLeakTraceEvent;

export interface ProjectileTraceSink {
    onProjectileEvent(event: ProjectileTraceEvent): void;
}
