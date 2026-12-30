/**
 * GameManager 端到端流程测试（借助 tests/mocks/ccMock + tests/helpers/ccHook 在 Node 中驱动组件层）
 *
 * 方案说明：
 *  - 顶层先 installCcMock()：拦截 `require('cc')` → tests/mocks/ccMock.ts（不影响 types/cc.d.ts 与 npm run typecheck）；
 *  - 用 `require()` 加载依赖 'cc' 的 GameManager / UI / 战斗组件（避免 TS 静态 import 被提升到 hook 之前）；
 *  - 通过真实的触摸事件（Node.emit(TOUCH_START/TOUCH_END)）点击运行时构建的按钮节点，覆盖：
 *      1) 完整流程：主菜单 → 开始 → 战斗 → 技能三选一 → 胜利结算 → 下一关 / 再玩一次 / 返回主菜单；
 *      2) 失败流程：只入账击杀金币、不标记通关、无虚假复活；
 *      3) 暂停 / 继续、skill_select 阶段暂停按钮不可用；
 *      4) 对象池：退出战斗后 active 清零、节点复用不重复创建；
 *      5) 点击反射镜旋转：UI 坐标 → uiToSim → rotateMirror，node.angle 与仿真一致（Cocos 逆时针为正）；
 *      6) 重复触发 battleWin / battleLose 不重复发金币；广告未配置时金币翻倍按钮隐藏；配置后翻倍生效且不重复；
 *      7) onDestroy 后事件监听清空、迟到回调不抛错；
 *      8) 存档损坏回退、切后台自动保存 + 自动暂停 + 回前台保留暂停；
 *      9) 购买永久升级后立即落盘；
 *     10) 新手引导提示条步骤流转（第 1 关首次进入）与 Boss 波血条（用 sim 状态直接驱动 BattleUI）。
 *
 * 注意：ccMock 中 Node.destroy / active 是简化实现，测试只断言业务可见的行为，不模拟渲染。
 */

