import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Image,
  StyleSheet,
  useWindowDimensions,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import {
  BRANDED_SPLASH_BG,
  BrandedSplashScreenProps,
  computeSplashLogoMetrics,
  FULL_LOGO_IMAGE,
  LOGO_PADDLE_MARK_IMAGE,
  LOGO_SWOOSH_IMAGE,
  LOGO_WORDMARK_IMAGE,
  OFFICIAL_BALL_IMAGE,
  OFFICIAL_PADDLE_IMAGE,
  SPLASH_BRAND_GREEN,
  SPLASH_BRAND_YELLOW,
  STATIC_SPLASH_ASPECT_RATIO,
  WORDMARK_GLYPH_SLICES,
} from './splashBrandingConfig';

export { BRANDED_SPLASH_BG, STATIC_SPLASH_ASPECT_RATIO };
export type { BrandedSplashScreenProps };

/**
 * Native Android/iOS 5-Scene Branded Intro following static OS launch splash handoff:
 *  1. Centered official Pickleball enters smoothly on #FFFFFF
 *  2. Brand paddle swings in from left, strikes ball with impact squash & ripple
 *  3. Ball spins and zooms continuously toward viewer until yellow fills the viewport
 *  4. Yellow ball pulls cleanly into logo crest while paddle mark, swooshes, and
 *     letter-by-letter "Pickleball" wordmark assemble seamlessly
 *  5. Complete official logo settles briefly, dissolves onto #FFFFFF, and unveils app
 */
