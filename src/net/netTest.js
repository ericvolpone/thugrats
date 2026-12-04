/**
 * Deterministic lobby test over the in-memory loopback (no internet):
 *   await thugrats.netTest()          → {ok, checks}
 *   await thugrats.netTest({delay: 80, jitter: 30})   same, with a laggy fake network
 * Covers: join + player list, profile round trip (the host rebuilds the guest's loadout
 * from the profile it was sent), duplicate-hero rejection + re-pick, full lobby, leave,
 * a dropped tab, and the host leaving.
 */
import { loopbackHub } from './transport.js';
import { Lobby, profileFor, normalizeCode, makeCode, CODE_ALPHABET } from './lobby.js';
import { Save } from '../save.js';
import { heroById } from '../heroes/index.js';
import { buildLoadout } from '../game/stats.js';

const loadoutKey = (heroId) => {
  const l = buildLoadout(heroById(heroId));
  return JSON.stringify({ stats: l.stats, flags: l.flags, worn: l.worn, setsOn: l.setsOn, mods: l.mods.length, links: Object.values(l.links).map((x) => x.length) });
};
const ids = (l) => l.players.map((p) => p.heroId).join(',');

export async function netTest({ delay = 0, jitter = 0, loss = 0 } = {}) {
  const hub = loopbackHub({ delay, jitter, loss, seed: 7 });
  const settle = async () => { for (let i = 0; i < 4; i++) { await hub.flush(); await new Promise((r) => setTimeout(r, delay ? delay + jitter + 5 : 0)); } };
  const checks = [];
  const check = (name, ok, got) => { checks.push({ name, ok: !!ok, got: got === undefined ? '' : String(got) }); };
  const opened = [];
  const mk = (id) => async () => { const t = hub.endpoint(id); opened.push(t); return t; };

  // codes
  const code = makeCode(() => 0.37);
  check('code: 5 letters, no lookalikes', code.length === 5 && [...code].every((c) => CODE_ALPHABET.includes(c)) && !/[01258BGILOQSUVZ]/.test(CODE_ALPHABET), code);
  check('code: typing is forgiving', normalizeCode(` ${code.toLowerCase().slice(0, 2)}-${code.slice(2)} `) === code && normalizeCode('ABCDE') === null && normalizeCode('ACD') === null);

  // a guest profile that differs from this machine's save, so the round trip proves something
  const guestProf = profileFor('tony');
  guestProf.account = { ...guestProf.account, move_speed: (guestProf.account.move_speed ?? 0) + 3 };
  let expect;
  { const r = Save.sandbox(guestProf); try { expect = loadoutKey('tony'); } finally { r(); } }

  const host = await Lobby.host({ heroId: 'lenny', code, transport: mk('host') });
  const a = await Lobby.join(code, { heroId: 'tony', profile: guestProf, transport: mk('a') });
  await settle();
  check('host sees guest A', ids(host) === 'lenny,tony', ids(host));
  check('guest A joined, sees the same list', a.status === 'joined' && ids(a) === 'lenny,tony' && a.hostId === 'host', `${a.status} ${ids(a)}`);
  check('ping measured', host.players[1].ping != null && host.players[1].ping >= 0, host.players[1].ping);

  const got = host.guests.get('a').profile;
  let rebuilt;
  { const r = Save.sandbox(got); try { rebuilt = loadoutKey('tony'); } finally { r(); } }
  check('profile: host rebuilds the guest loadout exactly', rebuilt === expect);
  check('profile: it is the guest\'s, not the host\'s save', rebuilt !== loadoutKey('tony'));
  check('profile: has what addSeat reads', ['level', 'asc', 'talents', 'gear', 'equip', 'build', 'startAbility'].every((k) => k in got.heroes.tony) && 'account' in got);

  // duplicate hero → rejected, then re-pick
  const b = await Lobby.join(code, { heroId: 'tony', transport: mk('b') });
  await settle();
  check('duplicate hero rejected', b.status === 'rejected' && b.error === 'hero' && b.taken.includes('tony') && ids(host) === 'lenny,tony', `${b.status} ${b.error} [${b.taken}]`);
  b.pickHero('boom');
  await settle();
  check('re-pick accepted', b.status === 'joined' && ids(host) === 'lenny,tony,boom' && ids(a) === 'lenny,tony,boom', `${b.status} ${ids(host)}`);
  check('host can\'t take a guest\'s hero', host.setHero('boom') === false && host.setHero('ghost') === true && ids(host) === 'ghost,tony,boom');
  await settle();

  // full lobby
  const c = await Lobby.join(code, { heroId: 'prof', transport: mk('c') });
  const d = await Lobby.join(code, { heroId: 'babyface', transport: mk('d') });
  await settle();
  check('4 players max', host.players.length === 4 && [c, d].filter((x) => x.status === 'rejected' && x.error === 'full').length === 1, `${host.players.length} ${c.status}/${d.status}`);
  const full = c.status === 'rejected' ? c : d;
  full.leave();

  // leave on purpose, then a dropped tab
  b.leave();
  await settle();
  check('leave: host and others drop the player', ids(host).split(',').length === 3 && !ids(host).includes('boom') && !ids(a).includes('boom'), `${ids(host)} | ${ids(a)}`);
  const other = c.status === 'joined' ? 'c' : 'd';
  hub.kill(other);
  await settle();
  check('closed tab: dropped', ids(host) === 'ghost,tony' && ids(a) === 'ghost,tony', ids(host));

  const state = host.start();
  await settle();
  check('start: guests told, profiles in the state', a.status === 'started' && state.players.length === 2 && state.players[1].profile?.heroes?.tony);

  host.leave();
  await settle();
  check('host leaves: guest sees it', a.status === 'hostLeft', a.status);
  a.close();
  for (const t of opened) t.close();

  const ok = checks.every((x) => x.ok);
  console.table(checks);
  console.log(`[netTest] ${ok ? 'PASS' : 'FAIL'} (${checks.filter((x) => x.ok).length}/${checks.length}) · ${hub.stats.sent} msgs, ${hub.stats.bytes} bytes, ${hub.stats.lost} lost`);
  return { ok, checks, stats: hub.stats };
}
