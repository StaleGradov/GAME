// ========== ui.js (полный, релиз v3) ==========
// Две зоны руки (hand + reserve), drag-and-drop, прогноз финала, подсветка активных статов.
// Зависит от: data.js, precompute.js, engine.js, ai.js

"use strict";

const UI = {
    selectedHandCardId: null,
    selectedSquadIds: [],
    aiThinking: false,
    playerId: 0
};

// Drag-and-drop состояние
let _draggedCard = null;
let _draggedFrom = null;

// ========== ИНИЦИАЛИЗАЦИЯ ==========
window.addEventListener('DOMContentLoaded', () => {
    document.getElementById('btnNewGame').addEventListener('click', () => {
        if (confirm('Начать новую партию? Текущий прогресс будет потерян.')) {
            startNewGame();
        }
    });
    document.getElementById('btnConfirmCard').addEventListener('click', onConfirmCard);
    document.getElementById('btnResolveCombat').addEventListener('click', onResolveCombat);
    document.getElementById('btnNextRound').addEventListener('click', onNextRound);
    document.getElementById('btnBuildSquad').addEventListener('click', onBuildSquad);
    document.getElementById('btnClearSquad').addEventListener('click', onClearSquad);
    document.getElementById('btnRevealFinal').addEventListener('click', onRevealFinal);
    document.getElementById('modalClose').addEventListener('click', closeModal);

    window.onEngineLog = (msg) => appendLog(msg);

    // Drag-and-drop: обработчики на зонах
    const handZone = document.getElementById('handZone');
    const reserveZone = document.getElementById('reserveZone');
    [handZone, reserveZone].forEach(z => {
        z.addEventListener('dragover', (e) => {
            e.preventDefault();
            z.classList.add('drag-over');
        });
        z.addEventListener('dragleave', () => {
            z.classList.remove('drag-over');
        });
        z.addEventListener('drop', onDropCard);
    });

    startNewGame();
});

function startNewGame() {
    UI.selectedHandCardId = null;
    UI.selectedSquadIds = [];
    UI.aiThinking = false;

    document.getElementById('log').innerHTML = '';
    appendLog('🌀 Новая партия!');

    setupGame({ playerCount: 2, withAI: true });

    document.getElementById('squadZone').style.display = 'none';
    renderAll();
    checkAI();
}

// ========== РЕНДЕР ==========
function renderAll() {
    renderTopBar();
    renderLocations();
    renderSpecial();
    renderCombatSlots();
    renderMarket();
    renderHand();
    renderReserve();
    renderSquadZone();
    renderButtons();
}

function renderTopBar() {
    document.getElementById('roundDisplay').textContent = G.round;
    const phaseNames = {
        [ROUND.SELECT_CARD]: 'Выбор карты',
        [ROUND.RESOLVE_COMBAT]: 'Бой и драфт',
        [ROUND.DRAFT_MARKET]: 'Конец раунда',
        [ROUND.REVEAL_KING]: 'Вскрытие Короля',
        [ROUND.BUILD_SQUAD]: 'Сборка связки',
        [ROUND.REVEAL_FINAL]: 'Вскрытие финала',
        [ROUND.DONE]: 'Партия завершена'
    };
    document.getElementById('phaseIndicator').textContent = phaseNames[G.phase] || G.phase;

    const p0 = G.players[0];
    const p1 = G.players[1];
    document.getElementById('statsIndicator').textContent =
        `Вы: ${p0.rounds_won}🏆 | ИИ: ${p1.rounds_won}🏆 | Колода: ${G.heroDeck.length}`;
}

function renderLocations() {
    const row = document.getElementById('locationsRow');
    row.innerHTML = '';

    const items = [
        { icon: G.active_reflection.icon, type: 'Отражение', name: G.active_reflection.name, desc: G.active_reflection.desc },
        { icon: G.active_race.icon,       type: 'Раса',      name: G.active_race.name,       desc: G.active_race.desc },
        { icon: G.active_prof.icon,       type: 'Профессия', name: G.active_prof.name,       desc: G.active_prof.desc },
        { icon: G.active_saga.icon,       type: 'Сага',      name: G.active_saga.name,       desc: G.active_saga.desc }
    ];

    items.forEach(it => {
        const el = document.createElement('div');
        el.className = 'location-card';
        el.innerHTML = `
            <span class="loc-icon">${it.icon}</span>
            <span class="loc-type">${it.type}</span>
            <div class="loc-name">${it.name}</div>
            <div class="loc-desc">${it.desc}</div>
        `;
        row.appendChild(el);
    });
}

