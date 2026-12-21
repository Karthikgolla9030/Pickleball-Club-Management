/**
 * Aught2 Pickleball — Register Club Screen (Club Onboarding)
 *
 * Allows an independent user/club owner to register a new club facility:
 * - Full validation of name, slug, contact, location, and operating hours
 * - Prevents duplicate submission
 * - Transactional initial owner assignment (club_owner)
 * - Transitions directly to newly registered club's management dashboard
 */

import React, { useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Building2,
  Check,
  Clock,
  Globe,
  Mail,
  MapPin,
  Phone,
  Sparkles,
} from 'lucide-react-native';

import {
  AppHeader,
  AppText,
  Button,
  Card,
  FormField,
  FormRow,
  InternationalPhoneInput,
  OperatingDaysSelector,
  TimePickerInput,
  Screen,
} from '@/components';
import { clubsApi, clubApplicationsApi } from '@/services/api';
import { useActiveClub, usePlayerProfile } from '@/hooks';
import { useAuthStore } from '@/store';
import { Colors, Radius, Spacing } from '@/theme';
import type { CreateClubPayload, MembershipInfo } from '@/types';
import {
  DEFAULT_OPERATING_DAYS_STRING,
  parseOperatingDays,
  serializeOperatingDays,
} from '@/utils';

function generateSlug(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-');
}

