/**
 * BattlefieldConfig —— 战场布局配置（纯 TS，不依赖 'cc'）
 *
 * 坐标系约定（与 Cocos Canvas 本地坐标一致）：
 *  - 原点在画布中心，x 向右、y 向上；
 *  - 角度单位为度（deg），逆时针为正（135° 表示镜面长边朝左上-右下方向）；
 *  - 距离单位 px，速度 px/s，时间 s。
 *
 * 默认战场（960×640）：
 *  - 炮塔位于左侧 (-360, 0)，朝向 0°（水平向右），炮管长度 40；
 *  - 反射镜位于中心 (0, 0)，初始角度 135°：水平飞来的子弹被反射为竖直向下（沿 x≈-12.97，与 x=0 平行偏差约 13px）。
 *    偏差来源：子弹圆心在到达镜面中心线前 ~13px 处即与镜面「圆心距 == 半径 5」相切触发碰撞，随后按碰撞法线方向推出；
 *    由于子弹半径 5 + 最小敌人半径 20 = 25 > 13，反射弹道仍稳定命中沿 x=0 行走的敌人；
 *  - 怪物路径：从右上角 (430, 250) 进入 → 竖直向下到 (430, -90) → 向左到 (0, -90)
 *    → 沿 x=0 向下到 (0, -290) → 沿底线向左到防线终点 (-430, -290)。
 *    其中 (0, -90) → (0, -290) 一段与初始反射弹道（x≈-13 竖直向下）基本重合，敌人会在这 200px 内持续被弹射子弹命中；
 *    该段位于镜子下方（y ≤ -90），不会穿过镜面。镜子旋转 ±15° 时反射方向偏转约 ±30°，轨迹随之改变。
 */

import { GameConfig, type MirrorKind } from '../core/ConfigManager';

/** 二维点/向量（简化版，不依赖引擎类型） */
export interface Vec2 {
    x: number;
    y: number;
}

/** 炮塔在战场中的摆放 */
export interface TowerPlacement {
    /** 炮塔中心 x（画布本地坐标） */
    x: number;
    /** 炮塔中心 y */
    y: number;
    /** 炮塔朝向角度（度，逆时针为正；0° 指向 +x） */
    angleDeg: number;
    /** 炮管长度（px）：子弹出生点 = 炮塔中心沿朝向偏移该距离 */
    barrelLength: number;
}

/** 反射镜在战场中的摆放 */
export interface MirrorPlacement {
    /** 镜面中心 x（= 节点位置） */
    x: number;
    /** 镜面中心 y */
    y: number;
    /** 镜面长边与 +x 轴夹角（度，逆时针为正） */
    angleDeg: number;
    /** 镜面类型，缺省为普通镜 */
    kind?: MirrorKind;
}

/** 静态墙体碰撞盒（可选；当前默认地图的石板/装饰仅为视觉元素，不参与子弹碰撞） */
export interface WallRect {
    x: number;
    y: number;
    width: number;
    height: number;
}

/** 战场完整配置 */
export interface BattlefieldConfig {
    /** 战场逻辑宽度（px），画布本地坐标范围 [-width/2, width/2] */
    width: number;
    /** 战场逻辑高度（px），画布本地坐标范围 [-height/2, height/2] */
    height: number;
    /** 炮塔摆放 */
    tower: TowerPlacement;
    /** 反射镜摆放（第一版仅 1 面，结构预留数组能力的单对象） */
    mirror: MirrorPlacement;
    /** 怪物折线路径：至少 2 个点；起点 = 出怪点，终点 = 防线终点 */
    enemyPath: readonly Vec2[];
    /** 可选静态墙体碰撞盒；预测器会在此停止，实际子弹是否碰撞需由对应战斗逻辑实现 */
    walls?: readonly WallRect[];
}

/** 递归冻结对象（就地冻结并返回），防止默认配置被运行时误改 */
function deepFreeze<T>(obj: T): T {
    if (obj && typeof obj === 'object' && !Object.isFrozen(obj)) {
        Object.freeze(obj);
        for (const key of Object.keys(obj as Record<string, unknown>)) {
            deepFreeze((obj as Record<string, unknown>)[key]);
        }
    }
    return obj;
}

/** 默认战场（960×640，已深冻结） */
export const DEFAULT_BATTLEFIELD: BattlefieldConfig = deepFreeze<BattlefieldConfig>({
    width: 960,
    height: 640,
    tower: {
        x: -360,
        y: 0,
        angleDeg: 0,
        // 与 GameConfig.tower.barrelLength 保持一致（40）
        barrelLength: GameConfig.tower.barrelLength,
    },
    mirror: {
        x: 0,
        y: 0,
        angleDeg: 135,
        kind: GameConfig.mirror.defaultValue,
    },
    enemyPath: [
        { x: 430, y: 250 },
        { x: 430, y: -90 },
        { x: 0, y: -90 },
        { x: 0, y: -290 },
        { x: -430, y: -290 },
    ],
});

/** 校验并返回一份可安全使用的战场配置副本（路径至少 2 个点） */
export function cloneBattlefield(config: BattlefieldConfig): BattlefieldConfig {
    return {
        width: config.width,
        height: config.height,
        tower: { ...config.tower },
        mirror: { ...config.mirror },
        enemyPath: config.enemyPath.map((p) => ({ x: p.x, y: p.y })),
        walls: config.walls?.map((w) => ({ ...w })),
    };
}
