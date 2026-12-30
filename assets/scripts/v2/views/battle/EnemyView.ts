/**
 * EnemyView —— G3 敌人表现层（移动定位、受击闪白、Boss 光环、normal 敌人帧动画）。
 *
 * 位置/存活/血量全部来自 BattleSimulation 渲染快照；这里只移动节点和切帧，不计算移动。
 */

import { Color, Graphics, Node, Sprite } from 'cc';
import { createGraphicsNode, createUINode } from '../../../ui/uiWidgets';
import { addArtSprite } from '../../../ui/ArtSprites';

interface EnemyLike {
    id: number;
    type: string;
    x: number;
    y: number;
    radius: number;
    hp: number;
    maxHp: number;
}

interface EnemyVisual {
    root: Node;
    spriteNode: Node | null;
    aura: Graphics | null;
    type: string;
    lastHp: number;
    hitFlash: number;
    bornAt: number;
}

const ENEMY_ART: Record<string, string> = {
    normal: 'enemies/enemy_normal_green',
    fast: 'enemies/enemy_fast_purple',
    tank: 'enemies/enemy_tank_blue',
    boss: 'enemies/enemy_boss_red',
};

export class EnemyView {
    readonly node: Node;
    private readonly visuals = new Map<number, EnemyVisual>();
    private elapsed = 0;

    constructor(parent: Node) {
        this.node = createUINode('V2EnemyView', parent, 960, 640, 0, 0);
    }

    update(enemies: readonly EnemyLike[], dtSec: number): void {
        this.elapsed += dtSec;
        const alive = new Set<number>();
        for (const enemy of enemies) {
            alive.add(enemy.id);
            let visual = this.visuals.get(enemy.id) ?? null;
            if (!visual) {
                visual = this.createVisual(enemy);
                this.visuals.set(enemy.id, visual);
            }
            // 位置
            visual.root.setPosition(enemy.x, enemy.y, 0);
            // 受击闪白：血量下降 → 触发一次
            if (enemy.hp < visual.lastHp) {
                visual.hitFlash = 1;
            }
            visual.lastHp = enemy.hp;
            if (visual.hitFlash > 0) {
                visual.hitFlash = Math.max(0, visual.hitFlash - dtSec * 6);
                const tint = visual.hitFlash > 0.5 ? new Color(255, 255, 255, 255) : new Color(255, 180, 180, 255);
                this.applyTint(visual, tint);
            } else {
                this.applyTint(visual, this.baseTint(visual.type));
            }
            // Boss 脉冲光环
            if (visual.aura) {
                const g = visual.aura;
                g.clear();
                const pulse = 0.5 + 0.5 * Math.sin(this.elapsed * 6);
                g.strokeColor = new Color(248, 113, 113, Math.round(120 + 110 * pulse));
                g.lineWidth = 4;
                g.circle(0, 0, enemy.radius + 6 + pulse * 4);
                g.stroke();
            }
            // Boss 出场时轻微放大弹入（纯视觉）
            if (visual.type === 'boss') {
                const age = Math.min(0.3, this.elapsed - visual.bornAt);
                const k = 1.25 - (0.25 * age) / 0.3;
                visual.root.setScale(k, k, 1);
            }
        }
        for (const [id, visual] of this.visuals) {
            if (!alive.has(id)) {
                visual.root.destroy();
                this.visuals.delete(id);
            }
        }
    }

    private baseTint(type: string): Color {
        switch (type) {
            case 'fast':
                return new Color(216, 180, 254, 255);
            case 'tank':
                return new Color(147, 197, 253, 255);
            case 'boss':
                return new Color(255, 255, 255, 255);
            default:
                return new Color(187, 247, 208, 255);
        }
    }

    private applyTint(visual: EnemyVisual, tint: Color): void {
        if (!visual.spriteNode) {
            return;
        }
        const sprite = visual.spriteNode.getComponent(Sprite);
        if (sprite) {
            sprite.color = tint;
        }
    }

    private createVisual(enemy: EnemyLike): EnemyVisual {
        const root = createUINode(`V2EnemyView_${enemy.id}`, this.node, enemy.radius * 2.6, enemy.radius * 2.6, enemy.x, enemy.y);
        const path = ENEMY_ART[enemy.type] ?? ENEMY_ART.normal;
        const sprite = addArtSprite(root, `V2EnemyArt_${enemy.id}`, path, {
            width: enemy.radius * 2.2,
            height: enemy.radius * 2.2,
            x: 0,
            y: 0,
            tint: this.baseTint(enemy.type),
            behindChildren: false,
        });
        let aura: Graphics | null = null;
        if (enemy.type === 'boss') {
            aura = createGraphicsNode('BossAura', root, enemy.radius * 3, enemy.radius * 3, 0, 0);
        }
        return {
            root,
            spriteNode: sprite?.node ?? null,
            aura,
            type: enemy.type,
            lastHp: enemy.hp,
            hitFlash: 0,
            bornAt: this.elapsed,
        };
    }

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
