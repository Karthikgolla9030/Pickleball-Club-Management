import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Platform,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';

export const BRANDED_SPLASH_BG = '#FFFFFF';
const SOURCE_WIDTH = 657;
const SOURCE_HEIGHT = 322;
const LOGO_ASPECT_RATIO = SOURCE_WIDTH / SOURCE_HEIGHT;

// Coordinates matching mobile/assets/pickleball_splash_ball.png inside 657x322 source canvas
const BALL_SOURCE_SIZE = 100;
const BALL_SOURCE_OFFSET_X = 278;
const BALL_SOURCE_OFFSET_Y = 47;
const BALL_SOURCE_CENTER_Y = 97;

const BALL_IMAGE = require('../../assets/pickleball_splash_ball.png');
const SWOOSH_IMAGE = require('../../assets/pickleball_splash_swoosh.png');
const WORDMARK_IMAGE = require('../../assets/pickleball_splash_wordmark.png');
const FULL_LOGO_IMAGE = require('../../assets/pickleball_logo_transparent.png');

export interface BrandedSplashScreenProps {
  /** Whether app initialization and initial route resolution are ready for handoff. */
  readyToDismiss?: boolean;
  /** Invoked when the first splash frame lays out so native/HTML static splash can hide seamlessly. */
  onFirstFrame?: () => void;
  /** Invoked after the Stage 4 hold and fade-out completes so the overlay can unmount. */
  onHidden?: () => void;
}

/**
 * 4-stage animated branded splash screen on pure white (#FFFFFF):
 *  1. Centered Pickleball symbol appears cleanly (matching native launch icon coordinate)
 *  2. Symbol smoothly grows with fluid easing
 *  3. Symbol glides into emblem crest as paddle, swooshes, and "Pickleball" wordmark reveal
 *  4. Complete official logo rests centered briefly, then fades smoothly into the app
 */
