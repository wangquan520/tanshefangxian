/**
 * TutorialConfig —— 新手引导步骤与文案（纯 TS，不依赖 'cc'，可在 Node 中单测）
 *
 * 对应 sign.md 阶段五「新手引导」与 12.2 玩家试玩观察点（是否不需要解释就知道怎么玩/理解反射镜作用）。
 * 轻量实现：仅在第 1 关首次进入（未通关第 1 关且存档 tutorialDone 为 false）时，在战斗界面顶部显示提示条，
 * 不遮挡操作、不做复杂高亮动画。
 *
 * 4 个步骤（按玩家实际进度自动流转）：
 *   1. rotate_mirror  首次旋转反射镜前：提示「点击反射镜旋转，改变子弹方向」
 *   2. auto_fire      旋转过、第 2 波前：提示「炮塔会自动发射子弹，你只需旋转反射镜」
 *   3. skill_choice   进入第 2 波后、尚未选过技能：提示「每完成 2 波可选择一项强化」
 *   4. clear_all      选过技能后：提示「消灭全部波次，击败最终 Boss 即可通关」
 * 第 1 关通关后（saveManager.markTutorialDone()）或已通关过第 1 关的旧存档：返回 'done'（不再显示）。
 */

import { GameConfig, shouldOfferSkillChoice } from './ConfigManager';

/** 引导步骤标识（'done' 表示不显示） */
export type TutorialStepId = 'rotate_mirror' | 'auto_fire' | 'skill_choice' | 'clear_all' | 'done';

/** 引导步骤出现顺序（不含 done） */
export const TUTORIAL_STEP_ORDER: readonly TutorialStepId[] = Object.freeze([
    'rotate_mirror',
    'auto_fire',
    'skill_choice',
    'clear_all',
] as TutorialStepId[]);

/** 各步骤提示文案（简短，一行可显示） */
export const TUTORIAL_TEXTS: Readonly<Record<Exclude<TutorialStepId, 'done'>, string>> = Object.freeze({
    rotate_mirror: '点击反射镜旋转，改变子弹方向',
    auto_fire: '炮塔会自动发射子弹，你只需旋转反射镜',
    skill_choice: '每完成 2 波可选择一项强化（三选一）',
    clear_all: '消灭全部波次，击败最终 Boss 即可通关',
});

/** 引导提示渲染数据（visible=false 时 BattleUI 隐藏提示条） */
export interface TutorialHint {
    visible: boolean;
    step: TutorialStepId;
    text: string;
}

/**
 * 本关会触发技能三选一的波次列表（1-based 波次序号，与 BattleSimulation / shouldOfferSkillChoice 完全一致）。
 * 例：默认配置 totalWaves=10、every=2、skillChoiceBeforeLastWave=true → [2, 4, 6, 8]。
 * 引导提示的「可学技能」区间直接由该列表的首/末波次决定，保证与 sim 的触发时机（含最后一波边界）一致。
 */
export function getSkillOfferWaves(): number[] {
    const total = Math.max(1, Math.floor(GameConfig.wave.totalWavesPerLevel));
    const out: number[] = [];
    for (let w = 1; w <= total; w++) {
        if (shouldOfferSkillChoice(w)) {
            out.push(w);
        }
    }
    return out;
}

/**
 * 当前波次是否处于「可触发技能选择」的波次（与 shouldOfferSkillChoice 完全等价，含最后一波边界：
 * 默认配置下仅 2/4/6/8 波后触发，第 10 波等非触发波次返回 false，引导回到 auto_fire）。
 */
export function isSkillHintWave(waveIndex: number): boolean {
    const wave = Number.isFinite(waveIndex) ? Math.floor(waveIndex) : 0;
    return shouldOfferSkillChoice(wave);
}

/**
 * 计算当前应显示的引导步骤（纯函数）。
 * @param level 当前关卡（仅第 1 关有引导）
 * @param clearedLevels 已通关列表（已通关第 1 关后不再引导）
 * @param rotatedOnce 本局是否已旋转过反射镜
 * @param skillChosen 本局是否已选择过局内技能
 * @param waveIndex 当前波次（0 = 尚未开始；默认 0）
 * @param tutorialDone 存档中的引导完成标记（默认 false）
 * @returns 'rotate_mirror' | 'auto_fire' | 'skill_choice' | 'clear_all' | 'done'
 */
export function getTutorialStep(
    level: number,
    clearedLevels: readonly number[],
    rotatedOnce: boolean,
    skillChosen: boolean,
    waveIndex: number = 0,
    tutorialDone: boolean = false,
): TutorialStepId {
    if (level !== 1) {
        return 'done';
    }
    if (tutorialDone) {
        return 'done';
    }
    if (Array.isArray(clearedLevels) && clearedLevels.includes(1)) {
        return 'done';
    }
    if (!rotatedOnce) {
        return 'rotate_mirror';
    }
    if (skillChosen) {
        // 选过技能后进入收尾提示（直到通关 / 离开第 1 关）
        return 'clear_all';
    }
    // 与 BattleSimulation 一致：仅在存在技能选择触发的波次区间内提示（最后一波等不再触发时回到 auto_fire）
    if (isSkillHintWave(waveIndex)) {
        return 'skill_choice';
    }
    return 'auto_fire';
}

/** 引导步骤 → 提示文案（'done' 返回空字符串） */
export function getTutorialText(step: TutorialStepId): string {
    if (step === 'done') {
        return '';
    }
    return TUTORIAL_TEXTS[step] ?? '';
}

/**
 * 计算 BattleUI 顶部引导提示条应展示的数据（纯函数）。
 * 返回 { visible: false, step: 'done', text: '' } 表示隐藏提示条。
 */
export function getTutorialHint(
    level: number,
    clearedLevels: readonly number[],
    rotatedOnce: boolean,
    skillChosen: boolean,
    waveIndex: number = 0,
    tutorialDone: boolean = false,
): TutorialHint {
    const step = getTutorialStep(level, clearedLevels, rotatedOnce, skillChosen, waveIndex, tutorialDone);
    if (step === 'done') {
        return { visible: false, step: 'done', text: '' };
    }
    return { visible: true, step, text: getTutorialText(step) };
}

/** 是否应该为某关显示新手引导（第 1 关且未完成/未通关） */
export function shouldShowTutorial(level: number, clearedLevels: readonly number[], tutorialDone: boolean = false): boolean {
    if (level !== 1 || tutorialDone) {
        return false;
    }
    return !(Array.isArray(clearedLevels) && clearedLevels.includes(1));
}
