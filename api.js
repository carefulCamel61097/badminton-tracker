/* The BWF request layer.
 *
 * All data here belongs to BWF. This is an unofficial fan tool: the API is
 * undocumented, unversioned and can change without notice, so every call fails
 * loudly rather than rendering a confident blank page.
 *
 * Etiquette is not optional and is enforced structurally rather than by
 * convention — there is no way to reach the API from this app that bypasses the
 * queue. BWF rate-limits bursts (observed at ~12 rapid requests, which start
 * coming back with empty bodies), so everything is serialised with a 320ms gap
 * and cached.
 */

import {
  parseSeason, settleWinnerOrder, scheduleFromYear, dayOf,
  scheduleSlot, scheduleOff, onSeniorCircuit, reviveFinals,
} from './model.js';

export const API = 'https://extranet-lv.bwfbadminton.com/api';

/* BWF's asset hosts. Flags and player photographs are served from these and are
   hotlinked rather than copied: they are BWF's images, the tool credits BWF,
   and re-hosting somebody else's photographs would be the worse choice.
   ⚠️ Both 403 a plain HTTP client the same way the API does — they load in a
   browser and nowhere else, so a curl check of one of these URLs means nothing. */
const FLAG_HOST = 'https://extranet.bwf.sport/docs/flags-svg';

/** A country_model to a flag image, or '' if BWF did not name one. */
export function flagUrl(country) {
  const file = country && country.flag_name_svg;
  return file ? `${FLAG_HOST}/${file}` : '';
}

/**
 * The player's photograph. `url_cloudinary` is a square 308px crop made for
 * exactly this; the others are the full-frame original, which is portrait and
 * has to be cropped by CSS.
 */
export function avatarUrl(avatar) {
  if (!avatar) return '';
  return avatar.url_cloudinary || avatar.url_thumbnail || avatar.url_original || '';
}

