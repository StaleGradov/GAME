// ========== engine.js (полный, релиз v3) ==========
// Состояние партии, setup, раунды 1–6, все эффекты, пайплайн подсчёта.
// Включает: reserve (резерв для финала), moveCardToReserve, moveCardToHand.
// Зависит от: data.js, precompute.js

"use strict";

// ========== КОНСТАНТЫ РАУНДОВ ==========
const ROUND = {
    SELECT_CARD:    'SELECT_CARD',
    RESOLVE_COMBAT: 'RESOLVE_COMBAT',
    DRAFT_MARKET:   'DRAFT_MARKET',
    CLEANUP:        'CLEANUP',
    REVEAL_KING:    'REVEAL_KING',
    BUILD_SQUAD:    'BUILD_SQUAD',
    REVEAL_FINAL:   'REVEAL_FINAL',
    APPLY_GOD:      'APPLY_GOD',
    CALCULATE:      'CALCULATE',
    DONE:           'DONE'
};

// ========== ГЛОБАЛЬНОЕ СОСТОЯНИЕ ==========
const G = {
    players: [],
    round: 1,
    phase: ROUND.SELECT_CARD,

    active_reflection: null,
    active_race:       null,
    active_prof:       null,
    active_saga:       null,
    active_king:       null,
    active_god:        null,

    decks: {
        reflections: [],
        races:       [],
        professions: [],
        sagas:       [],
        kings:       [],
        gods:        []
    },

    market: [],
    market_discard: [],
    heroDeck: [],
    roundOrder: [],
    log: []
};

// ========== УТИЛИТЫ ==========
function log(msg) {
    G.log.push({ t: Date.now(), round: G.round, phase: G.phase, msg });
    if (typeof console !== 'undefined') console.log(`[R${G.round} ${G.phase}] ${msg}`);
    if (typeof window !== 'undefined' && typeof window.onEngineLog === 'function') {
        window.onEngineLog(msg);
    }
}

function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
}

function cloneHero(h) {
    const ranksCopy = {};
    ['hp', 'arm', 'dmg', 'gold'].forEach(stat => {
        ranksCopy[stat] = (h.ranks && h.ranks[stat]) ? h.ranks[stat].map(r => ({ ...r })) : [];
    });
    return { ...h, ranks: ranksCopy };
}

// ========== ИНИЦИАЛИЗАЦИЯ ПАРТИИ ==========
function setupGame(opts = {}) {
    const playerCount = opts.playerCount || 2;
    const withAI = opts.withAI !== undefined ? opts.withAI : true;

    G.players = [];
    for (let i = 0; i < playerCount; i++) {
        G.players.push({
            id: i,
            isAI: withAI && i === 1,
            hand: [],
            reserve: [],         // <-- резерв для финала
            discard: [],
            final_squad: [],
            rounds_won: 0,
            playedCard: null,
            confirmed: false
        });
    }

    G.decks.reflections = shuffle([...REFLECTIONS]);
    G.decks.races       = shuffle([...RACES]);
    G.decks.professions = shuffle([...PROFESSIONS]);
    G.decks.sagas       = shuffle([...SAGAS]);
    G.decks.kings       = shuffle([...KINGS]);
    G.decks.gods        = shuffle([...GODS]);

    G.active_reflection = G.decks.reflections.pop();
    G.active_race       = G.decks.races.pop();
    G.active_prof       = G.decks.professions.pop();
    G.active_saga       = G.decks.sagas.pop();
    G.active_king       = null;
    G.active_god        = null;

    G.heroDeck = shuffle([...HEROES]);
    G.players.forEach(p => {
        p.hand = G.heroDeck.splice(0, 6);
    });

    G.market = G.heroDeck.splice(0, 6);
    G.market_discard = [];

    G.players.forEach(p => { p.discard = []; });

    G.round = 1;
    G.phase = ROUND.SELECT_CARD;
    G.roundOrder = [];
    G.log = [];

    log(`Партия начата. Игроков: ${playerCount}. Отражение: ${G.active_reflection.name}.`);
    return G;
}

// ========== ОПРЕДЕЛЕНИЕ base_stat ПО ОТРАЖЕНИЮ ==========
function baseStatByReflection(card) {
    const r = G.active_reflection;
    if (!r) return card.power;
    switch (r.id) {
        case 'hp':        return card.hp;
        case 'arm':       return card.arm;
        case 'dmg':       return card.dmg;
        case 'gold':      return card.gold;
        case 'stamina':   return card.hp + card.arm;
        case 'onslaught': return card.dmg + card.gold;
        case 'power':     return card.hp + card.arm + card.dmg;
        case 'absolute':  return card.hp + card.arm + card.dmg + card.gold;
        default:          return card.power;
    }
}

