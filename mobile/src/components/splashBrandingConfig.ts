export const BRANDED_SPLASH_BG = '#FFFFFF';

export const SPLASH_BRAND_YELLOW = '#FFDB1E';
export const SPLASH_BRAND_YELLOW_HIGHLIGHT = '#FFF27A';
export const SPLASH_BRAND_YELLOW_DEEP = '#E2B600';
export const SPLASH_BRAND_GREEN = '#8ACF36';
export const SPLASH_BRAND_NAVY = '#042C67';

export const LOGO_SOURCE_WIDTH = 657;
export const LOGO_SOURCE_HEIGHT = 322;
export const STATIC_SPLASH_ASPECT_RATIO = LOGO_SOURCE_WIDTH / LOGO_SOURCE_HEIGHT;

export const BALL_CREST_CENTER_X = 328.5;
export const BALL_CREST_CENTER_Y = 97.5;
export const BALL_CREST_DIAMETER = 89;

export interface WordmarkGlyphSlice {
  key: string;
  x0: number;
  x1: number;
  delayMs: number;
}

/**
 * Exact non-overlapping horizontal slices of `pickleball_splash_wordmark.png` (657x322)
 * matching each dark-navy serif glyph of "Pickleball" around the green paddle handle.
 */
export const WORDMARK_GLYPH_SLICES: readonly WordmarkGlyphSlice[] = [
  { key: 'P', x0: 34, x1: 109, delayMs: 0 },
  { key: 'c', x0: 150, x1: 215, delayMs: 110 },
  { key: 'k', x0: 215, x1: 293, delayMs: 180 },
  { key: 'l1', x0: 293, x1: 333, delayMs: 250 },
  { key: 'e', x0: 333, x1: 397, delayMs: 320 },
  { key: 'b', x0: 397, x1: 473, delayMs: 390 },
  { key: 'a', x0: 473, x1: 545, delayMs: 460 },
  { key: 'l2', x0: 545, x1: 583, delayMs: 530 },
  { key: 'l3', x0: 583, x1: 624, delayMs: 600 },
];

export const OFFICIAL_BALL_IMAGE = require('../../assets/pickleball_splash_ball.png');
export const OFFICIAL_PADDLE_IMAGE = require('../../assets/pickleball_splash_paddle.png');
export const LOGO_PADDLE_MARK_IMAGE = require('../../assets/pickleball_splash_paddle_mark.png');
export const LOGO_SWOOSH_IMAGE = require('../../assets/pickleball_splash_swoosh.png');
export const LOGO_WORDMARK_IMAGE = require('../../assets/pickleball_splash_wordmark.png');
export const FULL_LOGO_IMAGE = require('../../assets/pickleball_logo_transparent.png');

export interface BrandedSplashScreenProps {
  /** Whether app initialization and initial route resolution are ready for handoff. */
  readyToDismiss?: boolean;
  /** Invoked when the first opaque splash frame lays out so native/HTML boot splash can hide cleanly. */
  onFirstFrame?: () => void;
  /** Invoked after the logo dissolves cleanly into pure white so the underlying app can become visible behind the fading curtain. */
  onReadyToRevealApp?: () => void;
  /** Invoked after the final curtain reveal finishes so the splash overlay can unmount. */
  onHidden?: () => void;
}

export interface SplashLogoMetrics {
  logoWidth: number;
  logoHeight: number;
  scaleUnit: number;
  baseBallSize: number;
  targetCrestBallSize: number;
  crestBallScale: number;
  crestOffsetY: number;
  fullViewportScale: number;
}

export function computeSplashLogoMetrics(viewportWidth: number, viewportHeight: number): SplashLogoMetrics {
  const safeW = Math.max(viewportWidth, 320);
  const safeH = Math.max(viewportHeight, 480);
  const logoWidth = Math.min(Math.round(safeW * 0.72), 340);
  const scaleUnit = logoWidth / LOGO_SOURCE_WIDTH;
  const logoHeight = Math.round(LOGO_SOURCE_HEIGHT * scaleUnit);
  const baseBallSize = Math.max(78, Math.min(104, Math.round(Math.min(safeW, safeH) * 0.14)));
  const targetCrestBallSize = BALL_CREST_DIAMETER * scaleUnit;
  const crestBallScale = targetCrestBallSize / Math.max(baseBallSize, 1);
  const crestOffsetY = (BALL_CREST_CENTER_Y - LOGO_SOURCE_HEIGHT / 2) * scaleUnit;
  const viewportDiagonal = Math.hypot(safeW, safeH);
  // 3.2x viewport diagonal pushes even inner perforated holes past all corners at peak fill
  const fullViewportScale = (viewportDiagonal * 3.2) / Math.max(baseBallSize, 1);

  return {
    logoWidth,
    logoHeight,
    scaleUnit,
    baseBallSize,
    targetCrestBallSize,
    crestBallScale,
    crestOffsetY,
    fullViewportScale,
  };
}

export function clamp01(value: number): number {
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

export function easeOutCubic(t: number): number {
  const u = clamp01(t);
  return 1 - Math.pow(1 - u, 3);
}

export function easeInOutCubic(t: number): number {
  const u = clamp01(t);
  return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
}

export function lerp(start: number, end: number, progress: number): number {
  return start + (end - start) * progress;
}

export function segmentProgress(elapsedMs: number, startMs: number, endMs: number): number {
  if (endMs <= startMs) return elapsedMs >= endMs ? 1 : 0;
  return clamp01((elapsedMs - startMs) / (endMs - startMs));
}
