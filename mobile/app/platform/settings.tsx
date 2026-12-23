/**
 * Aught2 Pickleball — Platform Settings Screen
 *
 * Dedicated administrative configuration interface matching the visual reference design:
 * - Top header with official Pickleball Platform Admin branding, notification bell & avatar
 * - Page title "Settings" and subtitle "Operational parameters & global configuration"
 * - Grouped white section containers:
 *   1. Platform Configuration (Operational Controls, Applications & Features)
 *   2. Legal & Help Content (Help & FAQs, Player Terms of Service, Club Terms of Service, Privacy Policy)
 *   3. Users & Access (User Management)
 * - Deep navigation into each dedicated operational and legal management workflow
 * - Fixed thumb-reachable platform bottom navigation bar with "More" active
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQueryClient } from '@tanstack/react-query';
import { setCachedPlatformBranding } from '@/services/platformBrandingStorage';
import { PLATFORM_BRANDING_QUERY_KEY } from '@/hooks/usePlatformBranding';
import { notifyPlatformDataChanged } from '@/hooks/usePlatformRealtimeSync';
import { QUERY_KEYS } from '@/constants';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  ChevronRight,
  FileCheck,
  FileText,
  Globe,
  HelpCircle,
  History,
  Lock,
  Mail,
  Pencil,
  Save,
  Server,
  Settings as SettingsIcon,
  Shield,
  ShieldCheck,
  Sliders,
  Tag,
  UserCheck,
  Users,
} from 'lucide-react-native';

import {
  AppText,
  Button,
  ErrorState,
  LoadingState,
  PlatformButton,
  PlatformShell,
} from '@/components';
import {
  PlatformReadOnlyConfig,
  PlatformRuntimeSettings,
  PlatformSettingsUpdateRequest,
  platformApplicationsApi,
} from '@/services/api/clubApplications';
import { Colors, Radius, Shadows } from '@/theme';

type SettingsView = 'menu' | 'operational';

export default function PlatformSettingsScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { width } = useWindowDimensions();

  const [currentView, setCurrentView] = useState<SettingsView>('menu');
  const [isEditing, setIsEditing] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Settings from API
  const [runtimeSettings, setRuntimeSettings] = useState<PlatformRuntimeSettings | null>(null);
  const [readOnlyConfig, setReadOnlyConfig] = useState<PlatformReadOnlyConfig | null>(null);

  // Form Draft State
  const [platformName, setPlatformName] = useState('Pickleball');
  const [supportEmail, setSupportEmail] = useState('support@pickleball.com');
  const [allowClubReg, setAllowClubReg] = useState(true);
  const [allowUserReg, setAllowUserReg] = useState(true);
  const [maintenanceMode, setMaintenanceMode] = useState(false);
  const [maxUploadMb, setMaxUploadMb] = useState(5);

  // Focus state for clean web input styling (no default black browser outline)
  const [focusedField, setFocusedField] = useState<'name' | 'email' | null>(null);

  // Confirmation Modal
  const [confirmModalVisible, setConfirmModalVisible] = useState(false);
  const [confirmReason, setConfirmReason] = useState('');

  const isWide = width >= 600;

  const syncDraftFromRuntime = useCallback((rt: PlatformRuntimeSettings) => {
    setPlatformName(rt.platform_name);
    setSupportEmail(rt.platform_support_email);
    setAllowClubReg(rt.allow_new_club_registrations);
    setAllowUserReg(rt.allow_user_registrations);
    setMaintenanceMode(rt.maintenance_mode);
    setMaxUploadMb(rt.max_upload_size_mb);
  }, []);

  const fetchSettings = useCallback(async (isRefresh = false) => {
    if (isRefresh) {
      setIsRefreshing(true);
    } else {
      setIsLoading(true);
    }
    setError(null);
    setSuccessMsg(null);

    try {
      const data = await platformApplicationsApi.getSettings();
      setRuntimeSettings(data.runtime_settings);
      setReadOnlyConfig(data.read_only_config);
      syncDraftFromRuntime(data.runtime_settings);
      if (isRefresh) {
        setIsEditing(false);
      }
    } catch (err: any) {
      const msg = err?.response?.data?.detail || err?.message || 'Failed to load platform settings';
      setError(msg);
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, [syncDraftFromRuntime]);

  useEffect(() => {
    fetchSettings();
  }, [fetchSettings]);

  // Compute dirty state
  const isPlatformNameDirty = Boolean(
    runtimeSettings && platformName.trim() !== runtimeSettings.platform_name
  );
  const isSupportEmailDirty = Boolean(
    runtimeSettings && supportEmail.trim().toLowerCase() !== runtimeSettings.platform_support_email.toLowerCase()
  );
  const isClubRegDirty = Boolean(
    runtimeSettings && allowClubReg !== runtimeSettings.allow_new_club_registrations
  );
  const isUserRegDirty = Boolean(
    runtimeSettings && allowUserReg !== runtimeSettings.allow_user_registrations
  );
  const isMaintenanceDirty = Boolean(
    runtimeSettings && maintenanceMode !== runtimeSettings.maintenance_mode
  );
  const isMaxUploadDirty = Boolean(
    runtimeSettings && maxUploadMb !== runtimeSettings.max_upload_size_mb
  );

  const hasChanges = Boolean(
    isPlatformNameDirty ||
      isSupportEmailDirty ||
      isClubRegDirty ||
      isUserRegDirty ||
      isMaintenanceDirty ||
      isMaxUploadDirty
  );

  // Real-time validation for Platform Display Name & Support Email
  const platformNameError = (() => {
    const trimmed = platformName.trim();
    if (!trimmed) return 'Platform display name is required.';
    if (trimmed.length < 2) return 'Must be at least 2 characters.';
    if (trimmed.length > 64) return 'Must not exceed 64 characters.';
    return null;
  })();

  const supportEmailError = (() => {
    const trimmed = supportEmail.trim();
    if (!trimmed) return 'Support email is required.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return 'Enter a valid email address.';
    return null;
  })();

  // Check if consequential changes are being made (e.g. pausing registrations or enabling maintenance)
  const isConsequential = Boolean(
    runtimeSettings &&
      ((runtimeSettings.allow_new_club_registrations && !allowClubReg) ||
        (runtimeSettings.allow_user_registrations && !allowUserReg) ||
        (!runtimeSettings.maintenance_mode && maintenanceMode))
  );

  const handleStartEdit = () => {
    if (runtimeSettings) {
      syncDraftFromRuntime(runtimeSettings);
    }
    setError(null);
    setSuccessMsg(null);
    setIsEditing(true);
  };

  const handleCancelEdit = () => {
    if (runtimeSettings) {
      syncDraftFromRuntime(runtimeSettings);
    }
    setError(null);
    setFocusedField(null);
    setIsEditing(false);
  };

  const handlePreSave = () => {
    setError(null);
    setSuccessMsg(null);

    if (platformNameError) {
      setError(platformNameError);
      return;
    }
    if (supportEmailError) {
      setError(supportEmailError);
      return;
    }

    if (isConsequential) {
      setConfirmReason('');
      setConfirmModalVisible(true);
    } else {
      executeSave();
    }
  };

  const executeSave = async (reason?: string) => {
    setIsSaving(true);
    setError(null);
    setConfirmModalVisible(false);

    try {
      const payload: PlatformSettingsUpdateRequest = {
        platform_name: platformName.trim(),
        platform_support_email: supportEmail.trim().toLowerCase(),
        allow_new_club_registrations: allowClubReg,
        allow_user_registrations: allowUserReg,
        maintenance_mode: maintenanceMode,
        max_upload_size_mb: maxUploadMb,
        reason: reason?.trim() || undefined,
      };

      const updated = await platformApplicationsApi.updateSettings(payload);
      setRuntimeSettings(updated.runtime_settings);
      setReadOnlyConfig(updated.read_only_config);
      syncDraftFromRuntime(updated.runtime_settings);
      setFocusedField(null);
      setIsEditing(false);
      setSuccessMsg('Settings saved and synced across portals.');

      // 1. Immediately write to persistent cache
      await setCachedPlatformBranding({
        platform_name: updated.runtime_settings.platform_name,
        platform_support_email: updated.runtime_settings.platform_support_email,
        maintenance_mode: updated.runtime_settings.maintenance_mode,
      });

      // 2. Immediately set in-memory React Query data
      queryClient.setQueryData(PLATFORM_BRANDING_QUERY_KEY, {
        platform_name: updated.runtime_settings.platform_name,
        platform_support_email: updated.runtime_settings.platform_support_email,
        maintenance_mode: updated.runtime_settings.maintenance_mode,
      });

      // 3. Invalidate settings-scoped queries without triggering redundant branding/banner bursts
      queryClient.invalidateQueries({ queryKey: ['platform-settings'] });
      notifyPlatformDataChanged();
    } catch (err: any) {
      const msg = err?.response?.data?.detail || err?.message || 'Failed to update platform settings';
      setError(msg);
    } finally {
      setIsSaving(false);
    }
  };

  const uploadSizeOptions = [2, 5, 10, 15, 25];

  return (
    <PlatformShell
      activeTab="settings"
      title={currentView === 'operational' ? 'Operational Controls' : 'Settings'}
      showBack={currentView === 'operational'}
      onBack={
        currentView === 'operational'
          ? () => {
              handleCancelEdit();
              setCurrentView('menu');
            }
          : undefined
      }
      fallbackRoute="/platform/settings"
      onRefresh={() => fetchSettings(true)}
      isRefreshing={isRefreshing}
      scrollable
    >
      {isLoading ? (
        <LoadingState message="Loading platform configuration..." />
      ) : error && !runtimeSettings ? (
        <ErrorState message={error} onRetry={() => fetchSettings(true)} />
      ) : (
        <View style={styles.container}>
          {/* ─── 1. SETTINGS OVERVIEW MENU VIEW ───────────────────────────── */}
          {currentView === 'menu' && (
            <>
              {/* Intro Subtitle */}
              <View style={styles.introSection}>
                <AppText style={styles.introText}>
                  Operational parameters & global configuration
                </AppText>
              </View>

              {/* ─── SECTION 1: PLATFORM CONFIGURATION ────────────────────────── */}
              <View style={styles.sectionContainer}>
                {/* Section Header */}
                <View style={styles.sectionHeader}>
                  <View style={styles.sectionIconWrap}>
                    <SettingsIcon size={20} color="#15803D" strokeWidth={2} />
                  </View>
                  <View style={styles.sectionTitleBlock}>
                    <AppText style={styles.sectionTitle}>Platform Configuration</AppText>
                    <AppText style={styles.sectionSubtitle}>
                      Manage core platform settings and operational controls
                    </AppText>
                  </View>
                </View>

                {/* Row 1: Operational Controls */}
                <TouchableOpacity
                  testID="row-operational-controls"
                  style={styles.navRow}
                  onPress={() => {
                    setIsEditing(false);
                    setError(null);
                    setCurrentView('operational');
                  }}
                  activeOpacity={0.7}
                >
                  <View style={styles.navRowLeft}>
                    <View style={styles.rowIconWrap}>
                      <Sliders size={18} color="#176B57" strokeWidth={2} />
                    </View>
                    <View style={styles.rowTextCol}>
                      <AppText style={styles.rowTitle}>Operational Controls</AppText>
                      <AppText style={styles.rowDesc}>
                        Registration gates, branding, upload limits & system info
                      </AppText>
                    </View>
                  </View>
                  <ChevronRight size={18} color="#94A3B8" strokeWidth={2} style={styles.chevron} />
                </TouchableOpacity>

                {/* Row 2: Applications & Features */}
                <TouchableOpacity
                  style={[styles.navRow, styles.navRowLast]}
                  onPress={() => router.push('/platform/applications' as any)}
                  activeOpacity={0.7}
                >
                  <View style={styles.navRowLeft}>
                    <View style={styles.rowIconWrap}>
                      <Building2 size={18} color="#15803D" strokeWidth={2} />
                    </View>
                    <View style={styles.rowTextCol}>
                      <AppText style={styles.rowTitle}>Applications & Features</AppText>
                      <AppText style={styles.rowDesc}>
                        Manage features, access and platform modules
                      </AppText>
                    </View>
                  </View>
                  <ChevronRight size={18} color="#94A3B8" strokeWidth={2} style={styles.chevron} />
                </TouchableOpacity>
              </View>

              {/* ─── SECTION 2: LEGAL & HELP CONTENT ─────────────────────────── */}
              <View style={styles.sectionContainer}>
                {/* Section Header */}
                <View style={styles.sectionHeader}>
                  <View style={styles.sectionIconWrap}>
                    <FileText size={20} color="#15803D" strokeWidth={2} />
                  </View>
                  <View style={styles.sectionTitleBlock}>
                    <AppText style={styles.sectionTitle}>Legal & Help Content</AppText>
                    <AppText style={styles.sectionSubtitle}>
                      Manage help content, legal documents and policies
                    </AppText>
                  </View>
                </View>

                {/* Row 1: Help & FAQs */}
                <TouchableOpacity
                  style={styles.navRow}
                  onPress={() => router.push('/platform/legal/help-faqs' as any)}
                  activeOpacity={0.7}
                >
                  <View style={styles.navRowLeft}>
                    <View style={styles.rowIconWrap}>
                      <HelpCircle size={18} color="#15803D" strokeWidth={2} />
                    </View>
                    <View style={styles.rowTextCol}>
                      <AppText style={styles.rowTitle}>Help & FAQs</AppText>
                      <AppText style={styles.rowDesc}>
                        Create and manage help articles and FAQs
                      </AppText>
                    </View>
                  </View>
                  <ChevronRight size={18} color="#94A3B8" strokeWidth={2} style={styles.chevron} />
                </TouchableOpacity>

                {/* Row 2: Player Terms of Service */}
                <TouchableOpacity
                  style={styles.navRow}
                  onPress={() => router.push('/platform/legal/player-terms' as any)}
                  activeOpacity={0.7}
                >
                  <View style={styles.navRowLeft}>
                    <View style={styles.rowIconWrap}>
                      <FileText size={18} color="#15803D" strokeWidth={2} />
                    </View>
                    <View style={styles.rowTextCol}>
                      <AppText style={styles.rowTitle}>Player Terms of Service</AppText>
                      <AppText style={styles.rowDesc}>
                        Manage player terms and version history.
                      </AppText>
                    </View>
                  </View>
                  <ChevronRight size={18} color="#94A3B8" strokeWidth={2} style={styles.chevron} />
                </TouchableOpacity>

                {/* Row 3: Player Privacy Policy */}
                <TouchableOpacity
                  style={styles.navRow}
                  onPress={() => router.push('/platform/legal/player-privacy' as any)}
                  activeOpacity={0.7}
                >
                  <View style={styles.navRowLeft}>
                    <View style={styles.rowIconWrap}>
                      <Shield size={18} color="#15803D" strokeWidth={2} />
                    </View>
                    <View style={styles.rowTextCol}>
                      <AppText style={styles.rowTitle}>Player Privacy Policy</AppText>
                      <AppText style={styles.rowDesc}>
                        Manage player privacy policy and version history.
                      </AppText>
                    </View>
                  </View>
                  <ChevronRight size={18} color="#94A3B8" strokeWidth={2} style={styles.chevron} />
                </TouchableOpacity>

                {/* Row 4: Club Terms of Service */}
                <TouchableOpacity
                  style={styles.navRow}
                  onPress={() => router.push('/platform/legal/club-terms' as any)}
                  activeOpacity={0.7}
                >
                  <View style={styles.navRowLeft}>
                    <View style={styles.rowIconWrap}>
                      <FileText size={18} color="#15803D" strokeWidth={2} />
                    </View>
                    <View style={styles.rowTextCol}>
                      <AppText style={styles.rowTitle}>Club Terms of Service</AppText>
                      <AppText style={styles.rowDesc}>
                        Manage club terms and version history.
                      </AppText>
                    </View>
                  </View>
                  <ChevronRight size={18} color="#94A3B8" strokeWidth={2} style={styles.chevron} />
                </TouchableOpacity>

                {/* Row 5: Club Privacy Policy */}
                <TouchableOpacity
                  style={styles.navRow}
                  onPress={() => router.push('/platform/legal/club-privacy' as any)}
                  activeOpacity={0.7}
                >
                  <View style={styles.navRowLeft}>
                    <View style={styles.rowIconWrap}>
                      <Shield size={18} color="#15803D" strokeWidth={2} />
                    </View>
                    <View style={styles.rowTextCol}>
                      <AppText style={styles.rowTitle}>Club Privacy Policy</AppText>
                      <AppText style={styles.rowDesc}>
                        Manage club privacy policy and version history.
                      </AppText>
                    </View>
                  </View>
                  <ChevronRight size={18} color="#94A3B8" strokeWidth={2} style={styles.chevron} />
                </TouchableOpacity>

                {/* Row 6: Club Operating Agreement */}
                <TouchableOpacity
                  style={[styles.navRow, styles.navRowLast]}
                  onPress={() => router.push('/platform/legal/club-agreement' as any)}
                  activeOpacity={0.7}
                >
                  <View style={styles.navRowLeft}>
                    <View style={styles.rowIconWrap}>
                      <FileCheck size={18} color="#15803D" strokeWidth={2} />
                    </View>
                    <View style={styles.rowTextCol}>
                      <AppText style={styles.rowTitle}>Club Operating Agreement</AppText>
                      <AppText style={styles.rowDesc}>
                        Manage club operating agreements and version history.
                      </AppText>
                    </View>
                  </View>
                  <ChevronRight size={18} color="#94A3B8" strokeWidth={2} style={styles.chevron} />
                </TouchableOpacity>
              </View>

              {/* ─── SECTION 3: USERS & ACCESS ────────────────────────────────── */}
              <View style={[styles.sectionContainer, styles.sectionContainerLast]}>
                {/* Section Header */}
                <View style={styles.sectionHeader}>
                  <View style={styles.sectionIconWrap}>
                    <UserCheck size={20} color="#15803D" strokeWidth={2} />
                  </View>
                  <View style={styles.sectionTitleBlock}>
                    <AppText style={styles.sectionTitle}>Users & Access</AppText>
                    <AppText style={styles.sectionSubtitle}>
                      Manage platform users, roles and permissions
                    </AppText>
                  </View>
                </View>

                {/* Row 1: User Management */}
                <TouchableOpacity
                  style={[styles.navRow, styles.navRowLast]}
                  onPress={() => router.push('/platform/users' as any)}
                  activeOpacity={0.7}
                >
                  <View style={styles.navRowLeft}>
                    <View style={styles.rowIconWrap}>
                      <Users size={18} color="#15803D" strokeWidth={2} />
                    </View>
                    <View style={styles.rowTextCol}>
                      <AppText style={styles.rowTitle}>User Management</AppText>
                      <AppText style={styles.rowDesc}>
                        Manage admin users and access roles
                      </AppText>
                    </View>
                  </View>
                  <ChevronRight size={18} color="#94A3B8" strokeWidth={2} style={styles.chevron} />
                </TouchableOpacity>
              </View>
            </>
          )}

          {/* ─── 2. OPERATIONAL CONTROLS SUB-VIEW ──────────────────────────── */}
          {currentView === 'operational' && (
            <View style={styles.opRoot}>
              {/* Top Mode & Action Bar */}
              <View style={styles.opTopBar}>
                <View style={styles.opTopMeta}>
                  <AppText style={styles.opTopStatusText}>
                    {isEditing ? 'Editing runtime settings' : 'Runtime settings'}
                  </AppText>
                </View>

                {!isEditing ? (
                  <TouchableOpacity
                    testID="op-edit-btn"
                    style={styles.editDetailsBtn}
                    onPress={handleStartEdit}
                    activeOpacity={0.8}
                    accessibilityRole="button"
                    accessibilityLabel="Edit Details"
                  >
                    <Pencil size={14} color={Colors.brand.primaryDark} strokeWidth={2.1} />
                    <AppText style={styles.editDetailsBtnText}>Edit Details</AppText>
                  </TouchableOpacity>
                ) : (
                  <View style={styles.editBadgePill}>
                    <AppText style={styles.editBadgePillText}>Edit Mode</AppText>
                  </View>
                )}
              </View>

              {/* Success / Error / Dirty Banners */}
              {successMsg && (
                <View style={styles.successBanner} testID="op-success-banner">
                  <CheckCircle2 size={16} color={Colors.brand.primary} />
                  <AppText style={styles.successBannerText}>{successMsg}</AppText>
                </View>
              )}

              {error && (
                <View style={styles.errorBanner} testID="op-error-banner">
                  <AlertCircle size={16} color={Colors.status.error} />
                  <AppText style={styles.errorBannerText}>{error}</AppText>
                </View>
              )}

              {/* CARD 1: REGISTRATION GATES */}
              <View style={styles.opCard}>
                <View style={styles.opCardHeader}>
                  <View style={styles.sectionIconTileGreen}>
                    <ShieldCheck size={17} color={Colors.brand.primary} strokeWidth={2} />
                  </View>
                  <View style={styles.sectionTitleBlock}>
                    <AppText style={styles.opSectionTitle}>Registration Gates</AppText>
                    <AppText style={styles.sectionSubtitle}>
                      Control public club and player onboarding
                    </AppText>
                  </View>
                </View>

                {/* Club Registration Row */}
                <View style={styles.opRow}>
                  <View style={styles.itemIconTileGreen}>
                    <Building2 size={17} color={Colors.brand.primary} strokeWidth={1.9} />
                  </View>
                  <View style={styles.settingContentCol}>
                    <AppText style={styles.settingLabel}>Club Applications</AppText>
                    <AppText style={styles.settingHint}>
                      Public club registration submissions
                    </AppText>
                  </View>
                  <View style={styles.opRowRight}>
                    <View
                      style={[
                        styles.statusPill,
                        allowClubReg ? styles.statusPillAccepting : styles.statusPillPaused,
                      ]}
                    >
                      <AppText
                        style={[
                          styles.statusPillText,
                          allowClubReg ? styles.statusPillTextAccepting : styles.statusPillTextPaused,
                        ]}
                      >
                        {allowClubReg ? 'Accepting' : 'Paused'}
                      </AppText>
                    </View>
                    {isEditing && (
                      <Switch
                        testID="op-switch-club-reg"
                        value={allowClubReg}
                        onValueChange={setAllowClubReg}
                        trackColor={{ false: '#CBD5E1', true: '#22A86B' }}
                        thumbColor="#FFFFFF"
                      />
                    )}
                  </View>
                </View>

                <View style={styles.divider} />

                {/* Player Registration Row */}
                <View style={styles.opRow}>
                  <View style={styles.itemIconTileGreen}>
                    <Users size={17} color={Colors.brand.primary} strokeWidth={1.9} />
                  </View>
                  <View style={styles.settingContentCol}>
                    <AppText style={styles.settingLabel}>Player Signups</AppText>
                    <AppText style={styles.settingHint}>
                      Self-service player account creation
                    </AppText>
                  </View>
                  <View style={styles.opRowRight}>
                    <View
                      style={[
                        styles.statusPill,
                        allowUserReg ? styles.statusPillAccepting : styles.statusPillPaused,
                      ]}
                    >
                      <AppText
                        style={[
                          styles.statusPillText,
                          allowUserReg ? styles.statusPillTextAccepting : styles.statusPillTextPaused,
                        ]}
                      >
                        {allowUserReg ? 'Accepting' : 'Paused'}
                      </AppText>
                    </View>
                    {isEditing && (
                      <Switch
                        testID="op-switch-user-reg"
                        value={allowUserReg}
                        onValueChange={setAllowUserReg}
                        trackColor={{ false: '#CBD5E1', true: '#22A86B' }}
                        thumbColor="#FFFFFF"
                      />
                    )}
                  </View>
                </View>
              </View>

              {/* CARD 2: PLATFORM PARAMETERS (Unified Clean Card) */}
              <View style={styles.opCard}>
                <View style={styles.opCardHeader}>
                  <View style={styles.sectionIconTileBlue}>
                    <Sliders size={17} color="#1D4ED8" strokeWidth={2} />
                  </View>
                  <View style={styles.sectionTitleBlock}>
                    <AppText style={styles.opSectionTitle}>Platform Parameters</AppText>
                    <AppText style={styles.sectionSubtitle}>
                      Global branding, support & upload limits
                    </AppText>
                  </View>
                </View>

                {/* 1. Platform Display Name */}
                {!isEditing ? (
                  <View style={styles.paramViewRow}>
                    <AppText style={styles.paramViewLabel}>Platform Display Name</AppText>
                    <AppText style={styles.paramViewValue} testID="op-value-platform-name">
                      {runtimeSettings?.platform_name || 'Pickleball'}
                    </AppText>
                  </View>
                ) : (
                  <View style={styles.paramEditBlock}>
                    <View style={styles.fieldHeaderRow}>
                      <AppText style={styles.editFieldLabel}>Platform Display Name</AppText>
                      <AppText style={styles.fieldHelperTop}>Max 64 chars</AppText>
                    </View>
                    <View
                      style={[
                        styles.inputWrapper,
                        focusedField === 'name' && styles.inputWrapperFocused,
                        platformNameError ? styles.inputWrapperError : null,
                      ]}
                    >
                      <Tag
                        size={16}
                        color={platformNameError ? Colors.status.error : Colors.text.tertiary}
                        style={styles.inputIcon}
                      />
                      <TextInput
                        testID="op-input-platform-name"
                        style={styles.textInput}
                        value={platformName}
                        onChangeText={setPlatformName}
                        onFocus={() => setFocusedField('name')}
                        onBlur={() => setFocusedField(null)}
                        placeholder="e.g. Pickleball"
                        placeholderTextColor="#94A3B8"
                        maxLength={64}
                        autoCapitalize="words"
                      />
                    </View>
                    {platformNameError ? (
                      <AppText style={styles.fieldErrorMessage}>{platformNameError}</AppText>
                    ) : null}
                  </View>
                )}

                <View style={styles.divider} />

                {/* 2. Support Contact Email */}
                {!isEditing ? (
                  <View style={styles.paramViewRow}>
                    <AppText style={styles.paramViewLabel}>Support Email</AppText>
                    <AppText style={styles.paramViewValue} testID="op-value-support-email">
                      {runtimeSettings?.platform_support_email || 'support@pickleball.com'}
                    </AppText>
                  </View>
                ) : (
                  <View style={styles.paramEditBlock}>
                    <AppText style={styles.editFieldLabel}>Support Email</AppText>
                    <View
                      style={[
                        styles.inputWrapper,
                        focusedField === 'email' && styles.inputWrapperFocused,
                        supportEmailError ? styles.inputWrapperError : null,
                      ]}
                    >
                      <Mail
                        size={16}
                        color={supportEmailError ? Colors.status.error : Colors.text.tertiary}
                        style={styles.inputIcon}
                      />
                      <TextInput
                        testID="op-input-support-email"
                        style={styles.textInput}
                        value={supportEmail}
                        onChangeText={setSupportEmail}
                        onFocus={() => setFocusedField('email')}
                        onBlur={() => setFocusedField(null)}
                        placeholder="support@pickleball.com"
                        placeholderTextColor="#94A3B8"
                        autoCapitalize="none"
                        keyboardType="email-address"
                      />
                    </View>
                    {supportEmailError ? (
                      <AppText style={styles.fieldErrorMessage}>{supportEmailError}</AppText>
                    ) : null}
                  </View>
                )}

                <View style={styles.divider} />

                {/* 3. Maximum Media Upload Limit */}
                {!isEditing ? (
                  <View style={styles.paramViewRow}>
                    <AppText style={styles.paramViewLabel}>Max Media Upload Limit</AppText>
                    <View style={styles.neutralBadgePill}>
                      <AppText style={styles.neutralBadgePillText} testID="op-value-upload-limit">
                        {runtimeSettings?.max_upload_size_mb ?? 5} MB
                      </AppText>
                    </View>
                  </View>
                ) : (
                  <View style={styles.paramEditBlock}>
                    <View style={styles.fieldHeaderRow}>
                      <AppText style={styles.editFieldLabel}>Max Media Upload Limit</AppText>
                      <AppText style={styles.fieldHelperTop}>{maxUploadMb} MB</AppText>
                    </View>
                    <View style={styles.chipsRow}>
                      {uploadSizeOptions.map((mb) => {
                        const isSelected = maxUploadMb === mb;
                        return (
                          <TouchableOpacity
                            key={mb}
                            testID={`op-upload-chip-${mb}`}
                            style={[styles.uploadChip, isSelected && styles.uploadChipActive]}
                            onPress={() => setMaxUploadMb(mb)}
                            activeOpacity={0.75}
                          >
                            <AppText style={[styles.uploadChipText, isSelected && styles.uploadChipTextActive]}>
                              {mb} MB
                            </AppText>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </View>
                )}

                <View style={styles.divider} />

                {/* 4. Platform Maintenance Notice */}
                <View style={styles.opRow}>
                  <View style={styles.itemIconTileAmber}>
                    <AlertTriangle size={17} color="#D97706" strokeWidth={1.9} />
                  </View>
                  <View style={styles.settingContentCol}>
                    <AppText style={styles.settingLabel}>Maintenance Notice</AppText>
                    <AppText style={styles.settingHint}>
                      Show top-level maintenance banner to users
                    </AppText>
                  </View>
                  <View style={styles.opRowRight}>
                    <View
                      style={[
                        styles.statusPill,
                        maintenanceMode ? styles.statusPillAmber : styles.statusPillNeutral,
                      ]}
                    >
                      <AppText
                        style={[
                          styles.statusPillText,
                          maintenanceMode ? styles.statusPillTextAmber : styles.statusPillTextNeutral,
                        ]}
                      >
                        {maintenanceMode ? 'Active' : 'Off'}
                      </AppText>
                    </View>
                    {isEditing && (
                      <Switch
                        testID="op-switch-maintenance"
                        value={maintenanceMode}
                        onValueChange={setMaintenanceMode}
                        trackColor={{ false: '#CBD5E1', true: '#F59E0B' }}
                        thumbColor="#FFFFFF"
                      />
                    )}
                  </View>
                </View>
              </View>

              {/* Save / Cancel Action Bar (Only visible in Edit Mode) */}
              {isEditing && (
                <View style={styles.saveActionBar}>
                  <Button
                    testID="op-cancel-btn"
                    label="Cancel"
                    variant="outline"
                    size="md"
                    onPress={handleCancelEdit}
                    disabled={isSaving}
                    style={styles.discardBtn}
                  />
                  <PlatformButton
                    testID="op-save-btn"
                    size="md"
                    label={isSaving ? 'Saving...' : 'Save Changes'}
                    leftIcon={<Save size={15} color="#FFFFFF" />}
                    onPress={handlePreSave}
                    disabled={!hasChanges || Boolean(platformNameError) || Boolean(supportEmailError) || isSaving}
                    loading={isSaving}
                    style={styles.saveBtn}
                  />
                </View>
              )}

              {/* CARD 3: SYSTEM & SECURITY (READ-ONLY) */}
              <View style={styles.opCard}>
                <View style={styles.opCardHeaderBetween}>
                  <View style={styles.opCardHeaderLeft}>
                    <View style={styles.sectionIconTilePurple}>
                      <Server size={17} color="#7E22CE" strokeWidth={2} />
                    </View>
                    <View style={styles.sectionTitleBlock}>
                      <AppText style={styles.opSectionTitle}>System & Security</AppText>
                      <AppText style={styles.sectionSubtitle}>
                        Server runtime environment
                      </AppText>
                    </View>
                  </View>
                  <View style={styles.neutralBadgePill}>
                    <AppText style={styles.neutralBadgePillText}>Read-Only</AppText>
                  </View>
                </View>

                {readOnlyConfig && (
                  <View style={styles.readonlySection}>
                    <View style={[styles.readonlyGrid, isWide && styles.readonlyGridWide]}>
                      <View style={[styles.readonlyItem, isWide && styles.readonlyItemHalf]}>
                        <AppText style={styles.readonlyLabel}>Application</AppText>
                        <AppText style={styles.readonlyValue}>
                          {readOnlyConfig.app_name} (v{readOnlyConfig.app_version})
                        </AppText>
                      </View>

                      <View style={[styles.readonlyItem, isWide && styles.readonlyItemHalf]}>
                        <AppText style={styles.readonlyLabel}>Environment</AppText>
                        <View style={styles.envPillRow}>
                          <View
                            style={[
                              styles.envDot,
                              { backgroundColor: readOnlyConfig.app_env === 'production' ? Colors.brand.primary : '#D97706' },
                            ]}
                          />
                          <AppText style={styles.readonlyValue}>
                            {readOnlyConfig.app_env.toUpperCase()}
                          </AppText>
                        </View>
                      </View>

                      <View style={[styles.readonlyItem, isWide && styles.readonlyItemHalf]}>
                        <AppText style={styles.readonlyLabel}>Storage</AppText>
                        <AppText style={styles.readonlyValue}>
                          {readOnlyConfig.storage_backend.toUpperCase()} ({readOnlyConfig.upload_base_url})
                        </AppText>
                      </View>

                      <View style={[styles.readonlyItem, isWide && styles.readonlyItemHalf]}>
                        <AppText style={styles.readonlyLabel}>Auth Tokens</AppText>
                        <AppText style={styles.readonlyValue}>
                          {readOnlyConfig.jwt_algorithm} · {readOnlyConfig.access_token_expire_minutes}m / {readOnlyConfig.refresh_token_expire_days}d
                        </AppText>
                      </View>
                    </View>

                    <View style={styles.readonlyMetaList}>
                      <View style={styles.readonlyFullItem}>
                        <AppText style={styles.subItemLabel}>
                          Platform Owners ({readOnlyConfig.platform_owner_emails.length})
                        </AppText>
                        <View style={styles.pillsWrap}>
                          {readOnlyConfig.platform_owner_emails.map((email) => (
                            <View key={email} style={styles.emailChip}>
                              <UserCheck size={12} color={Colors.brand.primaryDark} />
                              <AppText style={styles.emailChipText}>{email}</AppText>
                            </View>
                          ))}
                        </View>
                      </View>

                      <View style={styles.readonlyFullItem}>
                        <AppText style={styles.subItemLabel}>
                          Allowed Origins ({readOnlyConfig.cors_origins.length})
                        </AppText>
                        <View style={styles.pillsWrap}>
                          {readOnlyConfig.cors_origins.map((origin) => (
                            <View key={origin} style={styles.originChip}>
                              <Globe size={12} color="#1D4ED8" />
                              <AppText style={styles.originChipText}>{origin}</AppText>
                            </View>
                          ))}
                        </View>
                      </View>
                    </View>

                    <View style={styles.securityNoteRow}>
                      <Lock size={13} color={Colors.text.tertiary} />
                      <AppText style={styles.securityNoteText}>
                        Database, JWT keys, and storage secrets are hidden and managed server-side.
                      </AppText>
                    </View>
                  </View>
                )}
              </View>

              {/* AUDIT LOG LINK */}
              <TouchableOpacity
                style={styles.auditShortcutCard}
                onPress={() => router.push('/platform/audit?search=platform_settings' as any)}
                activeOpacity={0.8}
              >
                <View style={styles.auditShortcutLeft}>
                  <View style={styles.auditShortcutIconWrap}>
                    <History size={17} color={Colors.brand.primary} />
                  </View>
                  <View style={styles.auditShortcutTextWrap}>
                    <AppText style={styles.auditShortcutTitle}>Settings Audit Log</AppText>
                    <AppText style={styles.auditShortcutSubtitle}>
                      View history of settings changes
                    </AppText>
                  </View>
                </View>
                <ArrowRight size={17} color={Colors.brand.primary} />
              </TouchableOpacity>
            </View>
          )}
        </View>
      )}

      {/* Consequential Changes Confirmation Modal */}
      <Modal
        visible={confirmModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setConfirmModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.confirmModalCard}>
            <View style={styles.confirmModalHeader}>
              <View style={styles.confirmWarningIcon}>
                <AlertTriangle size={20} color="#D97706" />
              </View>
              <View style={styles.confirmTitleGroup}>
                <AppText variant="heading3" color="primary">Confirm Consequential Change</AppText>
                <AppText variant="caption" color="secondary">
                  You are modifying platform registration gates or maintenance mode.
                </AppText>
              </View>
            </View>

            <View style={styles.confirmModalBody}>
              <AppText variant="bodySmall" color="secondary">
                Please provide an administrative reason for this configuration change to record in the Platform Audit Log:
              </AppText>
              <TextInput
                style={styles.reasonInput}
                placeholder="e.g. Pausing onboarding for scheduled database maintenance..."
                placeholderTextColor="#94A3B8"
                value={confirmReason}
                onChangeText={setConfirmReason}
                multiline
                numberOfLines={3}
              />
            </View>

            <View style={styles.confirmModalActions}>
              <Button
                label="Cancel"
                variant="outline"
                size="md"
                onPress={() => setConfirmModalVisible(false)}
                style={styles.confirmCancelBtn}
              />
              <PlatformButton
                size="md"
                label="Confirm & Apply"
                onPress={() => executeSave(confirmReason)}
                loading={isSaving}
                style={styles.confirmApplyBtn}
              />
            </View>
          </View>
        </View>
      </Modal>
    </PlatformShell>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingBottom: 80, // Clearance for fixed platform bottom navigation
  },
  introSection: {
    paddingBottom: 12,
  },
  introText: {
    fontSize: 13,
    color: '#4B6358',
    lineHeight: 18,
    fontWeight: '400',
  },

  // ─── Reference Section Containers ───────────────────────────────────────────
  sectionContainer: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 16,
    marginBottom: 16,
    ...Platform.select({
      web: {
        boxShadow: '0 1px 3px rgba(0, 0, 0, 0.03)',
      },
      default: {
        elevation: 1,
        shadowColor: '#000000',
        shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.03,
        shadowRadius: 2,
      },
    }),
  },
  sectionContainerLast: {
    marginBottom: 24,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 14,
  },
  sectionIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 10,
    backgroundColor: '#E8F5E9',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  sectionTitleBlock: {
    flex: 1,
    minWidth: 0,
  },
  sectionTitle: {
    fontSize: 15.5,
    fontWeight: '600',
    color: '#102B2A',
    letterSpacing: -0.1,
  },
  sectionSubtitle: {
    fontSize: 12.5,
    color: '#64748B',
    marginTop: 2,
    lineHeight: 17,
  },

  // ─── Reference Navigation Rows ──────────────────────────────────────────────
  navRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 10,
    ...Platform.select({
      web: {
        cursor: 'pointer',
      },
    }),
  },
  navRowLast: {
    marginBottom: 0,
  },
  navRowLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
    paddingRight: 8,
  },
  rowIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 8,
    backgroundColor: '#E8F5E9',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  rowTextCol: {
    flex: 1,
  },
  rowTitle: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#0F172A',
  },
  rowDesc: {
    fontSize: 11.5,
    color: '#64748B',
    marginTop: 2,
    lineHeight: 16,
  },
  chevron: {
    flexShrink: 0,
  },

  // ─── Operational Controls Sub-view Styles ───────────────────────────────────
  opRoot: {
    gap: 12,
  },
  opTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 2,
  },
  opTopMeta: {
    flex: 1,
  },
  opTopStatusText: {
    fontSize: 13,
    color: Colors.text.secondary,
    fontWeight: '500',
  },
  editDetailsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: Colors.brand.primaryLight,
    borderWidth: 1,
    borderColor: '#B8E5CC',
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: Radius.full,
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer', userSelect: 'none' } as any) : {}),
  },
  editDetailsBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.brand.primaryDark,
  },
  editBadgePill: {
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FDE68A',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: Radius.full,
  },
  editBadgePillText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#B45309',
  },
  successBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.brand.primaryLight,
    borderWidth: 1,
    borderColor: '#B8E5CC',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: Radius.lg,
  },
  successBannerText: {
    fontSize: 13,
    color: Colors.brand.primaryDark,
    fontWeight: '600',
    flex: 1,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: Radius.lg,
  },
  errorBannerText: {
    fontSize: 13,
    color: Colors.status.error,
    fontWeight: '600',
    flex: 1,
  },
  opCard: {
    backgroundColor: Colors.surface.default,
    borderRadius: Radius.xl,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    padding: 16,
    ...Shadows.sm,
    shadowOpacity: 0.035,
    shadowRadius: 8,
    elevation: 1,
  },
  opCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingBottom: 12,
    marginBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#EEF3F0',
  },
  opCardHeaderBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingBottom: 12,
    marginBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#EEF3F0',
  },
  opCardHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
    minWidth: 0,
  },
  opSectionTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: Colors.text.primary,
  },
  sectionIconTileGreen: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: Colors.brand.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  sectionIconTileBlue: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#E7F1FC',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  sectionIconTilePurple: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#F3E8FF',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  opRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  opRowRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  itemIconTileGreen: {
    width: 34,
    height: 34,
    borderRadius: 9,
    backgroundColor: Colors.brand.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  itemIconTileAmber: {
    width: 34,
    height: 34,
    borderRadius: 9,
    backgroundColor: '#FEF3C7',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  settingContentCol: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  settingLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.text.primary,
  },
  settingHint: {
    fontSize: 12,
    color: Colors.text.secondary,
  },
  divider: {
    height: 1,
    backgroundColor: '#EEF3F0',
    marginVertical: 12,
  },
  statusPill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: Radius.full,
  },
  statusPillAccepting: {
    backgroundColor: Colors.brand.primaryLight,
  },
  statusPillPaused: {
    backgroundColor: '#FEE2E2',
  },
  statusPillAmber: {
    backgroundColor: '#FEF3C7',
  },
  statusPillNeutral: {
    backgroundColor: '#F1F5F3',
  },
  statusPillText: {
    fontSize: 11,
    fontWeight: '600',
  },
  statusPillTextAccepting: {
    color: Colors.brand.primaryDark,
  },
  statusPillTextPaused: {
    color: Colors.status.error,
  },
  statusPillTextAmber: {
    color: '#B45309',
  },
  statusPillTextNeutral: {
    color: Colors.text.secondary,
  },
  paramViewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    minHeight: 28,
  },
  paramViewLabel: {
    fontSize: 13.5,
    fontWeight: '500',
    color: Colors.text.secondary,
  },
  paramViewValue: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.text.primary,
    textAlign: 'right',
    flexShrink: 1,
  },
  paramEditBlock: {
    gap: 6,
  },
  editFieldLabel: {
    fontSize: 13.5,
    fontWeight: '600',
    color: Colors.text.primary,
  },
  fieldHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  fieldHelperTop: {
    fontSize: 11.5,
    color: Colors.text.tertiary,
  },
  fieldErrorMessage: {
    fontSize: 12,
    color: Colors.status.error,
    fontWeight: '500',
  },
  inputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAF9',
    borderWidth: 1,
    borderColor: Colors.surface.border,
    borderRadius: Radius.lg,
    paddingHorizontal: 12,
    height: 46,
  },
  inputWrapperFocused: {
    backgroundColor: Colors.surface.default,
    borderColor: Colors.brand.primary,
    borderWidth: 1.5,
  },
  inputWrapperError: {
    borderColor: Colors.status.error,
    backgroundColor: '#FEF2F2',
  },
  inputIcon: {
    marginRight: 8,
  },
  textInput: {
    flex: 1,
    fontSize: 14.5,
    color: Colors.text.primary,
    height: '100%',
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : {}),
  },
  neutralBadgePill: {
    backgroundColor: '#F3F7F5',
    borderWidth: 1,
    borderColor: '#E2EAE6',
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: Radius.full,
  },
  neutralBadgePillText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: Colors.text.secondary,
  },
  chipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  uploadChip: {
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#F8FAF9',
    borderWidth: 1,
    borderColor: Colors.surface.border,
  },
  uploadChipActive: {
    backgroundColor: Colors.brand.primaryLight,
    borderColor: Colors.brand.primary,
    borderWidth: 1.5,
  },
  uploadChipText: {
    fontSize: 13,
    fontWeight: '400',
    color: Colors.text.secondary,
  },
  uploadChipTextActive: {
    color: Colors.brand.primaryDark,
    fontWeight: '600',
  },
  saveActionBar: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 10,
    marginTop: 2,
  },
  discardBtn: {
    flex: 1,
  },
  saveBtn: {
    flex: 1.4,
  },
  readonlySection: {
    gap: 12,
  },
  readonlyGrid: {
    flexDirection: 'column',
    gap: 8,
  },
  readonlyGridWide: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  readonlyItem: {
    backgroundColor: '#F8FAF9',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E7EEEA',
    padding: 10,
    gap: 2,
  },
  readonlyItemHalf: {
    width: '48.8%',
  },
  readonlyLabel: {
    fontSize: 11.5,
    color: Colors.text.secondary,
  },
  readonlyValue: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.text.primary,
  },
  envPillRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  envDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  readonlyMetaList: {
    gap: 10,
  },
  readonlyFullItem: {
    gap: 6,
  },
  subItemLabel: {
    fontSize: 11.5,
    fontWeight: '600',
    color: Colors.text.secondary,
  },
  pillsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  emailChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: Colors.brand.primaryLight,
    borderWidth: 1,
    borderColor: '#B8E5CC',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
  },
  emailChipText: {
    fontSize: 12,
    color: Colors.brand.primaryDark,
    fontWeight: '500',
  },
  originChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
  },
  originChipText: {
    fontSize: 12,
    color: '#1E40AF',
    fontWeight: '500',
  },
  securityNoteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingTop: 4,
  },
  securityNoteText: {
    fontSize: 11.5,
    color: Colors.text.tertiary,
    flex: 1,
    lineHeight: 16,
  },
  auditShortcutCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: Colors.surface.default,
    borderRadius: Radius.xl,
    borderWidth: 1,
    borderColor: Colors.surface.border,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  auditShortcutLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
    paddingRight: 8,
  },
  auditShortcutIconWrap: {
    width: 38,
    height: 38,
    borderRadius: 8,
    backgroundColor: '#EAF8F0',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  auditShortcutTextWrap: {
    flex: 1,
  },
  auditShortcutTitle: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#0F172A',
  },
  auditShortcutSubtitle: {
    fontSize: 11.5,
    color: '#64748B',
    marginTop: 2,
    lineHeight: 16,
  },

  // ─── Modal Styles ───────────────────────────────────────────────────────────
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.6)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
  },
  confirmModalCard: {
    width: '100%',
    maxWidth: 480,
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 20,
  },
  confirmModalHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    marginBottom: 14,
  },
  confirmWarningIcon: {
    width: 40,
    height: 40,
    borderRadius: 10,
    backgroundColor: '#FEF3C7',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  confirmTitleGroup: {
    flex: 1,
  },
  confirmModalBody: {
    gap: 8,
    marginBottom: 16,
  },
  reasonInput: {
    backgroundColor: '#F8FAF9',
    borderWidth: 1,
    borderColor: Colors.surface.border,
    borderRadius: 10,
    padding: 12,
    fontSize: 13.5,
    color: Colors.text.primary,
    minHeight: 70,
    textAlignVertical: 'top',
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : {}),
  },
  confirmModalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
  },
  confirmCancelBtn: {
    minWidth: 90,
  },
  confirmApplyBtn: {
    minWidth: 130,
  },
});