// ========== РЕЗЕРВ: ПЕРЕМЕЩЕНИЕ КАРТ МЕЖДУ ЗОНАМИ ==========
function moveCardToReserve(playerId, cardId) {
    const p = getPlayer(playerId);
    if (!p) return false;
    const idx = p.hand.findIndex(h => h.id === cardId);
    if (idx === -1) return false;
    const [card] = p.hand.splice(idx, 1);
    p.reserve.push(card);
    log(`Игрок ${playerId + 1} отложил ${card.name} в резерв`);
    return true;
}

function moveCardToHand(playerId, cardId) {
    const p = getPlayer(playerId);
    if (!p) return false;
    const idx = p.reserve.findIndex(h => h.id === cardId);
    if (idx === -1) return false;
    const [card] = p.reserve.splice(idx, 1);
    p.hand.push(card);
    log(`Игрок ${playerId + 1} вернул ${card.name} в руку`);
    return true;
}

// ========== ФАЗА 1: ВЫБОР БОЙЦА ==========
function selectCard(playerId, heroId) {
    if (G.phase !== ROUND.SELECT_CARD) throw new Error('Сейчас не фаза выбора карты');
    const p = G.players.find(x => x.id === playerId);
    if (!p) throw new Error('Игрок не найден');
    if (p.confirmed) throw new Error('Игрок уже подтвердил карту');
    const idx = p.hand.findIndex(h => h.id === heroId);
    if (idx === -1) throw new Error('Карты нет в руке');

    p.playedCard = p.hand[idx];
    p.hand.splice(idx, 1);
    p.confirmed = true;
    log(`Игрок ${playerId + 1} выбрал: ${p.playedCard.name}`);
}

function allConfirmed() {
    return G.players.every(p => p.confirmed);
}

// ========== ФАЗА 2: ВСКРЫТИЕ И РАСЧЁТ БОЯ (раунды 1–4) ==========
function resolveCombat() {
    if (G.phase !== ROUND.SELECT_CARD) throw new Error('Сначала фаза выбора');
    if (!allConfirmed()) throw new Error('Не все выбрали карту');

    const entries = G.players.map(p => ({
        playerId: p.id,
        card: p.playedCard,
        value: baseStatByReflection(p.playedCard),
        powerKey: p.playedCard.hp + p.playedCard.arm + p.playedCard.dmg,
        goldKey:  p.playedCard.gold
    }));

    entries.sort((a, b) => {
        if (b.value !== a.value) return b.value - a.value;
        if (a.powerKey !== b.powerKey) return a.powerKey - b.powerKey;
        if (b.goldKey !== a.goldKey) return b.goldKey - a.goldKey;
        return Math.random() - 0.5;
    });

    G.roundOrder = entries.map(e => e.playerId);
    G.players.forEach(p => {
        if (p.id === G.roundOrder[0]) {
            p.rounds_won += 1;
            log(`🏆 Игрок ${p.id + 1} выиграл раунд ${G.round}. Всего побед: ${p.rounds_won}`);
        }
    });

    G.phase = ROUND.RESOLVE_COMBAT;
    log(`Бой разрешён. Порядок: ${G.roundOrder.map(id => id + 1).join(' → ')}`);
    return entries;
}

// ========== ФАЗА 3: ДРАФТ С РЫНКА ==========
function draftMarketCard(playerId, marketIndex) {
    if (G.phase !== ROUND.RESOLVE_COMBAT) throw new Error('Сейчас не фаза драфта');
    const expected = G.roundOrder[0];
    if (playerId !== expected) throw new Error(`Сейчас драфтит игрок ${expected + 1}`);
    if (G.market.length === 0) throw new Error('Рынок пуст');
    if (marketIndex < 0 || marketIndex >= G.market.length) throw new Error('Нет такой карты на рынке');

    const card = G.market.splice(marketIndex, 1)[0];
    const p = G.players.find(x => x.id === playerId);
    p.hand.push(card);
    log(`Игрок ${playerId + 1} взял с рынка: ${card.name}`);

    G.roundOrder.shift();
    if (G.roundOrder.length === 0) {
        G.phase = ROUND.DRAFT_MARKET;
        log('Драфт завершён.');
    }
    return card;
}

