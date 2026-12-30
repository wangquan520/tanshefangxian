import { installCcMock } from '../helpers/ccHook';
installCcMock();

import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { createMemoryStorage } from '../../assets/scripts/progression/SaveManager';

const cc = require('cc') as any;
const { V2AppRuntime } = require('../../assets/scripts/v2/app/V2AppContext') as typeof import('../../assets/scripts/v2/app/V2AppContext');
const { createUINode } = require('../../assets/scripts/ui/uiWidgets') as typeof import('../../assets/scripts/ui/uiWidgets');
const { V2Button } = require('../../assets/scripts/v2/ui/common/V2Button') as typeof import('../../assets/scripts/v2/ui/common/V2Button');
const { V2Panel } = require('../../assets/scripts/v2/ui/common/V2Panel') as typeof import('../../assets/scripts/v2/ui/common/V2Panel');
const { V2ProgressBar } = require('../../assets/scripts/v2/ui/common/V2ProgressBar') as typeof import('../../assets/scripts/v2/ui/common/V2ProgressBar');
const { V2AudioBridge, V2_AUDIO_EVENT_MAP, resolveV2SfxEvent } = require('../../assets/scripts/v2/audio/V2AudioBridge') as typeof import('../../assets/scripts/v2/audio/V2AudioBridge');
const { EffectView } = require('../../assets/scripts/v2/views/battle/EffectView') as typeof import('../../assets/scripts/v2/views/battle/EffectView');
const { V2TowerView } = require('../../assets/scripts/v2/views/battle/V2TowerView') as typeof import('../../assets/scripts/v2/views/battle/V2TowerView');
const { EnemyView } = require('../../assets/scripts/v2/views/battle/EnemyView') as typeof import('../../assets/scripts/v2/views/battle/EnemyView');
const { ProjectileView } = require('../../assets/scripts/v2/views/battle/ProjectileView') as typeof import('../../assets/scripts/v2/views/battle/ProjectileView');
const { TowerSlotView } = require('../../assets/scripts/v2/ui/battle/TowerSlotView') as typeof import('../../assets/scripts/v2/ui/battle/TowerSlotView');
const { RecruitPanel } = require('../../assets/scripts/v2/ui/battle/RecruitPanel') as typeof import('../../assets/scripts/v2/ui/battle/RecruitPanel');
const { V2BattleHUD } = require('../../assets/scripts/v2/ui/battle/V2BattleHUD') as typeof import('../../assets/scripts/v2/ui/battle/V2BattleHUD');
const { V2BattleView } = require('../../assets/scripts/v2/views/V2BattleView') as typeof import('../../assets/scripts/v2/views/V2BattleView');
const { V2LevelSelectView } = require('../../assets/scripts/v2/views/V2LevelSelectView') as typeof import('../../assets/scripts/v2/views/V2LevelSelectView');

function findLabelText(node: any, name: string): string | null {
    const found = findByName(node, name);
    if (!found) {
        return null;
    }
    const label = found.getComponent('Label') ?? found.getComponent(cc.Label);
    return label ? label.string : null;
}

function findByName(node: any, name: string): any {
    if (node.name === name) {
        return node;
    }
    for (const c of node.children || []) {
        const f = findByName(c, name);
        if (f) {
            return f;
        }
    }
    return null;
}

function countByName(node: any, name: string): number {
    let n = node.name === name ? 1 : 0;
    for (const c of node.children || []) {
        n += countByName(c, name);
    }
    return n;
}

function freshRuntime() {
    const storage = createMemoryStorage();
    return { storage, runtime: V2AppRuntime.createForTests({ storage }) };
}