function renderSpecial() {
    const row = document.getElementById('specialRow');
    row.innerHTML = '';

    if (G.active_king) {
        const el = document.createElement('div');
        el.className = 'special-card';
        el.innerHTML = `<b>👑 КОРОЛЬ (раунд 5)</b><br>${G.active_king.name}<br><span style="font-size:0.85rem;color:#c4b89a;">${G.active_king.desc}</span>`;
        row.appendChild(el);
    }
    if (G.active_god) {
        const el = document.createElement('div');
        el.className = 'special-card god';
        el.innerHTML = `<b>⚡ БОГ (раунд 6)</b><br>${G.active_god.name}<br><span style="font-size:0.85rem;color:#c4b89a;">${G.active_god.desc}</span>`;
        row.appendChild(el);
    }
}

function renderCombatSlots() {
    [0, 1].forEach(i => {
        const slot = document.getElementById(`combatSlot${i}`);
        const cardPlace = slot.querySelector('.combat-card-placeholder');
        const p = G.players[i];
        cardPlace.innerHTML = '';
        cardPlace.className = 'combat-card-placeholder';

        if (p.playedCard) {
            const rivalConfirmed = G.players[1 - i].confirmed;
            const open = p.confirmed && (rivalConfirmed || G.phase !== ROUND.SELECT_CARD);
            if (open) {
                cardPlace.appendChild(createHeroCard(p.playedCard, null, 'combat'));
            } else {
                cardPlace.innerHTML = '🂠';
                cardPlace.style.fontSize = '5rem';
            }
        } else {
            cardPlace.innerHTML = '—';
            cardPlace.style.fontSize = '3rem';
        }
    });
}

function renderMarket() {
    const wrap = document.getElementById('marketCards');
    wrap.innerHTML = '';
    document.getElementById('marketCount').textContent = G.market.length;

    const canDraft = G.phase === ROUND.RESOLVE_COMBAT && G.roundOrder[0] === UI.playerId && !UI.aiThinking;
    const hand = G.players[UI.playerId].hand;

    G.market.forEach((hero, idx) => {
        const card = createHeroCard(hero, hand, 'market');
        if (canDraft) {
            card.classList.add('in-market');
            card.addEventListener('click', () => onDraftClick(idx));
        }
        wrap.appendChild(card);
    });
}

function renderHand() {
    const wrap = document.getElementById('handCards');
    wrap.innerHTML = '';
    const p = G.players[UI.playerId];
    document.getElementById('handCount').textContent = p.hand.length;

    const canSelect = G.phase === ROUND.SELECT_CARD && !p.confirmed && !UI.aiThinking;

    p.hand.forEach(hero => {
        const card = createHeroCard(hero, p.hand, 'hand');
        card.draggable = true;
        card.addEventListener('dragstart', (e) => onCardDragStart(e, hero, 'hand'));
        if (canSelect) {
            card.style.cursor = 'pointer';
            if (UI.selectedHandCardId === hero.id) card.classList.add('selected');
            card.addEventListener('click', () => onHandCardClick(hero.id));
        }
        wrap.appendChild(card);
    });
}

function renderReserve() {
    const wrap = document.getElementById('reserveCards');
    if (!wrap) return;
    wrap.innerHTML = '';
    const p = G.players[UI.playerId];
    document.getElementById('reserveCount').textContent = p.reserve.length;

    const canEdit = G.phase !== ROUND.DONE;

    p.reserve.forEach(hero => {
        const card = createHeroCard(hero, p.reserve, 'reserve');
        if (canEdit) {
            card.draggable = true;
            card.addEventListener('dragstart', (e) => onCardDragStart(e, hero, 'reserve'));
        }
        wrap.appendChild(card);
    });
}