// ========== ФАЗА 4: СБРОС И ОБНОВЛЕНИЕ ==========
function cleanup() {
    if (G.phase !== ROUND.DRAFT_MARKET) throw new Error('Сначала завершите драфт');

    G.players.forEach(p => {
        if (p.playedCard) {
            p.discard.push(p.playedCard);
            p.playedCard = null;
        }
        p.confirmed = false;
    });

    G.market_discard.push(...G.market);
    G.market = [];

    for (let i = 0; i < 6; i++) {
        if (G.heroDeck.length === 0) {
            G.heroDeck = shuffle(G.market_discard);
            G.market_discard = [];
        }
        if (G.heroDeck.length > 0) G.market.push(G.heroDeck.splice(0, 1)[0]);
    }

    G.round += 1;
    G.roundOrder = [];

    if (G.round === 5) {
        G.phase = ROUND.REVEAL_KING;
        if (!G.active_king) {
            G.active_king = G.decks.kings.pop() || KINGS[0];
        }
        log(`👑 Вскрыт Король: ${G.active_king.name}. ${G.active_king.desc}`);
        G.phase = ROUND.SELECT_CARD;
    } else if (G.round === 6) {
        G.phase = ROUND.BUILD_SQUAD;
    } else {
        G.phase = ROUND.SELECT_CARD;
    }

    log(`Раунд ${G.round - 1} завершён. Начинается раунд ${G.round}.`);
    return G;
}

// ========== ХЕЛПЕРЫ ==========
function getPlayer(id) { return G.players.find(p => p.id === id); }
function getPlayerHand(id) { return getPlayer(id).hand; }
function getPlayerDiscard(id) { return getPlayer(id).discard; }
function getPlayerReserve(id) { return getPlayer(id).reserve; }

// =============================================================
// РАУНД 5: ХОД КОРОЛЯ
// =============================================================

function revealKing() {
    if (G.round !== 5) throw new Error('Король вскрывается только в 5-м раунде');
    if (!G.active_king) {
        G.active_king = G.decks.kings.pop() || KINGS[0];
    }
    G.phase = ROUND.SELECT_CARD;
    log(`👑 Вскрыт Король: ${G.active_king.name}. ${G.active_king.desc}`);
    return G.active_king;
}

function kingBaseStat(card, reflectionId) {
    const c = cloneHero(card);
    if (G.active_king) {
        if (G.active_king.id === 'balin') {
            c.arm = c.arm * 3;
        }
        if (G.active_king.id === 'ignisar') {
            const hasAnyBadge = ['hp', 'arm', 'dmg', 'gold'].some(s =>
                (c.ranks[s] || []).length > 0
            );
            if (hasAnyBadge) return 0;
        }
    }
    switch (reflectionId) {
        case 'hp':        return c.hp;
        case 'arm':       return c.arm;
        case 'dmg':       return c.dmg;
        case 'gold':      return c.gold;
        case 'stamina':   return c.hp + c.arm;
        case 'onslaught': return c.dmg + c.gold;
        case 'power':     return c.hp + c.arm + c.dmg;
        case 'absolute':  return c.hp + c.arm + c.dmg + c.gold;
        default:          return c.power;
    }
}

function resolveCombatRound5() {
    if (!allConfirmed()) throw new Error('Не все выбрали карту');

    const king = G.active_king;
    const reflectionId = G.active_reflection.id;
    const invert = king && king.id === 'barley';

    const entries = G.players.map(p => {
        const stat = kingBaseStat(p.playedCard, reflectionId);
        return {
            playerId: p.id,
            card: p.playedCard,
            value: stat,
            powerKey: p.playedCard.hp + p.playedCard.arm + p.playedCard.dmg,
            goldKey: p.playedCard.gold
        };
    });

    entries.sort((a, b) => {
        if (invert) {
            if (a.value !== b.value) return a.value - b.value;
            if (a.powerKey !== b.powerKey) return b.powerKey - a.powerKey;
            if (b.goldKey !== a.goldKey) return b.goldKey - a.goldKey;
            return Math.random() - 0.5;
        }
        if (b.value !== a.value) return b.value - a.value;
        if (a.powerKey !== b.powerKey) return a.powerKey - b.powerKey;
        if (b.goldKey !== a.goldKey) return b.goldKey - a.goldKey;
        return Math.random() - 0.5;
    });

    G.roundOrder = entries.map(e => e.playerId);
    G.players.forEach(p => {
        if (p.id === G.roundOrder[0]) {
            p.rounds_won += 1;
            log(`🏆 Игрок ${p.id + 1} выиграл раунд 5. Всего побед: ${p.rounds_won}`);
        }
    });

    G.phase = ROUND.RESOLVE_COMBAT;
    return entries;
}

function applyKingBeforeDraft() {
    const king = G.active_king;
    if (!king) return;

    if (king.id === 'targon') {
        G.market_discard.push(...G.market);
        G.market = [];
        for (let i = 0; i < 8; i++) {
            if (G.heroDeck.length === 0) {
                G.heroDeck = shuffle(G.market_discard);
                G.market_discard = [];
            }
            if (G.heroDeck.length > 0) G.market.push(G.heroDeck.splice(0, 1)[0]);
        }
        log('👑 Таргон IV: рынок обновлён на 8 карт.');
    }

    if (king.id === 'eolana') {
        G.roundOrder = [...G.roundOrder].reverse();
        log('👑 Эолана: порядок драфта инвертирован.');
    }

    if (king.id === 'garzog') {
        log('👑 Гарзог: драфт по 2 карты за круг.');
    }
}

