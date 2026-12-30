/**
 * F 阶段隔离可玩原型的 Cocos 运行时视图。
 *
 * 视图只负责显示 BattleSimulation 快照、接收点击并调用 V2PlaytestController。
 * 不自己计算伤害、击杀、移动或合成结果；合成事务和战斗同步均在控制器/领域层完成。
 */

import { Color, EventTouch, Graphics, Node, UITransform } from 'cc';
import {
    createButton,
    createGraphicsNode,
    createLabel,
    createUINode,
    drawPanel,
    toColor,
    type ButtonStyle,
    type UIButton,
} from '../ui/uiWidgets';
import { addArtSprite } from '../ui/ArtSprites';
import { DEFAULT_BATTLEFIELD } from '../battle/BattlefieldConfig';
import type { BattleFx } from '../battle/BattleSimulation';
import {
    V2_PLAYTEST_SLOT_POSITIONS,
    towerDisplayName,
    towerLevelLabel,
} from './V2PlaytestEconomy';
import {
    V2PlaytestController,
    type V2PlaytestSnapshot,
} from './V2PlaytestController';

const DESIGN_WIDTH = 960;
const DESIGN_HEIGHT = 640;
const BATTLE_SCALE = 0.72;
const BATTLE_X = -125;
const BATTLE_Y = -8;

const V2_INPUT_DEBUG_STORAGE_KEY = 'v2_input_debug';
let v2InputDebugCache: boolean | null = null;

/**
 * 输入诊断日志开关：URL 含 ?debug=1 或 localStorage['v2_input_debug'] === '1' 时开启。
 * 仅用于开发排查，默认关闭，不影响正常玩法。
 */
function isV2InputDebugEnabled(): boolean {
    if (v2InputDebugCache !== null) {
        return v2InputDebugCache;
    }
    let enabled = false;
    try {
        const g = globalThis as { location?: { search?: string }; localStorage?: { getItem?: (k: string) => unknown } };
        const search = g.location?.search ?? '';
        if (/(?:^|[?&])debug=(?:1|true)(?:&|$)/.test(search)) {
            enabled = true;
        } else if (g.localStorage && typeof g.localStorage.getItem === 'function') {
            enabled = g.localStorage.getItem(V2_INPUT_DEBUG_STORAGE_KEY) === '1';
        }
    } catch {
        enabled = false;
    }
    v2InputDebugCache = enabled;
    return enabled;
}

/** 供测试脚本读取/刷新开关缓存（非浏览器环境使用）。 */
export function resetV2InputDebugCache(): void {
    v2InputDebugCache = null;
}

function v2InputLog(tag: string, payload?: unknown): void {
    if (!isV2InputDebugEnabled()) {
        return;
    }
    // eslint-disable-next-line no-console
    console.log(`[V2INPUT] ${tag}`, payload === undefined ? '' : payload);
}

interface ActiveEffect {
    x: number;
    y: number;
    age: number;
    life: number;
    radius: number;
    kind: BattleFx['kind'];
}

export class V2PlaytestView {
    private readonly root: Node;
    private readonly battleRoot: Node;
    private readonly mapGraphics: Graphics;
    private readonly artRoot: Node;
    private readonly battleGraphics: Graphics;

    private waveLabel!: ReturnType<typeof createLabel>;
    private lifeLabel!: ReturnType<typeof createLabel>;
    private killLabel!: ReturnType<typeof createLabel>;
    private energyLabel!: ReturnType<typeof createLabel>;
    private messageLabel!: ReturnType<typeof createLabel>;
    private mergeLabel!: ReturnType<typeof createLabel>;

    private readonly slotButtons: Array<{
        slotId: string;
        button: UIButton;
        lastText: string;
    }> = [];
    private readonly offerButtons: UIButton[] = [];
    private confirmButton!: UIButton;
    private cancelMergeButton!: UIButton;
    private refreshOffersButton!: UIButton;
    private startButton!: UIButton;
    private restartButton!: UIButton;
    private resultPanel!: Node;
    private resultLabel!: ReturnType<typeof createLabel>;

    private controller: V2PlaytestController;
    /** 按钮节点 -> UIButton 映射，仅诊断日志使用。 */
    private readonly debugButtons = new Map<Node, UIButton>();
    private readonly lastDebugState = new Map<string, string>();
    private readonly towerArt = new Map<string, Node>();
    private readonly enemyArt = new Map<number, Node>();
    private effects: ActiveEffect[] = [];
    private readonly fillState = new WeakMap<Node, string>();

