/* Crease — live international cricket scorecards with live career stats.
   Live data: ESPN's public cricket feed. Career base: Wikipedia infobox (found via Wikidata's
   ESPNcricinfo-ID property), topped up with any matches ESPN has since that date, plus this match live. */
(() => {
'use strict';

const ESPN = 'https://site.web.api.espn.com/apis';
const HEADER = `${ESPN}/v2/scoreboard/header?sport=cricket&lang=en&region=gb`;
const SUMMARY = (lg, ev) => `${ESPN}/site/v2/sports/cricket/${lg}/summary?event=${ev}&lang=en&region=gb`;
const WD = 'https://www.wikidata.org/w/api.php';
const WP = 'https://en.wikipedia.org/w/api.php';
const LIVE_MS = 30000, LIST_MS = 60000, MAX_GAP_DAYS = 75;

const $ = (s, el = document) => el.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const plain = html => { const d = new DOMParser().parseFromString(String(html ?? ''), 'text/html'); return d.body.textContent || ''; };
const num = v => { const n = parseFloat(String(v ?? '').replace(/,/g, '')); return isFinite(n) ? n : 0; };
const fmt = n => Math.round(n).toLocaleString('en-GB');
const avg = (r, o) => o > 0 ? (r / o).toFixed(2) : '–';
const pl = (n, w) => `${fmt(n)} ${w}${n === 1 ? '' : 's'}`;
const ord = n => { const s = ['th','st','nd','rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* full or blocked */ } }
};

async function getJSON(url, ms = 20000, retries = 2) {
  for (let a = 0; ; a++) {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
    try {
      const r = await fetch(url, { signal: ctl.signal, cache: 'no-store' });
      if (!r.ok) { const e = new Error(`HTTP ${r.status}`); e.status = r.status; throw e; }
      return await r.json();
    } catch (e) {
      // retry network errors and server hiccups (ESPN sometimes answers 502/504 on a first request)
      if (a >= retries || (e.status && e.status < 500 && e.status !== 429)) throw e;
      await new Promise(r => setTimeout(r, 1500 * (a + 1) + Math.random() * 500));
    } finally { clearTimeout(t); }
  }
}
/* Wikimedia: one request at a time, with polite retries on rate limits. */
let wmQueue = Promise.resolve();
function wm(url) {
  const run = async () => {
    for (let a = 0; ; a++) {
      try { return await getJSON(url, 20000, 0); }
      catch (e) { if (a >= 2 || (e.status && e.status < 500 && e.status !== 429)) throw e; await new Promise(r => setTimeout(r, 2500 * (a + 1))); }
    }
  };
  const p = wmQueue.then(run, run); wmQueue = p.catch(() => {}); return p;
}
async function pool(items, n, fn) {
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]).catch(() => null); } }));
  return out;
}

/* ---------- state ---------- */
const prefs = Object.assign({ who: 'all', domestic: false }, store.get('crease.prefs', {}));
let timer = null, view = null, lastMatch = null;

/* ---------- match list ---------- */
function parseHeader(d) {
  const out = [];
  for (const sp of d.sports || []) for (const lg of sp.leagues || []) for (const e of lg.events || []) {
    out.push({
      id: e.id, lg: lg.id, series: lg.name || '', name: e.name, desc: e.description || '',
      card: e.class?.generalClassCard || '', intl: (e.class?.internationalClassId || '0') !== '0',
      state: e.fullStatus?.type?.state || e.status, statusText: e.summary || e.fullStatus?.type?.description || '',
      long: e.fullStatus?.longSummary || e.fullStatus?.summary || '', date: e.date,
      teams: (e.competitors || []).map(c => ({ id: c.id, name: c.displayName, abbr: c.abbreviation, score: c.score || '', logo: c.logo, win: !!c.winner }))
    });
  }
  return out;
}
const isWomen = m => /women/i.test(m.card) || /women/i.test(m.name);

function renderList(list) {
  const shown = list.filter(m => (prefs.domestic || m.intl) && (prefs.who === 'all' || (prefs.who === 'women') === isWomen(m)));
  const groups = [['Live', shown.filter(m => m.state === 'in')], ['Results', shown.filter(m => m.state === 'post')], ['Coming up', shown.filter(m => m.state === 'pre')]];
  const chip = (k, v, label) => `<button class="chip" data-k="${k}" data-v="${v}" aria-pressed="${String(prefs[k]) === String(v)}">${label}</button>`;
  $('#app').innerHTML = `
    <div class="filters">${chip('who','all','All')}${chip('who','men','Men')}${chip('who','women','Women')}
      <button class="chip" data-k="domestic" data-v="toggle" aria-pressed="${prefs.domestic}">Domestic &amp; leagues</button></div>
    ${groups.map(([h, ms]) => ms.length ? `<section class="group"><h2>${h}</h2>${ms.map(card).join('')}</section>` : '').join('')}
    ${shown.length ? '' : '<p class="pad muted">No matches for this filter right now.</p>'}
    <p class="pad small">Data: ESPN live feed · career figures: Wikipedia + ESPN.</p>`;
}
function card(m) {
  const t = new Date(m.date);
  const when = m.state === 'pre' ? t.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
  return `<a class="card" href="#m-${esc(m.lg)}-${esc(m.id)}">
    <div class="meta">${m.state === 'in' ? '<span class="live">● LIVE</span>' : ''}<span>${esc(m.card)}</span><span>${esc(m.desc)}</span></div>
    ${m.teams.map(t => `<div class="row${t.win ? ' win' : ''}">${t.logo ? `<img src="${esc(t.logo)}" alt="" loading="lazy" onerror="this.remove()">` : ''}<span class="t">${esc(t.name)}</span><span class="s">${esc(t.score)}</span></div>`).join('')}
    <div class="sum">${esc(m.long || m.statusText)}${when ? ` · ${esc(when)}` : ''}</div></a>`;
}
async function showList() {
  view = 'list'; lastMatch = null;
  $('#back').hidden = true; $('#title').textContent = 'Crease';
  const load = async () => {
    spin(true);
    try { const d = await getJSON(HEADER); renderList(parseHeader(d)); stamp(); }
    catch (e) { if (view === 'list' && !$('.card')) $('#app').innerHTML = `<p class="pad err">Couldn't load matches (${esc(e.message)}). Pull to refresh or tap ↻.</p>`; }
    finally { spin(false); }
  };
  await load();
  schedule(load, LIST_MS);
}

