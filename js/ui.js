// ========== ui.js ==========
// Весь интерфейс: рендер, обработчики кликов, связка движка и DOM.
// Зависит от: data.js, precompute.js, engine.js, ai.js

"use strict";

// ========== ГЛОБАЛЬНЫЕ UI-СОСТОЯНИЯ ==========
const UI = {
    selectedHandCardId: null,      // карта, выбранная игроком для боя (до подтверждения)
    selectedSquadIds: [],          // карты, выбранные для финальной связки (раунд 6)
    aiThinking: false,             // блокировка кликов, пока ИИ думает
    playerId: 0                    // человек всегда 0, ИИ = 1
};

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

    // подключаем лог движка к логу UI
    window.onEngineLog = (msg) => appendLog(msg);

    // старт
    startNewGame();
});

function startNewGame() {
    UI.selectedHandCardId = null;
    UI.selectedSquadIds = [];
    UI.aiThinking = false;

    // Сброс лога
    document.getElementById('log').innerHTML = '';
    appendLog('🌀 Новая партия!');

    // Старт движка
    setupGame({ playerCount: 2, withAI: true });

    // Скрыть/показать блоки
    document.getElementById('squadZone').style.display = 'none';
    document.getElementById('btnResolveCombat').style.display = 'none';
    document.getElementById('btnNextRound').style.display = 'none';
    document.getElementById('btnConfirmCard').style.display = 'inline-block';

    renderAll();
}

// ========== РЕНДЕР ==========
function renderAll() {
    renderTopBar();
    renderLocations();
    renderSpecial();
    renderCombatSlots();
    renderMarket();
    renderHand();
    renderSquadZone();
    renderButtons();
}

function renderTopBar() {
    document.getElementById('roundDisplay').textContent = G.round;
    const phaseNames = {
        [ROUND.SELECT_CARD]: 'Выбор карты',
        [ROUND.RESOLVE_COMBAT]: 'Бой',
        [ROUND.DRAFT_MARKET]: 'Драфт',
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
        el.innerHTML = `<b>👑 КОРОЛЬ (раунд 5)</b><br>${G.active_king.name}<br><span style="font-size:0.8rem;color:#c4b89a;">${G.active_king.desc}</span>`;
        row.appendChild(el);
    }
    if (G.active_god) {
        const el = document.createElement('div');
        el.className = 'special-card god';
        el.innerHTML = `<b>⚡ БОГ (раунд 6)</b><br>${G.active_god.name}<br><span style="font-size:0.8rem;color:#c4b89a;">${G.active_god.desc}</span>`;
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
            // карта сыграна — показываем рубашкой вверх, если соперник не подтвердил
            const rivalConfirmed = G.players[1 - i].confirmed;
            const open = p.confirmed && (rivalConfirmed || G.phase !== ROUND.SELECT_CARD);
            if (open) {
                cardPlace.innerHTML = '';
                cardPlace.appendChild(createHeroCard(p.playedCard, false, false));
            } else {
                cardPlace.innerHTML = '🂠';
                cardPlace.style.fontSize = '3rem';
            }
        } else {
            cardPlace.innerHTML = '—';
            cardPlace.style.fontSize = '2rem';
        }
    });
}

function renderMarket() {
    const wrap = document.getElementById('marketCards');
    wrap.innerHTML = '';
    document.getElementById('marketCount').textContent = G.market.length;

    const canDraft = G.phase === ROUND.RESOLVE_COMBAT && G.roundOrder[0] === UI.playerId && !UI.aiThinking;

    G.market.forEach((hero, idx) => {
        const card = createHeroCard(hero, canDraft, false);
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
        const card = createHeroCard(hero, canSelect, false);
        if (canSelect) {
            if (UI.selectedHandCardId === hero.id) card.classList.add('selected');
            card.addEventListener('click', () => onHandCardClick(hero.id));
        }
        wrap.appendChild(card);
    });
}