function applyLucianDraftChoice(playerId, fromHandId, targetPlayerId, targetHandId) {
    const king = G.active_king;
    if (!king || king.id !== 'lucian') return;
    if (G.roundOrder[0] !== playerId) throw new Error('Люциан применяет 1-е место');

    const p = getPlayer(playerId);
    const t = getPlayer(targetPlayerId);
    const pi = p.hand.findIndex(h => h.id === fromHandId);
    const ti = t.hand.findIndex(h => h.id === targetHandId);
    if (pi === -1 || ti === -1) throw new Error('Карты не найдены');

    const giveCard = p.hand.splice(pi, 1)[0];
    const takeCard = t.hand.splice(ti, 1)[0];
    p.hand.push(takeCard);
    t.hand.push(giveCard);
    log(`👑 Люциан: Игрок ${playerId + 1} обменял ${giveCard.name} на ${takeCard.name} у Игрока ${targetPlayerId + 1}`);

    G.roundOrder.shift();
}

function applyElarielReturnHand() {
    if (!G.active_king || G.active_king.id !== 'elariel') return;
    G.players.forEach(p => {
        if (p.playedCard) {
            p.hand.push(p.playedCard);
            p.playedCard = null;
        }
        p.confirmed = false;
    });
    log('👑 Элариэль: сыгранные карты 5-го раунда вернулись в руку.');
}

function applyTargonDraftExtra(playerId, discardHandId) {
    if (!G.active_king || G.active_king.id !== 'targon') return;
    if (G.roundOrder[0] !== playerId) throw new Error('Таргон: бонус у 1-го места');
    const p = getPlayer(playerId);
    const idx = p.hand.findIndex(h => h.id === discardHandId);
    if (idx === -1) return;
    const dropped = p.hand.splice(idx, 1)[0];
    p.discard.push(dropped);
    log(`👑 Таргон IV: Игрок ${playerId + 1} сбросил ${dropped.name}`);
}

// =============================================================
// РАУНД 6: ВАЛИДАЦИЯ И СБОРКА СВЯЗКИ
// =============================================================

function validateSquad(squad, active_saga) {
    if (!Array.isArray(squad) || squad.length === 0) return false;
    if (squad.length > 6) return false;

    const countBy = key => squad.reduce((acc, c) => {
        acc[c[key]] = (acc[c[key]] || 0) + 1;
        return acc;
    }, {});
    const raceCounts = countBy('race');
    const profCounts = countBy('prof');
    const sagaCounts = countBy('saga');

    const hasRaceMatch = Object.values(raceCounts).some(v => v === squad.length);
    const hasProfMatch = Object.values(profCounts).some(v => v === squad.length);
    const hasSagaMatch = Object.values(sagaCounts).some(v => v === squad.length);

    if (hasRaceMatch || hasProfMatch || hasSagaMatch) return true;

    if (active_saga) {
        if (active_saga.name === 'Корона Короля Вампиров') {
            const vamp = squad.filter(c => c.saga === 'Корона Короля Вампиров');
            if (vamp.length >= 2) {
                const rest = squad.filter(c => !vamp.includes(c));
                if (rest.length <= 1 && rest.every(c => c.gold >= 60)) return true;
            }
        }
        if (active_saga.name === 'Золотое Яйцо Дракона') {
            const egg = squad.filter(c => c.saga === 'Золотое Яйцо Дракона');
            if (egg.length >= 2) {
                const rest = squad.filter(c => !egg.includes(c));
                if (rest.length <= 1 && rest.every(c => c.race === 'Дракон')) return true;
            }
        }
        if (active_saga.name === 'Амулет') {
            if (squad.every(c => hasCrown(c))) return true;
        }
    }
    return false;
}

function setFinalSquad(playerId, cardIds) {
    if (G.phase !== ROUND.BUILD_SQUAD) throw new Error('Не фаза сборки связки');
    const p = getPlayer(playerId);
    const allPool = [...p.hand, ...p.reserve];

    const squad = cardIds.map(id => {
        const card = allPool.find(h => h.id === id);
        if (!card) throw new Error(`Карта ${id} не найдена в руке/резерве`);
        return card;
    });

    if (!validateSquad(squad, G.active_saga)) {
        throw new Error('Связка не прошла валидацию');
    }

    p.final_squad = squad.map(cloneHero);

    // Удаляем из правильной зоны (hand или reserve)
    p.final_squad.forEach(c => {
        let idx = p.hand.findIndex(h => h.id === c.id);
        if (idx !== -1) { p.hand.splice(idx, 1); return; }
        idx = p.reserve.findIndex(h => h.id === c.id);
        if (idx !== -1) p.reserve.splice(idx, 1);
    });

    log(`Игрок ${playerId + 1} собрал связку из ${squad.length} карт: ${squad.map(c => c.name).join(', ')}`);
}

