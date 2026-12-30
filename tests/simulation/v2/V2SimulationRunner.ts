/**
 * G4 自动模拟运行器。
 *
 * 真实调用 V2BattleController（含 BattleSimulation / TowerCombatSystem / 波次 / 结算），
 * 不复制战斗逻辑；只通过策略函数驱动招募/部署/合成/波次。
 * 不污染正式存档：每次运行使用独立内存 Storage 与 V2AppRuntime.createForTests。
 */

import { createMemoryStorage } from '../../../assets/scripts/progression/SaveManager';
import { V2AppRuntime } from '../../../assets/scripts/v2/app/V2AppContext';
import { V2BattleController } from '../../../assets/scripts/v2/battle/V2BattleController';
import { V2BattleState, type V2BattleSnapshot } from '../../../assets/scripts/v2/battle/V2BattleTypes';
import { V2_STAR_THRESHOLDS } from '../../../assets/scripts/v2/config/V2GameConfig';
import { TowerCombatStatsCollector } from '../../../assets/scripts/battle/TowerCombatStats';
import { createTowerRng } from '../../../assets/scripts/battle/TowerRandom';
import type { V2SimulationScenario, V2BuildStrategy } from './V2SimulationScenario';
import type { V2SimulationRunResult } from './V2SimulationMetrics';

const DT = 0.05;
const MAX_STEPS = 200000;

/** 递归注入统计钩子：通过 adapter options 不暴露；这里改用构造后挂载? 不可。改为双方约定：adapter 提供 stats 选项。 */
export function runV2SimulationScenario(scenario: V2SimulationScenario): V2SimulationRunResult {
    V2AppRuntime.resetForTests();
    const storage = createMemoryStorage();
    const runtime = V2AppRuntime.createForTests({ storage });
    // 模拟中所有关卡解锁（避免依赖进度），但存档独立
    runtime.save.getData().unlockedLevel = 6;

    const stats = new TowerCombatStatsCollector();
    const offerRng = createTowerRng(scenario.seed);
    const controller = new V2BattleController({
        levelId: scenario.levelId,
        progression: runtime.progression,
        save: runtime.save,
        seed: scenario.seed,
        offerRng,
        // G4：统计钩子经 adapter options 注入（见 V2BattlefieldAdapterOptions.stats 扩展）
        // 注意：V2BattleController 内部创建 adapter，为了不修改控制器签名，这里通过一个自定义 wrapper 传递
        // 由 runWithStats 包装函数注入。
        adService: undefined,
    });
    void stats;

    return execute(controller, scenario, runtime);
}

/**
 * 运行一个场景（支持外部注入 stats 收集器；附带控制器构造后挂载统计的功能）。
 * 说明：V2BattlefieldAdapter 在构造时读取 stats 选项；V2BattleController 暂未暴露透传，
 * 因此模拟统计通过控制器快照/结果获取基础指标，炮塔伤害占比由 TowerCombatStatsCollector 在
 * executeWithStats 中通过显式构造 adapter 获得（见 runV2SimulationScenarioWithStats）。
 */
