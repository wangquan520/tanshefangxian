/**
 * BattleViewHelpers —— 组件层的纯逻辑辅助函数（不依赖 'cc'，可在 Node 中单测）
 *
 * 对应 Step 4：把「坐标换算 / 镜面点击命中 / 资源命名与显示尺寸 / 结算数据 / UI 文案格式化」
 * 从 Cocos 组件中抽离出来，保证核心规则可测试、组件层只做渲染与事件转发。
 *
 * 约定：
 *  - 仿真相位与 Canvas 本地坐标一致：原点在画布中心，x 向右、y 向上；角度单位为度，逆时针为正；
 *  - Cocos Creator 3.x 的 Node.angle 在 2D 下同样是「逆时针为正」（官方 coord.md：「当属性值为正时，节点逆时针旋转」；
 *    引擎 node.ts：angle setter → _euler.z → Quat.fromAngleZ 标准右手系绕 +Z），因此仿真角度直接赋给 node.angle，
 *    ccwDegToNodeAngle / angleRadToNodeAngle 不做取负；
 *  - 本文件不 import 'cc'，导入的模块也全部是纯 TS（ReflectMath / ConfigManager / LevelConfig / UpgradeManager）。
 */

import { GameConfig, LEVEL_COUNT, getClearBonus, shouldOfferSkillChoice, type EnemyType, type MirrorKind } from './ConfigManager';
import { getLevelConfig, isLevelUnlocked } from './LevelConfig';
import { circleVsMirror, type MirrorShape } from '../battle/ReflectMath';
import { UPGRADE_DEFS, UPGRADE_IDS, getUpgradeCost, type UpgradeId } from '../progression/UpgradeManager';
import type { SkillDef, SkillDirection, SkillRarity } from '../skill/SkillConfig';

/** 逻辑设计分辨率（与 DEFAULT_BATTLEFIELD 的 960×640 一致） */
export const DESIGN_WIDTH = 960;
export const DESIGN_HEIGHT = 640;

/** 显示尺寸（以 960×640 逻辑分辨率为准） */
export const MIRROR_DISPLAY_SIZE = 128;
export const TOWER_DISPLAY_SIZE = 140;
export const BULLET_DISPLAY_SIZE = 32;
/** 怪物显示边长 = radius × 该系数，再 clamp 到 [MIN, MAX] */
export const ENEMY_SIZE_FACTOR = 2.6;
export const ENEMY_MIN_DISPLAY = 48;
export const ENEMY_MAX_DISPLAY = 132;

/** 序列帧动画规格（与 assets/animations/animations.json 保持一致） */
export interface AnimSpec {
    /**
     * 帧名前缀。缺省帧名为 `${key}_${两位序号}.png`（序号从 01 开始）；
     * 若提供 frames（显式帧名列表，如 mirror_invalid_01_red_outline / shockwave_01），则以 frames 为准。
     */
    key: string;
    count: number;
    fps: number;
    loop: boolean;
    /** 可选：显式帧名列表（不含扩展名），长度应等于 count */
    frames?: readonly string[];
}

export const ANIM_SPECS: Readonly<Record<string, AnimSpec>> = Object.freeze({
    enemy_normal_death: Object.freeze({ key: 'enemy_normal_death', count: 4, fps: 10, loop: false }),
    enemy_normal_hit: Object.freeze({ key: 'enemy_normal_hit', count: 2, fps: 12, loop: false }),
    enemy_normal_idle: Object.freeze({ key: 'enemy_normal_idle', count: 4, fps: 8, loop: true }),
    enemy_normal_walk: Object.freeze({ key: 'enemy_normal_walk', count: 4, fps: 10, loop: true }),
    explosion: Object.freeze({ key: 'explosion', count: 6, fps: 12, loop: false }),
    hit_spark: Object.freeze({ key: 'hit_spark', count: 6, fps: 15, loop: false }),
    mirror_bounce: Object.freeze({ key: 'mirror_bounce', count: 4, fps: 12, loop: false }),
    mirror_invalid: Object.freeze({
        key: 'mirror_invalid',
        count: 4,
        fps: 8,
        loop: false,
        frames: Object.freeze([
            'mirror_invalid_01_red_outline',
            'mirror_invalid_02_cross',
            'mirror_invalid_03_shake',
            'mirror_invalid_04_fade',
        ]),
    }),
    mirror_placement: Object.freeze({
        key: 'mirror_placement',
        count: 4,
        fps: 8,
        loop: false,
        frames: Object.freeze([
            'mirror_placement_01_selected',
            'mirror_placement_02_rotate',
            'mirror_placement_03_valid',
            'mirror_placement_04_confirmed',
        ]),
    }),
    shockwave_ring: Object.freeze({
        key: 'shockwave_ring',
        count: 6,
        fps: 12,
        loop: false,
        frames: Object.freeze(['shockwave_01', 'shockwave_02', 'shockwave_03', 'shockwave_04', 'shockwave_05', 'shockwave_06']),
    }),
    tower_fire: Object.freeze({ key: 'tower_fire', count: 4, fps: 12, loop: false }),
});

/** 生成某动画第 index 帧的资源名（不含扩展名/路径），如 tower_fire_01 / shockwave_01 */
export function animFrameName(animKey: string, index: number): string {
    const spec = ANIM_SPECS[animKey];
    if (spec && spec.frames && index >= 0 && index < spec.frames.length) {
        return spec.frames[index];
    }
    const seq = index + 1;
    const padded = seq < 10 ? `0${seq}` : `${seq}`;
    return `${animKey}_${padded}`;
}

