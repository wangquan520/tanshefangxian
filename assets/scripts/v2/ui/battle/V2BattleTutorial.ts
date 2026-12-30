/**
 * V2BattleTutorial —— G4 第一关轻量交互式引导。
 *
 * 顺序：提示招募 → 提示部署 → 提示开始第一波 → 提示战斗中可以继续招募 → 提示合成 → 完成。
 * 只显示提示条与「跳过引导」按钮（不遮挡核心战场，不拦截战斗操作）；
 * 引导状态写入 v2 存档 tutorialDone，第二次进入第一关不重复强制教学。
 */

import type { Node } from 'cc';
import { createLabel, createUINode } from '../../../ui/uiWidgets';
import { addArtSprite } from '../../../ui/ArtSprites';
import type { V2BattleSnapshot } from '../../battle/V2BattleTypes';
import type { V2SaveAdapter } from '../../adapters/V2SaveAdapter';
import { V2Button } from '../common/V2Button';

export type V2TutorialStepId = 'recruit' | 'deploy' | 'start-wave' | 'keep-recruit' | 'merge' | 'done';

export interface V2TutorialStep {
    id: V2TutorialStepId;
    text: string;
}

export const V2_TUTORIAL_STEPS: readonly V2TutorialStep[] = Object.freeze([
    { id: 'recruit', text: '引导 1/5：点击右侧招募卡片，招募一座炮塔' },
    { id: 'deploy', text: '引导 2/5：点击战场上的空槽位，把炮塔部署上去' },
    { id: 'start-wave', text: '引导 3/5：点击「开始第一波」，炮塔会自动攻击射程内的敌人' },
    { id: 'keep-recruit', text: '引导 4/5：波次间隙可以继续招募，部署更多炮塔' },
    { id: 'merge', text: '引导 5/5：选中两座同类型、同等级的炮塔，再点「确认合成」升级' },
    { id: 'done', text: '' },
]);

export interface V2BattleTutorialOptions {
    parent: Node;
    save: V2SaveAdapter;
    levelId: string;
    onSound?: (event: string) => void;
}

export class V2BattleTutorial {
    readonly node: Node;
    private readonly stepLabel: ReturnType<typeof createLabel>;
    private readonly skipButton: V2Button;
    private readonly save: V2SaveAdapter;
    private readonly active: boolean;
    private stepIndex = 0;
    private finished = false;
    private recruited = false;
    private merged = false;
    private lastDeployed = 0;

    constructor(options: V2BattleTutorialOptions) {
        this.save = options.save;
        const enabled = options.levelId === 'level-01' && this.save.getData().tutorialDone !== true;
        this.active = enabled;
        this.node = addTutorialRoot(options.parent, enabled);

        addArtSprite(this.node, 'TutorialBubbleArt', 'textures/ui/tutorial/speech_bubble', {
            width: 560,
            height: 58,
            cover: false,
            behindChildren: true,
            opacity: 230,
        });
        this.stepLabel = createLabel('V2TutorialStep', this.node, '', 16, '#fde68a', 420, 30, -60, 0, true);
        this.skipButton = new V2Button({
            name: 'V2TutorialSkip',
            parent: this.node,
            text: '跳过引导',
            style: { width: 96, height: 30, fill: '#374151', fillPressed: '#4b5563', border: '#9ca3af', fontSize: 13, radius: 8 },
            onClick: () => this.skip(),
            x: 222,
            y: 0,
            onSound: options.onSound,
        });
        this.setVisible(enabled);
        if (enabled) {
            this.renderStep();
        }
    }

    isActive(): boolean {
        return this.active && !this.finished;
    }

    getStepId(): V2TutorialStepId {
        return V2_TUTORIAL_STEPS[Math.max(0, Math.min(V2_TUTORIAL_STEPS.length - 1, this.stepIndex))].id;
    }

    getStepIndex(): number {
        return this.stepIndex;
    }

    /** 跳过引导：立即隐藏并持久化 tutorialDone */
    skip(): void {
        if (!this.active || this.finished) {
            return;
        }
        this.complete();
    }

    /** 根据战斗快照推进引导步骤（只读快照） */
    update(s: V2BattleSnapshot, _dtSec: number): void {
        if (!this.active || this.finished) {
            return;
        }
        // 观测事件（快照推导）：
        if (s.pendingDeploymentUid !== null || s.deployedCount > this.lastDeployed) {
            this.recruited = true;
        }
        this.lastDeployed = Math.max(this.lastDeployed, s.deployedCount);
        if (s.slots.some((slot) => slot.occupied && (slot.level ?? 1) >= 2)) {
            this.merged = true;
        }
        const id = this.getStepId();
        let next = this.stepIndex;
        switch (id) {
            case 'recruit':
                if (s.pendingDeploymentUid !== null || s.deployedCount >= 1) {
                    next = 1;
                }
                break;
            case 'deploy':
                if (s.deployedCount >= 1) {
                    next = 2;
                }
                break;
            case 'start-wave':
                if (s.state === 'RUNNING' || s.state === 'WAVE_CLEAR' || s.waveIndex >= 1) {
                    next = 3;
                }
                break;
            case 'keep-recruit':
                if (s.state === 'WAVE_CLEAR' || s.deployedCount >= 2 || this.merged) {
                    next = 4;
                }
                break;
            case 'merge':
                if (this.merged || s.slots.some((slot) => slot.occupied && (slot.level ?? 1) >= 2)) {
                    next = 5;
                }
                break;
            case 'done':
                next = 5;
                break;
        }
        if (next !== this.stepIndex) {
            this.stepIndex = next;
            if (this.getStepId() === 'done') {
                this.complete();
                return;
            }
            this.renderStep();
        }
    }

    private renderStep(): void {
        const step = V2_TUTORIAL_STEPS[this.stepIndex];
        this.stepLabel.string = step.text;
    }

    private complete(): void {
        if (this.finished) {
            return;
        }
        this.finished = true;
        this.setVisible(false);
        try {
            this.save.getData().tutorialDone = true;
            this.save.save();
        } catch {
            // 存档失败不影响战斗
        }
    }

    private setVisible(visible: boolean): void {
        if (this.node.active !== visible) {
            this.node.active = visible;
        }
    }

    destroy(): void {
        if (this.node && this.node.isValid !== false) {
            this.node.destroy();
        }
    }
}

function addTutorialRoot(parent: Node, active: boolean): Node {
    // 引导条位于底部提示上方，不遮挡 HUD 与核心战场
    const root = createUINode('V2TutorialBar', parent, 560, 58, -122, -258);
    if (!active) {
        root.active = false;
    }
    return root;
}
