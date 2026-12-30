/**
 * CollisionManager 单元测试
 *
 * 覆盖：
 *  - circleCircleHit：相交 / 相切 / 未命中边界；
 *  - findFirstBulletHit：确定性顺序、排除已命中（hitIds 支持 Set 与数组）、跳过死亡；
 *  - findAoeTargets：半径/相切边界、excludeIds、死亡与空列表；
 *  - findChainTargets：贪心最近顺序、每跳以已选目标为新起点、范围限制、不重复、提前结束。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    circleCircleHit,
    findAoeTargets,
    findChainTargets,
    findFirstBulletHit,
    type CollisionEnemy,
} from '../assets/scripts/battle/CollisionManager';

/** 构造测试敌人 */
function enemy(id: number, x: number, y: number, radius = 10, alive = true): CollisionEnemy {
    return { id, x, y, radius, alive };
}

describe('circleCircleHit 圆-圆相交', () => {
    it('相交为 true', () => {
        assert.equal(circleCircleHit(0, 0, 5, 8, 0, 5), true);
        assert.equal(circleCircleHit(0, 0, 10, 3, 4, 10), true);
        assert.equal(circleCircleHit(0, 0, 1, 0.5, 0.5, 1), true);
    });

    it('相切（圆心距 == 半径和）为 true', () => {
        assert.equal(circleCircleHit(0, 0, 5, 10, 0, 5), true);
        assert.equal(circleCircleHit(0, 0, 3, 5, 12, 10), true, '3-4-5 斜向相切'); // 距离 13 = 3 + 10
        assert.equal(circleCircleHit(0, 0, 0, 0, 0, 0), true, '零半径同点');
    });

    it('未命中（圆心距 > 半径和）为 false', () => {
        assert.equal(circleCircleHit(0, 0, 5, 10.001, 0, 5), false);
        assert.equal(circleCircleHit(0, 0, 5, 100, 100, 5), false);
        assert.equal(circleCircleHit(0, 0, 3, 5, 12, 9.9), false);
    });

    it('一个圆包含另一个圆心时仍相交', () => {
        assert.equal(circleCircleHit(0, 0, 20, 3, 0, 2), true);
    });
});

describe('findFirstBulletHit 子弹首个命中', () => {
    const bullet = { x: 0, y: 0, radius: 5, hitIds: new Set<number>() };

    it('空敌人列表返回 null', () => {
        assert.equal(findFirstBulletHit(bullet, []), null);
    });

    it('返回列表中第一个相交的存活敌人（按列表顺序，不按距离）', () => {
        const far = enemy(1, 30, 0, 10); // 圆心距 30，半径和 15 → 不相交
        const nearFirst = enemy(2, 8, 0, 10);
        const nearSecond = enemy(3, 6, 0, 10);
        const hit = findFirstBulletHit(bullet, [far, nearFirst, nearSecond]);
        assert.equal(hit?.id, 2, '按列表顺序取第一个相交者，而非更近的 3');
    });

    it('排除 hitIds 中已命中的敌人（Set 与数组都支持）', () => {
        const a = enemy(1, 5, 0, 10);
        const b = enemy(2, 5, 0, 10);
        const withSet = { ...bullet, hitIds: new Set<number>([1]) };
        assert.equal(findFirstBulletHit(withSet, [a, b])?.id, 2);
        const withArr = { ...bullet, hitIds: [1, 2] as readonly number[] };
        assert.equal(findFirstBulletHit(withArr, [a, b]), null);
    });

    it('跳过死亡敌人，即使它排在前面', () => {
        const dead = enemy(1, 0, 0, 10, false);
        const alive = enemy(2, 10, 0, 10);
        assert.equal(findFirstBulletHit(bullet, [dead, alive])?.id, 2);
        assert.equal(findFirstBulletHit(bullet, [enemy(3, 0, 0, 10, false)]), null);
    });

    it('相切边界算命中，稍远不算', () => {
        const tangent = enemy(1, 15, 0, 10); // 5 + 10 = 15
        assert.equal(findFirstBulletHit(bullet, [tangent])?.id, 1);
        const miss = enemy(2, 15.01, 0, 10);
        assert.equal(findFirstBulletHit(bullet, [miss]), null);
    });
});