import { describe, it, beforeEach, afterEach, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { installCcMock } from './helpers/ccHook';

// 必须在加载任何依赖 'cc' 的模块之前安装 hook
installCcMock();

const cc = require('cc') as any;
const { GameManager } = require('../assets/scripts/core/GameManager') as typeof import('../assets/scripts/core/GameManager');
const { eventBus } = require('../assets/scripts/core/EventManager') as typeof import('../assets/scripts/core/EventManager');
const { SAVE_KEY, createDefaultSave, createMemoryStorage } = require('../assets/scripts/progression/SaveManager') as typeof import('../assets/scripts/progression/SaveManager');
const { GameConfig } = require('../assets/scripts/core/ConfigManager') as typeof import('../assets/scripts/core/ConfigManager');
const { wechatAdapter, configureAdUnitIds, resetAdUnitIds, resetAdCache, getAdUnitIds, getBossState } = (() => {
    const wc = require('../assets/scripts/platform/WeChatAdapter') as typeof import('../assets/scripts/platform/WeChatAdapter');
    const bvh = require('../assets/scripts/core/BattleViewHelpers') as typeof import('../assets/scripts/core/BattleViewHelpers');
    return { ...wc, getBossState: bvh.getBossState };
})();

// ----------------------------------------------------------------------
// 测试公共工具
// ----------------------------------------------------------------------

/** 原始全局 wx（可能为 undefined） */
const originalWx = (globalThis as { wx?: unknown }).wx;

/** 已启动但用例失败时可能未手动销毁的 GameManager，afterEach 统一清理事件监听 */
const activeGames: Array<{ onDestroy?: () => void }> = [];

/** 设置/删除 globalThis.wx */
function setWx(value: unknown): void {
    if (value === undefined) {
        delete (globalThis as { wx?: unknown }).wx;
    } else {
        (globalThis as { wx?: unknown }).wx = value;
    }
}

/** 每个测试独立的存档存储：重置 wechatAdapter 缓存的 storage 为新的内存存储 */
function freshStorage(initial?: Record<string, string>): ReturnType<typeof createMemoryStorage> {
    const storage = createMemoryStorage(initial);
    (wechatAdapter as unknown as { _storage: unknown })._storage = storage;
    return storage;
}

/** 记录并屏蔽测试期间预期的 console.warn / console.error（如资源缺失、损坏存档警告） */
let savedWarn: typeof console.warn | null = null;
let savedError: typeof console.error | null = null;
let warnLogs: string[] = [];
let errorLogs: string[] = [];
/** 原始 Math.random（n1：用例中覆盖后必须在 afterEach 恢复） */
const originalRandom = Math.random;

before(() => {
    savedWarn = console.warn;
    savedError = console.error;
    console.warn = (...args: unknown[]): void => {
        warnLogs.push(args.map(String).join(' '));
    };
    console.error = (...args: unknown[]): void => {
        errorLogs.push(args.map(String).join(' '));
    };
});

after(() => {
    if (savedWarn) console.warn = savedWarn;
    if (savedError) console.error = savedError;
    Math.random = originalRandom;
});

beforeEach(() => {
    warnLogs = [];
    errorLogs = [];
    resetAdCache();
    resetAdUnitIds();
    setWx(undefined);
    // 默认关闭随机暴击（确定性流程验证）；需要真实随机的用例可自行覆盖
    Math.random = (): number => 0.99;
});

afterEach(() => {
    while (activeGames.length > 0) {
        const gm = activeGames.pop();
        try {
            gm?.onDestroy?.();
        } catch {
            // 用例已自行销毁或组件处于异常状态时，不掩盖原始断言失败。
        }
    }
    setWx(originalWx);
    resetAdUnitIds();
    resetAdCache();
    // n1：恢复全局 Math.random，避免污染同进程内其他测试文件
    Math.random = originalRandom;
});

/** 等待若干毫秒（驱动异步资源加载回调和广告 Promise） */
function delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 构造挂有 GameManager 的 Canvas 根节点 */
function makeCanvas(width = 960, height = 640): { root: any; gm: any } {
    const root = new cc.Node('Canvas');
    const ui = root.addComponent(cc.UITransform);
    ui.setContentSize(width, height);
    const gm = root.addComponent(GameManager);
    return { root, gm };
}

/** 递归查找节点（按 name） */
function findNode(node: any, name: string): any {
    if (!node) {
        return null;
    }
    if (node.name === name) {
        return node;
    }
    const children: any[] = node.children ?? [];
    for (const c of children) {
        const found = findNode(c, name);
        if (found) {
            return found;
        }
    }
    return null;
}

/** 递归查找全部同名节点 */
function findAllNodes(node: any, name: string, out: any[] = []): any[] {
    if (!node) {
        return out;
    }
    if (node.name === name) {
        out.push(node);
    }
    for (const c of node.children ?? []) {
        findAllNodes(c, name, out);
    }
    return out;
}

/** 模拟点击一个按钮节点（发出 TOUCH_START + TOUCH_END，与真实触摸一致带冒泡阻止） */
function tap(node: any): void {
    assert.ok(node, '待点击的按钮节点应存在');
    assert.equal(node.activeInHierarchy, true, `按钮 ${node.name} 应处于激活可见状态`);
    node.emit(cc.Node.EventType.TOUCH_START, new cc.EventTouch(0, 0));
    node.emit(cc.Node.EventType.TOUCH_END, new cc.EventTouch(0, 0));
}

/** 启动 GameManager（调用 start），返回 { root, gm, g } */
function bootGame(width = 960, height = 640): { root: any; gm: any; g: any } {
    const { root, gm } = makeCanvas(width, height);
    gm.start();
    activeGames.push(gm);
    return { root, gm, g: gm as any };
}

/** 给存档设置满级永久升级（让第 1 关可在合理步数内通关） */
function maxUpgrades(g: any): void {
    const sm = g.saveManager;
    sm.setUpgradeLevel('attack', 5);
    sm.setUpgradeLevel('fireSpeed', 5);
    sm.setUpgradeLevel('life', 3);
}

/** 按敌人当前速度沿路径外推 t 秒，得到子弹到达时的拦截位置。 */
function predictEnemyPosition(enemy: any, path: any[] | undefined, travelSec: number): { x: number; y: number } {
    let x = enemy.x;
    let y = enemy.y;
    if (!path || path.length === 0) {
        return { x, y };
    }
    let remaining = Math.max(0, travelSec) * enemy.speed;
    let index = Math.min(Math.max(0, enemy.pathIndex ?? 0), path.length - 1);
    while (remaining > 0 && index < path.length) {
        const waypoint = path[index];
        const dx = waypoint.x - x;
        const dy = waypoint.y - y;
        const distance = Math.hypot(dx, dy);
        if (distance <= remaining) {
            x = waypoint.x;
            y = waypoint.y;
            remaining -= distance;
            index++;
        } else {
            x += (dx / distance) * remaining;
            y += (dy / distance) * remaining;
            remaining = 0;
        }
    }
    return { x, y };
}

/**
 * 端到端测试模拟一名会预判走位的玩家：优先拦截离镜面最近的敌人，
 * 并把镜面转到预测弹道。15° 点击步进、旋转方向和输入映射由交互单测覆盖。
 */
function autoAimMirror(g: any): void {
    if (!g.sim || g.state !== 'battle') {
        return;
    }
    const state = g.sim.getRenderState();
    const enemies = state.enemies ?? [];
    const mirror = state.mirrors?.[0];
    if (enemies.length === 0 || !mirror) {
        return;
    }
    const target = enemies.reduce((best: any, e: any) => {
        if (!best) {
            return e;
        }
        const dBest = Math.hypot(best.x - mirror.x, best.y - mirror.y);
        const dCurrent = Math.hypot(e.x - mirror.x, e.y - mirror.y);
        return dCurrent < dBest ? e : best;
    }, null);
    if (!target) {
        return;
    }
    const path = g.sim.battlefield?.enemyPath;
    const currentDistance = Math.hypot(target.x - mirror.x, target.y - mirror.y);
    const predicted = predictEnemyPosition(target, path, currentDistance / GameConfig.tower.bulletSpeed);
    const outgoingDeg = Math.atan2(predicted.y - mirror.y, predicted.x - mirror.x) * 180 / Math.PI;
    const mirrorDeg = ((outgoingDeg / 2) % 180 + 180) % 180;
    g.sim.setMirrorAngle(mirrorDeg);
}

/** 推进 GameManager 若干步（每步 dt 秒），自动瞄准并选择输出向技能；返回步数 */
function runUntilResult(g: any, maxSteps = 60000, dt = 0.016, autoAim = true): number {
    const skillPriority = [
        'multi_shot', 'strong_bullet', 'pierce_bullet', 'split_bullet',
        'explosive_bullet', 'chain_lightning', 'bounce_up', 'reflect_damage',
        'crit_up', 'boomerang',
    ];
    let steps = 0;
    while (g.state !== 'result' && steps < maxSteps) {
        if (g.state === 'skill_select') {
            const choices = g.sim.getPendingSkillChoices();
            assert.ok(choices.length > 0, 'skill_select 阶段应有候选');
            const chosen = choices.find((c: any) => skillPriority.includes(c.id)) ?? choices[0];
            g.onSkillPicked(chosen.id);
        }
        if (autoAim) {
            autoAimMirror(g);
        }
        g.update(dt);
        steps++;
    }
    return steps;
}

/** 推进直到进入 skill_select（自动不选技能）；到达返回步数，否则返回 -1 */
function runUntilSkillSelect(g: any, maxSteps = 5000, dt = 0.05): number {
    let steps = 0;
    while (steps < maxSteps) {
        if (g.state === 'skill_select') {
            return steps;
        }
        g.update(dt);
        steps++;
    }
    return -1;
}

/** 通过暂停遮罩「返回主菜单」按钮退出当前战斗 */
function exitBattleViaPause(root: any, g: any): void {
    const pauseBtn = findNode(root, 'PauseButton');
    tap(pauseBtn);
    assert.equal(g.state, 'paused', '点击暂停后应进入 paused');
    tap(findNode(root, 'ExitButton'));
    assert.equal(g.state, 'main_menu', '暂停遮罩「返回主菜单」后应回到 main_menu');
}

// ----------------------------------------------------------------------
// 1) 完整流程
// ----------------------------------------------------------------------

describe('GameManager 完整流程（主菜单 → 战斗 → 技能选择 → 胜利结算 → 下一关/再玩/主菜单）', () => {
    it('start 后进入主菜单；点击开始游戏进入战斗；满升级下可通关并正确结算', () => {
        freshStorage();
        const { root, gm, g } = bootGame();
        assert.equal(g.state, 'main_menu');
        assert.equal(g.mainUI.getView(), 'main');
        assert.equal(findNode(root, 'MainUI').active, true);
        assert.equal(findNode(root, 'BattleRoot').active, false);
        assert.equal(findNode(root, 'BattleUI').active, false);

        // 点击「开始游戏」→ 第 1 关
        maxUpgrades(g);
        tap(findNode(root, 'StartButton'));
        assert.equal(g.state, 'battle');
        assert.equal(g.level, 1);
        assert.equal(g.mainUI.getView(), 'main');
        assert.equal(findNode(root, 'MainUI').active, false);
        assert.equal(findNode(root, 'BattleRoot').active, true);
        assert.equal(findNode(root, 'BattleUI').active, true);

        // 推进：期间应进入 skill_select 并自动选择技能
        let skillSelectSeen = 0;
        let steps = 0;
        const originalOnSkillPicked = g.onSkillPicked.bind(g);
        g.onSkillPicked = (skillId: string): void => {
            skillSelectSeen++;
            originalOnSkillPicked(skillId);
        };
        steps = runUntilResult(g);
        assert.ok(steps < 20000, '应在限定步数内到达结算');
        assert.equal(g.state, 'result');
        assert.equal(skillSelectSeen, 4, '第 2/4/6/8 波后共 4 次技能选择');

        const rb = g.resultBase;
        assert.equal(rb.won, true);
        assert.equal(rb.level, 1);
        assert.equal(rb.rewardGold, 40, '第 1 关通关奖励 40');
        assert.ok(rb.battleGold > 0, '击杀金币应大于 0');
        assert.ok(rb.killCount > 0, '击杀数应大于 0');

        // 存档：金币 = 击杀金币 + 通关奖励；clearedLevels 含 1；bestLevel 2；tutorialDone
        const save = g.save;
        assert.equal(save.gold, rb.battleGold + rb.rewardGold);
        assert.deepEqual(save.clearedLevels, [1]);
        assert.equal(save.bestLevel, 2);
        assert.equal(save.tutorialDone, true, '第 1 关通关后新手引导标记完成');
        const persisted = JSON.parse((wechatAdapter.storage as any).getItem(SAVE_KEY) as string);
        assert.equal(persisted.gold, save.gold, '通关必须落盘');
        assert.deepEqual(persisted.clearedLevels, [1]);
        assert.equal(persisted.tutorialDone, true);

        // 结算界面：ResultUI 显示；下一关 / 再玩 / 返回主菜单 三个按钮都存在；未配置广告 → 无金币翻倍按钮
        assert.equal(g.resultUI.isShowing(), true);
        assert.equal(findNode(root, 'ResultOverlay').active, true);
        assert.ok(findNode(root, 'NextLevelButton'), '第 1 关胜利应提供「下一关」');
        assert.ok(findNode(root, 'ReplayWonButton'));
        assert.ok(findNode(root, 'ExitWinButton'));
        assert.equal(findNode(root, 'GoldDoubleButton'), null, '广告未配置时金币翻倍按钮应隐藏');
        assert.equal(findNode(root, 'ReviveButton'), null);

        // 点击「下一关」→ 第 2 关战斗
        tap(findNode(root, 'NextLevelButton'));
        assert.equal(g.state, 'battle');
        assert.equal(g.level, 2);
        assert.equal(g.sim.level, 2);
        assert.equal(g.resultUI.isShowing(), false);
        assert.equal(findNode(root, 'ResultOverlay').active, false);

        gm.onDestroy();
        root.destroy();
    });

    it('胜利结算 → 再玩一次（重开本关）→ 再次胜利 → 返回主菜单', () => {
        freshStorage();
        const { root, gm, g } = bootGame();
        maxUpgrades(g);
        tap(findNode(root, 'StartButton'));
        assert.equal(g.state, 'battle');
        runUntilResult(g);
        assert.equal(g.state, 'result');
        assert.equal(g.resultBase.won, true);

        // 再玩一次：重开第 1 关（清空本局状态、保留存档金币）
        const goldBeforeReplay = g.save.gold;
        tap(findNode(root, 'ReplayWonButton'));
        assert.equal(g.state, 'battle');
        assert.equal(g.level, 1);
        assert.equal(g.sim.level, 1);
        assert.equal(g.sim.waveIndex, 0, '重开应从第 0 波准备开始');
        assert.equal(g.sim.battleGold, 0);
        assert.equal(g.goldDoubled, false);
        assert.equal(g.save.gold, goldBeforeReplay, '重开不改变已入账金币');

        // 第二次通关（此前已通关第 1 关，不再重复标记通关但金币正常入账）
        runUntilResult(g);
        assert.equal(g.state, 'result');
        assert.equal(g.resultBase.won, true);
        assert.equal(g.save.gold, goldBeforeReplay + g.resultBase.battleGold + g.resultBase.rewardGold);

        // 返回主菜单
        tap(findNode(root, 'ExitWinButton'));
        assert.equal(g.state, 'main_menu');
        assert.equal(g.resultUI.isShowing(), false);
        assert.equal(findNode(root, 'BattleRoot').active, false);
        assert.equal(findNode(root, 'MainUI').active, true);
        assert.equal(g.mainUI.getView(), 'main');

        gm.onDestroy();
        root.destroy();
    });

    it('主菜单「关卡选择」：第 1 关已通关后可点击第 2 关进入；未解锁关卡不可进入', () => {
        freshStorage();
        const { root, gm, g } = bootGame();
        // 点击「关卡选择」
        tap(findNode(root, 'LevelSelectButton'));
        assert.equal(g.mainUI.getView(), 'levels');
        // 第 2 关卡片存在但未解锁：点击不应进入战斗
        const card2 = findNode(root, 'LevelCard_2');
        assert.ok(card2, '第 2 关卡片应存在');
        card2.emit(cc.Node.EventType.TOUCH_END, new cc.EventTouch(0, 0));
        assert.equal(g.state, 'main_menu', '未解锁关卡点击后仍停留在主菜单');
        // 第 1 关卡片可点击进入
        const card1 = findNode(root, 'LevelCard_1');
        card1.emit(cc.Node.EventType.TOUCH_END, new cc.EventTouch(0, 0));
        assert.equal(g.state, 'battle');
        assert.equal(g.level, 1);

        gm.onDestroy();
        root.destroy();
    });
});

// ----------------------------------------------------------------------
// 2) 失败流程
// ----------------------------------------------------------------------

describe('GameManager 失败流程', () => {
    it('默认属性不旋转反射镜 → 第 2 波防线失守：只入账击杀金币、不标记通关、无复活按钮', () => {
        freshStorage();
        const { root, gm, g } = bootGame();
        tap(findNode(root, 'StartButton'));
        assert.equal(g.state, 'battle');
        const steps = runUntilResult(g, 20000, 0.05, false);
        assert.ok(steps < 5000, '应在限定步数内失败');
        assert.equal(g.state, 'result');
        assert.equal(g.resultBase.won, false);
        assert.equal(g.resultBase.level, 1);
        assert.equal(g.resultBase.rewardGold, 0, '失败不发放通关奖励');
        assert.ok(g.resultBase.battleGold > 0, '失败前应有击杀金币');
        assert.ok(g.resultBase.waveIndex >= 1);

        const save = g.save;
        assert.equal(save.gold, g.resultBase.battleGold, '失败只入账击杀金币');
        assert.deepEqual(save.clearedLevels, [], '失败不标记通关');
        assert.equal(save.bestLevel, 1, '失败不更新最高关卡');
        assert.equal(save.tutorialDone, false, '失败不标记新手引导完成');
        assert.equal(save.totalKills, g.resultBase.killCount);

        // 持久化落盘
        const persisted = JSON.parse((wechatAdapter.storage as any).getItem(SAVE_KEY) as string);
        assert.equal(persisted.gold, g.resultBase.battleGold);
        assert.deepEqual(persisted.clearedLevels, []);

        // UI：失败界面存在重新挑战/返回主菜单，没有复活/下一关/金币翻倍按钮
        assert.equal(g.resultUI.isShowing(), true);
        assert.ok(findNode(root, 'RetryButton'));
        assert.ok(findNode(root, 'ExitLoseButton'));
        assert.equal(findNode(root, 'ReviveButton'), null, '不存在广告/金币复活按钮');
        assert.equal(findNode(root, 'NextLevelButton'), null);
        assert.equal(findNode(root, 'GoldDoubleButton'), null);
        assert.equal(findNode(root, 'ReviveTip') !== null, true, '失败界面保留“已击杀金币仍保留”的提示文案');

        // 重新挑战 → 进入第 1 关战斗
        tap(findNode(root, 'RetryButton'));
        assert.equal(g.state, 'battle');
        assert.equal(g.level, 1);
        assert.equal(g.resultUI.isShowing(), false);

        gm.onDestroy();
        root.destroy();
    });

    it('失败结算 → 返回主菜单', () => {
        freshStorage();
        const { root, gm, g } = bootGame();
        tap(findNode(root, 'StartButton'));
        runUntilResult(g, 20000);
        assert.equal(g.resultBase.won, false);
        tap(findNode(root, 'ExitLoseButton'));
        assert.equal(g.state, 'main_menu');
        assert.equal(g.mainUI.getView(), 'main');
        gm.onDestroy();
        root.destroy();
    });
});

// ----------------------------------------------------------------------
// 3) 暂停 / 继续 / skill_select
// ----------------------------------------------------------------------

describe('GameManager 暂停/继续与 skill_select 阶段', () => {
    it('点击暂停 → Paused + 暂停遮罩 + 模拟冻结；点击继续 → Battle', () => {
        freshStorage();
        const { root, gm, g } = bootGame();
        tap(findNode(root, 'StartButton'));
        // 跑 1.5s 让第一波开始
        for (let i = 0; i < 30; i++) g.update(0.05);
        assert.equal(g.state, 'battle');
        assert.equal(g.sim.isPaused(), false);

        const pauseOverlay = findNode(root, 'PauseOverlay');
        assert.equal(pauseOverlay.active, false);

        tap(findNode(root, 'PauseButton'));
        assert.equal(g.state, 'paused');
        assert.equal(g.sim.isPaused(), true);
        assert.equal(pauseOverlay.active, true, '暂停遮罩应显示');

        // 暂停期间 update 不推进模拟（波次、子弹、生命冻结）
        const snapshot = JSON.stringify(g.sim.getRenderState());
        const waveBefore = g.sim.waveIndex;
        for (let i = 0; i < 20; i++) g.update(0.05);
        assert.equal(g.sim.waveIndex, waveBefore);
        assert.equal(JSON.stringify(g.sim.getRenderState()), snapshot, '暂停期间模拟状态不应改变');
        assert.equal(g.state, 'paused');

        // 暂停期间点击暂停按钮/战斗层反射镜不应产生效果（state 非 Battle）
        const mirrorsBefore = JSON.stringify(g.sim.getRenderState().mirrors);
        findNode(root, 'BattleRoot').emit(cc.Node.EventType.TOUCH_START, new cc.EventTouch(480, 320));
        assert.equal(JSON.stringify(g.sim.getRenderState().mirrors), mirrorsBefore, '暂停期间点击镜面不旋转');

        // 点击继续游戏
        tap(findNode(root, 'ResumeButton'));
        assert.equal(g.state, 'battle');
        assert.equal(g.sim.isPaused(), false);
        assert.equal(pauseOverlay.active, false);
        // 继续后模拟恢复推进
        g.update(0.05);
        assert.notEqual(JSON.stringify(g.sim.getRenderState()), snapshot);

        gm.onDestroy();
        root.destroy();
    });

    it('skill_select 阶段：状态为 skill_select、暂停按钮隐藏/禁用、pause() 无效；选择技能后回到 Battle 并恢复暂停按钮', () => {
        freshStorage();
        const { root, gm, g } = bootGame();
        maxUpgrades(g);
        tap(findNode(root, 'StartButton'));
        const steps = runUntilSkillSelect(g);
        assert.ok(steps >= 0, '应在限定步数内进入 skill_select');
        assert.equal(g.state, 'skill_select');
        assert.equal(g.sim.phase, 'skill_select');
        assert.equal(g.sim.isPaused(), true, 'skill_select 阶段本身视为暂停');
        assert.equal(g.sim.waveIndex, 2, '第 2 波结束后触发第一次技能选择');

        // 暂停按钮在 skill_select 阶段隐藏且禁用
        const pauseBtn = findNode(root, 'PauseButton');
        assert.ok(pauseBtn);
        assert.equal(pauseBtn.active, false, 'skill_select 阶段暂停按钮应隐藏');
        assert.equal(g.battleUI.pauseBtn.isEnabled(), false, 'skill_select 阶段暂停按钮应禁用');

        // 技能三选一覆盖层显示，3 张卡片
        assert.equal(findNode(root, 'SkillOverlay').active, true);
        const pickBtns = findAllNodes(root, 'SkillPickBtn');
        assert.equal(pickBtns.length, 3, '应有 3 张技能卡片');

        // 即使直接调用 requestPause 也不会进入 Paused
        g.requestPause();
        assert.equal(g.state, 'skill_select');
        assert.equal(g.state === 'paused', false);

        // 点击第一张卡片的「选择」按钮 → 应用技能 → 回到 Battle，暂停按钮恢复
        tap(pickBtns[0]);
        assert.equal(g.state, 'battle');
        assert.equal(g.sim.phase, 'interval');
        assert.equal(g.sim.isPaused(), false);
        assert.equal(findNode(root, 'SkillOverlay').active, false);
        assert.equal(pauseBtn.active, true, '选择技能后暂停按钮恢复显示');
        assert.equal(g.battleUI.pauseBtn.isEnabled(), true);
        const owned = g.sim.skillManager.getOwned();
        assert.equal(Object.keys(owned).length, 1, '应已拥有 1 个技能');
        // 选过技能后引导进入收尾步骤（第 1 关）
        assert.equal(g.tutorialSkillChosen, true);

        gm.onDestroy();
        root.destroy();
    });
});

// ----------------------------------------------------------------------
// 4) 对象池
// ----------------------------------------------------------------------

describe('GameManager 对象池复用', () => {
    it('进入战斗创建节点；退出后 active 清零、节点隐藏；再次进入复用节点不重复创建', () => {
        freshStorage();
        const { root, gm, g } = bootGame();
        tap(findNode(root, 'StartButton'));
        for (let i = 0; i < 120; i++) g.update(0.05); // 6 秒：有若干子弹与敌人
        const bulletPool = g.bulletPool;
        const enemyPool = g.enemyPool;
        assert.ok(bulletPool && enemyPool);
        assert.ok(bulletPool.getActiveCount() > 0, '战斗中应有在用子弹');
        assert.ok(enemyPool.getActiveCount() > 0, '战斗中应有在用敌人');
        const bulletLayer = findNode(root, 'BulletLayer');
        const enemyLayer = findNode(root, 'EnemyLayer');
        const createdBullets1 = bulletPool.getCreatedCount();
        const createdEnemies1 = enemyPool.getCreatedCount();
        assert.equal(bulletLayer.children.length, createdBullets1, '子弹节点数 = 累计创建数');
        assert.equal(enemyLayer.children.length, createdEnemies1, '敌人节点数 = 累计创建数');
        assert.equal(bulletLayer.children.filter((n: any) => n.active).length, bulletPool.getActiveCount());
        // 在用的子弹/敌人节点处于激活可见
        for (const b of g.activeBullets.values()) {
            assert.equal(b.node.active, true);
        }
        for (const e of g.activeEnemies.values()) {
            assert.equal(e.node.active, true);
        }

        // 暂停 → 返回主菜单：全部回收，active 清零，节点隐藏
        exitBattleViaPause(root, g);
        assert.equal(bulletPool.getActiveCount(), 0, '退出战斗后子弹池 active 清零');
        assert.equal(enemyPool.getActiveCount(), 0, '退出战斗后敌人池 active 清零');
        assert.equal(g.activeBullets.size, 0);
        assert.equal(g.activeEnemies.size, 0);
        assert.equal(g.dyingEnemies.size, 0);
        assert.ok(bulletLayer.children.every((n: any) => n.active === false), '回收的子弹节点应隐藏');
        assert.ok(enemyLayer.children.every((n: any) => n.active === false), '回收的敌人节点应隐藏');
        assert.equal(bulletPool.getIdleCount(), createdBullets1, '全部子弹回到空闲池');
        assert.equal(enemyPool.getIdleCount(), createdEnemies1, '全部敌人回到空闲池');

        // 再次进入同一关，运行相同步数：从空闲池复用，不新建节点（createdCount 不增加）
        tap(findNode(root, 'StartButton'));
        assert.equal(g.state, 'battle');
        for (let i = 0; i < 120; i++) g.update(0.05);
        assert.ok(bulletPool.getActiveCount() > 0);
        assert.ok(enemyPool.getActiveCount() > 0);
        assert.ok(
            bulletPool.getCreatedCount() <= createdBullets1,
            `复用时子弹不新建（之前 ${createdBullets1}，现在 ${bulletPool.getCreatedCount()}）`,
        );
        assert.ok(
            enemyPool.getCreatedCount() <= createdEnemies1,
            `复用时敌人不新建（之前 ${createdEnemies1}，现在 ${enemyPool.getCreatedCount()}）`,
        );
        assert.equal(bulletLayer.children.length, bulletPool.getCreatedCount(), '复用时不重复创建节点');
        assert.equal(enemyLayer.children.length, enemyPool.getCreatedCount(), '复用时不重复创建节点');
        // 在用的节点互不重复
        const activeBulletNodes = new Set(Array.from(g.activeBullets.values()).map((b: any) => b.node));
        assert.equal(activeBulletNodes.size, g.activeBullets.size, '在用子弹节点不应重复');
        assert.equal(
            bulletLayer.children.filter((n: any) => n.active).length,
            g.activeBullets.size,
            '激活节点数应与在用子弹数一致',
        );

        gm.onDestroy();
        root.destroy();
    });
});

// ----------------------------------------------------------------------
// 5) 点击反射镜旋转
// ----------------------------------------------------------------------

describe('GameManager 点击反射镜旋转（UI 坐标 → uiToSim → rotateMirror）', () => {
    it('点击镜面中心：仿真 angleDeg 少 15°（顺时针），下一帧 Sync 后 node.angle 与仿真一致（Cocos 逆时针为正）', () => {
        freshStorage();
        const { root, gm, g } = bootGame();
        tap(findNode(root, 'StartButton'));
        assert.equal(g.state, 'battle');
        g.update(0.016);
        const mirrorNode = findNode(root, 'Mirror_0');
        assert.ok(mirrorNode, 'Mirror_0 节点应存在');
        assert.equal(g.sim.getRenderState().mirrors[0].angleDeg, 135, '初始角度 135°');
        assert.equal(mirrorNode.angle, 135, '初始 node.angle 与仿真一致');

        // UI 坐标 (480, 320) = 画布中心 → uiToSim = (0, 0) = 镜面中心
        const battleRoot = findNode(root, 'BattleRoot');
        battleRoot.emit(cc.Node.EventType.TOUCH_START, new cc.EventTouch(480, 320));
        // 仿真已旋转：135 - 15 = 120（顺时针）
        assert.equal(g.sim.getRenderState().mirrors[0].angleDeg, 120, '点击一次应顺时针旋转 15°（angleDeg 减 15）');
        // 节点角度在下一帧 syncRender 中同步：Cocos 3.x node.angle 逆时针为正，与仿真一致 == 120
        g.update(0.016);
        assert.equal(mirrorNode.angle, 120, 'node.angle 应等于仿真 angleDeg（逆时针为正，不取负）');

        // 再点一次（UI 坐标带偏移也应命中：sim (15,10) 距 120° 镜面垂线距离约 18px < 半厚 4 + 容差 20）
        battleRoot.emit(cc.Node.EventType.TOUCH_START, new cc.EventTouch(480 + 15, 320 + 10));
        assert.equal(g.sim.getRenderState().mirrors[0].angleDeg, 105);
        g.update(0.016);
        assert.equal(mirrorNode.angle, 105);

        // 点击远离镜面的位置（右上角附近，明显未命中）：不旋转
        battleRoot.emit(cc.Node.EventType.TOUCH_START, new cc.EventTouch(480 + 400, 320 + 250));
        assert.equal(g.sim.getRenderState().mirrors[0].angleDeg, 105, '未命中镜面不应旋转');
        g.update(0.016);
        assert.equal(mirrorNode.angle, 105);

        // 触摸事件被消费（propagationStopped=true）
        const ev = new cc.EventTouch(480, 320);
        battleRoot.emit(cc.Node.EventType.TOUCH_START, ev);
        assert.equal(ev.propagationStopped, true, '命中反射镜后应阻止事件继续冒泡');
        assert.equal(g.sim.getRenderState().mirrors[0].angleDeg, 90);

        gm.onDestroy();
        root.destroy();
    });

    it('非 960×640 的 Canvas 尺寸仍以设计分辨率换算触摸点（不拉伸场景；给出警告）', () => {
        freshStorage();
        const { root, gm, g } = bootGame(1170, 640);
        assert.ok(
            warnLogs.some((l) => l.includes('Canvas') && l.includes('960×640')),
            'Canvas 尺寸不一致应打印警告',
        );
        assert.equal(g.canvasWidth, 960);
        assert.equal(g.canvasHeight, 640);
        tap(findNode(root, 'StartButton'));
        // 采用与设计分辨率一致的换算：点击 (480, 320) 命中镜面
        findNode(root, 'BattleRoot').emit(cc.Node.EventType.TOUCH_START, new cc.EventTouch(480, 320));
        assert.equal(g.sim.getRenderState().mirrors[0].angleDeg, 120);
        gm.onDestroy();
        root.destroy();
    });

    it('触屏/鼠标按住拖动：指针绕镜心逆时针转 30° → 镜面 angleDeg +30（跟随指针改变角度），node.angle 下一帧同步', () => {
        freshStorage();
        const { root, gm, g } = bootGame();
        tap(findNode(root, 'StartButton'));
        assert.equal(g.state, 'battle');
        const battleRoot = findNode(root, 'BattleRoot');
        const mirrorNode = findNode(root, 'Mirror_0');
        assert.equal(g.sim.getRenderState().mirrors[0].angleDeg, 135);

        // 初始镜面 135° 长边方向：按下镜面长边上距中心 50px 的点（极角 135°）→ UI (480-35.36, 320+35.36)
        const startX = 480 + 50 * Math.cos((135 * Math.PI) / 180);
        const startY = 320 + 50 * Math.sin((135 * Math.PI) / 180);
        const ev = new cc.EventTouch(startX, startY);
        battleRoot.emit(cc.Node.EventType.TOUCH_START, ev);
        assert.equal(g.sim.getRenderState().mirrors[0].angleDeg, 120, '按下瞬间仍有一次步进旋转（点击路径）');

        // 绕镜心逆时针拖到极角 165°（距镜心 50px）：位移超过阈值 → 进入拖动模式并撤销步进，从 135 跟随到 165
        const dragTo = (deg: number): void => {
            ev.moveTo(480 + 50 * Math.cos((deg * Math.PI) / 180), 320 + 50 * Math.sin((deg * Math.PI) / 180));
            battleRoot.emit(cc.Node.EventType.TOUCH_MOVE, ev);
        };
        dragTo(165);
        const afterDrag = g.sim.getRenderState().mirrors[0].angleDeg;
        assert.ok(Math.abs(afterDrag - 165) < 1e-6, `拖动 30° 后应从 135 跟随到 165，实际 ${afterDrag}`);

        // 再拖到极角 195°（-165°）：跨 ±180° 仍连续 +30° → 195
        dragTo(195);
        assert.ok(Math.abs(g.sim.getRenderState().mirrors[0].angleDeg - 195) < 1e-6);

        // 抬起：结束拖拽，不再改变角度
        battleRoot.emit(cc.Node.EventType.TOUCH_END, ev);
        g.update(0.016);
        assert.ok(Math.abs(mirrorNode.angle - 195) < 1e-6, 'node.angle 应与仿真角度一致（逆时针为正）');
        assert.ok(Math.abs(g.sim.getRenderState().mirrors[0].angleDeg - 195) < 1e-6, '抬起到结束不应再改动角度');
        assert.equal(g.tutorialRotated, true);

        // 抬起后的 MOVE 不再旋转（拖拽状态已清除）
        dragTo(240);
        assert.ok(Math.abs(g.sim.getRenderState().mirrors[0].angleDeg - 195) < 1e-6);

        gm.onDestroy();
        root.destroy();
    });

    it('拖动阈值：按下后微小移动（< 阈值）保持点击步进结果，不进入拖动模式', () => {
        freshStorage();
        const { root, gm, g } = bootGame();
        tap(findNode(root, 'StartButton'));
        const battleRoot = findNode(root, 'BattleRoot');
        const startX = 480 + 50 * Math.cos((135 * Math.PI) / 180);
        const startY = 320 + 50 * Math.sin((135 * Math.PI) / 180);
        const ev = new cc.EventTouch(startX, startY);
        battleRoot.emit(cc.Node.EventType.TOUCH_START, ev);
        // 移动仅 2px（小于阈值 6px）
        ev.moveTo(startX, startY + 2);
        battleRoot.emit(cc.Node.EventType.TOUCH_MOVE, ev);
        assert.equal(g.sim.getRenderState().mirrors[0].angleDeg, 120, '微小位移不应撤销点击步进');
        battleRoot.emit(cc.Node.EventType.TOUCH_END, ev);
        assert.equal(g.sim.getRenderState().mirrors[0].angleDeg, 120);
        gm.onDestroy();
        root.destroy();
    });

    it('鼠标滚轮：在镜面上滚动一格按 rotateStepDeg 步进（向上逆时针 / 向下顺时针），镜面外不响应', () => {
        freshStorage();
        const { root, gm, g } = bootGame();
        tap(findNode(root, 'StartButton'));
        const battleRoot = findNode(root, 'BattleRoot');
        // 滚轮向下（scrollY = -1）→ 顺时针 +15：135 → 120
        battleRoot.emit(cc.Node.EventType.MOUSE_WHEEL, new cc.EventMouse(480, 320, -1));
        assert.equal(g.sim.getRenderState().mirrors[0].angleDeg, 120, '向下滚应顺时针旋转 15°');
        // 滚轮向上（scrollY = +1）→ 逆时针 -15：120 → 135 → 150
        battleRoot.emit(cc.Node.EventType.MOUSE_WHEEL, new cc.EventMouse(480, 320, 1));
        battleRoot.emit(cc.Node.EventType.MOUSE_WHEEL, new cc.EventMouse(480, 320, 1));
        assert.equal(g.sim.getRenderState().mirrors[0].angleDeg, 150, '向上滚两次应逆时针 30°');
        // 滚轮在镜面外：不旋转
        battleRoot.emit(cc.Node.EventType.MOUSE_WHEEL, new cc.EventMouse(900, 600, -1));
        assert.equal(g.sim.getRenderState().mirrors[0].angleDeg, 150, '镜面外滚轮不旋转');
        // 滚轮 scrollY=0：不旋转
        battleRoot.emit(cc.Node.EventType.MOUSE_WHEEL, new cc.EventMouse(480, 320, 0));
        assert.equal(g.sim.getRenderState().mirrors[0].angleDeg, 150);
        gm.onDestroy();
        root.destroy();
    });

    it('暂停时拖动/滚轮均不旋转；多指（不同触摸 ID）不干扰当前拖拽', () => {
        freshStorage();
        const { root, gm, g } = bootGame();
        tap(findNode(root, 'StartButton'));
        const battleRoot = findNode(root, 'BattleRoot');
        // 主指针（ID=1）在镜面长边（极角 135°）按下，再逆时针拖到 165°
        const startX = 480 + 50 * Math.cos((135 * Math.PI) / 180);
        const startY = 320 + 50 * Math.sin((135 * Math.PI) / 180);
        const main = new cc.EventTouch(startX, startY, 1);
        battleRoot.emit(cc.Node.EventType.TOUCH_START, main);
        main.moveTo(480 + 50 * Math.cos((165 * Math.PI) / 180), 320 + 50 * Math.sin((165 * Math.PI) / 180));
        battleRoot.emit(cc.Node.EventType.TOUCH_MOVE, main);
        const dragged = g.sim.getRenderState().mirrors[0].angleDeg;
        assert.ok(Math.abs(dragged - 165) < 1e-6, `拖动后应为 165，实际 ${dragged}`);
        // 另一只手指（ID=2）移动/抬起不应影响当前拖拽
        const other = new cc.EventTouch(480, 320, 2);
        other.moveTo(480 - 50, 320);
        battleRoot.emit(cc.Node.EventType.TOUCH_MOVE, other);
        battleRoot.emit(cc.Node.EventType.TOUCH_END, other);
        assert.ok(Math.abs(g.sim.getRenderState().mirrors[0].angleDeg - dragged) < 1e-6, '其他触摸点不应干扰当前拖拽');

        // 暂停后：MOVE/END/滚轮均不生效
        g.requestPause();
        assert.equal(g.state, 'paused');
        main.moveTo(480, 320 + 60);
        battleRoot.emit(cc.Node.EventType.TOUCH_MOVE, main);
        battleRoot.emit(cc.Node.EventType.TOUCH_END, main);
        battleRoot.emit(cc.Node.EventType.MOUSE_WHEEL, new cc.EventMouse(480, 320, -1));
        assert.ok(Math.abs(g.sim.getRenderState().mirrors[0].angleDeg - dragged) < 1e-6, '暂停期间输入不应旋转镜面');

        gm.onDestroy();
        root.destroy();
    });
});

// ----------------------------------------------------------------------
// 6) 重复触发结算 / 广告按钮
// ----------------------------------------------------------------------

describe('GameManager 结算幂等与广告入口', () => {
    it('重复触发 battleWin / battleLose 不重复发金币', () => {
        freshStorage();
        const { root, gm, g } = bootGame();
        maxUpgrades(g);
        tap(findNode(root, 'StartButton'));
        runUntilResult(g);
        assert.equal(g.state, 'result');
        assert.equal(g.resultBase.won, true);
        const goldAfterWin = g.save.gold;
        const rawAfterWin = (wechatAdapter.storage as any).getItem(SAVE_KEY);

        // 重复派发 battleWin（不同奖励金额）与 battleLose：应被 battleResolved / state 拦截
        eventBus.emit('battleWin', 1, 999);
        eventBus.emit('battleWin', 1, 999);
        eventBus.emit('battleLose', 1, 2);
        assert.equal(g.save.gold, goldAfterWin, '重复结算事件不应改变金币');
        assert.equal((wechatAdapter.storage as any).getItem(SAVE_KEY), rawAfterWin, '不应重复写存档');
        assert.equal(g.state, 'result');

        // 直接重复调用内部 handler 同样幂等
        g.onBattleWin(1, 999);
        g.onBattleLose(1, 2);
        assert.equal(g.save.gold, goldAfterWin);

        gm.onDestroy();
        root.destroy();
    });

    it('战斗进行中重复触发失败事件不重复入账', () => {
        freshStorage();
        const { root, gm, g } = bootGame();
        tap(findNode(root, 'StartButton'));
        // 推进到出现至少一次击杀（默认属性下巴掌弹需要数秒命中并击杀普通怪）
        for (let i = 0; i < 400 && g.sim.battleGold === 0; i++) g.update(0.05);
        const battleGold = g.sim.battleGold;
        assert.ok(battleGold > 0, '需要先有击杀金币');
        eventBus.emit('battleLose', 1, 1);
        assert.equal(g.state, 'result');
        assert.equal(g.save.gold, battleGold, '失败只入账一次击杀金币');
        eventBus.emit('battleLose', 1, 1);
        eventBus.emit('battleWin', 1, 40);
        assert.equal(g.save.gold, battleGold, '重复的失败/胜利事件不再入账');
        assert.deepEqual(g.save.clearedLevels, []);
        gm.onDestroy();
        root.destroy();
    });

    it('广告位未配置（默认）：金币翻倍按钮隐藏，requestGoldDouble 无动作', () => {
        freshStorage();
        const { root, gm, g } = bootGame();
        assert.deepEqual(getAdUnitIds(), { revive: '', gold_double: '', skill_refresh: '' });
        maxUpgrades(g);
        tap(findNode(root, 'StartButton'));
        runUntilResult(g);
        assert.equal(g.resultBase.won, true);
        assert.equal(findNode(root, 'GoldDoubleButton'), null, '未配置广告位时不创建翻倍按钮');
        const goldBefore = g.save.gold;
        g.requestGoldDouble();
        assert.equal(g.adBusy, false);
        assert.equal(g.save.gold, goldBefore);
        assert.equal(g.goldDoubled, false);
        gm.onDestroy();
        root.destroy();
    });

    it('配置广告位后：金币翻倍按钮出现；完整观看追加通关奖励；重复点击/再次回调不重复发放', async () => {
        freshStorage();
        // 注入广告位（运行时配置）并准备假 wx 激励视频
        configureAdUnitIds({ gold_double: 'adunit-test-gold' });
        let closeHandlers: Array<(res: any) => void> = [];
        let showCount = 0;
        const wx: any = {
            getSystemInfoSync: () => ({}),
            createRewardedVideoAd: () => ({
                onClose(cb: (res: any) => void): void {
                    closeHandlers.push(cb);
                },
                offClose(cb: (res: any) => void): void {
                    closeHandlers = closeHandlers.filter((c) => c !== cb);
                },
                onError: () => undefined,
                offError: () => undefined,
                load: () => Promise.resolve(),
                show: () => {
                    showCount++;
                    // 模拟用户完整观看：异步触发关闭
                    setTimeout(() => {
                        const cbs = closeHandlers.slice();
                        closeHandlers = [];
                        cbs.forEach((cb) => cb({ isEnded: true }));
                    }, 5);
                    return Promise.resolve();
                },
            }),
        };
        setWx(wx);
        const { root, gm, g } = bootGame();
        maxUpgrades(g);
        tap(findNode(root, 'StartButton'));
        runUntilResult(g);
        assert.equal(g.resultBase.won, true);
        const goldBefore = g.save.gold;
        const rewardGold = g.resultBase.rewardGold;
        const doubleBtn = findNode(root, 'GoldDoubleButton');
        assert.ok(doubleBtn, '配置 gold_double 后应显示金币翻倍按钮');

        tap(doubleBtn);
        assert.equal(g.adBusy, true, '广告进行中应置 adBusy');
        // show 在 load().then 的微任务中调用
        await delay(1);
        // 广告进行中重复点击应被 adBusy 拦截
        tap(doubleBtn);
        await delay(1);
        assert.equal(showCount, 1, 'adBusy 期间不应重复展示广告');
        await delay(30);
        assert.equal(g.adBusy, false, '广告结束后释放 adBusy');
        assert.equal(g.goldDoubled, true);
        assert.equal(g.save.gold, goldBefore + rewardGold, '翻倍额外追加一份通关奖励（倍率 2）');
        const persisted = JSON.parse((wechatAdapter.storage as any).getItem(SAVE_KEY) as string);
        assert.equal(persisted.gold, goldBefore + rewardGold, '翻倍金币应落盘');
        assert.ok(findNode(root, 'GoldDoubledTip'), '翻倍后显示「通关奖励已翻倍」提示');
        assert.equal(findNode(root, 'GoldDoubleButton'), null, '翻倍后不再显示翻倍按钮');

        // 再点按钮/再调用 requestGoldDouble：不重复发放
        g.requestGoldDouble();
        await delay(20);
        assert.equal(g.save.gold, goldBefore + rewardGold, '已翻倍后不应再次发放');
        assert.equal(showCount, 1);

        gm.onDestroy();
        root.destroy();
    });

    it('广告中途关闭（isEnded=false）/ 超时：不发放翻倍金币，按钮保留可重试', async () => {
        freshStorage();
        configureAdUnitIds({ gold_double: 'adunit-test-gold-abort' });
        let closeHandlers: Array<(res: any) => void> = [];
        let mode: 'abort' | 'hang' = 'abort';
        const wx: any = {
            getSystemInfoSync: () => ({}),
            createRewardedVideoAd: () => ({
                onClose(cb: (res: any) => void): void {
                    closeHandlers.push(cb);
                },
                offClose(cb: (res: any) => void): void {
                    closeHandlers = closeHandlers.filter((c) => c !== cb);
                },
                onError: () => undefined,
                offError: () => undefined,
                load: () => Promise.resolve(),
                show: () => {
                    if (mode === 'abort') {
                        setTimeout(() => {
                            const cbs = closeHandlers.slice();
                            closeHandlers = [];
                            cbs.forEach((cb) => cb({ isEnded: false }));
                        }, 5);
                    }
                    return Promise.resolve();
                },
            }),
        };
        setWx(wx);
        const { root, gm, g } = bootGame();
        maxUpgrades(g);
        tap(findNode(root, 'StartButton'));
        runUntilResult(g);
        const goldBefore = g.save.gold;
        const doubleBtn = findNode(root, 'GoldDoubleButton');
        assert.ok(doubleBtn);

        // 中途关闭：不发放
        tap(doubleBtn);
        assert.equal(g.adBusy, true);
        await delay(30);
        assert.equal(g.adBusy, false);
        assert.equal(g.goldDoubled, false);
        assert.equal(g.save.gold, goldBefore, '中途关闭不发放翻倍金币');
        assert.ok(findNode(root, 'GoldDoubleButton'), '中途关闭后按钮保留可重试');

        // 超时：GameManager 侧通过 showRewardedVideo 默认 18s 超时，这里直接把广告视作不回调并用 timeoutMs 验证过；
        // 为避免测试等待 18s，这里不改默认超时，而是验证未完成期间销毁组件不抛错（迟到的 onClose 被 destroyed 拦截）。
        mode = 'hang';
        tap(findNode(root, 'GoldDoubleButton'));
        assert.equal(g.adBusy, true);
        // 立即销毁 GameManager：迟到回调不应抛错也不应发放金币
        gm.onDestroy();
        root.destroy();
        const cbs = closeHandlers.slice();
        closeHandlers = [];
        await delay(10);
        assert.doesNotThrow(() => cbs.forEach((cb) => cb({ isEnded: true })));
        await delay(20);
        assert.equal(g.save.gold, goldBefore, '组件销毁后迟到广告回调不发放金币');
    });
});

// ----------------------------------------------------------------------
// 7) onDestroy 清理与迟到回调
// ----------------------------------------------------------------------

describe('GameManager onDestroy 清理与迟到回调', () => {
    it('销毁后事件监听清空，迟到的 update/事件/生命周期/预加载回调均不抛错', async () => {
        freshStorage();
        const { root, gm, g } = bootGame();
        assert.ok(eventBus.listenerCount('battleWin') >= 1, '启动后应注册 battleWin 监听');
        assert.ok(eventBus.listenerCount('bulletFired') >= 1);
        assert.ok(eventBus.listenerCount('bulletHit') >= 1);
        const beforeBulletFired = eventBus.listenerCount('bulletFired');
        const beforeBattleWin = eventBus.listenerCount('battleWin');
        const beforePause = eventBus.listenerCount('pauseChanged');
        const beforeGameState = eventBus.listenerCount('gameStateChanged');

        tap(findNode(root, 'StartButton'));
        assert.equal(g.state, 'battle');

        // 销毁
        gm.onDestroy();
        assert.equal(eventBus.listenerCount('bulletFired'), beforeBulletFired - 1, 'bulletFired 监听应被移除');
        assert.equal(eventBus.listenerCount('battleWin'), beforeBattleWin - 1, 'battleWin 监听应被移除');
        assert.equal(eventBus.listenerCount('pauseChanged'), beforePause - 1, 'pauseChanged 监听应被移除');
        // gameStateChanged 不是 GameManager 的监听（只 emit），销毁前后不变
        assert.equal(eventBus.listenerCount('gameStateChanged'), beforeGameState);
        assert.equal(g.audio, null);
        assert.equal(g.sim, null);
        assert.equal(g.battleUI, null);
        assert.equal(g.mainUI, null);

        // 迟到调用：全部安全返回，不抛错
        assert.doesNotThrow(() => eventBus.emit('battleWin', 1, 40));
        assert.doesNotThrow(() => eventBus.emit('battleLose', 1, 1));
        assert.doesNotThrow(() => eventBus.emit('bulletHit', 1, 1, 10, true));
        assert.doesNotThrow(() => eventBus.emit('skillChosen', 'strong_bullet', 1));
        assert.doesNotThrow(() => g.update(0.1));
        assert.doesNotThrow(() => g.handleAppHide());
        assert.doesNotThrow(() => g.handleAppShow());
        assert.doesNotThrow(() => g.requestGoldDouble());
        assert.doesNotThrow(() => g.onBattleWin(1, 40));
        assert.doesNotThrow(() => g.onBattleLose(1, 1));
        assert.doesNotThrow(() => g.onSkillPicked('strong_bullet'));

        // 等待异步资源预加载回调（ccMock 的 loadDir 异步失败回调）到达：不应抛错
        await delay(30);
        assert.equal(errorLogs.length, 0, `销毁后不应有未处理异常: ${errorLogs.join(' | ')}`);

        root.destroy();
    });

    it('onDestroy 取消 onAppHide/onAppShow 订阅（wx mock）', () => {
        freshStorage();
        const hideHandlers = new Set<() => void>();
        const showHandlers = new Set<() => void>();
        setWx({
            getSystemInfoSync: () => ({}),
            onHide: (cb: () => void) => hideHandlers.add(cb),
            offHide: (cb: () => void) => hideHandlers.delete(cb),
            onShow: (cb: () => void) => showHandlers.add(cb),
            offShow: (cb: () => void) => showHandlers.delete(cb),
        });
        const { root, gm, g } = bootGame();
        assert.equal(hideHandlers.size, 1, 'start 应订阅 wx.onHide');
        assert.equal(showHandlers.size, 1, 'start 应订阅 wx.onShow');
        tap(findNode(root, 'StartButton'));
        assert.equal(g.state, 'battle');

        gm.onDestroy();
        assert.equal(hideHandlers.size, 0, 'onDestroy 应取消 onHide 订阅');
        assert.equal(showHandlers.size, 0, 'onDestroy 应取消 onShow 订阅');
        root.destroy();
    });
});

// ----------------------------------------------------------------------
// 8) 存档损坏回退、切后台自动保存
// ----------------------------------------------------------------------

describe('GameManager 存档损坏回退与切后台自动保存', () => {
    it('损坏 JSON / 异常结构存档：回退默认存档并正常进入主菜单（不抛错）', () => {
        for (const bad of ['{broken json', 'null', '[]', '"text"', '42']) {
            const storage = freshStorage({ [SAVE_KEY]: bad });
            const { root, gm, g } = bootGame();
            assert.equal(g.state, 'main_menu', `损坏存档 ${bad} 应能进入主菜单`);
            assert.deepEqual(g.save, createDefaultSave(), `损坏存档 ${bad} 应回退默认存档`);
            assert.equal(g.save.gold, 0);
            assert.deepEqual(g.save.clearedLevels, []);
            assert.equal(g.save.tutorialDone, false);
            // 主菜单金币显示 0
            assert.equal(findNode(root, 'MainGold').getComponent(cc.Label).string, '金币 0');
            // 可以在损坏存档之上正常开始战斗并保存
            tap(findNode(root, 'StartButton'));
            assert.equal(g.state, 'battle');
            g.persistSave();
            const raw = storage.getItem(SAVE_KEY);
            assert.ok(raw && raw.includes('"gold":0'));
            gm.onDestroy();
            root.destroy();
        }
    });

    it('可解析但字段非法的存档：合法字段保留、非法字段回到默认', () => {
        const storage = freshStorage({
            [SAVE_KEY]: JSON.stringify({
                gold: 120,
                clearedLevels: [1, 1, 9, 'x'],
                upgrades: { attack: 99, fireSpeed: -1 },
                settings: { sound: false, vibrate: 'no' },
                tutorialDone: 'yes',
            }),
        });
        const { root, gm, g } = bootGame();
        assert.equal(g.save.gold, 120);
        assert.deepEqual(g.save.clearedLevels, [1], '只保留合法关卡并去重');
        assert.deepEqual(g.save.upgrades, { attack: 5, fireSpeed: 0, life: 0 });
        assert.equal(g.save.settings.sound, false);
        assert.equal(g.save.settings.vibrate, true);
        // tutorialDone 非 boolean：旧存档兼容规则（clearedLevels 含 1 → true）
        assert.equal(g.save.tutorialDone, true);
        assert.ok(storage.getItem(SAVE_KEY) !== null);
        gm.onDestroy();
        root.destroy();
    });

    it('切后台：自动保存当前存档；战斗中被自动暂停并显示遮罩；回前台保留暂停；继续游戏可恢复', () => {
        const storage = freshStorage();
        const hideHandlers = new Set<() => void>();
        const showHandlers = new Set<() => void>();
        setWx({
            getSystemInfoSync: () => ({}),
            onHide: (cb: () => void) => hideHandlers.add(cb),
            offHide: (cb: () => void) => hideHandlers.delete(cb),
            onShow: (cb: () => void) => showHandlers.add(cb),
            offShow: (cb: () => void) => showHandlers.delete(cb),
        });
        const { root, gm, g } = bootGame();
        const triggerHide = (): void => hideHandlers.forEach((cb) => cb());
        const triggerShow = (): void => showHandlers.forEach((cb) => cb());

        // 1) 主菜单切后台：只保存，不暂停
        g.saveManager.addGold(77); // 仅在内存，未落盘
        assert.equal(storage.getItem(SAVE_KEY), null, '落盘前存储为空');
        triggerHide();
        const savedInMenu = JSON.parse(storage.getItem(SAVE_KEY) as string);
        assert.equal(savedInMenu.gold, 77, '切后台应把未落盘的金币保存');
        assert.equal(g.state, 'main_menu', '主菜单切后台不应改变状态');

        // 2) 进入第 1 关，切后台 → 自动暂停 + 保存
        tap(findNode(root, 'StartButton'));
        assert.equal(g.state, 'battle');
        for (let i = 0; i < 40; i++) g.update(0.05);
        assert.equal(g.sim.isPaused(), false);
        triggerHide();
        assert.equal(g.state, 'paused', '战斗切入后台应自动暂停');
        assert.equal(g.sim.isPaused(), true);
        assert.equal(findNode(root, 'PauseOverlay').active, true, '应显示暂停遮罩');
        assert.equal(g.autoPausedCount, 1);
        // 暂停期间模拟冻结（快照在暂停生效后取，排除 status/paused 字段变化）
        const snapshot = JSON.stringify(g.sim.getRenderState());
        for (let i = 0; i < 10; i++) g.update(0.05);
        assert.equal(JSON.stringify(g.sim.getRenderState()), snapshot, '切后台自动暂停期间模拟不推进');

        // 3) 回前台：保留暂停遮罩，不自动恢复
        triggerShow();
        assert.equal(g.state, 'paused', '回前台保留暂停，等待玩家点击继续');
        assert.equal(g.sim.isPaused(), true);
        assert.equal(findNode(root, 'PauseOverlay').active, true);

        // 4) 玩家点击继续游戏 → 恢复战斗
        tap(findNode(root, 'ResumeButton'));
        assert.equal(g.state, 'battle');
        assert.equal(g.sim.isPaused(), false);
        assert.equal(findNode(root, 'PauseOverlay').active, false);
        // 恢复后模拟可推进
        g.update(0.05);
        assert.notEqual(JSON.stringify(g.sim.getRenderState()), snapshot);

        // 5) 技能选择阶段切后台：不改变 skill_select（本身即暂停），仍保存
        g.saveManager.addGold(5);
        maxUpgrades(g); // 先升满再开局，保证能撑到第 2 波结束进入技能选择
        g.startLevel(1); // 重开测试技能选择
        const steps = runUntilSkillSelect(g);
        assert.ok(steps >= 0, '应能进入 skill_select');
        assert.equal(g.state, 'skill_select');
        triggerHide();
        assert.equal(g.state, 'skill_select', 'skill_select 阶段切后台保持原状态（本身已暂停）');
        assert.equal(g.save.gold, 82, '技能选择阶段切后台同样保存');

        gm.onDestroy();
        root.destroy();
    });

    it('切后台自动保存幂等：重复触发不改变存档内容，不重复加金币', () => {
        const storage = freshStorage();
        const hideHandlers = new Set<() => void>();
        setWx({
            getSystemInfoSync: () => ({}),
            onHide: (cb: () => void) => hideHandlers.add(cb),
            offHide: (cb: () => void) => hideHandlers.delete(cb),
            onShow: () => undefined,
            offShow: () => undefined,
        });
        const { root, gm, g } = bootGame();
        maxUpgrades(g);
        tap(findNode(root, 'StartButton'));
        runUntilResult(g);
        const gold = g.save.gold;
        const raw1 = storage.getItem(SAVE_KEY);
        hideHandlers.forEach((cb) => cb());
        const raw2 = storage.getItem(SAVE_KEY);
        hideHandlers.forEach((cb) => cb());
        const raw3 = storage.getItem(SAVE_KEY);
        assert.equal(raw1, raw2);
        assert.equal(raw2, raw3, '重复切后台保存应幂等');
        assert.equal(g.save.gold, gold, '不重复加金币');
        // 结果界面切后台：状态保持 result，不进入 paused
        assert.equal(g.state, 'result');
        gm.onDestroy();
        root.destroy();
    });
});

// ----------------------------------------------------------------------
// 9) 购买永久升级立即落盘
// ----------------------------------------------------------------------

describe('GameManager 永久升级购买落盘', () => {
    it('炮塔升级界面点击购买：扣金币、升级等级 +1、立即落盘；金币不足按钮禁用', () => {
        const storage = freshStorage();
        const { root, gm, g } = bootGame();
        // 给存档 120 金币并落盘
        g.saveManager.addGold(120);
        g.saveManager.save();
        g.save = g.saveManager.getData();
        g.mainUI.refresh();

        // 切到炮塔升级界面
        tap(findNode(root, 'UpgradesButton'));
        assert.equal(g.mainUI.getView(), 'upgrades');
        const buyAttack = findNode(root, 'UpgradeBuy_attack');
        assert.ok(buyAttack, '攻击升级按钮应存在');
        assert.equal(buyAttack.getComponent(cc.Graphics) !== null, true);
        // 点击购买「炮塔攻击」：50 金币
        tap(buyAttack);
        assert.equal(g.save.gold, 70, '购买攻击升级扣 50 金币');
        assert.equal(g.save.upgrades.attack, 1);
        // 立即落盘（upgrade 内部 + persistSave 幂等确认）
        const persisted = JSON.parse(storage.getItem(SAVE_KEY) as string);
        assert.equal(persisted.gold, 70);
        assert.equal(persisted.upgrades.attack, 1);

        // 再次购买：100 金币 > 70 → 按钮应禁用，点击无效
        g.mainUI.refresh();
        const buyAttack2 = findNode(root, 'UpgradeBuy_attack');
        assert.ok(buyAttack2);
        // 升级按钮文字应变为「升级  100 金币」且禁用
        const label = findNode(buyAttack2, 'UpgradeBuy_attackLabel');
        assert.ok(label);
        assert.ok(label.getComponent(cc.Label).string.includes('100'));
        tap(buyAttack2); // 禁用按钮不触发 onClick（uiWidgets.createButton 在 !enabled 时直接返回）
        assert.equal(g.save.gold, 70, '金币不足不应扣款');
        assert.equal(g.save.upgrades.attack, 1);

        // 跨界面验证：升级效果在下一次进入战斗时生效（sim.derived.attack = 12）
        tap(findNode(root, 'UpgradesBackButton'));
        assert.equal(g.mainUI.getView(), 'main');
        maxUpgrades(g); // 为了后面流程稳定（设置内存等级，不影响持久化）
        tap(findNode(root, 'StartButton'));
        assert.equal(g.state, 'battle');
        assert.equal(g.sim.getDerivedStats().attack, 20, '满级派生攻击 20（12 + 2×3 + …）');

        gm.onDestroy();
        root.destroy();
    });
});

// ----------------------------------------------------------------------
// 10) 新手引导提示条与 Boss 血条（通过 BattleUI 实际节点验证）
// ----------------------------------------------------------------------

describe('GameManager 新手引导提示条与 Boss 血条', () => {
    it('第 1 关首次进入：玩家首次旋转后切换提示；到达技能选择波次显示技能提示；已通关第 1 关后不再显示', () => {
        freshStorage();
        const { root, gm, g } = bootGame();
        maxUpgrades(g);
        tap(findNode(root, 'StartButton'));
        const tutorialBar = findNode(root, 'TutorialBar');
        const tutorialLabel = findNode(root, 'TutorialLabel').getComponent(cc.Label);
        assert.ok(tutorialBar && tutorialLabel);
        assert.equal(tutorialBar.active, true, '第 1 关首次进入应显示引导提示条');
        assert.equal(tutorialLabel.string, '点击反射镜旋转，改变子弹方向');

        // 第一次旋转反射镜 → 进入 auto_fire 提示
        findNode(root, 'BattleRoot').emit(cc.Node.EventType.TOUCH_START, new cc.EventTouch(480, 320));
        g.update(0.016);
        assert.equal(tutorialLabel.string, '炮塔会自动发射子弹，你只需旋转反射镜');

        // 推进到第 2 波（不选技能）→ skill_choice 提示
        const steps = runUntilSkillSelect(g);
        assert.ok(steps >= 0);
        assert.equal(tutorialBar.active, true);
        assert.equal(tutorialLabel.string, '每完成 2 波可选择一项强化（三选一）');

        // 选择技能 → clear_all 提示
        tap(findAllNodes(root, 'SkillPickBtn')[0]);
        g.update(0.016);
        assert.equal(tutorialLabel.string, '消灭全部波次，击败最终 Boss 即可通关');

        // 通关后：引导完成，结算界面隐藏提示条
        runUntilResult(g);
        assert.equal(g.resultBase.won, true);
        assert.equal(g.save.tutorialDone, true);
        assert.equal(g.tutorialHint.visible, false);
        assert.equal(tutorialBar.active, false, '结算时隐藏引导提示条');

        // 重开第 1 关（已通关）：不再显示引导
        tap(findNode(root, 'ReplayWonButton'));
        for (let i = 0; i < 5; i++) g.update(0.05);
        assert.equal(findNode(root, 'TutorialBar').active, false, '已通关第 1 关后不再显示引导');

        // 第 2 关（需解锁；此处直接通过关卡选择确认卡片行为已在其他用例覆盖）：重新创建空存档进入第 2 关不显示引导
        gm.onDestroy();
        root.destroy();
    });

    it('第 2 关不显示引导；旧存档（已通关第 1 关但无 tutorialDone 字段）不显示引导', () => {
        // 旧存档：clearedLevels [1] 无 tutorialDone
        freshStorage({ [SAVE_KEY]: JSON.stringify({ clearedLevels: [1], bestLevel: 2 }) });
        const { root, gm, g } = bootGame();
        assert.equal(g.save.tutorialDone, true, '旧存档已通关第 1 关自动视为引导完成');
        // 直接进入第 2 关（按「开始游戏」会进入最高解锁关 = 第 2 关）
        tap(findNode(root, 'StartButton'));
        assert.equal(g.state, 'battle');
        assert.equal(g.level, 2);
        assert.equal(findNode(root, 'TutorialBar').active, false, '第 2 关不显示新手引导');
        gm.onDestroy();
        root.destroy();
    });

    it('Boss 波：Boss 出场时顶部 Boss 血条显示并随受伤更新，死亡后隐藏', () => {
        freshStorage();
        const { root, gm, g } = bootGame();
        tap(findNode(root, 'StartButton'));
        assert.equal(g.state, 'battle');
        const bossBarRoot = findNode(root, 'BossBarRoot');
        const bossBarGfx = findNode(root, 'BossBarGfx').getComponent(cc.Graphics);
        const bossHpLabel = findNode(root, 'BossHpLabel').getComponent(cc.Label);
        assert.ok(bossBarRoot && bossBarGfx);
        assert.equal(bossBarRoot.active, false, '无 Boss 时血条隐藏');

        // 通过 sim 调试接口在画面内生成一只 Boss（与真实 Boss 波相同的 type='boss'）
        const boss = g.sim.spawnEnemyAt('boss', 430, 250, { hp: 600, maxHp: 600, speed: 0 });
        g.update(0.016); // syncRender → battleUI.refresh → refreshBossBar
        assert.equal(bossBarRoot.active, true, 'Boss 出场后血条显示');
        assert.ok(bossHpLabel.string.includes('600 / 600'), `Boss 血量文字应显示上限: ${bossHpLabel.string}`);
        assert.ok(bossBarGfx.drawCalls > 0);

        // Boss 受伤（改 hp 后下一帧刷新）：文字与比例更新
        boss.hp = 300;
        g.update(0.016);
        assert.ok(bossHpLabel.string.includes('300 / 600'), `Boss 血量文字应更新: ${bossHpLabel.string}`);
        const st = getBossState(g.sim.getRenderState().enemies);
        assert.equal(st.visible, true);
        assert.ok(Math.abs(st.ratio - 0.5) < 1e-9);

        // Boss 死亡：下一帧血条隐藏
        boss.hp = 0;
        boss.alive = false;
        g.update(0.016);
        assert.equal(bossBarRoot.active, false, 'Boss 死亡后血条隐藏');
        assert.equal(getBossState(g.sim.getRenderState().enemies).visible, false);

        gm.onDestroy();
        root.destroy();
    });

    it('M3 Boss 血条 0.5% 粒度重绘：同一区间内 hp 微降不重绘，跨 pct 阈值才重绘并更新文字', () => {
        freshStorage();
        const { root, gm, g } = bootGame();
        tap(findNode(root, 'StartButton'));
        const bossBarRoot = findNode(root, 'BossBarRoot');
        const bossBarGfx = findNode(root, 'BossBarGfx').getComponent(cc.Graphics);
        const bossHpLabel = findNode(root, 'BossHpLabel').getComponent(cc.Label);
        // maxHp=600：round(ratio*200) 的 0.5% 步长 ≈ 3 hp
        const boss = g.sim.spawnEnemyAt('boss', 430, 250, { hp: 600, maxHp: 600, speed: 0 });
        g.update(0.016);
        assert.equal(bossBarRoot.active, true);
        assert.equal(bossHpLabel.string.includes('600 / 600'), true);
        const drawAfterFirst = bossBarGfx.drawCalls;
        assert.ok(drawAfterFirst > 0, '首帧应绘制');

        // 同区间：600→599（round(599/600*200)=200 不变）不重绘，文字也不更新
        boss.hp = 599;
        g.update(0.016);
        assert.equal(bossBarGfx.drawCalls, drawAfterFirst, '同区间 hp 微降不应重绘（key 不含原始 hp）');
        assert.equal(bossHpLabel.string.includes('599 / 600'), false, '文字也不应更新（仍显示上次重绘时的血量）');

        // 跨档：598 → pct 199（round(598/600*200)=199）：重绘并更新文字
        boss.hp = 598;
        g.update(0.016);
        assert.ok(bossBarGfx.drawCalls > drawAfterFirst, '跨 0.5% 阈值应重绘');
        const drawAfterCross = bossBarGfx.drawCalls;
        assert.equal(bossHpLabel.string.includes('598 / 600'), true, '跨档后文字同步更新');

        // 再降 1 点（598→597 → pct round(199.0)=199 不变）：不重绘
        boss.hp = 597;
        g.update(0.016);
        assert.equal(bossBarGfx.drawCalls, drawAfterCross, '同区间再次微降不重绘');

        // 大幅掉血（300 → pct 100）：重绘
        boss.hp = 300;
        g.update(0.016);
        assert.ok(bossBarGfx.drawCalls > drawAfterCross);
        assert.equal(bossHpLabel.string.includes('300 / 600'), true);

        gm.onDestroy();
        root.destroy();
    });

    it('M2 震动统一受 settings.vibrate 控制：vibrate=false 时 Boss 击杀与暴击均不震动', async () => {
        freshStorage();
        let vibrateCalls = 0;
        setWx({
            getSystemInfoSync: () => ({}),
            vibrateShort: () => {
                vibrateCalls++;
            },
        });
        const { root, gm, g } = bootGame();
        // 把存档里的 vibrate 关闭（内存 + saveManager.getData 同步引用）
        g.save.settings.vibrate = false;
        tap(findNode(root, 'StartButton'));
        assert.equal(g.state, 'battle');

        // 触发暴击事件：不应震动
        eventBus.emit('bulletHit', 1, 1, 10, true);
        assert.equal(vibrateCalls, 0, 'vibrate=false 时暴击不震动');

        // 触发 Boss 击杀事件：不应震动（M2 回归）
        eventBus.emit('enemyKilled', 'boss', 0, 0, 60);
        assert.equal(vibrateCalls, 0, 'vibrate=false 时击杀 Boss 不震动');

        // 普通击杀 / 非暴击：也不应震动
        eventBus.emit('enemyKilled', 'normal', 0, 0, 3);
        eventBus.emit('bulletHit', 2, 2, 10, false);
        assert.equal(vibrateCalls, 0);

        // 打开 vibrate 后：Boss 击杀与暴击会震动（200ms 节流内最多一次）
        g.save.settings.vibrate = true;
        eventBus.emit('enemyKilled', 'boss', 0, 0, 60);
        assert.equal(vibrateCalls, 1, 'vibrate=true 时击杀 Boss 应震动一次');
        // 暴击（等节流窗口过去，确保单独验证暴击路径也受门控而非被节流吞掉）
        await delay(210);
        eventBus.emit('bulletHit', 3, 3, 10, true);
        assert.equal(vibrateCalls, 2, 'vibrate=true 时暴击应震动一次');

        gm.onDestroy();
        root.destroy();
    });

    it('M4 启动预热：GameManager.start() 调用 preloadAll；播放走 AudioSource.playOneShot（最终音量 = source.volume × volumeScale）', async () => {
        freshStorage();
        const { root, gm, g } = bootGame();
        assert.ok(g.audio, 'start 后应创建 AudioManager');
        assert.equal(g.audio.isEnabled(), true, 'AudioManager 已 init');
        assert.equal(g.audio.isPreloaded(), true, 'GameManager.start 应调用 preloadAll（标记已预热）');
        const source = findNode(root, 'Canvas').getComponent(cc.AudioSource);
        assert.ok(source, 'Canvas 节点上应挂 AudioSource');
        assert.equal(source.volume, 1, 'attachNode 应把 AudioSource.volume 固定为 1');
        // 等待 ccMock 的异步 load 回调（全部失败）到达：每个音效只尝试一次，不重复加载
        await delay(30);
        assert.equal(g.audio.getFailedCount(), 13, '13 个音效均尝试加载一次并记为失败（无素材）');
        assert.equal(g.audio.getLoadedClipCount(), 0);
        assert.equal(g.audio.getLoadingCount(), 0, '加载结束后 loading 清空');

        // 注入一个 clip 并播放：应通过 AudioSource.playOneShot 播放，最终音量 = source.volume(1) × volumeScale
        const clip = new cc.AudioClip('shoot', 0.2);
        g.audio.registerClip('shoot', clip);
        source.oneShotCalls = [];
        assert.equal(g.audio.playSfx('shoot', 1), true);
        assert.equal(source.oneShotCalls.length, 1);
        assert.equal(source.oneShotCalls[0].clip, clip);
        assert.equal(source.oneShotCalls[0].volumeScale, 1);
        assert.equal(source.oneShotCalls[0].effectiveVolume, 1);

        // 调整全局音量 0.5，倍率 0.5，重置节流：effectiveVolume = 0.5 × 0.5 = 0.25
        g.audio.setVolume(0.5);
        g.audio.resetThrottle();
        source.oneShotCalls = [];
        assert.equal(g.audio.playSfx('shoot', 0.5), true);
        assert.equal(source.oneShotCalls.length, 1);
        assert.ok(
            Math.abs(source.oneShotCalls[0].effectiveVolume - 0.25) < 1e-9,
            `effectiveVolume 应为 0.25，实际 ${source.oneShotCalls[0].effectiveVolume}`,
        );

        gm.onDestroy();
        root.destroy();
    });
});

// ----------------------------------------------------------------------
// 11) 基础战斗体验优化：连击 UI / FPS 调试面板开关 / 命中与死亡特效 / 敌人移动动画
// ----------------------------------------------------------------------

describe('GameManager 连击提示 UI（ComboRoot）', () => {
    it('连击 < 2 时隐藏；连续命中时显示 N 连击并随连击数增强（字号/配色/缩放），窗口过期后隐藏', () => {
        freshStorage();
        const { root, gm, g } = bootGame();
        tap(findNode(root, 'StartButton'));
        assert.equal(g.state, 'battle');
        g.update(0.016);
        const comboRoot = findNode(root, 'ComboRoot');
        const comboLabel = findNode(root, 'ComboLabel').getComponent(cc.Label);
        assert.ok(comboRoot && comboLabel);
        assert.equal(comboRoot.active, false, '无连击时隐藏');

        // 通过 sim 调试接口驱动连击：在竖直弹道（x=-12，反射后子弹路径）上放 5 个敌人
        const sim = g.sim;
        sim.update(GameConfig.wave.firstWaveDelaySec);
        for (let i = 0; i < 5; i++) {
            sim.spawnEnemyAt('normal', -12, -150 - i * 50, { hp: 1000, maxHp: 1000, speed: 0, radius: 20 });
        }
        // 直接注入一颗穿透 4 的子弹（从弹道上方射入），推进到 5 次命中
        sim.pause();
        sim.debugSpawnBullet({ x: -12, y: -90, angleDeg: -90, speed: 600, damage: 10, bouncesLeft: 0, pierceLeft: 4 });
        sim.resume();
        for (let i = 0; i < 8; i++) {
            sim.update(0.05);
        }
        g.update(0.016);
        const st = sim.getRenderState();
        assert.ok(st.combo >= 2, `应已有连续命中（combo>=2），实际 combo=${st.combo}`);
        assert.equal(comboRoot.active, true, '连击 >= 2 时显示');
        assert.equal(comboLabel.string, `${st.combo} 连击`);

        // 高连击视觉增强：直接驱动 BattleUI.refresh
        const lowColor = { r: comboLabel.color.r, g: comboLabel.color.g, b: comboLabel.color.b };
        const lowFont = comboLabel.fontSize;
        g.battleUI.refresh({ ...st, combo: 12, comboTimer: 1.5 }, '', 0.016);
        assert.equal(comboLabel.string, '12 连击');
        assert.ok(comboLabel.fontSize >= lowFont, '高连击字号不应减小');
        const highColor = comboLabel.color;
        assert.ok(
            highColor.r !== lowColor.r || highColor.g !== lowColor.g || highColor.b !== lowColor.b,
            '高连击应切换更高档配色',
        );
        const scale12 = comboRoot.getScale();
        assert.ok(scale12.x >= 1, '连击缩放 >= 1');

        // 窗口过期：刷新 combo=0 → 隐藏
        g.battleUI.refresh({ ...st, combo: 0, comboTimer: 0 }, '', 0.016);
        assert.equal(comboRoot.active, false, '连击清零后隐藏');

        gm.onDestroy();
        root.destroy();
    });
});

describe('GameManager 命中闪光与子弹拖尾/反弹闪光（第 4 项）', () => {
    it('命中同时生成 hit + hitSpark（星芒）；子弹反弹后 lastBounceAt 变化并驱动 Bullet.update 播放反弹闪光', () => {
        freshStorage();
        const { root, gm, g } = bootGame();
        tap(findNode(root, 'StartButton'));
        g.update(0.016);

        // 1) 命中闪光：暂停模拟、放敌人、注入子弹命中
        const sim = g.sim;
        sim.update(GameConfig.wave.firstWaveDelaySec);
        sim.pause();
        const enemy = sim.spawnEnemyAt('normal', 0, -150, { hp: 1000, maxHp: 1000, speed: 0, radius: 20 });
        sim.debugSpawnBullet({ x: 0, y: -90, angleDeg: -90, speed: 600, damage: 10, bouncesLeft: 0, pierceLeft: 0 });
        sim.resume();
        for (let i = 0; i < 4; i++) {
            sim.update(0.05);
        }
        g.update(0.016);
        assert.equal(enemy.hp, 990, '应命中敌人一次');
        const fxKinds = g.activeFx.map((f: any) => f.kind);
        assert.ok(fxKinds.includes('hit'), '应生成命中贴图特效');
        assert.ok(fxKinds.includes('hitSpark'), '应生成命中星芒特效（碰撞闪光分层）');

        // 2) 子弹拖尾与反弹闪光：切换到简单默认布局（塔 (-360,0) 朝右、镜 (0,0) 135°）
        gm.onDestroy();
        root.destroy();
        freshStorage();
        const boot2 = bootGame();
        tap(findNode(boot2.root, 'StartButton'));
        assert.equal(boot2.g.state, 'battle');
        // 推进到首颗子弹经镜子反射
        const sim2 = boot2.g.sim;
        let reflectedState: any = null;
        for (let i = 0; i < 400 && !reflectedState; i++) {
            sim2.update(0.005);
            reflectedState = sim2.getRenderState().bullets.find((b: any) => Number.isFinite(b.lastBounceAt) && b.lastBounceAt > 0) ?? null;
        }
        assert.ok(reflectedState, '应存在已反射子弹（lastBounceAt 有限）');
        boot2.g.update(0.016);
        const bulletView = boot2.g.activeBullets.get(reflectedState.id);
        assert.ok(bulletView, '子弹视图应存在');
        // 反弹时刻已同步到视图；无素材环境下反弹闪光节点保持隐藏（有素材时 update 播放 mirror_bounce 序列帧）
        assert.equal(bulletView.lastSeenBounceAt, reflectedState.lastBounceAt, '反弹时刻已同步到视图');
        const trailNode = findNode(bulletView.node, 'BulletTrail');
        const bounceNode = findNode(bulletView.node, 'BulletBounceFlash');
        assert.ok(trailNode && bounceNode, '子弹节点应包含拖尾与反弹闪光子节点');
        assert.equal(bounceNode.active, false, 'ccMock 无素材时不显示反弹闪光占位');
        // 手动驱动 update 不抛错
        bulletView.update(0.016);
        bulletView.update(0.016);

        boot2.gm.onDestroy();
        boot2.root.destroy();
    });
});

describe('GameManager FPS/性能调试面板开关（第 7 项）', () => {
    it('正式画面默认隐藏引擎 FPS 面板（profiler.hideStats）；开发开关打开时显示（showStats）', () => {
        const prof = cc.profiler;
        assert.ok(prof && typeof prof.hideStats === 'function', 'ccMock.profiler 应存在');
        prof._reset();
        freshStorage();
        const { root, gm, g } = bootGame();
        assert.equal(prof.isShowingStats(), false, '默认不显示 FPS 面板');
        assert.equal(prof.hideCalls, 1, 'start 时调用 hideStats');
        assert.equal(prof.showCalls, 0, '默认不调用 showStats');
        assert.equal(g.debugStatsEnabled, false, '正式画面 debugStatsEnabled=false');
        gm.onDestroy();
        root.destroy();

        // 开发开关 A：globalThis.__TANCE_DEBUG__ = true
        prof._reset();
        (globalThis as { __TANCE_DEBUG__?: unknown }).__TANCE_DEBUG__ = true;
        try {
            freshStorage();
            const { root: root2, gm: gm2, g: g2 } = bootGame();
            assert.equal(prof.isShowingStats(), true, '__TANCE_DEBUG__=true 时显示 FPS 面板');
            assert.equal(prof.showCalls, 1);
            assert.equal(prof.hideCalls, 0);
            assert.equal(g2.debugStatsEnabled, true);
            gm2.onDestroy();
            root2.destroy();

            // 开发开关 B：storage 键 tance_debug_stats = '1'
            prof._reset();
            delete (globalThis as { __TANCE_DEBUG__?: unknown }).__TANCE_DEBUG__;
            freshStorage({ tance_debug_stats: '1' });
            const { root: root3, gm: gm3 } = bootGame();
            assert.equal(prof.isShowingStats(), true, 'storage 调试键=1 时显示 FPS 面板');
            assert.equal(prof.showCalls, 1);
            gm3.onDestroy();
            root3.destroy();
        } finally {
            delete (globalThis as { __TANCE_DEBUG__?: unknown }).__TANCE_DEBUG__;
            prof._reset();
        }
    });
});

describe('GameManager 命中/死亡特效与敌人移动动画（第 4、6 项）', () => {
    it('命中产生碰撞闪光与受击反馈；击杀产生死亡爆炸特效（含非普通怪死亡动画）', () => {
        freshStorage();
        const { root, gm, g } = bootGame();
        tap(findNode(root, 'StartButton'));
        g.update(0.016);
        const sim = g.sim;
        sim.update(GameConfig.wave.firstWaveDelaySec);
        // 暂停自动模拟，手动放一只重甲（hp=12），用一颗 10 伤害子弹命中（hp→2，触发受击反馈）
        sim.pause();
        const tank = sim.spawnEnemyAt('tank', 0, -150, { hp: 12, maxHp: 12, speed: 0, radius: 20 });
        sim.debugSpawnBullet({ x: 0, y: -90, angleDeg: -90, speed: 600, damage: 10, bouncesLeft: 0, pierceLeft: 0 });
        sim.resume();
        for (let i = 0; i < 4; i++) {
            sim.update(0.05);
        }
        g.update(0.016);
        const view = g.activeEnemies.get(tank.id);
        assert.ok(view, 'tank 视图应存在');
        assert.equal(tank.hp, 2, '受击后 hp=2');
        // 碰撞闪光特效：activeFx 中应有 hit 类型
        const hitFx = g.activeFx.filter((f: any) => f.kind === 'hit');
        assert.ok(hitFx.length >= 1, '命中应生成碰撞闪光特效');
        // 受击反馈：hitFlash 放大视觉层并触发闪白
        view.hitFlash();
        assert.ok(view.visualHost.getScale().x > 1.05, '受击反馈应放大视觉层');

        // 补一发击杀 tank：生成死亡爆炸特效
        sim.pause();
        sim.debugSpawnBullet({ x: 0, y: -90, angleDeg: -90, speed: 600, damage: 10, bouncesLeft: 0, pierceLeft: 0 });
        sim.resume();
        for (let i = 0; i < 4; i++) {
            sim.update(0.05);
        }
        g.update(0.016);
        assert.equal(tank.alive, false, 'tank 应被击杀');
        const deathFx = g.activeFx.filter((f: any) => f.kind === 'deathBurst');
        assert.ok(deathFx.length >= 1, '击杀应生成死亡爆炸特效');

        gm.onDestroy();
        root.destroy();
    });

    it('敌人移动动画个体差异化：相邻敌人相位偏移不同，移动时视觉层有步态起伏/倾斜且记录移动方向', () => {
        freshStorage();
        const { root, gm, g } = bootGame();
        tap(findNode(root, 'StartButton'));
        g.update(0.016);
        const sim = g.sim;
        sim.update(GameConfig.wave.firstWaveDelaySec);
        sim.pause();
        const e1 = sim.spawnEnemyAt('normal', 100, -150, { hp: 1000, maxHp: 1000, speed: 120, radius: 20, pathIndex: 2 });
        const e2 = sim.spawnEnemyAt('normal', 100, -150, { hp: 1000, maxHp: 1000, speed: 120, radius: 20, pathIndex: 2 });
        sim.resume();
        for (let i = 0; i < 10; i++) {
            g.update(0.05);
        }
        const v1 = g.activeEnemies.get(e1.id);
        const v2 = g.activeEnemies.get(e2.id);
        assert.ok(v1 && v2, '两只敌人视图应存在');
        // ccMock 不会自动驱动子组件 update（真实 Cocos 由引擎每帧调用），这里手动驱动 Enemy.update 验证步态
        for (let i = 0; i < 5; i++) {
            v1.update(0.016);
            v2.update(0.016);
        }
        assert.notEqual(v1.getPhaseSeed(), v2.getPhaseSeed(), '不同敌人应有不同相位偏移（避免整齐划一）');
        // 渲染层车道错位/个体大小微差：两只重叠出生的敌人 visualHost 位置/缩放不同（不改变仿真坐标）
        const p1 = v1.visualHost.getPosition();
        const p2 = v2.visualHost.getPosition();
        assert.ok(
            Math.abs(p1.x - p2.x) > 0.5 || Math.abs(p1.y - p2.y) > 0.5,
            `同位置敌人应有不同车道错位，p1=(${p1.x},${p1.y}) p2=(${p2.x},${p2.y})`,
        );
        assert.ok(Math.abs(v1.visualHost.getScale().x - v2.visualHost.getScale().x) > 0.005, '个体大小微差使两者缩放不同');
        const dir = v1.getMoveDir();
        assert.ok(Math.hypot(dir.x, dir.y) > 0.5, '应记录实际移动方向');
        // 视觉层发生步态动效（上下起伏/倾斜至少其一随时间变化：再推进一步应改变）
        const posBefore = { x: p1.x, y: p1.y };
        const angleBefore = v1.visualHost.angle;
        for (let i = 0; i < 5; i++) {
            v1.update(0.016);
        }
        const pAfter = v1.visualHost.getPosition();
        assert.ok(
            Math.abs(pAfter.y - posBefore.y) > 0.01 || Math.abs(v1.visualHost.angle - angleBefore) > 0.01,
            '普通怪步态动效应随时间变化（起伏/倾斜）',
        );

        gm.onDestroy();
        root.destroy();
    });
});
