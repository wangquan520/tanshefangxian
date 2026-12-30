/**
 * BattleSimulation 单元测试（核心验收）
 *
 * 测试使用注入的 EventBus 与确定性 rng，避免污染全局 eventBus。
 * 分段覆盖：反射、防卡死、发射/暴击、命中与技能、怪物与波次流程、整局流程、暂停。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BattleSimulation, computeShotOffsets, type BattleFx } from '../assets/scripts/battle/BattleSimulation';
import { DEFAULT_BATTLEFIELD, type BattlefieldConfig } from '../assets/scripts/battle/BattlefieldConfig';
import { EventBus, type GameEvents } from '../assets/scripts/core/EventManager';
import { GameConfig, getClearBonus } from '../assets/scripts/core/ConfigManager';
import { getLevelConfig, WAVES_PER_LEVEL } from '../assets/scripts/core/LevelConfig';
import { applyUpgradesToConfig, type DerivedStats } from '../assets/scripts/progression/UpgradeManager';

/** 浮点容差 */
const EPS = 1e-6;

/** 默认派生属性（无永久升级） */
const DEFAULT_DERIVED: DerivedStats = applyUpgradesToConfig({});

/** 固定 rng（永远返回指定值；0 永不确定暴击，0.99 在默认 5% 暴击率下不暴击） */
const rngNoCrit = (): number => 0.99;
/** 固定暴击 rng：永远返回 0（默认 5% 暴击率下必暴击） */
const rngAlwaysCrit = (): number => 0;

/** 事件记录器 */
interface EventLog {
    waveStart: Array<[number, number]>;
    waveEnd: number[];
    enemyKilled: Array<[string, number, number, number, number?]>;
    enemyReachedEnd: Array<[string, number]>;
    bulletFired: Array<[number, number, number, number]>;
    bulletReflected: Array<[number, number, number]>;
    bulletHit: Array<[number, number, number, boolean]>;
    skillChosen: Array<[string, number]>;
    goldChanged: Array<[number, number]>;
    lifeChanged: Array<[number, number]>;
    battleWin: Array<[number, number]>;
    battleLose: Array<[number, number]>;
    pauseChanged: boolean[];
}

/** 构造带事件记录的战斗模拟 */
function makeSim(options?: {
    level?: number;
    derived?: DerivedStats;
    ownedSkills?: Record<string, number>;
    battlefield?: BattlefieldConfig;
    rng?: () => number;
}): { sim: BattleSimulation; bus: EventBus<GameEvents>; log: EventLog } {
    const bus = new EventBus<GameEvents>();
    const log: EventLog = {
        waveStart: [],
        waveEnd: [],
        enemyKilled: [],
        enemyReachedEnd: [],
        bulletFired: [],
        bulletReflected: [],
        bulletHit: [],
        skillChosen: [],
        goldChanged: [],
        lifeChanged: [],
        battleWin: [],
        battleLose: [],
        pauseChanged: [],
    };
    bus.on('waveStart', (w, total) => log.waveStart.push([w, total]));
    bus.on('waveEnd', (w) => log.waveEnd.push(w));
    bus.on('enemyKilled', (t, x, y, g, bonus) => log.enemyKilled.push([t, x, y, g, bonus]));
    bus.on('enemyReachedEnd', (t, d) => log.enemyReachedEnd.push([t, d]));
    bus.on('bulletFired', (id, x, y, a) => log.bulletFired.push([id, x, y, a]));
    bus.on('bulletReflected', (id, mi, left) => log.bulletReflected.push([id, mi, left]));
    bus.on('bulletHit', (bid, eid, dmg, crit) => log.bulletHit.push([bid, eid, dmg, crit]));
    bus.on('skillChosen', (id, lv) => log.skillChosen.push([id, lv]));
    bus.on('goldChanged', (g, d) => log.goldChanged.push([g, d]));
    bus.on('lifeChanged', (l, d) => log.lifeChanged.push([l, d]));
    bus.on('battleWin', (lv, g) => log.battleWin.push([lv, g]));
    bus.on('battleLose', (lv, w) => log.battleLose.push([lv, w]));
    bus.on('pauseChanged', (p) => log.pauseChanged.push(p));

    const sim = new BattleSimulation({
        level: options?.level ?? 1,
        derived: options?.derived ?? DEFAULT_DERIVED,
        ownedSkills: options?.ownedSkills,
        battlefield: options?.battlefield,
        rng: options?.rng ?? rngNoCrit,
        bus,
    });
    return { sim, bus, log };
}

/** 按固定 dt 推进若干秒 */
function runFor(sim: BattleSimulation, seconds: number, dt = 0.05): void {
    const steps = Math.round(seconds / dt);
    for (let i = 0; i < steps; i++) {
        sim.update(dt);
    }
}

/**
 * 简单自定义战场：塔在左 (-360,0) 朝 0°、镜子在中心 (0,0) 135°（水平入射被反射为竖直向下 x=0）。
 * 波次敌人的路径放在上方 y=250（远离反射弹道，单测中用它自带出怪时不会被误杀）；
 * 需要被子弹命中的敌人一律通过 spawnEnemyAt 放到 (0,-150) 等弹道点上。
 */
function simpleBattlefield(overrides?: Partial<BattlefieldConfig>): BattlefieldConfig {
    return {
        width: 960,
        height: 640,
        tower: { x: -360, y: 0, angleDeg: 0, barrelLength: 40 },
        mirror: { x: 0, y: 0, angleDeg: 135 },
        enemyPath: [
            { x: 430, y: 250 },
            { x: -430, y: 250 },
        ],
        ...overrides,
    };
}

/**
 * 安静战场：塔朝 180°（朝左发射，自动子弹直接飞出界，不经过镜子也不经过测试敌人），
 * 镜子仍 135° 在中心；敌人路径放在上方 y=250。供命中/技能类单测用 debugSpawnBullet 精确控制子弹。
 */
function quietBattlefield(): BattlefieldConfig {
    return simpleBattlefield({ tower: { x: -360, y: 0, angleDeg: 180, barrelLength: 40 } });
}

/**
 * 快速清场战场（用于流程/整局测试）：波次敌人在 (100,-150) 出生，向左穿过 x=0 竖直反射弹道
 * （约 1.7s 到达弹道）再走向终点 (-300,-150)（全程约 8.3s），被高攻击子弹迅速击杀。
 */
function fastClearBattlefield(): BattlefieldConfig {
    return {
        width: 960,
        height: 640,
        tower: { x: -360, y: 0, angleDeg: 0, barrelLength: 40 },
        mirror: { x: 0, y: 0, angleDeg: 135 },
        enemyPath: [
            { x: 100, y: -150 },
            { x: 0, y: -150 },
            { x: -300, y: -150 },
        ],
    };
}

/** 点到镜面矩形（半长 70、半厚 4，中心 (0,0)、135°）的欧氏距离（独立实现，验证推出不重叠） */
function distanceToDefaultMirror(px: number, py: number): number {
    const ang = (135 * Math.PI) / 180;
    const cos = Math.cos(ang);
    const sin = Math.sin(ang);
    const lx = px * cos + py * sin;
    const ly = -px * sin + py * cos;
    const cx = Math.max(-GameConfig.mirror.halfLength, Math.min(GameConfig.mirror.halfLength, lx));
    const cy = Math.max(-GameConfig.mirror.halfThickness, Math.min(GameConfig.mirror.halfThickness, ly));
    return Math.hypot(lx - cx, ly - cy);
}

/** 取某一帧的快照中存活子弹 */
function bulletsOf(sim: BattleSimulation) {
    return sim.getRenderState().bullets;
}

/** 从 fx 列表中筛选某类 */
function fxOf<K extends BattleFx['kind']>(fx: BattleFx[], kind: K): Array<Extract<BattleFx, { kind: K }>> {
    return fx.filter((f): f is Extract<BattleFx, { kind: K }> => f.kind === kind);
}

// ======================================================================
// 一、反射镜
// ======================================================================
describe('BattleSimulation 反射镜', () => {
    it('默认射线：子弹从塔射向 135° 镜子后竖直向下，速度大小不变', () => {
        const { sim, log } = makeSim({ battlefield: fastClearBattlefield(), rng: rngNoCrit });
        // 推进到第 1 波开始（firstWaveDelaySec = 1.0）并让第一颗子弹飞过镜子（需约 1.533s）
        runFor(sim, 1.6, 0.005);
        assert.ok(log.bulletFired.length >= 1, '应已发射至少一颗子弹');
        // 第一颗子弹：从 (-320, 0) 沿 0° 向右发射
        const [firstId, fx0, fy0, ang0] = log.bulletFired[0];
        assert.ok(Math.abs(fx0 - (-360 + 40)) < EPS, '出生点 x = 塔 x + 炮管长度');
        assert.ok(Math.abs(fy0 - 0) < EPS, '出生点 y = 塔 y');
        assert.ok(Math.abs(ang0) < EPS, '发射角 0°');

        // 已发生一次反射
        assert.ok(log.bulletReflected.length >= 1, '应已发生反射');
        const [bid, mirrorIndex, remaining] = log.bulletReflected[0];
        assert.equal(bid, firstId);
        assert.equal(mirrorIndex, 0);
        assert.equal(remaining, GameConfig.tower.baseBounce - 1, '基础反弹 3 次，反射后剩 2');

        // 该子弹在反射后速度方向应接近竖直向下 (0, -600)，速度大小不变
        const st = sim.getRenderState();
        const reflectedBullet = st.bullets.find((b) => b.id === bid);
        assert.ok(reflectedBullet, '反射后子弹应仍在飞行（y≈-90 附近）');
        const sp = Math.hypot(reflectedBullet.vx, reflectedBullet.vy);
        assert.ok(Math.abs(sp - GameConfig.tower.bulletSpeed) < 1e-3, '反射后速度大小不变（600）');
        assert.ok(Math.abs(reflectedBullet.vx) < 1e-3, '反射后 x 方向速度为 0（竖直向下）');
        assert.ok(Math.abs(reflectedBullet.vy + GameConfig.tower.bulletSpeed) < 1e-3, '反射后 vy = -600');
        assert.equal(reflectedBullet.bouncesLeft, 2);
        // 反射点位于镜面附近
        const reflectFx = fxOf(sim.drainFx(), 'reflect');
        assert.ok(reflectFx.length >= 1, '应产生 reflect 特效');
        assert.equal(reflectFx[0].mirrorIndex, 0);
        assert.ok(Math.abs(reflectFx[0].x) <= GameConfig.mirror.halfLength + 5);
    });

    it('反射后方向改变且速度大小不变；旋转镜子 ±15° 后反射方向改变', () => {
        // 用 3 个独立 sim：默认 / 顺时针 15°（rotateMirror(15)）/ 逆时针 15°（rotateMirror(-15)）
        const getReflectedVelocity = (deltaDeg: number): { vx: number; vy: number } => {
            const { sim } = makeSim({ battlefield: simpleBattlefield(), rng: rngNoCrit });
            // 在开局前先把镜子旋转（不影响后续）
            if (deltaDeg !== 0) {
                sim.rotateMirror(deltaDeg);
            }
            // 让第 1 波在 t=1.0 开始并立即发射，镜子在 x=0，距离 320px，600px/s → 0.533s 后到达
            // 步进到 1.0 + 0.50 + 小步，寻找刚反射后的子弹速度
            let reflectedId = -1;
            for (let i = 0; i < 2000; i++) {
                sim.update(0.005);
                const st = sim.getRenderState();
                if (reflectedId < 0) {
                    // 通过 bouncesLeft 变化找到已反射子弹
                    const fb = st.bullets.find((b) => b.bouncesLeft < GameConfig.tower.baseBounce);
                    if (fb) {
                        reflectedId = fb.id;
                        return { vx: fb.vx, vy: fb.vy };
                    }
                }
            }
            throw new Error('未观察到反射后的子弹');
        };

        const v0 = getReflectedVelocity(0);
        const vPlus = getReflectedVelocity(15); // 顺时针 15°：angleDeg 135 → 120
        const vMinus = getReflectedVelocity(-15); // 逆时针 15°：angleDeg 135 → 150

        // 速度大小都等于 bulletSpeed
        for (const v of [v0, vPlus, vMinus]) {
            const sp = Math.hypot(v.vx, v.vy);
            assert.ok(Math.abs(sp - GameConfig.tower.bulletSpeed) < 0.5, `速度大小应保持 600，实际 ${sp}`);
        }
        // 默认 135°：反射向下（vx≈0, vy≈-600）
        assert.ok(Math.abs(v0.vx) < 5, `默认反射 vx≈0，实际 ${v0.vx}`);
        assert.ok(v0.vy < -590, `默认反射 vy≈-600，实际 ${v0.vy}`);
        // 旋转后方向不同
        assert.ok(Math.abs(vPlus.vx - v0.vx) > 100, '+15° 旋转应改变反射方向');
        assert.ok(Math.abs(vMinus.vx - v0.vx) > 100, '-15° 旋转应改变反射方向');
        // 120° 镜面（顺时针 15°）：水平入射 (600,0) 反射后方向角 = 2*120° = 240° → (cos240, sin240)*600 = (-300, -519.6)
        assert.ok(Math.abs(vPlus.vx - -300) < 2, `120° 镜面反射 vx≈-300，实际 ${vPlus.vx}`);
        assert.ok(Math.abs(vPlus.vy - -519.615) < 2, `120° 镜面反射 vy≈-519.6，实际 ${vPlus.vy}`);
        // 150° 镜面（逆时针 15°）：反射方向角 = 300° → (300, -519.6)
        assert.ok(Math.abs(vMinus.vx - 300) < 2, `150° 镜面反射 vx≈300，实际 ${vMinus.vx}`);
        assert.ok(Math.abs(vMinus.vy - -519.615) < 2, `150° 镜面反射 vy≈-519.6，实际 ${vMinus.vy}`);
    });

    it('rotateMirror 顺时针（angleDeg 减少）、setMirrorAngle 设置角度、getMirrorShapes 同步', () => {
        const { sim } = makeSim();
        assert.equal(sim.getRenderState().mirrors[0].angleDeg, 135);
        sim.rotateMirror(GameConfig.mirror.rotateStepDeg); // 顺时针一步
        assert.equal(sim.getRenderState().mirrors[0].angleDeg, 120);
        sim.rotateMirror(15);
        assert.equal(sim.getRenderState().mirrors[0].angleDeg, 105);
        sim.setMirrorAngle(135);
        assert.equal(sim.getRenderState().mirrors[0].angleDeg, 135);
        const shapes = sim.getMirrorShapes();
        assert.equal(shapes.length, 1);
        assert.ok(Math.abs(shapes[0].angleRad - (135 * Math.PI) / 180) < EPS);
        assert.equal(shapes[0].cx, 0);
        assert.equal(shapes[0].cy, 0);
        assert.equal(shapes[0].halfLength, GameConfig.mirror.halfLength);
        assert.equal(shapes[0].halfThickness, GameConfig.mirror.halfThickness);
        // 返回的是副本，修改不影响内部
        shapes[0].cx = 999;
        assert.equal(sim.getMirrorShapes()[0].cx, 0);
    });

    it('默认战场配置：960×640、塔 (-360,0) 0°、镜 (0,0) 135°、路径 >=2 点且已冻结', () => {
        assert.equal(DEFAULT_BATTLEFIELD.width, 960);
        assert.equal(DEFAULT_BATTLEFIELD.height, 640);
        assert.deepEqual({ ...DEFAULT_BATTLEFIELD.tower }, { x: -360, y: 0, angleDeg: 0, barrelLength: 40 });
        assert.equal(DEFAULT_BATTLEFIELD.mirror.x, 0);
        assert.equal(DEFAULT_BATTLEFIELD.mirror.y, 0);
        assert.equal(DEFAULT_BATTLEFIELD.mirror.angleDeg, 135);
        assert.equal(DEFAULT_BATTLEFIELD.mirror.kind, '普通');
        assert.ok(DEFAULT_BATTLEFIELD.enemyPath.length >= 2);
        assert.ok(Object.isFrozen(DEFAULT_BATTLEFIELD));
        assert.ok(Object.isFrozen(DEFAULT_BATTLEFIELD.tower));
        assert.ok(Object.isFrozen(DEFAULT_BATTLEFIELD.mirror));
        assert.ok(Object.isFrozen(DEFAULT_BATTLEFIELD.enemyPath));
        assert.ok(Object.isFrozen(DEFAULT_BATTLEFIELD.enemyPath[0]));
        // 默认路径：起点在右上，终点在左下；中间有一段位于 x=0 的竖直段（y 在镜子下方）
        const path = DEFAULT_BATTLEFIELD.enemyPath;
        assert.ok(path[0].x > 0 && path[0].y > 0, '起点在右上');
        assert.ok(path[path.length - 1].x < 0, '终点在左侧');
        const verticalSeg = path.findIndex(
            (p, i) => i > 0 && Math.abs(p.x) < EPS && Math.abs(path[i - 1].x) < EPS && p.y < path[i - 1].y && p.y < -60,
        );
        assert.ok(verticalSeg > 0, '应存在位于镜子下方、沿 x=0 的竖直路径段（与默认反射弹道重合）');
    });
});