function revealFinal() {
    if (G.phase !== ROUND.BUILD_SQUAD) throw new Error('Сначала сборка связки');
    G.players.forEach(p => {
        if (!p.final_squad || p.final_squad.length === 0) {
            throw new Error(`Игрок ${p.id + 1} не собрал связку`);
        }
    });

    G.active_god = G.decks.gods.pop() || GODS[0];
    G.phase = ROUND.REVEAL_FINAL;
    log(`⚡ Вскрыт Бог: ${G.active_god.name}. ${G.active_god.desc}`);
    return G.active_god;
}

// =============================================================
// ФАЗА 3 РАУНДА 6: СТРУКТУРНЫЕ ИЗМЕНЕНИЯ СВЯЗОК
// =============================================================

function applyEidos(playerId, cardIds) {
    if (!G.active_god || G.active_god.id !== 'eidos') return;
    const p = getPlayer(playerId);
    const allPool = [...p.hand, ...p.reserve];
    const newSquad = cardIds.map(id => {
        const card = allPool.find(h => h.id === id);
        if (!card) throw new Error(`Карта ${id} не в руке/резерве`);
        return card;
    });
    if (newSquad.length > 5) throw new Error('Эйдос: максимум 5 карт');

    const seen = { race: new Set(), prof: new Set(), saga: new Set() };
    for (const c of newSquad) {
        if (seen.race.has(c.race) || seen.prof.has(c.prof) || seen.saga.has(c.saga)) {
            throw new Error('Эйдос: у всех карт должны быть попарно разные race/prof/saga');
        }
        seen.race.add(c.race); seen.prof.add(c.prof); seen.saga.add(c.saga);
    }

    p.final_squad = newSquad.map(cloneHero);
    newSquad.forEach(c => {
        let i = p.hand.findIndex(h => h.id === c.id);
        if (i !== -1) { p.hand.splice(i, 1); return; }
        i = p.reserve.findIndex(h => h.id === c.id);
        if (i !== -1) p.reserve.splice(i, 1);
    });
    log(`🌀 Эйдос: Игрок ${playerId + 1} пересобрал связку (${newSquad.length} карт).`);
}

function applyOracle(playerId, removeCardId, addCardId) {
    if (!G.active_god || G.active_god.id !== 'oracle') return;
    const p = getPlayer(playerId);
    const allPool = [...p.hand, ...p.reserve];

    const next = p.final_squad.map(c => c);
    if (removeCardId) {
        const idx = next.findIndex(c => c.id === removeCardId);
        if (idx !== -1) next.splice(idx, 1);
    }
    if (addCardId) {
        const card = allPool.find(h => h.id === addCardId);
        if (card) next.push(cloneHero(card));
    }

    if (!validateSquad(next, G.active_saga)) {
        throw new Error('Оракул: новая связка не проходит валидацию');
    }

    if (addCardId) {
        let i = p.hand.findIndex(h => h.id === addCardId);
        if (i !== -1) { p.hand.splice(i, 1); }
        else {
            i = p.reserve.findIndex(h => h.id === addCardId);
            if (i !== -1) p.reserve.splice(i, 1);
        }
    }
    p.final_squad = next;
    log(`🔮 Оракул: Игрок ${playerId + 1} обновил связку.`);
}

function applyDeathMageReturn(playerId, discardCardId) {
    const p = getPlayer(playerId);
    const hasTwo = p.final_squad.filter(c => c.prof === 'Волхв смерти').length >= 2;
    if (!hasTwo) return;
    const card = p.discard.find(c => c.id === discardCardId);
    if (!card) throw new Error('Карта не в сбросе');
    p.final_squad.push(cloneHero(card));
    p.discard = p.discard.filter(c => c.id !== discardCardId);
    log(`☠️ Волхв смерти: Игрок ${playerId + 1} вернул ${card.name} из сброса.`);
}

function applyAregon(playerId) {
    if (!G.active_god || G.active_god.id !== 'aregon') return;
    const p = getPlayer(playerId);
    if (p.final_squad.length < 2) return;

    let maxIdx = 0;
    let maxStat = -Infinity;
    p.final_squad.forEach((c, i) => {
        const s = baseStatByReflection(c);
        if (s > maxStat) { maxStat = s; maxIdx = i; }
    });
    const removed = p.final_squad.splice(maxIdx, 1)[0];
    log(`🩸 Арегон: Игрок ${playerId + 1} сбросил ${removed.name}`);
}

