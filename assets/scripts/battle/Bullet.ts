/**
 * Bullet —— 子弹渲染组件（对象池成员，Cocos 组件层）
 *
 * 职责：
 *  - 由 GameManager 通过 ObjectPool<Bullet> 复用：bind(id) 后每帧调用 setRenderState(BulletState)
 *    更新位置、朝向、贴图；
 *  - 朝向：素材 bullet_normal/critical/split.png 头朝 +x（PCA 方向 0°）；Cocos 3.x Node.angle 逆时针为正，
 *    节点 angle = atan2(vy,vx) 转度（向右 0°，向上 +90°）；
 *  - 贴图选择：暴击 → bullet_critical（金色），分裂 → bullet_split（紫色），其余 → bullet_normal；
 *    贴图缺失时隐藏 Sprite，使用 Graphics 绘制彩色圆点（金色/紫色/蓝色）；
 *  - 反弹闪光：子弹撞镜反弹瞬间播放 mirror_bounce（4 帧 12fps 单次）序列帧，缺素材时回退 effect_ice_burst 单帧；
 *    新素材无 bullet_trail 拖尾序列帧，保留 BulletTrail 子节点结构但不显示（后续补拖尾素材即可接入）；
 *  - 回收到对象池时 hide() 隐藏节点。
 *  - 不参与任何碰撞/移动逻辑。
 */

import { _decorator, Color, Component, Graphics, Node, Sprite, SpriteFrame, UITransform } from 'cc';
import { Layers } from 'cc';
import type { BulletState } from './BattleSimulation';
import { BULLET_DISPLAY_SIZE, angleRadToNodeAngle, bulletTextureName } from '../core/BattleViewHelpers';
import type { AssetProvider } from '../core/AssetProvider';

const { ccclass } = _decorator;

@ccclass('Bullet')
export class Bullet extends Component {
    /** 绑定的仿真子弹 id（0 表示未绑定） */
    bulletId = 0;

    private sprite: Sprite | null = null;
    private fallback: Graphics | null = null;
    private trailSprite: Sprite | null = null;
    private trailLine: Graphics | null = null;
    private bounceSprite: Sprite | null = null;
    private provider: AssetProvider | null = null;
    private currentTexture = '';
    private hasSpriteFrame = false;
    private fallbackColorKey = '';
    private initialized = false;
    /** 最近一次渲染状态（用于 provider 就绪后重绘） */
    private lastState: BulletState | null = null;

    /** 拖尾序列帧（新素材暂无 bullet_trail，保留接入点）与反弹闪光帧（mirror_bounce，单次 4 帧 12fps） */
    private trailFrames: SpriteFrame[] = [];
    private bounceFrames: SpriteFrame[] = [];
    private trailFrameIndex = 0;
    private trailFrameTimer = 0;
    private bounceElapsed = -1;
    private lastSeenBounceAt = -Infinity;
    private readonly bounceDuration = 0.2;