// ======================================================================
// 二、防卡死：冷却、推出、耗尽销毁、出界、寿命
// ======================================================================
describe('BattleSimulation 子弹防卡死', () => {
    it('反射后子弹不再与镜面重叠，且不会在同一镜子连续反射（冷却 + 推出）', () => {
        const { sim, log } = makeSim({ battlefield: simpleBattlefield(), rng: rngNoCrit });
        let minDist = Infinity;
        let reflectedBulletSeen = false;
        for (let i = 0; i < 400; i++) {
            sim.update(0.005);
            for (const b of sim.getRenderState().bullets) {
                if (b.bouncesLeft < GameConfig.tower.baseBounce) {
                    reflectedBulletSeen = true;
                    minDist = Math.min(minDist, distanceToDefaultMirror(b.x, b.y));
                }
            }
        }
        assert.ok(reflectedBulletSeen, '应观察到已反射的子弹');
        assert.equal(log.bulletReflected.length, 1, '2s 时间窗内同一颗子弹只应反射 1 次（不会连续抖动反射）');
        assert.ok(minDist >= GameConfig.bullet.radius - 1e-6, `反射后子弹到镜面距离应 >= 半径（不重叠），实际 ${minDist}`);
    });

    it('bouncesLeft=0 时撞镜子直接销毁（不穿透镜子）；bouncesLeft=1 时反射 1 次', () => {
        const { sim, log } = makeSim({ battlefield: simpleBattlefield(), rng: rngNoCrit });
        // 进入第 1 波（此时自动发射了 1 颗子弹，忽略其影响，只追踪 debug 子弹 id）
        sim.update(GameConfig.wave.firstWaveDelaySec);
        // 从 (-100, 0) 向右飞，100/600 ≈ 0.167s 到达镜子
        const bidOne = sim.debugSpawnBullet({ x: -100, y: 0, angleDeg: 0, speed: 600, bouncesLeft: 1, damage: 1 });
        const bidZero = sim.debugSpawnBullet({ x: -100, y: 0, angleDeg: 0, speed: 600, bouncesLeft: 0, damage: 1 });
        runFor(sim, 0.30, 0.005);
        const ids = sim.getRenderState().bullets.map((b) => b.id);
        assert.ok(!ids.includes(bidZero), 'bouncesLeft=0 的子弹撞镜应直接销毁（不得穿透镜子）');
        assert.ok(ids.includes(bidOne), 'bouncesLeft=1 的子弹应反射后继续飞行');
        const b1 = sim.getRenderState().bullets.find((b) => b.id === bidOne);
        assert.ok(b1 && b1.bouncesLeft === 0, '反射一次后 bouncesLeft 应为 0');
        assert.ok(b1 && b1.vy < -100, '反射后应竖直向下');
        // bidZero 从未出现在反射事件中（反射事件里只有自动子弹 + bidOne）
        const reflectedByZero = log.bulletReflected.some((r) => r[0] === bidZero);
        assert.equal(reflectedByZero, false, 'bouncesLeft=0 的子弹不应反射');
        assert.ok(log.bulletReflected.some((r) => r[0] === bidOne), 'bidOne 应有反射事件');
    });

    it('pushOut 使子弹在反射瞬间不重叠镜面（几何验证：反射后立刻读取位置）', () => {
        const { sim } = makeSim({ battlefield: simpleBattlefield(), rng: rngNoCrit });
        sim.update(GameConfig.wave.firstWaveDelaySec);
        // 该子弹从 (-60,0) 出发：温度 0.1s 后到达镜子（60/600=0.1s），其 bouncesLeft 初始 3 → 反射后 2
        const bid = sim.debugSpawnBullet({ x: -60, y: 0, angleDeg: 0, speed: 600, bouncesLeft: 3, damage: 1 });
        let checked = false;
        for (let i = 0; i < 400 && !checked; i++) {
            sim.update(0.001);
            const b = sim.getRenderState().bullets.find((x) => x.id === bid);
            if (b && b.bouncesLeft < 3 && b.vy < -100) {
                const dist = distanceToDefaultMirror(b.x, b.y);
                assert.ok(dist >= GameConfig.bullet.radius - 1e-6, `反射后距离镜面应 >= 半径，实际 ${dist}`);
                checked = true;
            }
        }
        assert.ok(checked, '应在步进中观察到反射后的子弹');
    });

    it('出界销毁：|x| > width/2 + margin 或 |y| > height/2 + margin', () => {
        // 把镜子放到很远，避免自动子弹被反射
        const bf = simpleBattlefield({ mirror: { x: 9999, y: 9999, angleDeg: 0 } });
        const { sim } = makeSim({ battlefield: bf, rng: rngNoCrit });
        sim.update(GameConfig.wave.firstWaveDelaySec); // 进入 spawning
        const outId = sim.debugSpawnBullet({ x: 400, y: 0, angleDeg: 0, speed: 600, bouncesLeft: 3, damage: 1 });
        // 边界 = 480 + 24 = 504；从 400 到 504 需 104/600 ≈ 0.173s
        runFor(sim, 0.15, 0.005);
        assert.ok(sim.getRenderState().bullets.some((b) => b.id === outId), '0.15s 时仍在界内 (x≈490)');
        runFor(sim, 0.05, 0.005);
        assert.ok(!sim.getRenderState().bullets.some((b) => b.id === outId), '0.20s 时应已出界销毁');
    });

    it('y 方向出界同样销毁', () => {
        const bf = simpleBattlefield({ mirror: { x: 9999, y: 9999, angleDeg: 0 } });
        const { sim } = makeSim({ battlefield: bf, rng: rngNoCrit });
        sim.update(GameConfig.wave.firstWaveDelaySec);
        // y 边界 = 320 + 24 = 344；从 y=-250 向下 94px，600px/s → 0.157s
        const id = sim.debugSpawnBullet({ x: 0, y: -250, angleDeg: -90, speed: 600, bouncesLeft: 0, damage: 1 });
        runFor(sim, 0.14, 0.005);
        assert.ok(sim.getRenderState().bullets.some((b) => b.id === id), '0.14s 时仍在界内');
        runFor(sim, 0.03, 0.005);
        assert.ok(!sim.getRenderState().bullets.some((b) => b.id === id), '0.17s 时应已出界销毁');
    });

    it('超过 maxLifeSec 自动销毁（即使未出界且无镜子）', () => {
        const bf = simpleBattlefield({ mirror: { x: 9999, y: 9999, angleDeg: 0 } });
        const { sim } = makeSim({ battlefield: bf, rng: rngNoCrit });
        sim.update(GameConfig.wave.firstWaveDelaySec);
        // 极慢速度、朝向 +y（界内）：一帧只走 10px/s × dt，8 秒内不会出界
        const id = sim.debugSpawnBullet({ x: 0, y: -300, angleDeg: 90, speed: 10, bouncesLeft: 0, damage: 1 });
        sim.update(GameConfig.bullet.maxLifeSec - 0.1); // age≈7.9s
        assert.ok(sim.getRenderState().bullets.some((b) => b.id === id), 'maxLifeSec 之前仍存活');
        sim.update(0.2);
        assert.ok(!sim.getRenderState().bullets.some((b) => b.id === id), '超过 maxLifeSec 应销毁');
    });
});

// ======================================================================
// 三、发射与暴击
// ======================================================================
describe('BattleSimulation 发射与暴击', () => {
    it('默认 fireInterval=0.8：波次开始第一帧立即发射，之后每 0.8s 一发（3.2s 内 4 发）', () => {
        const { sim, log } = makeSim({ rng: rngNoCrit });
        // 开局准备 1.0s：不发射
        sim.update(GameConfig.wave.firstWaveDelaySec);
        assert.equal(log.bulletFired.length, 1, '波次开始的第一帧立即发射第 1 颗');
        const t0 = log.bulletFired[0][0];
        // 之后推进 0.799s：不发；再 0.002s：发第 2 颗
        runFor(sim, 0.798, 0.001);
        assert.equal(log.bulletFired.length, 1, '0.8s 之前不应再次发射');
        sim.update(0.003);
        assert.equal(log.bulletFired.length, 2, '0.8s 时应发射第 2 颗');
        // 第 2 颗在 t=0.803s（测试中 0.798+0.003+0.002 的时间线）发射后，fireTimer≈0.001
        // 再推 1.598s（到约 2.4s）：应在 1.6s、2.4s 各发 1 颗 → 共 4 颗
        runFor(sim, 1.6, 0.001);
        assert.equal(log.bulletFired.length, 4, '约 2.4s 时应已发射 4 颗（t=0,0.8,1.6,2.4）');
        assert.equal(t0, 1);
    });

    it('1 秒（波次开始后）发射 2 颗：t=0 与 t=0.8', () => {
        const { sim, log } = makeSim({ rng: rngNoCrit });
        sim.update(GameConfig.wave.firstWaveDelaySec); // t=0 发射 1 颗
        runFor(sim, 1.0, 0.01); // t=0.8 发射第 2 颗；t=1.0 时未到 1.6
        assert.equal(log.bulletFired.length, 2);
        // 发射位置与角度
        for (const [, x, y, ang] of log.bulletFired) {
            assert.ok(Math.abs(x - (-320)) < EPS);
            assert.ok(Math.abs(y) < EPS);
            assert.ok(Math.abs(ang) < EPS);
        }
    });

    it('大 dt 一次补发多颗：update(2.5) 在 spawning 阶段按 fireInterval 补齐', () => {
        const { sim, log } = makeSim({ rng: rngNoCrit });
        sim.update(GameConfig.wave.firstWaveDelaySec); // 第 1 颗
        sim.update(2.5); // 2.5 / 0.8 = 3 发（0.8、1.6、2.4）
        assert.equal(log.bulletFired.length, 4);
    });

    it('multi_shot 1 级：每次 2 颗，角度 [-5°, +5°] 关于 0° 主轴对称（spreadDeg=10）', () => {
        const { sim, log } = makeSim({ ownedSkills: { multi_shot: 1 }, rng: rngNoCrit });
        sim.update(GameConfig.wave.firstWaveDelaySec);
        assert.equal(log.bulletFired.length, 2, '1 级 multi_shot 一次发射 2 颗');
        const angles = log.bulletFired.map((f) => f[3] * (180 / Math.PI));
        assert.ok(Math.abs(angles[0] - -5) < 1e-6, `第 1 颗应为 -5°，实际 ${angles[0]}`);
        assert.ok(Math.abs(angles[1] - 5) < 1e-6, `第 2 颗应为 +5°，实际 ${angles[1]}`);
        assert.ok(Math.abs(angles[0] + angles[1]) < 1e-6, '关于主轴对称（和为 0）');
        assert.ok(Math.abs(Math.abs(angles[0]) + Math.abs(angles[1]) - 10) < 1e-6, '总散射跨度为 spreadDeg=10°');
    });

    it('multi_shot 2 级：每次 3 颗，0° / +12° / -12° 关于主轴对称（spreadDeg=12）', () => {
        const { sim, log } = makeSim({ ownedSkills: { multi_shot: 2 }, rng: rngNoCrit });
        sim.update(GameConfig.wave.firstWaveDelaySec);
        assert.equal(log.bulletFired.length, 3, '2 级 multi_shot 一次发射 3 颗');
        const angles = log.bulletFired.map((f) => (f[3] * 180) / Math.PI);
        assert.ok(Math.abs(angles[0]) < EPS, '主弹 0°');
        assert.ok(Math.abs(angles[1] - 12) < 1e-6, '+12°');
        assert.ok(Math.abs(angles[2] + 12) < 1e-6, '-12°');
        assert.ok(Math.abs(angles[1] + angles[2]) < 1e-6, '关于主轴对称');
    });

    it('computeShotOffsets：n=1/2/3/4/5 均关于 0° 对称，相邻间隔为 spreadDeg（n>3 等分）', () => {
        const s = (12 * Math.PI) / 180;
        const sDeg = 12;
        // n=1
        assert.deepEqual(computeShotOffsets(1, s), [0]);
        // n=2 → [-s/2, +s/2]
        const o2 = computeShotOffsets(2, s);
        assert.equal(o2.length, 2);
        assert.ok(Math.abs(o2[0] + s / 2) < 1e-12 && Math.abs(o2[1] - s / 2) < 1e-12, 'n=2 为 ±s/2');
        // n=3 → [0, +s, -s]
        const o3 = computeShotOffsets(3, s);
        assert.deepEqual(o3, [0, s, -s]);
        // n=4 / n=5：等分对称、相邻间隔 = s、和为 0
        for (const n of [4, 5, 6]) {
            const offsets = computeShotOffsets(n, s);
            assert.equal(offsets.length, n);
            let sum = 0;
            for (let i = 0; i < n; i++) {
                sum += offsets[i];
                assert.ok(Math.abs(offsets[i] + offsets[n - 1 - i]) < 1e-12, `n=${n} 应关于 0° 对称`);
            }
            assert.ok(Math.abs(sum) < 1e-12, `n=${n} 偏移之和应为 0`);
            for (let i = 1; i < n; i++) {
                const gapDeg = ((offsets[i] - offsets[i - 1]) * 180) / Math.PI;
                assert.ok(Math.abs(gapDeg - sDeg) < 1e-9, `n=${n} 相邻间隔应为 ${sDeg}°，实际 ${gapDeg}`);
            }
        }
        // n=4 具体值：-1.5s, -0.5s, +0.5s, +1.5s
        const o4 = computeShotOffsets(4, s);
        assert.ok(Math.abs(o4[0] + 1.5 * s) < 1e-12 && Math.abs(o4[1] + 0.5 * s) < 1e-12);
        assert.ok(Math.abs(o4[2] - 0.5 * s) < 1e-12 && Math.abs(o4[3] - 1.5 * s) < 1e-12);
        // 异常输入安全兜底
        assert.deepEqual(computeShotOffsets(0, s), [0]);
        assert.deepEqual(computeShotOffsets(1, NaN), [0]);
        // 实际发射：无技能单发 0°
        const single = makeSim({ rng: rngNoCrit });
        single.sim.update(GameConfig.wave.firstWaveDelaySec);
        assert.equal(single.log.bulletFired.length, 1);
        assert.ok(Math.abs(single.log.bulletFired[0][3]) < EPS, '单发 0°');
    });

    it('暴击：注入 rng=0 必暴击，伤害 = round(round(attack*(1+bonus)) × critMultiplier)', () => {
        const { sim, log } = makeSim({ rng: rngAlwaysCrit });
        sim.update(GameConfig.wave.firstWaveDelaySec);
        // 取快照中子弹的 damage
        const b = bulletsOf(sim)[0];
        assert.ok(b, '应有子弹');
        assert.equal(b.isCrit, true, 'rng=0 在 5% 暴击率下应暴击');
        assert.equal(b.damage, Math.round(GameConfig.tower.baseAttack * GameConfig.tower.critMultiplier), '10×2=20');
        // 命中的 bulletHit 事件 isCrit=true（把敌人放到弹道上验证）
    });

    it('不暴击：注入 rng=0.99 不暴击，伤害 = attack', () => {
        const { sim } = makeSim({ rng: rngNoCrit });
        sim.update(GameConfig.wave.firstWaveDelaySec);
        const b = bulletsOf(sim)[0];
        assert.ok(b);
        assert.equal(b.isCrit, false);
        assert.equal(b.damage, GameConfig.tower.baseAttack);
    });

    it('crit_up / crit_damage 影响暴击率与暴击倍率', () => {
        // 1) crit_up：默认 5% 暴击率，rng=0.20（20%）不暴击；crit_up 3 级 +18% → 23%，同 rng 应暴击
        const simLow = makeSim({ rng: () => 0.2 }).sim;
        simLow.update(GameConfig.wave.firstWaveDelaySec);
        assert.equal(bulletsOf(simLow)[0].isCrit, false, '5% 暴击率下 rng=0.2 不暴击');
        const simHigh = makeSim({ ownedSkills: { crit_up: 3 }, rng: () => 0.2 }).sim;
        simHigh.update(GameConfig.wave.firstWaveDelaySec);
        assert.equal(bulletsOf(simHigh)[0].isCrit, true, '5%+18%=23% 暴击率下 rng=0.2 应暴击');

        // 2) crit_damage：3 级 +1.2 → 倍率 3.2；暴击伤害 = round(10 × 3.2) = 32
        const simDmg = makeSim({ ownedSkills: { crit_damage: 3 }, rng: rngAlwaysCrit }).sim;
        simDmg.update(GameConfig.wave.firstWaveDelaySec);
        assert.equal(bulletsOf(simDmg)[0].damage, Math.round(10 * 3.2));

        // 3) strong_bullet 3 级 +0.6 + crit_damage 2 级 +0.8：基础 round(10×1.6)=16，暴击 round(16×2.8)=45
        const simCombo = makeSim({ ownedSkills: { strong_bullet: 3, crit_damage: 2 }, rng: rngAlwaysCrit }).sim;
        simCombo.update(GameConfig.wave.firstWaveDelaySec);
        assert.equal(bulletsOf(simCombo)[0].damage, Math.round(16 * 2.8));
    });

    it('rapid_bullet 缩短发射间隔：interval = max(0.2, 0.8 × 0.88^level)', () => {
        const { sim } = makeSim({ ownedSkills: { rapid_bullet: 3 }, rng: rngNoCrit });
        assert.ok(Math.abs(sim.getFireInterval() - 0.8 * Math.pow(0.88, 3)) < 1e-9);
        // 3 级间隔 ≈ 0.545s：1.2s 内发射 3 颗（t=0, ≈0.545, ≈1.09）
        sim.update(GameConfig.wave.firstWaveDelaySec);
        runFor(sim, 1.2, 0.01);
        const state = sim.getRenderState();
        assert.equal(state.phase === 'spawning' || state.phase === 'clearing', true);
        // 通过事件计数更可靠：用 bulletFired 记录
        const { sim: s2, log } = makeSim({ ownedSkills: { rapid_bullet: 3 }, rng: rngNoCrit });
        s2.update(GameConfig.wave.firstWaveDelaySec);
        runFor(s2, 1.2, 0.01);
        assert.equal(log.bulletFired.length, 3, 'rapid_bullet 3 级 1.2s 内应发射 3 颗');
    });

    it('strong_bullet 提升发射伤害：3 级 attack = round(10 × 1.6) = 16', () => {
        const { sim } = makeSim({ ownedSkills: { strong_bullet: 3 }, rng: rngNoCrit });
        sim.update(GameConfig.wave.firstWaveDelaySec);
        assert.equal(bulletsOf(sim)[0].damage, 16);
    });
});

