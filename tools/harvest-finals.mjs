/* The eight competitors of the season-ending Finals, and their whole careers.
 *
 *   node tools/harvest-finals.mjs                  all five disciplines
 *   node tools/harvest-finals.mjs --draw MD         one of them
 *   node tools/harvest-finals.mjs --season 2026     a season other than this one
 *   node tools/harvest-finals.mjs --field           the field only, no careers
 *
 * ⚠️⚠️ **Why this is a harvest and not a page that fetches.** The Finals page
 * shows eight competitors at once, and in doubles that is sixteen careers. A
 * career is one `vue-player-tournaments` request per year — nothing says which
 * years a player competed in, so the only way to find out is to ask — and the
 * app serialises its requests 320ms apart out of respect for an API that
 * rate-limits bursts. Sixteen careers of eighteen seasons is **240 requests, or
 * about 77 seconds** before the page is whole. Measured against the existing
 * walk in `app.js`, which does exactly this for one player.
 *
 * So the walk happens here, once a day, and the page reads a file. The Seasons
 * page still fetches live for whoever you search for; this is the one view whose
 * subjects are known in advance, which is exactly what makes preloading possible.
 *
 * ⚠️ **One file per discipline**, `data/finals-<season>-<CODE>.json`. The page
 * shows one discipline at a time and a reader who opens it for men's doubles
 * should not pay for the other four. Men's doubles is the largest at sixteen
 * careers.
 *
 * ⚠️⚠️ **The top eight of the race is not the field, and the reader found that
 * before this tool did.** On 30 Nov 2026 the mixed doubles page showed four
 * Chinese pairs. Clause 7.9 of the prospectus allows **two per Member
 * Association**, and grants an invitation to a **reigning World Champion** who
 * has not qualified as of right and is inside the top 20 of the World Rankings.
 * So this reads the standings far deeper than eight — a champion was as deep as
 * race #23 — and `finalsField` applies the rule. See there for the clause in
 * full and for the check against BWF's own published forty.
 *
 * ⚠️ **The field is still provisional.** `rankId: 9` is the race standings and
 * BWF had not drawn the groups on 30 Nov 2026; withdrawals move the line and
 * the race table carries no qualification flag of its own (`qual` was null on
 * every row of all five disciplines). Every file says `"provisional": true`
 * until the tournament's own draw is published, and the page says so too.
 *
 * ⚠️ **The careers are stored as `parseSeason` leaves them**, minus the fields
 * no view reads. Reviving them client-side gives back the same shape the Seasons
 * page holds, so every model function — `gridGroup`, `seasonResults`,
 * `positionInfo` — behaves identically on both pages rather than on a second,
 * subtly different idea of what a tournament is.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, sweepProfiles } from '../tests/browser.mjs';
import {
  parseSeason, FINALS_NAME, finalsField, FINALS_FIELD, FINALS_PER_MEMBER,
  FINALS_WORLD_RANK_DEPTH,
} from '../model.js';

const API = 'https://extranet-lv.bwfbadminton.com/api/';
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SEP = String.fromCharCode(1);

/* Both category sets, because the field needs both tables: the race is
   `rankId 9` with catIds 57..61, and clause 7.9's condition on a reigning
   champion is the *World* Rankings, `rankId 2` with catIds 6..10. Mirrored from
   `RANKING_CATEGORIES` in api.js, which the browser bundle owns and a tool
   cannot import without dragging the fetch layer in. */
const CATS = [
  { code: 'MS', race: 57, world: 6, doubles: false, label: "Men's singles" },
  { code: 'WS', race: 58, world: 7, doubles: false, label: "Women's singles" },
  { code: 'MD', race: 59, world: 8, doubles: true, label: "Men's doubles" },
  { code: 'WD', race: 60, world: 9, doubles: true, label: "Women's doubles" },
  { code: 'XD', race: 61, world: 10, doubles: true, label: 'Mixed doubles' },
];

