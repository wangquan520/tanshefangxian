/**
 * BattlefieldArt —— 战斗地图视觉层（只负责素材摆放，不参与路径/碰撞/移动）
 *
 * 路径坐标仍然来自 BattlefieldConfig.DEFAULT_BATTLEFIELD.enemyPath；
 * 本模块只根据这些点铺设石板、道路、转角平台、阴影和边缘装饰。
 * 节点统一挂在 GameManager 的 BackgroundLayer 下，不改变现有战斗层、节点名和事件。
 */

import { Color, Graphics, Node } from 'cc';
import { createGraphicsNode, createUINode } from '../ui/uiWidgets';
import { addArtSprite } from '../ui/ArtSprites';

export interface MapPoint {
    x: number;
    y: number;
}

interface MapDecoration {
    x: number;
    y: number;
    size: number;
    asset: string;
    angle?: number;
    shadowWidth?: number;
    shadowHeight?: number;
}

const GROUND_TILE = 128;
const ROAD_TILE_WIDTH = 138;
const ROAD_TILE_HEIGHT = 92;
const CORNER_INSET = 50;
const ROAD_TILE_SPACING = 118;

const DECORATIONS: readonly MapDecoration[] = [
    { x: -438, y: 178, size: 58, asset: 'crate_wood', angle: -8, shadowWidth: 54, shadowHeight: 18 },
    { x: -252, y: 190, size: 56, asset: 'energy_crystal', angle: 4, shadowWidth: 48, shadowHeight: 16 },
    { x: 118, y: 190, size: 56, asset: 'energy_canister', angle: -3, shadowWidth: 46, shadowHeight: 16 },
    { x: 306, y: 164, size: 64, asset: 'rock_bush', angle: 8, shadowWidth: 58, shadowHeight: 18 },
    { x: -438, y: -148, size: 56, asset: 'barrel_metal', angle: 6, shadowWidth: 48, shadowHeight: 16 },
    { x: -248, y: -178, size: 62, asset: 'tree', angle: -4, shadowWidth: 54, shadowHeight: 18 },
    { x: 178, y: -178, size: 60, asset: 'rock_bush', angle: 12, shadowWidth: 54, shadowHeight: 18 },
    { x: 262, y: -214, size: 52, asset: 'supply_box', angle: -6, shadowWidth: 46, shadowHeight: 15 },
    { x: -170, y: -214, size: 52, asset: 'energy_canister', angle: 5, shadowWidth: 44, shadowHeight: 15 },
    { x: 330, y: -236, size: 48, asset: 'crate_wood', angle: 9, shadowWidth: 42, shadowHeight: 14 },
];

function drawPathStroke(g: Graphics, path: readonly MapPoint[], width: number, color: Color): void {
    if (path.length < 2) {
        return;
    }
    g.clear();
    g.lineCap = 1;
    g.lineJoin = 1;
    g.strokeColor = color;
    g.lineWidth = width;
    g.moveTo(path[0].x, path[0].y);
    for (let i = 1; i < path.length; i++) {
        g.lineTo(path[i].x, path[i].y);
    }
    g.stroke();
}

function shiftPath(path: readonly MapPoint[], dx: number, dy: number): MapPoint[] {
    return path.map((point) => ({ x: point.x + dx, y: point.y + dy }));
}

function addEllipseShadow(parent: Node, name: string, x: number, y: number, width: number, height: number, alpha = 110): void {
    const shadow = createGraphicsNode(name, parent, width * 1.35, height * 1.5, x, y - height * 0.34);

    shadow.fillColor = new Color(0, 5, 14, Math.round(alpha * 0.32));
    shadow.ellipse(0, height * 0.08, width * 0.62, height * 0.68);
    shadow.fill();

    shadow.fillColor = new Color(0, 4, 12, alpha);
    shadow.ellipse(0, 0, width / 2, height / 2);
    shadow.fill();
}

/**
 * 在背景层构建完整地图美术。资源未加载时不抛错；底层 Graphics 道路仍可作为兜底。
 */
