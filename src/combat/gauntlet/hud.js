import { STANCES, ARCHETYPES, TACTICAL, ABILITIES, GUNS } from '../game/data.js';
import { BINDINGS } from './input.js';
import { rosterEntry } from '../game/foe-roster.mjs';

/**
 * Ported from jrmoyler/combat-dynamics@3e82488 (src/game/Hud.js). Character Forge
 * changes: Cinder Ring copy, foes named by their Aetherion roster body, a link back
 * to the duel instead of the FX lab.
 *
 * Gauntlet HUD (DOM). Reads the controller's `hud()` snapshot every frame and
 * its notifications as they arrive; owns the tactical-planning interaction
 * (hover a foe, pick an action, queue it, execute). It never touches the
 * host or UCSM: planning goes through the controller's public methods.
 */
const $ = (s, r = document) => r.querySelector(s);
const h = (tag, cls = '', html = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };
const pct = (a, b) => `${Math.max(0, Math.min(100, (a / (b || 1)) * 100)).toFixed(1)}%`;
const title = (s) => s.replace(/-/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase());
const ACTION_KEYS = Object.keys(TACTICAL.actions);

export class Hud {
  constructor(root, { onExit } = {}) {
    this.root = root;
    this.onExit = onExit;
    this.floats = [];
    this.bars = new Map();
    this.action = 'strike';
    this.hover = null;
    this.mouse = [innerWidth / 2, innerHeight / 2];
    this._build();
    // [combat-dynamics] the HUD lives inside the viewport, so cursor coordinates are viewport-local
    addEventListener('mousemove', (e) => { const r = this.root.getBoundingClientRect(); this.mouse = [e.clientX - r.left, e.clientY - r.top]; });
    addEventListener('keydown', (e) => this._key(e));
    root.addEventListener('mousedown', (e) => this._click(e));
  }

  _build() {
    const r = this.root;
    r.innerHTML = `
      <div class="ah-top">
        <div class="ah-wave"><b id="ahWave">Wave 1</b><span id="ahFoes"></span></div>
        <div class="ah-charges" title="Tactical focus charges (T)"><span>Focus</span><i></i><i></i><i></i></div>
        <div class="ah-score"><b id="ahScore">0</b><span id="ahKills">0 kills</span></div>
      </div>
      <div class="ah-style"><b id="ahRank">D</b><span id="ahRankLabel">Dull</span><div class="ah-stylebar"><i id="ahStyle"></i></div><div id="ahCombo" class="ah-combo"></div></div>
      <div class="ah-vitals">
        <div class="ah-stance" id="ahStance">Mid stance</div>
        <div class="ah-bar hp"><i class="sh" id="ahShield"></i><i class="fill" id="ahHp"></i><span id="ahHpTxt"></span></div>
        <div class="ah-bar ki"><i class="fill" id="ahKi"></i><span>Ki</span><em id="ahPulse">R</em></div>
        <div class="ah-bar en"><i class="fill" id="ahEn"></i><span>Energy</span></div>
      </div>
      <div class="ah-arms">
        <div class="ah-weapon"><span id="ahMode">Vow blade</span><b id="ahAmmo"></b><i id="ahReload"></i></div>
        <div class="ah-abilities" id="ahAbilities"></div>
      </div>
      <div class="ah-cross" id="ahCross"><i></i><i></i><i></i><i></i></div>
      <div class="ah-blade" id="ahBlade"><span>Blade mode · swipe the mouse to angle · LMB cuts</span></div>
      <div class="ah-prompt" id="ahPrompt"></div>
      <div class="ah-banner" id="ahBanner"></div>
      <div class="ah-callouts" id="ahCallouts"></div>
      <div class="ah-floats" id="ahFloats"></div>
      <div class="ah-tactical" id="ahTac">
        <div class="ah-tac-panel">
          <h3>Tactical focus <small>time is stopped</small></h3>
          <div class="ah-tac-actions" id="ahTacActions"></div>
          <div class="ah-tac-plan" id="ahTacPlan"></div>
          <p class="ah-tac-hint">Hover a foe · <kbd>1</kbd>–<kbd>4</kbd> pick an action · <kbd>LMB</kbd> queue · <kbd>C</kbd> channel element · <kbd>Backspace</kbd> undo · <kbd>Enter</kbd>/<kbd>T</kbd> execute · <kbd>Esc</kbd> cancel</p>
        </div>
        <div class="ah-tac-card" id="ahTacCard"></div>
      </div>
      <div class="ah-screen" id="ahScreen"></div>`;
    const ab = $('#ahAbilities', r);
    for (const A of ABILITIES) ab.append(h('div', 'ah-ab', `<kbd>${A.key}</kbd><b>${A.label}</b><small>${A.energy}</small><i></i>`));
    this.el = Object.fromEntries([...r.querySelectorAll('[id]')].map((e) => [e.id, e]));
    this.abEls = [...ab.children];
    this.pips = [...r.querySelectorAll('.ah-charges i')];
  }

