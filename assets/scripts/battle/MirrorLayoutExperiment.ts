/**
 * MirrorLayoutExperiment —— 实验性镜面槽位几何计算
 *
 * 仅用于自动化模拟。不会修改 DEFAULT_BATTLEFIELD，也不会改变炮塔、敌人路径、数值或正式 UI。
 *
 * 槽位计算只使用当前真实参数：
 *  - 炮口坐标（炮塔中心 + 炮管长度）；
 *  - 子弹半径和镜面旋转后的 x 方向半宽；
 *  - 战场边界；
 *  - 右侧 S1 路径与最大敌人半径的保守视觉/几何安全距离。
 *
 * 注意：敌人本身不与镜面发生碰撞；这里的路径安全距离是为了避免实验槽位在视觉上压到 S1，
 * 不是新增敌人-镜面碰撞规则。
 */

import { GameConfig } from '../core/ConfigManager';
import { cloneBattlefield, DEFAULT_BATTLEFIELD, type BattlefieldConfig, type MirrorPlacement } from './BattlefieldConfig';
import { circleVsMirror, type MirrorShape } from './ReflectMath';
import type { LayoutId } from './BattleStats';

export interface MirrorSlot {
    id: LayoutId;
    label: string;
    x: number;
    y: number;
    angleDeg: number;
    /** 是否与当前正式默认坐标相同（A 为原始默认，C 为预设中央槽对照） */
    isCurrentDefault: boolean;
}

export interface SlotGeometry {
    angleDeg: number;
    angleRad: number;
    mirrorHalfExtentX: number;
    mirrorHalfExtentY: number;
    muzzleX: number;
    minCenterX: number;
    maxCenterX: number;
    spacing: number;
    pathClearance: number;
    towerInteractionPadding: number;
}

export interface SlotValidation {
    valid: boolean;
    errors: string[];
    geometry: SlotGeometry;
    slot: MirrorSlot;
}

const DEG2RAD = Math.PI / 180;
/** 实验槽位与炮口/镜面边缘之间的保守交互间距；不是战斗数值 */
const TOWER_INTERACTION_PADDING = 20;
/** 实验槽位与 S1 敌人路径之间的保守视觉安全间距；不是新增碰撞体 */
const PATH_CLEARANCE = 12;
/** 用于计算 S1 最大敌人占位的半径（Boss），来自 GameConfig.enemies.boss.radius */
const MAX_ENEMY_RADIUS = GameConfig.enemies.boss.radius;

function mirrorExtent(angleDeg: number): { x: number; y: number } {
    const angleRad = angleDeg * DEG2RAD;
    const cos = Math.abs(Math.cos(angleRad));
    const sin = Math.abs(Math.sin(angleRad));
    return {
        x: GameConfig.mirror.halfLength * cos + GameConfig.mirror.halfThickness * sin,
        y: GameConfig.mirror.halfLength * sin + GameConfig.mirror.halfThickness * cos,
    };
}

/**
 * 计算水平入射通道上的安全槽位范围和左右间距。
 *
 * 左界保证镜面最左端与炮口/子弹之间保留交互间距；
 * 右界保证镜面最右端与 S1 路径中心线、Boss 半径和视觉间距不重叠。
 * spacing 取可用区间四等分后的整数步长，使 B/C/D 围绕当前中央位置等距分布。
 */
export function computeSlotGeometry(angleDeg: number = DEFAULT_BATTLEFIELD.mirror.angleDeg): SlotGeometry {
    const ext = mirrorExtent(angleDeg);
    const muzzleX = DEFAULT_BATTLEFIELD.tower.x + DEFAULT_BATTLEFIELD.tower.barrelLength;
    const minCenterX =
        muzzleX +
        GameConfig.bullet.radius +
        ext.x +
        TOWER_INTERACTION_PADDING;

    const s1X = DEFAULT_BATTLEFIELD.enemyPath[0].x;
    const maxCenterX =
        s1X -
        MAX_ENEMY_RADIUS -
        ext.x -
        PATH_CLEARANCE;

    const spacing = Math.floor((maxCenterX - minCenterX) / 4);

    return {
        angleDeg,
        angleRad: angleDeg * DEG2RAD,
        mirrorHalfExtentX: ext.x,
        mirrorHalfExtentY: ext.y,
        muzzleX,
        minCenterX,
        maxCenterX,
        spacing,
        pathClearance: PATH_CLEARANCE,
        towerInteractionPadding: TOWER_INTERACTION_PADDING,
    };
}

