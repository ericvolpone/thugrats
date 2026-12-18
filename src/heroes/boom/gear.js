import { fireAt } from '../common.js';

/**
 * Boom-Boom's gear sets: one per map, each built around one ability, dropped by
 * that map's Crime Titans (see data/gear.js). Bonuses at 2 / 3 / 5 pieces worn; k (×1 → ×2) grows with the
 * average tier of the pieces you wear from the set.
 * 5-piece behaviours live in heroes/boom/abilities.js behind run.flags (Fuse Box's
 * split charges also join the chain).
 */
const r = (v) => Math.round(v);

export const BOOM_GEAR = [
  {
    id: 'fuse_box', map: 'little_italy', name: 'Fuse Box', icon: '🧨', focus: 'dynamite_stick', focusName: 'Stick of Dynamite',
    pieces: ['Singed Coppola Cap', 'Match-Striker Mittens', 'Fuse-Spool Bib', 'Powder-Keg Diaper', 'Cobblestone Booties'],
    bonus: {
      2: { desc: (k) => `Stick of Dynamite +${r(30 * k)}% damage.`, apply: (c, k) => c.abil('dynamite_stick', 'damage', 'pct', 30 * k) },
      3: { desc: () => 'Stick of Dynamite throws +1 stick and its blasts are 25% bigger.',
        apply: (c) => { c.abil('dynamite_stick', 'count', 'add', 1); c.abil('dynamite_stick', 'area', 'pct', 25); } },
      5: { desc: (k) => `Split Fuse: every Dynamite stick (and Pipe Bomb) splits in 2 when it goes off. The second charge hops a few metres away, fizzes, and blows for ${r(50 * k)}% damage (a nearby blast sets it off early).`,
        apply: (c, k) => c.flag('fuseSplit', 0.5 * k) },
    },
  },
  {
    id: 'shipwrecker', map: 'the_docks', name: 'Shipwrecker', icon: '⚓', focus: 'bazooka', focusName: 'Toy Bazooka',
    pieces: ["Harbour Pilot's Cap", 'Torpedo Mittens', 'Life-Ring Bib', 'Bilge Diaper', 'Depth-Charge Booties'],
    bonus: {
      2: { desc: (k) => `Toy Bazooka +${r(25 * k)}% damage and +${r(15 * k)}% Recharge Rate.`,
        apply: (c, k) => { c.abil('bazooka', 'damage', 'pct', 25 * k); c.abil('bazooka', 'cooldown', 'pct', 15 * k); } },
      3: { desc: () => 'Heat-Seeker: Toy Bazooka shells (and Bottle Rockets) home in on thugs, and the blasts are 25% bigger.',
        apply: (c) => { c.flag('homingRockets', true); c.abil('bazooka', 'area', 'pct', 25); } },
      5: { desc: (k) => `Depth Charge: half a second after every Toy Bazooka blast, a second, 20% bigger blast goes off in the same spot for ${r(60 * k)}% of the damage.`,
        apply: (c, k) => c.link('bazooka', null, 'explode', 1, (run, p, ev) => {
          run.later(0.5, () => run.explode(ev.x, ev.z, ev.r * 1.2, ev.dmg * 0.6 * k, ev.src, { noProc: true, color: '#58c4ff' }));
        }, { icd: 0 }) },
    },
  },
  {
    id: 'fireworks_show', map: 'casino_row', name: 'Fireworks Show', icon: '🎆', focus: 'firecrackers', focusName: 'Firecrackers',
    pieces: ['Sparkler Top Hat', 'Roman-Candle Mittens', 'Sequin Bib', 'Jackpot Diaper', 'Tap-Dance Booties'],
    bonus: {
      2: { desc: (k) => `Firecrackers +${r(30 * k)}% damage.`, apply: (c, k) => c.abil('firecrackers', 'damage', 'pct', 30 * k) },
      3: { desc: () => 'Firecrackers throws +4 crackers and they pop 20% bigger.',
        apply: (c) => { c.abil('firecrackers', 'count', 'add', 4); c.abil('firecrackers', 'area', 'pct', 20); } },
      5: { desc: (k) => `Grand Display: with Firecrackers in the run, every kill pops a firework on the body (${r(120 * k)}% of Firecrackers' damage, 30% bigger).`,
        apply: (c, k) => c.link('*', 'firecrackers', 'kill', 1, (run, p, ev) => {
          run.explode(ev.x, ev.z, p.stat('area') * 1.3, p.stat('damage') * 1.2 * k, p, { small: true, noProc: true, color: ['#ff4fa3', '#ffd23f', '#58c4ff'][r(Math.random() * 2)] });
        }, { icd: 0.05 }) },
    },
  },
  {
    id: 'paper_lantern', map: 'chinatown', name: 'Paper Lantern', icon: '🏮', focus: 'napalm', focusName: 'Napalm Jar',
    pieces: ['Lantern Hat', 'Joss-Stick Mittens', 'Red Silk Bib', 'Firecracker-Red Diaper', 'Dragon-Dance Booties'],
    bonus: {
      2: { desc: (k) => `Napalm Jar +${r(30 * k)}% damage.`, apply: (c, k) => c.abil('napalm', 'damage', 'pct', 30 * k) },
      3: { desc: () => 'Napalm Jar rolls on for +2 trail puddles, and its puddles slow thugs in them by 25%.',
        apply: (c) => { c.abil('napalm', 'count', 'add', 2); c.flag('lanternSlow', 0.25); } },
      5: { desc: (k) => `Wildfire: Napalm sets thugs alight ${r(15 * k)}% hotter, and burning thugs spread the flames twice as often, to twice as many neighbours, at up to 90% strength.`,
        apply: (c, k) => c.flag('fireSpread', 0.15 * k) },
    },
  },
  {
    id: 'funhouse', map: 'coney_island', name: 'Funhouse', icon: '🎡', focus: 'rc_car', focusName: 'RC Car Bomb',
    pieces: ['Bumper-Car Helmet', 'Prize-Claw Mittens', 'Cotton-Candy Bib', 'Tilt-a-Whirl Diaper', 'Roller-Skate Booties'],
    bonus: {
      2: { desc: (k) => `RC Car Bomb +${r(30 * k)}% damage.`, apply: (c, k) => c.abil('rc_car', 'damage', 'pct', 30 * k) },
      3: { desc: () => 'RC Car Bomb sends +1 car and its blasts are 20% bigger.',
        apply: (c) => { c.abil('rc_car', 'count', 'add', 1); c.abil('rc_car', 'area', 'pct', 20); } },
      5: { desc: (k) => `Bumper Cars: every RC Car that blows up comes back once — a fresh car drives out at the nearest crowd 0.6s later (${r(70 * k)}% damage).`,
        apply: (c, k) => c.flag('funhouse', 0.7 * k) },
    },
  },
  {
    id: 'demolition_crew', map: 'the_heights', name: 'Demolition Crew', icon: '🏚️', focus: 'mortar', focusName: 'Mortar Strike',
    pieces: ['Blast-Goggle Helmet', 'Detcord Mittens', 'Hazard-Stripe Bib', 'Rubble Diaper', 'Wrecking Booties'],
    bonus: {
      2: { desc: (k) => `Mortar Strike +${r(30 * k)}% damage.`, apply: (c, k) => c.abil('mortar', 'damage', 'pct', 30 * k) },
      3: { desc: () => 'Mortar Strike +20% area and +10% Recharge Rate.',
        apply: (c) => { c.abil('mortar', 'area', 'pct', 20); c.abil('mortar', 'cooldown', 'pct', 10); } },
      5: { desc: (k) => `Creeping Barrage: every Mortar shell that lands calls one more 0.4s later, 3m on toward the nearest thug (${r(60 * k)}% damage). Shells hit thugs on a level below you for +${r(35 * k)}%.`,
        apply: (c, k) => {
          c.link('mortar', null, 'explode', 1, (run, p, ev) => {
            const t = run.mobs.target(ev.x, ev.z, 9, 'nearest');
            if (!t) return;
            const d = Math.hypot(t.x - ev.x, t.z - ev.z) || 1, s = Math.min(3, d);
            const x = ev.x + ((t.x - ev.x) / d) * s, z = ev.z + ((t.z - ev.z) / d) * s;
            run.fx.ring(x, z, ev.r, '#ff5030', 0.3);
            run.later(0.4, () => run.explode(x, z, ev.r, ev.dmg * 0.6 * k, ev.src, { noProc: true }));
          }, { icd: 0 });
          c.amp((run, m, a) => (a?.def?.id === 'mortar' && run.player.y - (m.y ?? 0) > 1.5 ? 0.35 * k : 0));
        } },
    },
  },
  {
    id: 'blasting_crew', map: 'the_quarry', name: 'Blasting Crew', icon: '📦', focus: 'c4', focusName: 'C4 Charges',
    pieces: ['Ear-Muff Hard Hat', 'Clacker Mittens', 'Det-Cord Bib', 'Powder-Magazine Diaper', 'Blast-Mat Booties'],
    bonus: {
      2: { desc: (k) => `C4 Charges +${r(25 * k)}% damage and +1 max charge.`,
        apply: (c, k) => { c.abil('c4', 'damage', 'pct', 25 * k); c.abil('c4', 'count', 'add', 1); } },
      3: { desc: () => 'Shaped Charges: C4 blasts are 25% bigger and stun the thugs they catch for 0.5s.',
        apply: (c) => {
          c.abil('c4', 'area', 'pct', 25);
          c.link('c4', null, 'hit', 1, (run, p, ev) => { if (!ev.m.dead && ev.m.tier < 2) ev.m.rootT = Math.max(ev.m.rootT, 0.5); }, { icd: 0 });
        } },
      5: { desc: (k) => `Chain Blasting: every C4 brick that blows knocks 3 loose bricks out around it. They land and blow 0.6s later (${r(40 * k)}% damage each).`,
        apply: (c, k) => c.link('c4', null, 'explode', 1, (run, p, ev) => {
          for (let i = 0; i < 3; i++) {
            const ang = (i / 3) * Math.PI * 2 + Math.random(), d = 3 + Math.random() * 2;
            const x = ev.x + Math.sin(ang) * d, z = ev.z + Math.cos(ang) * d;
            run.lob({ tx: x, tz: z, dur: 0.4, kind: 'c4', small: true, onLand: () => run.later(0.2, () => run.explode(x, z, ev.r * 0.7, ev.dmg * 0.4 * k, ev.src, { small: true, noProc: true })) });
          }
        }, { icd: 0 }) },
    },
  },
  {
    id: 'grand_finale', map: 'the_colosseum', name: 'Grand Finale', icon: '🎇', focus: 'big_one', focusName: 'The Big One', focusStat: 'area',
    pieces: ['Ringmaster Top Hat', 'Lever-Pull Mittens', 'Confetti Bib', 'Kaboom Diaper', 'Curtain-Call Booties'],
    bonus: {
      2: { desc: (k) => `The Big One +${r(25 * k)}% area and +${r(20 * k)}% Recharge Rate.`,
        apply: (c, k) => { c.abil('big_one', 'area', 'pct', 25 * k); c.abil('big_one', 'cooldown', 'pct', 20 * k); } },
      3: { desc: () => 'Scorched Earth: The Big One leaves the ground burning for 4s (40% of its damage per second) and every thug it kills takes 0.5s off its cooldown.',
        apply: (c) => {
          c.link('big_one', null, 'fire', 1, (run, p, ev) => {
            const a = ev.src, x = run.player.x, z = run.player.z;
            run.later(0.6, () => fireAt(run, a, x, z, { r: a.stat('area') * 0.8, life: 4, dps: a.stat('damage') * 0.4 }));
          }, { icd: 0 });
          c.link('big_one', null, 'kill', 1, (run, p, ev) => { ev.src.cd = Math.max(0, ev.src.cd - 0.5); }, { icd: 0 });
        } },
      5: { desc: (k) => `Encore: 1.5s after The Big One, a second one goes off where you stand then (${r(70 * k)}% damage, same size).`,
        apply: (c, k) => c.link('big_one', null, 'fire', 1, (run, p, ev) => {
          const a = ev.src;
          run.later(2.1, () => {
            const pl = run.player;
            if (pl.dead) return;
            run.fx.ring(pl.x, pl.z, a.stat('area'), '#ffef5a', 0.5);
            run.explode(pl.x, pl.z, a.stat('area'), a.stat('damage') * 0.7 * k, a, { noProc: true, color: '#fff3a0' });
            run.shake(0.35);
          });
        }, { icd: 0 }) },
    },
  },
];
