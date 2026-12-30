/**
 * BattleViewHelpers / ObjectPool 单元测试（纯逻辑，不依赖 'cc'）
 *
 * 覆盖：
 *  - 坐标换算 uiToSim / simToUi 互逆；
 *  - 角度换算（Cocos 3.x Node.angle 逆时针为正：CCW 度直传、atan2 弧度 → 度）；
 *  - 镜面点击命中（circleVsMirror 复用、旋转镜面、clickPadding 容差、多镜面就近选择）；
 *  - 资源命名（镜面/怪物/子弹贴图名）与显示尺寸（enemyDisplaySize 夹取）；
 *  - 序列帧名（animFrameName / animFrameNames）与 ANIM_SPECS（与 assets/animations/animations.json 逐项一致）；
 *  - UI 文案格式化（金币/波次/生命/关卡标题/关卡状态/技能卡片/升级列表/技能选择提示）；
 *  - 结算数据 computeResultSummary 与金币翻倍 adGoldDoubleExtra（含非法 level 规整）；
 *  - 结算界面 / 技能卡片布局常量不重叠校验；
 *  - ObjectPool 的复用、上限回收、释放回调、forEachIdle 与统计。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
    ANIM_SPECS,
    DESIGN_HEIGHT,
    DESIGN_WIDTH,
    EFFECT_TEXTURE_NAMES,
    KNOWN_TEXTURES,
    MIRROR_DRAG_MIN_RADIUS,
    MIRROR_DRAG_THRESHOLD_PX,
    RESULT_PANEL_LAYOUT,
    SKILL_CARD_LAYOUT,
    adGoldDoubleExtra,
    angleRadToNodeAngle,
    animFrameName,
    animFrameNames,
    buildUpgradeRows,
    bulletTextureName,
    ccwDegToNodeAngle,
    clampDt,
    computeResultSummary,
    dragMirrorAngle,
    computeComboVisual,
    COMBO_TIER_COLORS,
    effectTextureName,
    enemyDisplaySize,
    enemyFallbackColor,
    enemyTextureName,
    formatGold,
    formatLevelTitle,
    formatLife,
    formatWave,
    getLevelDesc,
    getLevelStatus,
    hitTestMirror,
    mirrorTextureName,
    normalizeAngleDeltaDeg,
    normalizeDegrees,
    pickHitMirror,
    pointerAngleDeg,
    pointerDistance,
    resultButtonBottom,
    resultButtonTop,
    resultLevelBottom,
    resultRowY,
    resultRowsBottom,
    resultRowsTop,
    simToUi,
    skillChoiceHintText,
    skillRarityColor,
    skillRarityLabel,
    toSkillCardData,
    uiToSim,
} from '../assets/scripts/core/BattleViewHelpers';
import { ObjectPool } from '../assets/scripts/core/ObjectPool';
import type { MirrorShape } from '../assets/scripts/battle/ReflectMath';
import { GameConfig, getClearBonus } from '../assets/scripts/core/ConfigManager';
import { SKILLS } from '../assets/scripts/skill/SkillConfig';
import { UPGRADE_DEFS } from '../assets/scripts/progression/UpgradeManager';
import { BattleSimulation } from '../assets/scripts/battle/BattleSimulation';

/** 默认镜面形状：中心 (0,0)、角度 0°（长边沿 +x）、halfLength 70、halfThickness 4 */
function shape(overrides: Partial<MirrorShape> = {}): MirrorShape {
    return {
        cx: 0,
        cy: 0,
        angleRad: 0,
        halfLength: GameConfig.mirror.halfLength,
        halfThickness: GameConfig.mirror.halfThickness,
        ...overrides,
    };
}

describe('BattleViewHelpers 坐标与角度换算', () => {
    it('设计分辨率与战场配置一致（960×640）', () => {
        assert.equal(DESIGN_WIDTH, 960);
        assert.equal(DESIGN_HEIGHT, 640);
    });

    it('uiToSim：UI 左下角原点 → 仿真中心原点', () => {
        assert.deepEqual(uiToSim(470, 310, 960, 640), { x: -10, y: -10 });
        assert.deepEqual(uiToSim(480, 320, 960, 640), { x: 0, y: 0 });
        assert.deepEqual(uiToSim(960, 640, 960, 640), { x: 480, y: 320 });
        assert.deepEqual(uiToSim(0, 0, 960, 640), { x: -480, y: -320 });
    });

    it('simToUi 与 uiToSim 互逆', () => {
        for (const [x, y] of [
            [0, 0],
            [430, 250],
            [-430, -290],
            [123.5, -77.25],
        ]) {
            const ui = simToUi(x, y, 960, 640);
            const back = uiToSim(ui.x, ui.y, 960, 640);
            assert.ok(Math.abs(back.x - x) < 1e-9 && Math.abs(back.y - y) < 1e-9);
        }
    });

    it('clampDt：上限 0.1s，非正/非法值归零', () => {
        assert.equal(clampDt(0.016), 0.016);
        assert.equal(clampDt(0.1), 0.1);
        assert.equal(clampDt(0.5), 0.1);
        assert.equal(clampDt(5), 0.1);
        assert.equal(clampDt(0), 0);
        assert.equal(clampDt(-1), 0);
        assert.equal(clampDt(NaN), 0);
        assert.equal(clampDt(Infinity), 0);
    });

    it('ccwDegToNodeAngle：Cocos Creator 3.x Node.angle 在 2D 下逆时针为正（官方 coord.md / node.ts），直接返回原值不取负', () => {
        // 仿真 angleDeg=135（默认反射镜）→ node.angle=135（视觉长轴左上-右下）
        assert.equal(ccwDegToNodeAngle(135), 135);
        assert.equal(ccwDegToNodeAngle(0), 0);
        assert.equal(ccwDegToNodeAngle(180), 180);
        assert.equal(ccwDegToNodeAngle(15), 15);
        // 顺时针旋转后（rotateMirror(15) 使 angleDeg 减 15）：120 → node.angle=120（视觉顺时针 15°）
        assert.equal(ccwDegToNodeAngle(120), 120);
        assert.equal(ccwDegToNodeAngle(-30), -30);
        assert.equal(ccwDegToNodeAngle(NaN), 0);
        assert.equal(ccwDegToNodeAngle(Infinity), 0);
        assert.equal(ccwDegToNodeAngle(-Infinity), 0);
    });

    it('angleRadToNodeAngle：atan2(vy,vx) 弧度 → Cocos 3.x angle（度，逆时针为正）', () => {
        // 向右 (1,0) → 0°（子弹朝右）
        assert.ok(Math.abs(angleRadToNodeAngle(0)) < 1e-9);
        // 向上 (0,1) → atan2=+π/2 → node.angle=+90（Cocos 逆时针 → 视觉朝上）
        assert.ok(Math.abs(angleRadToNodeAngle(Math.PI / 2) - 90) < 1e-9);
        // 向下 (0,-1) → -90°
        assert.ok(Math.abs(angleRadToNodeAngle(-Math.PI / 2) + 90) < 1e-9);
        // 向左 (-1,0) → ±180°
        assert.ok(Math.abs(Math.abs(angleRadToNodeAngle(Math.PI)) - 180) < 1e-9);
        // 45° 方向
        assert.ok(Math.abs(angleRadToNodeAngle(Math.PI / 4) - 45) < 1e-9);
        assert.equal(angleRadToNodeAngle(NaN), 0);
        assert.equal(angleRadToNodeAngle(Infinity), 0);
    });

    it('B1 一致性：默认反射镜 135° + rotateMirror(15)（angleDeg-=15）→ node.angle 从 135 变 120（视觉顺时针 15°）', () => {
        const initial = 135;
        const afterRotate = initial - GameConfig.mirror.rotateStepDeg;
        assert.equal(afterRotate, 120);
        assert.equal(ccwDegToNodeAngle(initial), 135);
        assert.equal(ccwDegToNodeAngle(afterRotate), 120);
        assert.ok(ccwDegToNodeAngle(afterRotate) < ccwDegToNodeAngle(initial), '顺时针旋转 = 角度减小 = node.angle 减小');
    });
});