/** BWF returns some names as markup. Take the text and let the page escape it. */
function plainName(model) {
  const raw = (model && (model.name_display || model.name_display_bold)) || '';
  return String(raw).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

const REQ_GAP_MS = 320;
const CACHE_TTL_MS = 5 * 60 * 1000;
const RANK_TTL_MS = 12 * 60 * 60 * 1000;   // ranking tables move once a week
const CACHE_PREFIX = 'bst:';
const SEASON_PREFIX = CACHE_PREFIX + 's:';

/* ⚠️ **Bump this whenever `parseSeason`'s output changes shape.** A stored
   season is the parsed form, not BWF's payload, so a reader that has one from
   before a field was added would be handed a season missing it — and, because
   past seasons never expire, would keep being handed it. The version rides
   *inside* the record rather than in the key, so the old copy is overwritten by
   the new one instead of sitting there unreachable until the quota runs out. */
const SEASON_V = 1;

const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ============================ the queue ============================

   Two lanes, not one chain. Background work — every tournament's draw ladder,
   a whole season of them — would otherwise sit in front of whatever the user
   just clicked and leave the view spinning. Anything the visible view needs
   goes in the fast lane.

   ⚠️ **The low lane is FIFO and can be tens deep.** Measured 3 Sep 2026: one
   uncached player search issued while a career was loading took **10.5
   seconds**, because it queued behind that career's draw ladders at 320ms
   apiece. Anything a reader is *waiting on* — which includes typing — belongs
   in the fast lane however cheap it looks.
   ================================================================ */

const lanes = { high: [], low: [] };
let laneBusy = false;

function pumpLanes() {
  if (laneBusy) return;
  const job = lanes.high.shift() || lanes.low.shift();
  if (!job) return;
  laneBusy = true;
  job.run().then(job.resolve, job.reject).finally(() => {
    setTimeout(() => { laneBusy = false; pumpLanes(); }, REQ_GAP_MS);
  });
}

function enqueue(run, priority) {
  return new Promise((resolve, reject) => {
    lanes[priority === 'low' ? 'low' : 'high'].push({ run, resolve, reject });
    pumpLanes();
  });
}

/** How much work is outstanding — the status line reads this. */
export function queueDepth() {
  return lanes.high.length + lanes.low.length + (laneBusy ? 1 : 0);
}

/* ============================ the cache ============================

   sessionStorage for most things, so a re-render is free and a reload is
   honest. Ranking data goes to localStorage on a 12-hour TTL because it only
   changes weekly and it is the most expensive thing here to rebuild.
   ================================================================ */

function store(persist) {
  try { return persist ? localStorage : sessionStorage; } catch { return null; }
}

function cacheGet(key, persist, ttl) {
  const s = store(persist);
  if (!s) return null;
  try {
    const raw = s.getItem(key);
    if (!raw) return null;
    const { t, v } = JSON.parse(raw);
    if (Date.now() - t > ttl) return null;
    return v;
  } catch { return null; }
}

function cacheSet(key, value, persist) {
  const s = store(persist);
  if (!s) return;
  try { s.setItem(key, JSON.stringify({ t: Date.now(), v: value })); }
  catch { /* quota — caching is best-effort, never a failure */ }
}

/**
 * Serialised, cached GET. Retries once on an empty body, which is the shape a
 * rate-limit rejection takes here rather than a 429.
 *
 * @param {object} [opts]
 * @param {'high'|'low'} [opts.priority]  lane; defaults to high
 * @param {boolean} [opts.fresh]   skip the cache read but still write, for a
 *   live refresh that is asking precisely because the cached copy is stale
 * @param {boolean} [opts.persist] use the 12-hour localStorage cache
 * @param {boolean} [opts.store]   `false` to neither read nor write the raw
 *   payload, for a caller that keeps a better cache of its own — see
 *   `loadSeason`, where the raw copy is nine times the size of the one that
 *   actually gets read
 */
export function getJSON(path, params, opts = {}) {
  const qs = new URLSearchParams(params || {}).toString();
  const url = `${API}/${path}${qs ? '?' + qs : ''}`;
  const key = CACHE_PREFIX + url;
  const ttl = opts.persist ? RANK_TTL_MS : CACHE_TTL_MS;

  const store = opts.store !== false;

  const hit = opts.fresh || !store ? null : cacheGet(key, opts.persist, ttl);
  if (hit !== null) return Promise.resolve(hit);

  /* ⚠️ Two goes by default, because the retry is there for **rate limiting** —
     BWF answers 200 with an empty body — and a second ask a moment later gets
     the data. `tries: 1` is for a call whose failure is known not to be
     transient, where the 1.2s wait buys nothing and delays the fallback. */
  const tries = Math.max(1, Number(opts.tries) || 2);
  const run = async () => {
    for (let attempt = 0; attempt < tries; attempt++) {
      if (attempt) await sleep(1200);
      try {
        const res = await fetch(url, { method: 'GET', mode: 'cors', credentials: 'omit' });
        if (!res.ok) continue;
        const text = await res.text();
        if (!text.trim()) continue;              // rate-limited -> retry once
        const data = JSON.parse(text);
        if (store) cacheSet(key, data, opts.persist);
        return data;
      } catch (e) {
        if (attempt) throw e;
      }
    }
    throw new Error('No data from BWF for ' + path);
  };

  return enqueue(run, opts.priority);
}

/* ======================== the seasons a reader has already paid for ========

   A career is one request per year — twenty-one of them, serialised at 320ms,
   before the strip is whole — and the answer to twenty of those questions is
   **never going to change again**. The 2012 season is over. It will read the
   same in 2030.

   ⚠️ What is stored is the **parsed** season, not BWF's payload. Measured
   across the recorded fixture set — 41 careers, 186 seasons — a career is 237KB
   of raw JSON on average and reaches 1MB, against 25KB parsed: a ratio of
   **nine to ten times**. Against a ~5MB origin budget that is the difference
   between holding five careers and holding fifty, and the raw form carries
   nothing the app ever looks at twice.

   ⚠️ **A finished season has no expiry**, because a time-to-live is a guess at
   how long a fact stays true and this fact does not stop being true. Only the
   season being played now gets one. That is what turns a second visit to a
   career into a single request instead of twenty-one.

   ⚠️ BWF does occasionally correct an old result. The version stamp above is
   the deliberate way to invalidate everything at once, and `fresh: true` is the
   way to overrule a single season without waiting for a release.
   ==================================================================== */

/**
 * How long a stored season stays good, in ms, or `null` for "for ever".
 *
 * Pure, and takes the year rather than reading the clock, so the rule can be
 * checked without waiting for a January.
 */
export function seasonTtl(year, thisYear) {
  return Number(year) < Number(thisYear) ? null : CACHE_TTL_MS;
}

const seasonKey = (playerId, year) => `${SEASON_PREFIX}${playerId}:${year}`;

function seasonGet(playerId, year, ttl) {
  const s = store(true);
  if (!s) return null;
  try {
    const raw = s.getItem(seasonKey(playerId, year));
    if (!raw) return null;
    const rec = JSON.parse(raw);
    // A record written by an older parse is a miss, and the write that follows
    // replaces it.
    if (!rec || rec.v !== SEASON_V || !Array.isArray(rec.d)) return null;
    if (ttl != null && Date.now() - rec.t > ttl) return null;
    return rec.d;
  } catch { return null; }
}

/**
 * The oldest quarter of the stored seasons, dropped. Returns how many went.
 *
 * ⚠️ **Oldest stored, not least recently read.** True recency would mean a
 * write on every cache *hit*, which costs a serialisation on the fast path and
 * can itself throw when the store is full — paying to record that something was
 * cheap. Re-reading a season it has dropped rewrites it, so the effect over a
 * few visits is the same: what a reader keeps coming back to stays.
 *
 * ⚠️ A quarter, not one. Evicting a single entry per failed write turns one
 * slow career into hundreds of `setItem` attempts against a full store.
 */
function evictSeasons(s, keep) {
  const mine = [];
  for (let i = 0; i < s.length; i++) {
    const k = s.key(i);
    if (!k || k.indexOf(SEASON_PREFIX) !== 0 || k === keep) continue;
    let t = 0;
    try { t = Number(JSON.parse(s.getItem(k)).t) || 0; } catch { t = 0; }
    mine.push({ k, t });
  }
  if (!mine.length) return 0;
  mine.sort((a, b) => a.t - b.t);
  const doomed = mine.slice(0, Math.max(1, Math.ceil(mine.length / 4)));
  for (const { k } of doomed) s.removeItem(k);
  return doomed.length;
}

/**
 * ⚠️⚠️ **Full when it fills, rather than silently stopping.** `cacheSet`
 * swallows a quota error, which is right for a five-minute copy of one payload
 * and wrong here: the seasons that never expire would fill the budget once and
 * then every career after that would go uncached for ever, with nothing to say
 * so. So a failed write makes room and tries again.
 *
 * ⚠️ **And keeps trying.** One round of eviction is not enough on its own —
 * dropping a quarter of a store that is a hair too full leaves it a hair too
 * full, and the season that prompted the eviction is the one that ends up
 * missing. It stops when a write succeeds or when there is nothing left to
 * drop, so it always terminates.
 */
function seasonSet(playerId, year, list) {
  const s = store(true);
  if (!s) return false;
  const key = seasonKey(playerId, year);
  const rec = JSON.stringify({ v: SEASON_V, t: Date.now(), d: list });
  for (;;) {
    try { s.setItem(key, rec); return true; } catch { /* full — make room */ }
    let freed = 0;
    try { freed = evictSeasons(s, key); } catch { return false; }
    if (!freed) return false;
  }
}

/**
 * What the cache is holding, for anyone who wants to see it working.
 *
 * ⚠️ `bytes` counts the stored strings, not the browser's own accounting, which
 * charges for keys as well and in UTF-16. It is the right order of magnitude
 * and not a quota.
 */
export function seasonsHeld() {
  const s = store(true);
  const out = { seasons: 0, bytes: 0 };
  if (!s) return out;
  try {
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i);
      if (!k || k.indexOf(SEASON_PREFIX) !== 0) continue;
      out.seasons++;
      out.bytes += (s.getItem(k) || '').length;
    }
  } catch { /* best effort */ }
  return out;
}

