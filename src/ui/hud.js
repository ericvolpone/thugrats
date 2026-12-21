import { TIERS, tierColor } from '../data/tiers.js';
import { SLOTS, SLOT_NAMES, itemById } from '../data/items.js';

/** Co-op: each seat's colour (plates, pick panels, meter tabs). */
const SEAT_COLORS = ['#58c4ff', '#ff9a1f', '#5dff9a', '#c45cff'];
const firstName = (hero) => hero.name.split(' ')[0];
const SLOT_LABEL = { ring: 'RING', title: 'TITLE', rep: 'REP', stash: 'CONTRA' };
/** Friendly names for ability stats in tooltips. */
const STAT_NAME = { damage: 'Damage', cooldown: 'Cooldown', area: 'Area', duration: 'Duration', count: 'Count', pierce: 'Pierce', range: 'Range',
  power: 'Power', execute: 'Execute', bounce: 'Bounces', speed: 'Speed', jumps: 'Jumps', knock: 'Knockback', slow: 'Slow', crit: 'Crit' };
const fmtStat = (k, v) => {
  if (k === 'cooldown' || k === 'duration') return `${v.toFixed(1)}s`;
  if (k === 'area' || k === 'range') return `${v.toFixed(1)}m`;
  if (k === 'execute' || k === 'slow' || k === 'crit' || (k === 'power' && v < 2)) return `${Math.round(v * 100)}%`;
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
};
/** The tags worth showing on cards (what talents and Contraband key off). */
const kindText = (def) => def.tags.filter((t) => t !== 'orbit').join(' · ').toUpperCase();
import { upgradeText } from '../game/stats.js';
import { CHEST_LIFE } from '../game/pickups.js';
import { banishKind } from '../game/upgrades.js';
import { REVIVE_TIME } from '../game/run.js';
import { RAID, MARKER, markers } from '../game/raid.js';
import { fmtTime, fmtNum, el } from '../util.js';
import { heroXpToNext, Save } from '../save.js';
import { sfx } from '../audio.js';

/**
 * In-run UI: HUD, minimap, level-up/loot cards, pause and end screens.
 * The Run calls the methods on `this.api` (toast, banner, showChoice...).
 */
export class Hud {
  constructor({ onQuit, onRetry, onHome }) {
    this.cb = { onQuit, onRetry, onHome };
    this.run = null;
    this.root = document.getElementById('hud');
    this.$ = (id) => document.getElementById(id);
    this.mm = this.$('minimap').getContext('2d');
    this.mmBase = null;
    this.bannerT = 0;

    this.$('pause-btn').addEventListener('click', () => this.togglePause());
    this.$('pause').addEventListener('click', (e) => {
      const act = e.target.dataset?.act;
      if (act === 'resume') this.togglePause(false);
      if (act === 'quit') { this.togglePause(false); this.run?.end('quit'); }
      if (act === 'sig-auto' || act === 'sig-manual') { Save.setSigManual(act === 'sig-manual'); this.syncSigSetting(); }
      if (act?.startsWith('gfx:')) { Save.setGroundFx(act === 'gfx:1'); this.syncOptions(); }
      if (act?.startsWith('stash:')) { const [, i, on, kind] = act.split(':'); this.setStash(+i, on === '1', kind === 'chest'); this.syncOptions(); }
    });
    // the shared buttons act for seat 0 (co-op draws a set of buttons per hero instead); an online guest sends them to the host
    const act = (k) => {
      const r = this.run;
      if (!r) return;
      if (r.puppet) return r.puppet.act(k);
      const s0 = r.seats[0];
      if (k === 'reroll') r.reroll(false, s0); else if (k === 'skip') r.choose(null, s0); else r.toggleBanish(s0);
    };
    this.$('choice-reroll').addEventListener('click', () => act('reroll'));
    this.$('choice-skip').addEventListener('click', () => act('skip'));
    this.$('choice-banish').addEventListener('click', () => act('banish'));
    this.$('dm-reset').addEventListener('click', () => this.run && this.resetMeter());
    addEventListener('keydown', (e) => {
      if (!this.run || this.run.ended) return;
      const pp = this.run.puppet;
      if (pp && pp.choice) { // online guest: my cards, sent to the host
        const i = ['Digit1', 'Digit2', 'Digit3'].indexOf(e.code);
        if (i >= 0) pp.act('pick', i);
        if (e.code === 'KeyR') pp.act('reroll');
        if (e.code === 'KeyB') pp.act('banish');
        return;
      }
      if (this.run.picking && !pp) {
        // keyboard = seat 0, the local hero (other seats' controllers: session 5)
        const s0 = this.run.seats[0], c = s0.choice;
        if (!c) return;
        const i = ['Digit1', 'Digit2', 'Digit3'].indexOf(e.code);
        if (i >= 0 && c.cards[i]) this.run.choose(c.cards[i], s0);
        if (e.code === 'KeyR') this.run.reroll(false, s0);
        if (e.code === 'KeyB') this.run.toggleBanish(s0);
        return;
      }
      if (e.code === 'Escape' || e.code === 'KeyP') this.togglePause();
    });

    // hover tooltips for abilities/items (HUD slots and the pause screen)
    this.tip = el('div', 'tip hidden', '');
    document.body.appendChild(this.tip);
    addEventListener('mouseover', (e) => {
      const t = e.target.closest?.('[data-tip]');
      const html = t && this.run ? this.tipHtml(t.dataset.tip) : '';
      this.tip.classList.toggle('hidden', !html);
      if (html) { this.tip.innerHTML = html; this.placeTip(e); }
      const h = e.target.closest?.('[data-tip],[data-hl]');
      this.highlight(h && this.run ? this.affected(h.dataset.hl ?? h.dataset.tip) : [], !!h?.dataset.hl);
    });
    // controller / keyboard focus highlights the same way hovering does
    const onFocus = (e) => {
      const h = e.target.closest?.('[data-tip],[data-hl]');
      if (h && this.run) this.highlight(this.affected(h.dataset.hl ?? h.dataset.tip), !!h.dataset.hl);
    };
    addEventListener('focusin', onFocus);
    addEventListener('padfocus', onFocus);
    addEventListener('mousemove', (e) => { if (!this.tip.classList.contains('hidden')) this.placeTip(e); });

    // the API the Run talks to
    this.api = {
      toast: (m) => this.toast(m),
      banner: (t, s, big) => this.banner(t, s, big),
      loot: (o) => this.loot(o),
      hurtFlash: () => {
        const h = this.$('hurt');
        h.classList.add('on');
        requestAnimationFrame(() => requestAnimationFrame(() => h.classList.remove('on')));
      },
      showChoice: (c) => this.showChoice(c),
      showChoices: (run) => this.showChoices(run),
      showNetChoice: (v, pp) => this.showNetChoice(v, pp),
      hideChoice: () => { this.$('choice').classList.add('hidden'); this.highlight([]); },
      showEnd: (r, run) => this.showEnd(r, run),
    };
  }

  /** Indices of your abilities that a hovered thing touches. Keys as in tipHtml, plus 'itd:<item id>'. */
  affected(key) {
    return this.run.asSeat(this.run.localSeat, () => this.affected0(key));
  }
  affected0(key) {
    const r = this.run;
    const [kind, a1, a2] = key.split(':');
    if (kind === 'ab') return [+a1];
    const def = kind === 'itd' ? itemById(a1) : kind === 'it' ? r.findItem(a1)?.def : kind === 'is' ? r.items[a1]?.[+a2]?.def : null;
    if (!def) return [];
    return r.abilities.map((a, i) => (def.affects(a) ? i : -1)).filter((i) => i >= 0);
  }

  /** Light-yellow glow on the given ability slots (HUD + pause list). lift: raise the bar over the card overlay. */
  highlight(idx, lift = false) {
    const k = idx.join();
    if (k === this.hlKey && lift === this.hlLift) return;
    this.hlKey = k;
    this.hlLift = lift;
    (this.abCols ?? []).forEach((c, i) => c.classList.toggle('hl', idx.includes(i)));
    document.querySelectorAll('#pause-build [data-tip^="ab:"]').forEach((l) => l.classList.toggle('hl', idx.includes(+l.dataset.tip.split(':')[1])));
    document.body.classList.toggle('hl-lift', lift && idx.length > 0);
  }

  /** "🔫 Snub-Nose, 💸 Make It Rain" for an item def (or a note that it's a hero stat). */
  affectsText(def) {
    const list = this.run.abilities.filter((a) => def.affects(a));
    return list.length ? list.map((a) => `${a.def.icon} ${a.def.name}`).join(', ') : 'You (not tied to an ability)';
  }

  placeTip(e) {
    const w = this.tip.offsetWidth, h = this.tip.offsetHeight;
    let x = e.clientX + 16, y = e.clientY + 16;
    if (x + w > innerWidth - 8) x = e.clientX - w - 16;
    if (y + h > innerHeight - 8) y = Math.max(8, innerHeight - h - 8);
    this.tip.style.transform = `translate(${Math.max(8, x)}px, ${y}px)`;
  }

