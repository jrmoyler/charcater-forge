/**
 * HDR highlight shoulder, run on the linear HDR buffer before bloom and tone mapping.
 *
 * Bright coloured VFX (beams, auras, stacked additive sprites) reach linear values of 10–40.
 * ACES desaturates anything that bright to white, so a gold beam or a blue lance read as a white
 * smear under the arena lights. The shoulder keeps hue: it rolls the brightest channel off from
 * `knee` toward `ceiling` and, as it does, pushes the weaker channels down in proportion
 * (a power on the channel ratios), so saturation survives the tone curve. Neutral highlights
 * (equal channels) are only rolled off, never tinted. Non-finite texels are zeroed, as before.
 */
export const HighlightShoulderShader = {
  uniforms: { tDiffuse: { value: null }, knee: { value: 1.6 }, ceiling: { value: 5 }, keep: { value: 1.4 } },
  vertexShader: 'varying vec2 vUv; void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader: /* glsl */`uniform sampler2D tDiffuse; uniform float knee; uniform float ceiling; uniform float keep; varying vec2 vUv;
    void main(){
      vec4 c = texture2D(tDiffuse, vUv);
      bool bad = any(isnan(c.rgb)) || any(isinf(c.rgb));
      vec3 col = bad ? vec3(0.) : max(c.rgb, vec3(0.));
      float peak = max(col.r, max(col.g, col.b));
      if (peak > knee) {
        float span = ceiling - knee;
        float rolled = knee + span * (1. - exp(-(peak - knee) / span));
        float over = clamp((peak - knee) / (span * 2.), 0., 1.);
        vec3 ratio = col / peak;
        col = rolled * pow(ratio, vec3(1. + keep * over));
      }
      gl_FragColor = vec4(col, 1.);
    }`,
};

/** CPU mirror of the shader, for tests and tuning. */
export function shoulder([r, g, b], { knee = 1.6, ceiling = 5, keep = 1.4 } = {}) {
  const col = [r, g, b].map((v) => (Number.isFinite(v) ? Math.max(0, v) : 0));
  if ([r, g, b].some((v) => !Number.isFinite(v))) return [0, 0, 0];
  const peak = Math.max(...col);
  if (peak <= knee) return col;
  const span = ceiling - knee;
  const rolled = knee + span * (1 - Math.exp(-(peak - knee) / span));
  const over = Math.min(1, Math.max(0, (peak - knee) / (span * 2)));
  return col.map((v) => rolled * (v / peak) ** (1 + keep * over));
}
