/**
 * v2 炮塔战斗统计收集器。
 *
 * 实现现有 BattleCombatStatsSink，只消费 BattleSimulation 已经上报的事件，
 * 不改变战斗推进。主炮（没有 tower 来源字段）与辅助炮塔分开聚合。
 */

import type {
    BattleCombatStatsSink,
    BulletSpawnedStatsEvent,
    DamageDealtStatsEvent,
    EnemyKilledStatsEvent,
    EnemyLeakedStatsEvent,
} from './BattleStats';
import type { TowerLevel, TowerTypeId } from './TowerConfig';

export interface TowerDamageByEnemyType {
    [enemyType: string]: number;
}

export interface TowerCombatStat {
    towerId: string;
    typeId: TowerTypeId;
    level: TowerLevel;
    slotId: string;
    /** 生成的弹丸数（rapid 多弹丸一次齐射会按弹丸累计）。 */
    projectiles: number;
    /** 直接命中事件数；范围伤害的附加伤害不计入命中次数。 */
    directHits: number;
    damage: number;
    kills: number;
    damageByEnemyType: TowerDamageByEnemyType;
    killsByEnemyType: TowerDamageByEnemyType;
}

export interface MainCannonCombatStat {
    projectiles: number;
    directHits: number;
    damage: number;
    kills: number;
    damageByEnemyType: TowerDamageByEnemyType;
    killsByEnemyType: TowerDamageByEnemyType;
}

export interface TowerLeakWaveStat {
    wave: number;
    leaks: number;
    leakedByEnemyType: TowerDamageByEnemyType;
}

export interface TowerSlotContribution {
    slotId: string;
    damage: number;
    kills: number;
    projectiles: number;
}

export interface TowerCombatSnapshot {
    towers: TowerCombatStat[];
    mainCannon: MainCannonCombatStat;
    leaksByWave: TowerLeakWaveStat[];
    totalDamage: number;
    totalKills: number;
    totalProjectiles: number;
    totalDirectHits: number;
}

interface MutableTowerStat extends TowerCombatStat {
    damageByEnemyType: Record<string, number>;
}

function createEnemyTypeMap(): Record<string, number> {
    return {};
}

function addEnemyTypeAmount(map: Record<string, number>, type: string, amount: number): void {
    map[type] = (map[type] ?? 0) + amount;
}

export class TowerCombatStatsCollector implements BattleCombatStatsSink {
    private readonly towers = new Map<string, MutableTowerStat>();
    private readonly mainCannon: MainCannonCombatStat = {
        projectiles: 0,
        directHits: 0,
        damage: 0,
        kills: 0,
        damageByEnemyType: createEnemyTypeMap(),
        killsByEnemyType: createEnemyTypeMap(),
    };
    private readonly leaksByWave = new Map<number, TowerLeakWaveStat>();

    private ensureTower(event: {
        sourceTowerId?: string | null;
        sourceTowerType?: TowerTypeId | null;
        sourceTowerLevel?: TowerLevel | null;
        sourceSlotId?: string | null;
    }): MutableTowerStat | null {
        const towerId = event.sourceTowerId;
        if (!towerId) {
            return null;
        }
        let stat = this.towers.get(towerId);
        if (!stat) {
            stat = {
                towerId,
                typeId: (event.sourceTowerType ?? 'unknown') as TowerTypeId,
                level: (event.sourceTowerLevel ?? 1) as TowerLevel,
                slotId: event.sourceSlotId ?? 'unknown',
                projectiles: 0,
                directHits: 0,
                damage: 0,
                kills: 0,
                damageByEnemyType: createEnemyTypeMap(),
                killsByEnemyType: createEnemyTypeMap(),
            };
            this.towers.set(towerId, stat);
        }
        return stat;
    }

    onBulletSpawned(event: BulletSpawnedStatsEvent): void {
        // isSplit=true 是旧技能分裂产生的子弹，不应被当作炮塔本体发射次数。
        if (event.isSplit) {
            return;
        }
        const tower = this.ensureTower(event);
        if (tower) {
            tower.projectiles += 1;
        } else if (!event.sourceTowerId) {
            this.mainCannon.projectiles += 1;
        }
    }