export function BrandedSplashScreen({
  readyToDismiss = false,
  onFirstFrame,
  onReadyToRevealApp,
  onHidden,
}: BrandedSplashScreenProps) {
  const { width, height } = useWindowDimensions();
  const metrics = useMemo(() => computeSplashLogoMetrics(width, height), [width, height]);

  const [animationCompleted, setAnimationCompleted] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(false);
  const [reduceMotionChecked, setReduceMotionChecked] = useState(false);

  const curtainOpacity = useRef(new Animated.Value(1)).current;
  const logoGroupOpacity = useRef(new Animated.Value(1)).current;
  const logoGroupScale = useRef(new Animated.Value(1)).current;

  const initialNativeBallScale = 72 / Math.max(metrics.baseBallSize, 1);
  const ballOpacity = useRef(new Animated.Value(1)).current;
  const ballScaleX = useRef(new Animated.Value(initialNativeBallScale)).current;
  const ballScaleY = useRef(new Animated.Value(initialNativeBallScale)).current;
  const ballTx = useRef(new Animated.Value(0)).current;
  const ballTy = useRef(new Animated.Value(0)).current;
  const ballSpinTurns = useRef(new Animated.Value(0)).current;

  const paddleOpacity = useRef(new Animated.Value(0)).current;
  const paddleTx = useRef(new Animated.Value(-Math.min(width * 0.36, 240))).current;
  const paddleTy = useRef(new Animated.Value(40)).current;
  const paddleRotate = useRef(new Animated.Value(-24)).current;
  const paddleScale = useRef(new Animated.Value(0.94)).current;

  const rippleOpacity = useRef(new Animated.Value(0)).current;
  const rippleScale = useRef(new Animated.Value(0.55)).current;

  const yellowWashOpacity = useRef(new Animated.Value(0)).current;
  const paddleMarkOpacity = useRef(new Animated.Value(0)).current;
  const paddleMarkTy = useRef(new Animated.Value(18)).current;
  const paddleMarkTx = useRef(new Animated.Value(-14)).current;
  const paddleMarkScale = useRef(new Animated.Value(0.92)).current;

  const swooshRevealWidth = useRef(new Animated.Value(0)).current;
  const swooshOpacity = useRef(new Animated.Value(0)).current;
  const fullLogoOpacity = useRef(new Animated.Value(0)).current;

  const letterAnimValues = useRef(
    WORDMARK_GLYPH_SLICES.map(() => ({
      opacity: new Animated.Value(0),
      ty: new Animated.Value(9),
      scale: new Animated.Value(0.93),
    }))
  ).current;

  const hasStartedRef = useRef(false);
  const hasDismissedRef = useRef(false);
  const hasReportedLayoutRef = useRef(false);

  useEffect(() => {
    let active = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (!active) return;
        setReduceMotion(enabled);
        setReduceMotionChecked(true);
      })
      .catch(() => {
        if (!active) return;
        setReduceMotion(false);
        setReduceMotionChecked(true);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!reduceMotionChecked || hasStartedRef.current) return;
    hasStartedRef.current = true;

    if (reduceMotion) {
      const reducedAnim = Animated.sequence([
        Animated.parallel([
          Animated.timing(ballScaleX, {
            toValue: 1,
            duration: 380,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
          Animated.timing(ballScaleY, {
            toValue: 1,
            duration: 380,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
        ]),
        Animated.delay(220),
        Animated.parallel([
          Animated.timing(fullLogoOpacity, {
            toValue: 1,
            duration: 500,
            easing: Easing.inOut(Easing.cubic),
            useNativeDriver: true,
          }),
          Animated.timing(ballOpacity, {
            toValue: 0,
            duration: 420,
            easing: Easing.inOut(Easing.cubic),
            useNativeDriver: true,
          }),
        ]),
        Animated.delay(550),
      ]);
      reducedAnim.start(() => setAnimationCompleted(true));
      return () => reducedAnim.stop();
    }

    const anim = Animated.sequence([
      // Scene 1: Settle centered ball smoothly from native splash size
      Animated.parallel([
        Animated.timing(ballScaleX, {
          toValue: 1,
          duration: 620,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(ballScaleY, {
          toValue: 1,
          duration: 620,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
      ]),
      // Scene 2: Paddle enters from left, winds up, and strikes ball
      Animated.parallel([
        Animated.timing(paddleOpacity, {
          toValue: 1,
          duration: 340,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(paddleTx, {
          toValue: -metrics.baseBallSize * 1.05,
          duration: 500,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(paddleTy, {
          toValue: 10,
          duration: 500,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(paddleRotate, {
          toValue: -36,
          duration: 500,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(paddleScale, {
          toValue: 1,
          duration: 500,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.sequence([
          Animated.delay(340),
          Animated.timing(ballTx, {
            toValue: 6,
            duration: 180,
            easing: Easing.inOut(Easing.cubic),
            useNativeDriver: true,
          }),
        ]),
      ]),
      // Forward drive swing into ball contact
      Animated.parallel([
        Animated.timing(paddleTx, {
          toValue: -metrics.baseBallSize * 0.62,
          duration: 180,
          easing: Easing.inOut(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(paddleTy, {
          toValue: 6,
          duration: 180,
          easing: Easing.inOut(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(paddleRotate, {
          toValue: 4,
          duration: 180,
          easing: Easing.inOut(Easing.cubic),
          useNativeDriver: true,
        }),
      ]),
      // Contact impact + continuous ball launch toward viewer (Scene 2 follow-through + Scene 3)
      Animated.parallel([
        Animated.timing(ballTx, {
          toValue: 0,
          duration: 240,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        // Impact squash + continuous launch zoom filling viewport
        Animated.sequence([
          Animated.parallel([
            Animated.timing(ballScaleX, {
              toValue: 0.88,
              duration: 75,
              easing: Easing.out(Easing.quad),
              useNativeDriver: true,
            }),
            Animated.timing(ballScaleY, {
              toValue: 1.12,
              duration: 75,
              easing: Easing.out(Easing.quad),
              useNativeDriver: true,
            }),
          ]),
          Animated.parallel([
            Animated.timing(ballScaleX, {
              toValue: metrics.fullViewportScale,
              duration: 1920,
              easing: Easing.bezier(0.38, 0.02, 0.25, 1),
              useNativeDriver: true,
            }),
            Animated.timing(ballScaleY, {
              toValue: metrics.fullViewportScale,
              duration: 1920,
              easing: Easing.bezier(0.38, 0.02, 0.25, 1),
              useNativeDriver: true,
            }),
          ]),
        ]),
        Animated.timing(ballSpinTurns, {
          toValue: 2,
          duration: 1995,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.sequence([
          Animated.delay(1520),
          Animated.timing(yellowWashOpacity, {
            toValue: 1,
            duration: 360,
            easing: Easing.inOut(Easing.cubic),
            useNativeDriver: true,
          }),
        ]),
        // Subtle kinetic contact ring
        Animated.parallel([
          Animated.timing(rippleScale, {
            toValue: 1.95,
            duration: 360,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
          Animated.sequence([
            Animated.timing(rippleOpacity, {
              toValue: 0.58,
              duration: 45,
              useNativeDriver: true,
            }),
            Animated.timing(rippleOpacity, {
              toValue: 0,
              duration: 315,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: true,
            }),
          ]),
        ]),
        // Paddle follow-through and recede
        Animated.parallel([
          Animated.timing(paddleRotate, {
            toValue: 34,
            duration: 320,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
          Animated.timing(paddleTx, {
            toValue: -metrics.baseBallSize * 1.25,
            duration: 320,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
          Animated.timing(paddleScale, {
            toValue: 0.84,
            duration: 320,
            useNativeDriver: true,
          }),
          Animated.timing(paddleOpacity, {
            toValue: 0,
            duration: 300,
            useNativeDriver: true,
          }),
        ]),
      ]),
      // Scene 4: Full-screen yellow ball contracts smoothly into official logo crest + progressive brand reveal
      Animated.parallel([
        Animated.timing(yellowWashOpacity, {
          toValue: 0,
          duration: 280,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(ballScaleX, {
          toValue: metrics.crestBallScale,
          duration: 800,
          easing: Easing.inOut(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(ballScaleY, {
          toValue: metrics.crestBallScale,
          duration: 800,
          easing: Easing.inOut(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(ballTy, {
          toValue: metrics.crestOffsetY,
          duration: 800,
          easing: Easing.inOut(Easing.cubic),
          useNativeDriver: true,
        }),
        // Paddle mark rises smoothly
        Animated.sequence([
          Animated.delay(380),
          Animated.parallel([
            Animated.timing(paddleMarkOpacity, {
              toValue: 1,
              duration: 460,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: true,
            }),
            Animated.timing(paddleMarkTy, {
              toValue: 0,
              duration: 560,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: true,
            }),
            Animated.timing(paddleMarkTx, {
              toValue: 0,
              duration: 560,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: true,
            }),
            Animated.timing(paddleMarkScale, {
              toValue: 1,
              duration: 560,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: true,
            }),
          ]),
        ]),
        // Swooshes sweep left-to-right across from paddle to crest
        Animated.sequence([
          Animated.delay(520),
          Animated.parallel([
            Animated.timing(swooshOpacity, {
              toValue: 1,
              duration: 240,
              useNativeDriver: true,
            }),
            Animated.timing(swooshRevealWidth, {
              toValue: metrics.logoWidth,
              duration: 680,
              easing: Easing.inOut(Easing.cubic),
              useNativeDriver: false,
            }),
          ]),
        ]),
        // Progressive letter-by-letter "Pickleball" wordmark
        Animated.stagger(
          72,
          letterAnimValues.map((lv) =>
            Animated.parallel([
              Animated.timing(lv.opacity, {
                toValue: 1,
                duration: 270,
                easing: Easing.out(Easing.cubic),
                useNativeDriver: true,
              }),
              Animated.timing(lv.ty, {
                toValue: 0,
                duration: 270,
                easing: Easing.out(Easing.cubic),
                useNativeDriver: true,
              }),
              Animated.timing(lv.scale, {
                toValue: 1,
                duration: 270,
                easing: Easing.out(Easing.cubic),
                useNativeDriver: true,
              }),
            ])
          ).map((a, idx) =>
            idx === 0
              ? Animated.sequence([Animated.delay(700), a])
              : a
          )
        ),
      ]),
      // Lock unified official logo cleanly + hold calmly (Scene 5)
      Animated.parallel([
        Animated.timing(fullLogoOpacity, {
          toValue: 1,
          duration: 200,
          easing: Easing.linear,
          useNativeDriver: true,
        }),
        Animated.timing(ballOpacity, {
          toValue: 0,
          duration: 200,
          easing: Easing.linear,
          useNativeDriver: true,
        }),
      ]),
      Animated.delay(600),
    ]);

    anim.start(() => setAnimationCompleted(true));
    return () => anim.stop();
  }, [
    reduceMotionChecked,
    reduceMotion,
    metrics.baseBallSize,
    metrics.crestBallScale,
    metrics.crestOffsetY,
    metrics.fullViewportScale,
    metrics.logoWidth,
    ballOpacity,
    ballScaleX,
    ballScaleY,
    ballSpinTurns,
    ballTx,
    ballTy,
    fullLogoOpacity,
    letterAnimValues,
    paddleMarkOpacity,
    paddleMarkScale,
    paddleMarkTx,
    paddleMarkTy,
    paddleOpacity,
    paddleRotate,
    paddleScale,
    paddleTx,
    paddleTy,
    rippleOpacity,
    rippleScale,
    swooshOpacity,
    swooshRevealWidth,
    yellowWashOpacity,
  ]);

  // Scene 5 smooth zero-ghost exit: dissolve logo onto #FFFFFF first, reveal ready app behind curtain, fade curtain out
  useEffect(() => {
    if (!animationCompleted || !readyToDismiss || hasDismissedRef.current) return;
    hasDismissedRef.current = true;

    Animated.parallel([
      Animated.timing(logoGroupOpacity, {
        toValue: 0,
        duration: 210,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.timing(logoGroupScale, {
        toValue: 0.985,
        duration: 210,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
    ]).start(() => {
      onReadyToRevealApp?.();
      Animated.timing(curtainOpacity, {
        toValue: 0,
        duration: 260,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }).start(() => {
        onHidden?.();
      });
    });
  }, [animationCompleted, readyToDismiss, logoGroupOpacity, logoGroupScale, curtainOpacity, onReadyToRevealApp, onHidden]);

  const handleLayout = () => {
    if (hasReportedLayoutRef.current) return;
    hasReportedLayoutRef.current = true;
    onFirstFrame?.();
  };

  const ballSpinDeg = ballSpinTurns.interpolate({
    inputRange: [0, 2],
    outputRange: ['0deg', '720deg'],
  });
  const paddleRotateDeg = paddleRotate.interpolate({
    inputRange: [-60, 40],
    outputRange: ['-60deg', '40deg'],
  });

  const paddleVisualW = Math.round(metrics.baseBallSize * 1.65);

  return (
    <Animated.View
      testID="branded-splash-overlay"
      onLayout={handleLayout}
      style={[styles.container, { opacity: curtainOpacity }]}
      pointerEvents={animationCompleted && readyToDismiss ? 'none' : 'auto'}
      accessibilityLabel="Pickleball"
    >
      <StatusBar style="dark" />

      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          { backgroundColor: SPLASH_BRAND_YELLOW, opacity: yellowWashOpacity },
        ]}
        pointerEvents="none"
      />

      <Animated.View
        pointerEvents="none"
        style={{
          position: 'absolute',
          width: metrics.baseBallSize,
          height: metrics.baseBallSize,
          borderRadius: metrics.baseBallSize / 2,
          borderWidth: 2.5,
          borderColor: SPLASH_BRAND_GREEN,
          opacity: rippleOpacity,
          transform: [{ scale: rippleScale }],
        }}
      />

      {/* Official Stage 4 & 5 Brand Lockup */}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.stageBox,
          {
            width: metrics.logoWidth,
            height: metrics.logoHeight,
            opacity: logoGroupOpacity,
            transform: [{ scale: logoGroupScale }],
          },
        ]}
      >
        <Animated.Image
          source={LOGO_PADDLE_MARK_IMAGE}
          style={[
            styles.layerFill,
            {
              width: metrics.logoWidth,
              height: metrics.logoHeight,
              opacity: paddleMarkOpacity,
              transform: [
                { translateX: paddleMarkTx },
                { translateY: paddleMarkTy },
                { scale: paddleMarkScale },
              ],
            },
          ]}
          resizeMode="contain"
          fadeDuration={0}
        />

        <Animated.View
          style={[
            styles.layerFill,
            {
              width: metrics.logoWidth,
              height: metrics.logoHeight,
              opacity: swooshOpacity,
            },
          ]}
        >
          <Animated.View
            style={{
              width: swooshRevealWidth,
              height: metrics.logoHeight,
              overflow: 'hidden',
            }}
          >
            <Image
              source={LOGO_SWOOSH_IMAGE}
              style={{ width: metrics.logoWidth, height: metrics.logoHeight }}
              resizeMode="contain"
              fadeDuration={0}
            />
          </Animated.View>
        </Animated.View>

        {WORDMARK_GLYPH_SLICES.map((glyph, index) => {
          const sliceLeft = glyph.x0 * metrics.scaleUnit;
          const sliceWidth = (glyph.x1 - glyph.x0) * metrics.scaleUnit;
          const animVal = letterAnimValues[index];
          return (
            <Animated.View
              key={glyph.key}
              style={{
                position: 'absolute',
                left: sliceLeft,
                top: 0,
                width: sliceWidth,
                height: metrics.logoHeight,
                overflow: 'hidden',
                opacity: animVal.opacity,
                transform: [{ translateY: animVal.ty }, { scale: animVal.scale }],
              }}
            >
              <Image
                source={LOGO_WORDMARK_IMAGE}
                style={{
                  position: 'absolute',
                  left: -sliceLeft,
                  top: 0,
                  width: metrics.logoWidth,
                  height: metrics.logoHeight,
                }}
                resizeMode="contain"
                fadeDuration={0}
              />
            </Animated.View>
          );
        })}

        <Animated.Image
          source={FULL_LOGO_IMAGE}
          style={[
            styles.layerFill,
            {
              width: metrics.logoWidth,
              height: metrics.logoHeight,
              opacity: fullLogoOpacity,
            },
          ]}
          resizeMode="contain"
          fadeDuration={0}
          accessibilityLabel="Pickleball logo"
        />
      </Animated.View>

      {/* Brand Paddle striking left rim cleanly behind launching ball */}
      <Animated.Image
        source={OFFICIAL_PADDLE_IMAGE}
        style={{
          position: 'absolute',
          width: paddleVisualW,
          height: paddleVisualW,
          opacity: paddleOpacity,
          transform: [
            { translateX: paddleTx },
            { translateY: paddleTy },
            { rotate: paddleRotateDeg },
            { scale: paddleScale },
          ],
        }}
        resizeMode="contain"
        fadeDuration={0}
      />

      {/* Active 512px Pickleball (Scenes 1 -> 2 -> 3 -> 4) */}
      <Animated.Image
        source={OFFICIAL_BALL_IMAGE}
        style={{
          position: 'absolute',
          width: metrics.baseBallSize,
          height: metrics.baseBallSize,
          opacity: ballOpacity,
          transform: [
            { translateX: ballTx },
            { translateY: ballTy },
            { scaleX: ballScaleX },
            { scaleY: ballScaleY },
            { rotate: ballSpinDeg },
          ],
        }}
        resizeMode="contain"
        fadeDuration={0}
      />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    ...StyleSheet.absoluteFill,
    backgroundColor: BRANDED_SPLASH_BG,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    zIndex: 99999,
  },
  stageBox: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  layerFill: {
    position: 'absolute',
    left: 0,
    top: 0,
  },
});
