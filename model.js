/* Pure model: tournament levels, weights, result positions, name tidying, and
 * the parse of a raw vue-player-tournaments payload into a season.
 *
 * Deliberately free of `window`, `document`, `fetch` and storage so the test
 * harness can import it straight into Node and check the maths in
 * milliseconds instead of driving a browser. Everything that touches the
 * network lives in api.js; everything that touches the DOM lives in app.js.
 */

/* ============================ tournament levels ============================

   `tournament_category_id` as it arrives on tournament_model. The full set seen
   in real data is 5, 6, 7, 11, 17, 20, 21, 22, 23, 24, 25, 26, 27 — note 7
   (Future Series), which the predecessor's map was missing.
   ======================================================================== */

/**
 * `label` is what a filter chip says; `abbr` is what fits under a 52px square.
 * Only the ones that overflow carry an abbreviation — "Super 1000" fits, and
 * abbreviating it would cost legibility for nothing.
 */
export const LEVEL = {
  // The Olympics come back as category 20, the same id as the World
  // Championships, so they are separated here on the tournament's name. They
  // are not a World Championships and the strip should not call them one.
  OLY: { label: 'Olympics',   weight: 1.00 },
  /* ⚠️⚠️ **Not a category id, like `OLY` beside it.** BWF has filed the Asian
     Games under **three different ids across three editions** — 16 in 2018, 74
     in 2022 and again in 2026, with the team edition at 16, 29 and 80 — and the
     2023 European Games under the Continental Championships' own. There is no id
     to add: `parseSeason` settles it by name, which is what `gridGroup` has done
     since 1 Oct 2026 for exactly this reason.
     ⚠️ Named **Continental Games**, which is not a new word — it is what
     `pyramidLabel`, `gridGroupLabel` and the Year board's badge tooltip have
     always called this tier. A strip reading "Continental" would agree with the
     reader's instinct and disagree with every other view, which draws a Games
     and a Championships as two different things.
     ⚠️ The abbreviation is the Year board's own narrow code, not a word.
     `pyramidAbbr` used `LEVEL[g]` as a proxy for "is this a category id" and
     fell through to `gridGroupCode` for this tier on purpose, because a gold
     badge is too narrow for a word — so an `abbr` of "Games" here silently
     changed every Games badge on the board from GMS to Games. The suite caught
     it. Carrying the same code keeps the two views saying the same thing. */
  GAMES: { label: 'Continental Games', abbr: 'GMS', weight: 1.00 },
  5:  { label: 'Challenge',   weight: 0.40 },
  6:  { label: 'Series',      weight: 0.40 },
  7:  { label: 'Future',      weight: 0.40 },
  11: { label: 'Continental Champs', weight: 1.00, abbr: 'Cont.' },
  17: { label: 'Cont. Team',  weight: 1.00, abbr: 'C. Team', team: true },
  20: { label: 'Worlds',      weight: 1.00 },
  21: { label: 'Team event',  weight: 1.00, abbr: 'Team', team: true },
  22: { label: 'Tour Finals', weight: 1.00, abbr: 'Finals' },
  23: { label: 'Super 1000',  weight: 1.00 },
  24: { label: 'Super 750',   weight: 1.00 },
  25: { label: 'Super 500',   weight: 0.80 },
  26: { label: 'Super 300',   weight: 0.60 },
  27: { label: 'Super 100',   weight: 0.40 },

  /* ---- the Superseries era, 2007–2017 ----

     BWF still returns these ids and still ships no name for them, so before
     this they rendered as "Level 8" and sat in the grid's Unmapped block — which
     meant LIN Dan and LEE Chong Wei had no comparable career at all.

     `mapsTo` is what the grid and the honours board place them on. It is *not*
     what the strip calls them: a 2011 Superseries Premier was a Superseries
     Premier, and the strip says so. Only the comparison views translate, and
     they mark that they did. See `mappedTier`. */
  8: { label: 'Superseries Premier', abbr: 'SS Prem', weight: 1.00, mapsTo: 23 },
  2: { label: 'Superseries',         abbr: 'SSeries', weight: 1.00, mapsTo: 24 },
  3: { label: 'Grand Prix Gold',     abbr: 'GP Gold', weight: 0.60, mapsTo: 26 },
  4: { label: 'Grand Prix',          abbr: 'GP',      weight: 0.40, mapsTo: 27 },
};

/**
 * Which modern tier a pre-2018 category is drawn as, or null for one that is
 * already modern.
 *
 * ⚠️ **Derived from `tournament_series_id`, which survives an edition.** The
 * tournament id does not — that is why the grid's blocks are not keyed on one
 * (1.1b) — but the *series* id does, and 1396 of 1404 recorded rows carry one.
 * Following a series across the 2018 boundary says what each old tier actually
 * turned into, using the same tournaments rather than a guess:
 *
 * | was | became | evidence |
 * |---|---|---|
 * | 8 Superseries Premier | Super 1000 | S1000 in 5 of 6 series that span the change |
 * | 2 Superseries         | Super 750  | the centre of 14 spanning series, which run S1000 to S300 |
 * | 3 Grand Prix Gold     | Super 300  | S300 in 8, more than every other answer together |
 * | 4 Grand Prix          | Super 100  | thin, but it sat below Grand Prix Gold and nothing else is left |
 *
 * ⚠️ **Prize money cannot do this job.** Each old tier's median sits at roughly
 * two thirds of the modern tier it became — Premier $600k against Super 750's
 * $850k — because the World Tour raised the minimums. Read as dollars it drags
 * every historical result down a rung. It is good evidence of the ordering
 * *within* an era and none at all across the boundary.
 *
 * ⚠️ **Four old tiers, five new ones.** Nothing maps to Super 500. That is the
 * honest shape of it rather than a gap to be filled: the Superseries era had
 * Premier, Superseries, Grand Prix Gold and Grand Prix beneath the majors, and
 * inventing a fifth to make the rows line up would be making it up.
 *
 * ⚠️ **Before 2011 there was no Premier tier** — all twelve Superseries events
 * were category 2, so a 2008 All England is drawn a rung below a 2013 one. It
 * is the coarsest edge of this and the reason every translated square is
 * marked.
 */
export function mappedTier(catId) {
  const l = LEVEL[catId];
  return l && l.mapsTo != null ? l.mapsTo : null;
}

/**
 * Chip order for the level filters: the majors, then the World Tour ladder,
 * then everything below it, then the team events last because they are off by
 * default. Not the numeric order of the ids, which is arbitrary.
 */
export const LEVEL_ORDER =
  ['OLY', 20, 22, 'GAMES', 11, 23, 8, 24, 2, 25, 26, 3, 27, 4, 5, 6, 7, 21, 17];

/**
 * True for a tournament that is an Olympic Games rather than a World
 * Championships.
 *
 * ⚠️ The **Youth Olympic Games** are not the Olympics. BWF files them under
 * category 33 with the World Junior Championships, and matching on "olympic"
 * alone promoted them to the senior Games — so Shi Yu Qi's 2014 Youth Olympic
 * gold drew as a full-size Olympic title next to Tokyo and Paris. Found while
 * building the grid, where all three landed in one column.
 */
export function isOlympics(name) {
  const n = String(name || '');
  return /\bolympic/i.test(n) && !/\byouth\b/i.test(n);
}

/**
 * The levels a season actually contains, in chip order.
 *
 * Anything LEVEL_ORDER does not know about goes on the end rather than being
 * dropped: a Superseries-era season is mostly categories this project has not
 * mapped, and leaving them out of the chip row rendered their squares with no
 * way to filter them — visible but unreachable.
 */
export function seasonLevels(season) {
  const rows = season || [];
  const present = new Set(rows.map(t => t.cat).filter(c => c != null && c !== ''));
  const known = LEVEL_ORDER.filter(c => present.has(c));
  const unknown = [...present].filter(c => !LEVEL_ORDER.includes(c))
    .sort((a, b) => (Number(a) || 0) - (Number(b) || 0));
  /* ⚠️⚠️ **A tournament BWF files under no category at all still needs a
     chip.** Filtering them out of this list left them with no control anywhere
     on the page: `levelShown` asks whether the level is hidden, nothing could
     ever put them in that set, and AN Se Young's two junior Asia U17 events sat
     on her strip with every toggle switched off. They get the one level key
     that is not a category — reported 30 Sep 2026. */
  const unfiled = rows.some(t => t.cat == null || t.cat === '');
  return unfiled ? known.concat(unknown, [NO_LEVEL]) : known.concat(unknown);
}

/** The level key for a tournament BWF gave no category. */
export const NO_LEVEL = 'none';

/**
 * Areas, not sides. The basis is BWF's own Top Committed Player Programme:
 * a top-15 singles player must enter every Super 1000 and every Super 750, so
 * **Super 750 is the line above which entry is compulsory** and is therefore
 * the full-size tier — 10 of the 42 events on the 2026 calendar. Below it,
 * equal steps in area down to Super 100, with everything under the World Tour
 * sharing the Super 100 size.
 *
 * Continental Championships are full size (settled 21 Aug 2026): an Asian
 * Championships title is a major even though the commitment rules, which only
 * cover the World Tour, say nothing about them.
 *
 * Rejected: area proportional to the Super number (a Super 100 title is ~46% of
 * a Super 1000 in ranking points, not 10%), to ranking points (too compressed —
 * Super 750 lands within ~1.3px of Super 1000), to prize money (too wide —
 * Super 100 dies at ~10px), and opacity (collides with the result ramp).
 */
export const SLOT_W = 52;        // every tournament keeps this footprint; the box shrinks within it
export const BOX_H = 42;         // at 30px the whole weight range is 11px and reads as noise
export const BOX_FONT = 11;      // round label at full size
export const MIN_LABEL_PX = 9;   // never scale it below this — a Challenge QF became unreadable

/** How much of full size a category draws at. `side = sqrt(area)`. */
export function boxScale(catId, sized = true) {
  const w = (LEVEL[catId] || {}).weight;
  if (!sized || w == null) return 1;
  return Math.sqrt(w);
}

/**
 * The box for a category: both dimensions scale by the side, but the label is
 * floored. Scaling the label with the box is what made a Challenge
 * quarter-final unreadable, and a square nobody can read encodes nothing.
 */
export function boxSize(catId, sized = true) {
  const s = boxScale(catId, sized);
  return {
    w: SLOT_W * s,
    h: BOX_H * s,
    font: Math.max(MIN_LABEL_PX, BOX_FONT * s),
  };
}

/**
 * The level's name for a filter chip.
 *
 * The map above covers what the 2026 calendar uses. Seasons from before about
 * 2018 carry ids it does not — 1, 2, 3, 4, 8, 10, 13, 16, 33 and 35 have all
 * been seen, from the Superseries era, the Grand Prix, the Games and the junior
 * circuit. Rather than render those as a blank chip nobody can click on
 * knowingly, they are named for what they are: an id this project has not
 * mapped yet. They keep full size, because guessing a weight downwards would
 * quietly shrink a season nobody has looked at.
 */
export function levelLabel(catId) {
  if (catId === NO_LEVEL) return 'Unfiled';
  const l = LEVEL[catId];
  if (l) return l.label;
  return catId == null ? '' : `Level ${catId}`;
}

/** The level as it fits under a square: abbreviated only where it has to be. */
export function levelAbbr(catId) {
  if (catId === NO_LEVEL) return 'Unfiled';
  const l = LEVEL[catId];
  if (!l) return catId == null ? '' : `Lv ${catId}`;
  return l.abbr || l.label || '';
}

export function isTeamEvent(catId) {
  return !!(LEVEL[catId] || {}).team;
}

/* ============================ results ============================

   BWF spells a placing, not a round: "1st" / "2nd" / "3rd", then "QF", "R16",
   "R32", "R64", "Qual...", and "N/A" for team ties, which carry no individual
   position at all.
   ============================================================== */

/**
 * `steps` is how many rounds from the final the player went out — 0 for the
 * champion, 1 for the runner-up, and so on outwards. Counting *from the final*
 * rather than from the first round is what makes the scale independent of how
 * big the draw was: the final is the final in a 16-draw and a 128-draw alike,
 * whereas "round one" is R16 in one and R128 in the other.
 */
const POSITION = {
  '1st':  { label: 'W',    tier: 'w',   steps: 0, full: 'Champion' },
  '2nd':  { label: 'F',    tier: 'f',   steps: 1, full: 'Runner-up' },
  '3rd':  { label: 'SF',   tier: 'sf',  steps: 2, full: 'Semi-final' },
  'QF':   { label: 'QF',   tier: 'qf',  steps: 3, full: 'Quarter-final' },
  'R16':  { label: 'R16',  tier: 'r16', steps: 4, full: 'Round of 16' },
  'R32':  { label: 'R32',  tier: 'r1',  steps: 5, full: 'Round of 32' },
  'R64':  { label: 'R64',  tier: 'r1',  steps: 6, full: 'Round of 64' },
  'R128': { label: 'R128', tier: 'r1',  steps: 7, full: 'Round of 128' },
};

/**
 * The same rounds spelled out in full.
 *
 * The Olympics use these — Tokyo 2020 and Paris 2024 return `"Quarterfinals"`
 * where the World Tour returns `"QF"` — and so do some pre-2015 events. A
 * spelling the map did not know rendered as an unrecognised placing, which is
 * drawn as an empty square: the strip was quietly blanking Olympic results.
 */
const POSITION_ALIAS = {
  'FINAL': '2nd', 'FINALS': '2nd', 'F': '2nd',
  'SEMIFINAL': '3rd', 'SEMIFINALS': '3rd', 'SEMI-FINAL': '3rd', 'SEMI-FINALS': '3rd',
  'SF': '3rd',
  'QUARTERFINAL': 'QF', 'QUARTERFINALS': 'QF', 'QUARTER-FINAL': 'QF', 'QUARTER-FINALS': 'QF',
  'ROUND OF 16': 'R16', 'ROUND OF 32': 'R32', 'ROUND OF 64': 'R64', 'ROUND OF 128': 'R128',
};

/* A placing that names a round rather than a finish: "Final", "F", "SF" and the
   spellings of those. Both halves of `positionInfo` turn on this set — it is
   the only placing whose meaning depends on whether the tournament is over. */
const REACHED = /^(F|FINALS?|SF|SEMI-?FINALS?)$/;

/* Entered, and nothing played. ⚠️ Its own tier rather than `na`: `na` means
   "there, with no individual placing at all", which is a team tie, and the two
   must not be drawn the same way or a reader cannot tell a Thomas Cup from next
   week. `steps` is deliberately absent, so `resultRank` sends it off the ladder
   and `fillFraction` gives it the minimum sliver. */
const POSITION_SOON = Object.freeze({
  label: '·', tier: 'soon', full: 'Entered — not played yet',
});

/* What one of those means while the tournament is still on, keyed by the
   placing it settles to. `full` on the placing itself reads "Runner-up", which
   is precisely the claim that cannot be made yet. */
const IN_ROUND = { '2nd': 'In the final', '3rd': 'In the semi-final' };

const MIN_FILL = 0.13;           // a first-round exit still shows a sliver

/**
 * Whether a tournament is still being played, which decides what a round name
 * in `position` means.
 *
 * ⚠️ **Today is a parameter, never `new Date()`** — the same rule the schedule
 * keeps, and for the same reason: a suite replaying a September 2026 fixture in
 * December would otherwise test a different branch every run.
 *
 * The last day counts as running. The final is played on it, and until it has
 * been there is nothing to report.
 *
 * @param {{end?: string}} tmt   a parsed tournament
 * @param {string} [today]       `YYYY-MM-DD`; without one, nothing is running
 */
export function tournamentRunning(tmt, today) {
  const end = dayOf(tmt && tmt.end);
  return !!(today && end && end >= today);
}

/**
 * Which of the three states a tournament is in: `'soon'`, `'live'` or `'done'`.
 *
 * ⚠️⚠️ **`tournamentRunning` means "not finished", and that is not the same as
 * "being played".** It was the only question anything asked until 7 Nov 2026,
 * when the reader found the Kumamoto Masters Japan 2026 drawn on Akane
 * YAMAGUCHI's strip as a **round-of-32 exit, in first-round red**, three days
 * before the tournament started. BWF publishes a placing as soon as the draw is
 * made: `position: "R32", win: 0, lose: 0`. `REACHED` rescues "Final" and "SF"
 * on a live event, so the one case anybody had hit was covered — but an R32 on
 * an event that has not begun falls straight through to the settled placing and
 * reads as the worst result on the row.
 *
 * ⚠️ No `today` means no opinion: everything reads as finished, which is what
 * every result but a handful is. Same default `tournamentRunning` has.
 */
export function tournamentPhase(tmt, today) {
  const start = dayOf(tmt && tmt.start);
  const end = dayOf(tmt && tmt.end);
  if (!today || !end) return 'done';
  if (end < today) return 'done';
  return start && start > today ? 'soon' : 'live';
}

/**
 * @param {string} pos      BWF's placing string
 * @param {object} [draw]   the draw entry, used only to settle a finished
 *   "Final", which does not say who won it. A finalist who lost no match did.
 * @param {boolean|'soon'|'live'|'done'} [phase]  where the tournament is in its
 *   life. `true`/`'live'`: still being played, so a round name is where the
 *   player *is* rather than where they finished. `'soon'`: not started, so the
 *   placing BWF has already published is the draw and not a result.
 */
export function positionInfo(pos, draw, phase) {
  /* ⚠️ A boolean is still accepted, because that is what every caller passed
     before the third state existed and `true` still means "live". */
  const running = phase === true || phase === 'live';
  /* ⚠️⚠️ **An unstarted tournament, *and* a record of nothing played.** BWF names
     the round a player is seeded into the moment the draw is published, so an
     unstarted event arrives with a full placing and a **0-0** record — which is
     how Akane YAMAGUCHI's Kumamoto Masters, three days away, drew as a
     first-round exit.

     ⚠️⚠️ **The calendar alone is the wrong test, and the suite said so.** Pinning
     `now=` to mid-2012 makes CHOU Tien Chen's later titles that season
     "unstarted" too, and they are not seedings: they are `"1st"` with a 5-0
     record, settled facts being looked at from a pinned past date. The existing
     block for that is explicit — *"a settled placing is settled whatever the
     calendar says"* — and it is right.

     So the discriminator is the record, not the date: nothing played and nothing
     lost is a draw sheet, and anything else is a result however the calendar
     reads. A contradictory row — unstarted but with matches in it — trusts the
     matches, because they are evidence and the date is only a label. */
  const anyPlayed = !!draw
    && ((Number(draw.win) || 0) + (Number(draw.lose) || 0)) > 0;
  if (phase === 'soon' && !anyPlayed) return POSITION_SOON;
  const raw = String(pos == null ? '' : pos).trim();
  if (!raw || raw === 'N/A' || raw === '-') {
    return { label: '-', tier: 'na', full: 'Played' };
  }
  if (POSITION[raw]) return POSITION[raw];

  const key = raw.toUpperCase();
  if (POSITION_ALIAS[key]) {
    const settled = POSITION[POSITION_ALIAS[key]];

    /* ⚠️⚠️ **"Final" means two different things and only the calendar tells
       them apart.** On a finished tournament it is a *placing* — the small
       events of 2012, 2014, 2017, 2020 and 2022 all record their champion as
       `"Final"` with no losses, and their runner-up as `"Final"` with one. On a
       tournament still being played it is the round the player is IN: Tomoka
       MIYAZAKI stood at `"Final" 4-0` on the morning of the 2026 China Masters
       final, having won her semi and played nothing since.

       Same string, same record, opposite meanings — so the win/loss count
       cannot settle it and the only honest discriminator is whether the event
       is over. While it is on, the square says F and the tooltip says she is in
       the final; it does not hand her a title she has not played for. The
       reverse error is small and self-correcting: BWF rewrites the placing to
       "1st" or "2nd" as soon as the draw closes, so the most a champion is ever
       under-read by is the gap between the last point and BWF's refresh. */
    if (running && REACHED.test(key) && IN_ROUND[POSITION_ALIAS[key]]) {
      return { ...settled, full: IN_ROUND[POSITION_ALIAS[key]] };
    }

    // A finished "Final" does not say who won it. Whoever lost no match did.
    if (REACHED.test(key) && draw && Number(draw.lose) === 0
        && POSITION_ALIAS[key] === '2nd') {
      return POSITION['1st'];
    }
    return settled;
  }

  /* Group stages: the Olympics and the season-ending Finals both seed a knockout
     from round-robin groups, and going out in one is the earliest exit there is
     — so it reads red, but there is no ladder position for it and it fills the
     minimum.

     Two spellings. "Group A" is the obvious one. The other is a bare "R" and a
     single digit, which every occurrence in the recorded data is also a group
     exit: at the Tour Finals, groups of four play three matches and everyone
     who fails to come out of one is "R3" with a 1-2 or 0-3 record; at the Asian
     Championships, where the groups are a qualifying stage, it is "R3" again.
     Whether the digit counts matches or places, the meaning is the same.

     A single digit is unambiguous: the knockout rounds are R16 and larger. */
  if (/^(GROUP|GRP)\b/i.test(raw) || /^R[1-9]$/i.test(raw)) {
    return { label: 'Grp', tier: 'r1', full: 'Group stage — ' + raw };
  }
  if (/^Qual/i.test(raw)) return { label: 'Q', tier: 'q', full: raw };

  // A placing this project does not recognise — "R3" at a Tour Finals, and
  // whatever else BWF has used over twenty years. The player was *there*, so it
  // gets its own tier and the minimum fill rather than the blank square an
  // absent result draws: "we do not know how far" and "there was no individual
  // result" are different statements and should not look the same.
  return { label: raw, tier: 'unk', full: 'Placing: ' + raw };
}

/**
 * How many rounds a draw of `size` entrants takes to win. 32 -> 5, 64 -> 6.
 * Rounded up, because BWF's sizes are not always exact powers of two.
 */
export function roundsInDraw(size) {
  const n = parseInt(String(size), 10);
  if (!Number.isFinite(n) || n < 2) return null;
  return Math.ceil(Math.log2(n));
}

/**
 * The main draw for a discipline out of a tournaments/draws payload, and its
 * size.
 *
 * The endpoint returns one row per *stage*, not per discipline: a Super 500
 * comes back with ten rows, because every discipline also has a qualifying
 * draw named "MS - Qualification" and sized "16>4" (sixteen entrants producing
 * four qualifiers). The Asian Championships adds four round-robin group rows
 * per discipline on top. Only the row named exactly for the discipline is the
 * knockout everyone's `position` refers to.
 *
 * Sizes differ *between disciplines of the same tournament* — the 2026 China
 * Masters ran MS at 64 and WS at 32 — so this must be asked per draw and never
 * cached against the tournament alone.
 */
export function mainDrawSize(payload, discipline) {
  const rows = Array.isArray(payload) ? payload
    : (payload && Array.isArray(payload.data)) ? payload.data
    : [];
  const want = String(discipline || '').toUpperCase();
  const main = rows.find(d =>
    (canonicalDraw(d.name) || String(d.name || '').toUpperCase()) === want
    && d.type === 'Elimination');
  if (!main) return null;
  const n = parseInt(String(main.size), 10);
  return Number.isFinite(n) && n >= 2 ? n : null;
}

/**
 * How many rounds a player had to win to take the title in one discipline of
 * one tournament — the ladder the strip measures against.
 *
 * Usually that is just the main knockout. Two stages complicate it, and the
 * payload distinguishes them:
 *
 *   Qualifying — `stage_type: 2`, `stage_name: "Qualifying"`. Either a
 *   "MS - Qualification" draw sized "16>4", or, at the Asian Championships,
 *   four round-robin groups of three. These happen *before* the tournament
 *   proper, so they are not part of the ladder. A qualifier who then loses in
 *   R32 has made a first-round exit, whatever their match record says — which
 *   is precisely what the old inference got wrong, since it counted qualifying
 *   wins as rounds of the main draw.
 *
 *   Round-robin as the main stage — the season-ending Finals, where two groups
 *   of four feed a four-player knockout. Here the group *is* the tournament: a
 *   semi-finalist won three group matches to get there, and counting only the
 *   knockout would score them the same as a first-round loser.
 *
 * Payloads from before about 2019 leave `stage_type` and `stage_name` null, so
 * the two cannot always be told apart by what the row says. They can be told
 * apart by shape: a main stage has to hold the whole field, so its groups seat
 * at least as many players as the knockout that follows. The 2017 Dubai Finals
 * ran two groups of four into a knockout of four — the groups are the event.
 * The 2018 Asian Championships ran four groups of three into a knockout of
 * thirty-two, which is a side entrance for twelve players, not the tournament.
 */
export function drawLadder(payload, discipline) {
  const rows = Array.isArray(payload) ? payload
    : (payload && Array.isArray(payload.data)) ? payload.data
    : [];
  const want = String(discipline || '').toUpperCase();
  const mine = rows.filter(d => {
    const n = String(d.name || '').toUpperCase();
    // "MS", "Men's Singles", and the stage rows "MS - Group A" that hang off
    // them.
    const head = n.split(' - ')[0];
    return canonicalDraw(head) === want || head === want;
  });

  const knockout = mainDrawSize(mine, want);
  const rounds = roundsInDraw(knockout);
  if (rounds == null) return null;

  const qualifying = d => d.stage_type === 2 || /qualif/i.test(String(d.stage_name || ''));
  const size = d => parseInt(String(d.size), 10) || 0;
  const groups = mine.filter(d => d.type === 'Round Robin' && !qualifying(d));
  if (!groups.length) return rounds;

  const field = groups.reduce((n, g) => n + size(g), 0);
  if (field < knockout) return rounds;      // a side entrance, not the main stage

  // Everyone in a group plays everyone else in it: size - 1 matches.
  const biggest = Math.max(...groups.map(size));
  return biggest >= 2 ? rounds + (biggest - 1) : rounds;
}

/**
 * How full the gauge should be: how far through that tournament's own ladder
 * the player got.
 *
 * With `rounds` — the real number of rounds in that draw, from
 * `tournaments/draws` — this is simply the rounds survived over the rounds
 * there were. A quarter-final of a 64-draw fills 3/6 and a quarter-final of a
 * 32-draw fills 2/5, which is the honest difference: one of them had to win a
 * round the other did not.
 *
 * Without it, the ladder depth is inferred from matches played, which is what
 * the strip did before the draw sizes were available and is still the fallback
 * when the extra call fails. The two agree whenever a player entered the main
 * draw at round one; they diverge on byes, on qualifiers whose wins include
 * qualifying rounds, and on walkovers. The inference also cannot see past R64,
 * because it has to assume where the ladder starts.
 */
export function fillFraction(info, draw, rounds) {
  /* ⚠️ `soon` fills nothing, for the reason `na` does not: there is no result to
     express as a fraction of anything. */
  if (!draw || info.tier === 'na' || info.tier === 'soon') return 0;
  // Qualifying, or a placing we do not recognise: they were there, and that is
  // all this can honestly say.
  if (info.steps == null) return MIN_FILL;

  if (rounds > 0) {
    const survived = Math.max(0, rounds - info.steps);
    return Math.max(MIN_FILL, Math.min(1, survived / rounds));
  }

  const wins = Number(draw.win) || 0;
  const played = wins + (Number(draw.lose) || 0);
  if (!played) return MIN_FILL;
  // Rounds available from wherever they came in: the ones they won, plus the
  // ones between their exit and the final.
  const available = wins + info.steps;
  if (available <= 0) return MIN_FILL;
  return Math.max(MIN_FILL, Math.min(1, wins / available));
}

/* ============================ names ============================ */

/**
 * The family name out of a BWF display name, which capitalises it: "Thom
 * GICQUEL" -> GICQUEL, "SHI Yu Qi" -> SHI. Compound surnames and initials fall
 * out of the caps rule; names where *every* token is caps (THET HTAR THUZAR,
 * CHEN ZHI YI) have no case signal and are kept whole, because the family name
 * leads in Chinese and Korean names and trails in Indian ones.
 */
export function surnameOf(nameDisplay) {
  const toks = String(nameDisplay || '').trim().split(/\s+/).filter(t => t && t[0] !== '(');
  const isCaps = t => /\p{Lu}/u.test(t) && t === t.toUpperCase() && !t.includes('.');
  const caps = toks.filter(isCaps);
  if (!caps.length) return toks[toks.length - 1] || '';
  if (caps.length === toks.length) return toks.join(' ');
  return caps.join(' ');
}

/**
 * Country codes and other all-caps tokens that belong to the tournament's name
 * rather than to a sponsor. Without this "YONEX US Open 2026" loses YONEX
 * (right) and then US (wrong) and renders as "Open" — a bug the predecessor
 * shipped. An allow-list, not a rewrite: edition numerals like VI and XXIX
 * *should* still be stripped.
 */
const NOT_A_SPONSOR = new Set([
  'US', 'USA', 'UAE', 'UK', 'BWF',
  // Regions, which BWF writes in caps at the front of the Games and the
  // continental events: "ASIAN Games 2022" was rendering as just "Games".
  'ASIAN', 'ASIA', 'EUROPEAN', 'EUROPE', 'AFRICAN', 'AMERICAN', 'PAN', 'OCEANIA',
  'COMMONWEALTH', 'OLYMPIC', 'OLYMPICS', 'WORLD',
]);

/**
 * "PETRONAS Malaysia Open 2026" -> "Malaysia Open".
 *
 * The square is ~52px wide and gets two lines, so this has to be aggressive:
 * drop the sponsor, the year and the filler, then abbreviate. The full name is
 * always kept in the tooltip, so nothing is lost.
 */
/**
 * Words that name no tournament on their own. If stripping the sponsor leaves
 * only one of these, the sponsor *was* the name — "HYLO Open" is the event's
 * actual title, and reducing it to "Open" identifies nothing.
 */
const GENERIC_EVENT = /^(Open|Masters|Championships?|Champs|International|Intl|Classic|Cup|Games|Series|Finals?|Tournament)$/i;

const clip = (s, n = 24) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);

/**
 * The tidied name **and the sponsor run that was removed to get it**.
 *
 * The sponsor is normally noise, which is why `shortTmtName` throws it away.
 * Once in a while it is the only thing telling two events apart: January 2021
 * ran the YONEX Thailand Open and the TOYOTA Thailand Open a week apart in the
 * same Bangkok bubble, and BWF left the year off *both* names because the
 * sponsor is how it distinguishes them. Tidied, they are two squares reading
 * "Thailand Open" in one season, which looks like the same tournament drawn
 * twice. `seasonLabels` hands the sponsor back where that happens.
 */