function renderSquadZone() {
    const zone = document.getElementById('squadZone');
    if (G.round !== 6) { zone.style.display = 'none'; return; }
    zone.style.display = 'block';

    const wrap = document.getElementById('squadCards');
    wrap.innerHTML = '';
    const p = G.players[UI.playerId];

    if (p.final_squad.length > 0) {
        p.final_squad.forEach(hero => wrap.appendChild(createHeroCard(hero, null, 'squad')));
        document.getElementById('btnBuildSquad').disabled = true;
    } else {
        // Показываем карты из руки + резерва
        const all = [...p.hand, ...p.reserve];
        all.forEach(hero => {
            const card = createHeroCard(hero, all, 'squad-pick');
            card.style.cursor = 'pointer';
            if (UI.selectedSquadIds.includes(hero.id)) card.classList.add('selected');
            card.addEventListener('click', () => onSquadCardClick(hero.id));
            wrap.appendChild(card);
        });
        document.getElementById('btnBuildSquad').disabled = UI.selectedSquadIds.length === 0;
    }
}

function renderButtons() {
    const btnConfirm = document.getElementById('btnConfirmCard');
    const btnResolve = document.getElementById('btnResolveCombat');
    const btnNext = document.getElementById('btnNextRound');

    btnConfirm.style.display = 'none';
    btnResolve.style.display = 'none';
    btnNext.style.display = 'none';

    const p = G.players[UI.playerId];

    if (G.phase === ROUND.SELECT_CARD && !p.confirmed) {
        btnConfirm.style.display = 'inline-block';
        btnConfirm.disabled = UI.selectedHandCardId === null;
        btnConfirm.textContent = '✅ ПОДТВЕРДИТЬ ВЫБОР';
    }
    if (G.phase === ROUND.RESOLVE_COMBAT && G.roundOrder.length === 0) {
        btnResolve.style.display = 'inline-block';
        btnResolve.textContent = '🌀 ЗАВЕРШИТЬ РАУНД';
    }
    if (G.phase === ROUND.DRAFT_MARKET) {
        btnNext.style.display = 'inline-block';
    }
}

// ========== ПРОГНОЗ ВКЛАДА В ФИНАЛЕ ==========
function estimateFinalContribution(hero) {
    let stat = baseStatByReflection(hero);

    if (hero.saga === 'Колодец с золотом') stat = Math.max(stat, hero.gold);
    if (hero.saga === 'Питомцы') {
        const m = Math.min(hero.hp, hero.arm, hero.dmg, hero.gold);
        stat += 2 * m;
    }
    if (hero.saga === 'Вулканор') stat += 20;

    let bonus = 0;

    if (G.active_race && hero.race === G.active_race.name) {
        switch (G.active_race.id) {
            case 'elf':       bonus += 15; break;
            case 'dwarf':     bonus += 3 * hero.arm; break;
            case 'human':     bonus += 3 * (hero.stars_power + hero.stars_wealth); break;
            case 'orc':       bonus += 5; break;
            case 'laitar': {
                const cb = countBadges(hero);
                bonus += 5 * cb.small + 10 * cb.crowns;
                break;
            }
            case 'halfling':  if (countBadges(hero).total === 0) bonus += 25; break;
            case 'dragon':    bonus += 40; break;
        }
    }

    if (G.active_prof && hero.prof === G.active_prof.name) {
        switch (G.active_prof.id) {
            case 'warrior':   bonus += 20; break;
            case 'fist':      if (hero.gold < 20) bonus += 25; break;
            case 'healer':    bonus += hero.hp; break;
            case 'smith':     bonus += 2 * hero.arm; break;
            case 'trader':    bonus += Math.ceil(hero.gold / 2); break;
            case 'seeker':
                if (hero.hp >= 10 && hero.arm >= 10 && hero.dmg >= 10 && hero.gold >= 10) bonus += 30;
                break;
        }
    }

    if (G.active_saga && hero.saga === G.active_saga.name) {
        switch (G.active_saga.id) {
            case 'vampire':   if (hero.gold >= 60) bonus += 15; break;
            case 'dragonEgg': if (hero.race === 'Дракон') bonus += 30; break;
            case 'sun':       bonus += 20; break;
            case 'amulet':    bonus += 20; break;
            case 'sky':       bonus += 5 * hero.stars_power; break;
        }
    }

    return { stat, bonus, total: stat + bonus };
}

