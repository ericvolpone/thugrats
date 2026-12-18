import { chill, stackBuff } from '../common.js';
import { spotted, gainFocus } from './abilities.js';

/** Is this thug on the Hit List right now? (abilities.js sets m.listedUntil when run.flags.listMark is on) */
const listed = (run, m) => m.listedUntil > run.time;

/**
 * Babyface's gear sets: one per map, each built around one ability, dropped by
 * that map's Crime Titans (see data/gear.js). Bonuses at 2 / 3 / 5 pieces worn; k (×1 → ×2) grows with the
 * average tier of the pieces you wear from the set.
 */
const r = (v) => Math.round(v);

export const BABYFACE_GEAR = [
  {
    id: 'wiseguy', map: 'little_italy', name: 'Wiseguy', icon: '🎩', focus: 'rifle', focusName: 'Sniper Rifle',
    pieces: ['White Fedora', 'Kid-Leather Mittens', 'Pinstripe Bib', 'Double-Breasted Diaper', 'Two-Tone Booties'],
    bonus: {
      2: { desc: (k) => `Sniper Rifle +${r(30 * k)}% damage.`, apply: (c, k) => c.abil('rifle', 'damage', 'pct', 30 * k) },
      3: { desc: (k) => `Sniper Rifle pierces +2, and every thug a shot hits makes the rest of that shot deal +${r(20 * k)}% damage (up to +100%).`,
        apply: (c, k) => { c.abil('rifle', 'pierce', 'add', 2); c.flag('pierceRamp', 0.2 * k); } },
      5: { desc: (k) => `Made Man: once a Sniper Rifle shot runs out of pierce it ricochets to ${r(2 * k)} more thugs.`,
        apply: (c, k) => c.flag('rifleRicochet', r(2 * k)) },
    },
  },
  {
    // id kept so worn pieces carry over; the set moved from Claymore / Car Bomb to Double Tap
    id: 'cleanup_crew', map: 'the_docks', name: 'Cleanup Crew', icon: '🧹', focus: 'double_tap', focusName: 'Double Tap',
    pieces: ['Knit Watch Cap', 'Rope-Burn Mittens', 'Rubber Apron Bib', 'Bilge Diaper', 'Wader Booties'],
    bonus: {
      2: { desc: (k) => `Double Tap +${r(30 * k)}% damage and +${r(15 * k)}% Recharge Rate.`,
        apply: (c, k) => { c.abil('double_tap', 'damage', 'pct', 30 * k); c.abil('double_tap', 'cooldown', 'pct', 15 * k); } },
      3: { desc: (k) => `Double Tap goes for Spotted thugs when its last target is gone, and every Double Tap hit on a Spotted thug restores ${r(k)} Focus. Spotter +1 target.`,
        apply: (c, k) => { c.flag('tapSpotted', true); c.flagAdd('tapFocus', r(k)); c.abil('spotter', 'count', 'add', 1); } },
      5: { desc: (k) => `Confirm the Kill: Double Tap fires a third shot, any Double Tap kill readies the next one within 0.5s, and precision hits on Spotted thugs deal +${r(25 * k)}% more crit damage.`,
        apply: (c, k) => { c.flag('tapThird', true); c.flag('tapReset', true); c.flagAdd('spotCrit', 0.25 * k); } },
    },
  },
  {
    id: 'dealer', map: 'casino_row', name: 'Dealer', icon: '🃏', focus: 'hit_list', focusName: 'Hit List',
    pieces: ['Green Eyeshade', 'Card-Shark Mittens', 'Bow-Tie Bib', 'High-Stakes Diaper', 'Patent-Leather Booties'],
    bonus: {
      2: { desc: (k) => `Hit List +1 name and +${r(25 * k)}% damage.`,
        apply: (c, k) => { c.abil('hit_list', 'count', 'add', 1); c.abil('hit_list', 'damage', 'pct', 25 * k); } },
      3: { desc: (k) => `Thugs on the Hit List take +${r(15 * k)}% damage from everything for 8s.`,
        apply: (c, k) => { c.flag('listMark', true); c.amp((run, m) => (listed(run, m) ? 0.15 * k : 0)); } },
      5: { desc: (k) => `House Always Wins: every Hit List name that dies (to anything) takes ${(3 * k).toFixed(1)}s off Silver Bullet's cooldown. Silver Bullet can shoot any listed thug and deals +50% damage to them.`,
        apply: (c, k) => {
          c.flag('listMark', true);
          c.flag('silverListed', true);
          c.link('*', 'silver_bullet', 'kill', (run, ev) => (listed(run, ev.m) ? 1 : 0), (run, p) => { p.cd = Math.max(0, p.cd - 3 * k); }, { icd: 0 });
          c.amp((run, m, a) => (a?.def?.id === 'silver_bullet' && listed(run, m) ? 0.5 : 0));
        } },
    },
  },
  {
    id: 'tea_house', map: 'chinatown', name: 'Tea House', icon: '🍵', focus: 'uzi', focusName: 'Uzi',
    pieces: ['Silk Skullcap', 'Mahjong Mittens', 'Teahouse Bib', 'Lotus Diaper', 'Cloth Slipper Booties'],
    bonus: {
      2: { desc: (k) => `Uzi +${r(3 * k)} bullets per burst and +${r(15 * k)}% damage.`,
        apply: (c, k) => { c.abil('uzi', 'count', 'add', r(3 * k)); c.abil('uzi', 'damage', 'pct', 15 * k); } },
      3: { desc: (k) => `Uzi bullets (and Sawed-Off pellets) pierce ${r(k)} thug${r(k) > 1 ? 's' : ''}.`, apply: (c, k) => c.flag('closePierce', r(k)) },
      5: { desc: (k) => `Two Hands: every Uzi burst (and Sawed-Off blast) is fired again from the other hand at a different thug (${r(50 * k)}% damage).`,
        apply: (c, k) => c.flag('dualWield', 0.5 * k) },
    },
  },
  {
    id: 'shooting_gallery', map: 'coney_island', name: 'Shooting Gallery', icon: '🎯', focus: 'ricochet', focusName: 'Trick Shot',
    pieces: ['Paper Prize Hat', 'Air-Rifle Mittens', 'Ring-Toss Bib', 'Cotton-Candy Diaper', 'Boardwalk Booties'],
    bonus: {
      2: { desc: (k) => `Trick Shot +${r(30 * k)}% damage.`, apply: (c, k) => c.abil('ricochet', 'damage', 'pct', 30 * k) },
      3: { desc: (k) => `Every bounce adds +${r(15 * k)}% to the Trick Shot bullet's damage (up to +100%).`, apply: (c, k) => c.flag('trickRamp', 0.15 * k) },
      5: { desc: (k) => `Sharpshooter: Trick Shot +${Math.floor(1 + k)} bounces, and every bounce hit (each thug after the first) is a guaranteed crit.`,
        apply: (c, k) => { c.abil('ricochet', 'bounce', 'add', Math.floor(1 + k)); c.flag('trickCrit', true); } },
    },
  },
  {
    // id kept so worn pieces carry over; it used to be a second Sniper Rifle set, now it's Spotter's
    id: 'overwatch', map: 'the_heights', name: 'Overwatch', icon: '🔭', focus: 'spotter', focusName: 'Spotter', focusStat: 'duration',
    pieces: ['Spotter Beanie', 'Bipod Mittens', 'Ghillie Bib', 'Rooftop Diaper', 'Fire-Escape Booties'],
    bonus: {
      2: { desc: (k) => `Spotter +1 target and spots last ${r(25 * k)}% longer.`,
        apply: (c, k) => { c.abil('spotter', 'count', 'add', 1); c.abil('spotter', 'duration', 'pct', 25 * k); } },
      3: { desc: (k) => `Painted: Spotted thugs take +${r(15 * k)}% damage from everything (your crew and pet included), and Spotter reaches 30% farther.`,
        apply: (c, k) => { c.amp((run, m) => (spotted(run, m) ? 0.15 * k : 0)); c.abil('spotter', 'range', 'pct', 30); } },
      5: { desc: (k) => `Kill Confirmed: when a Spotted thug dies, the spotter calls the next one: the biggest unspotted thug nearby is Spotted on the spot, and you gain ${r(2 * k)} Focus.`,
        apply: (c, k) => c.link('*', 'spotter', 'kill', (run, ev) => (ev.m && spotted(run, ev.m) ? 1 : 0), (run, p, ev) => {
          const next = run.mobs.targets(ev.x, ev.z, 14, 12, 'strongest').find((m) => !m.dead && !spotted(run, m));
          if (next) p.def.spot(run, p, next);
          gainFocus(run, r(2 * k));
        }, { icd: 0.1 }) },
    },
  },
  {
    id: 'rock_salt', map: 'the_quarry', name: 'Rock Salt', icon: '🧂', focus: 'sawed_off', focusName: 'Sawed-Off',
    pieces: ['Prospector Hat', 'Pump-Action Mittens', 'Bandolier Bib', 'Saltpeter Diaper', 'Rock-Hopper Booties'],
    bonus: {
      2: { desc: (k) => `Sawed-Off +2 pellets and +${r(20 * k)}% damage.`,
        apply: (c, k) => { c.abil('sawed_off', 'count', 'add', 2); c.abil('sawed_off', 'damage', 'pct', 20 * k); } },
      3: { desc: () => 'Rock Salt: Sawed-Off pellets sting. Thugs they hit are slowed 35% for 2s and knocked back harder.',
        apply: (c) => c.link('sawed_off', null, 'hit', 1, (run, p, ev) => {
          const m = ev.m;
          if (m.dead) return;
          chill(m, 0.35, 2);
          if (m.tier < 2) { const dx = m.x - run.player.x, dz = m.z - run.player.z, d = Math.hypot(dx, dz) || 1; m.kx += (dx / d) * 3; m.kz += (dz / d) * 3; }
        }, { icd: 0 }) },
      5: { desc: (k) => `Point Blank: Sawed-Off deals up to +${r(60 * k)}% damage the closer the thug is (all of it inside 2m), and a thug it kills bursts in a puff of salt (2.5m, ${r(50 * k)}% damage, slows).`,
        apply: (c, k) => {
          c.amp((run, m, a) => {
            if (a?.def?.id !== 'sawed_off') return 0;
            const d = Math.hypot(m.x - run.player.x, m.z - run.player.z);
            return 0.6 * k * Math.max(0, Math.min(1, 1 - (d - 2) / 5));
          });
          c.link('sawed_off', null, 'kill', 1, (run, p, ev) => {
            const a = ev.src;
            for (const m of run.mobs.near(ev.x, ev.z, 2.5)) if (!m.dead) chill(m, 0.35, 2);
            run.explode(ev.x, ev.z, 2.5, a.stat('damage') * 0.5 * k, a, { small: true, noProc: true, color: '#f4f4f4' });
          }, { icd: 0.1 });
        } },
    },
  },
  {
    id: 'spotlight', map: 'the_colosseum', name: 'Spotlight', icon: '🔦', focus: 'flashbang', focusName: 'Flashbang', focusStat: 'area',
    pieces: ['Follow-Spot Fedora', 'Lens Mittens', 'Sequin Bib', 'Footlight Diaper', 'Stage-Mark Booties'],
    bonus: {
      2: { desc: (k) => `Flashbang +${r(25 * k)}% area and stuns ${r(20 * k)}% longer.`,
        apply: (c, k) => { c.abil('flashbang', 'area', 'pct', 25 * k); c.abil('flashbang', 'duration', 'pct', 20 * k); } },
      3: { desc: (k) => `Deer in the Headlights: Flashbang +15% Recharge Rate, and flashed thugs take +${r(20 * k)}% damage while they're stunned.`,
        apply: (c, k) => {
          c.abil('flashbang', 'cooldown', 'pct', 15);
          c.link('flashbang', null, 'hit', 1, (run, p, ev) => { ev.m.flashedUntil = run.time + ev.src.stat('duration'); }, { icd: 0 });
          c.amp((run, m) => (m.flashedUntil > run.time && m.rootT > 0 ? 0.2 * k : 0));
        } },
      5: { desc: (k) => `Center Stage: every thug a Flashbang stuns gives you +${(1.5 * k).toFixed(1)}% crit chance for 6s, stacking up to 20.`,
        apply: (c, k) => c.link('flashbang', null, 'hit', 1, (run) => stackBuff(run, '_bfSpotlight', 6, 20, (s, n) => { s.crit += 0.015 * k * n; }), { icd: 0 }) },
    },
  },
];