const arg = (flag, fallback) => {
  const i = process.argv.indexOf(flag);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const has = flag => process.argv.includes(flag);

const SEASON = Number(arg('--season', new Date().getUTCFullYear()));
const ONLY = String(arg('--draw', '')).toUpperCase();
const FIELD_ONLY = has('--field');
const FIELD_SIZE = Number(arg('--size', FINALS_FIELD));
const YEAR_FLOOR = 2005;      // app.js's own floor
const EMPTY_RUN = 2;          // app.js's own rule for the end of a career

const want = ONLY ? CATS.filter(c => c.code === ONLY) : CATS;
if (!want.length) {
  console.error(`--draw ${ONLY} is not one of ${CATS.map(c => c.code).join(', ')}`);
  process.exit(2);
}

sweepProfiles({ quiet: true });
const b = await launch({ port: 9472, tag: 'finals' });
await b.send('Page.navigate', { url: 'https://bwfworldtour.bwfbadminton.com/' }, b.sessionId);
await b.until('document.readyState === "complete"', { timeout: 40000 });
await b.wait(5000);

let calls = 0;
async function get(q) {
  for (let attempt = 0; attempt < 3; attempt++) {
    await b.wait(340);
    calls++;
    const out = await b.ev('(async () => { const r = await fetch('
      + JSON.stringify(API) + ' + ' + JSON.stringify(q)
      + ', { headers: { accept: "application/json" } });'
      + ' return r.status + String.fromCharCode(1) + (await r.text()).slice(0, 2000000); })()');
    if (typeof out === 'string') {
      const i = out.indexOf(SEP);
      const status = Number(out.slice(0, i));
      try { return { status, json: JSON.parse(out.slice(i + 1)) }; } catch { /* refused */ }
      if (status === 200) return { status, json: null };
    }
    await b.wait(1500);
  }
  return { status: 0, json: null };
}

/* BWF's list endpoints answer three ways: a bare array, `{results: [...]}` and
   `{results: {data: [...]}}`. Every reader of them has to cope with all three. */
const rowsOf = j => {
  const r = (j && (j.results != null ? j.results : j)) || [];
  return Array.isArray(r) ? r : (Array.isArray(r.data) ? r.data : []);
};

const stripTags = s => String(s == null ? '' : s).replace(/<[^>]*>/g, '').trim();

/**
 * One player as the file stores them.
 *
 * ⚠️ **The country is not on the player model.** A race-standings row carries
 * `player1_model` with four fields — id, slug, the marked-up name and an avatar
 * — and the country hangs off the *row* as `p1_country_model`, with a flag file
 * name and nothing else. Measured 30 Nov 2026 on `rankId=9&catId=60`: reading
 * `player1_model.country_model` returns undefined and every flag came out
 * blank.
 *
 * ⚠️ The flag is stored as BWF's file name rather than a URL, and rebuilt with
 * `flagUrl` on the way in — the same host every other view uses, named once.
 */
function personOf(m, row, nth) {
  if (!m && !row[`player${nth}_id`]) return null;
  const id = String((m && m.id) || row[`player${nth}_id`] || '');
  if (!id || id === 'null') return null;
  const country = row[`p${nth}_country_model`] || (m && m.country_model) || {};
  const av = (m && m.avatar) || {};
  const p = {
    id,
    n: stripTags(m && (m.name_display || m.name_display_bold || m.name)) || `Player ${id}`,
    c: country.name || '',
  };
  if (country.code_iso3) p.cc = country.code_iso3;
  if (country.flag_name_svg) p.f = country.flag_name_svg;
  const a = av.url_cloudinary || av.url_thumbnail || av.url_original || '';
  if (a) p.a = a;
  return p;
}

/**
 * The two things the standings row does not carry: a date of birth, which the
 * card's meta line turns into an age, and the three-letter country code.
 *
 * One call per player — sixty-four for a whole run — and allowed to fail: an
 * age is a nicety and a card without one is still a card.
 */
async function profileOf(p) {
  const r = await get(`vue-player-summary?playerId=${p.id}&isPara=0&drawCount=1`);
  const s = (r.json && r.json.results) || r.json;
  if (!s) return;
  const born = String(s.date_of_birth || '').slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(born)) p.born = born;
  /* ⚠⚠ **The summary's photograph, not the standings'.** A ranking row's
     `url_cloudinary` is an un-transformed `.jpg` and some of them 404 — LIANG
     Wei Keng and WANG Chang both drew as empty circles. The summary hands back
     the `t_96_player_profile` crop, which is the one `avatarUrl` uses on every
     other page and the one that exists. */
  const av = s.avatar || {};
  const better = av.url_cloudinary || av.url_thumbnail || av.url_original || '';
  if (better) p.a = better;
  const c = s.country_model || {};
  if (!p.cc && (c.code_iso3 || s.nationality)) p.cc = c.code_iso3 || s.nationality;
  if (!p.c && c.name) p.c = c.name;
  if (!p.f && c.flag_name_svg) p.f = c.flag_name_svg;
  if (s.slug) p.slug = s.slug;
}

