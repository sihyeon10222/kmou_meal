const PERIOD = 180;
const WIDTH = 2160;

/**
 * The wavy upper edge of a meal band. It is drawn at the widest canvas (the panorama) and cropped,
 * never rescaled, by narrower bands, so Story and feed images share one wavelength.
 */
export function waveSvg(): string {
  const crests = 'q45-18 90 0t90 0'.repeat(WIDTH / PERIOD);
  return `<svg class="wave" viewBox="0 0 ${WIDTH} 24" preserveAspectRatio="xMinYMin slice" aria-hidden="true"><path d="M0 24V12${crests}V24Z"/></svg>`;
}