export function tidyTmtName(name) {
  let s = String(name || '')
    // "Denmark Open 2022 presented by VICTOR" — a sponsor at the *end*, which
    // also pushes the year into the middle where the trailing strip misses it.
    .replace(/[\s,]+presented\s+by\s+.*$/i, '')
    // Scheduling notes BWF appends to a name. "(Cancelled)" is deliberately not
    // in here: that one changes what the square means.
    .replace(/\s*\((new\s*dates?|postponed|rescheduled|formerly[^)]*)\)\s*$/i, '')
    .replace(/\b(19|20)\d{2}\b/g, ' ')       // a year anywhere, not just the ends
    .replace(/\s+/g, ' ')
    .trim();

  // Drop a leading run of sponsor tokens (all-caps, or known mixed-case ones).
  const words = s.split(/\s+/);
  const sponsorish = w =>
    !NOT_A_SPONSOR.has(w) &&
    (/^[A-Z][A-Z&.'-]{1,}$/.test(w)
      || /^(TotalEnergies|Yonex|Victor|Daihatsu|Petronas|Perodua|Toyota|Crowne|Blibli|Polytron)$/i.test(w));
  let i = 0;
  while (i < words.length - 1 && sponsorish(words[i])) i++;
  // Back off if the strip left nothing but a generic word.
  if (i > 0 && words.length - i === 1 && GENERIC_EVENT.test(words[i])) i--;
  const sponsor = words.slice(0, i).join(' ');
  s = words.slice(i).join(' ');

  s = s
    .replace(/^BWF\s+/i, '')                 // space is tight; BWF is implied
    .replace(/\bBadminton\b/gi, '')
    .replace(/\bOpen\s+Championships?\b/i, 'Open')
    .replace(/\bChampionships?\b/gi, 'Champs')
    .replace(/\bInternational\b/gi, 'Intl')
    .replace(/\bMen's\s*&\s*Women's\s*Team\b/i, 'Team')
    // The individual event is the default; only the team one needs saying.
    .replace(/\(\s*Individual\s+Event\s*\)/i, '')
    .replace(/\bIndividual\b/gi, '')
    .replace(/\bThomas\s*&\s*Uber\s*Cup\s*Finals?\b/i, 'Thomas & Uber')
    .replace(/\s*[-–]\s*Non\s+World\s+Ranking\s*$/i, '')
    // Tidy after the removals above: "(Individual Event)" losing its first word
    // must not leave "( Event)", and an emptied bracket should go entirely.
    .replace(/\(\s+/g, '(')
    .replace(/\(\s*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return { label: s || String(name || ''), sponsor };
}

export function shortTmtName(name) {
  return clip(tidyTmtName(name).label);
}

/**
 * Labels for one season's squares, with any that would read the same told
 * apart.
 *
 * Two squares in a row carrying the same words are read as one tournament drawn
 * twice — which is exactly what happened with the two Thailand Opens of January
 * 2021, and it is a fair thing to mistrust. So where a label repeats within a
 * season, the sponsor comes back, because that is what BWF itself is
 * distinguishing them by. If the sponsors match too, the month settles it.
 *
 * Only where it is needed: giving every square its sponsor back would cost the
 * legibility the tidying exists for.
 */
export function seasonLabels(tournaments) {
  const list = tournaments || [];
  const tidy = list.map(t => tidyTmtName(t.name));
  const bases = tidy.map(t => t.label);
  const suffixes = list.map(() => '');

  // What the reader will actually see: the base, clipped, with room reserved
  // for whatever suffix has been added, so a disambiguator is never the thing
  // that gets truncated away.
  const render = i => clip(bases[i], 24 - suffixes[i].length) + suffixes[i];

  /* Ambiguity is judged **after clipping**, because the 24-character limit is
     itself capable of making two different names identical — and does. Both
     halves of the 2017 Badminton Asia Junior Championships, the team event and
     the individual one, clip to "Pembangunan Jaya Raya A…". Comparing the full
     names would have called those distinct and left two identical squares on
     screen. Caught by the end-to-end check that no row repeats a label. */
  const ambiguous = () => {
    const seen = new Map();
    const shown = list.map((_, i) => render(i));
    for (const s of shown) seen.set(s, (seen.get(s) || 0) + 1);
    return shown.map(s => seen.get(s) > 1);
  };

  // The sponsor first — it is what BWF itself distinguishes the two January
  // 2021 Thailand Opens by, and it is the most informative thing available.
  let bad = ambiguous();
  list.forEach((_, i) => {
    if (bad[i] && tidy[i].sponsor) bases[i] = `${tidy[i].sponsor} ${tidy[i].label}`;
  });

  // Then the date, at the coarsest resolution that still separates them.
  for (const end of [7, 10]) {
    bad = ambiguous();
    list.forEach((_, i) => {
      if (!bad[i]) return;
      const when = String((list[i] || {}).start || '').slice(5, end);
      if (when) suffixes[i] = ` (${when})`;
    });
  }

  return list.map((_, i) => render(i));
}

/* ============================ season parsing ============================ */

export const SINGLES_DRAWS = ['MS', 'WS'];
export const DOUBLES_DRAWS = ['MD', 'WD', 'XD'];

/**
 * Raw vue-player-tournaments payload -> one season, oldest first.
 *
 * `results` is polymorphic: a plain array when drawCount is passed, a paginated
 * object otherwise. Both are accepted here so a caller that forgets the
 * parameter degrades to slow rather than to empty.
 *
 * The API returns newest first. A season reads left to right, so it is reversed
 * exactly once — here — and nowhere else.
 *
 * Team events are kept in the parse and filtered at display time: they carry no
 * individual position, so they render as empty squares and default off (Part
 * 2.3), but dropping them here would make the toggle impossible.
 */
/* ⚠️⚠️ **A team tie BWF did not file as one.** `isTeamEvent` reads the
   category, and the category is wrong for exactly the events a reader is most
   likely to meet: the Asian Games team competition comes back as category 1,
   the Commonwealth Games team as 74, the Badminton Asia Team Championships as 1
   and the East Asian Games team with no category at all. None of those is 17 or
   21, so the Team toggle did not hide them and a team tie sat on the strip as a
   square with no result in it.

   The signal is the one Part 3 of the handover already records: **a draw named
   bare `Singles` or `Doubles`, with no gender, is a team tie** — an individual
   event names its draws `MS`, `WS`, `MD`, `WD`, `XD` or spells them out with a
   gender, and never just "Singles".

   ⚠️ Matched on the *bare* name rather than through `kindOf`, which answers
   'team' for any draw name it does not recognise. A junior or regional event
   with a spelling this project has not met would then be classed as a team tie
   and hidden by default — losing a real individual result, which is the worse
   of the two mistakes.

   ⚠️ **One bare draw is enough**, not all of them: the 2014 European U17 Team
   Championships comes back as `Doubles` and `Mixed`, and `Mixed` canonicalises
   to XD, so a rule wanting every draw to be bare let that tie through. No
   individual event names a draw without a gender, so one of them is the signal. */
const BARE_TIE = /^(singles|doubles)$/i;
/** Where a tie goes when BWF's own category does not say it is one. */
const TEAM_LEVEL = 21;
const isTeamTie = draws => draws.some(d => BARE_TIE.test(String(d.raw || '').trim()));

export function parseSeason(raw, opts = {}) {
  const results = raw && raw.results;
  const list = Array.isArray(results) ? results
    : (results && Array.isArray(results.data)) ? results.data
    : [];

  const season = list.map(t => {
    const tm = t.tournament_model || {};
    /* The Olympics share category 20 with the World Championships and are
       told apart only by name, so that is settled here, once.

       ⚠️⚠️ **And a regional Games has no id worth reading at all.** The reader,
       28 Nov 2026: *"at seasons I can see the 20th Asian Games, but underneath
       it says level 74. Shouldn't it say continental?"* It should. Category 74
       has no `LEVEL` entry, so `levelLabel` fell through to its last resort and
       printed the number — and adding 74 would fix one edition of one Games:
       BWF filed 2018 under **16**, 2022 and 2026 under **74**, the team editions
       under 16, 29 and 80, and the 2023 European Games under the Continental
       Championships' id. Measured across six players and nine seasons.

       ⚠️ So it is settled by name, which is what `gridGroup` already does one
       line before it looks at the category, for the same reason and with the
       same note. The career grid was right about this and the strip was the one
       view still trusting the id.

       ⚠️ Order matters twice. After `isOlympics`, because the Olympic Games are
       a Games by any reading of the word and are their own tier. And before the
       team check below, because `isTeamEvent('GAMES')` is false — so the Asian
       Games *team* event still lands on `TEAM_LEVEL` off its draws, which is how
       it was already being labelled correctly while the individual one was not. */
    const filed = isOlympics(tm.name) ? 'OLY'
      : isRegionalGames(tm.name) ? 'GAMES'
        : tm.tournament_category_id;
    const draws = (t.draws || []).map(dr => ({
      event: dr.event_id,
      // Canonical code where there is one, BWF's own wording otherwise —
      // which is what leaves a team tie as "SINGLES"/"DOUBLES".
      name: canonicalDraw(dr.name) || String(dr.name || '').toUpperCase(),
      raw: String(dr.name || ''),
      position: dr.position,
      win: dr.match_win,
      lose: dr.match_lose,
      games: { win: dr.game_win, lose: dr.game_lose },
      points: { player: dr.score_player, opponent: dr.score_opponent },
    }));
    /* ⚠️ **Filed under the level it actually is**, the same move the
       Olympics get two lines up. A tie whose category is not a team category
       has a category that means nothing — the Asian Games team competition is
       category 1, the same id as the individual one — and leaving it there put
       the tie on the Team chip's far side, where nothing could switch it off.
       Labelled, sized and filtered as the team event it is. */
    const cat = !isTeamEvent(filed) && isTeamTie(draws) ? TEAM_LEVEL : filed;
    return {
      tournamentId: t.tournament_id != null ? t.tournament_id : tm.id,
      name: tm.name || '',
      short: shortTmtName(tm.name),
      code: tm.code || '',
      slug: tm.slug || '',
      cat,
      level: levelLabel(cat),
      team: isTeamEvent(cat),
      start: String(tm.start_date || '').slice(0, 10),
      end: String(tm.end_date || '').slice(0, 10),
      location: t.location || '',
      url: t.tmt_url || '',
      draws,
    };
  });

  // Chronological. start_date is the honest key; the API's own ordering is
  // reverse-chronological and is trusted only as a tie-break.
  season.reverse();
  season.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));

  return opts.includeTeam === false ? season.filter(t => !t.team) : season;
}

/**
 * Singles or doubles — the only distinction the strip makes.
 *
 * A doubles season is not filtered by partner. `vue-player-tournaments` carries
 * no partner at all (HANDOVER 2.4), and more to the point a player's doubles
 * season is worth reading whole: someone who changes partner mid-year has still
 * played one season. So the toggle is the discipline, and every tournament the
 * player entered in it is shown.
 *
 * Team ties are their own kind and are never a choice — their draws are called
 * "Singles"/"Doubles" and carry no position.
 */
/**
 * BWF's draw name reduced to one of MS / WS / MD / WD / XD, or null.
 *
 * The World Tour uses the two-letter codes, but the Olympics spell them out —
 * "Men's Singles", "Mixed Doubles" — and junior events use "BS U19" for boys'
 * singles. Everything downstream keys off the code, so a season is
 * canonicalised once, at the parse, rather than every reader learning the
 * variants.
 *
 * Null is a meaningful answer, and it is how a team tie is recognised: BWF
 * names those draws bare "Singles" and "Doubles", with no gender, because the
 * tie is the competitor rather than the player.
 */
export function canonicalDraw(name) {
  const n = String(name || '').trim().toUpperCase();
  if (!n) return null;
  if (/^(MS|WS|MD|WD|XD)$/.test(n)) return n;
  /* A prefix, where the line above wants the whole string: the junior mixed
     draws arrive as "XD U19" and "XD-U19", which carry no gender word and no
     "DOUBLES", so without this they fall through the whole function and are
     read as team ties. The word boundary covers the hyphen and the space. */
  if (/MIXED/.test(n) || /^XD\b/.test(n)) return 'XD';

  /* ⚠️ The final S is optional. BWF has shipped "Men's Single", singular,
     exactly once — LIN Dan's 2007 German Open — and an unrecognised draw name
     is read as a *team tie* by the rule below, which removes the result from
     every singles view rather than erroring. One title, silently. */
  const doubles = /DOUBLES?/.test(n) || /^[BGMW]D\b/.test(n);
  const singles = /SINGLES?/.test(n) || /^[BGMW]S\b/.test(n);
  if (!doubles && !singles) return null;

  // Boys and girls are the junior circuit's men and women.
  const women = /^[WG]/.test(n) || /WOMEN|GIRL/.test(n);
  const men = /^[MB]/.test(n) || /\bMEN|BOY/.test(n);
  if (!women && !men) return null;      // bare "Singles"/"Doubles": a team tie

  return (women ? 'W' : 'M') + (doubles ? 'D' : 'S');
}

export function kindOf(drawName) {
  const code = canonicalDraw(drawName);
  if (!code) return 'team';
  if (SINGLES_DRAWS.includes(code)) return 'singles';
  if (DOUBLES_DRAWS.includes(code)) return 'doubles';
  return 'team';
}

/** Which disciplines a season contains, commonest first. */
export function seasonDisciplines(season) {
  const counts = new Map();
  for (const t of season || []) {
    for (const d of t.draws || []) {
      if (!d.name || d.name === 'N/A') continue;
      counts.set(d.name, (counts.get(d.name) || 0) + 1);
    }
  }
  const rank = n => (kindOf(n) === 'singles' ? 0 : kindOf(n) === 'doubles' ? 1 : 2);
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count, kind: kindOf(name) }))
    .sort((a, b) => b.count - a.count || rank(a.name) - rank(b.name));
}

/** Singles/doubles the season contains, with how many tournaments each. */
export function seasonKinds(season) {
  const counts = { singles: 0, doubles: 0 };
  for (const t of season || []) {
    const kinds = new Set((t.draws || []).map(d => kindOf(d.name)));
    for (const k of kinds) if (k in counts) counts[k]++;
  }
  return ['singles', 'doubles'].filter(k => counts[k] > 0).map(k => ({ kind: k, count: counts[k] }));
}

/** The kind a season should open on: most played, ties to singles. */
export function defaultKind(season) {
  const ks = seasonKinds(season);
  if (!ks.length) return null;
  return ks.slice().sort((a, b) => b.count - a.count
    || (a.kind === 'singles' ? -1 : 1))[0].kind;
}

/**
 * The draw a player plays most of within one kind — MD for someone who plays
 * mostly men's doubles and the occasional mixed.
 *
 * This exists for the one tournament where they entered both: the square can
 * only show one result, and showing whichever the API happened to list first
 * would make the strip inconsistent from event to event.
 */
export function dominantDraw(season, kind) {
  const ds = seasonDisciplines(season).filter(d => d.kind === kind);
  return ds.length ? ds[0].name : null;
}

/** The draw matching a discipline, or null. Never falls back to a different one. */
export function drawFor(tmt, discipline) {
  if (!tmt || !tmt.draws || !tmt.draws.length) return null;
  const want = String(discipline || '').toUpperCase();
  return tmt.draws.find(d => d.name === want) || null;
}

/**
 * The draw to show for a tournament under a singles/doubles toggle.
 *
 * `preferred` is the season's dominant draw for that kind, which settles the
 * both-MD-and-XD case in favour of the one the player actually plays.
 */
export function drawForKind(tmt, kind, preferred) {
  if (!tmt || !tmt.draws) return null;
  const inKind = tmt.draws.filter(d => kindOf(d.name) === kind);
  if (!inKind.length) return null;
  return inKind.find(d => d.name === preferred) || inKind[0];
}

/* ============================ the career grid ============================

   A second reading of the same data, and a deliberately poorer one.

   The season strip answers "how did this year go": squares in the order they
   were played, sized by what they were worth, filled by how far the player got.
   The grid answers a coarser question — "how did this player do at this *level*,
   year after year" — and it answers it by throwing away almost everything the
   strip spends its detail on. Every cell is the same size, flooded solid, with
   no label.

   The layout is a row per season and a **section** per level. A section is not
   one column per tournament: it is a fixed number of slots, filled left to right
   with that season's results at that level **sorted best-first**, and padded on
   the right where the player entered fewer than the section holds.

   That is the second design, settled 22 Aug 2026 (HANDOVER 2.9). The first gave
   every tournament its own column, keyed on its name, and it had two problems
   that turned out to be one problem: a name is not a stable identity across
   editions, and 2020–21 is full of one-offs — two Thailand Opens in one January,
   the 2020 Finals played in 2021 — so every tier grew a ragged tail of columns
   one cell deep. Sorting inside a section makes both disappear. Two Thailand
   Opens are simply two Super 1000 results, which is what they were.

   What it costs: a cell no longer says *which* tournament without hovering it,
   and a column no longer reads down the years as one event. What it buys: every
   row is directly comparable, each section runs green-to-red left to right by
   construction, and a career is 25–35 cells wide instead of 45–60.
   ==================================================================== */

/**
 * Sections, left to right: hardest to win on the left, Super 100 on the right.
 * The same judgement as LEVEL_ORDER, minus everything the grid does not show.
 *
 * ⚠️⚠️ **Global before continental, at each height.** Olympics, then the World
 * Championships, then the Continental Games, then the Continental
 * Championships. The reader's own reasoning, 1 Oct 2026, and it is the better
 * order: the first pair is every-four-years and every-year at world level, the
 * second is the same pair one circle smaller, so the eye reads two columns of
 * the same shape rather than four unrelated rows. The order this replaced ran
 * Olympics, Worlds, Tour Finals, Continental, Games — which put the Games, a
 * quadrennial, *below* the annual championships it outranks.
 */
export const GRID_ORDER = ['OLY', 20, 'GAMES', 11, 22, 23, 24, 25, 26, 27, 'OTHER'];

/* ============================== the two eras ==============================

   The World Tour replaced the Superseries in 2018, and until now the grid and
   the board have spoken only the newer language: `mappedTier` places a
   Superseries Premier where a Super 1000 goes and marks the square. That is the
   right default and the wrong one for the comparison people actually come here
   to make — LIN Dan against LEE Chong Wei, where the modern names are the
   foreign ones and every square on both boards is a translation.

   So the ladder can be read in either vocabulary. `era` is 'wt' or 'ss', it is
   a property of the *view* rather than of a result, and it changes two things
   and nothing else: which names the rows carry, and which squares are marked as
   translated.

   ⚠️⚠️ **Backwards is not the same map forwards.** Running the same evidence
   the other way — `tournament_series_id` followed across the 2018 boundary —
   the Super 1000 is unanimously the old Premier (4 of 4 spanning series) and
   the Super 300 is the Grand Prix Gold (8 of 9), but the **Super 500 splits 4–3
   between Grand Prix Gold and Superseries**. That is not missing evidence, it
   is evidence of a split: 2018 was not a renaming, and one Grand Prix Gold
   became both a Super 500 and a Super 300. There is no fifth old tier for the
   Super 500 to be.

   It is folded **upward into the Superseries** (decided 30 Aug 2026). That is
   the one real cost of reading the board this way, it is a cost paid by the
   comparison this exists for — ten of LIN Dan's results are Super 500s, against
   one of LEE Chong Wei's — and it is not hidden: those squares carry the same
   notch the Superseries-era ones carry in World Tour mode, and hovering one
   says "Super 500, drawn as Superseries".
   ==================================================================== */

export const ERAS = [
  { key: 'wt', label: 'World Tour',  full: 'World Tour names, 2018 onwards' },
  { key: 'ss', label: 'Superseries', full: 'Superseries-era names, 2007–2017' },
];

export const ERA_DEFAULT = 'wt';

export function eraKey(key) {
  return ERAS.some(e => e.key === key) ? key : ERA_DEFAULT;
}

/* Modern tier → the Superseries-era tier it is drawn on. The values are BWF's
   own pre-2018 category ids, so `LEVEL` already holds their names and
   abbreviations and there is no second table of labels to drift out of step.

   Keyed as strings for the reason `honourRung` gives: a group makes a round
   trip through `data-group` in the DOM, and a lookup that silently missed would
   leave a Super 750 sitting in its own unlabelled row. */
const TO_ERA = new Map([['23', 8], ['24', 2], ['25', 2], ['26', 3], ['27', 4]]);

/**
 * The row a tier is drawn on in the chosen era.
 *
 * Identity in World Tour mode, and identity in either mode for everything off
 * the Super ladder: the majors, the Tour Finals and the Continentals are the
 * same events under both sets of names, and only the Finals is even called
 * something different.
 */
export function eraGroup(group, era) {
  if (era !== 'ss') return group;
  const to = TO_ERA.get(String(group));
  return to == null ? group : to;
}

/* Derived, never written out, so a tier added to GRID_ORDER cannot go missing
   from the era ladder. The Set is what collapses the Super 750 and the Super
   500 into the one Superseries row they share. */
export const ERA_GRID_ORDER = [...new Set(GRID_ORDER.map(g => eraGroup(g, 'ss')))];

export function gridOrder(era) {
  return era === 'ss' ? ERA_GRID_ORDER : GRID_ORDER;
}

/* The tiers that exist only after 2018. Reading the board in Superseries names
   makes *these* the translated ones, which is why the notch is defined by the
   era rather than by the category: it always marks the squares the other era
   had to be converted into this one, and never the ones already speaking the
   view's own vocabulary. */
const MODERN_TIERS = new Set(['23', '24', '25', '26', '27']);

/**
 * What a result actually was, when the chosen era's ladder is not where its own
 * category would have put it — null when the square needs no translating.
 *
 * ⚠️ Deliberately **not** "the category differs from the row". A major rescued
 * by name is filed correctly despite a useless id — the 2017 World
 * Championships is category 1, the 2012 Asian Championships category 3 — and
 * that rule would put a notch on half the majors and call an Asian
 * Championships a Grand Prix Gold.
 */
export function translatedFrom(cat, era) {
  if (era === 'ss') return MODERN_TIERS.has(String(cat)) ? levelLabel(cat) : null;
  return mappedTier(cat) != null ? levelLabel(cat) : null;
}

/** Below Super 100: the feeder circuit. */
const BELOW_GRID = new Set([5, 6, 7]);

/**
 * A tournament every one of whose draws is a team tie.
 *
 * The category ids only name the team events this project has mapped — 17 and
 * 21 — and the unmapped era is full of others: the Suhandinata Cup, the Asia
 * Mixed Team Championships, the Asian Games team event. They are recognisable
 * without the id, because BWF names a tie's draws bare "Singles"/"Doubles" with
 * no gender: the tie is the competitor, so `canonicalDraw` returns null and
 * `kindOf` says "team". That is a fact in the payload rather than a guess from
 * a name.
 */
function isTeamTournament(tmt) {
  if (isTeamEvent(tmt && tmt.cat)) return true;
  const draws = (tmt && tmt.draws) || [];
  return draws.length > 0 && draws.every(d => kindOf(d.name) === 'team');
}

/**
 * The junior circuit, which no reading of "Super 100 and above" includes.
 *
 * Again the ids do not say so — 10, 13, 33 and 35 are all junior and all
 * unmapped — but the payload does, twice over: the tournament is named for it
 * ("World Junior Championships", "Dutch Junior", "Asia Youth U19") and the draws
 * carry the age band ("BS U19"). Either is enough.
 */
const JUNIOR = /\b(junior|youth|u1[3-9]|u2[01]|under[\s-]*1[3-9])\b/i;

/* ⚠️ Exported because the Finals page's record table counts *tournaments
   played*, which is a different question from "what does the grid draw" and
   cannot be answered with `gridGroup(t) != null`: that also drops every Super
   100 and feeder event, and a career total that silently left those out would
   disagree with BWF's own player page for no reason the reader could see. The
   junior circuit is the one exclusion the record does want. */
export function isJunior(tmt) {
  if (JUNIOR.test(String((tmt && tmt.name) || ''))) return true;
  return ((tmt && tmt.draws) || []).some(d => JUNIOR.test(String(d.raw || '')));
}

/**
 * The three majors, recognised by name where the category id cannot be trusted.
 *
 * This is the pre-2019 id gap (Part 7) showing up where it does the most damage.
 * The 2017 World Championships is category **1**, the 2012 and 2010 Asian
 * Championships are **1** and **3**, and the 2017 Dubai World Superseries Finals
 * is **8** — so without this a 2017 Worlds result lands in the unmapped section
 * at the far right, and the one section that should hold exactly one cell every
 * year holds none.
 *
 * Narrow on purpose, and applied only after the junior and team exclusions —
 * "BWF World Junior Championships" is category 20, the senior id, and must not
 * come through here. It moves nothing but which section a result lands in: the
 * strip keeps weighting by the id it was given, which is the honest thing for a
 * size to do.
 */
/**
 * The continental multi-sport games, which have to be recognised by name
 * because BWF's id for them is worthless in every direction.
 *
 * In the recorded data one tournament — the Asian Games — has arrived as
 * category **1** (2010, 2014), **16** (2018), **74** (2022), and with **no
 * category at all** (2006). The 2019 European Games is **28** and the 2023 one
 * is **11**, the Continental Championships' own id. No rule over those ids can
 * be written; the name is the only thing that holds still.
 *
 * ⚠️ **The team editions are separate tournaments and must stay excluded.** BWF
 * ships "Asian Games 2018 (Team Event)" and "Asian Games 2018 ( Individual
 * Event)" as two rows, and the team one is caught by `isTeamTournament` before
 * this is reached — its draws are the bare "Singles"/"Doubles" of a tie. That
 * ordering is load-bearing: matched first, this would pull every team event on
 * to the board.
 *
 * ⚠️ **"Olympic Games" must not match**, which is why the continents are named
 * rather than matching "games". The Youth Olympics are already gone, as junior.
 */
/* ⚠️ `pan[\s-]?am(erican)?`, not `pan[\s-]?american`. BWF writes the same event five
   ways — "2007 Pan Am Games", "XVI Pan Am Games, Guadalajara 2011", "XVII Pan
   Am Games Toronto 2015", "Pan Am Games LIMA2019" and "XIX Panamerican Games
   Santiago 2023" — and a pattern that insisted on the full word caught only the
   last of the five. Measured against BWF's own calendars for 2007-2026,
   1 Oct 2026: four Pan American Games were landing in Unmapped. */
const REGIONAL_GAMES =
  /\b(asian|commonwealth|european|pan[\s-]?am(erican)?|african|all[\s-]?africa)\s+games\b/i;

/* Sub-regional games — a slice of one continent, not a continent. Left in
   Unmapped, where they already were: an East Asian Games title and an Asian
   Games title are not the same claim, and a row that holds both says neither.
   Tested first because "East Asian Games" contains "Asian Games". */
const SUB_REGIONAL_GAMES =
  /\b(east\s+asian|south[\s-]?east\s+asian|sea|mediterranean|islamic\s+solidarity|bolivarian|south\s+american|central\s+american|west\s+asian)\s+games\b/i;

export function isRegionalGames(name) {
  const n = String(name || '');
  return !SUB_REGIONAL_GAMES.test(n) && REGIONAL_GAMES.test(n);
}

/* ===================== which confederation owns a title =====================

   The five bodies that actually run the continental circuit. Keys rather than
   labels everywhere, because they travel in the link: a shared board has to
   open on the continents the sender had switched on, or the score it shows is
   not the score they were looking at. See `confederationOf` for why this is
   derived from the tournament's *name*.
   ==================================================================== */

export const CONFEDERATIONS = [
  { key: 'AS', label: 'Asia',    full: 'Badminton Asia' },
  { key: 'EU', label: 'Europe',  full: 'Badminton Europe' },
  { key: 'PA', label: 'Pan Am',  full: 'Badminton Pan Am' },
  { key: 'AF', label: 'Africa',  full: 'Badminton Confederation of Africa' },
  { key: 'OC', label: 'Oceania', full: 'Badminton Oceania' },
];

/**
 * The two that are on by default.
 *
 * ⚠️⚠️ **Derived, not chosen.** Every title on all five boards, split by the
 * winner's confederation. Measured 1 Oct 2026 over the **1210 titles that are
 * open to the world** — everything on these boards but the continental events
 * themselves, so the figure cannot be an artefact of what was just harvested:
 * **Asia 89.3%, Europe 10.5%**, and Pan Am, Africa and Oceania have *two
 * between them*, a Canadian in 2026 and an Australian pair in 2009. So these two are where the sport is, and
 * the other three are switched on by a reader who wants to ask a different
 * question rather than left on for a completeness nobody is reading.
 *
 * ⚠️ Europe is in it on current evidence as much as on history. Viktor AXELSEN
 * and Anders ANTONSEN, Carolina MARIN, and a French squad deep enough to hold
 * seeds in three draws make a European Championships a tournament a world top
 * ten has to win. In 2008 it would have been a harder call.
 */
export const CONF_DEFAULT = ['AS', 'EU'];

/* ⚠️ Oceania and Pan Am are tested **before** Africa and Asia, because the
   names overlap and the more specific one has to win: "Pan American" contains
   "America", and nothing else in the list is a prefix of anything. */
const CONF_BY_NAME = [
  [/\boceania\b/i, 'OC'],
  [/\bpan[\s-]?am(erican)?\b|\bamericas?\b/i, 'PA'],
  [/\b(africa|african)\b/i, 'AF'],
  [/\beurop(e|ean)\b/i, 'EU'],
  [/\basian?\b/i, 'AS'],
];

/**
 * Which confederation's event this is, by name, or null.
 *
 * ⚠️⚠️ **By name, like everything else about these events.** The same argument
 * `isRegionalGames` makes: BWF has filed the Asian Games under four different
 * category ids and under none at all, so no id rule can be written. The name is
 * the only thing that holds still.
 *
 * ⚠️⚠️ **The Commonwealth Games comes back null, and that is the decision.** It
 * is not a continental event at all — it spans four of these five
 * confederations — so there is no chip that could honestly switch it on or off,
 * and a title no chip governs is a title that cannot sit on a board whose
 * denominator a chip moves. BWF's own calendar also has no *individual* entry
 * for Glasgow 2014, only the mixed team event, so a Commonwealth row would show
 * a hole that is a gap in the data rather than a fact about the sport. It stays
 * where it already is on a player's own grid, in the Continental Games section,
 * and it does not reach the winners' board. Settled 1 Oct 2026.
 *
 * ⚠️ The Olympics is null too, for the opposite reason: it is everybody's, so
 * no continent owns it. Nothing asks — `pyramidTier` matches it first.
 */
export function confederationOf(name) {
  const n = String(name || '');
  if (!n) return null;
  for (const [re, key] of CONF_BY_NAME) if (re.test(n)) return key;
  return null;
}

/** The keys that are real, in `CONFEDERATIONS` order, with the default for none. */
export function confKeys(list) {
  const want = new Set((list || []).map(String));
  const kept = CONFEDERATIONS.filter(c => want.has(c.key)).map(c => c.key);
  return kept;
}

/**
 * The season a category id can first be believed in.
 *
 * ⚠️ **Before the Superseries began, `tournament_category_id` carries no tier
 * information at all.** Verified against BWF live, 30 Aug 2026: in 2006 the
 * **World Championships**, the **All England** and an International Series are
 * all category **6**, and the Asian Games has no category. Reading those ids
 * as tiers is what dropped seven of LIN Dan's ten 2006 tournaments — including
 * an All England title — as "below Super 100".
 */
const IDS_MEAN_SOMETHING = 2007;

/**
 * And the ids *below* the World Tour are only believed a season later still.
 *
 * ⚠️ 2007 is the first Superseries season and its ids are mostly right — 2, 8,
 * 3 and 4 all appear and all mean what they say — but BWF was still filing
 * Grand Prix events as category 6. That cost exactly two titles, one each:
 * LIN Dan's 2007 German Open and LEE Chong Wei's 2007 Philippines Open. So a
 * feeder-circuit id before 2008 is treated as no information rather than as a
 * reason to drop the result.
 */
const BELOW_BELIEVED = 2008;

/** The calendar year a tournament started in, or null. */
const startYear = tmt => Number(String((tmt && tmt.start) || '').slice(0, 4)) || null;

/**
 * The season-ending final, under every name BWF has given it.
 *
 * ⚠️⚠️ **One pattern, used by both classifiers.** There were two, and they
 * disagreed: the harvest matched the bracketing words with a bounded gap and
 * the grid wanted them adjacent — so "World Super Series **Masters** Finals",
 * which is what the 2008 and 2009 editions are called, fell through the grid's
 * version to its category, **8**, and drew as a *Super 1000*. LEE Chong Wei won
 * both, and on his honours board the two titles were sitting in the wrong row
 * while the Winners page had them right. Reported by the user, 1 Oct 2026, as
 * two missing Finals.
 *
 * The lesson was already written down in `PYRAMID_BY_NAME` and only half
 * applied, which is the argument for one constant rather than two regexes that
 * mean the same thing.
 */
export const FINALS_NAME = /(super\s*series|world\s*tour).{0,24}\bfinals\b/i;

/**
 * A continental championships, under every name BWF has given one.
 *
 * ⚠️⚠️ **One pattern, used by both classifiers** — the lesson `FINALS_NAME`
 * above was written to record, applied in advance this time rather than after a
 * reader found two titles in the wrong row.
 *
 * ⚠️⚠️ **The gap is the whole difficulty.** The pattern this replaced wanted the
 * continent *adjacent* to the word, and BWF puts something between them in more
 * years than not: "Oceania **Individual** Championships", "All Africa
 * **Individual** Championships", "African **Senior Individual** Championship",
 * "XX Pan Am **Individual** Championships", "2015 African **Continental**
 * Championships", "XVI Pan American **Badminton** Championships". Measured over
 * BWF's own calendars for 2007-2026, 1 Oct 2026: an adjacent pattern catches the
 * European and Asian championships and misses most of the other three
 * confederations outright.
 *
 * A bounded gap then needs an exclusion list, which `NOT_CONTINENTAL` is:
 * widening the pattern is what lets the **club** championships and the
 * **sub-regional** ones in.
 */
export const CONT_CHAMPS_NAME =
  /\b(asian?|europ(e|ean)|africa[n]?|oceania|americas?|pan[\s-]?am(erican)?)\b.{0,26}\bchampionships?\b/i;

/**
 * Named like a continental championships and not one.
 *
 * ⚠️ **The club championships.** "2014 European Club Championships" is a
 * fortnight of European league sides and it clears the bounded gap on the word
 * *Club*. Five of them are in the recorded calendars.
 *
 * ⚠️⚠️ **Half a continent is not a continent.** Badminton Asia runs four
 * sub-regional championships of its own — Southeast, South, Central and West
 * Asia — and every one of them is literally called "Badminton Asia <region>
 * Regional Championships", so they all read as an Asian Championships through a
 * gap this wide. They are excluded for the reason `SUB_REGIONAL_GAMES` gives:
 * a South Asia title and an Asian Championships title are not the same claim.
 * One word — *Regional* — catches all four families, now and as they are added.
 */
const NOT_CONTINENTAL = /\bclub\b|\bregional\s+championships?\b/i;

/**
 * Whether a tournament name is a continental championships.
 *
 * ⚠️ Does **not** rule out team, junior, para or veterans editions: those are
 * recognised from the payload by `gridGroup` and from the name by `pyramidTier`,
 * and both do it before they reach here. This answers one question only.
 */
export function isContinentalChamps(name) {
  const n = String(name || '');
  return !NOT_CONTINENTAL.test(n) && CONT_CHAMPS_NAME.test(n);
}

/* ⚠️ A test may be a **function** as well as a pattern, which is what lets the
   continental rule carry its own exclusions without `gridGroup` having to know
   about them. `majorByName` is the only reader. */
const MAJOR_BY_NAME = [
  [/\bworld\s+championships?\b/i, 20],
  [FINALS_NAME, 22],
  [isContinentalChamps, 11],
];

/** The first `MAJOR_BY_NAME` rule a name answers to, or null. */
function majorByName(name) {
  for (const [test, group] of MAJOR_BY_NAME) {
    if (typeof test === 'function' ? test(name) : test.test(name)) return group;
  }
  return null;
}

/**
 * The grid section a tournament belongs to, or null if it does not belong in the
 * grid at all.
 *
 * Super 100 and above (settled 22 Aug 2026). Below that, an event is rarely the
 * same standard twice — the feeder circuit reshuffles year to year — and a
 * Future Series title sorted next to a Super 1000 title would read as the same
 * result. Team events are out for the older reason: they carry no individual
 * position, so a team cell is a blank. The junior circuit is out because it is
 * not the same sport being measured.
 *
 * Takes the whole tournament rather than its category because the category is
 * exactly what cannot be trusted here: the ids from before 2018 are unmapped,
 * and among them are team events and junior events that would otherwise be waved
 * through into the grid.
 *
 * The rest of the unmapped ids — the Superseries, Premier and Grand Prix era —
 * are kept together as one 'OTHER' section on the end rather than dropped. They
 * *are* Super-100-and-above events under earlier names, and dropping them would
 * silently blank the first half of a long career. Putting them last, in one
 * section with one toggle, says plainly that their placing is a guess.
 */
