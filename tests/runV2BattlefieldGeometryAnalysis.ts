/**
 * v2 战场几何分析脚本（只读分析，不接战斗）。
 *
 * 运行：
 *   npm run build:test
 *   node .test-build/tests/runV2BattlefieldGeometryAnalysis.js
 *
 * 数据来源：
 * - assets/scripts/battle/BattlefieldConfig.ts: DEFAULT_BATTLEFIELD.enemyPath
 * - assets/scripts/core/ConfigManager.ts: GameConfig.enemies / bullet.radius
 * - assets/scripts/render/BattlefieldArt.ts: 道路描边宽度（104/86）与转角平台
 * - assets/scripts/core/BattleViewHelpers.ts: TOWER_DISPLAY_SIZE=140
 * - assets/scripts/battle/Tower.ts: 占位底座半径 44、光环半径 54
 *
 * 本脚本不修改路径、敌人、速度、战斗模拟或正式配置。
 */

import assert from 'node:assert/strict';
import { DEFAULT_BATTLEFIELD, type Vec2 } from '../assets/scripts/battle/BattlefieldConfig';
import { GameConfig, type EnemyType } from '../assets/scripts/core/ConfigManager';

interface PathSegment {
    index: number;
    label: string;
    a: Vec2;
    b: Vec2;
    length: number;
    start: number;
    end: number;
}

interface SlotCandidate {
    id: string;
    label: string;
    x: number;
    y: number;
    role: string;
    nearestSegment: string;
    nearestDistance: number;
    clearanceToRoadOuter: number;
    withinCanvas: boolean;
}

interface Interval {
    start: number;
    end: number;
}

interface CoverageResult {
    slot: SlotCandidate;
    range: number;
    intervals: Interval[];
    coveredLength: number;
    bySegment: Record<string, number>;
    edgeCoverage: Record<EnemyType, { reach: number; length: number; intervals: Interval[]; dwellSec: number }>;
}

interface ComboResult {
    name: string;
    members: Array<{ slotId: string; range: number }>;
    union: Interval[];
    unionLength: number;
    overlapLength: number;
    overlapRatioOfUnion: number;
    overlapRatioOfPath: number;
    uncovered: Interval[];
    uncoveredLength: number;
    pairOverlaps: Array<{ a: string; b: string; length: number }>;
}

const PATH = DEFAULT_BATTLEFIELD.enemyPath;
const TOTAL_LENGTH = PATH.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - PATH[i].x, p.y - PATH[i].y), 0);
const ROAD_OUTER_HALF_WIDTH = 104 / 2;
const TOWER_BASE_RADIUS = 44;
const TOWER_SPRITE_HALF = 140 / 2;
const BULLET_RADIUS = GameConfig.bullet.radius;
const ENEMY_TYPES: EnemyType[] = ['normal', 'fast', 'tank', 'boss'];

const SEGMENTS: PathSegment[] = (() => {
    const result: PathSegment[] = [];
    let cursor = 0;
    for (let i = 0; i < PATH.length - 1; i++) {
        const a = PATH[i];
        const b = PATH[i + 1];
        const length = Math.hypot(b.x - a.x, b.y - a.y);
        result.push({
            index: i + 1,
            label: `S${i + 1}`,
            a,
            b,
            length,
            start: cursor,
            end: cursor + length,
        });
        cursor += length;
    }
    return result;
})();

