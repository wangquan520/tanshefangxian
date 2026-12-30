/**
 * Mirror —— 反射镜渲染组件（Cocos 组件层，挂在运行时创建的 Mirror 节点上）
 *
 * 职责（与 BattleSimulation 的状态严格分离）：
 *  - 纯展示：位置、旋转角度、贴图/程序化占位与 BattleSimulation.getRenderState().mirrors 同步；
 *  - 视觉反馈：点击旋转时 flash() 触发短促缩放 + 光圈闪烁（手动缓动，不依赖 tween 类型）；
 *  - 触摸命中与旋转由 GameManager 统一处理（GameManager 用 sim.getMirrorShapes() 判定点击，
 *    调用 sim.rotateMirror(...) 后本组件的 sync() 被下一帧渲染刷新）。
 *
 * 坐标系约定：
 *  - 仿真角度 angleDeg 为「逆时针为正」（长边与 +x 轴夹角）；
 *  - Cocos Creator 3.x 的 Node.angle 在 2D 下同为「逆时针为正」（标准右手系绕 +Z），因此直接 node.angle = angleDeg；
 *    仿真 rotateMirror(15) 使 angleDeg 减 15（顺时针），node.angle = angleDeg 在 Cocos 中即视觉顺时针 15°；
 *  - 贴图 mirror_normal / mirror_blue / mirror_purple 为水平椭圆（长边沿 +x / 水平放置），以画布中心为旋转中心；
 *    旋转 135° 后视觉长轴沿 135° 线族（左上-右下），与仿真反射面一致，无需额外补偿。
 */

import { _decorator, Color, Component, Graphics, Node, Sprite, SpriteFrame, UITransform, UIOpacity } from 'cc';
import { Layers } from 'cc';
import type { MirrorKind } from '../core/ConfigManager';
import type { MirrorPlacement } from './BattlefieldConfig';
import { MIRROR_DISPLAY_SIZE, ccwDegToNodeAngle, mirrorTextureName } from '../core/BattleViewHelpers';
import { clearChildren } from '../ui/uiWidgets';
import { createGroundShadow } from '../render/UnitVisuals';
import type { AssetProvider } from '../core/AssetProvider';

const { ccclass } = _decorator;

/** 镜面类型 → 占位/边框颜色 */
function kindColor(kind: MirrorKind | undefined): Color {
    if (kind === '强化') {
        return new Color(255, 200, 70, 255);
    }
    if (kind === '分裂') {
        return new Color(170, 100, 255, 255);
    }
    return new Color(90, 190, 255, 255);
}

/** 点击反馈持续时间（秒） */
const FLASH_DURATION = 0.2;
/** 点击反馈最大放大倍数 */
const FLASH_SCALE = 1.14;

@ccclass('Mirror')
export class Mirror extends Component {
    /** 镜面索引（与 sim.getMirrorShapes() 下标一致） */
    mirrorIndex = 0;
    /** 当前镜面类型 */
    kind: MirrorKind = '普通';

    private placement: MirrorPlacement = { x: 0, y: 0, angleDeg: 0, kind: '普通' };
    private sprite: Sprite | null = null;
    private fallback: Graphics | null = null;
    private glow: Graphics | null = null;
    private glowOpacity: UIOpacity | null = null;
    private groundShadow: Graphics | null = null;
    private ripple: Graphics | null = null;
    private rippleOpacity: UIOpacity | null = null;
    private flashTimer = 0;
    private bounceTimer = 0;
    private currentTexture = '';
    private assetProviderRef: AssetProvider | null = null;
    private hasSpriteFrame = false;