function applyVeritas(playerId) {
    if (!G.active_god || G.active_god.id !== 'veritas') return;
    const p = getPlayer(playerId);
    const before = p.final_squad.length;
    p.final_squad = p.final_squad.filter(c => !hasCrown(c));
    log(`⚖️ Веритас: Игрок ${playerId + 1} — ${p.final_squad.length}/${before} карт осталось.`);
}

function applySolaris(playerId) {
    if (!G.active_god || G.active_god.id !== 'solaris') return false;
    const p = getPlayer(playerId);
    const squad = p.final_squad;

    const pairs = ['race|saga', 'race|prof', 'prof|saga'];
    const hasDouble = pairs.some(pair => {
        const keys = squad.map(c => pair.split('|').map(k => c[k]).join('|'));
        return keys.length > 0 && keys.every(k => k === keys[0]);
    });

    if (hasDouble) return false;

    p.final_squad = squad.slice(0, 2);
    log(`☀️ Солярис: Игрок ${playerId + 1} оставил 2 карты, бонусы ×2.`);
    return true;
}

// =============================================================
// ШАГ 2 ПАЙПЛАЙНА: базовый стат и внутрикарточные подмены
// =============================================================

function computeBaseStats(squad) {
    const stats = squad.map(c => ({
        card: c,
        stat: baseStatByReflection(c)
    }));

    stats.forEach(s => {
        if (s.card.saga === 'Колодец с золотом') {
            s.stat = Math.max(s.stat, s.card.gold);
        }
    });

    stats.forEach(s => {
        if (s.card.saga === 'Питомцы') {
            const m = Math.min(s.card.hp, s.card.arm, s.card.dmg, s.card.gold);
            s.stat += 2 * m;
        }
    });

    const fairies = stats.filter(s => s.card.race === 'Фея');
    if (fairies.length > 0) {
        const maxF = Math.max(...fairies.map(s => s.stat));
        fairies.forEach(s => { s.stat = maxF; });
    }

    const hasDragon = squad.some(c => c.race === 'Дракон');
    stats.forEach(s => {
        if (s.card.saga === 'Вулканор') {
            s.stat += hasDragon ? 40 : 20;
        }
    });

    return stats;
}

function applySorcerer(stats, removeCardId) {
    const sorcerers = stats.filter(s => s.card.prof === 'Колдун');
    if (sorcerers.length === 0 || stats.length < 2) return null;

    let removeIdx = removeCardId !== null && removeCardId !== undefined
        ? stats.findIndex(s => s.card.id === removeCardId)
        : -1;

    if (removeIdx === -1) {
        let minStat = Infinity;
        stats.forEach((s, i) => { if (s.stat < minStat) { minStat = s.stat; removeIdx = i; } });
    }

    const removed = stats.splice(removeIdx, 1)[0];

    const remainingSorcerers = stats.filter(s => s.card.prof === 'Колдун');
    if (remainingSorcerers.length > 0) {
        let strongest = remainingSorcerers[0];
        remainingSorcerers.forEach(s => { if (s.stat > strongest.stat) strongest = s; });
        strongest.stat *= 2;
    }
    return removed;
}

// =============================================================
// ШАГ 4 ПАЙПЛАЙНА: бонусы локаций
// =============================================================

function calcRaceBonus(stats) {
    const race = G.active_race;
    if (!race) return 0;
    const matched = stats.filter(s => s.card.race === race.name);
    if (matched.length === 0) return 0;

    switch (race.id) {
        case 'elf': {
            const sagas = new Set(matched.map(s => s.card.saga));
            return 15 * sagas.size;
        }
        case 'dwarf': {
            const maxArm = Math.max(...matched.map(s => s.card.arm));
            return 3 * maxArm;
        }
        case 'human': {
            const sum = matched.reduce((a, s) => a + s.card.stars_power + s.card.stars_wealth, 0);
            return 3 * sum;
        }
        case 'orc': {
            const n = matched.length;
            return 5 * n * n;
        }
        case 'fairy':   return 0;
        case 'laitar': {
            let bonus = 0;
            matched.forEach(s => {
                const cb = countBadges(s.card);
                bonus += 5 * cb.small + 10 * cb.crowns;
            });
            return bonus;
        }
        case 'halfling': {
            return 25 * matched.filter(s => countBadges(s.card).total === 0).length;
        }
        case 'dragon': {
            const n = matched.length;
            if (n === 1) return 40;
            if (n === 2) return 20;
            if (n === 3) return 0;
            if (n >= 4) return -20;
            return 0;
        }
        default: return 0;
    }
}

