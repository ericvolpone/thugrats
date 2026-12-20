import { nova, freeCast, fireAt } from '../common.js';
import { pace } from './abilities.js';

/**
 * Wheels' talent tree (format: heroes/lenny/talents.js). 3 branches × 8 rows:
 * Momentum (speed into damage), Stunt (jumps, landings, drifts) and Getaway (contact,
 * crew, staying alive). Behaviour flags are read in wheels/abilities.js. Rows 5-7
 * (0-based) are pairing talents: `pair` names the partner ability that must be in
 * your run (see ctx.link in game/stats.js); procs use the partner's stats.
 */

/** A Stunt Jump slam (partner `p`) at (x, z), `mult` of its damage. */
const slamAt = (run, p, x, z, mult) => p.def.slamAt?.(run, p, x, z, mult, 0);

export const WHEELS_TREES = [
  { id: 'momentum', name: 'Momentum', icon: '💨', color: '#4fd2ff', blurb: 'Faster, then faster still.' },
  { id: 'stunt', name: 'Stunt', icon: '🤸', color: '#ffd27a', blurb: 'Jumps, landings and drifts.' },
  { id: 'getaway', name: 'Getaway', icon: '🚗', color: '#ff7a5a', blurb: 'Bulldoze, bring the crew, get away clean.' },
];