    /** 初始化节点结构（对象池 create 时调用一次） */
    init(provider: AssetProvider | null): void {
        if (this.initialized) {
            this.provider = provider;
            return;
        }
        this.initialized = true;
        this.provider = provider;

        const node = this.node;
        node.layer = Layers.Enum.UI_2D;
        const ui = node.getComponent(UITransform) ?? node.addComponent(UITransform);
        ui.setAnchorPoint(0.5, 0.5);
        ui.setContentSize(BULLET_DISPLAY_SIZE, BULLET_DISPLAY_SIZE);

        const spriteNode = new Node('BulletSprite');
        spriteNode.layer = Layers.Enum.UI_2D;
        spriteNode.setParent(node);
        const sUi = spriteNode.addComponent(UITransform);
        sUi.setAnchorPoint(0.5, 0.5);
        sUi.setContentSize(BULLET_DISPLAY_SIZE, BULLET_DISPLAY_SIZE);
        const sprite = spriteNode.addComponent(Sprite);
        sprite.sizeMode = Sprite.SizeMode.CUSTOM;
        sprite.trim = false;
        this.sprite = sprite;

        const fbNode = new Node('BulletFallback');
        fbNode.layer = Layers.Enum.UI_2D;
        fbNode.setParent(node);
        const fUi = fbNode.addComponent(UITransform);
        fUi.setAnchorPoint(0.5, 0.5);
        fUi.setContentSize(BULLET_DISPLAY_SIZE, BULLET_DISPLAY_SIZE);
        this.fallback = fbNode.addComponent(Graphics);

        // 拖尾（位于子弹后方，跟随节点旋转；默认隐藏，素材加载后显示）
        const trailNode = new Node('BulletTrail');
        trailNode.layer = Layers.Enum.UI_2D;
        trailNode.setParent(node);
        const tUi = trailNode.addComponent(UITransform);
        tUi.setAnchorPoint(0.5, 0.5);
        tUi.setContentSize(BULLET_DISPLAY_SIZE + 10, BULLET_DISPLAY_SIZE + 10);
        trailNode.setPosition(-16, 0, 0);
        const trailSprite = trailNode.addComponent(Sprite);
        trailSprite.sizeMode = Sprite.SizeMode.CUSTOM;
        trailSprite.trim = false;
        trailNode.active = false;
        this.trailSprite = trailSprite;

        // 无拖尾序列帧时的程序化能量拖尾（随子弹节点旋转，始终位于子弹后方）
        const trailLineNode = new Node('BulletEnergyTrail');
        trailLineNode.layer = Layers.Enum.UI_2D;
        trailLineNode.setParent(node);
        const trailUi = trailLineNode.addComponent(UITransform);
        trailUi.setAnchorPoint(0.5, 0.5);
        trailUi.setContentSize(BULLET_DISPLAY_SIZE + 24, BULLET_DISPLAY_SIZE + 10);
        this.trailLine = trailLineNode.addComponent(Graphics);
        trailLineNode.active = false;

        // 反弹闪光（子弹撞镜反弹瞬间的短促闪光；默认隐藏）
        const bounceNode = new Node('BulletBounceFlash');
        bounceNode.layer = Layers.Enum.UI_2D;
        bounceNode.setParent(node);
        const bUi = bounceNode.addComponent(UITransform);
        bUi.setAnchorPoint(0.5, 0.5);
        bUi.setContentSize(BULLET_DISPLAY_SIZE + 18, BULLET_DISPLAY_SIZE + 18);
        const bounceSprite = bounceNode.addComponent(Sprite);
        bounceSprite.sizeMode = Sprite.SizeMode.CUSTOM;
        bounceSprite.trim = false;
        bounceNode.active = false;
        this.bounceSprite = bounceSprite;

        this.loadAnimFrames(provider);
    }

    /** 从 provider 读取拖尾/反弹序列帧（素材加载完成前的 preload 回调后由 refreshProvider 再次读取） */
    private loadAnimFrames(provider: AssetProvider | null): void {
        // 新素材包未提供 bullet_trail，保留空数组接入点（trailSprite 默认隐藏）
        this.trailFrames = provider ? provider.getAnimFrames('bullet_trail') : [];
        // 反弹闪光改用镜面反弹序列帧 mirror_bounce（4 帧 12fps）
        this.bounceFrames = provider ? provider.getAnimFrames('mirror_bounce') : [];
    }

