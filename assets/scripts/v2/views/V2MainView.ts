/**
 * v2 正式主菜单视图（G1）。
 *
 * 由 V2MainBootstrap 在 V2Main.scene 中创建。只负责展示和交互：
 *  - 所有数据从 V2AppRuntime 单例（progression / upgradeSystem）读取；
 *  - 场景跳转统一走 V2SceneNavigator；
 *  - 不直接读写存档、不自己维护金币。
 *
 * 界面包含两个内部子视图：
 *  - 'main'      ：标题、版本标识、金币、开始游戏、关卡选择、永久升级入口、返回旧版
 *  - 'upgrades'  ：三种永久成长的等级/效果/下一级价格/购买按钮
 */

import { Color, Graphics, Node, UITransform } from 'cc';
import {
    clearChildren,
    createButton,
    createGraphicsNode,
    createLabel,
    createUINode,
    drawPanel,
    type UIButton,
} from '../../ui/uiWidgets';
import { addArtSprite } from '../../ui/ArtSprites';
import { V2_DESIGN_HEIGHT, V2_DESIGN_WIDTH } from '../config/V2GameConfig';
import { V2AppRuntime } from '../app/V2AppContext';
import { createCocosSceneLoader } from '../navigation/V2CocosSceneLoader';
import { V2SceneNavigator, type V2SceneLoader } from '../navigation/V2SceneNavigator';
import {
    getV2UpgradeName,
    type V2UpgradeId,
    type V2UpgradeView,
} from '../progression/V2UpgradeSystem';

export type V2MainSubView = 'main' | 'upgrades';

export interface V2MainViewDeps {
    runtime?: V2AppRuntime;
    loader?: V2SceneLoader;
    seed?: number;
}

const W = V2_DESIGN_WIDTH;
const H = V2_DESIGN_HEIGHT;

export class V2MainView {
    readonly root: Node;

    private readonly runtime: V2AppRuntime;
    private readonly navigator: V2SceneNavigator;

    private mainViewNode: Node | null = null;
    private upgradeViewNode: Node | null = null;
    private upgradeRowsHost: Node | null = null;

    private goldLabel: ReturnType<typeof createLabel> | null = null;
    private upgradeGoldLabel: ReturnType<typeof createLabel> | null = null;
    private upgradeMessageLabel: ReturnType<typeof createLabel> | null = null;
    private tipLabel: ReturnType<typeof createLabel> | null = null;

    private subView: V2MainSubView = 'main';

    constructor(parent: Node, deps?: V2MainViewDeps) {
        this.runtime = deps?.runtime ?? V2AppRuntime.getInstance();
        this.navigator = new V2SceneNavigator(
            this.runtime,
            deps?.loader ?? createCocosSceneLoader(),
            deps?.seed,
        );

        this.root = createUINode('V2MainRoot', parent, W, H, 0, 0);
        this.root.getComponent(UITransform)?.setContentSize(W, H);

        this.buildBackground();
        this.mainViewNode = this.buildMainView();
        this.upgradeViewNode = this.buildUpgradeView();
        this.showSubView('main');
        this.refresh();
    }

    /** 场景启动时调用（与 V2PlaytestView 生命周期保持一致） */
    start(): void {
        this.refresh();
    }

    /** 只读：当前内部子视图 */
    getSubView(): V2MainSubView {
        return this.subView;
    }

    /** 只读：当前上下文（Playwright/测试诊断用） */
    getRuntime(): V2AppRuntime {
        return this.runtime;
    }

    destroy(): void {
        if (this.root && this.root.isValid !== false) {
            this.root.destroy();
        }
    }

    // ------------------------------------------------------------------
    // 背景
    // ------------------------------------------------------------------

    private buildBackground(): void {
        const bg = createGraphicsNode('V2MainBg', this.root, W, H, 0, 0);
        bg.fillColor = new Color(8, 18, 40, 255);
        bg.rect(-W / 2, -H / 2, W, H);
        bg.fill();
        bg.strokeColor = new Color(40, 90, 150, 70);
        bg.lineWidth = 1;
        for (let x = -W / 2; x <= W / 2; x += 60) {
            bg.moveTo(x, -H / 2);
            bg.lineTo(x, H / 2);
        }
        for (let y = -H / 2; y <= H / 2; y += 60) {
            bg.moveTo(-W / 2, y);
            bg.lineTo(W / 2, y);
        }
        bg.stroke();

        addArtSprite(this.root, 'V2MainSplash', 'textures/startup/splash_background', {
            width: W,
            height: H,
            cover: true,
            behindChildren: true,
        });
        const dim = createGraphicsNode('V2MainDim', this.root, W, H, 0, 0);
        dim.fillColor = new Color(5, 13, 31, 168);
        dim.rect(-W / 2, -H / 2, W, H);
        dim.fill();
        // 背景节点位于内容节点下方
        bg.node.setSiblingIndex(0);
        dim.node.setSiblingIndex(1);
    }

