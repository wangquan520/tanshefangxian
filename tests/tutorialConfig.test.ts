/**
 * TutorialConfig（纯逻辑，不依赖 'cc'）单元测试 + BattleViewHelpers 新增纯函数（getBossState / validateCanvasSize）+ SaveManager 扩展字段
 *
 * 覆盖：
 *  - 新手引导步骤：第 1 关首次进入 4 步流转（旋转前 → 旋转后 → 选技能前 → 选技能后 → 通关/已完成隐藏）；
 *  - 非第 1 关、已通关第 1 关、tutorialDone=true 一律 'done'；
 *  - 文案与 getTutorialHint 渲染数据、shouldShowTutorial；
 *  - Boss 血条状态 getBossState（无 Boss / 普通怪忽略 / 存活 Boss / 多 Boss 取血量高者 / 死亡或 hp=0 忽略 / 非法输入）；
 *  - Canvas 尺寸校验 validateCanvasSize（960×640 匹配 / 不一致警告 / 非法尺寸回退设计分辨率）；
 *  - SaveManager：tutorialDone 默认 false、旧存档兼容（有 clearedLevels 含 1 视为已完成）、legacy sanitize.deepEqual 不回归、
 *    settings.muted/volume 可选字段持久化与 clamp、markTutorialDone 幂等、setAudioSettings。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    TUTORIAL_STEP_ORDER,
    TUTORIAL_TEXTS,
    getTutorialHint,
    getTutorialStep,
    getTutorialText,
    shouldShowTutorial,
} from '../assets/scripts/core/TutorialConfig';
import {
    BOSS_BAR_NONE,
    DESIGN_HEIGHT,
    DESIGN_WIDTH,
    HUD_LAYOUT,
    getBossState,
    hudLayoutRects,
    validateCanvasSize,
} from '../assets/scripts/core/BattleViewHelpers';
import {
    SAVE_KEY,
    SaveManager,
    createDefaultSave,
    createMemoryStorage,
    sanitizeSave,
} from '../assets/scripts/progression/SaveManager';

describe('TutorialConfig 新手引导步骤', () => {
    it('第 1 关首次进入：旋转前显示 rotate_mirror，旋转后显示 auto_fire，第 2 波显示 skill_choice，选技能后显示 clear_all', () => {
        // 旋转前（无论波次）
        assert.equal(getTutorialStep(1, [], false, false), 'rotate_mirror');
        assert.equal(getTutorialStep(1, [], false, false, 5), 'rotate_mirror');
        // 旋转后、第 1 波（未到技能选择波次）
        assert.equal(getTutorialStep(1, [], true, false, 0), 'auto_fire');
        assert.equal(getTutorialStep(1, [], true, false, 1), 'auto_fire');
        // 旋转后、到达第 2 波（skillChoiceEveryWaves=2 的触发波次）
        assert.equal(getTutorialStep(1, [], true, false, 2), 'skill_choice');
        // 第 3 波（非技能选择触发波次，与 shouldOfferSkillChoice(3)=false 一致）回到 auto_fire
        assert.equal(getTutorialStep(1, [], true, false, 3), 'auto_fire');
        // 选过技能后 → clear_all（直到通关/离开第 1 关）
        assert.equal(getTutorialStep(1, [], true, true, 2), 'clear_all');
        assert.equal(getTutorialStep(1, [], true, true, 8), 'clear_all');
        assert.equal(getTutorialStep(1, [], true, true, 10), 'clear_all');
        // 未旋转但已选技能（异常场景）：仍先提示旋转
        assert.equal(getTutorialStep(1, [], false, true, 4), 'rotate_mirror');
    });

    it('非第 1 关 / 已通关第 1 关 / tutorialDone=true 一律 done', () => {
        for (const level of [0, 2, 3, 4, 5, 99, NaN]) {
            assert.equal(getTutorialStep(level, [], false, false), 'done', `level=${level}`);
            assert.equal(getTutorialStep(level, [], true, true, 5), 'done', `level=${level}`);
        }
        assert.equal(getTutorialStep(1, [1], false, false), 'done');
        assert.equal(getTutorialStep(1, [1, 2], false, false), 'done');
        assert.equal(getTutorialStep(1, [], false, false, 0, true), 'done');
        assert.equal(getTutorialStep(1, [], true, true, 5, true), 'done');
    });

    it('步骤顺序、文案与 getTutorialText/getTutorialHint 输出', () => {
        assert.deepEqual([...TUTORIAL_STEP_ORDER], ['rotate_mirror', 'auto_fire', 'skill_choice', 'clear_all']);
        for (const step of TUTORIAL_STEP_ORDER) {
            const text = getTutorialText(step);
            assert.equal(text, TUTORIAL_TEXTS[step as Exclude<typeof step, 'done'>]);
            assert.ok(text.length > 0 && text.length <= 24, `文案应简短: ${text}`);
        }
        assert.equal(getTutorialText('done'), '');
        assert.equal(getTutorialText('unknown' as never), '');

        const h1 = getTutorialHint(1, [], false, false);
        assert.equal(h1.visible, true);
        assert.equal(h1.step, 'rotate_mirror');
        assert.equal(h1.text, TUTORIAL_TEXTS.rotate_mirror);

        const h2 = getTutorialHint(1, [], true, false, 2);
        assert.equal(h2.visible, true);
        assert.equal(h2.step, 'skill_choice');

        const hDone = getTutorialHint(1, [1], false, false);
        assert.deepEqual(hDone, { visible: false, step: 'done', text: '' });

        const hOther = getTutorialHint(2, [], false, false);
        assert.equal(hOther.visible, false);
        assert.deepEqual(hOther, { visible: false, step: 'done', text: '' });
    });

    it('shouldShowTutorial：仅第 1 关且未通关、tutorialDone=false', () => {
        assert.equal(shouldShowTutorial(1, []), true);
        assert.equal(shouldShowTutorial(1, [], false), true);
        assert.equal(shouldShowTutorial(1, [], true), false);
        assert.equal(shouldShowTutorial(1, [1], false), false);
        assert.equal(shouldShowTutorial(2, []), false);
        assert.equal(shouldShowTutorial(1, [1, 2, 3, 4, 5]), false);
    });

    it('m7 技能提示波次与 shouldOfferSkillChoice 完全一致（含最后一波边界）', () => {
        const { getSkillOfferWaves, isSkillHintWave } = require('../assets/scripts/core/TutorialConfig') as typeof import('../assets/scripts/core/TutorialConfig');
        const { shouldOfferSkillChoice } = require('../assets/scripts/core/ConfigManager') as typeof import('../assets/scripts/core/ConfigManager');
        const offers: number[] = [];
        for (let w = 0; w <= 12; w++) {
            if (shouldOfferSkillChoice(w)) {
                offers.push(w);
            }
            assert.equal(isSkillHintWave(w), shouldOfferSkillChoice(w), `波次 ${w} 的提示应与 shouldOfferSkillChoice 完全一致`);
        }
        assert.deepEqual(offers, [2, 4, 6, 8], '默认配置：第 2/4/6/8 波后触发技能选择，最后一波（10）不触发');
        assert.deepEqual(getSkillOfferWaves(), offers);

        // 触发波次 → skill_choice；非触发波次（含最后一波 10）→ auto_fire（不再提示 skill_choice）
        assert.equal(getTutorialStep(1, [], true, false, 2), 'skill_choice');
        assert.equal(getTutorialStep(1, [], true, false, 8), 'skill_choice', '第 8 波（最后触发波次）仍提示 skill_choice');
        assert.equal(getTutorialStep(1, [], true, false, 10), 'auto_fire', '最后一波不触发技能选择，应回到 auto_fire');
        assert.equal(getTutorialStep(1, [], true, false, 9), 'auto_fire', '第 9 波非触发波次');
        assert.equal(getTutorialStep(1, [], true, false, 3), 'auto_fire', '第 3 波非触发波次');
        assert.equal(getTutorialStep(1, [], true, true, 10), 'clear_all', '已选过技能则始终 clear_all');
        // 非法波次（负数/NaN/小数）安全处理
        assert.equal(isSkillHintWave(-1), false);
        assert.equal(isSkillHintWave(NaN), false);
        assert.equal(isSkillHintWave(2.9), true, '向下取整到 2 → 触发波次');
    });
});

describe('n3 HUD 布局几何（顶栏 / Boss 血条 / 新手引导条互不重叠）', () => {
    it('顶栏 [264, 320]；Boss host [222, 262] 不侵入顶栏；引导条 [184, 220] 不与 Boss 条重叠', () => {
        const r = hudLayoutRects();
        assert.equal(DESIGN_HEIGHT, 640);
        assert.equal(HUD_LAYOUT.topBarHeight, 56);
        assert.equal(HUD_LAYOUT.topBarBottom, 264);
        assert.deepEqual(r.topBar, { bottom: 264, top: 320 });

        // Boss 血条 host：中心 242，高 40 → [222, 262]
        assert.equal(HUD_LAYOUT.bossBar.y, 242);
        assert.equal(HUD_LAYOUT.bossBar.width, 420);
        assert.equal(HUD_LAYOUT.bossBar.height, 14);
        assert.equal(HUD_LAYOUT.bossBar.hostWidth, 540);
        assert.equal(HUD_LAYOUT.bossBar.hostHeight, 40);
        assert.deepEqual(r.bossHost, { bottom: 222, top: 262 });
        assert.ok(r.bossHost.top < r.topBar.bottom, `Boss host 顶部 ${r.bossHost.top} 应低于顶栏底部 ${r.topBar.bottom}（不侵入顶栏）`);
        assert.equal(r.topBar.bottom - r.bossHost.top, 2, '与顶栏保留 2px 间距');

        // 新手引导条：中心 202，高 36 → [184, 220]
        assert.equal(HUD_LAYOUT.tutorialBar.y, 202);
        assert.equal(HUD_LAYOUT.tutorialBar.width, 460);
        assert.equal(HUD_LAYOUT.tutorialBar.height, 36);
        assert.deepEqual(r.tutorialHost, { bottom: 184, top: 220 });
        assert.ok(r.tutorialHost.top < r.bossHost.bottom, `引导条顶部 ${r.tutorialHost.top} 应低于 Boss host 底部 ${r.bossHost.bottom}`);
        assert.equal(r.bossHost.bottom - r.tutorialHost.top, 2, '与 Boss 条保留 2px 间距');

        // Boss 血条绘制区在 host 内；引导条与血条绘制区也不重叠，且都在画布内
        assert.ok(r.bossGfx.bottom >= r.bossHost.bottom && r.bossGfx.top <= r.bossHost.top);
        assert.ok(r.tutorialHost.bottom > -DESIGN_HEIGHT / 2 && r.topBar.top <= DESIGN_HEIGHT / 2);

        // 连击提示 host：中心 (280,140)、200×64 → x∈[180,380]、y∈[108,172]
        assert.equal(HUD_LAYOUT.combo.x, 280);
        assert.equal(HUD_LAYOUT.combo.y, 140);
        assert.equal(HUD_LAYOUT.combo.width, 200);
        assert.equal(HUD_LAYOUT.combo.height, 64);
        assert.deepEqual(r.comboHost, { bottom: 108, top: 172, left: 180, right: 380 });
        assert.ok(r.comboHost.top < r.tutorialHost.bottom, '连击提示不应遮挡引导条');
        // 最大缩放 1.35 后仍不侵入右侧路径 x=430 且不压低部栏
        const maxHalfW = (HUD_LAYOUT.combo.width * HUD_LAYOUT.combo.maxScale) / 2;
        const maxHalfH = (HUD_LAYOUT.combo.height * HUD_LAYOUT.combo.maxScale) / 2;
        assert.ok(HUD_LAYOUT.combo.x + maxHalfW < 430, '连击提示放大后不压右侧敌方路径 x=430');
        assert.ok(HUD_LAYOUT.combo.y + maxHalfH < r.tutorialHost.bottom, '连击提示放大后不压引导条');
        assert.ok(HUD_LAYOUT.combo.y - maxHalfH > -DESIGN_HEIGHT / 2 + HUD_LAYOUT.bottomBarHeight, '不压底部栏');
    });

    it('Boss 血条颜色阈值与重绘粒度常量符合约定（0.5 高血量 / 0.25 低血量 / 200 步）', () => {
        assert.equal(HUD_LAYOUT.bossHpHighRatio, 0.5);
        assert.equal(HUD_LAYOUT.bossHpLowRatio, 0.25);
        assert.equal(HUD_LAYOUT.bossPctSteps, 200);
        assert.ok(Object.isFrozen(HUD_LAYOUT.bossBar));
        assert.ok(Object.isFrozen(HUD_LAYOUT.tutorialBar));
        assert.ok(Object.isFrozen(HUD_LAYOUT));
    });
});

describe('getBossState Boss 血条状态', () => {
    it('空列表 / 非数组 / null 返回不可见状态（与 BOSS_BAR_NONE 字段一致）', () => {
        for (const input of [[], null, undefined]) {
            const st = getBossState(input as never);
            assert.equal(st.visible, false);
            assert.equal(st.hp, 0);
            assert.equal(st.maxHp, 0);
            assert.equal(st.ratio, 0);
            assert.equal(st.id, -1);
            assert.deepEqual(st, { ...BOSS_BAR_NONE });
        }
    });

    it('只有普通怪/快速/重甲时不可见；只有存活 Boss 时才可见', () => {
        const normals = [
            { id: 1, type: 'normal', x: 100, y: 200, hp: 10, maxHp: 30, alive: true },
            { id: 2, type: 'fast', x: 50, y: 60, hp: 18, maxHp: 18, alive: true },
            { id: 3, type: 'tank', x: 0, y: 0, hp: 50, maxHp: 90, alive: true },
        ];
        assert.equal(getBossState(normals).visible, false);

        const withBoss = [
            ...normals,
            { id: 9, type: 'boss', x: 430, y: 250, hp: 420, maxHp: 600, alive: true },
        ];
        const st = getBossState(withBoss);
        assert.equal(st.visible, true);
        assert.equal(st.id, 9);
        assert.equal(st.hp, 420);
        assert.equal(st.maxHp, 600);
        assert.ok(Math.abs(st.ratio - 0.7) < 1e-9);
        assert.equal(st.x, 430);
        assert.equal(st.y, 250);
    });

    it('死亡 Boss（alive=false）、hp=0、maxHp=0 或非法血量被忽略', () => {
        const cases = [
            { id: 1, type: 'boss', x: 0, y: 0, hp: 100, maxHp: 600, alive: false },
            { id: 2, type: 'boss', x: 0, y: 0, hp: 0, maxHp: 600, alive: true },
            { id: 3, type: 'boss', x: 0, y: 0, hp: 100, maxHp: 0, alive: true },
            { id: 4, type: 'boss', x: 0, y: 0, hp: NaN, maxHp: 600, alive: true },
            { id: 5, type: 'boss', x: 0, y: 0, hp: 100, maxHp: Infinity, alive: true },
        ];
        assert.equal(getBossState(cases).visible, false);
    });

    it('多个存活 Boss 时取当前血量最高者；ratio clamp 到 [0,1]；缺失字段安全回退', () => {
        const st = getBossState([
            { id: 1, type: 'boss', x: 10, y: 20, hp: 100, maxHp: 600, alive: true },
            { id: 2, type: 'boss', x: 30, y: 40, hp: 500, maxHp: 600, alive: true },
            { id: 3, type: 'boss', x: 50, y: 60, hp: 300, maxHp: 600, alive: true },
        ]);
        assert.equal(st.id, 2);
        assert.equal(st.hp, 500);
        assert.ok(Math.abs(st.ratio - 500 / 600) < 1e-9);

        // 缺失 id/x/y：安全回退 -1 / 0
        const minimal = getBossState([{ type: 'boss', hp: 10, maxHp: 10 }]);
        assert.equal(minimal.visible, true);
        assert.equal(minimal.id, -1);
        assert.equal(minimal.x, 0);
        assert.equal(minimal.y, 0);
        assert.equal(minimal.ratio, 1);

        // hp > maxHp：ratio clamp 到 1
        const over = getBossState([{ id: 8, type: 'boss', hp: 999, maxHp: 100, alive: true }]);
        assert.equal(over.ratio, 1);
    });
});

describe('validateCanvasSize 画布尺寸校验', () => {
    it('960×640（容差 0.5）匹配：不警告，换算基准仍为设计分辨率', () => {
        const r = validateCanvasSize(DESIGN_WIDTH, DESIGN_HEIGHT);
        assert.equal(r.matches, true);
        assert.equal(r.warning, '');
        assert.equal(r.simWidth, DESIGN_WIDTH);
        assert.equal(r.simHeight, DESIGN_HEIGHT);
        assert.equal(r.actualWidth, DESIGN_WIDTH);
        assert.equal(r.actualHeight, DESIGN_HEIGHT);

        const r2 = validateCanvasSize(960.4, 639.6);
        assert.equal(r2.matches, true);
        assert.equal(r2.warning, '');
    });

    it('尺寸不一致（如 FIX_HEIGHT 宽屏）：matches=false 且给出警告，但 uiToSim 基准仍为 960×640', () => {
        const r = validateCanvasSize(1170, 640);
        assert.equal(r.matches, false);
        assert.ok(r.warning.includes('960×640'));
        assert.equal(r.simWidth, DESIGN_WIDTH, '保持固定逻辑坐标，不随实际宽度拉伸场景');
        assert.equal(r.simHeight, DESIGN_HEIGHT);
        assert.equal(r.actualWidth, 1170);
        assert.equal(r.actualHeight, 640);

        const r2 = validateCanvasSize(960, 700);
        assert.equal(r2.matches, false);
        assert.ok(r2.warning.includes('960×640'));
    });

    it('非法/缺失尺寸回退设计分辨率并视作匹配', () => {
        for (const [w, h] of [
            [0, 0],
            [NaN, NaN],
            [-100, -100],
            [Infinity, 640],
        ]) {
            const r = validateCanvasSize(w, h);
            assert.equal(r.matches, true, `${w}×${h} 应回退设计分辨率`);
            assert.equal(r.simWidth, DESIGN_WIDTH);
            assert.equal(r.simHeight, DESIGN_HEIGHT);
            assert.equal(r.warning, '');
        }
    });
});

describe('SaveManager Step 5 扩展字段（tutorialDone / settings.muted / settings.volume）', () => {
    it('默认存档 tutorialDone=false；旧存档缺失 tutorialDone 时：未通关第 1 关为 false，已通关第 1 关为 true', () => {
        assert.equal(createDefaultSave().tutorialDone, false);
        assert.equal(sanitizeSave({}).tutorialDone, false);
        assert.equal(sanitizeSave({ clearedLevels: [1] }).tutorialDone, true, '旧存档已通关第 1 关视为已完成引导');
        assert.equal(sanitizeSave({ clearedLevels: [2, 3] }).tutorialDone, false, '未通关第 1 关不视为完成');
        assert.equal(sanitizeSave({ clearedLevels: [1], tutorialDone: false }).tutorialDone, false, '显式 false 优先');
        assert.equal(sanitizeSave({ tutorialDone: true }).tutorialDone, true);
        assert.equal(sanitizeSave({ tutorialDone: 'yes' }).tutorialDone, false, '非 boolean 回退');
    });

    it('settings.muted/volume 合法值保留并 clamp；缺省或非法值不写出（旧存档字段形状不变）', () => {
        const legacy = sanitizeSave({ settings: { sound: true, vibrate: false } });
        assert.deepEqual(legacy.settings, { sound: true, vibrate: false }, '未提供 muted/volume 时保持旧结构');

        const withAudio = sanitizeSave({ settings: { sound: false, vibrate: true, muted: true, volume: 0.4567 } });
        assert.deepEqual(withAudio.settings, { sound: false, vibrate: true, muted: true, volume: 0.457 });

        const clamped = sanitizeSave({ settings: { muted: false, volume: 5 } });
        assert.equal(clamped.settings.muted, false);
        assert.equal(clamped.settings.volume, 1);

        const negative = sanitizeSave({ settings: { muted: 'x', volume: -2 } });
        assert.equal('muted' in negative.settings, false, '非 boolean muted 不写出');
        assert.equal(negative.settings.volume, 0);
    });

    it('SaveManager：markTutorialDone 幂等、isTutorialDone 读取；setAudioSettings 更新并持久化', () => {
        const storage = createMemoryStorage();
        const mgr = new SaveManager(storage);
        assert.equal(mgr.isTutorialDone(), false);
        assert.equal(mgr.markTutorialDone(), true);
        assert.equal(mgr.markTutorialDone(), false, '第二次幂等返回 false');
        assert.equal(mgr.isTutorialDone(), true);

        assert.deepEqual(mgr.setAudioSettings(true, 0.3), { muted: true, volume: 0.3 });
        // setAudioSettings 不自动落盘：需调用方 save()
        assert.deepEqual(mgr.setAudioSettings(false, 2), { muted: false, volume: 1 }, 'volume clamp 到 1');
        assert.equal(mgr.save(), true);

        const parsed = JSON.parse(storage.getItem(SAVE_KEY) as string);
        assert.equal(parsed.tutorialDone, true);
        assert.deepEqual(parsed.settings, { sound: true, vibrate: true, muted: false, volume: 1 });

        const reloaded = new SaveManager(storage).load();
        assert.equal(reloaded.tutorialDone, true);
        assert.equal(reloaded.settings.muted, false);
        assert.equal(reloaded.settings.volume, 1);
    });

    it('存档写入后重新 load 幂等（重复 save 不改变内容）', () => {
        const storage = createMemoryStorage();
        const mgr = new SaveManager(storage);
        mgr.addGold(40);
        mgr.markLevelCleared(1);
        mgr.markTutorialDone();
        mgr.save();
        const first = storage.getItem(SAVE_KEY);
        mgr.save();
        mgr.save();
        const second = storage.getItem(SAVE_KEY);
        assert.equal(first, second, '重复保存应幂等');
        assert.deepEqual(JSON.parse(second as string), JSON.parse(first as string));
    });
});