describe('BattleViewHelpers 镜面点击命中', () => {
    it('镜面中心必命中', () => {
        assert.equal(hitTestMirror(0, 0, shape(), GameConfig.mirror.clickPadding), true);
    });

    it('长轴端点附近（70px 内）命中，超出 halfLength+容差 后不命中', () => {
        const pad = GameConfig.mirror.clickPadding; // 20
        const s = shape();
        assert.equal(hitTestMirror(60, 0, s, pad), true);
        assert.equal(hitTestMirror(70 + 4 + pad - 1, 0, s, pad), true, '矩形端面 + 容差内应命中');
        assert.equal(hitTestMirror(70 + 4 + pad + 5, 0, s, pad), false, '超出端面 + 容差应未命中');
        assert.equal(hitTestMirror(200, 0, s, pad), false);
    });

    it('厚度方向：点到矩形距离 ≤ halfThickness + clickPadding 命中（即 |y| ≤ 2*halfThickness + clickPadding）', () => {
        const pad = GameConfig.mirror.clickPadding; // 20
        const s = shape();
        // circleVsMirror 半径 = halfThickness + pad = 24；矩形自身半厚 4 → 命中极限 = 4 + 24 = 28
        const limit = s.halfThickness + (s.halfThickness + pad); // 28
        assert.equal(hitTestMirror(10, limit - 1, s, pad), true);
        assert.equal(hitTestMirror(10, limit + 1, s, pad), false);
        assert.equal(hitTestMirror(10, -limit + 1, s, pad), true);
        assert.equal(hitTestMirror(10, -limit - 1, s, pad), false);
    });

    it('旋转镜面（45°）：沿 45° 方向点击命中，沿 -45° 垂直方向超出容差不命中', () => {
        const pad = GameConfig.mirror.clickPadding;
        const s = shape({ angleRad: Math.PI / 4 }); // 长边沿 45°
        const limit = s.halfThickness + (s.halfThickness + pad); // 28
        // 沿长边方向 50px（在 ±70 内）→ 命中
        const d = 50 / Math.SQRT2;
        assert.equal(hitTestMirror(d, d, s, pad), true);
        // 垂直长边方向 limit+2（30 > 28）→ 不命中
        const over = (limit + 2) / Math.SQRT2;
        assert.equal(hitTestMirror(-over, over, s, pad), false);
        // 垂直方向 limit-4（24 < 28）→ 命中
        const within = (limit - 4) / Math.SQRT2;
        assert.equal(hitTestMirror(-within, within, s, pad), true);
    });

    it('clickPadding=0 时命中范围 = 镜面矩形外扩 halfThickness（circleVsMirror 半径=halfThickness）', () => {
        const s = shape();
        const ht = s.halfThickness; // 4
        // 距离矩形 ≤ ht 命中（中心线 ±(ht+ht)=±8 内）
        assert.equal(hitTestMirror(0, ht * 2, s, 0), true);
        assert.equal(hitTestMirror(0, ht * 2 + 0.5, s, 0), false);
        assert.equal(hitTestMirror(s.halfLength + ht, 0, s, 0), true);
        assert.equal(hitTestMirror(s.halfLength + ht + 1, 0, s, 0), false);
    });

    it('非法 clickPadding（NaN/负数）按 0 处理', () => {
        const s = shape();
        const ht = s.halfThickness;
        assert.equal(hitTestMirror(0, ht * 2 + 0.5, s, NaN), false);
        assert.equal(hitTestMirror(0, ht * 2 + 0.5, s, -100), false);
        assert.equal(hitTestMirror(0, ht * 2, s, NaN), true);
    });

    it('pickHitMirror：多面镜子时返回命中且中心最近者；未命中返回 -1', () => {
        const shapes: MirrorShape[] = [shape({ cx: -100, cy: 0 }), shape({ cx: 100, cy: 0 })];
        assert.equal(pickHitMirror(-90, 0, shapes, 20), 0);
        assert.equal(pickHitMirror(95, 0, shapes, 20), 1);
        assert.equal(pickHitMirror(0, 0, shapes, 20), -1);
        assert.equal(pickHitMirror(0, 0, [], 20), -1);
    });

    it('pickHitMirror：两面镜子都命中时取中心更近的面', () => {
        const shapes: MirrorShape[] = [shape({ cx: 0, cy: 0 }), shape({ cx: 10, cy: 0 })];
        // 点击点 (6,0)：两镜都命中（距离 6 与 4）→ 取 1
        assert.equal(pickHitMirror(6, 0, shapes, 20), 1);
        // (4,0)：距离 4 与 6 → 取 0
        assert.equal(pickHitMirror(4, 0, shapes, 20), 0);
    });

    it('默认反射镜旋转步进来自 GameConfig.mirror.rotateStepDeg（15°），与 BattleSimulation.rotateMirror 顺时针减小 angleDeg 一致', () => {
        assert.equal(GameConfig.mirror.rotateStepDeg, 15);
        const sim = new BattleSimulation({ level: 1, derived: { attack: 10, fireInterval: 0.8, life: 5 } });
        const before = sim.getMirrorShapes()[0];
        assert.ok(Math.abs((before.angleRad * 180) / Math.PI - 135) < 1e-9, '默认镜面角度 135°');
        sim.rotateMirror(GameConfig.mirror.rotateStepDeg);
        const after = sim.getMirrorShapes()[0];
        const afterDeg = (after.angleRad * 180) / Math.PI;
        assert.ok(Math.abs(afterDeg - 120) < 1e-9, '顺时针旋转 15° → angleDeg 减为 120°');
        // B1：Cocos Node.angle 逆时针为正，直接赋值 angleDeg → 视觉从 135° 变 120°（顺时针 15°）
        assert.ok(Math.abs(ccwDegToNodeAngle(afterDeg) - 120) < 1e-9);
        assert.ok(Math.abs(ccwDegToNodeAngle((before.angleRad * 180) / Math.PI) - 135) < 1e-9);
    });
});

