/**
 * MainUI —— 主界面 + 关卡选择 + 炮塔升级（sign.md 9.2 核心界面 1/2/7，10.2 MainUI.ts）
 *
 * 第一版不用预制体：运行时用 Node + Graphics + Label 构建。包含三个子视图（同一节点下切换显示）：
 *   'main'        主界面：标题「弹射防线」、金币显示、按钮：开始游戏（进入当前最高解锁关或第 1 关）/ 关卡选择 / 炮塔升级
 *   'levels'      关卡选择：5 张关卡卡片，显示已通关 / 已解锁 / 未解锁（isLevelUnlocked），点击进入战斗
 *   'upgrades'    炮塔升级：3 项永久升级（名称、当前等级/最大等级、效果、下一级价格），金币足够时点击调用 SaveManager.upgrade
 *
 * 数据全部由 GameManager 提供（getSaveData / onStartLevel / onUpgrade）；点击后 GameManager 重新调用 refresh() 刷新显示。
 */

import { _decorator, Color, Component, Graphics, Label, Node, director, resources, Sprite, SpriteFrame, UITransform } from 'cc';
import { LEVEL_COUNT } from '../core/ConfigManager';
import type { SaveData } from '../progression/SaveManager';
import type { UpgradeResult } from '../progression/UpgradeManager';
import { isLevelUnlocked } from '../core/LevelConfig';
import {
    DESIGN_HEIGHT,
    DESIGN_WIDTH,
    buildUpgradeRows,
    formatGold,
    getLevelDesc,
    getLevelStatus,
    formatLevelTitle,
} from '../core/BattleViewHelpers';
import { clearChildren, createButton, createGraphicsNode, createLabel, createUINode, drawPanel, wrapText, type UIButton } from './uiWidgets';
import { addArtSprite } from './ArtSprites';

const { ccclass } = _decorator;

export type MainView = 'main' | 'levels' | 'upgrades';

export interface MainUICallbacks {
    /** 读取最新存档数据 */
    getSaveData: () => SaveData;
    /** 开始某关 */
    onStartLevel: (level: number) => void;
    /** 尝试购买永久升级（GameManager 内部调用 saveManager.upgrade(id, cost) 并校验 expectedCost） */
    onUpgrade: (id: string, expectedCost: number) => UpgradeResult;
}

const CARD_W = 168;
const CARD_H = 190;

@ccclass('MainUI')
export class MainUI extends Component {
    private callbacks: MainUICallbacks | null = null;
    private built = false;
    private view: MainView = 'main';

    private root: Node | null = null;
    private mainView: Node | null = null;
    private levelsView: Node | null = null;
    private upgradesView: Node | null = null;

    private goldLabel: Label | null = null;
    private goldLabel2: Label | null = null;
    private goldLabel3: Label | null = null;
    private startBtn: UIButton | null = null;
    private upgradeRowsHost: Node | null = null;
    private mainTipLabel: Label | null = null;
    private v2Loading = false;

    init(callbacks: MainUICallbacks): void {
        this.callbacks = callbacks;
        if (this.built) {
            return;
        }
        this.built = true;

        const root = createUINode('MainUIRoot', this.node, DESIGN_WIDTH, DESIGN_HEIGHT);
        this.root = root;

        // 背景（深蓝渐变感：底色 + 装饰网格/光带）
        const bg = createGraphicsNode('MainBg', root, DESIGN_WIDTH, DESIGN_HEIGHT);
        bg.fillColor = new Color(8, 18, 40, 255);
        bg.rect(-DESIGN_WIDTH / 2, -DESIGN_HEIGHT / 2, DESIGN_WIDTH, DESIGN_HEIGHT);
        bg.fill();
        bg.strokeColor = new Color(40, 90, 150, 70);
        bg.lineWidth = 1;
        for (let x = -DESIGN_WIDTH / 2; x <= DESIGN_WIDTH / 2; x += 60) {
            bg.moveTo(x, -DESIGN_HEIGHT / 2);
            bg.lineTo(x, DESIGN_HEIGHT / 2);
        }
        for (let y = -DESIGN_HEIGHT / 2; y <= DESIGN_HEIGHT / 2; y += 60) {
            bg.moveTo(-DESIGN_WIDTH / 2, y);
            bg.lineTo(DESIGN_WIDTH / 2, y);
        }
        bg.stroke();
        this.addMenuBackground(root);

        this.mainView = this.buildMainView(root);
        this.levelsView = this.buildLevelsView(root);
        this.upgradesView = this.buildUpgradesView(root);

        this.showView('main');
    }