/** 生成某动画全部帧名（供 AssetProvider 索引与测试） */
export function animFrameNames(animKey: string): string[] {
    const spec = ANIM_SPECS[animKey];
    if (!spec) {
        return [];
    }
    if (spec.frames && spec.frames.length > 0) {
        return spec.frames.slice(0, spec.count);
    }
    const out: string[] = [];
    for (let i = 0; i < spec.count; i++) {
        out.push(animFrameName(animKey, i));
    }
    return out;
}

/** 各分类目录下的已知贴图名（不含扩展名；供 AssetProvider 兜底映射，见 README 资源加载约定） */
export const KNOWN_TEXTURES: Readonly<Record<'towers' | 'mirrors' | 'enemies' | 'bullets' | 'effects', readonly string[]>> =
    Object.freeze({
        towers: Object.freeze(['tower_basic']),
        mirrors: Object.freeze(['mirror_normal', 'mirror_blue', 'mirror_purple']),
        enemies: Object.freeze(['enemy_normal_green', 'enemy_fast_purple', 'enemy_tank_blue', 'enemy_boss_red']),
        bullets: Object.freeze([
            'bullet_normal',
            'bullet_critical',
            'bullet_split',
            'bullet_pierce',
            'bullet_explosion',
            'bullet_chain_lightning',
        ]),
        effects: Object.freeze([
            'effect_chain_lightning',
            'effect_critical_star',
            'effect_explosion',
            'effect_ice_burst',
            'effect_purple_ring',
            'effect_smoke',
        ]),
    });

// ----------------------------------------------------------------------
// 坐标换算与点击命中
// ----------------------------------------------------------------------

/** 画布 UI 坐标（原点左下角，y 向上，单位与设计分辨率一致）→ 仿真本地坐标（原点画布中心） */
export function uiToSim(uiX: number, uiY: number, canvasW: number, canvasH: number): { x: number; y: number } {
    return { x: uiX - canvasW / 2, y: uiY - canvasH / 2 };
}

/** 仿真本地坐标 → 画布 UI 坐标（与 uiToSim 互逆） */
export function simToUi(x: number, y: number, canvasW: number, canvasH: number): { x: number; y: number } {
    return { x: x + canvasW / 2, y: y + canvasH / 2 };
}

/** 限制单帧模拟步长，防止切后台回来后大 dt 导致模拟跳出界（上限 0.1s，与 GameManager 约定一致） */
export function clampDt(dt: number): number {
    if (!Number.isFinite(dt) || dt <= 0) {
        return 0;
    }
    return Math.min(dt, 0.1);
}

// ----------------------------------------------------------------------
// 反射镜拖拽旋转（鼠标 / 触屏）纯数学辅助
// ----------------------------------------------------------------------

/** 把任意角度（度）归一化到 (-180, 180]（与 Math.atan2 的返回范围一致） */
export function normalizeDegrees(deg: number): number {
    if (!Number.isFinite(deg)) {
        return 0;
    }
    let d = (((deg + 180) % 360) + 360) % 360 - 180; // [-180, 180)
    if (d === -180) {
        d = 180;
    }
    return d;
}

/** 把角度差归一化到 (-180, 180]，保证绕镜心旋转时始终走最短角（跨 ±180° 不跳变） */
export function normalizeAngleDeltaDeg(delta: number): number {
    return normalizeDegrees(delta);
}

/** 指针相对某点（镜面旋转轴）的极角（度，逆时针为正，范围 (-180, 180]） */
export function pointerAngleDeg(x: number, y: number, cx: number, cy: number): number {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(cx) || !Number.isFinite(cy)) {
        return 0;
    }
    const dx = x - cx;
    const dy = y - cy;
    if (dx === 0 && dy === 0) {
        return 0;
    }
    return (Math.atan2(dy, dx) * 180) / Math.PI;
}

/** 指针相对镜心的距离（px） */
export function pointerDistance(x: number, y: number, cx: number, cy: number): number {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(cx) || !Number.isFinite(cy)) {
        return 0;
    }
    return Math.hypot(x - cx, y - cy);
}

/** 拖拽旋转的最小有效半径（px）：指针太靠近镜心时极角不稳定，跳过该次角度增量 */
export const MIRROR_DRAG_MIN_RADIUS = 12;
/** 拖动判定阈值（px）：按下后移动超过该距离才视为拖动（否则按点击步进处理） */
export const MIRROR_DRAG_THRESHOLD_PX = 6;

/**
 * 拖拽旋转时根据指针极角增量计算镜面新角度（纯函数）。
 * 规则：镜面跟随指针绕镜心同向旋转（指针逆时针转 +Δθ，镜面角度也 +Δθ，仿真/Node.angle 均为逆时针为正）。
 * 指针距镜心 < minRadius 时极角不稳定，返回 angleDeg 不变（由调用方保留上一次有效极角）。
 */
export function dragMirrorAngle(
    currentAngleDeg: number,
    lastPointerDeg: number,
    currentPointerDeg: number,
    pointerRadius: number = MIRROR_DRAG_MIN_RADIUS,
    minRadius: number = MIRROR_DRAG_MIN_RADIUS,
): { angleDeg: number; deltaDeg: number; applied: boolean } {
    if (
        !Number.isFinite(currentAngleDeg) ||
        !Number.isFinite(lastPointerDeg) ||
        !Number.isFinite(currentPointerDeg) ||
        !Number.isFinite(pointerRadius) ||
        pointerRadius < minRadius
    ) {
        return { angleDeg: currentAngleDeg, deltaDeg: 0, applied: false };
    }
    const delta = normalizeAngleDeltaDeg(currentPointerDeg - lastPointerDeg);
    return { angleDeg: currentAngleDeg + delta, deltaDeg: delta, applied: true };
}

// ----------------------------------------------------------------------
// Boss 血条状态与 Canvas 尺寸校验（Step 5 性能与 UI 打磨）
// ----------------------------------------------------------------------

