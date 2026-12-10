const PERIOD = 180;
const WIDTH = 2160;
/** How far the wave's box rises above its band (`.wave { top: -23px }` in design.css). */
export const WAVE_RISE = 23;

/**
 * The wavy upper edge of a meal band. It is drawn at the widest canvas (the panorama) and cropped,
 * never rescaled, by narrower bands, so Story and feed images share one wavelength.
 */
export function waveSvg(): string {
  const crests = 'q45-18 90 0t90 0'.repeat(WIDTH / PERIOD);
  return `<svg class="wave" viewBox="0 0 ${WIDTH} 24" preserveAspectRatio="xMinYMin slice" aria-hidden="true"><path d="M0 24V12${crests}V24Z"/></svg>`;
}

/**
 * The height of the wave's edge inside its 24 px box, `x` pixels from the band's left edge: the path above,
 * one quadratic arc up (crest 3 px from the top at x = 45) and one down (trough at 21 px, x = 135) per period.
 */
export function waveEdge(x: number): number {
  const phase = ((x % PERIOD) + PERIOD) % PERIOD;
  const t = (phase % (PERIOD / 2)) / (PERIOD / 2);
  return 12 + (phase < PERIOD / 2 ? -36 : 36) * t * (1 - t);
}
