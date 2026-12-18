import { freeCast, statusN, inZoneOf, upHigh } from '../common.js';

/**
 * Professor Pudding's gear sets: one per map, each built around one ability,
 * dropped by that map's Crime Titans (see data/gear.js). Bonuses at 2 / 3 / 5 pieces worn; k (×1 → ×2) grows with
 * the average tier of the pieces you wear from the set.
 *
 * Each set feeds the status-combo lab (heroes/prof/abilities.js). Flags read
 * there: teslaReach, teslaFork, freezeRoot, shatterShards, reactDeathRay,
 * acidMerge. Helpers come through a partner's def: p.def.lab.dose(...).
 */
const r = (v) => Math.round(v);

const ACID = ['acid_rain', 'slime'];
/** Is thug `m` soaked in acid (the status, or standing in an Acid Rain / Slime Puddle pool)? */
const inAcid = (run, m) => statusN(run, m, 'acid') > 0 || run.combat.zones.some((zn) => ACID.includes(zn.ability?.def?.id) && zn.t < zn.life && Math.hypot(zn.x - m.x, zn.z - m.z) < zn.r + m.radius);

export const PROF_GEAR = [
  {
    id: 'sparky_lab_coat', map: 'little_italy', name: 'Sparky Lab Coat', icon: '🥼', focus: 'tesla', focusName: 'Tesla Coil',
    pieces: ['Copper-Coil Beret', 'Rubber Ravioli Mittens', 'Checkered Lab Bib', 'Grounded Diaper', 'Cobblestone Spark Booties'],
    bonus: {
      2: { desc: (k) => `Tesla Coil fires ${r(25 * k)}% faster.`, apply: (c, k) => c.abil('tesla', 'cooldown', 'pct', 25 * k) },
      3: { desc: () => 'Tesla Coil jumps 1 more time and its arcs reach 50% farther.', apply: (c) => { c.abil('tesla', 'count', 'add', 1); c.flag('teslaReach', 1.5); } },
      5: { desc: (k) => `Forked Lightning: every thug the Tesla Coil hits forks a side arc to up to 2 more nearby thugs (${r(40 * k)}% of Tesla Coil's damage), SHOCKING them too.`,
        apply: (c, k) => c.flag('teslaFork', 0.4 * k) },
    },
  },
  {
    id: 'diving_bell', map: 'the_docks', name: 'Diving Bell', icon: '🤿', focus: 'freeze_ray', focusName: 'Freeze Ray',
    pieces: ['Brass Diving Helmet', 'Lobster-Claw Mittens', 'Ballast Bib', 'Waterproof Diaper', 'Lead-Weight Booties'],
    bonus: {
      2: { desc: (k) => `Freeze Ray +${r(20 * k)}% Recharge Rate and a ${r(25 * k)}% wider beam.`,
        apply: (c, k) => { c.abil('freeze_ray', 'cooldown', 'pct', 20 * k); c.abil('freeze_ray', 'area', 'pct', 25 * k); } },
      3: { desc: () => 'Freeze Ray freezes thugs solid for 0.6s (elites 0.25s, bosses 0.1s).', apply: (c) => c.flag('freezeRoot', 0.6) },
      5: { desc: (k) => `Cold Shoulder: every Shatter reaction also throws 6 ice shards (${r(35 * k)}% of the reaction's power each).`,
        apply: (c, k) => c.flag('shatterShards', k) },
    },
  },
  {
    id: 'slot_machine', map: 'casino_row', name: 'Slot Machine', icon: '🎰', focus: 'death_ray', focusName: 'Orbital Death Ray',
    pieces: ['Lucky-Seven Visor', 'One-Armed Bandit Mittens', 'Jackpot Bib', 'High-Stakes Diaper', 'Cherry-Reel Booties'],
    bonus: {
      2: { desc: (k) => `Orbital Death Ray +${r(35 * k)}% area.`, apply: (c, k) => c.abil('death_ray', 'area', 'pct', 35 * k) },
      3: { desc: () => 'Every 6th status reaction calls a free Orbital Death Ray on the thug with the most statuses.',
        apply: (c) => c.flag('reactDeathRay', 6) },
      5: { desc: (k) => `Jackpot: every Science cast has a ${r(12 * k)}% chance (doubled during EUREKA!) to roll again and fire a second time for free.`,
        apply: (c, k) => c.link('#science', null, 'fire', (run) => 0.12 * k * (run.buffs.eureka ? 2 : 1), (run, p, ev) => {
          const a = ev.src;
          run.fx.burst(run.player.x, 2.2, run.player.z, '#ffd23f', 10, 3, 0.5);
          run.later(0.3, () => { if (!run.player.dead && run.abilities.includes(a)) freeCast(run, a, null); });
        }, { icd: 0.4 }) },
    },
  },
  {
    id: 'alchemist', map: 'chinatown', name: 'Alchemist', icon: '⚗️', focus: 'acid_rain', focusName: 'Acid Rain',
    pieces: ['Jade Alembic Hat', 'Herbalist Mittens', 'Silk Apron Bib', 'Paper-Lantern Diaper', 'Apothecary Slipper Booties'],
    bonus: {
      2: { desc: (k) => `Acid Rain and Slime Puddle last ${r(30 * k)}% longer.`, apply: (c, k) => { c.abil('acid_rain', 'duration', 'pct', 30 * k); c.abil('slime', 'duration', 'pct', 30 * k); } },
      3: { desc: (k) => `Corrosion: thugs carrying ACID or standing in Acid Rain or a Slime Puddle take +${r(15 * k)}% damage from everything.`,
        apply: (c, k) => c.amp((run, m) => (inAcid(run, m) ? 0.15 * k : 0)) },
      5: { desc: (k) => `Transmutation: a new Acid Rain or Slime Puddle that lands on one of its own pools merges into it, growing it (up to ×${(1.5 + 0.25 * k).toFixed(2)} size), refreshing its time and stacking its acid (up to ×${(1 + 0.5 * k).toFixed(1)} damage).`,
        apply: (c, k) => c.flag('acidMerge', k) },
    },
  },
  {
    id: 'robotics_fair', map: 'coney_island', name: 'Robotics Fair', icon: '🎡', focus: 'robo', focusName: 'Robo-Nanny',
    pieces: ['Propeller Beanie', 'Claw-Machine Mittens', 'Prize-Ribbon Bib', 'Bumper-Car Diaper', 'Roller-Coaster Booties'],
    bonus: {
      2: { desc: (k) => `Robo-Nanny robots zap ${r(25 * k)}% faster.`, apply: (c, k) => c.abil('robo', 'rate', 'pct', 25 * k) },
      3: { desc: () => 'Robo-Nanny builds 1 more robot (still at most 3) and its robots deal +20% damage.', apply: (c) => { c.abil('robo', 'count', 'add', 1); c.abil('robo', 'damage', 'pct', 20); } },
      5: { desc: (k) => `Assembly Line: each Robo-Nanny robot keeps ${r(2 * k)} drone${r(2 * k) > 1 ? 's' : ''} orbiting you (Robo-Nanny's damage), SHOCKING what they ram.`,
        apply: (c, k) => c.link('robo', null, 'fire', 1, (run, p, ev) => {
          const a = ev.src;
          run.orbit({ model: 'drone', color: '#9aa4b4', spark: '#9ad8ff', knock: 1, spin: -5, ability: a, life: a.stat('cooldown') + 0.2, count: r(2 * k) * Math.min(3, a.stat('count')), r: 2.4,
            onHit: (m) => a.def.lab?.dose(run, m, 'shock', a) });
        }, { icd: 0 }) },
    },
  },
  {
    id: 'observatory', map: 'the_heights', name: 'Rooftop Observatory', icon: '🛰️', focus: 'drones', focusName: 'Drone Swarm',
    pieces: ['Antenna Beanie', 'Telescope Mittens', 'Star-Chart Bib', 'Weather-Vane Diaper', 'Lightning-Rod Booties'],
    bonus: {
      2: { desc: (k) => `Drone Swarm +${r(25 * k)}% damage.`, apply: (c, k) => c.abil('drones', 'damage', 'pct', 25 * k) },
      3: { desc: () => 'Drone Swarm +20% area and +10% Recharge Rate.',
        apply: (c) => { c.abil('drones', 'area', 'pct', 20); c.abil('drones', 'cooldown', 'pct', 10); } },
      5: { desc: (k) => `Lightning Rod: drones call lightning down on what they ram (at most every 0.5s; every 0.25s while you stand up on a raised floor): ×${r(6 * k)} drone damage in 2m, SHOCKING everything it hits.`,
        apply: (c, k) => c.link('drones', null, 'hit', 1, (run, p, ev) => {
          const a = ev.src, cn = run.counters;
          if (run.time < (cn.profRod ?? 0)) return;
          cn.profRod = run.time + (upHigh(run) ? 0.25 : 0.5);
          const x = ev.x, z = ev.z;
          run.fx.burst(x, 4, z, '#9ad8ff', 8, 1, 0.3, 0.6, -14);
          for (const m of run.mobs.near(x, z, 2)) if (!m.dead) a.def.lab?.dose(run, m, 'shock', a);
          run.explode(x, z, 2, a.stat('damage') * 6 * k, a, { small: true, noProc: true, color: '#9ad8ff' });
        }, { icd: 0.1 }) },
    },
  },
  {
    id: 'sinkhole', map: 'the_quarry', name: 'Sinkhole', icon: '🕳️', focus: 'black_hole', focusName: 'Pocket Black Hole', focusStat: 'area',
    pieces: ['Mining-Lamp Goggles', 'Core-Sample Mittens', 'Strata Bib', 'Bedrock Diaper', 'Seismograph Booties'],
    bonus: {
      2: { desc: (k) => `Pocket Black Hole +${r(25 * k)}% area and lasts ${r(25 * k)}% longer.`,
        apply: (c, k) => { c.abil('black_hole', 'area', 'pct', 25 * k); c.abil('black_hole', 'duration', 'pct', 25 * k); } },
      3: { desc: (k) => `Crushing Gravity: thugs caught in a Pocket Black Hole take +${r(20 * k)}% damage from everything.`,
        apply: (c, k) => c.amp((run, m) => (inZoneOf(run, m, 'black_hole') ? 0.2 * k : 0)) },
      5: { desc: (k) => `Aftershock: when a Pocket Black Hole closes it bursts (×${r(5 * k)} its crush damage) and leaves a second, half-size hole for 2s, mixing statuses like the first.`,
        apply: (c, k) => c.link('black_hole', null, 'fire', 1, (run, p, ev) => {
          const a = ev.src, x = ev.x, z = ev.z;
          if (x == null) return;
          run.later(a.stat('duration'), () => {
            run.explode(x, z, a.stat('area'), a.stat('damage') * 5 * k, a, { noProc: true, color: '#b07aff' });
            const stir = a.def.lab?.stir;
            run.zone({ x, z, r: a.stat('area') * 0.5, life: 2, dps: a.stat('damage'), pull: 6, kind: 'void', ability: a, onTick: stir ? (zn, dt) => stir(run, zn, a, dt, 6) : undefined });
          });
        }, { icd: 0 }) },
    },
  },
  {
    id: 'bubble_dome', map: 'the_colosseum', name: 'Bubble Dome', icon: '🫧', focus: 'force_field', focusName: 'Cryo Field', focusStat: 'power',
    pieces: ['Fishbowl Helmet', 'Rubber Mittens', 'Coolant Bib', 'Insulated Diaper', 'Snowshoe Booties'],
    bonus: {
      2: { desc: (k) => `Cryo Field +${r(30 * k)}% shield and +${r(15 * k)}% Recharge Rate.`,
        apply: (c, k) => { c.abil('force_field', 'power', 'pct', 30 * k); c.abil('force_field', 'cooldown', 'pct', 15 * k); } },
      3: { desc: () => 'Wide Bubble: Cryo Field pushes back thugs 40% farther out and deals triple damage.',
        apply: (c) => { c.abil('force_field', 'area', 'pct', 40); c.abil('force_field', 'damage', 'pct', 200); } },
      5: { desc: (k) => `Permafrost: for 4s after Cryo Field goes up a frozen dome follows you: thugs inside are slowed 50%, take ${r(20 * k)} damage a second and catch FROZEN every second.`,
        apply: (c, k) => c.link('force_field', null, 'fire', 1, (run, p, ev) => {
          const a = ev.src, pl = run.player, dose = a.def.lab?.dose;
          let acc = 0;
          run.zone({ x: pl.x, z: pl.z, follow: true, r: a.stat('area') * 1.6, life: 4, dps: 20 * k, slow: 0.5, kind: 'ice', ability: a,
            onTick: (zn, dt) => {
              acc += dt;
              if (acc < 1 || !dose) return;
              acc = 0;
              for (const m of run.mobs.near(zn.x, zn.z, zn.r)) if (!m.dead) dose(run, m, 'frozen', a);
            } });
        }, { icd: 0 }) },
    },
  },
];
