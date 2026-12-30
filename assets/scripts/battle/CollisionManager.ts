/**
 * CollisionManager —— 纯碰撞与范围查询工具（纯 TS，不依赖 'cc'）
 *
 * 坐标系：Canvas 本地坐标，x 向右、y 向上；距离 px。
 * 本文件只做只读查询，不修改敌人/子弹状态；伤害结算由 BattleSimulation 负责。
 */

/** 参与碰撞/查询的最小敌人视图（BattleSimulation.EnemyState 满足该接口） */
export interface CollisionEnemy {
    readonly id: number;
    readonly x: number;
    readonly y: number;
    readonly radius: number;
    readonly alive: boolean;
}

/** 参与命中查询的最小子弹视图 */
export interface CollisionBullet {
    readonly x: number;
    readonly y: number;
    readonly radius: number;
    /** 已命中过的敌人 id（Set 或只读数组均可） */
    readonly hitIds: ReadonlySet<number> | readonly number[];
}

/** 连锁闪电的一跳结果 */
export interface ChainTarget<E extends CollisionEnemy = CollisionEnemy> {
    /** 被选中的目标敌人 */
    enemy: E;
    /** 本跳起点（第一跳为主目标位置，后续跳为上一个被选中目标的位置） */
    from: { x: number; y: number };
}

/** 判断子弹是否已命中过某敌人 id（兼容 Set 与只读数组） */
function hasHit(hitIds: CollisionBullet['hitIds'], enemyId: number): boolean {
    if (Array.isArray(hitIds)) {
        return (hitIds as readonly number[]).includes(enemyId);
    }
    return (hitIds as ReadonlySet<number>).has(enemyId);
}

/** 两个圆是否相交或相切（圆心距 <= 半径和） */
export function circleCircleHit(
    ax: number,
    ay: number,
    ar: number,
    bx: number,
    by: number,
    br: number,
): boolean {
    const dx = ax - bx;
    const dy = ay - by;
    const r = ar + br;
    return dx * dx + dy * dy <= r * r;
}

/**
 * 在敌人列表中查找子弹第一个命中的敌人：
 * 按 enemies 的顺序返回第一个「存活、未被该子弹命中过、圆-圆相交」的敌人；没有则返回 null。
 * 为确定性取列表中第一个相交者；调用方可先按距离对传入列表排序。
 */
export interface FindFirstBulletHitOptions<E extends CollisionEnemy> {
    /** 仅在圆相交且已被 hitIds 去重时回调；不改变选择结果。 */
    onDedupedHit?: (enemy: E) => void;
}

export function findFirstBulletHit<E extends CollisionEnemy>(
    bullet: CollisionBullet,
    enemies: readonly E[],
    options: FindFirstBulletHitOptions<E> = {},
): E | null {
    for (const enemy of enemies) {
        if (!enemy.alive) {
            continue;
        }
        if (circleCircleHit(bullet.x, bullet.y, bullet.radius, enemy.x, enemy.y, enemy.radius)) {
            if (hasHit(bullet.hitIds, enemy.id)) {
                options.onDedupedHit?.(enemy);
                continue;
            }
            return enemy;
        }
    }
    return null;
}

/**
 * 查找以 (x, y) 为圆心、radius 为半径范围内的全部目标：
 * 返回所有存活且不在 excludeIds 内的敌人（保持传入顺序）。
 */
export function findAoeTargets<E extends CollisionEnemy>(
    x: number,
    y: number,
    radius: number,
    enemies: readonly E[],
    excludeIds?: ReadonlySet<number> | readonly number[],
): E[] {
    const result: E[] = [];
    // 非法半径（NaN/负数/Infinity）或非法坐标：无意义，直接返回空（避免 Infinity 时命中全部或 NaN 时全不命中）
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(radius) || radius < 0) {
        return result;
    }
    for (const enemy of enemies) {
        if (!enemy.alive) {
            continue;
        }
        if (excludeIds && hasHit(excludeIds, enemy.id)) {
            continue;
        }
        if (circleCircleHit(x, y, radius, enemy.x, enemy.y, enemy.radius)) {
            result.push(enemy);
        }
    }
    return result;
}

/**
 * 连锁目标贪心选择：
 * 从 (x, y) 出发，在 range 范围内找最近的存活且未排除敌人，然后以该敌人为新的起点继续搜索，
 * 最多选 maxTargets 个；找不到则提前结束。
 * 返回有序数组 { enemy, from }，from 为本跳起点，便于渲染闪电折线。
 */
export function findChainTargets<E extends CollisionEnemy>(
    x: number,
    y: number,
    maxTargets: number,
    range: number,
    enemies: readonly E[],
    excludeIds?: ReadonlySet<number> | readonly number[],
): ChainTarget<E>[] {
    const result: ChainTarget<E>[] = [];
    // 非法参数（range 为负数/NaN/Infinity，或起点/目标数非有限）直接返回空
    if (!Number.isFinite(range) || range < 0 || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(maxTargets)) {
        return result;
    }
    const want = Math.max(0, Math.floor(maxTargets));
    if (want === 0) {
        return result;
    }
    // 局部记录已选中的目标，避免重复选择（不污染 excludeIds）
    const picked = new Set<number>();
    let fromX = x;
    let fromY = y;
    const rangeSq = range * range;
    for (let step = 0; step < want; step++) {
        let best: E | null = null;
        let bestDistSq = Infinity;
        for (const enemy of enemies) {
            if (!enemy.alive || picked.has(enemy.id)) {
                continue;
            }
            if (excludeIds && hasHit(excludeIds, enemy.id)) {
                continue;
            }
            const dx = enemy.x - fromX;
            const dy = enemy.y - fromY;
            const distSq = dx * dx + dy * dy;
            if (distSq > rangeSq) {
                continue;
            }
            // 严格小于，距离相同时保持列表顺序（确定性）
            if (distSq < bestDistSq) {
                bestDistSq = distSq;
                best = enemy;
            }
        }
        if (!best) {
            break;
        }
        picked.add(best.id);
        result.push({ enemy: best, from: { x: fromX, y: fromY } });
        fromX = best.x;
        fromY = best.y;
    }
    return result;
}