    constructor(parent: Node) {
        this.root = createUINode('V2PlaytestRoot', parent, DESIGN_WIDTH, DESIGN_HEIGHT, 0, 0);
        this.root.getComponent(UITransform)?.setContentSize(DESIGN_WIDTH, DESIGN_HEIGHT);

        this.drawBackground();
        this.buildTopHud();

        this.battleRoot = createUINode('BattleRoot', this.root, 960, 640, BATTLE_X, BATTLE_Y);
        this.battleRoot.setScale(BATTLE_SCALE, BATTLE_SCALE, 1);
        this.mapGraphics = createGraphicsNode('MapGraphics', this.battleRoot, 960, 640, 0, 0);
        this.drawMap();

        this.artRoot = createUINode('BattleArt', this.battleRoot, 960, 640, 0, 0);
        this.battleGraphics = createGraphicsNode('BattleGraphics', this.battleRoot, 960, 640, 0, 0);

        this.buildSlotButtons();
        this.buildRightPanel();

        this.resultPanel = createUINode('ResultPanel', this.root, 420, 220, 0, 20);
        const resultBg = this.resultPanel.addComponent(Graphics);
        drawPanel(resultBg, 420, 220, '#111827', '#60a5fa', 22, 3, 245);
        this.resultLabel = createLabel('ResultLabel', this.resultPanel, '', 30, '#ffffff', 360, 120, 0, 10, true);
        this.resultPanel.active = false;

        this.controller = new V2PlaytestController();
    }

    start(): void {
        this.update(0);
    }

    update(dtSec: number): void {
        this.controller.update(dtSec);
        const snapshot = this.controller.getSnapshot();
        this.updateHud(snapshot);
        this.updateSlots(snapshot);
        this.updateOffers(snapshot);
        this.updateActions(snapshot);
        this.updateResult(snapshot);
        this.updateArt(snapshot);
        this.updateEffects(dtSec);
        this.drawBattle(snapshot);
        this.debugTrackState();
    }

    destroy(): void {
        this.controller.destroy();
        this.root.destroy();
    }

    private drawBackground(): void {
        const bg = createGraphicsNode('Background', this.root, DESIGN_WIDTH, DESIGN_HEIGHT, 0, 0);
        drawPanel(bg, DESIGN_WIDTH, DESIGN_HEIGHT, '#0b1220', undefined, 0, 0, 255);
    }

    private buildTopHud(): void {
        const panel = createGraphicsNode('TopHudPanel', this.root, 920, 54, 0, 292);
        drawPanel(panel, 920, 54, '#111827', '#334155', 14, 2, 235);

        this.waveLabel = createLabel('WaveLabel', this.root, '波次 0/5', 20, '#e5e7eb', 150, 30, -365, 292, true);
        this.lifeLabel = createLabel('LifeLabel', this.root, '生命 5/5', 20, '#fca5a5', 150, 30, -205, 292, true);
        this.killLabel = createLabel('KillLabel', this.root, '击杀 0 漏怪 0', 18, '#bbf7d0', 170, 30, -35, 292, true);
        this.energyLabel = createLabel('EnergyLabel', this.root, '能量 120', 20, '#fde68a', 150, 30, 145, 292, true);
    }

    private drawMap(): void {
        const g = this.mapGraphics;
        g.clear();
        const path = DEFAULT_BATTLEFIELD.enemyPath;

        g.lineWidth = 58;
        g.strokeColor = toColor('#374151');
        g.moveTo(path[0].x, path[0].y);
        for (let i = 1; i < path.length; i += 1) {
            g.lineTo(path[i].x, path[i].y);
        }
        g.stroke();

        g.lineWidth = 4;
        g.strokeColor = toColor('#64748b');
        g.moveTo(path[0].x, path[0].y);
        for (let i = 1; i < path.length; i += 1) {
            g.lineTo(path[i].x, path[i].y);
        }
        g.stroke();

        const start = path[0];
        const end = path[path.length - 1];
        g.fillColor = toColor('#22c55e');
        g.circle(start.x, start.y, 18);
        g.fill();
        g.fillColor = toColor('#ef4444');
        g.circle(end.x, end.y, 18);
        g.fill();

        for (const slot of V2_PLAYTEST_SLOT_POSITIONS) {
            g.fillColor = toColor('#1f2937', 210);
            g.circle(slot.x, slot.y, 42);
            g.fill();
            g.strokeColor = toColor('#64748b', 180);
            g.lineWidth = 3;
            g.circle(slot.x, slot.y, 42);
            g.stroke();
        }
    }

