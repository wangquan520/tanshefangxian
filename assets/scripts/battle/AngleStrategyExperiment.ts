/**
 * AngleStrategyExperiment —— 镜面角度、路径段策略和槽位切换的无头实验规则。
 *
 * 仅用于自动化实验。所有策略只能读取当前模拟时刻已经存在的敌人和历史波次统计，
 * 不读取未来生成时刻表，也不读取本局最终结果。
 *
 * 这不是正式玩法代码：正式游戏仍只有一个中央镜面，没有槽位切换、自动旋转或策略 AI。
 */

import type { BattleSimulation } from './BattleSimulation';
import type { BattleStatsCollector, PathSegmentId } from './BattleStats';
import { pathSegmentFromPathIndex } from './BattleStats';
import { computeSlotGeometry, type MirrorSlot } from './MirrorLayoutExperiment';
import type { SkillDef } from '../skill/SkillConfig';

export const ANGLE_SCAN_DEGREES: readonly number[] = [
    0, 15, 30, 45, 60, 75, 90, 105, 120, 135, 150, 165,
] as const;

export const SEGMENT_ORDER: readonly PathSegmentId[] = ['S1', 'S2', 'S3', 'S4'] as const;

/**
 * 基于真实路径折点和当前中央/左右槽位的预注册假设映射。
 * 角度不是最优解结论；扫描数据才用于评估。
 * S1=右侧竖段，S2=下方右横段，S3=中央竖段，S4=下方左横段。
 */
export const SEGMENT_TARGETS: Readonly<Record<PathSegmentId, { slotId: 'B' | 'C' | 'D'; angleDeg: number }>> = {
    S1: { slotId: 'D', angleDeg: 15 },
    S2: { slotId: 'D', angleDeg: 165 },
    S3: { slotId: 'C', angleDeg: 135 },
    S4: { slotId: 'B', angleDeg: 120 },
};

export type AngleStrategyId = 'fixed135' | 'periodic2s' | 'periodic4s' | 'segment';
export type SlotPolicyId = 'fixed' | 'wave' | 'battle';
export type SkillPolicyId = 'first-offered' | 'priority' | 'random';

export interface AngleStrategyConfig {
    id: AngleStrategyId;
    description: string;
    fixedAngleDeg?: number;
    periodSec?: number;
    sequenceDeg?: readonly number[];
    decisionIntervalSec: number;
    minAngleIntervalSec: number;
}

export interface SlotPolicyConfig {
    id: SlotPolicyId;
    description: string;
    /** 战斗中切换的操作锁定/耗时成本；wave 策略不使用该字段 */
    switchCostSec?: number;
    minSwitchIntervalSec?: number;
}

export interface ExperimentControlConfig {
    slotId: 'B' | 'C' | 'D';
    angleStrategy: AngleStrategyConfig;
    slotPolicy: SlotPolicyConfig;
    /** 每次战斗中槽位切换后，是否同时把角度对齐到路径段目标 */
    alignAngleOnSwitch: boolean;
}

export const PERIODIC_SEQUENCE = [105, 120, 135, 150, 165] as const;

export const ANGLE_STRATEGIES: Record<AngleStrategyId, AngleStrategyConfig> = {
    fixed135: {
        id: 'fixed135',
        description: '固定 135°，作为所有旋转策略的基准。',
        fixedAngleDeg: 135,
        decisionIntervalSec: 0.25,
        minAngleIntervalSec: 0.5,
    },
    periodic2s: {
        id: 'periodic2s',
        description: '每 2 秒按 105→120→135→150→165 循环；只在战斗时间推进时计时。',
        periodSec: 2,
        sequenceDeg: PERIODIC_SEQUENCE,
        decisionIntervalSec: 0.25,
        minAngleIntervalSec: 0.5,
    },
    periodic4s: {
        id: 'periodic4s',
        description: '每 4 秒按 105→120→135→150→165 循环；用于观察较慢旋转。',
        periodSec: 4,
        sequenceDeg: PERIODIC_SEQUENCE,
        decisionIntervalSec: 0.25,
        minAngleIntervalSec: 0.5,
    },
    segment: {
        id: 'segment',
        description: '每 0.25 秒读取当前存活敌人所在段，按最多敌人段选择预注册角度；最小角度变化间隔 0.5 秒。',
        decisionIntervalSec: 0.25,
        minAngleIntervalSec: 0.5,
    },
};

/** 固定技能优先级；只包含 v1 已实装且可能进入三选一的技能。 */
export const SKILL_PRIORITY: readonly string[] = [
    'split_bullet',
    'explosive_bullet',
    'chain_lightning',
    'pierce_bullet',
    'bounce_up',
    'reflect_damage',
    'strong_bullet',
    'crit_up',
    'multi_shot',
    'boomerang',
] as const;