/* ---------- match parsing ---------- */
function statsOf(ls) {
  const g = {};
  for (const c of ls?.statistics?.categories || []) for (const s of c.stats || []) g[s.name] = s.value;
  return g;
}
function parseMatch(d) {
  const comp = d.header?.competitions?.[0] || {};
  const cls = comp.class || {};
  const teams = (comp.competitors || []).map(c => ({
    id: c.id, name: c.team?.displayName, abbr: c.team?.abbreviation, logo: c.team?.logos?.[0]?.href, score: c.score || '', win: !!c.winner,
    inns: (c.linescores || []).filter(l => l.isBatting).map(l => ({ period: l.period, runs: l.runs, wkts: l.wickets, overs: l.overs, desc: l.description || '', followOn: l.followOn, target: l.target }))
  }));
  const players = {}; // id -> {id,name,short,team,teamId,style,img, inns:{period:{bat?,bowl?,g}}, activeName}
  for (const r of d.rosters || []) for (const p of r.roster || []) {
    const a = p.athlete || {};
    const pl = players[a.id] = {
      id: a.id, name: a.displayName || a.name, short: a.battingName || a.shortName || a.displayName, team: r.team?.displayName, teamAbbr: r.team?.abbreviation, teamId: r.team?.id,
      style: (a.style || []).map(s => s.description).join(' · '), role: a.position?.name || '', img: a.headshot?.href || '',
      captain: !!p.captain, keeper: /wicket/i.test(a.position?.name || ''), activeName: p.active ? (p.activeName || '') : '', inns: {}
    };
    for (const ls of p.linescores || []) {
      const inner = (ls.linescores || [])[0];
      const st = inner?.statistics || ls.statistics || {};
      pl.inns[ls.period] = { g: statsOf({ statistics: st }), bat: st.batting || null, bowl: st.bowling || null };
    }
  }
  const status = comp.status || {};
  const st = status.type || {};
  return {
    id: comp.id, desc: d.header?.name ? `${comp.description || ''}` : '', title: d.header?.name || '', fullDesc: (d.header?.competitions?.[0]?.description) || '',
    headerDesc: d.header?.description || '', card: cls.generalClassCard || '', intl: (cls.internationalClassId || '0') !== '0',
    date: comp.date, state: st.state, live: st.state === 'in', statusSummary: status.summary || st.description || '', period: status.period, battingTeamId: String(status.battingTeamId || ''),
    session: status.session || '', teams, players, cards: d.matchcards || [], notes: d.notes || [], venue: d.gameInfo?.venue?.fullName || ''
  };
}
function inningsList(m) {
  const list = [];
  for (const t of m.teams) for (const i of t.inns) list.push({ ...i, team: t });
  list.sort((a, b) => a.period - b.period);
  const seen = {};
  for (const i of list) { seen[i.team.id] = (seen[i.team.id] || 0) + 1; i.n = seen[i.team.id]; }
  return list;
}
const totalStr = i => `${i.runs}${i.wkts < 10 ? '/' + i.wkts : ''}${i.desc && /dec/i.test(i.desc) ? 'd' : ''}`;
const oversStr = o => (o ? `${o} ov` : '');

function battersIn(m, inn) {
  return Object.values(m.players).filter(p => p.teamId === inn.team.id && p.inns[inn.period] && num(p.inns[inn.period].g.batted) === 1)
    .sort((a, b) => num(a.inns[inn.period].g.battingPosition) - num(b.inns[inn.period].g.battingPosition));
}
function bowlersIn(m, inn) {
  return Object.values(m.players).filter(p => p.teamId !== inn.team.id && p.inns[inn.period]?.bowl && num(p.inns[inn.period].g.bowled) === 1)
    .sort((a, b) => num(a.inns[inn.period].g.bowlingPosition) - num(b.inns[inn.period].g.bowlingPosition));
}
function dismissal(p, period, live) {
  const x = p.inns[period]; const g = x.g;
  if (num(g.outs) === 0) return { text: g.retiredDescription ? plain(g.retiredDescription) : (live ? 'batting' : 'not out'), out: false };
  return { text: plain(x.bat?.outDetails?.shortText || g.dismissalCard || 'out'), out: true };
}

/* ---------- career engine ---------- */
const FMT = { 'Test': ['TEST'], 'ODI': ['ODI'], 'T20I': ['T20I'], "Women's Test": ['WTEST', 'TEST'], "Women's ODI": ['WODI', 'ODI'], "Women's T20I": ['WT20I', 'T20I'],
  'First-class': ['FC'], 'List A': ['LA'], 'Twenty20': ['T20'] };
const fmtName = card => ({ "Women's Test": 'Test', "Women's ODI": 'ODI', "Women's T20I": 'T20I', 'First-class': 'first-class', 'List A': 'List A', 'Twenty20': 'T20' }[card] || card);