    private buildSlotButtons(): void {
        for (const position of V2_PLAYTEST_SLOT_POSITIONS) {
            const screen = this.worldToScreen(position.x, position.y);
            const button = this.createTrackedButton(
                `Slot-${position.slotId}`,
                '空部署位',
                {
                    width: 116,
                    height: 82,
                    fill: '#1f2937',
                    border: '#475569',
                    fontSize: 15,
                    radius: 12,
                },
                () => this.controller.handleSlotClick(position.slotId),
                screen.x,
                screen.y,
            );
            this.slotButtons.push({ slotId: position.slotId, button, lastText: '' });
        }
    }

    private buildRightPanel(): void {
        const panel = createGraphicsNode('RightPanel', this.root, 262, 552, 337, -8);
        drawPanel(panel, 262, 552, '#111827', '#334155', 18, 2, 242);

        createLabel('RecruitTitle', this.root, '招募选项', 17, '#93c5fd', 120, 24, 282, 244, true);
        this.refreshOffersButton = this.createTrackedButton(
            'RefreshOffers',
            '刷新',
            { width: 78, height: 28, fill: '#1e3a8a', border: '#3b82f6', fontSize: 13, radius: 8 },
            () => this.controller.generateOffers(),
            421,
            244,
        );

        for (let i = 0; i < 3; i += 1) {
            const button = this.createTrackedButton(
                `Offer-${i}`,
                '等待招募',
                { width: 220, height: 42, fill: '#1e3a8a', border: '#3b82f6', fontSize: 16, radius: 10 },
                () => this.controller.chooseOffer(i),
                337,
                202 - i * 50,
            );
            this.offerButtons.push(button);
        }

        this.mergeLabel = createLabel(
            'MergeInfo',
            this.root,
            '选择两个同类型、同等级炮塔进行合成。',
            15,
            '#cbd5e1',
            226,
            78,
            337,
 78,
        );

        this.confirmButton = this.createTrackedButton(
            'ConfirmMerge',
            '确认合成',
            { width: 108, height: 38, fill: '#166534', border: '#22c55e', fontSize: 16, radius: 10 },
            () => this.controller.confirmMerge(),
            282,
            18,
        );
        this.cancelMergeButton = this.createTrackedButton(
            'CancelMerge',
            '取消',
            { width: 108, height: 38, fill: '#374151', border: '#6b7280', fontSize: 16, radius: 10 },
            () => this.controller.cancelMerge(),
            392,
            18,
        );

        this.startButton = this.createTrackedButton(
            'StartWave',
            '开始第一波',
            { width: 220, height: 44, fill: '#1d4ed8', border: '#60a5fa', fontSize: 18, radius: 12 },
            () => this.controller.startNextWave(),
            337,
            -52,
        );

        this.messageLabel = createLabel(
            'Message',
            this.root,
            '',
            14,
            '#fde68a',
            226,
            76,
            337,
            -122,
        );

        this.restartButton = this.createTrackedButton(
            'Restart',
            '重新开始',
            { width: 150, height: 38, fill: '#7f1d1d', border: '#ef4444', fontSize: 16, radius: 10 },
            () => this.restart(),
            337,
            -220,
        );

        createLabel(
            'PrototypeNote',
            this.root,
            'F 阶段原型参数\n非正式数值/入口',
            13,
            '#94a3b8',
            220,
            44,
            337,
            -266,
        );
    }

    private updateHud(snapshot: V2PlaytestSnapshot): void {
        this.setLabel(this.waveLabel, `波次 ${snapshot.waveIndex}/${snapshot.waveCount}`);
        this.setLabel(this.lifeLabel, `生命 ${snapshot.lives}/${snapshot.maxLives}`);
        this.setLabel(this.killLabel, `击杀 ${snapshot.kills} 漏怪 ${snapshot.leaks}`);
        this.setLabel(this.energyLabel, `能量 ${snapshot.energy}`);
        this.setLabel(this.messageLabel, snapshot.message);
    }