export const WHEELS_TALENTS = [
  // ── Momentum ──
  { id: 'w_lead_foot', tree: 'momentum', row: 0, col: 0, max: 5, name: 'Lead Foot', icon: '🦶',
    desc: (r) => `+${2 * r}% move speed (and speed is damage).`, apply: (c, r) => c.stat('speedPct', 0.02 * r) },
  { id: 'w_revving', tree: 'momentum', row: 0, col: 2, max: 3, name: 'Revving', icon: '🔄',
    desc: (r) => `Momentum fills ${12 * r}% faster.`, apply: (c, r) => c.flagAdd('wMoGain', 0.12 * r) },
  { id: 'w_spare_tires', tree: 'momentum', row: 1, col: 0, max: 3, name: 'Spare Tires', icon: '🛞',
    desc: (r) => `Hubcap Toss deals +${10 * r}% damage${r >= 3 ? ' and pierces 1 more thug' : ''}.`,
    apply: (c, r) => { c.abil('hubcap', 'damage', 'pct', 10 * r); if (r >= 3) c.abil('hubcap', 'pierce', 'add', 1); } },
  { id: 'w_coasting', tree: 'momentum', row: 1, col: 2, max: 3, name: 'Coasting', icon: '🛹',
    desc: (r) => `Momentum waits ${(0.25 * r).toFixed(2)}s longer before it drains when you stop, and drains ${15 * r}% slower.`, apply: (c, r) => c.flagAdd('wCoast', r) },
  { id: 'w_lug_nuts', tree: 'momentum', row: 2, col: 0, max: 2, name: 'Lug Nuts', icon: '🔩',
    desc: (r) => `Tire Iron deals +${25 * r}% damage and swings ${8 * r}% faster.`, apply: (c, r) => { c.abil('tire_iron', 'damage', 'pct', 25 * r); c.abil('tire_iron', 'cooldown', 'pct', 8 * r); } },
  { id: 'w_burnout', tree: 'momentum', row: 2, col: 2, max: 2, name: 'Burnout', icon: '🔥',
    desc: (r) => `Slipstream burns +${20 * r}% hotter and its skid marks last ${20 * r}% longer.`, apply: (c, r) => { c.abil('slipstream', 'damage', 'pct', 20 * r); c.abil('slipstream', 'duration', 'pct', 20 * r); } },
  { id: 'w_red_line', tree: 'momentum', row: 3, col: 1, max: 3, name: 'Red Line', icon: '📈',
    desc: (r) => `Every point of Momentum gives an extra +${(0.05 * r).toFixed(2)}% move speed (+${5 * r}% more at full).`, apply: (c, r) => c.flagAdd('wMoSpeed', 0.0005 * r) },
  { id: 'w_speed_demon', tree: 'momentum', row: 4, col: 1, max: 1, name: 'Speed Demon', icon: '😈', capstone: true,
    desc: () => 'Speed counts for more: the bonus damage your speed abilities get from going fast grows about 45% faster.', apply: (c) => c.flag('wDemon', true) },
  { id: 'w_hot_wheels', tree: 'momentum', row: 5, col: 0, max: 3, name: 'Hot Wheels', icon: '🔥', pair: 'slipstream',
    desc: (r) => `Hubcap hits have a ${12 * r}% chance to set the ground on fire under the thug (Slipstream's damage, 2s).`,
    apply: (c, r) => c.link('hubcap', 'slipstream', 'hit', 0.12 * r, (run, p, ev) => fireAt(run, p, ev.x, ev.z, { r: p.stat('area'), life: 2, dps: p.stat('damage') * pace(run) }), { icd: 0.3 }) },
  { id: 'w_spare_parts', tree: 'momentum', row: 5, col: 2, max: 3, name: 'Spare Parts', icon: '🧰', pair: 'hubcap',
    desc: (r) => `Pit Crew wrench hits have a ${10 * r}% chance to fling a free hubcap at the thug (Hubcap Toss's damage).`,
    apply: (c, r) => c.link('pit_crew', 'hubcap', 'hit', 0.1 * r, (run, p, ev) => freeCast(run, p, ev.m), { icd: 0.5 }) },
  { id: 'w_afterburner', tree: 'momentum', row: 6, col: 1, max: 3, name: 'Afterburner', icon: '🚀', pair: 'slipstream',
    desc: (r) => `Nitro lasts ${(0.5 * r).toFixed(1)}s longer, and while it's lit your Slipstream trail is twice as wide.`,
    apply: (c, r) => { c.abil('nitro', 'duration', 'add', 0.5 * r); c.flag('wAfterburn', true); } },
  { id: 'w_sound_barrier', tree: 'momentum', row: 7, col: 1, max: 1, name: 'Sound Barrier', icon: '💥', capstone: true, pair: 'nitro',
    desc: () => 'Lighting Nitro fills your Momentum to full on the spot, and Overdrive lasts 2s longer.',
    apply: (c) => {
      c.flagAdd('wOverdrive', 2);
      c.link('nitro', null, 'fire', 1, (run) => { if (run.res?.id === 'momentum' && !run.buffs.wheels_overdrive) run.res.value = run.res.max; }, { icd: 0 });
    } },

  // ── Stunt ──
  { id: 'w_air_time', tree: 'stunt', row: 0, col: 0, max: 5, name: 'Air Time', icon: '🛫',
    desc: (r) => `Stunt Jump slams deal +${12 * r}% damage.`, apply: (c, r) => c.abil('stunt_jump', 'damage', 'pct', 12 * r) },
  { id: 'w_kickflip', tree: 'stunt', row: 0, col: 2, max: 1, name: 'Kickflip', icon: '🛹',
    desc: () => '+1 air jump.', apply: (c) => c.stat('airJumps', 1) },
  { id: 'w_crash_pads', tree: 'stunt', row: 1, col: 0, max: 3, name: 'Crash Pads', icon: '🧽',
    desc: (r) => `Take ${4 * r}% less damage.`, apply: (c, r) => c.stat('armor', 0.04 * r) },
  { id: 'w_big_air', tree: 'stunt', row: 1, col: 2, max: 3, name: 'Big Air', icon: '🪂',
    desc: (r) => `Stunt Jump slams are ${10 * r}% wider and grow ${20 * r}% more with the height you fall from.`,
    apply: (c, r) => { c.abil('stunt_jump', 'area', 'pct', 10 * r); c.flagAdd('wStuntPct', 0.2 * r); } },
  { id: 'w_drift_king', tree: 'stunt', row: 2, col: 0, max: 2, name: 'Drift King', icon: '👑',
    desc: (r) => `Drift deals +${25 * r}% damage${r >= 2 ? ' and goes off on gentler turns' : ''}.`,
    apply: (c, r) => { c.abil('drift', 'damage', 'pct', 25 * r); if (r >= 2) c.flag('wDriftEase', true); } },
  { id: 'w_lap_record', tree: 'stunt', row: 2, col: 2, max: 2, name: 'Lap Record', icon: '⏱️',
    desc: (r) => `Victory Lap deals +${25 * r}% damage.`, apply: (c, r) => c.abil('victory_lap', 'damage', 'pct', 25 * r) },
  { id: 'w_stuntman', tree: 'stunt', row: 3, col: 1, max: 3, name: 'Stuntman', icon: '🎬',
    desc: (r) => `${4 * r}% chance to dodge a hit.`, apply: (c, r) => c.stat('dodge', 0.04 * r) },
  { id: 'w_kick_off', tree: 'stunt', row: 4, col: 1, max: 1, name: 'Kick Off', icon: '🦵', capstone: true,
    desc: () => 'Every air jump kicks off the thugs under you: everything within 2.8m takes a hit (40 damage, more the faster you go) and is knocked away.',
    apply: (c) => c.flag('wKickOff', true) },
  { id: 'w_donut', tree: 'stunt', row: 5, col: 0, max: 3, name: 'Donut', icon: '🍩', pair: 'oil_slick',
    desc: (r) => `Drift has a ${20 * r}% chance to spill an Oil Slick right where you turned (Oil Slick's size, slow and spin-outs).`,
    apply: (c, r) => c.link('drift', 'oil_slick', 'fire', 0.2 * r, (run, p) => {
      const pl = run.player;
      p.def.fire(run, p, { x: pl.x, z: pl.z });
    }, { icd: 1 }) },
  { id: 'w_updraft', tree: 'stunt', row: 5, col: 2, max: 3, name: 'Updraft', icon: '🌪️', pair: 'tailwind',
    desc: (r) => `While you're in the air, Tailwind deals +${30 * r}% damage. Stunt Jump landings fire a free Tailwind gust (${50 + 10 * r}% wider).`,
    apply: (c, r) => {
      c.amp((run, m, a) => (a?.def?.id === 'tailwind' && !run.player.grounded ? 0.3 * r : 0));
      c.link('stunt_jump', 'tailwind', 'fire', 1, (run, p) => {
        nova(run, p, { r: p.stat('area') * (1.5 + 0.1 * r), dmg: p.stat('damage') * 3 * pace(run), knock: 8, color: '#cfefff' });
      }, { icd: 0.5 });
    } },
  { id: 'w_wall_ride', tree: 'stunt', row: 6, col: 1, max: 3, name: 'Wall Ride', icon: '🧱', pair: 'stunt_jump',
    desc: (r) => `Drift has a ${15 * r}% chance to finish with a Stunt Jump slam right where you are (70% of its damage), no jump needed.`,
    apply: (c, r) => c.link('drift', 'stunt_jump', 'fire', 0.15 * r, (run, p) => slamAt(run, p, run.player.x, run.player.z, 0.7), { icd: 0.8 }) },
  { id: 'w_knievel', tree: 'stunt', row: 7, col: 1, max: 1, name: 'Evel Knievel', icon: '🏍️', capstone: true, pair: 'stunt_jump',
    desc: () => '+1 air jump. Stunt Jump deals +40% damage and recharges twice as fast, and every air jump also slams the ground under you (50% of Stunt Jump).',
    apply: (c) => {
      c.stat('airJumps', 1);
      c.abil('stunt_jump', 'damage', 'pct', 40);
      c.abil('stunt_jump', 'cooldown', 'pct', 100);
      c.flagAdd('wAirSlam', 0.5);
    } },

  // ── Getaway ──
  { id: 'w_seatbelt', tree: 'getaway', row: 0, col: 0, max: 5, name: 'Seatbelt', icon: '🪢',
    desc: (r) => `+${12 * r} max HP.`, apply: (c, r) => c.stat('maxHp', 12 * r) },
  { id: 'w_shoulder_pads', tree: 'getaway', row: 0, col: 2, max: 3, name: 'Shoulder Pads', icon: '🏈',
    desc: (r) => `Shoulder Check deals +${15 * r}% damage and works from ${25 - 5 * r} Momentum.`,
    apply: (c, r) => { c.abil('shoulder_check', 'damage', 'pct', 15 * r); c.flagAdd('wCheckEase', 5 * r); } },
  { id: 'w_hit_the_gas', tree: 'getaway', row: 1, col: 0, max: 3, name: 'Hit the Gas', icon: '⛽',
    desc: (r) => `Getting hit knocks ${25 * r}% less Momentum out of you.`, apply: (c, r) => c.flagAdd('wTough', 0.25 * r) },
  { id: 'w_wheelman', tree: 'getaway', row: 1, col: 2, max: 3, name: 'Wheelman', icon: '🚗',
    desc: (r) => `Getaway Car deals +${20 * r}% damage and comes ${8 * r}% sooner.`, apply: (c, r) => { c.abil('getaway_car', 'damage', 'pct', 20 * r); c.abil('getaway_car', 'cooldown', 'pct', 8 * r); } },
  { id: 'w_fender_bender', tree: 'getaway', row: 2, col: 0, max: 2, name: 'Fender Bender', icon: '🚙',
    desc: (r) => `Shoulder Check and Overdrive knock thugs ${30 * r}% harder.`, apply: (c, r) => c.flagAdd('wKnock', 0.3 * r) },
  { id: 'w_union_rules', tree: 'getaway', row: 2, col: 2, max: 2, name: 'Union Rules', icon: '🪪',
    desc: (r) => `Pit Crew mechanics bonk ${15 * r}% faster and hit ${10 * r}% harder.`, apply: (c, r) => { c.abil('pit_crew', 'rate', 'pct', 15 * r); c.abil('pit_crew', 'damage', 'pct', 10 * r); } },
  { id: 'w_untouchable', tree: 'getaway', row: 3, col: 1, max: 3, name: 'Can\'t Catch Me', icon: '🏃',
    desc: (r) => `A full Momentum meter gives an extra +${4 * r}% dodge.`, apply: (c, r) => c.flagAdd('wDodge', 0.04 * r) },
  { id: 'w_joyride', tree: 'getaway', row: 4, col: 1, max: 1, name: 'Joyride', icon: '🎢', capstone: true,
    desc: () => 'Overdrive lasts 2s longer, and Sonic Boom heals you for 15% of your max HP.', apply: (c) => { c.flagAdd('wOverdrive', 2); c.flag('wBoomHeal', 0.15); } },
  { id: 'w_hit_and_run', tree: 'getaway', row: 5, col: 0, max: 3, name: 'Hit-and-Run', icon: '🔧', pair: 'tire_iron',
    desc: (r) => `Shoulder Check hits have a ${12 * r}% chance to follow up with a free Tire Iron swing at the thug.`,
    apply: (c, r) => c.link('shoulder_check', 'tire_iron', 'hit', 0.12 * r, (run, p, ev) => freeCast(run, p, ev.m), { icd: 0.4 }) },
  { id: 'w_escort', tree: 'getaway', row: 5, col: 2, max: 3, name: 'Escort', icon: '🚓', pair: 'getaway_car',
    desc: (r) => `Sideswipe has a ${15 * r}% chance to bring the Getaway Car screeching down the same street (free, Getaway Car's damage).`,
    apply: (c, r) => c.link('sideswipe', 'getaway_car', 'fire', 0.15 * r, (run, p, ev) => {
      const e = ev.src.swipeEnd;
      if (e) run.car({ x: e.x, z: e.z, angle: Math.atan2(e.x - run.player.x, e.z - run.player.z), dmg: p.stat('damage') * pace(run), width: 2.4 * p.stat('area'), ability: p });
    }, { icd: 1 }) },
  { id: 'w_spin_out', tree: 'getaway', row: 6, col: 1, max: 3, name: 'Spin Out', icon: '😵‍💫', pair: 'oil_slick',
    desc: (r) => `Thugs standing in Oil Slick take +${15 * r}% damage from Shoulder Check, Sideswipe, Drift and Overdrive, and your contact hits knock them 50% further.`,
    apply: (c, r) => {
      c.flag('wSpinOut', true);
      const contactIds = new Set(['shoulder_check', 'sideswipe', 'drift', 'sonic_boom']);
      c.amp((run, m, a) => (contactIds.has(a?.def?.id) && run.combat.zones.some((zn) => zn.ability?.def?.id === 'oil_slick' && (zn.x - m.x) ** 2 + (zn.z - m.z) ** 2 < zn.r * zn.r) ? 0.15 * r : 0));
    } },
  { id: 'w_bumper_cars', tree: 'getaway', row: 7, col: 1, max: 1, name: 'Bumper Cars', icon: '🎠', capstone: true, pair: 'sideswipe',
    desc: () => 'Sideswipe comes back: the blur tears back the way it came, hitting everyone again. Every Shoulder Check kill knocks 0.5s off Sideswipe\'s recharge.',
    apply: (c) => {
      c.flag('wSwipeBack', true);
      c.link('shoulder_check', 'sideswipe', 'kill', 1, (run, p) => { p.cd = Math.max(0, p.cd - 0.5); }, { icd: 0.05 });
    } },
];