async function wikiTitle(espnId, name) {
  const key = 'crease.wt.' + espnId; const c = store.get(key, null); if (c) return c;
  let title = null, failed = false;
  try {
    const s = await wm(`${WD}?action=query&list=search&srsearch=haswbstatement:P2697=${encodeURIComponent(espnId)}&srlimit=1&format=json&origin=*`);
    const q = s.query?.search?.[0]?.title;
    if (q) { const e = await wm(`${WD}?action=wbgetentities&ids=${q}&props=sitelinks&sitefilter=enwiki&format=json&origin=*`); title = e.entities?.[q]?.sitelinks?.enwiki?.title || null; }
  } catch { failed = true; }
  if (!title && name) {
    try { const s = await wm(`${WP}?action=query&list=search&srsearch=${encodeURIComponent(name + ' cricketer')}&srlimit=1&format=json&origin=*`); title = s.query?.search?.[0]?.title || null; } catch { failed = true; }
  }
  if (!title && failed) throw new Error('Wikipedia unreachable');
  if (title) store.set(key, title);
  return title;
}
function cleanWiki(v) {
  let s = String(v || '');
  s = s.replace(/<!--[\s\S]*?-->/g, '').replace(/<ref[^>]*\/>/gi, '').replace(/<ref[\s\S]*?<\/ref>/gi, '');
  for (let k = 0; k < 4; k++) s = s.replace(/\{\{(?:nowrap|nobr|small|abbr)\|([^{}|]*)(?:\|[^{}]*)?\}\}/gi, '$1');
  s = s.replace(/\{\{[^{}]*\}\}/g, '').replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').replace(/'''?/g, '').replace(/&nbsp;/g, ' ').replace(/<[^>]+>/g, '');
  return s.trim();
}
const MONTHS = ['january','february','march','april','may','june','july','august','september','october','november','december'];
function parseWikiDate(dateStr, yearStr) {
  const s = (cleanWiki(dateStr) + ' ' + cleanWiki(yearStr)).toLowerCase();
  const mi = MONTHS.findIndex(m => s.includes(m) || s.includes(m.slice(0, 3) + ' '));
  const y = (s.match(/\b(19|20)\d{2}\b/) || [])[0];
  const dd = (s.replace(/\b(19|20)\d{2}\b/g, '').match(/\b([0-3]?\d)\b/) || [])[1];
  if (mi < 0 || !y) return null;
  return new Date(Date.UTC(+y, mi, dd ? +dd : 28));
}
function parseInfobox(text) {
  const f = {};
  for (const m of text.matchAll(/^\s*\|\s*([a-z0-9_ \/]+?)\s*=\s*(.*)$/gim)) { const k = m[1].toLowerCase().replace(/\s+/g, '_'); if (!(k in f)) f[k] = m[2]; }
  const cols = {};
  for (let i = 1; i <= 6; i++) {
    if (!f['column' + i]) continue;
    const label = cleanWiki(f['column' + i]).toUpperCase().replace(/[^A-Z0-9]/g, '');
    const g = k => cleanWiki(f[k + i]);
    const [h, fi] = (g('100s/50s') || g('100s_50s')).split('/').map(x => num(x));
    const cs = (g('catches/stumpings') || g('catches_stumpings')).split('/');
    cols[label] = { matches: num(g('matches')), runs: num(g('runs')), batAvg: num(g('bat_avg')), h: h || 0, f: fi || 0, top: g('top_score'),
      balls: num(g('deliveries')), wkts: num(g('wickets')), bowlAvg: num(g('bowl_avg')), five: num(g('five_for')), ten: num(g('ten_for')), best: g('best_bowling'),
      ct: num(cs[0]), stp: num(cs[1]) };
  }
  const asOf = parseWikiDate(f.date, f.year);
  return { cols, asOf: asOf ? asOf.getTime() : null };
}
/* The player's Wikipedia info box as it stood at time `at` (ms), or now if at is null.
   Using the version from just before a match starts means edits made during the match can't be counted twice. */
async function wikiCareer(title, at = null) {
  const iso = at ? new Date(at).toISOString().replace(/\.\d+Z$/, 'Z') : 'now';
  const key = 'crease.wr.' + title + '@' + iso; const c = store.get(key, null);
  if (c && (at || Date.now() - c.at < 30 * 60e3)) return c.v;
  const d = await wm(`${WP}?action=query&prop=revisions&titles=${encodeURIComponent(title)}&redirects=1&rvlimit=1&rvprop=ids|timestamp|content&rvslots=main&rvsection=0${at ? `&rvdir=older&rvstart=${iso}` : ''}&format=json&formatversion=2&origin=*`);
  const rev = d.query?.pages?.[0]?.revisions?.[0];
  if (!rev) throw new Error('No Wikipedia version before this match');
  const v = { title: d.query.pages[0].title || title, revid: rev.revid, revAt: Date.parse(rev.timestamp), ...parseInfobox(rev.slots?.main?.content || '') };
  if (!at || at < Date.now()) store.set(key, { at: Date.now(), v });
  return v;
}

