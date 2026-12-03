/**
 * Which talents and gear-set bonuses feed which abilities, for the Kit tab's
 * build planner. Worked out once per hero by running every talent / set bonus
 * against a recording ctx (the same calls buildLoadout makes):
 *   ctx.abil(match)          → touches that ability (id or '#tag')
 *   ctx.link(from, to)       → touches both; from ≠ to is an ESSENTIAL pairing
 *                              (ability `from` sets off ability `to`)
 * plus any ability named in the description (flag-only talents).
 */
/** Words in talent text that mean "every ability of this kind". */
const KIND_WORDS = [['explosion', 'explosive'], ['explosive', 'explosive'], ['melee', 'melee'], ['poison', 'poison'], ['burn', 'fire'], ['trap', 'trap'], ['summon', 'summon'], ['aura', 'aura'], ['gun ', 'gun']];
const strip = (s) => String(s ?? '').replace(/<[^>]+>/g, '');

export function buildMap(hero) {
  if (hero._buildMap) return hero._buildMap;
  const ids = hero.abilities.map((a) => a.id);
  const resolve = (m) => {
    if (!m || m === '*') return [];
    if (m[0] === '#') return hero.abilities.filter((a) => a.tags.includes(m.slice(1))).map((a) => a.id);
    return ids.includes(m) ? [m] : [];
  };
  const scan = (apply, desc) => {
    const touch = new Set(), essential = [];
    const ctx = {
      stat() {}, flag() {}, flagAdd() {}, amp() {},
      abil: (m) => resolve(m).forEach((i) => touch.add(i)),
      link: (from, to) => {
        const f = resolve(from);
        f.forEach((i) => touch.add(i));
        if (to && ids.includes(to)) {
          touch.add(to);
          for (const i of f) if (i !== to) essential.push([i, to]);
        }
      },
    };
    try { apply(ctx); } catch { /* a talent that needs a real run: fall back to its text */ }
    const text = strip(desc).toLowerCase();
    for (const a of hero.abilities) {
      // "Snub-Nose .38" is "Snub-Nose" in most talent text
      const short = a.name.split(/\s[.\d]/)[0].toLowerCase();
      if (text.includes(a.name.toLowerCase()) || text.includes(short)) touch.add(a.id);
    }
    // talents about a kind of ability ("Explosions are 25% bigger", "Melee hits heal you")
    for (const [word, tag] of KIND_WORDS) if (text.includes(word)) resolve(`#${tag}`).forEach((i) => touch.add(i));
    return { touch, essential };
  };
  const talents = (hero.talents ?? []).map((t) => {
    let desc = '';
    try { desc = t.desc(t.max); } catch { /* ignore */ }
    const r = scan((c) => t.apply(c, t.max), desc);
    if (t.pair && ids.includes(t.pair)) r.touch.add(t.pair);
    return { t, ...r };
  });
  const sets = (hero.sets ?? []).map((s) => ({
    s,
    focus: resolve(s.focus),
    bonus: Object.fromEntries([2, 3, 5].map((n) => {
      const b = s.bonus?.[n];
      return [n, b ? scan((c) => b.apply(c, 1), b.desc(1)) : { touch: new Set(), essential: [] }];
    })),
  }));
  hero._buildMap = { talents, sets };
  return hero._buildMap;
}

/**
 * What feeds one ability right now: learned talents (and how many exist),
 * essential pairings (with the partner and whether it's learned), and gear:
 * worn pieces of sets focused on it plus active set bonuses that touch it.
 */
export function abilityFit(hero, abilityId, talentRanks, worn, setsOn) {
  const bm = buildMap(hero);
  const tal = bm.talents.filter((x) => x.touch.has(abilityId));
  const learned = tal.filter((x) => (talentRanks[x.t.id] ?? 0) > 0);
  const essential = [];
  for (const x of tal) {
    for (const [from, to] of x.essential) {
      if (from !== abilityId && to !== abilityId) continue;
      essential.push({ t: x.t, from, to, partner: from === abilityId ? to : from, learned: (talentRanks[x.t.id] ?? 0) > 0 });
    }
  }
  const gear = [];
  for (const x of bm.sets) {
    const pieces = x.s.pieceList.filter((p) => worn.includes(p.id));
    if (pieces.length && x.focus.includes(abilityId)) gear.push({ kind: 'pieces', set: x.s, n: pieces.length });
    const on = setsOn.find((w) => w.set === x.s);
    for (const n of on?.active ?? []) if (x.bonus[n].touch.has(abilityId)) gear.push({ kind: 'bonus', set: x.s, n });
  }
  return { talents: tal, learned, essential, gear };
}
