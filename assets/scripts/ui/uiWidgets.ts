/**
 * uiWidgets —— 运行时 UI 构建工具（Cocos 组件层，依赖 'cc'）
 *
 * 第一版不使用预制体/编辑器排版：所有界面用 Node + Graphics + Label 在运行时构建（sign.md 9 / 10.2）。
 * 约定：
 *  - 所有节点 layer = Layers.Enum.UI_2D，锚点 (0.5, 0.5)，父节点使用 960×640 的 UIRoot；
 *  - 坐标原点在父节点中心，x 向右、y 向上（与 Canvas 本地坐标一致）；
 *  - 按钮按 sign.md/sucai 规范「独立输出、文字由动态 Label 显示」：圆角面板 + 居中 Label，
 *    按下时改变填充/缩放并触发 onClick（用 Node.EventType.TOUCH_START/END/CANCEL，不依赖 Button 事件系统）。
 */

import { Color, EventTouch, Graphics, Label, Layers, Node, resources, Sprite, SpriteFrame, UITransform } from 'cc';

/**
 * 立即移除并销毁节点的全部子节点。
 * 相比 `node.destroyAllChildren()`（延迟到帧末销毁，期间 getChildByName/destroyAllChildren 可能命中旧节点），
 * 这里先 removeFromParent 再 destroy，保证同一帧内重建子节点后查询结果正确。
 */
export function clearChildren(node: Node): void {
    const kids = node.children.slice();
    for (const child of kids) {
        child.removeFromParent();
        child.destroy();
    }
}

/** 十六进制颜色解析（#RRGGBB → Color） */
export function toColor(hex: string, alpha = 255): Color {
    const m = /^#?([0-9a-fA-F]{6})$/.exec(hex);
    if (!m) {
        return new Color(255, 255, 255, alpha);
    }
    const n = parseInt(m[1], 16);
    return new Color((n >> 16) & 255, (n >> 8) & 255, n & 255, alpha);
}

/** 创建带 UITransform 的 UI 节点（默认 UI_2D layer、锚点 0.5） */
export function createUINode(name: string, parent: Node | null, width: number, height: number, x = 0, y = 0): Node {
    const node = new Node(name);
    node.layer = Layers.Enum.UI_2D;
    const ui = node.addComponent(UITransform);
    ui.setAnchorPoint(0.5, 0.5);
    ui.setContentSize(width, height);
    if (parent) {
        node.setParent(parent);
    }
    node.setPosition(x, y, 0);
    return node;
}

/** 创建 Graphics 子节点 */
export function createGraphicsNode(name: string, parent: Node, width: number, height: number, x = 0, y = 0): Graphics {
    const node = createUINode(name, parent, width, height, x, y);
    return node.addComponent(Graphics);
}

/** 创建 Label 子节点（居中显示） */
export function createLabel(
    name: string,
    parent: Node,
    text: string,
    fontSize: number,
    colorHex: string,
    width: number,
    height: number,
    x = 0,
    y = 0,
    bold = false,
): Label {
    const node = createUINode(name, parent, width, height, x, y);
    const label = node.addComponent(Label);
    label.string = text;
    label.fontSize = fontSize;
    label.lineHeight = Math.round(fontSize * 1.25);
    label.color = toColor(colorHex);
    label.isBold = bold;
    label.horizontalAlign = Label.HorizontalAlign.CENTER;
    label.verticalAlign = Label.VerticalAlign.CENTER;
    label.overflow = Label.Overflow.SHRINK;
    label.enableWrapText = true;
    label.useSystemFont = true;
    return label;
}

/** 面板（圆角矩形 + 可选描边） */
export function drawPanel(
    g: Graphics,
    width: number,
    height: number,
    fillHex: string,
    borderHex?: string,
    radius = 14,
    borderWidth = 2,
    alpha = 255,
): void {
    g.clear();
    const fill = toColor(fillHex, alpha);
    g.fillColor = fill;
    g.roundRect(-width / 2, -height / 2, width, height, radius);
    g.fill();
    if (borderHex) {
        g.strokeColor = toColor(borderHex, alpha);
        g.lineWidth = borderWidth;
        g.roundRect(-width / 2, -height / 2, width, height, radius);
        g.stroke();
    }
}

/** 文本换行辅助（简单按字数折行，中文为主） */
export function wrapText(text: string, maxCharsPerLine: number): string {
    const raw = String(text ?? '');
    if (maxCharsPerLine <= 0 || raw.length <= maxCharsPerLine) {
        return raw;
    }
    const lines: string[] = [];
    for (let i = 0; i < raw.length; i += maxCharsPerLine) {
        lines.push(raw.slice(i, i + maxCharsPerLine));
    }
    return lines.join('\n');
}

