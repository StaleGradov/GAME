// ========== ai.js ==========
// Искусственный интеллект для партии против ПК.
// Зависит от: data.js, precompute.js, engine.js

"use strict";

// =============================================================
// УТИЛИТЫ
// =============================================================

function _aiStatFor(card) {
    // В 5-м раунде учитываем Короля, в остальных — обычное Отражение
    if (G.round === 5 && G.active_king) {
        return kingBaseStat(card, G.active_reflection.id);
    }
    return baseStatByReflection(card);
}

function _aiGroupCards(cards) {
    // Возвращает { byRace, byProf, bySaga } — { [key]: [cards] }
    const byRace = {}, byProf = {}, bySaga = {};
    cards.forEach(c => {
        (byRace[c.race] ||= []).push(c);
        (byProf[c.prof] ||= []).push(c);
        (bySaga[c.saga] ||= []).push(c);
    });
    return { byRace, byProf, bySaga };
}

function _aiPickBestCard(hand, mode = 'max') {
    if (hand.length === 0) return null;
    const scored = hand.map(c => ({ card: c, stat: _aiStatFor(c) }));
    scored.sort((a, b) => mode === 'max' ? b.stat - a.stat : a.stat - b.stat);
    return scored[0].card;
}

// =============================================================
// РАУНДЫ 1–4: ВЫБОР КАРТЫ В БОЙ
// =============================================================

function aiSelectCombatCard(playerId) {
    const p = getPlayer(playerId);
    if (!p || p.hand.length === 0) return null;

    // Барли инвертирует смысл — берём минимальную
    const invert = G.active_king && G.active_king.id === 'barley';
    // Игнисар: карты со значками обнуляются — лучше взять без значков
    const isIgnisar = G.active_king && G.active_king.id === 'ignisar';

    let pool = p.hand;

    if (isIgnisar) {
        const noBadges = pool.filter(c => {
            return !['hp', 'arm', 'dmg', 'gold'].some(s =>
                (c.ranks[s] || []).length > 0
            );
        });
        if (noBadges.length > 0) pool = noBadges;
    }

    const pick = _aiPickBestCard(pool, invert ? 'min' : 'max');
    if (!pick) return null;

    selectCard(playerId, pick.id);
    return pick;
}

// =============================================================
// ДРАФТ С РЫНКА
// =============================================================

function aiDraftMarketCard(playerId) {
    if (G.phase !== ROUND.RESOLVE_COMBAT) return null;
    if (G.market.length === 0) return null;

    const p = getPlayer(playerId);

    // Приоритеты:
    // 1) если есть карта, которая усилит самую многочисленную группу в руке — берём её
    // 2) иначе — карта с максимальным base_stat
    const groups = _aiGroupCards(p.hand);
    const groupSize = (obj) => Object.values(obj).map(arr => arr.length).sort((a, b) => b - a)[0] || 0;

    let bestIdx = 0;
    let bestScore = -Infinity;

    G.market.forEach((card, idx) => {
        // Насколько карта сочетается с рукой
        let synergy = 0;
        synergy += (groups.byRace[card.race] || []).length * 2;
        synergy += (groups.byProf[card.prof] || []).length * 2;
        synergy += (groups.bySaga[card.saga] || []).length * 2;

        const rawStat = _aiStatFor(card);
        const score = synergy * 10 + rawStat;
        if (score > bestScore) {
            bestScore = score;
            bestIdx = idx;
        }
    });

    return draftMarketCard(playerId, bestIdx);
}

// =============================================================
// РАУНД 6: СБОРКА ФИНАЛЬНОЙ СВЯЗКИ
// =============================================================

