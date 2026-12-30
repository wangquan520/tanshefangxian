/**
 * BallisticPredictor —— 下一颗子弹的纯几何轨迹预测
 *
 * 只做只读计算，不修改 BattleSimulation / Bullet 的运行时状态。
 * 碰撞与反射仍使用 ReflectMath：
 *  - circleVsMirror：圆与旋转镜面的接触点、法线；
 *  - reflectVelocity：按法线反射速度；
 *  - pushOutAlongNormal：反射后把圆心推出镜面，避免下一子步重复碰撞。
 *
 * 预测按与实际子弹相同的最大子步位移（radius * 0.5）推进，因此镜面接触位置、
 * 反射方向和边界停止位置与实际子弹推进保持一致。
 */

import {
    circleVsMirror,
    pushOutAlongNormal,
    reflectVelocity,
    type MirrorShape,
} from './ReflectMath';

export interface PredictVec2 {
    x: number;
    y: number;
}

/** 轴对齐墙体碰撞盒（当前战场配置默认没有功能墙体；保留给后续墙体碰撞使用） */
export interface PredictWallRect {
    x: number;
    y: number;
    width: number;
    height: number;
}

export type TrajectoryEndReason =
    | 'boundary'
    | 'wall'
    | 'mirrorExhausted'
    | 'life'
    | 'maxSteps'
    | 'none';

export interface TrajectoryReflection {
    x: number;
    y: number;
    normalX: number;
    normalY: number;
    mirrorIndex: number;
    age: number;
}

export interface PredictedTrajectory {
    /** 预测起点（炮塔炮口） */
    start: PredictVec2;
    /** 未发生反射前的折线：起点 → 首次镜面接触点 */
    initialPath: PredictVec2[];
    /** 首次反射后的折线：首次接触点 → 后续接触点/终点；无反射时为空 */
    reflectedPath: PredictVec2[];
    /** 所有镜面接触点 */
    reflections: TrajectoryReflection[];
    /** 轨迹终点（边界、墙体、寿命或反弹次数耗尽处） */
    end: PredictVec2;
    endReason: TrajectoryEndReason;
    /** 预测是否有效（参数非法时为 false） */
    valid: boolean;
}

export interface PredictBallisticPathOptions {
    startX: number;
    startY: number;
    /** 发射方向（弧度，0 = +x） */
    angleRad: number;
    speed: number;
    radius: number;
    mirrors: readonly MirrorShape[];
    /** 战场逻辑宽高与出界余量，和实际子弹边界一致 */
    width: number;
    height: number;
    offscreenMargin: number;
    maxBounces: number;
    maxLifeSec: number;
    hitCooldownSec: number;
    walls?: readonly PredictWallRect[];
    /** 可选：回旋弹延迟；不传或 0 表示不回旋。仅用于与实际回旋弹轨迹保持一致。 */
    boomerangCount?: number;
    boomerangDelaySec?: number;
    /** 安全迭代上限；正常 8 秒寿命约 2000 步，保留余量防止异常参数死循环 */
    maxSteps?: number;
}

const TIME_EPS = 1e-9;

function finiteNumber(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value);
}

function clamp(value: number, min: number, max: number): number {
    return Math.max(min, Math.min(max, value));
}

/** 圆与轴对齐矩形的最近接触点；不相交返回 null */
function circleVsWall(
    x: number,
    y: number,
    radius: number,
    wall: PredictWallRect,
): PredictVec2 | null {
    const left = wall.x - wall.width / 2;
    const right = wall.x + wall.width / 2;
    const bottom = wall.y - wall.height / 2;
    const top = wall.y + wall.height / 2;
    const closestX = clamp(x, left, right);
    const closestY = clamp(y, bottom, top);
    const dx = x - closestX;
    const dy = y - closestY;
    if (dx * dx + dy * dy > radius * radius) {
        return null;
    }
    return { x: closestX, y: closestY };
}