export interface ButtonStyle {
    width: number;
    height: number;
    fill: string;
    fillPressed?: string;
    border?: string;
    textColor?: string;
    fontSize?: number;
    radius?: number;
    /** 禁用态填充色 */
    fillDisabled?: string;
    textDisabled?: string;
    /** 可选按钮底图资源路径（不含 /spriteFrame）；加载成功后替换代码绘制的底色 */
    artPath?: string;
}

export interface UIButton {
    /** 按钮根节点（已挂 UITransform；添加触摸事件） */
    node: Node;
    /** 背景 Graphics（可用于外部重绘/改色） */
    bg: Graphics;
    /** 文本 Label */
    label: Label;
    /** 设置文本 */
    setText(text: string): void;
    /** 设置可用/禁用（禁用时触摸不触发，颜色变灰） */
    setEnabled(enabled: boolean): void;
    /** 设置视觉按下态（外部强制，如模拟） */
    setPressed(pressed: boolean): void;
    /** 设置填充色（用于高亮等） */
    setFill(fillHex: string): void;
    /** 设置描边色（用于选中/可合成等状态） */
    setBorder(borderHex: string): void;
    /** 是否启用 */
    isEnabled(): boolean;
}

/**
 * 创建带按下视觉反馈的按钮（无悬停态）。
 * 触摸事件：TOUCH_START 进入按下态并阻止事件冒泡；TOUCH_END 恢复常态并触发 onClick；
 * TOUCH_CANCEL 恢复常态不触发。
 */
export function createButton(
    name: string,
    parent: Node,
    text: string,
    style: ButtonStyle,
    onClick: () => void,
    x = 0,
    y = 0,
): UIButton {
    const width = style.width;
    const height = style.height;
    const radius = style.radius ?? 14;
    const fillNormal = style.fill;
    const fillPressed = style.fillPressed ?? '#3F8FCC';
    const fillDisabled = style.fillDisabled ?? '#4A5568';
    const textNormal = style.textColor ?? '#FFFFFF';
    const textDisabled = style.textDisabled ?? '#A0AEC0';
    const fontSize = style.fontSize ?? 26;

    const node = createUINode(name, parent, width, height, x, y);
    const bg = node.addComponent(Graphics);

    let enabled = true;
    let pressed = false;
    let currentFill = fillNormal;
    let currentBorder = style.border;

    const label = createLabel(`${name}Label`, node, text, fontSize, textNormal, width - 16, height - 8, 0, 0, true);

    const redraw = (): void => {
        drawPanel(bg, width, height, currentFill, currentBorder, radius, 2);
        label.color = toColor(enabled ? textNormal : textDisabled);
        const s = pressed && enabled ? 0.94 : 1;
        node.setScale(s, s, 1);
    };

    const setPressed = (p: boolean): void => {
        if (pressed === p) {
            return;
        }
        pressed = p;
        if (enabled) {
            currentFill = pressed ? fillPressed : fillNormal;
        }
        redraw();
    };

    node.on(Node.EventType.TOUCH_START, (ev: EventTouch) => {
        if (!enabled) {
            return;
        }
        setPressed(true);
        ev.propagationStopped = true;
    });
    node.on(Node.EventType.TOUCH_END, (ev: EventTouch) => {
        if (!enabled) {
            return;
        }
        const wasPressed = pressed;
        setPressed(false);
        ev.propagationStopped = true;
        // 简化：TOUCH_END 由节点自身命中后派发（Cocos 3.x 触摸命中基于该节点的 UITransform 矩形）；
        // 只要 TOUCH_START 曾在按钮上按下，抬起即视为一次点击。
        if (wasPressed) {
            onClick();
        }
    });
    node.on(Node.EventType.TOUCH_CANCEL, () => {
        setPressed(false);
    });

    redraw();

    if (style.artPath) {
        resources.load(`${style.artPath}/spriteFrame`, SpriteFrame, (err, frame) => {
            if (err || !frame || !node.isValid) {
                return;
            }
            let artNode = node.getChildByName('ButtonArt');
            if (!artNode) {
                artNode = createUINode('ButtonArt', node, width, height, 0, 0);
                const art = artNode.addComponent(Sprite);
                art.sizeMode = Sprite.SizeMode.CUSTOM;
                artNode.setSiblingIndex(0);
            }
            const art = artNode.getComponent(Sprite);
            if (art) {
                art.spriteFrame = frame;
            }
            bg.clear();
        });
    }

    return {
        node,
        bg,
        label,
        setText(t: string): void {
            label.string = t;
        },
        setEnabled(e: boolean): void {
            if (enabled === e) {
                return;
            }
            enabled = e;
            pressed = false;
            currentFill = e ? fillNormal : fillDisabled;
            redraw();
        },
        setPressed,
        setFill(fillHex: string): void {
            currentFill = fillHex;
            redraw();
        },
        setBorder(borderHex: string): void {
            currentBorder = borderHex;
            redraw();
        },
        isEnabled(): boolean {
            return enabled;
        },
    };
}
