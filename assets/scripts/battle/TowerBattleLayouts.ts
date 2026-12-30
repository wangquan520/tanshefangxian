/**
 * v2 第二阶段 B 的固定几何布局。
 *
 * 坐标来自战场几何分析报告；这些是实验候选位，不是最终美术落点或平衡结论。
 * 本轮不修改道路、敌人路径、画布或正式炮塔位置。
 */

import type { V2TowerDeployment } from './TowerCombatSystem';

export type V2ExperimentLayoutId = 'A' | 'B' | 'C' | 'D';

export interface V2ExperimentLayout {
    id: V2ExperimentLayoutId;
    label: string;
    description: string;
    deployments: V2TowerDeployment[];
}

function rapid(towerId: string, slotId: string, x: number, y: number): V2TowerDeployment {
    return {
        towerId,
        typeId: 'rapid',
        level: 1,
        slotId,
        x,
        y,
        range: 130,
    };
}

function heavyC1(towerId: string, slotId: string): V2TowerDeployment {
    return {
        towerId,
        typeId: 'heavy',
        level: 1,
        slotId,
        x: -100,
        y: -190,
        range: 170,
    };
}

export const V2_TOWER_EXPERIMENT_LAYOUTS: Record<V2ExperimentLayoutId, V2ExperimentLayout> = {
    A: {
        id: 'A',
        label: 'E1 + C1 + E2',
        description: '入口侧 E1、S3/S4 内角 C1、终点前 E2。',
        deployments: [
            rapid('v2-A-slot-1', 'slot-1', 330, 72),
            heavyC1('v2-A-slot-2', 'slot-2'),
            rapid('v2-A-slot-3', 'slot-3', -332, -190),
        ],
    },
    B: {
        id: 'B',
        label: 'M1 + C1 + E2',
        description: 'S2 中段 M1、S3/S4 内角 C1、终点前 E2。',
        deployments: [
            rapid('v2-B-slot-1', 'slot-1', 215, 10),
            heavyC1('v2-B-slot-2', 'slot-2'),
            rapid('v2-B-slot-3', 'slot-3', -332, -190),
        ],
    },
    C: {
        id: 'C',
        label: 'E1 + C1',
        description: '入口侧 E1 与内角 C1 的两座炮塔组合。',
        deployments: [
            rapid('v2-C-slot-1', 'slot-1', 330, 72),
            heavyC1('v2-C-slot-2', 'slot-2'),
        ],
    },
    D: {
        id: 'D',
        label: 'C1 + E2',
        description: '内角 C1 与终点前 E2 的两座炮塔组合。',
        deployments: [
            heavyC1('v2-D-slot-2', 'slot-2'),
            rapid('v2-D-slot-3', 'slot-3', -332, -190),
        ],
    },
};

export const V2_EXPERIMENT_SEED = 20261229;
export const V2_EXPERIMENT_LEVEL = 1;
export const V2_EXPERIMENT_DT = 0.05;
export const V2_EXPERIMENT_MAX_SIM_SEC = 900;