const ymd = d => `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
const dayCache = new Map();
function dayEvents(day) {
  if (dayCache.has(day)) return dayCache.get(day);
  const pr = (async () => {
    const key = 'crease.day.' + day; const today = ymd(new Date());
    const c = store.get(key, null); if (c && day < today) return c;
    const d = await getJSON(`${HEADER}&dates=${day}`);
    const evs = parseHeader(d).map(e => ({ id: e.id, lg: e.lg, d: e.date, card: e.card, t: e.teams.map(t => t.id), st: e.state }));
    if (day < today) store.set(key, evs);
    return evs;
  })();
  dayCache.set(day, pr); pr.catch(() => dayCache.delete(day));
  return pr;
}
const matchCache = new Map();
function matchStats(lg, id) {
  if (matchCache.has(id)) return matchCache.get(id);
  const key = 'crease.ms.' + id;
  const pr = (async () => {
    const c = store.get(key, null); if (c) return c;
    const m = parseMatch(await getJSON(SUMMARY(lg, id)));
    const out = {};
    for (const p of Object.values(m.players)) out[p.id] = playerMatchTotals(p);
    if (m.state === 'post') store.set(key, out);
    return out;
  })();
  matchCache.set(id, pr); pr.catch(() => matchCache.delete(id));
  return pr;
}
function playerMatchTotals(p) {
  const t = { m: 1, inns: [], runs: 0, outs: 0, h: 0, f: 0, hs: null, wkts: 0, conc: 0, balls: 0, bb: null, five: 0, ct: 0, st: 0 };
  for (const [period, x] of Object.entries(p.inns)) {
    const g = x.g;
    if (num(g.batted) === 1) {
      const r = num(g.runs), out = num(g.outs) > 0;
      t.runs += r; if (out) t.outs++; if (r >= 100) t.h++; else if (r >= 50) t.f++;
      t.inns.push({ period: +period, r, no: !out, b: num(g.ballsFaced) });
      if (!t.hs || r > t.hs.r || (r === t.hs.r && !out)) t.hs = { r, no: !out };
    }
    if (num(g.bowled) === 1 || x.bowl) {
      const w = num(g.wickets), cc = num(g.conceded);
      t.wkts += w; t.conc += cc; t.balls += num(g.balls); if (w >= 5) t.five++;
      if (num(g.balls) > 0 && (!t.bb || w > t.bb.w || (w === t.bb.w && cc < t.bb.r))) t.bb = { w, r: cc };
    }
    t.ct += num(g.caught); t.st += num(g.stumped);
  }
  return t;
}
const parseTop = s => { const m = String(s || '').match(/(\d+)\s*(\*)?/); return m ? { r: +m[1], no: !!m[2] } : null; };
const parseBB = s => { const m = String(s || '').match(/(\d+)\s*\/\s*(\d+)/); return m ? { w: +m[1], r: +m[2] } : null; };
const betterHS = (a, b) => !a ? b : !b ? a : (b.r > a.r || (b.r === a.r && b.no && !a.no)) ? b : a;
const betterBB = (a, b) => !a ? b : !b ? a : (b.w > a.w || (b.w === a.w && b.r < a.r)) ? b : a;
const hsStr = h => h ? `${h.r}${h.no ? '*' : ''}` : '–';
const bbStr = b => b ? `${b.w}/${b.r}` : '–';

const careerCache = new Map();
/* Career baseline (everything before this match) for player p in match m. Cached per player+match. */
async function careerBase(p, m) {
  const ck = p.id + ':' + m.id; if (careerCache.has(ck)) return careerCache.get(ck);
  const pr = (async () => {
    const want = FMT[m.card]; if (!want) return { err: `Career figures aren't tracked for ${m.card || 'this format'}.` };
    const title = await wikiTitle(p.id, p.name); if (!title) return { err: 'No Wikipedia page found for this player.' };
    const start = new Date(m.date).getTime();
    const wc = await wikiCareer(title, start);
    const label = want.find(l => wc.cols[l]);
    if (!label) return { err: `This is their ${fmtName(m.card)} debut, or Wikipedia has no ${fmtName(m.card)} column yet.`, title, debut: true };
    const c = wc.cols[label];
    const base = { matches: c.matches, runs: c.runs, outs: c.batAvg > 0 ? Math.round(c.runs / c.batAvg) : 0, h: c.h, f: c.f, hs: parseTop(c.top),
      wkts: c.wkts, conc: c.bowlAvg > 0 ? Math.round(c.wkts * c.bowlAvg) : 0, balls: c.balls, bb: parseBB(c.best), five: c.five, ct: c.ct, st: c.stp };
    const info = { title: wc.title, revid: wc.revid, revAt: wc.revAt, asOf: wc.asOf, label, added: [], skipped: 0, gapWarn: '', includesThis: false };
    // Top up with matches between the Wikipedia date and this match
    if (wc.asOf) {
      const from = new Date(wc.asOf + 86400e3), to = new Date(start - 86400e3);
      const days = [];
      for (let d = new Date(from); d <= to && days.length < MAX_GAP_DAYS; d = new Date(d.getTime() + 86400e3)) days.push(ymd(d));
      if ((to - from) / 86400e3 > MAX_GAP_DAYS) info.gapWarn = `Wikipedia's figures are over ${MAX_GAP_DAYS} days old; older matches since then may be missing.`;
      const lists = await pool(days, 3, dayEvents);
      const missed = lists.filter(x => !x).length;
      if (missed) info.gapWarn = `Couldn't check ${missed} day${missed > 1 ? 's' : ''} of fixtures since Wikipedia's update, so a recent match may be missing. Tap ↻ to try again.`;
      const seen = new Map();
      for (const evs of lists) for (const e of evs || []) {
        if (e.id === m.id || e.card !== m.card || !e.t.includes(p.teamId)) continue;
        const t = new Date(e.d).getTime();
        if (t <= wc.asOf + 86400e3 - 1 || t >= start) continue;
        seen.set(e.id, e);
      }
      const evs = [...seen.values()].sort((a, b) => new Date(a.d) - new Date(b.d));
      const stats = await pool(evs, 3, e => matchStats(e.lg, e.id));
      // Guard against double counting: if Wikipedia's match count grew after its "as of" date without the date
      // being changed, those matches are already in its figures; skip that many of the earliest catch-up matches.
      let skip = 0;
      if (evs.some((e, i) => stats[i]?.[p.id])) {
        try { const old = await wikiCareer(title, wc.asOf + 86400e3); const oc = old.cols[label]; if (oc) skip = Math.max(0, c.matches - oc.matches); } catch { /* keep 0 */ }
      }
      evs.forEach((e, i) => { const s = stats[i]?.[p.id]; if (!s) return; if (skip > 0) { skip--; info.skipped++; return; } add(base, s); info.added.push(e.id); });
      if (stats.some(x => !x)) info.gapWarn = "Couldn't load every match since Wikipedia's update, so these figures may be a match behind. Tap ↻ to try again.";
      if (missed || stats.some(x => !x)) careerCache.delete(ck);
    } else info.gapWarn = "Couldn't read the date of Wikipedia's figures, so recent matches may be missing.";
    return { base, info };
  })();
  careerCache.set(ck, pr);
  pr.catch(() => careerCache.delete(ck));
  return pr;
}
function add(base, s) {
  base.matches += s.m; base.runs += s.runs; base.outs += s.outs; base.h += s.h; base.f += s.f; base.hs = betterHS(base.hs, s.hs);
  base.wkts += s.wkts; base.conc += s.conc; base.balls += s.balls; base.bb = betterBB(base.bb, s.bb); base.five += s.five; base.ct += s.ct; base.st += s.st;
}
function careerNow(cb, p, m) {
  const base = cb.base; const now = structuredClone(base); const today = playerMatchTotals(p);
  if (!cb.info.includesThis) add(now, today);
  return { before: base, now, today };
}
function milestones(c, m) {
  const out = []; const f = fmtName(m.card); const { before, now, today } = c;
  const step = /T20/.test(m.card) ? 500 : 1000;
  if (today.runs > 0 || now.runs > 0) {
    const passed = Math.floor(now.runs / step) * step;
    if (passed > before.runs && passed > 0) out.push([`Passed ${fmt(passed)} ${f} runs in this match`, '']);
    const next = (Math.floor(now.runs / step) + 1) * step;
    out.push([`${pl(next - now.runs, 'run')} to ${fmt(next)} ${f} runs`, `Now ${fmt(now.runs)}`]);
    const lastInn = today.inns[today.inns.length - 1];
    if (lastInn) {
      if (lastInn.r >= 100) out.unshift([`${ord(now.h)} ${f} hundred`, `${lastInn.r}${lastInn.no ? '*' : ''} in this innings`]);
      else if (lastInn.r >= 50) out.unshift([`${ord(now.f)} ${f} fifty`, `${100 - lastInn.r} short of a ${ord(now.h + 1)} hundred`]);
      else if (lastInn.no && m.live) out.push([`${pl(100 - lastInn.r, 'run')} from a ${ord(now.h + 1)} ${f} hundred`, '']);
      if (before.hs && lastInn.r > before.hs.r) out.unshift([`New ${f} career best`, `Previous best ${hsStr(before.hs)}`]);
    }
  }
  if (today.wkts > 0 || now.wkts >= 10) {
    const ws = now.wkts >= 100 ? 50 : 25; const next = (Math.floor(now.wkts / ws) + 1) * ws;
    if (today.five > 0) out.unshift([`${ord(now.five)} ${f} five-wicket haul`, '']);
    if (now.wkts > 0) out.push([`${pl(next - now.wkts, 'wicket')} to ${next} ${f} wickets`, `Now ${fmt(now.wkts)}`]);
  }
  return out;
}

