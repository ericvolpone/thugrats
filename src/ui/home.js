import * as THREE from 'three';
import { HEROES, heroById } from '../heroes/index.js';
import { createHeroModel, MATS } from '../assets/models.js';
import { PROPS } from '../assets/props.js';
import { MAPS, DIFFICULTIES, RAID_MAPS } from '../data/maps.js';
import { RAID, RAID_BOSSES, raidBossHp, MARKER, markers } from '../game/raid.js';
import { TIERS, tierColor } from '../data/tiers.js';
import { Save, heroXpToNext, HERO_MAX_LEVEL, BUILD_MAX, PRESET_MAX, PRESET_NAME_MAX } from '../save.js';
import { abilityFit } from '../data/buildmap.js';
import { BOSSES } from '../data/mobs.js';
import { GEAR_SLOTS, SLOT_ICON, TITAN_DROPS, pieceEffect, wornSets } from '../data/gear.js';
import { ACCOUNT_UPGRADES } from '../data/account.js';
import { paint, C, el } from '../util.js';
import { sfx } from '../audio.js';
import { storedRuns, exportRuns, clearRuns, runsSize } from '../game/runlog.js';
import { connectedPads } from '../input.js';

/**
 * The hideout: roster of heroes on the left, the selected baby on stage in
 * the middle (3D), and tabs on the right — Play (maps & difficulty), Talents,
 * Gear and Kit (ability list).
 */
/** A raid boss's solo HP on difficulty i, short (Raid.bossMaxHp). */
const fmtBossHp = (cfg, i) => {
  const hp = raidBossHp(cfg, i, DIFFICULTIES[i].hp);
  return `raid boss ${hp >= 1e6 ? `${(hp / 1e6).toFixed(1)}M` : `${Math.round(hp / 1000)}k`} HP`;
};

/** The same setup? (talent / slot order and build order don't matter) */
const setupKey = (s) => JSON.stringify([Object.entries(s.talents).sort(), s.start ?? null, [...s.build].sort(), Object.entries(s.equip).sort()]);

export class HomeScreen {
  constructor({ onPlay }) {
    this.onPlay = onPlay;
    this.root = document.getElementById('home');
    this.heroId = Save.data.lastHero && heroById(Save.data.lastHero) ? Save.data.lastHero : 'lenny';
    this.tab = 'play';
    this.selTalent = null;
    this.selPiece = null;
    // couch co-op: player 2's hero (null = solo). Offered when a second pad is connected or p2Keys (dev keyboard fallback).
    this.p2 = null;
    this.p2Open = false;
    this.p2Keys = false;
    // online co-op lobby (src/net/lobby.js, loaded on demand): null when not hosting / joining
    this.lobby = null;
    this.netOpen = null; // 'join' while the code box is showing
    this.netBusy = false;
    this.netError = null;
    const repaint = () => { if (this.tab === 'play' && !this.root.classList.contains('hidden')) this.render(); };
    addEventListener('gamepadconnected', repaint);
    addEventListener('gamepaddisconnected', repaint);

    // ── 3D stage ──
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#1a1018');
    this.scene.fog = new THREE.Fog('#1a1018', 12, 30);
    this.scene.add(new THREE.HemisphereLight('#ffe2b8', '#2a1a2a', 1.4));
    const key = new THREE.DirectionalLight('#ffd9a0', 2.2);
    key.position.set(3, 6, 5);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight('#9a6aff', 1.2);
    rim.position.set(-4, 3, -4);
    this.scene.add(rim);
    this.camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100);
    this.camera.position.set(0, 2.2, 6.2);
    this.camera.lookAt(0, 0.85, 0);

    const floor = new THREE.Mesh(paint(new THREE.CircleGeometry(14, 40).rotateX(-Math.PI / 2), C('#2a1c22'), 0.1), MATS.flat);
    this.scene.add(floor);
    const rug = new THREE.Mesh(paint(new THREE.CylinderGeometry(1.6, 1.6, 0.04, 24), (p) => (Math.hypot(p.x, p.z) > 1.35 ? C('#c9a227') : C('#7a1020')), 0.04), MATS.flat);
    this.scene.add(rug);
    const deco = [
      [PROPS.crate(), -2.6, -1.6, 0.4],
      [PROPS.crate().translate(0, 1, 0), -2.6, -1.6, 0.9],
      [PROPS.barrel(), 2.7, -1.4, 0],
      [PROPS.lamp(), 3.4, -3, 0],
      [PROPS.car('#1d1d22'), -5.5, -4.5, 0.9],
    ];
    for (const [g, x, z, r] of deco) {
      const m = new THREE.Mesh(g, MATS.flat);
      m.position.set(x, 0, z);
      m.rotation.y = r;
      this.scene.add(m);
    }
    const spot = new THREE.PointLight('#ffcf7a', 12, 8);
    spot.position.set(0, 3.5, 1.5);
    this.scene.add(spot);