export function buildBattlefieldArt(parent: Node, path: readonly MapPoint[], width: number, height: number): Node {
    const root = createUINode('BattlefieldMapArt', parent, width, height, 0, 0);

    const groundLayer = createUINode('MapGroundTiles', root, width, height, 0, 0);
    const roadShadowLayer = createUINode('MapRoadShadows', root, width, height, 0, 0);
    const roadExtrusionLayer = createUINode('MapRoadExtrusion', root, width, height, 0, 0);
    const roadLayer = createUINode('MapRoadTiles', root, width, height, 0, 0);
    const cornerShadowLayer = createUINode('MapCornerShadows', root, width, height, 0, 0);
    const cornerLayer = createUINode('MapCornerPads', root, width, height, 0, 0);
    const decorShadowLayer = createUINode('MapDecorShadows', root, width, height, 0, 0);
    const decorLayer = createUINode('MapDecorations', root, width, height, 0, 0);

    // 石板地面：8×5 的重复金属石板，保留深色底以便形成缝隙和远景层次。
    const cols = 8;
    const rows = 5;
    const startX = -((cols - 1) * GROUND_TILE) / 2;
    const startY = -((rows - 1) * GROUND_TILE) / 2;
    for (let row = 0; row < rows; row++) {
        for (let col = 0; col < cols; col++) {
            addArtSprite(
                groundLayer,
                `GroundTile_${row}_${col}`,
                'textures/maps/tile_stone',
                {
                    width: GROUND_TILE + 4,
                    height: GROUND_TILE + 4,
                    x: startX + col * GROUND_TILE,
                    y: startY + row * GROUND_TILE,
                    opacity: 128,
                    tint: new Color(145, 181, 232, 255),
                    behindChildren: false,
                },
            );
        }
    }

    // 道路厚度与能量底层：先画偏移环境阴影和侧面，再画金属边、内床与能量线。
    const ambientGfx = createGraphicsNode('RoadAmbientShadow', roadShadowLayer, width, height);
    drawPathStroke(ambientGfx, shiftPath(path, 8, -14), 124, new Color(0, 3, 10, 118));

    const shadowGfx = createGraphicsNode('RoadOuterShadow', roadShadowLayer, width, height);
    drawPathStroke(shadowGfx, path, 116, new Color(1, 7, 18, 210));

    const sideGfx = createGraphicsNode('RoadSideExtrusion', roadExtrusionLayer, width, height);
    drawPathStroke(sideGfx, shiftPath(path, 4, -9), 114, new Color(4, 12, 27, 235));

    const edgeGfx = createGraphicsNode('RoadMetalEdge', roadShadowLayer, width, height);
    drawPathStroke(edgeGfx, path, 104, new Color(42, 61, 88, 255));
    const innerGfx = createGraphicsNode('RoadInnerBed', roadShadowLayer, width, height);
    drawPathStroke(innerGfx, path, 86, new Color(17, 35, 66, 255));
    const energyGfx = createGraphicsNode('RoadEnergyLine', roadShadowLayer, width, height);
    drawPathStroke(energyGfx, path, 5, new Color(54, 169, 255, 150));

    // 沿每段路径均匀铺横向道路贴图；垂直段旋转 90°。
    for (let i = 0; i < path.length - 1; i++) {
        const a = path[i];
        const b = path[i + 1];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const length = Math.hypot(dx, dy);
        if (length < 1) {
            continue;
        }
        const ux = dx / length;
        const uy = dy / length;
        const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
        const usable = Math.max(0, length - CORNER_INSET * 2);
        const count = Math.max(1, Math.ceil(usable / ROAD_TILE_SPACING));
        const step = usable / count;

        for (let j = 0; j < count; j++) {
            const distance = CORNER_INSET + step * (j + 0.5);
            addArtSprite(
                roadLayer,
                `RoadTile_${i}_${j}`,
                'textures/maps/road_straight',
                {
                    width: ROAD_TILE_WIDTH,
                    height: ROAD_TILE_HEIGHT,
                    x: a.x + ux * distance,
                    y: a.y + uy * distance,
                    angle,
                    opacity: 255,
                    behindChildren: false,
                },
            );
        }
    }

    // 转角金属平台：覆盖直路端头接缝；后续若有专用 90° 转角素材可直接替换此层。
    for (let i = 1; i < path.length - 1; i++) {
        const p = path[i];
        addEllipseShadow(
            cornerShadowLayer,
            `RoadCornerShadow_${i}`,
            p.x,
            p.y,
            112,
            34,
            145,
        );
        addArtSprite(
            cornerLayer,
            `RoadCorner_${i}`,
            'textures/maps/tile_stone',
            {
                width: 104,
                height: 104,
                x: p.x,
                y: p.y,
                opacity: 235,
                behindChildren: false,
            },
        );
    }

    // 边缘装饰：先阴影后精灵，避免阴影盖住素材。
    DECORATIONS.forEach((d, index) => {
        addEllipseShadow(
            decorShadowLayer,
            `DecorShadow_${index}`,
            d.x,
            d.y,
            d.shadowWidth ?? d.size * 0.82,
            d.shadowHeight ?? d.size * 0.28,
            112,
        );
        addArtSprite(
            decorLayer,
            `Decor_${index}_${d.asset}`,
            `textures/maps/${d.asset}`,
            {
                width: d.size,
                height: d.size,
                x: d.x,
                y: d.y,
                angle: d.angle ?? 0,
                opacity: 255,
                behindChildren: false,
            },
        );
    });

    return root;
}
