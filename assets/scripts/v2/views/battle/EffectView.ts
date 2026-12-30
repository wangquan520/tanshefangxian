/**
 * EffectView —— G3 战斗特效层（命中/爆炸/死亡/漏怪/合成/升级/Boss 出场/波次清空/胜负）。
 *
 * 使用对象池：特效节点首次创建后循环复用，动画结束后隐藏回收；不每帧创建/销毁节点。
 * 暂停时由调用方停止推进（freeze=true），销毁时清空池与所有节点。
 * 素材缺失时回退到 Graphics 圆环/光晕绘制，不抛错。
 */

import { Color, Graphics, Node, Sprite, SpriteFrame, UITransform, resources } from 'cc';
import { createGraphicsNode, createLabel, createUINode, toColor } from '../../../ui/uiWidgets';

export type V2EffectKind =
    | 'hit'
    | 'explosion'
    | 'enemyDeath'
    | 'enemyReachEnd'
    | 'merge'
    | 'upgrade'
    | 'bossSpawn'
    | 'bossDeath'
    | 'waveClear'
    | 'victory'
    | 'defeat';

interface EffectSpec {
    frames: readonly string[];
    /** 帧切换间隔（秒） */
    frameInterval: number;
    life: number;
    radius: number;
    ringColor: string;
    size: number;
    /** 是否用 Graphics 扩散环 */
    ring: boolean;
    /** 是否带屏幕闪光/大字（非素材） */
    banner?: { text: string; color: string; fontSize: number };
}

const SPECS: Readonly<Record<V2EffectKind, EffectSpec>> = Object.freeze({
    hit: {
        frames: ['textures/animations/hit_spark/hit_spark_01', 'textures/animations/hit_spark/hit_spark_02', 'textures/animations/hit_spark/hit_spark_03'],
        frameInterval: 0.05,
        life: 0.16,
        radius: 14,
        ringColor: '#fef3c7',
        size: 34,
        ring: true,
    },
    explosion: {
        frames: [
            'textures/animations/explosion/explosion_01',
            'textures/animations/explosion/explosion_02',
            'textures/animations/explosion/explosion_03',
            'textures/animations/explosion/explosion_04',
            'textures/animations/explosion/explosion_05',
            'textures/animations/explosion/explosion_06',
        ],
        frameInterval: 0.05,
        life: 0.32,
        radius: 60,
        ringColor: '#fb923c',
        size: 110,
        ring: true,
    },
    enemyDeath: {
        frames: [
            'textures/animations/enemy_normal_death/enemy_normal_death_01',
            'textures/animations/enemy_normal_death/enemy_normal_death_02',
            'textures/animations/enemy_normal_death/enemy_normal_death_03',
            'textures/animations/enemy_normal_death/enemy_normal_death_04',
        ],
        frameInterval: 0.06,
        life: 0.24,
        radius: 22,
        ringColor: '#fca5a5',
        size: 56,
        ring: false,
    },
    enemyReachEnd: {
        frames: [],
        frameInterval: 0.1,
        life: 0.35,
        radius: 30,
        ringColor: '#ef4444',
        size: 60,
        ring: true,
    },
    merge: {
        frames: ['textures/ui/rewards/levelup_golden_rays'],
        frameInterval: 0.2,
        life: 0.6,
        radius: 56,
        ringColor: '#fde047',
        size: 120,
        ring: true,
        banner: { text: '合成成功', color: '#fde047', fontSize: 22 },
    },
    upgrade: {
        frames: ['textures/ui/rewards/levelup_golden_rays'],
        frameInterval: 0.2,
        life: 0.5,
        radius: 48,
        ringColor: '#fde047',
        size: 100,
        ring: true,
    },
    bossSpawn: {
        frames: [],
        frameInterval: 0.1,
        life: 1.0,
        radius: 120,
        ringColor: '#ef4444',
        size: 220,
        ring: true,
        banner: { text: 'BOSS 出现！', color: '#f87171', fontSize: 30 },
    },
    bossDeath: {
        frames: [
            'textures/animations/explosion/explosion_01',
            'textures/animations/explosion/explosion_03',
            'textures/animations/explosion/explosion_05',
        ],
        frameInterval: 0.08,
        life: 0.7,
        radius: 120,
        ringColor: '#fbbf24',
        size: 220,
        ring: true,
    },
    waveClear: {
        frames: [],
        frameInterval: 0.1,
        life: 0.8,
        radius: 0,
        ringColor: '#38bdf8',
        size: 0,
        ring: false,
        banner: { text: '波次清空！', color: '#7dd3fc', fontSize: 24 },
    },
    victory: {
        frames: ['textures/ui/panels/victory_banner_gold'],
        frameInterval: 0.5,
        life: 1.2,
        radius: 80,
        ringColor: '#fbbf24',
        size: 200,
        ring: true,
        banner: { text: '战斗胜利', color: '#fde68a', fontSize: 34 },
    },
    defeat: {
        frames: [],
        frameInterval: 0.5,
        life: 1.0,
        radius: 70,
        ringColor: '#ef4444',
        size: 160,
        ring: true,
        banner: { text: '防线失守', color: '#fecaca', fontSize: 34 },
    },
});