  /** 'ab:<index>' · 'it:<item id>' · 'is:<slot>:<index>' -> tooltip HTML ('' = none). */
  /** HUD reads are about seat 0, the local hero, whichever seat the run has active. */
  tipHtml(key) {
    return this.run.asSeat(this.run.localSeat, () => this.tipHtml0(key));
  }
  tipHtml0(key) {
    const r = this.run;
    const [kind, a1, a2] = key.split(':');
    if (kind === 'ab') {
      const a = r.abilities[+a1];
      if (!a) return '';
      const d = a.def;
      const stats = Object.keys(d.base).filter((k) => STAT_NAME[k]).map((k) => `<span>${STAT_NAME[k]} <b>${fmtStat(k, a.stat(k))}</b></span>`).join('');
      const ups = a.upgradeInfo().map(({ up, have, max, maxed }) => {
        const tot = up.fmt ? up.fmt(have) : up.kind === 'pct' ? `+${Math.round(have)}%` : `+${Math.round(have * 10) / 10}`;
        const cap = max != null ? ` <i>(max +${max})</i>` : '';
        return `<div class="up ${maxed ? 'mx' : ''}"><span>${up.label}</span><b>${have ? tot : '—'}${cap}</b>${maxed ? '<em>MAXED</em>' : ''}</div>`;
      }).join('');
      return `<div class="th">${d.icon} ${d.name} <small>Lv ${a.level}</small></div><div class="tk">${kindText(d)}${d.aura || d.crew ? ' · ALWAYS ON' : ''}</div>
        <div class="td">${d.desc}</div><div class="ts">${stats}</div><div class="tu"><div class="tl">Upgrades</div>${ups}</div>
        ${r.banished.has(d.id) ? '<div class="tn">Banished: no more upgrades will be offered.</div>' : ''}`;
    }
    const it = kind === 'it' ? r.findItem(a1) : kind === 'is' ? r.items[a1]?.[+a2] : null;
    if (!it) return kind === 'is' ? `<div class="th">Empty ${SLOT_NAMES[a1]} slot</div><div class="td">${a1 === 'stash' ? 'Contraband supercharges one of your abilities. It\'s sold at the Black Market ($ on the minimap): kill a Crime Titan to complete a contract (the final one gives two), then trade it there.' : 'Open chests and kill elites and bosses for items.'}</div>` : '';
    const d = it.def;
    const maxed = r.maxed.has(d.id);
    return `<div class="th">${d.icon} ${d.name} <small>${d.slot === 'stash' ? `×${it.level}` : `Lv ${it.level}`}</small></div><div class="tk" style="color:${tierColor(it.tier)}">${d.slot === 'stash' ? 'Contraband' : `${TIERS[it.tier].name} ${SLOT_NAMES[d.slot]}`}${d.needsLabel ? ` · FOR ${String(d.needsLabel).toUpperCase()}` : ''}</div>
      <div class="td">${d.desc(it.power, r, it)}</div>${d.slot === 'stash' ? `<div class="tn">Stacks linearly: another copy from the Black Market adds the same again (×${it.level + 1}).</div>` : ''}<div class="ts"><span>Now <b>${d.short(it.power, r, it)}</b></span></div>
      ${d.cap ? `<div class="tn">${maxed ? '<em>MAXED</em> ' : ''}Caps at ${d.cap}. Once it does, it stops being offered (no banish used).</div>` : ''}
      ${d.needsLabel && !d.contra ? `<div class="tn">Only affects abilities tagged ${String(d.needsLabel).toUpperCase()}.</div>` : ''}
      <div class="tn"><b style="color:#fff3b0">Affects:</b> ${this.affectsText(d)}</div>`;
  }

  attach(run) {
    this.run = run;
    this.mmBase = null;
    this.root.classList.remove('hidden');
    this.$('end').classList.add('hidden');
    this.$('choice').classList.add('hidden');
    this.$('pause').classList.add('hidden');
    this.$('toasts').innerHTML = '';
    this.buildSlots();
    this.$('coop-plates')?.remove();
    this.meterSeat = run.localIndex ?? 0;
    this.resetMeter();
  }

  detach() {
    this.highlight([]);
    this.run = null;
    this.tip.classList.add('hidden');
    this.root.classList.add('hidden');
    for (const id of ['end', 'choice', 'pause']) this.$(id).classList.add('hidden');
  }

  togglePause(force) {
    const r = this.run;
    if (!r || r.ended || r.picking) return;
    const on = force ?? !r.paused;
    r.paused = on;
    this.$('pause').classList.toggle('hidden', !on);
    const h2 = this.$('pause').querySelector('h2');
    if (h2) h2.textContent = r.puppet ? 'Menu: online, the game keeps running!' : 'Paused';
    this.highlight([]);
    if (on) this.$('pause-build').innerHTML = r.asSeat(r.localSeat, () => this.buildHtml(r));
    this.syncSigSetting();
    this.syncOptions();
  }

  /**
   * The players on this screen, for per-player settings: [{key, seat, label}]. key is the save
   * slot of the setting (Save.stash(key)): 0 = you (P1, or an online guest), 1+ = couch players.
   */
  localPlayers() {
    const r = this.run;
    if (!r) return [];
    if (r.puppet) return [{ key: 0, seat: r.localSeat, label: '' }];
    const local = r.seats.filter((s) => s.index === 0 || (!s.peer && !s.profile && s.input && s.input !== 'mirror'));
    return local.map((s) => ({ key: s.index, seat: s, label: local.length > 1 ? `P${s.index + 1} ` : '' }));
  }

  /** Pause menu: Stash Upgrades for local player `key` (an online guest's goes to the host, Puppet.syncStash). */
  setStash(key, on, chest = false) {
    const r = this.run;
    if (chest) Save.setStashChest(key, on); else Save.setStash(key, on);
    if (!r || r.puppet) return;
    const pl = this.localPlayers().find((x) => x.key === key);
    if (pl) r.setStash(pl.seat, on, chest);
  }

  /** Pause menu: Ground effects and each local player's Stash Upgrades. */
  syncOptions() {
    const box = this.$('opt-settings');
    if (!box || !this.run) return;
    const g = Save.groundFx();
    const btn = (act, text, on) => `<button class="btn small ${on ? '' : 'ghost'}" data-act="${act}">${text}</button>`;
    box.innerHTML = `<div class="sig-setting" title="Hide the burning / gassy / sticky patches abilities leave on the ground. They still do their damage; this only stops new ones being drawn (it helps the frame rate a lot with big area builds).">
        <span>Ground effects</span>${btn('gfx:1', 'Show', g)}${btn('gfx:0', 'Hide', !g)}</div>`
      + this.localPlayers().map(({ key, seat, label }) => {
        const on = Save.stash(key), keys = seat.index === 0 || this.run.puppet ? 'G / Ⓧ' : 'Ⓧ / U';
        const ch = Save.stashChest(key);
        return `<div class="sig-setting" title="Stash: level-up cards wait instead of popping up. Press ${keys} to open them all, back to back."><span>${label}Level-up cards</span>${btn(`stash:${key}:0`, 'Instant', !on)}${btn(`stash:${key}:1`, `Stash (${keys})`, on)}</div>`
          + `<div class="sig-setting" title="Stash: the item cards from chests you open wait too (you still pay for the chest when you open it). ${keys} opens everything stashed."><span>${label}Chest cards</span>${btn(`stash:${key}:0:chest`, 'Instant', !ch)}${btn(`stash:${key}:1:chest`, `Stash (${keys})`, ch)}</div>`;
      }).join('');
  }

  /** HUD: how many level-up cards each local player has stashed. */
  updateStashCount() {
    const r = this.run, el = this.$('stash-count');
    if (!el || !r) return;
    const list = r.puppet
      ? [{ label: '', ...r.puppet.stashCounts(), on: Save.stash(0), onC: Save.stashChest(0), keys: 'G / Ⓧ' }]
      : this.localPlayers().map(({ seat, label }) => ({ label, ...r.stashCounts(seat), on: seat.stashOn, onC: seat.stashChest, keys: seat.index === 0 ? 'G / Ⓧ' : 'Ⓧ / U' }));
    // tabs on the plate's top rim: level-ups (blue) and chests (gold), lit when something waits
    const tabs = [];
    for (const x of list) {
      const n = x.level + x.chest;
      if (x.on || x.level) tabs.push(`<span class="st lvl${x.level ? ' on' : ''}">${x.label}⏫ ${x.level} level-up${x.level === 1 ? '' : 's'}</span>`);
      if (x.onC || x.chest) tabs.push(`<span class="st chest${x.chest ? ' on' : ''}">${x.label}🎁 ${x.chest} chest${x.chest === 1 ? '' : 's'}</span>`);
      if (n) tabs.push(`<span class="st key">${x.keys}</span>`);
    }
    const txt = tabs.join('');
    if (txt !== this.stashTxt) { this.stashTxt = txt; el.innerHTML = txt; el.classList.toggle('hidden', !txt); }
  }