const SLOTS: SlotCandidate[] = [
    { id: 'E1', label: '入口左侧', x: 330, y: 72, role: '入口/右竖段', nearestSegment: 'S1', nearestDistance: 100, clearanceToRoadOuter: 48, withinCanvas: true },
    { id: 'M1', label: '上横段偏右', x: 215, y: 10, role: '上横段/转角前', nearestSegment: 'S2', nearestDistance: 100, clearanceToRoadOuter: 48, withinCanvas: true },
    { id: 'M2', label: '上横段偏左', x: 80, y: 10, role: '上横段/左转角前', nearestSegment: 'S2', nearestDistance: 100, clearanceToRoadOuter: 48, withinCanvas: true },
    { id: 'B1', label: '右下转角外侧', x: 334, y: -190, role: 'S2/S1转角外侧', nearestSegment: 'S2', nearestDistance: 100, clearanceToRoadOuter: 48, withinCanvas: true },
    { id: 'C1', label: '中竖段与下横段内角', x: -100, y: -190, role: 'S3/S4内角', nearestSegment: 'S3', nearestDistance: 100, clearanceToRoadOuter: 48, withinCanvas: true },
    { id: 'E2', label: '终点上方', x: -332, y: -190, role: '终点/下横段', nearestSegment: 'S4', nearestDistance: 100, clearanceToRoadOuter: 48, withinCanvas: true },
];

function clamp(v: number, min: number, max: number): number {
    return Math.max(min, Math.min(max, v));
}

function pointSegmentDistance(p: Vec2, a: Vec2, b: Vec2): { distance: number; t: number; closest: Vec2 } {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq > 0 ? clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq, 0, 1) : 0;
    const closest = { x: a.x + dx * t, y: a.y + dy * t };
    return {
        distance: Math.hypot(p.x - closest.x, p.y - closest.y),
        t,
        closest,
    };
}

function segmentCircleInterval(p: Vec2, segment: PathSegment, reach: number): Interval | null {
    const a = segment.a;
    const b = segment.b;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const fx = a.x - p.x;
    const fy = a.y - p.y;
    const aa = dx * dx + dy * dy;
    const bb = 2 * (fx * dx + fy * dy);
    const cc = fx * fx + fy * fy - reach * reach;
    const discriminant = bb * bb - 4 * aa * cc;

    if (discriminant < 0 || aa <= 0) {
        return null;
    }

    const root = Math.sqrt(discriminant);
    const t1 = clamp((-bb - root) / (2 * aa), 0, 1);
    const t2 = clamp((-bb + root) / (2 * aa), 0, 1);
    if (t2 <= t1 + 1e-9) {
        return null;
    }

    return {
        start: segment.start + t1 * segment.length,
        end: segment.start + t2 * segment.length,
    };
}

function mergeIntervals(intervals: Interval[]): Interval[] {
    const sorted = intervals
        .map((i) => ({ start: clamp(i.start, 0, TOTAL_LENGTH), end: clamp(i.end, 0, TOTAL_LENGTH) }))
        .filter((i) => i.end > i.start + 1e-9)
        .sort((a, b) => a.start - b.start);

    const merged: Interval[] = [];
    for (const interval of sorted) {
        const last = merged[merged.length - 1];
        if (!last || interval.start > last.end + 1e-7) {
            merged.push({ ...interval });
        } else {
            last.end = Math.max(last.end, interval.end);
        }
    }
    return merged;
}

function intervalLength(intervals: Interval[]): number {
    return intervals.reduce((sum, i) => sum + (i.end - i.start), 0);
}

function intersectIntervals(a: Interval[], b: Interval[]): Interval[] {
    const result: Interval[] = [];
    let i = 0;
    let j = 0;
    while (i < a.length && j < b.length) {
        const start = Math.max(a[i].start, b[j].start);
        const end = Math.min(a[i].end, b[j].end);
        if (end > start + 1e-9) {
            result.push({ start, end });
        }
        if (a[i].end < b[j].end) {
            i++;
        } else {
            j++;
        }
    }
    return mergeIntervals(result);
}

function complementIntervals(covered: Interval[]): Interval[] {
    const result: Interval[] = [];
    let cursor = 0;
    for (const interval of covered) {
        if (interval.start > cursor + 1e-9) {
            result.push({ start: cursor, end: interval.start });
        }
        cursor = Math.max(cursor, interval.end);
    }
    if (cursor < TOTAL_LENGTH - 1e-9) {
        result.push({ start: cursor, end: TOTAL_LENGTH });
    }
    return result;
}