// ========== КАРТОЧКА ГЕРОЯ ==========
function createHeroCard(hero, handContext, zone) {
    const card = document.createElement('div');
    card.className = 'hero-card';

    const maxHp = 150, maxArm = 60, maxDmg = 70, maxGold = 120;

    // Подсветка тегов (совпадение с другими картами в контексте)
    let raceMatch = false, profMatch = false, sagaMatch = false;
    if (handContext) {
        raceMatch = handContext.some(h => h.id !== hero.id && h.race === hero.race);
        profMatch = handContext.some(h => h.id !== hero.id && h.prof === hero.prof);
        sagaMatch = handContext.some(h => h.id !== hero.id && h.saga === hero.saga);
    }

    // Подсветка тегов, совпадающих с активными локациями
    const raceActive = G.active_race && hero.race === G.active_race.name;
    const profActive = G.active_prof && hero.prof === G.active_prof.name;
    const sagaActive = G.active_saga && hero.saga === G.active_saga.name;

    const raceClass = [raceMatch ? 'tag-matched' : '', raceActive ? 'tag-active' : ''].filter(Boolean).join(' ');
    const profClass = [profMatch ? 'tag-matched' : '', profActive ? 'tag-active' : ''].filter(Boolean).join(' ');
    const sagaClass = [sagaMatch ? 'tag-matched' : '', sagaActive ? 'tag-active' : ''].filter(Boolean).join(' ');

    // Подсветка активных статов
    const refl = G.active_reflection ? G.active_reflection.id : null;
    const isHp   = refl === 'hp'   || refl === 'stamina' || refl === 'power' || refl === 'absolute';
    const isArm  = refl === 'arm'  || refl === 'stamina' || refl === 'power' || refl === 'absolute';
    const isDmg  = refl === 'dmg'  || refl === 'power'   || refl === 'absolute';
    const isGold = refl === 'gold' || refl === 'absolute';

    const getRanks = (stat) => {
        if (!hero.ranks || !hero.ranks[stat]) return '';
        return hero.ranks[stat].map(r =>
            `<span class="rank-badge ${r.cls} ${r.rank === 1 ? 'top1' : ''}" title="${stat} #${r.rank}">${r.icon}#${r.rank}</span>`
        ).join('');
    };

    const stat = G.active_reflection ? baseStatByReflection(hero) : hero.power;

    const starsPower = Array.from({length: 5}, (_, i) =>
        `<span class="star ${i < (hero.stars_power || 0) ? 'active' : ''}">★</span>`
    ).join('');
    const starsWealth = Array.from({length: 5}, (_, i) =>
        `<span class="star wealth ${i < (hero.stars_wealth || 0) ? 'active' : ''}">💰</span>`
    ).join('');

    // Прогноз для резерва
    let reserveEstimate = '';
    if (zone === 'reserve') {
        const est = estimateFinalContribution(hero);
        reserveEstimate = `<div class="reserve-estimate" title="Прогноз вклада в финале: ${est.stat} base + ${est.bonus} бонус">~${est.total}<span class="reserve-bonus">(+${est.bonus})</span></div>`;
    }

    card.innerHTML = `
        <div class="hero-portrait">
            <img src="${hero.imageFile}" alt="${hero.name}"
                 onerror="this.style.display='none'; this.parentElement.classList.add('img-fallback');">
            <div class="img-emoji">${hero.iconRace}</div>
            <div class="stars-row">
                <div class="stars-combat">${starsPower}</div>
                <div class="stars-divider">|</div>
                <div class="stars-wealth">${starsWealth}</div>
            </div>
        </div>
        <div class="hero-info">
            <div class="hero-name" title="${hero.name}">${hero.name}</div>
            <div class="hero-icons-row">
                <div class="hero-icon ${raceClass}" title="Раса">${hero.iconRace} ${hero.race}</div>
                <div class="hero-icon ${profClass}" title="Профессия">${hero.iconProf} ${hero.prof}</div>
                <div class="hero-icon ${sagaClass}" title="Сага">${hero.iconSaga} ${hero.saga}</div>
            </div>
            <div class="hero-power-badge">
                <span class="power-value">${G.active_reflection.icon} ${stat}</span>
            </div>
            ${reserveEstimate}
            <div class="stats-container">
                <div class="stat-row">
                    <div class="label-group ${isHp ? 'stat-highlight' : ''}">
                        <span class="stat-label">❤️ Здоровье</span>
                        <div class="stat-right">
                            <span class="stat-value">${hero.hp}</span>
                            <div class="stat-ranks">${getRanks('hp')}</div>
                        </div>
                    </div>
                    <div class="bar-bg"><div class="bar-fill hp-bar" style="width:${Math.min(100, hero.hp / maxHp * 100)}%"></div></div>
                </div>
                <div class="stat-row">
                    <div class="label-group ${isArm ? 'stat-highlight' : ''}">
                        <span class="stat-label">🛡️ Броня</span>
                        <div class="stat-right">
                            <span class="stat-value">${hero.arm}</span>
                            <div class="stat-ranks">${getRanks('arm')}</div>
                        </div>
                    </div>
                    <div class="bar-bg"><div class="bar-fill armor-bar" style="width:${Math.min(100, hero.arm / maxArm * 100)}%"></div></div>
                </div>
                <div class="stat-row">
                    <div class="label-group ${isDmg ? 'stat-highlight' : ''}">
                        <span class="stat-label">⚔️ Урон</span>
                        <div class="stat-right">
                            <span class="stat-value">${hero.dmg}</span>
                            <div class="stat-ranks">${getRanks('dmg')}</div>
                        </div>
                    </div>
                    <div class="bar-bg"><div class="bar-fill dmg-bar" style="width:${Math.min(100, hero.dmg / maxDmg * 100)}%"></div></div>
                </div>
                <div class="stat-row">
                    <div class="label-group ${isGold ? 'stat-highlight' : ''}">
                        <span class="stat-label">💰 Золото</span>
                        <div class="stat-right">
                            <span class="stat-value">${hero.gold}</span>
                            <div class="stat-ranks">${getRanks('gold')}</div>
                        </div>
                    </div>
                    <div class="bar-bg"><div class="bar-fill gold-bar" style="width:${Math.min(100, hero.gold / maxGold * 100)}%"></div></div>
                </div>
            </div>
        </div>
    `;
    return card;
}