    private addMenuBackground(root: Node): void {
        this.addArtSprite(
            root,
            'SplashBackground',
            'textures/startup/splash_background',
            DESIGN_WIDTH,
            DESIGN_HEIGHT,
            0,
            0,
            true,
        );

        const dim = createGraphicsNode('SplashDim', root, DESIGN_WIDTH, DESIGN_HEIGHT);
        dim.fillColor = new Color(5, 13, 31, 168);
        dim.rect(-DESIGN_WIDTH / 2, -DESIGN_HEIGHT / 2, DESIGN_WIDTH, DESIGN_HEIGHT);
        dim.fill();
    }

    private addArtSprite(
        parent: Node,
        name: string,
        path: string,
        width: number,
        height: number,
        x: number,
        y: number,
        cover = false,
    ): Sprite | null {
        const node = createUINode(name, parent, width, height, x, y);
        const sprite = node.addComponent(Sprite);
        sprite.sizeMode = Sprite.SizeMode.CUSTOM;

        resources.load(`${path}/spriteFrame`, SpriteFrame, (err, frame) => {
            if (err || !frame || !node.isValid) {
                return;
            }
            sprite.spriteFrame = frame;
            const frameWidth = frame.rect.width || frame.originalSize.width;
            const frameHeight = frame.rect.height || frame.originalSize.height;
            if (cover && frameWidth > 0 && frameHeight > 0) {
                const scale = Math.max(width / frameWidth, height / frameHeight);
                node.getComponent(UITransform)?.setContentSize(frameWidth * scale, frameHeight * scale);
            }
        });

        return sprite;
    }

    // ------------------------------------------------------------------
    // 主界面
    // ------------------------------------------------------------------

    private buildMainView(root: Node): Node {
        const view = createUINode('MainView', root, DESIGN_WIDTH, DESIGN_HEIGHT);

        // 标题框与标题
        this.addArtSprite(
            view,
            'TitleFrame',
            'textures/startup/title_emblem_frame',
            402,
            268,
            0,
            184,
            false,
        );
        createLabel('Title', view, '弹射防线', 62, '#E6F4FF', 560, 88, 0, 210, true);
        createLabel('SubTitle', view, '旋转反射镜 · 弹射子弹 · 连锁清屏', 22, '#B9DDFF', 640, 36, 0, 126, false);

        // 金币
        this.addArtSprite(
            view,
            'GoldIcon',
            'textures/ui/icons/icon_coin',
            38,
            38,
            -104,
            58,
            false,
        );
        this.goldLabel = createLabel('MainGold', view, formatGold(0), 26, '#FFD54F', 220, 40, 10, 58, true);

        // 按钮
        this.startBtn = createButton(
            'StartButton',
            view,
            '开始游戏',
            {
                width: 320,
                height: 78,
                fill: '#2F80ED',
                fillPressed: '#4A9BFF',
                border: '#8CCBFF',
                fontSize: 32,
                artPath: 'textures/ui/panels/button_primary_blue',
            },
            () => {
                const save = this.callbacks?.getSaveData();
                if (!save) {
                    return;
                }
                // 进入当前最高解锁关：按 clearedLevels 线性解锁取最高；都为 0 时第 1 关
                let level = 1;
                for (let lv = 2; lv <= LEVEL_COUNT; lv++) {
                    if (isLevelUnlocked(lv, save.clearedLevels)) {
                        level = lv;
                    }
                }
                this.callbacks?.onStartLevel(level);
            },
            0,
            -42,
        );
        createButton(
            'LevelSelectButton',
            view,
            '关卡选择',
            {
                width: 320,
                height: 68,
                fill: '#2B6CB0',
                fillPressed: '#3F8FCC',
                border: '#7FC4FF',
                fontSize: 26,
                artPath: 'textures/ui/panels/button_primary_blue',
            },
            () => this.showView('levels'),
            0,
            -132,
        );
        createButton(
            'UpgradesButton',
            view,
            '炮塔升级',
            {
                width: 320,
                height: 68,
                fill: '#2E9D46',
                fillPressed: '#46C45E',
                border: '#9CF0B0',
                fontSize: 26,
                artPath: 'textures/ui/panels/button_upgrade_green',
            },
            () => this.showView('upgrades'),
            0,
            -212,
        );

        // v2 正式版入口（独立按钮，不改变旧版任何按钮/流程）
        createButton(
            'V2StartButton',
            view,
            '全新版本 2.0',
            {
                width: 320,
                height: 52,
                fill: '#7C3AED',
                fillPressed: '#9357F5',
                border: '#C4B5FD',
                fontSize: 24,
                artPath: 'textures/ui/panels/button_primary_blue',
            },
            () => this.enterV2Main(),
            0,
            -270,
        );

        this.mainTipLabel = createLabel('MainTip', view, '点击战场中央的反射镜旋转它，让子弹命中更多敌人', 16, '#B7D7F5', 700, 22, 0, -308, false);
        return view;
    }