  bind(view) {
    this.view = view; this.game = view.game;
    for (const b of this.bars.values()) b.el.remove();
    this.bars.clear();
    for (const f of this.floats) f.el.remove();
    this.floats = [];
    this.root.classList.add('on');
    this.screen('start');
  }

  unbind() { this.root.classList.remove('on'); this.view = null; this.game = null; }

  lock() { this.hover = null; }

  /* ---------------- screens ---------------- */

  screen(kind) {
    const s = this.el.ahScreen;
    this.screenKind = kind;
    if (!kind) { s.className = 'ah-screen'; s.innerHTML = ''; return; }
    const g = this.game;
    const controls = BINDINGS.map(([k, v]) => `<li><kbd>${k}</kbd><span>${v}</span></li>`).join('');
    if (kind === 'start' || kind === 'pause') {
      s.innerHTML = `<div class="ah-sheet"><p class="kicker">AETHERION / THE CINDER RING</p><h1>${kind === 'start' ? 'The Gauntlet' : 'Paused'}</h1>
        <p class="lead">Blade, four firearms and an energy kit against waves of Aetherion fighters and guardians. Every blow is swept at 30 Hz and committed once by UCSM; the plinths give real high ground.</p>
        <ul class="ah-keys">${controls}</ul>
        <div class="ah-tips"><b>How it plays</b><span>Strings: L L L L · L H launcher · L L H wheel · H H · sprint + L lunge · air L L, air H plunge.</span><span>Hits drain foe ki. At zero they are <em>Broken</em>: press E to obliterate (health orbs), or cut them in blade mode and press E to seize the core (full heal).</span><span>Press R just after a string ends to recover spent ki (gold ring = perfect). Dodge into an attack for slowed time. Red glints cannot be blocked: dodge.</span><span>Soak foes with Deluge, then Tempest: water + storm conducts. T pauses everything for planned strikes with crit odds.</span></div>
        <div class="row"><button class="primary" id="ahGo">${kind === 'start' ? 'Fight' : 'Resume'}</button><button id="ahLab">Back to the duel</button></div></div>`;
    } else if (kind === 'dead') {
      s.innerHTML = `<div class="ah-sheet small"><h1>Defeated</h1><p class="lead">Wave ${g.wave.index + 1} · ${g.kills} kills · ${g.score} points · best combo ${g.combo.best}</p><div class="row"><button class="primary" id="ahGo">Fight again</button><button id="ahLab">Back to the duel</button></div></div>`;
    }
    s.className = 'ah-screen on';
    $('#ahGo', s).onclick = (e) => { e.stopPropagation(); this.view.audio?.unlock(); if (this.view.audio) this.view.audio.enabled = true; if (kind === 'dead') { this.view.start(); this.screen(null); } else this.screen(null); this.view.paused = false; this.view.input.dom.requestPointerLock?.(); };
    $('#ahLab', s).onclick = (e) => { e.stopPropagation(); this.onExit?.(); };
    this.view.paused = true;
  }

  /* ---------------- input owned by the HUD ---------------- */

  _key(e) {
    const g = this.game;
    if (!g || !this.view?.active) return;
    const k = e.key.toLowerCase();
    const T_ = g.tactical;
    if (T_.planning) {
      e.preventDefault();
      if (['1', '2', '3', '4'].includes(k)) this.action = ACTION_KEYS[+k - 1];
      else if (k === 'c') g.cycleChannel();
      else if (k === 'backspace') g.undoPlan();
      else if (k === 'enter' || k === 't') { g.executeTactical(); this.view.input.edges.clear(); this.view.input.dom.requestPointerLock?.(); }
      else if (k === 'escape') { g.cancelTactical(); this.view.input.edges.clear(); this.view.input.dom.requestPointerLock?.(); }
      return;
    }
    if (this.screenKind) { if (k === 'enter') $('#ahGo', this.el.ahScreen)?.click(); return; }
    if (k === 't' && g.state === 'play') { if (!g.enterTactical()) this.callout(g.tactical.charges < 1 ? 'No focus charge' : 'Nothing to plan', 'warn'); this.view.input.edges.clear(); }
  }