export function quantizeToStep(angleDeg: number, stepDeg = 15): number {
    return Math.round(angleDeg / stepDeg) * stepDeg;
}

/** 统计当前存活敌人在四个路径段上的数量；只使用当前快照。 */
export function countAliveSegments(sim: BattleSimulation): Record<PathSegmentId, number> {
    const counts: Record<PathSegmentId, number> = { S1: 0, S2: 0, S3: 0, S4: 0 };
    for (const enemy of sim.getRenderState().enemies) {
        if (!enemy.alive) {
            continue;
        }
        counts[pathSegmentFromPathIndex(enemy.pathIndex)]++;
    }
    return counts;
}

/** 平局时按 S3、S2、S4、S1 的固定顺序选择，保证可复现。 */
export function dominantSegment(counts: Record<PathSegmentId, number>): PathSegmentId | null {
    let best: PathSegmentId | null = null;
    let bestCount = 0;
    for (const segment of SEGMENT_ORDER) {
        if (counts[segment] > bestCount) {
            best = segment;
            bestCount = counts[segment];
        }
    }
    return best;
}

/** 取已完成波次中击杀最多的路径段；没有历史波次时返回 S3（中央初始覆盖假设）。 */
export function dominantSegmentFromWaves(
    collector: BattleStatsCollector,
): PathSegmentId {
    const waves = collector.stats.waves;
    if (waves.length === 0) {
        return 'S3';
    }
    const totals: Record<PathSegmentId, number> = { S1: 0, S2: 0, S3: 0, S4: 0 };
    for (const wave of waves) {
        for (const segment of SEGMENT_ORDER) {
            totals[segment] += wave.segmentKills[segment]?.kills ?? 0;
        }
    }
    return dominantSegment(totals) ?? 'S3';
}

export function chooseSkill(
    choices: readonly SkillDef[],
    policy: SkillPolicyId,
    random: () => number,
): SkillDef | null {
    if (choices.length === 0) {
        return null;
    }
    if (policy === 'first-offered') {
        return choices[0];
    }
    if (policy === 'priority') {
        for (const id of SKILL_PRIORITY) {
            const found = choices.find((skill) => skill.id === id);
            if (found) {
                return found;
            }
        }
        return choices[0];
    }
    const index = Math.min(choices.length - 1, Math.floor(random() * choices.length));
    return choices[index];
}

export interface ControllerTickResult {
    angleChanged: boolean;
    slotChanged: boolean;
    reason: string;
}

/**
 * 单局实验控制器。
 * 每帧在 sim.update(dt) 前调用；技能选择阶段由 runner 单独处理，不推进旋转计时。
 */
export class ExperimentController {
    private currentSlotId: 'B' | 'C' | 'D';
    private currentAngleDeg: number;
    private lastAngleDecisionTime = 0;
    private lastAngleAppliedTime = -Infinity;
    private lastSlotSwitchTime = -Infinity;
    private lockUntilTime = -Infinity;
    private lastWaveApplied = 0;
    private periodicIndex = 0;

    constructor(
        private readonly sim: BattleSimulation,
        private readonly collector: BattleStatsCollector,
        private readonly slots: readonly MirrorSlot[],
        private readonly config: ExperimentControlConfig,
    ) {
        this.currentSlotId = config.slotId;
        this.currentAngleDeg = config.angleStrategy.fixedAngleDeg ?? 135;
    }

    get slotId(): 'B' | 'C' | 'D' {
        return this.currentSlotId;
    }

    get angleDeg(): number {
        return this.currentAngleDeg;
    }

    /** 波次开始时应用一次波间槽位策略。 */
    applyWaveStart(): ControllerTickResult {
        const wave = this.sim.waveIndex;
        if (wave === this.lastWaveApplied) {
            return { angleChanged: false, slotChanged: false, reason: 'same-wave' };
        }
        this.lastWaveApplied = wave;

        if (this.config.slotPolicy.id !== 'wave') {
            return { angleChanged: false, slotChanged: false, reason: 'wave-start-ignored' };
        }

        const segment = dominantSegmentFromWaves(this.collector);
        const target = SEGMENT_TARGETS[segment];
        return this.applyTarget(target.slotId, target.angleDeg, `wave-${wave}-dominant-${segment}`, 0);
    }