interface PooledEffect {
    root: Node;
    graphics: Graphics;
    spriteNode: Node | null;
    sprite: Sprite | null;
    bannerNode: Node | null;
}

interface ActiveEffect {
    kind: V2EffectKind;
    item: PooledEffect;
    x: number;
    y: number;
    age: number;
    life: number;
    frameIndex: number;
    frames: readonly string[];
    frameTimer: number;
    frameInterval: number;
    radius: number;
    ringColor: string;
    ring: boolean;
    /** 每帧仅用于表现，不参与战斗 */
    scaleX: number;
    scaleY: number;
}

export class EffectView {
    readonly node: Node;
    private readonly pool: PooledEffect[] = [];
    private active: ActiveEffect[] = [];
    private readonly frameCache = new Map<string, SpriteFrame | null>();
    private createdCount = 0;
    private reusedCount = 0;
    private bannerNodeCache: Node | null = null;

    constructor(parent: Node) {
        this.node = createUINode('V2EffectView', parent, 960, 640, 0, 0);
    }

    /** 生成一个特效（从池取或新建节点） */
    spawn(kind: V2EffectKind, x: number, y: number, options?: { radius?: number; bannerText?: string; scale?: number }): void {
        const spec = SPECS[kind];
        if (!spec) {
            return;
        }
        const item = this.acquire();
        item.root.active = true;
        item.root.setPosition(x, y, 0);
        item.root.setScale(1, 1, 1);
        if (item.sprite && spec.frames.length > 0) {
            const frame = this.loadFrame(spec.frames[0]);
            if (frame) {
                item.sprite.spriteFrame = frame;
            }
        }
        item.graphics.clear();
        if (spec.banner) {
            this.setBanner(item, spec.banner.text, spec.banner.color, spec.banner.fontSize, options?.bannerText);
        } else if (item.bannerNode) {
            const labelComp = item.bannerNode.getComponent('cc.Label') as { string?: string } | null;
            if (labelComp) {
                labelComp.string = '';
            }
        }
        const effect: ActiveEffect = {
            kind,
            item,
            x,
            y,
            age: 0,
            life: spec.life,
            frameIndex: 0,
            frames: spec.frames,
            frameTimer: 0,
            frameInterval: spec.frameInterval,
            radius: options?.radius ?? spec.radius,
            ringColor: spec.ringColor,
            ring: spec.ring,
            scaleX: options?.scale ?? 1,
            scaleY: options?.scale ?? 1,
        };
        this.active.push(effect);
    }

    private setBanner(item: PooledEffect, text: string, color: string, fontSize: number, overrideText?: string): void {
        if (!item.bannerNode) {
            const label = createLabel('EffectBanner', item.root, '', fontSize, color, 360, fontSize + 16, 0, 0, true);
            item.bannerNode = label.node;
        }
        const labelComp = item.bannerNode.getComponent('cc.Label') as { string?: string; fontSize?: number; color?: unknown } | null;
        if (labelComp) {
            labelComp.string = overrideText ?? text;
            labelComp.fontSize = fontSize;
            labelComp.color = toColor(color);
        }
    }