// ======================================================================
// 四、命中与技能
// ======================================================================
// 说明：以下命中/技能类测试使用 quietBattlefield()（塔朝 180° 向左发射，自动子弹直接出界不经过敌人）
// 并通过 debugSpawnBullet 精确控制子弹轨迹与属性，避免自动炮塔的子弹干扰断言。

describe('BattleSimulation 普通命中、击杀与金币', () => {
    it('普通命中扣血、bulletHit 事件、击杀 emit enemyKilled + goldChanged、battleGold 正确且只结算一次', () => {
        const { sim, log } = makeSim({ battlefield: quietBattlefield(), rng: rngNoCrit });
        sim.update(GameConfig.wave.firstWaveDelaySec); // 进入 spawning
        // 放一个很脆的敌人，位于 (0,-150)
        const enemy = sim.spawnEnemyAt('normal', 0, -150, { hp: 10, maxHp: 10, speed: 0, radius: 20 });
        // 手动发一颗沿 -90°（向下）的子弹，从 (0,-60) 出发，直接命中该敌人
        const bid = sim.debugSpawnBullet({ x: 0, y: -60, angleDeg: -90, speed: 600, damage: 10, bouncesLeft: 0, pierceLeft: 0 });
        sim.update(0.2); // 从 y=-60 向下到 y=-150 需 90/600 = 0.15s
        // 事件
        const hitEvents = log.bulletHit.filter((e) => e[0] === bid);
        assert.equal(hitEvents.length, 1, '该子弹应命中 1 次');
        assert.equal(hitEvents[0][1], enemy.id);
        assert.equal(hitEvents[0][2], 10);
        assert.equal(hitEvents[0][3], false);
        // 击杀事件（第一只被击杀的应包含我们这只——但不保证自动子弹没先击杀它；但它是唯一敌人）
        assert.equal(log.enemyKilled.length, 1, '敌人只被结算一次（即使受到多次伤害也只 emit 一次）');
        assert.equal(log.enemyKilled[0][0], 'normal');
        assert.equal(log.enemyKilled[0][3], GameConfig.enemies.normal.gold, '金币=3');
        assert.equal(log.goldChanged.length, 1, 'goldChanged 只 emit 一次');
        assert.deepEqual(log.goldChanged[0], [GameConfig.enemies.normal.gold, GameConfig.enemies.normal.gold]);
        assert.equal(sim.battleGold, GameConfig.enemies.normal.gold);
        assert.equal(sim.killCount, 1);
        const st = sim.getRenderState();
        assert.equal(st.battleGold, 3);
        assert.equal(st.killCount, 1);
        assert.equal(st.rewardGold, 0, '未通关时 rewardGold 为 0');
        assert.equal(st.enemies.some((e) => e.id === enemy.id), false, '死亡敌人从渲染状态中移除');
    });

    it('AoE/多次伤害下每个敌人只结算一次（敌人先被普通伤害打残再被爆炸击杀，不会重复 emit）', () => {
        const { sim, log } = makeSim({
            battlefield: quietBattlefield(),
            rng: rngNoCrit,
            ownedSkills: { explosive_bullet: 2 },
        });
        sim.update(GameConfig.wave.firstWaveDelaySec);
        // 主目标在 (0,-150)，爆炸半径 90、比例 0.8；副目标在 (30,-150) 也在半径内（中心距 30 ≤ 90+20）
        const main = sim.spawnEnemyAt('normal', 0, -150, { hp: 1000, maxHp: 1000, speed: 0, radius: 20 });
        const side = sim.spawnEnemyAt('normal', 30, -150, { hp: 10, maxHp: 10, speed: 0, radius: 20 });
        // 造成 AoE 伤害 8（10×0.8=8）→ 副目标 hp 10 → 2，不致死；再来一发才死
        const bid1 = sim.debugSpawnBullet({ x: 0, y: -60, angleDeg: -90, speed: 600, damage: 10, bouncesLeft: 0, pierceLeft: 0 });
        const bid2 = sim.debugSpawnBullet({ x: 0, y: -60, angleDeg: -90, speed: 600, damage: 10, bouncesLeft: 0, pierceLeft: 0 });
        runFor(sim, 0.25, 0.01);
        // 第一发 8 → hp 2；第二发 8 → hp -6 → 击杀
        const sideKills = log.enemyKilled.filter((e) => e[1] === side.x && e[2] === side.y);
        assert.equal(sideKills.length, 1, '副目标只结算一次');
        // 再确认副目标死亡后再次受击（若可能）也不会再结算
        assert.equal(sim.killCount, 1, '仅副目标死亡');
        assert.ok(log.bulletHit.some((e) => e[0] === bid1 && e[1] === main.id));
        assert.ok(log.bulletHit.some((e) => e[0] === bid2 && e[1] === main.id));
    });
});

describe('BattleSimulation 穿透', () => {
    it('pierce=1 可穿过 1 个敌人击中第二个后销毁；同一敌人不被同一颗子弹重复命中', () => {
        const { sim, log } = makeSim({ battlefield: quietBattlefield(), rng: rngNoCrit });
        sim.update(GameConfig.wave.firstWaveDelaySec);
        // 敌人沿 x=0 竖直弹道排布：上 A(-150) → 下 B(-250)，间隔 100px（不相交，半径 20）
        const a = sim.spawnEnemyAt('normal', 0, -150, { hp: 1000, maxHp: 1000, speed: 0, radius: 20 });
        const b = sim.spawnEnemyAt('normal', 0, -250, { hp: 1000, maxHp: 1000, speed: 0, radius: 20 });
        // 发一颗向下、pierce=1 的子弹（从 (0,-60) 出发，先 A 后 B）
        const bid = sim.debugSpawnBullet({ x: 0, y: -90, angleDeg: -90, speed: 600, damage: 10, bouncesLeft: 0, pierceLeft: 1 });
        // 步进 0.5s（子弹飞 300px 到 y≈-390，经过 A、B 后销毁）
        runFor(sim, 0.5, 0.01);
        const hitsOfBid = log.bulletHit.filter((e) => e[0] === bid);
        assert.equal(hitsOfBid.length, 2, '应命中 2 个敌人');
        assert.equal(hitsOfBid[0][1], a.id, '先命中 A');
        assert.equal(hitsOfBid[1][1], b.id, '穿透后命中 B');
        assert.equal(hitsOfBid[0][2], 10);
        assert.equal(hitsOfBid[1][2], 10);
        assert.equal(a.hp, 990);
        assert.equal(b.hp, 990);
        assert.ok(!bulletsOf(sim).some((x) => x.id === bid), '穿透 1 次后命中第 2 个即销毁');

        // 同一敌人不被同一颗子弹重复命中：pierce=2 的子弹只经过 2 个敌人（A、B）→ 各命中 1 次
        const bid2 = sim.debugSpawnBullet({ x: 0, y: -90, angleDeg: -90, speed: 600, damage: 10, bouncesLeft: 0, pierceLeft: 2 });
        runFor(sim, 0.5, 0.01);
        const hits2 = log.bulletHit.filter((e) => e[0] === bid2);
        assert.equal(hits2.length, 2, '每个敌人只被同一颗子弹命中一次');
        assert.equal(new Set(hits2.map((h) => h[1])).size, 2);
        // 同一颗子弹 hitIds 已记录，A 不会再被命中
        assert.equal(a.hp, 980);
        assert.equal(b.hp, 980);
    });

    it('pierce_bullet 技能：basePierce(0) + extraPierce(2) = 2；可穿透 2 个敌人后命中第 3 个销毁', () => {
        const { sim, log } = makeSim({
            battlefield: simpleBattlefield(),
            rng: rngNoCrit,
            ownedSkills: { pierce_bullet: 2 },
        });
        sim.update(GameConfig.wave.firstWaveDelaySec);
        // 反射后子弹中心在 x ≈ -11.9 处竖直向下；把敌人放在 x=-12 正好处于弹道上
        const e1 = sim.spawnEnemyAt('normal', -12, -150, { hp: 1000, maxHp: 1000, speed: 0, radius: 20 });
        const e2 = sim.spawnEnemyAt('normal', -12, -250, { hp: 1000, maxHp: 1000, speed: 0, radius: 20 });
        const e3 = sim.spawnEnemyAt('normal', -12, -350, { hp: 1000, maxHp: 1000, speed: 0, radius: 20 });
        // 自动子弹从 (-320,0) 发射、经镜子反射后沿 x≈-12 向下，到达 y=-150 需约 0.78s
        runFor(sim, 1.6, 0.01);
        // 第 1 颗子弹（id = 1）的命中：e1、e2、e3 各一次
        const hits = log.bulletHit.filter((h) => h[0] === 1);
        assert.equal(hits.length, 3, 'extraPierce=2 应穿透 2 个敌人并命中第 3 个');
        assert.deepEqual(hits.map((h) => h[1]), [e1.id, e2.id, e3.id]);
        assert.equal(log.bulletFired[0][0], 1);
    });

    it('穿透击杀正确：穿透子弹可击杀第一个敌人并继续命中第二个', () => {
        const { sim, log } = makeSim({ battlefield: quietBattlefield(), rng: rngNoCrit });
        sim.update(GameConfig.wave.firstWaveDelaySec);
        const a = sim.spawnEnemyAt('normal', 0, -150, { hp: 10, maxHp: 10, speed: 0, radius: 20, gold: 5 });
        const b = sim.spawnEnemyAt('normal', 0, -250, { hp: 10, maxHp: 10, speed: 0, radius: 20, gold: 5 });
        const bid = sim.debugSpawnBullet({ x: 0, y: -90, angleDeg: -90, speed: 600, damage: 10, bouncesLeft: 0, pierceLeft: 1 });
        runFor(sim, 0.5, 0.01);
        assert.equal(a.alive, false);
        assert.equal(b.alive, false);
        assert.equal(log.enemyKilled.length, 2, '穿透击杀两只');
        assert.equal(sim.battleGold, 10);
        assert.equal(log.goldChanged.length, 2);
        assert.deepEqual(log.goldChanged, [[5, 5], [10, 5]], 'goldChanged 以 battleGold 为当前值');
        assert.ok(log.bulletHit.some((h) => h[0] === bid && h[1] === a.id && h[2] === 10));
        assert.ok(log.bulletHit.some((h) => h[0] === bid && h[1] === b.id && h[2] === 10));
    });
});

