import * as THREE from 'three';

/**
 * Combat grade pass, ported from jrmoyler/combat-dynamics@3e82488
 * (src/render/Renderer.js). The FX director drives these uniforms: up to four
 * screen-space shockwaves, radial impact blur, tinted hit flash, chromatic
 * split, desaturation (blade mode, tactical focus), letterbox (finishers) and a
 * warm danger rim for telegraphs. Runs before Character Forge's OutputPass.
 *
 * `GradeShader.uniforms` is a template: build passes with `new ShaderPass(GradeShader)`,
 * which clones the uniforms.
 */
export const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uAspect: { value: 1 },
    uWaves: { value: Array.from({ length: 4 }, () => new THREE.Vector4(0, 0, -1, 0)) },
    uWaveWidth: { value: new THREE.Vector4(0.05, 0.05, 0.05, 0.05) },
    uFlash: { value: new THREE.Vector4(0, 0, 0, 0) },
    uRadial: { value: new THREE.Vector3(0.5, 0.5, 0) },
    uChroma: { value: 0 },
    uDesat: { value: 0 },
    uLetterbox: { value: 0 },
    uVignette: { value: 0.32 },
    uExposure: { value: 1 },
    uDanger: { value: 0 }
  },
  vertexShader: /* glsl */`varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse; uniform float uTime, uAspect, uChroma, uDesat, uLetterbox, uVignette, uExposure, uDanger;
    uniform vec4 uWaves[4]; uniform vec4 uWaveWidth; uniform vec4 uFlash; uniform vec3 uRadial;
    varying vec2 vUv;
    float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
    void main(){
      vec2 uv = vUv; vec2 offs = vec2(0.0); float ring = 0.0;
      for (int i = 0; i < 4; i++) {
        vec4 w = uWaves[i]; if (w.z < 0.0) continue;
        vec2 d = uv - w.xy; d.x *= uAspect; float r = length(d);
        float width = uWaveWidth[i];
        float band = smoothstep(width, 0.0, abs(r - w.z));
        vec2 n = r > 1e-4 ? d / r : vec2(0.0); n.x /= uAspect;
        offs -= n * band * w.w; ring += band * abs(w.w) * 12.0;
      }
      uv += offs;
      // radial impact blur toward the contact point
      vec3 col = vec3(0.0);
      if (uRadial.z > 0.001) {
        vec2 dir = uv - uRadial.xy; float tot = 0.0;
        for (int i = 0; i < 10; i++) { float t = float(i) / 9.0 - 0.5; float wgt = 1.0 - abs(t); col += texture2D(tDiffuse, uv - dir * t * uRadial.z * 0.05).rgb * wgt; tot += wgt; }
        col /= tot;
      } else col = texture2D(tDiffuse, uv).rgb;
      float ch = uChroma + ring * 0.0015;
      if (ch > 0.0001) {
        vec2 cd = (uv - 0.5) * ch;
        col.r = mix(col.r, texture2D(tDiffuse, uv + cd).r, 0.85);
        col.b = mix(col.b, texture2D(tDiffuse, uv - cd).b, 0.85);
      }
      col *= uExposure;
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(col, vec3(l) * vec3(1.02, 1.0, 0.97), uDesat);
      col += uFlash.rgb * uFlash.a;
      vec2 v = vUv - 0.5; float vig = smoothstep(0.85, 0.2, length(v * vec2(uAspect * 0.8, 1.0)));
      col *= mix(1.0, vig, uVignette);
      // danger rim for telegraphs: a warm edge glow, never a full-screen tint
      float edge = smoothstep(0.4, 0.5, max(abs(v.x), abs(v.y)));
      col += vec3(1.0, 0.25, 0.08) * edge * uDanger * 0.35;
      float bars = step(0.5 - uLetterbox * 0.11, abs(v.y));
      col *= 1.0 - bars;
      col += (hash(vUv * vec2(1920.0, 1080.0) + fract(uTime) * 91.0) - 0.5) * 0.012;
      gl_FragColor = vec4(max(col, 0.0), 1.0);
    }`
};