/** 构造 A/B/C/D 四个实验槽；A 保留正式默认坐标，C 是等距槽位中的中央槽 */
export function createMirrorSlots(geometry?: SlotGeometry): MirrorSlot[] {
    const geo = geometry ?? computeSlotGeometry();
    const currentX = DEFAULT_BATTLEFIELD.mirror.x;
    return [
        {
            id: 'A',
            label: '当前中央默认位置',
            x: currentX,
            y: DEFAULT_BATTLEFIELD.mirror.y,
            angleDeg: DEFAULT_BATTLEFIELD.mirror.angleDeg,
            isCurrentDefault: true,
        },
        {
            id: 'B',
            label: '左侧预设槽',
            x: currentX - geo.spacing,
            y: 0,
            angleDeg: DEFAULT_BATTLEFIELD.mirror.angleDeg,
            isCurrentDefault: false,
        },
        {
            id: 'C',
            label: '中央预设槽',
            x: currentX,
            y: 0,
            angleDeg: DEFAULT_BATTLEFIELD.mirror.angleDeg,
            isCurrentDefault: true,
        },
        {
            id: 'D',
            label: '右侧预设槽',
            x: currentX + geo.spacing,
            y: 0,
            angleDeg: DEFAULT_BATTLEFIELD.mirror.angleDeg,
            isCurrentDefault: false,
        },
    ];
}

function shapeFor(slot: MirrorSlot): MirrorShape {
    return {
        cx: slot.x,
        cy: slot.y,
        angleRad: slot.angleDeg * DEG2RAD,
        halfLength: GameConfig.mirror.halfLength,
        halfThickness: GameConfig.mirror.halfThickness,
    };
}

/** 沿水平炮口射线做离散几何碰撞检查；只验证射线能到达镜面，不模拟敌人 */
export function horizontalRayHitsMirror(slot: MirrorSlot): boolean {
    const shape = shapeFor(slot);
    const startX = DEFAULT_BATTLEFIELD.tower.x + DEFAULT_BATTLEFIELD.tower.barrelLength;
    const endX = slot.x + shape.halfLength;
    for (let x = startX; x <= endX; x += 1) {
        const hit = circleVsMirror(x, 0, GameConfig.bullet.radius, shape);
        if (hit.hit) {
            return true;
        }
    }
    return false;
}

/** 静态合法性校验：边界、炮口间距、S1 安全距离、水平射线命中 */
export function validateSlot(slot: MirrorSlot, geometry?: SlotGeometry): SlotValidation {
    const geo = geometry ?? computeSlotGeometry();
    const errors: string[] = [];
    const ext = mirrorExtent(slot.angleDeg);

    if (!Number.isFinite(slot.x) || !Number.isFinite(slot.y)) {
        errors.push('槽位坐标必须是有限数值');
    }
    if (Math.abs(slot.y) > 1e-9) {
        errors.push('本次水平入射实验要求镜面 y=0');
    }
    if (slot.x - ext.x < -DEFAULT_BATTLEFIELD.width / 2) {
        errors.push('镜面左边缘超出战场宽度');
    }
    if (slot.x + ext.x > DEFAULT_BATTLEFIELD.width / 2) {
        errors.push('镜面右边缘超出战场宽度');
    }
    if (slot.x - ext.x < geo.muzzleX + GameConfig.bullet.radius + geo.towerInteractionPadding) {
        errors.push('镜面与炮口/炮塔交互间距不足');
    }
    if (slot.x > geo.maxCenterX) {
        // maxCenterX 已包含 S1 半径、镜面半宽和 pathClearance。
        errors.push('镜面与 S1 路径安全距离不足');
    }
    if (!horizontalRayHitsMirror(slot)) {
        errors.push('水平炮口射线未能命中镜面');
    }

    return { valid: errors.length === 0, errors, geometry: geo, slot };
}

/** 生成一份可直接传给 BattleSimulation 的实验战场副本；不修改 DEFAULT_BATTLEFIELD */
export function createExperimentBattlefield(slot: MirrorSlot): BattlefieldConfig {
    const battlefield = cloneBattlefield(DEFAULT_BATTLEFIELD);
    const mirror: MirrorPlacement = {
        x: slot.x,
        y: slot.y,
        angleDeg: slot.angleDeg,
        kind: DEFAULT_BATTLEFIELD.mirror.kind,
    };
    battlefield.mirror = mirror;
    return battlefield;
}

/** 可复现的 Mulberry32 伪随机数生成器 */
export function createSeededRng(seed: number): () => number {
    let a = seed >>> 0;
    return function next(): number {
        a |= 0;
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