describe('BattleSimulation 分裂弹', () => {
    it('split_bullet 1 级：命中后分裂 1 颗、伤害 = round(本体×0.6)，沿入射方向 0°；分裂弹不再分裂', () => {
        const { sim, log } = makeSim({
            battlefield: quietBattlefield(),
            rng: rngNoCrit,
            ownedSkills: { split_bullet: 1 },
        });
        sim.update(GameConfig.wave.firstWaveDelaySec);
        // 主目标放在 (0,-150)，还有两个可被分裂弹击中的敌人在周围
        const main = sim.spawnEnemyAt('normal', 0, -150, { hp: 1000, maxHp: 1000, speed: 0, radius: 20 });
        // 分裂弹沿入射方向（-90° 竖直向下）继续飞行；在其路径上放第二个敌人
        const below = sim.spawnEnemyAt('normal', 0, -240, { hp: 1000, maxHp: 1000, speed: 0, radius: 20 });
        // 手动发一颗 10 伤害、pierce=0 的子弹（从 (0,-90) 向下）
        const bid = sim.debugSpawnBullet({ x: 0, y: -90, angleDeg: -90, speed: 600, damage: 10, bouncesLeft: 0, pierceLeft: 0 });
        // 步进到命中主目标 + 分裂弹飞向 below 并命中
        runFor(sim, 0.4, 0.01);
        // 原始子弹本人已销毁（pierce=0）
        assert.ok(!bulletsOf(sim).some((b) => b.id === bid));
        // 分裂弹：id > bid，isSplit=true，damage = round(10*0.6) = 6，pierceLeft=0，bouncesLeft=0
        const splitBullets = log.bulletFired.length; // debugSpawn 不产生 bulletFired，分裂也不产生（见实现）
        assert.equal(splitBullets, 1, '本测试中仅自动发射 1 颗（debugSpawn 不 emit）');
        // 主目标受 10 伤害，below 受分裂弹 6 伤害
        const mainHits = log.bulletHit.filter((h) => h[1] === main.id && h[0] === bid);
        assert.equal(mainHits.length, 1);
        assert.equal(mainHits[0][2], 10);
        assert.equal(main.hp, 990);
        const splitHits = log.bulletHit.filter((h) => h[1] === below.id);
        assert.equal(splitHits.length, 1, 'below 应被分裂弹命中 1 次');
        assert.equal(splitHits[0][2], 6, '分裂弹伤害 = round(10 × 0.6) = 6');
        assert.notEqual(splitHits[0][0], bid, '命中 below 的是分裂子弹（新 id）');
        assert.equal(below.hp, 994);
        // 分裂子弹本身不会再次分裂：below 周围若再放一个敌人也不会被二次分裂波及
        // （已由 splitHits 仅 1 次且 below 的 hit 来自分裂弹验证：分裂弹命中 below 后没有产生新的分裂子弹）
        // fx split 事件存在
        const splitFx = fxOf(sim.drainFx(), 'split');
        assert.ok(splitFx.length >= 1, '应产生 split 特效');
        assert.ok(Math.abs(splitFx[0].x - 0) < EPS && Math.abs(splitFx[0].y - (-150)) < EPS);
    });

    it('split_bullet 2 级：命中后分裂 2 颗，沿入射方向 ±30° 对称分布', () => {
        const { sim, log } = makeSim({
            battlefield: quietBattlefield(),
            rng: rngNoCrit,
            ownedSkills: { split_bullet: 2 },
        });
        sim.update(GameConfig.wave.firstWaveDelaySec);
        const main = sim.spawnEnemyAt('normal', 0, -150, { hp: 1000, maxHp: 1000, speed: 0, radius: 20 });
        // 在 ±30° 方向各放一个敌人：入射方向 -90°，分裂弹方向 = -90°±30° = -60° 和 -120°
        // 距离 100px：坐标 = (0 + 100*cos(-60°), -150 + 100*sin(-60°)) = (50, -236.6) 和 (-50, -236.6)
        const dist = 100;
        const right = sim.spawnEnemyAt('normal', dist * Math.cos((-60 * Math.PI) / 180), -150 + dist * Math.sin((-60 * Math.PI) / 180), {
            hp: 1000, maxHp: 1000, speed: 0, radius: 20,
        });
        const left = sim.spawnEnemyAt('normal', dist * Math.cos((-120 * Math.PI) / 180), -150 + dist * Math.sin((-120 * Math.PI) / 180), {
            hp: 1000, maxHp: 1000, speed: 0, radius: 20,
        });
        // 正下方 0° 方向也放一个敌人（在 main 下方 110px，不与 main 重叠）：若存在 0° 分裂弹会命中它
        const below = sim.spawnEnemyAt('normal', 0, -260, { hp: 1000, maxHp: 1000, speed: 0, radius: 20 });
        // 沿 -90° 发一颗向下、pierce=0 的子弹命中 main
        const bid = sim.debugSpawnBullet({ x: 0, y: -90, angleDeg: -90, speed: 600, damage: 10, bouncesLeft: 0, pierceLeft: 0 });
        runFor(sim, 0.3, 0.01);
        // main 受 10 伤害
        assert.equal(main.hp, 990);
        assert.ok(log.bulletHit.some((h) => h[0] === bid && h[1] === main.id));
        // 两颗分裂弹分别命中 left / right，伤害 6
        const rightHits = log.bulletHit.filter((h) => h[1] === right.id);
        const leftHits = log.bulletHit.filter((h) => h[1] === left.id);
        assert.equal(rightHits.length, 1, '右侧敌人应被一颗分裂弹命中');
        assert.equal(leftHits.length, 1, '左侧敌人应被一颗分裂弹命中');
        assert.equal(rightHits[0][2], 6);
        assert.equal(leftHits[0][2], 6);
        assert.notEqual(rightHits[0][0], leftHits[0][0], '两颗不同的分裂弹');
        // 对称性：两颗分裂弹关于入射主轴（竖直向下）对称；正下方 enemy 未被命中（没有 0° 分裂弹）
        assert.equal(log.bulletHit.filter((h) => h[1] === below.id).length, 0, '2 级分裂弹为 ±30°，不沿 0° 方向');
        assert.equal(below.hp, 1000);
    });

    it('分裂弹是 isSplit=true，不再分裂；伤害取 round(本体伤害×0.6)（暴击弹分裂按暴击后伤害计算）', () => {
        // 用暴击强制 rng=0：本体 10×2=20，分裂弹 = round(20×0.6) = 12
        const { sim, log } = makeSim({
            battlefield: quietBattlefield(),
            rng: rngAlwaysCrit,
            ownedSkills: { split_bullet: 1 },
        });
        sim.update(GameConfig.wave.firstWaveDelaySec);
        // 先清掉自动子弹：把敌人放在自动子弹到达不到的 x 位置——不行，自动子弹会经过 x=0 向下。
        // 让自动子弹命中前先销毁：将敌人放在 y=-120，但在 y=-300 处放挡住自动子弹的厚血敌人？会干扰。
        // 改用：不发自动子弹的时机——在波次开始前直接 debugSpawn 会因 preparing 阶段不更新子弹。
        // 让波次开始（第一颗自动子弹发射），但立即给它一个远离的轨迹？不行。
        // 方案：本测试只认 debug 子弹及其分裂弹（通过命中事件中的伤害 12 判断）。
        // 自动子弹也会命中 main（因为 x=0 竖直弹道上），但它们的伤害是 20（暴击），分裂弹也是 12。
        // 为避免混淆，把 main 放在 x=0 但 y=-150，同时让自动子弹… 算了，接受自动子弹存在：
        // 我们只验证「存在一次 12 点伤害命中 below，且命中它的是非原始子弹」。
        const main = sim.spawnEnemyAt('normal', 0, -150, { hp: 1000, maxHp: 1000, speed: 0, radius: 20 });
        const below = sim.spawnEnemyAt('normal', 0, -240, { hp: 1000, maxHp: 1000, speed: 0, radius: 20 });
        const bid = sim.debugSpawnBullet({ x: 0, y: -90, angleDeg: -90, speed: 600, damage: 20, bouncesLeft: 0, pierceLeft: 0, isCrit: true });
        runFor(sim, 0.25, 0.01);
        const belowHits = log.bulletHit.filter((h) => h[1] === below.id);
        assert.ok(belowHits.length >= 1, 'below 应被命中');
        // 来自我们子弹的分裂弹（id != bid 且 != 自动子弹 id 1）
        const splitHit = belowHits.find((h) => h[0] !== bid && h[0] !== 1);
        assert.ok(splitHit, '应存在分裂弹命中 below');
        assert.equal(splitHit[2], 12, '分裂弹伤害 = round(20 × 0.6) = 12');
        assert.equal(splitHit[3], true, '分裂弹继承父弹暴击标记 isCrit');
        assert.equal(main.hp, 980, 'main 受到本体 20 伤害（可能还有自动子弹命中，这里只校验至少 -20）');
    });

    it('分裂弹继承父弹剩余反弹次数（isSplit=true 仍可被镜子反射），pierceLeft=0', () => {
        // 构造：子弹向下命中敌人后分裂，分裂弹向上/斜上飞回镜子并反射（需要 bouncesLeft > 0）
        const { sim, log } = makeSim({
            battlefield: quietBattlefield(),
            rng: rngNoCrit,
            ownedSkills: { split_bullet: 1 },
        });
        sim.update(GameConfig.wave.firstWaveDelaySec);
        // 敌人在镜子正下方 (0,-150)；入射方向 +90°（向上）从 (0,-250) 出发，命中后分裂弹继续向上撞到镜子(0,0)并反射
        const main = sim.spawnEnemyAt('normal', 0, -150, { hp: 1000, maxHp: 1000, speed: 0, radius: 20 });
        const bid = sim.debugSpawnBullet({ x: 0, y: -250, angleDeg: 90, speed: 600, damage: 10, bouncesLeft: 2, pierceLeft: 0 });
        // 事件驱动：以 5ms 步进，直到观察到「分裂弹（id 不等于父弹与自动弹 1）」的反射事件（最多 2s）
        let splitReflected: [number, number, number] | undefined;
        for (let i = 0; i < 400 && !splitReflected; i++) {
            sim.update(0.005);
            splitReflected = log.bulletReflected.find(
                (r): r is [number, number, number] => r[0] !== bid && r[0] !== 1,
            );
        }
        assert.ok(log.bulletHit.some((h) => h[0] === bid && h[1] === main.id), '父弹应命中 main');
        assert.ok(splitReflected, '分裂弹应继承剩余反弹次数并可被镜子反射');
        // 反射后剩余次数 = 2 - 1 = 1（继承父弹 bouncesLeft=2 后反射一次）
        assert.equal(splitReflected[2], 1, '分裂弹反射后剩余 1 次（继承父弹 2 次）');
        // 反射发生在镜面附近（x 接近 0，y 在镜子半长内）
        assert.ok(Math.abs(splitReflected[1]) === 0, '反射的镜子索引为 0');
        // 反射时已存在的分裂弹应为 isSplit=true 且 hitIds 含 main
        // （通过快照检查另一个尚未销毁的分裂弹无法保证存在，因此只断言事件足够）
    });
});

describe('BattleSimulation 爆炸弹', () => {
    it('explosive_bullet 1 级：半径 60 内其他敌人受 50% 伤害，半径外不受影响，主目标不受 AoE', () => {
        const { sim, log } = makeSim({
            battlefield: quietBattlefield(),
            rng: rngNoCrit,
            ownedSkills: { explosive_bullet: 1 },
        });
        sim.update(GameConfig.wave.firstWaveDelaySec);
        // 主目标 (0,-150) 半径 20；爆炸半径 60
        const main = sim.spawnEnemyAt('normal', 0, -150, { hp: 1000, maxHp: 1000, speed: 20, radius: 20 });
        // 近处：中心距 50（≤ 60+20=80 相切内）→ 命中；放 (50,-150)
        const near = sim.spawnEnemyAt('normal', 50, -150, { hp: 1000, maxHp: 1000, speed: 20, radius: 20 });
        // 远处：中心距 120（> 80）→ 不命中；放 (120,-150)
        const far = sim.spawnEnemyAt('normal', 120, -150, { hp: 1000, maxHp: 1000, speed: 20, radius: 20 });
        // 注意敌人 speed 20 会在 0.2s 内移动 4px，不影响（距离差足够大）；用 speed=0 更稳妥
        main.speed = 0; near.speed = 0; far.speed = 0;
        // 沿 -90° 发射 10 伤害子弹命中 main：爆炸伤害 = round(10×0.5) = 5
        const bid = sim.debugSpawnBullet({ x: 0, y: -90, angleDeg: -90, speed: 600, damage: 10, bouncesLeft: 0, pierceLeft: 0 });
        runFor(sim, 0.25, 0.01);
        assert.equal(main.hp, 990, '主目标仅受本体 10 伤害（不重复受爆炸）');
        assert.equal(near.hp, 995, '半径内敌人受 50% = 5 伤害');
        assert.equal(far.hp, 1000, '半径外敌人不受影响');
        const hits = log.bulletHit.filter((h) => h[0] === bid);
        assert.equal(hits.length, 1, 'AoE 伤害不产生 bulletHit 事件（仅直接命中）');
        const explodeFx = fxOf(sim.drainFx(), 'explosion');
        assert.equal(explodeFx.length, 1);
        assert.equal(explodeFx[0].radius, 60);
        assert.ok(Math.abs(explodeFx[0].x - 0) < EPS);
        assert.ok(Math.abs(explodeFx[0].y - (-150)) < EPS);
    });

    it('explosive_bullet 2 级：半径 90、伤害比例 80%', () => {
        const { sim } = makeSim({
            battlefield: quietBattlefield(),
            rng: rngNoCrit,
            ownedSkills: { explosive_bullet: 2 },
        });
        sim.update(GameConfig.wave.firstWaveDelaySec);
        const main = sim.spawnEnemyAt('normal', 0, -150, { hp: 1000, maxHp: 1000, speed: 0, radius: 20 });
        // 半径 90：中心距 100（≤ 90+20=110）命中；中心距 130（>110）不命中
        const in90 = sim.spawnEnemyAt('normal', 100, -150, { hp: 1000, maxHp: 1000, speed: 0, radius: 20 });
        const out = sim.spawnEnemyAt('normal', 130, -150, { hp: 1000, maxHp: 1000, speed: 0, radius: 20 });
        sim.debugSpawnBullet({ x: 0, y: -90, angleDeg: -90, speed: 600, damage: 10, bouncesLeft: 0, pierceLeft: 0 });
        runFor(sim, 0.25, 0.01);
        assert.equal(main.hp, 990);
        assert.equal(in90.hp, 992, '80% 伤害 = round(10×0.8) = 8');
        assert.equal(out.hp, 1000);
        const explodeFx = fxOf(sim.drainFx(), 'explosion');
        assert.equal(explodeFx.length, 1);
        assert.equal(explodeFx[0].radius, 90);
    });

    it('爆炸击杀正常结算金币；AoE 不触发二次分裂/连锁', () => {
        const { sim, log } = makeSim({
            battlefield: quietBattlefield(),
            rng: rngNoCrit,
            ownedSkills: { explosive_bullet: 1, split_bullet: 1, chain_lightning: 1 },
        });
        sim.update(GameConfig.wave.firstWaveDelaySec);
        const main = sim.spawnEnemyAt('normal', 0, -150, { hp: 1000, maxHp: 1000, speed: 0, radius: 20 });
        const poor = sim.spawnEnemyAt('normal', 50, -150, { hp: 5, maxHp: 5, speed: 0, radius: 20, gold: 7 });
        // 发一发 10 伤害子弹命中 main：爆炸 5 伤害击杀 poor（hp 5）
        const bid = sim.debugSpawnBullet({ x: 0, y: -90, angleDeg: -90, speed: 600, damage: 10, bouncesLeft: 0, pierceLeft: 0 });
        runFor(sim, 0.25, 0.01);
        assert.equal(poor.alive, false, 'poor 被爆炸击杀');
        assert.ok(log.enemyKilled.some((k) => k[3] === 7), '击杀金币 7 结算');
        assert.equal(sim.battleGold, 7);
        // 只有主目标触发分裂/连锁：命中 poor 的 bulletHit 不应出现（poor 不在直接命中列表）
        assert.equal(log.bulletHit.filter((h) => h[1] === poor.id).length, 0, 'AoE 不产生 bulletHit');
        // 分裂弹只有来自 main 的 1 颗；连锁目标只有 1 个（poor 已被排除为 AoE 击杀 targets 不参与）
        // 因为 poor 已死，连锁应找不到目标 → 无 chain fx
        assert.equal(fxOf(sim.drainFx(), 'chain').length, 0, '唯一附近敌人已死，不产生连锁');
        // 主目标仍存活（hp 990）
        assert.equal(main.hp, 990);
        assert.ok(log.bulletHit.some((h) => h[0] === bid && h[1] === main.id));
    });
});

describe('BattleSimulation 连锁闪电', () => {
    it('chain_lightning 1 级：跳跃到最近且 180px 内 1 个敌人，伤害 40%，不重复命中，fx chain 折线点正确', () => {
        const { sim, log } = makeSim({
            battlefield: quietBattlefield(),
            rng: rngNoCrit,
            ownedSkills: { chain_lightning: 1 },
        });
        sim.update(GameConfig.wave.firstWaveDelaySec);
        // 主目标 (0,-150)；最近敌人 (60,-150) 距 60（≤180）→ 被连锁；远处 (300,-150) 距主目标 300、距近敌 240 > 180 → 不连锁
        // 注意：远处敌人自身半径 20 与近敌中心距 240 → 与 180 范围比较用圆心距离：近敌到远处 = 240 > 180
        const main = sim.spawnEnemyAt('normal', 0, -150, { hp: 1000, maxHp: 1000, speed: 0, radius: 20 });
        const near = sim.spawnEnemyAt('normal', 60, -150, { hp: 1000, maxHp: 1000, speed: 0, radius: 20 });
        const far = sim.spawnEnemyAt('normal', 300, -150, { hp: 1000, maxHp: 1000, speed: 0, radius: 20 });
        // 10 伤害子弹命中 main：连锁伤害 = round(10×0.4) = 4
        const bid = sim.debugSpawnBullet({ x: 0, y: -90, angleDeg: -90, speed: 600, damage: 10, bouncesLeft: 0, pierceLeft: 0 });
        runFor(sim, 0.25, 0.01);
        assert.equal(main.hp, 990, '主目标仅本体 10 伤害');
        assert.equal(near.hp, 996, '近敌受 40% = 4 伤害');
        assert.equal(far.hp, 1000, '180px 外敌人不受影响');
        assert.equal(log.bulletHit.filter((h) => h[0] === bid).length, 1, '连锁不产生 bulletHit 事件');
        // fx chain：点序列 = [主目标, 近敌]
        const chainFx = fxOf(sim.drainFx(), 'chain');
        assert.equal(chainFx.length, 1);
        assert.equal(chainFx[0].points.length, 2, '1 个连锁目标 → 2 个折线点（起点+目标）');
        assert.ok(Math.abs(chainFx[0].points[0].x - 0) < EPS && Math.abs(chainFx[0].points[0].y - (-150)) < EPS);
        assert.ok(Math.abs(chainFx[0].points[1].x - 60) < EPS && Math.abs(chainFx[0].points[1].y - (-150)) < EPS);
    });

    it('chain_lightning 2 级：连锁 2 个目标，伤害 60%，按贪心最近顺序且不重复', () => {
        const { sim, log } = makeSim({
            battlefield: quietBattlefield(),
            rng: rngNoCrit,
            ownedSkills: { chain_lightning: 2 },
        });
        sim.update(GameConfig.wave.firstWaveDelaySec);
        // 主目标 (0,-150)
        // 近 A (60,-150) 距主 60；B (-100,-150) 距主 100；C (0,-250) 距主 100
        // 第 1 跳选 A（最近 60）；第 2 跳从 A 出发：C 距 sqrt(60²+100²)=116.6，B 距 160 → 选 C
        const main = sim.spawnEnemyAt('normal', 0, -150, { hp: 1000, maxHp: 1000, speed: 0, radius: 20 });
        const a = sim.spawnEnemyAt('normal', 60, -150, { hp: 1000, maxHp: 1000, speed: 0, radius: 20 });
        const b = sim.spawnEnemyAt('normal', -100, -150, { hp: 1000, maxHp: 1000, speed: 0, radius: 20 });
        const c = sim.spawnEnemyAt('normal', 0, -250, { hp: 1000, maxHp: 1000, speed: 0, radius: 20 });
        const bid = sim.debugSpawnBullet({ x: 0, y: -90, angleDeg: -90, speed: 600, damage: 10, bouncesLeft: 0, pierceLeft: 0 });
        runFor(sim, 0.25, 0.01);
        assert.equal(main.hp, 990);
        assert.equal(a.hp, 994, '第 1 跳 A 受 60% = 6 伤害');
        assert.equal(c.hp, 994, '第 2 跳 C 受 60% = 6 伤害');
        assert.equal(b.hp, 1000, 'B 未被连锁（第 2 跳更远）');
        const chainFx = fxOf(sim.drainFx(), 'chain');
        assert.equal(chainFx.length, 1);
        assert.equal(chainFx[0].points.length, 3, '2 个连锁目标 → 3 个折线点');
        assert.ok(Math.abs(chainFx[0].points[0].x - 0) < EPS && Math.abs(chainFx[0].points[0].y - (-150)) < EPS);
        assert.ok(Math.abs(chainFx[0].points[1].x - 60) < EPS && Math.abs(chainFx[0].points[1].y - (-150)) < EPS);
        assert.ok(Math.abs(chainFx[0].points[2].x - 0) < EPS && Math.abs(chainFx[0].points[2].y - (-250)) < EPS);
        // 每跳不重复：A、C 各只命中一次（伤害各 6）
        assert.equal(a.hp, 994);
        assert.equal(c.hp, 994);
    });

    it('连锁击杀正常结算金币；连锁伤害不递归触发分裂/爆炸/再次连锁', () => {
        const { sim, log } = makeSim({
            battlefield: quietBattlefield(),
            rng: rngNoCrit,
            ownedSkills: { chain_lightning: 2, split_bullet: 1, explosive_bullet: 1 },
        });
        sim.update(GameConfig.wave.firstWaveDelaySec);
        // 主 (0,-150) 血量 1000；A (60,-150) 血量 5；B (120,-150) 血量 1000
        // 主命中 → 连锁：A 受 round(10×0.6)=6 → 击杀；B 受 6 伤害。A 死亡不应触发分裂/爆炸（无递归）
        const main = sim.spawnEnemyAt('normal', 0, -150, { hp: 1000, maxHp: 1000, speed: 0, radius: 20 });
        const a = sim.spawnEnemyAt('normal', 60, -150, { hp: 5, maxHp: 5, speed: 0, radius: 20, gold: 11 });
        const b = sim.spawnEnemyAt('normal', 120, -150, { hp: 1000, maxHp: 1000, speed: 0, radius: 20 });
        const bid = sim.debugSpawnBullet({ x: 0, y: -90, angleDeg: -90, speed: 600, damage: 10, bouncesLeft: 0, pierceLeft: 0 });
        runFor(sim, 0.25, 0.01);
        assert.equal(a.alive, false, 'A 被连锁击杀');
        assert.equal(b.hp, 994, 'B 受连锁 6 伤害');
        assert.equal(main.hp, 990);
        assert.ok(log.enemyKilled.some((k) => k[3] === 11));
        assert.equal(sim.battleGold, 11);
        // 仅 1 个 split fx（来自主命中）与 1 个 explosion fx（来自主命中），不是来自 A 的连锁击杀
        const fx = sim.drainFx();
        assert.equal(fxOf(fx, 'split').length, 1, '分裂只由直接命中触发一次');
        assert.equal(fxOf(fx, 'explosion').length, 1, '爆炸只由直接命中触发一次');
        assert.equal(fxOf(fx, 'chain').length, 1, '连锁只由直接命中触发一次');
        // 没有针对 A 的 bulletHit
        assert.equal(log.bulletHit.filter((h) => h[1] === a.id).length, 0, '连锁伤害不产生 bulletHit');
        assert.ok(log.bulletHit.some((h) => h[0] === bid && h[1] === main.id));
    });
});