    /**
     * 进入 v2 正式版主菜单（V2Main.scene）。
     * 场景加载逻辑集中在此，不修改 GameManager；失败时保留旧主菜单并更新 MainTip 提示。
     */
    private enterV2Main(): void {
        if (this.v2Loading) {
            return;
        }
        this.v2Loading = true;
        const fail = (): void => {
            this.v2Loading = false;
            if (this.mainTipLabel) {
                this.mainTipLabel.string = 'v2 场景加载失败，请稍后重试';
            }
        };
        try {
            const d = director as { loadScene?: (name: string, cb?: (err?: Error | null) => void) => void } | null;
            if (!d || typeof d.loadScene !== 'function') {
                fail();
                return;
            }
            d.loadScene('V2Main', (err?: Error | null) => {
                if (err) {
                    fail();
                }
            });
        } catch {
            fail();
        }
    }

    // ------------------------------------------------------------------
    // 关卡选择
    // ------------------------------------------------------------------

    private buildLevelsView(root: Node): Node {
        const view = createUINode('LevelsView', root, DESIGN_WIDTH, DESIGN_HEIGHT);

        createLabel('LevelsTitle', view, '关卡选择', 46, '#E6F4FF', 400, 60, 0, 262, true);
        addArtSprite(view, 'LevelsGoldIcon', 'textures/ui/icons/icon_coin', {
            width: 34,
            height: 34,
            x: DESIGN_WIDTH / 2 - 238,
            y: 262,
        });
        this.goldLabel2 = createLabel('LevelsGold', view, formatGold(0), 22, '#FFD54F', 220, 36, DESIGN_WIDTH / 2 - 130, 262, true);

        const cards = createUINode('LevelCards', view, DESIGN_WIDTH, 260, 0, 28);
        const gap = 14;
        const totalW = LEVEL_COUNT * CARD_W + (LEVEL_COUNT - 1) * gap;
        for (let level = 1; level <= LEVEL_COUNT; level++) {
            const x = -totalW / 2 + CARD_W / 2 + (level - 1) * (CARD_W + gap);
            this.buildLevelCard(cards, level, x);
        }

        createButton(
            'LevelsBackButton',
            view,
            '返回主菜单',
            {
                width: 260,
                height: 58,
                fill: '#2B6CB0',
                fillPressed: '#3F8FCC',
                border: '#7FC4FF',
                fontSize: 24,
                artPath: 'textures/ui/panels/button_primary_blue',
            },
            () => this.showView('main'),
            0,
            -276,
        );
        return view;
    }