/** 求线段穿出扩展矩形边界时的交点；调用时确认终点已在矩形外 */
function segmentBoundaryExit(
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
    halfWidth: number,
    halfHeight: number,
): PredictVec2 {
    let t = 1;
    const dx = toX - fromX;
    const dy = toY - fromY;

    if (toX > halfWidth && dx > 0) {
        t = Math.min(t, (halfWidth - fromX) / dx);
    } else if (toX < -halfWidth && dx < 0) {
        t = Math.min(t, (-halfWidth - fromX) / dx);
    }
    if (toY > halfHeight && dy > 0) {
        t = Math.min(t, (halfHeight - fromY) / dy);
    } else if (toY < -halfHeight && dy < 0) {
        t = Math.min(t, (-halfHeight - fromY) / dy);
    }

    t = clamp(t, 0, 1);
    return {
        x: fromX + dx * t,
        y: fromY + dy * t,
    };
}

/**
 * 计算下一颗子弹的预测轨迹。
 * 不访问敌人、技能状态或真实子弹数组；所有输入由调用方从战斗模拟只读取得。
 */
export function predictBallisticPath(options: PredictBallisticPathOptions): PredictedTrajectory {
    const start: PredictVec2 = { x: options.startX, y: options.startY };
    const invalid: PredictedTrajectory = {
        start,
        initialPath: [start],
        reflectedPath: [],
        reflections: [],
        end: { ...start },
        endReason: 'none',
        valid: false,
    };

    if (
        !finiteNumber(options.startX) ||
        !finiteNumber(options.startY) ||
        !finiteNumber(options.angleRad) ||
        !finiteNumber(options.speed) ||
        options.speed <= 0 ||
        !finiteNumber(options.radius) ||
        options.radius <= 0 ||
        !finiteNumber(options.width) ||
        !finiteNumber(options.height) ||
        options.width <= 0 ||
        options.height <= 0 ||
        !finiteNumber(options.offscreenMargin) ||
        options.offscreenMargin < 0 ||
        !finiteNumber(options.maxLifeSec) ||
        options.maxLifeSec <= 0 ||
        !finiteNumber(options.hitCooldownSec) ||
        options.hitCooldownSec < 0 ||
        !Number.isFinite(options.maxBounces) ||
        options.maxBounces < 0
    ) {
        return invalid;
    }

    const halfWidth = options.width / 2 + options.offscreenMargin;
    const halfHeight = options.height / 2 + options.offscreenMargin;
    const stepLength = options.radius * 0.5;
    const stepTime = stepLength / options.speed;
    const maxSteps = Math.max(
        1,
        Math.floor(options.maxLifeSec / stepTime) + 8,
        Math.floor(options.maxSteps ?? 4096),
    );

    let x = options.startX;
    let y = options.startY;
    let vx = Math.cos(options.angleRad) * options.speed;
    let vy = Math.sin(options.angleRad) * options.speed;
    let age = 0;
    let bouncesLeft = Math.floor(options.maxBounces);
    let boomerangLeft = Math.max(0, Math.floor(options.boomerangCount ?? 0));
    const boomerangDelay = Math.max(0, options.boomerangDelaySec ?? 0);
    let boomerangNextAt = boomerangLeft > 0 ? boomerangDelay : Infinity;
    const lastBounceTimes = options.mirrors.map(() => -Infinity);

    const initialPath: PredictVec2[] = [{ x, y }];
    const reflectedPath: PredictVec2[] = [];
    const reflections: TrajectoryReflection[] = [];
    let hasFirstReflection = false;
    let endReason: TrajectoryEndReason = 'none';
    let endPoint: PredictVec2 = { x, y };

    const appendEndpoint = (point: PredictVec2): void => {
        if (hasFirstReflection) {
            reflectedPath.push(point);
        } else {
            initialPath.push(point);
        }
    };

    for (let step = 0; step < maxSteps; step++) {
        // 与 advanceBullet 相同：先处理回旋计时，再移动、检测镜面/墙体/边界/寿命。
        if (boomerangLeft > 0 && age + TIME_EPS >= boomerangNextAt) {
            vx = -vx;
            vy = -vy;
            boomerangLeft--;
            boomerangNextAt = boomerangLeft > 0 ? age + boomerangDelay : Infinity;
        }

        const prevX = x;
        const prevY = y;
        x += vx * stepTime;
        y += vy * stepTime;
        age += stepTime;

        // 可选静态墙体：当前默认战场没有功能墙体；若后续加入碰撞盒，预测在此停止。
        if (options.walls && options.walls.length > 0) {
            for (const wall of options.walls) {
                if (
                    !finiteNumber(wall.x) ||
                    !finiteNumber(wall.y) ||
                    !finiteNumber(wall.width) ||
                    !finiteNumber(wall.height) ||
                    wall.width <= 0 ||
                    wall.height <= 0
                ) {
                    continue;
                }
                const contact = circleVsWall(x, y, options.radius, wall);
                if (contact) {
                    endPoint = contact;
                    appendEndpoint(contact);
                    endReason = 'wall';
                    break;
                }
            }
            if (endReason === 'wall') {
                break;
            }
        }

        // 镜面检测顺序和实际子弹一致；同一子步可能命中多面镜子。
        for (let mi = 0; mi < options.mirrors.length; mi++) {
            const shape = options.mirrors[mi];
            if (!shape) {
                continue;
            }
            const hit = circleVsMirror(x, y, options.radius, shape);
            if (!hit.hit) {
                continue;
            }

            const normalVelocity = vx * hit.normalX + vy * hit.normalY;
            if (normalVelocity < 0) {
                if (bouncesLeft <= 0) {
                    endPoint = { x: hit.contactX, y: hit.contactY };
                    appendEndpoint(endPoint);
                    endReason = 'mirrorExhausted';
                    break;
                }

                if (age - lastBounceTimes[mi] >= options.hitCooldownSec - TIME_EPS) {
                    const contact = { x: hit.contactX, y: hit.contactY };
                    if (!hasFirstReflection) {
                        initialPath.push(contact);
                        reflectedPath.push(contact);
                        hasFirstReflection = true;
                    } else {
                        reflectedPath.push(contact);
                    }

                    const reflected = reflectVelocity(vx, vy, hit.normalX, hit.normalY);
                    vx = reflected.x;
                    vy = reflected.y;
                    bouncesLeft--;
                    lastBounceTimes[mi] = age;
                    reflections.push({
                        x: contact.x,
                        y: contact.y,
                        normalX: hit.normalX,
                        normalY: hit.normalY,
                        mirrorIndex: mi,
                        age,
                    });

                    const pushed = pushOutAlongNormal(hit, options.radius);
                    x = pushed.x;
                    y = pushed.y;
                    continue;
                }
            }

            // 远离镜面或处于碰撞冷却：与实际逻辑一样只推出，不反射。
            const pushed = pushOutAlongNormal(hit, options.radius);
            x = pushed.x;
            y = pushed.y;
        }

        if (endReason === 'mirrorExhausted') {
            break;
        }

        if (Math.abs(x) > halfWidth || Math.abs(y) > halfHeight) {
            endPoint = segmentBoundaryExit(
                prevX,
                prevY,
                x,
                y,
                halfWidth,
                halfHeight,
            );
            appendEndpoint(endPoint);
            endReason = 'boundary';
            break;
        }

        if (age > options.maxLifeSec) {
            endPoint = { x, y };
            appendEndpoint(endPoint);
            endReason = 'life';
            break;
        }
    }

    if (endReason === 'none') {
        // 达到安全步数上限时，把当前位置作为终点，避免返回不完整轨迹。
        endPoint = { x, y };
        appendEndpoint(endPoint);
        endReason = 'maxSteps';
    }

    return {
        start,
        initialPath,
        reflectedPath,
        reflections,
        end: endPoint,
        endReason,
        valid: true,
    };
}