    // ------------------------------------------------------------------
    // 主界面
    // ------------------------------------------------------------------

    private buildMainView(): Node {
        const view = createUINode('V2MainView', this.root, W, H, 0, 0);

        createLabel('V2MainTitle', view, '弹射防线 2.0', 58, '#E6F4FF', 640, 84, 0, 248, true);
        createLabel('V2MainVersion', view, '正式版 · 关卡与永久成长', 20, '#B9DDFF', 600, 32, 0, 194, false);

        // 金币资源区
        addArtSprite(view, 'V2MainGoldIcon', 'textures/ui/icons/icon_coin', {
            width: 34,
            height: 34,
            x: -76,
            y: 148,
            behindChildren: true,
        });
        this.goldLabel = createLabel('V2MainGold', view, '金币 0', 26, '#FFD54F', 240, 40, 16, 148, true);

        // 主操作区
        createButton(
            'V2MainStartButton',
            view,
            '开始游戏',
            {
                width: 340,
                height: 74,
                fill: '#2F80ED',
                fillPressed: '#4A9BFF',
                border: '#8CCBFF',
                fontSize: 32,
            },
            () => this.navigate((nav, cb) => nav.enterLevelSelect(cb)),
            0,
            62,
        );
        createButton(
            'V2MainLevelSelectButton',
            view,
            '关卡选择',
            {
                width: 340,
                height: 64,
                fill: '#2B6CB0',
                fillPressed: '#3F8FCC',
                border: '#7FC4FF',
                fontSize: 26,
            },
            () => this.navigate((nav, cb) => nav.enterLevelSelect(cb)),
            0,
            -22,
        );
        createButton(
            'V2MainUpgradeButton',
            view,
            '永久成长',
            {
                width: 340,
                height: 64,
                fill: '#2E9D46',
                fillPressed: '#46C45E',
                border: '#9CF0B0',
                fontSize: 26,
            },
            () => this.showSubView('upgrades'),
            0,
            -100,
        );
        createButton(
            'V2MainLegacyButton',
            view,
            '返回旧版',
            {
                width: 240,
                height: 52,
                fill: '#4A5568',
                fillPressed: '#5F6B7D',
                border: '#A0AEC0',
                fontSize: 22,
            },
            () => this.navigate((nav, cb) => nav.returnToLegacy(cb)),
            0,
            -196,
        );

        this.tipLabel = createLabel('V2MainTip', view, 'v2 正式版：主菜单 · 关卡选择 · 永久成长', 18, '#B7D7F5', 800, 30, 0, -286, false);
        return view;
    }

    // ------------------------------------------------------------------
    // 永久成长子视图
    // ------------------------------------------------------------------

    private buildUpgradeView(): Node {
        const view = createUINode('V2UpgradeView', this.root, W, H, 0, 0);

        const panel = createGraphicsNode('V2UpgradePanel', view, W, H, 0, 0);
        panel.fillColor = new Color(6, 15, 34, 246);
        panel.rect(-W / 2, -H / 2, W, H);
        panel.fill();

        createLabel('V2UpgradeTitle', view, '永久成长', 46, '#E6F4FF', 460, 62, 0, 268, true);
        createLabel('V2UpgradeTip', view, '永久升级：对之后每一局战斗生效', 18, '#8FB8DD', 560, 28, 0, 226, false);

        addArtSprite(view, 'V2UpgradeGoldIcon', 'textures/ui/icons/icon_coin', {
            width: 30,
            height: 30,
            x: -70,
            y: 192,
            behindChildren: true,
        });
        this.upgradeGoldLabel = createLabel('V2UpgradeGold', view, '金币 0', 22, '#FFD54F', 220, 34, 12, 192, true);

        this.upgradeRowsHost = createUINode('V2UpgradeRows', view, 860, 380, 0, 22);

        this.upgradeMessageLabel = createLabel('V2UpgradeMessage', view, '', 20, '#FDE68A', 760, 30, 0, -186, false);

        createButton(
            'V2UpgradeBackButton',
            view,
            '返回主菜单',
            {
                width: 280,
                height: 56,
                fill: '#2B6CB0',
                fillPressed: '#3F8FCC',
                border: '#7FC4FF',
                fontSize: 24,
            },
            () => this.showSubView('main'),
            0,
            -262,
        );
        return view;
    }

    private rebuildUpgradeRows(): void {
        const host = this.upgradeRowsHost;
        if (!host) {
            return;
        }
        clearChildren(host);
        const rows = this.runtime.upgradeSystem.getUpgradeViews();
        const rowW = 820;
        const rowH = 104;
        const gap = 16;
        for (let i = 0; i < rows.length; i++) {
            const r = rows[i];
            const y = ((rows.length - 1) / 2) * (rowH + gap) - i * (rowH + gap);
            this.buildUpgradeRow(host, r, rowW, rowH, y);
        }
    }