function calcProfBonus(stats, allPlayersStats) {
    const prof = G.active_prof;
    if (!prof) return 0;
    const matched = stats.filter(s => s.card.prof === prof.name);
    if (matched.length === 0) return 0;

    switch (prof.id) {
        case 'warrior':    return 20 * matched.length;
        case 'gladiator': {
            if (matched.length < 2) return 0;
            const me = getPlayer(currentCalcPlayerId);
            return 20 * (me ? me.rounds_won : 0);
        }
        case 'fist':       return 25 * matched.filter(s => s.card.gold < 20).length;
        case 'archer': {
            const maxEnemy = Math.max(0, ...allPlayersStats
                .filter(x => x.playerId !== currentCalcPlayerId)
                .map(x => x.squadSize));
            return 15 * maxEnemy;
        }
        case 'sorcerer':   return 0;
        case 'deathmage':  return 0;
        case 'healer': {
            const maxHp = Math.max(...matched.map(s => s.card.hp));
            return matched.length >= 3 ? 2 * maxHp : maxHp;
        }
        case 'smith': {
            const sum = matched.reduce((a, s) => a + s.card.arm, 0);
            return 2 * sum;
        }
        case 'trader': {
            const sum = matched.reduce((a, s) => a + s.card.gold, 0);
            return Math.ceil(sum / 2);
        }
        case 'thief': {
            const maxEnemyStat = Math.max(0, ...allPlayersStats
                .filter(x => x.playerId !== currentCalcPlayerId)
                .flatMap(x => x.squadBaseStats));
            return maxEnemyStat;
        }
        case 'hunter': {
            let count = 0;
            allPlayersStats
                .filter(x => x.playerId !== currentCalcPlayerId)
                .forEach(x => x.squad.forEach(c => {
                    if (['Дракон', 'Орк', 'Лайтар'].includes(c.race)) count++;
                }));
            return 25 * count;
        }
        case 'bounty': {
            let count = 0;
            allPlayersStats
                .filter(x => x.playerId !== currentCalcPlayerId)
                .forEach(x => x.squad.forEach(c => {
                    if (hasCrown(c)) count++;
                }));
            return 30 * count;
        }
        case 'seeker': {
            return 30 * matched.filter(s =>
                s.card.hp >= 10 && s.card.arm >= 10 && s.card.dmg >= 10 && s.card.gold >= 10
            ).length;
        }
        default: return 0;
    }
}

function calcSagaBonus(stats) {
    const saga = G.active_saga;
    if (!saga) return 0;
    const matched = stats.filter(s => s.card.saga === saga.name);
    if (matched.length === 0) return 0;

    switch (saga.id) {
        case 'vulcanor':   return 0;
        case 'vampire':    return matched.filter(s => s.card.gold >= 60).length * 15;
        case 'dragonEgg':  return matched.filter(s => s.card.race === 'Дракон').length * 30;
        case 'sun': {
            const races = new Set(matched.map(s => s.card.race));
            return 20 * races.size;
        }
        case 'amulet':     return 20 * matched.length;
        case 'pets':       return 0;
        case 'well':       return 0;
        case 'sky': {
            const sum = matched.reduce((a, s) => a + s.card.stars_power, 0);
            return 5 * sum;
        }
        default: return 0;
    }
}

// =============================================================
// ИТОГОВЫЙ ПАЙПЛАЙН
// =============================================================

let currentCalcPlayerId = null;

function calculateFinalScore(playerId, opts = {}) {
    currentCalcPlayerId = playerId;
    const p = getPlayer(playerId);

    if (!p.final_squad || p.final_squad.length === 0) {
        return {
            playerId, squad: [], stats: [],
            squadBaseTotal: 0, raceBonus: 0, profBonus: 0, sagaBonus: 0,
            godBonus: 0, final_score: 0
        };
    }

    let squad = p.final_squad.map(cloneHero);

    let stats = computeBaseStats(squad);

    if (opts.sorcererUse) {
        const removed = applySorcerer(stats, opts.sorcererRemoveId ?? null);
        if (removed) log(`🔮 Колдун: сброшена ${removed.card.name}`);
    }

    squad = stats.map(s => s.card);

    const squadBaseTotal = stats.reduce((a, s) => a + s.stat, 0);

    let raceBonus = 0, profBonus = 0, sagaBonus = 0;
    if (!G.active_god || G.active_god.id !== 'mortes') {
        const allPlayersStats = G.players.map(pl => {
            const localStats = computeBaseStats(pl.final_squad.map(cloneHero));
            return {
                playerId: pl.id,
                squad: pl.final_squad,
                squadSize: pl.final_squad.length,
                squadBaseStats: localStats.map(s => s.stat)
            };
        });

        raceBonus = calcRaceBonus(stats);
        profBonus = calcProfBonus(stats, allPlayersStats);
        sagaBonus = calcSagaBonus(stats);

        const solarisDouble =
            opts.solarisDouble === true ||
            (G.active_god && G.active_god.id === 'solaris' &&
                p.final_squad.length === 2 &&
                !(() => {
                    const pairs = ['race|saga', 'race|prof', 'prof|saga'];
                    return pairs.some(pair => {
                        const keys = p.final_squad.map(c => pair.split('|').map(k => c[k]).join('|'));
                        return keys.length > 0 && keys.every(k => k === keys[0]);
                    });
                })()
            );
        if (solarisDouble) {
            raceBonus *= 2;
            profBonus *= 2;
            sagaBonus *= 2;
        }
    }

    let godBonus = 0;
    if (G.active_god && G.active_god.id === 'mammon') {
        godBonus = squad.reduce((a, c) => a + c.gold, 0);
    }

    const final_score = squadBaseTotal + raceBonus + profBonus + sagaBonus + godBonus;

    return {
        playerId,
        squad,
        stats,
        squadBaseTotal,
        raceBonus,
        profBonus,
        sagaBonus,
        godBonus,
        final_score
    };
}