  _click(e) {
    const g = this.game;
    if (!g?.tactical.planning || e.button !== 0) return;
    e.stopPropagation();
    if (this.hover) { if (!g.planAction(this.action, this.hover)) this.callout('No charge left for that', 'warn'); }
  }

  /** Pointer lock was released (Esc) while fighting: pause. */
  pointerLost() {
    const g = this.game;
    if (!g || !this.view?.active || this.screenKind || g.tactical.planning || g.state !== 'play') return;
    this.screen('pause');
  }

  /* ---------------- notifications ---------------- */

  callout(text, cls = '') {
    const c = h('div', `ah-call ${cls}`, text);
    this.el.ahCallouts.prepend(c);
    setTimeout(() => c.classList.add('out'), 1400);
    setTimeout(() => c.remove(), 1900);
    while (this.el.ahCallouts.children.length > 5) this.el.ahCallouts.lastChild.remove();
  }

  banner(big, small = '') {
    const b = this.el.ahBanner;
    b.innerHTML = `<b>${big}</b>${small ? `<span>${small}</span>` : ''}`;
    b.classList.remove('show'); void b.offsetWidth; b.classList.add('show');
  }

  float(text, pos, cls = '', life = 0.9) {
    const el = h('div', `ah-float ${cls}`, text);
    this.el.ahFloats.append(el);
    this.floats.push({ el, pos: [...pos], t: 0, life, dx: (Math.random() - 0.5) * 30 });
  }

  event(ev) {
    const g = this.game;
    switch (ev.kind) {
      case 'damage': {
        if (ev.amount <= 0 && ev.resolution === 'hit') break;
        const toPlayer = ev.targetId === 'player';
        const cls = toPlayer ? 'hurt' : ev.crit ? 'crit' : ev.killed ? 'kill' : '';
        const txt = ev.amount > 0 ? `${Math.round(ev.amount)}` : '';
        if (txt) this.float(`${txt}${ev.crit ? '!' : ''}`, [ev.position[0], ev.position[1] + 0.3, ev.position[2]], cls);
        const tags = (ev.mods ?? []).filter((m) => m !== 'Critical');
        if (tags.length && !toPlayer) this.float(tags.join(' · '), [ev.position[0], ev.position[1] + 0.7, ev.position[2]], 'tag', 1.1);
        break;
      }
      case 'parry': if (ev.targetId === 'player') this.callout(ev.deflect ? 'Deflect' : 'Perfect parry', 'gold'); break;
      case 'blocked': if (ev.targetId === 'player') this.float('Blocked', [g.player.root[0], g.player.root[1] + 2, g.player.root[2]], 'tag', 0.6); break;
      case 'guard-crush': if (ev.targetId === 'player') this.callout('Guard broken', 'warn'); break;
      case 'flow': this.callout('Perfect dodge', 'blue'); break;
      case 'ki-pulse': this.callout(ev.perfect ? 'Perfect ki pulse' : 'Ki pulse', ev.perfect ? 'gold' : 'blue'); break;
      case 'broken': this.float('BROKEN', ev.position, 'broken', 1.4); break;
      case 'exhausted': this.callout('Out of ki', 'warn'); break;
      case 'reaction': this.banner(ev.name.toUpperCase(), (ev.elements ?? []).map((e) => title(e)).join(' + ')); break;
      case 'sever': this.callout('Severed', 'blue'); break;
      case 'zandatsu': this.banner('CORE SEIZED', 'Health, shields, ki and energy restored'); break;
      case 'finisher': this.callout('Obliterated', 'gold'); break;
      case 'reflect': this.callout('Bolt returned', 'gold'); break;
      case 'rank': if (ev.up) this.callout(`Style ${ev.rank}`, 'gold'); break;
      case 'wave': this.banner(ev.label.toUpperCase(), `${ev.count} foes`); break;
      case 'wave-clear': this.banner('WAVE CLEARED', '+1 focus charge · +30 energy'); break;
      case 'no-energy': this.callout('Not enough energy', 'warn'); break;
      case 'no-ki': this.callout('No ki', 'warn'); break;
      case 'roll': this.float(`d20 ${ev.roll}${ev.crit ? ' · CRIT' : ''}`, ev.position, ev.crit ? 'roll crit' : 'roll', 1.6); break;
      case 'tell': if (ev.unblockable) this.float('⚠', ev.position, 'danger', 0.6); break;
      case 'ability': if (ev.label) this.callout(ev.label, 'blue'); break;
      case 'player-dead': setTimeout(() => this.screen('dead'), 1200); break;
      case 'kill': if (ev.tag === 'reaction') this.callout('Environmental kill', 'gold'); break;
      default: break;
    }
  }

