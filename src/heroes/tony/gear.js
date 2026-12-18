import { nova, chill, slamOnWall, stackBuff } from '../common.js';

/**
 * Tony's gear sets: one per map, each built around one ability, dropped by that
 * map's Crime Titans (see data/gear.js). Bonuses at 2 / 3 / 5 pieces worn; k (×1 → ×2) grows with the
 * average tier of the pieces you wear from the set.
 */
const r = (v) => Math.round(v);

/**
 * Dragon Dance (5): a hidden, never-ending buff whose stats() hook runs every
 * frame (see computeStats). It builds momentum while Tony walks and loses it
 * when he stops, and grows Spinning Lariat's radius with it.
 */
function dragonDance(run, k) {
  if (run.buffs._tonyDance) return;
  run.buffs._tonyDance = {
    t: Infinity, max: Infinity, m: 0, on: 0, last: run.time,
    stats: (s, b, rr) => {
      const dt = rr.time - b.last;
      b.last = rr.time;
      const a = rr.abilityById('lariat');
      if (!a || dt <= 0) return;
      b.m = Math.max(0, Math.min(1, b.m + (rr.player.moving ? dt / 2 : -dt)));
      const want = b.m * 0.5 * k;
      a.inc.area = (a.inc.area ?? 0) + want - b.on;
      b.on = want;
      if (b.m > 0.5 && Math.random() < dt * 12) rr.fx.burst(rr.player.x, 0.6, rr.player.z, '#ff4a2a', 1, 2, 0.4, 0.7, -2);
    },
  };
}

/**
 * Top Rope (Ironworker 5): a hidden, never-ending buff that watches Tony's feet. Leaving a
 * floor and landing on one 1.5m+ lower fires a free Ground Pound (the amp gives it the bonus).
 */
function topRope(run) {
  if (run.buffs._tonyTopRope) return;
  run.buffs._tonyTopRope = {
    t: Infinity, max: Infinity, air: false, from: 0, last: 0, next: 0,
    stats: (s, b, rr) => {
      const p = rr.player;
      // the floor he last stood on (not p.ground: past the ledge that's already the floor below)
      if (!p.grounded) { if (!b.air) { b.air = true; b.from = b.last; } return; }
      b.last = p.y;
      if (!b.air) return;
      b.air = false;
      const a = rr.abilityById('ground_pound');
      if (!a || p.dead || b.from - p.y < 1.5 || rr.time < b.next) return;
      b.next = rr.time + 1;
      rr.counters.tonyTopRope = rr.time + 0.2;
      rr.later(0, () => { if (!p.dead && rr.mobs.count(p.x, p.z, a.stat('area'))) a.def.fire(rr, a); });
    },
  };
}

