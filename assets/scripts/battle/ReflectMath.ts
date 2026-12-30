/**
 * ReflectMath —— 纯数学模块（不依赖 Cocos 引擎，可单独做单元测试）
 *
 * 负责：
 *  1. 向量反射公式
 *  2. 圆（子弹）与旋转矩形（反射镜）的碰撞检测
 *  3. 碰撞后把圆推出镜面
 *
 * 坐标系与 Cocos Creator 保持一致：x 向右，y 向上，单位像素。
 */

export interface Vec2Like {
    x: number;
    y: number;
}

/** 反射镜的几何描述（坐标系与调用方一致，本项目为 Canvas 本地坐标） */
export interface MirrorShape {
    /** 镜面中心 */
    cx: number;
    cy: number;
    /** 镜面长边方向与 +x 轴的夹角（弧度，逆时针为正） */
    angleRad: number;
    /** 镜面半长（沿长边方向，不含厚度） */
    halfLength: number;
    /** 镜面半厚（沿短边方向） */
    halfThickness: number;
}

/** 圆与镜面的碰撞结果 */
export interface CircleMirrorHit {
    /** 是否发生碰撞（圆与镜面矩形相交或相切） */
    hit: boolean;
    /** 碰撞法线（单位向量，指向圆心所在的一侧） */
    normalX: number;
    normalY: number;
    /** 镜面上离圆心最近的点（接触点） */
    contactX: number;
    contactY: number;
}

/**
 * 反射定律：v' = v - 2 * (v · n) * n
 *
 * 含义：把速度 v 分解为法向分量 (v·n)n 和切向分量。
 * 反射时法向分量反向，切向分量不变，等价于 v 减去两倍的v 在法线上的投影。
 * 该变换是正交变换，因此速度大小不变，只改变方向。
 *
 * 注意：n 必须是单位向量。
 *
 * @param vx 入射速度 x 分量
 * @param vy 入射速度 y 分量
 * @param nx 单位法线 x 分量
 * @param ny 单位法线 y 分量
 */
export function reflectVelocity(vx: number, vy: number, nx: number, ny: number): Vec2Like {
    // v 在法线上的投影长度（带符号）
    const dot = vx * nx + vy * ny;
    return {
        x: vx - 2 * dot * nx,
        y: vy - 2 * dot * ny,
    };
}

/**
 * 圆与旋转矩形（反射镜）的碰撞检测。
 *
 * 思路：把圆心变换到镜面的局部坐标系，问题就转化为
 * 「圆与轴对齐矩形」的碰撞：用 clamp 求出矩形上离圆心最近的点，
 * 再比较最近点到圆心的距离与半径。
 *
 * @param px 圆心 x
 * @param py 圆心 y
 * @param radius 圆半径
 * @param mirror 镜面几何
 */
export function circleVsMirror(px: number, py: number, radius: number, mirror: MirrorShape): CircleMirrorHit {
    const cos = Math.cos(mirror.angleRad);
    const sin = Math.sin(mirror.angleRad);

    // 1. 世界坐标 -> 镜面局部坐标
    //    先平移到镜面中心，再旋转 -angle：
    //    localX = d · (cos, sin)      （平行于镜面长边）
    //    localY = d · (-sin, cos)     （垂直于镜面，即厚度方向）
    const dx = px - mirror.cx;
    const dy = py - mirror.cy;
    const localX = dx * cos + dy * sin;
    const localY = -dx * sin + dy * cos;

    const hl = mirror.halfLength;
    const ht = mirror.halfThickness;

    // 2. 把圆心 clamp 到矩形范围内，得到矩形上离圆心最近的点（局部坐标）
    let closestX = Math.max(-hl, Math.min(hl, localX));
    let closestY = Math.max(-ht, Math.min(ht, localY));

    const diffX = localX - closestX;
    const diffY = localY - closestY;
    const distSq = diffX * diffX + diffY * diffY;

    // 3. 最近点到圆心的距离大于半径则未碰撞
    if (distSq > radius * radius) {
        return { hit: false, normalX: 0, normalY: 0, contactX: 0, contactY: 0 };
    }

    let localNormalX: number;
    let localNormalY: number;

    if (distSq > 0) {
        // 圆心在矩形外：法线 = 从最近点指向圆心的方向（单位化）
        const dist = Math.sqrt(distSq);
        localNormalX = diffX / dist;
        localNormalY = diffY / dist;
    } else {
        // 圆心已在矩形内部（例如极端穿透）：取距离最近的一条边，用该边外法线作为碰撞法线
        const toRight = hl - localX;
        const toLeft = localX + hl;
        const toTop = ht - localY;
        const toBottom = localY + ht;
        const minDist = Math.min(toRight, toLeft, toTop, toBottom);

        if (minDist === toTop) {
            localNormalX = 0;
            localNormalY = 1;
            closestY = ht;
        } else if (minDist === toBottom) {
            localNormalX = 0;
            localNormalY = -1;
            closestY = -ht;
        } else if (minDist === toRight) {
            localNormalX = 1;
            localNormalY = 0;
            closestX = hl;
        } else {
            localNormalX = -1;
            localNormalY = 0;
            closestX = -hl;
        }
    }

    // 4. 局部坐标 -> 世界坐标：p_world = center + R(angle) * p_local
    //    R(angle) * (x, y) = (x*cos - y*sin, x*sin + y*cos)
    const normalX = localNormalX * cos - localNormalY * sin;
    const normalY = localNormalX * sin + localNormalY * cos;
    const contactX = mirror.cx + closestX * cos - closestY * sin;
    const contactY = mirror.cy + closestX * sin + closestY * cos;

    return { hit: true, normalX, normalY, contactX, contactY };
}

/**
 * 把圆沿碰撞法线推出镜面，返回推开后的圆心位置。
 * 推出距离取「半径 + 少量余量」，保证下一帧不会仍判定为重叠而反复触发碰撞。
 */
export function pushOutAlongNormal(hit: CircleMirrorHit, radius: number, margin = 0.5): Vec2Like {
    const dist = radius + margin;
    return {
        x: hit.contactX + hit.normalX * dist,
        y: hit.contactY + hit.normalY * dist,
    };
}