// ========== DRAG-AND-DROP ==========
function onCardDragStart(e, card, from) {
    _draggedCard = card;
    _draggedFrom = from;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', card.id);
    e.currentTarget.classList.add('dragging');
}

function onDropCard(e) {
    e.preventDefault();
    const zone = e.currentTarget;
    zone.classList.remove('drag-over');

    // очищаем dragging у всех
    document.querySelectorAll('.hero-card.dragging').forEach(c => c.classList.remove('dragging'));

    if (!_draggedCard) return;

    const targetIsReserve = zone.id === 'reserveZone';
    const targetIsHand = zone.id === 'handZone';

    try {
        if (targetIsReserve && _draggedFrom === 'hand') {
            moveCardToReserve(UI.playerId, _draggedCard.id);
        } else if (targetIsHand && _draggedFrom === 'reserve') {
            moveCardToHand(UI.playerId, _draggedCard.id);
        }
    } catch (err) {
        appendLog('❌ ' + err.message);
    } finally {
        _draggedCard = null;
        _draggedFrom = null;
        renderHand();
        renderReserve();
        renderSquadZone();
    }
}

// ========== ОБРАБОТЧИКИ ==========
function onHandCardClick(heroId) {
    if (G.phase !== ROUND.SELECT_CARD) return;
    const p = G.players[UI.playerId];
    if (p.confirmed) return;
    UI.selectedHandCardId = (UI.selectedHandCardId === heroId) ? null : heroId;
    renderHand();
    renderButtons();
}

function onConfirmCard() {
    if (G.phase !== ROUND.SELECT_CARD || !UI.selectedHandCardId) return;
    try {
        selectCard(UI.playerId, UI.selectedHandCardId);
        UI.selectedHandCardId = null;
        renderAll();
        checkAI();
    } catch (e) {
        appendLog('❌ ' + e.message);
    }
}

function onDraftClick(marketIdx) {
    try {
        draftMarketCard(UI.playerId, marketIdx);
        renderAll();
        checkAI();
    } catch (e) {
        appendLog('❌ ' + e.message);
    }
}

function onResolveCombat() {
    try {
        cleanup();
        renderAll();
        checkAI();
    } catch (e) {
        appendLog('❌ ' + e.message);
    }
}

function onNextRound() {
    try {
        cleanup();
        renderAll();
        checkAI();
    } catch (e) {
        appendLog('❌ ' + e.message);
    }
}

function onSquadCardClick(heroId) {
    const p = G.players[UI.playerId];
    if (p.final_squad.length > 0) return;
    const idx = UI.selectedSquadIds.indexOf(heroId);
    if (idx === -1) UI.selectedSquadIds.push(heroId);
    else UI.selectedSquadIds.splice(idx, 1);
    renderSquadZone();
}

