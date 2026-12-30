/**
 * LevelInfoPanel —— G3 关卡选择右侧信息面板（关卡名称、难度、首通奖励、历史星级）。
 */

import type { Node } from 'cc';
import { createLabel } from '../../../ui/uiWidgets';
import type { V2LevelSummaryView } from '../../progression/V2Progression';

export class LevelInfoPanel {
    readonly node: Node;
    private readonly nameLabel: ReturnType<typeof createLabel>;
    private readonly diffLabel: ReturnType<typeof createLabel>;
    private readonly rewardLabel: ReturnType<typeof createLabel>;
    private readonly bestLabel: ReturnType<typeof createLabel>;

    constructor(parent: Node, x: number, y: number) {
        const host = createLabel('V2LevelInfo', parent, '', 20, '#CFE8FF', 860, 32, 0, y, false);
        this.node = host.node;
        void x;
        this.nameLabel = host;
        this.diffLabel = createLabel('V2LevelInfoDiff', parent, '', 16, '#9FD8FF', 860, 24, 0, y - 30, false);
        this.rewardLabel = createLabel('V2LevelInfoReward', parent, '', 16, '#FFD54F', 860, 24, 0, y - 58, false);
        this.bestLabel = createLabel('V2LevelInfoBest', parent, '', 16, '#FDE68A', 860, 24, 0, y - 86, false);
    }

    update(level: V2LevelSummaryView | null): void {
        if (!level) {
            this.nameLabel.string = '未选择关卡';
            this.diffLabel.string = '请选择一个已解锁的关卡';
            this.rewardLabel.string = '';
            this.bestLabel.string = '';
            return;
        }
        this.nameLabel.string = `当前选择：第 ${level.order} 关 · ${level.name}`;
        const difficulty = level.order <= 2 ? '普通' : level.order <= 4 ? '困难' : '极难';
        this.diffLabel.string = `难度：${difficulty} · 主题：${level.theme}`;
        this.rewardLabel.string = level.firstClearClaimed ? '首通奖励：已领取' : `首通奖励：${level.firstClearReward} 金币`;
        const stars = Math.max(0, Math.min(3, Math.floor(level.stars)));
        this.bestLabel.string = `历史最高：${'★'.repeat(stars)}${'☆'.repeat(3 - stars)}`;
    }

    destroy(): void {
        // 子节点随父节点销毁；这里无需额外处理
    }
}