  /* ---------------- per frame ---------------- */

  update(dt) {
    const g = this.game, v = this.view;
    if (!g) return;
    const s = g.hud(), E = this.el;
    this.root.classList.toggle('gun', s.mode === 'gun');
    this.root.classList.toggle('blade', s.blade);
    this.root.classList.toggle('planning', s.tactical.planning);
    this.root.classList.toggle('sever', s.sever);
    E.ahWave.textContent = s.wave >= 0 ? `Wave ${s.wave + 1}` : 'Get ready';
    E.ahFoes.textContent = s.wave < 0 ? '' : s.waveCleared ? 'cleared' : `${s.foes} foes`;
    E.ahScore.textContent = s.score.toLocaleString();
    E.ahKills.textContent = `${s.kills} kills`;
    this.pips.forEach((p, i) => p.classList.toggle('on', i < s.tactical.charges));
    E.ahRank.textContent = s.style; E.ahRank.dataset.rank = s.style;
    E.ahRankLabel.textContent = { D: 'Dull', C: 'Cutting', B: 'Brutal', A: 'Artful', S: 'Savage', SS: 'Sovereign', SSS: 'Supreme' }[s.style];
    const at = [0, 300, 800, 1500, 2500, 3800, 5400, 7000], ri = ['D', 'C', 'B', 'A', 'S', 'SS', 'SSS'].indexOf(s.style);
    E.ahStyle.style.width = pct(s.stylePoints - at[ri], at[ri + 1] - at[ri]);
    E.ahCombo.textContent = s.combo > 1 ? `${s.combo} hits` : '';
    const st = STANCES[s.stance];
    E.ahStance.textContent = s.mode === 'melee' ? `${st.label} stance${s.sever ? ' · Severance' : ''}` : s.gunLabel;
    E.ahStance.style.color = s.mode === 'melee' ? st.color : '';
    E.ahHp.style.width = pct(s.health, s.maxHealth);
    E.ahShield.style.width = pct(s.shields, s.maxShields);
    E.ahHpTxt.textContent = `${Math.ceil(s.health)}${s.shields > 0.5 ? ` + ${Math.ceil(s.shields)}` : ''}`;
    E.ahKi.style.width = pct(s.ki, s.kiMax);
    E.ahKi.parentElement.classList.toggle('out', s.exhausted || s.ki <= 0);
    E.ahPulse.className = s.pulse ? (s.pulse.perfect ? 'perfect' : s.pulse.open ? 'open' : '') : '';
    E.ahEn.style.width = pct(s.energy, 100);
    E.ahMode.textContent = s.mode === 'melee' ? 'Vow blade' : s.gunLabel;
    E.ahAmmo.textContent = s.mode === 'gun' ? `${s.mag} / ${s.reserve}` : '';
    E.ahReload.style.width = s.reloading !== null ? pct(s.reloading, 1) : '0%';
    s.abilities.forEach((a, i) => { const el = this.abEls[i]; el.classList.toggle('ready', a.ready); el.classList.toggle('active', a.active); el.querySelector('i').style.height = `${(a.cd * 100).toFixed(1)}%`; });
    // prompts
    let prompt = '';
    if (s.core) prompt = '<kbd>E</kbd> Seize the core';
    else if (!s.finisher && this._brokenNear()) prompt = '<kbd>E</kbd> Obliterate';
    else if (s.pulse?.open) prompt = s.pulse.perfect ? '<kbd>R</kbd> Ki pulse · now' : '<kbd>R</kbd> Ki pulse';
    E.ahPrompt.innerHTML = prompt;
    E.ahPrompt.classList.toggle('on', !!prompt);
    this._bars(dt);
    this._floats(dt);
    this._tactical(s);
    void v;
  }

  _brokenNear() {
    const g = this.game, pl = g.player;
    return g._liveFoes().some((f) => g.host.combat(f).broken > g.tick && Math.hypot(f.root[0] - pl.root[0], f.root[2] - pl.root[2]) < 2.8);
  }