/* ---------- match view ---------- */
async function showMatch(lg, id) {
  view = 'match:' + id;
  $('#back').hidden = false;
  if (!lastMatch || lastMatch.id !== id) $('#app').innerHTML = '<p class="pad muted">Loading scorecard…</p>';
  let sel = null;
  const load = async () => {
    spin(true);
    try {
      const d = await getJSON(SUMMARY(lg, id));
      if (view !== 'match:' + id) return;
      const m = parseMatch(d); m.lg = lg; lastMatch = m;
      $('#title').textContent = m.teams.map(t => t.abbr).join(' v ');
      const inns = inningsList(m);
      if (sel === null || !inns.some(i => i.period === sel)) sel = inns.length ? inns[inns.length - 1].period : null;
      renderMatch(m, inns, sel, s => { sel = s; renderMatch(m, inns, sel); });
      stamp();
      if (m.state === 'post') clearTimeout(timer);
    } catch (e) {
      if (view === 'match:' + id && !lastMatch) $('#app').innerHTML = `<p class="pad err">Couldn't load this match (${esc(e.message)}).</p>`;
    } finally { spin(false); }
  };
  await load();
  if (!lastMatch || lastMatch.state !== 'post') schedule(load, lastMatch?.live ? LIVE_MS : LIST_MS);
}
function renderMatch(m, inns, sel, onSel) {
  if (onSel) renderMatch.onSel = onSel;
  const crease = m.live ? creasePlayers(m) : [];
  const cur = inns.find(i => i.period === sel);
  $('#app').innerHTML = `
    <section class="hero">
      <div class="desc">${esc(m.card)} · ${esc(m.fullDesc || m.headerDesc)}${m.venue ? ' · ' + esc(m.venue) : ''}</div>
      <div class="teams">${m.teams.map(t => `<div class="row${t.win ? ' win' : ''}">${t.logo ? `<img src="${esc(t.logo)}" alt="" onerror="this.remove()">` : ''}<span class="t">${esc(t.name)}</span><span class="s">${esc(t.score)}</span></div>`).join('')}</div>
      <div class="sum">${m.live ? '● ' : ''}${esc(m.statusSummary)}${m.session ? ' · ' + esc(m.session) : ''}</div>
    </section>
    ${crease.length ? `<section class="panel crease"><h2>At the crease · live career</h2>${crease.map(c => `
      <button class="p" data-pid="${esc(c.p.id)}"><span class="nm">${esc(c.p.name)}${c.tag ? ` <span class="muted">${esc(c.tag)}</span>` : ''}</span><span class="fig">${esc(c.fig)}</span>
      <span class="car" id="car-${esc(c.p.id)}">Loading career figures…</span><span class="ms" id="ms-${esc(c.p.id)}"></span></button>`).join('')}</section>` : ''}
    ${inns.length ? `<div class="tabs" role="tablist">${inns.map(i => `<button class="tab" role="tab" data-period="${i.period}" aria-selected="${i.period === sel}">${esc(i.team.abbr)} ${ord(i.n)} inns<small>${esc(totalStr(i))} ${esc(oversStr(i.overs))}</small></button>`).join('')}</div>` : '<p class="pad muted">The scorecard will appear once play starts.</p>'}
    ${cur ? scorecard(m, cur) : ''}
    ${notesBlock(m)}`;
  for (const c of crease) fillCrease(c, m);
}
function creasePlayers(m) {
  const out = []; const ps = Object.values(m.players); const period = m.period;
  const bat = ps.filter(p => p.teamId === m.battingTeamId && p.inns[period] && num(p.inns[period].g.batted) === 1 && num(p.inns[period].g.outs) === 0);
  const flagged = bat.filter(p => /striker/.test(p.activeName));
  for (const p of (flagged.length ? flagged : bat).slice(0, 2)) {
    const g = p.inns[period].g; out.push({ p, kind: 'bat', tag: p.activeName === 'striker' ? 'on strike' : '', fig: `${num(g.runs)}${'*'} (${num(g.ballsFaced)})` });
  }
  const bowl = ps.find(p => p.activeName === 'current bowler') || ps.find(p => p.activeName === 'previous bowler');
  if (bowl && bowl.inns[period]) { const g = bowl.inns[period].g; out.push({ p: bowl, kind: 'bowl', tag: bowl.activeName === 'current bowler' ? 'bowling' : 'previous over', fig: `${num(g.wickets)}/${num(g.conceded)} (${g.overs ?? 0})` }); }
  return out;
}
async function fillCrease(c, m) {
  const car = document.getElementById('car-' + c.p.id), ms = document.getElementById('ms-' + c.p.id);
  try {
    const cb = await careerBase(c.p, m); if (!car.isConnected) return;
    if (cb.err) { car.textContent = cb.err; return; }
    const k = careerNow(cb, c.p, m); const f = fmtName(m.card); const n = k.now;
    car.innerHTML = c.kind === 'bat'
      ? `${esc(f)}: <b>${fmt(n.runs)}</b> runs · avg <b>${avg(n.runs, n.outs)}</b> · <b>${n.h}</b> hundreds · HS <b>${esc(hsStr(n.hs))}</b>`
      : `${esc(f)}: <b>${fmt(n.wkts)}</b> wkts · avg <b>${avg(n.conc, n.wkts)}</b> · <b>${n.five}</b> five-fors · best <b>${esc(bbStr(n.bb))}</b>`;
    const top = milestones(k, m).find(([t]) => c.kind === 'bat' ? /run|hundred|fifty|best/.test(t) : /wicket|five/.test(t));
    ms.textContent = top ? top[0] : '';
  } catch (e) { if (car.isConnected) car.textContent = "Couldn't load career figures."; }
}
function scorecard(m, inn) {
  const live = m.live && inn.period === m.period;
  const bats = battersIn(m, inn);
  const dnb = Object.values(m.players).filter(p => p.teamId === inn.team.id && !bats.includes(p) && p.inns[inn.period]);
  const sum = bats.reduce((s, p) => s + num(p.inns[inn.period].g.runs), 0);
  const extras = inn.runs - sum;
  const bowls = bowlersIn(m, inn);
  const part = m.cards.find(c => c.headline === 'Partnerships' && +c.inningsNumber === inn.period && c.teamName === inn.team.name);
  const ex = m.cards.find(c => c.headline === 'Batting' && +c.inningsNumber === inn.period);
  return `<section class="panel"><h2>${esc(inn.team.name)} ${ord(inn.n)} innings</h2>
    <div class="scroll"><table><thead><tr><th>Batter</th><th>R</th><th>B</th><th>4s</th><th>6s</th><th>SR</th></tr></thead><tbody>
    ${bats.map(p => { const g = p.inns[inn.period].g; const dm = dismissal(p, inn.period, live);
      return `<tr class="${!dm.out && live ? 'bat' : ''}"><td class="n"><button class="pl" data-pid="${esc(p.id)}">${esc(p.name)}${p.captain ? ' (c)' : ''}</button><span class="how">${esc(dm.text)}</span></td>
      <td class="r">${num(g.runs)}${dm.out ? '' : '*'}</td><td>${num(g.ballsFaced)}</td><td>${num(g.fours)}</td><td>${num(g.sixes)}</td><td>${esc(g.strikeRate ?? '')}</td></tr>`; }).join('')}
    </tbody></table></div>
    <div class="tot"><span>Extras ${ex && ex.extras ? esc(ex.extras) : ''}</span><span>${extras >= 0 ? extras : ''}</span></div>
    <div class="tot"><span>Total</span><span>${esc(totalStr(inn))} ${esc(oversStr(inn.overs))}</span></div>
    ${dnb.length && inn.wkts < 10 ? `<p class="small">Yet to bat / did not bat: ${dnb.map(p => `<button class="pl" data-pid="${esc(p.id)}">${esc(p.short)}</button>`).join(', ')}</p>` : ''}
    <div class="scroll"><table><thead><tr><th>Bowler</th><th>O</th><th>M</th><th>R</th><th>W</th><th>Econ</th><th>0s</th></tr></thead><tbody>
    ${bowls.map(p => { const g = p.inns[inn.period].g;
      return `<tr><td class="n"><button class="pl" data-pid="${esc(p.id)}">${esc(p.name)}</button>${num(g.wides) || num(g.noballs) ? `<span class="how">${num(g.wides)}w ${num(g.noballs)}nb</span>` : ''}</td>
      <td>${esc(g.overs ?? '')}</td><td>${num(g.maidens)}</td><td>${num(g.conceded)}</td><td class="r">${num(g.wickets)}</td><td>${esc(g.economyRate ?? '')}</td><td>${num(g.dots)}</td></tr>`; }).join('')}
    </tbody></table></div>
    ${part && part.playerDetails?.length ? `<h2 class="sec">Partnerships</h2><table><tbody>${part.playerDetails.map(x => `<tr><td>${esc(x.partnershipWicketName)} wkt<span class="how">${esc(x.player1Name)} ${esc(x.player1Runs)}, ${esc(x.player2Name)} ${esc(x.player2Runs)}</span></td><td class="r">${esc(x.partnershipRuns)}</td><td>${esc(x.partnershipOvers)} ov</td></tr>`).join('')}</tbody></table>` : ''}
  </section>`;
}
function notesBlock(m) {
  const pick = m.notes.filter(n => ['toss', 'hoursofplay', 'matchdays'].includes(n.type));
  return pick.length ? `<section class="panel"><h2>Match info</h2>${pick.map(n => `<p class="small">${esc(plain(n.text))}</p>`).join('')}</section>` : '';
}