    private updateSlots(snapshot: V2PlaytestSnapshot): void {
        for (const item of this.slotButtons) {
            const slot = snapshot.slots.find((candidate) => candidate.slotId === item.slotId);
            if (!slot) {
                continue;
            }

            let text: string;
            let fill = '#1f2937';
            let border = '#475569';
            if (!slot.occupied) {
                text = snapshot.pendingDeploymentUid
                    ? '空部署位\n点击部署'
                    : '空部署位';
                fill = snapshot.pendingDeploymentUid ? '#14532d' : '#1f2937';
                border = snapshot.pendingDeploymentUid ? '#22c55e' : '#475569';
            } else {
                const typeName = slot.typeId ? towerDisplayName(slot.typeId) : '炮塔';
                const level = slot.level ? towerLevelLabel(slot.level) : '';
                const status = slot.hasTarget ? '攻击中' : '搜索目标';
                text = `${typeName} ${level}\n${status}${slot.mergeable ? '\n可合成' : ''}`;
                if (slot.selected) {
                    fill = '#1e40af';
                    border = '#60a5fa';
                } else if (slot.mergeable) {
                    fill = '#14532d';
                    border = '#22c55e';
                } else {
                    fill = '#374151';
                    border = '#6b7280';
                }
            }

            if (item.lastText !== text) {
                item.button.setText(text);
                item.lastText = text;
            }
            this.setButtonFill(item.button, fill, border);
        }
    }

    private updateOffers(snapshot: V2PlaytestSnapshot): void {
        for (let i = 0; i < this.offerButtons.length; i += 1) {
            const button = this.offerButtons[i];
            const offer = snapshot.offers[i];
            if (offer) {
                const name = towerDisplayName(offer.typeId);
                button.setText(`${name}  ${offer.cost}能量`);
                const enabled = snapshot.canRecruit && snapshot.energy >= offer.cost;
                this.setButtonEnabled(button, enabled);
                this.setButtonFill(button, enabled ? '#1e3a8a' : '#374151', enabled ? '#3b82f6' : '#4b5563');
            } else {
                button.setText(snapshot.pendingDeploymentUid ? '待部署' : '无选项');
                this.setButtonEnabled(button, false);
                this.setButtonFill(button, '#1f2937', '#374151');
            }
        }

        const canRefreshOffers = snapshot.canRefreshOffers;
        this.setButtonEnabled(this.refreshOffersButton, canRefreshOffers);
        this.setButtonFill(
            this.refreshOffersButton,
            canRefreshOffers ? '#1e3a8a' : '#374151',
            canRefreshOffers ? '#3b82f6' : '#4b5563',
        );
        // 刷新按钮文案统一由控制器快照给出的原因决定（UI 只展示，不自行判断规则）
        const refreshText = (() => {
            switch (snapshot.refreshBlockReason) {
                case 'has-offers': return '已有招募选项';
                case 'pending-deployment': return '请先部署已招募炮塔';
                case 'slots-full': return '部署位已满，请先合成释放空位';
                case 'insufficient-energy': return `能量不足（至少 ${snapshot.refreshEnergyShortfall + snapshot.energy}）`;
                case 'ended': return '本局已结束';
                default: return '生成下一组招募选项';
            }
        })();
        this.refreshOffersButton.setText(refreshText);
    }

    private updateActions(snapshot: V2PlaytestSnapshot): void {
        const confirmVisible = Boolean(snapshot.mergeConfirm);
        this.confirmButton.node.active = confirmVisible;
        this.cancelMergeButton.node.active = confirmVisible;
        this.mergeLabel.node.active = true;

        if (snapshot.mergeConfirm) {
            const merge = snapshot.mergeConfirm;
            this.setLabel(
                this.mergeLabel,
                `合成确认\n${towerDisplayName(merge.typeId)} Lv${merge.fromLevel} → Lv${merge.toLevel}\n费用 ${merge.cost}，释放一个槽位`,
            );
            this.setButtonEnabled(this.confirmButton, snapshot.canConfirmMerge);
            this.setButtonFill(
                this.confirmButton,
                snapshot.canConfirmMerge ? '#166534' : '#374151',
                snapshot.canConfirmMerge ? '#22c55e' : '#4b5563',
            );
            this.setButtonEnabled(this.cancelMergeButton, true);
        } else {
            this.setLabel(
                this.mergeLabel,
                snapshot.pendingDeploymentUid
                    ? '请点击高亮空槽完成部署。'
                    : '选择两个同类型、同等级炮塔进行合成。',
            );
        }

        this.startButton.setText(snapshot.nextWaveLabel);
        const canStart = snapshot.canStartNextWave;
        this.setButtonEnabled(this.startButton, canStart);
        this.setButtonFill(
            this.startButton,
            canStart ? '#1d4ed8' : '#374151',
            canStart ? '#60a5fa' : '#4b5563',
        );
    }

