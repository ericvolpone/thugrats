/**
 * One hero in a run (co-op: 1–4 seats). A seat holds everything personal to its
 * hero: the Player body, abilities, items, stats, loadout, resource meter, run
 * bonuses and its pending choices. The run holds the shared world.
 *
 * The run exposes the ACTIVE seat's fields as its own (`run.player`,
 * `run.abilities`, `run.stats`...), so ability and item code that says
 * `run.player` means "the hero this is running for". `run.useSeat(seat)` /
 * `run.asSeat(seat, fn)` switch the active seat; anything that acts later
 * (bullets, zones, timers, burns...) remembers its seat and switches back to it.
 */
export const SEAT_KEYS = [
  'hero', 'player', 'abilities', 'items', 'abilItems', 'stats', 'loadout', 'flags', 'res', 'counters', 'buffs', 'leech',
  'levelBonus', 'startId', 'rerolls', 'maxed', 'banished', 'banishes', 'runLinks', 'aliases', 'sigLock', 'sigUses',
  'queue', 'choice', 'log', 'gearDrops',
];

export class Seat {
  constructor(index, hero) {
    this.index = index;
    this.hero = hero;
    this.player = null;
    this.abilities = [];
    this.items = { ring: [], title: [], rep: [], stash: [] };
    this.abilItems = []; // held items that change ability stats (some Titles, Contraband)
    this.stats = null;
    this.loadout = null;
    this.flags = null;
    // hero resource (Rage, Focus...): hero.resource = {id, name, icon, color, max, start?, decay?, decayDelay?, tick?(run, dt)}
    this.res = hero.resource ? { ...hero.resource, value: hero.resource.start ?? 0, idle: 0 } : null;
    this.counters = {}; // per-run counters for talents / set bonuses (every Nth shot...)
    this.buffs = {};
    this.leech = 0;
    this.levelBonus = { hp: 0, dmg: 0, luck: 0, hero: 0 }; // hero: the hero's own levelStat, summed
    this.startId = null;
    this.rerolls = 0;
    this.maxed = new Set(); // items retired for free once more of them would do nothing
    this.banished = new Set(); // ability / item ids never offered again this run
    this.banishes = 3; // shared between abilities and items
    this.runLinks = { hit: [], crit: [], kill: [], fire: [], explode: [], hurt: [] }; // Contraband twists
    this.aliases = undefined; // procAlias cache
    this.sigLock = undefined;
    this.sigUses = undefined;
    this.queue = []; // pending level-up / loot / market choices
    this.choice = null;
    // Stash Upgrades (pause menu, per player): level-up cards wait in stashQ until the player
    // opens them (G / Ⓧ, Run.burnStash); then they come up back to back
    this.stashOn = false;
    this.stashChest = false; // chest cards wait too (their own setting)
    this.stashQ = [];
    this.lastPick = -1e9; // performance.now() of this hero's last pick: a card set right after skips the pick lock
    this.input = null; // co-op: seat 0 uses run.input; others an Input-like, 'mirror' or null (not a seat key)
    this.gearDrops = []; // gear pieces Crime Titans dropped for this hero
    this.log = null; // RunLog: each hero's own playtest log (the run makes it)
    // not seat keys (run.dmgBy stays the shared meter): this hero's damage by source. Solo: the
    // same objects as run.dmgBy / run.overBy; co-op: its own.
    this.dmgBy = {};
    this.overBy = {};
    // co-op downed state: time a teammate has spent reviving, and counts
    this.reviveT = 0;
    this.downs = 0;
    this.revives = 0;
    this.profile = null; // dev-added seats: the in-memory save profile their rewards go to (never written)
  }

  /** Dev summary for thugrats.seats(). */
  summary() {
    const p = this.player;
    return {
      seat: this.index, hero: this.hero.id, hp: p ? `${Math.round(p.hp)}/${Math.round(this.stats?.maxHp ?? 0)}` : '-',
      dead: !!p?.dead, downed: !!p?.downed, x: p ? +p.x.toFixed(1) : null, z: p ? +p.z.toFixed(1) : null,
      abilities: this.abilities.map((a) => a.def.id).join(' '),
      items: Object.values(this.items).flat().map((i) => i.def.id).join(' '),
      res: this.res ? `${Math.round(this.res.value)}/${this.res.max}` : '-', queue: this.queue.length,
    };
  }
}

/** Make `Run.prototype[k]` read and write the active seat's `k` for every seat key. */
export function seatAccessors(cls) {
  for (const k of SEAT_KEYS) {
    Object.defineProperty(cls.prototype, k, {
      get() { return this.seat[k]; },
      set(v) { this.seat[k] = v; },
      configurable: true,
    });
  }
}