  /** Auto / Manual buttons for signature moves (pause menu). */
  syncSigSetting() {
    const manual = Save.sigManual();
    const box = document.querySelector('.sig-setting');
    if (!box) return;
    box.classList.toggle('hidden', !this.run?.localSeat.hero.signature);
    box.querySelector('[data-act="sig-auto"]').classList.toggle('ghost', manual);
    box.querySelector('[data-act="sig-manual"]').classList.toggle('ghost', !manual);
  }

  toast(msg) {
    const t = el('div', 'toast', msg);
    const box = this.$('toasts');
    box.appendChild(t);
    while (box.children.length > 4) box.firstChild.remove();
    setTimeout(() => t.remove(), 3300);
  }

  /** Titan loot card: a few seconds in the middle of the screen (doesn't pause). */
  loot({ title, gear, final, gold }) {
    const c = this.$('loot-card');
    let g = '';
    if (gear?.piece) {
      g = `<div class="lc-gear got"><span class="ic">${gear.piece.icon}</span><div><b>🎁 ${gear.piece.name}</b><small>${gear.piece.slot} · ${gear.set.icon} ${gear.set.name} set · wear it in the hideout</small></div></div>`;
    } else if (gear && gear.missing.length) {
      g = `<div class="lc-gear"><span class="ic">🎲</span><div><b>No gear this time</b><small>${Math.round(gear.chance * 100)}% chance · this titan still owes you: ${gear.missing.map((p) => `${p.icon} ${p.name}`).join(', ')}</small></div></div>`;
    } else if (gear) {
      g = `<div class="lc-gear"><span class="ic">✅</span><div><b>Pieces collected</b><small>You already own everything this titan drops from ${gear.set.icon} ${gear.set.name}.</small></div></div>`;
    }
    c.innerHTML = `<h3>🗿 ${title}</h3>${g}<div class="lc-row"><span>⬆️ Free level</span><span>💰 ~${gold} gold</span>${final ? '<span>🏁 Map cleared · 🚁 evac inbound</span>' : '<span>📜 Contract → Black Market</span>'}</div>`;
    c.classList.remove('hidden');
    c.classList.remove('show');
    void c.offsetWidth;
    c.classList.add('show');
    clearTimeout(this.lootT);
    this.lootT = setTimeout(() => c.classList.add('hidden'), gear?.piece ? 6000 : 4500);
  }

  banner(title, sub = '', big = false) {
    const b = this.$('banner');
    b.querySelector('h1').textContent = title;
    b.querySelector('p').textContent = sub;
    b.classList.toggle('big', big);
    b.classList.add('on');
    this.bannerT = 2.8;
  }

  buildSlots() {
    const ab = this.$('ability-bar');
    ab.innerHTML = '';
    this.abSlots = [];
    this.abCols = [];
    this.abMods = [];
    for (let i = 0; i < 5; i++) {
      // a column: the icon, then (desktop) a fixed-height list of its modifiers
      const col = el('div', 'ab-col', '<div class="slot empty"></div><div class="ab-mods"></div>');
      col.dataset.tip = `ab:${i}`;
      ab.appendChild(col);
      this.abCols.push(col);
      this.abSlots.push(col.firstElementChild);
      this.abMods.push(col.lastElementChild);
    }
    this.hlKey = null;
    const ib = this.$('item-bar');
    ib.innerHTML = '';
    this.itSlots = [];
    for (const [slot, n] of Object.entries(SLOTS)) {
      for (let i = 0; i < n; i++) {
        // a row: the icon slot + a thin readout of what it's giving you (desktop)
        const row = el('div', 'it-row empty', `<div class="slot empty"><span class="sl">${SLOT_LABEL[slot]}</span></div><span class="it-txt"></span>`);
        row.dataset.slot = slot;
        row.dataset.i = i;
        row.dataset.tip = `is:${slot}:${i}`;
        ib.appendChild(row);
        this.itSlots.push(row);
      }
    }
    this.slotKey = '';
  }

  /** Set an element's text only when it changed (the plate updates every frame). */
  setText(key, el, t) {
    this.txtCache ??= {};
    if (this.txtCache[key] === t && el.textContent === t) return;
    this.txtCache[key] = t;
    el.textContent = t;
  }

  update(dt) {
    const r = this.run;
    if (!r) return;
    r.asSeat(r.localSeat, () => this.update0(dt));
    if (r.seats.length > 1) this.updatePlates();
  }