/** Boss 血条展示状态（纯数据，BattleUI 据此绘制顶部 Boss 血条） */
export interface BossBarState {
    /** 当前战场上是否存在存活的 Boss */
    visible: boolean;
    /** 当前血量（无 Boss 时为 0） */
    hp: number;
    /** 最大血量（无 Boss 时为 0） */
    maxHp: number;
    /** 血量比例 0~1（无 Boss 时为 0） */
    ratio: number;
    /** Boss 的仿真 id（无 Boss 时为 -1） */
    id: number;
    /** Boss 当前坐标（用于可选定位；无 Boss 时为 0） */
    x: number;
    y: number;
}

/** 无 Boss 时的空血条状态（冻结常量，只读） */
export const BOSS_BAR_NONE: Readonly<BossBarState> = Object.freeze({
    visible: false,
    hp: 0,
    maxHp: 0,
    ratio: 0,
    id: -1,
    x: 0,
    y: 0,
});

/**
 * 从敌人列表中提取 Boss 血条状态（纯函数）。
 * 规则：
 *  - 只统计 type === 'boss'、alive !== false 且 hp > 0 的敌人；
 *  - 若同屏存在多个存活 Boss（理论上不会，预留多 Boss），取血量绝对值最大者；
 *  - 无存活 Boss 时返回 { visible: false, ... }（共享冻结常量 BOSS_BAR_NONE 的副本）。
 */
export function getBossState(
    enemies: readonly { id?: number; type?: string; x?: number; y?: number; hp?: number; maxHp?: number; alive?: boolean }[] | null | undefined,
): BossBarState {
    if (!Array.isArray(enemies) || enemies.length === 0) {
        return { ...BOSS_BAR_NONE };
    }
    let best: BossBarState | null = null;
    for (const e of enemies) {
        if (!e || e.type !== 'boss' || e.alive === false) {
            continue;
        }
        const hp = typeof e.hp === 'number' && Number.isFinite(e.hp) ? Math.max(0, e.hp) : 0;
        const maxHp = typeof e.maxHp === 'number' && Number.isFinite(e.maxHp) ? Math.max(0, e.maxHp) : 0;
        if (maxHp <= 0 || hp <= 0) {
            continue;
        }
        const ratio = Math.max(0, Math.min(1, hp / maxHp));
        const id = typeof e.id === 'number' && Number.isFinite(e.id) ? e.id : -1;
        const x = typeof e.x === 'number' && Number.isFinite(e.x) ? e.x : 0;
        const y = typeof e.y === 'number' && Number.isFinite(e.y) ? e.y : 0;
        if (!best || hp > best.hp) {
            best = { visible: true, hp, maxHp, ratio, id, x, y };
        }
    }
    return best ?? { ...BOSS_BAR_NONE };
}

// ----------------------------------------------------------------------
// HUD 布局常量（BattleUI 与测试共用，保证顶栏 / Boss 血条 / 新手引导条互不重叠）
// ----------------------------------------------------------------------

/** 顶栏高度（关卡/波次/生命/金币），占据 [DESIGN_HEIGHT/2 - 56, DESIGN_HEIGHT/2] = [264, 320] */
export const HUD_TOP_BAR_HEIGHT = 56;
/** 底栏高度（技能列表/暂停按钮） */
export const HUD_BOTTOM_BAR_HEIGHT = 60;

/**
 * HUD 纵向布局（坐标原点画布中心，y 向上）：
 *  - 顶栏：y ∈ [264, 320]；
 *  - Boss 血条 host（高 40）：中心 242 → y ∈ [222, 262]，与顶栏底 264 保留 2px 间距，不侵入顶栏；
 *  - 新手引导条（高 36）：中心 202 → y ∈ [184, 220]，与 Boss 血条 host 底 222 保留 2px 间距。
 * 修改任一数值时请同步检查 hudLayoutRects() 的不重叠约束（单测覆盖）。
 */
export const HUD_LAYOUT = Object.freeze({
    topBarHeight: HUD_TOP_BAR_HEIGHT,
    bottomBarHeight: HUD_BOTTOM_BAR_HEIGHT,
    /** 顶栏底部 y（= 264），其上方属于顶栏区域 */
    topBarBottom: DESIGN_HEIGHT / 2 - HUD_TOP_BAR_HEIGHT,
    bossBar: Object.freeze({
        width: 420,
        height: 14,
        /** host 中心 y（242，唯一来源；host 占 [222, 262]，与顶栏底部 264 留 2px 间距） */
        y: 242,
        /** host 宽高（含左侧 BOSS 标题与上下留白） */
        hostWidth: 420 + 120,
        hostHeight: 14 + 26,
        /** 左侧「BOSS」标题宽度与距血条左边缘的额外间距 */
        titleWidth: 90,
        titleGap: 52,
    }),
    tutorialBar: Object.freeze({
        width: 460,
        height: 36,
        /** host 中心 y */
        y: 202,
    }),
    /**
     * 连击提示（放在右侧空白区：host 中心 (280, 140)，尺寸 200×64；即使按 maxScale=1.35 放大后
     * 范围约 x∈[145,415]、y∈[97,183]，仍避开顶部 HUD/引导条 [184,320]、底部 60px 栏、
     * 中央镜面（半径 ≤90）、左侧炮塔（x=-360）与敌方路径（右侧竖段 x=430、下方横段 y=-90/-290））。
     * 作为上层 UI 叠加，不拦截触摸（触摸仍穿透到 BattleRoot）。
     */
    combo: Object.freeze({
        width: 200,
        height: 64,
        /** host 中心 */
        x: 280,
        y: 140,
        /** 连线/徽标最大缩放（随连击数递增到该值） */
        maxScale: 1.35,
        /** 连击数达到该值时用最高阶配色（金/橙红） */
        highTier: 12,
        /** 中阶配色阈值 */
        midTier: 5,
    }),
    /** Boss 血条颜色阈值：ratio > high 用高血量色，ratio > low 用中血量色，否则低血量色 */
    bossHpHighRatio: 0.5,
    bossHpLowRatio: 0.25,
    /** Boss 血条重绘粒度：比例按 1/pctSteps 量化（200 → 0.5%） */
    bossPctSteps: 200,
});

