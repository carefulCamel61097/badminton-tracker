/* Who actually qualifies for the Finals, and does BWF say it anywhere yet?
 *
 *   node tools/probe-qualify.mjs
 *
 * ⚠️⚠️ **The top eight of the race is not the field, and the reader found the
 * proof.** On 30 Nov 2026 the mixed doubles page showed four Chinese pairs,
 * which cannot happen. The 2026 prospectus, clause 7.9, verbatim:
 *
 *   "The top 8 Men's Singles, 8 Women's Singles, 8 Men's Doubles, 8 Women's
 *   Doubles and 8 Mixed Doubles in the HSBC Race to Finals ranking will be
 *   invited to compete in the HSBC BWF World Tour Finals Hangzhou 2026 where
 *   only a maximum of 2 players/pairs per Member is eligible to participate in
 *   the Finals.
 *
 *   BWF will grant an invitation to reigning World Champions, if they do not
 *   qualify as of right and are in the top 20 of the World Rankings on the date
 *   of invitation."
 *
 * So there are three questions, and they are asked in the order that lets the
 * later ones be skipped:
 *
 *   1. **Has BWF published the real field?** The Finals has its own tournament
 *      id and its own draw. A published draw is the answer itself and beats any
 *      rule this project could implement. `tmtId` comes off the calendar.
 *   2. **How deep does the race have to be read?** Applying the cap needs more
 *      than eight rows: every pair the cap removes pulls one more up. Twenty is
 *      enough for a cap that can at worst remove six.
 *   3. **Is a reigning World Champion outside the eight, and are they inside
 *      the top 20 of the *World Rankings*?** Note which ranking: `rankId: 2`,
 *      not the race. Two different tables with two different category ids.
 *
 * Nothing here writes to `data/`. It reports, and `harvest-finals.mjs` is what
 * acts on the answer.
 */
import { launch, sweepProfiles } from '../tests/browser.mjs';

const API = 'https://extranet-lv.bwfbadminton.com/api/';
const FINALS_TMT = 5602;        // HSBC BWF World Tour Finals 2026, off the calendar
const DEEP = 20;                // the depth the World Champion clause names

const CATS = [
  { code: 'MS', race: 57, world: 6, doubles: false },
  { code: 'WS', race: 58, world: 7, doubles: false },
  { code: 'MD', race: 59, world: 8, doubles: true },
  { code: 'WD', race: 60, world: 9, doubles: true },
  { code: 'XD', race: 61, world: 10, doubles: true },
];

/* The 2026 world champions, read off this project's own match harvest rather
   than off a press release: `raw/matches-2026.json`, tournament 5601, round
   "Final", the winning side's player ids. */
const CHAMPIONS = {
  MS: ['94580'],
  WS: ['87442'],
  MD: ['90531', '55414'],
  WD: ['56706', '91292'],
  XD: ['68544', '70762'],
};

sweepProfiles({ quiet: true });
const b = await launch({ port: 9471, tag: 'qualify' });
await b.send('Page.navigate', { url: 'https://bwfworldtour.bwfbadminton.com/' }, b.sessionId);
await b.until('document.readyState === "complete"', { timeout: 40000 });
await b.wait(4000);

const get = async path => {
  await b.wait(400);
  const out = await b.ev(`(async () => {
    const r = await fetch(${JSON.stringify(API)} + ${JSON.stringify(path)},
      { headers: { accept: 'application/json' } });
    return r.status + '\u0001' + (await r.text()).slice(0, 600000);
  })()`);
  if (typeof out !== 'string') return { status: 0, json: null };
  const i = out.indexOf('\u0001');
  let json = null;
  try { json = JSON.parse(out.slice(i + 1)); } catch { /* html or empty */ }
  return { status: Number(out.slice(0, i)), json, body: out.slice(i + 1) };
};

/* Same unwrapping `harvest-finals.mjs` does: the table answers either as a
   bare array or wrapped in `results`, and `results` itself is sometimes an
   object with the rows under `data`. */
const rowsOf = j => {
  const r = (j && (j.results != null ? j.results : j)) || [];
  return Array.isArray(r) ? r : (Array.isArray(r.data) ? r.data : []);
};
const stripTags = t => String(t == null ? '' : t).replace(/<[^>]*>/g, '').trim();
const nameOf = (row, n) => {
  const p = row[`player${n}_model`];
  return p ? stripTags(p.name_display || p.name || '') : '';
};
const countryOf = (row, n) => {
  const c = row[`p${n}_country_model`] || {};
  return c.custom_code || c.code_iso3 || c.name || '';
};
const idOf = (row, n) => {
  const p = row[`player${n}_model`];
  return p ? String(p.id || p.player_id || '') : '';
};