  /** The HUD proper, read with the local hero's seat active (seat 0, or an online guest's own). */
  update0(dt) {
    const r = this.run;
    const p = r.player;
    const s = r.stats;
    this.$('xpbar').querySelector('i').style.width = `${Math.min(1, r.xp / r.xpNext) * 100}%`;
    this.setText('dash-lv-n', this.$('dash-lv').lastElementChild, String(r.level));
    this.setText('xp-left', this.$('xp-left'), `${fmtNum(Math.max(0, Math.ceil(r.xpNext - r.xp)))} XP to level ${r.level + 1}`);
    this.updateStashCount();
    // the plate's height: toasts, the camera hint and the touch buttons sit above it
    this.dashT = (this.dashT ?? 0) - dt;
    if (this.dashT <= 0) {
      this.dashT = 0.5;
      const bottom = this.$('dash')?.parentElement;
      const h = bottom ? Math.round(innerHeight - bottom.getBoundingClientRect().top) : 0;
      if (h && h !== this.dashH) { this.dashH = h; document.documentElement.style.setProperty('--dash-h', `${h}px`); }
    }
    const hp = this.$('hpbar');
    // shield: picks up where the HP fill ends (fills back from the right if HP is near full)
    const hk = Math.max(0, Math.min(1, p.hp / s.maxHp)), sk = Math.min(1, Math.max(0, p.shield) / s.maxHp);
    hp.querySelector('i').style.width = `${hk * 100}%`;
    const sb = hp.querySelector('b');
    sb.style.left = `${Math.min(hk, 1 - sk) * 100}%`;
    sb.style.width = `${sk * 100}%`;
    this.setText('hp', hp.querySelector('span'), `${Math.ceil(p.hp)} / ${Math.round(s.maxHp)}${p.shield > 0 ? ` · +${Math.ceil(p.shield)} shield` : ''}`);
    hp.classList.toggle('low', p.hp < s.maxHp * 0.3);
    const rb = this.$('resbar');
    rb.classList.toggle('hidden', !r.res);
    if (r.res) {
      const k = r.res.value / r.res.max;
      rb.querySelector('i').style.width = `${k * 100}%`;
      rb.querySelector('i').style.background = r.res.color;
      const sig = r.hero.signature;
      const ready = sig && r.sigReady();
      rb.classList.toggle('full', k >= 0.999);
      rb.classList.toggle('ready', !!ready);
      const bonus = r.res.bonus?.(r);
      const label = r.res.label?.(r) ?? `${Math.floor(r.res.value)} / ${r.res.max}`;
      rb.querySelector('span').textContent = ready
        ? `${sig.icon} ${sig.name.toUpperCase()} READY${Save.sigManual() ? ' — Ⓨ / F' : ''}`
        : `${r.res.icon} ${r.res.name} ${label}${bonus ? ` · ${bonus}` : ''}`;
      rb.title = `${r.res.desc ?? ''}${sig ? `\n\n${sig.icon} ${sig.name}: ${sig.desc}` : ''}`;
      this.$('sig-btn').classList.toggle('ready', !!ready);
    }
    this.setText('gold', this.$('hud-gold'), `💰 ${fmtNum(Math.floor(r.gold))}`);
    const cc = this.$('hud-chest'), cost = r.chestCost();
    this.setText('chest', cc, `📦 ${fmtNum(cost)}`);
    cc.classList.toggle('ok', r.gold >= cost);
    cc.classList.toggle('no', r.gold < cost);
    this.setText('kills', this.$('hud-kills'), `💀 ${fmtNum(r.kills)}`);
    const ct = this.$('hud-contracts');
    ct.classList.toggle('hidden', !r.contracts);
    ct.textContent = `📜 ${r.contracts}`;
    const tm = this.$('hud-time');
    if (r.raid) {
      // raids: a countdown to the boss, then the fight's phase
      const rd = r.raid, fl = Math.max(0, RAID.farm - r.time);
      tm.textContent = rd.state === 'farm' ? `☠ BOSS IN ${fmtTime(fl)}` : rd.state === 'awaken' ? '☠ IT WAKES' : rd.state === 'won' ? '🏆 RAID CLEARED' : `☠ PHASE ${rd.phase}`;
      tm.classList.toggle('feds', rd.state === 'farm' ? fl <= 30 : rd.state !== 'won');
      tm.classList.toggle('raid-pulse', rd.state === 'farm' && fl <= 10 && fl > 0);
    } else {
      const left = r.cfg.duration - r.time;
      tm.textContent = left > 0 ? fmtTime(left) : `FEDS +${fmtTime(-left)}`;
      tm.classList.toggle('feds', left <= 60);
    }

    // abilities
    const key = r.abilities.map((a) => a.def.id + a.level).join() + '|' + r.allItems().map((i) => i.def.id + i.level).join();
    if (key !== this.slotKey) {
      this.slotKey = key;
      this.abSlots.forEach((sl, i) => {
        const a = r.abilities[i];
        sl.className = a ? 'slot' : 'slot empty';
        sl.innerHTML = a ? `${a.def.icon}<div class="cd"></div><span class="lv">${a.level}</span>` : '';
        this.abMods[i].innerHTML = a ? a.upgradeInfo().filter((u) => u.have).map(({ up, have, maxed }) => {
          const v = up.fmt ? up.fmt(have) : up.kind === 'pct' ? `+${Math.round(have)}%` : `+${Math.round(have * 10) / 10}`;
          return `<div class="${maxed ? 'mx' : ''}">${v} ${up.label}</div>`;
        }).join('') : '';
      });
      for (const row of this.itSlots) {
        const it = r.items[row.dataset.slot][+row.dataset.i];
        const sl = row.firstElementChild;
        row.classList.toggle('empty', !it);
        sl.className = it ? `slot${r.maxed.has(it.def.id) ? ' maxout' : ''}` : 'slot empty';
        sl.style.borderColor = it ? tierColor(it.tier) : '';
        sl.innerHTML = it ? `${it.def.icon}<span class="lv">${it.level}</span>` : `<span class="sl">${SLOT_LABEL[row.dataset.slot]}</span>`;
      }
    }
    // item readouts (some change every frame: Street Cred stacks, Bagman gold)
    this.txtT = (this.txtT ?? 0) - dt;
    if (this.txtT <= 0) {
      this.txtT = 0.25;
      for (const row of this.itSlots) {
        const it = r.items[row.dataset.slot][+row.dataset.i];
        const t = it && !it.net ? it.def.short(it.power, r, it) : ''; // an online guest doesn't know an item's power
        const tx = row.lastElementChild;
        if (tx.textContent !== t) { tx.textContent = t; tx.style.color = it ? tierColor(it.tier) : ''; }
      }
    }
    r.abilities.forEach((a, i) => {
      const cd = this.abSlots[i]?.querySelector('.cd');
      if (cd) cd.style.setProperty('--p', `${Math.max(0, Math.min(1, a.cd / a.cdMax)) * 100}%`);
      this.abSlots[i]?.classList.toggle('buff', !!r.buffs[a.def.id]);
    });

    // titans
    const tl = this.$('titan-list');
    tl.innerHTML = r.titans.map((t) => {
      const conds = t.state === 'dead' || t.state === 'active' ? '' : r.titanCondText(t).map((c) => `<span class="c ${c.ok ? 'ok' : ''}">${c.ok ? '✓' : '•'} ${c.text}</span>`).join(' ');
      const st = t.state === 'ready' ? ' — stand in the beam!' : t.state === 'active' ? ' — FIGHT' : '';
      return `<div class="titan-row ${t.state}"><b>🗿 ${t.def.name}</b>${t.def.final ? ' <span class="c">(final)</span>' : ''}${st}<br>${conds}</div>`;
    }).join('');
    if (r.raid) {
      const rd = r.raid, fl = Math.max(0, RAID.farm - r.time);
      const msg = rd.state === 'farm' ? `Farm XP, gold and chests. ${rd.cfg.farm} <b>${fmtTime(fl)}</b>.`
        : rd.state === 'won' ? `✓ ${rd.bossName} is down!` : rd.cfg.fight;
      tl.innerHTML = `<div class="titan-row raid ${rd.state}"><b>${r.map.icon ?? '⛓️'} RAID · ${r.map.name}</b><br><span class="c">${msg}</span></div>`;
    }
    if (r.clearedAt != null && !r.raid) {
      const ev = r.evac;
      const msg = !ev ? 'inbound…' : ev.state === 'inbound' ? `landing in ${Math.ceil(9 - ev.t)}s` : 'stand on the H to get out (bonus), or keep fighting';
      tl.innerHTML += `<div class="titan-row evac"><b>🚁 Evac chopper</b> — ${msg}<br><span class="c ok">✓ Map cleared ${fmtTime(r.time - r.clearedAt)} ago</span></div>`;
    }

    // boss bars
    const bosses = r.mobs.list.filter((m) => m.tier >= 2 && !m.dead);
    bosses.sort((a, b) => (b.def.raid ? 1 : 0) - (a.def.raid ? 1 : 0)); // the raid boss's bar on top
    this.$('boss-bars').innerHTML = bosses.slice(0, 3).map((m) => {
      const ticks = m.def.raid ? (r.raid?.cfg.phases ?? RAID.phases).map((f) => `<b style="left:${f * 100}%"></b>`).join('') : '';
      const name = m.def.raid ? `${m.def.name} · ${m.def.title}${r.raid?.phase ? ` · phase ${r.raid.phase}/3` : ''}` : m.def.name;
      return `<div class="boss-bar ${m.def.raid ? 'raid' : m.tier === 3 ? 'titan' : ''}"><div class="nm"><span>${name}</span><span>${fmtNum(Math.max(0, m.hp))}</span></div><div class="tr"><i style="width:${(Math.max(0, m.hp) / m.maxHp) * 100}%"></i>${ticks}</div></div>`;
    }).join('');

    if (this.bannerT > 0) {
      this.bannerT -= dt;
      if (this.bannerT <= 0) this.$('banner').classList.remove('on');
    }
    this.drawMinimap();
    this.updateMeter(dt);
  }

  // ── live damage meter (bottom right) ───────────────────
  /** Name + icon for a damage source id (ability id, 'burn', 'godfather'). */
  dmgSource(id, hero = this.run.localSeat.hero) {
    // '<partner><<source>': a proc of one ability set off by another
    if (id.includes('<')) {
      const [to, from] = id.split('<');
      const a = this.dmgSource(to, hero), b = this.dmgSource(from, hero);
      return { name: `${a.name} (${b.icon} proc)`, icon: a.icon, full: `${a.name}, set off by ${b.name}` };
    }
    const sig = hero.signature;
    if (sig && (id === sig.id || id === `sig_${sig.id}`)) return { name: sig.name, icon: sig.icon };
    return hero.abilities.find((a) => a.id === id) ?? { name: id === 'burn' ? 'Burning' : id === 'godfather' ? 'Godfather Bodyguard' : id, icon: id === 'burn' ? '🔥' : '🤵' };
  }

  /** One meter per seat (solo: seat 0's meter is the run's dmgBy, so it reads as before). */
  newMeter(seat) {
    const r = this.run, by = seat.dmgBy;
    return { seat, base: { ...by }, overBase: { ...seat.overBy }, t0: r.time, snaps: [{ t: r.time, by: { ...by } }], tick: 0, snapT: 0 };
  }

  resetMeter() {
    this.meters = this.run.seats.map((s) => this.newMeter(s));
    this.meterSeat = this.meterSeat ?? 0;
  }

  /** Co-op: a tab per hero above the meter rows. */
  meterTabs() {
    const r = this.run;
    let tabs = this.$('dm-tabs');
    if (r.seats.length < 2) { tabs?.remove(); return; }
    if (!tabs) {
      tabs = el('div', '');
      tabs.id = 'dm-tabs';
      this.$('dm-rows').before(tabs);
      tabs.addEventListener('click', (e) => {
        const b = e.target.closest('[data-seat]');
        if (!b) return;
        this.meterSeat = +b.dataset.seat;
        for (const m of this.meters) m.tick = 0;
      });
    }
    const key = r.seats.map((s) => s.hero.id).join() + this.meterSeat;
    if (tabs.dataset.key === key) return;
    tabs.dataset.key = key;
    tabs.innerHTML = r.seats.map((s) => `<button data-seat="${s.index}" class="${s.index === this.meterSeat ? 'on' : ''}" style="--seat:${SEAT_COLORS[s.index] ?? '#fff'}">${s.hero.icon} ${firstName(s.hero)}</button>`).join('');
  }