/** 计算 HUD 三个纵向区域的上下边界（y 向上；bottom < top），供几何不重叠测试使用 */
export function hudLayoutRects(): {
    topBar: { bottom: number; top: number };
    bossHost: { bottom: number; top: number };
    tutorialHost: { bottom: number; top: number };
    bossGfx: { bottom: number; top: number };
    comboHost: { bottom: number; top: number; left: number; right: number };
} {
    const L = HUD_LAYOUT;
    const half = (h: number): number => h / 2;
    return {
        topBar: { bottom: L.topBarBottom, top: DESIGN_HEIGHT / 2 },
        bossHost: { bottom: L.bossBar.y - half(L.bossBar.hostHeight), top: L.bossBar.y + half(L.bossBar.hostHeight) },
        bossGfx: { bottom: L.bossBar.y - half(L.bossBar.height), top: L.bossBar.y + half(L.bossBar.height) },
        tutorialHost: {
            bottom: L.tutorialBar.y - half(L.tutorialBar.height),
            top: L.tutorialBar.y + half(L.tutorialBar.height),
        },
        comboHost: {
            bottom: L.combo.y - half(L.combo.height),
            top: L.combo.y + half(L.combo.height),
            left: L.combo.x - half(L.combo.width),
            right: L.combo.x + half(L.combo.width),
        },
    };
}

/**
 * 风险最小化：连击数 → 各档位（低/中/高）与缩放上限的纯函数约定。
 * 说明：comboHost 放在右侧空白区（x=350, y=140），默认不与顶栏/Boss/引导条/底栏/镜面/炮塔重叠；
 * 一帧内连击数从 0 直接跳到 ≥ minDisplay 视为「首次出现」，里程碑仅由 combo % milestoneStep === 0 判定。
 */

// ----------------------------------------------------------------------
// 连击反馈显示数据（纯函数，BattleUI / 测试共用）
// ----------------------------------------------------------------------

/** 连击档位：低/中/高（随连击数增强视觉：颜色、字号、缩放） */
export type ComboTier = 'low' | 'mid' | 'high';

/** 连击视觉状态（BattleUI 按此绘制） */
export interface ComboVisualState {
    /** 是否显示（combo >= ConfigManager.combo.minDisplay） */
    visible: boolean;
    /** 当前连击数 */
    combo: number;
    /** 档位 */
    tier: ComboTier;
    /** 文案：如 `5 连击` */
    text: string;
    /** 当前连击已激活的战斗收益文案；无收益时为空字符串 */
    rewardText: string;
    /** 缩放（随连击数逐渐增强，clamp 到 [1, maxScale]） */
    scale: number;
    /** 主色十六进制（低=蓝青 / 中=金橙 / 高=橙红） */
    color: string;
    /** 窗口剩余比例 0~1（用于透明度/进度条：1 为刚命中，0 为即将过期） */
    timerRatio: number;
    /** 是否处于里程碑（combo > 1 且为 milestoneStep 整数倍） */
    milestone: boolean;
}

export const COMBO_TIER_COLORS: Readonly<Record<ComboTier, string>> = Object.freeze({
    low: '#8FE3FF',
    mid: '#FFD54F',
    high: '#FF7A45',
});

/**
 * 根据当前连击数与剩余计时计算连击提示的视觉状态（纯函数，确定性）。
 * 规则：
 *  - combo < minDisplay（缺省 2）时不显示；显示文案为 `${combo} 连击`（命中瞬间为单次不显示）；
 *  - 档位：combo >= highTier（12）→ high；>= midTier（5）→ mid；否则 low；
 *  - 缩放随连击数线性增强：1 + (combo - minDisplay) * step，step=0.035，上限 maxScale（1.35），保证逐渐变强；
 *  - timerRatio = clamp(comboTimer / windowSec, 0, 1)；milestone = combo > 1 && combo % milestoneStep === 0。
 */
export function computeComboVisual(
    combo: number,
    comboTimer: number,
    overrides?: {
        minDisplay?: number;
        windowSec?: number;
        milestoneStep?: number;
        maxScale?: number;
        midTier?: number;
        highTier?: number;
    },
): ComboVisualState {
    const cfg = GameConfig.combo;
    const minDisplay = Math.max(2, Math.floor(overrides?.minDisplay ?? cfg.minDisplay));
    const windowSec = overrides?.windowSec ?? cfg.windowSec;
    const milestoneStep = Math.max(1, Math.floor(overrides?.milestoneStep ?? cfg.milestoneStep));
    const L = HUD_LAYOUT.combo;
    const maxScale = overrides?.maxScale ?? L.maxScale;
    const midTier = overrides?.midTier ?? L.midTier;
    const highTier = overrides?.highTier ?? L.highTier;
    const n = Number.isFinite(combo) ? Math.max(0, Math.floor(combo)) : 0;
    const visible = n >= minDisplay;
    const tier: ComboTier = n >= highTier ? 'high' : n >= midTier ? 'mid' : 'low';
    const rawScale = 1 + Math.max(0, n - minDisplay) * 0.035;
    const scale = Math.max(1, Math.min(maxScale, Number(rawScale.toFixed(3))));
    const ratio =
        windowSec > 0 && Number.isFinite(comboTimer) ? Math.max(0, Math.min(1, comboTimer / windowSec)) : 0;
    const milestoneLayers = Math.min(
        Math.floor(n / milestoneStep),
        Math.max(0, Math.floor(cfg.maxDamageBonusMilestones)),
    );
    const rewardText =
        visible && milestoneLayers > 0 && cfg.damageBonusPerMilestone > 0
            ? `伤害 +${Math.round(milestoneLayers * cfg.damageBonusPerMilestone * 100)}%`
            : '';
    return {
        visible,
        combo: n,
        tier,
        text: visible ? `${n} 连击` : '',
        rewardText,
        scale,
        color: COMBO_TIER_COLORS[tier],
        timerRatio: ratio,
        milestone: n > 1 && n % milestoneStep === 0,
    };
}