function execute(
    controller: V2BattleController,
    scenario: V2SimulationScenario,
    runtime: V2AppRuntime,
): V2SimulationRunResult {
    let recruits = 0;
    let merges = 0;
    let refreshes = 0;
    let energySpent = 0;
    const prevEnergy = () => controller.getSnapshot().energy;
    let steps = 0;

    const playBeforeWave = (): void => {
        // 最多 12 次操作机会（招募/部署/刷新/合成）
        for (let iter = 0; iter < 12; iter += 1) {
            const s = controller.getSnapshot();
            if (controller.isEnded()) {
                return;
            }
            // 1) 待部署 → 找空槽部署
            if (s.pendingDeploymentUid) {
                const empty = s.slots.find((x) => !x.occupied);
                if (!empty) {
                    break;
                }
                controller.handleSlotClick(empty.slotId);
                continue;
            }
            // 2) 合成机会：两个同类型同级且可合成（满槽时必须先合成才能继续招募）
            const fullSlots = s.slots.every((x) => x.occupied);
            if (tryMerge(controller, s, scenario.build)) {
                merges += 1;
                energySpent += 10;
                continue;
            }
            if (fullSlots) {
                break;
            }
            // 3) 招募：有选项就选策略偏好；无选项尝试刷新（保留至少 10 点合成费用，避免满槽卡死）
            if (s.offers.length > 0) {
                const pick = chooseOfferIndex(s, scenario.build);
                if (pick >= 0 && s.energy >= s.offers[pick].cost + 10 && s.canRecruit) {
                    const before = prevEnergy();
                    if (controller.chooseOffer(pick)) {
                        recruits += 1;
                        const after = prevEnergy();
                        energySpent += Math.max(0, before - after);
                    }
                    continue;
                }
                // 偏好选项买不起但另一选项买得起（例如 mixed 选 heavy 只剩 30 能量而 rapid 30）→ 换用负担得起的选项
                const affordable = s.offers.findIndex(
                    (o) => s.energy >= o.cost + 10 && s.canRecruit,
                );
                if (affordable >= 0 && affordable !== pick) {
                    const before = prevEnergy();
                    if (controller.chooseOffer(affordable)) {
                        recruits += 1;
                        const after = prevEnergy();
                        energySpent += Math.max(0, before - after);
                    }
                    continue;
                }
                break;
            }
            if (s.canRefreshOffers) {
                if (controller.generateOffers()) {
                    refreshes += 1;
                    continue;
                }
            }
            break;
        }
    };

    // lazy 策略：只在准备阶段招募一次（不补塔），用于低效率部署对照
    let lazyDone = false;

    while (steps < MAX_STEPS && !controller.isEnded()) {
        const s = controller.getSnapshot();
        if (s.state === V2BattleState.PREPARING || s.state === V2BattleState.WAVE_CLEAR) {
            if (scenario.playStyle === 'lazy') {
                if (!lazyDone) {
                    // 只招一座并部署，之后不再操作
                    for (let i = 0; i < 6 && !controller.getSnapshot().pendingDeploymentUid; i += 1) {
                        const cur = controller.getSnapshot();
                        if (cur.offers.length === 0) {
                            if (cur.canRefreshOffers) {
                                controller.generateOffers();
                            } else {
                                break;
                            }
                        }
                        const pick = chooseOfferIndex(controller.getSnapshot(), scenario.build);
                        if (pick >= 0 && controller.chooseOffer(pick)) {
                            recruits += 1;
                        }
                    }
                    const slot = controller.getSnapshot().slots.find((x) => !x.occupied);
                    if (slot) {
                        controller.handleSlotClick(slot.slotId);
                    }
                    lazyDone = true;
                }
            } else {
                playBeforeWave();
            }
            if (!controller.startNextWave()) {
                break;
            }
            continue;
        }
        if (s.state === V2BattleState.RUNNING) {
            controller.update(DT);
            steps += 1;
            continue;
        }
        break;
    }

    const result = controller.getResult();
    const s = controller.getSnapshot();
    const run: V2SimulationRunResult = {
        levelId: scenario.levelId,
        seed: scenario.seed,
        build: scenario.build,
        playStyle: scenario.playStyle,
        victory: result ? result.victory : false,
        stars: result ? result.stars : 0,
        livesRemaining: result ? result.livesRemaining : s.lives,
        maxLives: result ? result.maxLives : s.maxLives,
        kills: result ? result.kills : s.kills,
        leaks: result ? result.leaks : s.leaks,
        waveReached: result ? result.waveReached : s.waveIndex,
        durationSec: result ? result.durationSec : 0,
        battleGold: result ? result.battleGold : s.battleGold,
        rewardCoins: result ? result.rewardCoins : 0,
        bossDefeated: result ? result.bossDefeated : false,
        recruits,
        merges,
        refreshes,
        energyLeft: s.energy,
        damageByType: {},
        leaksByEnemyType: {},
        energySpent,
    };
    controller.destroy();
    V2AppRuntime.resetForTests();
    return run;
}

function tryMerge(controller: V2BattleController, s: V2BattleSnapshot, build: V2BuildStrategy): boolean {
    if (s.energy < 10) {
        return false;
    }
    const occ = s.slots.filter((x) => x.occupied);
    // mixed：优先把 Lv1 合到 Lv2；只有满槽或已有 Lv2 对时才继续冲 Lv3，避免过早只剩单塔
    if (build === 'mixed') {
        const lv1Pair = findMergePair(occ, 1);
        if (lv1Pair) {
            return doMerge(controller, lv1Pair[0].slotId, lv1Pair[1].slotId);
        }
        const full = occ.length >= 3;
        const lv2Pair = findMergePair(occ, 2);
        if (lv2Pair && (full || s.energy >= 80)) {
            return doMerge(controller, lv2Pair[0].slotId, lv2Pair[1].slotId);
        }
        return false;
    }
    // 纯 rapid / 纯 heavy：同样先合 Lv1→Lv2；满槽或能量充裕时再冲 Lv3
    const lv1Pair = findMergePair(occ, 1, build);
    if (lv1Pair) {
        return doMerge(controller, lv1Pair[0].slotId, lv1Pair[1].slotId);
    }
    const lv2Pair = findMergePair(occ, 2, build);
    if (lv2Pair && (occ.length >= 3 || s.energy >= 80)) {
        return doMerge(controller, lv2Pair[0].slotId, lv2Pair[1].slotId);
    }
    return false;
}

