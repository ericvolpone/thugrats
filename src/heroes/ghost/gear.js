import { boltFrom, nova, chill, liveBoost, upHigh } from '../common.js';
import { markMob } from './talents.js';

/**
 * Lucy's gear sets: one per map, each built around one ability, dropped by that
 * map's Crime Titans (see data/gear.js). Bonuses at 2 / 3 / 5 pieces worn; k (×1 → ×2) grows with the
 * average tier of the pieces you wear from the set. The 5-piece behaviours are
 * flags read in ghost/abilities.js (execChain, trapRearm, knifeReturn,
 * cloakOutCrit, and the Mark flags cashCd / trapMarks in talents.js) or links
 * (Fun House Mirror). Shadow Clan's Cloak hooks also fire on Vanish's Cloak.
 */
const r = (v) => Math.round(v);

export const GHOST_GEAR = [
  {
    id: 'ghost_back_alley', map: 'little_italy', name: 'Back Alley', icon: '🧶', focus: 'garrote', focusName: 'Garrote',
    pieces: ['Alley Cat Beanie', 'Fingerless Mittens', 'Checkered Napkin Bib', 'Cellar Door Diaper', 'Cobblestone Booties'],
    bonus: {
      2: { desc: (k) => `Garrote +${r(25 * k)}% Recharge Rate and +${r(20 * k)}% reach.`,
        apply: (c, k) => { c.abil('garrote', 'cooldown', 'pct', 25 * k); c.abil('garrote', 'range', 'pct', 20 * k); } },
      3: { desc: () => 'Garrote executes 5% higher and every execute heals 4 HP. Each Mark cashed in takes 0.15s off that ability\'s cooldown.',
        apply: (c) => { c.abil('garrote', 'execute', 'add', 0.05); c.stat('execHeal', 4); c.flagAdd('cashCd', 0.15); } },
      5: { desc: (k) => `Executes chain: a Garrote execute slips on to up to ${r(1 + k)} more thugs in reach under the execute line (their Marks count) and executes them too.`,
        apply: (c, k) => c.flag('execChain', r(1 + k)) },
    },
  },
  {
    id: 'ghost_smuggler', map: 'the_docks', name: 'Smuggler', icon: '📦', focus: 'tripwire', focusName: 'Tripwire', focusStat: 'area',
    pieces: ['Contraband Watch Cap', 'Rope-Burn Mittens', 'Life-Vest Bib', 'Bilge Diaper', 'Gumboot Booties'],
    bonus: {
      2: { desc: (k) => `Tripwire +${r(25 * k)}% area and its naps last ${r(20 * k)}% longer.`,
        apply: (c, k) => { c.abil('tripwire', 'area', 'pct', 25 * k); c.abil('tripwire', 'duration', 'pct', 20 * k); } },
      3: { desc: () => 'Tripwires arm instantly and spring from 50% farther away. +1 Tripwire. Traps leave one more Mark each time they Mark a thug.',
        apply: (c) => { c.flag('quickTraps', 1.5); c.abil('tripwire', 'count', 'add', 1); c.flagAdd('trapMarks', 1); } },
      5: { desc: (k) => `Re-arm: a sprung Tripwire strings itself again (spent Caltrops re-scatter too), the second time for +${r(50 * k)}% damage.`,
        apply: (c, k) => c.flag('trapRearm', 0.5 * k) },
    },
  },
  {
    id: 'ghost_card_sharp', map: 'casino_row', name: 'Card Sharp', icon: '🃏', focus: 'knives', focusName: 'Throwing Knives',
    pieces: ["Dealer's Visor", 'Sleight-of-Hand Mittens', 'Poker Face Bib', 'Stacked Deck Diaper', 'Shuffle Booties'],
    bonus: {
      2: { desc: (k) => `Throwing Knives +${r(2 * k)} knives and +${r(15 * k)}% Recharge Rate.`,
        apply: (c, k) => { c.abil('knives', 'count', 'add', r(2 * k)); c.abil('knives', 'cooldown', 'pct', 15 * k); } },
      3: { desc: () => 'Throwing Knives +1 pierce. Knife crits slice every thug within 2 for 35% of the hit.',
        apply: (c) => {
          c.abil('knives', 'pierce', 'add', 1);
          const slice = (run, p, ev) => {
            for (const m of run.mobs.near(ev.x, ev.z, 2)) if (m !== ev.m) run.hit(m, ev.dmg * 0.35, ev.src, { noCrit: true, knock: 0.5, fromX: ev.x, fromZ: ev.z });
            run.fx.ring(ev.x, ev.z, 2, '#dfe6ee', 0.2);
          };
          c.link('knives', null, 'crit', 1, slice, { icd: 0.1 });
        } },
      5: { desc: (k) => `Boomerang knives: Throwing Knives fly back to you at the end of their throw, hitting everything again for ${r(60 * k)}% damage.`,
        apply: (c, k) => c.flag('knifeReturn', 0.6 * k) },
    },
  },
  {
    id: 'ghost_shadow_clan', map: 'chinatown', name: 'Shadow Clan', icon: '🥷', focus: 'cloak', focusName: 'Cloak', focusStat: 'duration',
    pieces: ['Night Silk Hood', 'Shadow-Wrap Mittens', 'Lantern Silk Bib', 'Midnight Diaper', 'Split-Toe Tabi Booties'],
    bonus: {
      2: { desc: (k) => `Cloak lasts +${r(25 * k)}% longer and recharges +${r(10 * k)}% faster.`,
        apply: (c, k) => { c.abil('cloak', 'duration', 'pct', 25 * k); c.abil('cloak', 'cooldown', 'pct', 10 * k); } },
      3: { desc: () => 'Vanishing Act: Cloak goes up in a puff of black silk. Thugs within 4m lose you (stunned 1s) and take a Mark. Smoke Bomb also wraps you in a 2s Cloak.',
        apply: (c) => {
          c.link('cloak', null, 'fire', 1, (run) => {
            const pl = run.player;
            run.fx.burst(pl.x, 0.8, pl.z, '#2a2440', 16, 3, 0.5);
            for (const m of run.mobs.near(pl.x, pl.z, 4)) {
              if (m.dead) continue;
              if (m.tier < 2) m.rootT = Math.max(m.rootT, m.tier ? 0.4 : 1);
              markMob(run, m, 1);
            }
          }, { icd: 0 });
          c.link('smoke', 'cloak', 'fire', 1, (run, p) => p.def.wrap(run, p, 2), { icd: 0 });
        } },
      5: { desc: (k) => `Strike from nowhere: for ${(1 + k).toFixed(1)}s after Cloak ends, every hit you land is a crit (Vanish's Cloak counts).`,
        apply: (c, k) => c.flag('cloakOutCrit', 1 + k) },
    },
  },
  {
    id: 'ghost_fun_house', map: 'coney_island', name: 'Fun House Mirror', icon: '🪞', focus: 'decoy', focusName: 'Cardboard Decoy',
    pieces: ['Fun House Wig', 'Puppet-String Mittens', 'Mirror-Shard Bib', 'Hall-of-Mirrors Diaper', 'Squeaky Clown Booties'],
    bonus: {
      2: { desc: (k) => `Cardboard Decoy +${r(30 * k)}% duration, +${r(25 * k)}% blast area and +${r(15 * k)}% Recharge Rate.`,
        apply: (c, k) => { c.abil('decoy', 'duration', 'pct', 30 * k); c.abil('decoy', 'area', 'pct', 25 * k); c.abil('decoy', 'cooldown', 'pct', 15 * k); } },
      3: { desc: () => 'Thugs within 4 of a Decoy are distracted and take +20% damage.',
        apply: (c) => c.amp((run, m) => {
          if (m.tier >= 2) return 0;
          for (const d of run.combat.decoys) if ((m.x - d.x) ** 2 + (m.z - d.z) ** 2 < 16) return 0.2;
          return 0;
        }) },
      5: { desc: (k) => `Mirror images: whenever a projectile ability fires (Knives, Darts), every Decoy fires a copy at the nearest thug for ${r(50 * k)}% of its damage.`,
        apply: (c, k) => c.link('#projectile', null, 'fire', 1, (run, p, ev) => {
          const a = ev.src;
          for (const d of run.combat.decoys) boltFrom(run, a, d.x, d.z, { dmg: a.stat('damage') * 0.5 * k, range: 10, color: '#ffd98a' });
        }, { icd: 0.15 }) },
    },
  },
  {
    id: 'ghost_rooftop_runner', map: 'the_heights', name: 'Rooftop Runner', icon: '🦇', focus: 'shuriken', focusName: 'Shuriken Ring',
    pieces: ['Gargoyle Hood', 'Grapple Mittens', 'Night-Sky Bib', 'Chimney-Soot Diaper', 'Gutter Booties'],
    bonus: {
      2: { desc: (k) => `Shuriken Ring +${r(25 * k)}% damage.`, apply: (c, k) => c.abil('shuriken', 'damage', 'pct', 25 * k) },
      3: { desc: () => 'Shuriken Ring +20% area and +5% move speed.',
        apply: (c) => { c.abil('shuriken', 'area', 'pct', 20); c.stat('speedPct', 0.05); } },
      5: { desc: (k) => `Death From Above: while you stand up on a raised floor the Shuriken Ring spins ${r(40 * k)}% wider, and stars that hit a thug on a level below you deal +${r(35 * k)}% damage and Mark it.`,
        apply: (c, k) => {
          c.link('shuriken', null, 'fire', 1, (run) => liveBoost(run, '_ghostRooftop', 'shuriken', 'area', (rr) => (upHigh(rr) ? 0.4 * k : 0)), { icd: 1 });
          const below = (run, m) => run.player.y - (m.y ?? 0) > 1.5;
          c.amp((run, m, a) => (a?.def?.id === 'shuriken' && below(run, m) ? 0.35 * k : 0));
          c.link('shuriken', null, 'hit', 1, (run, p, ev) => { if (below(run, ev.m)) markMob(run, ev.m, 1); }, { icd: 0.1 });
        } },
    },
  },
  {
    id: 'ghost_gravel_pit', map: 'the_quarry', name: 'Gravel Pit', icon: '📌', focus: 'caltrops', focusName: 'Caltrops', focusStat: 'area',
    pieces: ['Quarry Dust Hood', 'Grit-Glove Mittens', 'Pebble-Pocket Bib', 'Shale Diaper', 'Hobnail Booties'],
    bonus: {
      2: { desc: (k) => `Caltrops +${r(25 * k)}% area and last ${r(25 * k)}% longer.`,
        apply: (c, k) => { c.abil('caltrops', 'area', 'pct', 25 * k); c.abil('caltrops', 'duration', 'pct', 25 * k); } },
      3: { desc: () => 'Scatter: every Caltrops throw drops a second patch (70% size) a few metres off toward the nearest thug.',
        apply: (c) => c.link('caltrops', null, 'fire', 1, (run, p, ev) => {
          const a = ev.src, pl = run.player, t = run.mobs.target(pl.x, pl.z, 12, 'nearest');
          if (!t) return;
          const d = Math.hypot(t.x - pl.x, t.z - pl.z) || 1, s2 = Math.min(5, d);
          a.def.place(run, a, pl.x + ((t.x - pl.x) / d) * s2, pl.z + ((t.z - pl.z) / d) * s2, { r: a.stat('area') * 0.7, rearmed: true });
        }, { icd: 0 }) },
      5: { desc: (k) => `Hamstring: a thug that steps on Caltrops is crippled for 3s: 30% slower and takes +${r(25 * k)}% damage from everything.`,
        apply: (c, k) => {
          c.link('caltrops', null, 'hit', 1, (run, p, ev) => { ev.m.ghostCrip = run.time + 3; chill(ev.m, 0.3, 3); }, { icd: 0 });
          c.amp((run, m) => (m.ghostCrip > run.time ? 0.25 * k : 0));
        } },
    },
  },
  {
    id: 'ghost_duelist', map: 'the_colosseum', name: 'Arena Duelist', icon: '⚔️', focus: 'shadow_step', focusName: 'Shadow Step',
    pieces: ['Visored Helm', 'Gladius Mittens', 'Net-Mesh Bib', 'Arena-Sand Diaper', 'Greave Booties'],
    bonus: {
      2: { desc: (k) => `Shadow Step +${r(25 * k)}% damage and +${r(15 * k)}% Recharge Rate.`,
        apply: (c, k) => { c.abil('shadow_step', 'damage', 'pct', 25 * k); c.abil('shadow_step', 'cooldown', 'pct', 15 * k); } },
      3: { desc: () => 'Shadow Step strikes +1 thug per step and reaches 20% farther.',
        apply: (c) => { c.abil('shadow_step', 'count', 'add', 1); c.abil('shadow_step', 'range', 'pct', 20); } },
      5: { desc: (k) => `Afterimage: every thug Shadow Step finishes leaves an afterimage that slashes again 0.4s later, hitting everything within 3m for ${r(60 * k)}% of Shadow Step's damage (and Marking it).`,
        apply: (c, k) => c.link('shadow_step', null, 'kill', 1, (run, p, ev) => {
          const a = ev.src, x = ev.x, z = ev.z;
          run.later(0.4, () => nova(run, a, { x, z, r: 3, dmg: a.stat('damage') * 0.6 * k, knock: 2, color: '#8a7aff', onHit: (m) => markMob(run, m, 1) }));
        }, { icd: 0.15 }) },
    },
  },
];