    /**
     * 初始化节点结构与显示尺寸（由 GameManager 在创建节点后立即调用一次）。
     * @param index 镜面索引
     * @param placement 初始摆放
     * @param provider 资源提供者（可为 null；为 null 或取不到贴图时走 Graphics 占位）
     */
    setup(index: number, placement: MirrorPlacement, provider: AssetProvider | null): void {
        this.mirrorIndex = index;
        this.assetProviderRef = provider;
        this.placement = { ...placement };
        this.kind = placement.kind ?? '普通';
        this.currentTexture = '';
        this.hasSpriteFrame = false;
        this.flashTimer = 0;
        this.bounceTimer = 0;
        // m1：若在 flash 动画途中重新 setup，需复位缩放，避免残留放大比例
        this.node.setScale(1, 1, 1);
        this.groundShadow?.node.destroy();
        this.groundShadow = null;

        // 可重复调用（预加载完成后会重新 setup 以刷新贴图）：先清空旧子节点
        clearChildren(this.node);

        const node = this.node;
        node.layer = Layers.Enum.UI_2D;
        if (node.parent) {
            this.groundShadow = createGroundShadow(node.parent, 'MirrorGroundShadow', 0, 0, 54, 18, 135);
            this.groundShadow.node.setSiblingIndex(0);
        }
        const ui = node.getComponent(UITransform) ?? node.addComponent(UITransform);
        ui.setAnchorPoint(0.5, 0.5);
        ui.setContentSize(MIRROR_DISPLAY_SIZE, MIRROR_DISPLAY_SIZE);

        // 1) 贴图精灵（有贴图时显示）
        const spriteNode = new Node('MirrorSprite');
        spriteNode.layer = Layers.Enum.UI_2D;
        spriteNode.setParent(node);
        const sUi = spriteNode.addComponent(UITransform);
        sUi.setAnchorPoint(0.5, 0.5);
        sUi.setContentSize(MIRROR_DISPLAY_SIZE, MIRROR_DISPLAY_SIZE);
        const sprite = spriteNode.addComponent(Sprite);
        sprite.sizeMode = Sprite.SizeMode.CUSTOM;
        sprite.trim = false;
        this.sprite = sprite;

        // 2) 程序化占位（无贴图时显示：圆形底座 + 镜面条）
        const fbNode = new Node('MirrorFallback');
        fbNode.layer = Layers.Enum.UI_2D;
        fbNode.setParent(node);
        const fUi = fbNode.addComponent(UITransform);
        fUi.setAnchorPoint(0.5, 0.5);
        fUi.setContentSize(MIRROR_DISPLAY_SIZE, MIRROR_DISPLAY_SIZE);
        this.fallback = fbNode.addComponent(Graphics);

        // 3) 点击反馈光圈（置于最上层，默认完全透明）
        const glowNode = new Node('MirrorGlow');
        glowNode.layer = Layers.Enum.UI_2D;
        glowNode.setParent(node);
        const gUi = glowNode.addComponent(UITransform);
        gUi.setAnchorPoint(0.5, 0.5);
        gUi.setContentSize(MIRROR_DISPLAY_SIZE, MIRROR_DISPLAY_SIZE);
        this.glow = glowNode.addComponent(Graphics);
        this.glowOpacity = glowNode.addComponent(UIOpacity);
        this.glowOpacity.opacity = 0;

        const rippleNode = new Node('MirrorBounceRipple');
        rippleNode.layer = Layers.Enum.UI_2D;
        rippleNode.setParent(node);
        const rippleUi = rippleNode.addComponent(UITransform);
        rippleUi.setAnchorPoint(0.5, 0.5);
        rippleUi.setContentSize(MIRROR_DISPLAY_SIZE, MIRROR_DISPLAY_SIZE);
        this.ripple = rippleNode.addComponent(Graphics);
        this.rippleOpacity = rippleNode.addComponent(UIOpacity);
        this.rippleOpacity.opacity = 0;
        rippleNode.active = false;

        this.applyTexture();
        this.applyTransform();
        this.applyFallback();
    }

    /** 每帧渲染前由 GameManager 调用：同步位置 / 角度 / 类型（以及贴图） */
    sync(placement: MirrorPlacement): void {
        const newKind = placement.kind ?? this.kind;
        const kindChanged = newKind !== this.kind;
        this.placement = { ...placement };
        this.kind = newKind;
        this.applyTransform();
        if (kindChanged) {
            this.applyTexture();
            this.applyFallback();
        }
    }

    /** 当前仿真角度（度，逆时针为正） */
    getAngleDeg(): number {
        return this.placement.angleDeg;
    }

    /** 点击旋转后的短促视觉反馈：缩放脉冲 + 光圈淡出 */
    flash(): void {
        this.flashTimer = FLASH_DURATION;
        this.node.setScale(FLASH_SCALE, FLASH_SCALE, 1);
        if (this.glowOpacity) {
            this.glowOpacity.opacity = 255;
        }
    }

    /** 子弹实际命中镜面时的能量波纹；与旋转反馈分开，避免覆盖点击脉冲。 */
    playBounce(): void {
        this.bounceTimer = 0.28;
        if (this.rippleOpacity) {
            this.rippleOpacity.opacity = 220;
        }
        if (this.ripple) {
            this.ripple.node.active = true;
            this.drawRipple(0);
        }
    }

