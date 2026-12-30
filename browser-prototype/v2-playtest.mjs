import { V2PlaytestController } from '../browser-dist/v2playtest/V2PlaytestController.js';
import { DEFAULT_BATTLEFIELD } from '../browser-dist/battle/BattlefieldConfig.js';

const canvas = document.getElementById('battle');
const ctx = canvas.getContext('2d');
const slotsLayer = document.getElementById('slots');
const messageEl = document.getElementById('message');
const logEl = document.getElementById('log');
const offersEl = document.getElementById('offers');
const startBtn = document.getElementById('start-wave');
const refreshBtn = document.getElementById('refresh-offers');
const confirmMergeBtn = document.getElementById('confirm-merge');
const cancelMergeBtn = document.getElementById('cancel-merge');
const mergeBox = document.getElementById('merge-box');
const mergeText = document.getElementById('merge-text');
const mergeHint = document.getElementById('merge-hint');
const resultEl = document.getElementById('result');
const resultTitle = document.getElementById('result-title');
const resultData = document.getElementById('result-data');
const restartBtn = document.getElementById('restart');

const TYPE_LABEL = {
    rapid: '连射',
    heavy: '重炮',
    scatter: '散射',
};

const ENEMY_COLOR = {
    normal: '#65d66e',
    fast: '#c084fc',
    tank: '#60a5fa',
    boss: '#fb7185',
};

const ART = {
    rapid: '/assets/resources/textures/towers/tower_basic.png',
    heavy: '/assets/resources/textures/towers/tower_basic.png',
    normal: '/assets/resources/textures/enemies/enemy_normal_green.png',
    fast: '/assets/resources/textures/enemies/enemy_fast_purple.png',
    tank: '/assets/resources/textures/enemies/enemy_tank_blue.png',
    boss: '/assets/resources/textures/enemies/enemy_boss_red.png',
};

const images = new Map();
for (const [key, src] of Object.entries(ART)) {
    const img = new Image();
    img.src = src;
    images.set(key, img);
}

let controller = new V2PlaytestController();
let lastTime = performance.now();
let lastMessage = '';
let offerSignature = '';
const slotElements = new Map();

function addLog(text) {
    const line = document.createElement('div');
    line.textContent = text;
    logEl.prepend(line);
    while (logEl.children.length > 24) {
        logEl.lastElementChild.remove();
    }
}

function ensureSlotElements(snapshot) {
    for (const slot of snapshot.slots) {
        let el = slotElements.get(slot.slotId);
        if (!el) {
            el = document.createElement('button');
            el.type = 'button';
            el.className = 'slot empty';
            el.innerHTML = `
                <img class="slot-art" alt="" />
                <span class="slot-type">空位</span>
                <span class="slot-level"></span>
                <span class="slot-state">点击部署</span>
            `;
            el.addEventListener('click', () => {
                controller.handleSlotClick(slot.slotId);
                render();
            });
            slotsLayer.appendChild(el);
            slotElements.set(slot.slotId, el);
        }
        const left = ((480 + slot.x) / 960) * 100;
        const top = ((320 - slot.y) / 640) * 100;
        el.style.left = `${left}%`;
        el.style.top = `${top}%`;
    }
}

function updateSlots(snapshot) {
    for (const slot of snapshot.slots) {
        const el = slotElements.get(slot.slotId);
        if (!el) continue;

        el.classList.toggle('occupied', slot.occupied);
        el.classList.toggle('empty', !slot.occupied);
        el.classList.toggle('selected', slot.selected);
        el.classList.toggle('mergeable', slot.mergeable && !slot.selected);
        el.classList.toggle('pending', snapshot.pendingDeploymentUid !== null && !slot.occupied);

        const art = el.querySelector('.slot-art');
        const typeEl = el.querySelector('.slot-type');
        const levelEl = el.querySelector('.slot-level');
        const stateEl = el.querySelector('.slot-state');

        if (slot.occupied) {
            art.style.display = 'block';
            art.src = ART[slot.typeId] ?? ART.rapid;
            typeEl.textContent = TYPE_LABEL[slot.typeId] ?? slot.typeId;
            levelEl.textContent = `Lv${slot.level}`;
            if (slot.selected) {
                stateEl.textContent = '已选择';
            } else if (slot.mergeable) {
                stateEl.textContent = '可合成';
            } else {
                stateEl.textContent = slot.hasTarget ? `交战 ${slot.volleyCount}` : '待机';
            }
        } else {
            art.removeAttribute('src');
            art.style.display = 'none';
            typeEl.textContent = snapshot.pendingDeploymentUid ? '部署位' : '空位';
            levelEl.textContent = '';
            stateEl.textContent = snapshot.pendingDeploymentUid ? '点击部署' : '可招募';
        }
    }
}