describe('findAoeTargets 范围伤害目标', () => {
    it('空列表返回空数组', () => {
        assert.deepEqual(findAoeTargets(0, 0, 100, []), []);
    });

    it('返回半径内所有存活敌人（含相切边界），不含半径外', () => {
        const list: CollisionEnemy[] = [
            enemy(1, 0, 0, 10), // 距 0，半径和 10+60=70 → 命中
            enemy(2, 70, 0, 10), // 距 70，半径和 60+10=70 → 相切命中
            enemy(3, 75, 0, 10), // 距 75 > 70 → 不命中
            enemy(4, 0, 65, 5), // 距 65，半径和 65 → 相切命中
            enemy(5, 200, 0, 10), // 远
        ];
        const hits = findAoeTargets(0, 0, 60, list);
        assert.deepEqual(hits.map((e) => e.id), [1, 2, 4]);
    });

    it('跳过死亡敌人，并排除 excludeIds（Set / 数组）', () => {
        const list: CollisionEnemy[] = [
            enemy(1, 10, 0, 10),
            enemy(2, 0, 0, 10, false),
            enemy(3, -10, 0, 10),
            enemy(4, 0, 10, 10),
        ];
        assert.deepEqual(findAoeTargets(0, 0, 60, list, new Set([1])).map((e) => e.id), [3, 4]);
        assert.deepEqual(findAoeTargets(0, 0, 60, list, [3, 4]).map((e) => e.id), [1]);
    });

    it('半径 0 时只命中圆心与目标圆心重合的敌人（按半径和判定）', () => {
        const list = [enemy(1, 0, 0, 10), enemy(2, 0.1, 0, 5), enemy(3, 50, 0, 10)];
        assert.deepEqual(findAoeTargets(0, 0, 0, list).map((e) => e.id), [1, 2]);
    });

    it('非法 radius / 坐标（NaN / 负数 / Infinity）返回空数组', () => {
        const list = [enemy(1, 0, 0, 10), enemy(2, 10, 0, 10)];
        for (const badRadius of [NaN, -1, Infinity, -Infinity]) {
            assert.deepEqual(findAoeTargets(0, 0, badRadius, list), [], `radius=${badRadius} 应返回空数组`);
        }
        assert.deepEqual(findAoeTargets(NaN, 0, 60, list), []);
        assert.deepEqual(findAoeTargets(0, 0, NaN, []), []);
    });
});