function coverageFor(slot: SlotCandidate, reach: number): { intervals: Interval[]; bySegment: Record<string, number> } {
    const raw: Interval[] = [];
    const bySegment: Record<string, number> = {};
    for (const segment of SEGMENTS) {
        const interval = segmentCircleInterval(slot, segment, reach);
        if (interval) {
            raw.push(interval);
            bySegment[segment.label] = interval.end - interval.start;
        } else {
            bySegment[segment.label] = 0;
        }
    }
    return { intervals: mergeIntervals(raw), bySegment };
}

function analyzeSlot(slot: SlotCandidate, range: number): CoverageResult {
    const center = coverageFor(slot, range);
    const edgeCoverage = {} as CoverageResult['edgeCoverage'];
    for (const type of ENEMY_TYPES) {
        const radius = GameConfig.enemies[type].radius;
        const reach = range + radius + BULLET_RADIUS;
        const edge = coverageFor(slot, reach);
        edgeCoverage[type] = {
            reach,
            length: intervalLength(edge.intervals),
            intervals: edge.intervals,
            dwellSec: intervalLength(center.intervals) / GameConfig.enemies[type].speed,
        };
    }
    return {
        slot,
        range,
        intervals: center.intervals,
        coveredLength: intervalLength(center.intervals),
        bySegment: center.bySegment,
        edgeCoverage,
    };
}

function formatInterval(i: Interval): string {
    return `${i.start.toFixed(0)}–${i.end.toFixed(0)}`;
}

function buildCombo(name: string, members: Array<{ slotId: string; range: number }>): ComboResult {
    const all: Interval[] = [];
    const memberIntervals: Array<{ slotId: string; intervals: Interval[] }> = [];
    for (const member of members) {
        const slot = SLOTS.find((s) => s.id === member.slotId);
        if (!slot) {
            throw new Error(`unknown slot ${member.slotId}`);
        }
        const coverage = coverageFor(slot, member.range);
        memberIntervals.push({ slotId: member.slotId, intervals: coverage.intervals });
        all.push(...coverage.intervals);
    }

    const union = mergeIntervals(all);
    const unionLength = intervalLength(union);
    const pairOverlaps: ComboResult['pairOverlaps'] = [];
    let overlapLength = 0;
    for (let i = 0; i < memberIntervals.length; i++) {
        for (let j = i + 1; j < memberIntervals.length; j++) {
            const overlap = intervalLength(intersectIntervals(memberIntervals[i].intervals, memberIntervals[j].intervals));
            pairOverlaps.push({ a: memberIntervals[i].slotId, b: memberIntervals[j].slotId, length: overlap });
            overlapLength += overlap;
        }
    }

    // 三塔以上时，两两重叠求和可能重复计数；这里同时给出精确的“至少两塔重叠”集合。
    const overlapUnion = mergeIntervals(
        pairOverlaps.flatMap((pair) => {
            const a = memberIntervals.find((m) => m.slotId === pair.a)!.intervals;
            const b = memberIntervals.find((m) => m.slotId === pair.b)!.intervals;
            return intersectIntervals(a, b);
        }),
    );
    const exactOverlapLength = intervalLength(overlapUnion);

    return {
        name,
        members,
        union,
        unionLength,
        overlapLength: exactOverlapLength,
        overlapRatioOfUnion: unionLength > 0 ? exactOverlapLength / unionLength : 0,
        overlapRatioOfPath: exactOverlapLength / TOTAL_LENGTH,
        uncovered: complementIntervals(union),
        uncoveredLength: TOTAL_LENGTH - unionLength,
        pairOverlaps,
    };
}