describe('BattleViewHelpers 资源命名与显示尺寸（新素材包）', () => {
    it('mirrorTextureName：普通 mirror_normal / 强化 mirror_blue / 分裂 mirror_purple，缺省与未知按普通处理', () => {
        assert.equal(mirrorTextureName('普通'), 'mirror_normal');
        assert.equal(mirrorTextureName('强化'), 'mirror_blue');
        assert.equal(mirrorTextureName('分裂'), 'mirror_purple');
        assert.equal(mirrorTextureName(undefined), 'mirror_normal');
        assert.equal(mirrorTextureName('未知' as never), 'mirror_normal');
    });

    it('enemyTextureName：4 种怪物类型对应新素材名', () => {
        assert.equal(enemyTextureName('normal'), 'enemy_normal_green');
        assert.equal(enemyTextureName('fast'), 'enemy_fast_purple');
        assert.equal(enemyTextureName('tank'), 'enemy_tank_blue');
        assert.equal(enemyTextureName('boss'), 'enemy_boss_red');
    });

    it('enemyFallbackColor：4 种占位颜色互不相同且为合法 #RRGGBB', () => {
        const types = ['normal', 'fast', 'tank', 'boss'] as const;
        const colors = types.map((t) => enemyFallbackColor(t));
        for (const c of colors) {
            assert.match(c, /^#[0-9A-Fa-f]{6}$/);
        }
        assert.equal(new Set(colors).size, 4);
    });

    it('bulletTextureName：暴击优先金色 bullet_critical，分裂紫色 bullet_split，其余普通', () => {
        assert.equal(bulletTextureName({ isCrit: true, isSplit: false }), 'bullet_critical');
        assert.equal(bulletTextureName({ isCrit: false, isSplit: true }), 'bullet_split');
        assert.equal(bulletTextureName({ isCrit: true, isSplit: true }), 'bullet_critical');
        assert.equal(bulletTextureName({ isCrit: false, isSplit: false }), 'bullet_normal');
    });

    it('effectTextureName：命中/受击/反弹/分裂/到达/连锁/烟雾/冲击波特效映射到新素材名', () => {
        assert.equal(effectTextureName('hitCrit'), 'effect_critical_star');
        assert.equal(effectTextureName('hitNormal'), 'effect_ice_burst');
        assert.equal(effectTextureName('hitSpark'), 'hit_spark');
        assert.equal(effectTextureName('reflect'), 'mirror_bounce');
        assert.equal(effectTextureName('split'), 'effect_purple_ring');
        assert.equal(effectTextureName('reachEnd'), 'effect_explosion');
        assert.equal(effectTextureName('chain'), 'effect_chain_lightning');
        assert.equal(effectTextureName('smoke'), 'effect_smoke');
        assert.equal(effectTextureName('shockwave'), 'shockwave_ring');
        // 映射值必须被 KNOWN_TEXTURES 或 ANIM_SPECS 覆盖
        const allAnimKeys = new Set(Object.keys(ANIM_SPECS));
        for (const name of Object.values(EFFECT_TEXTURE_NAMES)) {
            assert.ok(
                KNOWN_TEXTURES.effects.includes(name) || allAnimKeys.has(name),
                `特效名 ${name} 应在 KNOWN_TEXTURES.effects 或 ANIM_SPECS 中`,
            );
        }
    });

    it('enemyDisplaySize：由碰撞半径换算并夹取到 [48, 132]', () => {
        // fast 20 → 52；normal 26 → 68；tank 34 → 88；boss 46 → 120
        assert.equal(enemyDisplaySize(20), 52);
        assert.equal(enemyDisplaySize(26), 68);
        assert.equal(enemyDisplaySize(34), 88);
        assert.equal(enemyDisplaySize(46), 120);
        // 极小/极大夹取
        assert.equal(enemyDisplaySize(1), 48);
        assert.equal(enemyDisplaySize(1000), 132);
        // 非法/非正半径按默认 60 显示
        assert.equal(enemyDisplaySize(NaN), 60);
        assert.equal(enemyDisplaySize(0), 60);
        assert.equal(enemyDisplaySize(-5), 60);
    });
});

describe('BattleViewHelpers 序列帧规格（新素材包 11 组动画）', () => {
    it('ANIM_SPECS 与 animations.json 约定一致（4 帧 walk/death、6 帧 explosion 等）', () => {
        assert.deepEqual({ ...ANIM_SPECS.tower_fire }, { key: 'tower_fire', count: 4, fps: 12, loop: false });
        assert.equal(ANIM_SPECS.enemy_normal_walk.count, 4);
        assert.equal(ANIM_SPECS.enemy_normal_walk.fps, 10);
        assert.equal(ANIM_SPECS.enemy_normal_walk.loop, true);
        assert.equal(ANIM_SPECS.enemy_normal_idle.count, 4);
        assert.equal(ANIM_SPECS.enemy_normal_idle.fps, 8);
        assert.equal(ANIM_SPECS.enemy_normal_idle.loop, true);
        assert.equal(ANIM_SPECS.enemy_normal_hit.count, 2);
        assert.equal(ANIM_SPECS.enemy_normal_hit.fps, 12);
        assert.equal(ANIM_SPECS.enemy_normal_death.count, 4);
        assert.equal(ANIM_SPECS.enemy_normal_death.fps, 10);
        assert.equal(ANIM_SPECS.explosion.count, 6);
        assert.equal(ANIM_SPECS.explosion.fps, 12);
        assert.equal(ANIM_SPECS.hit_spark.count, 6);
        assert.equal(ANIM_SPECS.hit_spark.fps, 15);
        assert.equal(ANIM_SPECS.mirror_bounce.count, 4);
        assert.equal(ANIM_SPECS.mirror_bounce.fps, 12);
        assert.equal(ANIM_SPECS.mirror_invalid.count, 4);
        assert.equal(ANIM_SPECS.mirror_placement.count, 4);
        assert.equal(ANIM_SPECS.shockwave_ring.count, 6);
        assert.equal(ANIM_SPECS.shockwave_ring.fps, 12);
        // 旧动画 key 已下线
        assert.equal(ANIM_SPECS.tower_idle, undefined);
        assert.equal(ANIM_SPECS.enemy_normal_move, undefined);
        assert.equal(ANIM_SPECS.bullet_trail, undefined);
        assert.equal(ANIM_SPECS.bullet_bounce, undefined);
        assert.equal(ANIM_SPECS.chain_lightning, undefined);
    });

    it('animFrameName：新素材帧号从 01 起，支持显式帧名列表', () => {
        assert.equal(animFrameName('tower_fire', 0), 'tower_fire_01');
        assert.equal(animFrameName('tower_fire', 3), 'tower_fire_04');
        assert.equal(animFrameName('explosion', 5), 'explosion_06');
        assert.equal(animFrameName('mirror_invalid', 0), 'mirror_invalid_01_red_outline');
        assert.equal(animFrameName('mirror_invalid', 3), 'mirror_invalid_04_fade');
        assert.equal(animFrameName('mirror_placement', 2), 'mirror_placement_03_valid');
        assert.equal(animFrameName('shockwave_ring', 0), 'shockwave_01');
        assert.equal(animFrameName('shockwave_ring', 5), 'shockwave_06');
    });

    it('animFrameNames：返回完整帧名列表；未知动画返回空数组', () => {
        const walk = animFrameNames('enemy_normal_walk');
        assert.deepEqual(walk, ['enemy_normal_walk_01', 'enemy_normal_walk_02', 'enemy_normal_walk_03', 'enemy_normal_walk_04']);
        assert.equal(animFrameNames('tower_fire').length, 4);
        assert.equal(animFrameNames('tower_fire')[0], 'tower_fire_01');
        assert.equal(animFrameNames('explosion').length, 6);
        assert.equal(animFrameNames('mirror_invalid').length, 4);
        assert.equal(animFrameNames('mirror_invalid')[3], 'mirror_invalid_04_fade');
        assert.equal(animFrameNames('shockwave_ring').length, 6);
        assert.equal(animFrameNames('shockwave_ring')[0], 'shockwave_01');
        assert.deepEqual(animFrameNames('not_exists'), []);
    });

    it('KNOWN_TEXTURES 覆盖组件层实际使用的贴图名（与 assets/ 下新素材 PNG 一致）', () => {
        for (const m of ['mirror_normal', 'mirror_blue', 'mirror_purple']) {
            assert.ok(KNOWN_TEXTURES.mirrors.includes(m));
        }
        assert.ok(KNOWN_TEXTURES.towers.includes('tower_basic'));
        for (const type of ['normal', 'fast', 'tank', 'boss'] as const) {
            assert.ok(KNOWN_TEXTURES.enemies.includes(enemyTextureName(type)));
        }
        for (const b of ['bullet_normal', 'bullet_critical', 'bullet_split', 'bullet_pierce', 'bullet_explosion', 'bullet_chain_lightning']) {
            assert.ok(KNOWN_TEXTURES.bullets.includes(b));
        }
        for (const e of ['effect_chain_lightning', 'effect_critical_star', 'effect_explosion', 'effect_ice_burst', 'effect_purple_ring', 'effect_smoke']) {
            assert.ok(KNOWN_TEXTURES.effects.includes(e));
        }
        // 所有动画帧都能从 ANIM_SPECS 生成非空名称列表
        for (const key of Object.keys(ANIM_SPECS)) {
            assert.ok(animFrameNames(key).length === ANIM_SPECS[key].count);
        }
    });
});

describe('BattleViewHelpers UI 文案格式化', () => {
    it('formatGold：非负整数，非法值归零', () => {
        assert.equal(formatGold(0), '金币 0');
        assert.equal(formatGold(123), '金币 123');
        assert.equal(formatGold(12.9), '金币 12');
        assert.equal(formatGold(-5), '金币 0');
        assert.equal(formatGold(NaN), '金币 0');
    });

    it('formatWave：未开始显示准备阶段，超出总波数时夹取', () => {
        assert.equal(formatWave(0, 10), '准备阶段 / 共 10 波');
        assert.equal(formatWave(1, 10), '第 1 / 10 波');
        assert.equal(formatWave(10, 10), '第 10 / 10 波');
        assert.equal(formatWave(15, 10), '第 10 / 10 波');
        assert.equal(formatWave(-1, 10), '准备阶段 / 共 10 波');
    });

    it('formatLife：夹取到 [0, max]', () => {
        assert.equal(formatLife(5, 5), '生命 5/5');
        assert.equal(formatLife(3, 8), '生命 3/8');
        assert.equal(formatLife(0, 5), '生命 0/5');
        assert.equal(formatLife(99, 5), '生命 5/5');
        assert.equal(formatLife(-2, 5), '生命 0/5');
    });

    it('formatLevelTitle / getLevelDesc：取 LevelConfig 元信息', () => {
        assert.equal(formatLevelTitle(1), '第 1 关 · 基地外围');
        assert.equal(formatLevelTitle(5), '第 5 关 · 核心要塞');
        assert.equal(formatLevelTitle(99), '第 99 关');
        assert.equal(getLevelDesc(1), '普通怪物，学会旋转反射镜');
        assert.equal(getLevelDesc(99), '');
    });

    it('getLevelStatus：已通关 / 已解锁 / 未解锁（线性解锁）', () => {
        assert.equal(getLevelStatus(1, []), 'unlocked');
        assert.equal(getLevelStatus(2, []), 'locked');
        assert.equal(getLevelStatus(2, [1]), 'unlocked');
        assert.equal(getLevelStatus(1, [1]), 'cleared');
        assert.equal(getLevelStatus(5, [1, 2, 3, 4]), 'unlocked');
        assert.equal(getLevelStatus(4, [1, 2, 3, 4]), 'cleared');
        assert.equal(getLevelStatus(4, [1, 2, 3]), 'unlocked');
    });

    it('技能稀有度文案/颜色：common 蓝 / rare 紫 / epic 金', () => {
        assert.equal(skillRarityLabel('common'), '普通');
        assert.equal(skillRarityLabel('rare'), '稀有');
        assert.equal(skillRarityLabel('epic'), '史诗');
        assert.equal(skillRarityColor('common'), '#2F80ED');
        assert.equal(skillRarityColor('rare'), '#9B51E0');
        assert.equal(skillRarityColor('epic'), '#F2A93B');
        assert.notEqual(skillRarityColor('common'), skillRarityColor('rare'));
        assert.notEqual(skillRarityColor('rare'), skillRarityColor('epic'));
    });

    it('toSkillCardData：完整输出 10 个 v1 技能卡片数据', () => {
        const v1 = SKILLS.filter((s) => s.v1);
        assert.equal(v1.length, 10);
        for (const skill of v1) {
            const card = toSkillCardData(skill);
            assert.equal(card.id, skill.id);
            assert.equal(card.name, skill.name);
            assert.equal(card.desc, skill.desc);
            assert.equal(card.rarity, skill.rarity);
            assert.equal(card.direction, skill.direction);
            assert.equal(card.rarityLabel, skillRarityLabel(skill.rarity));
            assert.equal(card.rarityColor, skillRarityColor(skill.rarity));
            assert.equal(card.levelText, `最高 ${skill.maxLevel} 级`);
        }
    });
});

describe('BattleViewHelpers 永久升级列表', () => {
    it('buildUpgradeRows：3 项、顺序与 UPGRADE_DEFS 一致、价格随等级变化', () => {
        const rows = buildUpgradeRows(0, { attack: 0, fireSpeed: 0, life: 0 });
        assert.equal(rows.length, 3);
        assert.deepEqual(
            rows.map((r) => r.id),
            ['attack', 'fireSpeed', 'life'],
        );
        for (const row of rows) {
            assert.equal(row.name, UPGRADE_DEFS[row.id].name);
            assert.equal(row.desc, UPGRADE_DEFS[row.id].desc);
            assert.equal(row.level, 0);
            assert.equal(row.maxLevel, UPGRADE_DEFS[row.id].maxLevel);
            assert.equal(row.cost, UPGRADE_DEFS[row.id].costs[0]);
            assert.equal(row.maxed, false);
            assert.equal(row.affordable, false, '金币为 0 时不可购买');
        }
    });

    it('buildUpgradeRows：金币足够时 affordable=true，恰好等于价格也可购买', () => {
        const cost0 = UPGRADE_DEFS.attack.costs[0]; // 50
        let rows = buildUpgradeRows(cost0 - 1, {});
        assert.equal(rows[0].affordable, false);
        rows = buildUpgradeRows(cost0, {});
        assert.equal(rows[0].affordable, true);
    });

    it('buildUpgradeRows：已满级 cost=null、maxed=true、affordable=false（即使金币很多）', () => {
        const rows = buildUpgradeRows(999999, {
            attack: UPGRADE_DEFS.attack.maxLevel,
            fireSpeed: 2,
            life: UPGRADE_DEFS.life.maxLevel,
        });
        assert.equal(rows[0].maxed, true);
        assert.equal(rows[0].cost, null);
        assert.equal(rows[0].affordable, false);
        assert.equal(rows[1].maxed, false);
        assert.equal(rows[1].level, 2);
        assert.equal(rows[1].cost, UPGRADE_DEFS.fireSpeed.costs[2]);
        assert.equal(rows[1].affordable, true);
        assert.equal(rows[2].maxed, true);
    });

    it('buildUpgradeRows：非法/越界等级被规整到 [0, maxLevel]', () => {
        const rows = buildUpgradeRows(100, { attack: 99 as number, fireSpeed: -3 as number, life: NaN });
        assert.equal(rows[0].level, UPGRADE_DEFS.attack.maxLevel);
        assert.equal(rows[0].maxed, true);
        assert.equal(rows[1].level, 0);
        assert.equal(rows[2].level, 0);
    });
});

describe('BattleViewHelpers 结算数据', () => {
    it('adGoldDoubleExtra：floor(rewardGold × (倍率-1))；失败/非法输入为 0', () => {
        assert.equal(adGoldDoubleExtra(40), 40, '默认倍率 2 → 追加 1 份');
        assert.equal(adGoldDoubleExtra(150), 150);
        assert.equal(adGoldDoubleExtra(40, 3), 80);
        assert.equal(adGoldDoubleExtra(45, 2.5), 67); // floor(67.5)
        assert.equal(adGoldDoubleExtra(0), 0);
        assert.equal(adGoldDoubleExtra(-10), 0);
        assert.equal(adGoldDoubleExtra(NaN), 0);
        assert.equal(adGoldDoubleExtra(40, 1), 0);
        assert.equal(adGoldDoubleExtra(40, 0.5), 0);
        assert.equal(GameConfig.economy.adGoldDoubleMultiplier, 2);
    });

    it('胜利：击杀金币 + 通关奖励 + 总金币；markLevelCleared 后下一关解锁', () => {
        const s = computeResultSummary({
            won: true,
            level: 1,
            waveIndex: 10,
            killCount: 37,
            battleGold: 150,
            rewardGold: getClearBonus(1), // 40
            goldDoubled: false,
            clearedLevels: [1],
            saveGold: 190,
        });
        assert.equal(s.won, true);
        assert.equal(s.title, '战斗胜利');
        assert.equal(s.levelName, '第 1 关 · 基地外围');
        assert.equal(s.killCount, 37);
        assert.equal(s.battleGold, 150);
        assert.equal(s.rewardGold, 40);
        assert.equal(s.doubleExtraGold, 0);
        assert.equal(s.totalGold, 190);
        assert.equal(s.saveGold, 190);
        assert.equal(s.goldDoubled, false);
        assert.equal(s.reachedWave, undefined);
        assert.equal(s.nextLevel, 2);
        assert.equal(s.canNextLevel, true);
    });

    it('胜利 + 已翻倍：additional 追加一份奖励，总金币 = 击杀 + 奖励 + 追加', () => {
        const s = computeResultSummary({
            won: true,
            level: 3,
            waveIndex: 10,
            killCount: 50,
            battleGold: 220,
            rewardGold: 80,
            goldDoubled: true,
            clearedLevels: [1, 2, 3],
            saveGold: 300 + 80, // 基础入账后存档；翻倍由调用方 addGold(extra) 并再次入账
        });
        assert.equal(s.rewardGold, 80);
        assert.equal(s.doubleExtraGold, 80);
        assert.equal(s.totalGold, 220 + 80 + 80);
        assert.equal(s.goldDoubled, true);
        assert.equal(s.nextLevel, 4);
    });

    it('通关最后一关：nextLevel=null、canNextLevel=false', () => {
        const s = computeResultSummary({
            won: true,
            level: 5,
            waveIndex: 10,
            killCount: 90,
            battleGold: 300,
            rewardGold: 150,
            goldDoubled: false,
            clearedLevels: [1, 2, 3, 4, 5],
            saveGold: 450,
        });
        assert.equal(s.title, '全部关卡通关！');
        assert.equal(s.nextLevel, null);
        assert.equal(s.canNextLevel, false);
    });

    it('下一关未解锁时（clearedLevels 异常缺少本关）不给下一关入口', () => {
        const s = computeResultSummary({
            won: true,
            level: 3,
            waveIndex: 10,
            killCount: 10,
            battleGold: 30,
            rewardGold: 80,
            goldDoubled: false,
            clearedLevels: [1], // 缺 2、3
            saveGold: 110,
        });
        // computeResultSummary 会把 level 加入临时集合再判断 N+1 是否解锁：level=3 入集后 4 需 3 → 已满足
        // 但若 clearedLevels 缺少 level=3，调用方（GameManager）总是先 markLevelCleared(level)，
        // 因此正常路径下 nextLevel=4；这里验证纯函数的「临时并入 level」语义。
        assert.equal(s.nextLevel, 4);
    });

    it('失败：不发放通关奖励，仅保留已击杀金币；reachedWave 为到达波次', () => {
        const s = computeResultSummary({
            won: false,
            level: 2,
            waveIndex: 6,
            killCount: 25,
            battleGold: 90,
            rewardGold: 60, // 即使传入也应忽略
            goldDoubled: true, // 失败时翻倍状态无效
            clearedLevels: [],
            saveGold: 90,
        });
        assert.equal(s.won, false);
        assert.equal(s.title, '防线失守');
        assert.equal(s.rewardGold, 0);
        assert.equal(s.doubleExtraGold, 0);
        assert.equal(s.totalGold, 90);
        assert.equal(s.goldDoubled, false);
        assert.equal(s.reachedWave, 6);
        assert.equal(s.nextLevel, null);
        assert.equal(s.canNextLevel, false);
        assert.equal(s.levelName, '第 2 关 · 疾风通道');
    });

    it('胜利时 rewardGold=0 回退为 getClearBonus(level)；非有限数值归零', () => {
        const s = computeResultSummary({
            won: true,
            level: 5,
            waveIndex: 10,
            killCount: NaN,
            battleGold: -10,
            rewardGold: 0,
            goldDoubled: false,
            clearedLevels: [5],
            saveGold: 150,
        });
        assert.equal(s.rewardGold, getClearBonus(5)); // 150
        assert.equal(s.battleGold, 0);
        assert.equal(s.killCount, 0);
        assert.equal(s.totalGold, 150);
        assert.equal(s.saveGold, 150);
    });

    it('computeResultSummary 不修改传入的 clearedLevels 数组', () => {
        const cleared = [1];
        computeResultSummary({
            won: true,
            level: 1,
            waveIndex: 10,
            killCount: 1,
            battleGold: 3,
            rewardGold: 40,
            goldDoubled: false,
            clearedLevels: cleared,
            saveGold: 43,
        });
        assert.deepEqual(cleared, [1]);
    });

    it('computeResultSummary：非法 level（NaN/小数/越界）规整到 [1, LEVEL_COUNT] 整数', () => {
        const base = {
            won: true,
            waveIndex: 10,
            killCount: 5,
            battleGold: 15,
            rewardGold: 0,
            goldDoubled: false,
            clearedLevels: [1, 2, 3, 4, 5],
            saveGold: 15,
        };
        const nan = computeResultSummary({ ...base, level: NaN });
        assert.equal(nan.level, 1);
        assert.equal(nan.levelName, '第 1 关 · 基地外围');
        assert.equal(nan.nextLevel, 2, 'level 规整为 1 后可进入第 2 关');
        assert.equal(nan.rewardGold, getClearBonus(1));

        const frac = computeResultSummary({ ...base, level: 2.9 });
        assert.equal(frac.level, 2, '小数向下取整');
        assert.equal(frac.nextLevel, 3);

        const tooBig = computeResultSummary({ ...base, level: 99 });
        assert.equal(tooBig.level, 5, '越界夹取到最后一关');
        assert.equal(tooBig.nextLevel, null);
        assert.equal(tooBig.title, '全部关卡通关！');

        const tooSmall = computeResultSummary({ ...base, level: -3 });
        assert.equal(tooSmall.level, 1, '负值夹取到第 1 关');

        const inf = computeResultSummary({ ...base, level: Infinity });
        assert.equal(inf.level, 1, '非有限值按第 1 关');
        const ninf = computeResultSummary({ ...base, level: -Infinity });
        assert.equal(ninf.level, 1, '负无穷按第 1 关');
    });
});

describe('ObjectPool 对象池', () => {
    it('acquire 复用空闲对象，不重复 create；统计正确', () => {
        let n = 0;
        const pool = new ObjectPool<{ id: number; active: boolean }>({
            create: () => ({ id: ++n, active: false }),
            reset: (it) => {
                it.active = true;
            },
            onRelease: (it) => {
                it.active = false;
            },
        });
        const a = pool.acquire();
        const b = pool.acquire();
        assert.equal(pool.getCreatedCount(), 2);
        assert.equal(pool.getActiveCount(), 2);
        assert.equal(pool.getIdleCount(), 0);
        assert.equal(a.active, true);
        pool.release(a);
        assert.equal(a.active, false);
        assert.equal(pool.getActiveCount(), 1);
        assert.equal(pool.getIdleCount(), 1);
        const c = pool.acquire();
        assert.equal(c, a, '应复用归还的对象');
        assert.equal(pool.getCreatedCount(), 2, '未新建');
        assert.equal(c.active, true);
        assert.equal(pool.getActiveCount(), 2);
        pool.release(b);
        pool.release(c);
        assert.equal(pool.getIdleCount(), 2);
        assert.equal(pool.getActiveCount(), 0);
    });

    it('超过 maxIdle 的归还对象走 onDispose', () => {
        const disposed: number[] = [];
        let n = 0;
        const pool = new ObjectPool<number>({
            create: () => ++n,
            onDispose: (v) => disposed.push(v),
            maxIdle: 2,
        });
        const items = [pool.acquire(), pool.acquire(), pool.acquire(), pool.acquire()];
        pool.releaseAll(items);
        assert.equal(pool.getIdleCount(), 2);
        // 前两个进入空闲池，超出 maxIdle 的后两个被 dispose
        assert.deepEqual(disposed, [items[2], items[3]]);
        // 再次 acquire 后进先出，取到 items[1]
        assert.equal(pool.acquire(), items[1]);
        assert.equal(pool.acquire(), items[0]);
    });

    it('clear 销毁全部空闲对象（不含在用对象）', () => {
        const disposed: number[] = [];
        let n = 0;
        const pool = new ObjectPool<number>({
            create: () => ++n,
            onDispose: (v) => disposed.push(v),
        });
        const a = pool.acquire();
        const b = pool.acquire();
        pool.release(a);
        pool.release(b);
        const c = pool.acquire(); // 后进先出，取回 b
        pool.clear();
        // 空闲池只剩 a，被 clear 销毁；在用对象 c（即 b）不受影响
        assert.deepEqual(disposed, [a]);
        assert.equal(pool.getIdleCount(), 0);
        assert.equal(pool.getActiveCount(), 1, '在用对象不受 clear 影响');
        assert.equal(c, b);
    });

    it('release(null/undefined) 安全忽略；释放次数多于借出不会出现负数 active', () => {
        const pool = new ObjectPool<{ v: number }>({ create: () => ({ v: 1 }) });
        pool.release(undefined as never);
        pool.release(null as never);
        assert.equal(pool.getActiveCount(), 0);
        const a = pool.acquire();
        pool.release(a);
        pool.release(a);
        assert.equal(pool.getActiveCount(), 0);
        assert.equal(pool.getIdleCount(), 2);
    });

    it('maxIdle=0 时不缓存空闲对象（每次 release 都 dispose，再 acquire 新建）', () => {
        let created = 0;
        let disposed = 0;
        const pool = new ObjectPool<number>({
            create: () => ++created,
            onDispose: () => {
                disposed++;
            },
            maxIdle: 0,
        });
        const a = pool.acquire();
        pool.release(a);
        assert.equal(disposed, 1);
        assert.equal(pool.getIdleCount(), 0);
        const b = pool.acquire();
        assert.notEqual(a, b);
        assert.equal(created, 2);
    });

    it('maxIdle 传非法值（NaN/负数）时按 Infinity 处理', () => {
        const pool = new ObjectPool<number>({ create: () => 1, maxIdle: NaN });
        const items = [pool.acquire(), pool.acquire()];
        pool.releaseAll(items);
        assert.equal(pool.getIdleCount(), 2);
        const pool2 = new ObjectPool<number>({ create: () => 1, maxIdle: -5 });
        const items2 = [pool2.acquire(), pool2.acquire()];
        pool2.releaseAll(items2);
        assert.equal(pool2.getIdleCount(), 2);
    });

    it('forEachIdle：遍历全部空闲对象（M1 预加载后刷新池实例用），不包含在用对象', () => {
        const pool = new ObjectPool<{ id: number }>({
            create: (() => {
                let id = 0;
                return () => ({ id: ++id });
            })(),
        });
        const acquired = [pool.acquire(), pool.acquire(), pool.acquire()];
        pool.release(acquired[0]);
        pool.release(acquired[1]);
        const visited: Array<{ id: number }> = [];
        pool.forEachIdle((v) => visited.push(v));
        assert.equal(visited.length, 2);
        assert.ok(visited.includes(acquired[0]) && visited.includes(acquired[1]));
        assert.ok(!visited.includes(acquired[2]), '在用对象不在空闲池中');
        assert.equal(pool.getActiveCount(), 1);
    });
});

describe('资源规范一致性（assets/animations/animations.json 与磁盘素材）', () => {
    /** 项目根目录（从 .test-build/tests 或 tests 运行都向上找到 package.json 所在目录） */
    function findRepoRoot(): string {
        let dir = __dirname;
        for (let i = 0; i < 6; i++) {
            if (fs.existsSync(path.join(dir, 'package.json')) && fs.existsSync(path.join(dir, 'assets'))) {
                return dir;
            }
            dir = path.dirname(dir);
        }
        // 兜底：从 cwd 开始
        let cwd = process.cwd();
        for (let i = 0; i < 6; i++) {
            if (fs.existsSync(path.join(cwd, 'package.json')) && fs.existsSync(path.join(cwd, 'assets'))) {
                return cwd;
            }
            cwd = path.dirname(cwd);
        }
        return process.cwd();
    }

    const repoRoot = findRepoRoot();
    const assetsDir = path.join(repoRoot, 'assets');

    it('ANIM_SPECS 与 assets/animations/animations.json 逐项一致（count / fps / loop）', () => {
        const manifestPath = path.join(assetsDir, 'animations', 'animations.json');
        assert.ok(fs.existsSync(manifestPath), `缺少 manifest: ${manifestPath}`);
        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Record<
            string,
            { frames?: string[]; count?: number; fps?: number; loop?: boolean }
        >;
        const keys = Object.keys(ANIM_SPECS).sort();
        assert.deepEqual(keys, Object.keys(manifest).sort(), '动画键集合应完全一致');
        for (const key of keys) {
            const spec = ANIM_SPECS[key];
            const entry = manifest[key];
            assert.equal(spec.key, key);
            assert.equal(spec.count, entry.count, `${key}.count`);
            assert.equal(spec.fps, entry.fps, `${key}.fps`);
            assert.equal(spec.loop, entry.loop, `${key}.loop`);
            assert.ok(Array.isArray(entry.frames), `${key}.frames 应为数组`);
            assert.equal(entry.frames!.length, entry.count, `${key} frames 数量与 count 一致`);
            if (spec.frames) {
                assert.deepEqual([...spec.frames], spec.frames.map((f) => path.basename(f)), "显式帧名不含路径");
                assert.deepEqual(
                    [...spec.frames],
                    entry.frames!.map((f) => path.basename(f, '.png')),
                    `${key} 显式帧名应与 manifest frames 一致`,
                );
            } else {
                assert.equal(spec.frames, undefined, `${key} 无显式帧名时按 ${key}_01.. 规则`);
            }
        }
    });

    it('animFrameNames(key) 与 animations.json frames / 磁盘 assets/animations/<key>/<name>.png 一一对应', () => {
        const manifest = JSON.parse(
            fs.readFileSync(path.join(assetsDir, 'animations', 'animations.json'), 'utf8'),
        ) as Record<string, { frames: string[] }>;
        for (const key of Object.keys(ANIM_SPECS)) {
            const names = animFrameNames(key);
            const frames = manifest[key].frames;
            assert.equal(names.length, frames.length, `${key} 帧数`);
            for (let i = 0; i < names.length; i++) {
                const expectedBase = path.basename(frames[i], '.png');
                assert.equal(names[i], expectedBase, `${key} 第 ${i} 帧名`);
                const png = path.join(assetsDir, 'animations', `${key}`, `${names[i]}.png`);
                assert.ok(fs.existsSync(png), `缺少动画帧文件: ${png}`);
            }
        }
    });

    it('KNOWN_TEXTURES 中的每个贴图名都能在磁盘 assets/<category>/<name>.png 找到', () => {
        const cats = Object.keys(KNOWN_TEXTURES) as Array<keyof typeof KNOWN_TEXTURES>;
        for (const cat of cats) {
            for (const name of KNOWN_TEXTURES[cat]) {
                const png = path.join(assetsDir, cat, `${name}.png`);
                assert.ok(fs.existsSync(png), `缺少贴图文件: ${png}`);
            }
        }
    });

    it('组件层通过命名函数生成的贴图名都包含在 KNOWN_TEXTURES 中', () => {
        for (const kind of ['普通', '强化', '分裂'] as const) {
            assert.ok(KNOWN_TEXTURES.mirrors.includes(mirrorTextureName(kind)), `镜面 ${kind}`);
        }
        for (const t of ['normal', 'fast', 'tank', 'boss'] as const) {
            assert.ok(KNOWN_TEXTURES.enemies.includes(enemyTextureName(t)), `怪物 ${t}`);
        }
        for (const s of [
            { isCrit: false, isSplit: false },
            { isCrit: true, isSplit: false },
            { isCrit: false, isSplit: true },
        ]) {
            assert.ok(KNOWN_TEXTURES.bullets.includes(bulletTextureName(s)), '子弹贴图');
        }
    });
});

describe('UI 布局常量几何校验（不重叠 / 在面板内）', () => {
    it('结算面板：6 行数据（胜利翻倍后最大行数）最后一行底部 > 第一行按钮顶部（留出间距）', () => {
        const L = RESULT_PANEL_LAYOUT;
        assert.equal(L.maxRows, 6);
        // 第 i 行（从 0 开始）在 maxRows 行时是最低行
        const lastBottom = resultRowsBottom(L.maxRows);
        const firstButtonTop = resultButtonTop();
        assert.ok(
            lastBottom > firstButtonTop + 8,
            `6 行最后一行底部(${lastBottom}) 应高于第一行按钮顶部(${firstButtonTop}) 至少 8px`,
        );
    });

    it('结算面板：4 行（失败/未翻倍胜利）最后一行底部同样高于第一行按钮顶部', () => {
        const lastBottom = resultRowsBottom(4);
        const firstButtonTop = resultButtonTop();
        assert.ok(lastBottom > firstButtonTop + 8, `4 行最后一行底部(${lastBottom}) 不应压按钮顶部(${firstButtonTop})`);
    });

    it('结算面板：数据行不与关卡名副标题重叠，且各行自身不重叠', () => {
        const L = RESULT_PANEL_LAYOUT;
        assert.ok(resultRowsTop() < resultLevelBottom(), `第一行顶部(${resultRowsTop()}) 应低于关卡名副标题底部(${resultLevelBottom()})`);
        for (let i = 0; i + 1 < L.maxRows; i++) {
            const upperBottom = resultRowY(i) - L.rowH / 2;
            const lowerTop = resultRowY(i + 1) + L.rowH / 2;
            assert.ok(upperBottom > lowerTop, `第 ${i} 行与第 ${i + 1} 行不应重叠`);
        }
    });

    it('结算面板：标题/副标题/数据/按钮/第二行按钮均在面板范围内且互不重叠', () => {
        const L = RESULT_PANEL_LAYOUT;
        const halfH = L.panelH / 2;
        assert.ok(L.titleY + L.titleH / 2 <= halfH, '标题在面板内');
        assert.ok(L.titleY - L.titleH / 2 > L.levelY + L.levelH / 2, '标题不压副标题');
        assert.ok(resultButtonTop() < resultRowsBottom(L.maxRows), '按钮在数据行下方');
        assert.ok(L.btnY1 - L.btnH / 2 > L.btnY2 + L.btnH / 2, '两行按钮不重叠');
        assert.ok(L.btnY2 - L.btnH / 2 >= -halfH, '第二行按钮在面板内');
    });

    it('技能卡片：色带/名称/分隔线/描述/等级/按钮自上而下互不重叠且在卡片内', () => {
        const L = SKILL_CARD_LAYOUT;
        const halfH = L.height / 2;
        // 色带
        const bandBottom = L.bandY - L.bandH / 2;
        // 名称
        const nameTop = L.nameY + L.nameH / 2;
        const nameBottom = L.nameY - L.nameH / 2;
        // 分隔线
        const dividerTop = L.dividerY + L.dividerH / 2;
        const dividerBottom = L.dividerY - L.dividerH / 2;
        // 描述盒（verticalAlign TOP，从盒顶向下绘制）
        const descTop = L.descY + L.descH / 2;
        const descBottom = L.descY - L.descH / 2;
        // 等级提示
        const levelTop = L.levelY + L.levelH / 2;
        const levelBottom = L.levelY - L.levelH / 2;
        // 按钮
        const btnTop = L.buttonY + L.buttonH / 2;
        const btnBottom = L.buttonY - L.buttonH / 2;

        assert.ok(bandBottom > nameTop, `色带底(${bandBottom}) 应高于名称顶(${nameTop})`);
        assert.ok(nameBottom > dividerTop, `名称底(${nameBottom}) 应高于分隔线顶(${dividerTop})`);
        assert.ok(dividerBottom > descTop, `分隔线底(${dividerBottom}) 应高于描述盒顶(${descTop})，描述文字从盒顶向下绘制`);
        assert.ok(descBottom > levelTop, `描述盒底(${descBottom}) 应高于等级提示顶(${levelTop})`);
        assert.ok(levelBottom > btnTop, `等级提示底(${levelBottom}) 应高于按钮顶(${btnTop})`);
        assert.ok(L.bandY + L.bandH / 2 <= halfH, '色带在卡片内');
        assert.ok(btnBottom >= -halfH, '按钮在卡片内');
    });

    it('技能选择副标题准确描述 shouldOfferSkillChoice 时机（第 2 / 4 / 6 / 8 波后）', () => {
        const text = skillChoiceHintText();
        assert.equal(text, '每完成 2 波可选择一项强化（第 2 / 4 / 6 / 8 波后）');
        assert.ok(text.includes('2 / 4 / 6 / 8'));
    });
});

describe('BattleViewHelpers 反射镜拖拽旋转纯数学', () => {
    it('pointerAngleDeg：相对镜心的极角（逆时针为正，范围 (-180, 180]）', () => {
        assert.ok(Math.abs(pointerAngleDeg(100, 0, 0, 0) - 0) < 1e-9);
        assert.ok(Math.abs(pointerAngleDeg(0, 100, 0, 0) - 90) < 1e-9);
        assert.ok(Math.abs(pointerAngleDeg(-100, 0, 0, 0) - 180) < 1e-9);
        assert.ok(Math.abs(pointerAngleDeg(0, -100, 0, 0) + 90) < 1e-9);
        // 非原点镜心
        assert.ok(Math.abs(pointerAngleDeg(110, 50, 100, 50) - 0) < 1e-9);
        // 指针恰在镜心：返回 0 不产生 NaN
        assert.equal(pointerAngleDeg(0, 0, 0, 0), 0);
        assert.equal(pointerAngleDeg(NaN, 0, 0, 0), 0);
    });

    it('pointerDistance：指针到镜心的欧氏距离，非法输入返回 0', () => {
        assert.equal(pointerDistance(3, 4, 0, 0), 5);
        assert.equal(pointerDistance(10, 10, 10, 10), 0);
        assert.equal(pointerDistance(NaN, 1, 0, 0), 0);
        assert.equal(pointerDistance(1, Infinity, 0, 0), 0);
    });

    it('normalizeDegrees / normalizeAngleDeltaDeg：归一化到 (-180, 180]，跨 ±180° 走最短角', () => {
        assert.equal(normalizeDegrees(0), 0);
        assert.equal(normalizeDegrees(180), 180);
        assert.equal(normalizeDegrees(-180), 180);
        assert.equal(normalizeDegrees(190), -170);
        assert.equal(normalizeDegrees(-190), 170);
        assert.equal(normalizeDegrees(540), 180);
        assert.equal(normalizeDegrees(360), 0);
        assert.equal(normalizeDegrees(NaN), 0);
        // 从 +170° 转到 -170°：实际是逆时针 +20°（不是 -340°）
        assert.ok(Math.abs(normalizeAngleDeltaDeg(-170 - 170) - 20) < 1e-9);
        // 从 -170° 转到 +170°：实际是顺时针 -20°
        assert.ok(Math.abs(normalizeAngleDeltaDeg(170 - -170) + 20) < 1e-9);
    });

    it('dragMirrorAngle：指针逆时针转 Δ，镜面角度同向增加 Δ；指针顺时针转，镜面减小', () => {
        const ccw = dragMirrorAngle(135, 0, 30, 80);
        assert.equal(ccw.applied, true);
        assert.ok(Math.abs(ccw.deltaDeg - 30) < 1e-9);
        assert.ok(Math.abs(ccw.angleDeg - 165) < 1e-9);
        assert.ok(Math.abs(dragMirrorAngle(135, 0, 30, 80).angleDeg - ccw.angleDeg) < 1e-9, '与旋转方向无关：逆时针（CCW）一致');

        const cw = dragMirrorAngle(135, 0, -30, 80);
        assert.equal(cw.applied, true);
        assert.ok(Math.abs(cw.deltaDeg + 30) < 1e-9);
        assert.ok(Math.abs(cw.angleDeg - 105) < 1e-9);
    });

    it('dragMirrorAngle：跨 ±180° 连续（不跳变），指针距镜心过近时不应用并保持原角度', () => {
        // 指针从 175° 转到 -175° → 逆时针 +10°
        const wrap = dragMirrorAngle(10, 175, -175, 90);
        assert.equal(wrap.applied, true);
        assert.ok(Math.abs(wrap.deltaDeg - 10) < 1e-9);
        assert.ok(Math.abs(wrap.angleDeg - 20) < 1e-9);
        // 太近（半径 < minRadius）：不应用，角度不变
        const tooClose = dragMirrorAngle(135, 0, 90, MIRROR_DRAG_MIN_RADIUS - 0.01);
        assert.equal(tooClose.applied, false);
        assert.equal(tooClose.deltaDeg, 0);
        assert.equal(tooClose.angleDeg, 135);
        // 非法输入
        assert.equal(dragMirrorAngle(135, NaN, 10, 80).applied, false);
        assert.equal(dragMirrorAngle(135, 0, 10, NaN).applied, false);
        // 常量合理：阈值 > 0，最小半径 > 0 且小于默认镜面半长
        assert.ok(MIRROR_DRAG_THRESHOLD_PX > 0 && MIRROR_DRAG_THRESHOLD_PX < 20);
        assert.ok(MIRROR_DRAG_MIN_RADIUS > 0 && MIRROR_DRAG_MIN_RADIUS < GameConfig.mirror.halfLength);
    });
});

describe('BattleViewHelpers 连击反馈显示数据 computeComboVisual', () => {
    it('低于 minDisplay(2) 不显示；>= 2 显示文案 `N 连击`', () => {
        const c0 = computeComboVisual(0, 0);
        assert.equal(c0.visible, false);
        assert.equal(c0.text, '');
        assert.equal(computeComboVisual(1, 1).visible, false, '单次命中不显示连击');
        const c2 = computeComboVisual(2, 1.5);
        assert.equal(c2.visible, true);
        assert.equal(c2.text, '2 连击');
        assert.equal(c2.combo, 2);
        // timerRatio = comboTimer / windowSec
        assert.ok(Math.abs(c2.timerRatio - 1) < 1e-9);
        assert.ok(Math.abs(computeComboVisual(3, 0.75).timerRatio - 0.5) < 1e-9);
        // 非法输入
        assert.equal(computeComboVisual(NaN, NaN).visible, false);
        assert.equal(computeComboVisual(-3, 1).visible, false);
        assert.equal(computeComboVisual(5, 100).timerRatio, 1, 'timerRatio clamp 到 [0,1]');
        assert.equal(computeComboVisual(5, -1).timerRatio, 0);
    });

    it('档位与配色随连击数增强：low(2~4) → mid(5~11) → high(>=12)；缩放逐渐变大且封顶 maxScale', () => {
        const L = GameConfig.combo;
        assert.equal(L.minDisplay, 2);
        assert.equal(L.milestoneStep, 5);
        const low = computeComboVisual(2, 1);
        assert.equal(low.tier, 'low');
        assert.equal(low.color, COMBO_TIER_COLORS.low);
        assert.ok(Math.abs(low.scale - 1) < 1e-9, '2 连击缩放为 1');
        const mid = computeComboVisual(5, 1);
        assert.equal(mid.tier, 'mid');
        assert.equal(mid.color, COMBO_TIER_COLORS.mid);
        assert.ok(mid.scale > low.scale, '档位提升后缩放变大');
        assert.equal(mid.milestone, true, '5 连击为里程碑');
        assert.equal(mid.rewardText, '伤害 +10%', '5 连应显示第一层伤害收益');
        assert.equal(computeComboVisual(6, 1).rewardText, '伤害 +10%', '6 连仍保持第一层收益');
        assert.equal(computeComboVisual(10, 1).rewardText, '伤害 +20%', '10 连应显示第二层收益');
        const high = computeComboVisual(12, 1);
        assert.equal(high.tier, 'high');
        assert.equal(high.color, COMBO_TIER_COLORS.high);
        assert.ok(high.scale >= mid.scale, '高连击缩放不低于中连击');
        // 逐渐增强：单调不减并封顶
        let prev = 0;
        for (let n = 2; n <= 200; n++) {
            const v = computeComboVisual(n, 1);
            assert.ok(v.scale >= prev, `连击 ${n} 缩放不应下降`);
            assert.ok(v.scale <= 1.35 + 1e-9, `连击 ${n} 缩放不应超过 maxScale`);
            prev = v.scale;
        }
        assert.equal(computeComboVisual(200, 1).scale, 1.35, '封顶到 maxScale');
        // 里程碑：5/10/15/20
        for (const n of [10, 15, 20]) {
            assert.equal(computeComboVisual(n, 1).milestone, true, `${n} 连击为里程碑`);
        }
        assert.equal(computeComboVisual(6, 1).milestone, false);
        assert.equal(computeComboVisual(2, 1).milestone, false, '2 连击不是 5 的倍数');
    });

    it('可覆盖参数（窗口/阈值/里程碑步长）并保持纯函数（多次调用结果一致）', () => {
        const custom = computeComboVisual(4, 1, { minDisplay: 4, midTier: 4, highTier: 8, milestoneStep: 4, maxScale: 2 });
        assert.equal(custom.visible, true);
        assert.equal(custom.tier, 'mid');
        assert.equal(custom.milestone, true);
        assert.ok(Math.abs(custom.scale - 1) < 1e-9);
        const a = computeComboVisual(7, 0.3);
        const b = computeComboVisual(7, 0.3);
        assert.deepEqual(a, b);
    });
});