    private updateResult(snapshot: V2PlaytestSnapshot): void {
        const ended = snapshot.phase === 'won' || snapshot.phase === 'lost';
        this.resultPanel.active = ended;
        if (ended) {
            this.setLabel(
                this.resultLabel,
                snapshot.phase === 'won'
                    ? `胜利\n击杀 ${snapshot.kills}，漏怪 ${snapshot.leaks}`
                    : `失败\n到达第 ${snapshot.waveIndex} 波，漏怪 ${snapshot.leaks}`,
            );
        }
    }

    private updateArt(snapshot: V2PlaytestSnapshot): void {
        const currentTowers = new Set<string>();
        for (const slot of snapshot.slots) {
            if (!slot.uid || !slot.typeId) {
                continue;
            }
            currentTowers.add(slot.uid);
            const position = this.worldToBattle(slot.x, slot.y);
            let node: Node | null = this.towerArt.get(slot.uid) ?? null;
            if (!node) {
                const tint = slot.typeId === 'rapid' ? new Color(134, 239, 172, 255) : new Color(253, 186, 116, 255);
                const sprite = addArtSprite(this.artRoot, `TowerArt-${slot.uid}`, 'towers/tower_basic', {
                    width: 56,
                    height: 56,
                    x: position.x,
                    y: position.y,
                    tint,
                });
                node = sprite?.node ?? null;
                if (node) {
                    this.towerArt.set(slot.uid, node);
                }
            }
            if (node) {
                node.setPosition(position.x, position.y, 0);
                const scale = 1 + 0.1 * ((slot.level ?? 1) - 1);
                node.setScale(scale, scale, 1);
            }
        }
        for (const [uid, node] of this.towerArt) {
            if (!currentTowers.has(uid)) {
                node.removeFromParent();
                node.destroy();
                this.towerArt.delete(uid);
            }
        }

        const currentEnemies = new Set<number>();
        const render = this.controller.getSimulation().getRenderState();
        for (const enemy of render.enemies) {
            currentEnemies.add(enemy.id);
            const path = this.enemyArtPath(enemy.type);
            let node: Node | null = this.enemyArt.get(enemy.id) ?? null;
            if (!node) {
                const sprite = addArtSprite(this.artRoot, `EnemyArt-${enemy.id}`, path, {
                    width: enemy.radius * 2.2,
                    height: enemy.radius * 2.2,
                    x: enemy.x,
                    y: enemy.y,
                });
                node = sprite?.node ?? null;
                if (node) {
                    this.enemyArt.set(enemy.id, node);
                }
            }
            if (node) {
                node.setPosition(enemy.x, enemy.y, 0);
            }
        }
        for (const [id, node] of this.enemyArt) {
            if (!currentEnemies.has(id)) {
                node.removeFromParent();
                node.destroy();
                this.enemyArt.delete(id);
            }
        }
    }

    private updateEffects(dt: number): void {
        const fx = this.controller.getSimulation().drainFx();
        for (const item of fx) {
            if (item.kind === 'hit') {
                this.effects.push({ x: item.x, y: item.y, age: 0, life: 0.18, radius: item.isCrit ? 22 : 14, kind: item.kind });
            } else if (item.kind === 'explosion') {
                this.effects.push({ x: item.x, y: item.y, age: 0, life: 0.32, radius: item.radius, kind: item.kind });
            } else if (item.kind === 'enemyDeath') {
                this.effects.push({ x: item.x, y: item.y, age: 0, life: 0.24, radius: 20, kind: item.kind });
            }
        }
        for (const effect of this.effects) {
            effect.age += dt;
        }
        this.effects = this.effects.filter((effect) => effect.age < effect.life);
    }

