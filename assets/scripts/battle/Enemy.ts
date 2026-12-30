/**
 * Enemy —— 怪物渲染组件（对象池成员，Cocos 组件层）
 *
 * 职责：
 *  - 由 GameManager 通过 ObjectPool<Enemy> 复用：bind(enemyId, type) 后每帧调用 setRenderState(EnemyState)
 *    更新位置、显示尺寸、移动动画、血条；
 *  - 贴图：按类型 enemy_normal_green / enemy_fast_purple / enemy_tank_blue / enemy_boss_red；
 *    贴图缺失时用 Graphics 绘制彩色圆占位（绿/紫/蓝/红）；
 *  - 移动动画：普通怪使用 enemy_normal_walk 序列帧（循环 4 帧 10fps，帧率随移动速度变化，并按 enemyId 错开起始帧与相位）；
 *    静止时回退到 enemy_normal_idle（循环 4 帧 8fps）；
 *    所有怪附加轻微上下起伏/倾斜/挤压步态（作用于 visualHost，不改变碰撞位置），避免同波次敌人动作整齐划一的排队感；
 *  - 死亡动画：普通怪死亡时播放 enemy_normal_death 单次序列帧（4 帧 10fps，约 0.4s），播放期间仍由 GameManager
 *    持有（不立即回池），播放结束后调用 onDeathAnimDone 通知 GameManager 再回收；
 *  - 血条：Graphics 绘制在角色上方（仅当 hp < maxHp 时显示）；
 *  - 受伤闪白：可选的短促缩放/闪烁（hitFlash()），若加载到 enemy_normal_hit 序列帧（2 帧 12fps）则短暂播放。
 *  - 不参与任何移动/扣血逻辑。
 */

import { _decorator, Color, Component, Graphics, Node, Sprite, SpriteFrame, UITransform } from 'cc';
import { Layers } from 'cc';
import type { EnemyState } from './BattleSimulation';
import type { EnemyType } from '../core/ConfigManager';
import {
    ANIM_SPECS,
    enemyDisplaySize,
    enemyFallbackColor,
    enemyTextureName,
} from '../core/BattleViewHelpers';
import type { AssetProvider } from '../core/AssetProvider';
import { createGroundShadow } from '../render/UnitVisuals';

const { ccclass } = _decorator;

/** 解析十六进制颜色（#RRGGBB）→ Color */
function hexColor(hex: string, alpha = 255): Color {
    const m = /^#?([0-9a-fA-F]{6})$/.exec(hex);
    if (!m) {
        return new Color(255, 255, 255, alpha);
    }
    const n = parseInt(m[1], 16);
    return new Color((n >> 16) & 255, (n >> 8) & 255, n & 255, alpha);
}

/** 血条几何（相对怪物节点中心，y 向上） */
const HP_BAR_WIDTH = 46;
const HP_BAR_HEIGHT = 6;
const HP_BAR_OFFSET_Y = 42;

@ccclass('Enemy')
export class Enemy extends Component {
    /** 绑定的仿真敌人 id（0 表示未绑定） */
    enemyId = 0;
    /** 敌人类型 */
    enemyType: EnemyType = 'normal';

    /** 死亡动画播放完毕后回调（由 GameManager 设置，用于回池） */
    onDeathAnimDone: ((enemy: Enemy) => void) | null = null;

    private sprite: Sprite | null = null;
    private fallback: Graphics | null = null;
    private hpBar: Graphics | null = null;

    private provider: AssetProvider | null = null;
    private initialized = false;

    /** 节点内层（用于死亡缩放/受伤闪白，不覆盖节点自身位置） */
    private visualHost: Node | null = null;

    private currentTexture = '';
    private hasSpriteFrame = false;
    private fallbackColorKey = '';

