/**
 * Tower —— 炮塔渲染组件（Cocos 组件层，挂在运行时创建的 Tower 节点上）
 *
 * 职责：
 *  - 展示炮塔：静态贴图 tower_basic；发射时播放 assets/animations 的 tower_fire（单次 4 帧 12fps）序列帧；
 *    若贴图加载不到，用 Graphics 程序化绘制占位；
 *  - 炮管朝向：节点 angle 与 battlefield.tower.angleDeg 同步（素材炮管沿 +x，与仿真 0° 一致；
 *    Cocos 3.x Node.angle 逆时针为正（与仿真一致）→ node.angle = angleDeg）；
 *  - 发射动作：GameManager 在收到 bulletFired 事件时调用 playFire() 播放 tower_fire 单次动画，
 *    播放完后自动回到静态待机贴图；
 *  - 不参与任何战斗逻辑。
 */

import { _decorator, Color, Component, Graphics, Node, Sprite, SpriteFrame, UITransform, UIOpacity } from 'cc';
import { Layers } from 'cc';
import type { TowerPlacement } from './BattlefieldConfig';
import { ANIM_SPECS, TOWER_DISPLAY_SIZE, ccwDegToNodeAngle } from '../core/BattleViewHelpers';
import { clearChildren } from '../ui/uiWidgets';
import { createGroundShadow } from '../render/UnitVisuals';
import type { AssetProvider } from '../core/AssetProvider';

const { ccclass } = _decorator;

@ccclass('Tower')
export class Tower extends Component {
    private placement: TowerPlacement = { x: 0, y: 0, angleDeg: 0, barrelLength: 40 };

    private sprite: Sprite | null = null;
    private fallback: Graphics | null = null;

    private fireFrames: SpriteFrame[] = [];
    private staticIdle: SpriteFrame | null = null;
    private groundShadow: Graphics | null = null;
    private halo: Graphics | null = null;
    private haloOpacity: UIOpacity | null = null;
    private haloTime = 0;

    /** 当前播放的动画类型：fire / none（使用静态贴图 tower_basic 或占位） */
    private mode: 'fire' | 'none' = 'none';
    private frameTimer = 0;
    private frameIndex = 0;

    /** 初始化节点结构（可重复调用：预加载完成后会重新 setup 以刷新贴图，先清空旧子节点） */
    setup(placement: TowerPlacement, provider: AssetProvider | null): void {
        this.placement = { ...placement };
        this.mode = 'none';
        this.frameTimer = 0;
        this.frameIndex = 0;
        this.recoilTimer = 0;
        this.fireFrames = [];
        this.staticIdle = null;
        this.haloTime = 0;
        this.node.setScale(1, 1, 1);
        this.groundShadow?.node.destroy();
        this.groundShadow = null;
        clearChildren(this.node);

        const node = this.node;
        node.layer = Layers.Enum.UI_2D;
        if (node.parent) {
            this.groundShadow = createGroundShadow(node.parent, 'TowerGroundShadow', 0, 0, 58, 20, 150);
            this.groundShadow.node.setSiblingIndex(0);
        }
        const ui = node.getComponent(UITransform) ?? node.addComponent(UITransform);
        ui.setAnchorPoint(0.5, 0.5);
        ui.setContentSize(TOWER_DISPLAY_SIZE, TOWER_DISPLAY_SIZE);

        const spriteNode = new Node('TowerSprite');
        spriteNode.layer = Layers.Enum.UI_2D;
        spriteNode.setParent(node);
        const sUi = spriteNode.addComponent(UITransform);
        sUi.setAnchorPoint(0.5, 0.5);
        sUi.setContentSize(TOWER_DISPLAY_SIZE, TOWER_DISPLAY_SIZE);
        const sprite = spriteNode.addComponent(Sprite);
        sprite.sizeMode = Sprite.SizeMode.CUSTOM;
        sprite.trim = false;
        this.sprite = sprite;

        const fbNode = new Node('TowerFallback');
        fbNode.layer = Layers.Enum.UI_2D;
        fbNode.setParent(node);
        const fUi = fbNode.addComponent(UITransform);
        fUi.setAnchorPoint(0.5, 0.5);
        fUi.setContentSize(TOWER_DISPLAY_SIZE, TOWER_DISPLAY_SIZE);
        this.fallback = fbNode.addComponent(Graphics);

        const haloNode = new Node('TowerEnergyHalo');
        haloNode.layer = Layers.Enum.UI_2D;
        haloNode.setParent(node);
        const haloUi = haloNode.addComponent(UITransform);
        haloUi.setAnchorPoint(0.5, 0.5);
        haloUi.setContentSize(128, 128);
        this.halo = haloNode.addComponent(Graphics);
        this.haloOpacity = haloNode.addComponent(UIOpacity);
        this.haloOpacity.opacity = 72;
        this.halo.fillColor = new Color(54, 169, 255, 24);
        this.halo.circle(0, 0, 54);
        this.halo.fill();
        this.halo.strokeColor = new Color(92, 205, 255, 120);
        this.halo.lineWidth = 3;
        this.halo.circle(0, 0, 54);
        this.halo.stroke();

        if (provider) {
            this.fireFrames = provider.getAnimFrames('tower_fire');
            this.staticIdle = provider.getSpriteFrame('tower_basic');
        }

        this.applyPlacement();
        this.startIdle();
    }