    private acquire(): PooledEffect {
        const pooled = this.pool.pop();
        if (pooled) {
            this.reusedCount += 1;
            return pooled;
        }
        this.createdCount += 1;
        const root = createUINode(`V2Effect_${this.createdCount}`, this.node, 8, 8, 0, 0);
        const graphics = createGraphicsNode('EffectGraphics', root, 960, 640, 0, 0);
        const spriteNode = createUINode('EffectSprite', root, 16, 16, 0, 0);
        const sprite = spriteNode.addComponent(Sprite);
        sprite.sizeMode = Sprite.SizeMode.CUSTOM;
        sprite.enabled = true;
        return { root, graphics, spriteNode, sprite, bannerNode: null };
    }

    private loadFrame(path: string): SpriteFrame | null {
        if (this.frameCache.has(path)) {
            return this.frameCache.get(path) ?? null;
        }
        // 异步加载并缓存；首帧可能尚未就绪，后续特效复用
        this.frameCache.set(path, null);
        try {
            resources.load(`${path}/spriteFrame`, SpriteFrame, (err, frame) => {
                if (!err && frame) {
                    this.frameCache.set(path, frame);
                }
            });
        } catch {
            // ignore
        }
        return null;
    }

    /**
     * 推进特效；freeze=true（暂停）时冻结动画进度。
     */
    update(dtSec: number, freeze = false): void {
        if (freeze) {
            return;
        }
        const dt = Number.isFinite(dtSec) ? Math.max(0, Math.min(dtSec, 0.1)) : 0;
        const keep: ActiveEffect[] = [];
        for (const effect of this.active) {
            effect.age += dt;
            if (effect.age >= effect.life) {
                effect.item.root.active = false;
                effect.item.graphics.clear();
                this.pool.push(effect.item);
                continue;
            }
            keep.push(effect);
            this.renderEffect(effect);
        }
        this.active = keep;
    }

    private renderEffect(effect: ActiveEffect): void {
        const item = effect.item;
        const progress = Math.min(1, effect.age / Math.max(0.001, effect.life));
        // 序列帧
        if (effect.frames.length > 0 && item.sprite) {
            effect.frameTimer += 0.016;
            if (effect.frameTimer >= effect.frameInterval) {
                effect.frameTimer = 0;
                effect.frameIndex = Math.min(effect.frames.length - 1, effect.frameIndex + 1);
                const frame = this.loadFrame(effect.frames[effect.frameIndex]);
                if (frame) {
                    item.sprite.spriteFrame = frame;
                }
            }
            const size = SPECS[effect.kind].size * (0.6 + 0.4 * progress);
            item.spriteNode?.setScale(effect.scaleX, effect.scaleY, 1);
            item.spriteNode?.getComponent(UITransform)?.setContentSize(size, size);
        }
        // Graphics 扩散环
        const g = item.graphics;
        g.clear();
        if (effect.ring) {
            const radius = effect.radius * (0.35 + progress * 0.9);
            const alpha = Math.round(230 * (1 - progress));
            g.strokeColor = toColor(effect.ringColor, alpha);
            g.lineWidth = effect.kind === 'bossSpawn' || effect.kind === 'bossDeath' ? 6 : 3;
            g.circle(effect.x, effect.y, radius);
            g.stroke();
            if (effect.kind === 'hit' || effect.kind === 'explosion' || effect.kind === 'merge') {
                g.fillColor = toColor(effect.ringColor, Math.round(120 * (1 - progress)));
                g.circle(effect.x, effect.y, radius * 0.45);
                g.fill();
            }
        }
        // 横幅（相对根节点位置：effect.x/y 是战场坐标，normal 情况在视野内）
        if (item.bannerNode) {
            item.bannerNode.setPosition(effect.x, effect.y + (effect.kind === 'waveClear' ? 80 : 110), 0);
        }
    }

    getActiveCount(): number {
        return this.active.length;
    }

    getPoolSize(): number {
        return this.pool.length;
    }

    getCreatedCount(): number {
        return this.createdCount;
    }

    getReusedCount(): number {
        return this.reusedCount;
    }

    setVisible(visible: boolean): void {
        if (this.node.active !== visible) {
            this.node.active = visible;
        }
    }

    destroy(): void {
        for (const effect of this.active) {
            effect.item.root.destroy();
        }
        this.active = [];
        for (const item of this.pool) {
            item.root.destroy();
        }
        this.pool.length = 0;
        this.frameCache.clear();
        if (this.node && this.node.isValid !== false) {
            this.node.destroy();
        }
        void Color;
    }
}
