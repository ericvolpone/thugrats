/**
 * Balance lab: every ability on its own, measured the same way.
 *   thugrats.balance()                  all heroes (a few minutes)
 *   thugrats.balance({heroes: ['lenny']})
 * For each ability, at level 1 and after LVL_UPS upgrades (rare rolls, round-robin
 * over what it can take), two seeded 40 s tests with a fresh profile (no talents,
 * gear, items or level-ups) and an unkillable hero who stands still:
 *   single  one target with huge HP walking in from 6 m (boss-style damage)
 *   crowd   CROWD thugs with CROWD_HP each, topped back up as they die (clear speed)
 * Reports useful damage per second (overkill removed) for each, plus the ability's
 * base numbers. Nothing touches the save.
 */
import { HEROES } from '../heroes/index.js';
import { mapById } from '../data/maps.js';
import { Run } from '../game/run.js';
import { Save } from '../save.js';
import { silenceSfx } from '../audio.js';
import { mulberry32, TAU } from '../util.js';
import { freshProfile, stubUi, warmCaches } from './smoke.js';
import { CONTRA_BY_ID } from '../data/contraband.js';

const DT = 1 / 30;
const SECS = 40;
const LVL_UPS = 7;      // "mid-run": level 8
const UP_TIER = 2;      // rare rolls
const CROWD = 25;
const CROWD_HP = 250;
const SINGLE_HP = 1e7;
const MAP = 'little_italy';

const idle = { move: () => ({ x: 0, y: 0 }), turn: () => 0, jump: () => false, signature: () => false };
/**
 * {circle: true}: a kiting hero instead of a statue. Runs a loop about 7 m across
 * (one lap every ~6 s) and double-jumps every 3 s: what a speed hero (Wheels) is for.
 */
function circling() {
  let t = 0, j = 0;
  return {
    move: () => { t += DT; return { x: Math.cos(t * 1.05), y: Math.sin(t * 1.05) }; },
    turn: () => 0, signature: () => false,
    jump: () => { j += DT; const k = j % 3; return (k < DT * 1.01) || (Math.abs(k - 0.35) < DT * 0.51); },
  };
}
const nextFrame = () => new Promise((res) => setTimeout(res, 0));

function levelUp(a, n) {
  for (let i = 0, k = 0; i < n && k < 50; k++) {
    const ups = a.def.upgrades.filter((u) => a.canOffer(u, UP_TIER));
    if (!ups.length) break;
    const up = ups[i % ups.length];
    a.applyUpgrade(up, UP_TIER);
    i++;
  }
}

async function test(hero, def, ups, mode, contra = false, circle = false) {
  const realRandom = Math.random;
  const rng = mulberry32(1234 + def.id.length * 17 + (mode === 'crowd' ? 7 : 0));
  const restore = Save.sandbox(freshProfile());
  silenceSfx(true);
  const out = { dps: 0, raw: 0, kills: 0, err: null };
  let r;
  try {
    Math.random = rng;
    const map = mapById(MAP);
    r = new Run({ hero, map, diff: 0, input: circle ? circling() : idle, ui: stubUi() });
    r.hurtPlayer = () => {};
    r.end = () => { r.ended = true; };
    r.addXp = () => {};
    r.updateDirector = () => {};
    r.abilities.length = 0;
    r.addAbility(def);
    const a = r.abilities[r.abilities.length - 1];
    levelUp(a, ups);
    if (contra) { const cb = CONTRA_BY_ID.get(`cb_${def.id}`); if (cb) r.addItem(cb, 4, 1); }
    const p = r.player;
    const types = map.roster.slice(0, 2).map((x) => x.mob);
    const spawn = (hp, dist) => {
      const ang = Math.random() * TAU;
      const m = r.mobs.spawn(types[Math.floor(Math.random() * types.length)], p.x + Math.sin(ang) * dist, p.z + Math.cos(ang) * dist);
      m.hp = m.maxHp = hp;
      m.xp = 0;
      return m;
    };
    if (mode === 'single') spawn(SINGLE_HP, 6);
    const total = Math.round(SECS / DT);
    for (let s = 0; s < total && !r.ended; s++) {
      if (mode === 'crowd') {
        let alive = 0;
        for (const m of r.mobs.list) if (!m.dead && m.tier < 2) alive++;
        for (; alive < CROWD; alive++) spawn(CROWD_HP, 6 + Math.random() * 8);
      }
      if (r.seat.choice) r.seat.choice = null;
      r.paused = false;
      r.update(DT);
      if (s % 300 === 299) { Math.random = realRandom; await nextFrame(); Math.random = rng; }
    }
    let dmg = 0, over = 0;
    const mine = (k) => k === def.id || k.endsWith(`<${def.id}`) || k.startsWith(`${def.id}<`);
    for (const [k, v] of Object.entries(r.dmgBy)) if (mine(k)) dmg += v;
    for (const [k, v] of Object.entries(r.overBy ?? {})) if (mine(k)) over += v;
    out.raw = Math.round(dmg / r.time);
    out.dps = Math.round((dmg - over) / r.time);
    out.kills = r.kills ?? 0;
  } catch (e) {
    out.err = e.message;
    console.error('[balance]', hero.id, def.id, mode, e);
  } finally {
    Math.random = realRandom;
    silenceSfx(false);
    restore();
    try { r?.dispose?.(); } catch { /* ignore */ }
  }
  return out;
}

export async function balance(opts = {}) {
  warmCaches();
  const heroes = HEROES.filter((h) => !opts.heroes || opts.heroes.includes(h.id));
  const rows = [];
  for (const hero of heroes) {
    for (const def of hero.abilities) {
      const row = { hero: hero.id, id: def.id, name: def.name, tags: def.tags.join(' '), base: { ...def.base } };
      const levels = [['L1', 0, false], ['L8', LVL_UPS, false]];
      if (opts.contra) levels.push(['CB', LVL_UPS, true]); // level 8 plus one copy of its Contraband
      for (const [lvl, ups, cb] of levels) {
        for (const mode of ['single', 'crowd']) {
          const t = await test(hero, def, ups, mode, cb, !!opts.circle);
          row[`${lvl}_${mode}`] = t.dps;
          if (mode === 'crowd') row[`${lvl}_kills`] = t.kills;
          if (t.err) row.err = t.err;
        }
      }
      rows.push(row);
      opts.onRow?.(row);
    }
  }
  console.table(rows.map(({ base, ...r }) => r));
  window.__balance = rows;
  return rows;
}
