import { Color, Node, resources, Sprite, SpriteFrame, UITransform } from 'cc';
import { createUINode } from './uiWidgets';

export interface ArtSpriteOptions {
    width: number;
    height: number;
    x?: number;
    y?: number;
    angle?: number;
    opacity?: number;
    tint?: Color;
    /** 等比放大并裁切铺满目标区域；默认按目标尺寸拉伸 */
    cover?: boolean;
    /** 放到父节点第一个子节点，确保位于动态 Label 下方 */
    behindChildren?: boolean;
}

/**
 * 运行时加载 resources/textures 下的 SpriteFrame 并创建图片节点。
 * 资源不存在或加载失败时不抛错，调用方保留原有 Graphics 兜底。
 */
export function addArtSprite(
    parent: Node,
    name: string,
    resourcePath: string,
    options: ArtSpriteOptions,
): Sprite | null {
    const {
        width,
        height,
        x = 0,
        y = 0,
        angle = 0,
        opacity = 255,
        tint,
        cover = false,
        behindChildren = true,
    } = options;

    const node = createUINode(name, parent, width, height, x, y);
    if (Number.isFinite(angle)) {
        node.angle = angle;
    }
    if (behindChildren) {
        node.setSiblingIndex(0);
    }

    const sprite = node.addComponent(Sprite);
    sprite.sizeMode = Sprite.SizeMode.CUSTOM;
    const alpha = Math.max(0, Math.min(255, Math.round(opacity)));
    const baseColor = tint ?? new Color(255, 255, 255);
    sprite.color = new Color(baseColor.r, baseColor.g, baseColor.b, alpha);

    resources.load(`${resourcePath}/spriteFrame`, SpriteFrame, (err, frame) => {
        if (err || !frame || !node.isValid) {
            return;
        }
        sprite.spriteFrame = frame;

        if (cover) {
            const frameWidth = frame.rect.width || frame.originalSize.width;
            const frameHeight = frame.rect.height || frame.originalSize.height;
            if (frameWidth > 0 && frameHeight > 0) {
                const scale = Math.max(width / frameWidth, height / frameHeight);
                node.getComponent(UITransform)?.setContentSize(frameWidth * scale, frameHeight * scale);
            }
        }
    });

    return sprite;
}