/** Everything this cache holds, dropped. The way back if BWF corrects a result. */
export function forgetSeasons() {
  const s = store(true);
  if (!s) return 0;
  const doomed = [];
  try {
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i);
      if (k && k.indexOf(SEASON_PREFIX) === 0) doomed.push(k);
    }
    for (const k of doomed) s.removeItem(k);
  } catch { /* best effort, like every other write here */ }
  return doomed.length;
}

/* ============================ player ============================ */

/**
 * One player's season, oldest first.
 *
 * drawCount=1 is what makes `results` come back as a plain array rather than a
 * paginated object (Part 3.5); parseSeason tolerates both regardless.
 *
 * ⚠️ The cache holds the season **with its team events**, and the caller's
 * `includeTeam` is applied on the way out rather than on the way in. A stored
 * copy has to answer every caller that asks for it, and one written by a caller
 * that did not want team ties would quietly hide them from one that does.
 */
export async function loadSeason(playerId, year, opts = {}) {
  const ttl = seasonTtl(year, new Date().getFullYear());
  const kept = opts.fresh ? null : seasonGet(playerId, year, ttl);
  if (kept) return withTeam(kept, opts);

  const raw = await getJSON('vue-player-tournaments', {
    playerId, isPara: 0, drawCount: 1, activeTab: 0, tmtYear: year,
    /* ⚠️ The raw payload is not stored at all. Every read of it goes through
       the cache above, so a second copy nine times the size would be written,
       never looked at, and counted against the same browser. */
  }, { store: false, ...opts });

  const season = parseSeason(raw);
  seasonSet(playerId, year, season);
  return withTeam(season, opts);
}

/* The one line of `parseSeason` that cannot be baked into a stored season. */
const withTeam = (season, opts) =>
  (opts.includeTeam === false ? season.filter(t => !t.team) : season);

/**
 * Who a player id belongs to: name, country and slug.
 *
 * Everything the season needs is in vue-player-tournaments, so this is a
 * nicety — but a strip that never says whose season it is asks the reader to
 * recognise a five-digit id. Rides the low lane and is allowed to fail.
 */
export async function loadPlayer(playerId, opts = {}) {
  const raw = await getJSON('vue-player-summary', {
    playerId, isPara: 0, drawCount: 5,
  }, opts);
  const r = (raw && raw.results) || raw;
  if (!r || r.name_display == null) return null;
  const country = r.country_model || {};
  return {
    id: String(r.id != null ? r.id : playerId),
    name: r.name_display || '',
    slug: r.slug || '',
    country: country.name || '',
    countryCode: country.code_iso3 || '',
    flag: flagUrl(country),
    avatar: avatarUrl(r.avatar),
    born: String(r.date_of_birth || '').slice(0, 10) || null,
    age: ageOn(r.date_of_birth),
  };
}

