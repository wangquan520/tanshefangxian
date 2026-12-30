/**
 * 局内技能图标路径映射。
 *
 * 现有素材只覆盖部分技能；未生成独立图标的技能统一回退到通用能量图标，
 * 避免运行时请求不存在的资源并刷出资源加载错误。
 */
const SKILL_ICON_MAP: Readonly<Record<string, string>> = Object.freeze({
    chain_lightning: 'textures/ui/skills/skill_chain_lightning',
    explosive_bullet: 'textures/ui/skills/skill_explosion',
    multi_shot: 'textures/ui/skills/skill_multi_shot',
    pierce_bullet: 'textures/ui/skills/skill_pierce',
    split_bullet: 'textures/ui/skills/skill_split',
    crit_up: 'textures/ui/skills/skill_critical',
});

export function getSkillIconPath(skillId: string): string {
    return SKILL_ICON_MAP[skillId] ?? 'textures/ui/icons/icon_star';
}
