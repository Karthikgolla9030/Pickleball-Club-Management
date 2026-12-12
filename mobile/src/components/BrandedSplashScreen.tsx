import React, { useEffect, useRef } from 'react';
import {
  Animated,
  Image,
  Platform,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';

export const BRANDED_SPLASH_BG = '#00B562';
const LOGO_ASPECT_RATIO = 648 / 316;

const WHITE_LOGO_SOURCE = require('../../assets/pickleball_logo_white.png');

export interface BrandedSplashScreenProps {
  /** When false, plays a quick fade-out transition before invoking onHidden. */
  visible?: boolean;
  /** Invoked after the fade-out completes so the parent can unmount the overlay. */
  onHidden?: () => void;
}

/**
 * Full-screen emerald green splash screen with centered pure-white Pickleball logo.
 * Mirrors the native launch screen to guarantee flicker-free transitions across iOS, Android, and Web.
 */
export function BrandedSplashScreen({
  visible = true,
  onHidden,
}: BrandedSplashScreenProps) {
  const { width } = useWindowDimensions();
  const opacity = useRef(new Animated.Value(1)).current;
  const hasFadedRef = useRef(false);

  const logoWidth = Math.min(Math.round(width * 0.5), 220);
  const logoHeight = Math.round(logoWidth / LOGO_ASPECT_RATIO);

  useEffect(() => {
    if (visible || hasFadedRef.current) return;
    hasFadedRef.current = true;
    Animated.timing(opacity, {
      toValue: 0,
      duration: 200,
      useNativeDriver: Platform.OS !== 'web',
    }).start(() => {
      onHidden?.();
    });
  }, [visible, opacity, onHidden]);

  return (
    <Animated.View
      style={[styles.container, { opacity }]}
      pointerEvents={visible ? 'auto' : 'none'}
      accessibilityLabel="Pickleball"
    >
      <StatusBar style="light" />
      <View style={styles.logoFrame}>
        <Image
          source={WHITE_LOGO_SOURCE}
          style={{ width: logoWidth, height: logoHeight }}
          resizeMode="contain"
          fadeDuration={0}
          accessibilityLabel="Pickleball logo"
        />
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    ...StyleSheet.absoluteFill,
    backgroundColor: BRANDED_SPLASH_BG,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 9999,
  },
  logoFrame: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