    private buildLevelCard(parent: Node, level: number, x: number): void {
        const card = createUINode(`LevelCard_${level}`, parent, CARD_W, CARD_H, x, 0);
        const bg = card.addComponent(Graphics);
        const status = getLevelStatus(level, this.callbacks?.getSaveData().clearedLevels ?? []);

        this.addArtSprite(
            card,
            `LevelNumberFrame_${level}`,
            'textures/ui/level/level_number_hexagon',
            58,
            58,
            0,
            70,
            false,
        );
        const numberLabel = createLabel(`LevelNumber_${level}`, card, String(level), 24, '#FFFFFF', 48, 32, 0, 70, true);

        const nameLabel = createLabel('LevelName', card, `第 ${level} 关`, 20, '#FFFFFF', CARD_W - 16, 30, 0, 14, true);
        // 名称盒位于数字框下方；描述与状态依次下移，避免和六边形数字框重叠。
        const descLabel = createLabel('LevelDesc', card, wrapText(getLevelDesc(level), 8), 15, '#CFE8FF', CARD_W - 22, 76, 0, -20, false);
        descLabel.lineHeight = 20;
        const statusLabel = createLabel('LevelStatus', card, '', 17, '#FFFFFF', CARD_W - 20, 28, 0, -CARD_H / 2 + 34, true);

        card.on(Node.EventType.TOUCH_END, () => {
            const save = this.callbacks?.getSaveData();
            if (!save) {
                return;
            }
            if (isLevelUnlocked(level, save.clearedLevels)) {
                this.callbacks?.onStartLevel(level);
            }
        });

        const locked = status === 'locked';
        const fill = status === 'cleared' ? '#14532D' : status === 'unlocked' ? '#1E3A5F' : '#1A2230';
        const border = status === 'cleared' ? '#4ADE80' : status === 'unlocked' ? '#5AA9E6' : '#4A5568';
        const pressFill = status === 'cleared' ? '#1B6B3C' : '#2B4F7C';
        drawPanel(bg, CARD_W, CARD_H, fill, border, 14, 3, locked ? 170 : 255);
        nameLabel.color = locked ? hexRgb('#7A869A') : hexRgb('#FFFFFF');
        numberLabel.color = locked ? hexRgb('#8A94A6') : hexRgb('#FFFFFF');
        nameLabel.string = formatLevelTitle(level);
        descLabel.string = locked ? '通关上一关后解锁' : wrapText(getLevelDesc(level), 8);
        descLabel.color = locked ? hexRgb('#7A869A') : hexRgb('#CFE8FF');
        statusLabel.string = status === 'cleared' ? '已通关' : status === 'unlocked' ? '点击进入' : '未解锁';
        statusLabel.color = locked ? hexRgb('#7A869A') : status === 'cleared' ? hexRgb('#4ADE80') : hexRgb('#8CCBFF');

        // m6：关卡卡片触摸反馈（可按压缩放 + 高亮；未解锁不响应按压，仅提示）
        if (!locked) {
            let pressed = false;
            const setPressed = (p: boolean): void => {
                if (pressed === p) {
                    return;
                }
                pressed = p;
                const s = p ? 0.95 : 1;
                card.setScale(s, s, 1);
                drawPanel(bg, CARD_W, CARD_H, p ? pressFill : fill, border, 14, 3, 255);
            };
            card.on(Node.EventType.TOUCH_START, () => setPressed(true));
            card.on(Node.EventType.TOUCH_CANCEL, () => setPressed(false));
            card.on(Node.EventType.TOUCH_END, () => setPressed(false));
        }
    }

    // ------------------------------------------------------------------
    // 炮塔升级
    // ------------------------------------------------------------------

    private buildUpgradesView(root: Node): Node {
        const view = createUINode('UpgradesView', root, DESIGN_WIDTH, DESIGN_HEIGHT);

        createLabel('UpgradesTitle', view, '炮塔升级', 46, '#E6F4FF', 400, 60, 0, 262, true);
        addArtSprite(view, 'UpgradesGoldIcon', 'textures/ui/icons/icon_coin', {
            width: 34,
            height: 34,
            x: DESIGN_WIDTH / 2 - 238,
            y: 262,
        });
        this.goldLabel3 = createLabel('UpgradesGold', view, formatGold(0), 22, '#FFD54F', 220, 36, DESIGN_WIDTH / 2 - 130, 262, true);
        createLabel('UpgradesTip', view, '永久升级：对之后每一局战斗生效', 18, '#8FB8DD', 500, 28, 0, 222, false);

        this.upgradeRowsHost = createUINode('UpgradeRows', view, 860, 380, 0, 26);

        createButton(
            'UpgradesBackButton',
            view,
            '返回主菜单',
            {
                width: 260,
                height: 58,
                fill: '#2B6CB0',
                fillPressed: '#3F8FCC',
                border: '#7FC4FF',
                fontSize: 24,
                artPath: 'textures/ui/panels/button_primary_blue',
            },
            () => this.showView('main'),
            0,
            -276,
        );
        return view;
    }