export function gridGroup(tmt) {
  /* ⚠️ First, and before the category is even looked at. A team edition and a
     junior event are recognised from their *draws*, which is a fact in the
     payload, and both have arrived carrying ids that would otherwise wave them
     straight through — "Asian Games 2018 (Team Event)" is category 16, the same
     id as the individual edition beside it. */
  if (isTeamTournament(tmt) || isJunior(tmt)) return null;

  const cat = tmt && tmt.cat;
  const name = String((tmt && tmt.name) || '');
  const year = startYear(tmt);

  /* ⚠️ Second, and before the id, because for these the id is not merely
     unreliable but actively wrong: BWF has filed the Asian Games under four
     different categories and under none at all, and the 2023 European Games
     under the Continental Championships' own. Left to the id, one games would
     be a Continental and the next would be Unmapped. */
  if (isRegionalGames(name)) return 'GAMES';

  const g = cat === 'OLY' ? 'OLY' : Number(cat);
  if (cat != null && cat !== '' && GRID_ORDER.includes(g)) return g;

  /* ⚠️ The name rescues run **before** the era mapping, because an old category
     id is not always one tier. Category 8 is Superseries Premier *and* the
     Dubai World Superseries Finals; category 3 is Grand Prix Gold *and* some
     Continental Championships. Mapping first put the 2017 season-ending Finals
     in the Super 1000 block — the id was right and the tournament was not. */
  const named = majorByName(name);
  if (named != null) return named;

  /* Before the Superseries, the id is not evidence of anything, so nothing is
     read off it: whatever the rescues above have not placed goes to Unmapped,
     which is exactly what Unmapped is for. Dropping these instead is what hid
     LIN Dan's 2006 All England, Macau and Chinese Taipei titles. */
  if (year && year < IDS_MEAN_SOMETHING) return 'OTHER';

  // Nothing left to go on, and no name was enough.
  if (cat == null || cat === '') return null;

  // A Superseries Premier is drawn where a Super 1000 is drawn. The strip still
  // calls it what it was; only the comparison views translate.
  const mapped = mappedTier(g);
  if (mapped != null) return mapped;

  /* Below Super 100, and out — but only once an id below the World Tour can be
     believed. In 2007 BWF was still calling Grand Prix events category 6, and
     believing it dropped one title from each of the two careers this project
     most wants to compare. */
  if (BELOW_GRID.has(g)) return year && year < BELOW_BELIEVED ? 'OTHER' : null;
  return 'OTHER';
}

/* The one row whose era name is not simply its category's label. The Tour
   Finals is the same rung and the same event under both structures and was
   called something else; everything else on the era ladder *is* a pre-2018
   category id, and `LEVEL` already names it. */
const ERA_LABEL = new Map([['22', 'Superseries Finals']]);
const ERA_CODE = new Map([['22', 'SSF']]);

/* ⚠️ The honours board's label gutter is 84px of 10px mono, and what actually
   fits is **twelve** characters, not the fourteen the arithmetic suggests — the
   count sits beside it. "Continental" and "Tour Finals" are the longest World
   Tour names at eleven and clear it; "Superseries Premier" went out as
   "Superseries Pr" and "Regional Games" lost its last letter, both of which read
   as a bug rather than as an abbreviation. Only the names that overflow are
   shortened, and the full one stays on the row's tooltip. */
const SHORT = new Map([['8', 'SS Premier'], ['3', 'GP Gold'],
  /* ⚠️ Both continental rows overflow twelve characters now they are named as
     a pair — 'Continental Games' is seventeen and 'Continental Champs' is
     eighteen — so both are shortened, and the gutter keeps them distinguishable
     by the word that differs rather than by the word they share. */
  ['GAMES', 'Cont. Games'], ['11', 'Cont. Champs']]);

/* The Tour Finals is the one that only overflows once it has been *renamed*:
   'Tour Finals' fits and 'Superseries Finals' does not, so unlike the two above
   this one is conditional on the era. */
const ERA_SHORT = new Map([['22', 'SS Finals']]);

/**
 * The level as it fits in the honours board's gutter: the full name wherever it
 * does fit, which is everywhere in World Tour names.
 *
 * ⚠️ Total for every group in either era, not only for the combinations that
 * arise — 8 and 3 are era ids and are shortened whichever era is asked for,
 * because a function that is right only where it happens to be called is a trap
 * for the next reader.
 */
export function gridGroupShort(group, era) {
  if (era === 'ss' && ERA_SHORT.has(String(group))) return ERA_SHORT.get(String(group));
  if (SHORT.has(String(group))) return SHORT.get(String(group));
  return gridGroupLabel(group, era);
}

/* The two sections that are not one of BWF's category ids and so have no entry
   in `LEVEL`. Deliberately not added to it: `LEVEL` is the strip's table, keyed
   on the `cat` a tournament actually arrives with, and every key in it has to
   have a chip position. Nothing ever arrives as 'GAMES' or 'OTHER'. */
/* ⚠️ 'Continental Games' rather than 'Regional Games' (renamed 1 Oct 2026).
   The two sit next to each other now, and a reader looking at "Regional Games"
   above "Continental Champs" has no way to tell that both words mean the same
   circle of countries. Naming them the same thing twice is what says they are a
   pair: one every four years, one every year. */
const SECTION_LABEL = new Map([['OTHER', 'Unmapped'], ['GAMES', 'Continental Games']]);

export function gridGroupLabel(group, era) {
  if (era === 'ss' && ERA_LABEL.has(String(group))) return ERA_LABEL.get(String(group));
  const own = SECTION_LABEL.get(String(group));
  return own != null ? own : levelLabel(group);
}

/**
 * The section as it fits above a single narrow column.
 *
 * The band over the grid is the only text there is, and several sections —
 * Olympics, Worlds, Continental — are one slot wide by construction, so the
 * ordinary labels clipped to "WO" and "CO", which reads as a bug rather than as
 * an abbreviation. Three characters is what fits at the smallest zoom, so three
 * characters is what they get; the full name is on the tooltip.
 */
const GRID_CODE = {
  OLY: 'OLY', 20: 'WCH', 22: 'WTF', 11: 'CON',
  GAMES: 'GMS',
  23: 'S1000', 24: 'S750', 25: 'S500', 26: 'S300', 27: 'S100',
  // The Superseries-era ladder, under its own ids.
  8: 'SSP', 2: 'SS', 3: 'GPG', 4: 'GP',
  OTHER: 'OTH',
};

export function gridGroupCode(group, era) {
  if (era === 'ss' && ERA_CODE.has(String(group))) return ERA_CODE.get(String(group));
  return GRID_CODE[group] || String(group == null ? '' : group);
}

/**
 * How far a result got, as a number that sorts best-first.
 *
 * Steps from the final for anything on the ladder — 0 is the champion — and then
 * the results with no rung on it, in the order they deserve: out in the group
 * stage, out in qualifying, a placing we do not recognise, no individual placing
 * at all. The gaps in the numbering keep those clear of the ladder, where a
 * round of 128 is 7.
 */
/* ⚠️ `soon` sorts behind everything, including `na`. A tournament nobody has
   played cannot be a career-best, and `seasonResults` sorts on this. */
const OFF_LADDER = { r1: 10, q: 20, unk: 30, na: 40, soon: 50 };
const LAST = 90;

export function resultRank(info) {
  if (!info) return LAST;
  if (info.steps != null) return info.steps;
  return OFF_LADDER[info.tier] != null ? OFF_LADDER[info.tier] : LAST;
}

/**
 * The season a tournament belongs to, which is not always the year it was
 * played in.
 *
 * ⚠️ **The season-ending Finals belongs to the season it concludes.** COVID
 * pushed the 2020 edition to 27 January 2021, and BWF files it under
 * `tmtYear=2021` — so a player who competed in both it and the 2021 edition
 * that December has *two* Tour Finals in one row, which is a contradiction: the
 * Finals is the one event there is exactly one of per season. The fix is
 * BWF's own name, which still says which edition it is:
 * "HSBC BWF World Tour Finals 2020 (New Dates)".
 *
 * ⚠️ Deliberately **not** a general "the year in the name wins" rule. Three
 * other events in the recorded data carry an earlier year than the date they
 * were played on — the Tokyo 2020 Olympics (July 2021) and both halves of the
 * 2022 Asian Games (September 2023) — and those should stay where they were
 * played. The difference is not that BWF marked two of them "(New Dates)",
 * which it did inconsistently; it is that the Finals is *retrospective*. It is
 * the final of a season already played, contested by the players that season's
 * results qualified. An Olympics is not the conclusion of anything, and saying
 * a player competed at the Olympics in 2020 would be false.
 */
export function tournamentSeason(tmt) {
  const start = Number(String((tmt && tmt.start) || '').slice(0, 4)) || null;
  if (gridGroup(tmt) !== 22) return start;

  const years = (String((tmt && tmt.name) || '').match(/\b(?:19|20)\d{2}\b/g) || []).map(Number);
  if (!years.length) return start;
  // The last year in the name: "Dubai World Superseries Finals 2017" has one,
  // and a name that ever carries two would mean the edition, not the venue.
  const edition = years[years.length - 1];
  // Only ever backwards. A qualifier played in December for next year's event
  // — "2024 European … Championships Qualification" ran in 2023 — was still
  // played in the season it was played in.
  return start && edition < start ? edition : start;
}

/**
 * One season's results, bucketed by section and sorted best-first inside each.
 *
 * Only results in the chosen discipline. A tournament the player entered in some
 * *other* discipline is not a result here and takes no slot — under the old
 * tournament-per-column layout it needed a state of its own, because the column
 * existed either way; here the question does not arise.
 *
 * Ties are broken by date, oldest first, so a row is stable from render to
 * render rather than reshuffling itself when nothing has changed.
 *
 * ⚠️ `today` is only ever used to ask whether a tournament is still on, which
 * changes what a round name in `position` means — see `positionInfo`. Left out,
 * every result reads as finished, which is what every result but one is.
 */
export function seasonResults(season, kind, preferred, era, today) {
  const by = new Map();

  for (const tmt of (season && season.tournaments) || []) {
    const modern = gridGroup(tmt);
    if (modern == null) continue;
    const group = eraGroup(modern, era);
    const draw = drawForKind(tmt, kind, preferred);
    if (!draw) continue;
    const info = positionInfo(draw.position, draw, tournamentPhase(tmt, today));
    // `from` is the tier this actually was, on the results the chosen era had to
    // translate to get here. Null on everything already in its own vocabulary —
    // which is the pre-2018 half of a career in Superseries mode.
    const from = translatedFrom(tmt.cat, era);
    const cell = { group, tmt, draw, info, tier: info.tier, from,
      rank: resultRank(info) };
    const list = by.get(group);
    if (list) list.push(cell); else by.set(group, [cell]);
  }

  for (const list of by.values()) {
    list.sort((a, b) => a.rank - b.rank
      || (String(a.tmt.start) < String(b.tmt.start) ? -1
        : String(a.tmt.start) > String(b.tmt.start) ? 1 : 0));
  }
  return by;
}

/**
 * The sections to draw, in order, with the width each needs.
 *
 * A section is **as wide as the most results anyone put in it in any one
 * season**. That is the narrowest the grid can be while still fitting every row,
 * and it is derived rather than declared — which is just as well, because the
 * declared answer moves: four Super 1000s in 2026, five in 2027, and five in
 * 2021 because that January ran two Super 1000 Thailand Opens back to back in
 * the Bangkok bubble.
 *
 * ⚠️ The consequence is that a level a player never fills completely is never
 * drawn at full width. Somebody who plays three of the four Super 1000s every
 * year gets a three-slot section, and the fourth is invisible rather than empty.
 * Fixing that means asking BWF what the calendar held — see Part 7.
 *
 * Takes every career that will be drawn, because two grids side by side are only
 * comparable if their sections are the same width.
 */
export function gridSections(rowsPerCareer, era) {
  const width = new Map();
  for (const rows of rowsPerCareer || []) {
    for (const by of rows || []) {
      for (const [group, list] of by) {
        width.set(group, Math.max(width.get(group) || 0, list.length));
      }
    }
  }
  return gridOrder(era).filter(g => width.has(g))
    .map(g => ({ group: g, n: width.get(g),
      label: gridGroupLabel(g, era), code: gridGroupCode(g, era) }));
}

/**
 * One row of cells: every section's slots in order, padded on the right.
 *
 * `first` marks the opening slot of each section — the only place the grid draws
 * a line. Everywhere else the cells butt together, so a run of the same result
 * reads as one shape.
 */
export function sectionCells(by, sections) {
  const out = [];
  for (const section of sections || []) {
    const list = (by && by.get(section.group)) || [];
    for (let slot = 0; slot < section.n; slot++) {
      const cell = list[slot];
      out.push(cell
        ? { ...cell, section, slot, first: slot === 0 }
        : {
          section, slot, first: slot === 0, group: section.group,
          tmt: null, draw: null, info: null, tier: 'off', rank: LAST,
        });
    }
  }
  return out;
}

/**
 * A whole career as grid rows, newest first.
 *
 * Regroups every tournament by the season it *belongs* to rather than by the
 * `tmtYear` BWF returned it under, which is what moves the delayed 2020 Finals
 * out of the 2021 row. Done over the career as a whole, not season by season,
 * because a tournament can move between rows and one of those rows may not
 * exist yet — or at all.
 */
export function careerRows(seasons, kind, preferred, era, today) {
  const byYear = new Map();
  for (const s of seasons || []) {
    for (const t of s.tournaments || []) {
      const year = tournamentSeason(t) || s.year;
      const list = byYear.get(year);
      if (list) list.push(t); else byYear.set(year, [t]);
    }
  }
  return [...byYear.keys()].sort((a, b) => b - a).map(year =>
    ({ year, by: seasonResults({ year, tournaments: byYear.get(year) },
      kind, preferred, era, today) }));
}

/**
 * The years a set of careers covers, most recent first, with no gaps in the
 * middle.
 *
 * Takes the bucketed rows rather than the raw seasons, so it counts only years
 * that put something *in the grid*. A player whose first recorded year is a
 * junior season would otherwise open with a row that is blank by construction —
 * every tournament in it was excluded — which reads as a year they did not play
 * rather than a year the grid does not cover.
 */
export function gridYears(rowsPerCareer) {
  const years = new Set();
  for (const rows of rowsPerCareer || []) {
    for (const row of rows || []) if (row.by && row.by.size) years.add(row.year);
  }
  if (!years.size) return [];
  const lo = Math.min(...years), hi = Math.max(...years);
  // Every year between the first and the last, not only the ones with results: a
  // season somebody missed entirely is a fact about the career and should be an
  // empty row, not a row that is not there.
  const out = [];
  for (let y = hi; y >= lo; y--) out.push(y);
  return out;
}

/* ============================ the honours board ============================

   The third view, and the only one that is not organised by season.

   The strip asks "what did this year look like", and the grid asks "what did
   their seasons look like". Both are answers to a question about *time*, and
   both spend most of their area saying that somebody went out in the early
   rounds — which is true, and is most of any career, and is not what anybody
   means when they ask how good a player was.

   This asks the other question: what have they actually done. One row per
   level, every result that cleared a bar, nothing else drawn at all. A career
   collapses to a shape you can hold in your eye, and two of them can be laid
   against each other.

   Two things carry the meaning, and neither of them is position in a row:

   - **Height.** Which row a square is in says what it was worth. The rows are
     the same order as the grid's sections, hardest at the top.
   - **Size.** A row's squares are φ times the *area* of the row below, so the
     ladder is geometric rather than a list. An Olympic gold is not one more
     title; it is worth a great deal more than even a World Championship, and
     the picture should say so without being read.

   ⚠️ φ is applied to **area, not to side**. Ten levels at φ per side is a
   ratio of φ⁹ ≈ 76 between the top row and the bottom, which is not a
   drawing, it is one square and some dust. Per area the side ratio is
   √φ ≈ 1.272 and the range is 8.4, which fits on a screen and still reads as
   a step change at every rung. Area is also the right dimension on its own
   merits: it is what the eye totals up when it judges a block, and worth is
   what the ratio is trying to express.
   ==================================================================== */

/**
 * The bar a result has to clear to be drawn, hardest last.
 *
 * `rank` is compared against `resultRank`, so these are steps from the final
 * and the off-ladder results — a group-stage exit, a qualifying loss — are
 * excluded by arithmetic rather than by a special case.
 */
export const HONOUR_STEPS = [
  { key: 'qf', label: 'QF+', full: 'quarter-final or better', rank: 3 },
  { key: 'sf', label: 'SF+', full: 'semi-final or better',    rank: 2 },
  { key: 'f',  label: 'F+',  full: 'final or better',         rank: 1 },
  { key: 'w',  label: 'W',   full: 'titles only',             rank: 0 },
];

/* The semi-finals. High enough that the board is a list of achievements rather
   than a list of appearances — a quarter-final at a Super 300 is a fortnight's
   work, not an honour — and low enough that a good career still has a shape at
   every level rather than three green squares and eight empty rows. */
export const HONOUR_DEFAULT = 'sf';

export function honourStep(key) {
  return HONOUR_STEPS.find(s => s.key === key)
    || HONOUR_STEPS.find(s => s.key === HONOUR_DEFAULT);
}

export const PHI = (1 + Math.sqrt(5)) / 2;

/* One row up multiplies the *area* by φ, so the side goes up by √φ. See the
   warning above for why this is not φ itself. */
const HONOUR_SIDE_RATIO = Math.sqrt(PHI);

/**
 * Levels that take no rung of their own, and the level whose rung they share.
 *
 * Names its partner rather than meaning "the one above me in `GRID_ORDER`", so
 * that where a level is *listed* and what it is *worth* stay independent.
 *
 * ⚠️ **The Continentals used to be in here, sharing the Super 1000's rung**, and
 * the argument for it was that giving them a rung of their own broke the Super
 * ladder: with Continental between them, Super 1000 → Super 750 was one step
 * and Super 750 → Super 500 was two, so the official five-rung ladder came out
 * unevenly spaced for a reason that had nothing to do with the Super events.
 *
 * `HALF_STEP` is what answers that without the sharing. Rungs are counted in
 * **half steps**, so the Continental Championships and the Continental Games can
 * each have one of their own and the five Super levels still sit on five evenly
 * spaced rungs — 6, 8, 10, 12, 14, a full step apart every time.
 *
 * ⚠️ The Superseries-era tiers stay, and still share the rung of the modern tier
 * they are drawn over rather than being handed a ladder of their own. That is
 * what keeps the *sizes* identical in both eras: switching vocabulary must not
 * resize an Olympic square, or the two readings could not be held against each
 * other at all. It also leaves the Super 500's rung simply unused in Superseries
 * mode, so the extra size step between Superseries and Grand Prix Gold is drawn
 * rather than closed up — which is honest, because that gap was real.
 */
const SHARES_RUNG = new Map([
  [8, 23], [2, 24], [3, 26], [4, 27],
]);

/* ========================= the ladder's half steps =========================

   ⚠️⚠️ **Every rung is counted in half steps**, so a level can sit √φ above
   the one below it as well as a whole φ. The rungs stay integers and the ladder
   stays one geometric sequence; it just has twice the resolution, and the
   exponent is halved wherever a rung is turned into a size or a weight.

   The reader's design, 1 Oct 2026, and the problem it solves is real: once the
   Continental Games and the Continental Championships are both on the ladder,
   full steps all the way up put the Olympics at φ^6 = 17.9 Super 750s, which
   nobody believes. Their rule instead:

     Super 1000  → Tour Finals            half   — "world tour finals aren't
                                                   worth that much more than
                                                   Super 1000s"
     Tour Finals → Continental Champs     full   — a continental title is a
                                                   rank above a tour title
     Cont Champs → Continental Games      half   — same circle of countries,
                                                   one every four years
     Cont Champs → World Championships    full   — continental to global
     Cont Games  → Olympics               full   — continental to global
     World Chps  → Olympics               half   — every four years against
                                                   every year, at world level

   ⚠️⚠️ **It closes, and it leaves the Olympics exactly where it already was.**
   Olympics 6.854 — φ^4, unchanged — Worlds 5.388, Continental Games 4.236,
   Continental Champs 3.330, Tour Finals 2.058, Super 1000 1.618, Super 750 1.
   Two tiers were inserted above the Tour Finals and the top of the ladder did
   not move: that is the arithmetic the half steps buy, and it is why the whole
   twenty-year board can gain two rows without every Olympic square growing.

   What it costs, measured across all five disciplines (1 Oct 2026): LIN Dan and
   LEE Chong Wei swap first and second on career total, 290 to 268. That is not a
   side effect, it is the change — demoting the Tour Finals from φ^2 to φ^1.5
   takes a rung off four of LEE Chong Wei's biggest titles, and he has no Olympic
   or world gold to put back. Carolina MARIN and Akane YAMAGUCHI swap second and
   third, 185 to 184; mixed doubles does not move at all.
   ==================================================================== */

/* The levels that sit **half** a step below the level listed above them in
   `GRID_ORDER`. Everything else is a full step, which is why this names the
   exceptions rather than every gap. */
const HALF_STEP = new Set(['20', 'GAMES', '11', '23']);

/* Derived from GRID_ORDER and the two maps above, never written out. A level
   added to the order gets its own rung automatically, and the two cannot drift.

   Two passes, because a sharer can be listed either side of its partner: the
   rungs are handed out to the levels that earn one, in order, and the sharers
   are then given their partner's. */
const RUNGS = (() => {
  const rung = new Map();
  let r = 0;
  let first = true;
  for (const g of GRID_ORDER) {
    if (SHARES_RUNG.has(g)) continue;
    // Half a step where this level is listed as a half step down, a whole one
    // otherwise. The top of the ladder is rung 0 and steps down from nothing.
    if (!first) r += HALF_STEP.has(String(g)) ? 1 : 2;
    first = false;
    rung.set(String(g), r);
  }
  for (const [g, peer] of SHARES_RUNG) {
    const shared = rung.get(String(peer));
    if (shared != null) rung.set(String(g), shared);
  }
  return { rung, last: r };
})();

/**
 * Which rung of the size ladder a level sits on, counting from the top.
 *
 * ⚠️ **In half steps**, so the numbers are twice what a reader counting rows
 * would expect: the Olympics is 0, the World Championships is 1 and the Super
 * 750 is 8. Everything that turns a rung into a size or a weight divides by two
 * — see `honourScale` and `titleWeight` — and nothing else should be reading
 * this as a count of anything.
 *
 * Not the same as its place in `GRID_ORDER`: rows are ordered one way and sized
 * another, because two levels can be worth the same without being the same
 * thing.
 */
export function honourRung(group) {
  // Compared as strings: the level ids are numbers in `GRID_ORDER` but they
  // make a round trip through `data-group` on the way back from the DOM, and a
  // lookup silently missing would put a Super 1000 row at the size of the
  // bottom rung rather than failing.
  const r = RUNGS.rung.get(String(group));
  return r == null ? RUNGS.last : r;
}

/**
 * How many times the base size a row's squares are, as a bare number.
 *
 * Unitless on purpose: the app hands it to CSS as `--k` and the zoom slider
 * moves the base underneath it, so changing the size of everything is one
 * custom property and no re-render.
 *
 * Keyed on the level's rung rather than on which rows happen to be on screen,
 * so switching a level off does not resize the ones left behind — a square
 * means the same thing whatever else is showing, which is the whole basis for
 * comparing two boards.
 */
export function honourScale(group) {
  /* ⚠️ `/ 2` because the rungs are half steps. Without it every size on the
     board would be squared against the ladder it is supposed to be drawing, and
     an Olympic square would be 47 times a Super 100 rather than 5.4. */
  return Math.pow(HONOUR_SIDE_RATIO, (RUNGS.last - honourRung(group)) / 2);
}

/**
 * A whole career as honours: every result at or above the bar, by level.
 *
 * Takes the rows the grid already built, so the Finals reattribution and the
 * junior/team exclusions are settled in one place and cannot disagree between
 * the two views.
 *
 * `entries` counts everything at that level whatever it scored, which is what
 * separates the two ways a row can be empty. "Never won a match that mattered
 * at Super 750" and "never played a Super 750" look identical on a board that
 * only draws what cleared the bar, and they are not remotely the same claim.
 */
export function careerHonours(rows, maxRank) {
  const by = new Map();
  const entries = new Map();

  for (const row of rows || []) {
    for (const [group, list] of (row.by || new Map())) {
      entries.set(group, (entries.get(group) || 0) + list.length);
      for (const cell of list) {
        if (cell.rank > maxRank) continue;
        const kept = { ...cell, year: row.year };
        const bucket = by.get(group);
        if (bucket) bucket.push(kept); else by.set(group, [kept]);
      }
    }
  }

  // Best first, then oldest first — the same tie-break as a grid row, so a
  // board is stable from render to render.
  for (const list of by.values()) {
    list.sort((a, b) => a.rank - b.rank
      || (String(a.tmt.start) < String(b.tmt.start) ? -1
        : String(a.tmt.start) > String(b.tmt.start) ? 1 : 0));
  }
  return { by, entries };
}

/**
 * The rows to draw, hardest first.
 *
 * A level appears if anyone on screen ever *entered* it, not if they placed in
 * it — an empty Super 1000 row is a fact about a career and one of the more
 * eloquent ones. Levels nobody has ever played are left out entirely, because
 * that is a fact about the calendar instead.
 */
export function honourSections(perCareer, era) {
  const present = new Set();
  const most = new Map();
  for (const h of perCareer || []) {
    for (const [group, n] of (h.entries || new Map())) {
      if (n > 0) present.add(group);
    }
    for (const [group, list] of (h.by || new Map())) {
      most.set(group, Math.max(most.get(group) || 0, list.length));
    }
  }
  return gridOrder(era).filter(g => present.has(g)).map(g => ({
    group: g,
    label: gridGroupLabel(g, era),
    // What the gutter shows; `label` is what the tooltip says. The same in
    // World Tour names, where every level's name already fits.
    short: gridGroupShort(g, era),
    code: gridGroupCode(g, era),
    n: most.get(g) || 0,
    scale: honourScale(g),
  }));
}

/* ========================= matching a typed name =========================

   Pure, so the suggestion order can be tested without a browser or a network.

   ⚠️ **BWF stores names given-name-first and displays them surname-first.** The
   search endpoint holds AN Se Young as "Se Young AN"; the ranking tables return
   "AN Se Young". Both are the same person and a reader may type either, so
   matching is done word by word rather than on the string — every word of the
   query has to begin some word of the name, in any order.
   ==================================================================== */

const words = s => String(s || '').toLowerCase().split(/[^a-z0-9]+/i).filter(Boolean);

/**
 * How well a name answers a query, or -1 for not at all. Higher is better.
 *
 * The ranking is deliberately coarse — four bands, then the player's world
 * ranking inside them — because the difference that matters is "the person you
 * meant" against "somebody who shares a syllable", not a similarity score.
 */
export function nameScore(name, query) {
  const q = words(query);
  const n = words(name);
  if (!q.length || !n.length) return -1;

  // Every word of the query has to be somewhere, or this is not the player.
  const used = new Set();
  for (const qw of q) {
    const at = n.findIndex((nw, i) => !used.has(i) && nw.startsWith(qw));
    if (at < 0) return -1;
    used.add(at);
  }

  const whole = q.every(qw => n.includes(qw));
  const joined = n.join(' ');
  // "lee ch" should put LEE Chong Wei above WANG Lee Chong-something.
  const fromStart = joined.startsWith(q.join(' '));
  return (whole ? 4 : 0) + (fromStart ? 2 : 0) + (n[0].startsWith(q[0]) ? 1 : 0);
}

/**
 * The roster entries that answer a query, best first.
 *
 * `rank` breaks ties, so among two equally good name matches the higher-ranked
 * player comes first — which is the whole point of holding a roster: BWF's own
 * search put the world number one at index 13 of his own surname.
 */
export function rosterMatches(roster, query, limit = 12) {
  /* ⚠️ The same two-character floor `searchPlayers` uses, and here rather than
     only in the caller: a single letter matches a third of the roster, and a
     pure function that hands back sixty players for "a" is a trap for whoever
     calls it next. */
  if (String(query || '').trim().length < 2) return [];
  const scored = [];
  for (const p of roster || []) {
    const score = nameScore(p.name, query);
    if (score >= 0) scored.push({ p, score });
  }
  scored.sort((a, b) => b.score - a.score
    || (a.p.rank || 999) - (b.p.rank || 999)
    || (a.p.name < b.p.name ? -1 : a.p.name > b.p.name ? 1 : 0));
  return scored.slice(0, limit).map(x => x.p);
}

/**
 * The local list and BWF's, as one.
 *
 * ⚠️ **Local first, and never local only.** The roster is the current top of
 * five ranking tables; LIN Dan and LEE Chong Wei are in none of them, and they
 * are the comparison this project was built for. What BWF returns is kept in
 * full, minus anybody already shown.
 */
export function mergeSuggestions(local, remote, limit = 12) {
  const out = [];
  const seen = new Set();
  for (const p of [...(local || []), ...(remote || [])]) {
    if (!p || !p.id || seen.has(String(p.id))) continue;
    seen.add(String(p.id));
    out.push(p);
    if (out.length >= limit) break;
  }
  return out;
}

/* ============================ the tournament now ============================

   The third page: whatever tournament is on, and its order of play, without
   anybody having to pick one.

   `vue-tmt-schedule` hands back three tournaments — the one with live scores,
   the one before it, the one after — each with BWF's own label ("Live Scores!",
   "View Results", "View Draws"). Everything below turns those into "which one
   should be on screen, and which day of it".

   ⚠️ **Today is a parameter, never `new Date()`.** Everything here is decided
   by comparing dates, and a function that reads the clock itself cannot be
   tested against a recorded fixture: the fixture pins August 2026 and the clock
   does not. The app passes the real date in one place.
   ==================================================================== */