    private drawBattle(snapshot: V2PlaytestSnapshot): void {
        const g = this.battleGraphics;
        g.clear();
        const render = this.controller.getSimulation().getRenderState();

        for (const enemy of render.enemies) {
            const ratio = Math.max(0, Math.min(1, enemy.hp / enemy.maxHp));
            const width = Math.max(34, enemy.radius * 2);
            const y = enemy.y + enemy.radius + 9;
            g.fillColor = toColor('#111827', 220);
            g.roundRect(enemy.x - width / 2, y, width, 5, 2);
            g.fill();
            g.fillColor = ratio > 0.45 ? toColor('#22c55e') : toColor('#ef4444');
            g.roundRect(enemy.x - width / 2, y, width * ratio, 5, 2);
            g.fill();
        }

        for (const bullet of render.bullets) {
            g.fillColor = toColor('#fde68a');
            g.circle(bullet.x, bullet.y, Math.max(3, bullet.radius));
            g.fill();
        }

        for (const effect of this.effects) {
            const progress = effect.age / effect.life;
            const radius = effect.radius * (0.4 + progress * 0.8);
            g.strokeColor = effect.kind === 'explosion' ? toColor('#fb923c', 220) : toColor('#fef3c7', 220);
            g.lineWidth = 3;
            g.circle(effect.x, effect.y, radius);
            g.stroke();
        }

        for (const slot of snapshot.slots) {
            if (!slot.occupied) {
                continue;
            }
            const selected = slot.selected;
            const mergeable = slot.mergeable;
            g.strokeColor = selected ? toColor('#60a5fa') : mergeable ? toColor('#22c55e') : toColor('#94a3b8', 120);
            g.lineWidth = selected || mergeable ? 4 : 2;
            g.circle(slot.x, slot.y, 48);
            g.stroke();
        }
    }

    private restart(): void {
        this.controller.destroy();
        for (const node of this.towerArt.values()) {
            node.removeFromParent();
            node.destroy();
        }
        for (const node of this.enemyArt.values()) {
            node.removeFromParent();
            node.destroy();
        }
        this.towerArt.clear();
        this.enemyArt.clear();
        this.effects = [];
        this.controller = new V2PlaytestController();
        this.update(0);
    }

    private worldToBattle(x: number, y: number): { x: number; y: number } {
        return { x, y };
    }

    private worldToScreen(x: number, y: number): { x: number; y: number } {
        return {
            x: BATTLE_X + x * BATTLE_SCALE,
            y: BATTLE_Y + y * BATTLE_SCALE,
        };
    }

    private enemyArtPath(type: string): string {
        if (type === 'fast') {
            return 'enemies/enemy_fast_purple';
        }
        if (type === 'tank') {
            return 'enemies/enemy_tank_blue';
        }
        if (type === 'boss') {
            return 'enemies/enemy_boss_red';
        }
        return 'enemies/enemy_normal_green';
    }

    private setLabel(label: ReturnType<typeof createLabel>, text: string): void {
        if (label.string !== text) {
            label.string = text;
        }
    }

    private setButtonEnabled(button: UIButton, enabled: boolean): void {
        if (button.isEnabled() !== enabled) {
            button.setEnabled(enabled);
        }
    }

    private setButtonFill(button: UIButton, fill: string, border: string): void {
        const current = this.fillState.get(button.node);
        const key = `${fill}|${border}`;
        if (current !== key) {
            button.setFill(fill);
            button.setBorder(border);
            this.fillState.set(button.node, key);
        }
    }

    /** 创建按钮并接入可开关的输入诊断日志；不改变按钮原有行为。 */
    private createTrackedButton(
        name: string,
        text: string,
        style: ButtonStyle,
        action: () => unknown,
        x: number,
        y: number,
    ): UIButton {
        const button = createButton(
            name,
            this.root,
            text,
            style,
            () => {
                const result = action();
                v2InputLog('BUTTON_CALLBACK', {
                    node: name,
                    result,
                    ...this.describeButton(button),
                    snapshot: this.debugSnapshotBrief(),
                });
            },
            x,
            y,
        );
        this.debugButtons.set(button.node, button);
        if (isV2InputDebugEnabled()) {
            this.attachInputDebug(button, name);
        }
        return button;
    }