  updateMeter(dt) {
    const r = this.run;
    if (!this.meters) return;
    for (const s of r.seats) if (!this.meters[s.index]) this.meters[s.index] = this.newMeter(s); // joined late
    this.meterTabs();
    if (!r.seats[this.meterSeat]) this.meterSeat = 0;
    let m = null;
    for (const mt of this.meters) {
      const by = mt.seat.dmgBy;
      mt.snapT += dt;
      if (mt.snapT >= 1) {
        mt.snapT = 0;
        mt.snaps.push({ t: r.time, by: { ...by } });
        while (mt.snaps.length > 2 && r.time - mt.snaps[1].t >= 30) mt.snaps.shift();
      }
      if (mt.seat.index === this.meterSeat) m = mt;
    }
    if (!m) return;
    m.tick -= dt;
    if (m.tick > 0) return;
    m.tick = 0.25;
    const by = m.seat.dmgBy, overBy = m.seat.overBy, hero = m.seat.hero;
    const old = m.snaps[0];
    const span = Math.max(1, r.time - old.t);
    const rows = Object.keys(by).map((id) => ({ id, tot: by[id] - (m.base[id] ?? 0), over: (overBy[id] ?? 0) - (m.overBase?.[id] ?? 0), dps: (by[id] - (old.by[id] ?? 0)) / span }))
      .filter((x) => x.tot > 0).sort((a, b) => b.tot - a.tot).slice(0, 8);
    const top = rows[0]?.tot || 1;
    const dps = rows.reduce((a, x) => a + x.dps, 0);
    this.$('dm-total').textContent = `${fmtNum(Math.round(dps))} DPS`;
    this.$('dm-rows').innerHTML = rows.map((x) => {
      const d = this.dmgSource(x.id, hero);
      // the hatched end of the bar is overkill (damage past what the thug had left)
      const over = Math.max(0, Math.min(x.tot, x.over)), pctOver = Math.round((over / x.tot) * 100);
      return `<div class="dm-row" title="${d.full ?? d.name}: ${fmtNum(Math.round(x.tot))} damage, ${pctOver}% overkill"><span class="ic">${d.icon}</span><div class="dm-bar"><i style="width:${(x.tot / top) * 100}%"></i><b class="ok" style="left:${((x.tot - over) / top) * 100}%;width:${(over / top) * 100}%"></b><span class="nm">${d.name}</span><span class="v">${pctOver >= 1 ? `<em>${pctOver}%</em> ` : ''}${fmtNum(Math.round(x.tot))}</span></div><span class="dps">${fmtNum(Math.round(x.dps))}</span></div>`;
    }).join('') || '<div class="dm-empty">No damage yet</div>';
  }

  drawMinimap() {
    const r = this.run, ctx = this.mm;
    const W = 300, half = r.world.half;
    const k = W / (half * 2);
    const X = (x) => (x + half) * k, Z = (z) => (z + half) * k;
    if (!this.mmBase) {
      const c = document.createElement('canvas');
      c.width = c.height = W;
      const g = c.getContext('2d');
      g.fillStyle = 'rgba(40,36,44,0.9)';
      g.fillRect(0, 0, W, W);
      g.globalAlpha = 0.45;
      for (const f of r.world.mm) {
        if (f.level != null) continue; // levels go on top, below
        g.fillStyle = f.color;
        if (f.r != null) { g.beginPath(); g.arc(X(f.x), Z(f.z), f.r * k, 0, Math.PI * 2); g.fill(); }
        else g.fillRect(X(f.x0), Z(f.z0), (f.x1 - f.x0) * k, (f.z1 - f.z0) * k);
      }
      g.globalAlpha = 1;
      for (const b of r.world.rects) {
        if (b.kind === 'water' || b.kind === 'deck' || b.kind === 'ramp' || b.kind === 'roof') continue;
        g.fillStyle = b.kind === 'prop' ? 'rgba(150,140,150,0.6)' : 'rgba(120,100,110,0.9)';
        g.fillRect(X(b.x0), Z(b.z0), (b.x1 - b.x0) * k, (b.z1 - b.z0) * k);
      }
      // levels (decks, roofs, ramps): lower first, higher ones lighter, with a dark edge so
      // stacked floors read; ramps fade dark → light uphill with a chevron pointing up
      const lv = r.world.mm.filter((f) => f.level != null).sort((a, b) => a.level - b.level);
      for (const f of lv) {
        const x0 = X(f.x0), z0 = Z(f.z0), w = (f.x1 - f.x0) * k, d = (f.z1 - f.z0) * k;
        const lift = Math.min(1, f.level / 9);
        if (f.ramp) {
          const up = f.ramp.dir > 0;
          const grad = f.ramp.axis === 'x' ? g.createLinearGradient(up ? x0 : x0 + w, 0, up ? x0 + w : x0, 0) : g.createLinearGradient(0, up ? z0 : z0 + d, 0, up ? z0 + d : z0);
          grad.addColorStop(0, 'rgba(90,90,96,0.9)');
          grad.addColorStop(1, `rgba(${200 + 40 * lift},${196 + 40 * lift},${180 + 40 * lift},0.95)`);
          g.fillStyle = grad;
          g.fillRect(x0, z0, w, d);
          // chevron pointing uphill
          const cx = x0 + w / 2, cz = z0 + d / 2, s = Math.min(w, d) * 0.35;
          const [ux, uz] = f.ramp.axis === 'x' ? [up ? 1 : -1, 0] : [0, up ? 1 : -1];
          g.strokeStyle = 'rgba(30,30,36,0.9)';
          g.lineWidth = 1.5;
          g.beginPath();
          g.moveTo(cx - ux * s - uz * s, cz - uz * s - ux * s);
          g.lineTo(cx + ux * s, cz + uz * s);
          g.lineTo(cx - ux * s + uz * s, cz - uz * s + ux * s);
          g.stroke();
          continue;
        }
        g.fillStyle = f.color;
        g.globalAlpha = 0.55 + 0.45 * lift;
        g.fillRect(x0, z0, w, d);
        g.globalAlpha = 1;
        g.fillStyle = `rgba(255,255,255,${0.12 + 0.25 * lift})`;
        g.fillRect(x0, z0, w, Math.min(d, 2));
        g.strokeStyle = 'rgba(20,20,26,0.85)';
        g.lineWidth = 1.2;
        g.strokeRect(x0 + 0.5, z0 + 0.5, w - 1, d - 1);
      }
      for (const [x, z] of r.map.bossSpawns) {
        g.strokeStyle = 'rgba(255,90,90,0.5)';
        g.lineWidth = 2;
        g.beginPath();
        g.arc(X(x), Z(z), 6, 0, Math.PI * 2);
        g.stroke();
      }
      this.mmBase = c;
    }
    // north-up: the map never turns; a faint wedge shows where the camera looks
    const P = (x, z) => [X(x), Z(z)];
    ctx.clearRect(0, 0, W, W);
    ctx.drawImage(this.mmBase, 0, 0);
    const t = r.time;
    const dot = (x, z, rad, fill) => {
      const [px, pz] = P(x, z);
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.arc(px, pz, rad, 0, Math.PI * 2);
      ctx.fill();
      return [px, pz];
    };
    // thugs on your level are bright, ones above or below you are dimmer
    const py = r.player.ground;
    for (const m of r.mobs.list) {
      if (m.dead || m.tier > 0) continue;
      const [px, pz] = P(m.x, m.z);
      ctx.fillStyle = Math.abs(m.y - py) > 1.5 ? 'rgba(255,150,150,0.4)' : 'rgba(255,80,80,0.75)';
      ctx.fillRect(px - 1, pz - 1, 2.5, 2.5);
    }
    for (const m of r.mobs.list) {
      if (m.dead || m.tier === 0) continue;
      if (m.tier === 1) {
        // elites: crimson diamond (chests are gold boxes)
        const [px, pz] = P(m.x, m.z);
        ctx.fillStyle = '#ff3b6b';
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(px, pz - 5); ctx.lineTo(px + 4, pz); ctx.lineTo(px, pz + 5); ctx.lineTo(px - 4, pz);
        ctx.closePath(); ctx.fill(); ctx.stroke();
        continue;
      }
      dot(m.x, m.z, 6, m.tier === 2 ? '#ff3030' : '#ff4fd8');
    }
    for (const c of r.pickups.chests) {
      if (c.t > CHEST_LIFE - 10 && Math.sin(c.t * 14) > 0) continue;
      const [px, pz] = P(c.x, c.z);
      ctx.fillStyle = '#8a5a2a';
      ctx.fillRect(px - 5, pz - 4, 10, 8);
      ctx.fillStyle = '#f2c037';
      ctx.fillRect(px - 5, pz - 1, 10, 2);
      ctx.fillRect(px - 1, pz - 4, 2, 8);
      ctx.strokeStyle = '#000';
      ctx.lineWidth = 1;
      ctx.strokeRect(px - 5, pz - 4, 10, 8);
    }
    ctx.font = 'bold 14px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const ti of r.titans) {
      const col = ti.state === 'ready' ? `rgba(255,210,63,${0.6 + Math.sin(t * 5) * 0.4})` : ti.state === 'dead' ? '#555' : ti.state === 'active' ? '#ff4fd8' : '#8a5ac8';
      const [px, pz] = dot(ti.pos[0], ti.pos[1], 9, col);
      ctx.fillStyle = '#000';
      ctx.fillText(ti.state === 'dead' ? '✕' : 'T', px, pz + 1);
    }
    if (r.bossWarn) {
      const [px, pz] = dot(r.bossWarn.x, r.bossWarn.z, 10, `rgba(255,48,48,${0.6 + Math.sin(t * 8) * 0.4})`);
      ctx.fillStyle = '#fff';
      ctx.fillText(String(Math.ceil(r.bossWarn.at - t)), px, pz + 1);
    }
    const mk = r.pickups.market;
    if (mk && !mk.off) {
      const [mx, mz] = dot(mk.x, mk.z, 8, r.contracts > 0 ? `rgba(93,255,154,${0.7 + Math.sin(t * 5) * 0.3})` : '#3a2a50');
      ctx.fillStyle = r.contracts > 0 ? '#000' : '#c9b8e0';
      ctx.fillText('$', mx, mz + 1);
    }
    if (r.evac && r.evac.state !== 'gone') {
      const ev = r.evac;
      const [hx, hz] = dot(ev.x, ev.z, 10, ev.landed ? `rgba(93,255,154,${0.7 + Math.sin(t * 6) * 0.3})` : '#f2c037');
      ctx.fillStyle = '#000';
      ctx.fillText('H', hx, hz + 1);
    }
    if (r.pet) dot(r.pet.x, r.pet.z, 3, '#c9a27a');
    const p = r.player;
    const [px, pz] = P(p.x, p.z);
    // camera view wedge
    const cf = Math.atan2(-Math.cos(r.camYaw), -Math.sin(r.camYaw)); // canvas angle of camera-forward
    ctx.fillStyle = 'rgba(255,255,255,0.09)';
    ctx.beginPath();
    ctx.moveTo(px, pz);
    ctx.arc(px, pz, 42, cf - 0.6, cf + 0.6);
    ctx.closePath();
    ctx.fill();
    // the arrow points where you're walking (or last walked), not where you're shooting
    ctx.save();
    ctx.translate(px, pz);
    ctx.rotate(Math.PI - p.moveFacing);
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.moveTo(0, -8);
    ctx.lineTo(6, 6);
    ctx.lineTo(-6, 6);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // ── choice cards ───────────────────────
  /** One card button, read for the active seat. hl: hovering it lights up the HUD's ability bar (seat 0 only). */
  cardButton(c, card, i, r, hl = true) {
    const b = el('button', 'card');
    const tier = card.tier ?? 0;
    let col = tierColor(tier);
    let html = '';
    if (card.type === 'newAbility') {
      col = '#f2c037';
      // an ability from the hero's planned build (Kit tab) gets a bold yellow frame and a BUILD tag
      const planned = Save.hero(r.hero.id).build?.includes(card.def.id);
      if (planned) b.classList.add('planned');
      html = `<span class="kind">${kindText(card.def)}</span><span class="tag">${planned ? '🛠 BUILD' : 'NEW ABILITY'}</span><div class="tier">Ability ${r.abilities.length + 1}/5</div><div class="ic">${card.def.icon}</div><div class="nm">${card.def.name}</div><div class="what">${card.def.desc}</div>`;
    } else if (card.type === 'abilityUp') {
      const a = card.ability, up = card.up;
      const have = up.kind === 'pct' ? (a.inc[up.stat] ?? 0) * 100 : (a.add[up.stat] ?? 0);
      const fmtTot = (v) => (up.fmt ? up.fmt(v) : up.kind === 'pct' ? `+${Math.round(v)}%` : `+${Math.round(v * 10) / 10}`);
      html = `<span class="kind">${kindText(a.def)}</span><div class="tier">${TIERS[tier].name}</div><div class="ic">${a.def.icon}</div><div class="nm">${a.def.name}</div><div class="eff">${upgradeText(up, card.gain)}</div>
        <div class="lvl">${have > 0 ? `${up.label}: ${fmtTot(have)} → ${fmtTot(have + card.gain)}` : `Lv ${a.level} → ${a.level + 1}`}</div>`;
    } else if (card.type === 'item') {
      const d = card.def;
      const cur = card.owned?.power ?? 0;
      const next = cur + card.gain;
      const stack = d.slot === 'stash' && card.owned ? `×${card.owned.level + 1}` : null;
      html = `${d.needsLabel ? `<span class="kind">FOR ${String(d.needsLabel).toUpperCase()}</span>` : ''}${d.jackpot ? '' : `<span class="tag">${stack ?? (card.owned ? `LV ${card.owned.level + 1}` : 'NEW')}</span>`}<div class="tier">${d.slot === 'stash' ? 'Contraband' : `${TIERS[tier].name} ${SLOT_NAMES[d.slot]}`}</div><div class="ic">${d.icon}</div><div class="nm">${d.name}</div>
        <div class="eff">${d.desc(next, r)}</div>${card.owned ? `<div class="lvl">was: ${d.desc(cur)}</div>` : ''}<div class="aff">Affects: ${this.affectsText(d)}</div>`;
    } else {
      html = `<div class="ic">💰</div><div class="nm">Pocket Money</div><div class="eff">+${card.amount} gold</div>`;
    }
    b.style.setProperty('--tc', col);
    if (card.maxes) { b.classList.add('maxout'); html = `<span class="maxed">${card.def?.jackpot ? 'JACKPOT · MAXED' : 'MAXED OUT'}</span>${html}`; }
    const banishable = c.banishing && banishKind(card);
    if (c.banishing) { b.classList.add(banishable ? 'banish' : 'nobanish'); b.disabled = !banishable; }
    b.innerHTML = `<span class="kb">${i + 1}</span>${html}${banishable ? '<span class="ban">🚫 BANISH</span>' : ''}`;
    if (hl && card.type === 'abilityUp') b.dataset.hl = `ab:${r.abilities.indexOf(card.ability)}`;
    if (hl && card.type === 'item') b.dataset.hl = `itd:${card.def.id}`;
    return b;
  }