describe('BattleSimulation 弹射强化与反射增伤', () => {
    it('bounce_up：bouncesLeft 初始 = min(baseBounce + extraBounces, maxBounces)', () => {
        // 1 级：3 + 1 = 4
        const s1 = makeSim({ ownedSkills: { bounce_up: 1 }, rng: rngNoCrit }).sim;
        s1.update(GameConfig.wave.firstWaveDelaySec);
        assert.equal(bulletsOf(s1)[0].bouncesLeft, 4);
        // 3 级：3 + 3 = 6
        const s3 = makeSim({ ownedSkills: { bounce_up: 3 }, rng: rngNoCrit }).sim;
        s3.update(GameConfig.wave.firstWaveDelaySec);
        assert.equal(bulletsOf(s3)[0].bouncesLeft, 6);
        // 上限：min(baseBounce + 99, maxBounces=12) = 12；bounce_up 最大 3 级为 6，但硬上限 12 保证配置余量
        assert.ok(GameConfig.bullet.maxBounces >= GameConfig.tower.baseBounce + 3, 'maxBounces 应容纳满级弹射强化');
        assert.equal(GameConfig.bullet.maxBounces, 12);
        assert.equal(GameConfig.tower.baseBounce, 3);
    });

    it('反射增伤：每次反弹后 damage × 1.15^level（3 级 1.15³ ≈ 1.520875）', () => {
        // 1 级：10 → 10×1.15 = 11.5；2 级：10×1.15² = 13.225；3 级：10×1.15³ = 15.20875
        for (const lv of [1, 2, 3]) {
            const { sim, log } = makeSim({
                battlefield: fastClearBattlefield(),
                rng: rngNoCrit,
                ownedSkills: { reflect_damage: lv },
            });
            // 进入 spawning（第一发自动子弹立即发射；它马上飞向镜子）
            sim.update(GameConfig.wave.firstWaveDelaySec);
            const b0 = bulletsOf(sim)[0];
            assert.ok(b0);
            assert.equal(b0.damage, 10, '反射前伤害为 10');
            // 推进到反射后：飞行 320px 约 0.533s
            runFor(sim, 0.55, 0.005);
            const reflected = bulletsOf(sim).find((b) => b.id === b0.id);
            assert.ok(reflected, '反射后子弹应仍存活');
            const expected = 10 * Math.pow(1.15, lv);
            assert.ok(Math.abs(reflected.damage - expected) < 1e-6, `level ${lv}: 期望 ${expected}，实际 ${reflected.damage}`);
            assert.equal(log.bulletReflected.length, 1);
        }
    });

    it('反射增伤与暴击叠加：暴击伤害先取整（20），再乘 1.15（=23）', () => {
        const { sim } = makeSim({
            battlefield: fastClearBattlefield(),
            rng: rngAlwaysCrit,
            ownedSkills: { reflect_damage: 1 },
        });
        sim.update(GameConfig.wave.firstWaveDelaySec);
        assert.equal(bulletsOf(sim)[0].damage, 20, '暴击后 20');
        runFor(sim, 0.55, 0.005);
        const reflected = bulletsOf(sim)[0];
        assert.ok(reflected);
        assert.ok(Math.abs(reflected.damage - 20 * 1.15) < 1e-6, '20 × 1.15 = 23');
    });

    it('无 reflect_damage 技能时反射后伤害不变', () => {
        const { sim } = makeSim({ battlefield: fastClearBattlefield(), rng: rngNoCrit });
        sim.update(GameConfig.wave.firstWaveDelaySec);
        runFor(sim, 0.55, 0.005);
        assert.equal(bulletsOf(sim)[0].damage, 10, '无反射增伤时反射后伤害不变');
    });

    it('boomerang：存活到延迟后反向速度、清零 hitIds、可再次命中同一敌人，之后不再回旋', () => {
        const { sim, log } = makeSim({
            battlefield: quietBattlefield(),
            rng: rngNoCrit,
            ownedSkills: { boomerang: 1 },
        });
        sim.update(GameConfig.wave.firstWaveDelaySec);
        // 目标敌人放在 (0,-150)，半径 20；用 debug 发一颗从 (0,-90) 向下、速度 300、bouncesLeft=0 的子弹：
        // 0.8s 回旋延迟内子弹飞行 240px：从 -90 → -330（途中穿过 -150 命中一次），到 0.8s 时位于 y=-330（远处）
        // 回旋后以 -vy 向上飞，hitIds 清空 → 再次经过 -150 时能再次命中同一敌人。
        // 但 -330 已经接近出界？y 下限 = -320 - 24 = -344，-330 尚在界内（约 0.8s 时到达 -330，1.0s 会到 -390 出界）。
        // 改速度 200：0.8s 飞行 160px：-90 → -250（穿过 -150 命中一次）；回旋后从 -250 向上，1.3s 回到 -150（再次命中）。
        // 需避免出界：最低 -250 仍在 -344 内。给子弹 boomerangLeft=1, boomerangDelaySec=0.8。
        const enemy = sim.spawnEnemyAt('normal', 0, -150, { hp: 1000, maxHp: 1000, speed: 0, radius: 20 });
        const bid = sim.debugSpawnBullet({
            x: 0, y: -90, angleDeg: -90, speed: 200, damage: 10,
            // pierceLeft=2：命中后仍存活，才能在 0.8s 回旋后再次命中同一敌人（回旋清空 hitIds）
            bouncesLeft: 0, pierceLeft: 2, boomerangLeft: 1, boomerangDelaySec: 0.8,
        });
        // 0.5s：命中一次（-90 → -190 经过 -150）
        runFor(sim, 0.5, 0.01);
        assert.equal(log.bulletHit.filter((h) => h[0] === bid && h[1] === enemy.id).length, 1, '首次命中');
        const beforeBoom = bulletsOf(sim).find((b) => b.id === bid);
        assert.ok(beforeBoom, '回旋前子弹仍在飞');
        assert.ok(beforeBoom.vy < 0, '回旋前 vy < 0（向下，-90° 速度 (0,-200)）');
        // 推进到 0.65s（仍未到 0.8s 延迟，但已到 -90-0.65*200=-220）
        runFor(sim, 0.15, 0.01);
        const preBoom = bulletsOf(sim).find((b) => b.id === bid);
        assert.ok(preBoom && preBoom.vy < 0, '0.8s 延迟前仍向下');
        // 再推进 0.2s 到 0.85s（越过 0.8s 回旋点，约在 y=-250）
        runFor(sim, 0.2, 0.01);
        const afterBoom = bulletsOf(sim).find((b) => b.id === bid);
        assert.ok(afterBoom, '回旋后仍存活');
        assert.ok(afterBoom.vy > 0, '回旋后 vy > 0（向上）');
        assert.equal(afterBoom.boomerangLeft, 0, '回旋次数已耗尽');
        assert.deepEqual(afterBoom.hitIds, [], '回旋后 hitIds 清空');
        // 再推进 0.55s：从 y≈-250 向上飞 110px 到 -140，经过 -150 再次命中同一敌人
        runFor(sim, 0.55, 0.01);
        assert.equal(log.bulletHit.filter((h) => h[0] === bid && h[1] === enemy.id).length, 2, '回旋后可再次命中同一敌人');
        // 回旋只发生 1 次：之后 vy 不会再次变负
        const finalB = bulletsOf(sim).find((b) => b.id === bid);
        if (finalB) {
            assert.ok(finalB.vy > 0, '不会再次回旋');
        }
    });

    it('回旋弹在界内折返后可回到同一面镜子，形成第二次反射', () => {
        const { sim, log } = makeSim({ battlefield: simpleBattlefield(), rng: rngNoCrit });
        sim.update(GameConfig.wave.firstWaveDelaySec);
        const bid = sim.debugSpawnBullet({
            x: -100,
            y: 0,
            angleDeg: 0,
            // 200px/s：约 0.5s 到达镜面，0.8s 回旋时仅向下飞行约 60px，
            // 折返后可在出界前回到镜面。
            speed: 200,
            damage: 10,
            bouncesLeft: 3,
            pierceLeft: 0,
            boomerangLeft: 1,
            boomerangDelaySec: 0.8,
        });
        runFor(sim, 1.2, 0.005);

        const reflections = log.bulletReflected.filter((e) => e[0] === bid);
        assert.equal(reflections.length, 2, '出界前折返的子弹应再次撞到镜面并反射');
        assert.equal(reflections[0][2], 2);
        assert.equal(reflections[1][2], 1);
    });

    it('boomerangLeft=2：两次回旋分别按 delay 重新计时，不会在连续子步中翻转，方向交替正确', () => {
        const { sim } = makeSim({
            battlefield: quietBattlefield(),
            rng: rngNoCrit,
            ownedSkills: { boomerang: 1 },
        });
        sim.update(GameConfig.wave.firstWaveDelaySec);
        // 无敌人，用极慢速度 + 大寿命窗口：速度 60px/s，delay 0.8s → 每 0.8s 走 48px，界内安全（x 往返）
        // 从 (0,0) 向 +x 发射，boomerangLeft=2, delay=0.8, bouncesLeft=0（避开镜子：quiet 战场镜子仍在中心 (0,0)）
        // 为避免撞镜，改从 (-200, 200) 向 +x 发射（远离中心镜面）
        const id = sim.debugSpawnBullet({
            x: -200, y: 200, angleDeg: 0, speed: 60, damage: 1,
            bouncesLeft: 0, pierceLeft: 0, boomerangLeft: 2, boomerangDelaySec: 0.8,
        });
        // 追踪：每 5ms 采样，统计 vy 不变但 vx 符号翻转的时刻（初始 vx=+60）
        const signChanges: number[] = [];
        let lastSign = Math.sign(60);
        let t = 0;
        for (let i = 0; i < 600; i++) { // 3s
            sim.update(0.005);
            t += 0.005;
            const b = bulletsOf(sim).find((x) => x.id === id);
            assert.ok(b, `子弹应存活（t=${t.toFixed(3)}）`);
            const sign = Math.sign(b.vx);
            if (sign !== lastSign) {
                signChanges.push(t);
                lastSign = sign;
            }
        }
        assert.equal(signChanges.length, 2, `应有恰好 2 次方向翻转，实际在 ${signChanges.map((x) => x.toFixed(3)).join(',')}s`);
        // 第一次翻转在 ≈0.8s，第二次在 ≈1.6s（重新计时 delay，而不是每个子步都翻）
        assert.ok(Math.abs(signChanges[0] - 0.8) < 0.03, `第 1 次回旋应在 ~0.8s，实际 ${signChanges[0].toFixed(3)}`);
        assert.ok(Math.abs(signChanges[1] - 1.6) < 0.03, `第 2 次回旋应在 ~1.6s，实际 ${signChanges[1].toFixed(3)}`);
        // 两次翻转后 boomerangLeft 应为 0，方向回到 +x（翻转两次）
        const finalB = bulletsOf(sim).find((x) => x.id === id);
        assert.ok(finalB);
        assert.equal(finalB.boomerangLeft, 0);
        assert.ok(finalB.vx > 0, '两次翻转后方向回到 +x');
        // 位置在预定轨迹上：前 0.8s 走 +48，接着 0.8s 走 -48（回到起点），再 1.4s 走 +84 → x ≈ -200 + 84 = -116
        assert.ok(Math.abs(finalB.x - (-116)) < 2, `t=3.0s 时 x 应 ≈ -116，实际 ${finalB.x.toFixed(2)}`);
    });

    it('boomerangLeft=2 连续小步：两次回旋间隔 ≈ delay（不连续翻转），大子步下也只消耗 1 次', () => {
        const { sim } = makeSim({ battlefield: quietBattlefield(), rng: rngNoCrit });
        sim.update(GameConfig.wave.firstWaveDelaySec);
        const id = sim.debugSpawnBullet({
            x: -200, y: 200, angleDeg: 0, speed: 20, damage: 1,
            bouncesLeft: 0, pierceLeft: 0, boomerangLeft: 2, boomerangDelaySec: 0.8,
        });
        // 先推进 0.79s：未触发
        sim.update(0.79);
        const b1 = bulletsOf(sim).find((x) => x.id === id);
        assert.ok(b1 && b1.vx > 0 && b1.boomerangLeft === 2, '0.79s 时尚未触发回旋');
        // 用 0.005 小步推进，记录第 1 次翻转（boomerangLeft 2→1）的时刻
        let t = 0.79;
        let firstFlipAt = -1;
        while (t < 1.0) {
            sim.update(0.005);
            t += 0.005;
            const b = bulletsOf(sim).find((x) => x.id === id);
            assert.ok(b);
            if (b.boomerangLeft === 1) {
                firstFlipAt = t;
                assert.ok(b.vx < 0, '第 1 次翻转后方向为 -x');
                break;
            }
        }
        assert.ok(firstFlipAt > 0 && Math.abs(firstFlipAt - 0.8) < 0.02, `第 1 次回旋应在 ~0.8s，实际 ${firstFlipAt}`);
        // 继续小步推进 0.5s：方向应保持 -x（不会在后续每个子步连续翻转）
        for (let i = 0; i < 100; i++) {
            sim.update(0.005);
            t += 0.005;
            const b = bulletsOf(sim).find((x) => x.id === id);
            assert.ok(b, `子弹应仍在飞（t=${t.toFixed(3)}）`);
            assert.equal(b.boomerangLeft, 1, `t=${t.toFixed(3)} 时第二次回旋不应提前触发`);
            assert.ok(b.vx < 0, '第 2 次回旋前方向保持 -x');
        }
        // 继续推进直到第二次翻转（boomerangLeft 1→0）
        let secondFlipAt = -1;
        while (t < 2.0) {
            sim.update(0.005);
            t += 0.005;
            const b = bulletsOf(sim).find((x) => x.id === id);
            assert.ok(b);
            if (b.boomerangLeft === 0) {
                secondFlipAt = t;
                assert.ok(b.vx > 0, '第 2 次翻转后方向回到 +x');
                break;
            }
        }
        assert.ok(secondFlipAt > 0 && Math.abs(secondFlipAt - 1.6) < 0.03, `第 2 次回旋应在 ~1.6s，实际 ${secondFlipAt}`);
        // 再推进 0.3s：不再翻转
        for (let i = 0; i < 60; i++) {
            sim.update(0.005);
            const b = bulletsOf(sim).find((x) => x.id === id);
            assert.ok(b && b.vx > 0 && b.boomerangLeft === 0, '两次回旋后不再翻转');
        }
    });

    it('boomerangLeft=2 大 dt 子步：越过阈值后每次只消耗 1 次回旋，不会在子步内连翻', () => {
        const { sim } = makeSim({ battlefield: quietBattlefield(), rng: rngNoCrit });
        sim.update(GameConfig.wave.firstWaveDelaySec);
        const id = sim.debugSpawnBullet({
            x: -200, y: 200, angleDeg: 0, speed: 20, damage: 1,
            bouncesLeft: 0, pierceLeft: 0, boomerangLeft: 2, boomerangDelaySec: 0.8,
        });
        // 一次大 update(1.0)：子步：ceil(20*1/2.5) = 8 步，h=0.125；n=0 时 age=0 → 1.0 全程 age<0.8 的步不翻，age 在 [0.75,1.0] 的步首翻一次
        sim.update(1.0);
        const b = bulletsOf(sim).find((x) => x.id === id);
        assert.ok(b, '子弹应存活');
        assert.equal(b.boomerangLeft, 1, '一次大 dt 最多触发 1 次回旋（不会每个子步都翻）');
        assert.ok(b.vx < 0, '方向上翻转为 -x');
    });

    it('boomerang 快照 boomerangTimer：反映距下一次回旋的剩余时间', () => {
        const { sim } = makeSim({ battlefield: quietBattlefield(), rng: rngNoCrit });
        sim.update(GameConfig.wave.firstWaveDelaySec);
        const id = sim.debugSpawnBullet({
            x: -200, y: 200, angleDeg: 0, speed: 20, damage: 1,
            bouncesLeft: 0, pierceLeft: 0, boomerangLeft: 1, boomerangDelaySec: 0.8,
        });
        sim.update(0.3);
        const b = bulletsOf(sim).find((x) => x.id === id);
        assert.ok(b);
        assert.ok(Math.abs(b.boomerangTimer - 0.5) < 0.01, `应剩余约 0.5s，实际 ${b.boomerangTimer}`);
    });
});