// =============================================================
// ОРКЕСТРАТОР ФИНАЛЬНОЙ ФАЗЫ
// =============================================================

function runFinalPhase() {
    if (!G.active_god) throw new Error('Сначала revealFinal()');

    if (G.active_god.id === 'aregon') {
        G.players.forEach(p => applyAregon(p.id));
    }
    if (G.active_god.id === 'veritas') {
        G.players.forEach(p => applyVeritas(p.id));
    }
    if (G.active_god.id === 'solaris') {
        G.players.forEach(p => applySolaris(p.id));
    }

    const scores = G.players.map(p => calculateFinalScore(p.id, {}));
    const winner = determineWinner(scores);

    G.phase = ROUND.DONE;
    return { scores, winner };
}

// =============================================================
// ФАЗА 5: ОПРЕДЕЛЕНИЕ ПОБЕДИТЕЛЯ
// =============================================================

function determineWinner(scores) {
    const god = G.active_god;

    if (god && god.id === 'thanatos') {
        const eligible = scores.filter(s => s.squad.length >= 3);
        if (eligible.length === 0) {
            log('💀 Танатос: никто не выжил с >= 3 картами — победа не присуждается.');
            return null;
        }
        eligible.sort((a, b) => a.final_score - b.final_score);
        return eligible[0];
    }

    const sorted = [...scores].sort((a, b) => b.final_score - a.final_score);
    const top = sorted[0];
    const tied = sorted.filter(s => s.final_score === top.final_score);

    if (tied.length === 1) return top;

    tied.sort((a, b) => {
        if (b.squad.length !== a.squad.length) return b.squad.length - a.squad.length;
        const powerA = a.squad.reduce((x, c) => x + c.hp + c.arm + c.dmg, 0);
        const powerB = b.squad.reduce((x, c) => x + c.hp + c.arm + c.dmg, 0);
        if (powerA !== powerB) return powerA - powerB;
        const wonA = getPlayer(a.playerId).rounds_won;
        const wonB = getPlayer(b.playerId).rounds_won;
        return wonB - wonA;
    });
    return tied[0];
}

// =============================================================
// ЭКСПОРТ
// =============================================================

if (typeof window !== 'undefined') {
    window.G = G;
    window.ROUND = ROUND;
    window.setupGame = setupGame;
    window.selectCard = selectCard;
    window.resolveCombat = resolveCombat;
    window.draftMarketCard = draftMarketCard;
    window.cleanup = cleanup;
    window.baseStatByReflection = baseStatByReflection;
    window.allConfirmed = allConfirmed;
    window.getPlayer = getPlayer;
    window.getPlayerHand = getPlayerHand;
    window.getPlayerDiscard = getPlayerDiscard;
    window.getPlayerReserve = getPlayerReserve;
    window.log = log;
    window.cloneHero = cloneHero;

    window.moveCardToReserve = moveCardToReserve;
    window.moveCardToHand = moveCardToHand;

    window.validateSquad = validateSquad;
    window.revealKing = revealKing;
    window.kingBaseStat = kingBaseStat;
    window.resolveCombatRound5 = resolveCombatRound5;
    window.applyKingBeforeDraft = applyKingBeforeDraft;
    window.applyLucianDraftChoice = applyLucianDraftChoice;
    window.applyElarielReturnHand = applyElarielReturnHand;
    window.applyTargonDraftExtra = applyTargonDraftExtra;
    window.setFinalSquad = setFinalSquad;
    window.revealFinal = revealFinal;
    window.applyEidos = applyEidos;
    window.applyOracle = applyOracle;
    window.applyDeathMageReturn = applyDeathMageReturn;
    window.applyAregon = applyAregon;
    window.applyVeritas = applyVeritas;
    window.applySolaris = applySolaris;
    window.computeBaseStats = computeBaseStats;
    window.calculateFinalScore = calculateFinalScore;
    window.runFinalPhase = runFinalPhase;
    window.determineWinner = determineWinner;
}