    this.model = null;
    this.t = 0;
    this.setHero(this.heroId);
  }

  setHero(id) {
    const h = heroById(id);
    if (!h || h.locked) return;
    if (this.lobby && this.lobby.role === 'host' && id !== this.heroId && !this.lobby.setHero(id)) { sfx('warn'); this.netError = `${h.name} is taken by a guest.`; this.render(); return; }
    if (this.lobby) this.netError = null;
    if (this.lobby && this.lobby.role === 'guest' && id !== this.heroId) this.lobby.pickHero(id);
    this.heroId = id;
    this.netSetup = this.setupSig();
    Save.data.lastHero = id;
    Save.write();
    if (this.model) this.scene.remove(this.model.root);
    this.model = createHeroModel(h.model);
    this.model.root.scale.setScalar(1.5);
    this.scene.add(this.model.root);
    this.render();
  }

  show() {
    this.root.classList.remove('hidden');
    this.render();
  }

  hide() {
    this.root.classList.add('hidden');
  }

  resize(aspect) {
    this.camera.aspect = aspect;
    // centre the hero inside the stage column
    const stage = this.root.querySelector('.hero-stage');
    const w = innerWidth, h = innerHeight;
    if (stage && w && h) {
      const r = stage.getBoundingClientRect();
      const cx = r.left + r.width / 2, cy = r.top + r.height * 0.45;
      this.camera.setViewOffset(w, h, w / 2 - cx, h / 2 - cy, w, h);
      // fit the baby into the stage height
      const fit = Math.max(0.65, Math.min(1.25, r.height / 520));
      this.camera.position.set(0, 2.1, 8 / fit);
      this.camera.lookAt(0, 1.05, 0);
    }
    this.camera.updateProjectionMatrix();
  }

  update(dt) {
    this.t += dt;
    if (!this.model) return;
    this.model.root.rotation.y = Math.sin(this.t * 0.4) * 0.5 + 0.2;
    this.model.animator.update(dt, { move: 0, aiming: Math.sin(this.t * 0.5) > 0.6, shoot: 0, hurt: 0, dead: false });
  }

  // ── HTML ───────────────────────────────
  render() {
    const h = heroById(this.heroId);
    // in an online lobby: talents / gear / build changed since the host last heard
    if (this.lobby && this.netSetup !== this.setupSig()) { this.netSetup = this.setupSig(); this.lobby.refresh(); }
    const prof = Save.hero(h.id);
    const pts = Save.talentPoints(h.id);
    const xpNext = heroXpToNext(prof.level, prof.asc);
    const maxed = prof.level >= HERO_MAX_LEVEL;
    const asc = (n) => (n > 0 ? ` <span class="asc" title="Ascension ${n}">✦${n}</span>` : '');
    const rosterY = this.root.querySelector('.roster')?.scrollTop ?? 0;
    this.root.innerHTML = '';
    const title = el('div', 'home-title', `<h1>THUGRATS</h1><div class="sub">the hideout</div><div class="spacer"></div><div class="wallet" title="${MARKER.many}: the raid currency, shared by your whole crew. Clear a raid to earn one. Nothing to spend them on yet.">${markers(Save.markers)}</div>`);
    const mini = el('div', 'roster-mini');
    for (const hh of HEROES) {
      const b = el('button', `${hh.id === this.heroId ? 'sel' : ''} ${hh.locked ? 'locked' : ''}`, hh.locked ? '🔒' : hh.icon ?? '👶');
      b.title = hh.name;
      b.onclick = () => { if (!hh.locked) { sfx('click'); this.setHero(hh.id); } };
      mini.appendChild(b);
    }
    title.appendChild(mini);
    this.root.appendChild(title);

    // roster
    const roster = el('div', 'roster', '<h3>THE CREW</h3>');
    for (const hh of HEROES) {
      const lv = hh.locked ? '' : `LV ${Save.hero(hh.id).level}${asc(Save.hero(hh.id).asc)}`;
      const b = el('button', `hero-card ${hh.id === this.heroId ? 'sel' : ''} ${hh.locked ? 'locked' : ''}`,
        `<div class="face">${hh.locked ? '🔒' : hh.icon ?? '👶'}</div><div><div class="nm">${hh.name}</div><div class="tt">${hh.title}${hh.locked ? ' · coming soon' : ''}</div>${hh.locked ? '' : this.heroProgress(hh)}</div><div class="lv">${lv}</div>`);
      b.onclick = () => { if (!hh.locked) { sfx('click'); this.setHero(hh.id); } };
      roster.appendChild(b);
      const chips = !hh.locked && this.presetChips(hh);
      if (chips) roster.appendChild(chips);
    }
    this.root.appendChild(roster);
    // keep the list where it was; a newly picked hero scrolls into view with its saved builds
    roster.scrollTop = rosterY;
    if (this.rosterHero !== h.id) {
      this.rosterHero = h.id;
      const card = roster.querySelector('.hero-card.sel'), chips = card?.nextElementSibling;
      (chips?.classList.contains('preset-chips') ? chips : card)?.scrollIntoView({ block: 'nearest' });
    }

    // stage
    const stage = el('div', 'hero-stage', `<div class="plate"><div class="tt">${h.title} · Level ${prof.level}${asc(prof.asc)}</div><h2>${h.name}</h2>
      <div class="hero-xp ${maxed ? 'full' : ''}"><i style="width:${maxed ? 100 : (prof.xp / xpNext) * 100}%"></i></div>
      <div class="note" style="margin:3px 0 0">${maxed ? 'LEVEL 50 — ready to ascend' : `${prof.xp} / ${xpNext} XP`} · ${prof.runs} runs</div>
      <div class="blurb">${h.blurb}</div></div>`);
    if (maxed) {
      const b = el('button', 'btn ascend-btn', `✦ Ascend to ${prof.asc + 1}`);
      b.title = 'Back to level 1 with your talents kept, +5 gear upgrade tokens, and pick your starting ability.';
      // in-game confirm: the first press arms it, the panel asks once more
      b.onclick = () => { sfx('click'); this.ascendArm = h.id; this.render(); };
      const plate = stage.querySelector('.plate');
      if (this.ascendArm === h.id) {
        const box = el('div', 'ascend-confirm', `<b>Ascend ${h.name.split(' ')[0]}?</b><div>Back to level 1 (talents and gear are kept), Ascension ${prof.asc + 1}, +5 gear upgrade tokens, and you choose your starting ability.</div>`);
        const row = el('div', 'row');
        const yes = el('button', 'btn small', '✦ Ascend');
        yes.dataset.default = '';
        yes.onclick = () => { this.ascendArm = null; Save.ascend(h.id); sfx('levelup'); this.render(); };
        const no = el('button', 'btn ghost small', 'Cancel');
        no.onclick = () => { this.ascendArm = null; sfx('click'); this.render(); };
        row.append(yes, no);
        box.appendChild(row);
        plate.appendChild(box);
      } else plate.appendChild(b);
    }
    // small screens have no roster: this hero's saved builds go on the stage
    const stageChips = this.presetChips(h);
    if (stageChips) stage.appendChild(stageChips);
    this.root.appendChild(stage);

    // side tabs
    const side = el('div', 'side');
    const tabs = el('div', 'tabs');
    for (const [id, label] of [['play', 'Play'], ['talents', 'Talents'], ['gear', 'Gear'], ['kit', 'Kit'], ['rep', 'Rep']]) {
      const b = el('button', this.tab === id ? 'on' : '', label + (id === 'talents' && pts.free > 0 ? `<span class="badge">${pts.free}</span>` : ''));
      b.onclick = () => { sfx('click'); this.tab = id; this.render(); };
      tabs.appendChild(b);
    }
    side.appendChild(tabs);
    const body = el('div', 'tab-body');
    side.appendChild(body);
    side.appendChild(el('div', 'pad-hint', 'Ⓐ select · LB / RB switch tabs · D-pad / stick to move'));
    this.root.appendChild(side);
    if (this.tab === 'play') this.renderPlay(body, h);
    if (this.tab === 'talents') this.renderTalents(body, h);
    if (this.tab === 'gear') this.renderGear(body, h);
    if (this.tab === 'kit') this.renderKit(body, h);
    if (this.tab === 'rep') this.renderRep(body);
    requestAnimationFrame(() => this.resize(innerWidth / innerHeight));
  }

  // ── saved builds ───────────────────────
  setupSig() { return `${this.heroId}|${setupKey(Save.setup(this.heroId))}`; }

  /** A preset's setup, minus anything the hero no longer has (a talent or ability changed by an update). */
  presetSetup(h, p) {
    const s = p.setup, has = (id) => h.abilities.some((a) => a.id === id);
    const talents = {};
    for (const t of h.talents) if (s.talents[t.id] > 0) talents[t.id] = Math.min(t.max, s.talents[t.id]);
    const equip = Object.fromEntries(Object.entries(s.equip).filter(([, id]) => Save.gearTier(h.id, id) >= 0));
    return { talents, start: has(s.start) ? s.start : null, build: s.build.filter(has), equip };
  }
  presetIcon(h, p) {
    const start = this.presetSetup(h, p).start ?? h.start;
    return h.abilities.find((a) => a.id === start)?.icon ?? h.icon;
  }
  presetOn(h, i) {
    const p = Save.preset(h.id, i);
    return !!p && setupKey(this.presetSetup(h, p)) === setupKey(Save.setup(h.id));
  }
  presetIndexes() { return Array.from({ length: PRESET_MAX }, (_, i) => i); }

  /** Switch to hero h (if needed) and put on saved build i. An unsaved setup it replaces can be undone. */
  loadPreset(h, i) {
    const p = Save.preset(h.id, i);
    if (!p) return;
    if (h.id !== this.heroId) this.setHero(h.id);
    if (h.id !== this.heroId) return; // taken by someone in the online lobby
    const old = Save.setup(h.id);
    const saved = this.presetIndexes().some((k) => this.presetOn(h, k));
    const blank = !Object.keys(old.talents).length && !old.build.length && !Object.keys(old.equip).length;
    if (!saved) this.presetUndo = blank ? null : { heroId: h.id, setup: old };
    Save.applySetup(h.id, this.presetSetup(h, p));
    sfx('select');
    this.render();
  }

  /** The hero's saved builds as a row of buttons (null when there are none). */
  presetChips(h) {
    const box = el('div', 'preset-chips');
    for (const i of this.presetIndexes()) {
      const p = Save.preset(h.id, i);
      if (!p) continue;
      const on = this.presetOn(h, i);
      const b = el('button', `preset-chip ${on ? 'on' : ''}`, `<span class="ic">${this.presetIcon(h, p)}</span><span class="pn"></span>`);
      b.dataset.preset = `${h.id}:${i}`;
      b.querySelector('.pn').textContent = p.name; // typed by the player: never as HTML
      b.title = `${p.name}${on ? ' (in use)' : ': load this build'}`;
      b.onclick = () => this.loadPreset(h, i);
      box.appendChild(b);
    }
    return box.childElementCount ? box : null;
  }

  /** A button that asks once more: the first press changes its label, a second within 3 s does it. */
  armButton(cls, label, ask, fn) {
    const b = el('button', cls, label);
    let t = null;
    const off = () => { clearTimeout(t); t = null; b.textContent = label; b.classList.remove('danger'); };
    b.onclick = () => {
      if (t) { off(); fn(); return; }
      sfx('click');
      b.textContent = ask;
      b.classList.add('danger');
      t = setTimeout(off, 3000);
    };
    return b;
  }

  /** Kit tab: the hero's three saved-build slots. */
  renderPresets(body, h) {
    const head = el('div', 'build-head', '<b>💾 Saved builds</b> <span class="bh-icons"><span class="muted">talents, starting ability, build and gear worn</span></span>');
    if (this.presetUndo?.heroId === h.id && this.presetIndexes().some((k) => this.presetOn(h, k))) { // (gone once you change something)
      const u = el('button', 'btn ghost small', '↩ Undo load');
      u.title = 'Go back to the unsaved setup you had before loading a build';
      u.onclick = () => { sfx('click'); Save.applySetup(h.id, this.presetUndo.setup); this.presetUndo = null; this.render(); };
      head.appendChild(u);
    }
    body.appendChild(head);
    const row = el('div', 'preset-slots');
    for (const i of this.presetIndexes()) {
      const p = Save.preset(h.id, i);
      const save = () => { Save.savePreset(h.id, i); this.presetUndo = null; sfx('select'); this.render(); };
      if (!p) {
        const b = el('button', 'preset-slot empty', `<b>+ Save</b><span>as preset ${i + 1}</span>`);
        b.onclick = save;
        row.appendChild(b);
        continue;
      }
      const on = this.presetOn(h, i);
      const box = el('div', `preset-slot ${on ? 'on' : ''}`);
      const top = el('div', 'ps-top', `<span class="ic">${this.presetIcon(h, p)}</span>`);
      const name = document.createElement('input');
      Object.assign(name, { className: 'ps-name', value: p.name, maxLength: PRESET_NAME_MAX, autocomplete: 'off', spellcheck: false, title: 'Rename' });
      name.setAttribute('aria-label', `Name of preset ${i + 1}`);
      name.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') name.blur(); }); // (keys typed here aren't game keys)
      // no re-render while typing (it would drop the focus): patch the buttons that show the name
      name.addEventListener('input', () => {
        Save.renamePreset(h.id, i, name.value);
        for (const c of this.root.querySelectorAll(`[data-preset="${h.id}:${i}"] .pn`)) c.textContent = Save.preset(h.id, i).name;
      });
      name.addEventListener('blur', () => { name.value = Save.preset(h.id, i)?.name ?? ''; });
      top.appendChild(name);
      const btns = el('div', 'ps-btns');
      if (on) btns.appendChild(el('span', 'ps-use', '✓ In use'));
      else {
        const load = el('button', 'btn small', 'Load');
        load.onclick = () => this.loadPreset(h, i);
        const over = this.armButton('btn ghost small', 'Save', 'Replace?', save);
        over.title = 'Replace this preset with your current setup';
        btns.append(load, over);
      }
      const del = this.armButton('btn ghost small ps-del', '✕', 'Delete?', () => { Save.deletePreset(h.id, i); sfx('click'); this.render(); });
      del.title = 'Delete this preset';
      btns.appendChild(del);
      box.append(top, btns);
      row.appendChild(box);
    }
    body.appendChild(row);
  }

  /** "✅ 10/30 · 🧥 16/30": map difficulties cleared and gear pieces found, for a roster card. */
  heroProgress(h) {
    const cleared = MAPS.reduce((n, m) => n + Math.max(0, Save.bestClear(h.id, m.id) + 1), 0);
    const clearMax = MAPS.length * DIFFICULTIES.length;
    const pieces = h.pieces.filter((p) => Save.gearTier(h.id, p.id) >= 0).length;
    return `<div class="hp-prog"><span title="Map difficulties cleared">✅ ${cleared}/${clearMax}</span><span title="Gear pieces found">🧥 ${pieces}/${h.pieces.length}</span></div>`;
  }

  /** Couch co-op: "Add player 2" (a second pad, or the keyboard fallback), then player 2 picks a hero (not P1's). */
  renderP2(body, h) {
    if (this.p2 === h.id) this.p2 = null; // never the same hero twice (one save entry per hero)
    if (connectedPads().length < 2 && !this.p2Keys) { this.p2 = null; this.p2Open = false; return; }
    const row = el('div', 'p2-row');
    if (!this.p2 && !this.p2Open) {
      const b = el('button', 'btn small', '➕ Add player 2');
      b.onclick = () => { sfx('click'); this.p2Open = true; this.render(); };
      row.appendChild(b);
    } else {
      row.appendChild(el('b', '', 'Player 2:'));
      const heroes = el('div', 'p2-heroes');
      for (const hh of HEROES) {
        if (hh.locked || hh.id === h.id) continue;
        const b = el('button', hh.id === this.p2 ? 'sel' : '', hh.icon ?? '👶');
        b.title = `${hh.name} · Level ${Save.hero(hh.id).level}`;
        b.onclick = () => { sfx('select'); this.p2 = hh.id; this.p2Open = false; this.render(); };
        heroes.appendChild(b);
      }
      row.appendChild(heroes);
      const x = el('button', 'btn ghost small', '✖ Solo');
      x.onclick = () => { sfx('click'); this.p2 = null; this.p2Open = false; this.render(); };
      row.appendChild(x);
    }
    body.appendChild(row);
    const p2 = this.p2 && heroById(this.p2);
    body.appendChild(el('div', 'note', p2
      ? `Co-op: ${h.name.split(' ')[0]} + <b>${p2.name}</b> (their own talents, gear and build; rewards go to each hero). Player 2: second controller, or IJKL move · Right Shift jump · O signature · U reroll.`
      : this.p2Open ? 'Pick player 2\'s hero.' : 'A second controller is connected: add a second hero for couch co-op.'));
  }

  /** Online co-op: Host online / Join, then the lobby (code, players with hero + ping, Start / Leave). */
  renderNet(body, h) {
    const box = el('div', 'net-box');
    body.appendChild(box);
    const L = this.lobby;
    const err = (msg) => { if (msg) box.appendChild(el('div', 'net-err', msg)); };
    if (!L) {
      const row = el('div', 'net-row');
      const hostB = el('button', 'btn small', '🌐 Host online');
      hostB.disabled = this.netBusy;
      hostB.onclick = () => { sfx('click'); this.netGo(() => this.netLib().then(({ Lobby }) => Lobby.host({ heroId: this.heroId }))); };
      const joinB = el('button', `btn ghost small ${this.netOpen === 'join' ? 'on' : ''}`, '🔑 Join');
      joinB.disabled = this.netBusy;
      joinB.onclick = () => { sfx('click'); this.netOpen = this.netOpen === 'join' ? null : 'join'; this.netError = null; this.render(); };
      row.append(hostB, joinB);
      if (this.netBusy) row.appendChild(el('span', 'note', 'Connecting…'));
      box.appendChild(row);
      if (this.netOpen === 'join' && !this.netBusy) {
        const jr = el('div', 'net-row');
        const inp = document.createElement('input');
        Object.assign(inp, { className: 'net-code', maxLength: 7, placeholder: 'CODE', autocomplete: 'off', spellcheck: false });
        inp.dataset.nav = '';
        const go = el('button', 'btn small', 'Join');
        go.onclick = () => {
          sfx('click');
          const code = inp.value;
          this.netGo(() => this.netLib().then(({ Lobby }) => Lobby.join(code, { heroId: this.heroId })));
        };
        inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') go.click(); });
        jr.append(inp, go);
        box.appendChild(jr);
        requestAnimationFrame(() => { if (document.activeElement?.tagName !== 'BUTTON') inp.focus(); });
      }
      err(this.netError);
      return true;
    }
    const host = L.role === 'host';
    const status = {
      open: L.players.length > 1 ? 'Ready when you are.' : 'Waiting for friends: send them the code.',
      searching: 'Looking for the host…', connecting: 'Connecting…', joined: 'In the lobby. Waiting for host to pick a map.',
      rejected: L.error === 'full' ? 'That lobby is full (4 players).' : `${heroById(this.heroId)?.name ?? this.heroId} is taken: pick another hero.`,
      hostLeft: 'The host left.', notFound: L.error, started: 'In the lobby. Waiting for the host to pick a map (or to start the next run).', closed: 'Left the lobby.',
    }[L.status] ?? L.status;
    const head = el('div', 'net-head', `<span class="net-label">${host ? 'Hosting' : 'Joined'} · room code</span><span class="net-codeview">${L.code}</span>`);
    box.appendChild(head);
    box.appendChild(el('div', 'note', status));
    const list = el('div', 'net-players');
    for (const p of L.players) {
      const hh = heroById(p.heroId);
      const me = p.id === L.selfId;
      list.appendChild(el('div', `net-player ${me ? 'me' : ''}`, `<span class="np-icon">${hh?.icon ?? '👶'}</span><span class="np-name">${hh?.name ?? p.heroId}${me ? ' <i>(you)</i>' : ''}</span><span class="np-ping"></span>`));
    }
    this.netSig = this.lobbySig(L);
    this.netPings(list);
    if (L.players.length) box.appendChild(list);
    if (L.status === 'rejected' && L.error === 'hero') {
      const row = el('div', 'p2-row');
      const heroes = el('div', 'p2-heroes');
      for (const hh of HEROES) {
        if (hh.locked || L.taken.includes(hh.id)) continue;
        const b = el('button', '', hh.icon ?? '👶');
        b.title = hh.name;
        b.onclick = () => { sfx('select'); this.setHero(hh.id); };
        heroes.appendChild(b);
      }
      row.append(el('b', '', 'Pick:'), heroes);
      box.appendChild(row);
    }
    const row = el('div', 'net-row');
    const leave = el('button', 'btn ghost small', ['hostLeft', 'notFound', 'closed'].includes(L.status) ? '✖ Close' : '✖ Leave');
    leave.onclick = () => { sfx('click'); this.netLeave(); };
    row.appendChild(leave);
    if (host) row.appendChild(el('button', 'btn ghost small', '📋 Copy code')).onclick = () => { sfx('click'); navigator.clipboard?.writeText(L.code).catch(() => {}); };
    box.appendChild(row);
    err(this.netError);
    // host: the map list stays, and a difficulty button starts the online run (with the host's unlocks)
    if (host) box.appendChild(el('div', 'note', L.players.length > 1 ? '▶ Pick a map and difficulty below to start the online run.' : 'Map list below: it starts the online run once a friend has joined.'));
    return host;
  }
  /** What the lobby panel shows, minus pings (those are patched in place so buttons don't get rebuilt every ping). */
  lobbySig(L) { return JSON.stringify([L.status, L.error, L.code, L.taken, L.players.map((p) => [p.id, p.heroId])]); }
  netPings(list = this.root.querySelector('.net-players')) {
    const L = this.lobby;
    if (!L || !list) return;
    L.players.forEach((p, i) => {
      const span = list.children[i]?.querySelector('.np-ping');
      if (!span) return;
      span.textContent = p.host ? 'host' : p.ping == null ? '…' : `${p.ping} ms`;
      span.classList.toggle('bad', p.ping > 150);
    });
  }
  netLib() { return import('../net/lobby.js'); }
  /** Make / join a lobby (fn resolves to a Lobby), keeping the Play tab in step with it. */
  async netGo(fn) {
    this.netBusy = true; this.netError = null; this.render();
    try {
      const L = await fn();
      this.lobby = L;
      this.netSetup = null; // (re)send my setup: it may have changed while connecting
      this.netOpen = null;
      L.onChange(() => {
        if (this.lobby !== L) return;
        if (this.lobbySig(L) === this.netSig) this.netPings(); else this.repaintPlay();
      });
      if (typeof window !== 'undefined') console.log(`[net] ${L.role} · code ${L.code} · id ${L.selfId}`);
      // guest: listen for the host's begin / snapshots from the start (session 3 turns them into a puppet run)
      if (L.role === 'guest') {
        import('../net/guest.js').then(({ NetGuest }) => {
          const mk = () => {
            if (this.lobby !== L || this.netGuest?.t === L.t) return;
            this.netGuest?.close();
            const g = this.netGuest = new NetGuest(L.t);
            g.onBegin = () => { if (this.netGuest === g) this.onNetBegin?.(g); };
          };
          mk();
          L.onChange(mk); // the lobby retried the join on a new transport
        });
      }
    } catch (e) {
      console.warn('[net]', e);
      this.netError = `Couldn't connect: ${e.message ?? e}`;
    } finally { this.netBusy = false; this.render(); }
  }
  netLeave() { const L = this.lobby; this.lobby = null; this.netError = null; this.netGuest?.close(); this.netGuest = null; L?.leave(); this.render(); }
  repaintPlay() { if (this.tab === 'play' && !this.root.classList.contains('hidden')) this.render(); }

  renderPlay(body, h) {
    if (!this.renderNet(body, h)) return;
    const netHost = this.lobby?.role === 'host';
    if (!netHost) this.renderP2(body, h);
    const prof = Save.hero(h.id);
    if (prof.asc > 0) {
      const cur = prof.startAbility && h.abilities.some((a) => a.id === prof.startAbility) ? prof.startAbility : h.start;
      const pick = el('div', 'start-pick', '<div class="note" style="margin:0 0 6px">✦ <b>Starting ability</b> (unlocked by ascending)</div>');
      const row = el('div', 'start-row');
      for (const a of h.abilities.filter((x) => !x.noStart)) { // meter / setup abilities can't open a run
        const inB = prof.build.includes(a.id);
        const b = el('button', `start-ab ${a.id === cur ? 'on' : ''} ${inB ? 'inbuild' : ''}`, a.icon);
        b.title = `${a.name}${inB ? ' (in your build)' : ''} — ${a.desc}`;
        b.onclick = () => { sfx('click'); Save.setStartAbility(h.id, a.id); this.render(); };
        row.appendChild(b);
      }
      pick.appendChild(row);
      pick.appendChild(el('div', 'note', `Starts with <b>${h.abilities.find((a) => a.id === cur).name}</b>.`));
      body.appendChild(pick);
    }
    body.appendChild(el('div', 'note', `Kill a map's final Crime Titan to clear it. Progress is per hero; each map's titans drop pieces of ${h.name.split(' ')[0]}'s set for that map (🗿1: pieces 1–2 · 🗿2: 3–4 · 🗿3: 5). Harder difficulties drop more often: Normal 25% / 35% for piece 5, up to ×3 on Inferno.`));
    for (const m of MAPS) {
      // progress is per hero: each hero clears each map and difficulty on their own
      const locked = m.requires && Save.bestClear(h.id, m.requires) < 0;
      const best = Save.bestClear(h.id, m.id);
      const set = h.sets.find((s) => s.map === m.id);
      const card = el('div', `map-card compact ${locked ? 'locked' : ''}`);
      card.title = `${m.blurb}\nCrime Titans: ${m.titans.map((t) => BOSSES[t.boss].name).join(' · ')}`;
      const pcs = set ? set.pieceList.map((p) => {
        const t = Save.gearTier(h.id, p.id);
        const ti = TITAN_DROPS.findIndex((d) => d.slots.includes(p.slotIndex));
        return `<span class="sd-pc ${t < 0 ? 'missing' : ''}" style="border-color:${t >= 0 ? tierColor(t) : '#444'}" title="${p.name}${t < 0 ? ` — missing (Crime Titan ${ti + 1}: ${Math.round(TITAN_DROPS[ti].chance * 100)}%)` : ` (${TIERS[t].name})`}">${p.icon}</span>`;
      }).join('') : '';
      card.innerHTML = `<div class="mc-top"><h3>${m.name}</h3>${set ? `<span class="mc-set" title="${set.name} set · built around ${set.focusName}">${set.icon} ${set.name}</span>` : ''}</div>
        ${locked ? `<div class="blurb">🔒 Clear ${MAPS.find((x) => x.id === m.requires).name} to unlock</div>` : ''}
        <div class="mc-row"><div class="mc-pcs">${pcs}</div></div>`;
      const diffs = el('div', 'diffs');
      DIFFICULTIES.forEach((d, i) => {
        const ok = !locked && (i === 0 || best >= i - 1);
        const b = el('button', 'diff-btn', `${d.name}${best >= i ? ' <span class="chk">✓</span>' : ''}`);
        b.style.background = d.color;
        b.disabled = !ok;
        const drop = TITAN_DROPS.map((t) => `${Math.round(Math.min(1, t.chance * (d.gear ?? 1)) * 100)}%`).join(' / ');
        b.title = ok ? [`Thugs ×${d.hp} HP, ×${d.dmg} damage · hero XP ×${d.heroXp}`, `Gear drop chance (🗿1 / 🗿2 / 🗿3): ${drop}`, ...(d.rules ?? [])].join('\n') : 'Clear the previous difficulty first';
        b.onclick = () => {
          const L = this.lobby;
          if (netHost && L) {
            // online: the lobby's players join this map (needs a guest)
            if (L.players.length < 2) { sfx('warn'); this.netError = 'Wait for a friend to join (send them the code).'; this.render(); return; }
            sfx('select');
            this.onNetStart?.(L.start(), m.id, i);
            return;
          }
          sfx('select'); this.onPlay(h.id, m.id, i, this.p2);
        };
        diffs.appendChild(b);
      });
      card.querySelector('.mc-row').appendChild(diffs);
      body.appendChild(card);
    }
    this.renderRaids(body, h, netHost);
  }

  /** Raids (game/raid.js): a challenge mode. A difficulty opens once this hero has cleared any map on the one below it. */
  renderRaids(body, h, netHost) {
    for (const m of RAID_MAPS) {
      const cfg = RAID_BOSSES[m.raidBoss ?? 'warden'], boss = BOSSES[cfg.boss];
      const best = Math.max(-1, ...MAPS.map((x) => Save.bestClear(h.id, x.id)));
      const card = el('div', 'map-card compact home-raid');
      card.title = `${m.blurb}\nFarm for ${Math.round(RAID.farm / 60)} minutes, then fight ${boss.name}. No Crime Titans or Contraband.`;
      card.innerHTML = `<div class="mc-top"><h3>${m.icon ?? '⛓️'} Raid: ${m.name}<span>CHALLENGE</span></h3></div>
        <div class="blurb">${m.blurb}</div>
        <div class="blurb">Farm for ${Math.round(RAID.farm / 60)} min, then <b>${boss.name}</b>: ${cfg.card}</div>
        <div class="blurb">Clear it: <b>${MARKER.icon} +${RAID.markers} ${RAID.markers === 1 ? MARKER.one : MARKER.many}</b> and a roll for a gear piece you don't own yet, from any of your sets (${RAID.gearChance.map((c) => `${Math.round(c * 100)}%`).join(' / ')} by difficulty). You have ${markers(Save.markers)}.</div>
        <div class="mc-row"></div>`;
      const diffs = el('div', 'diffs');
      DIFFICULTIES.forEach((d, i) => {
        const ok = i === 0 || best >= i - 1;
        const b = el('button', 'diff-btn', d.name);
        b.style.background = d.color;
        b.disabled = !ok;
        b.title = ok ? `Thugs ×${d.hp} HP, ×${d.dmg} damage · ${fmtBossHp(cfg, i)} · hero XP ×${d.heroXp} · gear roll ${Math.round((RAID.gearChance[i] ?? 1) * 100)}%` : `Clear any map on ${DIFFICULTIES[i - 1].name} first`;
        b.onclick = () => {
          const L = this.lobby;
          if (netHost && L) {
            if (L.players.length < 2) { sfx('warn'); this.netError = 'Wait for a friend to join (send them the code).'; this.render(); return; }
            sfx('select');
            this.onNetStart?.(L.start(), m.id, i);
            return;
          }
          sfx('select'); this.onPlay(h.id, m.id, i, this.p2);
        };
        diffs.appendChild(b);
      });
      card.querySelector('.mc-row').appendChild(diffs);
      body.appendChild(card);
    }
  }

  spentIn(h, tree, belowRow = 99, talents = Save.hero(h.id).talents) {
    let n = 0;
    for (const t of h.talents) if (t.tree === tree && t.row < belowRow) n += talents[t.id] ?? 0;
    return n;
  }

  canLearn(h, t) {
    const prof = Save.hero(h.id);
    const r = prof.talents[t.id] ?? 0;
    return Save.talentPoints(h.id).free > 0 && r < t.max && this.spentIn(h, t.tree) >= t.row * 3;
  }

  canUnlearn(h, t) {
    const prof = Save.hero(h.id);
    const r = prof.talents[t.id] ?? 0;
    if (r <= 0) return false;
    const after = { ...prof.talents, [t.id]: r - 1 };
    return h.talents.every((o) => o.tree !== t.tree || !(after[o.id] > 0) || this.spentIn(h, o.tree, o.row, after) >= o.row * 3);
  }

  renderTalents(body, h) {
    const prof = Save.hero(h.id);
    const pts = Save.talentPoints(h.id);
    const head = el('div', 'tree-head', `<div class="pts">${pts.free} point${pts.free === 1 ? '' : 's'} free <span class="note">(${pts.spent}/${pts.total} spent)</span></div>`);
    const reset = el('button', 'btn ghost small', 'Respec');
    reset.onclick = () => { Save.resetTalents(h.id); this.selTalent = null; sfx('click'); this.render(); };
    head.appendChild(reset);
    body.appendChild(head);
    const trees = el('div', 'trees');
    for (const tr of h.trees) {
      const box = el('div', 'tree', `<h4 style="color:${tr.color}">${tr.icon} ${tr.name}<small>${this.spentIn(h, tr.id)} pts</small></h4>`);
      const grid = el('div', 'tgrid');
      for (const t of h.talents.filter((x) => x.tree === tr.id)) {
        const r = prof.talents[t.id] ?? 0;
        const unlocked = this.spentIn(h, t.tree) >= t.row * 3;
        const cls = ['talent', t.capstone ? 'cap' : '', r >= t.max ? 'max' : r > 0 ? 'some' : unlocked ? 'avail' : 'locked'].join(' ');
        const b = el('button', cls, `${t.icon}<span class="rk">${r}/${t.max}</span>${t.pair ? `<span class="pr">${h.abilities.find((a) => a.id === t.pair)?.icon ?? '🔗'}</span>` : ''}`);
        b.style.gridRow = t.row + 1;
        b.style.gridColumn = t.col + 1;
        b.dataset.talent = t.id;
        if (this.selTalent === t.id) b.classList.add('sel');
        // controller: moving onto a talent shows it (A learns a rank, B unlearns one)
        b.addEventListener('padfocus', () => this.selectTalent(h, t.id));
        b.onclick = () => {
          sfx('click');
          if (this.selTalent === t.id && this.canLearn(h, t)) Save.setTalent(h.id, t.id, r + 1);
          this.selTalent = t.id;
          this.render();
        };
        b.oncontextmenu = (e) => {
          e.preventDefault();
          if (this.canUnlearn(h, t)) Save.setTalent(h.id, t.id, r - 1);
          this.selTalent = t.id;
          this.render();
        };
        grid.appendChild(b);
      }
      box.appendChild(grid);
      trees.appendChild(box);
    }
    body.appendChild(trees);
    const info = el('div', 'talent-info');
    this.talentInfo = info;
    this.fillTalentInfo(info, h);
    body.appendChild(info);
  }

  /** Select a talent without re-rendering (keeps controller focus where it is). */
  selectTalent(h, id) {
    if (this.selTalent === id) return;
    this.selTalent = id;
    for (const b of this.root.querySelectorAll('.talent')) b.classList.toggle('sel', b.dataset.talent === id);
    if (this.talentInfo) this.fillTalentInfo(this.talentInfo, h);
  }

  fillTalentInfo(info, h) {
    const prof = Save.hero(h.id);
    info.innerHTML = '';
    const t = h.talents.find((x) => x.id === this.selTalent);
    if (t) {
      const r = prof.talents[t.id] ?? 0;
      const tr = h.trees.find((x) => x.id === t.tree);
      const pair = t.pair && h.abilities.find((a) => a.id === t.pair);
      info.innerHTML = `<b>${t.icon} ${t.name}</b> <span class="muted">${tr.name} · row ${t.row + 1}${t.row ? ` (needs ${t.row * 3} pts in branch)` : ''} · rank ${r}/${t.max}</span>
        ${pair ? `<div class="pair-tag">🔗 Pairs with ${pair.icon} ${pair.name} — only works in runs where you have it</div>` : ''}
        <div style="margin:4px 0">${t.desc(Math.max(1, r))}</div>${r < t.max && r > 0 ? `<div class="muted">Next rank: ${t.desc(r + 1)}</div>` : ''}`;
      const row = el('div', 'row');
      row.style.justifyContent = 'flex-start';
      row.style.marginTop = '6px';
      const add = el('button', 'btn small', '+ Learn');
      add.disabled = !this.canLearn(h, t);
      add.onclick = () => { Save.setTalent(h.id, t.id, r + 1); sfx('select'); this.render(); };
      const sub = el('button', 'btn ghost small', '− Unlearn');
      sub.disabled = !this.canUnlearn(h, t);
      sub.onclick = () => { Save.setTalent(h.id, t.id, r - 1); sfx('click'); this.render(); };
      row.append(add, sub);
      info.appendChild(row);
    } else {
      info.innerHTML = `<span class="muted">Tap a talent to read it, tap again to learn a rank (right-click to unlearn). Controller: move onto a talent to read it, A learns, B unlearns. You earn a point every hero level. Deeper rows need 3 points per row in that branch. Rows 6–8 are <b>pairing</b> talents (🔗): they make one ability set off another, so they only work when you take both in a run.</span>`;
    }
  }

  renderGear(body, h) {
    const prof = Save.hero(h.id);
    const tierOf = (id) => Save.gearTier(h.id, id);
    const worn = GEAR_SLOTS.map((slot) => Save.equipped(h.id, slot));
    const sets = wornSets(h.sets, worn.filter(Boolean), tierOf);
    body.appendChild(el('div', 'note', `Crime Titans drop each map's set. Wear 2 / 3 / 5 pieces of a set for its bonuses (mix 2 + 3). Ascending gives <b>upgrade tokens</b>.`));
    // worn row + active bonuses
    const top = el('div', 'gear-top');
    top.innerHTML = `<div class="gear-worn">${GEAR_SLOTS.map((slot, i) => {
      const p = worn[i] && h.pieces.find((x) => x.id === worn[i]);
      return `<div class="gw ${p ? '' : 'empty'}" title="${slot}${p ? `: ${p.name}` : ' (empty)'}" style="border-color:${p ? tierColor(tierOf(p.id)) : '#444'}">${p ? p.icon : SLOT_ICON[slot]}<small>${slot}</small></div>`;
    }).join('')}<div class="tokens" title="Gear upgrade tokens (from ascending)">✦ ${prof.tokens} token${prof.tokens === 1 ? '' : 's'}</div></div>
      <div class="gear-bonuses">${sets.length ? sets.map((w) => `<div class="gb"><b>${w.set.icon} ${w.set.name}</b> <span class="muted">${w.count}/5 · ×${w.k.toFixed(2)}</span>${[2, 3, 5].map((n) => `<div class="gbl ${w.active.includes(n) ? 'on' : ''}" title="${w.set.bonus[n].desc(w.k).replace(/"/g, '&quot;')}">(${n}) ${w.set.bonus[n].desc(w.k)}</div>`).join('')}</div>`).join('') : '<div class="muted">No set pieces worn.</div>'}</div>`;
    body.appendChild(top);
    // grid: sets × slots
    const grid = el('div', 'gear-grid');
    grid.appendChild(el('div', 'gg-corner', ''));
    for (const slot of GEAR_SLOTS) grid.appendChild(el('div', 'gg-col', `${SLOT_ICON[slot]}<small>${slot}</small>`));
    for (const set of h.sets) {
      const map = MAPS.find((m) => m.id === set.map);
      const n = set.pieceList.filter((p) => tierOf(p.id) >= 0).length;
      const lab = el('button', `gg-set ${this.selPiece === set.id ? 'sel' : ''}`, `<span class="ic">${set.icon}</span><span><b>${set.name}</b><small>${map?.name ?? ''} · ${n}/5</small></span>`);
      lab.onclick = () => { sfx('click'); this.selPiece = set.id; this.render(); };
      lab.dataset.sel = set.id;
      lab.addEventListener('padfocus', () => this.selectPiece(h, set.id));
      grid.appendChild(lab);
      for (const p of set.pieceList) {
        const t = tierOf(p.id);
        const on = worn.includes(p.id);
        const b = el('button', `gg-pc ${t < 0 ? 'locked' : ''} ${on ? 'worn' : ''} ${this.selPiece === p.id ? 'sel' : ''}`, `${t < 0 ? '🔒' : p.icon}${t >= 0 ? `<i style="background:${tierColor(t)}"></i>` : ''}`);
        b.style.borderColor = t >= 0 ? tierColor(t) : '';
        b.title = `${p.name}${t >= 0 ? ` (${TIERS[t].name})` : ' — not found yet'}`;
        b.dataset.piece = p.id;
        b.dataset.sel = p.id;
        // second tap (or A on a focused piece) wears it; B takes it off
        b.onclick = () => {
          if (this.selPiece === p.id && t >= 0 && !on) { sfx('select'); Save.equip(h.id, p.slot, p.id); } else sfx('click');
          this.selPiece = p.id;
          this.render();
        };
        b.addEventListener('padfocus', () => this.selectPiece(h, p.id));
        grid.appendChild(b);
      }
    }
    body.appendChild(grid);
    // details for the selected piece or set
    const info = el('div', 'talent-info gear-info');
    this.gearInfo = info;
    this.fillGearInfo(info, h);
    body.appendChild(info);
  }

  /** Select a gear piece / set without re-rendering (keeps controller focus). */
  selectPiece(h, id) {
    if (this.selPiece === id) return;
    this.selPiece = id;
    for (const b of this.root.querySelectorAll('.gear-grid [data-sel]')) b.classList.toggle('sel', b.dataset.sel === id);
    if (this.gearInfo) this.fillGearInfo(this.gearInfo, h);
  }

  fillGearInfo(info, h) {
    const prof = Save.hero(h.id);
    const tierOf = (id) => Save.gearTier(h.id, id);
    const worn = GEAR_SLOTS.map((slot) => Save.equipped(h.id, slot));
    const piece = h.pieces.find((p) => p.id === this.selPiece);
    const setSel = piece?.set ?? h.sets.find((s) => s.id === this.selPiece);
    if (setSel) {
      const map = MAPS.find((m) => m.id === setSel.map);
      let html = '';
      if (piece) {
        const t = tierOf(piece.id);
        const drop = TITAN_DROPS.findIndex((d) => d.slots.includes(piece.slotIndex));
        html += `<b style="color:${t >= 0 ? tierColor(t) : 'inherit'}">${piece.icon} ${piece.name}</b> <span class="muted">${piece.slot}${t >= 0 ? ` · ${TIERS[t].name}` : ''}</span>
          <div style="margin:4px 0">${t >= 0 ? pieceEffect(piece, t).desc : `<span class="muted">Not found yet. Drops from ${map?.name ?? 'its map'}'s Crime Titan #${drop + 1} (${Math.round(TITAN_DROPS[drop].chance * 100)}% per kill while missing).</span>`}</div>
          ${t >= 0 && t < 4 ? `<div class="muted">Next (${TIERS[t + 1].name}): ${pieceEffect(piece, t + 1).desc}</div>` : ''}`;
      }
      html += `<div class="gear-setinfo"><b>${setSel.icon} ${setSel.name}</b> <span class="muted">· ${map?.name ?? ''} · built around ${setSel.focusName}</span>${[2, 3, 5].map((n) => `<div class="gbl">(${n}) ${setSel.bonus?.[n]?.desc(1) ?? ''}</div>`).join('')}<div class="muted" style="font-size:11px">Bonus numbers grow up to ×2 with the rarity of the pieces you wear.</div></div>`;
      info.innerHTML = html;
      if (piece && tierOf(piece.id) >= 0) {
        const t = tierOf(piece.id);
        const on = worn.includes(piece.id);
        const row = el('div', 'row');
        row.style.justifyContent = 'flex-start';
        row.style.marginTop = '6px';
        const wear = el('button', `btn small ${on ? 'ghost' : ''}`, on ? 'Take off' : 'Wear');
        wear.onclick = () => { sfx('select'); Save.equip(h.id, piece.slot, on ? null : piece.id); this.render(); };
        const up = el('button', 'btn small', t >= 4 ? 'Legendary' : `Upgrade → ${TIERS[t + 1].name} (✦1)`);
        up.disabled = t >= 4 || prof.tokens <= 0;
        up.title = prof.tokens <= 0 ? 'Ascend to earn upgrade tokens' : '';
        up.onclick = () => { if (Save.upgradeGear(h.id, piece.id)) { sfx('levelup'); this.render(); } };
        row.append(wear, up);
        info.appendChild(row);
      }
    } else {
      info.innerHTML = '<span class="muted">Tap a piece (or a set name) to read it, tap again to wear it. Controller: move onto a piece to read it, A wears it, B takes it off.</span>';
    }
  }

  /** Controller B in the hideout: unlearn the focused talent / take off the focused piece. */
  back() {
    const h = heroById(this.heroId);
    const a = document.activeElement;
    if (this.ascendArm) { this.ascendArm = null; sfx('click'); this.render(); return; }
    if (a?.dataset?.talent) {
      const t = h.talents.find((x) => x.id === a.dataset.talent);
      if (t && this.canUnlearn(h, t)) { Save.setTalent(h.id, t.id, (Save.hero(h.id).talents[t.id] ?? 0) - 1); sfx('click'); this.selTalent = t.id; this.render(); }
    } else if (a?.dataset?.piece) {
      const p = h.pieces.find((x) => x.id === a.dataset.piece);
      if (p && Save.equipped(h.id, p.slot) === p.id) { Save.equip(h.id, p.slot, null); sfx('click'); this.selPiece = p.id; this.render(); }
    }
  }

  /** Run logs kept in this browser: count, size, export, clear (two-step). */
  renderRunLogs(body) {
    const n = storedRuns().length, kb = runsSize() / 1024;
    const size = kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${Math.round(kb)} KB`;
    const box = el('div', 'runlogs', `<span title="Run logs kept in this browser for balancing (the newest 40). Browsers allow about 5 MB.">📊 <b>Run logs</b> <span class="muted">${n} · ${size} / ~5 MB</span></span>`);
    const exp = el('button', 'btn small', 'Export');
    exp.disabled = !n;
    exp.onclick = () => { sfx('click'); exportRuns(); };
    const clr = el('button', `btn ghost small ${this.clearArm ? 'danger' : ''}`, this.clearArm ? 'Really clear?' : 'Clear');
    clr.disabled = !n;
    clr.onclick = () => {
      sfx('click');
      if (this.clearArm) { clearRuns(); this.clearArm = false; } else { this.clearArm = true; setTimeout(() => { if (this.clearArm) { this.clearArm = false; this.render(); } }, 4000); }
      this.render();
    };
    box.append(exp, clr);
    body.appendChild(box);
  }

  renderRep(body) {
    this.renderRunLogs(body);
    const note = el('div', 'note', `<b style="color:var(--gold);font-size:15px">🤝 ${Save.rep} Rep</b> · shared by your whole crew, earned by every run.`);
    note.title = 'More for time survived, bosses, Crime Titans, clears and harder difficulties.';
    body.appendChild(note);
    let group = null;
    for (const u of ACCOUNT_UPGRADES) {
      if (u.group !== group) {
        group = u.group;
        body.appendChild(el('h3', 'rep-group', group === 'Pet' ? '🐾 Companion' : group === 'Heroes' ? '⭐ The Family' : '📈 Run Boosts'));
      }
      const lvl = Save.acct(u.id);
      const maxed = lvl >= u.max;
      const locked = u.requires && !Save.acct(u.requires);
      const unlimited = !Number.isFinite(u.max);
      const cost = maxed ? 0 : u.cost(lvl);
      const row = el('div', `rep-row ${locked ? 'locked' : ''}`);
      const pips = unlimited ? `<div class="pips-n">Rank ${lvl}</div>` : u.max > 1 ? `<div class="pips">${Array.from({ length: u.max }, (_, i) => `<i class="${i < lvl ? 'on' : ''}"></i>`).join('')}</div>` : '';
      row.innerHTML = `<div class="ic">${u.icon}</div><div class="tx"><b>${u.name}</b>${pips}
        <div class="ds">${lvl > 0 ? (u.max > 1 ? `Now: ${u.desc(lvl)}` : u.desc(lvl)) : u.desc(u.max > 1 ? 1 : 0)}</div>${u.note ? `<div class="ds nx">${u.note}</div>` : ''}
        ${!maxed && lvl > 0 ? `<div class="ds nx">Next: ${u.desc(lvl + 1)}</div>` : ''}
        ${locked ? '<div class="ds nx">Adopt Biscuit first</div>' : ''}</div>`;
      const b = el('button', 'btn small', maxed ? 'MAX' : `${cost} 🤝`);
      b.disabled = maxed || locked || Save.rep < cost;
      b.onclick = () => {
        if (Save.buyAcct(u)) { sfx('levelup'); this.render(); }
      };
      row.appendChild(b);
      body.appendChild(row);
    }
  }

  renderKit(body, h) {
    const prof = Save.hero(h.id);
    const sid = prof.asc > 0 && prof.startAbility ? prof.startAbility : h.start;
    // pairs may name an ability by id or by its display name (or the signature move)
    const ab = (id) => h.abilities.find((a) => a.id === id || a.name === id) ?? (h.signature && (h.signature.id === id || h.signature.name === id) ? h.signature : null);
    const worn = GEAR_SLOTS.map((slot) => Save.equipped(h.id, slot)).filter(Boolean);
    const setsOn = wornSets(h.sets, worn, (id) => Save.gearTier(h.id, id));
    const fits = Object.fromEntries(h.abilities.map((a) => [a.id, abilityFit(h, a.id, prof.talents, worn, setsOn)]));
    const build = prof.build;

    this.renderPresets(body, h);

    // ── build planner: abilities on top, what feeds each, ★ start / + build / − ──
    const head = el('div', 'build-head', `<b>🛠 Build</b> <span class="bh-icons">${build.map((id) => `<span class="${id === sid ? 'star' : ''}" title="${ab(id)?.name ?? ''}">${ab(id)?.icon ?? ''}</span>`).join('') || '<span class="muted">plan up to 5 abilities: they glow when a run offers them</span>'}</span><span class="muted">${build.length}/${BUILD_MAX}</span>`);
    const reset = el('button', 'btn ghost small', 'Reset');
    reset.disabled = !build.length;
    reset.onclick = () => { sfx('click'); Save.clearBuild(h.id); this.render(); };
    head.appendChild(reset);
    body.appendChild(head);
    const rows = el('div', 'kit-rows');
    rows.appendChild(el('div', 'kr kr-legend', '<span>Ability</span><span title="Learned talents that feed it / talents that could">🎓</span><span title="Essential talents: one ability sets off another">⚡</span><span title="Worn gear pieces and active set bonuses that feed it">🧥</span><span></span><span></span>'));
    const info = el('div', 'talent-info ab-info');
    const show = (a) => {
      this.selAbility = a.id;
      rows.querySelectorAll('.kr[data-id]').forEach((r) => r.classList.toggle('sel', r.dataset.id === a.id));
      info.innerHTML = this.kitAbilityInfo(h, a, fits[a.id], prof);
    };
    for (const a of h.abilities) {
      const f = fits[a.id];
      const inB = build.includes(a.id), isStart = a.id === sid;
      const row = el('div', `kr ${inB ? 'in' : ''}`);
      row.dataset.id = a.id;
      const name = el('button', 'kr-name', `<span class="ic">${a.icon}</span><span>${a.name}</span>${isStart ? '<i title="Starting ability">★</i>' : ''}`);
      name.onclick = () => { sfx('click'); show(a); };
      name.addEventListener('padfocus', () => show(a));
      const ess = f.essential.length
        ? f.essential.map((e) => `<span class="${e.learned ? 'on' : ''}" title="${e.t.name}: ${ab(e.from)?.name} sets off ${ab(e.to)?.name}${e.learned ? '' : ' (not learned)'}">${ab(e.partner)?.icon ?? ''}</span>`).join('')
        : '<span class="muted">·</span>';
      const gearN = f.gear.reduce((n, g) => n + (g.kind === 'pieces' ? g.n : 1), 0);
      row.append(name,
        el('span', `kr-n ${f.learned.length ? 'on' : ''}`, `${f.learned.length}/${f.talents.length}`),
        el('span', 'kr-ess', ess),
        el('span', `kr-n ${gearN ? 'on' : ''}`, `${gearN || '·'}`));
      const star = el('button', `kr-btn ${isStart ? 'on' : ''}`, '★');
      star.disabled = prof.asc <= 0 || a.noStart || isStart;
      star.title = a.noStart ? "Can't open a run" : prof.asc <= 0 ? 'Ascend once to pick your starting ability' : isStart ? 'Starting ability' : 'Make it your starting ability';
      star.onclick = () => { sfx('select'); Save.setStartAbility(h.id, a.id); if (!Save.hero(h.id).build.includes(a.id)) Save.toggleBuild(h.id, a.id, true); this.selAbility = a.id; this.render(); };
      const tog = el('button', `kr-btn ${inB ? 'rm' : 'add'}`, inB ? '−' : '+');
      tog.disabled = !inB && build.length >= BUILD_MAX;
      tog.title = inB ? 'Remove from build' : build.length >= BUILD_MAX ? 'Build is full (5)' : 'Add to build';
      tog.onclick = () => { sfx('click'); Save.toggleBuild(h.id, a.id); this.selAbility = a.id; this.render(); };
      row.append(star, tog);
      rows.appendChild(row);
    }
    body.appendChild(rows);
    body.appendChild(info);
    show(h.abilities.find((a) => a.id === this.selAbility) ?? ab(sid) ?? h.abilities[0]);

    // ── hero overview (collapsed so the planner stays on one screen) ──
    const o = h.overview ?? {};
    const res = h.resource, sig = h.signature;
    const ov = el('details', 'kit-ov');
    ov.innerHTML = `<summary><b>${h.icon} ${h.title}</b>${o.tagline ? ` <span class="muted">— ${o.tagline}</span>` : ''}</summary>
      ${h.levelStat ? `<p><b>Every run level:</b> +3 max HP, +1% damage, +1 luck and <b>${h.levelStat.text}</b> (${h.name.split(' ')[0]}'s own).</p>` : ''}
      ${o.playstyle ? `<p>${o.playstyle}</p>` : `<p>${h.blurb}</p>`}
      ${res ? `<div class="kv-box"><b>${res.icon} ${res.name} (meter under your HP)</b><p>${o.meter ?? res.desc ?? ''}</p></div>` : ''}
      ${sig ? `<div class="kv-box sig"><b>${sig.icon} Signature: ${sig.name}</b><p>${sig.desc}</p><p class="muted">Auto by default · Manual in the pause menu: Ⓨ / F / ★.</p></div>` : ''}
      ${o.tips?.length ? `<b>💡 Tips</b><ul>${o.tips.map((t) => `<li>${t}</li>`).join('')}</ul>` : ''}
      ${o.pairs?.length ? `<b>🔗 Good pairs</b>${o.pairs.map((p) => `<div class="kv-pair"><span>${ab(p.a)?.icon ?? ''}${ab(p.b)?.icon ?? ''}</span><span><b>${ab(p.a)?.name ?? p.a} + ${ab(p.b)?.name ?? p.b}</b> — ${p.why}</span></div>`).join('')}` : ''}`;
    body.appendChild(ov);
  }

  /** Detail box for one ability in the Kit planner: what it does and what feeds it. */
  kitAbilityInfo(h, a, f, prof) {
    const name = (id) => h.abilities.find((x) => x.id === id)?.name ?? id;
    const icon = (id) => h.abilities.find((x) => x.id === id)?.icon ?? '';
    const ess = f.essential.map((e) => `<div class="kf ${e.learned ? 'on' : ''}">⚡ <b>Essential:</b> ${icon(e.from)} ${name(e.from)} sets off ${icon(e.to)} ${name(e.to)} <span class="muted">(${e.t.icon} ${e.t.name}${e.learned ? '' : ', not learned'})</span></div>`).join('');
    const essIds = new Set(f.essential.map((e) => e.t.id));
    const tal = f.talents.filter((x) => !essIds.has(x.t.id)).map((x) => {
      const r = prof.talents[x.t.id] ?? 0;
      return `<span class="kt ${r ? 'on' : ''}" title="${String(x.t.desc(Math.max(1, r))).replace(/<[^>]+>/g, '').replace(/"/g, '&quot;')}">${x.t.icon} ${x.t.name} ${r}/${x.t.max}</span>`;
    }).join('');
    const gear = f.gear.map((g) => (g.kind === 'pieces'
      ? `<span class="kt on">${g.set.icon} ${g.n} ${g.set.name} piece${g.n > 1 ? 's' : ''}</span>`
      : `<span class="kt on" title="${String(g.set.bonus[g.n].desc(1)).replace(/"/g, '&quot;')}">${g.set.icon} ${g.set.name} (${g.n})</span>`)).join('');
    return `<b>${a.icon} ${a.name}</b> <span class="muted">${a.tags.join(' · ')}</span><div style="margin:3px 0">${a.desc}</div>
      ${ess}${tal ? `<div class="kf-row"><span class="muted">Talents:</span> ${tal}</div>` : ''}
      <div class="kf-row"><span class="muted">Gear:</span> ${gear || '<span class="muted">nothing worn feeds it</span>'}</div>`;
  }
}
