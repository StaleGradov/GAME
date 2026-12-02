// ========== engine.js (часть 2A) ==========
// Состояние партии, setup, раунды 1–4, тай-брейкер.
// Зависит от: data.js, precompute.js

"use strict";

// ========== КОНСТАНТЫ РАУНДОВ ==========
const ROUND = {
    SELECT_CARD:    'SELECT_CARD',
    RESOLVE_COMBAT: 'RESOLVE_COMBAT',
    DRAFT_MARKET:   'DRAFT_MARKET',
    CLEANUP:        'CLEANUP',
    REVEAL_KING:    'REVEAL_KING',     // 5-й раунд, фаза 0
    BUILD_SQUAD:    'BUILD_SQUAD',     // 6-й раунд
    REVEAL_FINAL:   'REVEAL_FINAL',
    APPLY_GOD:      'APPLY_GOD',
    CALCULATE:      'CALCULATE',
    DONE:           'DONE'
};

// ========== ГЛОБАЛЬНОЕ СОСТОЯНИЕ ==========
const G = {
    players: [],              // [{ id, isAI, hand:[], discard:[], final_squad:[], rounds_won:0, playedCard:null, ... }]
    round: 1,                 // 1..6
    phase: ROUND.SELECT_CARD,

    // Активные локации
    active_reflection: null,
    active_race:       null,
    active_prof:       null,
    active_saga:       null,
    active_king:       null,   // скрыт до 5-го раунда
    active_god:        null,   // скрыт до 6-го раунда

    // Колоды локаций (перемешанные, из них берём по 1)
    decks: {
        reflections: [],
        races:       [],
        professions: [],
        sagas:       [],
        kings:       [],
        gods:        []
    },

    // Рынок
    market: [],                // 6 карт
    market_discard: [],        // общий сброс рынка

    // Колода героев
    heroDeck: [],              // оставшиеся карты (перемешанные)

    // Порядок мест в текущем раунде (id игроков)
    roundOrder: [],            // [playerId1, playerId2, ...] — 1-е место первым

    // Лог (для UI/отладки)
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
    // Клонируем карту, чтобы эффекты (Фея/Колдун/Вулканор и т.п.)
    // не мутировали оригинал в HEROES.
    return { ...h, ranks: h.ranks };
}

// ========== ИНИЦИАЛИЗАЦИЯ ПАРТИИ ==========
/**
 * @param {Object} opts
 * @param {number} opts.playerCount  2..6 (пока 2)
 * @param {boolean} opts.withAI      true → игрок 2 = ИИ
 */
