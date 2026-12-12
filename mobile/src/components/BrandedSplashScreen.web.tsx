import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Image, StyleSheet, useWindowDimensions, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import {
  BRANDED_SPLASH_BG,
  BrandedSplashScreenProps,
  computeSplashLogoMetrics,
  clamp01,
  easeInOutCubic,
  easeOutCubic,
  FULL_LOGO_IMAGE,
  lerp,
  LOGO_PADDLE_MARK_IMAGE,
  LOGO_SWOOSH_IMAGE,
  LOGO_WORDMARK_IMAGE,
  segmentProgress,
  SPLASH_BRAND_GREEN,
  SPLASH_BRAND_NAVY,
  SPLASH_BRAND_YELLOW,
  SPLASH_BRAND_YELLOW_DEEP,
  SPLASH_BRAND_YELLOW_HIGHLIGHT,
  STATIC_SPLASH_ASPECT_RATIO,
  WORDMARK_GLYPH_SLICES,
} from './splashBrandingConfig';

export { BRANDED_SPLASH_BG, STATIC_SPLASH_ASPECT_RATIO };
export type { BrandedSplashScreenProps };

interface SphereHoleSpec {
  lat: number;
  lon0: number;
  r: number;
}

const BALL_SVG_R_YELLOW = 79.6;

// 11 official front-face pickleball holes + 5 rear-hemisphere holes for continuous 3D spin
const BALL_SPHERE_HOLES: readonly SphereHoleSpec[] = [
  // Front official triangle
  { lat: -0.386, lon0: 0.027, r: 10.4 },
  { lat: 0.152, lon0: -0.312, r: 10.0 },
  { lat: 0.139, lon0: 0.398, r: 10.2 },
  // Front ring holes matching logo silhouette
  { lat: -0.985, lon0: 0.022, r: 9.8 },
  { lat: -0.698, lon0: -0.825, r: 9.4 },
  { lat: -0.731, lon0: 0.84, r: 9.4 },
  { lat: -0.095, lon0: -0.955, r: 10.0 },
  { lat: -0.138, lon0: 0.995, r: 9.8 },
  { lat: 0.635, lon0: -0.835, r: 9.2 },
  { lat: 0.616, lon0: 0.892, r: 9.2 },
  { lat: 0.831, lon0: 0.068, r: 9.8 },
  // Rear-hemisphere holes revealed continuously during 3D spin
  { lat: -0.42, lon0: Math.PI, r: 10.0 },
  { lat: 0.25, lon0: Math.PI - 0.58, r: 10.0 },
  { lat: 0.22, lon0: -Math.PI + 0.58, r: 10.0 },
  { lat: -0.82, lon0: Math.PI + 0.45, r: 9.4 },
  { lat: 0.78, lon0: Math.PI - 0.45, r: 9.4 },
];

interface AnimFrameState {
  elapsedMs: number;
  done: boolean;
}