/** The date part of any of BWF's timestamps, which are `YYYY-MM-DD HH:MM:SS`. */
export function dayOf(when) {
  const s = String(when || '');
  const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

/** Days are compared as strings — ISO dates sort correctly and never drift. */
const within = (day, from, to) => !!(day && from && to && day >= from && day <= to);

/**
 * How big a scheduled tournament is, as a `GRID_ORDER` section.
 *
 * ⚠️ **`vue-tmt-schedule` carries no category and no prize money.** Its rows are
 * id, code, name, slug, dates, two logo URLs and a label — that is all. So the
 * tier has to come out of what is there:
 *
 * 1. **The name**, for the majors, using the same patterns `gridGroup` uses.
 *    This is not an optimisation: a major's `catLogo` is **null**, so without
 *    it the World Championships would rank below a Super 100.
 * 2. **`catLogo`**, whose filename is the tier —
 *    `.../tournament/suffix_750-01.svg` is a Super 750. Undocumented and a URL
 *    convention rather than a field, which is why it is second and why anything
 *    unrecognised falls through rather than being guessed at.
 *
 * Returns null when neither says anything, and callers rank that last.
 */
const SUFFIX_GROUP = { 1000: 23, 750: 24, 500: 25, 300: 26, 100: 27 };

export function scheduleGroup(t) {
  const name = String((t && t.name) || '');
  if (isOlympics(name)) return 'OLY';
  /* ⚠️ The regional games, for the same reason the majors are matched by name:
     `vue-tmt-schedule` carries no category at all, so the 2026 Asian Games would
     otherwise rank below a Super 100 in the week it is on. */
  if (isRegionalGames(name)) return 'GAMES';
  const named = majorByName(name);
  if (named != null) return named;

  const m = /suffix[_-](\d+)/i.exec(String((t && t.catLogo) || ''));
  const g = m ? SUFFIX_GROUP[m[1]] : null;
  return g == null ? null : g;
}

/**
 * Two tournaments compared by how much is at stake, biggest first.
 *
 * `GRID_ORDER` is the project's one ladder and is reused rather than restated,
 * so a tier added there is ranked here without anybody remembering to.
 * Unrecognised sorts last, and **ties keep BWF's own order** — which is what
 * makes this a no-op in the ordinary week when only one thing is on.
 */
function stakes(t) {
  const g = scheduleGroup(t);
  const i = g == null ? -1 : GRID_ORDER.indexOf(g);
  return i < 0 ? Number.MAX_SAFE_INTEGER : i;
}

/* A stable "biggest first" over the payload's own order: `findIndex` keeps the
   original position as the tie-break rather than relying on sort stability. */
function biggest(list) {
  return list.reduce((best, t) => (best == null || stakes(t) < stakes(best) ? t : best), null);
}

/* The para circuit, by name. The same test `NOT_SENIOR` uses, kept narrow for
   the same reason: `para[\s-]` so that a place called Paraguay is not a
   classification. */
const PARA = /\bpara[\s-]|paralympic|parapan/i;

/**
 * Whether a scheduled tournament belongs to the circuit this page is about.
 *
 * ⚠️⚠️ **Junior and para are out, as they are everywhere else here.** The project's
 * standing reason is in `JUNIOR`: it is not the same sport being measured, and
 * every other view — the grid, the honours board, the winners' harvest — has
 * excluded both since they were built. The tournament page was the one that did
 * not, and the week of 5-17 October 2026 is what showed it:
 *
 * - the **World Junior Team Championships** is unusable here even if it were
 *   wanted. Measured live on 10 Oct 2026: its ties come back as draws named
 *   "Relay - 1-8" and "Relay - 9-16", which `canonicalDraw` does not recognise;
 *   **every match has an empty `players` array**, so the order of play draws two
 *   flags and no names; and `tournaments/draws` answers with an empty list, so
 *   the bracket has nothing at all to lay out.
 * - the **World Junior Championships** is the opposite problem. Its draws are
 *   MS/WS/MD/WD/XD with real named players, so it renders *perfectly* — and
 *   nothing on the page would say it was the under-19s.
 *
 * ⚠️ **It was already true on the deployed site, by accident.** `scheduleFromYear`
 * keeps only what `scheduleGroup` can place, and a junior event has no `catLogo`
 * and no name a major pattern matches, so it was filtered out there and not in
 * the `vue-tmt-schedule` payload the app gets on localhost. Two paths, two
 * answers, and the rule written down in neither. Now it is one rule, used by
 * both.
 *
 * ⚠️ Team events are **not** excluded: the Thomas, Uber and Sudirman Cups are
 * senior, their ties carry real players, and they are events people watch.
 */
export function onSeniorCircuit(t) {
  const name = String((t && t.name) || '');
  return !!name && !JUNIOR.test(name) && !PARA.test(name);
}

/**
 * Which tournament to show, and what state it is in.
 *
 * Preference is live, then whichever of the upcoming pair starts soonest, then
 * the one that just finished. `nextLive` and `nextTmt` are usually the same
 * event but need not be: `nextLive` is the next one with **live scores**, which
 * can be further out than the next one on the calendar.
 *
 * `wantCode` pins one of the slots by its code, which is what makes the other
 * live tournament reachable at all: choosing the bigger one by default would
 * otherwise hide the smaller one completely, and somebody who came for the
 * Indonesia Masters would have no way to get to it.
 *
 * @param {object} schedule  the `vue-tmt-schedule` payload
 * @param {string} today     `YYYY-MM-DD`
 * @param {string} [wantCode]  a tournament code to prefer, if it is on today
 * @returns {{tmt, state: 'live'|'upcoming'|'finished', also: object[]}|null}
 */
export function pickTournament(schedule, today, wantCode) {
  /* ⚠️ Filtered at the door rather than in each of the four places below, so a
     junior event cannot reach the pick, the alternatives, the upcoming slot or
     the finished one. See `onSeniorCircuit`. */
  const raw = schedule || {};
  const s = {
    nextLive: onSeniorCircuit(raw.nextLive) ? raw.nextLive : null,
    nextTmt: onSeniorCircuit(raw.nextTmt) ? raw.nextTmt : null,
    previousTmt: onSeniorCircuit(raw.previousTmt) ? raw.previousTmt : null,
  };
  /* ⚠️⚠️ **The week, because BWF's three slots are not a list of what is on.**
     They are what BWF chooses to feature, and on 25 Oct 2026 they featured the
     HYLO Open (not yet started), the Korea Open (nine days off) and the Kudus
     Indonesia Masters — a Super 100 — as `previousTmt`. The YONEX French Open,
     a Super 750 running the identical dates and finishing that very day, was in
     none of them, so the page showed the Super 100 and could not even offer the
     French Open as an alternative. There is no ordering of three slots that
     fixes this: the tournament simply was not in the payload.
     `vue-tmt-live-scores` answers the actual question in 6.9 KB — its
     `thisWeek` had all three, French Open first. See `loadSchedule`. */
  const week = (Array.isArray(raw.thisWeek) ? raw.thisWeek : [])
    .filter(t => t && onSeniorCircuit(t) && !scheduleOff(t));
  const at = t => (t ? { from: dayOf(t.start_date), to: dayOf(t.end_date) } : null);

  /* ⚠️ **All of the live ones, then the biggest** — not the first one BWF
     happens to list. The slots are named for what they are to BWF (`nextLive`
     is the one it is streaming), not for what matters, and BWF streams more
     than one at a time: on 3 September 2026 `nextLive` was the Pontianak
     Indonesia Masters, a **Super 100**, while `nextTmt` was the LI-NING China
     Masters, a **Super 750**, both running 1-6 September. The page opened on
     the smaller one. */
  /* ⚠️ Deduplicated on the code, because the week and the slots overlap — the
     Indonesia Masters was in both on 25 Oct 2026. Without this the page offers
     a tournament as its own alternative. */
  const seenCode = new Set();
  const live = [...week, s.nextLive, s.nextTmt, s.previousTmt].filter(t => {
    if (!t) return false;
    const d = at(t);
    if (!(d && within(today, d.from, d.to))) return false;
    const k = String(t.code || t.id || t.name);
    if (seenCode.has(k)) return false;
    seenCode.add(k);
    return true;
  });
  if (live.length) {
    /* A pin only counts if it names something actually on today, so a stale
       link degrades to the ordinary choice rather than to an empty page. */
    const pinned = wantCode
      && live.find(t => String(t.code) === String(wantCode));
    const top = pinned || biggest(live);
    /* `also` is the rest, so the page can offer them rather than silently
       hiding a tournament somebody may have come here for — biggest first, so
       the buttons read in the order a reader would expect. */
    return {
      tmt: top,
      state: 'live',
      also: live.filter(t => t !== top).sort((a, b) => stakes(a) - stakes(b)),
    };
  }

  /* All three slots, not just the two named "next". `previousTmt` is normally
     in the past, but nothing in the payload promises that — and a fixture
     replayed at an earlier pinned date puts a future tournament there, which
     the first version silently skipped. Comparing three is no more work than
     comparing two and makes the function total over any payload. */
  const soonest = [...week, s.nextLive, s.nextTmt, s.previousTmt]
    .filter(t => t && dayOf(t.start_date) && dayOf(t.start_date) > today)
    .sort((a, b) => {
      const x = dayOf(a.start_date), y = dayOf(b.start_date);
      if (x !== y) return x < y ? -1 : 1;
      // Same day: the bigger one, for the same reason as above. Ties within
      // that keep the payload's own order, which puts live scores first.
      return stakes(a) - stakes(b);
    })[0];
  if (soonest) return { tmt: soonest, state: 'upcoming', also: [] };

  if (s.previousTmt) return { tmt: s.previousTmt, state: 'finished', also: [] };
  // Nothing live and nothing ahead: whatever there is beats an empty page.
  const any = [s.nextLive, s.nextTmt].find(Boolean);
  return any ? { tmt: any, state: 'finished', also: [] } : null;
}

/**
 * A `vue-tmt-schedule` payload, rebuilt out of a year's tournament list.
 *
 * ⚠️⚠️ **This exists because BWF's own schedule endpoint is not reachable from
 * the deployed site.** `vue-tmt-schedule` is the one route on their API that
 * does not reflect the request origin into `Access-Control-Allow-Origin`, so
 * from `https://carefulcamel61097.github.io` it fails CORS while every other
 * route — `vue-player-summary`, `vue-tournament-draws`, `tournaments/day-matches`
 * and the rest — answers 200 with the origin echoed back and `Vary: Origin` set
 * correctly. Measured 6 September 2026, on every attempt, with `cache: 'reload'`.
 * It works from `http://127.0.0.1`, which is why the whole suite is blind to it,
 * and from BWF's own pages. Nothing we send changes it; it is a gap in their
 * edge config on one route.
 *
 * `vue-grouped-year-tournaments` does answer, and carries everything the three
 * slots need. So the page asks for the schedule, and falls back to this.
 *
 * ⚠️ **Filtered to what the schedule endpoint would itself have returned.** The
 * year list is every tournament BWF runs — 308 of them in 2026, juniors, para,
 * Future Series — and unfiltered this would open the page on a U19 event. Only
 * tournaments `scheduleGroup` recognises survive, which is the same ladder
 * `stakes` ranks by, so the two cannot drift.
 *
 * ⚠️ The field names differ between the two endpoints and the shape returned
 * here is the **schedule's**, so nothing downstream has to know which source it
 * came from: `cat_logo` becomes `catLogo` (which is what `scheduleGroup` reads,
 * and getting it wrong silently makes every tournament unrecognised and the
 * biggest-first choice arbitrary), and `url` becomes `tmtLink`.
 *
 * @param {Array} list  tournaments from `vue-grouped-year-tournaments`
 * @param {string} today  `YYYY-MM-DD`
 * @returns {{nextLive, nextTmt, previousTmt}} the shape `pickTournament` reads
 */
/**
 * Is this calendar row a cancelled event?
 *
 * ⚠️ The flag is on the field, not the name: BWF leaves cancelled events on the
 * calendar and the "(Cancelled)" suffix is inconsistent — "2021(Cancelled)"
 * against "2022 (Cancelled)".
 */
export const scheduleOff = t =>
  !!(t && t.status && String(t.status.code) === 'cancelled');

/**
 * One tournament reduced to the fields this page needs, with BWF's two spellings
 * of each reconciled.
 *
 * ⚠️⚠️ **Shared by every source, and that is the point.** `vue-tmt-schedule`
 * gives `catLogo`; `vue-grouped-year-tournaments` and `vue-tmt-live-scores` both
 * give `cat_logo`. `scheduleGroup` reads `catLogo`, so a row that skips this
 * normaliser scores `null` there, `stakes` returns MAX_SAFE_INTEGER for it, and
 * `biggest` falls back to whatever BWF happened to list first — which is a
 * coin-flip dressed up as a ranking. Measured 25 Oct 2026: all three
 * `vue-tmt-live-scores` rows came back ungrouped until they went through here.
 */
export const scheduleSlot = t => ({
  id: t.id, code: t.code, name: t.name, slug: t.slug,
  start_date: t.start_date, end_date: t.end_date, date: t.date,
  catLogo: t.catLogo || t.cat_logo || null,
  tmtLink: t.tmtLink || t.url || null,
  tmtLogo: t.tmtLogo || t.logo || null,
  label: t.label || null,
  /* ⚠️ Carried through, so `scheduleOff` still works on a normalised row.
     It was dropped at first, which made `pickTournament`'s own cancelled guard
     dead code the moment a caller normalised before filtering — and the test
     for it duly passed while offering a cancelled "Dead Open 2026". */
  status: t.status || null,
});

export function scheduleFromYear(list, today) {
  /* ⚠️ **Cancelled events are still on the calendar** and must not be offered.
     BWF leaves them in with `status.code === 'cancelled'`, and the flag is on
     the field rather than the name — the "(Cancelled)" suffix is inconsistent,
     "2021(Cancelled)" against "2022 (Cancelled)". `harvest-calendar.mjs` filters
     on the same field for the same reason; this is that rule, in the second
     place that needs it. Their own payload does *not* do this — on 6 September
     2026 its `nextTmt` was "Abu Dhabi Masters 2026 (Cancelled)" — so the page
     would otherwise open on an event that is never going to be played. */
  const board = (list || []).filter(t => !scheduleOff(t) && onSeniorCircuit(t))
    .map(scheduleSlot)
    .filter(t => dayOf(t.start_date) && dayOf(t.end_date) && scheduleGroup(t) != null);

  const live = board.filter(t => within(today, dayOf(t.start_date), dayOf(t.end_date)))
    .sort((a, b) => stakes(a) - stakes(b));
  const upcoming = board.filter(t => dayOf(t.start_date) > today)
    .sort((a, b) => (dayOf(a.start_date) < dayOf(b.start_date) ? -1
      : dayOf(a.start_date) > dayOf(b.start_date) ? 1 : stakes(a) - stakes(b)));
  const finished = board.filter(t => dayOf(t.end_date) < today)
    .sort((a, b) => (dayOf(a.end_date) > dayOf(b.end_date) ? -1
      : dayOf(a.end_date) < dayOf(b.end_date) ? 1 : stakes(a) - stakes(b)));

  /* ⚠️ **Two slots go to the live ones when two are live**, because BWF streams
     more than one at a time and `pickTournament` reads all three slots looking
     for them — on 1-6 September 2026 a Super 100 and a Super 750 ran together
     and the page has to be able to offer both. A third would be dropped, which
     is what the real payload does too: it has three slots and no more. */
  return {
    nextLive: live[0] || upcoming[0] || null,
    nextTmt: live[1] || (live.length ? upcoming[0] : upcoming[1]) || null,
    /* No dedup needed against the other two: this one ended before today and
       both of those end on or after it, so the three sets are disjoint by
       construction. The same tournament in two slots would make it its own
       alternative and the page would offer "Also on: itself". */
    previousTmt: finished[0] || null,
  };
}

/** Every day of a tournament, first to last. */
export function tournamentDays(tmt) {
  const from = dayOf(tmt && tmt.start_date);
  const to = dayOf(tmt && tmt.end_date);
  if (!from || !to || to < from) return from ? [from] : [];
  const out = [];
  // Stepped in UTC so a local daylight-saving jump cannot skip or repeat a day.
  for (let t = Date.parse(from + 'T00:00:00Z'); ; t += 86400000) {
    const day = new Date(t).toISOString().slice(0, 10);
    out.push(day);
    if (day >= to || out.length > 60) break;
  }
  return out;
}

/**
 * Which day to open on: today if the tournament is on, otherwise the day with
 * something to show — the last one for a tournament that has finished, the
 * first for one that has not started.
 */
export function defaultDay(tmt, state, today) {
  const days = tournamentDays(tmt);
  if (!days.length) return null;
  if (days.includes(today)) return today;
  return state === 'upcoming' ? days[0] : days[days.length - 1];
}

/* ---------- one match ---------- */

const SIDE_KEYS = ['team1', 'team2'];

function side(team, seed) {
  const t = team || {};
  return {
    country: t.countryCode || '',
    flag: t.countryFlagUrl || '',
    seed: seed == null || seed === '' ? null : String(seed),
    players: ((t.players || []).map(p => ({
      id: p.id != null ? String(p.id) : null,
      name: p.nameDisplay || [p.firstName, p.lastName].filter(Boolean).join(' '),
    }))).filter(p => p.name),
  };
}

/* ⚠️ Not every finished match has a score. `scoreStatus` is 0 Normal,
   1 **Walkover**, 2 **Retired**: a walkover has no games at all and a
   retirement has however many were played. Both were on court at the 2026
   Worlds inside a single day, so this is ordinary rather than exotic — and
   without a word for it a walkover draws as a finished match with a blank
   scoreline, which reads as a bug in the app rather than a fact about the
   match.

   The mark belongs to the side it *happened to* — whoever retired, or did not
   come out at all — which is the side that lost. */
const SCORE_NOTE = {
  1: { short: 'W/O', long: 'Walkover' },
  2: { short: 'RET', long: 'Retired' },
};

/** "2026-08-19 13:00:00" -> "13:00". */
function clockOf(when) {
  const m = String(when || '').match(/\b(\d{2}:\d{2})/);
  return m ? m[1] : '';
}

/**
 * A match, normalised.
 *
 * ⚠️ Status comes from BWF's **single-letter `matchStatus`**, not from
 * `matchStatusValue`. `F` is finished and `O` is "off court" — played out but
 * not yet signed off, arriving with a winner and a full score, so reading it as
 * unplayed puts "Scheduled" on a finished match. `L` and `P` are being played.
 *
 * Confirmed against a live match on 23 August 2026 — the World Championships
 * women's singles final, caught at 8–7 in the first game: `matchStatus: "P"`
 * with `matchStatusValue: "In Progress"`. **Not "Live".** A guess at the
 * long-form spelling would have been wrong for exactly the week it mattered,
 * which is the whole reason the letter is what gets read.
 *
 * Each side carries **its own games**, because that is how a scoreboard is
 * read: a row of numbers beside the name with the winner's game picked out. One
 * joined scoreline cannot say who won which game without the reader doing the
 * arithmetic.
 */
export function parseMatch(m) {
  const raw = m || {};
  const games = (raw.score || [])
    .filter(g => g && (g.home != null || g.away != null))
    .map(g => ({ a: Number(g.home) || 0, b: Number(g.away) || 0 }));
  const winner = Number(raw.winner) || 0;

  const letter = String(raw.matchStatus || '').toUpperCase();
  const done = letter === 'F' || letter === 'O' || winner > 0;
  const playing = !done && (letter === 'L' || letter === 'P' || games.length > 0);

  const known = SCORE_NOTE[Number(raw.scoreStatus)];
  // BWF's own wording where it ships it, so the page agrees with the official
  // result rather than paraphrasing it.
  const note = known
    ? { short: known.short, long: raw.scoreStatusValue || known.long }
    : null;

  const sides = SIDE_KEYS.map((k, i) => {
    const which = i + 1;
    return Object.assign(side(raw[k], raw['team' + which + 'seed']), {
      games: games.map(g => {
        const own = which === 1 ? g.a : g.b;
        const opp = which === 1 ? g.b : g.a;
        return { own, opp, won: own > opp };
      }),
      won: winner === which,
      lost: winner > 0 && winner !== which,
    });
  });

  // BWF's own words for when a match starts. Four forms, and the distinction
  // between them is load-bearing:
  //
  //   "Starting at 1:00 PM"  a published time — the first match of a session
  //   "Not before 5:00 PM"   also a published time — a session opening mid-day
  //   "Followed by"          no time at all; what `matchTime` holds is a flat
  //                          50-minute estimate that on some courts runs
  //                          *backwards* (Part 4.7)
  //   "Court and time TBA"   not even the court is settled yet
  //   (nothing at all)       a row BWF has hollowed out, below
  //
  // ⚠️ "Not before" is an **anchor, not an estimate**. It reads like hedging and
  // is not: it is how BWF publishes the start of an afternoon or evening session,
  // and a court can open one while its neighbours are still playing through the
  // morning. `courtGrid` builds the day's rows on exactly these anchors, and the
  // card stops calling such a time approximate.
  //
  // ⚠️⚠️ **"Court and time TBA" is the opposite and was read as an anchor for
  // five weeks.** It says in so many words that the time is not fixed — and a
  // `courtName` arrives beside it anyway, so the row looks exactly like a
  // published one. It is in the corpus fifteen times and was being printed as
  // fact: the Denmark Open's last two matches on each court on 14 Oct 2026 said
  // "Court and time TBA" and the page gave them a flat 19:00 and 19:50 with no
  // mark on them. Estimates, therefore, and no anchor for the grid to build a
  // row on.
  //
  // ⚠️ So an anchor is now **BWF's own published wording and nothing else**,
  // rather than everything that is not "Followed by". The old rule made an
  // anchor of a form it had never seen, and the new forms keep arriving: the
  // hollowed rows carry `oopText: null`, which the old rule would have anchored
  // the day's first row on. A wording this does not know is drawn as an
  // estimate, which errs towards saying less than BWF rather than more.
  const oop = raw.oopText || '';
  const anchored = /^\s*(starting at|not before)\b/i.test(oop);

  /* ⚠️⚠️ **A played match BWF has emptied out.** Measured live at the Denmark
     Open on 14 Oct 2026, the second day: the four matches that had *finished
     that morning* came back with `players: []`, `countryCode: null`, no
     `teamId`, no `oopRound` and no `oopText` — while keeping their full score,
     their winner, their duration and their court. The day before, every
     finished match was intact, so it heals; and `vue-tournament-draw-data`
     answers the same hollow rows, so there is nowhere on BWF to read the names
     back from while it lasts. The one field that marked them was
     **`reliability: 2`**, which no row in this project's whole fixture corpus
     had ever carried — every other row is 0, 1 or null.

     Detected from the sides rather than from `reliability`, because what the
     page has to cope with is the absence of names whatever BWF calls it. A
     match nobody has played yet is **not** hollow: an empty side there is an
     ordinary "to be decided", and saying anything else about it would be a
     second bug. */
  const hollow = (winner > 0 || games.length > 0)
    && sides.every(sd => !sd.players.length);

  return {
    id: raw.id != null ? String(raw.id) : '',
    draw: raw.drawName || raw.eventName || '',
    round: raw.roundName || '',
    court: raw.courtName || '',
    courtCode: raw.courtCode != null ? String(raw.courtCode) : '',
    /** Position on court: 1 is first on, 2 follows it. */
    seq: Number(raw.oopRound) || null,
    oop,
    time: clockOf(raw.matchTime),
    /* The venue clock is what BWF prints on the order of play, and it is the
       one that matters at the arena. `utc` is what lets the page also say what
       that is where the reader is sitting, which is the whole question when the
       tournament is eight time zones away. */
    utc: raw.matchTimeUtc || '',
    /** A time BWF published, rather than one it estimated by adding 50 minutes. */
    anchored,
    estimated: !anchored,
    sides,
    /** Played, scored, and with nobody's name on it. See above. */
    hollow,
    winner,
    status: done ? 'finished' : playing ? 'live' : 'upcoming',
    statusWord: done ? (note ? note.long : 'Finished')
      : playing ? 'Live'
      : raw.matchTime ? 'Scheduled' : 'Not scheduled',
    games,
    note,
    duration: Number(raw.duration) || null,
  };
}

/**
 * `day-matches` is a plain array, already in the order of play.
 *
 * `day` is tagged on rather than read back out of `matchTime`, because a match
 * whose time is not published yet still belongs to the day it was asked for —
 * and once several days are on screen at once, which day a card belongs to is
 * the thing grouping them.
 */
export function parseDayMatches(payload, day) {
  const rows = Array.isArray(payload) ? payload
    : (payload && Array.isArray(payload.results)) ? payload.results
    : (payload && typeof payload === 'object') ? Object.values(payload) : [];
  return repairSeq(rows.filter(r => r && typeof r === 'object' && r.team1)
    .map(r => Object.assign(parseMatch(r), day ? { day } : {})));
}

/**
 * Put back a position on court that BWF has dropped.
 *
 * ⚠️⚠️ **One row without `oopRound` used to cost the whole grid.** `courtGrid`
 * refuses to draw unless *every* match it was given has a court and a position,
 * because quietly leaving a match out of the order of play is worse than
 * falling back to a list — and on 14 Oct 2026 the Denmark Open's four hollowed
 * matches (see `parseMatch`) took their `oopRound` with them. Four rows out of
 * forty-two, and the whole day collapsed into a single column: eight courts'
 * worth of play in one stack, which is what the reader saw and reported.
 *
 * The position is recoverable, because **the array is already in the order of
 * play** (Part 4.7) and the hollow rows sit in their right place in it. So the
 * court's own run is walked in that order: a missing position is one past the
 * row above it, or — when it is the top of the court — counted back from the
 * first published position below it. Court 3 that morning read
 * `[null, null, 3, 4, ···]` and comes back 1, 2, 3, 4.
 *
 * ⚠️ Guesses are marked `seqGuessed` and never overwrite a published
 * `oopRound`. Nothing on the page reads the flag; it is there so that a day
 * drawn from inference can be told from a day BWF actually numbered.
 */
function repairSeq(list) {
  const byCourt = new Map();
  for (const m of list) {
    if (!m.court) continue;
    if (!byCourt.has(m.court)) byCourt.set(m.court, []);
    byCourt.get(m.court).push(m);
  }
  for (const run of byCourt.values()) {
    for (let i = 0; i < run.length; i++) {
      if (run[i].seq != null) continue;
      let seq = i > 0 ? run[i - 1].seq + 1 : null;
      /* The top of the court: count back from the first position below that
         BWF did publish, so the numbering joins up with its own. */
      for (let j = i + 1; seq == null && j < run.length; j++) {
        if (run[j].seq != null) seq = run[j].seq - (j - i);
      }
      run[i].seq = seq != null && seq >= 1 ? seq : i + 1;
      run[i].seqGuessed = true;
    }
  }
  return list;
}

/**
 * Keep the names a refresh has just lost.
 *
 * ⚠️ The page re-asks BWF every minute while something is being played, so a
 * match that finishes under a reader's eyes was on screen *with its names* one
 * minute before it was hollowed out. Those names are BWF's own, a minute old,
 * and a great deal truer than a blank — so the new score is taken and the old
 * side is kept. Only the names, the flag and the seed come across; the score,
 * the winner and the loser are whatever arrived now.
 *
 * It cannot help a page opened cold in the middle of such a day, which is why
 * the hollow card also has something honest to say for itself.
 */
export function keepKnownSides(list, before) {
  for (const m of list || []) {
    if (!m.hollow) continue;
    const was = before && before.get(m.id);
    if (!was || was.hollow || !was.sides) continue;
    m.sides = m.sides.map((sd, i) => Object.assign({}, was.sides[i] || {}, {
      games: sd.games, won: sd.won, lost: sd.lost,
    }));
    m.hollow = false;
    /** The names are remembered rather than freshly given. */
    m.remembered = true;
  }
  return list;
}

/* ======================== the draws, and the bracket ========================

   `vue-tournament-draw-data` returns the literal bracket: `results` is a grid
   keyed `"col-row"` — `"0-0"`, `"0-1"`, … — with the flat `matches` array
   carrying the same fixtures again in a richer form. They join on `code`.

   ⚠️ **Only `matches[]` carries `id`.** The grid cells have `code`, which is
   unique within a draw but not across one — MS and WD both have a match `1`.
   Everything that identifies a match across the tournament (a star, most of
   all) needs the id, so the richer object is substituted into the grid and the
   cells are parsed by the same `parseMatch` the order of play uses.
   ==================================================================== */

/* `DRAW_ORDER` — BWF's own order for the five disciplines — is declared with
   `drawsPresent` further down and shared with it: the bracket picker and the
   order-of-play chips must not drift into two different orders. It is only ever
   read inside a function, so the later declaration is not a TDZ problem. */

/**
 * The disciplines at a tournament, with the **drawId each one actually has**.
 *
 * Qualifying draws are dropped. They are real and they are played, but a
 * qualifying draw is a single column of eight unrelated matches — `drawendcol`
 * is set and every cell says "Qual. R16" — and one column is a list, not a
 * bracket. The order of play already shows those matches on the day.
 */
export function parseDrawList(payload) {
  const rows = Array.isArray(payload) ? payload
    : (payload && Array.isArray(payload.results)) ? payload.results : [];
  const out = [];
  for (const r of rows) {
    if (!r || Number(r.qualification)) continue;
    const code = canonicalDraw(r.text) || canonicalDraw(r.slug);
    if (!code || !DRAW_ORDER.includes(code)) continue;
    out.push({
      id: String(r.value),
      code,
      label: String(r.text || code),
      /* ⚠️ BWF's two size fields disagree by a factor of two on purpose: the
         list says `size: 32` meaning the *field*, and the draw payload says
         `drawsize: 16` meaning the number of first-round *matches*. Field size
         is the one a reader recognises, so it is the one kept. */
      size: Number(r.size) || null,
      doubles: !!r.doubles,
    });
  }
  return out.sort((a, b) => DRAW_ORDER.indexOf(a.code) - DRAW_ORDER.indexOf(b.code));
}

/**
 * One draw, as a grid of parsed matches.
 *
 * ⚠️ **Byes are not a doubles curiosity.** The predecessor recorded them as
 * something that happens when 48 pairs enter a 64 draw, and noted that its
 * singles fields were full. That was true of a World Championships and is not
 * true generally: the men's singles at the Pontianak Indonesia Masters is a 64
 * draw with **16 byes** in round one. A bye is a cell with one side filled and
 * the other empty — it is not a fixture, it is a player already through, and
 * drawing it as "v TBD" invents sixteen matches nobody will ever play.
 */
export function parseDraw(payload) {
  const grid = (payload && payload.results) || {};
  const flat = (payload && payload.matches) || [];
  const byCode = new Map(flat.filter(m => m && m.code != null)
    .map(m => [String(m.code), m]));

  const cells = new Map();
  let maxCol = 0;
  for (const [k, cell] of Object.entries(grid)) {
    const bits = String(k).split('-');
    if (bits.length !== 2) continue;
    const col = Number(bits[0]), row = Number(bits[1]);
    if (!Number.isFinite(col) || !Number.isFinite(row)) continue;
    const gm = cell && cell.match;
    if (!gm) continue;
    const m = parseMatch(byCode.get(String(gm.code)) || gm);
    const filled = m.sides.filter(sd => sd.players.length).length;
    cells.set(col + '-' + row, Object.assign(m, {
      col, row,
      code: gm.code == null ? '' : String(gm.code),
      /* One side named and the other empty, in the first round only: through
         without playing. In any later column the same shape is simply a fixture
         whose feeder has not been decided yet. */
      bye: col === 0 && filled === 1,
    }));
    if (col > maxCol) maxCol = col;
  }
  return { cells, maxCol, size: Number(payload && payload.drawsize) || 0 };
}

const cellAt = (draw, c, r) => (draw && draw.cells.get(c + '-' + r)) || null;

/** How many cells a column holds. */
export function colCount(draw, col) {
  if (!draw) return 0;
  let n = 0;
  while (draw.cells.has(col + '-' + n)) n++;
  return n;
}

/** The rounds of a draw, outermost first, as `{ col, round }`. */
export function bracketRounds(draw) {
  if (!draw) return [];
  const out = [];
  for (let c = 0; c <= draw.maxCol; c++) {
    const m = cellAt(draw, c, 0);
    if (m) out.push({ col: c, round: m.round || 'Round ' + (c + 1) });
  }
  return out;
}

/* ---- folding away rounds that are over ----

   Inherited whole from the predecessor, where it was measured: by the
   quarter-finals a full bracket is mostly empty space. The spacing law is

       centre(c, r) = (r + 0.5) * 2^c * SLOT

   so **every round doubles the gap between its cards** — the four QF cards sit
   sixteen slots apart because they still have to line up with thirty-two
   first-round matches nobody is looking at any more.

   ⚠️ Hiding the early columns does not help, and that is the part worth
   remembering: the gaps come from the geometry, not from the columns being
   drawn. So the tree is *re-laid out* from the chosen round, which becomes the
   new column zero and puts its cards one slot apart again. It stays a real
   bracket, connectors and all, just a smaller one. */

/** The earliest round that still has a match to play. */
export function autoFromCol(draw) {
  if (!draw) return 0;
  for (let c = 0; c <= draw.maxCol; c++) {
    const n = colCount(draw, c);
    for (let r = 0; r < n; r++) {
      const m = cellAt(draw, c, r);
      if (!m) continue;
      // An unplayed bye is not a fixture, and must not hold the view back on a
      // round that is otherwise finished.
      if (m.bye) continue;
      if (!m.winner) return c;
    }
  }
  /* Everything is played. Stop short of the final: however finished a draw is,
     one card is not a bracket. */
  return Math.max(0, draw.maxCol - 2);
}

/**
 * Which column the tree should be drawn from.
 *
 * `pick` is a round name, `'all'`, or null for "follow the tournament".
 */
export function fromCol(draw, pick) {
  if (!draw) return 0;
  if (pick === 'all') return 0;
  let c;
  if (pick) {
    const found = bracketRounds(draw).find(r => r.round === pick);
    c = found ? found.col : -1;
  } else {
    c = autoFromCol(draw);
  }
  if (c < 0) return 0;
  /* Never fold past the semi-finals: two columns is the least that still has a
     shape rather than being a list. */
  return Math.max(0, Math.min(c, draw.maxCol - 1));
}

/** The round `fromCol` settled on, so the chip for it can be lit. */
export function resolvedRound(draw, pick) {
  if (!draw) return 'all';
  const c = fromCol(draw, pick);
  if (c === 0) return 'all';
  const m = cellAt(draw, c, 0);
  return (m && m.round) || 'all';
}

/* ---- geometry ----

   Positions are computed rather than derived by walking the tree. A match at
   (col c, row r) is fed by (c-1, 2r) and (c-1, 2r+1), so its vertical centre is
   the midpoint of its feeders, which closes to the law above: every column is
   simply a doubling of the one before it. */

/* ⚠️ **230, found by looking at it.** At 190 the cards fitted the arithmetic
   and cut the names: "Kunlavut VIT…", "Kodai NARA…", "Anders ANTON…" — a
   bracket whose competitors cannot be read. A doubles pair is shortened to
   surnames, but a singles player is one name and there is nothing to shorten,
   so the card has to be wide enough for the longest of them. It costs nothing
   where it matters: folded to the quarter-finals the canvas is 774px in a
   viewport several times that. */
export const BR = { CARD_W: 230, CARD_H: 50, GAP_Y: 8, CONN_W: 28, PAD: 14, LABEL_H: 22 };
export const SLOT = BR.CARD_H + BR.GAP_Y;

export const brCentre = (c, r) => (r + 0.5) * Math.pow(2, c) * SLOT;
export const brLeft = c => c * (BR.CARD_W + BR.CONN_W);

/**
 * Everything needed to draw the bracket, and nothing about how it is drawn:
 * card boxes, elbow connector segments, column headings, canvas size.
 *
 * Kept a pure function of the draw so the geometry can be checked without a
 * browser — it is the part that is arithmetic rather than judgement.
 */
export function bracketLayout(draw, pick) {
  const empty = { width: 0, height: 0, cards: [], lines: [], labels: [], from: 0 };
  if (!draw || !draw.cells.size) return empty;

  const f = fromCol(draw, pick);
  const cols = draw.maxCol + 1;
  const x = c => BR.PAD + brLeft(c - f);
  const y = (c, r) => BR.PAD + BR.LABEL_H + brCentre(c - f, r);

  const cards = [];
  const lines = [];
  const labels = [];

  for (let c = f; c < cols; c++) {
    const head = cellAt(draw, c, 0);
    labels.push({ x: x(c), y: BR.PAD, w: BR.CARD_W, text: (head && head.round) || '' });

    const n = colCount(draw, c);
    for (let r = 0; r < n; r++) {
      const m = cellAt(draw, c, r);
      if (m) {
        cards.push({
          match: m, x: x(c), y: y(c, r) - BR.CARD_H / 2,
          w: BR.CARD_W, h: BR.CARD_H,
        });
      }

      // The elbow from this cell's two feeders, drawn as four hairlines.
      if (c === f) continue;
      const y1 = y(c - 1, 2 * r), y2 = y(c - 1, 2 * r + 1), yc = y(c, r);
      const x0 = x(c - 1) + BR.CARD_W;
      const xm = x0 + BR.CONN_W / 2;
      lines.push({ x: x0, y: y1, w: BR.CONN_W / 2, h: 1 });
      lines.push({ x: x0, y: y2, w: BR.CONN_W / 2, h: 1 });
      lines.push({ x: xm, y: y1, w: 1, h: Math.max(1, y2 - y1) });
      lines.push({ x: xm, y: yc, w: BR.CONN_W / 2, h: 1 });
    }
  }

  return {
    from: f,
    cards, lines, labels,
    width: x(cols - 1) + BR.CARD_W + BR.PAD,
    height: BR.PAD * 2 + BR.LABEL_H + colCount(draw, f) * SLOT,
  };
}

/**
 * What counts as a match having *moved*.
 *
 * Compared across a refresh so the page can mark what changed while you were
 * looking elsewhere. Deliberately only the things that make it news — the
 * score, the winner, whether it is under way. Not the court or the estimated
 * time, which BWF rewrites constantly through a day and which would light up
 * half the grid every minute for no reason.
 */
export function matchSignature(m) {
  if (!m) return '';
  return [m.winner, m.status, m.games.map(g => g.a + '-' + g.b).join(',')].join('|');
}

/** "2026-08-19" → "Wednesday 19 August". */
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function prettyDay(day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day || ''))) return String(day || '');
  const d = new Date(day + 'T00:00:00Z');
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/** "Court 10" after "Court 2", not before it. */
export function courtOrder(name) {
  const n = parseInt(String(name == null ? '' : name).replace(/\D+/g, ''), 10);
  return Number.isFinite(n) ? n : 9999;
}