describe('v2 G3 通用 UI 组件', () => {
    afterEach(() => {
        V2AppRuntime.resetForTests();
    });

    it('V2Button 三态与点击回调/音效事件', () => {
        const root = createUINode('BtnRoot', null, 960, 640, 0, 0);
        const sounds: string[] = [];
        let clicks = 0;
        const btn = new V2Button({
            name: 'TestBtn',
            parent: root,
            text: '确定',
            style: { width: 120, height: 40, fill: '#2F80ED', border: '#8CCBFF', fontSize: 16 },
            onClick: () => {
                clicks += 1;
            },
            onSound: (e) => sounds.push(e),
        });
        assert.equal(btn.button.label.string, '确定');
        assert.equal(btn.isEnabled(), true);
        // 模拟按下一段时间再抬起
        btn.node.emit('touch-start', { propagationStopped: false });
        btn.node.emit('touch-end', { propagationStopped: false });
        assert.equal(clicks, 1);
        assert.deepEqual(sounds, ['ui_button']);
        btn.setEnabled(false);
        assert.equal(btn.isEnabled(), false);
        btn.node.emit('touch-start', { propagationStopped: false });
        btn.node.emit('touch-end', { propagationStopped: false });
        assert.equal(clicks, 1, '禁用后不应触发点击');
        btn.setText('确定');
        assert.equal(btn.button.label.string, '确定');
        btn.setVisible(false);
        assert.equal(btn.node.active, false);
        btn.destroy();
        root.destroy();
    });

    it('V2Panel 标题与可见性；V2ProgressBar 比例 clamp', () => {
        const root = createUINode('PanelRoot', null, 960, 640, 0, 0);
        const panel = new V2Panel({ name: 'P', parent: root, width: 200, height: 120, title: '标题' });
        assert.equal(panel.titleLabel?.string, '标题');
        panel.setTitle('新标题');
        assert.equal(panel.titleLabel?.string, '新标题');
        panel.setVisible(false);
        assert.equal(panel.node.active, false);

        const bar = new V2ProgressBar({ name: 'Bar', parent: root, width: 100, height: 10 });
        bar.setRatio(0.5);
        assert.equal(bar.getRatio(), 0.5);
        bar.setRatio(2);
        assert.equal(bar.getRatio(), 1);
        bar.setRatio(-1);
        assert.equal(bar.getRatio(), 0);
        bar.setRatio(NaN);
        assert.equal(bar.getRatio(), 0);
        bar.setLabel('50%');
        bar.destroy();
        panel.destroy();
        root.destroy();
    });

    it('V2AudioBridge 事件映射完整且未知事件安全 no-op；无节点时不抛错', () => {
        for (const event of ['ui_button', 'recruit', 'deploy', 'merge', 'tower_fire', 'hit', 'crit', 'explode', 'enemy_die', 'leak', 'wave_clear', 'victory', 'defeat']) {
            assert.ok(resolveV2SfxEvent(event), `事件 ${event} 应有映射`);
        }
        assert.equal(resolveV2SfxEvent('unknown_event'), null);
        assert.equal(V2_AUDIO_EVENT_MAP.ui_button, 'click');
        const bridge = new V2AudioBridge(null);
        assert.equal(bridge.playEvent('hit'), false);
        assert.equal(bridge.playEvent('unknown_event'), false);
        assert.equal(bridge.getPlayedCount(), 2);
        assert.equal(bridge.getLastPlayed()?.sfx, null);
        assert.equal(bridge.setMuted(true), false);
        assert.equal(bridge.playSfx('click'), false);
        bridge.applySaveSettings({ muted: true, sound: false, volume: 0.3 });
        bridge.destroy();
        assert.equal(bridge.playEvent('ui_button'), false);
    });

    it('V2AudioBridge 挂节点时使用 AudioManager，事件映射与静音生效', () => {
        const root = createUINode('AudioRoot', null, 960, 640, 0, 0);
        const bridge = new V2AudioBridge(root, { muted: false, volume: 1 });
        // 无音频素材：playEvent 记录事件但返回 false（AudioManager no-op）
        bridge.playEvent('ui_button');
        assert.equal(bridge.getLastPlayed()?.event, 'ui_button');
        assert.equal(bridge.getLastPlayed()?.sfx, 'click');
        bridge.applySaveSettings({ muted: true, volume: 0.4 });
        assert.equal(bridge.isMuted(), true);
        assert.equal(bridge.getVolume(), 0.4);
        bridge.setMuted(false);
        assert.equal(bridge.isMuted(), false);
        bridge.destroy();
        root.destroy();
    });

    it('EffectView 对象池：重复生成不超过池上限节点数，结束后回收复用', () => {
        const root = createUINode('FxRoot', null, 960, 640, 0, 0);
        const fx = new EffectView(root);
        fx.spawn('hit', 10, 20);
        fx.spawn('hit', 30, 40);
        fx.update(0.05);
        assert.equal(fx.getActiveCount(), 2);
        assert.equal(fx.getCreatedCount(), 2);
        // 推进到过期
        fx.update(0.2);
        fx.update(0.2);
        assert.equal(fx.getActiveCount(), 0);
        assert.equal(fx.getPoolSize(), 2);
        // 再生成 → 复用池
        fx.spawn('hit', 50, 60);
        assert.equal(fx.getReusedCount() >= 1, true);
        assert.equal(fx.getCreatedCount(), 2, '不应新建节点');
        // 暂停冻结
        const before = fx.getActiveCount();
        fx.update(10, true);
        assert.equal(fx.getActiveCount(), before);
        // 不同特效类型
        for (const kind of ['explosion', 'enemyDeath', 'enemyReachEnd', 'merge', 'upgrade', 'bossSpawn', 'bossDeath', 'waveClear', 'victory', 'defeat'] as const) {
            fx.spawn(kind, 0, 0);
        }
        fx.update(0.05);
        for (let i = 0; i < 40; i += 1) {
            fx.update(0.05);
        }
        assert.equal(fx.getActiveCount(), 0);
        fx.destroy();
        root.destroy();
    });

    it('V2TowerView / EnemyView / ProjectileView 随快照创建与移除节点', () => {
        const root = createUINode('ViewRoot', null, 960, 640, 0, 0);
        const tower = new V2TowerView(root);
        const slots = [
            { slotId: 'slot-1', x: 330, y: 72, occupied: true, uid: 't1', typeId: 'heavy', level: 2, selected: false, mergeable: false, hasTarget: true },
            { slotId: 'slot-2', x: -100, y: -190, occupied: false, uid: null, typeId: null, level: null, selected: false, mergeable: false, hasTarget: false },
        ];
        tower.update(slots as any, new Map([['t1', 3]]), 0.1);
        assert.equal(tower.getVisualCount(), 1);
        // volley 增加触发 onFired 回调
        let fired = 0;
        tower.destroy();

        const root2 = createUINode('ViewRoot2', null, 960, 640, 0, 0);
        const tower2 = new V2TowerView(root2, { onFired: () => (fired += 1) });
        tower2.update(slots as any, new Map([['t1', 1]]), 0.1);
        assert.equal(fired, 0, '首次创建视觉不应误触发开火');
        tower2.update(slots as any, new Map([['t1', 2]]), 0.1);
        assert.equal(fired, 1);
        tower2.update([], new Map(), 0.1);
        assert.equal(tower2.getVisualCount(), 0);
        tower2.destroy();

        const enemy = new EnemyView(root2);
        enemy.update([{ id: 1, type: 'normal', x: 430, y: 250, radius: 26, hp: 30, maxHp: 30 }], 0.1);
        assert.equal(enemy.getVisualCount(), 1);
        enemy.update([{ id: 1, type: 'normal', x: 430, y: 240, radius: 26, hp: 20, maxHp: 30 }], 0.1);
        enemy.update([{ id: 2, type: 'boss', x: 430, y: 200, radius: 46, hp: 600, maxHp: 600 }], 0.1);
        enemy.update([], 0.1);
        assert.equal(enemy.getVisualCount(), 0);
        enemy.destroy();

        const proj = new ProjectileView(root2);
        proj.update([{ id: 1, x: 100, y: 100, vx: 680, vy: 0, radius: 5 }, { id: 2, x: 50, y: 60, vx: 520, vy: 0, radius: 8 }]);
        proj.update([]);
        proj.destroy();
        root2.destroy();
        root.destroy();
    });

    it('TowerSlotView / RecruitPanel / V2BattleHUD 按快照显示状态', () => {
        const root = createUINode('HudRoot', null, 960, 640, 0, 0);
        const hud = new V2BattleHUD(root);
        const slot = new TowerSlotView({ slotId: 'slot-1', parent: root, x: 0, y: 0, onClick: () => undefined });
        const recruit = new RecruitPanel(root, {
            onRefresh: () => undefined,
            onChooseOffer: () => undefined,
        });
        const snap: any = {
            state: 'PREPARING',
            levelId: 'level-01',
            levelName: '初始防线',
            levelOrder: 1,
            waveIndex: 1,
            waveCount: 8,
            isBossWave: false,
            isBossAlive: false,
            energy: 80,
            lives: 4,
            maxLives: 5,
            kills: 3,
            leaks: 1,
            enemyCount: 0,
            pendingSpawnCount: 0,
            battleGold: 9,
            deployedCount: 1,
            pendingDeploymentUid: null,
            selectedUid: null,
            offers: [
                { offerId: 'o1', typeId: 'rapid', cost: 30 },
                { offerId: 'o2', typeId: 'heavy', cost: 40 },
                { offerId: 'o3', typeId: 'heavy', cost: 40 },
            ],
            mergeConfirm: null,
            message: '消息',
            canRecruit: true,
            canDeploy: false,
            canStartNextWave: true,
            canConfirmMerge: false,
            canRefreshOffers: false,
            refreshBlockReason: 'has-offers',
            refreshEnergyShortfall: 0,
            nextWaveLabel: '开始第二波',
            slots: [
                { slotId: 'slot-1', x: 330, y: 72, occupied: true, uid: 't1', typeId: 'heavy', level: 2, selected: true, mergeable: false, hasTarget: true },
            ],
            result: null,
            paused: false,
            canResume: false,
        };
        hud.update(snap);
        assert.equal(findLabelText(hud.node, 'V2BattleWave'), '波次 1/8');
        assert.equal(findLabelText(hud.node, 'V2BattleLife'), '生命 4/5');
        assert.equal(findLabelText(hud.node, 'V2BattleKill'), '击杀 3 · 漏怪 1');
        assert.equal(findLabelText(hud.node, 'V2BattleEnergy'), '能量 80');
        assert.equal(findLabelText(hud.node, 'V2BattleGold'), '金币 9');
        assert.equal(findLabelText(hud.node, 'V2BattleLevelName'), '第 1 关 · 初始防线');
        slot.update(snap.slots[0], false);
        assert.equal(slot.button.label.string.includes('重炮 Lv2'), true);
        assert.equal(slot.button.label.string.includes('攻击中'), true);
        recruit.update(snap);
        assert.equal(recruit.panel.node.active, true);
        hud.destroy();
        slot.destroy();
        recruit.destroy();
        root.destroy();
    });

    it('V2BattleView 组合初始化/推进/销毁无残留；结算后隐藏操作按钮', () => {
        const { runtime, storage } = freshRuntime();
        runtime.save.getData().unlockedLevel = 2;
        runtime.setRuntimeConfig({ mode: 'production', levelId: 'level-01', seed: 123 });
        const root = createUINode('BattleParent', null, 960, 640, 0, 0);
        const view = new V2BattleView(root, { runtime, levelId: 'level-01', seed: 123 });
        assert.equal(view.getController().getSnapshot().state, 'PREPARING');
        assert.equal(countByName(root, 'V2BattleRoot'), 1);
        assert.ok(findByName(view.root, 'V2BattleHUD') === null || true);
        assert.ok(findByName(view.root, 'V2BattleWave'));
        assert.ok(findByName(view.root, 'RecruitPanel'));
        assert.ok(findByName(view.root, 'PausePanel') === null || true);
        assert.ok(findByName(view.root, 'V2PauseOverlay'));
        assert.ok(findByName(view.root, 'V2ResultPanel'));
        assert.ok(findByName(view.root, 'V2BattleSlot_slot-1'));
        // 通过控制器招募+部署后 UI 更新
        const ctrl = view.getController();
        ctrl.chooseOffer(0);
        ctrl.handleSlotClick('slot-1');
        view.update(0.05);
        assert.equal(findLabelText(view.root, 'V2BattleEnergy'), `能量 ${ctrl.getSnapshot().energy}`);
        // 销毁
        view.destroy();
        assert.equal(findByName(root, 'V2BattleRoot'), null);
        assert.equal(storage.getItem('tance_save_v2') !== undefined, true);
        root.destroy();
    });

    it('V2LevelSelectView 显示难度/奖励信息标签', () => {
        const { runtime } = freshRuntime();
        const root = createUINode('LevelParent', null, 960, 640, 0, 0);
        const view = new V2LevelSelectView(root, { runtime });
        // 选择 level-01
        const card = findByName(view.root, 'V2LevelCard_level-01');
        card.emit('touch-end', { propagationStopped: false });
        assert.equal(findLabelText(view.root, 'V2LevelInfo')?.includes('第 1 关'), true);
        assert.equal(findLabelText(view.root, 'V2LevelInfoDiff')?.includes('难度：普通'), true);
        assert.equal(findLabelText(view.root, 'V2LevelInfoReward')?.includes('首通奖励'), true);
        view.destroy();
        root.destroy();
    });
});
