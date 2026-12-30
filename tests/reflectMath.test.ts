/**
 * ReflectMath 单元测试
 *
 * 运行方式：npm test（先 tsc 编译到 .test-build，再用 node --test 执行）
 * 覆盖三个导出：reflectVelocity、circleVsMirror、pushOutAlongNormal
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    circleVsMirror,
    pushOutAlongNormal,
    reflectVelocity,
    type MirrorShape,
} from '../assets/scripts/battle/ReflectMath';

/** 浮点比较容差 */
const EPS = 1e-9;

/** 断言两个数在容差内相等 */
function assertNear(actual: number, expected: number, message?: string): void {
    assert.ok(
        Math.abs(actual - expected) <= EPS,
        `${message ?? '数值不相等'}：期望 ${expected}，实际 ${actual}`,
    );
}

/** 断言二维向量在容差内相等 */
function assertVecNear(actual: { x: number; y: number }, ex: number, ey: number, message?: string): void {
    assertNear(actual.x, ex, `${message ?? '向量'} x`);
    assertNear(actual.y, ey, `${message ?? '向量'} y`);
}

/**
 * 辅助：计算点到旋转矩形（镜面）的欧氏距离。
 * 实现与业务代码相互独立，仅用于验证推出结果。
 */
function distancePointToMirror(px: number, py: number, mirror: MirrorShape): number {
    const cos = Math.cos(mirror.angleRad);
    const sin = Math.sin(mirror.angleRad);
    const dx = px - mirror.cx;
    const dy = py - mirror.cy;
    const lx = dx * cos + dy * sin;
    const ly = -dx * sin + dy * cos;
    const cx = Math.max(-mirror.halfLength, Math.min(mirror.halfLength, lx));
    const cy = Math.max(-mirror.halfThickness, Math.min(mirror.halfThickness, ly));
    return Math.hypot(lx - cx, ly - cy);
}

/** 基础水平镜面：中心 (0,0)，长边沿 x 轴，半长 70，半厚 4 */
const HORIZONTAL_MIRROR: MirrorShape = {
    cx: 0,
    cy: 0,
    angleRad: 0,
    halfLength: 70,
    halfThickness: 4,
};

/** 旋转 90° 的镜面：长边沿 y 轴 */
const VERTICAL_MIRROR: MirrorShape = {
    ...HORIZONTAL_MIRROR,
    angleRad: Math.PI / 2,
};

describe('reflectVelocity 反射速度', () => {
    it('垂直入射 (1,0) 撞法线 (-1,0) 应得到 (-1,0)', () => {
        const r = reflectVelocity(1, 0, -1, 0);
        assertVecNear(r, -1, 0, '垂直入射');
    });

    it('45° 镜面：水平入射 (1,0) 撞法线 (√2/2,√2/2) 应得到 (0,-1)', () => {
        const s = Math.SQRT1_2;
        const r = reflectVelocity(1, 0, s, s);
        assertVecNear(r, 0, -1, '45° 镜面');
    });

    it('速度大小守恒（任意方向入射 + 单位法线）', () => {
        const cases: Array<[number, number, number, number]> = [
            [150, -260, 0, 1],
            [-320, 180, 0.6, 0.8],
            [500, 0, -Math.SQRT1_2, Math.SQRT1_2],
            [0, -420, 1, 0],
            [210, 340, 0, -1],
        ];
        for (const [vx, vy, nx, ny] of cases) {
            const r = reflectVelocity(vx, vy, nx, ny);
            assertNear(Math.hypot(r.x, r.y), Math.hypot(vx, vy), `速度大小 (${vx},${vy}) 撞 (${nx},${ny})`);
        }
    });

    it('不改变切向分量，只反转法向分量', () => {
        const vx = 3;
        const vy = -4;
        const nx = 0.6;
        const ny = 0.8; // 单位法线
        const tx = -ny; // 切向单位向量
        const ty = nx;

        const r = reflectVelocity(vx, vy, nx, ny);

        const tangentBefore = vx * tx + vy * ty;
        const tangentAfter = r.x * tx + r.y * ty;
        const normalBefore = vx * nx + vy * ny;
        const normalAfter = r.x * nx + r.y * ny;

        assertNear(tangentAfter, tangentBefore, '切向分量保持不变');
        assertNear(normalAfter, -normalBefore, '法向分量应反向');
    });
});