    private displaySize = 60;
    /** 移动/待机/受击序列帧 */
    private moveFrames: SpriteFrame[] = [];
    private idleFrames: SpriteFrame[] = [];
    private hitFrames: SpriteFrame[] = [];
    private staticIdle: SpriteFrame | null = null;
    private moveFrameIndex = 0;
    private moveFrameTimer = 0;
    private hitFrameIndex = -1;
    private hitFrameTimer = 0;
    /** 简单浮动相位（非普通怪） */
    private bobTime = 0;
    /** 个体相位偏移（按 enemyId 生成，避免同波次敌人动作完全同步的排队感） */
    private phaseSeed = 0;
    private moveDirX = -1;
    private moveDirY = 0;
    private lastNodeX = 0;
    private lastNodeY = 0;
    private hasLastPos = false;
    /** 渲染层“车道错位”与个体大小微差（只影响视觉位置/缩放，不改变仿真坐标与碰撞） */
    private laneOffsetX = 0;
    private laneOffsetY = 0;
    private sizeJitter = 1;

    /** 死亡动画状态 */
    private deathFrames: SpriteFrame[] = [];
    private dying = false;
    private deathFrameIndex = 0;
    private deathFrameTimer = 0;
    private deathScaleFrom = 1;

    /** 受伤闪白计时 */
    private hitFlashTimer = 0;
    private hitFlashDuration = 0.1;

    /** 最后一次渲染状态（血条刷新用） */
    private lastHp = 0;
    private lastMaxHp = 0;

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
        ui.setContentSize(60, 60);

        // 落地阴影：不放在 visualHost 内，避免受移动起伏/死亡缩放影响。
        const shadow = createGroundShadow(node, 'EnemyGroundShadow', 0, -31, 27, 9, 120);
        shadow.node.setSiblingIndex(0);

        // 视觉层（贴图 + 占位）：缩放/浮动作用在它上面，不影响节点位置
        const host = new Node('EnemyVisual');
        host.layer = Layers.Enum.UI_2D;
        host.setParent(node);
        const hUi = host.addComponent(UITransform);
        hUi.setAnchorPoint(0.5, 0.5);
        hUi.setContentSize(60, 60);
        this.visualHost = host;

        const spriteNode = new Node('EnemySprite');
        spriteNode.layer = Layers.Enum.UI_2D;
        spriteNode.setParent(host);
        const sUi = spriteNode.addComponent(UITransform);
        sUi.setAnchorPoint(0.5, 0.5);
        sUi.setContentSize(60, 60);
        const sprite = spriteNode.addComponent(Sprite);
        sprite.sizeMode = Sprite.SizeMode.CUSTOM;
        sprite.trim = false;
        this.sprite = sprite;

        // 占位节点不放在 host 下（占位不需要随死亡缩放，但需要跟随节点位置）
        const fbNode = new Node('EnemyFallback');
        fbNode.layer = Layers.Enum.UI_2D;
        fbNode.setParent(node);
        const fUi = fbNode.addComponent(UITransform);
        fUi.setAnchorPoint(0.5, 0.5);
        fUi.setContentSize(60, 60);
        this.fallback = fbNode.addComponent(Graphics);

        // 血条
        const hpNode = new Node('EnemyHpBar');
        hpNode.layer = Layers.Enum.UI_2D;
        hpNode.setParent(node);
        const pUi = hpNode.addComponent(UITransform);
        pUi.setAnchorPoint(0.5, 0.5);
        pUi.setContentSize(HP_BAR_WIDTH, HP_BAR_HEIGHT);
        hpNode.setPosition(0, HP_BAR_OFFSET_Y, 0);
        this.hpBar = hpNode.addComponent(Graphics);