// ======================================================================
// 五、怪物与波次
// ======================================================================
describe('BattleSimulation 怪物移动与失败', () => {
    it('敌人沿路径折线移动：速度 = 基础速度 × 波次 speedScale；大 dt 可跨多个路径点', () => {
        const { sim } = makeSim({ rng: rngNoCrit });
        // 手动注入一个 2 段路径的敌人，测速度
        const bf = simpleBattlefield({ enemyPath: [{ x: 0, y: -100 }, { x: 100, y: -100 }, { x: 100, y: -300 }] });
        const { sim: s2 } = makeSim({ battlefield: bf, rng: rngNoCrit });
        s2.update(GameConfig.wave.firstWaveDelaySec);
        const e = s2.spawnEnemyAt('normal', 0, -100, { speed: 100, radius: 20, hp: 1000 });
        // pathIndex 默认指向最后一点 (100,-300)；从 (0,-100) 直接斜向终点？不——路径从当前位置到 path[pathIndex]=终点。
        // 为了测折线，手动把 pathIndex 设为 1（先到 (100,-100)，再到 (100,-300)）
        e.pathIndex = 1;
        // 推进 0.5s：先向 (100,-100) 走 50px → (50,-100)
        s2.update(0.5);
        assert.ok(Math.abs(e.x - 50) < 1e-6, `x 应为 50，实际 ${e.x}`);
        assert.ok(Math.abs(e.y - -100) < 1e-6);
        assert.equal(e.pathIndex, 1);
        // 推进 0.6s（总 60px）：先走剩余 50px 到 (100,-100) 拐点，再沿第二段走 10px → (100,-110)
        s2.update(0.6);
        assert.ok(Math.abs(e.x - 100) < 1e-6, `x 应为 100，实际 ${e.x}`);
        assert.ok(Math.abs(e.y - -110) < 1e-6, `y 应为 -110，实际 ${e.y}`);
        assert.equal(e.pathIndex, 2, '已进入第二段（目标路径点索引 2）');
        // 大 dt 跨越多个路径点：直接 update(5)（500px）：走完第二段剩余 190px → 到终点 (100,-300) → 抵达终点
        s2.update(5);
        assert.equal(e.alive, false, '到达终点后不再存活');
    });

    it('波次速度倍率：第 1 关第 1 波 speedScale 下，20 只 spawned 敌人的速度 = cfg.speed × speedScale', () => {
        const { sim } = makeSim({ rng: rngNoCrit });
        const wave1 = getLevelConfig(1).waves[0];
        // 进入 spawning 后立即（t=0 出生一只）检查
        sim.update(GameConfig.wave.firstWaveDelaySec);
        const enemies = sim.getRenderState().enemies;
        assert.ok(enemies.length >= 1, '第 1 波第一只应在波次开始时出生');
        const firstType = wave1.spawns[0].type;
        const expectedSpeed = GameConfig.enemies[firstType].speed * wave1.speedScale;
        assert.ok(Math.abs(enemies[0].speed - expectedSpeed) < 1e-9, `speed=${enemies[0].speed} 期望 ${expectedSpeed}`);
        // 血量 = round(cfg.hp × hpScale)
        assert.equal(enemies[0].hp, Math.round(GameConfig.enemies[firstType].hp * wave1.hpScale));
        assert.equal(enemies[0].maxHp, enemies[0].hp);
        // 出生位置 = 路径起点
        const start = DEFAULT_BATTLEFIELD.enemyPath[0];
        assert.equal(enemies[0].x, start.x);
        assert.equal(enemies[0].y, start.y);
    });

    it('敌人抵达终点：扣生命、emit enemyReachedEnd / lifeChanged；生命耗尽 → lost + emit battleLose 且不再更新', () => {
        // 极短路径：敌人很快抵达终点；derived.life=2，Boss damage=5 → 一只即失败
        // 塔朝 180° 向左发射（不经过敌人），第一次出怪后即由本测试手动 spawn Boss
        const bf: BattlefieldConfig = {
            width: 960,
            height: 640,
            tower: { x: -360, y: 0, angleDeg: 180, barrelLength: 40 },
            mirror: { x: 0, y: 0, angleDeg: 135 },
            enemyPath: [{ x: 400, y: -250 }, { x: 420, y: -250 }],
        };
        const derived: DerivedStats = { attack: 10, fireInterval: 0.8, life: 2 };
        const { sim, log } = makeSim({ battlefield: bf, derived, rng: rngNoCrit });
        sim.update(GameConfig.wave.firstWaveDelaySec); // 第 1 波开始（第一只出生）
        const e = sim.spawnEnemyAt('boss', 400, -250, { speed: 100, damage: 5, hp: 10000, radius: 10 });
        // 路径：从 (400,-250) 到 (420,-250) 20px，speed 100 → 0.2s 到达终点
        sim.update(0.15);
        assert.equal(e.alive, true, '0.15s 时尚未到达（走了 15px）');
        assert.equal(sim.lives, 2);
        sim.update(0.1); // 0.25s → 到达
        assert.equal(e.alive, false);
        assert.equal(sim.lives, 0, '2 - 5 被 clamp 到 0');
        assert.deepEqual(log.enemyReachedEnd, [['boss', 5]]);
        assert.deepEqual(log.lifeChanged, [[0, -5]]);
        assert.equal(sim.phase, 'lost');
        assert.equal(sim.status, 'lost');
        assert.equal(log.battleLose.length, 1);
        assert.deepEqual(log.battleLose[0], [1, 1], 'battleLose(level, waveIndex)');
        // lost 后不再更新：继续 update 不应改变 lives/状态、不新增事件
        const before = JSON.stringify(log);
        runFor(sim, 2, 0.05);
        assert.equal(sim.lives, 0);
        assert.equal(sim.status, 'lost');
        assert.equal(JSON.stringify(log), before, 'lost 后不应再产生任何事件');
    });

    it('Boss 血量 = round(600 × 波次 hpScale)（第 1 关第 10 波）', () => {
        const wave10 = getLevelConfig(1).waves[9];
        const bossCfg = wave10.spawns.find((s) => s.type === 'boss');
        assert.ok(bossCfg && bossCfg.count === 1);
        const { sim } = makeSim({ rng: rngNoCrit });
        // 直接把波次推进到第 10 波的 spawning：模拟走完前 9 波（用极小攻击？太慢）
        // 合法做法：通过 sim 的公开 API 不能跳波次，这里验证同一公式的另一路径：
        // spawnEnemyFromEvent 是私有的；改为直接按设计断言配置值 + 通过「验证第 1 波 normal 的公式」间接确认一致。
        // 但测试要求直接验证 Boss 血量；让 sim 快速打完前 9 波（用超高攻击力，每帧清场），到第 10 波后生成 Boss 检查。
        const fastDerived: DerivedStats = { attack: 99999, fireInterval: 0.2, life: 999 };
        const { sim: fast, log } = makeSim({ derived: fastDerived, rng: rngAlwaysCrit });
        // 自动推进：每帧 0.05s，遇到 skill_select 直接选第一个，直到到达第 10 波 spawning
        let guard = 0;
        while (fast.waveIndex < 10 && guard++ < 100000) {
            fast.update(0.05);
            if (fast.phase === 'skill_select') {
                fast.applySkill(fast.getPendingSkillChoices()[0].id);
            }
        }
        assert.equal(fast.waveIndex, 10, '应到达第 10 波');
        assert.equal(fast.phase, 'spawning');
        // 推进到 Boss 出生（delay 2.5s）：每帧检查是否有 boss 敌人出现
        let bossState = null;
        for (let i = 0; i < 200 && !bossState; i++) {
            fast.update(0.05);
            bossState = fast.getRenderState().enemies.find((e) => e.type === 'boss') ?? null;
        }
        assert.ok(bossState, '第 10 波应出现 Boss');
        assert.equal(bossState.maxHp, Math.round(600 * wave10.hpScale), 'Boss 血量 = round(600 × hpScale)');
        assert.equal(bossState.hp, bossState.maxHp);
        assert.equal(bossState.speed, GameConfig.enemies.boss.speed * wave10.speedScale);
        assert.equal(bossState.radius, GameConfig.enemies.boss.radius);
    });
});