function onClearSquad() {
    UI.selectedSquadIds = [];
    renderSquadZone();
}

function onBuildSquad() {
    if (UI.selectedSquadIds.length === 0) return;
    try {
        setFinalSquad(UI.playerId, UI.selectedSquadIds);
        UI.selectedSquadIds = [];
        renderAll();
        checkAI();
    } catch (e) {
        appendLog('❌ ' + e.message);
    }
}

function onRevealFinal() {
    try {
        revealFinal();
        renderAll();
        checkAI();
        setTimeout(() => {
            try {
                const { scores, winner } = runFinalPhase();
                renderAll();
                showFinalResults(scores, winner);
            } catch (e) {
                appendLog('❌ ' + e.message);
            }
        }, 600);
    } catch (e) {
        appendLog('❌ ' + e.message);
    }
}

// ========== ИИ ==========
function checkAI() {
    if (UI.aiThinking) return;
    if (!G.players[1].isAI) return;

    const ai = G.players[1];
    const aiTurn =
        (G.phase === ROUND.SELECT_CARD && !ai.confirmed) ||
        (G.phase === ROUND.RESOLVE_COMBAT && G.roundOrder[0] === ai.id) ||
        (G.phase === ROUND.BUILD_SQUAD && ai.final_squad.length === 0);

    if (!aiTurn) {
        if (G.phase === ROUND.SELECT_CARD && G.players.every(p => p.confirmed)) {
            setTimeout(() => {
                try {
                    if (G.round === 5) {
                        resolveCombatRound5();
                        applyKingBeforeDraft();
                    } else {
                        resolveCombat();
                    }
                    renderAll();
                    checkAI();
                } catch (e) {
                    appendLog('❌ ' + e.message);
                }
            }, 400);
        }
        return;
    }

    UI.aiThinking = true;
    appendLog('🤖 ИИ думает...');
    setTimeout(() => {
        try {
            const result = aiTakeTurn(ai.id);
            if (result.ok) renderAll();
        } catch (e) {
            appendLog('❌ ИИ: ' + e.message);
        } finally {
            UI.aiThinking = false;
            renderAll();
            setTimeout(checkAI, 300);
        }
    }, 700);
}

// ========== МОДАЛКИ ==========
function openModal(title, bodyHtml) {
    document.getElementById('modalTitle').textContent = title;
    document.getElementById('modalBody').innerHTML = bodyHtml;
    document.getElementById('modal').style.display = 'flex';
}

function closeModal() {
    document.getElementById('modal').style.display = 'none';
}

function showFinalResults(scores, winner) {
    let html = '';
    scores.forEach(s => {
        const player = G.players[s.playerId];
        const isWinner = winner && winner.playerId === s.playerId;
        html += `
            <div class="result-block">
                <h3>${isWinner ? '🏆 ' : ''}Игрок ${s.playerId + 1} ${player.isAI ? '(ИИ)' : ''}</h3>
                <div class="score-line"><span>Связка:</span><span>${s.squad.map(c => c.name).join(', ')}</span></div>
                <div class="score-line"><span>Базовая сумма:</span><span>${s.squadBaseTotal}</span></div>
                <div class="score-line"><span>Бонус расы:</span><span>+${s.raceBonus}</span></div>
                <div class="score-line"><span>Бонус профессии:</span><span>+${s.profBonus}</span></div>
                <div class="score-line"><span>Бонус саги:</span><span>+${s.sagaBonus}</span></div>
                <div class="score-line"><span>Бонус Бога:</span><span>+${s.godBonus}</span></div>
                <div class="score-line total"><span>ИТОГ:</span><span>${s.final_score}</span></div>
            </div>
        `;
    });
    if (winner) {
        html = `<div class="winner-banner">🏆 ПОБЕДИТЕЛЬ: Игрок ${winner.playerId + 1}${G.players[winner.playerId].isAI ? ' (ИИ)' : ''} 🏆</div>` + html;
    } else {
        html = `<div class="winner-banner">Никто не победил</div>` + html;
    }
    openModal('Результаты партии', html);
    appendLog('🏁 Партия завершена!');
}

// ========== ЛОГ ==========
function appendLog(msg) {
    const log = document.getElementById('log');
    if (!log) return;
    const p = document.createElement('div');
    p.innerHTML = msg;
    log.appendChild(p);
    log.scrollTop = log.scrollHeight;
}