/** 画布实际尺寸与设计分辨率的一致性校验结果 */
export interface CanvasFitResult {
    /** 实际采用的 uiToSim 换算宽高（始终等于设计分辨率 960×640；BattlefieldConfig 固定） */
    simWidth: number;
    simHeight: number;
    /** Cocos Canvas 的 UITransform 实际宽高（未取到时为设计分辨率） */
    actualWidth: number;
    actualHeight: number;
    /** 实际尺寸是否与设计分辨率一致（容差 0.5px） */
    matches: boolean;
    /** 不一致时的说明（匹配时为空字符串） */
    warning: string;
}

/**
 * 校验 Canvas UITransform 尺寸是否为设计分辨率 960×640。
 *
 * 背景：BattlefieldConfig 与全部场景节点固定使用 960×640 逻辑坐标，GameManager 的 uiToSim 依赖
 * 「Canvas 宽高 = 设计分辨率」的假设；Canvas 若因适配策略变成其它尺寸（如 FIX_HEIGHT 下的更宽屏），
 * 直接用实际宽高换算会把触摸点整体偏移。本函数在尺寸不一致时给出警告，并返回设计分辨率作为换算基准，
 * 由 Canvas 的适配（SHOW_ALL 加黑边 / FIT_HEIGHT 等）负责把可见区域映射回 960×640 设计坐标系，
 * 而不是拉伸场景（详见 README「Canvas 适配策略」）。
 *
 * @param actualWidth Canvas UITransform.width（<=0 或非法时视为设计宽度）
 * @param actualHeight Canvas UITransform.height（<=0 或非法时视为设计高度）
 */
export function validateCanvasSize(actualWidth: number, actualHeight: number): CanvasFitResult {
    const w = Number.isFinite(actualWidth) && actualWidth > 0 ? actualWidth : DESIGN_WIDTH;
    const h = Number.isFinite(actualHeight) && actualHeight > 0 ? actualHeight : DESIGN_HEIGHT;
    const matches = Math.abs(w - DESIGN_WIDTH) <= 0.5 && Math.abs(h - DESIGN_HEIGHT) <= 0.5;
    const warning = matches
        ? ''
        : `Canvas 尺寸 ${w}×${h} 与设计分辨率 ${DESIGN_WIDTH}×${DESIGN_HEIGHT} 不一致：保持 960×640 逻辑坐标与 uiToSim 换算基准，` +
          `请将 Canvas 设计分辨率设为 ${DESIGN_WIDTH}×${DESIGN_HEIGHT} 并使用 SHOW_ALL/FIT_HEIGHT 适配（见 README）。`;
    return {
        simWidth: DESIGN_WIDTH,
        simHeight: DESIGN_HEIGHT,
        actualWidth: w,
        actualHeight: h,
        matches,
        warning,
    };
}

/**
 * 仿真逆时针角度（度）→ Cocos 3.x 2D Node.angle（度）。
 * Cocos 3.x 的 node.angle 与仿真一致同为「逆时针为正」（标准数学/右手系），直接返回原值，不取负。
 *  - rotateMirror(15) 使 angleDeg 减 15（顺时针）；node.angle = angleDeg 在 Cocos 中即视觉顺时针 15°；
 *  - 默认 mirror angleDeg=135 → 视觉长轴沿 135°（左上-右下）。
 */
export function ccwDegToNodeAngle(deg: number): number {
    return Number.isFinite(deg) ? deg : 0;
}

/**
 * 仿真方向弧度（atan2(vy, vx)，逆时针为正）→ Cocos 3.x 2D Node.angle（度）。
 *  - 向右 (vx>0, vy=0)：atan2=0 → node.angle=0（朝右）；
 *  - 向上 (vx=0, vy>0)：atan2=+90° → node.angle=+90（Cocos 逆时针 → 视觉朝上）。
 */
export function angleRadToNodeAngle(rad: number): number {
    return Number.isFinite(rad) ? (rad * 180) / Math.PI : 0;
}

/**
 * 镜面点击命中判定：点击点到旋转矩形（镜面）的距离 ≤ halfThickness + clickPadding。
 * 等价于以点击点为圆心、半径 (halfThickness + clickPadding) 的圆与镜面矩形相交（复用 ReflectMath.circleVsMirror）。
 * 注意：circleVsMirror 判定的是「点到矩形最近点的距离 ≤ radius」，radius = halfThickness + clickPadding；
 * 因此厚度方向上的命中极限是 2×halfThickness + clickPadding（例如 4+4+20=28px）。
 */
export function hitTestMirror(x: number, y: number, shape: MirrorShape, clickPadding: number): boolean {
    const pad = Number.isFinite(clickPadding) ? Math.max(0, clickPadding) : 0;
    const radius = shape.halfThickness + pad;
    return circleVsMirror(x, y, radius, shape).hit;
}

/**
 * 在多面镜子中选出点击命中的那一面；多个命中时取镜面中心离点击点最近者；未命中返回 -1。
 */