describe('findChainTargets 连锁闪电贪心选择', () => {
    it('空列表返回空数组', () => {
        assert.deepEqual(findChainTargets(0, 0, 3, 180, []), []);
    });

    it('maxTargets <= 0 返回空数组', () => {
        const list = [enemy(1, 10, 0, 10)];
        assert.deepEqual(findChainTargets(0, 0, 0, 180, list), []);
        assert.deepEqual(findChainTargets(0, 0, -2, 180, list), []);
    });

    it('贪心顺序：每跳以已选目标为起点找范围内最近者，返回 {enemy, from}', () => {
        // 起点 (0,0)：
        //   距 A(50,0)=50；B(100,0)=100；C(200,0)=200（超 180 不可达）
        //   但贪心会先选 A，再从 A 出发：B 距 50，C 距 150（范围内）→ 选 B；
        //   从 B 出发：C 距 100 → 选 C。于是可越过初始范围把 C 也连上。
        const a = enemy(1, 50, 0, 10);
        const b = enemy(2, 100, 0, 10);
        const c = enemy(3, 200, 0, 10);
        const result = findChainTargets(0, 0, 3, 180, [c, b, a]);
        assert.deepEqual(result.map((r) => r.enemy.id), [1, 2, 3]);
        assert.deepEqual(result[0].from, { x: 0, y: 0 });
        assert.deepEqual(result[1].from, { x: 50, y: 0 });
        assert.deepEqual(result[2].from, { x: 100, y: 0 });
    });

    it('每跳只选范围内最近的敌人（即使列表顺序不同）', () => {
        // 起点 (0,0)，范围 100：A(90,0)=90，B(30,0)=30，C(0,-40)=40
        // 第 1 跳选 B(30)；从 B 出发：C 距 50，A 距 60 → 选 C；从 C 出发：A 距 sqrt(90²+40²)≈98.5 范围内 → 选 A
        const list = [
            enemy(10, 90, 0, 10), // A
            enemy(20, 30, 0, 10), // B
            enemy(30, 0, -40, 10), // C
        ];
        const result = findChainTargets(0, 0, 3, 100, list);
        assert.deepEqual(result.map((r) => r.enemy.id), [20, 30, 10]);
        assert.deepEqual(result[0].from, { x: 0, y: 0 });
        assert.deepEqual(result[1].from, { x: 30, y: 0 });
        assert.deepEqual(result[2].from, { x: 0, y: -40 });
    });

    it('范围限制：后续跳都找不到范围内目标时提前结束', () => {
        const near = enemy(1, 50, 0, 10);
        const far = enemy(2, 500, 0, 10); // 距起点 500 > 180，距 near 450 > 180
        const result = findChainTargets(0, 0, 3, 180, [near, far]);
        assert.deepEqual(result.map((r) => r.enemy.id), [1]);
    });

    it('范围边界：距离 == range 视为可达，稍远不可达', () => {
        const onEdge = enemy(1, 180, 0, 10);
        const outEdge = enemy(2, 180.001, 0, 10);
        // 只取 1 跳验证第一跳的边界：仅 onEdge(180) 可达
        assert.deepEqual(findChainTargets(0, 0, 1, 180, [outEdge, onEdge]).map((r) => r.enemy.id), [1]);
        assert.deepEqual(findChainTargets(0, 0, 1, 180, [outEdge]).map((r) => r.enemy.id), []);
    });

    it('非法 range（负数 / NaN / Infinity）返回空数组', () => {
        const list = [enemy(1, 10, 0, 10), enemy(2, 20, 0, 10)];
        for (const badRange of [-10, -0.001, NaN, Infinity, -Infinity]) {
            assert.deepEqual(
                findChainTargets(0, 0, 3, badRange, list),
                [],
                `range=${badRange} 应返回空数组`,
            );
        }
        // range = 0 是合法边界：仅与起点同位置的敌人可达（目标 (0,0) 距起点 0）
        assert.deepEqual(findChainTargets(0, 0, 3, 0, list), []);
        const same = enemy(3, 0, 0, 10);
        assert.deepEqual(findChainTargets(0, 0, 3, 0, [same, ...list]).map((r) => r.enemy.id), [3]);
    });

    it('非法 maxTargets / 起点坐标（NaN / Infinity）返回空数组', () => {
        const list = [enemy(1, 10, 0, 10)];
        assert.deepEqual(findChainTargets(0, 0, NaN, 180, list), []);
        assert.deepEqual(findChainTargets(0, 0, Infinity, 180, list), []);
        assert.deepEqual(findChainTargets(NaN, 0, 3, 180, list), []);
        assert.deepEqual(findChainTargets(0, Infinity, 3, 180, list), []);
    });

    it('不重复选择同一个敌人，并排除 excludeIds / 死亡敌人', () => {
        const list: CollisionEnemy[] = [
            enemy(1, 10, 0, 10), // 被排除（主目标）
            enemy(2, 20, 0, 10),
            enemy(3, 30, 0, 10, false), // 死亡
            enemy(4, 40, 0, 10),
        ];
        const result = findChainTargets(0, 0, 5, 180, list, new Set([1]));
        assert.deepEqual(result.map((r) => r.enemy.id), [2, 4]);
        // 用数组形式的 excludeIds
        const result2 = findChainTargets(0, 0, 5, 180, list, [1, 2]);
        assert.deepEqual(result2.map((r) => r.enemy.id), [4]);
    });

    it('距离相同时按列表顺序确定性优先', () => {
        const a = enemy(1, 50, 0, 10);
        const b = enemy(2, -50, 0, 10);
        const c = enemy(3, 0, 50, 10);
        const result = findChainTargets(0, 0, 1, 180, [a, b, c]);
        assert.deepEqual(result.map((r) => r.enemy.id), [1]);
        const result2 = findChainTargets(0, 0, 1, 180, [c, b, a]);
        assert.deepEqual(result2.map((r) => r.enemy.id), [3]);
    });

    it('maxTargets 小于可用目标数时只返回 maxTargets 个，且不修改传入列表', () => {
        const list = [enemy(1, 10, 0, 10), enemy(2, 20, 0, 10), enemy(3, 30, 0, 10)];
        const snapshot = JSON.stringify(list);
        const result = findChainTargets(0, 0, 2, 180, list);
        assert.deepEqual(result.map((r) => r.enemy.id), [1, 2]);
        assert.equal(JSON.stringify(list), snapshot, '不应修改传入的敌人列表');
    });
});