function setupGame(opts = {}) {
    const playerCount = opts.playerCount || 2;
    const withAI = opts.withAI !== undefined ? opts.withAI : true;

    // 1) Игроки
    G.players = [];
    for (let i = 0; i < playerCount; i++) {
        G.players.push({
            id: i,
            isAI: withAI && i === 1,
            hand: [],
            discard: [],
            final_squad: [],
            rounds_won: 0,
            playedCard: null,   // карта, выложенная в текущем раунде
            confirmed: false    // подтвердил ли выбор карты
        });
    }

    // 2) Колоды локаций
    G.decks.reflections = shuffle([...REFLECTIONS]);
    G.decks.races       = shuffle([...RACES]);
    G.decks.professions = shuffle([...PROFESSIONS]);
    G.decks.sagas       = shuffle([...SAGAS]);
    G.decks.kings       = shuffle([...KINGS]);
    G.decks.gods        = shuffle([...GODS]);

    // 3) Активные локации
    G.active_reflection = G.decks.reflections.pop();
    G.active_race       = G.decks.races.pop();
    G.active_prof       = G.decks.professions.pop();
    G.active_saga       = G.decks.sagas.pop();
    G.active_king       = null;   // до 5-го раунда
    G.active_god        = null;   // до 6-го раунда

    // 4) Колода героев + раздача по 6 карт
    G.heroDeck = shuffle([...HEROES]);
    G.players.forEach(p => {
        p.hand = G.heroDeck.splice(0, 6);
    });

    // 5) Рынок: 6 карт
    G.market = G.heroDeck.splice(0, 6);
    G.market_discard = [];

    // 6) Сбросы
    G.players.forEach(p => { p.discard = []; });

    // 7) Раунд/фаза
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

// ========== ФАЗА 1: ВЫБОР БОЙЦА ==========
// Взаимодействие с UI: UI вызывает selectCard(playerId, heroId)
function selectCard(playerId, heroId) {
    if (G.phase !== ROUND.SELECT_CARD) throw new Error('Сейчас не фаза выбора карты');
    const p = G.players.find(x => x.id === playerId);
    if (!p) throw new Error('Игрок не найден');
    if (p.confirmed) throw new Error('Игрок уже подтвердил карту');
    const idx = p.hand.findIndex(h => h.id === heroId);
    if (idx === -1) throw new Error('Карты нет в руке');

    // До 5-го раунда — 1 карта. С 5-м (Гарзог) может быть 2.
    p.playedCard = p.hand[idx];
    p.hand.splice(idx, 1);
    p.confirmed = true;
    log(`Игрок ${playerId + 1} выбрал: ${p.playedCard.name}`);
}

// Все подтвердили?
function allConfirmed() {
    return G.players.every(p => p.confirmed);
}

// ========== ФАЗА 2: ВСКРЫТИЕ И РАСЧЁТ БОЯ ==========
// Возвращает массив { playerId, card, value } и заполняет G.roundOrder
function resolveCombat() {
    if (G.phase !== ROUND.SELECT_CARD) throw new Error('Сначала фаза выбора');
    if (!allConfirmed()) throw new Error('Не все выбрали карту');

    const entries = G.players.map(p => ({
        playerId: p.id,
        card: p.playedCard,
        value: baseStatByReflection(p.playedCard),
        // тай-брейк-ключи:
        powerKey: p.playedCard.hp + p.playedCard.arm + p.playedCard.dmg,
        goldKey:  p.playedCard.gold
    }));

    // Тай-брейк из GDD:
    // 1) меньше power → выше
    // 2) если power равна — больше gold → выше
    // 3) иначе — случайный жребий
    entries.sort((a, b) => {
        if (b.value !== a.value) return b.value - a.value;         // больше value → выше
        if (a.powerKey !== b.powerKey) return a.powerKey - b.powerKey; // меньше power → выше
        if (b.goldKey !== a.goldKey) return b.goldKey - a.goldKey;     // больше gold → выше
        return Math.random() - 0.5;                                // жребий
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
// UI вызывает draftMarketCard(playerId, marketIndex) по порядку G.roundOrder
function draftMarketCard(playerId, marketIndex) {
    if (G.phase !== ROUND.RESOLVE_COMBAT) throw new Error('Сейчас не фаза драфта');
    const expected = G.roundOrder[0];
    if (playerId !== expected) throw new Error(`Сейчас драфтит игрок ${expected + 1}`);
    if (marketIndex < 0 || marketIndex >= G.market.length) throw new Error('Нет такой карты на рынке');

    const card = G.market.splice(marketIndex, 1)[0];
    const p = G.players.find(x => x.id === playerId);
    p.hand.push(card);
    log(`Игрок ${playerId + 1} взял с рынка: ${card.name}`);

    // Сдвигаем очередь драфта (если у игрока был 2-й пик — он вернётся через отдельный вызов)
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

    // 1) Сыгранные карты → в личный сброс
    G.players.forEach(p => {
        if (p.playedCard) {
            p.discard.push(p.playedCard);
            p.playedCard = null;
        }
        p.confirmed = false;
    });

    // 2) Оставшиеся карты рынка → в market_discard
    G.market_discard.push(...G.market);
    G.market = [];

    // 3) Новый рынок: 6 карт (если колода кончилась — замешиваем market_discard)
    for (let i = 0; i < 6; i++) {
        if (G.heroDeck.length === 0) {
            G.heroDeck = shuffle(G.market_discard);
            G.market_discard = [];
        }
        if (G.heroDeck.length > 0) G.market.push(G.heroDeck.splice(0, 1)[0]);
    }

    // 4) Раунд++
    G.round += 1;

    // 5) Сброс порядка
    G.roundOrder = [];

    // 6) Следующая фаза
    if (G.round === 5) {
        G.phase = ROUND.REVEAL_KING;
    } else if (G.round === 6) {
        G.phase = ROUND.BUILD_SQUAD;
    } else {
        G.phase = ROUND.SELECT_CARD;
    }

    log(`Раунд ${G.round - 1} завершён. Начинается раунд ${G.round}.`);
    return G;
}

// ========== УДОБНЫЕ ХЕЛПЕРЫ ==========
function getPlayer(id) { return G.players.find(p => p.id === id); }
function getPlayerHand(id) { return getPlayer(id).hand; }
function getPlayerDiscard(id) { return getPlayer(id).discard; }

// ========== ЭКСПОРТ ==========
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
    window.log = log;
}


// ========== engine.js (часть 2B) ==========
// Раунд 5 (все 8 Королей), Раунд 6 (все 8 Богов),
// пайплайн CALCULATE_FINAL_SCORE по Разделу 5 GDD.

"use strict";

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

// Модификация base_stat в 5-м раунде (для Балина — arm ×3, Игнисар — 0 если есть значки)
function kingBaseStat(card, reflectionId) {
    let c = cloneHero(card);
    if (G.active_king) {
        if (G.active_king.id === 'balin') {
            c.arm = c.arm * 3;
        }
        if (G.active_king.id === 'ignisar') {
            const hasAnyBadge = ['hp','arm','dmg','gold'].some(s =>
                (c.ranks[s] || []).length > 0
            );
            if (hasAnyBadge) return 0;
        }
    }
    // Пересчёт по Отражению с учётом модификатора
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

// Переопределённый resolveCombat для 5-го раунда
function resolveCombatRound5() {
    if (!allConfirmed()) throw new Error('Не все выбрали карту');

    const king = G.active_king;
    const reflectionId = G.active_reflection.id;
    const invert = king && king.id === 'barley'; // побеждает НАИМЕНЬШИЙ base_stat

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
        // при инверсии — меньше value → выше
        if (invert) {
            if (a.value !== b.value) return a.value - b.value;
            // тай-брейк: БОЛЬШАЯ power → выше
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

    // Таргон IV: рынок уже пересоздан — в applyKingBeforeDraft
    G.phase = ROUND.RESOLVE_COMBAT;
    return entries;
}

// Применение эффектов Короля ДО драфта (в фазе RESOLVE_COMBAT)
function applyKingBeforeDraft() {
    const king = G.active_king;
    if (!king) return;

    if (king.id === 'targon') {
        // Рынок обновляется на 8 карт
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
        // Инвертируем порядок драфта
        G.roundOrder = [...G.roundOrder].reverse();
        log('👑 Эолана: порядок драфта инвертирован.');
    }

    if (king.id === 'garzog') {
        // Драфт по 2 карты — обрабатывается UI через 2 вызова draftMarketCard на игрока
        log('👑 Гарзог: драфт по 2 карты за круг.');
    }
}

// Эффект Люциана в фазе драфта (1-е место меняет карту с соперником)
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

    // 1-е место НЕ берёт с рынка
    G.roundOrder.shift();
}

// Эффект Элариэль: сыгранные карты 5-го раунда возвращаются в руку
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

// Таргон: 1-е место берёт 2 карты и сбрасывает 1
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
// РАУНД 6: ФИНАЛЬНАЯ БИТВА
// =============================================================

// Валидация связки по базовому правилу + исключениям саг
// squad = массив карт (клоны), active_saga = G.active_saga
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

    // Базовое правило: все карты совпадают хотя бы по одному тегу
    if (hasRaceMatch || hasProfMatch || hasSagaMatch) return true;

    // Исключения
    if (active_saga) {
        // Корона Короля Вампиров: >= 2 карт этой саги + 1 карта с gold >= 60
        if (active_saga.name === 'Корона Короля Вампиров') {
            const vamp = squad.filter(c => c.saga === 'Корона Короля Вампиров');
            if (vamp.length >= 2) {
                const rest = squad.filter(c => !vamp.includes(c));
                if (rest.length <= 1 && rest.every(c => c.gold >= 60)) return true;
            }
        }
        // Золотое Яйцо Дракона: >= 2 карт саги + 1 Дракон
        if (active_saga.name === 'Золотое Яйцо Дракона') {
            const egg = squad.filter(c => c.saga === 'Золотое Яйцо Дракона');
            if (egg.length >= 2) {
                const rest = squad.filter(c => !egg.includes(c));
                if (rest.length <= 1 && rest.every(c => c.race === 'Дракон')) return true;
            }
        }
        // Амулет: все карты с global_top15
        if (active_saga.name === 'Амулет') {
            if (squad.every(c => hasCrown(c))) return true;
        }
    }
    return false;
}

// Сборка связки игроком
function setFinalSquad(playerId, cardIds) {
    if (G.phase !== ROUND.BUILD_SQUAD) throw new Error('Не фаза сборки связки');
    const p = getPlayer(playerId);
    const squad = cardIds.map(id => {
        const card = p.hand.find(h => h.id === id);
        if (!card) throw new Error(`Карта ${id} не найдена в руке`);
        return card;
    });

    if (!validateSquad(squad, G.active_saga)) {
        throw new Error('Связка не прошла валидацию');
    }

    p.final_squad = squad.map(cloneHero);
    // Карты, ушедшие в связку, НЕ удаляются из руки до раскрытия (GDD: остаются в hand при подсчёте) —
    // но по логике финала они уже «сыграны». Удаляем из руки.
    p.final_squad.forEach(c => {
        const idx = p.hand.findIndex(h => h.id === c.id);
        if (idx !== -1) p.hand.splice(idx, 1);
    });
    log(`Игрок ${playerId + 1} собрал связку из ${squad.length} карт: ${squad.map(c => c.name).join(', ')}`);
}

// Раскрытие финала и Бога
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
// ШАГ 1 ПАЙПЛАЙНА: структурные изменения связок
// =============================================================

// Оракул — замена/добавление одной карты из руки
function applyOracle(playerId, removeCardId, addCardId) {
    if (!G.active_god || G.active_god.id !== 'oracle') return;
    const p = getPlayer(playerId);
    if (removeCardId) {
        const idx = p.final_squad.findIndex(c => c.id === removeCardId);
        if (idx !== -1) p.final_squad.splice(idx, 1);
    }
    if (addCardId) {
        const card = p.hand.find(h => h.id === addCardId);
        if (card) {
            p.final_squad.push(cloneHero(card));
            const i = p.hand.findIndex(h => h.id === addCardId);
            if (i !== -1) p.hand.splice(i, 1);
        }
    }
    log(`🔮 Оракул: Игрок ${playerId + 1} заменил карту.`);
}

// Волхв смерти — вернуть 1 карту из discard
function applyDeathMageReturn(playerId, discardCardId) {
    const p = getPlayer(playerId);
    const hasTwo = p.final_squad.filter(c => c.prof === 'Волхв смерти').length >= 2;
    if (!hasTwo) return;
    const card = p.discard.find(c => c.id === discardCardId);
    if (!card) throw new Error('Карта не в сбросе');
    p.final_squad.push(cloneHero(card));
    log(`☠️ Волхв смерти: Игрок ${playerId + 1} вернул ${card.name} из сброса.`);
}

// Арегон — сброс карты с наибольшим base_stat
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

// Веритас — удалить все карты с 👑
function applyVeritas(playerId) {
    if (!G.active_god || G.active_god.id !== 'veritas') return;
    const p = getPlayer(playerId);
    p.final_squad = p.final_squad.filter(c => !hasCrown(c));
    log(`⚖️ Веритас: Игрок ${playerId + 1} после чистки — ${p.final_squad.length} карт.`);
}

// Солярис — если нет двойного совпадения, оставить 2 карты, бонусы ×2
function applySolaris(playerId) {
    if (!G.active_god || G.active_god.id !== 'solaris') return false;
    const p = getPlayer(playerId);
    const squad = p.final_squad;
    const pairs = ['race|saga', 'race|prof', 'prof|saga'];
    const key = (c, pair) => pair.split('|').map(k => c[k]).join('|');
    const hasDouble = pairs.some(pair => {
        const keys = squad.map(c => key(c, pair));
        return keys.every(k => k === keys[0]);
    });
    if (hasDouble) return false;
    // оставляем только 2 карты
    p.final_squad = squad.slice(0, 2);
    log(`☀️ Солярис: Игрок ${playerId + 1} оставил 2 карты, бонусы ×2.`);
    return true;
}

// =============================================================
// ШАГ 2 ПАЙПЛАЙНА: базовый стат и внутрикарточные подмены
// =============================================================

function computeBaseStats(squad, solarisDouble) {
    // current_stat по Отражению
    const stats = squad.map(c => ({
        card: c,
        stat: baseStatByReflection(c),
        solarisDouble
    }));

    // Колодец с золотом: stat = max(stat, gold)
    stats.forEach(s => {
        if (s.card.saga === 'Колодец с золотом') {
            s.stat = Math.max(s.stat, s.card.gold);
        }
    });

    // Питомцы: stat += 2 * min(hp, arm, dmg, gold)
    stats.forEach(s => {
        if (s.card.saga === 'Питомцы') {
            const m = Math.min(s.card.hp, s.card.arm, s.card.dmg, s.card.gold);
            s.stat += 2 * m;
        }
    });

    // Фея: все Феи получают max stat среди Фей
    const fairies = stats.filter(s => s.card.race === 'Фея');
    if (fairies.length > 0) {
        const maxF = Math.max(...fairies.map(s => s.stat));
        fairies.forEach(s => { s.stat = maxF; });
    }

    // Вулканор: +20 (или +40, если есть Дракон)
    const hasDragon = squad.some(c => c.race === 'Дракон');
    stats.forEach(s => {
        if (s.card.saga === 'Вулканор') {
            s.stat += hasDragon ? 40 : 20;
        }
    });

    // Колдун: удвоить stat сильнейшего Колдуна (сброс слабейшей карты — вне этой функции)
    // Обрабатывается в engine через applySorcerer.

    return stats;
}

function applySorcerer(squad, stats, removeCardId) {
    const sorcerers = stats.filter(s => s.card.prof === 'Колдун');
    if (sorcerers.length === 0 || stats.length < 2) return null;
    // удаляем выбранную карту
    let removeIdx = stats.findIndex(s => s.card.id === removeCardId);
    if (removeIdx === -1) {
        // иначе слабейшая
        let minStat = Infinity;
        stats.forEach((s, i) => { if (s.stat < minStat) { minStat = s.stat; removeIdx = i; } });
    }
    const removed = stats.splice(removeIdx, 1)[0];
    // удваиваем сильнейшего Колдуна
    let strongest = sorcerers[0];
    sorcerers.forEach(s => { if (s.stat > strongest.stat) strongest = s; });
    strongest.stat *= 2;
    return removed;
}

// =============================================================
// ШАГ 4 ПАЙПЛАЙНА: бонусы локаций (race / prof / saga)
// =============================================================

function calcRaceBonus(squad, stats) {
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
        case 'fairy': {
            // уже применено в computeBaseStats
            return 0;
        }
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

function calcProfBonus(squad, stats, allPlayersStats) {
    const prof = G.active_prof;
    if (!prof) return 0;
    const matched = stats.filter(s => s.card.prof === prof.name);
    if (matched.length === 0) return 0;

    switch (prof.id) {
        case 'warrior':    return 20 * matched.length;
        case 'gladiator':  return matched.length >= 2 ? 20 * (G.players.find(p => p.final_squad.some(c => stats.find(s => s.card.id === c.id)))?.rounds_won || 0) : 0;
        case 'fist':       return 25 * matched.filter(s => s.card.gold < 20).length;
        case 'archer': {
            const maxEnemy = Math.max(0, ...allPlayersStats
                .filter(x => x.playerId !== currentCalcPlayerId)
                .map(x => x.squadSize));
            return 15 * maxEnemy;
        }
        case 'sorcerer':   return 0; // обрабатывается в шаге 2
        case 'deathmage':  return 0; // обрабатывается в шаге 1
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
            // макс base_stat среди карт соперников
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

function calcSagaBonus(squad, stats) {
    const saga = G.active_saga;
    if (!saga) return 0;
    const matched = stats.filter(s => s.card.saga === saga.name);
    if (matched.length === 0) return 0;

    switch (saga.id) {
        case 'vulcanor':   return 0; // уже в computeBaseStats
        case 'vampire':    return matched.filter(s => s.card.gold >= 60).length * 15;
        case 'dragonEgg':  return matched.filter(s => s.card.race === 'Дракон').length * 30;
        case 'sun': {
            const races = new Set(matched.map(s => s.card.race));
            return 20 * races.size;
        }
        case 'amulet':     return 20 * matched.length;
        case 'pets':       return 0; // уже в computeBaseStats
        case 'well':       return 0; // уже в computeBaseStats
        case 'sky': {
            const sum = matched.reduce((a, s) => a + s.card.stars_power, 0);
            return 5 * sum;
        }
        default: return 0;
    }
}

// =============================================================
// ИТОГОВЫЙ ПАЙПЛАЙН CALCULATE_FINAL_SCORE
// =============================================================

let currentCalcPlayerId = null;

function calculateFinalScore(playerId, opts = {}) {
    currentCalcPlayerId = playerId;
    const p = getPlayer(playerId);

    // Глубокое клонирование связки
    let squad = p.final_squad.map(cloneHero);

    // ---- Шаг 1: структурные изменения ----
    // Оракул: применяется ДО расчёта, через UI/ai (applyOracle)
    if (G.active_god && G.active_god.id === 'eidos') {
        // Эйдос: связка уже должна быть пересобрана UI/AI до calculate.
        // Если не валидна — оставляем как есть.
    }
    if (opts.deathMageCardId) {
        // Волхв смерти — уже вставлен игроком через applyDeathMageReturn ДО вызова.
    }
    if (G.active_god && G.active_god.id === 'aregon') {
        // Арегон уже применён к p.final_squad игроком/ИИ до вызова
    }
    if (G.active_god && G.active_god.id === 'veritas') {
        // Веритас уже применён
    }

    // ---- Шаг 2: базовый стат + внутрикарточные подмены ----
    let stats = computeBaseStats(squad);

    // Колдун: сброс слабейшей карты и ×2 сильнейшего Колдуна
    if (opts.sorcererRemoveId !== undefined) {
        const removed = applySorcerer(squad, stats, opts.sorcererRemoveId);
        if (removed) log(`🔮 Колдун: сброшена ${removed.card.name}`);
    } else if (squad.some(c => c.prof === 'Колдун') && squad.length >= 2) {
        applySorcerer(squad, stats, null);
    }
    squad = stats.map(s => s.card);

    // ---- Шаг 3: сумма выжившего отряда ----
    const squadBaseTotal = stats.reduce((a, s) => a + s.stat, 0);

    // ---- Шаг 4: глобальные бонусы локаций ----
    let raceBonus = 0, profBonus = 0, sagaBonus = 0;
    if (!G.active_god || G.active_god.id !== 'mortes') {
        // Собираем данные по соперникам ДО их финального счёта, только счётчики
        const allPlayersStats = G.players.map(pl => {
            const localStats = computeBaseStats(pl.final_squad.map(cloneHero));
            return {
                playerId: pl.id,
                squad: pl.final_squad,
                squadSize: pl.final_squad.length,
                squadBaseStats: localStats.map(s => s.stat)
            };
        });

        raceBonus = calcRaceBonus(squad, stats);
        profBonus = calcProfBonus(squad, stats, allPlayersStats);
        sagaBonus = calcSagaBonus(squad, stats);
    }

    // Солярис: если сработал штраф — бонусы ×2
    const solarisDouble = opts.solarisDouble || false;
    if (solarisDouble) {
        raceBonus *= 2;
        profBonus *= 2;
        sagaBonus *= 2;
    }

    // ---- Шаг 5: божественный модификатор счёта ----
    let godBonus = 0;
    if (G.active_god && G.active_god.id === 'mammon') {
        godBonus = squad.reduce((a, c) => a + c.gold, 0);
    }

    // ---- Шаг 6: итог ----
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
// ФАЗА 5: ОПРЕДЕЛЕНИЕ ПОБЕДИТЕЛЯ
// =============================================================

function determineWinner(scores) {
    // scores = [{playerId, final_score, squad, ...}, ...]
    const god = G.active_god;

    // Танатос: побеждает наименьший final_score при связке >= 3
    if (god && god.id === 'thanatos') {
        const eligible = scores.filter(s => s.squad.length >= 3);
        if (eligible.length === 0) {
            log('💀 Танатос: никто не выжил с >= 3 картами — победа не присуждается.');
            return null;
        }
        eligible.sort((a, b) => a.final_score - b.final_score);
        return eligible[0];
    }

    // Обычный режим: наибольший final_score
    const sorted = [...scores].sort((a, b) => b.final_score - a.final_score);

    // Тай-брейк из GDD:
    // 1) больше карт в связке → выше
    // 2) меньше суммарная базовая power → выше
    // 3) больше rounds_won → выше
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
    window.applyOracle = applyOracle;
    window.applyDeathMageReturn = applyDeathMageReturn;
    window.applyAregon = applyAregon;
    window.applyVeritas = applyVeritas;
    window.applySolaris = applySolaris;
    window.computeBaseStats = computeBaseStats;
    window.calculateFinalScore = calculateFinalScore;
    window.determineWinner = determineWinner;
}
