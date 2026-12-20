/**
 * Wheels' gear sets: one per map, each built around one ability, dropped by that
 * map's Crime Titans (see data/gear.js). Bonuses at 2 / 3 / 5 pieces worn; k (×1 → ×2)
 * grows with the average tier of the pieces you wear from the set. Flags are read in
 * wheels/abilities.js.
 */
const r = (v) => Math.round(v);

export const WHEELS_GEAR = [
  {
    id: 'vespa_club', map: 'little_italy', name: 'Vespa Club', icon: '🛵', focus: 'hubcap', focusName: 'Hubcap Toss',
    pieces: ['Scooter Helmet', 'Driving Mittens', 'Racing-Stripe Bib', 'Chrome Diaper', 'Kick-Start Booties'],
    bonus: {
      2: { desc: (k) => `Hubcap Toss recharges ${r(20 * k)}% faster and pierces 1 more thug.`,
        apply: (c, k) => { c.abil('hubcap', 'cooldown', 'pct', 20 * k); c.abil('hubcap', 'pierce', 'add', 1); } },
      3: { desc: () => 'Boomerang: after a hubcap comes back, it flies out once more (80% damage).', apply: (c) => c.flag('wHubBounce', 1) },
      5: { desc: (k) => `Hubcap Rim: every 5th throw also sends a ring of 8 hubcaps out all around you (×${(0.7 * k).toFixed(1)} damage each, and they come back too).`,
        apply: (c, k) => c.flag('wRim', 0.7 * k) },
    },
  },
  {
    id: 'forklift', map: 'the_docks', name: 'Forklift Operator', icon: '🏗️', focus: 'shoulder_check', focusName: 'Shoulder Check',
    pieces: ['Hi-Vis Hard Cap', 'Pallet Mittens', 'Safety Vest Bib', 'Loading-Bay Diaper', 'Steel-Cap Booties'],
    bonus: {
      2: { desc: (k) => `Shoulder Check deals +${r(25 * k)}% damage and reaches ${r(15 * k)}% further.`,
        apply: (c, k) => { c.abil('shoulder_check', 'damage', 'pct', 25 * k); c.abil('shoulder_check', 'area', 'pct', 15 * k); } },
      3: { desc: () => 'Shoulder Check works from 10 Momentum, and thugs it bounces into a wall take a slam (60% of the hit).',
        apply: (c) => { c.flagAdd('wCheckEase', 15); c.flag('wCheckSlam', 0.6); } },
      5: { desc: (k) => `Pallet Jack: thugs Shoulder Check kills explode (×${(0.8 * k).toFixed(1)} its damage to everything within 2.5m).`,
        apply: (c, k) => c.flag('wCheckBoom', 0.8 * k) },
    },
  },
  {
    id: 'valet', map: 'casino_row', name: 'Valet Parking', icon: '🎩', focus: 'getaway_car', focusName: 'Getaway Car',
    pieces: ['Valet Cap', 'White Glove Mittens', 'Red Jacket Bib', 'Pinstripe Diaper', 'Shiny Booties'],
    bonus: {
      2: { desc: (k) => `Getaway Car comes ${r(20 * k)}% sooner and hits ${r(15 * k)}% harder.`,
        apply: (c, k) => { c.abil('getaway_car', 'cooldown', 'pct', 20 * k); c.abil('getaway_car', 'damage', 'pct', 15 * k); } },
      3: { desc: () => 'Double Parked: one more Getaway Car every time.', apply: (c) => c.abil('getaway_car', 'count', 'add', 1) },
      5: { desc: (k) => `Peel Out: every car leaves burning tyre tracks all along its street for 3s (×${(0.25 * k).toFixed(2)} its damage per second).`,
        apply: (c, k) => c.flag('wCarTrail', 0.25 * k) },
    },
  },
  {
    id: 'dragon_boat', map: 'chinatown', name: 'Dragon Boat', icon: '🐉', focus: 'drift', focusName: 'Drift',
    pieces: ['Paper Dragon Hat', 'Silk Mittens', 'Lantern Bib', 'Firecracker Diaper', 'Kung-Fu Booties'],
    bonus: {
      2: { desc: (k) => `Drift deals +${r(20 * k)}% damage and sprays ${r(15 * k)}% wider.`,
        apply: (c, k) => { c.abil('drift', 'damage', 'pct', 20 * k); c.abil('drift', 'area', 'pct', 15 * k); } },
      3: { desc: () => 'Drift goes off on gentler turns and recharges 30% faster.', apply: (c) => { c.flag('wDriftEase', true); c.abil('drift', 'cooldown', 'pct', 30); } },
      5: { desc: (k) => `Dragon's Tail: every Drift leaves a ring of six fires around where you turned (×${(0.5 * k).toFixed(1)} its damage per second, 2.5s).`,
        apply: (c, k) => c.flag('wDriftFire', 0.5 * k) },
    },
  },
  {
    id: 'bumper_car', map: 'coney_island', name: 'Bumper Car', icon: '🎠', focus: 'sideswipe', focusName: 'Sideswipe',
    pieces: ['Carnival Visor', 'Rubber Bumper Mittens', 'Ride Operator Bib', 'Tilt-a-Whirl Diaper', 'Light-Up Booties'],
    bonus: {
      2: { desc: (k) => `Sideswipe recharges ${r(20 * k)}% faster and runs ${r(15 * k)}% longer.`,
        apply: (c, k) => { c.abil('sideswipe', 'cooldown', 'pct', 20 * k); c.abil('sideswipe', 'range', 'pct', 15 * k); } },
      3: { desc: () => 'Sideswipe comes back: the blur tears back the way it came.', apply: (c) => c.flag('wSwipeBack', true) },
      5: { desc: (k) => `Pile-Up: every thug Sideswipe hits is bounced into the thugs next to it, hitting them for ×${(0.5 * k).toFixed(1)} its damage.`,
        apply: (c, k) => c.flag('wSwipeBump', 0.5 * k) },
    },
  },
  {
    id: 'parkour', map: 'the_heights', name: 'Parkour', icon: '🧗', focus: 'stunt_jump', focusName: 'Stunt Jump',
    pieces: ['Backwards Beanie', 'Grip Tape Mittens', 'Hoodie Bib', 'Cargo Diaper', 'High-Top Booties'],
    bonus: {
      2: { desc: (k) => `Stunt Jump slams deal +${r(20 * k)}% damage and are ${r(15 * k)}% wider.`,
        apply: (c, k) => { c.abil('stunt_jump', 'damage', 'pct', 20 * k); c.abil('stunt_jump', 'area', 'pct', 15 * k); } },
      3: { desc: () => '+1 air jump, and Stunt Jump recharges 40% faster.', apply: (c) => { c.stat('airJumps', 1); c.abil('stunt_jump', 'cooldown', 'pct', 40); } },
      5: { desc: (k) => `Wall Run: every air jump slams the ground under you (×${(0.45 * k).toFixed(2)} Stunt Jump's damage, bigger the higher you are).`,
        apply: (c, k) => c.flagAdd('wAirSlam', 0.45 * k) },
    },
  },
  {
    id: 'dirt_track', map: 'the_quarry', name: 'Dirt Track', icon: '🏍️', focus: 'slipstream', focusName: 'Slipstream',
    pieces: ['Motocross Helmet', 'Throttle Mittens', 'Mud-Flap Bib', 'Knobby Diaper', 'Dirt Bike Booties'],
    bonus: {
      2: { desc: (k) => `Slipstream burns +${r(20 * k)}% hotter and lasts ${r(20 * k)}% longer.`,
        apply: (c, k) => { c.abil('slipstream', 'damage', 'pct', 20 * k); c.abil('slipstream', 'duration', 'pct', 20 * k); } },
      3: { desc: () => 'Roost: the skid marks are 40% wider and slow thugs in them by 30%.', apply: (c) => { c.flag('wTrailWide', 1.4); c.flag('wTrailSlow', 0.3); } },
      5: { desc: (k) => `Backfire: skid marks you lay at full Momentum (or in Overdrive) explode when they burn out (×${(1.2 * k).toFixed(1)} their damage per second, 1.5× their size).`,
        apply: (c, k) => c.flag('wTrailBoom', 1.2 * k) },
    },
  },
  {
    id: 'chariot', map: 'the_colosseum', name: 'The Chariot', icon: '🏛️', focus: 'victory_lap', focusName: 'Victory Lap',
    pieces: ['Laurel Wreath', 'Rein Mittens', 'Breastplate Bib', 'Toga Diaper', 'Sandal Booties'],
    bonus: {
      2: { desc: (k) => `Victory Lap deals +${r(25 * k)}% damage and blows up ${r(10 * k)}% wider.`,
        apply: (c, k) => { c.abil('victory_lap', 'damage', 'pct', 25 * k); c.abil('victory_lap', 'area', 'pct', 10 * k); } },
      3: { desc: () => 'Short Track: a lap only needs about 3/4 of a loop.', apply: (c) => c.flag('wLapEase', true) },
      5: { desc: (k) => `Whirlwind: every Victory Lap leaves a 4s vortex that drags thugs into the middle and hurts them (×${(0.25 * k).toFixed(2)} its damage per second).`,
        apply: (c, k) => c.flag('wLapVortex', 0.25 * k) },
    },
  },
];