function renderSquadZone() {
    const zone = document.getElementById('squadZone');
    if (G.round !== 6) {
        zone.style.display = 'none';
        return;
    }
    zone.style.display = 'block';

    const wrap = document.getElementById('squadCards');
    wrap.innerHTML = '';

    const p = G.players[UI.playerId];

    // Уже подтверждённая связка
    if (p.final_squad.length > 0) {
        p.final_squad.forEach(hero => {
            wrap.appendChild(createHeroCard(hero, false, true));
        });
        document.getElementById('btnBuildSquad').disabled = true;
    } else {
        // Выбор карт из руки
        p.hand.forEach(hero => {
            const card = createHeroCard(hero, true, false);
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

    // Показать/скрыть кнопки в зависимости от фазы
    btnConfirm.style.display = 'none';
    btnResolve.style.display = 'none';
    btnNext.style.display = 'none';

    const p = G.players[UI.playerId];

    if (G.phase === ROUND.SELECT_CARD) {
        if (!p.confirmed) {
            btnConfirm.style.display = 'inline-block';
            btnConfirm.disabled = UI.selectedHandCardId === null;
        } else {
            btnConfirm.style.display = 'inline-block';
            btnConfirm.disabled = true;
            btnConfirm.textContent = '✅ ВЫБРАНО';
        }
    }
    if (G.phase === ROUND.RESOLVE_COMBAT && G.roundOrder.length === 0) {
        btnResolve.style.display = 'inline-block';
        btnResolve.textContent = '🌀 ЗАВЕРШИТЬ РАУНД';
    }
    if (G.phase === ROUND.DRAFT_MARKET) {
        btnNext.style.display = 'inline-block';
    }
}

// ========== ФАБРИКА КАРТОЧКИ ==========
function createHeroCard(hero, clickable, compact) {
    const card = document.createElement('div');
    card.className = 'hero-card';

    const stat = G.active_reflection ? baseStatByReflection(hero) : hero.power;

    let ranksHtml = '';
    if (hero.ranks) {
        ['hp', 'arm', 'dmg', 'gold'].forEach(s => {
            (hero.ranks[s] || []).forEach(r => {
                ranksHtml += `<span class="rank-badge ${r.cls} ${r.rank === 1 ? 'top1' : ''}">${r.icon}</span>`;
            });
        });
    }

    card.innerHTML = `
        <div class="hc-name" title="${hero.name}">${hero.name}</div>
        <div class="hc-tags">${hero.iconRace} ${hero.race} · ${hero.iconProf} ${hero.prof}</div>
        <div class="hc-tags">${hero.iconSaga} ${hero.saga}</div>
        <div class="hc-stats">
            <div class="hc-stat"><span>❤️</span><span class="hc-stat-value">${hero.hp}</span></div>
            <div class="hc-stat"><span>🛡️</span><span class="hc-stat-value">${hero.arm}</span></div>
            <div class="hc-stat"><span>⚔️</span><span class="hc-stat-value">${hero.dmg}</span></div>
            <div class="hc-stat"><span>💰</span><span class="hc-stat-value">${hero.gold}</span></div>
        </div>
        <div class="hc-ranks">${ranksHtml}</div>
        ${compact ? '' : `<div style="margin-top:6px;font-size:0.75rem;color:#ffd700;font-weight:bold;">${G.active_reflection.icon} ${stat}</div>`}
    `;
    return card;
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
    if (G.roundOrder.length > 0) {
        // драфт не завершён
        if (G.roundOrder[0] === UI.playerId) {
            appendLog('⚠️ Сначала выберите карту с рынка');
        }
        return;
    }
    try {
        cleanup();
        // Автовскрытие Короля уже в cleanup
        if (G.round === 5) {
            appendLog('👑 Раунд 5: Король вскрыт.');
        }
        renderAll();
        if (G.round === 6) {
            // начался финал
            appendLog('🛡️ Раунд 6: соберите финальную связку.');
        }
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
    if (p.final_squad.length > 0) return; // уже собрана
    const idx = UI.selectedSquadIds.indexOf(heroId);
    if (idx === -1) {
        UI.selectedSquadIds.push(heroId);
    } else {
        UI.selectedSquadIds.splice(idx, 1);
    }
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
        // после вскрытия финала — финальный расчёт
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

// ========== ИИ-АВТОМАТИКА ==========
function checkAI() {
    if (UI.aiThinking) return;
    if (!G.players[1].isAI) return;

    const ai = G.players[1];
    const aiTurn =
        (G.phase === ROUND.SELECT_CARD && !ai.confirmed) ||
        (G.phase === ROUND.RESOLVE_COMBAT && G.roundOrder[0] === ai.id) ||
        (G.phase === ROUND.BUILD_SQUAD && ai.final_squad.length === 0) ||
        (G.phase === ROUND.REVEAL_FINAL && G.active_god &&
            ['eidos', 'oracle'].includes(G.active_god.id) &&
            !UI._aiFinalDone);

    if (!aiTurn) {
        // Проверим, нужно ли резолвить бой, если все подтвердили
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
                    // Если ИИ — первое место в драфте, ему нужно сходить
                    checkAI();
                } catch (e) {
                    appendLog('❌ ' + e.message);
                }
            }, 400);
        }
        // Проверим, нужно ли завершить драфт
        if (G.phase === ROUND.DRAFT_MARKET) {
            // Ждём, пока пользователь нажмёт «Следующий раунд»
        }
        return;
    }

    UI.aiThinking = true;
    appendLog('🤖 ИИ думает...');
    setTimeout(() => {
        try {
            const result = aiTakeTurn(ai.id);
            if (result.ok) {
                renderAll();
            }
        } catch (e) {
            appendLog('❌ ИИ: ' + e.message);
        } finally {
            UI.aiThinking = false;
            // Рекурсивно проверяем следующее действие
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