    private drawRipple(progress: number): void {
        if (!this.ripple) {
            return;
        }
        const g = this.ripple;
        g.clear();
        const color = kindColor(this.kind);
        g.strokeColor = new Color(color.r, color.g, color.b, 230);
        g.lineWidth = 4 * (1 - progress) + 1;
        g.circle(0, 0, 42 + progress * 30);
        g.stroke();
    }

    update(dt: number): void {
        const step = Number.isFinite(dt) && dt > 0 ? dt : 0;

        if (this.bounceTimer > 0) {
            this.bounceTimer = Math.max(0, this.bounceTimer - step);
            const progress = 1 - this.bounceTimer / 0.28;
            this.drawRipple(progress);
            if (this.rippleOpacity) {
                this.rippleOpacity.opacity = Math.round(220 * (1 - progress));
            }
            if (this.bounceTimer <= 0 && this.ripple) {
                this.ripple.node.active = false;
            }
        }

        if (this.flashTimer <= 0) {
            return;
        }
        this.flashTimer = Math.max(0, this.flashTimer - step);
        // 线性收回到 1（手动缓动，避免依赖 tween 的运行时类型）
        const t = 1 - this.flashTimer / FLASH_DURATION; // 0→1
        const ease = 1 - (1 - t) * (1 - t);
        const scale = FLASH_SCALE + (1 - FLASH_SCALE) * ease;
        this.node.setScale(scale, scale, 1);
        if (this.glowOpacity) {
            this.glowOpacity.opacity = Math.round(255 * (1 - ease));
        }
        if (this.flashTimer <= 0) {
            this.node.setScale(1, 1, 1);
            if (this.glowOpacity) {
                this.glowOpacity.opacity = 0;
            }
        }
    }

    /** 应用位置与角度（仿真 CCW 度 → Cocos 3.x node.angle，逆时针为正，直接赋值不取负） */
    private applyTransform(): void {
        this.node.setPosition(this.placement.x, this.placement.y, 0);
        this.node.angle = ccwDegToNodeAngle(this.placement.angleDeg);
        this.groundShadow?.node.setPosition(this.placement.x, this.placement.y - 40, 0);
    }

    /** 加载/切换贴图；加载不到则隐藏 Sprite，使用 Graphics 占位 */
    private applyTexture(): void {
        if (!this.sprite) {
            return;
        }
        const name = mirrorTextureName(this.kind);
        if (name === this.currentTexture && this.hasSpriteFrame) {
            return;
        }
        this.currentTexture = name;
        const provider = this.assetProviderRef;
        const sf: SpriteFrame | null = provider ? provider.getSpriteFrame(name) : null;
        this.hasSpriteFrame = !!sf;
        this.sprite.spriteFrame = sf;
        this.sprite.node.active = !!sf;
        if (this.fallback) {
            this.fallback.node.active = !sf;
        }
    }

    /** 绘制程序化占位（圆形底座 + 镜面条 + 中心轴盖） */
    private applyFallback(): void {
        const g = this.fallback;
        if (!g) {
            return;
        }
        const c = kindColor(this.kind);
        g.clear();
        // 底座
        g.fillColor = new Color(20, 46, 94, 255);
        g.circle(0, 0, 58);
        g.fill();
        g.strokeColor = new Color(96, 170, 236, 255);
        g.lineWidth = 3;
        g.circle(0, 0, 58);
        g.stroke();
        // 镜面条（长边沿 +x，与贴图一致，旋转由节点角度负责）
        g.fillColor = new Color(c.r, c.g, c.b, 255);
        g.roundRect(-62, -9, 124, 18, 8);
        g.fill();
        g.strokeColor = new Color(255, 255, 255, 220);
        g.lineWidth = 2;
        g.roundRect(-62, -9, 124, 18, 8);
        g.stroke();
        // 中心轴盖
        g.fillColor = new Color(240, 250, 255, 255);
        g.circle(0, 0, 9);
        g.fill();
        g.strokeColor = new Color(20, 46, 94, 255);
        g.lineWidth = 2;
        g.circle(0, 0, 9);
        g.stroke();

        // 点击反馈光圈
        if (this.glow) {
            const gc = kindColor(this.kind);
            this.glow.clear();
            this.glow.strokeColor = new Color(gc.r, gc.g, gc.b, 255);
            this.glow.lineWidth = 5;
            this.glow.circle(0, 0, 60);
            this.glow.stroke();
        }
    }
}