    tick(): ControllerTickResult {
        if (this.sim.phase === 'won' || this.sim.phase === 'lost' || this.sim.phase === 'skill_select') {
            return { angleChanged: false, slotChanged: false, reason: 'inactive-phase' };
        }

        const now = this.sim.getBattleTime();
        if (now < this.lockUntilTime) {
            return { angleChanged: false, slotChanged: false, reason: 'switch-locked' };
        }

        const strategy = this.config.angleStrategy;
        let targetAngle: number | null = null;
        let reason = '';
        let targetSlot = this.currentSlotId;

        if (strategy.id === 'fixed135') {
            targetAngle = strategy.fixedAngleDeg ?? 135;
            reason = 'fixed-angle';
        } else if (strategy.id === 'periodic2s' || strategy.id === 'periodic4s') {
            const period = strategy.periodSec ?? 3;
            if (now - this.lastAngleDecisionTime >= period - 1e-9) {
                const sequence = strategy.sequenceDeg ?? PERIODIC_SEQUENCE;
                targetAngle = sequence[this.periodicIndex % sequence.length];
                this.periodicIndex++;
                this.lastAngleDecisionTime = now;
                reason = `periodic-${period}s`;
            }
        } else if (strategy.id === 'segment') {
            if (now - this.lastAngleDecisionTime >= strategy.decisionIntervalSec - 1e-9) {
                this.lastAngleDecisionTime = now;
                const counts = countAliveSegments(this.sim);
                const segment = dominantSegment(counts);
                if (segment) {
                    targetAngle = SEGMENT_TARGETS[segment].angleDeg;
                    reason = `live-segment-${segment}`;
                    if (this.config.slotPolicy.id === 'battle') {
                        targetSlot = SEGMENT_TARGETS[segment].slotId;
                    }
                }
            }
        }

        if (targetAngle === null) {
            return { angleChanged: false, slotChanged: false, reason: 'no-due-decision' };
        }

        // 段策略保留独立的 0.5s 最小实际旋转间隔；周期策略的间隔已由 period 控制。
        if (
            targetAngle !== this.currentAngleDeg &&
            strategy.id === 'segment' &&
            now - this.lastAngleAppliedTime < strategy.minAngleIntervalSec - 1e-9
        ) {
            return { angleChanged: false, slotChanged: false, reason: 'angle-min-interval' };
        }

        if (this.config.slotPolicy.id === 'battle') {
            const minSwitch = this.config.slotPolicy.minSwitchIntervalSec ?? 2;
            if (targetSlot !== this.currentSlotId && now - this.lastSlotSwitchTime < minSwitch - 1e-9) {
                targetSlot = this.currentSlotId;
            }
        }

        return this.applyTarget(
            targetSlot,
            quantizeToStep(targetAngle),
            reason,
            this.config.slotPolicy.id === 'battle' ? this.config.slotPolicy.switchCostSec ?? 0 : 0,
        );
    }

    private applyTarget(
        slotId: 'B' | 'C' | 'D',
        angleDeg: number,
        reason: string,
        switchCostSec: number,
    ): ControllerTickResult {
        const slot = this.slots.find((item) => item.id === slotId);
        if (!slot) {
            throw new Error(`unknown experiment slot: ${slotId}`);
        }

        const angleChanged = angleDeg !== this.currentAngleDeg;
        const slotChanged = slotId !== this.currentSlotId;
        if (!angleChanged && !slotChanged) {
            return { angleChanged: false, slotChanged: false, reason: 'no-change' };
        }

        const now = this.sim.getBattleTime();
        const activeBullets = this.sim.getActiveBulletCount();

        if (angleChanged) {
            this.sim.setMirrorAngle(angleDeg);
            this.lastAngleAppliedTime = now;
            this.collector.recordControlEvent({
                time: now,
                type: 'angle',
                fromAngleDeg: this.currentAngleDeg,
                toAngleDeg: angleDeg,
                reason,
            });
            this.currentAngleDeg = angleDeg;
        }

        if (slotChanged) {
            this.sim.setExperimentalMirrorPosition(slot.x, slot.y, angleDeg);
            this.collector.recordControlEvent({
                time: now,
                type: 'slot_switch',
                fromSlot: this.currentSlotId,
                toSlot: slotId,
                fromAngleDeg: angleChanged ? undefined : this.currentAngleDeg,
                toAngleDeg: angleDeg,
                reason,
                costSec: switchCostSec,
                activeBulletsAtSwitch: activeBullets,
            });
            this.currentSlotId = slotId;
            this.lastSlotSwitchTime = now;
            if (switchCostSec > 0) {
                this.lockUntilTime = now + switchCostSec;
            }
        } else if (angleChanged && switchCostSec > 0) {
            // 实验成本档位仅用于槽位移动；纯旋转仍使用最小旋转间隔，不额外伪造移动耗时。
            this.lockUntilTime = Math.max(this.lockUntilTime, now);
        }

        return { angleChanged, slotChanged, reason };
    }
}

export function createExperimentSlots(): MirrorSlot[] {
    const geometry = computeSlotGeometry();
    const spacing = geometry.spacing;
    const y = 0;
    return [
        { id: 'B', label: '左槽', x: -spacing, y, angleDeg: 135, isCurrentDefault: false },
        { id: 'C', label: '中央槽', x: 0, y, angleDeg: 135, isCurrentDefault: true },
        { id: 'D', label: '右槽', x: spacing, y, angleDeg: 135, isCurrentDefault: false },
    ];
}