  showChoice(c) {
    const r = this.run;
    this.$('choice').classList.remove('coop');
    this.$('choice-reason').textContent = c.reason ?? '';
    this.$('choice-title').textContent = c.kind === 'level' ? 'Level Up — pick one' : c.kind === 'market' ? '🕶️ Black Market — pick one' : 'Loot — pick one';
    const box = this.$('choice-cards');
    box.innerHTML = '';
    box.style.setProperty('--cols', c.cards.length);
    c.cards.forEach((card, i) => {
      const b = this.cardButton(c, card, i, r);
      b.addEventListener('click', () => r.choose(card));
      box.appendChild(b);
    });
    const rr = this.$('choice-reroll');
    rr.textContent = `🎲 Reroll (${r.rerolls})`;
    rr.disabled = r.rerolls <= 0;
    this.$('choice-skip').textContent = `Skip (+${10 + r.level * 2} gold)`;
    const kind = c.kind === 'level' ? 'ability' : 'item';
    const bb = this.$('choice-banish');
    bb.textContent = c.banishing ? '✖ Cancel banish' : `🚫 Banish (${r.banishes} left)`;
    bb.disabled = !c.banishing && r.banishes <= 0;
    bb.classList.toggle('on', !!c.banishing);
    if (c.kind === 'market') this.$('choice-reason').textContent = c.reason;
    const names = [...r.banished].map((id) => r.hero.abilities.find((a) => a.id === id)?.name ?? itemById(id)?.name).filter(Boolean);
    this.$('choice-banish-note').textContent = c.banishing ? `Pick the ${kind} to remove from this run's offers (the cards reroll for free).` : names.length ? `Banished: ${names.join(', ')}` : '';
    // brief pick lock so a click/tap/button meant for the fight doesn't take a card
    const box2 = this.$('choice');
    const left = (c.lockUntil ?? 0) - performance.now();
    clearTimeout(this.lockTimer);
    if (left > 0) {
      box2.classList.add('picklock');
      box2.style.setProperty('--lock', `${left}ms`);
      this.lockTimer = setTimeout(() => box2.classList.remove('picklock'), left);
    } else box2.classList.remove('picklock');
    this.$('choice').classList.remove('hidden');
  }