/* ---------- player sheet ---------- */
async function openPlayer(pid) {
  const m = lastMatch; const p = m?.players[pid]; if (!p) return;
  const sheet = $('#sheet'), body = $('#sheet-body');
  sheet.hidden = false; document.body.style.overflow = 'hidden';
  const head = `<div class="ph">${p.img ? `<img src="${esc(p.img)}" alt="" onerror="this.remove()">` : ''}<div><h2 id="sheet-title">${esc(p.name)}</h2><p>${esc(p.team)}${p.role ? ' · ' + esc(p.role) : ''}</p><p>${esc(p.style)}</p></div></div>
    <span class="fmt">${esc(fmtName(m.card))} career, live</span>`;
  body.innerHTML = head + '<p class="muted">Working out career figures…</p>' + thisMatch(p, m);
  $('#sheet-close').focus();
  try {
    const cb = await careerBase(p, m);
    if (sheet.hidden || lastMatch !== m) return;
    if (cb.err) { body.innerHTML = head + `<p class="warn">${esc(cb.err)}</p>` + thisMatch(p, m); return; }
    const k = careerNow(cb, p, m); const b = k.before, n = k.now;
    const delta = (a, z, dp = 0) => { const d = z - a; if (!isFinite(d) || Math.abs(d) < (dp ? 0.005 : 1)) return ''; return `<i class="${d < 0 ? 'dn' : ''}">${d > 0 ? '+' : ''}${dp ? d.toFixed(dp) : fmt(d)}</i>`; };
    const ba = n.outs ? n.runs / n.outs : 0, bb = b.outs ? b.runs / b.outs : 0;
    const wa = n.wkts ? n.conc / n.wkts : 0, wb = b.wkts ? b.conc / b.wkts : 0;
    const showBowl = n.wkts > 0 || k.today.balls > 0;
    const ms = milestones(k, m);
    body.innerHTML = head + `
      <div class="big">
        <div><b>${fmt(n.matches)}</b><span>Matches</span></div>
        <div><b>${fmt(n.runs)}</b><span>Runs</span>${delta(b.runs, n.runs)}</div>
        <div><b>${avg(n.runs, n.outs)}</b><span>Average</span>${b.outs ? delta(bb, ba, 2) : ''}</div>
        <div><b>${n.h}/${n.f}</b><span>100s / 50s</span>${n.h > b.h ? `<i>+${n.h - b.h} hundred${n.h - b.h > 1 ? "s" : ""}</i>` : n.f > b.f ? `<i>+${n.f - b.f} fifty</i>` : ""}</div>
        <div><b>${esc(hsStr(n.hs))}</b><span>Highest</span></div>
        ${showBowl ? `<div><b>${fmt(n.wkts)}</b><span>Wickets</span>${delta(b.wkts, n.wkts)}</div><div><b>${avg(n.conc, n.wkts)}</b><span>Bowl avg</span>${b.wkts ? delta(wb, wa, 2) : ''}</div><div><b>${esc(bbStr(n.bb))}</b><span>Best</span></div>` : `<div><b>${fmt(n.ct)}</b><span>Catches</span>${delta(b.ct, n.ct)}</div>`}
      </div>
      ${ms.length ? `<ul class="mls">${ms.map(([t, s]) => `<li>${esc(t)}${s ? `<small>${esc(s)}</small>` : ''}</li>`).join('')}</ul>` : ''}
      ${cb.info.gapWarn ? `<p class="warn">${esc(cb.info.gapWarn)}</p>` : ''}
      ${thisMatch(p, m)}
      <p class="src">Before this match: ${fmt(b.runs)} runs at ${avg(b.runs, b.outs)}${b.wkts ? `, ${fmt(b.wkts)} wickets at ${avg(b.conc, b.wkts)}` : ''}.<br>
      Source: <a href="https://en.wikipedia.org/w/index.php?oldid=${encodeURIComponent(cb.info.revid)}" target="_blank" rel="noopener">Wikipedia, version of ${new Date(cb.info.revAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</a> (saved before this match began; figures marked as of ${cb.info.asOf ? new Date(cb.info.asOf).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : 'an unknown date'})${cb.info.skipped ? `, which already counted ${cb.info.skipped} later match${cb.info.skipped > 1 ? 'es' : ''}` : ''}${cb.info.added.length ? `, plus ${cb.info.added.length} later match${cb.info.added.length > 1 ? 'es' : ''} from ESPN` : ''}${cb.info.includesThis ? '. Wikipedia was updated during this match, so its figures are shown as they are' : ', plus this match live from ESPN'}. Averages are worked out from runs and dismissals.</p>
      <div class="chk" id="chk"><b>Double-check</b><span class="muted">Checking Wikipedia's latest figures…</span></div>`;
    crossCheck(p, m, cb, k);
  } catch (e) {
    if (!sheet.hidden) body.innerHTML = head + `<p class="warn">Couldn't load career figures (${esc(e.message)}).</p>` + thisMatch(p, m);
  }
}
/* Second opinion: compare our figure with Wikipedia's current info box and link to Cricinfo. */
async function crossCheck(p, m, cb, k) {
  const el = () => document.getElementById('chk');
  const links = `<a href="https://www.espncricinfo.com/ci/content/player/${encodeURIComponent(p.id)}.html" target="_blank" rel="noopener">Cricinfo profile</a> · <a href="https://en.wikipedia.org/wiki/${encodeURIComponent(cb.info.title.replace(/ /g, '_'))}" target="_blank" rel="noopener">Wikipedia now</a>`;
  try {
    const cur = await wikiCareer(cb.info.title);
    const cc = cur.cols[cb.info.label]; if (!el()) return;
    if (!cc) { el().innerHTML = `<b>Double-check</b><span>${links}</span>`; return; }
    const n = k.now, b = k.before; const rows = [];
    const cmp = (name, ours, theirs, pre) => {
      const ok = ours === theirs;
      const note = ok ? 'matches' : theirs === pre ? "Wikipedia hasn't added this match yet" : 'differs: Wikipedia may be mid-update; check Cricinfo';
      rows.push(`<li class="${ok ? 'ok' : theirs === pre ? '' : 'bad'}"><span>${esc(name)}</span><b>${esc(fmt(ours))}</b><span>Wikipedia now: ${esc(fmt(theirs))} · ${esc(note)}</span></li>`);
    };
    cmp('Hundreds', n.h, cc.h, b.h); cmp('Runs', n.runs, cc.runs, b.runs); cmp('Matches', n.matches, cc.matches, b.matches);
    if (n.wkts || cc.wkts) cmp('Wickets', n.wkts, cc.wkts, b.wkts);
    el().innerHTML = `<b>Double-check</b><ul>${rows.join('')}</ul><span>${links}</span>`;
  } catch { if (el()) el().innerHTML = `<b>Double-check</b><span class="muted">Couldn't reach Wikipedia right now.</span><span>${links}</span>`; }
}
function thisMatch(p, m) {
  const blocks = [];
  for (const [period, x] of Object.entries(p.inns).sort((a, b) => a[0] - b[0])) {
    const g = x.g; const inn = inningsList(m).find(i => i.period === +period); const lbl = inn ? `${inn.team.abbr} ${ord(inn.n)} inns` : `Innings ${period}`;
    if (num(g.batted) === 1) {
      const dm = dismissal(p, period, m.live && +period === m.period);
      const rs = (x.bat?.runsSummary || []).map(num); const labels = ['Dots', '1s', '2s', '3s', '4s', '5s', '6s'];
      const balls = num(g.ballsFaced) || 1;
      const bars = rs.slice(0, 7).map((v, i) => [labels[i], v]).filter(([l, v]) => v > 0 || ['Dots', '1s', '4s', '6s'].includes(l));
      const kv = [['Control', x.bat?.controlPercentage != null ? x.bat.controlPercentage + '%' : null], ['Dot balls', x.bat?.dotBallPercentage != null ? x.bat.dotBallPercentage + '%' : null],
        ['Strike rate', g.strikeRate], ['Minutes', num(g.minutes) || null], ['Favourite shot', x.bat?.preferredShot?.shotName ? `${x.bat.preferredShot.shotName} (${x.bat.preferredShot.runs} off ${x.bat.preferredShot.ballsFaced})` : null]].filter(([, v]) => v != null && v !== '');
      blocks.push(`<div class="inn"><div class="h"><span>${esc(lbl)} · batting<br><small class="muted">${esc(dm.text)}</small></span><b>${num(g.runs)}${dm.out ? '' : '*'} (${num(g.ballsFaced)})</b></div>
        <div class="kv">${kv.map(([k, v]) => `<span>${esc(k)} <b>${esc(v)}</b></span>`).join('')}</div>
        ${rs.length ? `<div class="bars">${bars.map(([l, v]) => `<div class="bar"><span>${l}</span><span><em style="width:${Math.min(100, v / balls * 100).toFixed(1)}%"></em></span><b>${v}</b></div>`).join('')}</div>` : ''}</div>`);
    }
    if (x.bowl && num(g.bowled) === 1) {
      const r = x.bowl.overallRhb, l = x.bowl.overallLhb;
      const split = (o, h) => o && o.balls ? `<span>vs ${h} <b>${o.wickets}/${o.conceded} off ${o.balls} balls</b></span>` : '';
      blocks.push(`<div class="inn"><div class="h"><span>${esc(lbl)} · bowling</span><b>${num(g.wickets)}/${num(g.conceded)} (${esc(g.overs ?? '')})</b></div>
        <div class="kv"><span>Econ <b>${esc(g.economyRate ?? '')}</b></span><span>Dots <b>${num(g.dots)}</b></span><span>Maidens <b>${num(g.maidens)}</b></span>${num(g.foursConceded) ? `<span>4s conceded <b>${num(g.foursConceded)}</b></span>` : ''}${split(r, 'right-handers')}${split(l, 'left-handers')}</div></div>`);
    }
  }
  const ct = Object.values(p.inns).reduce((s, x) => s + num(x.g.caught), 0), stp = Object.values(p.inns).reduce((s, x) => s + num(x.g.stumped), 0);
  return `<h3 class="sec">This match</h3>${blocks.join('') || '<p class="muted">Hasn\'t batted or bowled yet.</p>'}${ct || stp ? `<p class="small">Fielding: ${ct} catch${ct === 1 ? '' : 'es'}${stp ? `, ${stp} stumping${stp > 1 ? 's' : ''}` : ''}</p>` : ''}`;
}
function closeSheet() { $('#sheet').hidden = true; document.body.style.overflow = ''; }