function aiBuildFinalSquad(playerId) {
    const p = getPlayer(playerId);
    if (!p || p.hand.length === 0) throw new Error('ИИ: пустая рука');

    // Собираем лучшую связку по каждой стратегии, выбираем лучшую по сумме base_stat
    const candidates = [];

    // 1) по расе
    const byRace = _aiGroupCards(p.hand).byRace;
    Object.values(byRace).forEach(cards => {
        const take = cards.slice(0, 6);
        if (validateSquad(take, G.active_saga)) {
            candidates.push(take);
        }
    });

    // 2) по профессии
    const byProf = _aiGroupCards(p.hand).byProf;
    Object.values(byProf).forEach(cards => {
        const take = cards.slice(0, 6);
        if (validateSquad(take, G.active_saga)) {
            candidates.push(take);
        }
    });

    // 3) по саге
    const bySaga = _aiGroupCards(p.hand).bySaga;
    Object.values(bySaga).forEach(cards => {
        const take = cards.slice(0, 6);
        if (validateSquad(take, G.active_saga)) {
            candidates.push(take);
        }
    });

    // 4) Исключение «Амулет»: все карты с 👑
    if (G.active_saga && G.active_saga.name === 'Амулет') {
        const crowns = p.hand.filter(c => hasCrown(c)).slice(0, 6);
        if (crowns.length >= 1 && validateSquad(crowns, G.active_saga)) {
            candidates.push(crowns);
        }
    }

    // 5) Одна карта — всегда валидна
    candidates.push([_aiPickBestCard(p.hand, 'max')]);

    if (candidates.length === 0) {
        // Запасной вариант: первая карта
        const fallback = [p.hand[0]];
        setFinalSquad(playerId, fallback.map(c => c.id));
        return fallback;
    }

    // Выбираем кандидата с максимальной суммой base_stat
    const scored = candidates.map(squad => ({
        squad,
        score: squad.reduce((a, c) => a + baseStatByReflection(c), 0)
    }));
    scored.sort((a, b) => b.score - a.score);

    const best = scored[0].squad;
    setFinalSquad(playerId, best.map(c => c.id));
    return best;
}

// =============================================================
// ЭФФЕКТЫ БОГОВ (для ИИ)
// =============================================================

function aiApplyEidos(playerId) {
    if (!G.active_god || G.active_god.id !== 'eidos') return;
    const p = getPlayer(playerId);

    // Жадно набираем карты с уникальными race/prof/saga, максимизируя base_stat
    const picked = [];
    const usedRace = new Set(), usedProf = new Set(), usedSaga = new Set();

    const sorted = [...p.hand].sort((a, b) => _aiStatFor(b) - _aiStatFor(a));
    for (const c of sorted) {
        if (picked.length >= 5) break;
        if (usedRace.has(c.race) || usedProf.has(c.prof) || usedSaga.has(c.saga)) continue;
        picked.push(c);
        usedRace.add(c.race); usedProf.add(c.prof); usedSaga.add(c.saga);
    }

    if (picked.length === 0) return;
    applyEidos(playerId, picked.map(c => c.id));
}

function aiApplyOracle(playerId) {
    if (!G.active_god || G.active_god.id !== 'oracle') return;
    const p = getPlayer(playerId);
    if (p.hand.length === 0) return;

    // Стратегия: пытаемся заменить самую слабую карту в связке на самую сильную из руки
    const squadScored = p.final_squad.map(c => ({ card: c, stat: baseStatByReflection(c) }));
    squadScored.sort((a, b) => a.stat - b.stat);
    const weakest = squadScored[0];

    const handScored = p.hand.map(c => ({ card: c, stat: baseStatByReflection(c) }));
    handScored.sort((a, b) => b.stat - a.stat);
    const strongest = handScored[0];

    if (!strongest) return;
    if (strongest.stat <= weakest.stat) return;

    try {
        applyOracle(playerId, weakest.card.id, strongest.card.id);
    } catch (e) {
        // Не проходит валидацию — пробуем просто добавить карту
        try {
            applyOracle(playerId, null, strongest.card.id);
        } catch (e2) {
            // не смогли — оставляем как есть
        }
    }
}

function aiApplyDeathMageReturn(playerId) {
    const p = getPlayer(playerId);
    const hasTwo = p.final_squad.filter(c => c.prof === 'Волхв смерти').length >= 2;
    if (!hasTwo || p.discard.length === 0) return;

    // Берём лучшую карту из сброса по base_stat
    const sorted = [...p.discard].sort((a, b) => baseStatByReflection(b) - baseStatByReflection(a));
    try {
        applyDeathMageReturn(playerId, sorted[0].id);
    } catch (e) {
        // тихо игнорируем
    }
}

function aiApplySorcererOption(playerId) {
    // Колдун: ИИ всегда использует, если в связке >= 1 Колдун и >= 2 карт
    const p = getPlayer(playerId);
    const hasSorcerer = p.final_squad.some(c => c.prof === 'Колдун');
    if (!hasSorcerer || p.final_squad.length < 2) return { use: false };

    // Найти слабейшую карту (кроме самого Колдуна)
    const sorcerers = p.final_squad.filter(c => c.prof === 'Колдун');
    const nonSorcerer = p.final_squad.filter(c => c.prof !== 'Колдун');

    if (nonSorcerer.length === 0) return { use: false };

    const weakest = nonSorcerer.reduce((a, b) =>
        baseStatByReflection(a) < baseStatByReflection(b) ? a : b
    );

    return { use: true, removeId: weakest.id };
}