  _bars() {
    const g = this.game, H = g.host, live = new Set();
    for (const f of g._liveFoes()) {
      const c = H.combat(f), e = H.ucsm.entities.get(f.id);
      const recent = g.tick - c.lastHitTick < 150 || c.broken > g.tick || g.tactical.planning;
      if (!recent) continue;
      live.add(f.id);
      let b = this.bars.get(f.id);
      if (!b) { const el = h('div', 'ah-ebar', `<span></span><div class="hp"><i></i></div><div class="ki"><i></i></div>`); this.el.ahFloats.append(el); b = { el, hp: el.querySelector('.hp i'), ki: el.querySelector('.ki i'), name: el.querySelector('span') }; this.bars.set(f.id, b); }
      const p = this.view.project([f.root[0], f.root[1] + 2.15 * (f.scale ?? 1), f.root[2]]);
      b.el.style.display = p.visible ? '' : 'none';
      b.el.style.transform = `translate(${p.x}px, ${p.y}px)`;
      b.hp.style.width = pct(e.health, e.maxHealth);
      b.ki.style.width = pct(c.ki, c.kiMax);
      b.el.classList.toggle('broken', c.broken > g.tick);
      b.el.classList.toggle('hover', this.hover === f.id);
      b.name.textContent = `${ARCHETYPES[f.arch]?.label ?? ''}${f.model ? ` · ${rosterEntry(f.model)?.name ?? f.model}` : ''}${c.broken > g.tick ? ' · BROKEN' : ''}`;
    }
    for (const [id, b] of this.bars) if (!live.has(id)) { b.el.remove(); this.bars.delete(id); }
  }

  _floats(dt) {
    this.floats = this.floats.filter((f) => {
      f.t += dt;
      const u = f.t / f.life;
      if (u >= 1) { f.el.remove(); return false; }
      const p = this.view.project(f.pos);
      f.el.style.display = p.visible ? '' : 'none';
      f.el.style.transform = `translate(${p.x + f.dx * u}px, ${p.y - u * 46}px) scale(${1 + (1 - Math.min(1, f.t * 8)) * 0.6})`;
      f.el.style.opacity = String(1 - Math.pow(u, 3));
      return true;
    });
  }

  _tactical(s) {
    const g = this.game, E = this.el;
    if (!s.tactical.planning) { this.hover = null; return; }
    // hover: the foe nearest the cursor on screen
    let best = null, bd = 90;
    for (const f of g._liveFoes()) {
      const p = this.view.project([f.root[0], f.root[1] + 1.2, f.root[2]]);
      if (!p.visible) continue;
      const d = Math.hypot(p.x - this.mouse[0], p.y - this.mouse[1]);
      if (d < bd) { bd = d; best = f.id; }
    }
    this.hover = best;
    E.ahTacActions.innerHTML = ACTION_KEYS.map((k, i) => { const A = TACTICAL.actions[k]; return `<div class="ah-act ${k === this.action ? 'on' : ''}"><kbd>${i + 1}</kbd><b>${A.label}${k === 'cast' ? ` · ${title(s.tactical.element)}` : ''}</b><small>${A.desc}</small></div>`; }).join('');
    E.ahTacPlan.innerHTML = `<b>Plan ${s.tactical.plan.length}/${s.tactical.charges}</b>` + s.tactical.plan.map((a, i) => `<span>${i + 1}. ${TACTICAL.actions[a.kind].label} → ${ARCHETYPES[g.host.fighters.get(a.targetId)?.arch]?.label ?? '—'}</span>`).join('');
    if (!best) { E.ahTacCard.innerHTML = '<p class="muted">Point at a foe</p>'; return; }
    const pv = g.previewAction(this.action, best);
    if (!pv.ok) { E.ahTacCard.innerHTML = ''; return; }
    const stat = [...pv.statuses.map((x) => title(x.tag)), ...pv.regions.map((x) => `In ${title(x.element)} field`)];
    E.ahTacCard.innerHTML = `<h4>${ARCHETYPES[pv.archetype]?.label ?? 'Foe'}<small>${rosterEntry(g.host.fighters.get(best)?.model)?.name ?? ''}</small></h4>
      <div class="row2"><span>Health</span><b>${Math.ceil(pv.health)} / ${pv.maxHealth}</b></div>
      <div class="row2"><span>Ki</span><b>${Math.ceil(pv.ki)} / ${pv.kiMax}</b></div>
      <div class="row2"><span>${pv.label}</span><b>${pv.damage[0]}–${pv.damage[1]} dmg</b></div>
      <div class="row2"><span>Crit</span><b>${Math.round(pv.critChance * 100)}% (d20 ≥ ${21 - pv.critRange})</b></div>
      ${pv.mods.length ? `<p class="mods">${pv.mods.join(' · ')}</p>` : ''}
      ${stat.length ? `<p class="stat">${stat.join(' · ')}</p>` : '<p class="muted">No statuses</p>'}
      ${pv.reactions.length ? `<p class="rx">Sets off: ${pv.reactions.join(', ')}</p>` : ''}
      ${pv.lethal ? '<p class="lethal">Lethal</p>' : ''}`;
    void GUNS;
  }
}