/**
 * Whole years between a date of birth and today.
 *
 * BWF sends "1996-02-28 00:00:00". Compared as numbers rather than by
 * subtracting milliseconds: a birthday is a calendar event, and dividing by the
 * length of a year gets it wrong for anyone born on the 29th of February.
 */
export function ageOn(dateOfBirth, today = new Date()) {
  const m = String(dateOfBirth || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const [, y, mo, d] = m.map(Number);
  let age = today.getFullYear() - y;
  const md = (today.getMonth() + 1) * 100 + today.getDate();
  if (md < mo * 100 + d) age--;
  return age >= 0 && age < 120 ? age : null;
}

/**
 * The ranking categories, which are *not* the draw ids: MS 6, WS 7, MD 8,
 * WD 9, XD 10. rankId 2 is the BWF World Rankings (9 is the Race to Finals).
 */
export const RANKING_CATEGORIES = [
  { id: 6,  race: 57, code: 'MS', label: "Men's singles",   doubles: false },
  { id: 7,  race: 58, code: 'WS', label: "Women's singles", doubles: false },
  { id: 8,  race: 59, code: 'MD', label: "Men's doubles",   doubles: true },
  { id: 9,  race: 60, code: 'WD', label: "Women's doubles", doubles: true },
  { id: 10, race: 61, code: 'XD', label: 'Mixed doubles',   doubles: true },
];

export const rankingFor = drawCode =>
  RANKING_CATEGORIES.find(c => c.code === String(drawCode || '').toUpperCase()) || null;

/**
 * A player's current BWF World Ranking in one discipline, or null.
 *
 * Returns `{results: 12}` for a ranked player and `{results: "-"}` otherwise —
 * including when the discipline is not one they play, so this must never be
 * asked before the discipline is known, nor cached against the player alone.
 *
 * ⚠️ **A doubles ranking only resolves against `player1_id`.** Asking as the
 * other half of the pair returns "-", not the pair's rank, and in mixed doubles
 * BWF stores the man as player1 — so querying by the woman silently yields
 * nothing. The caller has to retry with the partner and label the figure as the
 * pair's; see `loadLastMatch` for where a partner comes from.
 */
export async function loadWorldRank(playerId, rankingEvent, opts = {}) {
  const raw = await getJSON('vue-player-ranking-current', {
    playerId, isPara: 0, rankingEvent,
  }, { priority: 'low', ...opts });
  const v = raw && raw.results;
  // Number(null) is 0 and Number('') is 0, so the empty answers have to be
  // ruled out before the conversion rather than after it. There is no rank 0.
  if (v == null || v === '' || v === '-') return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * A player's place in the HSBC Race to Finals, or null.
 *
 * ⚠️ There is no race variant of `vue-player-ranking-current`: it answers for
 * the world ranking categories and returns "-" for everything else, including
 * the race ids. The race standing has to come from the ranking *table*, which
 * `searchKey` can be pointed at.
 *
 * ⚠️ Unlike `vue-popular-players`, this search matches the **whole displayed
 * name** — "SHI Yu Qi" finds exactly one row here and nothing at all there.
 *
 * The row is matched back by id rather than by name, because a search for a
 * common surname returns several and a doubles row holds two players.
 */
export async function loadRaceRank(playerId, name, raceCat, opts = {}) {
  const cat = RANKING_CATEGORIES.find(c => c.race === Number(raceCat));
  if (!name || !cat) return null;

  const raw = await getJSON('vue-rankingtable', {
    rankId: 9, catId: raceCat, page: 1, drawCount: 1,
    searchKey: name, publicationId: 0,
    doubles: cat.doubles, pageKey: 10,
  }, { priority: 'low', persist: true, ...opts });

  const r = raw && raw.results;
  const rows = Array.isArray(r) ? r : (r && Array.isArray(r.data)) ? r.data : [];
  const me = String(playerId);
  const mine = rows.find(row =>
    String(row.player1_id) === me || String(row.player2_id) === me);
  const rank = Number(mine && mine.rank);
  return Number.isFinite(rank) ? rank : null;
}

/**
 * The top of a ranking table, as a shortcut to the players most people arrive
 * looking for.
 *
 * ⚠️ **`pageKey` is the page size**, and was being sent as a hardcoded 10 while
 * a comment here claimed paging was locked at 15. Measured 3 Sep 2026: it
 * answers 10, 15, 20, 30, 50 and 100 rows, each starting from rank 1, and
 * `page` still walks on top of it — so the top 50 of a discipline is **one 33KB
 * request** rather than five. Rankings move once a week, which is what the
 * twelve-hour store is for.
 *
 * ⚠️ A doubles row is a *pair*: two players, either of whom might be the one
 * being looked for, so both are returned rather than assuming the first.
 */
export async function loadTopRanked(catId, { count = 10, ...opts } = {}) {
  const cat = RANKING_CATEGORIES.find(c => c.id === Number(catId));
  /* Ask for exactly what is wanted. Clamped to what the endpoint was seen to
     answer: below 10 is untested and above 100 unnecessary. */
  const pageKey = Math.min(100, Math.max(10, Number(count) || 10));
  const raw = await getJSON('vue-rankingtable', {
    rankId: 2, catId, page: 1, drawCount: 1,
    searchKey: '', publicationId: 0,
    doubles: !!(cat && cat.doubles), pageKey,
  }, { priority: 'low', persist: true, ...opts });

  const r = raw && raw.results;
  const rows = Array.isArray(r) ? r : (r && Array.isArray(r.data)) ? r.data : [];

  return rows.slice(0, count).map(row => ({
    rank: row.rank,
    players: [[row.player1_model, row.p1_country_model], [row.player2_model, row.p2_country_model]]
      .filter(([p]) => p && p.id != null)
      .map(([p, c]) => ({
        id: String(p.id),
        name: plainName(p),
        slug: p.slug || '',
        country: (c && c.name) || '',
        flag: flagUrl(c),
      }))
      .filter(p => p.name),
  })).filter(row => row.players.length);
}

/**
 * The players most people are looking for, as one flat list.
 *
 * ⚠️ **This exists because BWF's search is alphabetical, not relevant.**
 * `vue-popular-players` returns page 1 of a list ordered by given name, so
 * measured on 3 September 2026: "viktor" put Viktor AXELSEN at index **13** of
 * 30, "axelsen" put Rikke AXELSEN above him, and "chen" and "an" did not
 * contain CHEN Yu Fei or AN Se Young **at all** — the reigning world number
 * ones, absent from their own names. No amount of re-sorting the answer fixes
 * that; the player is not in it.
 *
 * So the top of each ranking is held locally and matched first. It is also
 * instant, which is the other half of the problem: the network answer is
 * 400ms–1.2s away and until it lands the box has nothing to show.
 *
 * ⚠️ **It cannot replace the search, only precede it.** The two careers this
 * project exists to compare — LIN Dan and LEE Chong Wei — are retired and in no
 * ranking table at all, and so is everybody else worth looking up historically.
 *
 * One request per discipline, five in all, ~33KB each and cached for twelve
 * hours. A doubles row is a pair, so those three yield 100 players apiece.
 */
export async function loadRoster({ count = 50, ...opts } = {}) {
  const lists = await Promise.all(RANKING_CATEGORIES.map(async cat => {
    try {
      const rows = await loadTopRanked(cat.id, { count, ...opts });
      return rows.flatMap(row => row.players.map(p => ({
        ...p, rank: row.rank, draw: cat.code,
      })));
    } catch {
      // One discipline failing is not the roster failing; the rest still help.
      return [];
    }
  }));

  /* Deduplicated on id, keeping the best rank: a player can be in two tables —
     a singles player who also plays mixed — and should be one suggestion at
     their strongest ranking, not two at different ones. */
  const by = new Map();
  for (const p of lists.flat()) {
    const seen = by.get(p.id);
    if (!seen || (p.rank || 999) < (seen.rank || 999)) by.set(p.id, p);
  }
  return [...by.values()].sort((a, b) => (a.rank || 999) - (b.rank || 999));
}

/* ============================ tournaments ============================ */

/**
 * A tournament's draws, keyed on its **code** (the GUID) rather than its id —
 * unlike vue-tournament-draw-data, which takes tmtId.
 *
 * This is what lets the season strip say how far a player got against the
 * ladder that tournament actually had, instead of inferring it. Draw sizes for
 * a played tournament are a historical fact and never change, so they get the
 * twelve-hour store rather than the five-minute one, and the low lane: the
 * strip is already on screen by the time these are asked for.
 */
export function loadDraws(tournamentCode, opts = {}) {
  return getJSON('tournaments/draws', {
    tournament_code: tournamentCode,
  }, { priority: 'low', persist: true, ...opts });
}

/**
 * The player's most recent match, which is the only place a **partner** is
 * exposed: the season endpoint names the discipline but never the second
 * player. Returns `{discipline, partner:{id,name}, opponents:[…]}` or null.
 *
 * `results` here is a single match object, not an array — the polymorphic
 * `results` trap wearing a third face.
 */
export async function loadLastMatch(playerId, opts = {}) {
  const raw = await getJSON('vue-player-match-previous', {
    playerId, isPara: 0, drawCount: 5, activeTab: 0,
  }, opts);

  const r = raw && raw.results;
  const m = Array.isArray(r) ? r[0] : r;
  if (!m) return null;

  const who = p => (p && p.id != null ? { id: String(p.id), name: p.name_display || '' } : null);
  const t1 = [who(m.t1p1_player_model), who(m.t1p2_player_model)].filter(Boolean);
  const t2 = [who(m.t2p1_player_model), who(m.t2p2_player_model)].filter(Boolean);

  const me = String(playerId);
  const mine = t1.some(p => p.id === me) ? t1 : t2.some(p => p.id === me) ? t2 : null;
  if (!mine) return null;

  return {
    discipline: String((m.draw_model || {}).name || '').toUpperCase(),
    round: m.round_name || '',
    partner: mine.find(p => p.id !== me) || null,
    opponents: (mine === t1 ? t2 : t1),
  };
}

/**
 * Player search across BWF's whole player database.
 *
 * `vue-rankingtable&searchKey=` also searches, but only within one ranking
 * category, so finding an arbitrary player would mean five calls and would
 * still miss anyone unranked. This endpoint is one call and covers everybody —
 * it returns players with no ranking and none since 2015.
 *
 * ⚠️⚠️ **It matches against a given-name-first form, whichever way BWF displays
 * the name elsewhere.** AN Se Young is stored here as "Se Young AN" and SHI Yu
 * Qi as "Yu Qi SHI", so searching either of them the way the rest of the site
 * writes them — surname first, which is how anybody would type a Korean or
 * Chinese name — returns **nothing at all**.
 *
 * So a multi-word query that comes back empty is retried **rotated**: the first
 * word moved to the end. "an se young" becomes "se young an", which is a
 * substring of what BWF holds. Failing that, the longest single word, which
 * catches the orderings the rotation does not.
 *
 * ⚠️ Falling back to one word is a last resort rather than the first move,
 * because results arrive **alphabetically by given name across 44 pages** for a
 * query like "shi" — 1310 of them — and the player being looked for is
 * generally not on page one. A query that matches precisely is worth far more
 * here than a broad one.
 *
 * What does come back is ordered on arrival: whole-word matches first, then
 * names that begin with the query, then the rest.
 */
export async function searchPlayers(query, opts = {}) {
  const q = String(query || '').trim();
  if (q.length < 2) return [];

  const ask = async key => {
    /* ⚠️ The **fast** lane. This is somebody typing: it is the most obviously
       interactive request the app makes, and on the low lane it queued behind a
       loading career's draw ladders for over ten seconds. */
    const raw = await getJSON('vue-popular-players', {
      searchKey: key, activeTab: 1, page: 1,
    }, { priority: 'high', persist: true, ...opts });
    const r = raw && raw.results;
    return Array.isArray(r) ? r
      : (r && Array.isArray(r.data)) ? r.data
      : (raw && raw.pagination && Array.isArray(raw.pagination.data)) ? raw.pagination.data
      : [];
  };

  const words = q.split(/\s+/).filter(Boolean);
  let rows = await ask(q);

  if (!rows.length && words.length > 1) {
    rows = await ask(words.slice(1).concat(words[0]).join(' '));
  }
  if (!rows.length && words.length > 1) {
    const longest = words.slice().sort((a, b) => b.length - a.length)[0];
    if (longest.length >= 2) rows = await ask(longest);
  }

  const needle = q.toLowerCase();
  const players = rows.map(p => {
    const c = p.country_model || {};
    return {
      id: String(p.id),
      name: plainName(p),
      slug: p.slug || '',
      country: c.name || '',
      countryCode: c.code_iso3 || '',
      flag: flagUrl(c),
    };
  }).filter(p => p.id && p.name);

  const score = p => {
    const n = p.name.toLowerCase();
    const words = n.split(/\s+/);
    if (words.includes(needle)) return 0;
    if (words.some(w => w.startsWith(needle))) return 1;
    if (n.startsWith(needle)) return 2;
    return 3;
  };
  return players.sort((a, b) => score(a) - score(b) || a.name.length - b.name.length);
}

/* ============================ the winners' file ============================

   ⚠️ **Not a BWF call.** `data/winners-MS.json` is harvested by
   `tools/harvest-winners.mjs` and committed. Finding the winner of a tournament
   means asking for a day's order of play per tournament per season — a few
   hundred calls — and none of it ever changes once a final has been played. So
   it happens once, offline, and arrives here as one static file from this
   origin: no queue, no etiquette, no rate limit.
   ==================================================================== */

const winnerFiles = new Map();

/**
 * The harvested winners for one discipline. Fetched once per page load.
 *
 * ⚠️ Passed through `settleWinnerOrder` on the way out, and this is the only
 * place that happens. BWF lists a partnership in whichever order it feels like
 * and the split square draws them in the order it is given, so without this the
 * same pair swaps faces halfway along a row. Settling it here means the board,
 * the era band, the score chart and every export are looking at one order
 * without any of them having to know there was ever a question.
 */
export function loadWinners(code = 'MS') {
  const key = String(code).toUpperCase();
  if (!winnerFiles.has(key)) {
    winnerFiles.set(key, fetch(`data/winners-${key}.json`, { cache: 'no-cache' })
      .then(r => {
        if (!r.ok) throw new Error(`no harvested winners for ${key} on this server`);
        return r.json();
      })
      .then(settleWinnerOrder)
      .catch(e => { winnerFiles.delete(key); throw e; }));
  }
  return winnerFiles.get(key);
}

/* ============================ one season's podiums ============================

   ⚠️ **Not a BWF call either.** `data/podium-<year>.json` is harvested by
   `tools/harvest-podiums.mjs` and committed, for the reasons the winners file
   gives — none of it changes once a final has been played.

   ⚠️ **One file per season, fetched on demand**, because the Year view draws
   one season at a time and these files are four competitors an event rather
   than one. Two are wanted at once: the season being drawn and the one after
   it, because the season-ending Finals belongs to the season it *concludes* and
   the 2020 edition was played in January 2021. See `podiumSeason`.

   ⚠️ **No `settlePodiumOrder` here**, unlike `loadWinners`. Which way round to
   draw a pair is settled across all the files in hand, and only the caller
   knows which those are — so it happens in `podiumSeason`, once, with both.
   ==================================================================== */

const podiumFiles = new Map();

/** One season's podiums. Rejects where there is no file, which is not an error. */
export function loadPodium(year) {
  const key = String(year);
  if (!podiumFiles.has(key)) {
    podiumFiles.set(key, fetch(`data/podium-${key}.json`, { cache: 'no-cache' })
      .then(r => {
        if (!r.ok) throw new Error(`no harvested podiums for ${key} on this server`);
        return r.json();
      })
      .catch(e => { podiumFiles.delete(key); throw e; }));
  }
  return podiumFiles.get(key);
}

/* ============================ the Finals's field ============================

   ⚠️ **Not a BWF call either**, and this one is the furthest from being one.
   `data/finals-<season>-<CODE>.json` holds eight competitors *and their whole
   careers* — sixteen of them in the doubles — walked offline by
   `tools/harvest-finals.mjs`. Fetched live that is about 240 requests and over
   a minute of serialised waiting; from this origin it is one file.

   ⚠️ **One file per discipline**, fetched on demand, because a reader who opens
   the page for the men's doubles should not pay for the other four. The men's
   doubles file is the largest at sixteen careers.
   ==================================================================== */

const finalsFiles = new Map();

/**
 * The harvested Finals field for one discipline, revived into the app's own
 * shape. Fetched once per page load.
 *
 * ⚠️ `reviveFinals` on the way out, and this is the only place it happens: what
 * the file stores is `parseSeason`'s output with the derived fields stripped,
 * and every view downstream has to be looking at the same revived shape the
 * Seasons page holds or the two pages can disagree about what a tournament is.
 */
export function loadFinals(code, season) {
  const key = `${season}-${String(code).toUpperCase()}`;
  if (!finalsFiles.has(key)) {
    finalsFiles.set(key, fetch(`data/finals-${key}.json`, { cache: 'no-cache' })
      .then(r => {
        if (!r.ok) throw new Error(`no harvested Finals field for ${key} on this server`);
        return r.json();
      })
      .then(reviveFinals)
      .catch(e => { finalsFiles.delete(key); throw e; }));
  }
  return finalsFiles.get(key);
}

/* ============================ the tournament now ============================

   `vue-tmt-schedule` is 1.8 KB and answers the whole question of which
   tournament the app should be showing: the one with live scores, the one
   before it, and the one after, each with BWF's own label.

   ⚠️ It used to say "nothing here has to know today's calendar", and that is no
   longer true — it is true of the *first* call and not of the fallback beneath
   it, which works the three slots out of a year's tournament list because BWF
   will not serve that one route to the deployed origin. See `loadSchedule`.
   ==================================================================== */

/** Every tournament BWF lists for one year, flattened out of its month groups. */
async function yearTournaments(year, opts = {}) {
  const raw = await getJSON('vue-grouped-year-tournaments', { year }, opts);
  return ((raw && raw.results) || []).flatMap(m => m.tournaments || []);
}

/**
 * Which tournament is live, which just finished, which is next.
 *
 * ⚠️⚠️ **The first call fails on the deployed site and the second one is why
 * this page works at all.** `vue-tmt-schedule` is the single route on BWF's API
 * that does not reflect the request origin into `Access-Control-Allow-Origin`:
 * from `https://carefulcamel61097.github.io` it fails CORS outright, while every
 * other route this app touches answers 200 with the origin echoed back and
 * `Vary: Origin` set properly. Measured 6 September 2026 — every attempt, and
 * with `cache: 'reload'` to rule out a stale cached copy. It works from
 * `http://127.0.0.1`, which is why the suite never saw it, and from BWF's own
 * pages. Nothing about the request can be changed to fix it.
 *
 * ⚠️ **Still tried first, every time.** The primary source stays primary: it is
 * one failed request — the retry is turned off below, so it really is one — and
 * the day BWF fixes their edge config the page goes back to their own answer
 * with no release. A client-side flag remembering that the server is broken
 * would outlive the breakage.
 */
export async function loadSchedule(opts = {}) {
  /* ⚠️⚠️ **Two sources, because neither answers the whole question.**
     `vue-tmt-schedule` is good at *next* and *just finished* and is not a list
     of what is on: on 25 Oct 2026 its three slots held the HYLO Open (two days
     away), the Korea Open (nine) and a Super 100, while a Super 750 ran that
     day and appeared nowhere. `vue-tmt-live-scores` is 6.9 KB and its
     `thisWeek` is exactly the missing list. One extra call, and the page stops
     depending on which tournament BWF feels like featuring. */
  const [slots, week] = await Promise.all([
    scheduleSlots(opts),
    thisWeek(opts).catch(() => []),
  ]);
  return Object.assign({}, slots, { thisWeek: week });
}

/**
 * The tournaments running this week, normalised and with the cancelled ones
 * dropped.
 *
 * ⚠️ Normalised through `scheduleSlot` rather than passed raw: these rows spell
 * it `cat_logo`, and `scheduleGroup` reads `catLogo`. Skip that and every row
 * ranks as unknown, which hands the choice back to BWF's ordering.
 */
async function thisWeek(opts = {}) {
  const raw = await getJSON('vue-tmt-live-scores', {}, { tries: 1, ...opts });
  return ((raw && raw.thisWeek) || [])
    .filter(t => t && !scheduleOff(t) && onSeniorCircuit(t))
    .map(scheduleSlot);
}

async function scheduleSlots(opts = {}) {
  try {
    /* ⚠️ **One go, not two.** A route that refuses this origin refuses it every
       time, and the default retry would put a 1.2s wait and a second doomed
       request in front of the fallback on every single load of this page.
       ⚠️ BWF fixed this route's CORS some time between 6 Sep and 25 Oct 2026 and
       it now answers the deployed origin — which is how the French Open went
       missing: the page had been living on the fallback, and the fallback reads
       the whole calendar and so could see it. */
    return await getJSON('vue-tmt-schedule', { drawCount: 1 }, { tries: 1, ...opts });
  } catch {
    const today = new Date().toISOString().slice(0, 10);
    const year = Number(today.slice(0, 4));
    const list = await yearTournaments(year, opts);
    /* ⚠️ December, where the next tournament is in January and this year's list
       cannot see it. Asked only when nothing at all in the year is still ahead,
       so an ordinary week is one extra call and not two. */
    const more = list.some(t => dayOf(t.start_date) > today)
      ? [] : await yearTournaments(year + 1, opts);
    return scheduleFromYear(list.concat(more), today);
  }
}

/* ---- the draws, and the brackets in them ----

   Two calls, and the first one is not optional bookkeeping.

   ⚠️⚠️ **`drawId` is not the discipline.** The predecessor hardcoded
   `{ms:1, ws:2, md:3, wd:4, xd:5}` and was right for every tournament it ever
   saw — but it only ever saw one, a World Championships with no qualifying.
   Qualification draws are numbered into the *same* sequence, so at the Pontianak
   Indonesia Masters (3 September 2026) the ids run:

     1 MS - Qualification   2 MS   3 WS - Qualification   4 WS   5 MD - Qual …

   i.e. MS is 2 and WS is 4. Asking for `drawId=1` there returns the men's
   qualifying draw — a real payload, with real matches, silently answering a
   different question. The list has to be read; the number cannot be assumed.
*/

/** Every draw at a tournament, main and qualifying, in BWF's own order. */
export function loadDrawList(tmtId, opts = {}) {
  return getJSON('vue-tournament-draws', {
    tmtId, tmtType: 1,
  }, { persist: true, ...opts });
}

/**
 * One draw: the bracket grid, and the flat match list that goes with it.
 *
 * ⚠️ Takes **tmtId**, the number — not the `code` GUID that `tournaments/draws`
 * and `day-matches` take. Both identifiers are in the schedule payload and they
 * are not interchangeable.
 *
 * Not persisted: a bracket fills in through the week, and a twelve-hour copy of
 * a live draw would be showing yesterday's semi-finals.
 */
export function loadDrawData(tmtId, drawId, opts = {}) {
  return getJSON('vue-tournament-draw-data', {
    tmtId, tmtType: 1, drawId, isPara: 0,
  }, opts);
}

/**
 * One day's order of play.
 *
 * ⚠️ `order=2` is what BWF's own tournament page sends, and the array comes
 * back **in the order of play** — see Part 4.7. Do not sort it by `matchTime`:
 * those are flat 50-minute estimates and on some courts they run backwards.
 * `court=0` means every court.
 */
export function loadDayMatches(tournamentCode, date, opts = {}) {
  return getJSON('tournaments/day-matches', {
    tournamentCode, date, order: 2, court: 0,
  }, opts);
}