// =============================================================
// ЭФФЕКТЫ КОРОЛЕЙ (для ИИ)
// =============================================================

function aiApplyLucian(playerId) {
    if (!G.active_king || G.active_king.id !== 'lucian') return;
    if (G.roundOrder[0] !== playerId) return;

    // Найти соперника
    const opponent = G.players.find(p => p.id !== playerId);
    if (!opponent || opponent.hand.length === 0) return;

    const p = getPlayer(playerId);
    if (p.hand.length === 0) return;

    // Отдаём слабейшую, забираем сильнейшую у соперника
    const myWeakest = [...p.hand].sort((a, b) => _aiStatFor(a) - _aiStatFor(b))[0];
    const theirStrongest = [...opponent.hand].sort((a, b) => _aiStatFor(b) - _aiStatFor(a))[0];

    try {
        applyLucianDraftChoice(playerId, myWeakest.id, opponent.id, theirStrongest.id);
    } catch (e) {
        // тихо игнорируем
    }
}

function aiApplyTargonExtra(playerId) {
    if (!G.active_king || G.active_king.id !== 'targon') return;
    if (G.roundOrder[0] !== playerId) return;

    const p = getPlayer(playerId);
    if (p.hand.length === 0) return;

    // Сбрасываем слабейшую
    const weakest = [...p.hand].sort((a, b) => _aiStatFor(a) - _aiStatFor(b))[0];
    try {
        applyTargonDraftExtra(playerId, weakest.id);
    } catch (e) {}
}

// =============================================================
// ГЛАВНЫЙ ДИСПЕТЧЕР: ИИ ДЕЛАЕТ ХОД
// =============================================================

/**
 * Вызывается UI после каждого шага фазы, если текущий игрок — ИИ.
 * Возвращает { ok: true } или бросает ошибку.
 */
function aiTakeTurn(playerId) {
    const p = getPlayer(playerId);
    if (!p || !p.isAI) return { ok: false, reason: 'не ИИ' };

    // ФАЗА 1–5: выбор карты в бой
    if (G.phase === ROUND.SELECT_CARD && !p.confirmed) {
        const card = aiSelectCombatCard(playerId);
        if (!card) throw new Error('ИИ не смог выбрать карту');
        return { ok: true, action: 'select', cardId: card.id };
    }

    // ФАЗА 3: драфт с рынка
    if (G.phase === ROUND.RESOLVE_COMBAT && G.roundOrder[0] === playerId) {
        // Особые короли
        if (G.active_king && G.active_king.id === 'lucian' && G.round === 5) {
            aiApplyLucian(playerId);
            return { ok: true, action: 'lucian' };
        }
        const card = aiDraftMarketCard(playerId);
        // Таргон: после драфта 1-го места сбрасывает 1
        if (G.active_king && G.active_king.id === 'targon' && G.round === 5) {
            aiApplyTargonExtra(playerId);
        }
        return { ok: true, action: 'draft', cardId: card ? card.id : null };
    }

    // РАУНД 6: сборка связки
    if (G.phase === ROUND.BUILD_SQUAD) {
        const squad = aiBuildFinalSquad(playerId);
        return { ok: true, action: 'build_squad', squadSize: squad.length };
    }

    // ФИНАЛ: эффекты Богов
    if (G.phase === ROUND.REVEAL_FINAL && G.active_god) {
        if (G.active_god.id === 'eidos') {
            aiApplyEidos(playerId);
            return { ok: true, action: 'eidos' };
        }
        if (G.active_god.id === 'oracle') {
            aiApplyOracle(playerId);
            return { ok: true, action: 'oracle' };
        }
        // Арегон/Веритас/Солярис обрабатываются в runFinalPhase
        return { ok: true, action: 'idle' };
    }

    return { ok: false, reason: 'нет действия для ИИ' };
}

// =============================================================
// ЭКСПОРТ
// =============================================================

if (typeof window !== 'undefined') {
    window.aiSelectCombatCard = aiSelectCombatCard;
    window.aiDraftMarketCard = aiDraftMarketCard;
    window.aiBuildFinalSquad = aiBuildFinalSquad;
    window.aiApplyEidos = aiApplyEidos;
    window.aiApplyOracle = aiApplyOracle;
    window.aiApplyDeathMageReturn = aiApplyDeathMageReturn;
    window.aiApplySorcererOption = aiApplySorcererOption;
    window.aiApplyLucian = aiApplyLucian;
    window.aiApplyTargonExtra = aiApplyTargonExtra;
    window.aiTakeTurn = aiTakeTurn;
}