    /** 从对象池取出时绑定仿真子弹 id，并清空贴图缓存（M1：确保复用后重新按 provider 解析贴图） */
    bind(id: number): void {
        this.bulletId = id;
        this.node.active = true;
        this.node.setScale(1, 1, 1);
        this.currentTexture = '';
        this.hasSpriteFrame = false;
        this.fallbackColorKey = '';
        this.lastState = null;
        this.bounceElapsed = -1;
        this.lastSeenBounceAt = -Infinity;
        // 按 id 错开拖尾起始帧，避免多颗子弹拖尾完全同步
        this.trailFrameIndex = Math.abs(Math.floor(id * 3)) % Math.max(1, this.trailFrames.length || 1);
        this.trailFrameTimer = 0;
        if (this.bounceSprite) {
            this.bounceSprite.node.active = false;
        }
        if (this.trailSprite) {
            this.trailSprite.node.active = this.trailFrames.length > 0;
            if (this.trailFrames.length > 0) {
                this.trailSprite.spriteFrame = this.trailFrames[this.trailFrameIndex % this.trailFrames.length];
            }
        }
        if (this.trailLine) {
            this.trailLine.node.active = true;
            this.drawEnergyTrail({ isCrit: false, isSplit: false });
        }
    }

    /** 回收到对象池时隐藏 */
    hide(): void {
        this.bulletId = 0;
        this.node.active = false;
        this.lastState = null;
        this.bounceElapsed = -1;
        this.lastSeenBounceAt = -Infinity;
        if (this.bounceSprite) {
            this.bounceSprite.node.active = false;
        }
        if (this.trailSprite) {
            this.trailSprite.node.active = false;
        }
        if (this.trailLine) {
            this.trailLine.node.active = false;
            this.trailLine.clear();
        }
    }

    /**
     * M1：资源预加载完成后刷新 provider 并清空缓存（GameManager.refreshBattleTextures 对池内全部实例调用）。
     * 若之前已渲染过，立即重绘一次以切换为贴图（或保持占位）。
     */
    refreshProvider(provider: AssetProvider | null): void {
        this.provider = provider;
        this.currentTexture = '';
        this.hasSpriteFrame = false;
        this.fallbackColorKey = '';
        this.loadAnimFrames(provider);
        if (this.trailSprite) {
            this.trailSprite.node.active = this.trailFrames.length > 0 && this.bulletId > 0;
            if (this.trailFrames.length > 0) {
                this.trailSprite.spriteFrame = this.trailFrames[this.trailFrameIndex % this.trailFrames.length];
            }
        }
        if (this.lastState) {
            this.applyVisual(this.lastState);
        }
    }

    /** 每帧渲染刷新：位置、角度、贴图；检测新的反弹事件触发反弹闪光 */
    setRenderState(state: BulletState): void {
        this.lastState = state;
        this.node.setPosition(state.x, state.y, 0);
        this.node.angle = angleRadToNodeAngle(Math.atan2(state.vy, state.vx));
        this.applyVisual(state);
        this.drawEnergyTrail(state);
        // 反弹瞬间（lastBounceAt 变化）→ 播放一次反弹闪光（mirror_bounce 序列帧 + 缩放脉冲）
        if (state.lastBounceAt !== this.lastSeenBounceAt) {
            this.lastSeenBounceAt = state.lastBounceAt;
            if (Number.isFinite(state.lastBounceAt) && this.bounceSprite) {
                this.bounceElapsed = 0;
                const frames = this.bounceFrames;
                const sf = frames.length > 0 ? frames[0] : this.provider ? this.provider.getSpriteFrame('effect_ice_burst') : null;
                if (sf) {
                    this.bounceSprite.spriteFrame = sf;
                    this.bounceSprite.node.active = true;
                    this.bounceSprite.node.setScale(0.7, 0.7, 1);
                }
            }
        }
    }