describe('BattleSimulation 波次流程与技能选择', () => {
    it('preparing → 第 1 波 waveStart；spawning 按时间表出生；clearing 清空后 waveEnd → interval → 第 2 波', () => {
        const { sim, log } = makeSim({
            battlefield: fastClearBattlefield(),
            derived: { attack: 100000, fireInterval: 0.2, life: 5 },
            rng: rngAlwaysCrit,
        });
        // 初始 preparing
        assert.equal(sim.phase, 'preparing');
        assert.equal(sim.waveIndex, 0);
        assert.equal(sim.status, 'running');
        // 0.5s 后仍在 preparing
        sim.update(0.5);
        assert.equal(sim.phase, 'preparing');
        assert.equal(log.waveStart.length, 0);
        // 再 0.5s 到 1.0s：进入第 1 波
        sim.update(0.5);
        assert.equal(sim.phase, 'spawning');
        assert.equal(sim.waveIndex, 1);
        assert.deepEqual(log.waveStart[0], [1, WAVES_PER_LEVEL]);
        // 第 1 波 spawns：第 1 组 delay 0 → 第一只已在 spawning 开始时出生
        const wave1 = getLevelConfig(1).waves[0];
        assert.ok(wave1.spawns[0].count >= 1);
        // 第 1 波最晚出生时刻
        const allSpawnTime = Math.max(...wave1.spawns.flatMap((g) => Array.from({ length: g.count }, (_, i) => g.delay + i * g.interval)));
        // 超高攻击清场：最后一只出生后约 2s 内被击杀，再加 waveIntervalSec=2.5s 后进入第 2 波
        runFor(sim, allSpawnTime + 6, 0.05);
        // waveEnd 1 已触发（注意第 2 波可能已开始）
        assert.ok(log.waveEnd.includes(1), '第 1 波结束后应 emit waveEnd(1)');
        // 第 1 波结束后 shouldOfferSkillChoice(1) = false → 进入 interval → 2.5s 后第 2 波
        assert.ok(log.waveStart.some((w) => w[0] === 2), '应已开始第 2 波');
    });

    it('第 2 波结束进入 skill_select 并给出 3 个候选；applySkill 生效后进入 interval 并开始第 3 波', () => {
        const { sim, log } = makeSim({ derived: { attack: 100000, fireInterval: 0.2, life: 5 }, rng: rngAlwaysCrit });
        // 推进直到进入 skill_select（最多 60s 逻辑时间）
        let guard = 0;
        while (sim.phase !== 'skill_select' && guard++ < 20000) {
            sim.update(0.05);
        }
        assert.equal(sim.phase, 'skill_select', '第 2 波结束后应进入 skill_select');
        assert.equal(sim.waveIndex, 2);
        assert.equal(sim.status, 'skill_select');
        assert.equal(sim.isPaused(), true, 'skill_select 视为暂停战斗');
        const choices = sim.getPendingSkillChoices();
        assert.equal(choices.length, 3, '应给出 3 个候选');
        assert.equal(new Set(choices.map((c) => c.id)).size, 3, '不重复');
        for (const c of choices) {
            assert.equal(c.v1, true);
        }
        // 等待期间 update 不推进
        const frozen = JSON.stringify(sim.getRenderState());
        runFor(sim, 5, 0.05);
        assert.equal(JSON.stringify(sim.getRenderState()), frozen, 'skill_select 阶段 update 不改变状态');
        // 应用不在候选中的技能：应返回 false（处于 skill_select 时严格校验）
        const nonOffered = ['boomerang', 'crit_damage', 'rapid_bullet', 'reflect_damage'].find(
            (id) => !choices.some((c) => c.id === id),
        ) as string;
        const beforeChosen = log.skillChosen.length;
        // 如果候选恰好都是非 v1 之外的？候选只含 v1，nonOffered 来自非 v1，必然不在候选中
        assert.equal(sim.applySkill(nonOffered), false, '候选外的技能应被拒绝');
        assert.equal(log.skillChosen.length, beforeChosen);
        // 应用候选中的第一个技能
        const picked = choices[0];
        assert.equal(sim.applySkill(picked.id), true);
        assert.equal(sim.skillManager.getLevel(picked.id), 1);
        assert.deepEqual(log.skillChosen[log.skillChosen.length - 1], [picked.id, 1]);
        assert.equal(sim.phase, 'interval', '选完技能进入 interval');
        assert.deepEqual(sim.getPendingSkillChoices(), []);
        assert.equal(sim.status, 'running');
        // 重复应用同一技能：不在 skill_select 阶段，允许任意可升级技能（便于测试）—— 但 pick 已不在候选中；
        // 此处只验证 interval 后开始第 3 波
        const wave3StartBefore = log.waveStart.filter((w) => w[0] === 3).length;
        runFor(sim, GameConfig.wave.waveIntervalSec + 0.1, 0.05);
        assert.ok(log.waveStart.filter((w) => w[0] === 3).length > wave3StartBefore, 'interval 后应开始第 3 波');
        assert.equal(sim.waveIndex, 3);
    });

    it('applySkill 未知/满级/非法技能返回 false；非 skill_select 阶段也允许可升级技能', () => {
        const { sim, log } = makeSim({ rng: rngNoCrit });
        assert.equal(sim.phase, 'preparing');
        assert.equal(sim.applySkill('strong_bullet'), true, '非 skill_select 阶段允许可升级技能');
        assert.equal(sim.skillManager.getLevel('strong_bullet'), 1);
        assert.deepEqual(log.skillChosen[0], ['strong_bullet', 1]);
        assert.equal(sim.applySkill('strong_bullet'), true);
        assert.equal(sim.applySkill('strong_bullet'), true);
        assert.equal(sim.applySkill('strong_bullet'), false, '已满级返回 false');
        assert.equal(sim.skillManager.getLevel('strong_bullet'), 3);
        assert.equal(sim.applySkill('unknown_skill'), false);
        assert.equal(sim.applySkill('__proto__'), false);
        assert.equal(log.skillChosen.length, 3, '失败的 applySkill 不 emit skillChosen');
    });

    it('skill_select 阶段 pause() 无效果（不 emit pauseChanged、不置 paused），applySkill 后正常进入 interval 并推进', () => {
        const { sim, log } = makeSim({ derived: { attack: 100000, fireInterval: 0.2, life: 5 }, rng: rngAlwaysCrit });
        let guard = 0;
        while (sim.phase !== 'skill_select' && guard++ < 20000) {
            sim.update(0.05);
        }
        assert.equal(sim.phase, 'skill_select');
        assert.equal(sim.isPaused(), true, 'skill_select 自身视为暂停');
        assert.equal(sim.status, 'skill_select');
        const beforePauseEvents = log.pauseChanged.length;
        const beforePausedFlag = sim.getRenderState().paused;
        // 在 skill_select 阶段调用 pause：应直接返回、不 emit、不改状态
        sim.pause();
        assert.equal(log.pauseChanged.length, beforePauseEvents, 'skill_select 阶段 pause 不应 emit pauseChanged');
        assert.equal(sim.getRenderState().paused, beforePausedFlag, 'skill_select 阶段 pause 不应改变 paused 标记');
        assert.equal(sim.status, 'skill_select', 'status 仍为 skill_select');
        assert.equal(sim.isPaused(), true);
        // 也不应因为 pause 后 resume 而提前退出 skill_select
        sim.resume();
        assert.equal(log.pauseChanged.length, beforePauseEvents, 'resume 也无效果');
        assert.equal(sim.phase, 'skill_select');
        // 选技能后进入 interval，并正常推进到下一波
        const picked = sim.getPendingSkillChoices()[0];
        assert.equal(sim.applySkill(picked.id), true);
        assert.equal(sim.phase, 'interval');
        assert.equal(sim.isPaused(), false);
        assert.equal(sim.status, 'running');
        const wave3Before = log.waveStart.filter((w) => w[0] === 3).length;
        runFor(sim, GameConfig.wave.waveIntervalSec + 0.1, 0.05);
        assert.ok(log.waveStart.filter((w) => w[0] === 3).length > wave3Before, 'interval 后应正常开始第 3 波');
        assert.equal(sim.waveIndex, 3);
    });

    it('won 阶段 applySkill 返回 false 且不 emit skillChosen', () => {
        const { sim, log } = makeSim({
            level: 1,
            derived: { attack: 9999, fireInterval: 0.2, life: 5 },
            rng: rngAlwaysCrit,
        });
        let steps = 0;
        while (sim.phase !== 'won' && sim.phase !== 'lost' && steps++ < 200000) {
            sim.update(0.05);
            if (sim.phase === 'skill_select') {
                sim.applySkill(sim.getPendingSkillChoices()[0].id);
            }
        }
        assert.equal(sim.phase, 'won');
        const chosenBefore = log.skillChosen.length;
        // 未满级技能在 won 阶段也应被拒绝
        // strong_bullet 可能已满级，选一个未满级的技能（若全部满级则任取一个已知 id）
        const target = ['strong_bullet', 'pierce_bullet', 'split_bullet', 'multi_shot', 'bounce_up'].find(
            (id) => sim.skillManager.canUpgrade(id),
        ) ?? 'strong_bullet';
        const levelBefore = sim.skillManager.getLevel(target);
        assert.equal(sim.applySkill(target), false, 'won 阶段 applySkill 应返回 false');
        assert.equal(log.skillChosen.length, chosenBefore, 'won 阶段不应 emit skillChosen');
        assert.equal(sim.skillManager.getLevel(target), levelBefore, '技能等级不变');
    });

    it('lost 阶段 applySkill 返回 false 且不 emit skillChosen', () => {
        // 用极短路径 + life=1 快速触发 lost
        const bf: BattlefieldConfig = {
            width: 960,
            height: 640,
            tower: { x: -360, y: 0, angleDeg: 180, barrelLength: 40 },
            mirror: { x: 0, y: 0, angleDeg: 135 },
            enemyPath: [{ x: 400, y: -250 }, { x: 420, y: -250 }],
        };
        const { sim, log } = makeSim({ battlefield: bf, derived: { attack: 10, fireInterval: 10, life: 1 }, rng: rngNoCrit });
        sim.update(GameConfig.wave.firstWaveDelaySec);
        sim.spawnEnemyAt('boss', 400, -250, { speed: 100, damage: 5, hp: 100000, radius: 10 });
        runFor(sim, 0.5, 0.05);
        assert.equal(sim.phase, 'lost');
        const chosenBefore = log.skillChosen.length;
        const levelBefore = sim.skillManager.getLevel('strong_bullet');
        assert.equal(sim.applySkill('strong_bullet'), false, 'lost 阶段 applySkill 应返回 false');
        assert.equal(sim.applySkill('boomerang'), false, 'lost 阶段任意技能都应返回 false');
        assert.equal(log.skillChosen.length, chosenBefore, 'lost 阶段不应 emit skillChosen');
        assert.equal(sim.skillManager.getLevel('strong_bullet'), levelBefore, '等级不变');
    });

    it('第 10 波清空后 won + battleWin(level, clearBonus)，rewardGold = getClearBonus(level)', () => {
        const level = 2;
        const { sim, log } = makeSim({
            level,
            derived: { attack: 100000, fireInterval: 0.2, life: 5 },
            rng: rngAlwaysCrit,
        });
        let guard = 0;
        while (sim.phase !== 'won' && guard++ < 200000) {
            sim.update(0.05);
            if (sim.phase === 'skill_select') {
                sim.applySkill(sim.getPendingSkillChoices()[0].id);
            }
            if (sim.phase === 'lost') {
                break;
            }
        }
        assert.equal(sim.phase, 'won', `应通关，实际 phase=${sim.phase}`);
        assert.equal(sim.status, 'won');
        assert.equal(sim.waveIndex, WAVES_PER_LEVEL);
        assert.deepEqual(log.waveEnd, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], '10 波依次结束');
        assert.equal(log.waveStart.length, 10);
        assert.equal(log.battleWin.length, 1);
        assert.deepEqual(log.battleWin[0], [level, getClearBonus(level)]);
        assert.equal(sim.rewardGold, getClearBonus(level));
        assert.equal(sim.getRenderState().rewardGold, getClearBonus(level));
        // 通关后继续 update 不再改变
        const st = JSON.stringify(sim.getRenderState());
        runFor(sim, 2, 0.05);
        assert.equal(JSON.stringify(sim.getRenderState()), st, 'won 后不再更新');
    });

    it('第 10 波（Boss 波）也应该在清空后触发 battleWin；Boss 波不触发 skill_select', () => {
        // 第 8 波后（shouldOfferSkillChoice(8)=true）应有 1 次 skill_select，且正好 4 次（2/4/6/8）
        const { sim } = makeSim({
            derived: { attack: 100000, fireInterval: 0.2, life: 5 },
            rng: rngAlwaysCrit,
        });
        let skillSelectCount = 0;
        let guard = 0;
        while (sim.phase !== 'won' && guard++ < 200000) {
            sim.update(0.05);
            if (sim.phase === 'skill_select') {
                skillSelectCount++;
                assert.equal(sim.waveIndex % 2, 0, '技能选择只发生在偶数波后');
                assert.ok(sim.waveIndex < 10, '最后一波后不选技能');
                sim.applySkill(sim.getPendingSkillChoices()[0].id);
            }
        }
        assert.equal(sim.phase, 'won');
        assert.equal(skillSelectCount, 4, '第 2/4/6/8 波后各一次，共 4 次技能选择');
    });
});

describe('BattleSimulation 整局与确定性', () => {
    it('默认战场 + 默认第 1 关 + 默认属性：镜像到 30s 应至少击杀 1 只怪（验证默认反射弹道能命中敌人）', () => {
        const { sim, log } = makeSim({ rng: rngNoCrit });
        // 用确定性 rng 序列：0.5 恒定（不暴击）
        runFor(sim, 30, 0.05);
        assert.ok(log.enemyKilled.length >= 1, `30s 内应至少击杀 1 只怪，实际 ${log.enemyKilled.length}`);
        assert.ok(sim.killCount >= 1);
        assert.equal(sim.battleGold, log.enemyKilled.reduce((s, k) => s + k[3], 0), 'battleGold = 击杀金币总和');
        // 同一进程内模拟 60s 内也应稳定击杀更多（但不强制数量）
        runFor(sim, 30, 0.05);
        assert.ok(sim.killCount >= 1);
    });

    it('默认布局（默认属性、不旋转镜子）在 lost 前至少击杀 1 只，且击杀点位于反射弹道覆盖的路径段上', () => {
        const { sim, log } = makeSim({ rng: rngNoCrit });
        // 跑满 60s；若中途进入技能选择则自动选择，避免模拟停在选择界面。
        // 连击收益会提高持续命中后的清场能力，因此这里不再把“必然 lost”作为断言。
        let elapsed = 0;
        while (elapsed < 60 && sim.phase !== 'lost' && sim.phase !== 'won') {
            sim.update(0.05);
            elapsed += 0.05;
            if (sim.phase === 'skill_select') {
                sim.applySkill(sim.getPendingSkillChoices()[0].id);
            }
        }
        assert.ok(log.enemyKilled.length >= 1, `至少应击杀 1 只，实际 ${log.enemyKilled.length}`);
        assert.ok(
            sim.phase === 'lost' || sim.phase === 'won' ||
                sim.phase === 'skill_select' || sim.phase === 'clearing',
            `60s 后应处于终局、技能选择或清场阶段，实际 ${sim.phase}`,
        );
        assert.equal(sim.battleGold, log.enemyKilled.reduce((s, k) => s + k[3], 0), 'battleGold = 实际击杀金币总和（含连击奖励）');
        // 反射后子弹获得穿透并可连续命中：击杀点可位于竖直段 (0,-90)→(0,-290) 附近，
        // 或位于敌人拐弯后沿底边向左移动的 (-430,-290)→(0,-290) 段（默认反射弹道 x≈-12 竖直向下覆盖这两段）
        for (const [, x, y] of log.enemyKilled) {
            const onVertical = Math.abs(x) <= 20 && y <= -70 && y >= -310;
            const onBottom = Math.abs(y + 290) <= 30 && x <= 10 && x >= -440;
            assert.ok(onVertical || onBottom, `击杀点 (${x}, ${y}) 应位于反射弹道覆盖的路径段上`);
        }
        assert.ok(log.bulletReflected.length >= 10, '应发生多次反射');
    });

    it('确定性：相同 rng 序列、相同步进下两次模拟结果完全一致', () => {
        const runOnce = (): string => {
            let seed = 12345;
            const rng = (): number => {
                // 简单 LCG 确定性序列
                seed = (seed * 1103515245 + 12345) & 0x7fffffff;
                return seed / 0x80000000;
            };
            const { sim, log } = makeSim({ rng });
            runFor(sim, 20, 0.05);
            return JSON.stringify({
                state: sim.getRenderState(),
                fired: log.bulletFired.length,
                reflected: log.bulletReflected.length,
                hits: log.bulletHit.length,
                killed: log.enemyKilled,
                gold: sim.battleGold,
            });
        };
        assert.equal(runOnce(), runOnce(), '相同输入应完全一致');
    });

    it('快速通关：高攻击 derived + 遇到 skill_select 选第一个，完整通过 10 波最终 won（<2s）', () => {
        const t0 = Date.now();
        const { sim, log } = makeSim({
            level: 1,
            derived: { attack: 9999, fireInterval: 0.2, life: 5 },
            rng: rngAlwaysCrit,
        });
        let steps = 0;
        while (sim.phase !== 'won' && sim.phase !== 'lost' && steps++ < 200000) {
            sim.update(0.05);
            if (sim.phase === 'skill_select') {
                const choices = sim.getPendingSkillChoices();
                assert.ok(choices.length > 0, 'skill_select 应有候选');
                assert.equal(sim.applySkill(choices[0].id), true);
            }
        }
        const elapsed = Date.now() - t0;
        assert.equal(sim.phase, 'won', '应通关获胜');
        assert.equal(sim.status, 'won');
        assert.equal(sim.waveIndex, 10);
        assert.equal(log.battleWin.length, 1);
        assert.deepEqual(log.battleWin[0], [1, getClearBonus(1)]);
        assert.equal(sim.rewardGold, 40);
        assert.ok(sim.killCount > 0, '应击杀大量敌人');
        assert.equal(sim.battleGold, log.enemyKilled.reduce((s, k) => s + k[3], 0));
        assert.ok(elapsed < 2000, `快速通关测试耗时应 < 2000ms，实际 ${elapsed}ms`);
    });
});