/* ---------- plumbing ---------- */
function spin(on) { $('#refresh').classList.toggle('spin', on); }
function stamp() { $('#updated').textContent = 'Updated ' + new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); }
function schedule(fn, ms) {
  clearTimeout(timer);
  const tick = async () => { if (!document.hidden) await fn(); timer = setTimeout(tick, ms); };
  timer = setTimeout(tick, ms);
}
function route() {
  clearTimeout(timer); closeSheet();
  const h = location.hash.slice(1); const m = h.match(/^m-(\d+)-(\d+)$/);
  if (m) showMatch(m[1], m[2]); else showList();
}
document.addEventListener('click', e => {
  const chip = e.target.closest('.chip');
  if (chip) { const k = chip.dataset.k; prefs[k] = chip.dataset.v === 'toggle' ? !prefs[k] : chip.dataset.v; store.set('crease.prefs', prefs); showList(); return; }
  const tab = e.target.closest('.tab'); if (tab && lastMatch) { renderMatch.onSel?.(+tab.dataset.period); return; }
  const pl = e.target.closest('[data-pid]'); if (pl) { openPlayer(pl.dataset.pid); return; }
  if (e.target.id === 'sheet') closeSheet();
});
$('#sheet-close').addEventListener('click', closeSheet);
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });
$('#back').addEventListener('click', () => { if (history.length > 1) history.back(); else location.hash = ''; });
$('#refresh').addEventListener('click', route);
document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('#refresh').classList.contains('spin')) { const s = $('#sheet').hidden; if (s) route(); } });
addEventListener('hashchange', route);
route();
})();