/** One standings row, in the shape `finalsField` reads. */
function entryOf(row, nth) {
  const players = [
    personOf(row.player1_model, row, 1),
    personOf(row.player2_model, row, 2),
  ].filter(Boolean);
  if (!players.length) return null;
  return {
    rank: Number(row.rank) || nth,
    points: Number(row.points != null ? row.points : row.total_points) || null,
    tournaments: Number(row.tournament_cnt != null ? row.tournament_cnt
      : row.tournaments_count) || null,
    players,
    /* ⚠️ The two fields the rule turns on, and neither is on the player model.
       The Member is the country *name* — by name because BWF's flag file names
       include `india_1`, and whole because “China” and “Chinese Taipei” share a
       prefix and a truncated key counts a Taipei pair against China. */
    member: players[0].c || '',
    ids: players.map(x => String(x.id)),
  };
}

/**
 * One ranking table, as deep as asked.
 *
 * ⚠️ **Deeper than eight, and it has to be.** Every competitor the cap removes
 * pulls one more up — mixed doubles lost two of China's four and reached race
 * #10 — and a reigning champion can be far below that: BAEK Ha Na / LEE So Hee
 * were race #23 and still in the field. BWF serves these fifteen at a time, so
 * this pages until it has `want` rows or the table runs out.
 */
async function tableOf(cat, rankId, catId, want) {
  const rows = [];
  for (let page = 1; page <= Math.ceil(want / 15) + 1; page++) {
    const r = await get(`vue-rankingtable?rankId=${rankId}&catId=${catId}&page=${page}`
      + `&drawCount=1&searchKey=&publicationId=0&doubles=${cat.doubles}&pageKey=15`);
    const got = rowsOf(r.json);
    if (!got.length) {
      if (page === 1) {
        console.log(`  ${cat.code}: rankId ${rankId} came back empty (HTTP ${r.status})`);
      }
      break;
    }
    rows.push(...got);
    if (rows.length >= want || got.length < 15) break;
  }
  return rows.slice(0, want).map((row, i) => entryOf(row, i + 1)).filter(Boolean);
}

/**
 * The reigning World Champions of one discipline, off this project's own
 * committed podium files.
 *
 * ⚠️⚠️ **Read from `data/podium-<year>.json` and not from a press release.** The
 * podium harvest already records every event's winner by player id, which makes
 * the champion a fact the repository holds rather than a name typed into a tool
 * and wrong next August. `tier` 20 is shared by the Olympics and the World
 * Championships, so the name is tested too.
 *
 * ⚠️ **“Reigning” means the most recent, which is not always this season.** An
 * Olympic year has no individual World Championships — 2024 and 2028 — so this
 * walks back until it finds one. The 2026 champion is 2026's.
 */
const WORLDS = /\bworld\s+championships\b/i;
const NOT_WORLDS = /junior|senior|para|masters|team/i;