function normalizeAngle(rad: number): number {
  let a = rad % (Math.PI * 2);
  if (a > Math.PI) a -= Math.PI * 2;
  if (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function renderPickleballSvg(size: number, spinRad: number, depthShadeOpacity: number): React.ReactNode {
  const holes: React.ReactNode[] = [];

  for (let i = 0; i < BALL_SPHERE_HOLES.length; i += 1) {
    const h = BALL_SPHERE_HOLES[i];
    const lon = normalizeAngle(h.lon0 + spinRad);
    const cosLat = Math.cos(h.lat);
    const z = cosLat * Math.cos(lon);
    if (z <= 0.14) continue;

    const nx = cosLat * Math.sin(lon);
    const ny = Math.sin(h.lat);
    const px = 100 + BALL_SVG_R_YELLOW * nx;
    const py = 100 + BALL_SVG_R_YELLOW * ny;
    const angleDeg = (Math.atan2(ny, nx) * 180) / Math.PI;
    const rx = Math.max(1.8, h.r * z);
    const ry = h.r;
    const fadeEdge = clamp01((z - 0.14) / 0.22);

    holes.push(
      React.createElement('ellipse', {
        key: `h-${i}`,
        cx: px.toFixed(2),
        cy: py.toFixed(2),
        rx: rx.toFixed(2),
        ry: ry.toFixed(2),
        fill: SPLASH_BRAND_NAVY,
        fillOpacity: fadeEdge.toFixed(3),
        transform: `rotate(${angleDeg.toFixed(1)} ${px.toFixed(2)} ${py.toFixed(2)})`,
      } as React.SVGProps<SVGEllipseElement>)
    );
  }

  return React.createElement(
    'svg',
    {
      width: size,
      height: size,
      viewBox: '0 0 200 200',
      style: { display: 'block', overflow: 'visible' },
      'aria-hidden': true,
    } as React.SVGProps<SVGSVGElement>,
    React.createElement(
      'defs',
      null,
      React.createElement(
        'radialGradient',
        { id: 'pbBallDepthGrad', cx: '36%', cy: '32%', r: '68%' } as React.SVGProps<SVGRadialGradientElement>,
        React.createElement('stop', { offset: '0%', stopColor: SPLASH_BRAND_YELLOW_HIGHLIGHT } as React.SVGProps<SVGStopElement>),
        React.createElement('stop', { offset: '56%', stopColor: SPLASH_BRAND_YELLOW } as React.SVGProps<SVGStopElement>),
        React.createElement('stop', { offset: '100%', stopColor: SPLASH_BRAND_YELLOW_DEEP } as React.SVGProps<SVGStopElement>)
      )
    ),
    React.createElement('circle', {
      cx: '100',
      cy: '100',
      r: '91',
      fill: SPLASH_BRAND_NAVY,
    } as React.SVGProps<SVGCircleElement>),
    React.createElement('circle', {
      cx: '100',
      cy: '100',
      r: String(BALL_SVG_R_YELLOW),
      fill: SPLASH_BRAND_YELLOW,
    } as React.SVGProps<SVGCircleElement>),
    depthShadeOpacity > 0.01
      ? React.createElement('circle', {
          cx: '100',
          cy: '100',
          r: String(BALL_SVG_R_YELLOW),
          fill: 'url(#pbBallDepthGrad)',
          fillOpacity: depthShadeOpacity.toFixed(3),
        } as React.SVGProps<SVGCircleElement>)
      : null,
    holes
  );
}

function renderPaddleSvg(width: number, height: number): React.ReactNode {
  const dots: React.ReactNode[] = [];
  for (let row = 0; row < 5; row += 1) {
    for (let col = 0; col < 5; col += 1) {
      const dx = 66 + col * 14;
      const dy = 56 + row * 15;
      dots.push(
        React.createElement('circle', {
          key: `d-${row}-${col}`,
          cx: dx,
          cy: dy,
          r: '2.1',
          fill: SPLASH_BRAND_NAVY,
          fillOpacity: '0.16',
        } as React.SVGProps<SVGCircleElement>)
      );
    }
  }

  return React.createElement(
    'svg',
    {
      width,
      height,
      viewBox: '0 0 188 260',
      style: { display: 'block', overflow: 'visible' },
      'aria-hidden': true,
    } as React.SVGProps<SVGSVGElement>,
    // Outer navy edge guard
    React.createElement('rect', {
      x: '24',
      y: '14',
      width: '140',
      height: '156',
      rx: '34',
      fill: SPLASH_BRAND_NAVY,
    } as React.SVGProps<SVGRectElement>),
    // Lime green paddle face
    React.createElement('rect', {
      x: '32',
      y: '22',
      width: '124',
      height: '140',
      rx: '27',
      fill: SPLASH_BRAND_GREEN,
    } as React.SVGProps<SVGRectElement>),
    // Inner face accent frame
    React.createElement('rect', {
      x: '39',
      y: '29',
      width: '110',
      height: '126',
      rx: '21',
      fill: 'none',
      stroke: '#FFFFFF',
      strokeOpacity: '0.45',
      strokeWidth: '2.5',
    } as React.SVGProps<SVGRectElement>),
    dots,
    // Tapered throat
    React.createElement('polygon', {
      points: '70,166 118,166 110,188 78,188',
      fill: SPLASH_BRAND_NAVY,
    } as React.SVGProps<SVGPolygonElement>),
    // Handle & grip wrap
    React.createElement('rect', {
      x: '80',
      y: '185',
      width: '28',
      height: '58',
      rx: '5',
      fill: SPLASH_BRAND_NAVY,
    } as React.SVGProps<SVGRectElement>),
    React.createElement('rect', {
      x: '80',
      y: '185',
      width: '28',
      height: '8',
      fill: SPLASH_BRAND_GREEN,
    } as React.SVGProps<SVGRectElement>),
    React.createElement('line', { x1: '81', y1: '202', x2: '107', y2: '208', stroke: '#FFFFFF', strokeOpacity: '0.38', strokeWidth: '2.2' } as React.SVGProps<SVGLineElement>),
    React.createElement('line', { x1: '81', y1: '215', x2: '107', y2: '221', stroke: '#FFFFFF', strokeOpacity: '0.38', strokeWidth: '2.2' } as React.SVGProps<SVGLineElement>),
    React.createElement('line', { x1: '81', y1: '228', x2: '107', y2: '234', stroke: '#FFFFFF', strokeOpacity: '0.38', strokeWidth: '2.2' } as React.SVGProps<SVGLineElement>),
    // Butt cap
    React.createElement('rect', {
      x: '76',
      y: '240',
      width: '36',
      height: '12',
      rx: '6',
      fill: SPLASH_BRAND_GREEN,
      stroke: SPLASH_BRAND_NAVY,
      strokeWidth: '3',
    } as React.SVGProps<SVGRectElement>)
  );
}

// Timeline milestones (ms) totaling ~5.95s intro + clean curtain handoff
const SCENE_TIMELINE = {
  ballIntroEnd: 700,
  paddleEnterEnd: 1220,
  impactAt: 1380,
  paddleExitEnd: 1760,
  zoomStart: 1380,
  zoomEnd: 3420,
  morphStart: 3420,
  morphBallArrive: 4220,
  paddleMarkStart: 3820,
  paddleMarkEnd: 4460,
  swooshStart: 3960,
  swooshEnd: 4680,
  wordmarkStart: 4160,
  wordmarkLetterDuration: 270,
  fullLogoStart: 5120,
  fullLogoEnd: 5340,
  holdEnd: 5950,
} as const;

/**
 * 5-Scene Web Opening Animation:
 *  1. Pure white screen -> centered yellow pickleball scales & fades in cleanly
 *  2. Brand pickleball paddle glides in from left, winds up, and strikes the ball
 *  3. Ball launches toward viewer with 3D spin, smoothly filling the viewport in yellow
 *  4. Full-screen yellow pulls into the official emblem crest while green paddle mark,
 *     curved swooshes, and "Pickleball" wordmark reveal progressively letter-by-letter
 *  5. Complete official Pickleball logo settles & dissolves into white before unveiling app
 */
export function BrandedSplashScreen({
  readyToDismiss = false,
  onFirstFrame,
  onReadyToRevealApp,
  onHidden,
}: BrandedSplashScreenProps) {
  const { width, height } = useWindowDimensions();
  const metrics = useMemo(() => computeSplashLogoMetrics(width, height), [width, height]);

  const prefersReducedMotion = useMemo(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }, []);

  const [frame, setFrame] = useState<AnimFrameState>({ elapsedMs: 0, done: false });
  const [exitPhase, setExitPhase] = useState<'idle' | 'dissolvingLogo' | 'fadingCurtain'>('idle');
  const [exitProgress, setExitProgress] = useState(0);

  const firstFrameFiredRef = useRef(false);
  const exitStartedRef = useRef(false);

  useEffect(() => {
    let rafId = 0;
    const totalIntroMs = prefersReducedMotion ? 1650 : SCENE_TIMELINE.holdEnd;
    const startTs = performance.now();

    const tick = (now: number) => {
      const elapsed = now - startTs;
      if (elapsed >= totalIntroMs) {
        setFrame({ elapsedMs: totalIntroMs, done: true });
        return;
      }
      setFrame({ elapsedMs: elapsed, done: false });
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [prefersReducedMotion]);

  useEffect(() => {
    if (!frame.done || !readyToDismiss || exitStartedRef.current) return;
    exitStartedRef.current = true;

    const logoDissolveMs = prefersReducedMotion ? 180 : 220;
    const curtainFadeMs = prefersReducedMotion ? 220 : 280;
    const startTs = performance.now();
    let appRevealSent = false;
    let rafId = 0;

    setExitPhase('dissolvingLogo');

    const step = (now: number) => {
      const dt = now - startTs;
      if (dt < logoDissolveMs) {
        setExitPhase('dissolvingLogo');
        setExitProgress(easeOutCubic(dt / logoDissolveMs));
        rafId = requestAnimationFrame(step);
        return;
      }

      if (!appRevealSent) {
        appRevealSent = true;
        onReadyToRevealApp?.();
      }

      const curtainDt = dt - logoDissolveMs;
      if (curtainDt < curtainFadeMs) {
        setExitPhase('fadingCurtain');
        setExitProgress(easeOutCubic(curtainDt / curtainFadeMs));
        rafId = requestAnimationFrame(step);
        return;
      }

      setExitPhase('fadingCurtain');
      setExitProgress(1);
      onHidden?.();
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [frame.done, readyToDismiss, prefersReducedMotion, onReadyToRevealApp, onHidden]);

  const handleLayout = () => {
    if (firstFrameFiredRef.current) return;
    firstFrameFiredRef.current = true;
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => onFirstFrame?.());
    } else {
      onFirstFrame?.();
    }
  };

  const t = frame.elapsedMs;
  const curtainOpacity = exitPhase === 'fadingCurtain' ? lerp(1, 0, exitProgress) : 1;
  const logoGroupExitOpacity =
    exitPhase === 'dissolvingLogo' ? lerp(1, 0, exitProgress) : exitPhase === 'fadingCurtain' ? 0 : 1;
  const logoGroupExitScale = exitPhase === 'dissolvingLogo' ? lerp(1, 0.985, exitProgress) : 1;

  // Reduced-motion simplified sequence
  if (prefersReducedMotion) {
    const ballFade = easeOutCubic(segmentProgress(t, 0, 450));
    const crossfade = easeInOutCubic(segmentProgress(t, 500, 1050));
    const ballLayerOpacity = ballFade * (1 - crossfade);
    const fullOpacity = crossfade * logoGroupExitOpacity;

    return (
      <View
        testID="branded-splash-overlay"
        onLayout={handleLayout}
        pointerEvents={exitPhase === 'fadingCurtain' ? 'none' : 'auto'}
        style={[styles.container, { opacity: curtainOpacity }]}
        accessibilityLabel="Pickleball"
      >
        <StatusBar style="dark" />
        <div
          style={{
            position: 'absolute',
            transform: `scale(${lerp(0.95, 1, ballFade).toFixed(4)})`,
            opacity: ballLayerOpacity,
            pointerEvents: 'none',
          }}
        >
          {renderPickleballSvg(metrics.baseBallSize, 0, 0)}
        </div>
        <div
          style={{
            width: metrics.logoWidth,
            height: metrics.logoHeight,
            opacity: fullOpacity,
            transform: `scale(${logoGroupExitScale.toFixed(4)})`,
            pointerEvents: 'none',
          }}
        >
          <FullLogoLayer logoWidth={metrics.logoWidth} logoHeight={metrics.logoHeight} opacity={1} />
        </div>
      </View>
    );
  }

  // ─── Standard 5-Scene Choreography ──────────────────────────────────────────
  // Scene 1: Ball fades and gently scales into exact screen center
  const s1Fade = easeOutCubic(segmentProgress(t, 0, 420));
  const s1ScaleP = easeOutCubic(segmentProgress(t, 0, SCENE_TIMELINE.ballIntroEnd));

  // Scene 2: Paddle enters from left, winds up, strikes ball at 1380ms, follows through
  const pEnter = easeOutCubic(segmentProgress(t, 700, 1140));
  const pLoad = easeInOutCubic(segmentProgress(t, 1060, 1240));
  const pSwing = easeInOutCubic(segmentProgress(t, 1240, 1460));
  const pFollow = easeOutCubic(segmentProgress(t, 1460, SCENE_TIMELINE.paddleExitEnd));

  const paddleEnterOffset = -Math.min(width * 0.36, 250);
  let paddleTx = lerp(paddleEnterOffset, -metrics.baseBallSize * 1.05, pEnter);
  let paddleTy = lerp(42, 14, pEnter);
  let paddleDeg = lerp(-34, -42, pEnter);
  if (pLoad > 0) {
    paddleTx = lerp(-metrics.baseBallSize * 1.05, -metrics.baseBallSize * 1.15, pLoad);
    paddleDeg = lerp(-42, -48, pLoad);
  }
  if (pSwing > 0) {
    paddleTx = lerp(-metrics.baseBallSize * 1.15, -metrics.baseBallSize * 0.62, pSwing);
    paddleTy = lerp(14, 6, pSwing);
    paddleDeg = lerp(-48, -6, pSwing);
  }
  if (pFollow > 0) {
    paddleTx = lerp(-metrics.baseBallSize * 0.62, -metrics.baseBallSize * 1.25, pFollow);
    paddleTy = lerp(6, -12, pFollow);
    paddleDeg = lerp(-6, 18, pFollow);
  }
  const paddleOpacity = pEnter * (1 - pFollow);
  const paddleScale = lerp(0.94, 1, pEnter) * lerp(1, 0.84, pFollow);

  // Impact contact squash + subtle radial shockwave ring around impactAt (1380ms)
  const impactElapsed = t - SCENE_TIMELINE.impactAt;
  let impactScaleX = 1;
  let impactScaleY = 1;
  let rippleScale = 0.5;
  let rippleOpacity = 0;
  if (impactElapsed >= 0 && impactElapsed < 360) {
    if (impactElapsed < 140) {
      const k = Math.sin((impactElapsed / 140) * Math.PI);
      impactScaleX = 1 - 0.13 * k;
      impactScaleY = 1 + 0.13 * k;
    }
    const rp = easeOutCubic(impactElapsed / 360);
    rippleScale = lerp(0.55, 1.95, rp);
    rippleOpacity = lerp(0.58, 0, rp);
  }

  // Slight pre-impact recoil shift on ball as paddle prepares contact
  const preContactDrift =
    t >= 1150 && t < SCENE_TIMELINE.impactAt
      ? lerp(0, 6, easeInOutCubic((t - 1150) / (SCENE_TIMELINE.impactAt - 1150)))
      : t >= SCENE_TIMELINE.impactAt && t < 1650
      ? lerp(6, 0, easeOutCubic((t - SCENE_TIMELINE.impactAt) / 270))
      : 0;

  // Scene 3: Continuous spin & perspective acceleration toward viewer filling entire viewport
  const zoomP = segmentProgress(t, SCENE_TIMELINE.zoomStart, SCENE_TIMELINE.zoomEnd);
  const zoomCurve = zoomP <= 0 ? 0 : 0.45 * easeInOutCubic(zoomP) + 0.55 * Math.pow(zoomP, 2.25);

  // Scene 4: Screen-filling ball arcs smoothly down from full fill into official emblem crest
  const morphP = easeInOutCubic(segmentProgress(t, SCENE_TIMELINE.morphStart, SCENE_TIMELINE.morphBallArrive));
  const morphArcP = segmentProgress(t, SCENE_TIMELINE.morphStart, SCENE_TIMELINE.morphBallArrive);

  let ballScale = lerp(0.56, 1, s1ScaleP);
  let ballTx = preContactDrift;
  let ballTy = 0;
  let ballSpinRad = lerp(-0.35, 0, s1ScaleP);
  let ballTiltDeg = lerp(-10, 0, s1ScaleP);
  let ballDepthShade = 0;
  let yellowScreenWashOpacity = 0;

  if (t >= SCENE_TIMELINE.zoomStart && t < SCENE_TIMELINE.morphStart) {
    ballScale = lerp(1, metrics.fullViewportScale, zoomCurve);
    // Exact 2 full turns during approach so crest holes return symmetrically
    ballSpinRad = Math.PI * 4 * easeOutCubic(zoomP);
    ballTiltDeg = Math.sin(zoomP * Math.PI * 2) * 10;
    ballDepthShade = clamp01(zoomP * 1.45) * (1 - segmentProgress(t, 2900, SCENE_TIMELINE.zoomEnd));
    yellowScreenWashOpacity = easeInOutCubic(segmentProgress(t, 2980, 3300));
  } else if (t >= SCENE_TIMELINE.morphStart) {
    const shrinkCurve = 1 - Math.pow(1 - morphP, 2.2);
    ballScale = lerp(metrics.fullViewportScale, metrics.crestBallScale, shrinkCurve);
    // Parabolic flight arc carrying ball neatly into upper logo crest
    const arcLift = Math.sin(morphArcP * Math.PI) * -22;
    ballTy = lerp(0, metrics.crestOffsetY, morphP) + (morphArcP < 1 ? arcLift : 0);
    ballTx = lerp(0, 0, morphP);
    ballSpinRad = lerp(Math.PI * 4, Math.PI * 4, morphP);
    ballTiltDeg = lerp(-8, 0, morphP);
    ballDepthShade = 0;
    yellowScreenWashOpacity = 1 - easeOutCubic(segmentProgress(t, SCENE_TIMELINE.morphStart, SCENE_TIMELINE.morphStart + 260));
  }

  // Logo reveal choreography (Stage 4)
  const paddleMarkP = easeOutCubic(segmentProgress(t, SCENE_TIMELINE.paddleMarkStart, SCENE_TIMELINE.paddleMarkEnd));
  const swooshP = easeInOutCubic(segmentProgress(t, SCENE_TIMELINE.swooshStart, SCENE_TIMELINE.swooshEnd));
  const fullLogoLockP = easeInOutCubic(segmentProgress(t, SCENE_TIMELINE.fullLogoStart, SCENE_TIMELINE.fullLogoEnd));

  // Crossfade crisp unified SVG ball cleanly into full official PNG once Stage 4 locks
  const activeBallOpacity = s1Fade * (1 - fullLogoLockP);

  const ballRenderSize = 240;
  const ballScaleRelativeToRender = metrics.baseBallSize / ballRenderSize;
  const effectiveBallScale = ballScale * ballScaleRelativeToRender;

  const stageBoxLeft = (width - metrics.logoWidth) / 2;
  const stageBoxTop = (height - metrics.logoHeight) / 2;
  const paddleVisualW = Math.round(metrics.baseBallSize * 1.65);
  const paddleVisualH = Math.round(paddleVisualW * (260 / 188));

  return (
    <View
      testID="branded-splash-overlay"
      onLayout={handleLayout}
      pointerEvents={exitPhase === 'fadingCurtain' ? 'none' : 'auto'}
      style={[styles.container, { opacity: curtainOpacity }]}
      accessibilityLabel="Pickleball"
    >
      <StatusBar style="dark" />

      {/* Smooth yellow full-screen wash at Scene 3 -> Scene 4 handoff */}
      {yellowScreenWashOpacity > 0.005 && (
        <View
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: SPLASH_BRAND_YELLOW, opacity: yellowScreenWashOpacity },
          ]}
        />
      )}

      {/* Scene 2 subtle kinetic contact ring */}
      {rippleOpacity > 0.01 && (
        <div
          style={{
            position: 'absolute',
            left: '50%',
            top: '50%',
            width: metrics.baseBallSize,
            height: metrics.baseBallSize,
            marginLeft: -metrics.baseBallSize / 2,
            marginTop: -metrics.baseBallSize / 2,
            borderRadius: '50%',
            border: `2.5px solid ${SPLASH_BRAND_GREEN}`,
            boxShadow: `0 0 0 1.5px rgba(4, 44, 103, 0.25)`,
            transform: `scale(${rippleScale.toFixed(4)})`,
            opacity: rippleOpacity,
            pointerEvents: 'none',
          }}
        />
      )}

      {/* Stage 4 & 5 Official Brand Mark & Progressive Wordmark Lockup */}
      <div
        style={{
          position: 'absolute',
          left: stageBoxLeft,
          top: stageBoxTop,
          width: metrics.logoWidth,
          height: metrics.logoHeight,
          opacity: logoGroupExitOpacity,
          transform: `scale(${logoGroupExitScale.toFixed(4)})`,
          pointerEvents: 'none',
        }}
      >
        {/* Official green paddle emblem + 'i' stem rising smoothly into place */}
        {paddleMarkP > 0.005 && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              opacity: paddleMarkP * (1 - fullLogoLockP),
              transform: `translate(${lerp(-14, 0, paddleMarkP).toFixed(2)}px, ${lerp(18, 0, paddleMarkP).toFixed(2)}px) scale(${lerp(0.92, 1, paddleMarkP).toFixed(4)})`,
            }}
          >
            <MetroLayerImage source={LOGO_PADDLE_MARK_IMAGE} width={metrics.logoWidth} height={metrics.logoHeight} />
          </div>
        )}

        {/* Green & navy trajectory swooshes sweeping left-to-right from paddle to ball crest */}
        {swooshP > 0.005 && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              opacity: clamp01(swooshP * 1.4) * (1 - fullLogoLockP),
              clipPath: `inset(0 ${((1 - swooshP) * 100).toFixed(2)}% 0 0)`,
              WebkitClipPath: `inset(0 ${((1 - swooshP) * 100).toFixed(2)}% 0 0)`,
            }}
          >
            <MetroLayerImage source={LOGO_SWOOSH_IMAGE} width={metrics.logoWidth} height={metrics.logoHeight} />
          </div>
        )}

        {/* Progressive letter-by-letter official serif wordmark reveal */}
        {t >= SCENE_TIMELINE.wordmarkStart && fullLogoLockP < 0.99 && (
          <div style={{ position: 'absolute', inset: 0, opacity: 1 - fullLogoLockP }}>
            {WORDMARK_GLYPH_SLICES.map((glyph) => {
              const gStart = SCENE_TIMELINE.wordmarkStart + glyph.delayMs;
              const gp = easeOutCubic(segmentProgress(t, gStart, gStart + SCENE_TIMELINE.wordmarkLetterDuration));
              if (gp <= 0.005) return null;
              const sliceLeft = glyph.x0 * metrics.scaleUnit;
              const sliceWidth = (glyph.x1 - glyph.x0) * metrics.scaleUnit;
              return (
                <div
                  key={glyph.key}
                  style={{
                    position: 'absolute',
                    left: sliceLeft,
                    top: 0,
                    width: sliceWidth,
                    height: metrics.logoHeight,
                    overflow: 'hidden',
                    opacity: gp,
                    transform: `translateY(${lerp(9, 0, gp).toFixed(2)}px) scale(${lerp(0.93, 1, gp).toFixed(4)})`,
                    transformOrigin: 'center bottom',
                  }}
                >
                  <div style={{ position: 'absolute', left: -sliceLeft, top: 0, width: metrics.logoWidth, height: metrics.logoHeight }}>
                    <MetroLayerImage source={LOGO_WORDMARK_IMAGE} width={metrics.logoWidth} height={metrics.logoHeight} />
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Complete unified official Pickleball logo composite */}
        {fullLogoLockP > 0.005 && (
          <div style={{ position: 'absolute', inset: 0, opacity: fullLogoLockP }}>
            <FullLogoLayer logoWidth={metrics.logoWidth} logoHeight={metrics.logoHeight} opacity={1} />
          </div>
        )}
      </div>

      {/* Scene 2 Brand Pickleball Paddle entering from left & striking ball rim cleanly */}
      {paddleOpacity > 0.005 && (
        <div
          style={{
            position: 'absolute',
            left: '50%',
            top: '50%',
            width: paddleVisualW,
            height: paddleVisualH,
            marginLeft: -paddleVisualW * 0.56,
            marginTop: -paddleVisualH * 0.42,
            opacity: paddleOpacity,
            transformOrigin: '42% 84%',
            transform: `translate3d(${paddleTx.toFixed(2)}px, ${paddleTy.toFixed(2)}px, 0) rotate(${paddleDeg.toFixed(2)}deg) scale(${paddleScale.toFixed(4)})`,
            willChange: 'transform, opacity',
            pointerEvents: 'none',
          }}
        >
          {renderPaddleSvg(paddleVisualW, paddleVisualH)}
        </div>
      )}

      {/* Centered Pickleball (Scenes 1 -> 2 -> 3 -> 4 Crest Return) */}
      {activeBallOpacity > 0.005 && (
        <div
          style={{
            position: 'absolute',
            left: '50%',
            top: '50%',
            width: ballRenderSize,
            height: ballRenderSize,
            marginLeft: -ballRenderSize / 2,
            marginTop: -ballRenderSize / 2,
            opacity: activeBallOpacity * logoGroupExitOpacity,
            transform: `translate3d(${ballTx.toFixed(2)}px, ${ballTy.toFixed(2)}px, 0) scale(${(effectiveBallScale * impactScaleX).toFixed(4)}, ${(effectiveBallScale * impactScaleY).toFixed(4)}) rotate(${ballTiltDeg.toFixed(2)}deg)`,
            pointerEvents: 'none',
          }}
        >
          {renderPickleballSvg(ballRenderSize, ballSpinRad, ballDepthShade)}
        </div>
      )}
    </View>
  );
}

interface MetroLayerImageProps {
  source: number;
  width: number;
  height: number;
}

function MetroLayerImage({ source, width, height }: MetroLayerImageProps) {
  return <Image source={source} style={{ width, height }} resizeMode="contain" fadeDuration={0} />;
}

function FullLogoLayer({ logoWidth, logoHeight, opacity }: { logoWidth: number; logoHeight: number; opacity: number }) {
  return (
    <Image
      source={FULL_LOGO_IMAGE}
      style={{ width: logoWidth, height: logoHeight, opacity }}
      resizeMode="contain"
      fadeDuration={0}
      accessibilityLabel="Pickleball logo"
    />
  );
}

const styles = StyleSheet.create({
  container: {
    ...StyleSheet.absoluteFill,
    position: 'fixed' as unknown as 'absolute',
    backgroundColor: BRANDED_SPLASH_BG,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    zIndex: 99999,
  },
});