    /** 仅在诊断开关打开时注册，记录 TOUCH_START/END/CANCEL 及命中状态。 */
    private attachInputDebug(button: UIButton, name: string): void {
        const node = button.node;
        const logTouch = (type: string, ev?: EventTouch): void => {
            const loc = ev?.getLocation ? ev.getLocation() : null;
            const ui = node.getComponent(UITransform);
            const wp = node.worldPosition;
            v2InputLog(type, {
                node: name,
                active: node.active,
                activeInHierarchy: node.activeInHierarchy,
                enabled: button.isEnabled(),
                worldPosition: { x: Math.round(wp.x * 100) / 100, y: Math.round(wp.y * 100) / 100 },
                contentSize: ui ? { width: ui.contentSize.width, height: ui.contentSize.height } : null,
                scale: { x: Math.round(node.getScale().x * 100) / 100, y: Math.round(node.getScale().y * 100) / 100 },
                touchLocation: loc ? { x: Math.round(loc.x * 100) / 100, y: Math.round(loc.y * 100) / 100 } : null,
                snapshot: this.debugSnapshotBrief(),
            });
        };
        node.on(Node.EventType.TOUCH_START, (ev: EventTouch) => logTouch('TOUCH_START', ev));
        node.on(Node.EventType.TOUCH_END, (ev: EventTouch) => logTouch('TOUCH_END', ev));
        node.on(Node.EventType.TOUCH_CANCEL, (ev: EventTouch) => logTouch('TOUCH_CANCEL', ev));
    }

    private describeButton(button: UIButton): Record<string, unknown> {
        const node = button.node;
        const ui = node.getComponent(UITransform);
        const wp = node.worldPosition;
        return {
            active: node.active,
            activeInHierarchy: node.activeInHierarchy,
            enabled: button.isEnabled(),
            worldPosition: { x: Math.round(wp.x * 100) / 100, y: Math.round(wp.y * 100) / 100 },
            contentSize: ui ? { width: ui.contentSize.width, height: ui.contentSize.height } : null,
            scale: { x: Math.round(node.getScale().x * 100) / 100, y: Math.round(node.getScale().y * 100) / 100 },
        };
    }

    /** 快照关键字段，避免日志打印整个 slots 数组。 */
    private debugSnapshotBrief(): Record<string, unknown> {
        const snapshot = this.controller.getSnapshot();
        return {
            phase: snapshot.phase,
            energy: snapshot.energy,
            offerCount: snapshot.offers.length,
            pendingDeploymentUid: snapshot.pendingDeploymentUid,
            mergeConfirm: snapshot.mergeConfirm ? { typeId: snapshot.mergeConfirm.typeId, cost: snapshot.mergeConfirm.cost } : null,
            canRecruit: snapshot.canRecruit,
            canConfirmMerge: snapshot.canConfirmMerge,
            canStartNextWave: snapshot.canStartNextWave,
            deployedCount: snapshot.deployedCount,
            message: snapshot.message,
        };
    }

    /** 诊断辅助：把当前所有已跟踪按钮的状态打印到控制台（仅 debug 开关打开时）。 */
    debugDumpButtons(): void {
        if (!isV2InputDebugEnabled()) {
            return;
        }
        const buttons: Record<string, unknown> = {};
        for (const [node, button] of this.debugButtons) {
            buttons[node.name] = this.describeButton(button);
        }
        v2InputLog('DUMP_BUTTONS', { snapshot: this.debugSnapshotBrief(), buttons });
    }

    /** 诊断辅助：状态变化时打印关键按钮的 active/enabled（仅 debug 开关打开时，且只在变化时输出）。 */
    private debugTrackState(): void {
        if (!isV2InputDebugEnabled()) {
            return;
        }
        const watch: Array<[string, UIButton]> = [
            ['ConfirmMerge', this.confirmButton],
            ['CancelMerge', this.cancelMergeButton],
            ['RefreshOffers', this.refreshOffersButton],
            ['StartWave', this.startButton],
        ];
        for (const [name, button] of watch) {
            if (!button) {
                continue;
            }
            const node = button.node;
            const key = `${node.active}|${node.activeInHierarchy}|${button.isEnabled()}`;
            if (this.lastDebugState.get(name) !== key) {
                this.lastDebugState.set(name, key);
                v2InputLog('STATE_CHANGE', {
                    node: name,
                    ...this.describeButton(button),
                    snapshot: this.debugSnapshotBrief(),
                });
            }
        }
    }
}