/**
 * The day laid out by court: one column per court, matches down it in the
 * order they will be played.
 *
 * ⚠️ The **array order is the order of play** and is preserved as given. Do not
 * sort on the times — Part 4.7.
 */
export function orderOfPlay(matches) {
  const by = new Map();
  for (const m of matches || []) {
    const key = m.court || '—';
    if (!by.has(key)) by.set(key, []);
    by.get(key).push(m);
  }
  return [...by.entries()]
    .map(([court, list]) => ({ court, matches: list }))
    .sort((a, b) => courtOrder(a.court) - courtOrder(b.court));
}

/**
 * When a match actually starts, as a number, or **null** if BWF has not said.
 *
 * ⚠️ `utc` and not `time`: the venue clock is a wall-clock string with no date
 * on it, so two courts either side of midnight would compare backwards. This is
 * the only place in the app that turns a match time into an instant.
 */
function startAt(m) {
  const s = String((m && m.utc) || '');
  if (!s) return null;
  const t = Date.parse(s.replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? '' : 'Z'));
  return Number.isFinite(t) ? t : null;
}

/** Two published starts this close together are one moment. See `courtGrid`. */
const SAME_MOMENT = 15 * 60 * 1000;

/**
 * A court's day cut into **sessions**: a new run begins at every match carrying
 * a published start time, and the "Followed by" matches trail behind it.
 */
function courtRuns(day) {
  const runs = [];
  let run = null;
  for (const m of day) {
    if (!run || m.anchored) runs.push(run = { court: m.court, at: startAt(m), matches: [] });
    run.matches.push(m);
  }
  return runs;
}

/**
 * The day as a true grid: one column per court, and a row for each point in the
 * day, so **two cards on the same row really are on court together** — as far as
 * BWF has said, which means exactly on the published times and to within its own
 * arithmetic on the estimates between them.
 *
 * Rows nothing occupies are skipped, so filtering to one draw gives a dense grid
 * rather than sixteen mostly-empty ones.
 *
 * Returns **null** when a grid would be a lie or a waste: if any match is
 * missing its court or its position then the order of play is not out yet, and
 * with a single court a grid is a list with extra machinery. The caller falls
 * back to a plain list.
 *
 * `cells` comes back in **row-major order** — down the day, then across — so a
 * narrow screen that drops the grid and simply stacks the cards still reads in
 * running order.
 *
 * ⚠️⚠️ **The row is not "nth on this court".** It was, for as long as this
 * function existed, and it was wrong the first time a court kept its own hours.
 * At the China Masters on 4 September 2026 court 3 held two matches all day —
 * *"Starting at 11:00 AM"* and *"Starting at 7:00 PM"* — while courts 1 and 2
 * ran ten each from 10:00. Both of court 3's were first-and-second on their
 * court, so both sat on the rows holding the 10:00 and 10:50 matches, and the
 * evening one was drawn beside a match that had finished eight hours earlier.
 * The layout's whole claim is that a row is a moment; positional rows only
 * happen to make that true while every court starts together.
 *
 * ⚠️ Which does **not** mean sorting the day by its times — Part 4.7, and the
 * reason this is harder than it looks. Only the *anchors* are real; every
 * "Followed by" after one is a flat 50-minute guess, and at a session boundary
 * those guesses run backwards. So the day is cut into sessions at its anchors,
 * the **anchors** are placed against each other in time order, and inside a
 * session position on court is still the row. A court that opens a session while
 * another is mid-session gets a row of its own at the right moment; where every
 * court starts and breaks together — which is most days — this lands on exactly
 * the grid the positional rule gave, because the runs line up and share rows.
 *
 * ⚠️ **Two anchors within a quarter of an hour are the same moment.** At the
 * 2026 World Championships courts 1 and 2 opened at 9:00 and courts 3 and 4 at
 * 9:10; drawing that as two half-empty rows says something the day did not, and
 * a badminton match runs forty minutes at its shortest. The grace applies to
 * **anchor against anchor only** — a published time never snaps onto an
 * estimated one, which is what keeps court 3's 11:00 off the 10:50 row.
 */
export function courtGrid(matches) {
  const all = matches || [];
  const placed = all.filter(m => m.court && m.seq != null);
  if (!placed.length || placed.length !== all.length) return null;

  const courts = [...new Set(placed.map(m => m.court))]
    .sort((a, b) => courtOrder(a) - courtOrder(b));
  if (courts.length < 2) return null;

  const byCourt = new Map(courts.map(c => [c,
    placed.filter(m => m.court === c).sort((a, b) => a.seq - b.seq)]));

  /* Without times there is nothing to place sessions against, so the old
     positional grid is the honest fallback rather than a guess at an ordering.
     It is also exactly what this reduces to when every court keeps step. */
  if (placed.some(m => startAt(m) == null)) return positionalGrid(courts, byCourt);

  const runs = courts.flatMap(c => courtRuns(byCourt.get(c)));
  runs.sort((a, b) => (a.at - b.at) || (courtOrder(a.court) - courtOrder(b.court)));

  /** Each row: the instant it begins, the anchor that opened it, and its cards. */
  const rows = [];
  for (const run of runs) {
    /* A court's cards only ever move down the page, so this run starts below
       everything that court already holds. */
    let free = 0;
    for (let i = 0; i < rows.length; i++) if (rows[i].by.has(run.court)) free = i + 1;

    /* Where the run belongs by the clock: after every row that begins before it. */
    let at = free;
    while (at < rows.length && rows[at].at < run.at) at++;

    /* Either side of that seam is a row this session might really be part of,
       if it begins within the grace of it. An anchored row is preferred — two
       published starts a few minutes apart are certainly one moment — and
       otherwise the nearest row within the grace will do.

       ⚠️⚠️ **It used to be anchors only, and that is what put holes in the grid.**
       At the Denmark Open on 15 Oct 2026 courts 1 and 2 ran one unbroken chain
       of estimates from 9:00 to 19:00 and court 3, which had one match more to
       get through, opened an afternoon session at *"Not before 1:45 PM"*. No
       anchored row existed anywhere near it, so the session was given a row of
       its own: a line reading `· · 13:45`, and then every row below it pairing
       court 3's 14:35 with the others' 14:00, 35 minutes apart, for the rest of
       the day. The reader found it twice and called the empty cells senseless.
       Snapping to the 14:00 row instead costs nothing true — 13:45 and 14:00
       *are* one moment — and court 3's extra match then falls where it really
       belongs, alone at the foot of its column, because that is where the day
       actually has one court still playing.

       ⚠️ An estimate is a worse thing to measure against than a published time,
       which is why it is the second choice rather than the first. But the row
       this run is being placed *against* was already chosen by comparing
       against those same estimates a few lines up, so refusing to share one was
       never the purity it looked like. */
    const fits = (i, t) => i >= free && i < rows.length
      && t != null && Math.abs(t - run.at) <= SAME_MOMENT;
    const seam = [at - 1, at];
    let snap = seam.find(i => fits(i, rows[i] && rows[i].anchor));
    if (snap == null) {
      snap = seam.filter(i => fits(i, rows[i] && rows[i].at))
        .sort((a, b) => Math.abs(rows[a].at - run.at) - Math.abs(rows[b].at - run.at))[0];
    }
    if (snap != null) at = snap;
    else if (at === rows.length) rows.push({ at: run.at, anchor: run.at, by: new Map() });
    else rows.splice(at, 0, { at: run.at, anchor: run.at, by: new Map() });

    run.matches.forEach((m, i) => {
      if (at + i === rows.length) rows.push({ at: startAt(m), anchor: null, by: new Map() });
      const row = rows[at + i];
      row.by.set(run.court, m);
      /* A row begins when its earliest match does. Inside a session the courts
         drift apart by a few minutes, and the first of them is what orders the
         row against the rest of the day. */
      if (startAt(m) < row.at) row.at = startAt(m);
    });
  }
  return gridOf(courts, rows);
}

/** One row per position on court: the grid for a day with no published times. */
function positionalGrid(courts, byCourt) {
  const seqs = [...new Set([...byCourt.values()].flat().map(m => m.seq))]
    .sort((a, b) => a - b);
  const rows = seqs.map(() => ({ at: null, by: new Map() }));
  for (const [court, day] of byCourt) {
    for (const m of day) rows[seqs.indexOf(m.seq)].by.set(court, m);
  }
  return gridOf(courts, rows);
}

/** The rows, turned into placed cells. Row 1 is the court header. */
function gridOf(courts, rows) {
  const col = new Map(courts.map((c, i) => [c, i + 1]));
  const cells = [];
  rows.forEach((row, i) => {
    for (const c of courts) {
      if (row.by.has(c)) cells.push({ match: row.by.get(c), col: col.get(c), row: i + 2 });
    }
  });
  return { courts, rows: rows.map(r => ({ at: r.at })), cells };
}

/* ============================ the winners' pyramid ============================

   One season's most important titles, stacked: the base is the widest tier and
   the summit is the single greatest one. Sizes come from `honourScale`, so a
   Super 1000 square is the same size here as on the honours board.

   ⚠️ **The Olympics and the World Championships share a row.** Every season has
   one or the other and never neither, so they are the same rung of the calendar
   even though they are not the same prize. (2021 held both: Tokyo was postponed
   into the same year as the Huelva Worlds. The row simply holds two that year,
   which is why it is a row and not a slot.)

   ⚠️ **They are also drawn the same size**, and the gold ring is what tells them
   apart. The Olympic square used to be a rung larger, which is right on the
   honours ladder and wrong here: on this page a photograph is a face, and two
   faces on one line at two different sizes read as a layout accident rather than
   as a ranking. `pyramidScale` overrides the size for the pyramid only — the
   honours board still ranks an Olympic gold above a world title, because that is
   a claim about *worth* and this is a row of portraits.

   ⚠️ **No team events.** A team title ranks a player by the country they were
   born in, which is not what any of this is measuring.

   ⚠️⚠️ **The continental events are on the board, and they are governed by a
   chip.** They were left off for a year on the argument that every one of them
   is closed to most of the world, so including any of them picks a region — and
   that argument was right about the problem and wrong about the answer. The
   answer is to let the reader say which regions, and to make the chip move the
   **score** as well as the drawing, because a ranking of legends with a
   continent switched on that the reader did not want is a ranking they cannot
   trust. Default Asia and Europe, which is where 99.8% of these titles are won
   — see `CONF_DEFAULT`. Settled with the reader, 1 Oct 2026.

   ⚠️⚠️ **Two tiers to a row.** Four rows became six when the continental events
   arrived, and six rows of faces is a column tall enough that a twenty-season
   board no longer reads as one picture. So the rows pair: Olympics with the
   Worlds (as they always did), the Continental Games with the Continental
   Championships, and the Tour Finals with the Super 1000s — the reader's own
   judgement, and the right one: "most people would agree that World Tour Finals
   aren't worth that much more than Super 1000s". It also fixes a row that was
   always slightly absurd, the Tour Finals alone on a line holding exactly one
   square every season.

   ⚠️⚠️ **Every square in a row is the same size, and a gold ring is what says
   one of them outranks the rest.** Two sizes on one line of faces read as a
   layout accident rather than as a ranking — which is exactly why the Olympics
   has been drawn at the Worlds size with a gold ring since the board was built.
   That was a one-off exception; now that three of the four rows hold two tiers it
   is the rule, and the ring means one learnable thing everywhere: *this is the
   bigger prize on this line*. `pyramidScale` draws every tier at its row's
   **lowest** rung and `pyramidOutranks` says which square wears the ring. The
   honours board is untouched and still ranks all of them apart by size, because
   that is a claim about worth and this is a row of portraits.
   ==================================================================== */

/* ⚠️ No `label`: the row's name is built from its tiers by `pyramidRowLabel`, in
   the season's own vocabulary, so a 2008 row says "Superseries Finals ·
   Superseries" where a 2024 one says "Tour Finals · Super 1000". A literal label
   here was dead for a year and would have drifted the moment the pairing moved. */
export const PYRAMID_ROWS = [
  { key: 'major', tiers: ['OLY', 20] },
  { key: 'cont',  tiers: ['GAMES', 11] },
  { key: 'elite', tiers: [22, 23] },
  { key: 's750',  tiers: [24] },
];

/* The tiers a continent chip governs. Everything else on the board is open to
   the world and is drawn and counted whatever the chips say. */
const CONTINENTAL_TIERS = new Set(['GAMES', '11']);

/** Whether a tier is one the continent chips can switch off. */
export function isContinentalTier(tier) {
  return CONTINENTAL_TIERS.has(String(tier));
}

/** Which pyramid row a tier belongs to, or null if it is not on the pyramid. */
export function pyramidRow(tier) {
  const row = PYRAMID_ROWS.find(r => r.tiers.some(t => String(t) === String(tier)));
  return row ? row.key : null;
}

/**
 * The row a tier is drawn on in a given season, or null.
 *
 * ⚠️ Takes the season because the rows are not fixed: before 2011 the elite row's
 * Super 1000 half is a second Superseries half instead, so the tier that sets
 * that row's size is different. See `rowsFor`.
 */
function rowOf(tier, season) {
  return rowsFor(season).find(r => r.tiers.some(t => String(t) === String(tier))) || null;
}

/**
 * The rung every square in a tier's row is drawn at: the row's **lowest**.
 *
 * Listed last in `tiers`, which is also the rung an empty row is drawn at — one
 * fact, read the same way whether the row has anything in it or not.
 */
function rowBase(tier, season) {
  const row = rowOf(tier, season);
  return row ? row.tiers[row.tiers.length - 1] : tier;
}

/**
 * Whether this square outranks the rest of its row, and so wears the gold ring.
 *
 * ⚠️ Derived from the row rather than listed, so a tier moved from one row to
 * another cannot end up ringed on a line it is the smallest thing on.
 */
export function pyramidOutranks(tier, season) {
  return String(rowBase(tier, season)) !== String(tier);
}

/* Anything junior, para, masters, student or invitational. These are real
   tournaments with real winners and they are not what this chart is about;
   without the reject list "BWF World Junior Championships" reads as the World
   Championships and "Youth Olympic Games" as the Olympics. */
/* ⚠️ `universit`, not `university`: "3rd European Universities Games
   Zagreb-Rijeka 2016" is filed as a multi-sport games and clears the continental
   pattern on the word *European*. And three families that only became reachable
   once the continental rules widened the net — **AirBadminton**, which is a
   different sport played on sand with a different shuttle and has a full set of
   continental championships of its own; the **Gymnasiade**, which is schools; and
   **World Abilitysport**, which is para under a name that does not say so. */
/* ⚠️ **`under 19` is not `u19`.** Badminton Asia runs its age groups under both
   spellings and only one of them was caught: "Badminton Asia Regional Under 17 & 15
   (West Asia) Championships 2021" has an empty category and the words *junior* and
   *youth* nowhere in it, so it was the one event in twenty seasons of calendars that
   reached the board as a senior Asian Championships. `u\d{2}` also replaces
   `u1[13579]`, which could not see a U21 or a U18. */
const NOT_SENIOR = /junior|para[- ]|youth|universit|student|masters cup|u\d{2}\b|\bunder[\s-]*\d{2}\b|senior championships|invitation|airbadminton|gymnasiade|abilitysport/i;

/* A team event under any of its names. `category` says so in the modern era and
   does not in 2014, where the Asian Games team competition is called
   "17th Asian Games Incheon 2014" and the individual one "17th Asian Games
   2014" — the same event, one word apart. */
/* ⚠️ Not a bare `cup`: that was the first version, and it would reject any
   World Tour event that happens to be named one. The team cups are named. */
/* ⚠️ `teams?` and `qualification` were both added for the continental circuit:
   "2008 Oceania **Teams** Event" is plural, and Badminton Europe runs a full
   round of "European Mixed Team Championships **Qualification** - <country>"
   fixtures that are team ties with a country in the name. */
const TEAM = /\bteams?\b|thomas|uber|sudirman|qualification/i;

/* ⚠️ Names before categories, for the same reason `gridGroup` does it: the
   category string is not a tier. "World Superseries Premier" holds both the
   Superseries Premier events *and* the Dubai Superseries Finals, and the 2017
   World Championships is filed under "BWF Events" with the continental
   championships and the club championships. */
const PYRAMID_BY_NAME = [
  /* ⚠️ The season-ending final has been called five things. "Dubai World
     Superseries Finals", "HSBC BWF World Tour Finals" — and, in 2008 and 2009,
     "World Super Series **Masters** Finals", which an exact phrase misses. It
     then falls through to the category, which says Superseries Premier, and the
     year's biggest title is quietly drawn as a Super 1000. Match the bracketing
     words with a bounded gap instead of listing the names. */
  [FINALS_NAME, 22],
  [/olympic games/i, 'OLY'],
  [/\bworld championships?\b/i, 20],
];

/* The calendar's `category` is a display string, and it changed when the World
   Tour replaced the Superseries. Both eras land on the same rungs — the same
   mapping the grid already uses. */
const PYRAMID_BY_CATEGORY = [
  [/world tour finals/i, 22],
  [/super 1000/i, 23],
  [/super 750/i, 24],
  /* ⚠️ Classified but **not on `PYRAMID_ROWS`**, so nothing draws it: the board
     of photographs stops at Super 750, which is the lowest tier the top of the
     game all enters. It is here so `tools/harvest-winners.mjs --tier 25` can
     collect the Super 500 winners into a file of their own, for the share
     chart's optional wider net. Adding it to the rows would make every season
     column half as wide again.
     ⚠️ And there is **no Superseries-era equivalent**: four old tiers became
     five, and Super 500 is the one nothing lands on. A net that includes it
     therefore only widens 2018 onwards. */
  [/super 500/i, 25],
  /* ⚠️ **One rung lower, and one reader: the Year board's `s300` chip.** Off by
     default, which no other chip is — `YEAR_GROUPS` carries the reason. Until
     November 2026 nothing classified this at all, and the cost was a wrong
     number rather than a missing column: the Yearly ledger read 10 titles for
     Kento MOMOTA's 2019, An Se Young's 2025 and KIM Won Ho / SEO Seung Jae's
     2025, where the record all three set is 11. Each of those seasons holds
     exactly one Super 300 — the German Open twice and the Orleans Masters — and
     a tier nothing collects cannot be switched on. */
  [/super 300/i, 26],
  [/world superseries premier/i, 23],
  [/world superseries$/i, 24],
  /* ⚠️⚠️ **The Superseries era's Super 300, and the only rung it has below Super
     750.** `mappedTier` records the evidence from `tournament_series_id` — Grand
     Prix Gold is Super 300 in 8 of the 9 series that span 2018, more than every
     other answer together — and it was re-measured for this chip against the
     match harvest from the other direction: of the Grand Prix Gold series with
     a 2018 edition, all six went to Super 300, no exceptions. Macau, the Korea
     Masters, the Thailand Masters, Syed Modi, the German Open and the Swiss
     Open.

     ⚠️ **The board already translates this era silently**, which is why
     `podium-2010.json` holds thirteen tier-24 columns and not one tier-2: a
     Super 300 column in a 2015 season is the same kind of claim, made the same
     way, and marking only the new one would say the older ones were literal.

     ⚠️ Below the continental check in `pyramidTier`, not above it, because BWF
     has filed the Badminton Asia Championships *as* a Grand Prix Gold — the trap
     the comment up there already names. A rule here is reached only once the
     name has been refused a confederation. */
  [/grand prix gold/i, 26],
];

/**
 * Which rung of the pyramid a calendar entry sits on, or null.
 *
 * @param {{name: string, category: string}} entry  one `vue-grouped-year-tournaments` row
 */
export function pyramidTier(entry) {
  const name = String((entry && entry.name) || '');
  const cat = String((entry && entry.category) || '');
  if (!name) return null;
  if (NOT_SENIOR.test(name) || NOT_SENIOR.test(cat)) return null;
  if (TEAM.test(name) || /team/i.test(cat)) return null;

  for (const [re, tier] of PYRAMID_BY_NAME) if (re.test(name)) return tier;

  /* ⚠️⚠️ **Only where a confederation owns it.** The chips are per confederation,
     so a continental title no chip governs could not be switched off — and a
     title on this board that the reader cannot switch off is one whose weight is
     silently in every denominator. That is the whole reason the Commonwealth
     Games is not here: see `confederationOf`.

     ⚠️ Before the category and after the names, for the reason the comment above
     `PYRAMID_BY_NAME` gives. BWF has filed the Asian Championships as "BWF
     Events", "Grand Prix Gold" and "Continental Individual Championships" in
     different years, and the 2023 European Games under the *Championships*
     category — so a category rule would make the Games an annual event every
     fourth year. */
  if (confederationOf(name)) {
    if (isRegionalGames(name)) return 'GAMES';
    if (isContinentalChamps(name)) return 11;
  }

  for (const [re, tier] of PYRAMID_BY_CATEGORY) if (re.test(cat)) return tier;
  return null;
}

/**
 * Which confederation a harvested title belongs to, or null.
 *
 * ⚠️ **Derived from the name, not stored in the file.** One less field to
 * re-harvest twenty seasons for, and it means a file written before the chips
 * existed answers correctly the moment the code does. The name is already the
 * only thing these events can be classified by — see `confederationOf` — so
 * deriving the confederation from it adds no new assumption.
 */
export function titleConf(title) {
  return confederationOf(title && title.name);
}

/**
 * One season as rows, summit first.
 *
 * @param {Array<{tier, name, date, w}>} won  that season's titles
 * @param {object} players  id -> {n, c, a}
 * @returns {Array<{key, label, tiles}>} every row, including empty ones — a
 *   season that did not hold a Tour Finals should show a hole where it goes
 *   rather than closing the gap and pretending the pyramid is a shape it is not.
 */
/* ---- the seasons before the Premier tier existed ----

   ⚠️ **2007–2010 had one Superseries rank, not two.** Drawn literally that is a
   twelve-square slab with an empty row above it, which reads as a harvest that
   missed something rather than as a calendar that had not split yet.

   So those seasons are dealt across *both* Super rows — and both rows keep the
   Superseries square size. The equal size is the whole point: it says these
   twelve were one rank, which a taller row of larger squares would deny. It is
   the same claim the empty row was making, made in a shape that matches every
   other column instead of looking broken.

   Earlier half on top, in date order, so the column still reads left to right
   and top to bottom. The odd one goes on the *lower* row, so a season with an
   odd count still tapers rather than bulging. */
export const PREMIER_FROM = 2011;

/** True for a season BWF ran with a single Superseries rank. */
export function flatSupers(season) {
  return season != null && Number(season) < PREMIER_FROM;
}

/**
 * The rows to draw for a season: `PYRAMID_ROWS`, except that before 2011 the
 * Super 1000 half of the elite row is a second Superseries half instead.
 */
function rowsFor(season) {
  if (!flatSupers(season)) return PYRAMID_ROWS;
  return PYRAMID_ROWS.map(r => (r.key === 'elite'
    // ⚠️ `tiers` drives both the row's name and the height an empty row is
    // drawn at, so overriding it here is what makes the row say "Superseries
    // Finals · Superseries" and stand at the Superseries size.
    ? { ...r, tiers: [22, 24] }
    : r));
}

/* ============================ who won it ============================

   A title on this board is won by **one competitor**, which in the two singles
   draws is a player and in the three doubles draws is a pair. Everything above
   this — the pyramid square, the era bar, the domination score — asks "who", and
   gets the same shape of answer whichever draw it is looking at.

   ⚠️ **The pair is the competitor, not the two people in it.** A doubles title
   is won by a partnership; splitting it into two half-titles would make the
   chart describe people rather than teams, and a season's lines would be two
   identical ones for every pair in it. The cost is real and is the honest one:
   a player who changes partner starts a new line, because the old team stopped
   winning and a new one started.
   ==================================================================== */

/**
 * The ids of whoever won a title, as strings.
 *
 * ⚠️ Two shapes on disk. A singles winner is a bare number, as the two singles
 * files have always had it; a pair is an array. Rather than re-harvest twenty
 * seasons of men's and women's singles for a shape change that buys nothing,
 * both are read here and nothing downstream has to know which it got.
 */
export function titleWinnerIds(title) {
  /* ⚠️ Delegated to `podiumIds` since 20 Oct 2026. Identical rule, and a podium
     row has four slots that need it — two copies would drift. */
  return podiumIds(title && title.w);
}

/**
 * The competitor's key: stable, and the same however BWF ordered the pair.
 *
 * ⚠️ **Sorted, on a copy.** BWF lists a pair in the conventional order — the man
 * first in the mixed — and there is no promise it lists them the same way twice.
 * Keying on the order as sent would split a partnership in half the first time
 * two payloads disagreed, so the key sorts and the *name* does not. Which order
 * the pair is drawn and named in is settled separately, once, by
 * `settleWinnerOrder` — the key never had to care, and still does not.
 */
export function titleWinnerKey(title) {
  return titleWinnerIds(title).slice().sort().join('+');
}

/* ⚠️ **BWF's stand-in for "no photograph" is a photograph.** Rather than an
   empty avatar it serves a generic silhouette, `profile_male.jpg` or
   `profile_female.jpg` — nine of the winners on these boards have one. On a
   singles square that is merely uninformative; in a *pair* it draws the same
   blank silhouette twice and reads as a rendering fault. Initials say who it is,
   so a placeholder is treated as no photograph and the fallback takes over. */
const BWF_PLACEHOLDER = /\/profile_(?:male|female)\.jpg$/i;

/* ⚠️ **And two winners have a `.tif` avatar**, which no browser renders — they
   were a silently broken square on the board long before anybody looked. */
