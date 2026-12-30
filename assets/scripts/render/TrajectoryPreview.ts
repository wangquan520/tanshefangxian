/**
 * TrajectoryPreview —— 炮子弹道预测线渲染
 *
 * 只复用一个 Graphics 节点：每次角度变化时 clear() 后重绘，不创建/销毁节点。
 * 未反射段使用冰蓝细线，反射后段使用亮蓝细线，反射点用多层小圆点表现能量光点。
 * 停止旋转后先短暂保留，再通过 UIOpacity 平滑淡出。
 */

import { _decorator, Color, Component, Graphics, UIOpacity } from 'cc';
import type { PredictedTrajectory, PredictVec2 } from '../battle/BallisticPredictor';

const { ccclass } = _decorator;

const HOLD_SECONDS = 1.15;
const FADE_SECONDS = 0.42;
const UNREFLECTED_COLOR = new Color(174, 238, 255, 145);
const REFLECTED_COLOR = new Color(69, 178, 255, 190);

@ccclass('TrajectoryPreview')
export class TrajectoryPreview extends Component {
    private graphics: Graphics | null = null;
    private opacity: UIOpacity | null = null;
    private visible = false;
    private holdTimer = 0;
    private fadeTimer = 0;
    private lastSignature = '';

    /** 初始化复用的 Graphics / UIOpacity（节点由 GameManager 创建） */
    setup(): void {
        this.graphics = this.node.getComponent(Graphics) ?? this.node.addComponent(Graphics);
        this.opacity = this.node.getComponent(UIOpacity) ?? this.node.addComponent(UIOpacity);
        this.opacity.opacity = 0;
        this.node.active = false;
        this.graphics.clear();
    }

    /** 玩家点击/拖动/滚轮改变镜面角度时调用：保持显示并重置淡出计时 */
    notifyInteraction(): void {
        this.visible = true;
        this.holdTimer = HOLD_SECONDS;
        this.fadeTimer = FADE_SECONDS;
        this.node.active = true;
        if (this.opacity) {
            this.opacity.opacity = 255;
        }
    }

    /** 当前是否处于显示/淡出生命周期内 */
    isActive(): boolean {
        return this.visible;
    }

    /** 立即隐藏（切场景、结算、离开战斗等） */
    hide(): void {
        this.visible = false;
        this.holdTimer = 0;
        this.fadeTimer = 0;
        this.lastSignature = '';
        if (this.opacity) {
            this.opacity.opacity = 0;
        }
        this.node.active = false;
        this.graphics?.clear();
    }

    /**
     * 绘制最新预测轨迹。相同几何签名不重复 clear/重绘，避免拖动时每帧无效绘制。
     */
    render(path: PredictedTrajectory | null, signature: string): void {
        if (!this.visible || !this.graphics || !this.opacity) {
            return;
        }
        if (!path || !path.valid) {
            return;
        }
        if (signature === this.lastSignature && this.node.active) {
            return;
        }
        this.lastSignature = signature;
        this.drawPath(path);
    }

    update(dt: number): void {
        if (!this.visible || !this.opacity) {
            return;
        }
        const step = Number.isFinite(dt) && dt > 0 ? dt : 0;

        if (this.holdTimer > 0) {
            this.holdTimer = Math.max(0, this.holdTimer - step);
            this.opacity.opacity = 255;
            return;
        }

        if (this.fadeTimer > 0) {
            this.fadeTimer = Math.max(0, this.fadeTimer - step);
            const progress = this.fadeTimer / FADE_SECONDS;
            this.opacity.opacity = Math.round(255 * progress);
            if (this.fadeTimer <= 0) {
                this.hide();
            }
        }
    }

    private drawPolyline(points: readonly PredictVec2[], color: Color, lineWidth: number): void {
        const g = this.graphics;
        if (!g || points.length < 2) {
            return;
        }
        g.strokeColor = color;
        g.lineWidth = lineWidth;
        g.moveTo(points[0].x, points[0].y);
        for (let i = 1; i < points.length; i++) {
            g.lineTo(points[i].x, points[i].y);
        }
        g.stroke();
    }

    private drawPath(path: PredictedTrajectory): void {
        const g = this.graphics;
        if (!g) {
            return;
        }
        g.clear();

        // 未反射段：冰蓝细线。
        this.drawPolyline(path.initialPath, UNREFLECTED_COLOR, 2);

        // 首次反射后的所有段落：亮蓝细线。
        if (path.reflectedPath.length >= 2) {
            this.drawPolyline(path.reflectedPath, REFLECTED_COLOR, 2.4);
        }

        // 反射能量点：外层弱光晕 + 中层能量色 + 高亮核心。
        for (const hit of path.reflections) {
            g.fillColor = new Color(64, 169, 255, 42);
            g.circle(hit.x, hit.y, 9);
            g.fill();

            g.fillColor = new Color(116, 220, 255, 150);
            g.circle(hit.x, hit.y, 5.2);
            g.fill();

            g.fillColor = new Color(236, 252, 255, 230);
            g.circle(hit.x, hit.y, 2.1);
            g.fill();
        }
    }
}