    /** 每帧推进拖尾帧（16fps 循环，若有素材）与反弹闪光（0.2s 单次，淡出后隐藏） */
    update(dt: number): void {
        const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
        if (step <= 0 || !this.node.active) {
            return;
        }
        // 拖尾帧循环（新素材暂无 bullet_trail，trailFrames 为空时跳过）
        if (this.trailFrames.length > 0 && this.trailSprite && this.trailSprite.node.active) {
            this.trailFrameTimer += step;
            const fd = 1 / 16;
            while (this.trailFrameTimer >= fd) {
                this.trailFrameTimer -= fd;
                this.trailFrameIndex = (this.trailFrameIndex + 1) % this.trailFrames.length;
                this.trailSprite.spriteFrame = this.trailFrames[this.trailFrameIndex];
            }
        }
        // 反弹闪光
        if (this.bounceElapsed >= 0 && this.bounceSprite) {
            this.bounceElapsed += step;
            const t = Math.min(1, this.bounceElapsed / this.bounceDuration);
            // 序列帧推进（mirror_bounce 共 4 帧，按 0.2s 时长比例播完）
            if (this.bounceFrames.length > 0) {
                const idx = Math.min(this.bounceFrames.length - 1, Math.floor(t * this.bounceFrames.length));
                this.bounceSprite.spriteFrame = this.bounceFrames[idx];
            }
            const s = 0.7 + 0.8 * t;
            this.bounceSprite.node.setScale(s, s, 1);
            this.bounceSprite.color = new Color(255, 255, 255, Math.round(255 * (1 - t)));
            if (this.bounceElapsed >= this.bounceDuration) {
                this.bounceElapsed = -1;
                this.bounceSprite.node.active = false;
                this.bounceSprite.color = new Color(255, 255, 255, 255);
            }
        }
    }

    private drawEnergyTrail(state: Pick<BulletState, 'isCrit' | 'isSplit'>): void {
        const g = this.trailLine;
        if (!g) {
            return;
        }
        g.clear();
        const rgb = state.isCrit
            ? { r: 255, g: 214, b: 92 }
            : state.isSplit
                ? { r: 205, g: 132, b: 255 }
                : { r: 104, g: 220, b: 255 };
        const segmentCount = 4;
        for (let i = 0; i < segmentCount; i += 1) {
            const alpha = Math.round(170 * (1 - i / segmentCount));
            g.strokeColor = new Color(rgb.r, rgb.g, rgb.b, alpha);
            g.lineWidth = Math.max(2, 7 - i * 1.35);
            g.moveTo(-7 - i * 6, 0);
            g.lineTo(-13 - i * 6, 0);
            g.stroke();
        }
    }

    private applyVisual(state: BulletState): void {
        const name = bulletTextureName(state);
        if (name !== this.currentTexture) {
            this.currentTexture = name;
            const sf: SpriteFrame | null = this.provider ? this.provider.getSpriteFrame(name) : null;
            this.hasSpriteFrame = !!sf;
            if (this.sprite) {
                this.sprite.spriteFrame = sf;
                this.sprite.node.active = !!sf;
            }
            if (this.fallback) {
                this.fallback.node.active = !sf;
            }
        }
        if (!this.hasSpriteFrame) {
            this.drawFallback(state);
        }
    }

    /** 程序化占位：按类型着色的圆点（不随节点旋转，节点角度由旋转子节点外的父节点统一处理） */
    private drawFallback(state: BulletState): void {
        const g = this.fallback;
        if (!g) {
            return;
        }
        const key = state.isCrit ? 'crit' : state.isSplit ? 'split' : 'normal';
        if (key === this.fallbackColorKey) {
            return;
        }
        this.fallbackColorKey = key;
        // 颜色：暴击金 / 分裂紫 / 普通蓝
        const color =
            key === 'crit'
                ? new Color(255, 214, 80, 255)
                : key === 'split'
                  ? new Color(190, 120, 255, 255)
                  : new Color(110, 220, 255, 255);
        const halo = new Color(color.r, color.g, color.b, 110);
        const r = state.radius > 0 ? Math.max(4, state.radius) : 5;
        g.clear();
        g.fillColor = halo;
        g.circle(0, 0, r * 2.2);
        g.fill();
        g.fillColor = color;
        g.circle(0, 0, r * 1.2);
        g.fill();
        g.fillColor = new Color(255, 255, 255, 230);
        g.circle(0, 0, r * 0.5);
        g.fill();
    }
}
