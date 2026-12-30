import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { predictBallisticPath } from '../assets/scripts/battle/BallisticPredictor';
import { BattleSimulation } from '../assets/scripts/battle/BattleSimulation';
import { EventBus } from '../assets/scripts/core/EventManager';
import { GameEvents } from '../assets/scripts/core/EventManager';
import { GameConfig } from '../assets/scripts/core/ConfigManager';

const MIRROR = {
    cx: 0,
    cy: 0,
    angleRad: (135 * Math.PI) / 180,
    halfLength: 70,
    halfThickness: 4,
};

function baseOptions(overrides: Record<string, unknown> = {}) {
    return {
        startX: -320,
        startY: 0,
        angleRad: 0,
        speed: 600,
        radius: 5,
        mirrors: [MIRROR],
        width: 960,
        height: 640,
        offscreenMargin: 24,
        maxBounces: 3,
        maxLifeSec: 8,
        hitCooldownSec: 0.08,
        ...overrides,
    };
}

describe('BallisticPredictor', () => {
    it('默认 135° 镜面把水平子弹反射为向下轨迹', () => {
        const path = predictBallisticPath(baseOptions());
        assert.equal(path.valid, true);
        assert.equal(path.reflections.length, 1);
        assert.equal(path.reflectedPath.length >= 2, true);
        assert.ok(path.end.y < -250, `反射后应到达下方边界，实际 y=${path.end.y}`);
        assert.ok(Math.abs(path.end.x) < 40, `默认弹道应接近 x=0，实际 x=${path.end.x}`);
        assert.equal(path.endReason, 'boundary');
    });

    it('镜面角度变化时，反射方向同步变化', () => {
        const left = predictBallisticPath(
            baseOptions({
                mirrors: [{ ...MIRROR, angleRad: (120 * Math.PI) / 180 }],
            }),
        );
        const right = predictBallisticPath(
            baseOptions({
                mirrors: [{ ...MIRROR, angleRad: (150 * Math.PI) / 180 }],
            }),
        );

        assert.ok(left.end.x < 0, `120° 应向左下反射，实际 x=${left.end.x}`);
        assert.ok(right.end.x > 0, `150° 应向右下反射，实际 x=${right.end.x}`);
        assert.notEqual(left.end.x, right.end.x);
    });

    it('支持多面镜子连续反弹', () => {
        const path = predictBallisticPath(
            baseOptions({
                mirrors: [
                    MIRROR,
                    {
                        cx: 0,
                        cy: -220,
                        angleRad: (45 * Math.PI) / 180,
                        halfLength: 70,
                        halfThickness: 4,
                    },
                ],
                maxBounces: 3,
            }),
        );

        assert.ok(path.reflections.length >= 2, `应至少发生两次反射，实际 ${path.reflections.length}`);
        assert.equal(path.reflections[0].mirrorIndex, 0);
        assert.equal(path.reflections[1].mirrorIndex, 1);
    });

    it('没有镜子时在扩展战场边界停止', () => {
        const path = predictBallisticPath(baseOptions({ mirrors: [] }));
        assert.equal(path.reflections.length, 0);
        assert.equal(path.endReason, 'boundary');
        assert.ok(Math.abs(path.end.x - 504) < 1, `边界 x 应为 504，实际 ${path.end.x}`);
    });

    it('遇到静态墙体时在墙体接触点停止', () => {
        const path = predictBallisticPath(
            baseOptions({
                mirrors: [],
                walls: [{ x: 220, y: 0, width: 40, height: 40 }],
            }),
        );

        assert.equal(path.endReason, 'wall');
        assert.ok(Math.abs(path.end.x - 200) < 1, `墙体左边缘加子弹半径应为 200，实际 ${path.end.x}`);
        assert.equal(path.reflectedPath.length, 0);
    });

    it('非法输入返回 invalid，不抛出异常', () => {
        const path = predictBallisticPath(baseOptions({ speed: 0 }));
        assert.equal(path.valid, false);
        assert.equal(path.endReason, 'none');
    });

    for (const angleDeg of [120, 105, 90]) {
        it(`${angleDeg}° 预测首次反射接触点与实际子弹推进基本重合`, () => {
            const bus = new EventBus<GameEvents>();
            let reflectedAt = -1;
            let actualX = 0;
            let actualY = 0;
            bus.on('bulletReflected', () => {
                reflectedAt = 1;
            });

            const sim = new BattleSimulation({
                level: 1,
                derived: { attack: 10, fireInterval: 0.8, life: 5 },
                bus,
            });
            sim.setMirrorAngle(angleDeg, 0);

            for (let i = 0; i < 240 && reflectedAt < 0; i++) {
                sim.update(0.016);
                const bullets = sim.getRenderState().bullets;
                if (bullets.length > 0) {
                    actualX = bullets[0].x;
                    actualY = bullets[0].y;
                }
            }

            assert.equal(reflectedAt, 1, `${angleDeg}° 实际子弹应触发反射`);
            const prediction = sim.predictNextTrajectory();
            assert.ok(prediction);
            const contact = prediction!.reflections[0];
            assert.ok(contact, `${angleDeg}° 预测应包含首次反射点`);
            // 一帧子步位移和反射后推出距离合计应在约 24px 内。
            const distance = Math.hypot(actualX - contact.x, actualY - contact.y);
            assert.ok(
                distance < 24,
                `${angleDeg}° 实际反射位置与预测接触点偏差过大：distance=${distance}, actual=(${actualX},${actualY}), contact=(${contact.x},${contact.y})`,
            );
        });
    }

    it('子弹半径配置有效', () => {
        assert.ok(GameConfig.bullet.radius > 0);
    });
});