    private buildUpgradeRow(host: Node, r: V2UpgradeView, rowW: number, rowH: number, y: number): void {
        const row = createUINode(`V2UpgradeRow_${r.id}`, host, rowW, rowH, 0, y);
        const bg = row.addComponent(Graphics);
        drawPanel(bg, rowW, rowH, '#132A50', r.maxed ? '#4ADE80' : '#5AA9E6', 14, 3, 255);

        createLabel(`V2UpgradeName_${r.id}`, row, r.name, 25, '#FFFFFF', 190, 40, -rowW / 2 + 110, 18, true);
        createLabel(`V2UpgradeLevel_${r.id}`, row, `等级 ${r.level}/${r.maxLevel}`, 19, '#9FD8FF', 190, 30, -rowW / 2 + 110, -22, false);
        createLabel(`V2UpgradeEffect_${r.id}`, row, r.description, 20, '#CFE8FF', 300, 40, -rowW / 2 + 340, 0, false);

        if (r.maxed) {
            const maxBtn = createButton(
                `V2UpgradeBuy_${r.id}`,
                row,
                '已满级',
                {
                    width: 200,
                    height: 54,
                    fill: '#1F5F3F',
                    fillPressed: '#1F5F3F',
                    border: '#4ADE80',
                    fontSize: 22,
                    fillDisabled: '#1F5F3F',
                    textDisabled: '#A7F3D0',
                },
                () => undefined,
                rowW / 2 - 122,
                0,
            );
            maxBtn.setEnabled(false);
        } else {
            const cost = r.nextCost ?? 0;
            const btn: UIButton = createButton(
                `V2UpgradeBuy_${r.id}`,
                row,
                `升级 ${cost} 金币`,
                {
                    width: 200,
                    height: 54,
                    fill: r.affordable ? '#2F80ED' : '#4A5568',
                    fillPressed: r.affordable ? '#4A9BFF' : '#4A5568',
                    border: r.affordable ? '#8CCBFF' : '#A0AEC0',
                    fontSize: 20,
                    fillDisabled: '#4A5568',
                    textDisabled: '#A0AEC0',
                },
                () => this.handlePurchase(r.id),
                rowW / 2 - 122,
                0,
            );
            // 金币不足时禁用按钮，避免误触；文案仍显示下一级价格
            btn.setEnabled(r.affordable);
        }
    }

    private handlePurchase(id: V2UpgradeId): void {
        const result = this.runtime.upgradeSystem.purchaseUpgrade(id);
        if (result.ok) {
            this.setUpgradeMessage(`升级成功：${getV2UpgradeName(id)} 等级 ${result.level}`);
        } else {
            switch (result.reason) {
                case 'insufficient-coins':
                    this.setUpgradeMessage('金币不足，无法升级');
                    break;
                case 'max-level':
                    this.setUpgradeMessage('已达到最高等级');
                    break;
                case 'save-failed':
                    this.setUpgradeMessage('保存失败，升级未生效');
                    break;
                default:
                    this.setUpgradeMessage('升级失败，请稍后重试');
                    break;
            }
        }
        this.refresh();
    }

    private setUpgradeMessage(text: string): void {
        if (this.upgradeMessageLabel) {
            this.upgradeMessageLabel.string = text;
        }
    }

    // ------------------------------------------------------------------
    // 视图切换与刷新
    // ------------------------------------------------------------------

    showSubView(view: V2MainSubView): void {
        this.subView = view;
        if (this.mainViewNode) {
            this.mainViewNode.active = view === 'main';
        }
        if (this.upgradeViewNode) {
            this.upgradeViewNode.active = view === 'upgrades';
        }
        this.refresh();
    }

    /** 从应用上下文重新读取金币与升级状态并刷新界面 */
    refresh(): void {
        const coins = this.runtime.progression.getTotalCoins();
        const text = `金币 ${coins}`;
        if (this.goldLabel) {
            this.goldLabel.string = text;
        }
        if (this.upgradeGoldLabel) {
            this.upgradeGoldLabel.string = text;
        }
        if (this.upgradeViewNode && this.upgradeViewNode.active) {
            this.rebuildUpgradeRows();
        }
    }

    setTipMessage(text: string): void {
        if (this.tipLabel) {
            this.tipLabel.string = text;
        }
    }

    private navigate(
        invoke: (nav: V2SceneNavigator, cb: (result: { ok: boolean; message: string }) => void) => void,
    ): void {
        if (this.navigator.isLoading()) {
            return;
        }
        invoke(this.navigator, (result) => {
            if (!result.ok) {
                this.setTipMessage(result.message);
            }
        });
    }
}