    onDamageDealt(event: DamageDealtStatsEvent): void {
        const tower = this.ensureTower(event);
        if (tower) {
            tower.damage += event.amount;
            addEnemyTypeAmount(tower.damageByEnemyType, event.enemyType, event.amount);
            if (event.sourceDamageKind === 'direct' || event.source === 'direct') {
                tower.directHits += 1;
            }
        } else if (!event.sourceTowerId) {
            this.mainCannon.damage += event.amount;
            addEnemyTypeAmount(this.mainCannon.damageByEnemyType, event.enemyType, event.amount);
            if (event.source === 'direct') {
                this.mainCannon.directHits += 1;
            }
        }
    }

    onEnemyKilled(event: EnemyKilledStatsEvent): void {
        const tower = this.ensureTower(event);
        if (tower) {
            tower.kills += 1;
            addEnemyTypeAmount(tower.killsByEnemyType, event.type, 1);
        } else if (!event.sourceTowerId) {
            this.mainCannon.kills += 1;
            addEnemyTypeAmount(this.mainCannon.killsByEnemyType, event.type, 1);
        }
    }

    onEnemyLeaked(event: EnemyLeakedStatsEvent): void {
        let waveStat = this.leaksByWave.get(event.wave);
        if (!waveStat) {
            waveStat = {
                wave: event.wave,
                leaks: 0,
                leakedByEnemyType: createEnemyTypeMap(),
            };
            this.leaksByWave.set(event.wave, waveStat);
        }
        waveStat.leaks += 1;
        addEnemyTypeAmount(waveStat.leakedByEnemyType, event.type, 1);
    }

    getTower(towerId: string): TowerCombatStat | null {
        const stat = this.towers.get(towerId);
        return stat ? this.cloneTower(stat) : null;
    }

    getSlotContributions(): TowerSlotContribution[] {
        const bySlot = new Map<string, TowerSlotContribution>();
        for (const tower of this.towers.values()) {
            let slot = bySlot.get(tower.slotId);
            if (!slot) {
                slot = { slotId: tower.slotId, damage: 0, kills: 0, projectiles: 0 };
                bySlot.set(tower.slotId, slot);
            }
            slot.damage += tower.damage;
            slot.kills += tower.kills;
            slot.projectiles += tower.projectiles;
        }
        return Array.from(bySlot.values()).sort((a, b) => a.slotId.localeCompare(b.slotId));
    }

    snapshot(): TowerCombatSnapshot {
        const towers = Array.from(this.towers.values())
            .map((stat) => this.cloneTower(stat))
            .sort((a, b) => a.towerId.localeCompare(b.towerId));
        const leaksByWave = Array.from(this.leaksByWave.values())
            .map((wave) => ({
                ...wave,
                leakedByEnemyType: { ...wave.leakedByEnemyType },
            }))
            .sort((a, b) => a.wave - b.wave);

        const totalDamage = towers.reduce((sum, tower) => sum + tower.damage, 0);
        const totalKills = towers.reduce((sum, tower) => sum + tower.kills, 0);
        const totalProjectiles = towers.reduce((sum, tower) => sum + tower.projectiles, 0);
        const totalDirectHits = towers.reduce((sum, tower) => sum + tower.directHits, 0);

        return {
            towers,
            mainCannon: {
                ...this.mainCannon,
                damageByEnemyType: { ...this.mainCannon.damageByEnemyType },
                killsByEnemyType: { ...this.mainCannon.killsByEnemyType },
            },
            leaksByWave,
            totalDamage,
            totalKills,
            totalProjectiles,
            totalDirectHits,
        };
    }

    private cloneTower(stat: MutableTowerStat): TowerCombatStat {
        return {
            ...stat,
            damageByEnemyType: { ...stat.damageByEnemyType },
            killsByEnemyType: { ...stat.killsByEnemyType },
        };
    }
}

export function summarizeTowerHitRate(stat: Pick<TowerCombatStat, 'directHits' | 'projectiles'>): number | null {
    if (stat.projectiles <= 0) {
        return null;
    }
    return stat.directHits / stat.projectiles;
}