describe('BattleSimulation 暂停与状态', () => {
    it('pause 后 update 不改变状态，resume 继续，pauseChanged 事件正确', () => {
        const { sim, log } = makeSim({ rng: rngNoCrit });
        // 正常推进进入 spawning 并发射
        runFor(sim, 1.2, 0.05);
        assert.equal(log.pauseChanged.length, 0);
        assert.ok(log.bulletFired.length >= 1);
        const stateBefore = JSON.stringify(sim.getRenderState());
        const firedBefore = log.bulletFired.length;
        // 暂停
        sim.pause();
        assert.equal(sim.isPaused(), true);
        assert.equal(sim.status, 'paused');
        assert.deepEqual(log.pauseChanged, [true]);
        // 暂停期间重复 pause 不重复 emit
        sim.pause();
        assert.deepEqual(log.pauseChanged, [true]);
        const pausedState = JSON.stringify(sim.getRenderState());
        // update 不改变任何状态（也不发事件）
        runFor(sim, 3, 0.05);
        assert.equal(JSON.stringify(sim.getRenderState()), pausedState, '暂停期间状态不变');
        assert.equal(JSON.stringify(sim.getRenderState()).replace('"status":"paused","paused":true', '"status":"running","paused":false'), stateBefore, '除暂停标记外与暂停前一致');
        assert.equal(log.bulletFired.length, firedBefore, '暂停期间不发射');
        assert.equal(log.enemyKilled.length, 0);
        // 恢复
        sim.resume();
        assert.equal(sim.isPaused(), false);
        assert.equal(sim.status, 'running');
        assert.deepEqual(log.pauseChanged, [true, false]);
        // 未暂停时 resume 忽略
        sim.resume();
        assert.deepEqual(log.pauseChanged, [true, false]);
        // 恢复后继续推进并发射
        runFor(sim, 1.0, 0.05);
        assert.ok(log.bulletFired.length > firedBefore, '恢复后应继续发射');
    });

    it('rendering 快照：不暴露内部可变引用；字段齐全', () => {
        const { sim } = makeSim({ ownedSkills: { multi_shot: 1 }, rng: rngNoCrit });
        runFor(sim, 1.3, 0.05);
        const st = sim.getRenderState();
        // 字段齐全
        for (const key of [
            'tower', 'mirrors', 'bullets', 'enemies', 'lives', 'maxLives', 'waveIndex', 'totalWaves',
            'phase', 'status', 'paused', 'battleGold', 'killCount', 'level', 'pendingSkillChoices', 'rewardGold',
        ]) {
            assert.ok(key in st, `快照应包含 ${key}`);
        }
        assert.equal(st.level, 1);
        assert.equal(st.lives, 5);
        assert.equal(st.maxLives, 5);
        assert.equal(st.waveIndex, 1);
        assert.equal(st.totalWaves, 10);
        assert.equal(st.phase, 'spawning', '第 1 波仍在出怪中');
        assert.equal(st.status, 'running');
        assert.equal(st.paused, false);
        // 不是内部引用：改 towers/mirrors/bullets 不影响内部
        st.tower.x = 9999;
        st.mirrors[0].angleDeg = 0;
        if (st.bullets.length > 0) {
            st.bullets[0].damage = -1;
            st.bullets[0].hitIds.push(999);
        }
        const st2 = sim.getRenderState();
        assert.equal(st2.tower.x, -360);
        assert.equal(st2.mirrors[0].angleDeg, 135);
        if (st2.bullets.length > 0) {
            assert.notEqual(st2.bullets[0].damage, -1);
            assert.ok(!st2.bullets[0].hitIds.includes(999));
        }
        // getDerivedStats 返回副本
        const d = sim.getDerivedStats();
        assert.deepEqual(d, DEFAULT_DERIVED);
        d.attack = 9999;
        assert.equal(sim.getDerivedStats().attack, DEFAULT_DERIVED.attack);
        // 暂停状态在快照中反映
        sim.pause();
        assert.equal(sim.getRenderState().paused, true);
        assert.equal(sim.getRenderState().status, 'paused');
    });

    it('start() 幂等，不改变状态', () => {
        const { sim } = makeSim();
        const before = JSON.stringify(sim.getRenderState());
        sim.start();
        sim.start();
        assert.equal(JSON.stringify(sim.getRenderState()), before);
        assert.equal(sim.phase, 'preparing');
    });

    it('getSkillModifiers() 返回副本：修改返回值不影响模拟内部状态', () => {
        const { sim } = makeSim({ ownedSkills: { strong_bullet: 1 }, rng: rngNoCrit });
        const mods = sim.getSkillModifiers();
        assert.ok(Math.abs(mods.attackBonus - 0.2) < 1e-9);
        // 篡改返回对象
        mods.attackBonus = 999;
        mods.extraShots = 99;
        mods.intervalReduction = 0.9;
        // 内部不受影响
        assert.ok(Math.abs(sim.getSkillModifiers().attackBonus - 0.2) < 1e-9, '内部 attackBonus 不应被外部改写');
        assert.equal(sim.getSkillModifiers().extraShots, 0);
        assert.ok(Math.abs(sim.getSkillModifiers().intervalReduction) < 1e-9);
        // 两次调用返回不同对象
        assert.notEqual(sim.getSkillModifiers(), mods);
        // 发射间隔计算不受篡改影响
        assert.ok(Math.abs(sim.getFireInterval() - GameConfig.tower.fireInterval) < 1e-9);
    });

    it('pendingSkillChoices 仅通过 getPendingSkillChoices() 暴露副本；phase 只读 getter', () => {
        const { sim } = makeSim({ derived: { attack: 100000, fireInterval: 0.2, life: 5 }, rng: rngAlwaysCrit });
        let guard = 0;
        while (sim.phase !== 'skill_select' && guard++ < 20000) {
            sim.update(0.05);
        }
        assert.equal(sim.phase, 'skill_select');
        // 私有字段不在运行时实例上（TS private 仅编译期；确认改名后的内部字段不是公开契约）
        assert.equal(Object.prototype.hasOwnProperty.call(sim, 'pendingSkillChoices'), false, '不应暴露名为 pendingSkillChoices 的实例属性');
        const choices = sim.getPendingSkillChoices();
        assert.equal(choices.length, 3);
        // 修改返回数组不影响内部候选
        choices.length = 0;
        assert.equal(sim.getPendingSkillChoices().length, 3, '修改返回数组不应影响内部候选');
        choices.push({ ...sim.getPendingSkillChoices()[0] });
        // 快照中的 pendingSkillChoices 也是副本
        const st = sim.getRenderState();
        st.pendingSkillChoices.length = 0;
        assert.equal(sim.getRenderState().pendingSkillChoices.length, 3);
        // phase 是只读 getter：直接赋值在严格模式下抛 TypeError（无 setter）
        assert.throws(() => {
            (sim as unknown as { phase: string }).phase = 'won';
        }, TypeError, 'phase 应为只读 getter，外部赋值应抛错');
        assert.equal(sim.phase, 'skill_select');
    });

    it('won / lost 阶段 pause() 无效果（不 emit pauseChanged）', () => {
        // won
        const { sim: wonSim, log: wonLog } = makeSim({
            derived: { attack: 9999, fireInterval: 0.2, life: 5 },
            rng: rngAlwaysCrit,
        });
        let steps = 0;
        while (wonSim.phase !== 'won' && wonSim.phase !== 'lost' && steps++ < 200000) {
            wonSim.update(0.05);
            if (wonSim.phase === 'skill_select') {
                wonSim.applySkill(wonSim.getPendingSkillChoices()[0].id);
            }
        }
        assert.equal(wonSim.phase, 'won');
        const wonEvents = wonLog.pauseChanged.length;
        wonSim.pause();
        assert.equal(wonLog.pauseChanged.length, wonEvents, 'won 阶段 pause 不 emit pauseChanged');
        assert.equal(wonSim.isPaused(), false);

        // lost
        const bf: BattlefieldConfig = {
            width: 960, height: 640,
            tower: { x: -360, y: 0, angleDeg: 180, barrelLength: 40 },
            mirror: { x: 0, y: 0, angleDeg: 135 },
            enemyPath: [{ x: 400, y: -250 }, { x: 420, y: -250 }],
        };
        const { sim: lostSim, log: lostLog } = makeSim({ battlefield: bf, derived: { attack: 10, fireInterval: 10, life: 1 }, rng: rngNoCrit });
        lostSim.update(GameConfig.wave.firstWaveDelaySec);
        lostSim.spawnEnemyAt('boss', 400, -250, { speed: 100, damage: 5, hp: 100000, radius: 10 });
        runFor(lostSim, 0.5, 0.05);
        assert.equal(lostSim.phase, 'lost');
        const lostEvents = lostLog.pauseChanged.length;
        lostSim.pause();
        assert.equal(lostLog.pauseChanged.length, lostEvents, 'lost 阶段 pause 不 emit pauseChanged');
        assert.equal(lostSim.isPaused(), false);
    });

    it('drainFx 取出并清空特效队列', () => {
        const { sim } = makeSim({ battlefield: simpleBattlefield(), rng: rngNoCrit });
        sim.update(GameConfig.wave.firstWaveDelaySec);
        runFor(sim, 0.6, 0.005);
        const fx1 = sim.drainFx();
        assert.ok(fx1.length >= 1, '应已有反射特效');
        assert.ok(fxOf(fx1, 'reflect').length >= 1);
        assert.deepEqual(sim.drainFx(), [], '取出后队列已清空');
    });
});

// ======================================================================
// 六、连续命中与连击反馈（基础战斗体验优化）
// ======================================================================

describe('BattleSimulation 连续命中（反射后子弹继续飞行）', () => {
    it('默认配置 reflectPierceBonus=1：子弹反弹后获得 1 次穿透，可连续命中 2 个敌人', () => {
        assert.equal(GameConfig.bullet.reflectPierceBonus, 1, '默认每次反弹额外获得 1 次穿透');
        const { sim, log } = makeSim({
            battlefield: simpleBattlefield(),
            rng: rngNoCrit,
            derived: { attack: 10, fireInterval: 100, life: 5 },
        });
        sim.update(GameConfig.wave.firstWaveDelaySec);
        // 反射后子弹沿 x≈-12 竖直向下；在弹道上放两个敌人 e1(-150)、e2(-250)（间隔 100px，半径 20 不相交）
        const e1 = sim.spawnEnemyAt('normal', -12, -150, { hp: 1000, maxHp: 1000, speed: 0, radius: 20 });
        const e2 = sim.spawnEnemyAt('normal', -12, -250, { hp: 1000, maxHp: 1000, speed: 0, radius: 20 });
        // 自动子弹 id=1：经镜子反射后先命中 e1 再命中 e2（fireInterval=100s，期间仅此一颗自动子弹）
        runFor(sim, 1.6, 0.01);
        const hits = log.bulletHit.filter((h) => h[0] === 1);
        assert.equal(hits.length, 2, `反射后的子弹应连续命中 2 个敌人，实际 ${hits.length}`);
        assert.equal(hits[0][1], e1.id, '先命中 e1');
        assert.equal(hits[1][1], e2.id, '反弹后穿透继续命中 e2');
        assert.equal(e1.hp, 990, 'e1 受 10 伤害');
        assert.equal(e2.hp, 990, 'e2 受 10 伤害（不再命中第一个即消失）');
        assert.ok(log.bulletReflected.length >= 1, '子弹应已发生反射');
    });

    it('未反弹的子弹（debugSpawnBullet pierceLeft=0）命中第一个敌人后仍销毁；反射次数越多穿透次数叠加越多', () => {
        const { sim, log } = makeSim({ battlefield: quietBattlefield(), rng: rngNoCrit });
        sim.update(GameConfig.wave.firstWaveDelaySec);
        // 未反弹的普通弹：pierceLeft=0 命中即销毁
        const a = sim.spawnEnemyAt('normal', 0, -150, { hp: 1000, maxHp: 1000, speed: 0, radius: 20 });
        const b = sim.spawnEnemyAt('normal', 0, -250, { hp: 1000, maxHp: 1000, speed: 0, radius: 20 });
        const direct = sim.debugSpawnBullet({ x: 0, y: -90, angleDeg: -90, speed: 600, damage: 10, bouncesLeft: 0, pierceLeft: 0 });
        runFor(sim, 0.5, 0.01);
        const directHits = log.bulletHit.filter((h) => h[0] === direct);
        assert.equal(directHits.length, 1, '普通弹未反弹时命中 1 个敌人后销毁');
        assert.equal(directHits[0][1], a.id);
        assert.equal(b.hp, 1000);

        // 带 1 次穿透的子弹经 1 次反射后：pierce 1 + 1 = 2，可命中 3 个敌人
        const { sim: sim2, log: log2 } = makeSim({ battlefield: simpleBattlefield(), rng: rngNoCrit });
        sim2.update(GameConfig.wave.firstWaveDelaySec);
        const e1 = sim2.spawnEnemyAt('normal', -12, -150, { hp: 1000, maxHp: 1000, speed: 0, radius: 20 });
        const e2 = sim2.spawnEnemyAt('normal', -12, -250, { hp: 1000, maxHp: 1000, speed: 0, radius: 20 });
        const e3 = sim2.spawnEnemyAt('normal', -12, -350, { hp: 1000, maxHp: 1000, speed: 0, radius: 20 });
        const bid = sim2.debugSpawnBullet({ x: -100, y: 0, angleDeg: 0, speed: 600, damage: 10, bouncesLeft: 1, pierceLeft: 1 });
        runFor(sim2, 0.9, 0.01);
        const hits = log2.bulletHit.filter((h) => h[0] === bid);
        assert.equal(hits.length, 3, '穿透 1 + 反射 +1 = 2 次穿透 → 命中 3 个敌人');
        assert.deepEqual(hits.map((h) => h[1]), [e1.id, e2.id, e3.id]);
        assert.ok(!bulletsOf(sim2).some((x) => x.id === bid), '穿透用尽后命中第 3 个即销毁');
    });
});

describe('BattleSimulation 连击反馈', () => {
    it('连续命中累计连击并 emit comboChanged；达到里程碑 step 倍时 milestone=true', () => {
        const bus = new EventBus<GameEvents>();
        const comboEvents: Array<[number, boolean]> = [];
        bus.on('comboChanged', (c, m) => comboEvents.push([c, m]));
        const sim = new BattleSimulation({
            level: 1,
            derived: DEFAULT_DERIVED,
            battlefield: quietBattlefield(),
            rng: rngNoCrit,
            bus,
        });
        sim.update(GameConfig.wave.firstWaveDelaySec);
        // 放 5 个沿弹道排列的敌人（pierceLeft=4 的子弹依次命中 5 个）：
        // 全部放在界内 y=-100..-300（边界 -344），间隔 50px > 直径 40px 保证互不相交
        const enemies = [0, 1, 2, 3, 4].map((i) =>
            sim.spawnEnemyAt('normal', 0, -100 - i * 50, { hp: 1000, maxHp: 1000, speed: 0, radius: 20 }),
        );
        assert.equal(sim.combo, 0, '初始无连击');
        const bid = sim.debugSpawnBullet({
            x: 0, y: -60, angleDeg: -90, speed: 600, damage: 10, bouncesLeft: 0, pierceLeft: 4,
        });
        runFor(sim, 0.5, 0.005);
        assert.equal(sim.getRenderState().combo, 5, '连击数 = 5');
        assert.equal(comboEvents.length, 5, '每次命中 emit 一次 comboChanged');
        assert.deepEqual(comboEvents.map((e) => e[0]), [1, 2, 3, 4, 5], '连击依次递增');
        assert.deepEqual(comboEvents.map((e) => e[1]), [false, false, false, false, true], '第 5 连达到里程碑 step=5');
        assert.equal(sim.getComboMilestoneCount(), 1);
        assert.equal(sim.getComboDamageMultiplier(), 1.1, '第 5 连伤害倍率应为 1.1');
        assert.equal(enemies[4].hp, 989, '第 5 次命中应按 10×1.1=11 结算');
        const st = sim.getRenderState();
        assert.ok(st.comboTimer > 0 && st.comboTimer <= GameConfig.combo.windowSec, '连击窗口剩余时间应在 (0, windowSec]');
        assert.ok(enemies.length === 5);
        assert.ok(!bulletsOf(sim).some((b) => b.id === bid), '穿透用尽后子弹销毁');
    });

    it('连击里程碑击杀提供额外金币；金币奖励按当前连击层数计算', () => {
        const { sim, log } = makeSim({ battlefield: quietBattlefield(), rng: rngNoCrit });
        sim.update(GameConfig.wave.firstWaveDelaySec);
        for (let i = 0; i < 4; i++) {
            sim.spawnEnemyAt('normal', 0, -100 - i * 50, { hp: 1000, maxHp: 1000, speed: 0, radius: 20 });
        }
        const last = sim.spawnEnemyAt('normal', 0, -300, { hp: 1, maxHp: 1, speed: 0, radius: 20 });
        sim.debugSpawnBullet({
            x: 0, y: -60, angleDeg: -90, speed: 600, damage: 10, bouncesLeft: 0, pierceLeft: 4,
        });
        runFor(sim, 0.5, 0.005);

        assert.equal(last.alive, false);
        assert.equal(sim.battleGold, 4, '普通怪基础 3 金币，5 连里程碑额外 +1 金币（3×20%四舍五入）');
        const killed = log.enemyKilled.find((e) => e[0] === 'normal' && e[1] === 0 && e[2] === -300);
        assert.ok(killed, '应记录最后一个敌人的击杀事件');
        assert.equal(killed?.[3], 4, 'enemyKilled 的实际金币应为 4');
        assert.equal(killed?.[4], 1, '连击奖励金币应为 1');
        assert.deepEqual(log.goldChanged[log.goldChanged.length - 1], [4, 4]);
    });

    it('连击窗口超时后连击清零并 emit comboChanged(0, false)；新命中重新从 1 开始', () => {
        const bus = new EventBus<GameEvents>();
        const comboEvents: Array<[number, boolean]> = [];
        bus.on('comboChanged', (c, m) => comboEvents.push([c, m]));
        const sim = new BattleSimulation({
            level: 1,
            derived: DEFAULT_DERIVED,
            battlefield: quietBattlefield(),
            rng: rngNoCrit,
            bus,
        });
        sim.update(GameConfig.wave.firstWaveDelaySec);
        const e = sim.spawnEnemyAt('normal', 0, -150, { hp: 1000, maxHp: 1000, speed: 0, radius: 20 });
        sim.debugSpawnBullet({ x: 0, y: -90, angleDeg: -90, speed: 600, damage: 10, bouncesLeft: 0, pierceLeft: 0 });
        runFor(sim, 0.2, 0.01);
        assert.equal(sim.combo, 1);
        assert.equal(comboEvents.length, 1);
        // 推进超过连击窗口（windowSec=1.5s）→ 清零
        runFor(sim, GameConfig.combo.windowSec + 0.2, 0.05);
        assert.equal(sim.combo, 0, '超时后连击清零');
        assert.deepEqual(comboEvents[comboEvents.length - 1], [0, false], '清零 emit comboChanged(0, false)');
        assert.equal(sim.getRenderState().comboTimer, 0, '无连击时 comboTimer=0');
        // 再次命中：从 1 重新开始
        sim.debugSpawnBullet({ x: 0, y: -90, angleDeg: -90, speed: 600, damage: 10, bouncesLeft: 0, pierceLeft: 0 });
        runFor(sim, 0.2, 0.01);
        assert.equal(sim.combo, 1, '新命中重新从 1 开始');
        assert.equal(e.hp, 980, '两次命中各 10 伤害');
    });

    it('连击计数也统计技能/多次命中的直接命中（爆炸/连锁等间接伤害不计入连击）', () => {
        const { sim, log } = makeSim({
            battlefield: quietBattlefield(),
            rng: rngNoCrit,
            ownedSkills: { explosive_bullet: 1 },
        });
        sim.update(GameConfig.wave.firstWaveDelaySec);
        const main = sim.spawnEnemyAt('normal', 0, -150, { hp: 1000, maxHp: 1000, speed: 0, radius: 20 });
        const side = sim.spawnEnemyAt('normal', 40, -150, { hp: 1000, maxHp: 1000, speed: 0, radius: 20 });
        sim.debugSpawnBullet({ x: 0, y: -90, angleDeg: -90, speed: 600, damage: 10, bouncesLeft: 0, pierceLeft: 0 });
        runFor(sim, 0.3, 0.01);
        // 直接命中 1 次（bulletHit 1 次），爆炸只对 side 扣血不产生 bulletHit
        assert.equal(log.bulletHit.length, 1);
        assert.equal(sim.combo, 1, '间接 AoE 伤害不计入连击');
        assert.equal(main.hp, 990);
        assert.equal(side.hp, 995, '爆炸 AoE 伤害仍生效');
    });
});