export function pickHitMirror(
    x: number,
    y: number,
    shapes: readonly MirrorShape[],
    clickPadding: number,
): number {
    let best = -1;
    let bestDistSq = Infinity;
    for (let i = 0; i < shapes.length; i++) {
        const shape = shapes[i];
        if (!hitTestMirror(x, y, shape, clickPadding)) {
            continue;
        }
        const dx = x - shape.cx;
        const dy = y - shape.cy;
        const distSq = dx * dx + dy * dy;
        if (distSq < bestDistSq) {
            bestDistSq = distSq;
            best = i;
        }
    }
    return best;
}

// ----------------------------------------------------------------------
// 资源命名与显示尺寸
// ----------------------------------------------------------------------

/** 反射镜类型 → 贴图名（普通 mirror_normal 灰蓝 / 强化 mirror_blue 亮蓝 / 分裂 mirror_purple 紫） */
export function mirrorTextureName(kind?: MirrorKind): string {
    if (kind === '强化') {
        return 'mirror_blue';
    }
    if (kind === '分裂') {
        return 'mirror_purple';
    }
    return 'mirror_normal';
}

/** 怪物类型 → 贴图名（normal 绿 / fast 紫 / tank 蓝 / boss 红） */
export function enemyTextureName(type: EnemyType): string {
    switch (type) {
        case 'fast':
            return 'enemy_fast_purple';
        case 'tank':
            return 'enemy_tank_blue';
        case 'boss':
            return 'enemy_boss_red';
        case 'normal':
        default:
            return 'enemy_normal_green';
    }
}

/** 怪物无贴图时的占位颜色（与素材规范一致：普通绿、快速紫、重甲蓝、Boss 红） */
export function enemyFallbackColor(type: EnemyType): string {
    switch (type) {
        case 'fast':
            return '#A66BFF';
        case 'tank':
            return '#4F8FE0';
        case 'boss':
            return '#FF4A3D';
        case 'normal':
        default:
            return '#4CD964';
    }
}

/** 子弹状态 → 贴图名（暴击弹 bullet_critical 金、分裂弹 bullet_split 紫、其余 bullet_normal 蓝） */
export function bulletTextureName(state: { isCrit: boolean; isSplit: boolean }): string {
    if (state.isCrit) {
        return 'bullet_critical';
    }
    if (state.isSplit) {
        return 'bullet_split';
    }
    return 'bullet_normal';
}

/**
 * 战斗特效贴图名映射（单帧贴图 / 序列帧 key）。
 * 对应 GameManager.spawnFx / processFx 各特效分支：
 *  - chain：特效图 effect_chain_lightning（序列帧用 Graphics 折线回退，底图可作为首帧）
 *  - hit：暴击 effect_critical_star，普通 effect_ice_burst（受击火花序列帧 hit_spark 另由 hitSpark 分支播放）
 *  - reflect：镜面反弹序列帧 mirror_bounce
 *  - split：effect_purple_ring
 *  - reachEnd：effect_explosion
 *  - deathBurst：explosion 序列帧（回退 effect_explosion + effect_smoke / shockwave_ring）
 */
export const EFFECT_TEXTURE_NAMES = Object.freeze({
    chain: 'effect_chain_lightning',
    hitCrit: 'effect_critical_star',
    hitNormal: 'effect_ice_burst',
    hitSpark: 'hit_spark',
    reflect: 'mirror_bounce',
    split: 'effect_purple_ring',
    reachEnd: 'effect_explosion',
    smoke: 'effect_smoke',
    shockwave: 'shockwave_ring',
} as const);

/** 特效类型 → 特效贴图/动画名（供 GameManager 与测试共用） */
export function effectTextureName(
    fx: 'chain' | 'hitCrit' | 'hitNormal' | 'hitSpark' | 'reflect' | 'split' | 'reachEnd' | 'smoke' | 'shockwave',
): string {
    return EFFECT_TEXTURE_NAMES[fx];
}

/** 怪物显示边长（px）：由碰撞半径换算，限制在 [48, 132]，避免过小/与路径冲突 */
export function enemyDisplaySize(radius: number): number {
    const raw = Number.isFinite(radius) && radius > 0 ? radius * ENEMY_SIZE_FACTOR : 60;
    return Math.round(Math.max(ENEMY_MIN_DISPLAY, Math.min(ENEMY_MAX_DISPLAY, raw)));
}

// ----------------------------------------------------------------------
// UI 文案格式化
// ----------------------------------------------------------------------

/** 金币文案：`金币 123` */
export function formatGold(gold: number): string {
    const n = Number.isFinite(gold) ? Math.max(0, Math.floor(gold)) : 0;
    return `金币 ${n}`;
}

/** 波次文案：waveIndex<=0 表示尚未开始首波 */
export function formatWave(waveIndex: number, totalWaves: number): string {
    const total = Number.isFinite(totalWaves) ? Math.max(0, Math.floor(totalWaves)) : 0;
    const w = Number.isFinite(waveIndex) ? Math.max(0, Math.floor(waveIndex)) : 0;
    if (w <= 0) {
        return `准备阶段 / 共 ${total} 波`;
    }
    return `第 ${Math.min(w, total)} / ${total} 波`;
}

/** 生命文案：`生命 5/5` */
export function formatLife(life: number, maxLives: number): string {
    const max = Number.isFinite(maxLives) ? Math.max(0, Math.floor(maxLives)) : 0;
    const cur = Number.isFinite(life) ? Math.max(0, Math.min(max, Math.floor(life))) : 0;
    return `生命 ${cur}/${max}`;
}

/** 关卡标题：`第 1 关 · 基地外围` */
export function formatLevelTitle(level: number): string {
    if (!Number.isInteger(level) || level < 1 || level > LEVEL_COUNT) {
        return `第 ${level} 关`;
    }
    return getLevelConfig(level).name;
}