  /**
   * Co-op: every hero's pending card set at once, one panel each (labelled with the hero),
   * each with its own reroll / banish / skip. Heroes who already picked wait in a slim panel.
   * Everything is read from seat.choice, so session 5's per-seat controllers just call
   * run.choose(card, seat) / reroll(false, seat) / toggleBanish(seat).
   */
  showChoices(run) {
    const r = run, root = this.$('choice'), box = this.$('choice-cards');
    const open = r.seats.filter((s) => s.choice);
    if (!open.length) return;
    root.classList.add('coop');
    root.classList.remove('picklock');
    clearTimeout(this.lockTimer);
    this.$('choice-title').textContent = open.length > 1 ? 'Everyone picks' : `${firstName(open[0].hero)} is picking`;
    this.$('choice-reason').textContent = 'The game waits until the whole crew has picked';
    box.innerHTML = '';
    for (const s of r.seats) {
      const panel = el('div', 'seat-pick');
      panel.style.setProperty('--seat', SEAT_COLORS[s.index] ?? '#fff');
      panel.dataset.seat = s.index;
      const who = `${s.hero.icon} ${s.hero.name}${s === r.localSeat ? ' (you)' : ''}`;
      if (s.choice && s.remote) { // an online guest picks on its own screen
        panel.classList.add('done', 'remote');
        panel.innerHTML = `<div class="sp-head"><b>${who}</b><span>⏳ Guest picking…</span></div>`;
        box.appendChild(panel);
        continue;
      }
      if (!s.choice) {
        panel.classList.add('done');
        panel.innerHTML = `<div class="sp-head"><b>${who}</b><span>✓ picked, waiting for the crew</span></div>`;
        box.appendChild(panel);
        continue;
      }
      r.asSeat(s, () => {
        const c = s.choice;
        const title = c.kind === 'level' ? 'Level Up' : c.kind === 'market' ? '🕶️ Black Market' : 'Loot';
        const note = c.banishing ? 'Pick the card to banish (the cards reroll for free)' : c.reason ?? '';
        panel.innerHTML = `<div class="sp-head"><b>${who}</b><span>${title}${s.player.downed ? ' · 💀 down' : ''}</span></div><div class="sp-reason">${note}</div>`;
        const row = el('div', 'sp-cards');
        row.style.setProperty('--cols', c.cards.length);
        c.cards.forEach((card, i) => {
          const b = this.cardButton(c, card, i, r, s.index === 0);
          b.addEventListener('click', () => r.choose(card, s));
          row.appendChild(b);
        });
        const ctl = el('div', 'sp-ctl');
        const btn = (txt, dis, fn, on = false) => {
          const b = el('button', `btn ghost${on ? ' on' : ''}`, txt);
          b.disabled = dis;
          b.addEventListener('click', fn);
          ctl.appendChild(b);
        };
        btn(`🎲 Reroll (${r.rerolls})`, r.rerolls <= 0, () => r.reroll(false, s));
        btn(c.banishing ? '✖ Cancel banish' : `🚫 Banish (${r.banishes} left)`, !c.banishing && r.banishes <= 0, () => r.toggleBanish(s), !!c.banishing);
        btn(`Skip (+${10 + r.level * 2} gold)`, false, () => r.choose(null, s));
        panel.append(row, ctl);
        const left = (c.lockUntil ?? 0) - performance.now();
        if (left > 0) {
          panel.classList.add('picklock');
          setTimeout(() => panel.classList.remove('picklock'), left);
        }
      });
      box.appendChild(panel);
    }
    root.classList.remove('hidden');
  }

  /**
   * Online guest: my card set as the host's card views (snapshot S[seat].ch), drawn like the
   * solo pick screen. Icons, names and new-ability texts come from local data, the planned
   * build from my own save. Clicks / 1-2-3 / the pad go to the host through the Puppet.
   */
  showNetChoice(v, pp) {
    const r = this.run, root = this.$('choice'), box = this.$('choice-cards'), s = r.localSeat, hero = s.hero;
    root.classList.remove('coop');
    this.$('choice-title').textContent = v.k === 'level' ? 'Level Up — pick one' : v.k === 'market' ? '🕶️ Black Market — pick one' : 'Loot — pick one';
    this.$('choice-reason').textContent = v.r ?? '';
    box.innerHTML = '';
    box.style.setProperty('--cols', v.c.length);
    const planned = Save.hero(hero.id).build ?? [];
    v.c.forEach((c, i) => {
      const b = el('button', 'card');
      let col = tierColor(c.tier ?? 0), html = '';
      if (c.t === 'newAbility') {
        const d = hero.abilities.find((a) => a.id === c.id);
        col = '#f2c037';
        if (planned.includes(c.id)) b.classList.add('planned');
        html = `<span class="kind">${d ? kindText(d) : ''}</span><span class="tag">${planned.includes(c.id) ? '🛠 BUILD' : 'NEW ABILITY'}</span><div class="tier">Ability ${c.n}/5</div><div class="ic">${d?.icon ?? '?'}</div><div class="nm">${d?.name ?? c.id}</div><div class="what">${d?.desc ?? ''}</div>`;
      } else if (c.t === 'abilityUp') {
        const d = hero.abilities.find((a) => a.id === c.id);
        html = `<span class="kind">${d ? kindText(d) : ''}</span><div class="tier">${c.tn ?? ''}</div><div class="ic">${d?.icon ?? '?'}</div><div class="nm">${d?.name ?? c.id}</div><div class="eff">${c.eff ?? ''}</div><div class="lvl">${c.lvl ?? ''}</div>`;
        const k = r.abilities.findIndex((a) => a.def.id === c.id);
        if (k >= 0) b.dataset.hl = `ab:${k}`;
      } else if (c.t === 'item') {
        const d = itemById(c.id);
        const tag = d?.jackpot ? '' : `<span class="tag">${d?.slot === 'stash' && c.lv ? `×${c.lv}` : c.lv ? `LV ${c.lv}` : 'NEW'}</span>`;
        html = `${d?.needsLabel ? `<span class="kind">FOR ${String(d.needsLabel).toUpperCase()}</span>` : ''}${tag}<div class="tier">${d?.slot === 'stash' ? 'Contraband' : `${TIERS[c.tier ?? 0]?.name ?? ''} ${SLOT_NAMES[d?.slot] ?? ''}`}</div><div class="ic">${d?.icon ?? '?'}</div><div class="nm">${d?.name ?? c.id}</div>
          <div class="eff">${c.eff ?? ''}</div>${c.was ? `<div class="lvl">was: ${c.was}</div>` : ''}${d ? `<div class="aff">Affects: ${this.affectsText(d)}</div>` : ''}`;
        b.dataset.hl = `itd:${c.id}`;
      } else html = `<div class="ic">💰</div><div class="nm">Pocket Money</div><div class="eff">+${c.amount} gold</div>`;
      b.style.setProperty('--tc', col);
      if (c.mx) { b.classList.add('maxout'); html = `<span class="maxed">MAXED OUT</span>${html}`; }
      if (v.b) { b.classList.add(c.ban ? 'banish' : 'nobanish'); b.disabled = !c.ban; }
      b.innerHTML = `<span class="kb">${i + 1}</span>${html}${v.b && c.ban ? '<span class="ban">🚫 BANISH</span>' : ''}`;
      b.addEventListener('click', () => pp.act('pick', i));
      box.appendChild(b);
    });
    const rr = this.$('choice-reroll');
    rr.textContent = `🎲 Reroll (${s.rerolls})`;
    rr.disabled = s.rerolls <= 0;
    this.$('choice-skip').textContent = `Skip (+${10 + r.level * 2} gold)`;
    const bb = this.$('choice-banish');
    bb.textContent = v.b ? '✖ Cancel banish' : `🚫 Banish (${s.banishes} left)`;
    bb.disabled = !v.b && s.banishes <= 0;
    bb.classList.toggle('on', !!v.b);
    this.$('choice-banish-note').textContent = v.b ? `Pick the ${v.k === 'level' ? 'ability' : 'item'} to remove from this run's offers (the cards reroll for free).` : '';
    clearTimeout(this.lockTimer);
    const left = pp.lockUntil - performance.now();
    if (left > 0) {
      root.classList.add('picklock');
      root.style.setProperty('--lock', `${left}ms`);
      this.lockTimer = setTimeout(() => root.classList.remove('picklock'), left);
    } else root.classList.remove('picklock');
    root.classList.remove('hidden');
  }

  // ── co-op plates: the other heroes ─────────────────────
  updatePlates() {
    const r = this.run;
    let box = this.$('coop-plates');
    if (!box) {
      box = el('div', '');
      box.id = 'coop-plates';
      this.$('titan-list').before(box);
    }
    const others = r.seats.filter((s) => s !== r.localSeat);
    if (box.childElementCount !== others.length) {
      box.innerHTML = others.map((s) => `<div class="plate" style="--seat:${SEAT_COLORS[s.index] ?? '#fff'}"><span class="pi">${s.hero.icon}</span><div class="pb"><div class="pn"><b>${firstName(s.hero)}</b><span></span></div><div class="php"><i></i><em></em></div></div></div>`).join('');
    }
    others.forEach((s, k) => {
      const pl = box.children[k], p = s.player, max = s.stats?.maxHp || 1;
      const down = !!p.downed || !!p.dead;
      pl.classList.toggle('down', down);
      pl.querySelector('.pn span').textContent = down ? '💀 DOWN' : `${Math.ceil(p.hp)} / ${Math.round(max)}`;
      pl.querySelector('.php i').style.width = `${down ? 0 : (p.hp / max) * 100}%`;
      // downed: the bar shows revive progress instead
      pl.querySelector('.php em').style.width = `${down ? Math.min(1, s.reviveT / REVIVE_TIME) * 100 : 0}%`;
    });
  }