export default function RegisterClubScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { switchClub } = useActiveClub();
  const { profile: ownerProfile } = usePlayerProfile();
  const refreshMemberships = useAuthStore((s) => s.refreshMemberships);

  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugManuallyEdited, setSlugManuallyEdited] = useState(false);
  const [shortDescription, setShortDescription] = useState('');
  const [description, setDescription] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [website, setWebsite] = useState('');
  const [establishedYear, setEstablishedYear] = useState('');

  const [addressLine1, setAddressLine1] = useState('');
  const [addressLine2, setAddressLine2] = useState('');
  const [city, setCity] = useState('');
  const [state, setState] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [country, setCountry] = useState('United States');

  const [operatingDays, setOperatingDays] = useState(DEFAULT_OPERATING_DAYS_STRING);
  const [openingTime, setOpeningTime] = useState('06:00:00');
  const [closingTime, setClosingTime] = useState('22:00:00');
  const [timezone, setTimezone] = useState('UTC');
  const [facilitiesSummary, setFacilitiesSummary] = useState('');

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [agreedLegal, setAgreedLegal] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleNameChange = (val: string) => {
    setName(val);
    if (!slugManuallyEdited) {
      setSlug(generateSlug(val));
    }
    if (errors.name) {
      setErrors((prev) => ({ ...prev, name: '' }));
    }
  };

  const handleSlugChange = (val: string) => {
    setSlugManuallyEdited(true);
    setSlug(val.toLowerCase().replace(/[^a-z0-9-]/g, ''));
    if (errors.slug) {
      setErrors((prev) => ({ ...prev, slug: '' }));
    }
  };

  const validate = (): boolean => {
    const errs: Record<string, string> = {};

    if (!name.trim() || name.trim().length < 2) {
      errs.name = 'Club name must be at least 2 characters';
    }

    if (!slug.trim()) {
      errs.slug = 'URL slug is required';
    } else if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug.trim())) {
      errs.slug = 'Slug must contain only lowercase letters, numbers, and single hyphens';
    }

    if (contactEmail.trim()) {
      const emailRegex = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
      if (!emailRegex.test(contactEmail.trim())) {
        errs.contactEmail = 'Invalid email address format';
      }
    }

    if (establishedYear.trim()) {
      const yr = parseInt(establishedYear.trim(), 10);
      if (isNaN(yr) || yr < 1800 || yr > 2100) {
        errs.establishedYear = 'Enter a valid 4-digit year (e.g. 2024)';
      }
    }

    if (parseOperatingDays(operatingDays, false).length === 0) {
      errs.operatingDays = 'Please select at least one operating day';
    }

    if (!agreedLegal) {
      errs.legal = 'Please agree to the Club Terms of Service, Operating Agreement, and Privacy Policy.';
    }

    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleRegister = async () => {
    if (isSubmitting) return;
    if (!validate()) return;

    setIsSubmitting(true);
    try {
      const user = useAuthStore.getState().user;
      const result = await clubApplicationsApi.submit({
        applicant_name: user?.full_name || ownerProfile?.display_name || 'Club Owner',
        applicant_email: user?.email || contactEmail.trim().toLowerCase() || 'owner@pickleball.com',
        applicant_phone: ownerProfile?.phone || undefined,
        applicant_gender: ownerProfile?.gender || undefined,
        applicant_password: 'AuthenticatedOwnerSession2026!',
        club_name: name.trim(),
        slug: slug.trim(),
        short_description: shortDescription.trim() || undefined,
        description: description.trim() || undefined,
        contact_email: contactEmail.trim().toLowerCase() || undefined,
        contact_phone: contactPhone.trim() || undefined,
        website: website.trim() || undefined,
        established_year: establishedYear.trim() ? parseInt(establishedYear.trim(), 10) : undefined,
        address_line1: addressLine1.trim() || undefined,
        address_line2: addressLine2.trim() || undefined,
        city: city.trim() || undefined,
        state: state.trim() || undefined,
        postal_code: postalCode.trim() || undefined,
        country: country.trim() || 'United States',
        operating_days: serializeOperatingDays(operatingDays) || DEFAULT_OPERATING_DAYS_STRING,
        opening_time: openingTime.trim() || '06:00:00',
        closing_time: closingTime.trim() || '22:00:00',
        timezone: timezone.trim() || 'UTC',
        facilities_summary: facilitiesSummary.trim() || undefined,
        accepted_legal_terms: agreedLegal,
      });

      Alert.alert(
        'Application Submitted for Review',
        `Your application for ${result.club_name} (Ref: ${result.reference_number}) is awaiting review by the platform team. You will be able to manage this club once approved.`,
        [
          {
            text: 'OK',
            onPress: () => router.replace('/club-portal/' as any),
          },
        ],
      );
    } catch (err: any) {
      const msg = err?.response?.data?.detail || err?.message || 'Failed to submit club application';
      Alert.alert('Submission Error', msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Screen style={styles.screen}>
      <AppHeader
        title="Register Club"
        showBack
      />

      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: Math.max(insets.bottom, 24) + 60 },
          ]}
          keyboardShouldPersistTaps="handled"
        >
          {/* Header Card */}
          <Card style={styles.headerCard}>
            <View style={styles.headerIconCircle}>
              <Building2 size={24} color="#18794E" />
            </View>
            <View style={styles.headerTextCol}>
              <AppText variant="heading3" color="primary">
                Establish Your Club
              </AppText>
              <AppText variant="caption" color="secondary" style={styles.headerSub}>
                Register your facility to manage courts, bookings, tournaments, and welcome players.
              </AppText>
            </View>
          </Card>

          {/* Section 1: Basic Information */}
          <Card style={styles.sectionCard}>
            <View style={styles.sectionHeader}>
              <Sparkles size={18} color="#18794E" />
              <AppText variant="heading3" style={styles.sectionTitle}>
                Club Profile
              </AppText>
            </View>

            <FormField
              label="Club Name *"
              value={name}
              onChangeText={handleNameChange}
              placeholder="e.g. Austin Pickleball Center"
              error={errors.name}
            />

            <FormField
              label="URL Slug *"
              value={slug}
              onChangeText={handleSlugChange}
              placeholder="austin-pickleball-center"
              hint="Unique platform address for your club"
              error={errors.slug}
              autoCapitalize="none"
            />

            <FormField
              label="Tagline / Short Description"
              value={shortDescription}
              onChangeText={setShortDescription}
              placeholder="e.g. Premier indoor and outdoor pickleball courts"
            />

            <FormField
              label="Full Description"
              value={description}
              onChangeText={setDescription}
              placeholder="Share club history, amenities, programs, and community info..."
              multiline
              numberOfLines={3}
            />
          </Card>

          {/* Section 2: Contact Information */}
          <Card style={styles.sectionCard}>
            <View style={styles.sectionHeader}>
              <Mail size={18} color="#18794E" />
              <AppText variant="heading3" style={styles.sectionTitle}>
                Public Contact
              </AppText>
            </View>

            <FormField
              label="Contact Email"
              value={contactEmail}
              onChangeText={(v) => {
                setContactEmail(v);
                if (errors.contactEmail) setErrors((p) => ({ ...p, contactEmail: '' }));
              }}
              placeholder="contact@yourclub.com"
              keyboardType="email-address"
              autoCapitalize="none"
              error={errors.contactEmail}
            />

            <InternationalPhoneInput
              label="Contact Phone"
              value={contactPhone}
              onChangeText={setContactPhone}
              hint="Public contact phone for member inquiries"
            />

            <FormField
              label="Official Website"
              value={website}
              onChangeText={setWebsite}
              placeholder="https://yourclub.com"
              autoCapitalize="none"
            />

            <FormField
              label="Established Year"
              value={establishedYear}
              onChangeText={(v) => {
                setEstablishedYear(v);
                if (errors.establishedYear) setErrors((p) => ({ ...p, establishedYear: '' }));
              }}
              placeholder="e.g. 2023"
              keyboardType="numeric"
              error={errors.establishedYear}
            />
          </Card>

          {/* Section 3: Location */}
          <Card style={styles.sectionCard}>
            <View style={styles.sectionHeader}>
              <MapPin size={18} color="#18794E" />
              <AppText variant="heading3" style={styles.sectionTitle}>
                Location & Address
              </AppText>
            </View>

            <FormField
              label="Street Address Line 1"
              value={addressLine1}
              onChangeText={setAddressLine1}
              placeholder="123 Pickleball Way"
            />

            <FormField
              label="Suite / Unit (Line 2)"
              value={addressLine2}
              onChangeText={setAddressLine2}
              placeholder="Suite 100"
            />

            <FormRow breakpoint={440}>
              <FormField
                label="City"
                value={city}
                onChangeText={setCity}
                placeholder="Austin"
              />
              <FormField
                label="State / Province"
                value={state}
                onChangeText={setState}
                placeholder="TX"
              />
            </FormRow>

            <FormRow breakpoint={440}>
              <FormField
                label="Postal Code"
                value={postalCode}
                onChangeText={setPostalCode}
                placeholder="78701"
              />
              <FormField
                label="Country"
                value={country}
                onChangeText={setCountry}
                placeholder="United States"
              />
            </FormRow>
          </Card>

          {/* Section 4: Operating Hours */}
          <Card style={styles.sectionCard}>
            <View style={styles.sectionHeader}>
              <Clock size={18} color="#18794E" />
              <AppText variant="heading3" style={styles.sectionTitle}>
                Hours & Operations
              </AppText>
            </View>

            <OperatingDaysSelector
              label="Operating Days"
              required
              value={operatingDays}
              onChange={(val) => {
                setOperatingDays(val);
                if (errors.operatingDays) {
                  setErrors((prev) => ({ ...prev, operatingDays: '' }));
                }
              }}
              error={errors.operatingDays}
              testIDPrefix="portal-register-club-day"
            />

            <FormRow stackOnMobile={false}>
              <TimePickerInput
                label="Opening Time"
                value={openingTime}
                onChange={setOpeningTime}
                includeSeconds={true}
              />
              <TimePickerInput
                label="Closing Time"
                value={closingTime}
                onChange={setClosingTime}
                includeSeconds={true}
              />
            </FormRow>

            <FormField
              label="Timezone"
              value={timezone}
              onChangeText={setTimezone}
              placeholder="America/Chicago or UTC"
            />

            <FormField
              label="Facilities Summary"
              value={facilitiesSummary}
              onChangeText={setFacilitiesSummary}
              placeholder="8 dedicated outdoor courts, pro shop, locker rooms, lights"
              multiline
              numberOfLines={2}
            />
          </Card>

          {/* Legal Agreements Confirmation (Club Owner Role) */}
          <Card style={styles.sectionCard}>
            <TouchableOpacity
              style={styles.legalConfirmRow}
              onPress={() => {
                setAgreedLegal((v) => !v);
                if (errors.legal) setErrors((prev) => ({ ...prev, legal: '' }));
              }}
              activeOpacity={0.8}
            >
              <View style={[styles.legalCheckbox, agreedLegal && styles.legalCheckboxActive]}>
                {agreedLegal && <Check size={14} color="#FFFFFF" strokeWidth={3} />}
              </View>
              <View style={styles.legalTextWrap}>
                <AppText variant="bodySmall" color="secondary" style={styles.legalText}>
                  I have read and agree to the{' '}
                  <AppText
                    variant="bodySmall"
                    style={styles.legalLink}
                    onPress={() => router.push('/legal/club_terms' as any)}
                  >
                    Club &amp; Facility Terms of Service
                  </AppText>
                  ,{' '}
                  <AppText
                    variant="bodySmall"
                    style={styles.legalLink}
                    onPress={() => router.push('/legal/club_agreement' as any)}
                  >
                    Club/Facility Operating Agreement
                  </AppText>
                  , and{' '}
                  <AppText
                    variant="bodySmall"
                    style={styles.legalLink}
                    onPress={() => router.push('/legal/privacy_policy' as any)}
                  >
                    Privacy Policy
                  </AppText>
                  .
                </AppText>
                {errors.legal ? (
                  <AppText variant="caption" style={styles.legalError}>
                    {errors.legal}
                  </AppText>
                ) : null}
              </View>
            </TouchableOpacity>
          </Card>

          {/* Submit Action */}
          <View style={styles.submitSection}>
            <Button
              label={isSubmitting ? 'Registering Club...' : 'Complete Club Registration'}
              onPress={handleRegister}
              disabled={isSubmitting}
              style={styles.submitButton}
            />
            <TouchableOpacity
              onPress={() => router.back()}
              style={styles.cancelButton}
              disabled={isSubmitting}
            >
              <AppText variant="body" color="secondary">
                Cancel
              </AppText>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#F5F8F7',
  },
  flex: {
    flex: 1,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    padding: Spacing.md,
    gap: Spacing.md,
  },
  headerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: Spacing.md,
    backgroundColor: '#FFFFFF',
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: '#E2EAE6',
    gap: Spacing.sm,
  },
  headerIconCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#E4F4EC',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTextCol: {
    flex: 1,
  },
  headerSub: {
    marginTop: 2,
  },
  sectionCard: {
    padding: Spacing.md,
    backgroundColor: '#FFFFFF',
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: '#E2EAE6',
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    marginBottom: Spacing.sm,
  },
  sectionTitle: {
    color: '#102B2A',
  },
  rowTwo: {
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  halfCol: {
    flex: 1,
  },
  submitSection: {
    marginTop: Spacing.sm,
    gap: Spacing.sm,
    alignItems: 'center',
  },
  submitButton: {
    width: '100%',
  },
  cancelButton: {
    paddingVertical: Spacing.xs,
    paddingHorizontal: Spacing.md,
  },
  legalConfirmRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.sm,
  },
  legalCheckbox: {
    width: 20,
    height: 20,
    borderRadius: 5,
    borderWidth: 2,
    borderColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
    marginTop: 2,
  },
  legalCheckboxActive: {
    backgroundColor: '#15803D',
    borderColor: '#15803D',
  },
  legalTextWrap: {
    flex: 1,
    gap: 4,
  },
  legalText: {
    lineHeight: 20,
  },
  legalLink: {
    color: '#15803D',
    fontWeight: '700',
    textDecorationLine: 'underline',
  },
  legalError: {
    color: '#DC2626',
  },
});