/** 关卡卡片副标题（简介） */
export function getLevelDesc(level: number): string {
    if (!Number.isInteger(level) || level < 1 || level > LEVEL_COUNT) {
        return '';
    }
    return getLevelConfig(level).desc;
}

/** 关卡状态：已通关 / 已解锁 / 未解锁 */
export function getLevelStatus(level: number, clearedLevels: readonly number[]): 'cleared' | 'unlocked' | 'locked' {
    if (clearedLevels.includes(level)) {
        return 'cleared';
    }
    return isLevelUnlocked(level, clearedLevels) ? 'unlocked' : 'locked';
}

/** 技能稀有度文案 */
export function skillRarityLabel(rarity: SkillRarity): string {
    switch (rarity) {
        case 'rare':
            return '稀有';
        case 'epic':
            return '史诗';
        case 'common':
        default:
            return '普通';
    }
}

/** 技能稀有度卡片主色（common 蓝 / rare 紫 / epic 金） */
export function skillRarityColor(rarity: SkillRarity): string {
    switch (rarity) {
        case 'rare':
            return '#9B51E0';
        case 'epic':
            return '#F2A93B';
        case 'common':
        default:
            return '#2F80ED';
    }
}

/** 技能卡片文字数据（纯数据，由 SkillUI 渲染） */
export interface SkillCardData {
    id: string;
    name: string;
    desc: string;
    rarity: SkillRarity;
    rarityLabel: string;
    rarityColor: string;
    direction: SkillDirection;
    levelText: string;
}

/** 把技能定义转为技能卡片展示数据 */
export function toSkillCardData(skill: SkillDef): SkillCardData {
    return {
        id: skill.id,
        name: skill.name,
        desc: skill.desc,
        rarity: skill.rarity,
        rarityLabel: skillRarityLabel(skill.rarity),
        rarityColor: skillRarityColor(skill.rarity),
        direction: skill.direction,
        levelText: `最高 ${skill.maxLevel} 级`,
    };
}

// ----------------------------------------------------------------------
// 炮塔升级界面数据
// ----------------------------------------------------------------------

export interface UpgradeRowData {
    id: UpgradeId;
    name: string;
    desc: string;
    level: number;
    maxLevel: number;
    /** 升到下一级的价格；已满级返回 null */
    cost: number | null;
    maxed: boolean;
    affordable: boolean;
}

/** 生成永久升级列表展示数据（顺序与 UPGRADE_IDS 一致） */
export function buildUpgradeRows(
    gold: number,
    upgrades: Partial<Record<UpgradeId, number>>,
): UpgradeRowData[] {
    const safeGold = Number.isFinite(gold) ? Math.max(0, Math.floor(gold)) : 0;
    const rows: UpgradeRowData[] = [];
    for (const id of UPGRADE_IDS) {
        const def = UPGRADE_DEFS[id];
        const raw = upgrades[id];
        const lv = typeof raw === 'number' && Number.isFinite(raw) ? Math.max(0, Math.min(def.maxLevel, Math.floor(raw))) : 0;
        const cost = getUpgradeCost(id, lv);
        rows.push({
            id,
            name: def.name,
            desc: def.desc,
            level: lv,
            maxLevel: def.maxLevel,
            cost,
            maxed: cost === null,
            affordable: cost !== null && safeGold >= cost,
        });
    }
    return rows;
}

// ----------------------------------------------------------------------
// 结算数据
// ----------------------------------------------------------------------

export interface ResultSummaryInput {
    won: boolean;
    level: number;
    /** 失败时已到达的波次（胜利时可传 totalWaves） */
    waveIndex: number;
    killCount: number;
    /** 当局击杀金币（sim.battleGold） */
    battleGold: number;
    /** 通关奖励（sim.rewardGold，失败时应为 0） */
    rewardGold: number;
    /** 是否已经通过激励视频把通关奖励翻倍 */
    goldDoubled: boolean;
    /** 通关后（markLevelCleared 之后）的已通关列表 */
    clearedLevels: readonly number[];
    /** 写入金币后的存档金币 */
    saveGold: number;
    /** 翻倍倍率，缺省取 GameConfig.economy.adGoldDoubleMultiplier */
    adGoldDoubleMultiplier?: number;
}

export interface ResultSummary {
    won: boolean;
    level: number;
    levelName: string;
    title: string;
    killCount: number;
    battleGold: number;
    /** 通关基础奖励（失败为 0） */
    rewardGold: number;
    /** 翻倍额外追加的金币（未翻倍/失败为 0） */
    doubleExtraGold: number;
    /** 当局实际入账的金币（battleGold + rewardGold + doubleExtraGold） */
    totalGold: number;
    goldDoubled: boolean;
    /** 结算后存档里的金币总额 */
    saveGold: number;
    /** 失败时抵达波次（胜利为 undefined） */
    reachedWave?: number;
    /** 下一关编号；不可进入（已通关最后一关或未解锁）时为 null */
    nextLevel: number | null;
    canNextLevel: boolean;
}

/** 通关金币翻倍额外追加的数量：floor(rewardGold × (倍率 - 1))，失败/非法输入为 0 */
export function adGoldDoubleExtra(rewardGold: number, multiplier: number = GameConfig.economy.adGoldDoubleMultiplier): number {
    if (!Number.isFinite(rewardGold) || rewardGold <= 0 || !Number.isFinite(multiplier) || multiplier <= 1) {
        return 0;
    }
    return Math.floor(rewardGold * (multiplier - 1));
}