const UNRENDERABLE = /\.tiff?(?:$|[?#])/i;

/**
 * The photograph, or '' where there is not really one.
 *
 * Cleaned in the model rather than at harvest time, on purpose: the file should
 * keep saying what BWF said, and *whether a URL is worth drawing* is a decision
 * about drawing.
 */
export function usableAvatar(url) {
  const u = String(url || '');
  return (!u || BWF_PLACEHOLDER.test(u) || UNRENDERABLE.test(u)) ? '' : u;
}

/** Surnames, joined — "GICQUEL / DELRUE". BWF sends no name for a pair at all. */
export function pairName(people) {
  const list = (people || []).filter(Boolean);
  if (!list.length) return '';
  if (list.length === 1) return list[0].n || '';
  return list.map(p => surnameOf(p.n || '')).join(' / ');
}

/**
 * One competitor, assembled from the file's player table.
 *
 * The shape the drawing code already expects for a singles winner — `n`, `c`,
 * `a`, `f` — plus `people`, which is what a split square and a two-name hover
 * read. Singles is the one-person case of the same thing rather than a branch.
 *
 * @param {object} players  the file's `players` map, id -> {n, c, a, f}
 * @param {string[]} ids  in the order they should be *named*
 */
export function winnerOf(players, ids) {
  const people = (ids || []).map(id => {
    const p = (players || {})[String(id)] || { n: '#' + id, c: '', f: '' };
    /* A copy, with the avatar cleaned — see `usableAvatar`. The file's own
       player table is left exactly as BWF sent it. */
    return { ...p, a: usableAvatar(p.a) };
  });
  if (!people.length) return null;
  return {
    people,
    n: pairName(people),
    /* The first player's, which is the pair's in every case but a
       mixed-nationality partnership — rare, and the flag on the board has always
       been a hint rather than a fact about both. */
    c: people[0].c || '',
    f: people[0].f || '',
    /* ⚠️ `a` is the first face **that exists** — so a pair whose first player
       has no photograph still hands one to anything with room for only one.
       `faces` is positional and may hold '', because a split square has to keep
       the missing half in its place and fall back to initials there rather than
       letting the other photograph slide across and fill the square. */
    a: people.map(p => p.a).find(Boolean) || '',
    faces: people.map(p => p.a || ''),
  };
}

/**
 * Every competitor in a harvested file, keyed the way the views key them.
 *
 * ⚠️ Whichever order the pair's titles carry, they carry one — the file came
 * through `settleWinnerOrder` at the door. This takes the first it meets and
 * that is enough; it does not have to be the arbiter.
 */
export function winnerRegistry(file) {
  const players = (file && file.players) || {};
  const out = new Map();
  for (const list of Object.values((file && file.seasons) || {})) {
    for (const t of list || []) {
      const key = titleWinnerKey(t);
      if (!key || out.has(key)) continue;
      out.set(key, winnerOf(players, titleWinnerIds(t)));
    }
  }
  return out;
}


/**
 * The file, with every pair listed in one order.
 *
 * ⚠️ **BWF does not list a partnership the same way twice.** Seven of the 174
 * pairs on these boards appear in both orders across their own titles — Kido
 * and Setiawan eleven times one way and once the other, Fu and Cai five and
 * thirteen, Gao Ling and Zheng Bo four and four. Nothing downstream was wrong
 * about *who* won, because the key has always been sorted; but the split square
 * is drawn in the order the title carries, so the same pair swapped faces from
 * one square to the next along a single row, and the hover swapped their names
 * with them. That reads as two different partnerships.
 *
 * ⚠️ **The most common order wins, and the earliest title breaks a tie.** The
 * obvious rule — whichever order the first title carried — is wrong twice over
 * on this data: Fu and Cai's first title is one of the five, against thirteen
 * the other way, and Lee Hyo Jung and Lee Yong Dae's is one against six. So the
 * rule follows BWF's own usual presentation rather than an accident of
 * chronology, and only reaches for the first title where BWF genuinely has no
 * preference (three pairs, split 1–1, 3–3 and 4–4).
 *
 * No convention is imposed on top of that. It would be easy to put the man
 * first in the mixed, and BWF itself does not: GAO Ling / ZHENG Bo is the
 * majority order for that pair and Lee Yong Dae leads his. The page says what
 * the federation says, consistently.
 *
 * ⚠️ Done here, at the door, rather than at harvest time or in each of the four
 * views that draw a pair. The file on disk keeps saying what BWF said — the
 * same rule `usableAvatar` follows — and *which way round to draw them* is one
 * decision made once, so the board, the era band, the score chart and the
 * exports cannot disagree.
 *
 * @param {object} file  a parsed `data/winners-*.json`
 * @returns {object} a copy; the argument is not touched
 */
export function settleWinnerOrder(file) {
  const seasons = (file && file.seasons) || {};
  /* First pass: how each pair has been ordered, and how often. A bare number
     stays a bare number — a singles winner cannot be out of order. */
  const tally = new Map();
  const titles = [];
  for (const [year, list] of Object.entries(seasons)) {
    for (const t of list || []) {
      const ids = titleWinnerIds(t);
      if (ids.length < 2) continue;
      const key = titleWinnerKey(t);
      const order = ids.join('+');
      if (!tally.has(key)) tally.set(key, new Map());
      const seen = tally.get(key);
      seen.set(order, (seen.get(order) || 0) + 1);
      titles.push({ key, order, year, date: String(t.date || '') });
    }
  }
  if (!titles.length) return file;

  /* The tie-break: the earliest title, by date, then by the season it is filed
     under — a title with no date at all must still land somewhere fixed. */
  titles.sort((a, b) => a.date.localeCompare(b.date) || a.year.localeCompare(b.year));
  const first = new Map();
  for (const t of titles) if (!first.has(t.key)) first.set(t.key, t.order);

  const settled = new Map();
  for (const [key, seen] of tally) {
    /* ⚠️ Strictly greater, so a tie is *detected* rather than silently resolved
       by whichever order came last. Map iteration is insertion order, which is
       the file, so "last equal one wins" would make the answer depend on the
       order the seasons happen to be written in. A tie falls through to the
       earliest title instead. */
    let best = null, most = -1;
    for (const [order, n] of seen) if (n > most) { best = order; most = n; }
    const tied = [...seen.values()].filter(n => n === most).length > 1;
    settled.set(key, (tied ? first.get(key) : best).split('+'));
  }

  return {
    ...file,
    seasons: Object.fromEntries(Object.entries(seasons).map(([year, list]) =>
      [year, (list || []).map(t => {
        const order = settled.get(titleWinnerKey(t));
        /* Only where it actually differs, so a file that was already consistent
           comes back with the very same title objects in it. */
        if (!order || order.join('+') === titleWinnerIds(t).join('+')) return t;
        /* ⚠️ The *original* values, reordered — not the string ids rebuilt with
           `Number`. The ids on disk are numbers today and coercing them back
           would work today; an id that was ever anything else would silently
           become `NaN`, and the file would stop saying what BWF said. */
        const w = Array.isArray(t.w) ? t.w : [t.w];
        const byId = new Map(w.map(v => [String(v), v]));
        return { ...t, w: order.map(id => byId.get(id)) };
      })])),
  };
}


/* ===================== the order squares are drawn in =====================

   Left to right inside a row, and the rule is not the same for every row.

   ⚠️ **Tier first, then date.** The reader's own call, 1 Oct 2026: the Tour
   Finals goes at the *front* of the row it shares with the Super 1000s, not at
   the back where December puts it. The same rule gives the Olympics the head of
   the majors row in a year that held both. Within one tier the order is still
   the calendar.

   ⚠️⚠️ **Except the continental row, which goes by confederation first**: Asian
   Games, Asian Championships, European Games, European Championships. Two
   continental titles from the same confederation belong beside each other —
   they are the same circle of countries, four years apart — and a tier-first
   order would have split them across the row with Europe's games in between.
   ==================================================================== */

const byDate = (a, b) => String(a.date).localeCompare(String(b.date));

/** Where a tier sits in its own row, for ordering. */
const tierPlace = (row, tier) =>
  row.tiers.findIndex(t => String(t) === String(tier));

/** Where a title's confederation sits in `CONFEDERATIONS`, unknown last. */
const confPlace = t => {
  const i = CONFEDERATIONS.findIndex(c => c.key === titleConf(t));
  return i < 0 ? CONFEDERATIONS.length : i;
};

function sortTiles(row, list) {
  const out = list.slice();
  if (row.key === 'cont') {
    out.sort((a, b) => (confPlace(a) - confPlace(b))
      || (tierPlace(row, a.tier) - tierPlace(row, b.tier)) || byDate(a, b));
  } else {
    out.sort((a, b) => (tierPlace(row, a.tier) - tierPlace(row, b.tier)) || byDate(a, b));
  }
  return out;
}

/* ================= the board, read through one competitor =================

   The winners' board answers *who won what*. This answers the other half of the
   same question for one person: **what did they get at each of those
   tournaments** — won it, lost the final, went out in the last sixteen, or did
   not enter at all.

   ⚠️⚠️ **That is not in the harvested file and cannot be.** `data/winners-*.json`
   holds the winner of each title and nothing about anybody else, so the only
   source for a runner-up is the competitor's **own career**, which is the same
   `vue-player-tournaments` data the Seasons and Compare pages already walk. The
   two are joined on BWF's **tournament id**, which both carry and which is exact
   — no name matching, no date windows.

   ⚠️⚠️ **Why it was wanted**, in the reader's own example: the Chinese women's
   pair took eleven of 2011's titles. On the board the other six squares are
   somebody else's face, and they read as six defeats. Four of them are
   tournaments the pair never entered and two are finals they lost. A season that
   looks like 11-from-17 was nearer 11-from-13 with two finals — which is a
   different season, and the board on its own cannot say so.
   ==================================================================== */

/**
 * One competitor's result at every tournament they entered, by tournament id.
 *
 * @param {Array} tournaments  a whole career, as `parseSeason` returns it
 * @param {string} kind  'MS' | 'WS' | 'MD' | 'WD' | 'XD'
 */
export function careerDraws(tournaments, kind) {
  const out = new Map();
  for (const t of tournaments || []) {
    if (t.tournamentId == null) continue;
    const d = (t.draws || []).find(x => x.name === kind);
    if (d) out.set(String(t.tournamentId), d);
  }
  return out;
}

/**
 * Two careers reduced to the tournaments they played **as a pair**.
 *
 * ⚠️⚠️ **BWF ships no partner at all** (HANDOVER 2.4), so a doubles career is a
 * list of that player's results in that draw whoever they played with. Agreement
 * is the only evidence there is: two players who finished in the same place at
 * the same tournament in the same draw were almost certainly in the same pair.
 *
 * ⚠️ It is an *almost*. Two different pairs can both lose in the quarter-finals,
 * so an early exit can be credited to a partnership that did not play it; but no
 * two pairs can both be the champion or both the runner-up, so the results this
 * view is actually about — the wins and the lost finals — are exact. Where they
 * disagree they were not partners, and the tournament drops out, which is the
 * honest answer: this pair did not play it.
 */
export function pairDraws(a, b) {
  const out = new Map();
  for (const [id, d] of (a || new Map())) {
    const o = b && b.get(id);
    if (o && String(o.position) === String(d.position)) out.set(id, d);
  }
  return out;
}

/**
 * @param {object} [got]  a `careerDraws` map; the tiles then carry what the
 *   chosen competitor got at each tournament, and `null` where they did not play
 */
export function pyramidSeason(won, players, season, got) {
  const all = won || [];
  const flat = flatSupers(season);
  /* Both halves come out of the one tier, so they are split here rather than
     filtered per row — a row cannot know how many the row below it took. */
  let top = null, bottom = null;
  if (flat) {
    const supers = all.filter(t => pyramidRow(t.tier) === 's750').slice().sort(byDate);
    const half = Math.floor(supers.length / 2);
    top = supers.slice(0, half);
    bottom = supers.slice(half);
  }

  return rowsFor(season).map(row => {
    /* ⚠️ The elite row keeps its **own** titles and gains the dealt half, rather
       than being replaced by it. Pre-2011 that row holds the season-ending
       Finals as well as six Superseries, and a branch that handed it `top`
       outright would have dropped every Superseries Finals from 2007 to 2010 the
       day the Finals stopped having a row to itself. */
    const own = all.filter(t => pyramidRow(t.tier) === row.key);
    const raw = sortTiles(row, flat && row.key === 'elite' ? own.concat(top)
      : flat && row.key === 's750' ? bottom
        : own);
    return {
      key: row.key,
      label: pyramidRowLabel(row, season),
      /* Carried even when the row is empty: a season that held no Tour Finals
         still has to be drawn the height a Tour Finals square would have been,
         and the only way to know that is to know the tier. */
      tiers: row.tiers,
      tiles: raw.map(t => ({
        tier: t.tier,
        name: t.name,
        date: t.date,
        scale: pyramidScale(t.tier, season),
        /* Whether this square wears the gold ring: it is the bigger prize on a
           line where everything is drawn the same size. */
        top: pyramidOutranks(t.tier, season),
        /* One competitor, which is a player in the singles draws and a pair in
           the doubles ones. `who.faces` is what a split square reads. */
        who: winnerOf(players, titleWinnerIds(t)),
        id: titleWinnerKey(t),
        // What this rung was called in *this* season, so a 2013 square says
        // Superseries Premier and a 2023 one says Super 1000.
        level: pyramidLabel(t.tier, season),
        // Why it carries an asterisk, or null. See `pyramidDisplaced`.
        mark: season == null ? null : pyramidDisplaced(t, season),
        /* What the chosen competitor got here, when one is chosen: the draw as
           BWF has it, and the placing worked out from it. `null` for a
           tournament they did not enter — which the career view draws as an
           outline rather than as a defeat, because it is not one.
           ⚠️ `running` is false: every title on this board has a winner, so
           every one of these tournaments is over. */
        got: got ? (got.get(String(t.id)) || null) : null,
        res: got && got.get(String(t.id))
          ? positionInfo(got.get(String(t.id)).position, got.get(String(t.id)), false)
          : null,
      })),
    };
  });
}

/**
 * A row's name in a given season.
 *
 * ⚠️ The majors row holds two tiers and keeps both names, because it is the one
 * row where the reader has to be told it is a row rather than a slot. Every
 * other row is one rung and is named for it, in the season's own vocabulary.
 */
export function pyramidRowLabel(row, season) {
  return (row.tiers || []).map(t => pyramidLabel(t, season)).join(' · ');
}

/**
 * The seasons whose column carries an asterisk, and why.
 *
 * Derived from the titles rather than declared, so 2020 and 2021 are not a
 * hardcoded pair — the same rule catches the 2010 Superseries Finals, played in
 * January 2011, without anybody having remembered it was coming.
 */
export function pyramidSeasonMarks(seasons) {
  const out = new Map();
  for (const y of (seasons && seasons.years) || []) {
    const notes = [];
    for (const t of (seasons.byYear.get(y) || [])) {
      const m = pyramidDisplaced(t, y);
      if (m) notes.push(`${t.name}: ${m.note}`);
    }
    if (notes.length) out.set(y, notes);
  }
  return out;
}

/** How wide a row is, in the same units the squares are sized in. */
export function pyramidRowWidth(row) {
  return (row.tiles || []).reduce((n, t) => n + t.scale, 0);
}

/**
 * Where a season's pyramid stops tapering.
 *
 * The calendar does not guarantee a pyramid: 2027 holds five Super 1000s and
 * five Super 750s, so the tier above the base is the wider of the two. That is
 * worth showing rather than hiding — it says the elite tier grew — but it is
 * also worth being able to point at.
 */
export function pyramidBulges(rows) {
  const out = [];
  for (let i = 0; i < rows.length - 1; i++) {
    /* ⚠️ Only rows holding more than one title are compared. A row with a single
       square is *always* wider than the single square below it — the Olympics
       outranks the Worlds, the Worlds outranks the Tour Finals — so comparing
       them flags almost every season and says nothing. The interesting bulge is
       the one the calendar causes: a tier with more events than the tier under
       it. */
    if (rows[i].tiles.length < 2 || rows[i + 1].tiles.length < 2) continue;
    const above = pyramidRowWidth(rows[i]);
    const below = pyramidRowWidth(rows[i + 1]);
    if (above > below) out.push({ above: rows[i].key, below: rows[i + 1].key });
  }
  return out;
}

/* ---- which season a title belongs to, and which ladder names it ----

   ⚠️ **The harvested file is filed the way BWF files it**, which is by the year
   the tournament was *played* in. That is not always the season it belongs to,
   and this project already knows it: `tournamentSeason` moves the season-ending
   Finals to the season it concludes, which is what puts the 2020 World Tour
   Finals — played 27 January 2021 — in the 2020 row of a career grid.

   The pyramid was reading the file straight, so the same title sat in the 2021
   column here and in the 2020 row there. Two views of one project disagreeing
   about a fact is worse than either answer alone, so the pyramid applies the
   same rule, on the same evidence: BWF's own name still says which edition it
   is. It moves exactly two titles in the recorded data, both season-ending
   Finals — "VICTOR- BWF Superseries Finals 2010" (played 5 January 2011) and
   "HSBC BWF World Tour Finals 2020 (New Dates)" (played 27 January 2021).

   ⚠️ It does **not** move the Tokyo 2020 Olympics, played in July 2021, and
   that is the same call `tournamentSeason` argues at length. A Finals is
   retrospective: it is the conclusion of a season already played, contested by
   the players that season's results qualified, and it is the event there is
   exactly one of per season — two in a column is a contradiction. An Olympics
   is not the conclusion of anything, and drawing an Olympic gold in the 2020
   column would say somebody won one in a year nobody played one. It is marked
   where it was won instead. */

/* The last Superseries season. The World Tour replaced it in 2018 and renamed
   every tier below the majors, so what a square is called depends on the season
   it sits in. This page has no era switch and needs none: a 2009 title was a
   Superseries and is called one. */
export const SS_LAST_SEASON = 2017;

/**
 * What a pyramid tier was called in a given season.
 *
 * Built out of the tables the grid and the honours board already use rather
 * than a fourth list of names — `eraGroup` maps the modern tier onto the
 * Superseries-era id it is drawn over and `gridGroupLabel` names it. So a Super
 * 1000 square in 2013 says "Superseries Premier" and the identical square in
 * 2023 says "Super 1000", and neither can drift from what the honours board
 * calls the same rung.
 *
 * ⚠️ Before 2011 there was no Premier tier at all: all twelve Superseries were
 * one rank. That is why 2007–2010 draw an *empty* Super 1000 row rather than a
 * missing one — the hole is the fact.
 */
export function pyramidLabel(tier, season) {
  const era = Number(season) <= SS_LAST_SEASON ? 'ss' : 'wt';
  return gridGroupLabel(eraGroup(tier, era), era);
}

/**
 * The same rung, short enough for a column header.
 *
 * ⚠️⚠️ **`levelAbbr(tier)` is the wrong answer and it is wrong silently.** It
 * knows nothing about the season, so `levelAbbr(23)` is "Super 1000" in every
 * year — which put a gold **Super 1000** badge over a 2013 Superseries Premier
 * whose own tooltip said "Superseries Premier". The era group first, exactly as
 * `pyramidLabel` does it, and then abbreviate: "SS Prem", "SSeries", "GP Gold".
 */
export function pyramidAbbr(tier, season) {
  const era = Number(season) <= SS_LAST_SEASON ? 'ss' : 'wt';
  const g = eraGroup(tier, era);
  /* ⚠️ **`GAMES` is not a `LEVEL` id**, so `levelAbbr` answers "Lv GAMES" — its
     honest answer for a category it has never been told about, and nonsense in a
     gold badge. The grid's own band already has a code for every rung on the
     pyramid, built to fit a column this narrow, so that is the fallback. */
  return LEVEL[g] ? levelAbbr(g) : gridGroupCode(g, era);
}

/**
 * How big a pyramid square is, as a multiple of the base.
 *
 * The honours ladder, read at the **row's** rung rather than the tier's: every
 * square on a line is the same size and the gold ring says which one outranks
 * the others. See the warning at the top of this section.
 *
 * ⚠️ The season matters. Before 2011 the elite row is Superseries Finals over a
 * dealt half of the twelve Superseries, so its base is the Superseries rung and
 * not the Super 1000 one — and a size that ignored the season would draw those
 * four columns a rung too large.
 */
export function pyramidScale(tier, season) {
  return honourScale(rowBase(tier, season));
}

/** The edition year BWF's own name claims, or null. */
function brandedYear(name) {
  const years = (String(name || '').match(/\b(?:19|20)\d{2}\b/g) || []).map(Number);
  // The last one: "Dubai World Superseries Finals 2017" has one, and a name
  // that ever carried two would mean the edition rather than the venue.
  return years.length ? years[years.length - 1] : null;
}

/* Only the season-ending Finals is retrospective, so only the season-ending
   Finals moves. See the warning above. */
const MOVES_BACK = '22';

/**
 * The season a harvested title belongs to.
 *
 * @param {{tier, name, date}} title  one row of `data/winners-*.json`
 * @param {number} filed  the year key BWF filed it under
 */
export function pyramidTitleSeason(title, filed) {
  const played = Number(String((title && title.date) || '').slice(0, 4)) || filed;
  if (String(title && title.tier) !== MOVES_BACK) return played;
  const edition = brandedYear(title && title.name);
  // Only ever backwards. A qualifier played in December for next year's event
  // was still played in the season it was played in.
  return edition && edition < played ? edition : played;
}

/**
 * Why a title carries an asterisk, or null if it is drawn where it was won.
 *
 * Two shapes, one cause. `late` is a title drawn in an earlier column than the
 * year it was played in — the season-ending Finals, moved above. `held` is a
 * title that stayed where it was played but is branded for an earlier year,
 * which in the recorded data is the Tokyo 2020 Olympics and nothing else.
 */
export function pyramidDisplaced(title, season) {
  const played = Number(String((title && title.date) || '').slice(0, 4)) || season;
  if (played !== season) {
    return { kind: 'late', played, edition: season,
      note: `the ${season} edition, played in ${played}` };
  }
  const edition = brandedYear(title && title.name);
  if (edition && edition < season) {
    return { kind: 'held', played, edition,
      note: `the ${edition} event, held in ${season}` };
  }
  return null;
}

/* ==================== what a planned entry says ====================

   `planned[year]` is what the season was *meant* to hold, and it exists for one
   column: the year being played. See `dominationSeasons`.

   ⚠️⚠️ **An entry is a tier, or a tier and the confederation that owns it** —
   `23` and `"11:AS"`. It has to carry the confederation because the chips move
   the *denominator*: with Asia alone switched on, the 2026 season a score is a
   share of is the one that holds the Badminton Asia Championships and the Asian
   Games and not the European, Pan Am, African and Oceania championships beside
   them. A bare list of tiers cannot answer that, and the current season is
   exactly where getting it wrong inflates every score on the board.

   ⚠️ A bare number still reads correctly, so a `data/winners-*.json` harvested
   before the chips existed needs no re-run to keep working — it simply has no
   continental entries to filter.
   ==================================================================== */

/** The tier a `planned` entry names. */
export function plannedTier(entry) {
  const s = String(entry);
  const i = s.indexOf(':');
  const t = i < 0 ? s : s.slice(0, i);
  return /^\d+$/.test(t) ? Number(t) : t;
}

/** The confederation a `planned` entry names, or null for the open ones. */
export function plannedConf(entry) {
  const s = String(entry);
  const i = s.indexOf(':');
  return i < 0 ? null : (s.slice(i + 1) || null);
}

/**
 * The file as the chosen continents leave it.
 *
 * ⚠️⚠️ **Both halves, or neither.** The titles *and* the planned calendar, so the
 * board and the denominator can never be filtered differently — which is the
 * one way a continent chip could put a score above 100. Everything downstream
 * takes the file this returns and has no idea a chip exists.
 *
 * ⚠️ Applied at the door, next to `settleWinnerOrder`, for the reason that one
 * gives: the file on disk keeps saying what BWF said, and *which continents this
 * reading counts* is one decision made once rather than in each of the four
 * views that draw a title.
 *
 * @param {object} file  a parsed `data/winners-*.json`
 * @param {string[]} confs  confederation keys to keep
 * @returns {object} a copy; the argument is not touched
 */
export function winnersWithin(file, confs) {
  if (!file) return file;
  const keep = new Set(confKeys(confs));
  const seasons = {};
  for (const [y, list] of Object.entries(file.seasons || {})) {
    seasons[y] = (list || []).filter(t =>
      !isContinentalTier(t.tier) || keep.has(titleConf(t)));
  }
  const planned = {};
  for (const [y, list] of Object.entries(file.planned || {})) {
    planned[y] = (list || []).filter(e =>
      !isContinentalTier(plannedTier(e)) || keep.has(plannedConf(e)));
  }
  return { ...file, seasons, planned };
}

/**
 * The harvested file regrouped into the seasons its titles belong to.
 *
 * @returns {{years: number[], byYear: Map<number, Array>}} every year from the
 *   first to the last with no gaps, because a season nobody played is a hole
 *   worth drawing rather than a column that is not there.
 */
export function winnersSeasons(file) {
  const byYear = new Map();
  for (const [key, list] of Object.entries((file && file.seasons) || {})) {
    const filed = Number(key);
    if (!Number.isFinite(filed)) continue;
    for (const t of list || []) {
      const y = pyramidTitleSeason(t, filed);
      const bucket = byYear.get(y);
      if (bucket) bucket.push(t); else byYear.set(y, [t]);
    }
  }
  const keys = [...byYear.keys()].sort((a, b) => a - b);
  const years = [];
  for (let y = keys[0]; y <= keys[keys.length - 1]; y++) {
    years.push(y);
    if (!byYear.has(y)) byYear.set(y, []);
  }
  return { years, byYear };
}

/* ============================ dominance ============================

   Horizontal bars under the pyramid, one run per player: the seasons in which
   they won at least so many of the titles on it.

   ⚠️ **Not "who was the best player", and deliberately not one answer a year.**
   The whole point is the overlap — LEE Chong Wei's decade runs *underneath* LIN
   Dan's and then CHEN Long's, and a chart that picked a champion per season
   would erase exactly the thing worth looking at. Everybody who clears the bar
   gets a lane, and the reader moves the bar.

   ⚠️ **Counted in titles, not in ranking weeks.** This is the opposite measure
   from the shelved eras chart, and for some careers the two disagree flatly:
   the ranking rewards entering tournaments and LIN Dan skipped a great many, so
   he spent 14 weeks at number one to LEE Chong Wei's 310 — the other way round
   from the trophies. Neither is wrong. This page has the trophies.

   ⚠️ **Runs are strictly consecutive seasons.** The ranking version had to
   tolerate dips, because a rolling 52-week points sum jitters and a single week
   at sixth would sever a decade. A title count does not jitter: a season with
   two of them in it is a real fact about that season, and closing the gap would
   draw a run nobody had. A dip is drawn as a gap — which is why 2020 severs
   every line on the board, and why it should.
   ==================================================================== */

/**
 * How many titles in a season count as dominating, hardest last.
 *
 * The same shape as `HONOUR_STEPS`, and for the same reason: the bar is a
 * control rather than a decision, and a reader who thinks three is generous can
 * say so.
 */
export const REIGN_STEPS = [
  { key: '3', label: '3+', full: 'three titles in a season', n: 3 },
  { key: '4', label: '4+', full: 'four titles in a season',  n: 4 },
  { key: '5', label: '5+', full: 'five titles in a season',  n: 5 },
];

/* Three. Two is a good fortnight rather than a season, and five is rare enough
   that whole eras vanish — CHEN Long never cleared it and led men's singles for
   the better part of three years. */
export const REIGN_DEFAULT = '3';

export function reignStep(key) {
  return REIGN_STEPS.find(s => s.key === String(key))
    || REIGN_STEPS.find(s => s.key === REIGN_DEFAULT);
}

/**
 * Every run of seasons in which somebody cleared the bar.
 *
 * @param {{years, byYear}} seasons  from `winnersSeasons`
 * @param {object} players  id -> {n, c, a}
 * @param {number} min  titles a season has to hold to count
 * @returns {Array<{id, who, first, span, best, runs}>} sorted by the season a
 *   player's first run opens, so the band reads left to right as a succession —
 *   which is the claim the chart is making.
 */
export function pyramidReigns(seasons, players, min) {
  const years = (seasons && seasons.years) || [];
  const byYear = (seasons && seasons.byYear) || new Map();
  const bar = Math.max(1, Number(min) || 1);

  const perYear = new Map();
  const everyone = new Set();
  /* Keyed on the competitor — a player in singles, a pair in doubles — so a
     partnership gets one bar and a partner change starts another. */
  const named = new Map();
  for (const y of years) {
    const c = new Map();
    for (const t of byYear.get(y) || []) {
      const id = titleWinnerKey(t);
      if (!id) continue;
      if (!named.has(id)) named.set(id, winnerOf(players, titleWinnerIds(t)));
      c.set(id, (c.get(id) || 0) + 1);
      everyone.add(id);
    }
    perYear.set(y, c);
  }

  const out = [];
  for (const id of everyone) {
    const runs = [];
    let open = null;
    for (const y of years) {
      const n = perYear.get(y).get(id) || 0;
      if (n < bar) { open = null; continue; }
      if (!open) { open = { from: y, to: y, years: [], total: 0, peak: 0 }; runs.push(open); }
      open.to = y;
      open.years.push({ year: y, n });
      open.total += n;
      open.peak = Math.max(open.peak, n);
    }
    if (!runs.length) continue;
    out.push({
      id,
      who: named.get(id) || null,
      first: runs[0].from,
      // The longest single run, which is what the eye actually reads off the
      // band and so the right tie-break between two players who opened together.
      span: Math.max(...runs.map(r => r.to - r.from + 1)),
      best: runs.reduce((n, r) => n + r.total, 0),
      runs,
    });
  }

  return out.sort((a, b) => a.first - b.first || b.span - a.span || b.best - a.best
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * Which row of the band each player's bars go in.
 *
 * ⚠️ Lanes are **packed, not one per player**. A lane per player is nine rows
 * for men's singles at 3+ and fifteen for women's, most of them empty for most
 * of the chart, and the succession — which is the whole claim — gets lost in the
 * white space. Packing puts LIN Dan's era and Kento MOMOTA's in the same row
 * because they never overlap, and leaves the vertical axis meaning only "these
 * two did overlap", which is exactly what it should mean.
 *
 * A player keeps **one** lane for all of their runs, so VIKTOR Axelsen's 2017
 * and his 2021–23 read as the same man twice rather than as two people.
 *
 * Greedy, in the order `pyramidReigns` returns — first season first — so the
 * band fills from the top left and the oldest era is the top line.
 */
export function reignLanes(reigns) {
  const taken = [];
  return (reigns || []).map(p => {
    const hits = lane => (p.runs || []).some(r =>
      (taken[lane] || []).some(o => r.from <= o.to && o.from <= r.to));
    let lane = 0;
    while (hits(lane)) lane++;
    taken[lane] = (taken[lane] || []).concat(p.runs || []);
    return { ...p, lane };
  });
}


/* ============================ the domination score ============================

   The second reading of the same board. The pyramid says *who won what*; this
   says *how much of it*, as a score out of 100 per player per season.

   100 is the whole season: every title on the board that year, and nobody else
   with one. It is a percentage underneath and deliberately not called one —
   "75% of 2022" invites "per cent of what?" every single time it is read, and a
   score out of 100 carries its own scale.

   ⚠️ **Weighted, always.** Counting titles and treating them alike was the other
   reading and it is gone: it makes an Olympic year look like a Super 750 year,
   which is the one thing this project's whole ladder exists to deny. There is no
   toggle, because a toggle would be offering a reading we do not believe.

   ⚠️ **The weights are `honourRung`'s**, the ladder the photographs on the board
   are already sized by, so nothing here invents a second ranking. What it does
   choose is the *step*: the squares step by √φ on the side, which steps their
   area by φ, and this steps by **φ per rung** — the area, because area is what
   the eye actually compares on the pyramid.

   ⚠️ Settled by measurement, not by taste. On the gentler √φ ladder LEE Chong
   Wei finishes 83 points of accumulated score clear of LIN Dan (313 to 230); on
   φ they finish level (285 to 276), which is the reading the eye already has —
   LCW won more of them, LIN Dan won the big ones. The half-step variant, where
   an Olympic gold is √φ above a world title rather than a full rung, was built
   and dropped: it changes nothing in three years out of four, and in the fourth
   it moves Beijing from 41 to 37, which is not worth a second ladder to explain.
   ==================================================================== */

/** Super 750 is the unit: the lowest rung the whole top of the game enters. */
const SCORE_BASE = honourRung(24);

/**
 * What one title is worth, in Super 750s.
 *
 * Olympics 6.854 · Worlds 5.388 · Continental Games 4.236 · Continental Champs
 * 3.330 · Tour Finals 2.058 · Super 1000 1.618 · Super 750 1. Seven Super 750s
 * to an Olympic gold, which is about the trade anybody who has watched the sport
 * would make.
 *
 * ⚠️ `/ 2` for the same reason `honourScale` has it: the rungs are half steps.
 * The two divisions have to agree or area stops being proportional to weight,
 * which is the one invariant tying the board's sizes to its arithmetic — and a
 * test asserts it rather than a comment asking for it.
 */
export function titleWeight(tier) {
  return Math.pow(PHI, (SCORE_BASE - honourRung(tier)) / 2);
}

/** The tiers the board holds, best first — for saying the ladder out loud. */
export const SCORE_TIERS = ['OLY', 20, 'GAMES', 11, 22, 23, 24];

/**
 * Every player's season-by-season share of what there was to win.
 *
 * ⚠️ A player has a point only in the seasons they **won something**. There is
 * no column in this data saying who *entered*, so "0 in 2013" and "not on the
 * tour in 2013" cannot be told apart — and a line drawn along zero would be
 * asserting the first while knowing only the second. It is the caller's job to
 * break its runs at the gaps; `pts` is sparse, and says so by being sparse.
 *
 * @param {object} file  a `data/winners-*.json`
 * @returns {{years, seasons, people}} `seasons` carry the whole season's mass so
 *   a hover can show the fraction it was made of; `people` are sorted by the
 *   season a career opens, which is the order the era bands already use.
 */
export function dominationSeasons(file, opts = {}) {
  const { years, byYear } = winnersSeasons(file);
  const players = (file && file.players) || {};
  const now = opts.now || new Date().getUTCFullYear();
  const plannedAll = (file && file.planned) || {};
  /* ⚠️ **Two passes, because a pandemic season is weighed against the others.**
     What a full season of the era is worth cannot be known until every season
     has been counted, so the first pass is what each one actually held and the
     second is what to divide by. */
  const rows = years.map(year => {
    const list = byYear.get(year) || [];
    const played = list.reduce((n, t) => n + titleWeight(t.tier), 0);
    /* ⚠️⚠️ **The season being played is weighed against the whole year**, not
       against the part of it that has happened. A share of what has been played
       so far makes the first winner of January a 100, and in September 2026 it
       inflated every score on the board by half again — eight of the twelve
       played, 13.71 of 19.33 by weight. Against the *planned* year the
       numerator only grows and the denominator stands still, so the number is a
       **lower bound** on what the season will finish at: it cannot overstate
       anybody, and a peak, being a maximum, cannot be dragged down by it.

       ⚠️ **Finished seasons keep what was actually played.** 2020's denominator
       is the three titles that happened, not the nine still on the calendar when
       it was abandoned — 2021 was planned at fifteen and played ten. Weighing a
       cancelled season against its plan would rank everybody as having failed to
       win events that never took place.

       ⚠️ `Math.max`, so a calendar that has gone stale — an event added since the
       last harvest — cannot put a score above 100. */
    const ongoing = year >= now;
    const plan = plannedAll[year];
    const forecast = ongoing && Array.isArray(plan) && plan.length > 0;
    const plannedMass = forecast
      ? plan.reduce((n, t) => n + titleWeight(plannedTier(t)), 0) : 0;
    const mass = forecast ? Math.max(played, plannedMass) : played;
    const by = new Map();
    for (const t of list) {
      // The competitor, which is a pair in the doubles draws. See `winnerOf`.
      const id = titleWinnerKey(t);
      if (!id) continue;
      const cur = by.get(id) || { n: 0, w: 0, titles: [] };
      cur.n += 1;
      cur.w += titleWeight(t.tier);
      cur.titles.push(t);
      by.set(id, cur);
    }
    return { year, total: list.length, mass, by, titles: list, ongoing, forecast, plan };
  });

  /* ---- pass two: what a season that was cut short is weighed against ---- */
  const seasons = rows.map(r => {
    /* ⚠️ **Never smaller than what was played.** 2021 held more than a normal
       season — the Olympics, the Worlds and two World Tour Finals, 23.80 against
       19.33 — and substituting the normal figure there would *raise* every 2021
       score, which is the opposite of what this option is for. `full` can only
       ever make a denominator bigger. */
    const norm = isCovidSeason(r.year) && !r.ongoing
      ? normalSeason(rows, r.year) : null;
    const grown = norm && norm.mass > r.mass ? norm : null;
    const plan = r.plan;
    return {
      year: r.year, total: r.total, by: r.by, titles: r.titles,
      mass: grown ? grown.mass : r.mass,
      /* What the strip under the axis draws, and what the hover says: how many
         have been played, and — where the denominator is bigger than that — how
         many the season is being weighed against. One rule for both reasons a
         season can be short of its own denominator: it is still being played,
         or it was cut short and is being read as if it had not been. */
      played: r.total,
      planned: grown ? Math.max(Math.round(grown.count), r.total)
        : r.forecast ? Math.max(plan.length, r.total) : r.total,
      ongoing: r.ongoing, forecast: r.forecast,
      // Whether this season's denominator is a whole year it did not hold.
      whole: !!grown,
    };
  });

  const people = new Map();
  for (const s of seasons) {
    for (const [id, got] of s.by) {
      if (!people.has(id)) {
        /* Named from the first title this competitor won, so a pair is called
           one thing all the way across the chart — see `winnerRegistry`. */
        people.set(id, { id, who: winnerOf(players, titleWinnerIds(got.titles[0])), pts: [] });
      }
      people.get(id).pts.push({
        year: s.year,
        score: s.mass ? got.w / s.mass : 0,
        weight: got.w, of: s.mass,
        /* ⚠️ `planned`, not `total`. For a finished season they are the same
           number; for the one being played, the weight below is out of the
           whole year and a count out of what has been played so far would have
           the hover saying "2 of 8" beside "3.24 of 19.33". Two denominators in
           one sentence is a sentence nobody can read. */
        n: got.n, played: s.planned,
        titles: got.titles,
      });
    }
  }

  const list = [...people.values()];
  for (const p of list) p.peak = Math.max(...p.pts.map(pt => pt.score));
  list.sort((a, b) => (a.pts[0].year - b.pts[0].year)
    || (a.who.n < b.who.n ? -1 : a.who.n > b.who.n ? 1 : 0));
  return { years, seasons, people: list };
}



/* ---- the pandemic seasons ----

   ⚠⚠ **What matters is who was in the draw, not where it was held.** A
   domination score is a *share*, so it is not the calendar that flatters a
   winner — it is a thinner field. If a third of the best players are not on the
   tour, everybody else's share of the season is larger than it would have been,
   and they did nothing to earn the difference. So the question is participation.

   Distinct players in the opening rounds of every event on this board, and how
   many of them were Chinese — counted from `day-matches`, which lists the field
   rather than the result:

     2018  12.3%      2022   9.9%
     2019  14.7%      2023  13.3%
     2020  see below  2024  14.1%
     2021   2.3%      2025  12.6%

   **2021 is the season that a count of titles cannot see.** It held ten of these
   titles, the same as 2018 and 2019, and it ran almost entirely without China:
   **eight of its eleven events had literally nobody** — both Thailand Opens, the
   All England, the French, both Indonesia events, and both World Tour Finals.
   Only the Olympics (14), the Denmark Open (18) and the Worlds (17) had any at
   all. 2.3% against a baseline of 12–15.

   **2020 is split down the middle by the shutdown.** It held three titles. The
   All England on 11 March was 16.1% Chinese — an ordinary field, played days
   before everything stopped. The Denmark Open in October had **none**, and
   neither did the Finals, which were played in January 2021.

   **2022 is the weakest case of the three and is included on a judgement.**
   China was present at every single event and reduced rather than absent — 9.9%
   against a 12–15 baseline, about three quarters of normal. What it also has is
   a calendar cut to eight events from twelve, the Asian swing gone bar
   Indonesia, Malaysia and Japan, and the World Tour Finals moved out of
   Guangzhou. Take the chip off and it is counted; that is what the chip is for.

   ⚠️ **2018 and 2019 also hold ten titles and are deliberately not here.** That
   is the World Tour restructure — a change to how many events sit on these five
   rungs, not to whether the season was played — and their fields are normal.
   Counting titles cannot tell the two apart, which is the whole reason this set
   is written down rather than derived.

   ⚠️ An earlier version of this note argued from **which countries hosted**:
   no Chinese event in 2020, 2021 or 2022, both back in 2023. That is true and it
   is the wrong test. Hosting is not competing — 2022 hosted nothing and had a
   Chinese contingent at all eight of its tournaments, while 2021's Thailand
   Opens were held in Bangkok with none. The measure had to be the field. */
export const COVID_SEASONS = new Set([2020, 2021, 2022]);

/** True if a season was played under the pandemic. See `COVID_SEASONS`. */
export function isCovidSeason(year) {
  return COVID_SEASONS.has(Number(year));
}

/* ---- what to divide a pandemic season by ----

   ⚠️⚠️ **The same denominator as every other season, and there is no toggle.**
   A domination score is a share, and 2020's share is monstrous for an
   arithmetical reason before it is a competitive one: three titles were played,
   so one of them is a third of the year. These seasons are weighed against
   **what a full season of the era was worth** — the same figure 2023 and 2025
   are weighed against — so a season that was cut short reads as the fraction of
   a year it actually was. Viktor AXELSEN's 2020 falls to about a quarter of what
   it reads against its own three titles, and his career total lands on 269.

   ⚠️ **The thin field is left in the record deliberately, and that is the
   argument for this and against dropping the seasons.** Fewer Chinese players
   entered, so fewer Chinese players won, so their scores are lower and other
   people's are higher — and that *is* what happened. What the full-season
   denominator removes is the arithmetical distortion, not the sporting one: a
   player who won one of 2020's three titles cannot bank more than one title's
   worth of a whole year, because the rest of the year was never played and
   nobody won it. The seasons are marked on the chart — a faint column, the word
   "Covid", an asterisk on the year — so a reader knows not to read them as
   ordinary, and then the reader does the judging.

   ⚠️ **Only ever upward.** See `dominationSeasons`. 2021 held *more* than a
   normal season by weight — an Olympics, a Worlds and two World Tour Finals,
   23.80 against 19.33 — and substituting the normal figure there would *raise*
   every 2021 score, which is the opposite of the point.

   ⚠️⚠️ **2021 is therefore untouched by this, and it is the season with the
   thinnest field of the three.** 2.3% Chinese participation, eight of its eleven
   events with literally nobody in the draw. This is a *calendar* correction and
   it cannot see a field: anybody whose peak is a 2021 peak — Viktor AXELSEN's is
   — is getting no adjustment at all. Known, accepted, and the reason the
   pandemic marks on the chart are not decoration.

   ⚠️ **Two other readings were built, measured and removed** on 5 September
   2026, in a chip row beside the ranking. `aside` dropped the seasons
   altogether: it answers "who dominated when the game was itself", but it
   discards titles that were genuinely won, from everybody — ZHENG / HUANG lost
   59 points of mixed-doubles total to it, and they are Chinese, so the seasons
   it removed are the ones their own federation's absence defined. `played` left
   them as a share of their own three titles, which is the distortion this exists
   to fix. Neither is a reading this project believes, and a toggle offering a
   reading we do not believe is the thing the weighted-versus-counted note above
   already refuses to ship. The measurements are kept in HANDOVER 3.4u rather
   than in code nobody runs. */

/** The upper median, which is `thinSeasons`' convention — see it for why. */
function midOf(xs) {
  const s = xs.slice().sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
}

/**
 * What a full season of one season's own era held, and was worth.
 *
 * ⚠️ **The era matters and the boundary is `SS_LAST_SEASON`.** A Superseries
 * season carried thirteen to fifteen of these titles and a World Tour season ten
 * to twelve, so a single figure for the whole file would weigh 2020 against a
 * calendar that had not existed for three years. Nothing here is hard-coded: the
 * figure is read off the seasons the file holds.
 *
 * ⚠️ The pandemic seasons and the season being played are **kept out of the
 * pool**, because both of them are the thing being measured against it.
 *
 * @param {Array} seasons  season rows carrying `year`, `mass`, `total`, `ongoing`
 * @returns {{mass:number,count:number}|null}  null if there is nothing to compare
 */
export function normalSeason(seasons, year) {
  const modern = y => Number(y) > SS_LAST_SEASON;
  const pool = (seasons || []).filter(s => modern(s.year) === modern(year)
    && !isCovidSeason(s.year) && !s.ongoing && s.total > 0);
  if (!pool.length) return null;
  return { mass: midOf(pool.map(s => s.mass)), count: midOf(pool.map(s => s.total)) };
}

/* ---- the dominators, ranked ----

   The chart says who dominated *and when*. These say who dominated, full stop,
   and there is more than one honest answer.
   ==================================================================== */

/** The three orderings, and nothing else is offered — see `dominationRanking`. */
export const RANK_MODES = [
  { key: 'total', label: 'Total', of: 'every season added up' },
  { key: 'peak', label: 'Peak', of: 'the best single season' },
  /* ⚠️ **The one that ranks seasons rather than careers**, and so the one where
     a competitor can appear twice. See `seasonRanking`. */
  { key: 'season', label: 'Best seasons', of: 'every season on its own' },
];
export const RANK_DEFAULT = 'total';

/** Whether a mode ranks seasons rather than careers, which changes the row. */
export const ranksSeasons = mode => rankMode(mode).key === 'season';

export function rankMode(key) {
  return RANK_MODES.find(m => m.key === key) || RANK_MODES[0];
}

/**
 * Every competitor on a board, ranked.
 *
 * **Total** is every season's share added up. It rewards staying there: LEE
 * Chong Wei never took 44 of a season and took some of twelve of them, which is
 * a claim about a career that no single season can make.
 *
 * **Peak** is the best single season. It rewards the year nobody else got a
 * look in: KIM / SEO took 76 of 2024 and appear in two seasons, so they are
 * first on peak and eighth on total.
 *
 * ⚠️ **And there is deliberately no mean.** It is the obvious third column and
 * it would be a lie, because this data says who *won*, not who *entered*: a
 * competitor has a point only in the seasons they won something, so the seasons
 * they played and won nothing are missing from the divisor rather than sitting
 * in it as zeroes. A player with one good season and nothing else would come out
 * ahead of a fifteen-year career, and the number would be describing the gap in
 * the data rather than the players. The same fact is why the chart's lines break
 * at a gap instead of running along the bottom.
 *
 * ⚠️ Both numbers are the score's own, added up nowhere else. `total` is a sum
 * of shares, so it is out of a hundred *per season* and reads as "he took two
 * and three quarter seasons' worth" — which is why it is printed with no
 * denominator and never as a percentage.
 *
 * ⚠️ **`skip` leaves seasons out of the arithmetic, not out of the board.**
 * It exists for the pandemic seasons — see `COVID_SEASONS` — where a share of
 * a three-tournament calendar is not the same quantity as a share of a
 * fifteen-tournament one, however honestly it was won. The chart above still
 * draws them, because they happened; these numbers are a *ranking of careers*
 * and that is a different question.
 *
 * ⚠️ A competitor whose every season is left out is **dropped**, not shown at
 * zero. A row saying somebody dominated nothing is worse than no row: they did
 * win, in a season this ranking cannot weigh.
 *
 * @param {object} model  a `dominationSeasons` result
 * @param {string} mode  'total' or 'peak' — 'season' is handed to
 *   `seasonRanking`, whose rows are seasons and have a different shape
 * ⚠⚠ **The season in progress counts only when it has a whole-year
 * denominator.** With one — `dominationSeasons` marks the season `forecast` —
 * a part-played year is a *lower bound*: the numerator grows, the denominator
 * stands still, so it can never overstate a total and can never lower a peak,
 * which is a maximum. Without one it is a share of however much has been played,
 * and in January that is one tournament and a score of 100, so it is left out.
 * The judgement lives in `dominationSeasons`, which is the only place that knows
 * what a season's denominator is.
 *
 * @returns {Array} the people, ordered, each with `total`, `peak`, `peakYear`,
 *   `seasons`, and `rank` — which is **shared on a tie**, so two equal careers
 *   are not put in an order the numbers do not support.
 */
/**
 * Every *season* anybody won something in, ranked, best first.
 *
 * ⚠️⚠️ **The ranked thing is a season, not a career, and that is the whole
 * point.** `peak` asks "who reached the highest" and answers once per
 * competitor; a career's second-best season is invisible there however good it
 * was. Kento MOMOTA took **78.3 of 2019 and 53.0 of 2018** — first and fifth of
 * every men's singles season on this board — and the peak table can only say
 * the first of those. A career that burned that brightly for two years and then
 * stopped is exactly the shape this table exists to show.
 *
 * ⚠️ **It is not a better `peak`, it is a different question**, and it is
 * offered alongside rather than instead. Measured over the board: the top
 * fifteen men's singles seasons are held by **six** people — AXELSEN has four
 * of them and LIN Dan four — and KIDAMBI Srikanth, tenth on peak, is
 * twenty-eighth here. That is not a flaw to be corrected. A list of the best
 * seasons *should* be crowded by the people who had the best seasons; it simply
 * stops being a ranking of competitors while it does, which is why the ranking
 * of competitors is still there on the other two chips.
 *
 * ⚠️ The columns change with it. A career total and a career peak are the same
 * number on both of MOMOTA's rows, so printing them beside a single season
 * would be repeating a fact about somebody else's question. What a season row
 * owes the reader is the year, the share, and what that share was made of.
 *
 * @param {object} model  a `dominationSeasons` result
 * @returns {Array} one row per competitor-season, each with `id`, `who`,
 *   `year`, `score`, `n`, `played`, the career's `total`/`seasons` for the
 *   hover, and `rank` — **shared on a tie**, as in `dominationRanking`.
 */
export function seasonRanking(model) {
  const bare = new Set(((model && model.seasons) || [])
    .filter(s => s.ongoing && !s.forecast).map(s => Number(s.year)));

  const rows = [];
  for (const p of (model && model.people) || []) {
    /* The career's own figures, computed over the same seasons the other two
       modes count, so a hover here and a row there cannot disagree. */
    const pts = p.pts.filter(pt => !bare.has(Number(pt.year)));
    if (!pts.length) continue;
    const total = pts.reduce((n, pt) => n + pt.score, 0);
    for (const pt of pts) {
      rows.push({
        id: p.id, who: p.who, colour: p.colour || '',
        year: pt.year, score: pt.score, n: pt.n, played: pt.played,
        // Carried for the hover, which is where the career went when the
        // columns became a season's.
        total, seasons: pts.length,
      });
    }
  }

  /* The year breaks a tie, oldest first, and the name breaks that — so the
     order is fixed by the data rather than by the order the file was read in.
     Two seasons that tie are still given the same rank. */
  rows.sort((a, b) => b.score - a.score || a.year - b.year
    || (a.who.n < b.who.n ? -1 : a.who.n > b.who.n ? 1 : 0));
  let rank = 0, seen = null;
  rows.forEach((r, i) => {
    if (seen === null || r.score !== seen) { rank = i + 1; seen = r.score; }
    r.rank = rank;
  });
  return rows;
}

export function dominationRanking(model, mode) {
  /* ⚠️ Dispatched here rather than at the call site, so a caller cannot ask for
     'season' and get a career ranking sorted on a field that does not exist —
     which is silently `undefined` and therefore silently the file's own order. */
  if (ranksSeasons(mode)) return seasonRanking(model);

  const key = rankMode(mode).key;
  /* ⚠️ The **only** reason a season is left out, now that the pandemic ones are
     weighed rather than dropped: a year still being played that has no calendar
     to weigh it against, which would otherwise be a share of however much has
     happened so far. There used to be a `skip` set here as well, for the
     removed `aside` reading. */
  const bare = new Set(((model && model.seasons) || [])
    .filter(s => s.ongoing && !s.forecast).map(s => Number(s.year)));
  const out = year => bare.has(Number(year));
  const rows = ((model && model.people) || []).map(p => {
    const pts = p.pts.filter(pt => !out(pt.year));
    if (!pts.length) return null;
    const best = pts.reduce((a, b) => (b.score > a.score ? b : a), pts[0]);
    return {
      id: p.id, who: p.who, colour: p.colour || '',
      total: pts.reduce((n, pt) => n + pt.score, 0),
      /* Recomputed rather than taken from `p.peak`, which is the peak over
         *every* season the competitor won in. With a season left out the two are
         different numbers and the table must show the one it ranked on. */
      peak: Math.max(...pts.map(pt => pt.score)),
      peakYear: best ? best.year : null,
      /* ⚠️ The peak season's **own** numbers, because a career total is the
         wrong fact next to a peak. "8 of 12" is what a peak of 76 actually
         means, and the count of everything they ever won says nothing about
         the season being ranked. */
      peakTitles: best ? best.n : 0,
      peakPlayed: best ? best.played : 0,
      seasons: pts.length,
      titles: pts.reduce((n, pt) => n + pt.n, 0),
      first: pts[0].year,
      last: pts[pts.length - 1].year,
    };
  }).filter(Boolean);
  /* ⚠️ The *other* number breaks a tie, and the name breaks that — so the order
     is fixed by the data rather than by whatever order the seasons happened to
     be read in. Two careers that tie on both are still given the same rank. */
  const other = key === 'total' ? 'peak' : 'total';
  rows.sort((a, b) => b[key] - a[key] || b[other] - a[other]
    || (a.who.n < b.who.n ? -1 : a.who.n > b.who.n ? 1 : 0));
  let rank = 0, seen = null;
  rows.forEach((r, i) => {
    if (seen === null || r[key] !== seen) { rank = i + 1; seen = r[key]; }
    r.rank = rank;
  });
  return rows;
}

/**
 * The seasons with a hole in them, relative to the seasons around them.
 *
 * ⚠️ Not a fixed count. The calendar has held fifteen of these titles and it has
 * held eight, so "fewer than six" means one thing in 2013 and another in 2022.
 * Two thirds of the median is the line, and it catches exactly the seasons
 * anybody would name: 2020 (three titles — the tour stopped in March), 2022 (the
 * Asian swing still cancelled) and whichever season is being played now.
 */
export function thinSeasons(seasons) {
  const sizes = (seasons || []).map(s => s.total).filter(n => n > 0).sort((a, b) => a - b);
  if (!sizes.length) return { set: new Set(), median: 0, max: 0 };
  const median = sizes[Math.floor(sizes.length / 2)];
  return {
    median, max: sizes[sizes.length - 1],
    set: new Set(seasons.filter(s => s.total > 0 && s.total < median * (2 / 3))
      .map(s => s.year)),
  };
}

/**
 * Why a season should not be read at face value, where that is a fact rather
 * than an inference.
 *
 * ⚠️ The pandemic set is named rather than guessed from a count — see
 * `COVID_SEASONS` for the evidence, and for why 2021 belongs to it and 2018
 * does not, though both held ten of these titles.
 */
export function shortSeasonWhy(year, now) {
  if (year >= (now || new Date().getUTCFullYear())) return 'ongoing';
  return isCovidSeason(year) ? 'Covid' : '';
}

/* The clutter bar's steps. A slider rather than a row of chips because it is a
   dial with no meaningful stops on it — 20 is not a category. */
export const SCORE_FLOOR_MAX = 60;
export const SCORE_FLOOR_STEP = 5;

/**
 * The highest bar that still shows **whoever led each season**.
 *
 * Forty-four careers on one chart is a scribble, so the default hides most of
 * them — but it must not hide the person who actually dominated a year. So: take
 * every finished season, find who led it, note that player's best year anywhere,
 * and put the bar as high as it will go without dropping one of them.
 *
 * ⚠️⚠️ This asked the wrong question until 5 Sep 2026: *"is anybody on screen in
 * every season"*, which any visible player satisfies by winning one thing. The
 * women's bar came out at 35 on a rule meant to hold the leaders, and CHEN Yu
 * Fei — who led 2019 and scored 33 in 2023 — was not drawn at all.
 *
 * ⚠️ And it is the leader's **peak**, not their score that season: the bar
 * filters on a career's best year, so what has to clear it is the number the
 * filter will actually read. Asking the wrong one of those two is the other half
 * of the same bug.
 *
 * ⚠️ Covering the top **two** of each season was the candidate that looked safer,
 * and it collapses: some season's runner-up is always somebody whose whole career
 * peaks at 10, so the bar falls to 10 and twenty-three lines come back. Measured
 * on both draws, not guessed.
 *
 * ⚠️ The season being played is left out. In January it is one tournament and one
 * winner; a part-played season cannot say who led it, so it is not asked. Without
 * this the bar collapses every New Year.
 */
export function bestScoreFloor(model, now) {
  const year = now || new Date().getUTCFullYear();
  const need = [];
  for (const s of (model && model.seasons) || []) {
    if (!s.total || s.year >= year) continue;
    let lead = null;
    for (const p of model.people) {
      const pt = p.pts.find(q => q.year === s.year);
      if (pt && (!lead || pt.score > lead.score)) lead = { score: pt.score, peak: p.peak };
    }
    if (lead) need.push(lead.peak);
  }
  if (!need.length) return 0;
  const lowest = Math.min(...need) * 100;
  let out = 0;
  for (let f = 0; f <= SCORE_FLOOR_MAX; f += SCORE_FLOOR_STEP) {
    if (f <= lowest + 1e-9) out = f; else break;
  }
  return out;
}

/** The draws present on a day, in the usual MS/WS/MD/WD/XD order. */
const DRAW_ORDER = ['MS', 'WS', 'MD', 'WD', 'XD'];
export function drawsPresent(matches) {
  const seen = new Set((matches || []).map(m => m.draw).filter(Boolean));
  const known = DRAW_ORDER.filter(d => seen.has(d));
  const rest = [...seen].filter(d => !DRAW_ORDER.includes(d)).sort();
  return [...known, ...rest];
}


/* ======================== one season's podiums ========================

   The pyramid says who took the great titles of twenty seasons. This says who
   stood on the podium of **one**: a column per tournament in the order they
   were played, and three rows — the champion, the runner-up, and the two who
   lost in the semi-finals.

   ⚠️ **A different file, and one per season** — `tools/harvest-podiums.mjs`
   writes `data/podium-<year>.json`. Four competitors an event against the
   pyramid's one, and Super 500 and above rather than Super 750, so a single
   file spanning twenty seasons would be megabytes fetched to draw one year of
   it. The view shows one season at a time, so the file is one season.

   ⚠️ Super 500 costs nothing before 2018 and that is not an accident of the
   harvest: four old tiers became five and Super 500 is the one nothing maps to
   (see `mappedTier`), so the floor lands on exactly the pyramid's own set in
   the Superseries era.

   ⚠️ **Super 300 is the floor below that, and it is a chip rather than a
   widening.** It was collected in November 2026, with `--add 26`, because the
   ledger's famous eleven-title season is an eleventh title at this tier and the
   board could only ever read 10. Unlike Super 500 it does *not* cost nothing
   before 2018: Grand Prix Gold maps onto it (`mappedTier`), so the Superseries
   seasons gain about thirteen columns each — which is exactly why the chip
   starts off. See `YEAR_GROUPS`.
   ==================================================================== */

/* The chips over the board, and the tiers each governs. One group per chip
   rather than one per tier, because "Olympics" and "World Championships" are a
   single id to BWF and a single question to a reader.

   ⚠️ Continental events are governed by **two** controls and both have to
   admit them: this chip says whether continental titles are drawn at all, and
   the confederation chips say which continents — the same ones the pyramid
   already has, for the same reason. */
/* The first season `tools/harvest-podiums.mjs` collects. The same floor the
   pyramid's harvest has, and for the same reason: `tournament_category_id`
   carries no tier before the Superseries began, so a season before 2007 cannot
   be classified at all. */
export const PODIUM_FIRST = 2007;

export const YEAR_GROUPS = [
  { key: 'major',  label: 'Olympics & Worlds', tiers: ['OLY', 20] },
  { key: 'cont',   label: 'Continental',       tiers: ['GAMES', 11] },
  { key: 'finals', label: 'Tour Finals',       tiers: [22] },
  { key: 's1000',  label: 'Super 1000',        tiers: [23] },
  { key: 's750',   label: 'Super 750',         tiers: [24] },
  { key: 's500',   label: 'Super 500',         tiers: [25] },
  /* ⚠️⚠️ **The one chip that starts off.** It is here because the ledger's most
     quoted number lives on this tier and nowhere else: eleven titles in a
     season, which Kento MOMOTA set in 2019 and An Se Young and KIM Won Ho /
     SEO Seung Jae matched in 2025, and all three elevenths are Super 300s. A
     board that cannot show them answers a reader's own count with 10 and gives
     no way to find the missing one.

     ⚠️ And it starts off because the board is a *drawing*. Super 300 is eleven
     or twelve more columns in a modern season and thirteen in a Superseries
     one — between a half and a full season's width again — and every square
     shrinks to fit. The floor was set at Super 500 for that reason and it is
     still the right default; what was wrong was that there was no way past it.
     So: off, one press away, and the press is in the link. */
  { key: 's300',   label: 'Super 300',         tiers: [26], off: true },
];

/* ⚠️ **Everything on but one, and not for the reason the pyramid has.** The
   pyramid defaults to Asia and Europe because its score is a *share* and a
   denominator the reader did not choose is a number they cannot trust. Nothing
   here is a share: it is a drawing of what happened, and defaulting a column
   off would hide an African or Pan Am championships that was really played. The
   chips are for narrowing, not for making the total mean something.

   ⚠️ `off` is the exception and it is about **width, not weight** — see the
   `s300` group above. Read off the groups rather than written out, so a chip
   added here cannot be forgotten in two places. */
export const YEAR_GROUP_DEFAULT = YEAR_GROUPS.filter(g => !g.off).map(g => g.key);

/** The chips that start switched off: `s300` today, and nothing else. */
export const YEAR_GROUPS_OFF = YEAR_GROUPS.filter(g => g.off).map(g => g.key);

/** Which chip governs a tier, or null for a tier no chip covers. */
export function yearGroupOf(tier) {
  const g = YEAR_GROUPS.find(r => r.tiers.some(t => String(t) === String(tier)));
  return g ? g.key : null;
}

/**
 * The ids in one podium slot — a lone competitor, or a pair as an array.
 *
 * The same rule `titleWinnerIds` applies to the pyramid's single slot, which now
 * delegates here: a podium has four of them and two copies of this would drift.
 */
export function podiumIds(v) {
  if (v == null) return [];
  return (Array.isArray(v) ? v : [v]).filter(x => x != null).map(String);
}

/** A competitor's key: stable, and the same however BWF ordered the pair. */
export function podiumKey(v) {
  return podiumIds(v).slice().sort().join('+');
}

/* The two single-competitor slots on a podium row. `sf` is a list and is walked
   separately, which is why it is not in here. */
const PODIUM_SLOTS = ['w', 'f'];

/**
 * The loaded files, with every pair listed in one order.
 *
 * ⚠️ The problem `settleWinnerOrder` documents at length — BWF does not list a
 * partnership the same way twice, and a split square drawn in the order the row
 * happens to carry swaps the two faces from one column to the next and reads as
 * two different partnerships. Same rule: the most common order wins and the
 * earliest event breaks a tie.
 *
 * ⚠️ **Settled across the files that are loaded, which is one season or two,
 * not a career.** The pyramid can settle twenty seasons at once because it has
 * them in one file; this cannot, and does not need to — the board shows a single
 * year, so consistency *within the view* is the whole of what the reader can
 * see. Stepping from 2019 to 2020 could in principle flip a pair whose order
 * BWF is itself inconsistent about. Nothing is wrong about who won either way.
 */
export function settlePodiumOrder(files) {
  const list = (files || []).filter(Boolean);
  const tally = new Map();
  const firstSeen = [];
  const eachPair = (fn) => {
    for (const file of list) {
      for (const e of file.events || []) {
        for (const row of Object.values(e.draws || {})) {
          for (const slot of PODIUM_SLOTS) fn(row, slot, e);
          for (let i = 0; i < ((row.sf || []).length); i++) fn(row.sf, i, e);
        }
      }
    }
  };
  eachPair((holder, at, e) => {
    const ids = podiumIds(holder[at]);
    if (ids.length < 2) return;
    const key = podiumKey(holder[at]);
    const order = ids.join('+');
    if (!tally.has(key)) tally.set(key, new Map());
    const seen = tally.get(key);
    seen.set(order, (seen.get(order) || 0) + 1);
    firstSeen.push({ key, order, date: String(e.date || '') });
  });
  if (!firstSeen.length) return list;

  firstSeen.sort((a, b) => a.date.localeCompare(b.date));
  const first = new Map();
  for (const t of firstSeen) if (!first.has(t.key)) first.set(t.key, t.order);

  const settled = new Map();
  for (const [key, seen] of tally) {
    /* ⚠️ Strictly greater, so a tie is detected rather than resolved by
       whichever order the iteration happened to reach last. */
    let best = null, most = -1;
    for (const [order, n] of seen) if (n > most) { best = order; most = n; }
    const tied = [...seen.values()].filter(n => n === most).length > 1;
    settled.set(key, (tied ? first.get(key) : best).split('+'));
  }

  /* ⚠️ The *original* values, reordered — not the ids rebuilt with `Number`.
     The same reason `settleWinnerOrder` gives: the file should keep saying what
     BWF said, and an id that was ever not a number would become `NaN`. */
  const fix = v => {
    const ids = podiumIds(v);
    if (ids.length < 2) return v;
    const order = settled.get(podiumKey(v));
    if (!order || order.join('+') === ids.join('+')) return v;
    const byId = new Map(v.map(x => [String(x), x]));
    return order.map(id => byId.get(id));
  };
  return list.map(file => ({
    ...file,
    events: (file.events || []).map(e => ({
      ...e,
      draws: Object.fromEntries(Object.entries(e.draws || {}).map(([code, row]) => [code, {
        ...row,
        w: fix(row.w),
        f: fix(row.f),
        ...(row.sf ? { sf: row.sf.map(fix) } : {}),
      }])),
    })),
  }));
}

/**
 * What a column's header says about the tournament's level.
 *
 * `kind` is what to draw it with: the Olympic rings, the world championship cup,
 * a bare Super number, or a word for everything whose name is not a number —
 * the Tour Finals, a continental championships, and the whole Superseries era,
 * where there is no number to draw because BWF never gave those tiers one.
 *
 * `weight` is `LEVEL`'s own, which is what the badge is sized by: it is the one
 * channel left for the level, because the face sizes are spoken for by the
 * placement and must mean the same thing in every column.
 */
export function tierBadge(tier, year) {
  const t = String(tier);
  const weight = (LEVEL[tier] || {}).weight != null ? LEVEL[tier].weight : 1;
  if (t === 'OLY') return { kind: 'rings', text: 'Olympics', weight: 1 };
  if (t === '20') return { kind: 'cup', text: 'World Championships', weight: 1 };
  /* ⚠️ `pyramidLabel`, not `levelLabel`: a title is named for what it *was* in
     the season it was won — "Superseries Premier" in 2013, "Super 1000" in
     2023 — which is the point the pyramid makes in a note and this makes in
     every column header. */
  const label = pyramidLabel(tier, year) || levelLabel(tier);
  const num = /super\s+(\d+)/i.exec(String(label));
  if (num) return { kind: 'number', text: num[1], weight, full: label };
  /* ⚠️ `pyramidAbbr`, not `levelAbbr` — see the note on it. A word badge that
     disagreed with its own tooltip is exactly what the season-blind version
     drew. */
  return { kind: 'word', text: pyramidAbbr(tier, year) || label, weight, full: label };
}

/**
 * One season as columns: a tournament each, in the order they were played.
 *
 * @param {object[]} files  parsed `data/podium-*.json`, normally the chosen
 *   season's and the one after it — see the note on the Tour Finals below
 * @param {number} year  the season to draw
 * @param {string} kind  'MS' | 'WS' | 'MD' | 'WD' | 'XD'
 * @param {object} [opts]  `{ groups, confs, today }`
 */
export function podiumSeason(files, year, kind, opts = {}) {
  const groups = opts.groups instanceof Set ? opts.groups : new Set(YEAR_GROUP_DEFAULT);
  const confs = opts.confs instanceof Set ? opts.confs : null;
  const today = opts.today || new Date().toISOString().slice(0, 10);
  const list = settlePodiumOrder(files);

  /* ⚠️⚠️ **The day the files were harvested, because "no result" was telling the
     reader something untrue.** 2.16 settled that an empty column must say which
     kind of empty it is, and gave it two answers: not played yet, or BWF has no
     record. On 2 Nov 2026 the board showed a *third* kind as the second — the
     French Open and the HYLO Open had both finished and both read "BWF has no
     result", when the truth was that `podium-2026.json` was harvested on 20
     October and nobody had re-run it since.

     That third state is knowable, and the file already carried what was needed:
     if the harvest ran on or before a tournament's last day, it cannot have
     seen the final, and the absence of a podium means nothing at all.

     ⚠️ `<=` rather than `<`: a harvest that ran *on* the closing day may have
     run before the final was played. The conservative reading mislabels a
     genuine gap as unharvested now and then, which is the better error — it
     says "we do not know" instead of asserting "there is no result". */
  const harvested = list
    .map(f => String((f && f.generated) || '').slice(0, 10))
    .filter(Boolean)
    .sort()
    .pop() || null;

  const columns = [];
  for (const file of list) {
    const players = file.players || {};
    const filed = Number(file.season);
    for (const e of file.events || []) {
      /* ⚠️⚠️ **The season-ending Finals belongs to the season it concludes, and
         that is why two files are loaded.** COVID pushed the 2020 edition to 27
         January 2021, so it is on the 2021 calendar and in `podium-2021.json`
         while belonging to the 2020 board. The file stays a calendar year — it
         should keep saying what BWF filed — and the selection moves the event,
         which is exactly what `pyramidTitleSeason` already does for the
         pyramid. One extra fetch, and the reader stepping forward a year needs
         that file next anyway. */
      if (pyramidTitleSeason(e, filed) !== year) continue;
      const group = yearGroupOf(e.tier);
      if (!group || !groups.has(group)) continue;
      if (isContinentalTier(e.tier) && confs && !confs.has(titleConf(e))) continue;

      const row = (e.draws || {})[kind];
      /* ⚠️⚠️ **The key is carried on the competitor, not derived from it
         later.** `winnerOf` assembles a competitor out of the file's player
         table and that table holds `{n, c, a, f}` — there is no id in it, so a
         key rebuilt from `who.people` is `[undefined].join('+')`, which is the
         empty string, which is falsy, which silently emptied the ledger
         entirely rather than mis-keying one row. The ids are in hand here and
         nowhere else; this is where the key belongs. */
      const place = v => {
        const ids = podiumIds(v);
        if (!ids.length) return null;
        const who = winnerOf(players, ids);
        return who ? Object.assign(who, { key: podiumKey(v) }) : null;
      };
      /* ⚠️ Five states, and the reader asked for every one of them to say which
         it is. A column with nobody in it is the commonest thing on a board
         drawn in October: the rest of the season has not happened. */
      const state = !row
        ? (e.end >= today ? 'soon'
          : (harvested && harvested <= e.end) ? 'stale' : 'none')
        : (!row.sf || row.sf.length < 2) ? 'part' : 'full';
      columns.push({
        id: String(e.id), name: e.name, tier: e.tier,
        date: e.date, end: e.end,
        badge: tierBadge(e.tier, year),
        conf: titleConf(e),
        /* The asterisk, and what it is for: a Finals drawn a column to the left
           of the year it was played in has to say so. */
        mark: pyramidDisplaced(e, year),
        w: row ? place(row.w) : null,
        f: row ? place(row.f) : null,
        sf: row && row.sf ? row.sf.map(place) : [],
        /* True only where a bronze play-off was actually played, which is what
           makes the two names an order rather than a pair. See the harvest. */
        po: !!(row && row.po),
        state,
      });
    }
  }
  columns.sort((a, b) => String(a.date).localeCompare(String(b.date))
    || String(a.id).localeCompare(String(b.id)));
  /* ⚠️ Returned as well as used, so the page can date the board it is drawing
     rather than leaving the reader to wonder how old it is. */
  return { year, kind, columns, harvested };
}

/**
 * One row per competitor who reached a semi-final, best season first.
 *
 * The answer to the question the board can only imply. Clicking a row is the
 * same pick a click on a face is, so the key is the one the board uses.
 *
 * ⚠️ A pair is one competitor, as it is everywhere else on these pages — one
 * row, not two.
 */
export function podiumLedger(season) {
  const by = new Map();
  /* ⚠️ `who.key` is `podiumSeason`'s, which is `podiumKey`'s — so a row here
     and a face on the board answer to the same pick. That is the whole reason
     the ledger goes under the board rather than beside it. */
  const bump = (who, at) => {
    const key = who && who.key;
    if (!key) return;
    if (!by.has(key)) by.set(key, { key, who, w: 0, f: 0, sf: 0 });
    by.get(key)[at]++;
  };
  for (const c of (season && season.columns) || []) {
    bump(c.w, 'w');
    bump(c.f, 'f');
    for (const s of c.sf || []) bump(s, 'sf');
  }
  const rows = [...by.values()];
  for (const r of rows) {
    r.n = r.w + r.f + r.sf;
    r.best = r.w ? 1 : r.f ? 2 : 3;
  }
  rows.sort((a, b) => b.w - a.w || b.f - a.f || b.sf - a.sf
    || String(a.who.n).localeCompare(String(b.who.n)));
  return rows;
}


/* ======================================================================
   the rating pool — added 21 Oct 2026

   A rating needs *every* match, which is a different question from the one
   `pyramidTier` and `gridGroup` answer. Those two place a tournament on a board
   and return `null` for everything the board does not draw — which is most of
   the calendar: 2024 has 275 events and the pyramid draws 27 of them.

   ⚠️⚠️ **So `null` is the wrong answer here and this returns flags instead.** A
   junior event is not an unclassifiable event, it is a junior event, and the
   harvest has to be able to say so rather than silently drop it. Everything on
   the calendar comes back classified; what to *admit* is the caller's decision.

   ⚠️⚠️ **The tier vocabulary is era-aware because BWF's is.** Four structures,
   and the dates are BWF's own: Level 1—4 to 1987, 1—6 Star to 2006, the
   Superseries ladder 2007—2017, the World Tour from 2018. Measured against
   badmintonranks.com's own published level table (its open `system/
   listRankingLevel`, read 21 Oct 2026), which splits the eras at exactly the
   same four boundaries — independent arrival at the same answer, which is the
   closest thing to confirmation available here.

   ⚠️⚠️ **The calendar's `category` is a display string and it lies about tiers.**
   `PYRAMID_BY_CATEGORY` already records why: "World Superseries Premier" holds
   both the Premier events and the Dubai season-ending Finals, and the 2017
   World Championships is filed under "BWF Events". So the names run first,
   exactly as they do in `gridGroup` and `pyramidTier`, and this reuses those
   two functions' own regexes rather than writing a third copy.

   ⚠️⚠️ **And in 2007 the category does not merely lie, it is absent.** 86 events
   that season carry three labels between them, and 73 of those say
   "International Series" — a bucket holding the BWF World Championships, the
   Pan American and All Africa Championships, team championships and Future
   Series. From 2008 the labels are clean (Grand Prix, Grand Prix Gold,
   International Challenge, Future Series, Continental —). `ELO_TIER_FIRST`
   records that boundary: below it only a *name* is believed, and `lv` comes back
   `'?'` for everything else rather than claiming a tier it cannot know.
   Measured 21 Oct 2026 across 2007—2018.
   ====================================================================== */

/** The season from which the calendar's `category` can be read as a tier. */
export const ELO_TIER_FIRST = 2008;

/**
 * Every level BWF has used, newest structure first, with the span it was used
 * over and a weight for the day a weighted rating wants one.
 *
 * ⚠️ **`weight` is not used by the uniform-weight rating and is here anyway**,
 * because the reader's own plan is to try uniform first and weight later, and a
 * number added now costs nothing while a re-harvest does. `LEVEL`'s weights are
 * the pyramid's drawing weights and are a different scale on purpose — those
 * say how large to draw a square, these say how much a result should move a
 * rating.
 */
export const ELO_LEVELS = {
  OLY:   { label: 'Olympic Games',            weight: 1.00, span: [1992, 9999] },
  WC:    { label: 'World Championships',      weight: 1.00, span: [1977, 9999] },
  WTF:   { label: 'Tour Finals',              weight: 0.95, span: [2007, 9999] },
  S1000: { label: 'Super 1000',               weight: 0.90, span: [2018, 9999] },
  S750:  { label: 'Super 750',                weight: 0.80, span: [2018, 9999] },
  S500:  { label: 'Super 500',                weight: 0.70, span: [2018, 9999] },
  S300:  { label: 'Super 300',                weight: 0.55, span: [2018, 9999] },
  S100:  { label: 'Super 100',                weight: 0.45, span: [2018, 9999] },
  SSP:   { label: 'Superseries Premier',      weight: 0.90, span: [2011, 2017] },
  SS:    { label: 'Superseries',              weight: 0.80, span: [2007, 2017] },
  GPG:   { label: 'Grand Prix Gold',          weight: 0.55, span: [2007, 2017] },
  GP:    { label: 'Grand Prix',               weight: 0.45, span: [2007, 2017] },
  CC:    { label: 'Continental Championships', weight: 0.70, span: [1962, 9999] },
  CG:    { label: 'Continental Games',        weight: 0.70, span: [1962, 9999] },
  IC:    { label: 'International Challenge',  weight: 0.35, span: [1962, 9999] },
  IS:    { label: 'International Series',     weight: 0.25, span: [1962, 9999] },
  FS:    { label: 'Future Series',            weight: 0.15, span: [1962, 9999] },
  '?':   { label: 'unknown tier',             weight: 0.25, span: [1962, 9999] },
};

/* ⚠️ **Para before junior, and junior before everything.** Both tests are on a
   string that also carries the tier, and a Para Badminton World Championships
   would otherwise be classified `WC` and admitted to the senior pool. The
   measured case for the junior ordering is the **Youth Olympic Games**, which
   `isOlympics` already documents at length: matching "olympic" first drew SHI Yu
   Qi's 2014 Youth Olympic gold as a full Olympic title. */
const ELO_PARA = /para[\s-]?badminton|parabadminton|\bpara\b|wheelchair|deaf|abilitysport|paralympic/i;

/* ⚠️ **Not `NOT_SENIOR`**, which bundles five different exclusions into one
   regex because the pyramid only needs to know "not this board". The pool needs
   them apart: a junior match is wanted (in its own flag), a masters match is
   not, and a university match is a third thing again. */
const ELO_JUNIOR = /junior|youth|\bu\d{2}\b|\bunder[\s-]*\d{2}\b|cadet|gymnasiade|\bschools?\b/i;
const ELO_VETERAN = /masters cup|\bveterans?\b|senior championships|\bo\d{2}\b/i;
const ELO_OTHER_POOL = /universit|student|airbadminton|\bclub\b|invitation/i;

/* The category string, once the names have had their turn. Ordered longest
   phrase first where two could both match: "Junior International Challenge"
   must not be read as "International Challenge" with the junior flag lost, so
   the junior flag is set separately and this only has to find the rung. */
const ELO_BY_CATEGORY = [
  [/world tour finals|superseries finals|super series masters/i, 'WTF'],
  [/super[\s ]*1000/i, 'S1000'],
  [/super[\s ]*750/i, 'S750'],
  [/super[\s ]*500/i, 'S500'],
  [/super[\s ]*300/i, 'S300'],
  [/super[\s ]*100/i, 'S100'],
  [/world superseries premier/i, 'SSP'],
  [/world superseries/i, 'SS'],
  [/grand prix gold/i, 'GPG'],
  [/grand prix/i, 'GP'],
  [/continental.*(championships?)/i, 'CC'],
  [/continental.*games|multi[\s-]?sport games/i, 'CG'],
  [/international challenge/i, 'IC'],
  [/international series/i, 'IS'],
  [/future series/i, 'FS'],
];

/**
 * Classify one `vue-grouped-year-tournaments` row for the rating pool.
 *
 * Everything on the calendar is classified; nothing is dropped here. The four
 * flags are what a caller filters on, and `lv` is the rung.
 *
 * @param {{name: string, category: string, start_date: string}} entry
 * @returns {{lv: string, jr: boolean, para: boolean, team: boolean,
 *            vet: boolean, other: boolean}}
 */
export function eloLevel(entry) {
  const name = String((entry && entry.name) || '');
  const cat = String((entry && entry.category) || '');
  const both = name + ' ' + cat;
  const year = Number(String((entry && entry.start_date) || '').slice(0, 4)) || 0;

  const out = {
    lv: '?',
    para: ELO_PARA.test(both),
    jr: ELO_JUNIOR.test(both),
    vet: ELO_VETERAN.test(both),
    other: ELO_OTHER_POOL.test(both),
    /* ⚠️ Both halves, for the reason `TEAM` documents: `category` says so in the
       modern era and does not in 2014, where the Asian Games team competition
       and the individual one differ by one word in the name. */
    team: TEAM.test(name) || /\bteams?\b/i.test(cat),
  };

  /* ⚠️ A veteran event's name often says "senior", which `ELO_JUNIOR` cannot
     match and `ELO_VETERAN` can — but the World *Junior* Championships is not a
     veterans event, so junior wins where both fire. */
  if (out.jr) out.vet = false;

  /* Names first, and only the three that a category has been measured to get
     wrong. Reuses the pyramid's own regexes rather than restating them. */
  if (!out.para) {
    if (!out.jr && isOlympics(name)) { out.lv = 'OLY'; return out; }
    if (FINALS_NAME.test(name)) { out.lv = 'WTF'; return out; }
    if (!out.jr && /\bworld championships?\b/i.test(name)) { out.lv = 'WC'; return out; }
    if (confederationOf(name)) {
      out.lv = isRegionalGames(name) ? 'CG' : (isContinentalChamps(name) ? 'CC' : out.lv);
      if (out.lv !== '?') return out;
    }
  }

  /* ⚠️⚠️ And below 2008 the category is not read at all — see the section
     comment. A 2007 event that no name rule caught stays `'?'`, which is the
     honest answer and is still admitted to the pool: a uniform-weight rating
     does not need the rung, and 2007's calendar holds 86 events of which one is
     junior, two are team and none are para, so there is almost nothing in that
     season a tier would have excluded. */
  if (year && year < ELO_TIER_FIRST) return out;

  for (const [re, lv] of ELO_BY_CATEGORY) if (re.test(cat)) { out.lv = lv; return out; }
  return out;
}

/**
 * Does this event's matches belong in the rating pool?
 *
 * ⚠️ **Para, veteran and university events are out, juniors and team ties are
 * in** — settled with the reader 21 Oct 2026. Juniors are in because the pools
 * are measurably connected: at three 2024 junior events, 79—90% of sampled
 * singles players also played senior events that season or the next, with a
 * median of 17—36 senior matches each, and 94—100% of sampled junior matches had
 * at least one such player on court. Team ties are in because a Thomas Cup
 * match is a real match between two individuals and is the best connector
 * between national pools there is.
 *
 * ⚠️ `onlyAnchored` is the safety valve for the failure the reader named: if a
 * closed junior pool ever does form, its players beat each other and keep their
 * rating while the juniors good enough to enter senior events bleed rating to
 * the seniors — so the worse players end up rated higher. Admitting a junior
 * match only where one side has senior form elsewhere drops exactly the
 * unanchored information. At the rates measured it would discard 0—6% of junior
 * matches, so it is cheap to leave off and cheap to turn on.
 */
export function eloAdmits(flags, { juniors = true, team = true } = {}) {
  if (!flags) return false;
  if (flags.para || flags.vet || flags.other) return false;
  if (flags.jr && !juniors) return false;
  if (flags.team && !team) return false;
  return true;
}

/* ============================ the Finals ============================

   The season-ending Finals is the one view whose subjects are known before
   anybody opens it: eight competitors a discipline, named by the race
   standings. That is what makes it the only page that can be *preloaded* —
   `tools/harvest-finals.mjs` walks all sixty-four careers offline, once a day,
   and writes `data/finals-<season>-<CODE>.json`.

   ⚠️⚠️ **Why not fetch, like every other page.** A career is one
   `vue-player-tournaments` request per year, because nothing says which years a
   player competed in, and the app serialises its requests 320ms apart out of
   respect for an API that rate-limits bursts. Men's doubles is sixteen careers
   of up to twenty seasons: **about 240 requests, or 77 seconds**, before the
   page is whole. Measured against the same walk `app.js` runs for one player.

   ⚠️ **What the file holds is `parseSeason`'s own output**, minus the fields
   that are functions of the others and the ones no view reads. Reviving it here
   gives back the identical shape the Seasons page holds, so `gridGroup`,
   `seasonResults` and `positionInfo` behave the same on both pages instead of
   on two subtly different ideas of what a tournament is.
   ==================================================================== */

/** The field. BWF has never drawn more than eight per discipline. */
export const FINALS_FIELD = 8;

/**
 * At most this many players or pairs per Member Association, per discipline.
 *
 * ⚠️⚠️ **This is why the top eight of the race is not the field, and the reader
 * found it before the code did.** On 30 Nov 2026 the mixed doubles page showed
 * **four Chinese pairs**, which cannot happen: *"the teams that go to the World
 * Cup finals are not just the top 8. They are also based on that there are only
 * 2 teams per country allowed, and also that the world champion or Olympic
 * champion in a different year is automatically included."*
 *
 * The 2026 prospectus, clause 7.9, verbatim:
 *
 *   “The top 8 Men’s Singles, 8 Women’s Singles, 8 Men’s Doubles, 8 Women’s
 *   Doubles and 8 Mixed Doubles in the HSBC Race to Finals ranking will be
 *   invited to compete in the HSBC BWF World Tour Finals Hangzhou 2026 where
 *   only a maximum of 2 players/pairs per Member is eligible to participate in
 *   the Finals.
 *
 *   BWF will grant an invitation to reigning World Champions, if they do not
 *   qualify as of right and are in the top 20 of the World Rankings on the date
 *   of invitation.”
 */
export const FINALS_PER_MEMBER = 2;

/**
 * How far down the **World Rankings** a reigning champion may be and still be
 * invited.
 *
 * ⚠️ Note which ranking. The field comes off the HSBC Race to Finals
 * (`rankId: 9`) and this condition comes off the World Rankings (`rankId: 2`) —
 * two different tables with two different category ids, and reading the race
 * for both would have let in a champion the clause excludes.
 */
export const FINALS_WORLD_RANK_DEPTH = 20;

/* Two standings rows, or a row and a set of player ids, are the same competitor
   when they are the same people — not merely overlapping, because a doubles
   player who changed partner mid-season appears in the table twice. */
const sameCompetitor = (row, ids) => {
  const have = ((row && row.ids) || []).map(String);
  const want = (ids || []).map(String);
  return want.length > 0 && want.length === have.length
    && want.every(id => have.includes(id));
};

/**
 * Which eight actually qualify, out of a race standings table read deeper than
 * eight.
 *
 * The rule, in the order it has to be applied:
 *
 *   1. **A reigning World Champion holds a place first**, if they are inside
 *      the top `FINALS_WORLD_RANK_DEPTH` of the World Rankings.
 *   2. **Then the race, in rank order**, skipping anybody whose Member already
 *      holds `FINALS_PER_MEMBER` places — the champion's place included.
 *   3. **Stop at eight.** Everyone below the line is simply not in it.
 *
 * ⚠️⚠️ **Step 1 has to come first, and the men’s singles is the proof.** Alex
 * LANIER is the 2026 world champion, race #16; France also holds race #1
 * (Christo POPOV) and race #8 (Toma Junior POPOV). Seating the champion first
 * gives France Lanier and Christo Popov, which is what BWF published. Running
 * the race first would have filled France with the two POPOVs and left the
 * champion — who is guaranteed a place — outside. The two readings agree
 * everywhere else: where a Member is over-full the lowest-ranked of them drops
 * either way.
 *
 * ⚠️ **Validated against BWF’s own published field**, not against this
 * project’s idea of it. BWF’s “HSBC Race to Finals complete” of 24 Nov 2026
 * names all forty qualifiers, and this reproduces all five disciplines exactly:
 * men’s singles loses Toma Junior POPOV to the cap and gains Lanier by
 * invitation; women’s singles loses Nozomi OKUHARA as Japan’s third and gains
 * Pornpawee CHOCHUWONG; women’s doubles loses Lauren LAM / Allison Quynh LEE
 * below the line and gains the champions BAEK Ha Na / LEE So Hee from race #23;
 * mixed doubles loses two of China’s four and gains the Thai and the second
 * Japanese pair; men’s doubles was right already.
 *
 * ⚠️ **BWF publishes no qualification flag.** The race table carries a `qual`
 * column and it was `null` on every row of all five disciplines on 30 Nov 2026,
 * so there is nothing to read and the rule has to be applied. The tournament’s
 * own draw, which would settle it outright, was still unpublished.
 *
 * ⚠️ The Olympic champion is **not** in this: the 2026 prospectus grants the
 * invitation to reigning World Champions and says nothing about Olympic ones,
 * and an Olympic year has no World Championships. `opts.guaranteed` is a list
 * precisely so that an edition whose regulations differ needs one more entry
 * rather than a different function.
 *
 * @param {Array} rows  the race standings, each `{rank, member, ids, ...}`,
 *   read deeper than `size` — every competitor the cap removes pulls one more
 *   up, and a champion can be as deep as #23.
 * @param {object} [opts]
 * @param {number} [opts.size]  places to fill; `FINALS_FIELD`.
 * @param {number} [opts.perMember]  the cap; `FINALS_PER_MEMBER`.
 * @param {number} [opts.worldRankDepth]  the invitation's condition.
 * @param {Array} [opts.guaranteed]  `[{ids, worldRank, why}]` — the reigning
 *   champions, with where they stand in the **World** Rankings.
 * @returns {{field: Array, out: Array, invited: Array, refused: Array,
 *   size: number, perMember: number}}
 */
export function finalsField(rows, opts = {}) {
  const size = opts.size == null ? FINALS_FIELD : opts.size;
  const perMember = opts.perMember == null ? FINALS_PER_MEMBER : opts.perMember;
  const depth = opts.worldRankDepth == null
    ? FINALS_WORLD_RANK_DEPTH : opts.worldRankDepth;

  const list = (rows || []).filter(Boolean).slice()
    .sort((a, b) => (Number(a.rank) || 0) - (Number(b.rank) || 0));
  /* The Member, as a key. ⚠️ By name and not by flag file: BWF’s flag names
     include `india_1`, and “China” and “Chinese Taipei” are two Members whose
     names share a prefix — truncate either and the cap starts counting a
     Taipei pair against China. */
  const member = r => String((r && r.member) || '').trim().toLowerCase() || '?';

  const wanted = (opts.guaranteed || []).filter(g => g && (g.ids || []).length);
  const guaranteed = wanted.filter(g =>
    Number(g.worldRank) > 0 && Number(g.worldRank) <= depth);
  const refused = wanted.filter(g => !guaranteed.includes(g));

  /* One pass of the rule. `seeds` are the places held before the race is read,
     which is what makes the whole thing one function run twice: once with no
     seeds, to learn who would have qualified on the race alone, and once for
     real. The difference between the two is exactly the clause’s “if they do
     not qualify as of right”. */
  const walk = seeds => {
    const held = new Map();
    const chosen = [];
    const full = [];
    const take = row => {
      chosen.push(row);
      held.set(member(row), (held.get(member(row)) || 0) + 1);
    };
    for (const g of seeds) {
      if (chosen.length >= size) break;
      const row = list.find(r => sameCompetitor(r, g.ids));
      if (!row || chosen.some(c => sameCompetitor(c, g.ids))) continue;
      take(row);
    }
    for (const row of list) {
      if (chosen.length >= size) break;
      if (chosen.some(c => sameCompetitor(c, row.ids))) continue;
      if ((held.get(member(row)) || 0) >= perMember) { full.push(row); continue; }
      take(row);
    }
    return { chosen, held };
  };

  const race = walk([]).chosen;        // the field the race alone would give
  const real = walk(guaranteed);

  /* ⚠️ The seat is decided by the difference between the two passes rather than
     by which loop put somebody in: AN Se Young is the reigning world champion
     *and* race #2, and calling her an invitee would be wrong. */
  const field = real.chosen
    .map(row => ({
      ...row,
      seat: race.some(r => sameCompetitor(r, row.ids)) ? 'race' : 'champion',
    }))
    .sort((a, b) => (Number(a.rank) || 0) - (Number(b.rank) || 0));

  /* Who a reader of the race table would expect to see and will not. Only the
     plain top `size` — nobody wonders where race #19 went.
     ⚠️ The reason is read off the finished field, so it is a fact about the
     answer rather than a note about the order the loops ran in: a Member that
     ended up with its two full is the cap, and anything else is the line. */
  const outside = [];
  for (const row of list.slice(0, size)) {
    if (field.some(c => sameCompetitor(c, row.ids))) continue;
    const fullHouse = field.filter(c => member(c) === member(row)).length >= perMember;
    outside.push({ ...row, why: fullHouse ? 'cap' : 'line' });
  }

  return {
    size,
    perMember,
    field,
    out: outside,
    invited: field.filter(c => c.seat === 'champion'),
    refused,
  };
}

/* The same prefix `harvest-finals.mjs` strips. A url that does not start with
   it was stored whole, which is what BWF's per-event subdomains do. */
const FINALS_URL_PREFIX = 'https://bwfbadminton.com/';

/**
 * One harvested tournament, back in `parseSeason`'s shape.
 *
 * ⚠️ `level`, `team` and `short` are **recomputed, not stored**. They are
 * functions of `cat` and `name`, and a file that carried them would be a second
 * copy of `levelLabel` frozen at harvest time — which is exactly how the strip
 * came to print "level 74" while the grid said Continental Games.
 */
export function reviveFinalsTmt(p) {
  const cat = p.c;
  const url = String(p.u || '');
  return {
    tournamentId: p.i,
    name: p.n || '',
    short: shortTmtName(p.n),
    code: '',
    slug: '',
    cat,
    level: levelLabel(cat),
    team: isTeamEvent(cat),
    start: p.s || '',
    end: p.e || p.s || '',
    location: '',
    url: !url ? '' : /^https?:/i.test(url) ? url : FINALS_URL_PREFIX + url,
    draws: (p.d || []).map(d => ({
      event: null,
      name: d.n,
      raw: d.r || d.n,
      position: d.p,
      win: d.w,
      lose: d.l,
      /* ⚠⚠ **Absent means nought, not unknown.** A draw whose only match was
         a walkover has no games at all, and that is exactly the case the
         record has to be able to see — so the harvest leaves the pair out when
         both are zero and this puts a zero back, rather than a null that
         `finalsRecord` would have to read as "no information". The guard for a
         file written before the fields existed is in `finalsRecord`, where it
         can look at a whole career at once. */
      games: { win: d.gw || 0, lose: d.gl || 0 },
      points: { player: d.pp || 0, opponent: d.po || 0 },
    })),
  };
}

/** One harvested career as the app's seasons: newest first, as stored. */
export function reviveFinalsCareer(seasons) {
  return (seasons || []).map(s => ({
    year: s.y,
    tournaments: (s.t || []).map(reviveFinalsTmt),
  }));
}

/**
 * A whole harvested file, revived in place of its packed careers.
 *
 * Every player gains `seasons` in the app's shape and keeps the short keys the
 * file stores for the identity fields, which the renderer reads directly.
 */
export function reviveFinals(file) {
  if (!file) return null;
  return {
    ...file,
    competitors: (file.competitors || []).map(c => ({
      ...c,
      players: (c.players || []).map(p => ({
        ...p,
        seasons: reviveFinalsCareer(p.seasons),
      })),
    })),
  };
}

/**
 * Two careers reduced to the tournaments they played **as a pair**, as seasons.
 *
 * The same agreement test `pairDraws` documents: BWF ships no partner at all,
 * so two players who finished in the same place at the same tournament in the
 * same draw were almost certainly in the same pair. Exact for the titles and
 * the lost finals — no two pairs can both be champion — and an approximation
 * below that.
 *
 * ⚠️ Built from the **first** career's tournaments, so a strip drawn from it
 * carries that player's dates and names. Which of the two is first is the order
 * BWF listed the pair in; it changes nothing but whose copy of a shared row is
 * drawn.
 */
export function pairSeasons(aSeasons, bSeasons, kind) {
  const flat = ss => (ss || []).flatMap(s => s.tournaments || []);
  const keep = pairDraws(careerDraws(flat(aSeasons), kind),
    careerDraws(flat(bSeasons), kind));
  return (aSeasons || []).map(s => ({
    year: s.year,
    tournaments: (s.tournaments || []).filter(t => keep.has(String(t.tournamentId))),
  })).filter(s => s.tournaments.length);
}

/**
 * How a competitor has done: tournaments, placings, and matches won and lost.
 *
 * ⚠️⚠️ **There is no fourth place in badminton**, and the reader asked for one.
 * Both losing semi-finalists take a bronze and BWF records both as `"3rd"` — so
 * a semi-final is two competitors deep and a "4th" column would be empty every
 * week. The one exception is a Games with a bronze play-off, where the loser of
 * it is BWF's `"3/4"` **round** and still that player's `"3rd"` *placing*. So the
 * table counts to the semi-final and says so.
 *
 * ⚠️ **Team ties and junior events are out; everything else is in.** A tie
 * carries no individual placing at all — `"N/A"` — and counting it as a
 * tournament played with no result would move the denominator and nothing else.
 * Juniors are a different circuit. But the feeder events *are* counted: this is
 * "tournaments played", not "what the grid draws", and a career total that
 * quietly dropped every Super 100 would disagree with BWF's own page for no
 * reason a reader could see.
 *
 * ⚠️ **An entered-but-unplayed event is not a tournament played.** BWF names the
 * round a player is seeded into the moment a draw is published, so next week's
 * event arrives with a full placing and an 0-0 record; `positionInfo` already
 * recognises it, and it is reported separately as `entered`.
 *
 * ⚠️⚠️ **THE MATCH RECORD IS COUNTED FROM THE GAMES, NOT FROM BWF'S MATCH
 * COUNTERS**, and this is the whole of why it is right.
 *
 * The reader, 30 Nov 2026: *"I'm pretty sure people have been saying that An Se
 * Young has had about 70 wins and only one loss. So that second loss is almost
 * certainly a match where she withdrew. I don't think we should reflect that as
 * a loss as long as she withdrew before the match started."* They were right on
 * both counts.
 *
 * `match_win` and `match_lose` count rounds, not matches. A **bye** is a round
 * the draw seeded a player past and BWF credits it as a win. A **walkover** is a
 * round the opponent withdrew from before a shuttle was hit, and BWF records it
 * as a win for one side and a loss for the other. Neither was played, and
 * nothing in the match counters distinguishes them from a match that was.
 *
 * The **games** do, because an unplayed round produces none. Every match that is
 * actually played gives its winner two games — a badminton match is the best of
 * three and there is no other way to win one — so:
 *
 *     played wins   = min(match_win,  floor(game_win  / 2))
 *     played losses = min(match_lose, floor(game_lose / 2))
 *
 * AN Se Young's 2026 Japan Open reads `M 1-1` and `G 2-0`: her R32 win was
 * 21-6 21-9, and the R16 she is recorded as losing is a walkover with no games
 * and no points. Her 2026 is **60-1** in the women's singles by this count and
 * 62-2 by BWF's, and 71-1 with her team ties, which is the figure being quoted.
 * Measured 30 Nov 2026 against `tournaments/day-matches`, where that R16 carries
 * `scoreStatus: 1` and an empty score — BWF's own walkover flag, on an endpoint
 * this page never calls.
 *
 * ⚠️⚠️ **The residual, measured rather than hoped for.** Held against
 * `tournaments/day-matches` over this season's sixty-four careers on
 * 30 Nov 2026: **35 agree exactly**, 27 differ by a single match and 2 by a
 * walkover this rule could not see. It removes 164 rounds BWF counted that
 * nobody played; it leaves about 35 matches mis-stated. That is the trade, and
 * it is a good one.
 *
 * Both residuals come from the same place. A **retirement** is a played match
 * and keeps whatever games were finished — which is the line the reader drew,
 * *before the match started* rather than "withdrew at any point" — but one that
 * ends before two games are complete leaves no trace in the game totals and
 * drops out: 33 matches, every one of them a `scoreStatus 2` with a partial
 * score like "11-6" or "21-19 1-2". And a **walkover** survives where the games
 * it needs were lost somewhere else: a player who won two matches in three
 * games has two lost games for the arithmetic to spend, and CHEN Yu Fei's 2026
 * Malaysia Open is exactly that. Both are one match in a career of hundreds,
 * and `tools/check-finals.mjs` is what keeps the number known.
 *
 * ⚠️ **BWF's own counters are kept and returned**, as `countedWins`,
 * `countedLosses` and `unplayed`, because the page says what it has taken off
 * and a number that silently disagrees with BWF's website is worse than one
 * that explains itself.
 *
 * ⚠️⚠️ **And a file written before the games were harvested must not read as a
 * career of nothing.** A draw with no game totals is a draw with no games — a
 * walkover-only entry is exactly that — so the fallback cannot be per draw. It
 * is per career: if nothing in the whole set has a single game against matches
 * that were certainly played, the file is too old to count this way and the
 * counters are used instead, whole.
 *
 * @param {Array} tournaments  a flat career, in `parseSeason`'s shape
 * @param {string} kind  'MS' | 'WS' | 'MD' | 'WD' | 'XD'
 * @param {string} [opts.today]  `YYYY-MM-DD`, for what a live round name means
 */
export function finalsRecord(tournaments, kind, opts = {}) {
  const r = {
    played: 0, entered: 0, titles: 0, finals: 0, semis: 0, quarters: 0,
    wins: 0, losses: 0, matches: 0, rate: null,
    countedWins: 0, countedLosses: 0, unplayed: 0,
    /* ⚠️⚠️ **`teamEvents`, not `ties`.** It counts the team *competitions* a
       career entered — an Uber Cup, an Asia Team Championships — and not the
       country-against-country ties inside them. A player fills at most one slot
       per tie, so `teamWins + teamLosses` is very nearly the number of ties
       played, and the two numbers are miles apart: AN Se Young’s 2026 is 11
       matches at 3 team events. Under the old name two tooltips read "11-0 in 3
       team ties", which is arithmetically impossible and is what the reader
       caught by asking what the word meant. */
    teamWins: 0, teamLosses: 0, teamEvents: 0,
    totalWins: 0, totalLosses: 0, totalMatches: 0, totalRate: null,
    games: 0, first: null, last: null,
  };
  /* ⚠⚠ **A team tie is not a tournament here, but its matches are matches.**
     The reader's figure for AN Se Young's 2026 — about seventy wins — is only
     reachable with her Uber Cup, Asia Team and Asian Games team ties in it: she
     is 60-1 in the women's singles and 11-0 in ties. A tie carries no
     individual placing at all, so it can never be a tournament played or a
     title; counting its matches in the same column as the individual ones would
     make a denominator nobody could check. So they are counted, and kept apart.

     ⚠ Attributed by the tie's own draw name, which is the bare "Singles" or
     "Doubles" that `canonicalDraw` refuses — exact for a singles competitor and
     the best available for a doubles one, where BWF does not say which doubles
     draw a tie match was. */
  const wantTie = SINGLES_DRAWS.includes(kind) ? 'SINGLES' : 'DOUBLES';
  for (const t of tournaments || []) {
    if (!t || isJunior(t)) continue;
    if (t.team) {
      const td = (t.draws || []).find(x => x.name === wantTie);
      if (!td) continue;
      const tgw = Number(td.games && td.games.win) || 0;
      const tgl = Number(td.games && td.games.lose) || 0;
      const tmw = Number(td.win) || 0;
      const tml = Number(td.lose) || 0;
      r.teamEvents++;
      r.games += tgw + tgl;
      r.teamWins += (tgw + tgl) ? Math.min(tmw, Math.floor(tgw / 2)) : tmw;
      r.teamLosses += (tgw + tgl) ? Math.min(tml, Math.floor(tgl / 2)) : tml;
      continue;
    }
    const d = (t.draws || []).find(x => x.name === kind);
    if (!d) continue;
    const info = positionInfo(d.position, d, tournamentPhase(t, opts.today));
    if (info.tier === 'soon') { r.entered++; continue; }
    r.played++;

    const m = drawMatches(d);
    r.countedWins += m.countedWins;
    r.countedLosses += m.countedLosses;
    r.games += m.games;
    r.wins += m.wins;
    r.losses += m.losses;

    if (info.tier === 'w') r.titles++;
    else if (info.tier === 'f') r.finals++;
    else if (info.tier === 'sf') r.semis++;
    else if (info.tier === 'qf') r.quarters++;
    const y = Number(String(t.start || '').slice(0, 4)) || null;
    if (y) {
      if (r.first == null || y < r.first) r.first = y;
      if (r.last == null || y > r.last) r.last = y;
    }
  }

  /* The per-career fallback. Nothing played has no games either, so the test is
     that matches were counted and no game anywhere was. */
  if (!r.games && (r.countedWins + r.countedLosses) > 0) {
    r.wins = r.countedWins;
    r.losses = r.countedLosses;
  }

  r.unplayed = (r.countedWins + r.countedLosses) - (r.wins + r.losses);
  r.matches = r.wins + r.losses;
  // Null rather than 0 where nothing has been played: "no matches" and "lost
  // every match" are different statements and must not print the same.
  r.rate = r.matches ? r.wins / r.matches : null;

  /* ⚠️⚠️ **Everything added up, because the kept-apart halves are not what
     anybody says out loud.** The reader, on seeing the two columns: *"I think
     it's also interesting to add a column with the total wins and losses. So
     including team."* AN Se Young's 2026 is 60–1 in the women's singles and
     11–0 in team ties, and the number being quoted is 71–1 — which is
     this. The split stays beside it: a denominator a reader cannot take apart
     is a denominator they cannot check. */
  r.totalWins = r.wins + r.teamWins;
  r.totalLosses = r.losses + r.teamLosses;
  r.totalMatches = r.totalWins + r.totalLosses;
  r.totalRate = r.totalMatches ? r.totalWins / r.totalMatches : null;
  return r;
}

/**
 * One draw's **matches**, told apart from the **rounds** BWF counted.
 *
 * ⚠️⚠️ **The games rule, in the one place that owns it.** `match_win` and
 * `match_lose` count rounds: a bye is a round the draw seeded a player past,
 * and a walkover is a round the opponent withdrew from before a shuttle was
 * hit. Neither was played and neither produced a game, and every match that was
 * played gave its winner two — a badminton match is the best of three and
 * there is no other way to win one. So the games say which rounds were matches
 * and the counters cannot.
 *
 * ⚠️ **`unplayedLosses` is the one the strip draws.** A square labelled R16 on
 * a career of titles reads as "lost in the round of 16", and where that round
 * was a walkover it is a sentence the data does not support. `finalsRecord`
 * uses this to count; `square` uses it to put an asterisk on the square and say
 * so in the tooltip.
 *
 * ⚠️ **No fallback here**, deliberately. A draw with no game totals at all is
 * either a walkover-only entry — genuinely no games, and the case this whole
 * rule exists to see — or a file harvested before the games were kept, and
 * nothing at the level of a single draw can tell those apart. Whoever is
 * summing decides: `finalsRecord` asks the question once per career, which is
 * the smallest scope where the answer is knowable.
 *
 * @param {object} draw  a parsed draw entry, in `parseSeason`'s shape
 * @returns {{wins: number, losses: number, countedWins: number,
 *   countedLosses: number, unplayedWins: number, unplayedLosses: number,
 *   games: number}}
 */
export function drawMatches(draw) {
  const mw = Number(draw && draw.win) || 0;
  const ml = Number(draw && draw.lose) || 0;
  const gw = Number(draw && draw.games && draw.games.win) || 0;
  const gl = Number(draw && draw.games && draw.games.lose) || 0;
  const wins = Math.min(mw, Math.floor(gw / 2));
  const losses = Math.min(ml, Math.floor(gl / 2));
  return {
    wins,
    losses,
    countedWins: mw,
    countedLosses: ml,
    games: gw + gl,
    unplayedWins: mw - wins,
    unplayedLosses: ml - losses,
  };
}

/**
 * Which seasons the Finals page draws, newest first.
 *
 * ⚠️ Three choices rather than one, and the default is the narrowest. Eight
 * competitors with twenty seasons each is a hundred and sixty strips, which is
 * not a page; the season being concluded is what the Finals is *about*, and the
 * rest is there for whoever wants it.
 */
/* ⚠️ The labels are one word or a word and a number, because `.seg` is
   `text-transform: capitalize` site-wide and anything longer comes out as
   Title Case: "Whole career" drew as "Whole Career". */
export const FINALS_SCOPES = [
  { key: 'season', label: 'This season', chip: null, years: 1 },
  { key: 'last3', label: 'The last three seasons', chip: 'Last 3', years: 3 },
  { key: 'all', label: 'The whole career', chip: 'Career', years: 0 },
];

export const FINALS_SCOPE_DEFAULT = 'season';

export function finalsScope(key) {
  return FINALS_SCOPES.find(s => s.key === key) || FINALS_SCOPES[0];
}

/** `seasons` filtered to the chosen scope, newest first. */
export function finalsSeasons(seasons, scope, season) {
  const n = finalsScope(scope).years;
  const rows = (seasons || []).slice()
    .sort((a, b) => Number(b.year) - Number(a.year));
  if (!n) return rows;
  const floor = Number(season) - n + 1;
  return rows.filter(s => Number(s.year) >= floor && Number(s.year) <= Number(season));
}