    private rebuildUpgradeRows(): void {
        const host = this.upgradeRowsHost;
        if (!host) {
            return;
        }
        clearChildren(host);
        const save = this.callbacks?.getSaveData();
        if (!save) {
            return;
        }
        const rows = buildUpgradeRows(save.gold, save.upgrades);
        const rowW = 800;
        const rowH = 108;
        const gap = 18;
        for (let i = 0; i < rows.length; i++) {
            const r = rows[i];
            const y = (rows.length - 1) / 2 * (rowH + gap) - i * (rowH + gap);
            const row = createUINode(`UpgradeRow_${r.id}`, host, rowW, rowH, 0, y);
            const bg = row.addComponent(Graphics);
            drawPanel(bg, rowW, rowH, '#132A50', r.maxed ? '#4ADE80' : '#5AA9E6', 14, 3, 255);
            addArtSprite(row, `UpgradeRowArt_${r.id}`, 'textures/ui/panels/bar_track_dark', {
                width: rowW,
                height: rowH,
                cover: true,
            });

            createLabel('UpgradeName', row, r.name, 26, '#FFFFFF', 190, 40, -rowW / 2 + 110, 18, true);
            createLabel('UpgradeLevel', row, `等级 ${r.level}/${r.maxLevel}`, 20, '#9FD8FF', 190, 32, -rowW / 2 + 110, -24, false);
            createLabel('UpgradeDesc', row, r.desc, 20, '#CFE8FF', 300, 60, -rowW / 2 + 330, 0, false);

            if (r.maxed) {
                createButton(
                    `UpgradeMax_${r.id}`,
                    row,
                    '已满级',
                    {
                        width: 190,
                        height: 54,
                        fill: '#1F5F3F',
                        fillPressed: '#1F5F3F',
                        border: '#4ADE80',
                        fontSize: 22,
                        fillDisabled: '#1F5F3F',
                        textDisabled: '#A7F3D0',
                        artPath: 'textures/ui/panels/button_upgrade_green',
                    },
                    () => undefined,
                    rowW / 2 - 120,
                    0,
                ).setEnabled(false);
            } else {
                const cost = r.cost ?? 0;
                const btn = createButton(
                    `UpgradeBuy_${r.id}`,
                    row,
                    `升级  ${cost} 金币`,
                    {
                        width: 190,
                        height: 54,
                        fill: r.affordable ? '#2F80ED' : '#4A5568',
                        fillPressed: '#4A9BFF',
                        border: r.affordable ? '#8CCBFF' : '#A0AEC0',
                        fontSize: 20,
                        artPath: r.affordable ? 'textures/ui/panels/button_primary_blue' : undefined,
                    },
                    () => {
                        if (!this.callbacks) {
                            return;
                        }
                        const result = this.callbacks.onUpgrade(r.id, cost);
                        if (result.ok) {
                            this.refresh();
                        } else {
                            // 金币不足/价格不符：短暂抖动提示（简单重绘即可，这里直接刷新）
                            this.refresh();
                        }
                    },
                    rowW / 2 - 120,
                    0,
                );
                btn.setEnabled(r.affordable);
            }
        }
    }

    // ------------------------------------------------------------------
    // 视图切换与刷新
    // ------------------------------------------------------------------

    showView(view: MainView): void {
        this.view = view;
        if (this.mainView) {
            this.mainView.active = view === 'main';
        }
        if (this.levelsView) {
            this.levelsView.active = view === 'levels';
        }
        if (this.upgradesView) {
            this.upgradesView.active = view === 'upgrades';
        }
        this.refresh();
    }

    getView(): MainView {
        return this.view;
    }

    /** 根据最新存档刷新金币与各子视图内容 */
    refresh(): void {
        const save = this.callbacks?.getSaveData();
        if (!save) {
            return;
        }
        const goldText = formatGold(save.gold);
        if (this.goldLabel) {
            this.goldLabel.string = goldText;
        }
        if (this.goldLabel2) {
            this.goldLabel2.string = goldText;
        }
        if (this.goldLabel3) {
            this.goldLabel3.string = goldText;
        }
        if (this.startBtn) {
            let level = 1;
            for (let lv = 2; lv <= LEVEL_COUNT; lv++) {
                if (isLevelUnlocked(lv, save.clearedLevels)) {
                    level = lv;
                }
            }
            this.startBtn.setText(`开始游戏 · 第 ${level} 关`);
        }
        // 关卡卡片状态随存档变化：重建卡片内容
        if (this.levelsView && this.levelsView.active) {
            const cards = this.levelsView.getChildByName('LevelCards');
            if (cards) {
                clearChildren(cards);
                const gap = 14;
                const totalW = LEVEL_COUNT * CARD_W + (LEVEL_COUNT - 1) * gap;
                for (let level = 1; level <= LEVEL_COUNT; level++) {
                    const x = -totalW / 2 + CARD_W / 2 + (level - 1) * (CARD_W + gap);
                    this.buildLevelCard(cards, level, x);
                }
            }
        }
        if (this.upgradesView && this.upgradesView.active) {
            this.rebuildUpgradeRows();
        }
    }
}

function hexRgb(hex: string): Color {
    const m = /^#?([0-9a-fA-F]{6})$/.exec(hex);
    if (!m) {
        return new Color(255, 255, 255, 255);
    }
    const n = parseInt(m[1], 16);
    return new Color((n >> 16) & 255, (n >> 8) & 255, n & 255, 255);
}

export default MainUI;