export function BrandedSplashScreen({
  readyToDismiss = false,
  onFirstFrame,
  onHidden,
}: BrandedSplashScreenProps) {
  const { width } = useWindowDimensions();
  const [animationCompleted, setAnimationCompleted] = useState(false);

  const logoWidth = Math.min(Math.round(width * 0.68), 270);
  const scaleUnit = logoWidth / SOURCE_WIDTH;
  const logoHeight = Math.round(SOURCE_HEIGHT * scaleUnit);

  const ballBoxSize = BALL_SOURCE_SIZE * scaleUnit;
  const ballLeft = BALL_SOURCE_OFFSET_X * scaleUnit;
  const ballTop = BALL_SOURCE_OFFSET_Y * scaleUnit;
  const ballCenterShiftY = logoHeight / 2 - BALL_SOURCE_CENTER_Y * scaleUnit;
  const ballStartScale = 72 / Math.max(ballBoxSize, 1);
  const ballPeakScale = ballStartScale * 1.18;

  const containerOpacity = useRef(new Animated.Value(1)).current;
  const ballScale = useRef(new Animated.Value(ballStartScale)).current;
  const ballTranslateY = useRef(new Animated.Value(ballCenterShiftY)).current;
  const swooshOpacity = useRef(new Animated.Value(0)).current;
  const swooshTranslateX = useRef(new Animated.Value(-16)).current;
  const swooshScale = useRef(new Animated.Value(0.94)).current;
  const wordmarkOpacity = useRef(new Animated.Value(0)).current;
  const wordmarkScaleX = useRef(new Animated.Value(0.88)).current;
  const wordmarkTranslateX = useRef(new Animated.Value(12)).current;
  const wordmarkTranslateY = useRef(new Animated.Value(6)).current;
  const fullLogoOpacity = useRef(new Animated.Value(0)).current;

  const hasStartedAnimRef = useRef(false);
  const hasDismissedRef = useRef(false);
  const hasReportedLayoutRef = useRef(false);

  const useNative = Platform.OS !== 'web';

  useEffect(() => {
    if (hasStartedAnimRef.current) return;
    hasStartedAnimRef.current = true;

    const anim = Animated.sequence([
      // Stage 1-2: Brief hold at native handoff size, then smooth symbol expansion at screen center
      Animated.delay(90),
      Animated.timing(ballScale, {
        toValue: ballPeakScale,
        duration: 280,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: useNative,
      }),
      // Stage 3: Symbol settles into crest while paddle swooshes and Pickleball wordmark reveal
      Animated.parallel([
        Animated.timing(ballTranslateY, {
          toValue: 0,
          duration: 460,
          easing: Easing.inOut(Easing.cubic),
          useNativeDriver: useNative,
        }),
        Animated.timing(ballScale, {
          toValue: 1,
          duration: 460,
          easing: Easing.inOut(Easing.cubic),
          useNativeDriver: useNative,
        }),
        Animated.sequence([
          Animated.delay(80),
          Animated.parallel([
            Animated.timing(swooshOpacity, {
              toValue: 1,
              duration: 380,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: useNative,
            }),
            Animated.timing(swooshTranslateX, {
              toValue: 0,
              duration: 420,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: useNative,
            }),
            Animated.timing(swooshScale, {
              toValue: 1,
              duration: 420,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: useNative,
            }),
          ]),
        ]),
        Animated.sequence([
          Animated.delay(140),
          Animated.parallel([
            Animated.timing(wordmarkOpacity, {
              toValue: 1,
              duration: 380,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: useNative,
            }),
            Animated.timing(wordmarkScaleX, {
              toValue: 1,
              duration: 420,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: useNative,
            }),
            Animated.timing(wordmarkTranslateX, {
              toValue: 0,
              duration: 420,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: useNative,
            }),
            Animated.timing(wordmarkTranslateY, {
              toValue: 0,
              duration: 400,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: useNative,
            }),
          ]),
        ]),
      ]),
      // Stage 4: Lock full composite crispness and hold completed official logo briefly
      Animated.timing(fullLogoOpacity, {
        toValue: 1,
        duration: 140,
        easing: Easing.linear,
        useNativeDriver: useNative,
      }),
      Animated.delay(360),
    ]);

    anim.start(() => {
      setAnimationCompleted(true);
    });

    return () => {
      anim.stop();
    };
  }, [
    ballPeakScale,
    ballScale,
    ballTranslateY,
    fullLogoOpacity,
    swooshOpacity,
    swooshScale,
    swooshTranslateX,
    useNative,
    wordmarkOpacity,
    wordmarkScaleX,
    wordmarkTranslateX,
    wordmarkTranslateY,
  ]);

  useEffect(() => {
    if (!animationCompleted || !readyToDismiss || hasDismissedRef.current) return;
    hasDismissedRef.current = true;
    Animated.timing(containerOpacity, {
      toValue: 0,
      duration: 220,
      easing: Easing.out(Easing.quad),
      useNativeDriver: useNative,
    }).start(() => {
      onHidden?.();
    });
  }, [animationCompleted, readyToDismiss, containerOpacity, onHidden, useNative]);

  const handleLayout = () => {
    if (hasReportedLayoutRef.current) return;
    hasReportedLayoutRef.current = true;
    onFirstFrame?.();
  };

  return (
    <Animated.View
      onLayout={handleLayout}
      style={[styles.container, { opacity: containerOpacity }]}
      pointerEvents={animationCompleted && readyToDismiss ? 'none' : 'auto'}
      accessibilityLabel="Pickleball"
    >
      <StatusBar style="dark" />
      <View style={[styles.stageBox, { width: logoWidth, height: logoHeight }]}>
        <Animated.Image
          source={SWOOSH_IMAGE}
          style={[
            styles.layerFill,
            {
              width: logoWidth,
              height: logoHeight,
              opacity: swooshOpacity,
              transform: [{ translateX: swooshTranslateX }, { scale: swooshScale }],
            },
          ]}
          resizeMode="contain"
          fadeDuration={0}
        />

        <Animated.Image
          source={WORDMARK_IMAGE}
          style={[
            styles.layerFill,
            {
              width: logoWidth,
              height: logoHeight,
              opacity: wordmarkOpacity,
              transform: [
                { translateX: wordmarkTranslateX },
                { translateY: wordmarkTranslateY },
                { scaleX: wordmarkScaleX },
              ],
            },
          ]}
          resizeMode="contain"
          fadeDuration={0}
        />

        <Animated.Image
          source={BALL_IMAGE}
          style={{
            position: 'absolute',
            left: ballLeft,
            top: ballTop,
            width: ballBoxSize,
            height: ballBoxSize,
            transform: [{ translateY: ballTranslateY }, { scale: ballScale }],
          }}
          resizeMode="contain"
          fadeDuration={0}
        />

        <Animated.Image
          source={FULL_LOGO_IMAGE}
          style={[
            styles.layerFill,
            {
              width: logoWidth,
              height: logoHeight,
              opacity: fullLogoOpacity,
            },
          ]}
          resizeMode="contain"
          fadeDuration={0}
          accessibilityLabel="Pickleball logo"
        />
      </View>
    </Animated.View>
  );
}

export const STATIC_SPLASH_ASPECT_RATIO = LOGO_ASPECT_RATIO;

const styles = StyleSheet.create({
  container: {
    ...StyleSheet.absoluteFill,
    backgroundColor: BRANDED_SPLASH_BG,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 9999,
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