function renderOffers(snapshot) {
    const signature = JSON.stringify({
        offers: snapshot.offers,
        energy: snapshot.energy,
        pending: snapshot.pendingDeploymentUid,
        phase: snapshot.phase,
    });
    if (signature === offerSignature) return;
    offerSignature = signature;

    offersEl.innerHTML = '';
    if (snapshot.offers.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'hint';
        empty.textContent = snapshot.pendingDeploymentUid
            ? '请先把已招募炮塔部署到空槽。'
            : '当前没有待选选项；点击下方按钮生成下一组。';
        offersEl.appendChild(empty);
        return;
    }

    snapshot.offers.forEach((offer, index) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'offer';
        const disabled = snapshot.pendingDeploymentUid !== null
            || snapshot.energy < offer.cost
            || snapshot.phase === 'won'
            || snapshot.phase === 'lost';
        btn.disabled = disabled;
        btn.innerHTML = `
            <b>${TYPE_LABEL[offer.typeId] ?? offer.typeId} Lv1</b>
            <span>费用 ${offer.cost} 能量${snapshot.energy < offer.cost ? ' · 能量不足' : ''}</span>
        `;
        btn.addEventListener('click', () => {
            controller.chooseOffer(index);
            render();
        });
        offersEl.appendChild(btn);
    });
}