    /** 每帧渲染前由 GameManager 调用：同步位置与朝向 */
    sync(placement: TowerPlacement): void {
        this.placement = { ...placement };
        this.applyPlacement();
    }

    /** 发射时播放 tower_fire 单次序列帧；无序列帧时做一次轻微后坐缩放反馈 */
    playFire(): void {
        if (this.fireFrames.length > 0) {
            this.mode = 'fire';
            this.frameIndex = 0;
            this.frameTimer = 0;
            this.showFrame(this.fireFrames[0]);
            return;
        }
        // 回退：短暂缩放（手动缓动）
        this.recoilTimer = 0.12;
    }

    private recoilTimer = 0;

    update(dt: number): void {
        const step = Number.isFinite(dt) && dt > 0 ? dt : 0;

        if (this.recoilTimer > 0) {
            this.recoilTimer = Math.max(0, this.recoilTimer - step);
            const k = this.recoilTimer / 0.12; // 1→0
            const s = 1 - 0.05 * k;
            this.node.setScale(s, s, 1);
            if (this.recoilTimer <= 0) {
                this.node.setScale(1, 1, 1);
            }
        }

        this.haloTime += step;
        if (this.haloOpacity) {
            const pulse = 0.5 + 0.5 * Math.sin(this.haloTime * 3.2);
            this.haloOpacity.opacity = Math.round(54 + pulse * 42);
        }
        if (this.halo) {
            const haloScale = 0.96 + 0.05 * (0.5 + 0.5 * Math.sin(this.haloTime * 3.2));
            this.halo.node.setScale(haloScale, haloScale, 1);
        }

        if (this.mode === 'none' || step <= 0) {
            return;
        }
        const frames = this.fireFrames;
        const spec = ANIM_SPECS.tower_fire;
        if (frames.length === 0) {
            return;
        }
        this.frameTimer += step;
        const frameDuration = 1 / Math.max(1, spec.fps);
        while (this.frameTimer >= frameDuration) {
            this.frameTimer -= frameDuration;
            this.frameIndex++;
            if (this.frameIndex >= frames.length) {
                // 单次播放结束 → 回到静态待机贴图
                this.startIdle();
                return;
            }
            this.showFrame(frames[this.frameIndex]);
        }
    }

    /** 切回静态待机贴图 tower_basic（或 Graphics 占位） */
    private startIdle(): void {
        this.mode = 'none';
        this.frameIndex = 0;
        this.frameTimer = 0;
        if (this.staticIdle) {
            if (this.sprite) {
                this.sprite.spriteFrame = this.staticIdle;
                this.sprite.node.active = true;
            }
            if (this.fallback) {
                this.fallback.node.active = false;
            }
            return;
        }
        if (this.sprite) {
            this.sprite.spriteFrame = null;
            this.sprite.node.active = false;
        }
        if (this.fallback) {
            this.fallback.node.active = true;
            this.drawFallback();
        }
    }

    /** 显示一帧并隐藏占位 */
    private showFrame(frame: SpriteFrame): void {
        if (this.sprite) {
            this.sprite.spriteFrame = frame;
            this.sprite.node.active = true;
        }
        if (this.fallback) {
            this.fallback.node.active = false;
        }
    }

    private applyPlacement(): void {
        this.node.setPosition(this.placement.x, this.placement.y, 0);
        this.node.angle = ccwDegToNodeAngle(this.placement.angleDeg);
        this.groundShadow?.node.setPosition(this.placement.x, this.placement.y - 38, 0);
    }

    /** 程序化占位：圆形底座 + 朝 +x 的炮管（旋转由节点角度负责） */
    private drawFallback(): void {
        const g = this.fallback;
        if (!g) {
            return;
        }
        g.clear();
        // 底座
        g.fillColor = new Color(22, 54, 108, 255);
        g.circle(0, 0, 44);
        g.fill();
        g.strokeColor = new Color(110, 190, 245, 255);
        g.lineWidth = 3;
        g.circle(0, 0, 44);
        g.stroke();
        // 炮管（沿 +x）
        g.fillColor = new Color(140, 210, 250, 255);
        g.roundRect(0, -7, 46, 14, 5);
        g.fill();
        g.strokeColor = new Color(20, 46, 94, 255);
        g.lineWidth = 2;
        g.roundRect(0, -7, 46, 14, 5);
        g.stroke();
        // 中心轴承盖
        g.fillColor = new Color(235, 248, 255, 255);
        g.circle(0, 0, 14);
        g.fill();
        g.strokeColor = new Color(20, 46, 94, 255);
        g.lineWidth = 2;
        g.circle(0, 0, 14);
        g.stroke();
    }
}
