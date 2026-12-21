/**
 * Pickleball — Public Club Registration Screen (Pre-Login)
 *
 * Allows a prospective club facility owner to apply to register their facility:
 * - Completely accessible BEFORE logging in
 * - No staff role selection or privileged controls exposed
 * - Validates club & applicant details on frontend and backend
 * - Submits application with status 'pending'
 * - Navigates to confirmation & status screen upon submission
 */

import React, { useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Building2, Clock, Mail, MapPin, Trophy } from 'lucide-react-native';

import {
  AppText,
  Button,
  FormField,
  FormRow,
  InternationalPhoneInput,
  RegistrationHeader,
  RegistrationSectionCard,
  registrationSharedStyles,
  Screen,
  SelectionChips,
  TimePickerInput,
  validateInternationalPhone,
} from '@/components';
import { clubApplicationsApi, type SubmitClubApplicationPayload } from '@/services/api';
import { Colors, Spacing } from '@/theme';

const CLUB_GENDER_OPTIONS = ['Male', 'Female', 'Other', 'Prefer not to say'] as const;

type ClubSectionKey = 'applicant' | 'clubInfo' | 'contact' | 'location' | 'operating';

function generateSlug(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-');
}

export default function PublicRegisterClubScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  // Section expansion state (Applicant Details open immediately; others collapsible with preserved state)
  const [openSections, setOpenSections] = useState<Record<ClubSectionKey, boolean>>({
    applicant: true,
    clubInfo: false,
    contact: false,
    location: false,
    operating: false,
  });

  // Applicant account info
  const [applicantName, setApplicantName] = useState('');
  const [applicantEmail, setApplicantEmail] = useState('');
  const [applicantPhone, setApplicantPhone] = useState('');
  const [applicantGender, setApplicantGender] = useState('');
  const [applicantPassword, setApplicantPassword] = useState('');

  // Club facility info
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugManuallyEdited, setSlugManuallyEdited] = useState(false);
  const [shortDescription, setShortDescription] = useState('');
  const [description, setDescription] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [website, setWebsite] = useState('');
  const [establishedYear, setEstablishedYear] = useState('');

  // Location info
  const [addressLine1, setAddressLine1] = useState('');
  const [addressLine2, setAddressLine2] = useState('');
  const [city, setCity] = useState('');
  const [state, setState] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [country, setCountry] = useState('United States');

  // Operating info
  const [operatingDays, setOperatingDays] = useState('Mon,Tue,Wed,Thu,Fri,Sat,Sun');
  const [openingTime, setOpeningTime] = useState('06:00:00');
  const [closingTime, setClosingTime] = useState('22:00:00');
  const [timezone, setTimezone] = useState('UTC');
  const [facilitiesSummary, setFacilitiesSummary] = useState('');

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);

  const toggleSection = (key: ClubSectionKey) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const clearFieldError = (key: string) => {
    if (errors[key]) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const handleNameChange = (val: string) => {
    setName(val);
    if (!slugManuallyEdited) {
      setSlug(generateSlug(val));
      clearFieldError('slug');
    }
    clearFieldError('name');
  };

  const handleSlugChange = (val: string) => {
    setSlugManuallyEdited(true);
    setSlug(val.toLowerCase().replace(/[^a-z0-9-]/g, ''));
    clearFieldError('slug');
  };

  const validate = (): boolean => {
    const nextErrors: Record<string, string> = {};

    // Applicant validations
    if (!applicantName.trim()) {
      nextErrors.applicantName = 'Applicant full name is required';
    }
    if (!applicantEmail.trim()) {
      nextErrors.applicantEmail = 'Applicant email is required';
    } else if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(applicantEmail.trim().toLowerCase())) {
      nextErrors.applicantEmail = 'Enter a valid email address';
    }
    if (applicantPhone.trim() && !validateInternationalPhone(applicantPhone)) {
      nextErrors.applicantPhone = 'Please enter a valid mobile number.';
    }
    if (contactPhone.trim() && !validateInternationalPhone(contactPhone)) {
      nextErrors.contactPhone = 'Please enter a valid mobile number.';
    }
    if (!applicantPassword) {
      nextErrors.applicantPassword = 'Password is required to create your account';
    } else if (applicantPassword.length < 8) {
      nextErrors.applicantPassword = 'Password must be at least 8 characters';
    }

    // Club validations
    if (!name.trim()) {
      nextErrors.name = 'Club name is required';
    } else if (name.trim().length < 2) {
      nextErrors.name = 'Club name must be at least 2 characters';
    }

    if (!slug.trim()) {
      nextErrors.slug = 'URL slug is required';
    } else if (slug.length < 2) {
      nextErrors.slug = 'Slug must be at least 2 characters';
    }

    if (establishedYear.trim()) {
      const year = parseInt(establishedYear.trim(), 10);
      const currentYear = new Date().getFullYear();
      if (isNaN(year) || year < 1850 || year > currentYear + 1) {
        nextErrors.establishedYear = `Enter a valid year between 1850 and ${currentYear + 1}`;
      }
    }

    setErrors(nextErrors);

    // Automatically expand any section containing validation errors so messages are immediately visible
    if (Object.keys(nextErrors).length > 0) {
      setOpenSections((prev) => ({
        ...prev,
        applicant:
          prev.applicant ||
          Boolean(
            nextErrors.applicantName ||
              nextErrors.applicantEmail ||
              nextErrors.applicantPhone ||
              nextErrors.applicantPassword
          ),
        clubInfo:
          prev.clubInfo ||
          Boolean(nextErrors.name || nextErrors.slug || nextErrors.establishedYear),
        contact: prev.contact || Boolean(nextErrors.contactPhone),
      }));
      return false;
    }

    return true;
  };

  const handleSubmit = async () => {
    if (!validate()) {
      Alert.alert('Validation Error', 'Please correct the highlighted fields before submitting.');
      return;
    }

    setIsSubmitting(true);
    try {
      const payload: SubmitClubApplicationPayload = {
        applicant_name: applicantName.trim(),
        applicant_email: applicantEmail.trim().toLowerCase(),
        applicant_phone: applicantPhone.trim() || undefined,
        applicant_gender: applicantGender.trim() || undefined,
        applicant_password: applicantPassword,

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

        operating_days: operatingDays.trim() || 'Mon,Tue,Wed,Thu,Fri,Sat,Sun',
        opening_time: openingTime.trim() || '06:00:00',
        closing_time: closingTime.trim() || '22:00:00',
        timezone: timezone.trim() || 'UTC',
        facilities_summary: facilitiesSummary.trim() || undefined,
      };

      const result = await clubApplicationsApi.submit(payload);

      // Navigate to confirmation & status screen with application details
      router.replace({
        pathname: '/(auth)/club-application-status',
        params: {
          reference_number: result.reference_number,
          email: result.applicant_email,
          newly_submitted: '1',
        },
      } as any);
    } catch (err: any) {
      const msg = err?.response?.data?.detail || err?.message || 'Failed to submit club application.';
      const lower = String(msg).toLowerCase();
      if (lower.includes('mobile') || lower.includes('phone')) {
        setErrors((prev) => ({ ...prev, applicantPhone: msg }));
        setOpenSections((prev) => ({ ...prev, applicant: true }));
      } else if (lower.includes('email')) {
        setErrors((prev) => ({ ...prev, applicantEmail: msg }));
        setOpenSections((prev) => ({ ...prev, applicant: true }));
      }
      Alert.alert('Submission Error', msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const applicantHasError = Boolean(
    errors.applicantName || errors.applicantEmail || errors.applicantPhone || errors.applicantPassword
  );
  const clubInfoHasError = Boolean(errors.name || errors.slug || errors.establishedYear);
  const contactHasError = Boolean(errors.contactPhone);

  return (
    <Screen style={registrationSharedStyles.screen}>
      <RegistrationHeader
        title="Register a Club"
        fallbackRoute="/(auth)/login"
      />

      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: Math.max(insets.bottom, 20) + Spacing[5] },
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={[registrationSharedStyles.contentColumn, styles.columnGap]}>
            {/* Restrained Page Introduction */}
            <View style={styles.introBlock}>
              <AppText style={styles.introTitle}>Club Registration</AppText>
              <AppText style={styles.introSubtitle}>
                Register your facility to manage courts, bookings and competitions.
              </AppText>
            </View>

            {/* Section 1: Applicant Details (always immediately accessible by default) */}
            <RegistrationSectionCard
              icon={<Building2 size={17} color={Colors.brand.primary} strokeWidth={2} />}
              title="Applicant Details"
              badge={applicantHasError ? 'Needs attention' : 'Required'}
              badgeTone={applicantHasError ? 'error' : 'required'}
            >
              <FormField
                label="Full Name"
                required
                variant="soft"
                value={applicantName}
                onChangeText={(val) => {
                  setApplicantName(val);
                  clearFieldError('applicantName');
                }}
                placeholder="Jane Doe"
                autoCapitalize="words"
                error={errors.applicantName}
              />

              <FormField
                label="Email Address"
                required
                variant="soft"
                value={applicantEmail}
                onChangeText={(val) => {
                  setApplicantEmail(val);
                  clearFieldError('applicantEmail');
                }}
                placeholder="jane@example.com"
                keyboardType="email-address"
                autoCapitalize="none"
                autoComplete="email"
                textContentType="emailAddress"
                error={errors.applicantEmail}
              />

              <InternationalPhoneInput
                label="Phone Number"
                variant="soft"
                value={applicantPhone}
                onChangeText={(val) => {
                  setApplicantPhone(val);
                  clearFieldError('applicantPhone');
                }}
                error={errors.applicantPhone}
              />

              <SelectionChips
                label="Gender"
                options={CLUB_GENDER_OPTIONS}
                value={applicantGender}
                onChange={setApplicantGender}
                allowDeselect
              />

              <FormField
                testID="register-club-password"
                label="Password"
                required
                variant="soft"
                value={applicantPassword}
                onChangeText={(val) => {
                  setApplicantPassword(val);
                  clearFieldError('applicantPassword');
                }}
                placeholder="At least 8 characters"
                showPasswordToggle
                autoCapitalize="none"
                autoComplete="new-password"
                textContentType="newPassword"
                error={errors.applicantPassword}
              />
            </RegistrationSectionCard>

            {/* Section 2: Club Information */}
            <RegistrationSectionCard
              testID="section-club-info"
              collapsible
              expanded={openSections.clubInfo}
              onToggle={() => toggleSection('clubInfo')}
              icon={<Trophy size={17} color={Colors.brand.primary} strokeWidth={2} />}
              title="Club Information"
              subtitle="Public profile details shown to players."
              badge={
                clubInfoHasError
                  ? 'Needs attention'
                  : name.trim() && slug.trim()
                    ? 'Completed'
                    : 'Required'
              }
              badgeTone={clubInfoHasError ? 'error' : 'required'}
            >
              <FormField
                label="Club Name"
                required
                variant="soft"
                value={name}
                onChangeText={handleNameChange}
                placeholder="Austin Pickleball Center"
                autoCapitalize="words"
                error={errors.name}
              />

              <FormField
                label="URL Slug"
                required
                variant="soft"
                value={slug}
                onChangeText={handleSlugChange}
                placeholder="austin-pickleball-center"
                error={errors.slug}
                autoCapitalize="none"
              />

              <FormField
                label="Tagline / Short Summary"
                variant="soft"
                value={shortDescription}
                onChangeText={setShortDescription}
                placeholder="Premier indoor pickleball facility"
                autoCapitalize="sentences"
              />

              <FormField
                label="Full Description"
                variant="soft"
                value={description}
                onChangeText={setDescription}
                placeholder="Courts, amenities, and community"
                multiline
                numberOfLines={4}
                autoCapitalize="sentences"
              />

              <FormField
                label="Established Year"
                variant="soft"
                value={establishedYear}
                onChangeText={(val) => {
                  setEstablishedYear(val);
                  clearFieldError('establishedYear');
                }}
                placeholder="2023"
                keyboardType="numeric"
                maxLength={4}
                error={errors.establishedYear}
              />
            </RegistrationSectionCard>

            {/* Section 3: Club Contact */}
            <RegistrationSectionCard
              testID="section-club-contact"
              collapsible
              expanded={openSections.contact}
              onToggle={() => toggleSection('contact')}
              icon={<Mail size={17} color={Colors.brand.primary} strokeWidth={2} />}
              title="Club Contact"
              subtitle="Facility channels for member inquiries."
              badge={contactHasError ? 'Needs attention' : 'Optional'}
              badgeTone={contactHasError ? 'error' : 'neutral'}
            >
              <FormRow breakpoint={480}>
                <FormField
                  label="Facility Email"
                  variant="soft"
                  value={contactEmail}
                  onChangeText={setContactEmail}
                  placeholder="info@austinpickleball.com"
                  keyboardType="email-address"
                  autoCapitalize="none"
                />

                <InternationalPhoneInput
                  label="Facility Phone"
                  variant="soft"
                  value={contactPhone}
                  onChangeText={(val) => {
                    setContactPhone(val);
                    clearFieldError('contactPhone');
                  }}
                  error={errors.contactPhone}
                />
              </FormRow>

              <FormField
                label="Official Website"
                variant="soft"
                value={website}
                onChangeText={setWebsite}
                placeholder="https://austinpickleball.com"
                autoCapitalize="none"
                keyboardType="url"
              />
            </RegistrationSectionCard>

            {/* Section 4: Club Address & Location */}
            <RegistrationSectionCard
              testID="section-club-location"
              collapsible
              expanded={openSections.location}
              onToggle={() => toggleSection('location')}
              icon={<MapPin size={17} color={Colors.brand.primary} strokeWidth={2} />}
              title="Club Address & Location"
              subtitle="Where players can find your courts."
              badge="Optional"
              badgeTone="neutral"
            >
              <FormField
                label="Address Line 1"
                variant="soft"
                value={addressLine1}
                onChangeText={setAddressLine1}
                placeholder="1200 S Congress Ave"
                autoCapitalize="words"
              />

              <FormField
                label="Address Line 2"
                variant="soft"
                value={addressLine2}
                onChangeText={setAddressLine2}
                placeholder="Suite 100"
                autoCapitalize="words"
              />

              <FormRow breakpoint={420}>
                <FormField
                  label="City"
                  variant="soft"
                  value={city}
                  onChangeText={setCity}
                  placeholder="Austin"
                  autoCapitalize="words"
                />
                <FormField
                  label="State"
                  variant="soft"
                  value={state}
                  onChangeText={setState}
                  placeholder="TX"
                  autoCapitalize="characters"
                />
              </FormRow>

              <FormRow breakpoint={420}>
                <FormField
                  label="Postal Code"
                  variant="soft"
                  value={postalCode}
                  onChangeText={setPostalCode}
                  placeholder="78704"
                />
                <FormField
                  label="Country"
                  variant="soft"
                  value={country}
                  onChangeText={setCountry}
                  placeholder="United States"
                  autoCapitalize="words"
                />
              </FormRow>
            </RegistrationSectionCard>

            {/* Section 5: Operating Hours & Facilities */}
            <RegistrationSectionCard
              testID="section-club-operating"
              collapsible
              expanded={openSections.operating}
              onToggle={() => toggleSection('operating')}
              icon={<Clock size={17} color={Colors.brand.primary} strokeWidth={2} />}
              title="Operating Hours & Facilities"
              subtitle="Schedule and available amenities."
              badge="Optional"
              badgeTone="neutral"
            >
              <FormField
                label="Operating Days"
                variant="soft"
                value={operatingDays}
                onChangeText={setOperatingDays}
                placeholder="Mon, Tue, Wed, Thu, Fri, Sat, Sun"
              />

              <FormRow breakpoint={420}>
                <TimePickerInput
                  label="Opening Time"
                  variant="soft"
                  value={openingTime}
                  onChange={setOpeningTime}
                  includeSeconds={true}
                />
                <TimePickerInput
                  label="Closing Time"
                  variant="soft"
                  value={closingTime}
                  onChange={setClosingTime}
                  includeSeconds={true}
                />
              </FormRow>

              <FormField
                label="Timezone"
                variant="soft"
                value={timezone}
                onChangeText={setTimezone}
                placeholder="UTC"
              />

              <FormField
                label="Facilities Summary"
                variant="soft"
                value={facilitiesSummary}
                onChangeText={setFacilitiesSummary}
                placeholder="8 indoor courts, pro shop, locker rooms"
                multiline
                numberOfLines={2}
                autoCapitalize="sentences"
              />
            </RegistrationSectionCard>

            {/* Submit Action */}
            <View style={styles.submitContainer}>
              <Button
                testID="submit-application-button"
                label={isSubmitting ? 'Submitting Application...' : 'Submit Club Application'}
                onPress={handleSubmit}
                loading={isSubmitting}
                disabled={isSubmitting}
                size="lg"
                fullWidth
                style={registrationSharedStyles.primaryButton}
              />

              <View style={styles.termsNoticeWrap}>
                <AppText style={registrationSharedStyles.termsNoticeText}>
                  By submitting, you agree to the{' '}
                  <AppText
                    style={registrationSharedStyles.termsLink}
                    onPress={() => router.push('/legal/club_terms' as any)}
                  >
                    Club Terms of Service
                  </AppText>
                  ,{' '}
                  <AppText
                    style={registrationSharedStyles.termsLink}
                    onPress={() => router.push('/legal/privacy_policy' as any)}
                  >
                    Privacy Policy
                  </AppText>
                  , and{' '}
                  <AppText
                    style={registrationSharedStyles.termsLink}
                    onPress={() => router.push('/legal/club_agreement' as any)}
                  >
                    Club Agreement
                  </AppText>
                  .
                </AppText>
              </View>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: Spacing[5],
    paddingTop: Spacing[1],
  },
  columnGap: {
    gap: Spacing[3.5],
  },
  introBlock: {
    gap: 4,
    paddingHorizontal: Spacing[0.5],
    marginBottom: Spacing[0.5],
  },
  introTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: Colors.text.primary,
    lineHeight: 23,
    letterSpacing: -0.2,
  },
  introSubtitle: {
    fontSize: 13.5,
    color: Colors.text.secondary,
    lineHeight: 19,
  },
  submitContainer: {
    gap: Spacing[3],
    marginTop: Spacing[1],
  },
  termsNoticeWrap: {
    paddingHorizontal: Spacing[2],
  },
});
