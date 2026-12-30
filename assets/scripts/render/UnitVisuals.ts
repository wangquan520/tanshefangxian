/**
 * UnitVisuals —— 战斗单位共用的程序化视觉辅助（阴影、能量环等）
 *
 * 只创建渲染节点，不参与移动、碰撞、反射或对象池逻辑。
 */

import { Color, Graphics, Node } from 'cc';
import { createGraphicsNode } from '../ui/uiWidgets';

/**
 * 创建双层椭圆落地阴影：外层模拟环境漫反射，内层模拟接触 AO。
 * 仅绘制视觉，不参与碰撞、移动、对象池或敌人死亡缩放。
 */
export function createGroundShadow(
    parent: Node,
    name: string,
    x: number,
    y: number,
    radiusX: number,
    radiusY: number,
    alpha = 125,
): Graphics {
    const shadow = createGraphicsNode(name, parent, radiusX * 2.4, radiusY * 2.4, x, y);

    shadow.fillColor = new Color(0, 5, 14, Math.round(alpha * 0.34));
    shadow.ellipse(0, radiusY * 0.18, radiusX * 1.22, radiusY * 1.34);
    shadow.fill();

    shadow.fillColor = new Color(0, 4, 12, alpha);
    shadow.ellipse(0, 0, radiusX, radiusY);
    shadow.fill();

    return shadow;
}