describe('circleVsMirror 圆与旋转矩形碰撞', () => {
    it('圆在水平镜面上方 (0,-20) 半径 5 未命中', () => {
        const hit = circleVsMirror(0, -20, 5, HORIZONTAL_MIRROR);
        assert.equal(hit.hit, false);
    });

    it('圆 (0,-6) 半径 5 命中，法线朝 (0,-1)，接触点为 (0,-4)', () => {
        const hit = circleVsMirror(0, -6, 5, HORIZONTAL_MIRROR);
        assert.equal(hit.hit, true);
        assertVecNear({ x: hit.normalX, y: hit.normalY }, 0, -1, '法线');
        assertVecNear({ x: hit.contactX, y: hit.contactY }, 0, -4, '接触点');
    });

    it('圆在镜面右端点外侧命中时法线朝向圆心', () => {
        // 圆心 (73,-7) 在右端点 (70,-4) 的右下方，距离 √18 ≈ 4.24 < 5，最近点是端点 (70,-4)
        const hit = circleVsMirror(73, -7, 5, HORIZONTAL_MIRROR);
        assert.equal(hit.hit, true);
        const inv = 1 / Math.sqrt(18);
        assertVecNear({ x: hit.normalX, y: hit.normalY }, 3 * inv, -3 * inv, '端点法线');
        assertVecNear({ x: hit.contactX, y: hit.contactY }, 70, -4, '端点接触点');
    });

    it('圆在矩形内部时法线朝最近的边', () => {
        // 靠近上边（localY=3，距上边 1）
        const top = circleVsMirror(2, 3, 5, HORIZONTAL_MIRROR);
        assert.equal(top.hit, true);
        assertVecNear({ x: top.normalX, y: top.normalY }, 0, 1, '靠近上边');
        assertVecNear({ x: top.contactX, y: top.contactY }, 2, 4, '上边接触点');

        // 靠近下边（localY=-3，距下边 1）
        const bottom = circleVsMirror(2, -3, 5, HORIZONTAL_MIRROR);
        assert.equal(bottom.hit, true);
        assertVecNear({ x: bottom.normalX, y: bottom.normalY }, 0, -1, '靠近下边');
        assertVecNear({ x: bottom.contactX, y: bottom.contactY }, 2, -4, '下边接触点');

        // 靠近右边（localX=69，距右边 1）
        const right = circleVsMirror(69, 2, 5, HORIZONTAL_MIRROR);
        assert.equal(right.hit, true);
        assertVecNear({ x: right.normalX, y: right.normalY }, 1, 0, '靠近右边');
        assertVecNear({ x: right.contactX, y: right.contactY }, 70, 2, '右边接触点');

        // 靠近左边（localX=-69，距左边 1）
        const left = circleVsMirror(-69, 2, 5, HORIZONTAL_MIRROR);
        assert.equal(left.hit, true);
        assertVecNear({ x: left.normalX, y: left.normalY }, -1, 0, '靠近左边');
        assertVecNear({ x: left.contactX, y: left.contactY }, -70, 2, '左边接触点');
    });

    it('旋转 90° 后：长边沿 y 轴，右侧 (6,0) 半径 5 命中且法线朝 (1,0)', () => {
        const hit = circleVsMirror(6, 0, 5, VERTICAL_MIRROR);
        assert.equal(hit.hit, true);
        assertVecNear({ x: hit.normalX, y: hit.normalY }, 1, 0, '旋转后法线');
        // 局部最近点 (0,-4) 旋转回世界坐标 -> (4,0)
        assertVecNear({ x: hit.contactX, y: hit.contactY }, 4, 0, '旋转后接触点');
    });

    it('旋转 90° 后：长边沿 y 轴，右侧 (20,0) 与长边端点外侧 (0,-80) 均未命中', () => {
        // 矩形旋转后占据 |x|<=4、|y|<=70，右侧 20 与下方端点外 10 像素都超出半径 5
        assert.equal(circleVsMirror(20, 0, 5, VERTICAL_MIRROR).hit, false);
        assert.equal(circleVsMirror(0, -80, 5, VERTICAL_MIRROR).hit, false);
    });

    it('旋转 90° 后：长边端点外侧 (3,-73) 半径 5 命中，法线朝 (0,-1)', () => {
        // localX = dy = -73 → clamp 到 -70；localY = -dx = -3 在 [-4,4] 内。
        // 局部法线 (-1,0)，经 R(90°) 旋转得世界法线 (0,-1)；局部接触点 (-70,-3) 旋转回世界为 (3,-70)。
        const hit = circleVsMirror(3, -73, 5, VERTICAL_MIRROR);
        assert.equal(hit.hit, true);
        assertVecNear({ x: hit.normalX, y: hit.normalY }, 0, -1, '旋转后端点法线');
        assertVecNear({ x: hit.contactX, y: hit.contactY }, 3, -70, '旋转后端点接触点');
    });

    it('圆在旋转 90° 后的矩形内部：法线朝最近边（世界 +x 方向）', () => {
        // 圆心 (3,10)：localX = dy = 10，localY = -dx = -3。
        // 距局部下边（localY=-4）最近，仅 1 像素：局部法线 (0,-1)，经 R(90°) 旋转得世界法线 (1,0)。
        const hit = circleVsMirror(3, 10, 5, VERTICAL_MIRROR);
        assert.equal(hit.hit, true);
        assertVecNear({ x: hit.normalX, y: hit.normalY }, 1, 0, '旋转后内部法线');
    });

    it('相切（距离恰好等于半径）算命中', () => {
        // (0,-9) 半径 5：距上边 9-4=5，恰好相切
        const hit = circleVsMirror(0, -9, 5, HORIZONTAL_MIRROR);
        assert.equal(hit.hit, true);
        assertVecNear({ x: hit.normalX, y: hit.normalY }, 0, -1, '相切法线');
    });

    it('未命中时 normal/contact 为 0', () => {
        const hit = circleVsMirror(0, -20, 5, HORIZONTAL_MIRROR);
        assert.deepEqual(hit, { hit: false, normalX: 0, normalY: 0, contactX: 0, contactY: 0 });
    });
});