function printPath(): void {
    console.log('# 路径段');
    for (const s of SEGMENTS) {
        console.log(
            `${s.label}: (${s.a.x},${s.a.y})→(${s.b.x},${s.b.y}) ` +
            `len=${s.length.toFixed(0)} s=[${s.start.toFixed(0)},${s.end.toFixed(0)}]`,
        );
    }
    console.log(`TOTAL=${TOTAL_LENGTH.toFixed(0)}`);
    console.log(`roadHalf=${ROAD_OUTER_HALF_WIDTH}, towerBase=${TOWER_BASE_RADIUS}, spriteHalf=${TOWER_SPRITE_HALF}`);
}

function printSlots(): void {
    console.log('\n# 候选槽位');
    for (const s of SLOTS) {
        console.log(
            `${s.id} ${s.label}: (${s.x},${s.y}) ${s.role} nearest=${s.nearestSegment} d=${s.nearestDistance} ` +
            `roadClearance=${s.clearanceToRoadOuter} canvas=${s.withinCanvas}`,
        );
    }
}

function printAsciiMap(): void {
    const cols = 96;
    const rows = 32;
    const x0 = -480;
    const yTop = 310;
    const dx = 10;
    const dy = 20;
    const lines: string[] = [];

    for (let row = 0; row < rows; row++) {
        const y = yTop - row * dy;
        let line = '';
        for (let col = 0; col < cols; col++) {
            const x = x0 + col * dx;
            const slot = SLOTS.find((s) => Math.hypot(s.x - x, s.y - y) < 18);
            if (slot) {
                line += slot.id[0];
                continue;
            }
            let onPath = false;
            for (const segment of SEGMENTS) {
                if (pointSegmentDistance({ x, y }, segment.a, segment.b).distance <= 10) {
                    onPath = true;
                    break;
                }
            }
            line += onPath ? '─' : ' ';
        }
        lines.push(line.replace(/\s+$/, ''));
    }

    console.log('\n# ASCII 路径示意（每字符约 10×20px；E/M/B/C 为候选槽位）');
    console.log(lines.join('\n'));
}

function printRangeSweep(): void {
    const ranges = [120, 130, 140, 150, 160, 170, 180, 190];
    console.log('\n# 射程扫描（中心索敌区间）');
    for (const range of ranges) {
        console.log(`\n## R=${range}`);
        for (const slot of SLOTS) {
            const result = analyzeSlot(slot, range);
            const seg = SEGMENTS.map((s) => `${s.label}:${(result.bySegment[s.label] ?? 0).toFixed(0)}`).join(' ');
            console.log(
                `${slot.id} len=${result.coveredLength.toFixed(1)} ` +
                `intervals=[${result.intervals.map(formatInterval).join(', ')}] ${seg}`,
            );
        }
    }
}

function printEnemyDwell(): void {
    console.log('\n# 推荐射程下敌人驻留时间');
    const recommended: Record<string, number> = { E1: 130, M1: 120, B1: 130, C1: 170, E2: 140, M2: 120 };
    for (const slot of SLOTS) {
        const result = analyzeSlot(slot, recommended[slot.id]);
        console.log(`\n${slot.id} R=${result.range}, covered=${result.coveredLength.toFixed(1)}`);
        for (const type of ENEMY_TYPES) {
            const e = result.edgeCoverage[type];
            console.log(
                `  ${type}: r=${GameConfig.enemies[type].radius} speed=${GameConfig.enemies[type].speed} ` +
                `centerLen=${result.coveredLength.toFixed(1)} dwell=${e.dwellSec.toFixed(2)}s ` +
                `contactLen(R+r+5)=${e.length.toFixed(1)} contactReach=${e.reach.toFixed(1)}`,
            );
        }
    }
}

