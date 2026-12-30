/**
 * v2 第一轮固定部署位配置。
 *
 * 本轮只建立三个槽位的数据模型，不定义具体战场坐标、射程、遮挡或路径距离。
 * 坐标与路径覆盖验证属于后续战场布局阶段；当前槽位 ID 保持稳定，便于存档、
 * 测试和 UI 绑定。
 */

export interface TowerSlotLayout {
    slotId: string;
}

export const TOWER_SLOT_COUNT = 3;

export const TOWER_SLOT_LAYOUT_V1: readonly TowerSlotLayout[] = Object.freeze([
    { slotId: 'slot-1' },
    { slotId: 'slot-2' },
    { slotId: 'slot-3' },
]);

export function createDefaultSlotLayout(): TowerSlotLayout[] {
    return TOWER_SLOT_LAYOUT_V1.map((slot) => ({ slotId: slot.slotId }));
}