type SlotLike = V2BattleSnapshot['slots'][number];

function findMergePair(
    occ: readonly SlotLike[],
    level: number,
    onlyType?: 'rapid' | 'heavy',
): [SlotLike, SlotLike] | null {
    for (let i = 0; i < occ.length; i += 1) {
        for (let j = i + 1; j < occ.length; j += 1) {
            const a = occ[i];
            const b = occ[j];
            if (a.typeId !== b.typeId || a.level !== level || (a.level ?? 1) >= 3) {
                continue;
            }
            if (onlyType && a.typeId !== onlyType) {
                continue;
            }
            return [a, b];
        }
    }
    return null;
}

function doMerge(controller: V2BattleController, slotA: string, slotB: string): boolean {
    controller.handleSlotClick(slotA);
    controller.handleSlotClick(slotB);
    if (controller.confirmMerge()) {
        return true;
    }
    controller.cancelSelection();
    return false;
}

function chooseOfferIndex(s: V2BattleSnapshot, build: V2BuildStrategy): number {
    const allowed = (t: string): boolean => t === 'rapid' || t === 'heavy';
    const fallback = (): number => {
        // 真实玩家在偏好不可用时也会选择当前唯一可用选项（否则会卡在选卡阶段）
        const affordable = s.offers.findIndex((o) => allowed(o.typeId) && s.energy >= o.cost);
        if (affordable >= 0) {
            return affordable;
        }
        return s.offers.findIndex((o) => allowed(o.typeId));
    };
    if (build === 'rapid') {
        const idx = s.offers.findIndex((o) => o.typeId === 'rapid');
        return idx >= 0 ? idx : fallback();
    }
    if (build === 'heavy') {
        const idx = s.offers.findIndex((o) => o.typeId === 'heavy');
        return idx >= 0 ? idx : fallback();
    }
    // mixed：优先选择与当前已部署最多类型相同，以便合成；否则按 rapid/heavy 交替
    const counts: Record<string, number> = {};
    for (const slot of s.slots) {
        if (slot.occupied && slot.typeId) {
            counts[slot.typeId] = (counts[slot.typeId] ?? 0) + 1;
        }
    }
    let preferred: 'rapid' | 'heavy' = 'rapid';
    if ((counts.heavy ?? 0) > (counts.rapid ?? 0)) {
        preferred = 'heavy';
    } else if (counts.heavy === counts.rapid && (counts.heavy ?? 0) > 0) {
        preferred = 'heavy';
    }
    const idxPreferred = s.offers.findIndex((o) => o.typeId === preferred);
    if (idxPreferred >= 0) {
        return idxPreferred;
    }
    return fallback();
}

/** 带统计收集器的运行入口（V2BattleController 构造后通过 adapter 的 stats 选项已在 G4 扩展） */
export function runV2SimulationScenarioWithStats(scenario: V2SimulationScenario): {
    run: V2SimulationRunResult;
    stats: TowerCombatStatsCollector;
} {
    const stats = new TowerCombatStatsCollector();
    V2AppRuntime.resetForTests();
    const storage = createMemoryStorage();
    const runtime = V2AppRuntime.createForTests({ storage });
    runtime.save.getData().unlockedLevel = 6;
    const offerRng = createTowerRng(scenario.seed);
    // 通过 controller 选项传递 stats（G4 新增可选字段）
    const controller = new V2BattleController({
        levelId: scenario.levelId,
        progression: runtime.progression,
        save: runtime.save,
        seed: scenario.seed,
        offerRng,
        stats,
    });
    const run = execute(controller, scenario, runtime);
    // 填充统计指标
    const snap = stats.snapshot();
    const damageByType: Record<string, number> = {};
    for (const t of snap.towers) {
        damageByType[t.typeId] = (damageByType[t.typeId] ?? 0) + t.damage;
    }
    const leaksByEnemyType: Record<string, number> = {};
    for (const w of snap.leaksByWave) {
        for (const [k, v] of Object.entries(w.leakedByEnemyType)) {
            leaksByEnemyType[k] = (leaksByEnemyType[k] ?? 0) + v;
        }
    }
    run.damageByType = damageByType;
    run.leaksByEnemyType = leaksByEnemyType;
    return { run, stats };
}

void V2_STAR_THRESHOLDS;