function drawBattle(snapshot) {
    const render = controller.getSimulation().getRenderState();
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const bg = ctx.createLinearGradient(0, 0, 0, canvas.height);
    bg.addColorStop(0, '#17233b');
    bg.addColorStop(1, '#0e1628');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const path = DEFAULT_BATTLEFIELD.enemyPath ?? [];
    if (path.length > 1) {
        ctx.beginPath();
        path.forEach((point, index) => {
            const x = 480 + point.x;
            const y = 320 - point.y;
            if (index === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        });
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = 'rgba(255, 255, 255, .12)';
        ctx.lineWidth = 58;
        ctx.stroke();
        ctx.strokeStyle = 'rgba(120, 154, 210, .28)';
        ctx.lineWidth = 44;
        ctx.stroke();
        ctx.strokeStyle = 'rgba(226, 236, 255, .16)';
        ctx.lineWidth = 2;
        ctx.setLineDash([10, 12]);
        ctx.stroke();
        ctx.setLineDash([]);
    }

    for (const enemy of render.enemies) {
        const x = 480 + enemy.x;
        const y = 320 - enemy.y;
        const size = Math.max(34, enemy.radius * 2.2);
        const img = images.get(enemy.type);
        if (img && img.complete && img.naturalWidth > 0) {
            ctx.drawImage(img, x - size / 2, y - size / 2, size, size);
        } else {
            ctx.beginPath();
            ctx.arc(x, y, enemy.radius, 0, Math.PI * 2);
            ctx.fillStyle = ENEMY_COLOR[enemy.type] ?? '#9ca3af';
            ctx.fill();
        }

        const barW = 44;
        const hpRatio = Math.max(0, enemy.hp / enemy.maxHp);
        ctx.fillStyle = 'rgba(0,0,0,.55)';
        ctx.fillRect(x - barW / 2, y - size / 2 - 11, barW, 5);
        ctx.fillStyle = hpRatio > .45 ? '#57f0a8' : '#ff7b93';
        ctx.fillRect(x - barW / 2, y - size / 2 - 11, barW * hpRatio, 5);
    }

    for (const bullet of render.bullets) {
        const x = 480 + bullet.x;
        const y = 320 - bullet.y;
        ctx.beginPath();
        ctx.arc(x, y, Math.max(3, bullet.radius), 0, Math.PI * 2);
        ctx.fillStyle = bullet.isCrit ? '#ffd166' : '#fff3a3';
        ctx.shadowColor = '#ffd166';
        ctx.shadowBlur = 10;
        ctx.fill();
        ctx.shadowBlur = 0;
    }

    if (snapshot.phase === 'ready') {
        ctx.fillStyle = 'rgba(235,242,255,.72)';
        ctx.font = '700 22px Microsoft YaHei, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('部署炮塔后点击「开始第一波」', 490, 72);
    }
}

function render() {
    const snapshot = controller.getSnapshot();
    ensureSlotElements(snapshot);
    updateSlots(snapshot);
    renderOffers(snapshot);
    drawBattle(snapshot);

    document.getElementById('hud-wave').textContent = `${snapshot.waveIndex}/${snapshot.waveCount}`;
    document.getElementById('hud-life').textContent = `${snapshot.lives}/${snapshot.maxLives}`;
    document.getElementById('hud-energy').textContent = snapshot.energy;
    document.getElementById('hud-kills').textContent = snapshot.kills;
    document.getElementById('hud-leaks').textContent = snapshot.leaks;
    document.getElementById('hud-towers').textContent = `${snapshot.deployedCount}/3`;
    messageEl.textContent = snapshot.message;

    if (snapshot.message !== lastMessage) {
        addLog(snapshot.message);
        lastMessage = snapshot.message;
    }

    startBtn.disabled = !snapshot.canStartNextWave;
    startBtn.textContent = snapshot.canStartNextWave
        ? snapshot.nextWaveLabel || (snapshot.waveIndex === 0 ? '开始第一波' : '开始下一波')
        : (snapshot.phase === 'running' ? '战斗进行中…' : '等待部署或波次清空');

    // 刷新可用性规则统一由控制器快照给出（canRefreshOffers / refreshBlockReason），
    // UI 只负责展示，不在适配层重复业务判断。
    refreshBtn.disabled = !snapshot.canRefreshOffers;
    const refreshBlockText = {
        'has-offers': '已有招募选项',
        'pending-deployment': '请先部署已招募炮塔',
        'slots-full': '部署位已满，请先合成释放空位',
        'insufficient-energy': `能量不足（至少 ${(snapshot.refreshEnergyShortfall ?? 0) + snapshot.energy}）`,
        'ended': '本局已结束',
    };
    refreshBtn.textContent = snapshot.canRefreshOffers
        ? '生成下一组招募选项'
        : (refreshBlockText[snapshot.refreshBlockReason] ?? '无法刷新');

    if (snapshot.mergeConfirm) {
        mergeBox.classList.add('show');
        mergeHint.style.display = 'none';
        mergeText.textContent =
            `${TYPE_LABEL[snapshot.mergeConfirm.typeId]} Lv${snapshot.mergeConfirm.fromLevel} → `
            + `Lv${snapshot.mergeConfirm.toLevel}，消耗 ${snapshot.mergeConfirm.cost} 能量。`
            + `合成后释放一个部署位。`;
        confirmMergeBtn.disabled = !snapshot.canConfirmMerge;
        confirmMergeBtn.textContent = snapshot.canConfirmMerge ? '确认合成' : '能量不足';
    } else {
        mergeBox.classList.remove('show');
        mergeHint.style.display = 'block';
        mergeHint.textContent = snapshot.selectedUid
            ? '已选择第一座炮塔，请点击同类型、同等级炮塔。'
            : '依次点击两个同类型、同等级炮塔。合成费用 10 能量，成功后释放一个部署位。';
    }

    if (snapshot.phase === 'won' || snapshot.phase === 'lost') {
        resultEl.classList.add('show');
        resultTitle.textContent = snapshot.phase === 'won' ? '原型局胜利' : '原型局失败';
        resultTitle.className = `result-title ${snapshot.phase === 'won' ? 'win' : 'lose'}`;
        resultData.innerHTML =
            `波次：${snapshot.waveIndex}/${snapshot.waveCount}<br>`
            + `击杀：${snapshot.kills}　漏怪：${snapshot.leaks}<br>`
            + `剩余生命：${snapshot.lives}　剩余能量：${snapshot.energy}<br>`
            + `已部署炮塔：${snapshot.deployedCount}`;
    } else {
        resultEl.classList.remove('show');
    }
}

startBtn.addEventListener('click', () => {
    controller.startNextWave();
    render();
});

refreshBtn.addEventListener('click', () => {
    controller.generateOffers();
    render();
});

confirmMergeBtn.addEventListener('click', () => {
    controller.confirmMerge();
    render();
});

cancelMergeBtn.addEventListener('click', () => {
    controller.cancelMerge();
    render();
});

restartBtn.addEventListener('click', () => {
    window.location.reload();
});

function loop(now) {
    const dt = Math.min(0.1, (now - lastTime) / 1000);
    lastTime = now;
    controller.update(dt);
    render();
    requestAnimationFrame(loop);
}

render();
requestAnimationFrame(loop);