  buildHtml(r) {
    const s = r.stats;
    const abil = r.abilities.map((a, i) => `<div class="line" data-tip="ab:${i}"><span class="ic">${a.def.icon}</span><div><b>${a.def.name}</b> Lv ${a.level}<div class="d">${a.history.map((h) => `<span style="color:${tierColor(h.tier)}">${h.label}</span>`).join(', ') || 'base'}</div></div></div>`).join('');
    const items = r.allItems().map((it) => `<div class="line" data-tip="it:${it.def.id}"><span class="ic">${it.def.icon}</span><div><b style="color:${tierColor(it.tier)}">${it.def.name}</b> Lv ${it.level}<div class="d">${it.def.desc(it.power)}</div></div></div>`).join('') || '<div class="d">No items yet — open chests and kill bosses.</div>';
    const pct = (v) => `${Math.round(v * 100)}%`;
    return `<div class="build"><div><h3>Abilities</h3>${abil}</div><div><h3>Items</h3>${items}</div></div>
      <h3 style="color:var(--gold);font-size:16px;margin:12px 0 6px">Stats</h3>
      <div class="stats-grid">
        <div>Max HP <b>${Math.round(s.maxHp)}</b></div><div>Regen <b>${s.regen.toFixed(1)}/s</b></div><div>Armor <b>${pct(s.armor)}</b></div>
        <div>Damage <b>${pct(s.dmg)}</b></div><div>Crit <b>${pct(s.crit)}</b></div><div>Crit Dmg <b>+${pct(s.critDmg)}</b></div>
        <div>Recharge Rate <b>+${pct(s.haste)}</b></div><div>Area <b>+${pct(s.area)}</b></div><div>Duration <b>+${pct(s.duration)}</b></div>
        <div>Move Spd <b>${s.speed.toFixed(1)}</b></div><div>Luck <b>${Math.round(s.luck)}</b></div><div>Dodge <b>${pct(s.dodge)}</b></div><div>Lifesteal <b>${pct(s.lifesteal)}</b></div>
        <div>XP <b>${pct(s.xpGain)}</b></div><div>Gold <b>${pct(s.goldGain)}</b></div><div>Pickup <b>${s.pickup.toFixed(1)}m</b></div>
      </div>`;
  }

  // ── end screen ─────────────────────
  /** Co-op: each hero's own rewards (hero XP, Rep, gear) and their top damage lines. */
  coopRewards(res) {
    return `<div class="coop-ends">${res.seats.map((st) => {
      const total = Object.values(st.dmgBy).reduce((a, v) => a + v, 0);
      const top = Object.entries(st.dmgBy).sort((a, b) => b[1] - a[1]).slice(0, 3)
        .map(([id, v]) => { const d = this.dmgSource(id, st.hero); return `<div class="ce-dmg"><span>${d.icon} ${d.name}</span><span>${fmtNum(v)}</span></div>`; }).join('');
      const lvl = st.levels > 0 ? ` · <b style="color:var(--gold)">LEVEL UP ${st.before} → ${st.after}</b>` : '';
      const gear = st.gear.map((g) => `<div>🎁 <b>${g.piece.icon} ${g.piece.name}</b> <small>${g.set.icon} ${g.set.name}</small></div>`).join('');
      return `<div class="ce" style="--seat:${SEAT_COLORS[st.seat] ?? '#fff'}"><h3>${st.hero.icon} ${st.hero.name}${st.dev ? ' <small>(dev seat, not saved)</small>' : ''}</h3>
        <div>⭐ +${st.heroXp} hero XP${lvl}</div>${st.dev && st.rep ? `<div>🤝 +${st.rep} Rep (its own profile)</div>` : ''}${st.markers ? `<div>${MARKER.icon} +${st.markers} ${st.markers === 1 ? MARKER.one : MARKER.many}${st.dev ? ' (its own profile)' : ''}</div>` : ''}${gear}
        <div class="ce-sub">${fmtNum(Math.round(total))} damage${st.downs ? ` · 💀 down ${st.downs}×` : ''}${st.revives ? ` · 💚 revived ${st.revives}×` : ''}</div>${top}</div>`;
    }).join('')}</div>`;
  }

  // ── end screen (solo, and the shared part of co-op) ─────
  showEnd(res, run) {
    const panel = this.$('end-panel');
    const raid = run.raid;
    const dm = Object.entries(res.dmgBy).sort((a, b) => b[1] - a[1]);
    const total = dm.reduce((a, [, v]) => a + v, 0) || 1;
    const name = (id) => this.dmgSource(id, run.localSeat.hero);
    const dmgRows = dm.slice(0, 8).map(([id, v]) => {
      const d = name(id);
      const over = Math.min(v, res.overBy?.[id] ?? 0);
      return `<div class="dmg-row" title="${Math.round((over / Math.max(1, v)) * 100)}% overkill"><span>${d.icon}</span><span>${d.name}</span><div class="bar"><i style="width:${((v - over) / total) * 100}%"></i><b style="width:${(over / total) * 100}%"></b></div><span>${fmtNum(v)}</span></div>`;
    }).join('');
    const gear = (res.gear ?? []).map((g) => `<div class="reward">🎁 Gear drop! <b>${g.piece.icon} ${g.piece.name}</b> <span style="color:var(--muted);font-size:13px">${g.piece.slot} · ${g.set.icon} ${g.set.name} set</span><br><span style="color:var(--muted);font-size:13px">Wear it in the hideout's Gear tab.</span></div>`).join('');
    const lvl = res.levels > 0 ? ` — <b style="color:var(--gold)">LEVEL UP! ${res.before} → ${res.after}</b> (+${res.levels} talent point${res.levels > 1 ? 's' : ''})` : '';
    // raid clear loot (Raid.onEnd): Markers and the gear roll (a hit shows as a gear drop below)
    const rl = raid && res.raid?.won ? res.raid : null, rg = rl?.gear;
    const roll = !rl ? '' : `Gear roll (${Math.round(rl.chance * 100)}%): ${rg ? (rg.piece ? `<b>${rg.piece.icon} ${rg.piece.name}</b>!` : rg.missing ? 'no piece this time' : 'you already own every piece') : 'see your gear below'}`;
    const raidLoot = !rl ? '' : `<div class="reward">${MARKER.icon} +${rl.markers ?? 0} ${rl.markers === 1 ? MARKER.one : MARKER.many} <span style="color:var(--muted);font-size:13px">(raid currency, account-wide: you have ${markers(Save.markers)})</span><br><span style="color:var(--muted);font-size:13px">🎲 ${roll}</span></div>`;
    panel.innerHTML = `
      <div class="end-head ${res.victory ? '' : 'lose'}"><h2>${raid ? (res.victory ? 'Raid Cleared!' : raid.state === 'boss' ? 'Raid Failed' : 'Busted!') : res.evac ? 'Got Out Clean!' : res.victory ? 'Map Cleared!' : 'Busted!'}</h2>
      <p style="color:var(--muted);margin:0">${raid ? (res.victory ? `${raid.bossName} is down. ${run.map.name} (${run.diff.name}) raid cleared.` : raid.state === 'boss' ? `${raid.bossName} won this one (phase ${raid.phase}/3). ${raid.cfg.lose}` : `${run.hero.name.split(' ')[0]} never got to ${raid.bossName.replace(/^The /, 'the ')}.`) : res.victory ? `${run.map.name} (${run.diff.name}) belongs to the family now.` : `${run.hero.name.split(' ')[0]} got put in time-out. The family remembers.`}</p>
      ${res.outcome === 'hostLeft' ? '<p style="margin:4px 0 0">📡 The host left, so the run ended here. Your rewards so far are saved.</p>' : ''}
      ${res.victory && !raid ? `<p style="margin:4px 0 0">${res.evac ? `🚁 Evacuated after ${fmtTime(res.overtime)} of overtime — <b style="color:var(--gold)">+25% hero XP & Rep</b>` : res.outcome === 'died' ? `💀 Lasted ${fmtTime(res.overtime)} after the clear, but missed the chopper (no evac bonus)` : 'Left without the chopper (no evac bonus)'}</p>` : ''}</div>
      <div class="end-sum"><div>${fmtTime(res.time)}<span>time</span></div><div>${fmtNum(res.kills)}<span>kills</span></div><div>${res.level}<span>level</span></div><div>${fmtNum(res.gold)}<span>gold</span></div><div>${raid ? `${res.victory ? '✓' : '✕'}<span>raid boss</span>` : `${run.titanKills}/${run.titans.length}<span>titans</span>`}</div></div>
      ${res.seats ? '' : `<div class="reward">⭐ +${res.heroXp} hero XP${lvl}</div>`}
      <div class="reward">🤝 +${res.rep} Rep <span style="color:var(--muted);font-size:13px">(account-wide — spend it in the hideout's Rep tab)</span></div>
      ${raidLoot}
      ${res.seats ? this.coopRewards(res) : `${gear}
      <h3 style="color:var(--gold);margin:12px 0 6px;font-size:16px">Damage by ability</h3>${dmgRows || '<div class="note">No damage dealt.</div>'}`}
      <div class="row"><button class="btn" id="end-home" data-default>Back to the Hideout</button><button class="btn ghost" id="end-retry">Run it back</button></div>`;
    this.$('end').classList.remove('hidden');
    this.$('end-home').onclick = () => { sfx('click'); this.cb.onHome(); };
    this.$('end-retry').onclick = () => { sfx('click'); this.cb.onRetry(); };
  }
}

export { heroXpToNext };