        if (provider) {
            this.moveFrames = provider.getAnimFrames('enemy_normal_walk');
            this.idleFrames = provider.getAnimFrames('enemy_normal_idle');
            this.hitFrames = provider.getAnimFrames('enemy_normal_hit');
            this.deathFrames = provider.getAnimFrames('enemy_normal_death');
        }
    }

    /** 从对象池取出时绑定敌人 id 与类型，重置全部视觉状态（M1：每次 bind 重新从 provider 读取帧/贴图） */
    bind(enemyId: number, type: EnemyType): void {
        this.enemyType = type;
        this.dying = false;
        this.deathFrameIndex = 0;
        this.deathFrameTimer = 0;
        this.hitFlashTimer = 0;
        this.hitFrameIndex = -1;
        this.hitFrameTimer = 0;
        this.moveFrameIndex = 0;
        this.moveFrameTimer = 0;
        this.bobTime = 0;
        // 个体相位/动画帧偏移：由 enemyId 确定性派生（同一波次相邻敌人错开，不再整齐划一）
        this.phaseSeed = (Math.max(1, enemyId) * 0.61803398875) % 1;
        // 按实际移动帧数取模（新素材 enemy_normal_walk 为 4 帧）
        const moveCount = Math.max(1, this.moveFrames.length || this.idleFrames.length || 1);
        const framePhase = Math.floor(this.phaseSeed * moveCount);
        this.moveFrameIndex = framePhase % moveCount;
        // 车道错位：同列排队的敌人沿垂直方向错开 ±7px，避免完全重合的“排队贴图”观感
        this.laneOffsetX = (this.phaseSeed - 0.5) * 14;
        this.laneOffsetY = ((Math.max(1, enemyId) * 0.38196601125) % 1 - 0.5) * 10;
        // 个体大小微差：0.96 ~ 1.06
        this.sizeJitter = 0.96 + this.phaseSeed * 0.1;
        this.lastHp = 0;
        this.lastMaxHp = 0;
        this.currentTexture = '';
        this.fallbackColorKey = '';
        this.hasLastPos = false;
        this.moveDirX = -1;
        this.moveDirY = 0;
        this.node.active = true;
        this.node.setScale(1, 1, 1);
        if (this.visualHost) {
            this.visualHost.setScale(this.sizeJitter, this.sizeJitter, 1);
            this.visualHost.setPosition(this.laneOffsetX, this.laneOffsetY, 0);
            this.visualHost.angle = 0;
        }
        if (this.sprite) {
            this.sprite.color = new Color(255, 255, 255, 255);
        }
        this.staticIdle = null;
        // 先以 enemyId=0 重新读取 provider（不触发重绘），再设 id 并 setupTypeVisuals 一次
        this.enemyId = 0;
        this.refreshProvider(this.provider);
        this.enemyId = enemyId;
        this.setupTypeVisuals();
        this.hideHpBar();
    }

    /** 回收到对象池时隐藏 */
    hide(): void {
        this.enemyId = 0;
        this.dying = false;
        this.node.active = false;
    }

    /**
     * M1：刷新 provider 并重新读取移动/死亡序列帧与静态贴图（GameManager.refreshBattleTextures 对所有池实例调用）。
     * 若节点当前可见（有 enemyId），立即重新应用视觉，保证预加载完成后新贴图生效。
     */
    refreshProvider(provider: AssetProvider | null): void {
        this.provider = provider;
        this.moveFrames = provider ? provider.getAnimFrames('enemy_normal_walk') : [];
        this.idleFrames = provider ? provider.getAnimFrames('enemy_normal_idle') : [];
        this.hitFrames = provider ? provider.getAnimFrames('enemy_normal_hit') : [];
        this.deathFrames = provider ? provider.getAnimFrames('enemy_normal_death') : [];
        this.currentTexture = '';
        this.hasSpriteFrame = false;
        this.fallbackColorKey = '';
        if (this.enemyId > 0 && this.node.active && !this.dying) {
            this.setupTypeVisuals();
        }
    }

    /** 根据类型加载贴图/动画（bind 时调用） */
    private setupTypeVisuals(): void {
        const type = this.enemyType;
        const provider = this.provider;
        const textureName = enemyTextureName(type);
        const sf: SpriteFrame | null = provider ? provider.getSpriteFrame(textureName) : null;
        this.currentTexture = textureName;
        this.hasSpriteFrame = !!sf;
        this.staticIdle = sf;

        const normalAnim =
            type === 'normal' && this.sprite !== null && (this.moveFrames.length > 0 || this.idleFrames.length > 0 || !!sf);
        const hasAnyVisual = !!sf || normalAnim;
        if (this.sprite) {
            if (type === 'normal' && this.moveFrames.length > 0) {
                // 普通怪移动动画：首帧由 update 推进（起始帧已在 bind 中按 phaseSeed 错开）
                const idx = this.moveFrameIndex % this.moveFrames.length;
                this.sprite.spriteFrame = this.moveFrames[idx];
            } else if (type === 'normal' && this.idleFrames.length > 0) {
                this.sprite.spriteFrame = this.idleFrames[0];
            } else {
                this.sprite.spriteFrame = sf;
            }
            this.sprite.node.active = !!sf || normalAnim;
        }
        if (this.fallback) {
            this.fallback.node.active = !hasAnyVisual;
        }
        if (!hasAnyVisual) {
            this.fallbackColorKey = '';
            this.drawFallback();
        }
    }

    /** 每帧渲染刷新：位置、显示尺寸、血条、移动朝向与步态相位 */
    setRenderState(state: EnemyState): void {
        this.node.setPosition(state.x, state.y, 0);
        // 记录实际移动方向（用于轻微朝向/倾斜与步态摇摆动效；静止敌人保持默认朝左）
        if (this.hasLastPos) {
            const dx = state.x - this.lastNodeX;
            const dy = state.y - this.lastNodeY;
            const len = Math.hypot(dx, dy);
            if (len > 0.01) {
                this.moveDirX = dx / len;
                this.moveDirY = dy / len;
            }
        }
        this.lastNodeX = state.x;
        this.lastNodeY = state.y;
        this.hasLastPos = true;
        this.lastSpeed = state.speed;
        const size = enemyDisplaySize(state.radius);
        if (size !== this.displaySize) {
            this.displaySize = size;
            this.resizeChildren();
        }
        // 血条
        if (state.hp !== this.lastHp || state.maxHp !== this.lastMaxHp) {
            this.lastHp = state.hp;
            this.lastMaxHp = state.maxHp;
            this.drawHpBar(state.hp, state.maxHp);
        }
    }

    /** 受伤闪白（短暂放大 + 闪白着色 + 轻微震动偏移；由 update 恢复） */
    hitFlash(): void {
        if (this.dying) {
            return;
        }
        this.hitFlashTimer = this.hitFlashDuration;
        if (this.visualHost) {
            this.visualHost.setScale(1.12 * this.sizeJitter, 1.12 * this.sizeJitter, 1);
        }
        if (this.sprite) {
            this.sprite.color = new Color(255, 240, 220, 255);
            // 普通怪有受击序列帧（enemy_normal_hit）时短暂播放；状态恢复后回到移动/待机帧
            if (this.enemyType === 'normal' && this.hitFrames.length > 0) {
                this.hitFrameIndex = 0;
                this.hitFrameTimer = 0;
                this.sprite.spriteFrame = this.hitFrames[0];
            }
        }
    }

    /**
     * 播放死亡动画。
     * @returns true 表示正在播放死亡动画（由 GameManager 等待 onDeathAnimDone 后再回池）；
     *          false 表示无可用死亡序列帧，调用方可立即回池（GameManager 仍会播放死亡爆炸特效）。
     */
    playDeath(): boolean {
        if (this.dying) {
            return this.deathFrames.length > 0;
        }
        this.dying = true;
        this.hideHpBar();
        if (this.enemyType === 'normal' && this.deathFrames.length > 0 && this.sprite) {
            this.deathFrameIndex = 0;
            this.deathFrameTimer = 0;
            this.deathScaleFrom = this.visualHost ? this.visualHost.getScale().x : 1;
            this.sprite.spriteFrame = this.deathFrames[0];
            if (this.fallback) {
                this.fallback.node.active = false;
            }
            return true;
        }
        // 非普通怪：没有专属死亡序列帧，用当前贴图做一个短促的缩放+淡出死亡动画（由 updateDeath 驱动）
        if (this.sprite && this.sprite.spriteFrame) {
            this.deathFrameIndex = 0;
            this.deathFrameTimer = 0;
            this.deathScaleFrom = this.visualHost ? this.visualHost.getScale().x : 1;
            return true;
        }
        return false;
    }

    update(dt: number): void {
        const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
        if (step <= 0 || !this.node.active) {
            return;
        }

        // 受伤闪白恢复（计时结束后复位缩放与颜色、位置）
        if (this.hitFlashTimer > 0) {
            this.hitFlashTimer = Math.max(0, this.hitFlashTimer - step);
            // 闪白期间轻微左右抖动（按 phaseSeed 定向，避免整齐）
            if (this.visualHost && !this.dying) {
                const shake = Math.sin((this.hitFlashTimer / this.hitFlashDuration) * Math.PI * 4) * 3;
                this.visualHost.setPosition(this.laneOffsetX + shake, this.laneOffsetY, 0);
            }
            // 受击序列帧推进（2 帧 @12fps）
            if (this.hitFrameIndex >= 0 && this.hitFrames.length > 0 && this.sprite) {
                this.hitFrameTimer += step;
                const hfd = 1 / Math.max(1, ANIM_SPECS.enemy_normal_hit.fps);
                while (this.hitFrameTimer >= hfd) {
                    this.hitFrameTimer -= hfd;
                    this.hitFrameIndex++;
                    if (this.hitFrameIndex >= this.hitFrames.length) {
                        this.hitFrameIndex = -1;
                        this.sprite.spriteFrame = this.currentNormalFrame();
                        break;
                    }
                    this.sprite.spriteFrame = this.hitFrames[this.hitFrameIndex];
                }
            }
            if (this.hitFlashTimer <= 0 && this.visualHost && !this.dying) {
                this.visualHost.setScale(this.sizeJitter, this.sizeJitter, 1);
                this.visualHost.setPosition(this.laneOffsetX, this.laneOffsetY, 0);
                if (this.sprite) {
                    this.sprite.color = new Color(255, 255, 255, 255);
                    if (this.hitFrameIndex >= 0) {
                        this.hitFrameIndex = -1;
                        this.sprite.spriteFrame = this.currentNormalFrame();
                    }
                }
            }
        }

        if (this.dying) {
            this.updateDeath(step);
            return;
        }

        // 普通怪移动/待机序列帧：按个体相位错开起始帧与帧计时（受击帧播放期间暂停位移帧切换）
        if (this.enemyType === 'normal' && this.sprite && (this.moveFrames.length > 0 || this.idleFrames.length > 0)) {
            const moving = this.moveFrames.length > 0 && this.lastSpeed > 0;
            if (this.hitFrameIndex < 0) {
                if (moving) {
                    const speedScale = this.lastSpeed > 0 ? Math.max(0.5, Math.min(1.8, this.lastSpeed / 60)) : 1;
                    this.moveFrameTimer += step * speedScale;
                    const fd = 1 / Math.max(1, ANIM_SPECS.enemy_normal_walk.fps);
                    while (this.moveFrameTimer >= fd) {
                        this.moveFrameTimer -= fd;
                        this.moveFrameIndex = (this.moveFrameIndex + 1) % this.moveFrames.length;
                        this.sprite.spriteFrame = this.moveFrames[this.moveFrameIndex];
                    }
                } else if (this.idleFrames.length > 0) {
                    this.moveFrameTimer += step;
                    const fd = 1 / Math.max(1, ANIM_SPECS.enemy_normal_idle.fps);
                    while (this.moveFrameTimer >= fd) {
                        this.moveFrameTimer -= fd;
                        this.moveFrameIndex = (this.moveFrameIndex + 1) % this.idleFrames.length;
                        this.sprite.spriteFrame = this.idleFrames[this.moveFrameIndex];
                    }
                } else if (this.staticIdle) {
                    this.sprite.spriteFrame = this.staticIdle;
                }
            }
            this.applyMoveBodyWobble(step);
            return;
        }

        // 非普通怪：缩放/浮动 + 步态摇摆（不改变节点位置，避免影响碰撞显示位置；相位按 enemyId 错开）
        if (this.visualHost) {
            this.bobTime += step;
            const amp = this.enemyType === 'boss' ? 0.035 : 0.05;
            const freq = this.enemyType === 'boss' ? 4 : 6;
            const phase = this.bobTime * freq + this.phaseSeed * Math.PI * 2;
            const s = 1 + amp * Math.sin(phase);
            if (this.hitFlashTimer <= 0) {
                this.visualHost.setScale(s * this.sizeJitter, (1 / s) * this.sizeJitter, 1);
                // 轻微倾斜/摇摆跟随路径朝向（俯视角下小角度，不产生歪斜观感）
                this.visualHost.angle = this.moveDirX < 0 ? -4 + Math.sin(phase) * 3 : 4 + Math.sin(phase) * 3;
            }
        }
    }

    /** 是否正在播放死亡动画（GameManager 可在需要时查询） */
    isDying(): boolean {
        return this.dying;
    }

    /** 当前移动方向（单位向量；测试/调试用） */
    getMoveDir(): { x: number; y: number } {
        return { x: this.moveDirX, y: this.moveDirY };
    }

    /** 普通怪序列帧之外的步态补充：轻微上下起伏 + 朝向倾斜（仅作用于 visualHost，不改节点位置） */
    private applyMoveBodyWobble(step: number): void {
        if (!this.visualHost || this.hitFlashTimer > 0) {
            return;
        }
        this.bobTime += step;
        const speedScale = this.lastSpeed > 0 ? Math.max(0.5, Math.min(1.8, this.lastSpeed / 60)) : 1;
        const phase = this.bobTime * 8 * speedScale + this.phaseSeed * Math.PI * 2;
        // 轻微起伏（±2.5px）、轻微倾斜（±4°）与挤压（±0.03），叠加个体车道错位/大小微差；
        // 同波次相邻敌人因 phaseSeed 不同而错开动作，避免整齐划一的排队观感
        this.visualHost.setPosition(this.laneOffsetX, this.laneOffsetY + Math.sin(phase) * 2.5, 0);
        this.visualHost.angle = Math.sin(phase * 0.5) * 4;
        const s = 1 + Math.sin(phase * 2) * 0.03;
        this.visualHost.setScale(s * this.sizeJitter, (1 / s) * this.sizeJitter, 1);
    }

    /** 普通怪当前应显示的序列帧（移动中取 enemy_normal_walk，静止取 enemy_normal_idle，无帧回退静态贴图） */
    private currentNormalFrame(): SpriteFrame | null {
        if (this.moveFrames.length > 0 && this.lastSpeed > 0) {
            return this.moveFrames[this.moveFrameIndex % this.moveFrames.length];
        }
        if (this.idleFrames.length > 0) {
            return this.idleFrames[this.moveFrameIndex % this.idleFrames.length];
        }
        if (this.moveFrames.length > 0) {
            return this.moveFrames[this.moveFrameIndex % this.moveFrames.length];
        }
        return this.staticIdle;
    }

    /** 当前个体相位偏移（0~1，测试/调试用） */
    getPhaseSeed(): number {
        return this.phaseSeed;
    }

    /** 记录当前移动速度（供动画帧率/幅度随速度变化） */
    private lastSpeed = 0;

    private updateDeath(step: number): void {
        if (!this.sprite) {
            this.finishDeath();
            return;
        }
        // 非普通怪无死亡序列帧：用固定时长 0.32s 的缩放+淡出死亡动画
        if (this.enemyType !== 'normal' || this.deathFrames.length === 0) {
            const total = 0.32;
            this.deathFrameTimer += step;
            const t = Math.min(1, this.deathFrameTimer / total);
            if (this.visualHost) {
                const s = this.deathScaleFrom * (1 + 0.45 * t);
                this.visualHost.setScale(s, s, 1);
                this.visualHost.angle = this.visualHost.angle + 120 * step;
            }
            this.sprite.color = new Color(255, 220, 180, Math.max(0, Math.round(255 * (1 - t))));
            if (this.deathFrameTimer >= total) {
                this.finishDeath();
            }
            return;
        }
        this.deathFrameTimer += step;
        const fd = 1 / Math.max(1, ANIM_SPECS.enemy_normal_death.fps);
        let changed = false;
        while (this.deathFrameTimer >= fd) {
            this.deathFrameTimer -= fd;
            this.deathFrameIndex++;
            if (this.deathFrameIndex >= this.deathFrames.length) {
                this.finishDeath();
                return;
            }
            changed = true;
        }
        if (changed) {
            this.sprite.spriteFrame = this.deathFrames[this.deathFrameIndex];
        }
        // 轻微放大并淡出（手动缓动）
        if (this.visualHost) {
            const total = this.deathFrames.length * fd;
            const elapsed = this.deathFrameIndex * fd + this.deathFrameTimer;
            const t = Math.min(1, elapsed / Math.max(0.0001, total));
            const s = this.deathScaleFrom * (1 + 0.35 * t);
            this.visualHost.setScale(s, s, 1);
            if (this.sprite) {
                const a = Math.max(0, Math.round(255 * (1 - t * 0.7)));
                this.sprite.color = new Color(255, 255, 255, a);
            }
        }
    }

    private finishDeath(): void {
        this.dying = false;
        const cb = this.onDeathAnimDone;
        if (cb) {
            cb(this);
        }
    }

    /** 根据 displaySize 调整贴图/占位尺寸 */
    private resizeChildren(): void {
        const size = this.displaySize;
        if (this.sprite) {
            const ui = this.sprite.node.getComponent(UITransform);
            if (ui) {
                ui.setContentSize(size, size);
            }
        }
        if (this.visualHost) {
            const ui = this.visualHost.getComponent(UITransform);
            if (ui) {
                ui.setContentSize(size, size);
            }
        }
        if (this.fallback && !this.hasSpriteFrame) {
            // 尺寸变化后需要按新尺寸重绘占位
            this.fallbackColorKey = '';
            this.drawFallback();
        }
        // 血条位置随尺寸上移
        if (this.hpBar) {
            this.hpBar.node.setPosition(0, HP_BAR_OFFSET_Y + (size - 60) * 0.3, 0);
        }
    }

    /** 程序化占位：彩色圆 + 深色描边 + 名字缩写亮点 */
    private drawFallback(): void {
        const g = this.fallback;
        if (!g) {
            return;
        }
        const colorHex = enemyFallbackColor(this.enemyType);
        if (colorHex === this.fallbackColorKey) {
            return;
        }
        this.fallbackColorKey = colorHex;
        const color = hexColor(colorHex);
        const r = Math.max(12, this.displaySize * 0.36);
        g.clear();
        g.fillColor = new Color(10, 24, 52, 255);
        g.circle(0, 0, r + 3);
        g.fill();
        g.fillColor = color;
        g.circle(0, 0, r);
        g.fill();
        g.strokeColor = new Color(255, 255, 255, 120);
        g.lineWidth = 2;
        g.circle(0, 0, r - 4);
        g.stroke();
        // 眼睛（Boss 两只大眼，其余两只小眼）
        g.fillColor = new Color(255, 255, 255, 240);
        const eyeR = this.enemyType === 'boss' ? 5 : 3;
        const ex = r * 0.3;
        const ey = r * 0.16;
        g.circle(-ex, ey, eyeR);
        g.fill();
        g.circle(ex, ey, eyeR);
        g.fill();
        g.fillColor = new Color(10, 24, 52, 255);
        g.circle(-ex, ey, eyeR * 0.5);
        g.fill();
        g.circle(ex, ey, eyeR * 0.5);
        g.fill();
    }

    /** 绘制血条：仅 hp < maxHp 时显示 */
    private drawHpBar(hp: number, maxHp: number): void {
        const g = this.hpBar;
        if (!g) {
            return;
        }
        const show = maxHp > 0 && hp > 0 && hp < maxHp;
        g.node.active = show;
        if (!show) {
            return;
        }
        const ratio = Math.max(0, Math.min(1, hp / maxHp));
        const w = HP_BAR_WIDTH;
        const h = HP_BAR_HEIGHT;
        const x0 = -w / 2;
        const y0 = -h / 2;
        g.clear();
        // 底槽
        g.fillColor = new Color(8, 18, 40, 220);
        g.roundRect(x0 - 1, y0 - 1, w + 2, h + 2, 3);
        g.fill();
        // 血量
        const fillColor = ratio > 0.5 ? new Color(76, 217, 100, 255) : ratio > 0.25 ? new Color(255, 196, 60, 255) : new Color(255, 82, 82, 255);
        g.fillColor = fillColor;
        g.roundRect(x0, y0, Math.max(1, w * ratio), h, 2);
        g.fill();
    }

    private hideHpBar(): void {
        if (this.hpBar) {
            this.hpBar.node.active = false;
            this.hpBar.clear();
        }
    }
}
