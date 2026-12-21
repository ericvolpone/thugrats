import { ringShot, slamOnWall, liveBoost, inZoneOf, upHigh } from '../common.js';

/**
 * Lenny's gear sets: one per map, each built around one ability, dropped by that
 * map's Crime Titans (see data/gear.js). Bonuses at 2 / 3 / 5 pieces worn; k (×1 → ×2) grows with the
 * average tier of the pieces you wear from the set.
 */
const r = (v) => Math.round(v);

export const LENNY_GEAR = [
  {
    id: 'dons_finest', map: 'little_italy', name: "The Don's Finest", icon: '🎩', focus: 'pistol', focusName: 'Snub-Nose',
    pieces: ["Don's Fedora", 'Pinstripe Mittens', 'Silk Bib', 'Tailored Diaper', 'Wingtip Booties'],
    bonus: {
      2: { desc: (k) => `Snub-Nose fires ${r(20 * k)}% faster.`, apply: (c, k) => c.abil('pistol', 'cooldown', 'pct', 20 * k) },
      3: { desc: () => 'Snub-Nose bullets pierce +1 and ricochet to one more thug.', apply: (c) => { c.abil('pistol', 'pierce', 'add', 1); c.flag('ricochet', true); } },
      5: { desc: (k) => `Golden Bullet: every 10th Snub-Nose shot deals ×${(4 * k).toFixed(1)} damage and executes non-titan thugs under 25% HP.`,
        apply: (c, k) => c.flag('goldenBullet', 4 * k) },
    },
  },
  {
    id: 'longshoreman', map: 'the_docks', name: "Dockworkers' Union", icon: '⚓', focus: 'racket', focusName: 'Protection Racket', focusStat: 'area',
    pieces: ['Knit Watch Cap', 'Cargo Hook Mittens', 'Oilskin Bib', 'Canvas Diaper', 'Steel-Toe Booties'],
    bonus: {
      2: { desc: (k) => `Protection Racket +${r(20 * k)}% radius.`, apply: (c, k) => c.abil('racket', 'area', 'pct', 20 * k) },
      3: { desc: () => 'Shaken-down thugs are slowed 20% more, and Protection Racket coughs up coins 30% more often.',
        apply: (c) => { c.flagAdd('racketSlow', 0.2); c.abil('racket', 'payout', 'pct', 30); } },
      5: { desc: (k) => `Union Dues: Protection Racket's extra damage is ${r(50 * k)}% higher, and a pulse that shakes down 4+ thugs always pays a coin.`,
        apply: (c, k) => { c.abil('racket', 'vuln', 'pct', 50 * k); c.flag('unionDues', true); } },
    },
  },
  {
    id: 'high_roller', map: 'casino_row', name: 'High Roller', icon: '🎰', focus: 'make_it_rain', focusName: 'Make It Rain',
    pieces: ['Gold Visor', 'Card-Counting Mittens', 'Velvet Bib', 'Money-Clip Diaper', 'Snakeskin Booties'],
    bonus: {
      2: { desc: (k) => `+${r(12 * k)} luck. Make It Rain +1 cash stack.`, apply: (c, k) => { c.stat('luck', 12 * k); c.abil('make_it_rain', 'count', 'add', 1); } },
      3: { desc: () => 'Make It Rain crits have a 30% chance to drop a gold coin.',
        apply: (c) => c.link('make_it_rain', null, 'crit', 0.3, (run, p, ev) => run.pickups.coin(ev.x, ev.z, 1, ev.y), { icd: 0.2 }) },
      5: { desc: (k) => `Jackpot: Make It Rain deals +${r(15 * k)}% damage per buy-in you've made this run, on top of the buy-in's own damage.`,
        apply: (c, k) => c.amp((run, m, a) => (a?.def?.id === 'make_it_rain' ? 0.15 * k * (run.counters.buyIns ?? 0) : 0)) },
    },
  },
  {
    id: 'tong_enforcer', map: 'chinatown', name: 'Tong Enforcer', icon: '🐉', focus: 'make_example', focusName: 'Make an Example',
    pieces: ['Silk Skullcap', 'Jade Knuckle Mittens', 'Embroidered Bib', 'Dragon Diaper', 'Kung-Fu Booties'],
    bonus: {
      2: { desc: (k) => `Make an Example +${r(25 * k)}% area.`, apply: (c, k) => c.abil('make_example', 'area', 'pct', 25 * k) },
      3: { desc: () => 'Terror lasts 1.5s longer, and Cement Shoes hits terrify thugs too (needs Make an Example).',
        apply: (c) => {
          c.flagAdd('terrorDur', 1.5);
          c.link('cement', 'make_example', 'hit', 1, (run, p, ev) => p.def.terrify(run, p, ev.m), { icd: 0 });
        } },
      5: { desc: (k) => `Make an Example fires a ring of 10 bullets outward (${r(60 * k)}% of its damage each).`,
        apply: (c, k) => c.link('make_example', null, 'fire', 1, (run, p, ev) => ringShot(run, ev.src, run.player.x, run.player.z, 10, ev.src.stat('damage') * 0.6 * k, '#b48cff'), { icd: 0 }) },
    },
  },
  {
    // id kept so worn pieces carry over; the set used to cover the whole crew and added two
    // permanent cousins on top of the crew cap (gone: crews stay capped at 3)
    id: 'carnival_crew', map: 'coney_island', name: 'Carnival Crew', icon: '🎪', focus: 'goon', focusName: 'Hired Goon',
    pieces: ['Straw Boater', 'Ring-Toss Mittens', 'Striped Bib', 'Big-Top Diaper', 'Clown Booties'],
    bonus: {
      2: { desc: (k) => `Hired Goon +${r(30 * k)}% damage and swings +${r(20 * k)}% faster.`,
        apply: (c, k) => { c.abil('goon', 'damage', 'pct', 30 * k); c.abil('goon', 'rate', 'pct', 20 * k); } },
      3: { desc: () => 'Strongman Swing: Hired Goon bats thugs away. They are stunned for 0.5s and take a slam if they hit a wall.',
        apply: (c) => c.link('goon', null, 'hit', 1, (run, p, ev) => {
          const m = ev.m;
          if (m.dead || m.tier >= 2) return;
          const dx = m.x - run.player.x, dz = m.z - run.player.z, d = Math.hypot(dx, dz) || 1;
          m.kx += (dx / d) * 9; m.kz += (dz / d) * 9;
          m.rootT = Math.max(m.rootT, 0.5);
          slamOnWall(run, m, ev.src, ev.dmg);
        }, { icd: 0.15 }) },
      5: { desc: (k) => `Human Cannonball: when a Hired Goon drops a thug, the body gets fired at the nearest thug and bursts there for ×${(1.5 * k).toFixed(1)} the Goon's damage (2.5m).`,
        apply: (c, k) => c.link('goon', null, 'kill', 1, (run, p, ev) => {
          const a = ev.src, t = run.mobs.target(ev.x, ev.z, 10, 'nearest');
          if (!t) return;
          const tx = t.x, tz = t.z;
          run.fx.burst(ev.x, 1, ev.z, '#ff8ad0', 6, 4, 0.3);
          run.later(0.25, () => run.explode(tx, tz, 2.5, a.stat('damage') * 1.5 * k, a, { small: true, noProc: true, color: '#ff8ad0' }));
        }, { icd: 0.1 }) },
    },
  },
  {
    id: 'penthouse', map: 'the_heights', name: 'Penthouse Suite', icon: '🏙️', focus: 'tommy', focusName: 'Chicago Typewriter',
    pieces: ['Penthouse Fedora', 'Doorman Mittens', 'Skyline Silk Bib', 'Elevator-Music Diaper', 'Rooftop Loafers'],
    bonus: {
      2: { desc: (k) => `Chicago Typewriter +${r(25 * k)}% damage.`, apply: (c, k) => c.abil('tommy', 'damage', 'pct', 25 * k) },
      3: { desc: () => 'Chicago Typewriter +15% Recharge Rate and +15% area.',
        apply: (c) => { c.abil('tommy', 'cooldown', 'pct', 15); c.abil('tommy', 'area', 'pct', 15); } },
      5: { desc: (k) => `Penthouse View: while you stand up on a raised floor, Chicago Typewriter fires ${r(40 * k)}% faster, and its bullets deal +${r(30 * k)}% damage to thugs on a level below you.`,
        apply: (c, k) => {
          c.link('tommy', null, 'fire', 1, (run) => liveBoost(run, '_lennyPenthouse', 'tommy', 'cooldown', (rr) => (upHigh(rr) ? 0.4 * k : 0)), { icd: 1 });
          c.amp((run, m, a) => (a?.def?.id === 'tommy' && run.player.y - (m.y ?? 0) > 1.5 ? 0.3 * k : 0));
        } },
    },
  },
  {
    id: 'concrete_pour', map: 'the_quarry', name: 'Concrete Pour', icon: '🪣', focus: 'cement', focusName: 'Cement Shoes', focusStat: 'area',
    pieces: ['Mixer-Drum Cap', 'Trowel Mittens', 'Rebar Bib', 'Slab Diaper', 'Wet-Cement Booties'],
    bonus: {
      2: { desc: (k) => `Cement Shoes +${r(25 * k)}% area and the cement sets ${r(30 * k)}% longer.`,
        apply: (c, k) => { c.abil('cement', 'area', 'pct', 25 * k); c.abil('cement', 'duration', 'pct', 30 * k); } },
      3: { desc: (k) => `Set in Stone: thugs standing in Cement Shoes' cement take +${r(25 * k)}% damage from everything.`,
        apply: (c, k) => c.amp((run, m) => (inZoneOf(run, m, 'cement') ? 0.25 * k : 0)) },
      5: { desc: (k) => `Sleep With the Fishes: a thug that dies in the cement is sealed in a concrete block. A second later it bursts for ×${(1.2 * k).toFixed(1)} Cement Shoes' damage (3m), rooting everything it hits for 1s.`,
        apply: (c, k) => c.link('*', 'cement', 'kill', (run, ev) => (inZoneOf(run, ev.m, 'cement') ? 1 : 0), (run, p, ev) => {
          const x = ev.x, z = ev.z;
          run.fx.burst(x, 0.6, z, '#b9b4aa', 10, 2, 0.4);
          run.later(1, () => {
            for (const m of run.mobs.near(x, z, 3)) if (!m.dead && m.tier < 2) m.rootT = Math.max(m.rootT, 1);
            run.explode(x, z, 3, p.stat('damage') * 1.2 * k, p, { small: true, noProc: true, color: '#b9b4aa' });
          });
        }, { icd: 0.1 }) },
    },
  },
  {
    id: 'chariot_race', map: 'the_colosseum', name: 'Chariot Race', icon: '🏇', focus: 'driveby', focusName: 'Drive-By',
    pieces: ['Laurel-Wreath Fedora', 'Reins Mittens', 'Breastplate Bib', 'Toga Diaper', 'Sandal Booties'],
    bonus: {
      2: { desc: (k) => `Drive-By +${r(30 * k)}% damage and +${r(15 * k)}% Recharge Rate.`,
        apply: (c, k) => { c.abil('driveby', 'damage', 'pct', 30 * k); c.abil('driveby', 'cooldown', 'pct', 15 * k); } },
      3: { desc: () => 'Four Horses: Drive-By sends +1 car, and the cars are 30% wider.',
        apply: (c) => { c.abil('driveby', 'count', 'add', 1); c.abil('driveby', 'area', 'pct', 30); } },
      5: { desc: (k) => `Victory Lap: a second later every Drive-By swings round for another pass through the biggest crowd near where it hit (${r(60 * k)}% damage, as many cars).`,
        apply: (c, k) => c.link('driveby', null, 'fire', 1, (run, p, ev) => {
          const a = ev.src, x = ev.x ?? run.player.x, z = ev.z ?? run.player.z;
          run.later(1, () => {
            const t = run.mobs.target(x, z, 14, 'cluster');
            if (!t) return;
            for (let i = 0; i < a.stat('count'); i++) run.later(i * 0.3, () => run.car({ x: t.x, z: t.z, angle: Math.random() * Math.PI * 2, dmg: a.stat('damage') * 0.6 * k, width: 2.4 * a.stat('area'), ability: a }));
          });
        }, { icd: 0.5 }) },
    },
  },
];
