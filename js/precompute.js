// ========== precompute.js ==========
// Один проход по всей колоде: составные статы, звёзды, ранги.
// Запускается после data.js. Результат пишется прямо в объекты HEROES.

"use strict";

// ========== СОСТАВНЫЕ СТАТЫ ==========
function getStamina(h)   { return h.hp + h.arm; }
function getOnslaught(h) { return h.dmg + h.gold; }
function getPower(h)     { return h.hp + h.arm + h.dmg; }
function getAbsolute(h)  { return h.hp + h.arm + h.dmg + h.gold; }

// ========== ЗВЁЗДЫ ==========
function starsFromValue(v) {
    if (v <= 20) return 1;
    if (v <= 40) return 2;
    if (v <= 60) return 3;
    if (v <= 80) return 4;
    return 5;
}
function getStarsPower(h)  { return starsFromValue(getPower(h)); }
function getStarsWealth(h) { return starsFromValue(h.gold); }

// ========== РАНГИ ==========
// Ранг = позиция карты внутри группы по значению ключа (1 = лучший).
// Тай-брейк при равенстве — по name (стабильно, чтобы предвычисление было детерминированным).
function rankInGroup(hero, group, key) {
    const sorted = [...group].sort((a, b) => {
        const diff = b[key] - a[key];
        if (diff !== 0) return diff;
        return a.name.localeCompare(b.name);
    });
    return sorted.findIndex(h => h.id === hero.id) + 1;
}

// ========== ПРЕДВЫЧИСЛЕНИЕ ==========
function precomputeAll() {
    if (!Array.isArray(HEROES) || HEROES.length !== 104) {
        console.warn('precomputeAll: ожидалось 104 героя, получено', HEROES.length);
    }

    // 1) Составные статы + звёзды
    HEROES.forEach(h => {
        h.stamina   = getStamina(h);
        h.onslaught = getOnslaught(h);
        h.power     = getPower(h);
        h.absolute  = getAbsolute(h);
        h.stars_power  = getStarsPower(h);
        h.stars_wealth = getStarsWealth(h);
    });

    // 2) Группы для рангов
    const byRace = {};
    const byProf = {};
    const bySaga = {};
    HEROES.forEach(h => {
        (byRace[h.race] ||= []).push(h);
        (byProf[h.prof] ||= []).push(h);
        (bySaga[h.saga] ||= []).push(h);
    });

    // 3) Ранги по каждому из 4 базовых статов
    const STATS = ['hp', 'arm', 'dmg', 'gold'];
    HEROES.forEach(h => {
        h.ranks = { hp: [], arm: [], dmg: [], gold: [] };
        STATS.forEach(stat => {
            const r = [];
            // внутри расы
            const raceRank = rankInGroup(h, byRace[h.race], stat);
            if (raceRank <= 3) r.push({ type: 'race', icon: h.iconRace, rank: raceRank, cls: 'rank-race' });
            // внутри профессии
            const profRank = rankInGroup(h, byProf[h.prof], stat);
            if (profRank <= 3) r.push({ type: 'prof', icon: h.iconProf, rank: profRank, cls: 'rank-prof' });
            // внутри саги
            const sagaRank = rankInGroup(h, bySaga[h.saga], stat);
            if (sagaRank <= 3) r.push({ type: 'saga', icon: h.iconSaga, rank: sagaRank, cls: 'rank-saga' });
            // глобально топ-15
            const globalRank = rankInGroup(h, HEROES, stat);
            if (globalRank <= 15) r.push({ type: 'global', icon: '👑', rank: globalRank, cls: 'rank-global' });
            h.ranks[stat] = r;
        });
    });

    console.log('[precompute] Готово. Пример:', HEROES[0].name, {
        power: HEROES[0].power,
        stars_power: HEROES[0].stars_power,
        stars_wealth: HEROES[0].stars_wealth,
        ranks_hp: HEROES[0].ranks.hp
    });
}

// ========== ХЕЛПЕРЫ ДЛЯ ЭФФЕКТОВ ==========
// Есть ли у героя хотя бы одна корона global_top15 (по любому стату)
function hasCrown(hero) {
    if (!hero || !hero.ranks) return false;
    return ['hp', 'arm', 'dmg', 'gold'].some(s => hero.ranks[s].some(r => r.type === 'global'));
}

// Сколько всего значков (малых топов и корон) — нужно Лайтару и Полурослику
function countBadges(hero) {
    if (!hero || !hero.ranks) return { small: 0, crowns: 0, total: 0 };
    let small = 0, crowns = 0;
    ['hp', 'arm', 'dmg', 'gold'].forEach(s => {
        hero.ranks[s].forEach(r => {
            if (r.type === 'global') crowns++;
            else small++;
        });
    });
    return { small, crowns, total: small + crowns };
}

// HTML-строка со значками (для UI)
function ranksHTML(hero) {
    if (!hero || !hero.ranks) return '';
    const all = [];
    ['hp', 'arm', 'dmg', 'gold'].forEach(s => all.push(...hero.ranks[s]));
    if (all.length === 0) return '';
    return all.map(r =>
        `<span class="rank-badge ${r.cls} ${r.rank === 1 ? 'top1' : ''}">${r.icon}#${r.rank}</span>`
    ).join('');
}

// ========== ЭКСПОРТ ==========
if (typeof window !== 'undefined') {
    window.getStamina = getStamina;
    window.getOnslaught = getOnslaught;
    window.getPower = getPower;
    window.getAbsolute = getAbsolute;
    window.getStarsPower = getStarsPower;
    window.getStarsWealth = getStarsWealth;
    window.precomputeAll = precomputeAll;
    window.hasCrown = hasCrown;
    window.countBadges = countBadges;
    window.ranksHTML = ranksHTML;
}

// Автозапуск после загрузки data.js
if (typeof window !== 'undefined' && typeof HEROES !== 'undefined') {
    precomputeAll();
}
