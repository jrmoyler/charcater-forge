import { THREE, D, chest, feet, norm } from './common.js';
import { actionElapsed, actionMove } from '../../combat/core/rig.js';
import { WEAPONS } from '../../combat/core/arsenal.js';

/**
 * camera-cinematic and audio-feedback. Camera beats never change gameplay
 * timing: hit stop is the host's tick rule mirrored on the FX clock, slow
 * motion scales host and FX together, and all of it is off under reduced
 * motion. Audio recipes are layers on top of the contact sounds (ring tail,
 * sub recoil, counter chime, loops, distant tail).
 */
function telegraphArc(reach, color) {
  const geo = new THREE.RingGeometry(0.4, reach, 48, 1, -0.75, 1.5);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.ShaderMaterial({
    vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `uniform float uU, uReach, uTime; uniform vec3 uColor; varying vec3 vP;
      void main(){ float r = length(vP.xz) / uReach; float fill = step(r, uU);
        float edge = smoothstep(0.03, 0.0, abs(r - uU)) * 2.0 + smoothstep(0.02, 0.0, abs(r - 1.0)) * 0.8;
        float stripes = step(0.5, fract((vP.x + vP.z) * 6.0 - uTime * 2.0)) * 0.12;
        float a = fill * (0.16 + stripes) + edge;
        gl_FragColor = vec4(uColor * a, a); }`,
    uniforms: { uU: { value: 0 }, uReach: { value: reach }, uTime: { value: 0 }, uColor: { value: new THREE.Color(...color) } },
    transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, side: THREE.DoubleSide
  });
  const m = new THREE.Mesh(geo, mat);
  m.renderOrder = 7;
  return m;
}

export default {
  'fx:camera-cinematic/hit-stop': {
    start(fx, c) {
      fx.hitStop((c.ticks ?? 4) / 30);
      fx.punch(-1.5 * c.intensity);
      fx.chroma(0.004 * c.intensity);
      return {};
    }
  },
  'fx:camera-cinematic/directional-shake': {
    start(fx, c) {
      const d = norm(c.dir ?? [0, 0, 1]);
      const amp = c.soft ? 0.03 : 0.055 * c.intensity;
      fx.shake(d, amp, { freq: 16, decay: 8, roll: 0.5 });
      fx.kick(d, amp * 0.8);
      return {};
    }
  },
  'fx:camera-cinematic/telegraph': {
    start(fx, c) {
      const f = fx.hostFighter(c.fighterId);
      if (!f?.action) return { finished: true };
      const m = actionMove(f.action);
      const reach = m.engage ?? 1 + WEAPONS[m.weapon].length;
      const arc = fx.addMesh(telegraphArc(reach, [2.6, 0.7, 0.18]));
      const dur = (c.durationTicks ?? m.windup) / 30;
      fx.sound('telegraph', { pos: feet(fx, c.fighterId), dur });
      return { arc, f, dur, move: m, swing: f.action.swingId, hold: true };
    },
    update(fx, s, t) {
      // the arc fills on the authoritative windup: full on the tick the blade goes live
      const p = feet(fx, s.f.id);
      s.arc.position.set(p[0], 0.012, p[2]);
      s.arc.rotation.y = s.f.yaw;
      const action = s.f.action;
      if (!action || action.swingId !== s.swing) { s.finished = true; return; }
      const age = s.move.path ? actionElapsed(action, fx.renderTick()) / 30 : t;
      const fill = Math.max(0, Math.min(1, age / s.dur));
      s.arc.material.uniforms.uU.value = fill; s.arc.material.uniforms.uTime.value = t;
      fx.danger(fill * 0.6);
      if (age > s.dur + 0.08) s.finished = true;
    },
    end(fx, s) { fx.removeMesh(s.arc); fx.danger(0); }
  },
  'fx:camera-cinematic/finisher': {
    start(fx, c) {
      fx.letterbox(1);
      fx.desat(0.3);
      fx.radial(c.position, 0.7);
      fx.flash([1, 0.9, 0.8], 0.08, 8);
      fx.sound('finisher', {});
      return {};
    },
    update(fx, s, t, ph) { if (ph === 'decay' && !s.out) { s.out = true; fx.letterbox(0); fx.desat(0); } },
    end(fx) { fx.letterbox(0); fx.desat(0); }
  },
  'fx:camera-cinematic/slow-motion': {
    start(fx, c) {
      const dur = c.short ? 0.35 : 0.9;
      fx.slowMo(c.short ? 0.35 : 0.22, dur);
      fx.sound('slowmo', {});
      return {};
    }
  },
  'fx:camera-cinematic/focus-shift': {
    start(fx, c) {
      fx.cam.focus(chest(fx, c.fighterId, 1), { dist: 3.1, hold: 1.0 });
      return {};
    }
  },
  'fx:audio-feedback/blade-contact': { start(fx, c) { fx.sound('ring', { pos: c.position, energy: c.intensity }); return {}; } },
  'fx:audio-feedback/heavy-recoil': { start(fx, c) { fx.sound('heavy-recoil', { pos: c.position, energy: c.intensity }); return {}; } },
  'fx:audio-feedback/counter-cue': { start(fx, c) { fx.sound('counter', { pos: c.position }); return {}; } },
  'fx:audio-feedback/elemental-loop': {
    start(fx, c) {
      const loopId = `region:${c.regionId}`;
      fx.audio?.loop(loopId, { pos: c.position, element: c.element });
      return { loopId, regionId: c.regionId, hold: true };
    },
    update(fx, s) { if (!fx.view.host.ucsm.regions.has(s.regionId)) s.finished = true; },
    end(fx, s) { fx.audio?.stop(s.loopId); }
  },
  'fx:audio-feedback/terrain-response': { start(fx, c) { fx.sound('step', { pos: c.position, surface: c.surface, energy: 1.5 }); return {}; } },
  'fx:audio-feedback/spatial-impact': { start(fx, c) { fx.sound('impact-far', { pos: c.position }); return {}; } }
};
export { D };
