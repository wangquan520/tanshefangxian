/**
 * 真人操作原型的开发隔离 DOM 面板。
 * 只提供场景/模式切换、当前角度与最近操作反馈、数据导出；不显示推荐角度或未来轨迹。
 */

import type { HumanPlaytestMode, HumanScenarioId } from './HumanPlaytest';

export interface HumanPanelState {
    enabled: boolean;
    running: boolean;
    scenarioId: HumanScenarioId;
    mode: HumanPlaytestMode;
    seed: number;
    timeSec: number;
    angleDeg: number;
    lastDeltaDeg: number | null;
    lastEffectiveAtSec: number | null;
    lastHits: number;
    lastDamage: number;
    lives: number;
    kills: number;
    leaks: number;
    status: string;
    message: string;
    sessionId: string;
}

export interface HumanPanelActions {
    onStart: (scenarioId: HumanScenarioId, mode: HumanPlaytestMode, seed: number) => void;
    onExport: () => void;
    onStop: () => void;
}

const SCENARIO_OPTIONS: Array<{ id: HumanScenarioId; label: string }> = [
    { id: 'A', label: 'A 单目标' },
    { id: 'B', label: 'B 双目标' },
    { id: 'C', label: 'C 连续快速' },
];

const MODE_OPTIONS: Array<{ id: HumanPlaytestMode; label: string }> = [
    { id: 'human', label: '真人自由操作' },
    { id: 'fixed135', label: '固定 135° 对照' },
    { id: 'c-baseline', label: 'C 策略自动基线' },
];

export class HumanPlaytestPanel {
    private root: HTMLDivElement | null = null;
    private scenarioSelect: HTMLSelectElement | null = null;
    private modeSelect: HTMLSelectElement | null = null;
    private seedInput: HTMLInputElement | null = null;
    private startButton: HTMLButtonElement | null = null;
    private exportButton: HTMLButtonElement | null = null;
    private stopButton: HTMLButtonElement | null = null;
    private angleValue: HTMLSpanElement | null = null;
    private feedbackValue: HTMLDivElement | null = null;
    private resultValue: HTMLDivElement | null = null;
    private messageValue: HTMLDivElement | null = null;
    private content: HTMLDivElement | null = null;
    private collapseButton: HTMLButtonElement | null = null;
    private headerSummary: HTMLSpanElement | null = null;
    private collapsed = false;
    private mounted = false;

    constructor(private readonly actions: HumanPanelActions) {}

    mount(): void {
        if (this.mounted || typeof document === 'undefined') {
            return;
        }
        this.mounted = true;
        const root = document.createElement('div');
        root.id = 'human-playtest-panel';
        root.style.cssText = [
            'position:fixed',
            'top:12px',
            'right:12px',
            'width:272px',
            'max-height:calc(100vh - 24px)',
            'overflow:auto',
            'z-index:99999',
            'padding:10px',
            'border-radius:10px',
            'background:rgba(10,18,30,0.88)',
            'color:#e8f1ff',
            'font:12px/1.45 system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif',
            'box-shadow:0 8px 28px rgba(0,0,0,0.35)',
            'border:1px solid rgba(120,180,255,0.28)',
            'pointer-events:none',
        ].join(';');

        const header = document.createElement('div');
        header.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px';
        const title = document.createElement('div');
        title.textContent = '真人操作原型（开发隔离）';
        title.style.cssText = 'font-weight:700;color:#9ed0ff';
        header.appendChild(title);
        this.headerSummary = document.createElement('span');
        this.headerSummary.style.cssText = 'flex:1;text-align:right;color:#cfe6ff;font-size:11px';
        this.headerSummary.textContent = '--°';
        header.appendChild(this.headerSummary);
        this.collapseButton = this.createButton('收起');
        this.collapseButton.style.cssText += ';padding:2px 7px;font-size:11px';
        this.collapseButton.onclick = () => this.toggleCollapsed();
        header.appendChild(this.collapseButton);
        root.appendChild(header);

        this.content = document.createElement('div');
        this.content.style.cssText = 'display:grid;gap:0';
        root.appendChild(this.content);

        const form = document.createElement('div');
        form.style.cssText = 'display:grid;gap:6px;pointer-events:auto';
        form.appendChild(this.createLabel('场景'));
        this.scenarioSelect = this.createSelect(SCENARIO_OPTIONS);
        form.appendChild(this.scenarioSelect);
        form.appendChild(this.createLabel('模式'));
        this.modeSelect = this.createSelect(MODE_OPTIONS);
        form.appendChild(this.modeSelect);
        form.appendChild(this.createLabel('固定种子'));
        this.seedInput = document.createElement('input');
        this.seedInput.type = 'number';
        this.seedInput.value = '20261229';
        this.seedInput.style.cssText = this.inputStyle();
        form.appendChild(this.seedInput);

        const buttons = document.createElement('div');
        buttons.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:4px';
        this.startButton = this.createButton('开始/重开');
        this.startButton.onclick = () => this.emitStart();
        this.exportButton = this.createButton('导出数据');
        this.exportButton.onclick = () => this.actions.onExport();
        this.stopButton = this.createButton('结束并汇总');
        this.stopButton.onclick = () => this.actions.onStop();
        buttons.append(this.startButton, this.exportButton, this.stopButton);
        this.stopButton.style.gridColumn = '1 / span 2';
        form.appendChild(buttons);
        this.content.appendChild(form);

        const status = document.createElement('div');
        status.style.cssText = 'margin-top:8px;padding:7px;border-radius:7px;background:rgba(255,255,255,0.07)';
        this.angleValue = document.createElement('span');
        this.angleValue.textContent = '角度 --°';
        status.appendChild(this.angleValue);
        this.content.appendChild(status);

        this.feedbackValue = document.createElement('div');
        this.feedbackValue.style.cssText = 'margin-top:6px;color:#cfe6ff';
        this.feedbackValue.textContent = '尚未产生操作。';
        this.content.appendChild(this.feedbackValue);

        this.resultValue = document.createElement('div');
        this.resultValue.style.cssText = 'margin-top:6px;color:#b9d7ff';
        this.resultValue.textContent = '时间 0.0s；生命 -；击杀 0；漏怪 0';
        this.content.appendChild(this.resultValue);

        this.messageValue = document.createElement('div');
        this.messageValue.style.cssText = 'margin-top:6px;color:#ffd98a;white-space:pre-wrap';
        this.content.appendChild(this.messageValue);

        const note = document.createElement('div');
        note.style.cssText = 'margin-top:8px;color:#8ea8c8;font-size:11px';
        note.textContent = '不显示推荐角度或未来轨迹；数据仅保存在本地并可导出。';
        this.content.appendChild(note);

        document.body.appendChild(root);
        this.root = root;
    }