function printCombos(): void {
    const combos: ComboResult[] = [
        buildCombo('入口+中段+内角', [
            { slotId: 'E1', range: 130 },
            { slotId: 'M1', range: 120 },
            { slotId: 'C1', range: 170 },
        ]),
        buildCombo('入口+内角+终点', [
            { slotId: 'E1', range: 130 },
            { slotId: 'C1', range: 170 },
            { slotId: 'E2', range: 140 },
        ]),
        buildCombo('中段+内角+终点', [
            { slotId: 'M1', range: 120 },
            { slotId: 'C1', range: 170 },
            { slotId: 'E2', range: 140 },
        ]),
        buildCombo('入口+右下转角+内角', [
            { slotId: 'E1', range: 130 },
            { slotId: 'B1', range: 130 },
            { slotId: 'C1', range: 170 },
        ]),
        buildCombo('两塔：入口+内角', [
            { slotId: 'E1', range: 130 },
            { slotId: 'C1', range: 170 },
        ]),
        buildCombo('两塔：内角+终点', [
            { slotId: 'C1', range: 170 },
            { slotId: 'E2', range: 140 },
        ]),
        buildCombo('三塔全下横段（反例）', [
            { slotId: 'M1', range: 140 },
            { slotId: 'C1', range: 140 },
            { slotId: 'E2', range: 140 },
        ]),
        buildCombo('六槽位物理候选', [
            { slotId: 'E1', range: 130 },
            { slotId: 'M1', range: 120 },
            { slotId: 'M2', range: 120 },
            { slotId: 'B1', range: 130 },
            { slotId: 'C1', range: 170 },
            { slotId: 'E2', range: 140 },
        ]),
    ];

    console.log('\n# 组合覆盖');
    for (const combo of combos) {
        console.log(`\n## ${combo.name}`);
        console.log(`union=${combo.unionLength.toFixed(1)} (${(100 * combo.unionLength / TOTAL_LENGTH).toFixed(1)}%)`);
        console.log(`overlap=${combo.overlapLength.toFixed(1)} unionRatio=${(100 * combo.overlapRatioOfUnion).toFixed(1)}% pathRatio=${(100 * combo.overlapRatioOfPath).toFixed(1)}%`);
        console.log(`unionIntervals=[${combo.union.map(formatInterval).join(', ')}]`);
        console.log(`uncovered=${combo.uncoveredLength.toFixed(1)} intervals=[${combo.uncovered.map(formatInterval).join(', ')}]`);
        for (const pair of combo.pairOverlaps) {
            console.log(`pair ${pair.a}-${pair.b}: ${pair.length.toFixed(1)}`);
        }
    }
}

function validateGeometry(): void {
    assert.deepEqual(SEGMENTS.map((s) => Math.round(s.length)), [340, 430, 200, 430]);
    assert.equal(Math.round(TOTAL_LENGTH), 1400);

    for (const slot of SLOTS) {
        assert.ok(slot.nearestDistance >= 95, `${slot.id} 与道路中心线距离不足 95px`);
        assert.ok(slot.x - TOWER_SPRITE_HALF >= -DEFAULT_BATTLEFIELD.width / 2);
        assert.ok(slot.x + TOWER_SPRITE_HALF <= DEFAULT_BATTLEFIELD.width / 2);
        assert.ok(slot.y - TOWER_SPRITE_HALF >= -DEFAULT_BATTLEFIELD.height / 2);
        assert.ok(slot.y + TOWER_SPRITE_HALF <= DEFAULT_BATTLEFIELD.height / 2);
    }

    const c1 = analyzeSlot(SLOTS.find((s) => s.id === 'C1')!, 170);
    assert.equal(c1.bySegment.S3, 200);
    assert.ok(c1.bySegment.S4 >= 230);

    const e2 = analyzeSlot(SLOTS.find((s) => s.id === 'E2')!, 140);
    assert.ok(e2.intervals.some((i) => Math.abs(i.end - TOTAL_LENGTH) < 1));

    console.log('# 几何断言：通过（四段长度、槽位净距、画布边界、C1/E2 关键覆盖）');
}

validateGeometry();
printPath();
printSlots();
printAsciiMap();
printRangeSweep();
printEnemyDwell();
printCombos();
