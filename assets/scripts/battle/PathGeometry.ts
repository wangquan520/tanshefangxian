/**
 * 敌人路径几何工具。
 *
 * 仅用于无头实验的当前状态估算和统计；不改变敌人移动、速度或路径。
 * pathIndex 表示当前正在前往的路径点下标；到达最后一个点后为 path.length。
 */

import type { Vec2 } from './BattlefieldConfig';

export interface PathPosition {
    x: number;
    y: number;
    pathIndex: number;
}

export function distanceBetween(a: Vec2, b: Vec2): number {
    return Math.hypot(a.x - b.x, a.y - b.y);
}

/** 从当前位置沿剩余折线走到终点的总长度；已到终点时为 0。 */
export function getRemainingPathLength(
    path: readonly Vec2[],
    x: number,
    y: number,
    pathIndex: number,
): number {
    if (path.length < 2 || pathIndex >= path.length) {
        return 0;
    }

    let total = Math.hypot(path[pathIndex].x - x, path[pathIndex].y - y);
    for (let i = pathIndex; i < path.length - 1; i++) {
        total += distanceBetween(path[i], path[i + 1]);
    }
    return Math.max(0, total);
}

/**
 * 从当前位置沿路径前进 travelDistance 像素。
 * 若 travelDistance 超过剩余长度，停在终点。
 */
export function advanceAlongPath(
    path: readonly Vec2[],
    startX: number,
    startY: number,
    startPathIndex: number,
    travelDistance: number,
): PathPosition {
    let x = startX;
    let y = startY;
    let pathIndex = Math.max(0, startPathIndex);
    let remaining = Math.max(0, travelDistance);

    while (remaining > 0 && pathIndex < path.length) {
        const target = path[pathIndex];
        const dx = target.x - x;
        const dy = target.y - y;
        const segmentLength = Math.hypot(dx, dy);

        if (segmentLength <= 1e-9) {
            pathIndex++;
            continue;
        }

        if (remaining >= segmentLength) {
            x = target.x;
            y = target.y;
            remaining -= segmentLength;
            pathIndex++;
        } else {
            const ratio = remaining / segmentLength;
            x += dx * ratio;
            y += dy * ratio;
            remaining = 0;
        }
    }

    if (pathIndex >= path.length) {
        const end = path[path.length - 1];
        x = end.x;
        y = end.y;
        pathIndex = path.length;
    }

    return { x, y, pathIndex };
}
