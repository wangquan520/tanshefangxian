/**
 * V2TowerView —— G3 炮塔表现层（炮塔外观、等级表现、攻击动画/后坐）。
 *
 * 只读取快照（槽位 + TowerCombatSystem 运行时 volleyCount）并更新节点；
 * 不计算瞄准/伤害/冷却（全部由 TowerCombatSystem 负责）。
 */

import { Color, Graphics, Node, Sprite } from 'cc';
import { createGraphicsNode, createUINode } from '../../../ui/uiWidgets';
import { addArtSprite } from '../../../ui/ArtSprites';
import type { V2BattleSlotSnapshot } from '../../battle/V2BattleTypes';

interface TowerVisual {
    root: Node;
    spriteNode: Node | null;
    ring: Graphics;
    level: number;
    typeId: string;
    lastVolley: number;
    recoil: number;
    fireFlash: number;
    x: number;
    y: number;
}

export interface V2TowerViewCallbacks {
    /** 某炮塔刚开火（用于 EffectView 生成炮口闪光 + 音效） */
    onFired?: (slot: V2BattleSlotSnapshot, x: number, y: number) => void;
}

/** 根据槽位坐标得到炮塔视觉朝向（朝路径中心） */
function facingAngleDeg(x: number, y: number): number {
    // 目标约在路径中段 (300,-90) / (100,-90) 方向，取炮塔到 (200,-100) 的夹角
    return (Math.atan2(-100 - y, 200 - x) * 180) / Math.PI;
}

export class V2TowerView {
    readonly node: Node;
    private readonly visuals = new Map<string, TowerVisual>();
    private readonly callbacks: V2TowerViewCallbacks;
    private elapsed = 0;

    constructor(parent: Node, callbacks: V2TowerViewCallbacks = {}) {
        this.node = createUINode('V2TowerView', parent, 960, 640, 0, 0);
        this.callbacks = callbacks;
    }

    /**
     * @param slots 当前槽位快照
     * @param volleyCounts towerId → 累计齐射次数（来自 TowerCombatSystem 运行时）
     * @param dtSec 帧间隔
     */
    update(slots: readonly V2BattleSlotSnapshot[], volleyCounts: ReadonlyMap<string, number>, dtSec: number): void {
        this.elapsed += dtSec;
        const active = new Set<string>();
        for (const slot of slots) {
            if (!slot.occupied || !slot.uid || !slot.typeId) {
                continue;
            }
            active.add(slot.uid);
            let visual = this.visuals.get(slot.uid) ?? null;
            if (!visual) {
                // 初始化时以当前齐射次数为基线，避免新建视觉时误播一次开火
                visual = this.createVisual(slot, volleyCounts.get(slot.uid) ?? 0);
                this.visuals.set(slot.uid, visual);
            }
            const level = slot.level ?? 1;
            if (visual.level !== level || visual.typeId !== slot.typeId) {
                visual.level = level;
                visual.typeId = slot.typeId;
                this.applyLevelScale(visual);
            }
            visual.x = slot.x;
            visual.y = slot.y;
            // 攻击动画：volleyCount 增加 → 后坐 + 闪光
            const volley = volleyCounts.get(slot.uid) ?? visual.lastVolley;
            if (volley > visual.lastVolley) {
                visual.recoil = 1;
                visual.fireFlash = 1;
                this.callbacks.onFired?.(slot, slot.x, slot.y);
            }
            visual.lastVolley = volley;
            this.updateVisual(visual, dtSec);
        }
        // 清理已移除/已合成消失的炮塔视觉
        for (const [uid, visual] of this.visuals) {
            if (!active.has(uid)) {
                visual.root.destroy();
                this.visuals.delete(uid);
            }
        }
    }

    private createVisual(slot: V2BattleSlotSnapshot, initialVolley: number): TowerVisual {
        const root = createUINode(`V2TowerView_${slot.uid}`, this.node, 120, 120, slot.x, slot.y);
        const isHeavy = slot.typeId === 'heavy';
        const sprite = addArtSprite(root, `V2TowerArt_${slot.uid}`, 'textures/towers/tower_basic', {
            width: 54,
            height: 54,
            x: 0,
            y: 0,
            tint: isHeavy ? new Color(253, 186, 116, 255) : new Color(134, 239, 172, 255),
            behindChildren: false,
        });
        const ring = createGraphicsNode('TowerRing', root, 120, 120, 0, 0);
        const visual: TowerVisual = {
            root,
            spriteNode: sprite?.node ?? null,
            ring,
            level: slot.level ?? 1,
            typeId: slot.typeId ?? 'rapid',
            lastVolley: initialVolley,
            recoil: 0,
            fireFlash: 0,
            x: slot.x,
            y: slot.y,
        };
        // 朝向：按槽位到路径的相对方向旋转炮塔图标（纯视觉）
        if (visual.spriteNode) {
            visual.spriteNode.angle = facingAngleDeg(slot.x, slot.y);
        }
        this.applyLevelScale(visual);
        return visual;
    }

    private applyLevelScale(visual: TowerVisual): void {
        const isHeavy = visual.typeId === 'heavy';
        const base = isHeavy ? 1.05 : 0.95;
        const scale = base + 0.12 * (visual.level - 1);
        if (visual.spriteNode) {
            visual.spriteNode.setScale(scale, scale, 1);
        }
    }

    private updateVisual(visual: TowerVisual, dtSec: number): void {
        visual.recoil = Math.max(0, visual.recoil - dtSec * 6);
        visual.fireFlash = Math.max(0, visual.fireFlash - dtSec * 8);

        // 后坐：沿朝向反方向小幅位移
        const recoilOffset = visual.recoil * 3.5;
        const ang = (facingAngleDeg(visual.x, visual.y) * Math.PI) / 180;
        if (visual.spriteNode) {
            const back = -recoilOffset;
            visual.spriteNode.setPosition(Math.cos(ang) * back, Math.sin(ang) * back, 0);
        }

        // 等级环 + 类型色 + 开火闪光
        const g = visual.ring;
        g.clear();
        const isHeavy = visual.typeId === 'heavy';
        const color = isHeavy ? new Color(251, 146, 60, 220) : new Color(56, 189, 248, 220);
        g.strokeColor = color;
        g.lineWidth = 2;
        g.circle(0, 0, 36);
        g.stroke();
        // 等级刻度：Lv1 外圈、Lv2 两段环、Lv3 三段环 + 光点
        for (let i = 0; i < visual.level; i += 1) {
            g.fillColor = isHeavy ? new Color(253, 186, 116, 235) : new Color(134, 239, 172, 235);
            const a = Math.PI / 2 + (i - (visual.level - 1) / 2) * 0.55;
            g.circle(Math.cos(a) * 42, Math.sin(a) * 42, 3.5);
            g.fill();
        }
        if (visual.fireFlash > 0) {
            g.fillColor = new Color(253, 224, 71, Math.round(200 * visual.fireFlash));
            const fx = Math.cos(ang) * 36;
            const fy = Math.sin(ang) * 36;
            g.circle(fx, fy, 6 + 6 * (1 - visual.fireFlash));
            g.fill();
        }
    }

    /** 供测试/诊断读取当前视觉数量 */
    getVisualCount(): number {
        return this.visuals.size;
    }

    setVisible(visible: boolean): void {
        if (this.node.active !== visible) {
            this.node.active = visible;
        }
    }

    destroy(): void {
        for (const visual of this.visuals.values()) {
            visual.root.destroy();
        }
        this.visuals.clear();
        if (this.node && this.node.isValid !== false) {
            this.node.destroy();
        }
    }
}