/** 计算胜利/失败结算界面所需全部数据（纯函数）。level 会被规整到 [1, LEVEL_COUNT] 的整数。 */
export function computeResultSummary(input: ResultSummaryInput): ResultSummary {
    const won = !!input.won;
    const rawLevel = Number.isFinite(input.level) ? Math.floor(input.level) : 1;
    const level = Math.max(1, Math.min(LEVEL_COUNT, rawLevel));
    const battleGold = Number.isFinite(input.battleGold) ? Math.max(0, Math.floor(input.battleGold)) : 0;
    const killCount = Number.isFinite(input.killCount) ? Math.max(0, Math.floor(input.killCount)) : 0;
    const saveGold = Number.isFinite(input.saveGold) ? Math.max(0, Math.floor(input.saveGold)) : 0;
    const rewardGold = won
        ? input.rewardGold > 0
            ? Math.floor(input.rewardGold)
            : getClearBonus(level)
        : 0;
    const goldDoubled = won && !!input.goldDoubled;
    const doubleExtraGold = goldDoubled ? adGoldDoubleExtra(rewardGold, input.adGoldDoubleMultiplier) : 0;
    const totalGold = battleGold + rewardGold + doubleExtraGold;

    let nextLevel: number | null = null;
    if (won && level < LEVEL_COUNT) {
        const cleared = new Set(input.clearedLevels);
        cleared.add(level);
        if (isLevelUnlocked(level + 1, Array.from(cleared))) {
            nextLevel = level + 1;
        }
    }

    const levelName = formatLevelTitle(level);
    return {
        won,
        level,
        levelName,
        title: won ? (level >= LEVEL_COUNT ? '全部关卡通关！' : '战斗胜利') : '防线失守',
        killCount,
        battleGold,
        rewardGold,
        doubleExtraGold,
        totalGold,
        goldDoubled,
        saveGold,
        reachedWave: won ? undefined : Math.max(0, Math.floor(input.waveIndex)),
        nextLevel,
        canNextLevel: nextLevel !== null,
    };
}

// ----------------------------------------------------------------------
// 结算界面布局常量（ResultUI 与测试共用，保证 6 行数据不与按钮重叠）
// ----------------------------------------------------------------------

/** 结算面板纵向布局（坐标相对面板中心，x 向右、y 向上；范围 [-panelH/2, panelH/2]） */
export const RESULT_PANEL_LAYOUT = Object.freeze({
    panelW: 520,
    panelH: 520,
    /** 标题「战斗胜利/防线失守」中心 y 与高度 */
    titleY: 206,
    titleH: 60,
    /** 关卡名副标题中心 y 与高度 */
    levelY: 156,
    levelH: 28,
    /** 数据行：第 i 行中心 y = rowStartY - i × rowStep，每行高度 rowH；最多 maxRows 行（胜利翻倍后 6 行） */
    rowStartY: 106,
    rowStep: 34,
    rowH: 28,
    maxRows: 6,
    /** 按钮宽高与两行按钮中心 y */
    btnW: 200,
    btnH: 52,
    btnY1: -128,
    btnY2: -198,
});

/** 第 index 行（0-based）数据行的中心 y */
export function resultRowY(index: number): number {
    return RESULT_PANEL_LAYOUT.rowStartY - index * RESULT_PANEL_LAYOUT.rowStep;
}

/** count 行数据时最后一行的底部 y（越大表示越靠上） */
export function resultRowsBottom(count: number): number {
    const n = Math.max(1, Math.floor(count));
    return resultRowY(n - 1) - RESULT_PANEL_LAYOUT.rowH / 2;
}

/** 第一行数据顶部 y */
export function resultRowsTop(): number {
    return RESULT_PANEL_LAYOUT.rowStartY + RESULT_PANEL_LAYOUT.rowH / 2;
}

/** 第一行按钮顶部 y */
export function resultButtonTop(): number {
    return RESULT_PANEL_LAYOUT.btnY1 + RESULT_PANEL_LAYOUT.btnH / 2;
}

/** 第二行按钮底部 y */
export function resultButtonBottom(): number {
    return RESULT_PANEL_LAYOUT.btnY2 - RESULT_PANEL_LAYOUT.btnH / 2;
}

/** 关卡名副标题底部 y */
export function resultLevelBottom(): number {
    return RESULT_PANEL_LAYOUT.levelY - RESULT_PANEL_LAYOUT.levelH / 2;
}

// ----------------------------------------------------------------------
// 技能卡片布局常量（SkillUI 与测试共用，保证各元素不重叠）
// ----------------------------------------------------------------------

/** 技能卡片纵向布局（坐标相对卡片中心，卡片范围 [-300/2, 300/2] = [-150, 150]） */
export const SKILL_CARD_LAYOUT = Object.freeze({
    width: 252,
    height: 300,
    /** 稀有度色带 */
    bandY: 116,
    bandH: 34,
    /** 技能名称 */
    nameY: 58,
    nameH: 44,
    /** 分隔线 */
    dividerY: 24,
    dividerH: 2,
    /** 描述文本盒（verticalAlign TOP，从盒顶向下绘制） */
    descY: -26,
    descH: 84,
    /** 最高等级提示 */
    levelY: -86,
    levelH: 24,
    /** 「选择」按钮（整卡也可点击） */
    buttonY: -124,
    buttonH: 42,
});

/**
 * 技能选择提示副标题（准确描述 shouldOfferSkillChoice 的触发时机）：
 * 如「每完成 2 波可选择一项强化（第 2 / 4 / 6 / 8 波后）」。
 */
export function skillChoiceHintText(): string {
    const total = Math.max(1, Math.floor(GameConfig.wave.totalWavesPerLevel));
    const every = Math.max(1, Math.floor(GameConfig.wave.skillChoiceEveryWaves));
    const waves: number[] = [];
    for (let w = 1; w <= total; w++) {
        if (shouldOfferSkillChoice(w)) {
            waves.push(w);
        }
    }
    if (waves.length === 0) {
        return `每完成 ${every} 波可选择一项强化`;
    }
    return `每完成 ${every} 波可选择一项强化（第 ${waves.join(' / ')} 波后）`;
}