const side = row => {
  const a = [1, 2].filter(n => row[`player${n}_model`]);
  return {
    ids: a.map(n => idOf(row, n)),
    names: a.map(n => nameOf(row, n)),
    member: countryOf(row, 1) || countryOf(row, 2),
    rank: Number(row.rank) || 0,
    points: Number(row.points) || 0,
  };
};

const pad = (s, n) => String(s).slice(0, n).padEnd(n);

/* ---------- 1. has BWF drawn it? ---------- */
console.log('=== 1. the Finals’ own draw ===');
for (const tmtType of [1, 0]) {
  const d = await get(`vue-tournament-draws?tmtId=${FINALS_TMT}&tmtType=${tmtType}`);
  const rows = rowsOf(d.json);
  const n = Array.isArray(rows) ? rows.length : Object.keys(rows || {}).length;
  console.log(`  tmtType=${tmtType}: HTTP ${d.status}, ${n} row(s)`);
  if (n) console.log('    ' + JSON.stringify(rows).slice(0, 900));
}

/* ---------- 2 & 3. the two rankings, twenty deep ---------- */
const report = {};
for (const cat of CATS) {
  const race = await get(`vue-rankingtable?rankId=9&catId=${cat.race}&page=1`
    + `&drawCount=1&searchKey=&publicationId=0&doubles=${cat.doubles}&pageKey=${DEEP}`);
  const world = await get(`vue-rankingtable?rankId=2&catId=${cat.world}&page=1`
    + `&drawCount=1&searchKey=&publicationId=0&doubles=${cat.doubles}&pageKey=${DEEP}`);

  const raceRows = rowsOf(race.json).slice(0, DEEP).map(side);
  const worldRows = rowsOf(world.json).slice(0, DEEP).map(side);

  /* The cap, walked in race order: a Member that already has two is full, and
     everybody below moves up. */
  const taken = new Map();
  const field = [];
  const capped = [];
  for (const r of raceRows) {
    if (field.length >= 8) break;
    const have = taken.get(r.member) || 0;
    if (have >= 2) { capped.push(r); continue; }
    taken.set(r.member, have + 1);
    field.push(r);
  }

  const champ = CHAMPIONS[cat.code] || [];
  const isChamp = r => champ.length && champ.every(id => r.ids.includes(id));
  const champInField = field.find(isChamp) || null;
  const champInRace = raceRows.find(isChamp) || null;
  const champWorld = worldRows.find(isChamp) || null;

  console.log(`\n=== ${cat.code} — race HTTP ${race.status}, ${raceRows.length} rows;`
    + ` world HTTP ${world.status}, ${worldRows.length} rows ===`);
  console.log('  the eight after the two-per-Member cap:');
  field.forEach((r, i) => console.log(`   ${String(i + 1).padStart(2)}.`
    + ` race #${String(r.rank).padStart(2)} ${pad(r.names.join(' / '), 44)}`
    + ` ${pad(r.member, 4)} ${String(r.points).padStart(6)}`
    + (isChamp(r) ? '  ← reigning world champion' : '')));
  if (capped.length) {
    console.log('  removed by the cap:');
    capped.forEach(r => console.log(`       race #${String(r.rank).padStart(2)}`
      + ` ${pad(r.names.join(' / '), 44)} ${pad(r.member, 4)}`
      + `  (${r.member} already had two)`
      + (isChamp(r) ? '  ← AND is the reigning world champion' : '')));
  } else {
    console.log('  removed by the cap: none — the top eight is the field');
  }
  if (!champ.length) console.log('  world champion: not recorded here');
  else if (champInField) console.log('  world champion qualifies as of right.');
  else {
    console.log(`  world champion is NOT in the eight`
      + (champInRace ? ` (race #${champInRace.rank})` : ' (outside the race top ' + DEEP + ')')
      + (champWorld ? ` — World Ranking #${champWorld.rank}, inside the top 20,`
        + ' so clause 7.9 grants an invitation'
        : ` — not in the World Rankings top ${DEEP}, so no invitation`));
  }
  report[cat.code] = { field, capped, champInField: !!champInField, champWorld };
}

console.log('\n=== what has to change ===');
for (const cat of CATS) {
  const r = report[cat.code];
  const bits = [];
  if (r.capped.length) bits.push(`${r.capped.length} removed by the cap`);
  if (!r.champInField) {
    bits.push(r.champWorld
      ? `world champion invited (World Ranking #${r.champWorld.rank})`
      : 'world champion outside the top 20, no invitation');
  }
  console.log(`  ${cat.code}: ${bits.length ? bits.join('; ') : 'unchanged'}`);
}

await b.close();