function championsOf(code) {
  for (let year = SEASON; year >= 2007; year--) {
    const f = path.join(ROOT, 'data', `podium-${year}.json`);
    if (!fs.existsSync(f)) continue;
    let j = null;
    try { j = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { continue; }
    const hit = (j.events || []).find(e => String(e.tier) === '20'
      && WORLDS.test(String(e.name || '')) && !NOT_WORLDS.test(String(e.name || '')));
    if (!hit) continue;
    const w = ((hit.draws || {})[code] || {}).w;
    if (w == null) continue;
    const ids = (Array.isArray(w) ? w : [w]).map(String);
    const named = ids
      .map(id => ((j.players || {})[id] || {}).n || `Player ${id}`)
      .join(' / ');
    return { ids, name: named, event: hit.name, year };
  }
  return null;
}

/* ⚠️ Every tournament page on BWF shares one prefix and the rest is the slug.
   Stored shortened and rebuilt client-side: the url is the longest field on an
   entry, and a career is three hundred of them. */
const URL_PREFIX = 'https://bwfbadminton.com/';
const shortUrl = u => {
  const s = String(u || '');
  return s.startsWith(URL_PREFIX) ? s.slice(URL_PREFIX.length) : s;
};

/**
 * One tournament, reduced to what a view reads.
 *
 * Dropped: `level`, `team` and `short`, which are functions of `cat` and `name`
 * and are recomputed on the way in; and `location`, `code` and `slug`, which no
 * view on this page shows.
 *
 * ⚠⚠ **The game and point totals are kept, and they are what makes the match
 * record honest.** `match_win` counts a round nobody played — a bye, or a
 * walkover — and there is nothing in the match counters to say so. The games
 * say it plainly: AN Se Young's 2026 Japan Open reads `M 1-1` and `G 2-0`,
 * because her R32 win was 21-6 21-9 and the R16 she is recorded as losing was a
 * walkover she never played. See `finalsRecord`.
 */
const trimTmt = t => {
  const o = { i: t.tournamentId, n: t.name, c: t.cat, s: t.start };
  if (t.end && t.end !== t.start) o.e = t.end;
  const u = shortUrl(t.url);
  if (u) o.u = u;
  o.d = (t.draws || []).map(d => {
    const e = { n: d.name, p: d.position, w: d.win, l: d.lose };
    const g = d.games || {};
    if (g.win || g.lose) { e.gw = g.win || 0; e.gl = g.lose || 0; }
    const pt = d.points || {};
    if (pt.player || pt.opponent) { e.pp = pt.player || 0; e.po = pt.opponent || 0; }
    // The raw draw name only differs where it carries something the canonical
    // code drops — "BS U19", "Men's Singles", the bare "Singles" of a team tie
    // — and that difference is what the junior and team tests read.
    if (d.raw && d.raw.toUpperCase() !== d.name) e.r = d.raw;
    return e;
  });
  return o;
};

/** One player's whole career, newest season first, as the file stores it. */
async function careerOf(id, name) {
  const seasons = [];
  let found = 0;
  let empties = 0;
  for (let year = SEASON; year > YEAR_FLOOR; year--) {
    const r = await get(`vue-player-tournaments?playerId=${id}&isPara=0`
      + `&drawCount=1&activeTab=0&tmtYear=${year}`);
    const list = parseSeason(r.json);
    if (!list.length) {
      if (found && ++empties >= EMPTY_RUN) break;
      continue;
    }
    empties = 0;
    found++;
    seasons.push({ y: year, t: list.map(trimTmt) });
  }
  const n = seasons.reduce((a, s) => a + s.t.length, 0);
  console.log(`      ${String(name).slice(0, 28).padEnd(28)} ${String(seasons.length).padStart(2)}`
    + ` seasons, ${String(n).padStart(3)} tournaments`);
  return seasons;
}

/**
 * The Finals itself: when, where, and whether the draw is out.
 *
 * ⚠️ Found by name off the season's calendar rather than by a remembered id.
 * `FINALS_NAME` is the model's own test and is what every other view uses to
 * recognise the event; an id written down in a tool is an id that is wrong next
 * December.
 */
async function eventOf() {
  const r = await get(`vue-grouped-year-tournaments?year=${SEASON}`);
  const groups = rowsOf(r.json);
  const flat = [];
  for (const g of groups) {
    const list = Array.isArray(g) ? g : (g.tournaments || g.data || []);
    for (const t of (Array.isArray(list) ? list : [])) flat.push(t);
    if (!Array.isArray(list) && g && g.name) flat.push(g);
  }
  const hit = flat.find(t => FINALS_NAME.test(String(t.name || '')));
  if (!hit) {
    console.log(`  the ${SEASON} Finals is not on BWF's calendar yet`);
    return null;
  }
  const id = hit.id != null ? String(hit.id) : null;
  let drawn = false;
  if (id) {
    const d = await get(`vue-tournament-draws?tmtId=${id}&tmtType=1`);
    drawn = rowsOf(d.json).length > 0;
  }
  console.log(`  ${hit.name}  ${String(hit.start_date).slice(0, 10)}`
    + ` → ${String(hit.end_date).slice(0, 10)}  tmtId=${id}  draw ${drawn ? 'published' : 'not out'}`);
  return {
    id,
    name: hit.name || '',
    start: String(hit.start_date || '').slice(0, 10),
    end: String(hit.end_date || '').slice(0, 10),
    location: hit.location || [hit.city, hit.country_name].filter(Boolean).join(', '),
    url: shortUrl(hit.tmt_url || hit.url || ''),
    drawn,
  };
}

const today = new Date().toISOString().slice(0, 10);
console.log(`the ${SEASON} World Tour Finals — ${want.map(c => c.code).join(', ')}`);

/* ⚠️⚠️ **The daily job's guard, and the reason it needs one.** These files are
   minified onto one line, as every file in `data/` is, so *any* change rewrites
   all 2MB of them in the diff. Harvested every day of the year that is three
   quarters of a gigabyte of repository a year, for a page about one tournament
   in December.

   So the scheduled run passes `--near 30`: it works only in the window around
   the event, read off the dates already on disk, and does nothing at all the
   rest of the year. A run with no files to read from goes ahead — a guard that
   refused to bootstrap would be a guard that never let the page exist. */
const NEAR = Number(arg('--near', 0));
if (NEAR > 0) {
  const seen = want
    .map(c => path.join(ROOT, 'data', `finals-${SEASON}-${c.code}.json`))
    .filter(f => fs.existsSync(f))
    .map(f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')).event; } catch { return null; } })
    .find(e => e && e.start);
  if (seen) {
    const day = n => {
      const d = new Date(seen.start + 'T00:00:00Z');
      d.setUTCDate(d.getUTCDate() + n);
      return d.toISOString().slice(0, 10);
    };
    const after = new Date(seen.end + 'T00:00:00Z');
    after.setUTCDate(after.getUTCDate() + 3);
    if (today < day(-NEAR) || today > after.toISOString().slice(0, 10)) {
      console.log(`  ${seen.name} runs ${seen.start} to ${seen.end};`
        + ` today is ${today}, which is outside the ${NEAR}-day window. Nothing to do.`);
      b.close();
      process.exit(0);
    }
  }
}

const event = await eventOf();

/* How deep the standings are read. The cap can send the line as far as #14 in
   the worst case (six removed), and a champion can be deeper still; 45 is three
   of BWF's fifteen-row pages and has always been enough. */
const STANDINGS_DEPTH = 45;

for (const cat of want) {
  console.log(`\n=== ${cat.label} ===`);
  const standings = await tableOf(cat, 9, cat.race, STANDINGS_DEPTH);
  if (!standings.length) continue;

  /* The reigning champions, and where they stand in the *World* Rankings —
     which is the ranking clause 7.9's condition names, not the race. */
  const champ = championsOf(cat.code);
  let guaranteed = [];
  if (champ) {
    const world = await tableOf(cat, 2, cat.world, FINALS_WORLD_RANK_DEPTH);
    const at = world.find(r => r.ids.length === champ.ids.length
      && champ.ids.every(id => r.ids.includes(id)));
    champ.worldRank = at ? at.rank : null;
    guaranteed = [{ ids: champ.ids, worldRank: champ.worldRank, why: 'world champion' }];
    console.log(`  reigning world champion: ${champ.name}`
      + ` (${champ.event}) — World Ranking `
      + (champ.worldRank ? `#${champ.worldRank}` : `outside the top ${FINALS_WORLD_RANK_DEPTH}`));
  } else {
    console.log('  no reigning world champion found in the podium files');
  }

  const picked = finalsField(standings, { size: FIELD_SIZE, guaranteed });
  const field = picked.field;
  if (!field.length) continue;

  for (const c of field) {
    console.log(`  ${String(c.rank).padStart(2)}  ${String(c.points ?? '?').padStart(7)}  `
      + c.players.map(p => p.n).join(' / ')
      + (c.seat === 'champion' ? '   ← invited as reigning world champion' : ''));
  }
  for (const c of picked.out) {
    console.log(`  ${String(c.rank).padStart(2)}  ${String(c.points ?? '?').padStart(7)}  `
      + c.players.map(p => p.n).join(' / ')
      + (c.why === 'cap'
        ? `   ← out: ${c.member} already has ${FINALS_PER_MEMBER}`
        : '   ← out: below the line once the champion was seated'));
  }
  for (const g of picked.refused) {
    console.log(`  the reigning champion is outside the top`
      + ` ${FINALS_WORLD_RANK_DEPTH} of the World Rankings, so no invitation`);
  }

  for (const c of field) for (const p of c.players) await profileOf(p);

  if (!FIELD_ONLY) {
    for (const c of field) {
      for (const p of c.players) p.seasons = await careerOf(p.id, p.n);
    }
  }

  const out = path.join(ROOT, 'data', `finals-${SEASON}-${cat.code}.json`);
  /* ⚠️ A `--field` run must not throw the careers away. It is the quick refresh
     — the standings move every week and a career does not — so it merges into
     whatever is on disk, keyed on the player id. */
  if (FIELD_ONLY && fs.existsSync(out)) {
    let had = null;
    try { had = JSON.parse(fs.readFileSync(out, 'utf8')); } catch { had = null; }
    const kept = new Map();
    for (const c of (had && had.competitors) || []) {
      for (const p of c.players || []) if (p.seasons) kept.set(String(p.id), p.seasons);
    }
    let carried = 0;
    for (const c of field) {
      for (const p of c.players) {
        const s = kept.get(String(p.id));
        if (s) { p.seasons = s; carried++; }
      }
    }
    console.log(`  carried ${carried} career${carried === 1 ? '' : 's'} over from the file on disk`);
  }

  fs.writeFileSync(out, JSON.stringify({
    generated: today,
    season: SEASON,
    draw: cat.code,
    label: cat.label,
    /* The race is not the field. True until BWF publishes the draw, and the
       page prints it. */
    provisional: !(event && event.drawn),
    event,
    /* ⚠️ How the eight were chosen, so the page can say it rather than assert
       it. `seat` is on each competitor; this is the rule and its casualties. */
    rule: {
      perMember: FINALS_PER_MEMBER,
      size: FIELD_SIZE,
      worldRankDepth: FINALS_WORLD_RANK_DEPTH,
      champion: champ
        ? { ids: champ.ids, n: champ.name, event: champ.event, year: champ.year,
          worldRank: champ.worldRank == null ? null : champ.worldRank }
        : null,
      /* Who a reader of the race table would look for and not find. Names and
         ranks only — this is a footnote, not a second field. */
      out: picked.out.map(c => ({
        rank: c.rank,
        why: c.why,
        n: c.players.map(x => x.n).join(' / '),
        c: c.member,
      })),
    },
    competitors: field.map(c => ({
      rank: c.rank,
      seat: c.seat,
      points: c.points,
      tournaments: c.tournaments,
      players: c.players,
    })),
  }));
  const kb = (fs.statSync(out).size / 1024).toFixed(0);
  console.log(`  wrote data/finals-${SEASON}-${cat.code}.json  (${kb} KB)`);
}

console.log(`\n${calls} calls`);
b.close();