describe('pushOutAlongNormal 沿法线推出', () => {
    it('推出后圆心到镜面距离 >= radius + 0.5（默认余量）', () => {
        const radius = 5;
        const hit = circleVsMirror(0, -6, radius, HORIZONTAL_MIRROR);
        assert.equal(hit.hit, true);

        const pushed = pushOutAlongNormal(hit, radius);
        // 上方命中：推出到 (0, -4 - 5.5) = (0, -9.5)
        assertVecNear(pushed, 0, -9.5, '推出位置');

        const dist = distancePointToMirror(pushed.x, pushed.y, HORIZONTAL_MIRROR);
        assert.ok(dist >= radius + 0.5 - EPS, `距离 ${dist} 应 >= ${radius + 0.5}`);
    });

    it('推出后不再与镜面重叠（用原半径检测应为未命中）', () => {
        const radius = 5;
        const hit = circleVsMirror(0, -6, radius, HORIZONTAL_MIRROR);
        const pushed = pushOutAlongNormal(hit, radius);
        const after = circleVsMirror(pushed.x, pushed.y, radius, HORIZONTAL_MIRROR);
        assert.equal(after.hit, false);
    });

    it('自定义余量 / 自定义半径时仍满足距离 >= radius + margin', () => {
        const radius = 8;
        const margin = 2;
        // (0.5, 30.5) 位于旋转后矩形内部（|x|<=4、|y|<=70），命中并沿法线推出
        const hit = circleVsMirror(0.5, 30.5, radius, VERTICAL_MIRROR);
        assert.equal(hit.hit, true);

        const pushed = pushOutAlongNormal(hit, radius, margin);
        const dist = distancePointToMirror(pushed.x, pushed.y, VERTICAL_MIRROR);
        assert.ok(dist >= radius + margin - EPS, `距离 ${dist} 应 >= ${radius + margin}`);
    });

    it('旋转 90° 镜面命中后推出点位于远端且距离达标', () => {
        const radius = 5;
        const hit = circleVsMirror(6, 0, radius, VERTICAL_MIRROR);
        const pushed = pushOutAlongNormal(hit, radius);
        // 接触点 (4,0) + 法线 (1,0) * 5.5 = (9.5, 0)
        assertVecNear(pushed, 9.5, 0, '旋转后推出位置');
        const dist = distancePointToMirror(pushed.x, pushed.y, VERTICAL_MIRROR);
        assert.ok(dist >= radius + 0.5 - EPS, `距离 ${dist} 应 >= ${radius + 0.5}`);
    });

    it('密集采样：各种入射位置与角度推出后都满足距离 >= radius + 0.5', () => {
        const radius = 5;
        const margin = 0.5;
        let total = 0;
        let hitCount = 0;
        for (const angle of [0, Math.PI / 6, Math.PI / 4, Math.PI / 2, Math.PI, -Math.PI / 3]) {
            const mirror: MirrorShape = { ...HORIZONTAL_MIRROR, angleRad: angle };
            const cos = Math.cos(angle);
            const sin = Math.sin(angle);
            // 沿镜面长边方向取若干点，分别从两侧靠近
            for (const lx of [-60, -15, 0, 25, 68]) {
                for (const ly of [-6, -5.5, 0, 5.5, 6]) {
                    total++;
                    // 局部 (lx, ly) 转到世界坐标
                    const px = mirror.cx + lx * cos - ly * sin;
                    const py = mirror.cy + lx * sin + ly * cos;
                    const hit = circleVsMirror(px, py, radius, mirror);
                    if (!hit.hit) {
                        continue;
                    }
                    hitCount++;
                    const pushed = pushOutAlongNormal(hit, radius, margin);
                    const dist = distancePointToMirror(pushed.x, pushed.y, mirror);
                    assert.ok(
                        dist >= radius + margin - EPS,
                        `angle=${angle} local=(${lx},${ly}) 推出后距离 ${dist} 应 >= ${radius + margin}`,
                    );
                }
            }
        }
        // 采样点全部在镜面半径范围内，必须全部命中（防止实现退化时用例空跑假通过）
        assert.ok(hitCount > 0, '采样中至少应有命中样本');
        assert.equal(hitCount, total, `密集采样命中数 ${hitCount}/${total}，应全部命中`);
    });
});