export const TONY_GEAR = [
  {
    id: 'corner_bar', map: 'little_italy', name: 'Corner Bar', icon: '🍺', focus: 'haymaker', focusName: 'Haymaker',
    pieces: ['Bartender\'s Flat Cap', 'Brass Knuckle Mittens', 'Beer-Stained Bib', 'Barstool Diaper', 'Last-Call Booties'],
    bonus: {
      2: { desc: (k) => `Haymaker swings ${r(20 * k)}% faster and has +${r(10 * k)}% area.`,
        apply: (c, k) => { c.abil('haymaker', 'cooldown', 'pct', 20 * k); c.abil('haymaker', 'area', 'pct', 10 * k); } },
      3: { desc: () => 'Haymaker swings are 50% wider (a big roundhouse).', apply: (c) => c.flag('tonyWideSwing', true) },
      5: { desc: (k) => `Every 4th Haymaker also sends a shockwave all around Tony: 1.8× Haymaker's reach, ×${(1.5 * k).toFixed(1)} its damage, stuns 0.5s and knocks thugs into the walls (slams).`,
        apply: (c, k) => c.flag('tonyShockwave', 1.5 * k) },
    },
  },
  {
    id: 'dock_worker', map: 'the_docks', name: 'Dock Worker', icon: '⚓', focus: 'headlock', focusName: 'Headlock',
    pieces: ['Stevedore Beanie', 'Cargo Net Mittens', 'Rope-Burn Bib', 'Bilge Diaper', 'Gangplank Booties'],
    bonus: {
      2: { desc: (k) => `Headlock gets +${r(20 * k)}% Recharge Rate and throws ${r(15 * k)}% farther.`,
        apply: (c, k) => { c.abil('headlock', 'cooldown', 'pct', 20 * k); c.abil('headlock', 'range', 'pct', 15 * k); } },
      3: { desc: () => 'Cargo Hook: Headlock grabs from 50% farther away, and a thrown thug that hits a wall slams for double.',
        apply: (c) => { c.flag('tonyGrabReach', 1.5); c.flag('tonyThrowSlam', true); } },
      5: { desc: (k) => `Man Overboard: every Headlock landing sends out a shockwave. Everything within twice the landing area takes ×${(0.5 * k).toFixed(1)} Headlock's damage and is blasted away into the walls (slams).`,
        apply: (c, k) => c.flag('tonyLandWave', 0.5 * k) },
    },
  },
  {
    // (focus moved from Clap Back to Iron Belly: the set was always about the belly; Clap Back has its own set now)
    id: 'bouncer', map: 'casino_row', name: 'The Bouncer', icon: '🕴️', focus: 'iron_belly', focusName: 'Iron Belly', focusStat: 'power',
    pieces: ['Velvet Rope Cap', 'No-Entry Mittens', 'Guest-List Bib', 'Doorman\'s Diaper', 'Kick-Out Booties'],
    bonus: {
      2: { desc: (k) => `Iron Belly shields for +${r(30 * k)}% and recharges ${r(15 * k)}% faster.`,
        apply: (c, k) => { c.abil('iron_belly', 'power', 'pct', 30 * k); c.abil('iron_belly', 'cooldown', 'pct', 15 * k); } },
      3: { desc: () => 'Belly Bump: every Iron Belly flex bumps everything within 4m away, stunned 0.8s, for damage equal to the shield (wall slams hit again).',
        apply: (c) => c.link('iron_belly', null, 'fire', 1, (run, p, ev) => {
          const a = ev.src, dmg = a.stat('power');
          nova(run, a, { r: 4, dmg, knock: 7, root: 0.8, color: '#fff6a0', onHit: (m) => slamOnWall(run, m, a, dmg) });
        }, { icd: 0 }) },
      5: { desc: (k) => `Running a Tab: ${r(40 * k)}% of all damage you take goes on the tab. When it reaches 10% of your max HP, Tony throws everyone out: a shockwave (radius 7) for 5× the tab, stunning 1s (anyone thrown into a wall takes another 2× the tab), and heals 25% of it.`,
        apply: (c, k) => c.link('*', null, 'hurt', 1, (run, p, ev) => {
          const cn = run.counters;
          cn.tonyTab = (cn.tonyTab ?? 0) + ev.dmg * 0.4 * k;
          if (cn.tonyTab < run.stats.maxHp * 0.1) return;
          const tab = cn.tonyTab;
          cn.tonyTab = 0;
          const src = run.abilityById('clap_back') ?? run.abilityById('iron_belly') ?? null;
          nova(run, src, { r: 7, dmg: tab * 5 * run.stats.dmg, knock: 9, root: 1, color: '#ffd23f',
            onHit: (m) => slamOnWall(run, m, src, tab * 2 * run.stats.dmg) });
          run.heal(tab * 0.25);
          run.shake(0.25);
        }, { icd: 0 }) },
    },
  },
  {
    id: 'dragon_dance', map: 'chinatown', name: 'Dragon Dance', icon: '🐲', focus: 'lariat', focusName: 'Spinning Lariat',
    pieces: ['Lion-Head Cap', 'Firecracker Mittens', 'Red Silk Bib', 'Lucky Dragon Diaper', 'Paper-Lantern Booties'],
    bonus: {
      2: { desc: (k) => `Spinning Lariat +1 fist and +${r(20 * k)}% damage.`,
        apply: (c, k) => { c.abil('lariat', 'count', 'add', 1); c.abil('lariat', 'damage', 'pct', 20 * k); } },
      3: { desc: () => 'Spinning Lariat hits slow thugs by 35% for 1.5s.',
        apply: (c) => c.link('lariat', null, 'hit', 1, (run, p, ev) => chill(ev.m, 0.35, 1.5), { icd: 0 }) },
      5: { desc: (k) => `The dance: while you keep moving, Spinning Lariat builds up over 2s to +${r(50 * k)}% radius and +${r(30 * k)}% damage. It winds back down when you stop.`,
        apply: (c, k) => {
          c.link('lariat', null, 'hit', 1, (run) => dragonDance(run, k), { icd: 1 });
          c.amp((run, m, a) => (a?.def?.id === 'lariat' ? (run.buffs._tonyDance?.m ?? 0) * 0.3 * k : 0));
        } },
    },
  },
  {
    id: 'strongman', map: 'coney_island', name: 'Strongman', icon: '🏋️', focus: 'bull_rush', focusName: 'Bull Rush',
    pieces: ['Carny Bowler', 'Barbell Mittens', 'Leopard-Print Bib', 'Singlet Diaper', 'Boardwalk Booties'],
    bonus: {
      2: { desc: (k) => `Bull Rush gets +${r(20 * k)}% Recharge Rate and charges ${r(15 * k)}% farther.`,
        apply: (c, k) => { c.abil('bull_rush', 'cooldown', 'pct', 20 * k); c.abil('bull_rush', 'range', 'pct', 15 * k); } },
      3: { desc: () => 'Stampede: Bull Rush stuns everyone it bowls over for 0.6s, and every thug it bowls over takes 0.3s off its cooldown.',
        apply: (c) => {
          c.flag('tonyRushStun', 0.6);
          c.link('bull_rush', null, 'hit', 1, (run, p, ev) => { ev.src.cd = Math.max(0, ev.src.cd - 0.3); }, { icd: 0 });
        } },
      5: { desc: (k) => `Bull Rush cracks the street: its path becomes a quake trail for 3s that slows by 40% and deals ${r(25 * k)}% of Bull Rush's damage per second.`,
        apply: (c, k) => c.flag('tonyQuakeTrail', 0.25 * k) },
    },
  },
  {
    id: 'ironworker', map: 'the_heights', name: 'Ironworker', icon: '🏗️', focus: 'ground_pound', focusName: 'Ground Pound',
    pieces: ['Hard-Hat Bonnet', 'Rivet Mittens', 'Safety-Vest Bib', 'Girder Diaper', 'Steel-Toe Booties'],
    bonus: {
      2: { desc: (k) => `Ground Pound +${r(25 * k)}% damage.`, apply: (c, k) => c.abil('ground_pound', 'damage', 'pct', 25 * k) },
      3: { desc: () => 'Ground Pound shakes a 25% bigger area.', apply: (c) => c.abil('ground_pound', 'area', 'pct', 25) },
      5: { desc: (k) => `Top Rope: drop 1.5m+ off a ledge (a roof, a deck, an island) next to thugs and you land in a free Ground Pound with +${r(50 * k)}% damage, and the street cracks into rubble (slows, hurts) for 3s.`,
        apply: (c, k) => {
          c.flag('tonyQuake', true);
          c.link('ground_pound', null, 'fire', 1, (run) => topRope(run), { icd: 1 });
          c.amp((run, m, a) => (a?.def?.id === 'ground_pound' && run.time < (run.counters.tonyTopRope ?? -1) ? 0.5 * k : 0));
        } },
    },
  },
  {
    id: 'rubble_rouser', map: 'the_quarry', name: 'Rubble Rouser', icon: '🪨', focus: 'bottle', focusName: 'Bottle Smash',
    pieces: ['Dust-Mask Bonnet', 'Gravel Mittens', 'Grit Bib', 'Sandbag Diaper', 'Scree Booties'],
    bonus: {
      2: { desc: (k) => `Bottle Smash +${r(25 * k)}% damage and +2 shards.`,
        apply: (c, k) => { c.abil('bottle', 'damage', 'pct', 25 * k); c.abil('bottle', 'count', 'add', 2); } },
      3: { desc: () => 'Broken Glass: every Bottle Smash leaves a patch of glass for 3s that slows thugs by 30% and cuts them (25% of its damage per second).',
        apply: (c) => c.link('bottle', null, 'explode', 1, (run, p, ev) => run.zone({ x: ev.x, z: ev.z, r: ev.r, life: 3, dps: ev.src.stat('damage') * 0.25, slow: 0.3, kind: 'glass', ability: ev.src }), { icd: 0 }) },
      5: { desc: (k) => `Rockslide: every 3rd Bottle Smash is a boulder: twice the size, ×${(2.5 * k).toFixed(1)} damage, and it stuns everything it lands on for 0.8s.`,
        apply: (c, k) => c.link('bottle', null, 'fire', 1, (run, p, ev) => {
          const cn = run.counters;
          cn.tonyRock = (cn.tonyRock ?? 0) + 1;
          if (cn.tonyRock % 3 || ev.x == null) return;
          const a = ev.src, x = ev.x, z = ev.z;
          run.later(0.55, () => {
            nova(run, a, { x, z, r: a.stat('area') * 2, dmg: a.stat('damage') * 2.5 * k, knock: 6, root: 0.8, color: '#8a7e6a' });
            run.fx.burst(x, 0.4, z, '#8a7e6a', 18, 6);
            run.shake(0.2);
          });
        }, { icd: 0 }) },
    },
  },
  {
    id: 'crowd_pleaser', map: 'the_colosseum', name: 'Crowd Pleaser', icon: '👏', focus: 'clap_back', focusName: 'Clap Back', focusStat: 'area',
    pieces: ['Champion Belt Cap', 'Taped Mittens', 'Sweat-Towel Bib', 'Satin-Trunks Diaper', 'Ring Booties'],
    bonus: {
      2: { desc: (k) => `Clap Back +${r(25 * k)}% area and +${r(20 * k)}% Recharge Rate.`,
        apply: (c, k) => { c.abil('clap_back', 'area', 'pct', 25 * k); c.abil('clap_back', 'cooldown', 'pct', 20 * k); } },
      3: { desc: () => 'Encore: every Clap Back claps twice. The second clap comes 0.5s later at 60% damage and half the stun.',
        apply: (c) => c.link('clap_back', null, 'fire', 1, (run, p, ev) => {
          const a = ev.src;
          run.later(0.5, () => { if (!run.player.dead) nova(run, a, { r: a.stat('area'), dmg: a.stat('damage') * 0.6, knock: 2, root: a.stat('duration') * 0.5, color: '#fff6a0' }); });
        }, { icd: 0 }) },
      5: { desc: (k) => `The Crowd Goes Wild: every thug a Clap Back stuns pumps you up for 6s: +${(3 * k).toFixed(1)}% damage and +1% move speed per thug, up to 15.`,
        apply: (c, k) => c.link('clap_back', null, 'hit', 1, (run) => stackBuff(run, '_tonyCrowd', 6, 15, (s, n) => { s.dmg += 0.03 * k * n; s.speedPct += 0.01 * n; }), { icd: 0 }) },
    },
  },
];
