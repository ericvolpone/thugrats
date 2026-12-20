import * as THREE from 'three';
import { paint, C } from '../util.js';

/**
 * Hand-shaped arenas, one per map (keyed by map.layout). Each gets a World `w`
 * with drawing + collision helpers (see world.js) and a seeded rng.
 *
 * Coordinates: arena spans -half..half on x and z (half = 80). The player
 * spawns at (0, 0); titan altars and boss pads come from data/maps.js and are
 * kept clear automatically (w.clear).
 */
export const LAYOUTS = {
  // ── Little Italy: a piazza with a fountain, rowhouse alleys, a market street ──
  little_italy(w, rnd) {
    const H = w.half;
    // main road (north) + market street (south)
    w.road(-H - 30, -32, H + 30, -24, 'x');
    w.patch(-H, 26, H, 40, '#7a6a5a', 0.015); // market street flagstones
    // piazza
    w.disc(0, 0, 17, '#9a8a76', 0.02);
    w.disc(0, 0, 12.5, '#a89882', 0.025);
    w.prop('fountain', 0, 0);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.2;
      w.prop('cafe', Math.sin(a) * 9.5, Math.cos(a) * 9.5, 0, ['#c8281e', '#2f6b3a', '#f2f2f2'][i % 3]);
    }
    // string lights over the piazza and the market
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI;
      w.deco('lights', Math.sin(a) * 17, Math.cos(a) * 17, -Math.sin(a) * 17, -Math.cos(a) * 17, 6.5);
    }
    for (let x = -60; x < 60; x += 15) w.deco('lights', x, 26, x + 15, 40, 6);
    // north: church + rowhouse clusters between the road and the edge
    w.building(0, -56, 16, 18, 11, '#cdb89a');
    w.building(0, -45, 5, 5, 20, '#cdb89a'); // bell tower
    w.rowhouses(-26, -54, 18, 14);
    w.rowhouses(26, -54, 18, 14);
    // middle: two rows each side with a narrow alley between them
    w.rowhouses(-63, -4, 10, 26);
    w.rowhouses(-43, -2, 8, 20);
    w.rowhouses(43, -2, 8, 20);
    w.rowhouses(63, -4, 10, 26);
    // south: market stalls + two blocks
    for (let x = -36; x <= 36; x += 8) if (Math.abs(x) > 6) w.prop('stall', x, 31, 0, ['#2f8a3a', '#c8281e', '#f2c037', '#2c6bb8'][Math.floor(rnd() * 4)]);
    w.rowhouses(-46, 56, 20, 14);
    w.rowhouses(46, 56, 20, 14);
    w.rowhouses(-63, 38, 10, 14);
    w.rowhouses(63, 38, 10, 14);
    // curbside parking along the main road (cars are jumpable cover)
    for (let x = -70; x <= 70; x += 9) {
      if (rnd() < 0.55) w.prop('car', x, -37.5, Math.PI / 2, ['#8a1c1c', '#1c3a8a', '#d9d4c3', '#2a2a2a', '#3a6b3a'][Math.floor(rnd() * 5)]);
      if (rnd() < 0.55) w.prop('car', x + 4, -18.5, -Math.PI / 2, ['#8a1c1c', '#1c3a8a', '#d9d4c3', '#2a2a2a', '#7ec8b8'][Math.floor(rnd() * 5)]);
    }
    // alley clutter between the rowhouse rows
    for (const x of [-53, 53]) for (let z = -14; z <= 10; z += 6) if (rnd() < 0.6) w.prop(rnd() < 0.5 ? 'dumpster' : 'crate', x, z, Math.PI / 2);
    for (const x of [-53, 53]) for (let z = -14; z <= 10; z += 8) w.deco('lights', x - 5, z, x + 5, z + 3, 7);
    // perimeter + street furniture
    w.perimeter(10);
    w.scatter(['vespa', 'vespa', 'planter', 'planter', 'trashcan', 'hydrant', 'lamp', 'bench', 'dumpster'], 110);
  },

  // ── The Docks: warehouses, a container maze, cranes on the quay, piers into the bay ──
  the_docks(w, rnd) {
    const H = w.half;
    const QUAY = 46;
    // water to the south, two piers sticking out into it
    w.water(-H - 30, QUAY, -42, H + 30);
    w.water(-28, QUAY, 16, H + 30);
    w.water(32, QUAY, H + 30, H + 30);
    w.pier(-42, QUAY, -28, 76);
    w.pier(16, QUAY, 32, 80);
    w.patch(-H, QUAY - 6, H, QUAY, '#6a6f78', 0.02); // quay apron
    w.deco('ship', 54, 66, Math.PI / 2);
    for (let x = -76; x <= 76; x += 9) if (!(x > -43 && x < -27) && !(x > 15 && x < 33)) w.prop('bollard', x, QUAY - 0.8);
    w.crane(-8, QUAY - 4);
    w.crane(46, QUAY - 4);
    // north: warehouses with loading gaps
    for (const [x, ww] of [[-62, 24], [-30, 20], [4, 22], [36, 20], [66, 18]]) w.building(x, -68, ww, 14, 8 + rnd() * 3, ['#5c6f7e', '#7a6a58', '#4f5d6b', '#6b5444'][Math.floor(rnd() * 4)]);
    // west: container yard — columns of containers with corridors, some stacked
    const cols = ['#b8452c', '#2c6bb8', '#3a8a4a', '#c8a020', '#8a3a8a'];
    for (let cx = -70; cx <= -24; cx += 7.5) {
      for (let cz = -34; cz <= 26; cz += 12) {
        if (rnd() < 0.28) continue;
        const stacked = rnd() < 0.35;
        w.prop('container', cx, cz, 0, cols[Math.floor(rnd() * cols.length)], stacked);
      }
    }
    // east: fuel tanks, a fish market and a lot of pallets and forklifts
    w.deco('tank', 46, -30, 5, 9, '#d8d8d0');
    w.deco('tank', 66, -30, 4, 8, '#c8d8e0');
    w.deco('tank', 66, -14, 3.5, 7, '#d8d0c0');
    for (let x = 30; x <= 62; x += 6) w.prop('stall', x, 14, Math.PI, ['#2c6bb8', '#f2f2f2', '#2f8a3a'][Math.floor(rnd() * 3)]);
    w.patch(26, 8, 68, 20, '#5a6670', 0.015);
    for (let i = 0; i < 7; i++) w.prop('forklift', 26 + rnd() * 44, -8 + rnd() * 40, Math.floor(rnd() * 4) * Math.PI / 2);
    for (let x = 30; x <= 62; x += 3) for (const z of [26, 30]) if (rnd() < 0.6) w.prop(rnd() < 0.5 ? 'crate' : 'barrel', x, z);
    for (let i = 0; i < 4; i++) w.deco('fence', 30 + i * 9, -44, 0, 8);
    // a few containers dropped near the quay
    for (const [x, z, r] of [[-14, 22, 0], [8, 28, Math.PI / 2], [-4, -32, Math.PI / 2]]) w.prop('container', x, z, r, ['#b8452c', '#2c6bb8', '#3a8a4a'][Math.floor(rnd() * 3)]);
    w.perimeter(12, { skipSouth: true, palette: ['#5c6f7e', '#7a6a58', '#4f5d6b', '#6b5444'] });
    w.scatter(['crate', 'crate', 'barrel', 'barrel', 'lamp', 'container'], 60, { maxZ: QUAY - 3 });
  },

  // ── Chinatown: a lantern avenue under two gates, a night market, a temple garden, tight shophouse alleys ──
  chinatown(w, rnd) {
    const H = w.half;
    w.road(-8, -H - 30, 8, H + 30, 'z');
    w.road(-H - 30, 16, H + 30, 26, 'x');
    w.deco('gate', 0, 44, 0, 18);
    w.deco('gate', 0, -42, 0, 18);
    for (let z = -66; z <= 66; z += 14) if (Math.abs(z - 21) > 7) w.deco('lanterns', -10, z, 10, z + 2, 7.5);
    // night market: stalls along the cross street, lanterns zig-zagging overhead
    for (let x = -70; x <= 70; x += 7) {
      if (Math.abs(x) < 13) continue;
      w.prop('stall', x, 12.5, Math.PI, ['#c8281e', '#f2c037', '#2f7a4a', '#e8e2d0'][Math.floor(rnd() * 4)]);
      w.prop('stall', x + 3, 29.5, 0, ['#c8281e', '#f2c037', '#2f7a4a', '#e8e2d0'][Math.floor(rnd() * 4)]);
      if (Math.round(x / 7) % 2 === 0) w.deco('lanterns', x, 14, x + 7, 28, 7);
    }
    // west: temple garden with a pagoda, a koi pond, bonsai and mahjong tables
    w.patch(-74, -40, -16, 6, '#5a6a4a', 0.015);
    w.deco('pagoda', -52, -24, 14);
    w.pond(-32, -10, 7);
    for (let i = 0; i < 10; i++) w.prop('bonsai', -70 + i * 6, -38 + (i % 2) * 2);
    for (const [x, z] of [[-60, -4], [-50, 2], [-62, -12], [-44, -4]]) w.prop('mahjong', x, z);
    w.patch(-22, -36, -18, 4, '#8a8078', 0.016); // stone path
    // east: shophouses packed tight, with narrow alleys between
    w.rowhouses(30, -58, 18, 12);
    w.rowhouses(58, -58, 16, 12);
    w.rowhouses(44, -14, 12, 16);
    w.rowhouses(66, -14, 8, 16);
    for (let z = -28; z <= 2; z += 6) if (rnd() < 0.7) w.prop(rnd() < 0.5 ? 'crate' : 'barrel', 55, z);
    for (let z = -26; z <= 0; z += 7) w.deco('lanterns', 50, z, 60, z + 2, 5.5);
    // south: shophouses and a mahjong courtyard
    w.rowhouses(-34, 56, 22, 12);
    w.rowhouses(34, 56, 22, 12);
    w.patch(18, 34, 50, 44, '#6a5a52', 0.016);
    for (const [x, z] of [[24, 38], [32, 40], [40, 38], [46, 41]]) w.prop('mahjong', x, z);
    w.rowhouses(-44, 40, 18, 8);
    w.building(24, -2, 8, 10, 7, '#8a2a22', '#ffb070'); // dim sum hall
    w.deco('lanterns', 20, 4, 28, 4, 7.5);
    // north
    w.rowhouses(-34, -62, 20, 12);
    w.rowhouses(36, -36, 16, 8);
    w.perimeter(12, { palette: ['#8a2a22', '#6a3a2a', '#3a4a3a', '#5a2a2a'] });
    w.scatter(['crate', 'barrel', 'trashcan', 'lamp', 'bonsai', 'vespa', 'dumpster'], 70);
  },

  // ── Coney Island: amusement park up top, the boardwalk, the beach and a pier ──
  coney_island(w, rnd) {
    const H = w.half;
    const SHORE = 64;
    // sea + pier
    w.water(-H - 30, SHORE, -5, H + 30);
    w.water(5, SHORE, H + 30, H + 30);
    w.pier(-5, SHORE, 5, H + 4);
    // beach
    w.patch(-H, 30, H, SHORE, '#d8c08a', 0.015);
    for (let i = 0; i < 26; i++) {
      const x = -70 + rnd() * 140, z = 36 + rnd() * 24;
      w.prop('umbrella', x, z, rnd() * 6, ['#2c6bb8', '#e0281e', '#f2c037', '#2f8a3a', '#ff4fd8'][Math.floor(rnd() * 5)]);
    }
    for (const x of [-48, -24, 24, 48]) w.building(x, 46, 4, 4, 4.5, '#f4f1ea'); // lifeguard huts
    // the boardwalk: planks, booths along the north edge, lamps
    for (let z = 18; z < 28; z += 1.25) w.patch(-H, z, H, z + 1.15, Math.floor(z / 1.25) % 2 ? '#9a7450' : '#8a6644', 0.02, false);
    w.mm.push({ x0: -H, z0: 18, x1: H, z1: 28, color: '#9a7450' });
    for (let x = -72; x <= 72; x += 9) {
      if (Math.abs(x) < 8) continue;
      w.prop(rnd() < 0.6 ? 'booth' : 'stall', x, 13.5, Math.PI, ['#e0281e', '#2c6bb8', '#f2c037', '#2f8a3a', '#ff4fd8'][Math.floor(rnd() * 5)]);
    }
    for (let x = -76; x <= 76; x += 12) { w.prop('lamp', x, 28.6); w.prop('bench', x + 6, 28.8); }
    // amusement park
    w.patch(-H, -50, H, 10, '#5a5a56', 0.012);
    w.deco('ferris', -42, -12, Math.PI / 2, 11);
    w.prop('carousel', 30, -2);
    // bumper cars: a fenced rink full of jumpable cars
    w.patch(-9, -36, 9, -24, '#3a3a5a', 0.016);
    w.deco('fence', 0, -36, 0, 18);
    w.deco('fence', -9, -30, Math.PI / 2, 12);
    w.deco('fence', 9, -30, Math.PI / 2, 12);
    for (const [x, z, r] of [[-5, -32, 0.4], [3, -28, 2], [5, -33, 1.2]]) w.prop('car', x, z, r, ['#e0281e', '#2c6bb8', '#f2c037'][Math.floor(rnd() * 3)]);
    w.building(62, -4, 4, 4, 24, '#e0281e', '#ffe0a0'); // drop tower
    w.building(-62, 2, 10, 8, 6, '#5a2a6a', '#c08aff'); // haunted house
    w.deco('coaster', -70, -40, 70, -40, 5);
    w.deco('coaster', 70, -40, 70, -24, 5.5);
    w.deco('coaster', -70, -40, -70, -24, 5.5);
    w.deco('lights', -60, 4, 60, 4, 7);
    for (const [x, z] of [[-14, -26], [14, -26], [-14, 2], [14, 2]]) w.prop('stall', x, z, 0, ['#e0281e', '#f2c037'][Math.floor(rnd() * 2)]);
    // north: arcades and a funhouse
    w.building(-22, -62, 18, 12, 8, '#c84a3a', '#ffe0a0');
    w.building(22, -62, 18, 12, 9, '#3a7aa8', '#ff8af0');
    w.casino(0, -68, 12, 8, 10, '#e8c050', '#ff4fd8');
    w.perimeter(12, { skipSouth: true, palette: ['#e0e0d0', '#c84a3a', '#3a7aa8', '#e8c050'] });
    w.scatter(['trashcan', 'bench', 'booth', 'lamp', 'planter'], 40, { maxZ: 12 });
  },

  // ── The Heights: an elevated train over the main street, a half-built tower,
  //    rooftops linked by ramps, loading docks and a footbridge. Everything here is
  //    a level you can stand on (world.js deck / ramp / roof / block). ──
  the_heights(w, rnd) {
    const H = w.half;
    const steel = { color: '#5a5f6a', color2: '#50555e', post: '#3a3e46', mm: '#9aa0aa' };
    // the El: a long deck over the main street, stairs up on both sides
    w.road(-H - 30, -4, H + 30, 4, 'x');
    w.deck(-74, -4.5, 74, 4.5, 5.2, { ...steel, thick: 0.6, postEvery: 9, rails: ['n', 's'] });
    for (const z of [-1.6, 1.6]) w.dparts.push(paint(new THREE.BoxGeometry(148, 0.12, 0.14).translate(0, 5.26, z), C('#9a9aa2')));
    for (let x = -72; x <= 72; x += 2.4) w.dparts.push(paint(new THREE.BoxGeometry(0.3, 0.05, 4.2).translate(x, 5.22, 0), C('#3a2a22')));
    const stairs = { color: '#7a7e86', color2: '#5a5e66', mm: '#b8bcc4' };
    w.ramp(-46, 4.5, -42, 17, 'z', -1, 5.2, 0, stairs);
    w.ramp(10, 4.5, 14, 17, 'z', -1, 5.2, 0, stairs);
    w.ramp(38, -17, 42, -4.5, 'z', 1, 5.2, 0, stairs);
    w.ramp(-66, -17, -62, -4.5, 'z', 1, 5.2, 0, stairs);
    for (let x = -70; x <= 70; x += 7) if (rnd() < 0.5 && Math.abs(x - 12) > 4 && Math.abs(x + 44) > 4 && Math.abs(x - 40) > 4 && Math.abs(x + 64) > 4) w.prop('car', x, rnd() < 0.5 ? -2.2 : 2.2, Math.PI / 2, ['#c8a020', '#2a2a2a', '#8a1c1c', '#d9d4c3'][Math.floor(rnd() * 4)]);

    // north-east: the half-built tower. Plywood floor at 3.6, a steel floor at 7.2
    const ply = { color: '#9a8058', color2: '#8a7048', post: '#c8501e', mm: '#c8a860', postEvery: 6 };
    w.deck(30, -64, 62, -40, 3.6, { ...ply, thick: 0.4, rails: ['n', 'e'], rail: '#ff8a1e' });
    w.ramp(20, -50, 30, -46, 'x', 1, 3.6, 0, { color: '#9a8058', color2: '#7a6038', mm: '#d8b870' });
    w.deck(38, -64, 58, -56, 7.2, { ...ply, color: '#6a6e76', color2: '#5a5e66', thick: 0.4, rails: ['n', 'w'], rail: '#ff8a1e' });
    w.ramp(54, -56, 58, -44, 'z', -1, 7.2, 3.6, { color: '#6a6e76', color2: '#4a4e56', mm: '#d8b870' });
    w.crane(68, -28);
    w.patch(18, -70, 70, -22, '#6a6258', 0.014); // dirt lot
    for (const [x, z, r] of [[24, -60, 0], [24, -30, Math.PI / 2]]) w.prop('container', x, z, r, ['#c8a020', '#b8452c'][Math.floor(rnd() * 2)]);
    for (let i = 0; i < 8; i++) w.prop(rnd() < 0.5 ? 'crate' : 'barrel', 32 + rnd() * 28, -36 + rnd() * 10);
    for (let i = 0; i < 4; i++) w.deco('fence', 22 + i * 9, -21, 0, 8);

    // north-west: rooftops climbing toward a water tower, linked by ramps and planks
    const roofCols = ['#7a4a3a', '#8a5a44', '#5a4a4a', '#6a6a72'];
    w.roof(-62, -38, 14, 10, 3, roofCols[0]);
    w.ramp(-66, -33, -62, -24, 'z', -1, 3, 0, { color: '#4a4a50', color2: '#3a3a40' }); // fire escape
    w.roof(-62, -57, 14, 12, 4.5, roofCols[1]);
    w.ramp(-64, -51, -60, -43, 'z', -1, 4.5, 3, { color: '#7a5a3a', color2: '#6a4a2a' }); // plank bridge
    w.roof(-41, -57, 12, 12, 6, roofCols[2]);
    w.ramp(-55, -59, -47, -55, 'x', 1, 6, 4.5, { color: '#7a5a3a', color2: '#6a4a2a' });
    w.roof(-41, -40, 10, 10, 8, roofCols[3]);
    w.ramp(-43, -51, -39, -45, 'z', 1, 8, 6, { color: '#7a5a3a', color2: '#6a4a2a' });
    w.waterTower(-41, -40, 8);
    w.building(-24, -44, 8, 12, 10, '#6a4a3a');

    // south-east: loading docks (hop up) and a warehouse roof (stairs + landing)
    w.block(30, 22, 66, 30, 1.4, '#8a8680', { stripe: '#f2c037' });
    w.ramp(24, 24, 30, 28, 'x', 1, 1.4, 0, { color: '#8a8680', color2: '#7a7670', stairs: false });
    w.roof(50, 42, 32, 14, 5.5, '#5c6f7e', { top: '#4a4e54' });
    w.ramp(28, 33, 34, 45, 'z', 1, 5.5, 0, { color: '#4a4a50', color2: '#3a3a40' });
    w.deck(28, 45, 34, 49, 5.5, { color: '#4a4a50', color2: '#3a3a40', post: '#2a2a30', postEvery: 6 });
    for (let x = 32; x <= 64; x += 4) if (rnd() < 0.6) w.prop(rnd() < 0.5 ? 'barrel' : 'crate', x, 19.5);
    w.prop('forklift', 20, 22, Math.PI / 2);

    // south-west: a footbridge over a side street, a little park
    w.road(-40, 6, -32, H + 30, 'z');
    w.deck(-50, 38, -22, 44, 4.6, { color: '#8a5a3a', color2: '#7a4a2a', post: '#3a3e46', rails: ['n', 's'], rail: '#d8d0c0' });
    w.ramp(-62, 38, -50, 44, 'x', 1, 4.6, 0, { color: '#8a5a3a', color2: '#7a4a2a' });
    w.ramp(-22, 38, -10, 44, 'x', -1, 4.6, 0, { color: '#8a5a3a', color2: '#7a4a2a' });
    w.patch(-74, 48, -44, 74, '#4a5a3e', 0.015);
    for (let i = 0; i < 7; i++) w.prop(rnd() < 0.5 ? 'planter' : 'bench', -72 + rnd() * 26, 50 + rnd() * 22, Math.floor(rnd() * 4) * Math.PI / 2);

    // the spawn plaza, shops along the south and east
    w.disc(0, 24, 9, '#7c7a7e', 0.02);
    w.rowhouses(0, 64, 26, 12);
    w.rowhouses(-6, -26, 18, 10);
    w.building(64, 2 + 12, 12, 10, 10, '#6a6a72');
    w.patch(44, -14, 72, 2, '#2e2e34', 0.016); // parking lot (under the El's east end)
    w.perimeter(12, { palette: ['#7a4a3a', '#8a5a44', '#5a4a4a', '#6a6a72'] });
    w.scatter(['crate', 'barrel', 'trashcan', 'hydrant', 'lamp', 'dumpster', 'bench'], 70);
  },

  // ── Casino Row: the Strip, giant casinos, a fountain show, a parking lot ──
  casino_row(w, rnd) {
    const H = w.half;
    // the Strip runs north-south through the middle
    w.road(-11, -H - 30, 11, H + 30, 'z', '#241c2c', '#ff4fd8');
    for (let z = -72; z <= 72; z += 12) if (Math.abs(z) > 10) w.prop('palm', 0, z);
    // west: casino, fountain show, open-air casino floor
    w.casino(-54, -54, 28, 22, 18, '#3b1d4a', '#ff4fd8');
    w.disc(-46, -6, 11.5, '#c8b8d8', 0.02);
    w.pool(-46, -6, 9.5);
    w.patch(-68, 28, -26, 54, '#6a1020', 0.02); // red carpet
    for (let x = -64; x <= -32; x += 4) for (const z of [32, 40]) w.prop('slot', x, z);
    for (const x of [-60, -48, -36]) w.prop('roulette', x, 49);
    w.deco('neon', -18, -20, Math.PI / 2, '#58c4ff', 7, 3.5, 7);
    w.deco('neon', -18, 40, Math.PI / 2, '#ff4fd8', 7, 3.5, 7);
    // east: casino, parking lot, chapel, giant dice
    w.casino(54, -56, 26, 20, 16, '#1d2e4a', '#58c4ff');
    w.patch(28, -14, 72, 24, '#2a2a30', 0.02);
    for (let x = 31; x <= 70; x += 3.5) { w.patch(x - 0.08, -12, x + 0.08, -4, '#e8e8e8', 0.03); w.patch(x - 0.08, 14, x + 0.08, 22, '#e8e8e8', 0.03); }
    for (let x = 33; x <= 68; x += 3.5) {
      if (rnd() < 0.7) w.prop('car', x, -8, 0, ['#8a1c1c', '#1c3a8a', '#d9d4c3', '#2a2a2a', '#ff4fd8', '#f2c037'][Math.floor(rnd() * 6)]);
      if (rnd() < 0.7) w.prop('car', x, 18, Math.PI, ['#8a1c1c', '#1c3a8a', '#d9d4c3', '#2a2a2a', '#58c4ff'][Math.floor(rnd() * 5)]);
    }
    w.building(62, 52, 12, 12, 8, '#f2e8f0'); // wedding chapel
    w.building(62, 44, 3, 3, 14, '#f2e8f0');
    w.prop('dice', 38, 50, 0.4);
    w.prop('dice', 43, 55, 1.1);
    w.deco('neon', 18, 0, -Math.PI / 2, '#f2c037', 8, 4, 8);
    // pawn shops and a motel to break up the corners
    w.building(-26, -64, 12, 10, 9, '#4a1d2e', '#ffd23f');
    w.building(30, 66, 16, 10, 7, '#2a2a2a', '#58c4ff');
    w.building(-66, 6, 10, 14, 10, '#1d2e4a', '#ff8af0');
    // valet line of limos and taxis in front of the casinos
    for (let z = -64; z <= -46; z += 5.5) { w.prop('car', -18, z, 0, '#111116'); w.prop('car', 18, z, Math.PI, '#f2c037'); }
    // planters and benches along the Strip sidewalks
    for (let z = -70; z <= 70; z += 10) {
      if (Math.abs(z) < 12) continue;
      w.prop(rnd() < 0.5 ? 'planter' : 'bench', -14.5, z, Math.PI / 2);
      w.prop(rnd() < 0.5 ? 'planter' : 'bench', 14.5, z + 5, -Math.PI / 2);
    }
    // neon arches over the Strip
    for (const z of [-36, 36]) w.deco('lights', -12, z, 12, z, 9);
    w.perimeter(12, { palette: ['#3b1d4a', '#1d2e4a', '#4a1d2e', '#2a2a2a'] });
    w.scatter(['bench', 'trashcan', 'lamp', 'palm', 'car', 'planter'], 50);
  },

  // ── The Quarry: eight gravel islands (raised blocks, PH high) round a deep pit. The pit and
  //    the four flooded cuts that run out from it are the low ground; the ONLY way back up is
  //    the haul road (a ramp) on the pit's south side. Rope bridges link the islands over the
  //    cuts and a catwalk crosses the pit. Nothing in the pit is tall enough to climb out on. ──
  the_quarry(w, rnd) {
    const H = w.half, PH = 5, P = 28, L = 20; // island height, pit half-size, cut inner edge (cuts are L..P wide)
    const top = '#9a8a68', side = '#6e6252', mm = '#a8987a';
    const isl = (x0, z0, x1, z1) => {
      w.block(x0, z0, x1, z1, PH, '#8a7e6a', { top, side, stripe: '#d8c050', mm });
      // a painted lip round the edge (you can see where the drop is), gravel patches on top
      const y = PH + 0.025, b = 0.7;
      w.patch(x0, z0, x1, z0 + b, '#d8b040', y, false); w.patch(x0, z1 - b, x1, z1, '#d8b040', y, false);
      w.patch(x0, z0, x0 + b, z1, '#d8b040', y, false); w.patch(x1 - b, z0, x1, z1, '#d8b040', y, false);
      for (let i = 0; i < (x1 - x0) * (z1 - z0) / 160; i++) {
        const px = x0 + 3 + rnd() * (x1 - x0 - 10), pz = z0 + 3 + rnd() * (z1 - z0 - 10), sz = 2 + rnd() * 4;
        w.patch(px, pz, px + sz, pz + sz * (0.6 + rnd() * 0.8), rnd() < 0.5 ? '#8a7a5a' : '#a89a78', PH + 0.015, false);
      }
    };
    // the islands: four edge islands and four corner islands, all the way out to the quarry wall
    isl(-L, -H, L, -P); isl(-L, P, L, H); isl(-H, -L, -P, L); isl(P, -L, H, L);
    isl(-H, -H, -P, -P); isl(P, -H, H, -P); isl(-H, P, -P, H); isl(P, P, H, H);
    // the cuts flood toward the wall (a sump nobody climbs out of): low ground only near the pit
    const SUMP = 56;
    for (const s of [-1, 1]) {
      w.water(s > 0 ? L : -P, -H - 30, s > 0 ? P : -L, -SUMP);
      w.water(s > 0 ? L : -P, SUMP, s > 0 ? P : -L, H + 30);
      w.water(-H - 30, s > 0 ? L : -P, -SUMP, s > 0 ? P : -L);
      w.water(SUMP, s > 0 ? L : -P, H + 30, s > 0 ? P : -L);
    }
    // the pit floor: churned gravel, darker toward the middle, tyre ruts down the haul road
    w.patch(-P, -P, P, P, '#564c40', 0.012);
    w.disc(0, -6, 16, '#4e453a', 0.016);
    w.disc(0, -6, 8, '#463e34', 0.02);
    for (const s of [-1, 1]) w.patch(s * 2.4 - 0.5, 6, s * 2.4 + 0.5, P, '#3e362e', 0.022, false);
    // the haul road: the one ramp out, up onto the south island
    w.ramp(-4, 14, 4, P, 'z', 1, PH, 0, { color: '#7a6e5a', color2: '#6a5e4a', mm: '#c8b890', stairs: false });
    // the catwalk across the pit (west island to east island); the pit's traffic runs under it
    w.deck(-P, -2, P, 2, PH, { color: '#8a6a44', color2: '#7a5a38', post: '#4a4a52', postEvery: 14, rails: ['n', 's'], rail: '#d8c050', mm: '#c8a070' });
    // rope bridges over the cuts, linking the islands into a ring
    const bridge = { color: '#8a6a44', color2: '#6a4a2a', posts: false, rails: [], mm: '#c8a070' };
    for (const s of [-1, 1]) {
      w.deck(s > 0 ? L : -P, -46, s > 0 ? P : -L, -40, PH, { ...bridge, rails: ['w', 'e'], rail: '#d8c8a0' });
      w.deck(s > 0 ? L : -P, 40, s > 0 ? P : -L, 46, PH, { ...bridge, rails: ['w', 'e'], rail: '#d8c8a0' });
      w.deck(-46, s > 0 ? L : -P, -40, s > 0 ? P : -L, PH, { ...bridge, rails: ['n', 's'], rail: '#d8c8a0' });
      w.deck(40, s > 0 ? L : -P, 46, s > 0 ? P : -L, PH, { ...bridge, rails: ['n', 's'], rail: '#d8c8a0' });
    }
    // up on the islands: a rock crusher, conveyor sheds, spoil heaps, stacked kit (onTop lifts props)
    w.onTop(PH, () => {
      w.crane(-60, -12);
      for (const [x, z, r] of [[56, -42, 0], [-34, 58, Math.PI / 2], [36, 64, 0]]) w.prop('container', x, z, r, ['#c8a020', '#b8452c', '#2c6bb8'][Math.floor(rnd() * 3)]);
      for (let i = 0; i < 46; i++) {
        const x = (rnd() * 2 - 1) * (H - 6), z = (rnd() * 2 - 1) * (H - 6);
        if (Math.abs(x) < P + 2 && Math.abs(z) < P + 2) continue; // not the pit (or its lip)
        if ((Math.abs(x) > L - 2 && Math.abs(x) < P + 2) || (Math.abs(z) > L - 2 && Math.abs(z) < P + 2)) continue; // not the cuts or a bridge end
        w.prop(['crate', 'barrel', 'forklift', 'lamp', 'crate', 'barrel'][Math.floor(rnd() * 6)], x, z, Math.floor(rnd() * 4) * Math.PI / 2);
      }
    });
    for (const [x, z, sx, sz] of [[-66, -40, 8, 6], [64, 36, 6, 10], [40, -68, 10, 6]]) {
      // spoil heaps: little stepped mounds on the islands (hop up for a better look)
      w.block(x - sx / 2, z - sz / 2, x + sx / 2, z + sz / 2, PH + 1.2, '#7a6e5a', { top: '#8a7e64', side: '#6a5e4a', mm: '#b8a888' });
    }
    w.building(-66, -68, 10, 8, 12, '#7a6e5a'); // the crusher house (on the NW island, reaching up from the floor)
    w.perimeter(12, { palette: ['#8a7e6a', '#7a6e5a', '#6a6050', '#9a8a6e'] });
    // the pit gets only low junk: nothing there to climb out on
    w.scatter(['crate', 'barrel', 'trashcan', 'crate'], 22);
  },

  // ── The Colosseum: a round sand floor ringed by stepped stands. Four aisles (ramps) climb to
  //    the top walkway the thugs pour in from; the wall and the crowd are beyond it. ──
  the_colosseum(w, rnd) {
    const H = w.half, R = w.map.floor ?? 34, T = 4, STEPH = 1.2, NT = 4; // floor radius, tier depth, rise per tier, tiers
    const TOP = R + T * NT; // outer edge of the walkway (top tier)
    const AISLE = 4;
    const stone = C('#c8b89a'), seat = C('#a8987a'), riser = C('#7a6a52');
    const tierTop = [C('#b03a2e'), C('#d8c8a8'), C('#b03a2e'), C('#e8dcc0')]; // red seat rows, stone steps, the pale walkway
    // tiers: each 2m row of the stands is cut into runs of one height (fewer colliders than cells)
    for (let z = -TOP - 6; z < TOP + 6; z += 2) {
      const cz = z + 1;
      let run = null;
      const flush = () => {
        if (!run) return;
        const h = run.h;
        w.bparts.push(paint(new THREE.BoxGeometry(run.x1 - run.x0, h, 2).translate((run.x0 + run.x1) / 2, h / 2, cz), (p) => (p.y > h - 0.05 ? tierTop[run.t] : riser), 0.05));
        w.rects.push({ x0: run.x0, z0: z, x1: run.x1, z1: z + 2, h, kind: 'roof' });
        run = null;
      };
      for (let x = -TOP - 6; x < TOP + 6; x += 2) {
        const cx = x + 1, d = Math.hypot(cx, cz);
        const aisle = (Math.abs(cx) < AISLE || Math.abs(cz) < AISLE) && d < TOP; // the four aisles stay open for the ramps
        // (the top tier runs on under the wall, so there's no gap between them)
        const t = d < R || aisle || d >= TOP + 5 ? -1 : Math.min(NT - 1, Math.floor((d - R) / T));
        if (t < 0 || !run || run.t !== t) flush();
        if (t >= 0) { if (!run) run = { x0: x, x1: x + 2, t, h: STEPH * (t + 1) }; else run.x1 = x + 2; }
      }
      flush();
    }
    // the aisles: a ramp up each one to the walkway
    const top = STEPH * NT, ac = { color: '#b8a888', color2: '#a89878', mm: '#e8d8b0' };
    w.ramp(-AISLE, -TOP, AISLE, -R, 'z', -1, top, 0, ac);
    w.ramp(-AISLE, R, AISLE, TOP, 'z', 1, top, 0, ac);
    w.ramp(-TOP, -AISLE, -R, AISLE, 'x', -1, top, 0, ac);
    w.ramp(R, -AISLE, TOP, AISLE, 'x', 1, top, 0, ac);
    w.mm.push({ x: 0, z: 0, r: TOP, color: '#a89878', level: STEPH * 2 });
    w.mm.push({ x: 0, z: 0, r: R, color: '#b89a6a' });
    w.levels = true;
    // the wall and the crowd: every 4m cell past the walkway is solid, stepping up and back, with fans on it
    const S = 4, crowd = ['#c8281e', '#2c6bb8', '#f2c037', '#f4f4f4', '#2f8a3a', '#ff4fd8', '#8a4a2a'];
    for (let x = -H - 12; x < H + 12; x += S) {
      for (let z = -H - 12; z < H + 12; z += S) {
        const cx = x + S / 2, cz = z + S / 2, d = Math.hypot(cx, cz);
        if (d < TOP + 2) continue;
        const h = Math.min(14, 6.5 + (d - TOP) * 0.45);
        w.bparts.push(paint(new THREE.BoxGeometry(S, h, S).translate(cx, h / 2, cz), (p) => (p.y > h - 0.05 ? seat : stone), 0.05));
        if (d < TOP + 22) for (let i = 0; i < 3; i++) {
          const fx = cx + (rnd() - 0.5) * 3, fz = cz + (rnd() - 0.5) * 3;
          w.bparts.push(paint(new THREE.BoxGeometry(0.55, 0.9, 0.45).translate(fx, h + 0.45, fz), C(crowd[Math.floor(rnd() * crowd.length)])));
        }
        w.rects.push({ x0: x, z0: z, x1: x + S, z1: z + S, h: 99, vh: h, kind: 'building' });
      }
    }
    // gates (the tunnels the thugs come out of) under the four aisles' tops, flagged pillars between them
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8, x = Math.sin(a) * (TOP + 3.5), z = Math.cos(a) * (TOP + 3.5);
      w.bparts.push(paint(new THREE.BoxGeometry(2.4, 16, 2.4).translate(x, 8, z), C('#d8c8a8')));
      w.bparts.push(paint(new THREE.BoxGeometry(0.1, 3, 2).translate(x, 13, z), C(['#c8281e', '#f2c037'][i % 2])));
    }
    // the floor: raked sand, a painted ring, the champion's dais in the middle (hop up) and a little cover
    w.disc(0, 0, R + 0.5, '#c8a878', 0.012);
    w.disc(0, 0, R - 1.2, '#b89a6a', 0.014);
    w.disc(0, 0, R - 2, '#c8a878', 0.016);
    w.disc(0, 0, 7.5, '#a8885a', 0.02);
    w.block(-4, -4, 4, 4, 1.2, '#b8a888', { top: '#d8c8a8', side: '#a89878', stripe: '#c8281e', mm: '#e8d8b0' });
    for (const [x, z] of [[-14, 0], [14, 0], [0, -14], [0, 12]]) w.prop('lamp', x * 1.6, z * 1.6);
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + 0.3, r = 12 + rnd() * 14;
      w.prop(['crate', 'barrel', 'bench'][i % 3], Math.sin(a) * r, Math.cos(a) * r, a);
    }
    // the emperor's box on the north stands
    w.onTop(top, () => { for (const x of [-8, 8]) w.prop('lamp', x, -TOP + 1); });
  },

  // ── The Yard (raid arena, data/maps.js RAID_MAPS): a round prison yard inside thick walls ──
  the_yard(w, rnd) {
    const R = w.map.yard ?? 40, H = w.half, S = 4;
    const stone = C('#6e6a62'), cap = C('#4a4842'), dark = C('#3a3834');
    // the wall: every 4 m cell outside the yard is solid (so nothing spawns or wanders out there)
    for (let x = -H - 12; x < H + 12; x += S) {
      for (let z = -H - 12; z < H + 12; z += S) {
        const cx = x + S / 2, cz = z + S / 2, d = Math.hypot(cx, cz);
        if (d < R + 2) continue;
        const rim = d < R + 7;
        const h = rim ? 6.5 + ((Math.floor(cx * 7 + cz * 13) & 3) * 0.25) : 9;
        w.bparts.push(paint(new THREE.BoxGeometry(S, h, S).translate(cx, h / 2, cz), (p) => (p.y > h - 0.05 ? (rim ? cap : dark) : stone), 0.05));
        w.rects.push({ x0: x, z0: z, x1: x + S, z1: z + S, h: 99, vh: h, kind: 'building' });
      }
    }
    // guard towers on the wall
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8, x = Math.sin(a) * (R + 5), z = Math.cos(a) * (R + 5);
      w.bparts.push(paint(new THREE.BoxGeometry(4.5, 13, 4.5).translate(x, 6.5, z), (p) => (p.y > 12.9 ? cap : C('#5e5a54')), 0.05));
      w.bparts.push(paint(new THREE.BoxGeometry(5.5, 0.5, 5.5).translate(x, 13.2, z), C('#2a2a2a')));
    }
    // the yard floor: worn dirt, a painted ring near the wall, the drain in the middle the Warden climbs out of
    w.disc(0, 0, R + 2, '#6a6458', 0.012);
    w.disc(0, 0, R - 0.6, '#5a5650', 0.014);
    w.disc(0, 0, R - 1.4, '#6a6458', 0.016);
    w.disc(0, 0, 9, '#4e4a44', 0.02);
    w.disc(0, 0, 4.2, '#2a2826', 0.024);
    w.disc(0, 0, 3.4, '#121212', 0.028);
    for (const [x0, z0, x1, z1] of [[-12, 30, 12, 31], [-12, -31, 12, -30]]) w.patch(x0, z0, x1, z1, '#e8d26a', 0.02);
    // a little cover near the walls (jumpable); the middle stays open for the fight
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + rnd() * 0.3, r = R - 6 - rnd() * 5;
      w.prop(['crate', 'barrel', 'bench'][i % 3], Math.sin(a) * r, Math.cos(a) * r, a);
    }
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2, r = R - 2.5;
      w.prop('lamp', Math.sin(a) * r, Math.cos(a) * r);
    }
  },

  // ── The Scrapyard (chase raid, data/maps.js RAID_MAPS): a junkyard inside a wall of crushed cars.
  //    North: the upper yard, UP m up (too high to jump), reached by three ramps from the lot, with
  //    two oil pits cut into it (one ramp out of each; a catwalk over the west one) and the crusher
  //    standing on it. South: the lot, with car stacks nobody but the Snitch gets up on, two raised
  //    corners (one ramp each) and low junk to hop. ──
  the_scrapyard(w, rnd) {
    const E = 52, UP = 3.4;
    const CARS = ['#8a1c1c', '#1c3a8a', '#d9d4c3', '#2a2a2a', '#3a6b3a', '#b8862c', '#6a2a6a', '#4a6a7a', '#7a4a2a'];
    const car = () => C(CARS[Math.floor(rnd() * CARS.length)]);
    const rust = '#4a3e34', dirt = '#5e584e';
    // crushed cars: bands of car colours down every face of a stack (visual only, just proud of the faces)
    const faces = (x0, z0, x1, z1, h) => {
      for (let y = 0; y < h - 0.1; y += 0.85) {
        const t = Math.min(0.75, h - y - 0.05);
        for (let x = x0; x < x1 - 0.1; x += 4) {
          const len = Math.min(4, x1 - x) - 0.15;
          for (const z of [z0 - 0.06, z1 + 0.06]) w.bparts.push(paint(new THREE.BoxGeometry(len, t, 0.14).translate(x + len / 2 + 0.07, y + t / 2 + 0.05, z), car(), 0.08));
        }
        for (let z = z0; z < z1 - 0.1; z += 4) {
          const len = Math.min(4, z1 - z) - 0.15;
          for (const x of [x0 - 0.06, x1 + 0.06]) w.bparts.push(paint(new THREE.BoxGeometry(0.14, t, len).translate(x, y + t / 2 + 0.05, z + len / 2 + 0.07), car(), 0.08));
        }
      }
    };
    const stack = (x0, z0, x1, z1, h, o = {}) => {
      w.block(x0, z0, x1, z1, h, rust, { top: o.top ?? dirt, side: rust, mm: o.mm ?? (h > UP + 0.5 ? '#8a6a4a' : '#7a7064'), stripe: o.stripe });
      if (o.faces !== false) faces(x0, z0, x1, z1, h);
    };

    // the wall: crushed cars stacked high all round (one collider a side; the stacks are drawn per 4 m column)
    for (const [x0, z0, x1, z1] of [[-E - 30, -E - 30, -E, E + 30], [E, -E - 30, E + 30, E + 30], [-E, -E - 30, E, -E], [-E, E, E, E + 30]]) {
      w.rects.push({ x0, z0, x1, z1, h: 99, vh: 8, kind: 'building' });
    }
    for (let u = -E - 8; u < E + 8; u += 4) {
      for (const [d, hh] of [[0, 6.5], [4, 9]]) {
        for (const [cx, cz] of [[u + 2, -E - 2 - d], [u + 2, E + 2 + d], [-E - 2 - d, u + 2], [E + 2 + d, u + 2]]) {
          const h = hh + rnd() * 1.6;
          for (let y = 0; y < h; y += 0.85) w.bparts.push(paint(new THREE.BoxGeometry(3.7 + rnd() * 0.3, 0.78, 3.7 + rnd() * 0.3).rotateY((rnd() - 0.5) * 0.12).translate(cx, y + 0.39, cz), car(), 0.1));
        }
      }
    }
    w.patch(-E, -E, E, E, '#4a4640', 0.011);

    // the upper yard (z < -8), built in bands round the two pits
    for (const [x0, z0, x1, z1] of [
      [-E, -E, E, -40],
      [-E, -40, -36, -36], [-16, -40, E, -36],
      [-E, -36, -36, -22], [-16, -36, 14, -22], [38, -36, E, -22],
      [-E, -22, 14, -18], [38, -22, E, -18],
      [-E, -18, E, -8],
    ]) stack(x0, z0, x1, z1, UP, { stripe: '#e8b03a' });
    // ramps up from the lot (the Snitch just jumps it)
    const rc = { color: '#6a5e50', color2: '#5a4e42', mm: '#b8a888' };
    for (const x of [-E, 18, E - 6]) w.ramp(x, -8, x + 6, 4, 'z', -1, UP, 0, rc); // the side ones flush with the wall (no dead-end strip)
    // the pits: oil-black floors, one ramp out each, a catwalk across the west one
    for (const [x0, z0, x1, z1] of [[-36, -40, -16, -22], [14, -36, 38, -18]]) {
      w.patch(x0, z0, x1, z1, '#2a2622', 0.013);
      for (let i = 0; i < 5; i++) w.disc(x0 + 3 + rnd() * (x1 - x0 - 6), z0 + 3 + rnd() * (z1 - z0 - 6), 1.5 + rnd() * 2.5, '#121110', 0.018);
    }
    w.ramp(-36, -40, -30, -30, 'z', -1, UP, 0, rc);
    w.ramp(30, -24, 38, -18, 'x', 1, UP, 0, rc);
    w.deck(-36, -28, -16, -24, UP, { color: '#6a5a44', color2: '#5a4a38', post: '#3a3a40', postEvery: 10, rails: ['n', 's'], rail: '#e8b03a', mm: '#9a8a70' });
    // the crusher: a tall yellow machine on the upper yard (the Snitch's favourite perch)
    stack(-6, -34, 4, -26, 8, { top: '#3a3a3a', faces: false, mm: '#c8a020', stripe: '#2a2a2a' });
    w.bparts.push(paint(new THREE.BoxGeometry(10.1, 5, 8.1).translate(-1, UP + 2.5, -30), (p) => (Math.floor(p.y * 1.6) % 3 === 0 ? C('#2a2a2a') : C('#c8a020')), 0.06));
    // the lot: car stacks only the Snitch gets up on, two raised corners, low junk to hop
    stack(-30, 6, -22, 14, 5.4);
    stack(22, 10, 30, 16, 5.4);
    stack(-10, 20, -4, 26, 5.4);
    stack(-52, 28, -30, 52, UP);
    w.ramp(-30, 30, -22, 36, 'x', -1, UP, 0, rc);
    stack(30, 30, 52, 52, UP);
    w.ramp(22, 40, 30, 46, 'x', 1, UP, 0, rc);
    stack(40, 40, 48, 48, 7.2);
    stack(-8, 8, 10, 10, 3.0); // walls too high to jump
    stack(32, -2, 34, 12, 3.0);
    for (const [x0, z0] of [[-16, 0], [8, -2], [12, 28], [-40, 14], [36, 16]]) stack(x0, z0, x0 + 4, z0 + 4, 1.6);
    // up top: wrecks and a container or two, lamps
    w.onTop(UP, () => {
      for (const [x, z, r] of [[-44, -46, 0], [26, -46, Math.PI / 2], [46, -12, 0], [-40, -14, Math.PI / 2], [20, -12, 0]]) w.prop('car', x, z, r, CARS[Math.floor(rnd() * CARS.length)]);
      w.prop('container', 46, -30, 0, '#b8452c');
      w.prop('container', -24, -46, Math.PI / 2, '#2c6bb8');
      for (const [x, z] of [[-40, -30], [10, -44], [46, -44], [-10, -12]]) w.prop('lamp', x, z);
      w.prop('lamp', -42, 40);
      w.prop('lamp', 36, 36);
    });
    for (const [x, z] of [[-14, 36], [14, 36], [-36, -2], [38, 24], [0, 14]]) w.prop('lamp', x, z);
    w.levels = true;
    // the lot and the pits get loose junk: wrecks to hop, barrels, crates
    w.scatter(['car', 'car', 'barrel', 'crate', 'dumpster', 'barrel'], 34);
  },

};