    update(state: HumanPanelState): void {
        if (!this.root) {
            return;
        }
        if (this.scenarioSelect && this.scenarioSelect.value !== state.scenarioId) {
            this.scenarioSelect.value = state.scenarioId;
        }
        if (this.modeSelect && this.modeSelect.value !== state.mode) {
            this.modeSelect.value = state.mode;
        }
        if (this.seedInput && document.activeElement !== this.seedInput) {
            this.seedInput.value = String(state.seed);
        }
        if (this.startButton) {
            this.startButton.disabled = !state.enabled;
        }
        if (this.angleValue) {
            this.angleValue.textContent = `角度 ${state.angleDeg.toFixed(1)}° · ${state.timeSec.toFixed(1)}s`;
        }
        if (this.headerSummary) {
            this.headerSummary.textContent = `${state.angleDeg.toFixed(0)}° · ${state.timeSec.toFixed(1)}s`;
        }
        if (this.feedbackValue) {
            const delta = state.lastDeltaDeg === null ? '--' : `${state.lastDeltaDeg >= 0 ? '+' : ''}${state.lastDeltaDeg.toFixed(1)}°`;
            const effective = state.lastEffectiveAtSec === null
                ? '未生效'
                : `生效@${state.lastEffectiveAtSec.toFixed(2)}s`;
            this.feedbackValue.textContent =
                `最近调整 ${delta}；${effective}；窗口命中 ${state.lastHits}，伤害 ${state.lastDamage.toFixed(1)}`;
        }
        if (this.resultValue) {
            this.resultValue.textContent =
                `${state.status} · 生命 ${state.lives} · 击杀 ${state.kills} · 漏怪 ${state.leaks}`;
        }
        if (this.messageValue) {
            this.messageValue.textContent = state.message;
        }
    }

    toggleCollapsed(): void {
        this.collapsed = !this.collapsed;
        if (this.content) {
            this.content.style.display = this.collapsed ? 'none' : 'grid';
        }
        if (this.collapseButton) {
            this.collapseButton.textContent = this.collapsed ? '展开' : '收起';
        }
    }

    destroy(): void {
        this.root?.remove();
        this.root = null;
        this.mounted = false;
    }

    private emitStart(): void {
        const scenarioId = (this.scenarioSelect?.value ?? 'A') as HumanScenarioId;
        const mode = (this.modeSelect?.value ?? 'human') as HumanPlaytestMode;
        const seed = Number(this.seedInput?.value ?? 20261229);
        this.actions.onStart(scenarioId, mode, Number.isFinite(seed) ? Math.floor(seed) : 20261229);
    }

    private createLabel(text: string): HTMLLabelElement {
        const label = document.createElement('label');
        label.textContent = text;
        label.style.cssText = 'color:#9db8d8;font-size:11px';
        return label;
    }

    private createSelect(options: Array<{ id: string; label: string }>): HTMLSelectElement {
        const select = document.createElement('select');
        select.style.cssText = this.inputStyle();
        for (const option of options) {
            const element = document.createElement('option');
            element.value = option.id;
            element.textContent = option.label;
            select.appendChild(element);
        }
        return select;
    }

    private createButton(text: string): HTMLButtonElement {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = text;
        button.style.cssText = [
            'padding:6px 8px',
            'border-radius:7px',
            'border:1px solid rgba(130,190,255,0.35)',
            'background:rgba(55,125,210,0.35)',
            'color:#eef6ff',
            'cursor:pointer',
        ].join(';');
        return button;
    }

    private inputStyle(): string {
        return [
            'width:100%',
            'box-sizing:border-box',
            'padding:5px 7px',
            'border-radius:6px',
            'border:1px solid rgba(130,190,255,0.28)',
            'background:rgba(8,16,28,0.9)',
            'color:#e8f1ff',
        ].join(';');
    }
}
