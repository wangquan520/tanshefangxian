/**
 * G4 自动模拟场景定义（只使用真实 V2BattleController / V2BattleConfig 领域层，不写简化战斗）。
 *
 * 场景 = 关卡 id × 随机种子 × 构筑策略 × 玩法策略。
 * 策略只决定「如何招募/部署/合成/何时开始波次」，伤害/移动/碰撞/波次/结算全部走正式控制器。
 */

export type V2BuildStrategy = 'rapid' | 'heavy' | 'mixed';

export type V2PlayStyle = 'normal' | 'lazy';

export interface V2SimulationScenario {
    levelId: string;
    seed: number;
    build: V2BuildStrategy;
    playStyle: V2PlayStyle;
}

export const V2_SIM_LEVEL_IDS = ['level-01', 'level-02', 'level-03', 'level-04', 'level-05', 'level-06'] as const;
export const V2_SIM_SEED_COUNT = 50;
export const V2_SIM_BUILD_STRATEGIES: readonly V2BuildStrategy[] = ['rapid', 'heavy', 'mixed'];
export const V2_SIM_PLAY_STYLES: readonly V2PlayStyle[] = ['normal'];

/** 生成 6 × 50 × 3 = 900 组基础场景（种子 = 20261230 + index，可复现） */
export function buildV2SimulationScenarios(seedBase = 20261230): V2SimulationScenario[] {
    const out: V2SimulationScenario[] = [];
    for (const levelId of V2_SIM_LEVEL_IDS) {
        for (let s = 0; s < V2_SIM_SEED_COUNT; s += 1) {
            for (const build of V2_SIM_BUILD_STRATEGIES) {
                out.push({
                    levelId,
                    seed: seedBase + s * 31 + (s % 7) * 3,
                    build,
                    playStyle: 'normal',
                });
            }
        }
    }
    return out;
}
