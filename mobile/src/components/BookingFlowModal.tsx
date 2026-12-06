import React, { useState, useEffect } from 'react';
import { View, StyleSheet, Alert, TouchableOpacity, ScrollView, Modal, KeyboardAvoidingView, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppText } from './AppText';
import { Button } from './Button';
import { Card } from './Card';

import { Calendar } from 'lucide-react-native';
import { FilterChips } from './FilterChips';
import { DateCalendar } from './DateCalendar';
import { Input } from './Input';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth, useClubCourtAvailability, useClubPlayerMembers, useClubStaffBookings, usePlayerProfile } from '@/hooks';
import { bookingApi } from '@/services/api';
import { Colors, Radius, Spacing, Typography } from '@/theme';
import { formatCurrency, formatSlotLabel, parseSlotTime } from '@/utils';
import { composeFullName } from '@/utils/playerProfile';
import type { Booking, BookingPriceCalculation, PlayerActivityItem, PlayerBookingItem } from '@/types';
import { QUERY_KEYS } from '@/constants';
import { CheckoutModal } from './checkout/CheckoutModal';

export interface BookingFlowModalProps {
  visible: boolean;
  onClose: () => void;
  onSuccess: () => void;
  mode: 'staff' | 'player';
  clubId: string;
  initialCourtId?: string;
  initialDate?: string;
  initialSlot?: string; // start_at ISO string
}

export function BookingFlowModal({
  visible,
  onClose,
  onSuccess,
  mode,
  clubId,
  initialCourtId,
  initialDate,
  initialSlot,
}: BookingFlowModalProps) {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { profile, refetch: refetchProfile } = usePlayerProfile();
  const [stage, setStage] = useState<1 | 2 | 3 | 4>(1);

  // Stage 1 Form State
  const [dateStr, setDateStr] = useState<string>(
    initialDate || new Date().toISOString().split('T')[0]
  );
  const [courtId, setCourtId] = useState<string>(initialCourtId || '');
  const [slotIso, setSlotIso] = useState<string>(initialSlot || '');
  const [playerId, setPlayerId] = useState<string | null>(null);
  const [customerText, setCustomerText] = useState<string>('');
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [playersCount, setPlayersCount] = useState<string | null>(null);
  const [notes, setNotes] = useState<string>('');
  const [formError, setFormError] = useState<string | null>(null);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [serverPrice, setServerPrice] = useState<BookingPriceCalculation | null>(null);
  const [isCalculatingPrice, setIsCalculatingPrice] = useState(false);
  const [confirmedBooking, setConfirmedBooking] = useState<Booking | null>(null);
  const [showCheckout, setShowCheckout] = useState(false);

  // Queries & Mutations
  const {
    availability,
    isLoading: isAvailLoading,
    createBooking,
    isBooking: isPlayerBooking,
  } = useClubCourtAvailability(clubId, dateStr, 60);

  const staffClubId = mode === 'staff' ? clubId : null;
  const { playerMembers, isLoading: isMembersLoading } = useClubPlayerMembers(staffClubId);
  const { createStaffBooking, isCreating: isStaffCreating } = useClubStaffBookings(staffClubId);

  const isSubmitting = isStaffCreating || isPlayerBooking;
  const prevVisibleRef = React.useRef(false);

  useEffect(() => {
    // Only reset state when modal transitions from closed to open
    if (visible && !prevVisibleRef.current) {
      setStage(1);
      setFormError(null);
      setServerPrice(null);
      setConfirmedBooking(null);
      setShowDatePicker(false);
      setPlayersCount(null);
      setNotes('');
      if (initialDate) setDateStr(initialDate);
      if (initialCourtId) setCourtId(initialCourtId);
      if (initialSlot) setSlotIso(initialSlot);
      if (mode === 'staff') {
        setPlayerId(null);
        setCustomerText('');
      } else {
        setPlayerId('self');
        void refetchProfile();
      }
    }
    prevVisibleRef.current = visible;
  }, [visible, initialDate, initialCourtId, initialSlot, mode]);

  const availableCourts = React.useMemo(() => {
    if (!availability?.courts) return [];
    return availability.courts.filter((c) => {
      if (!c.slots || c.slots.length === 0) return false;
      if (mode === 'player') {
        return c.slots.some((s) => s.status !== 'BLOCKED');
      }
      return true;
    });
  }, [availability?.courts, mode]);

  // Auto-select first available court if none selected
  useEffect(() => {
    if (availableCourts.length > 0 && !courtId) {
      setCourtId(availableCourts[0].court_id);
    }
  }, [availableCourts, courtId]);

  const selectedCourt = React.useMemo(() => {
    return availability?.courts?.find((c) => c.court_id === courtId);
  }, [availability?.courts, courtId]);

  const courtInterval = selectedCourt?.booking_interval_minutes || 60;

  const durationOptions = React.useMemo(() => {
    const intervals = [30, 60, 90, 120];
    const valid = intervals.filter((dur) => dur >= courtInterval && dur % courtInterval === 0);
    return valid.length > 0 ? valid : [courtInterval];
  }, [courtInterval]);

  const [selectedDuration, setSelectedDuration] = useState<number>(60);

  useEffect(() => {
    if (courtInterval && !durationOptions.includes(selectedDuration)) {
      setSelectedDuration(durationOptions[0] || courtInterval);
    }
  }, [courtInterval, durationOptions, selectedDuration]);

  // Only show slots for selected court that are actually available
  const selectedCourtSlots = availableCourts.find(c => c.court_id === courtId)?.slots || [];

  const handleNextToSummary = async () => {
    if (mode === 'staff' && !playerId && !customerText.trim()) {
      setFormError('Please select or enter a customer name.');
      return;
    }
    if (!courtId) {
      setFormError('Please select a court.');
      return;
    }
    if (selectedCourt?.is_closed) {
      setFormError('This court is closed on this date according to its operating hours.');
      return;
    }
    if (!slotIso) {
      setFormError('Please select a time slot.');
      return;
    }
    setFormError(null);

    const slot = selectedCourtSlots.find(
      (s) => s.start_at === slotIso || new Date(s.start_at).getTime() === new Date(slotIso).getTime()
    );
    const startAt = slot?.start_at || slotIso;
    const endAt = new Date(new Date(startAt).getTime() + selectedDuration * 60 * 1000).toISOString();

    try {
      setIsCalculatingPrice(true);
      const calculation = await bookingApi.calculatePrice(clubId, {
        court_id: courtId,
        start_at: startAt,
        end_at: endAt,
        is_staff: mode === 'staff',
      });
      setServerPrice(calculation);
      setStage(2);
    } catch (err: any) {
      if (mode === 'staff') {
        // Staff/owner booking for walk-in player/guest: fallback to court hourly rate
        const rate = selectedCourt?.price_per_hour != null ? Number(selectedCourt.price_per_hour) : 0;
        const hours = selectedDuration / 60;
        const totalPrice = Math.round(rate * hours * 100) / 100;
        setServerPrice({
          court_id: courtId,
          court_name: selectedCourt?.court_name || selectedCourt?.display_name || 'Court',
          duration_minutes: selectedDuration,
          price_per_hour: rate,
          total_price: totalPrice,
          currency: 'USD',
        });
        setStage(2);
      } else {
        const msg =
          err?.response?.data?.detail ||
          err?.detail ||
          err?.message ||
          'Failed to calculate booking price for this court and time slot.';
        setFormError(msg);
      }
    } finally {
      setIsCalculatingPrice(false);
    }
  };

  const handleConfirmSummary = () => {
    if (isSubmitting) return;
    setFormError(null);
    setShowCheckout(true);
  };

  const handleClose = () => {
    if (stage === 4) {
      onSuccess();
    } else {
      onClose();
    }
  };

  const filteredMembers = playerMembers.filter(m => {
    const text = customerText.toLowerCase();
    const name = m.user_full_name?.toLowerCase() || '';
    const email = m.user_email.toLowerCase();
    return name.includes(text) || email.includes(text);
  });

  const renderStage1 = () => (
    <View style={styles.formContainer}>
      {mode === 'staff' && (
        <View style={[styles.fieldSection, { zIndex: 10 }]}>
          <AppText variant="caption" color="secondary" bold style={styles.fieldLabel}>Customer / Member</AppText>
          <Input 
            placeholder="Type name or email to search..."
            value={customerText}
            onChangeText={(txt) => {
              setCustomerText(txt);
              setShowSuggestions(true);
              setPlayerId(null);
            }}
            onFocus={() => setShowSuggestions(true)}
          />
          {showSuggestions && customerText.trim() !== '' && (
            <View style={styles.suggestionsDropdown}>
              {filteredMembers.length > 0 ? (
                filteredMembers.slice(0, 5).map(m => (
                  <TouchableOpacity 
                    key={m.user_id} 
                    style={styles.suggestionItem}
                    onPress={() => {
                      setPlayerId(m.user_id);
                      setCustomerText(m.user_full_name || m.user_email);
                      setShowSuggestions(false);
                    }}
                  >
                    <AppText variant="body" bold>{m.user_full_name || 'No Name'}</AppText>
                    <AppText variant="caption" color="secondary">{m.user_email}</AppText>
                  </TouchableOpacity>
                ))
              ) : (
                <View style={styles.suggestionItem}>
                  <AppText variant="body" color="secondary">"{customerText}" will be a Walk-in Guest</AppText>
                </View>
              )}
            </View>
          )}
        </View>
      )}

      <View style={styles.fieldSection}>
        <View style={styles.dateHeaderRow}>
          <AppText variant="caption" color="secondary" bold style={styles.fieldLabel}>Date</AppText>
          <TouchableOpacity
            onPress={() => setShowDatePicker((prev) => !prev)}
            style={styles.datePickerToggle}
            accessibilityRole="button"
          >
            <Calendar size={14} color="#0F766E" />
            <AppText style={styles.datePickerToggleText}>
              {showDatePicker ? 'Hide Calendar' : 'Change Date'}
            </AppText>
          </TouchableOpacity>
        </View>

        <TouchableOpacity
          onPress={() => setShowDatePicker((prev) => !prev)}
          style={styles.selectedDateCard}
          activeOpacity={0.8}
        >
          <Calendar size={18} color="#0F766E" />
          <View style={styles.selectedDateInfo}>
            <AppText style={styles.selectedDateMainText}>
              {new Date(dateStr + 'T00:00:00').toLocaleDateString(undefined, {
                weekday: 'long',
                month: 'short',
                day: 'numeric',
                year: 'numeric',
              })}
            </AppText>
            <AppText style={styles.selectedDateSubText}>
              {dateStr === new Date().toISOString().split('T')[0] ? 'Today' : 'Selected Date'}
            </AppText>
          </View>
        </TouchableOpacity>

        {showDatePicker && (
          <View style={styles.calendarContainer}>
            <DateCalendar
              selectedDate={dateStr}
              minDate={new Date().toISOString().split('T')[0]}
              onSelectDate={(newDate) => {
                setDateStr(newDate);
                setSlotIso('');
                setShowDatePicker(false);
              }}
            />
          </View>
        )}
      </View>

      <View style={styles.fieldSection}>
        <AppText variant="caption" color="secondary" bold style={styles.fieldLabel}>Court</AppText>
        {isAvailLoading ? (
          <AppText variant="caption" color="tertiary">Checking availability...</AppText>
        ) : availableCourts.length === 0 ? (
          <AppText variant="caption" color="tertiary">No courts available on this date.</AppText>
        ) : (
          <View style={styles.timeGrid}>
            {availableCourts.map(c => {
              const priceTag = c.price_per_hour != null ? ` (${formatCurrency(c.price_per_hour)}/hr)` : '';
              return (
                <Button
                  key={c.court_id}
                  label={`${c.display_name || c.court_name}${priceTag}`}
                  variant={courtId === c.court_id ? 'primary' : 'secondary'}
                  size="sm"
                  fullWidth={false}
                  onPress={() => {
                    setCourtId(c.court_id);
                    setSlotIso('');
                  }}
                />
              );
            })}
          </View>
        )}
      </View>

      {courtId !== '' && (
        <View style={styles.fieldSection}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: Spacing[1] }}>
            <AppText variant="caption" color="secondary" bold style={styles.fieldLabel}>
              Time ({courtInterval} min slots)
            </AppText>
            {selectedCourt?.is_closed && (
              <AppText variant="caption" color="error" bold>
                Court Closed Today
              </AppText>
            )}
          </View>
          {selectedCourt?.is_closed ? (
            <View style={[styles.errorBox, { backgroundColor: '#FEE2E2', borderColor: '#FCA5A5', marginTop: 4 }]}>
              <AppText variant="caption" style={{ color: '#DC2626' }}>
                This court is closed on this date according to its operating hours. Please select another court or pick another date.
              </AppText>
            </View>
          ) : selectedCourtSlots.length === 0 ? (
            <View style={styles.errorBox}>
              <AppText variant="caption" color="secondary">
                No slots available on this court for the selected date.
              </AppText>
            </View>
          ) : (
            <View style={styles.timeGrid}>
              {selectedCourtSlots.map(slot => {
                const parsed = parseSlotTime(slot.start_time || slot.start_at);
                const label = slot.label || formatSlotLabel(slot.start_time || slot.start_at);
                const isToday = dateStr === new Date().toISOString().split('T')[0];
                const now = new Date();
                const currentMinutes = now.getHours() * 60 + now.getMinutes();
                const isPast =
                  slot.is_past === true ||
                  slot.status === 'PAST' ||
                  (isToday && parsed.minutesFromMidnight <= currentMinutes);

                const closeMinutes = selectedCourt?.close_time
                  ? parseSlotTime(selectedCourt.close_time).minutesFromMidnight
                  : 24 * 60;
                const hasDurationFits = parsed.minutesFromMidnight + selectedDuration <= closeMinutes;

                const available =
                  (slot.status === 'AVAILABLE' || slot.is_available) &&
                  slot.status !== 'BOOKED' &&
                  slot.status !== 'MAINTENANCE' &&
                  slot.status !== 'BLOCKED' &&
                  !isPast &&
                  hasDurationFits;
                const isActive = slotIso === slot.start_at;

                return (
                  <Button
                    key={slot.start_at}
                    label={label}
                    variant={isActive ? 'primary' : 'secondary'}
                    size="sm"
                    onPress={() => setSlotIso(slot.start_at)}
                    disabled={!available}
                    fullWidth={false}
                    style={!available ? [styles.timeBtn, styles.timeBtnDisabled] : styles.timeBtn}
                  />
                );
              })}
            </View>
          )}
        </View>
      )}

      {/* Duration Multi-slot Selector */}
      {courtId !== '' && !selectedCourt?.is_closed && durationOptions.length > 1 && (
        <View style={styles.fieldSection}>
          <AppText variant="caption" color="secondary" bold style={styles.fieldLabel}>
            Booking Duration
          </AppText>
          <View style={styles.timeGrid}>
            {durationOptions.map((dur) => (
              <Button
                key={dur}
                label={`${dur} min`}
                variant={selectedDuration === dur ? 'primary' : 'secondary'}
                size="sm"
                fullWidth={false}
                onPress={() => setSelectedDuration(dur)}
                style={styles.timeBtn}
              />
            ))}
          </View>
        </View>
      )}

      <View style={styles.fieldSection}>
        <AppText variant="caption" color="secondary" bold style={styles.fieldLabel}>
          Expected Number of Players (Optional)
        </AppText>
        <View style={styles.timeGrid}>
          {['1', '2', '3', '4', '5+'].map((c) => (
            <Button
              key={c}
              label={`${c} player${c === '1' ? '' : 's'}`}
              variant={playersCount === c ? 'primary' : 'secondary'}
              size="sm"
              fullWidth={false}
              onPress={() => setPlayersCount(playersCount === c ? null : c)}
            />
          ))}
          <Button
            key="not_specified"
            label="Not sure yet"
            variant={playersCount === null ? 'primary' : 'secondary'}
            size="sm"
            fullWidth={false}
            onPress={() => setPlayersCount(null)}
          />
        </View>
      </View>

      <View style={styles.fieldSection}>
        <Input 
          label="Notes (Optional)"
          placeholder="e.g. Doubles practice"
          value={notes}
          onChangeText={setNotes}
        />
      </View>

      {formError && (
        <View style={styles.errorBox}>
          <AppText variant="caption" color="error">{formError}</AppText>
        </View>
      )}
    </View>
  );

  const renderStage2 = () => {
    const court = availableCourts.find(c => c.court_id === courtId);
    const slot = selectedCourtSlots.find(
      s => s.start_at === slotIso || new Date(s.start_at).getTime() === new Date(slotIso).getTime()
    );
    const selfPlayerName =
      profile?.full_name?.trim() ||
      user?.full_name?.trim() ||
      composeFullName(profile?.first_name, profile?.last_name) ||
      profile?.display_name ||
      'Player';
    const pName = mode === 'staff' 
      ? (playerId ? playerMembers.find(m => m.user_id === playerId)?.user_full_name : customerText.trim())
      : selfPlayerName;

    const rateText = serverPrice != null
      ? `${formatCurrency(serverPrice.price_per_hour)}/hour`
      : (court?.price_per_hour != null ? `${formatCurrency(court.price_per_hour)}/hour` : 'Free / Included');
    const totalText = serverPrice != null
      ? formatCurrency(serverPrice.total_price)
      : (court?.price_per_hour != null ? formatCurrency(court.price_per_hour) : '$0.00 (Included)');
    const durationText = serverPrice?.duration_minutes
      ? `${serverPrice.duration_minutes} minutes`
      : `${selectedDuration} minutes`;

    return (
      <View style={styles.formContainer}>
        <Card style={styles.summaryCard}>
          <SummaryRow label="Customer" value={pName || 'Member'} />
          <SummaryRow label="Court" value={serverPrice?.court_name || court?.display_name || court?.court_name || 'Court'} />
          <SummaryRow 
            label="Date" 
            value={new Date(dateStr + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })} 
          />
          <SummaryRow 
            label="Time" 
            value={
              slot?.start_at
                ? `${formatSlotLabel(slot.start_at)} – ${formatSlotLabel(
                    slot.end_at ||
                      new Date(
                        new Date(slot.start_at).getTime() +
                          selectedDuration * 60 * 1000
                      ).toISOString()
                  )}`
                : '—'
            } 
          />
          <SummaryRow label="Duration" value={durationText} />
          <SummaryRow label="Rate" value={rateText} />
          <SummaryRow label="Expected Players" value={playersCount ? `${playersCount} players` : 'Not specified'} />
          
          <View style={styles.divider} />
          <SummaryRow label="Total" value={totalText} isTotal />
        </Card>
        
        {formError && (
          <View style={styles.errorBox}>
            <AppText variant="caption" color="error">{formError}</AppText>
          </View>
        )}
      </View>
    );
  };

  const renderStage3 = () => {
    const court = availableCourts.find(c => c.court_id === courtId);
    const totalAmount = serverPrice != null
      ? formatCurrency(serverPrice.total_price)
      : (court?.price_per_hour != null 
        ? formatCurrency(court.price_per_hour) 
        : '$0.00');

    return (
      <View style={styles.formContainer}>
        <AppText variant="heading3" style={{ marginBottom: Spacing[2] }}>Payment</AppText>
        <Card style={styles.summaryCard}>
          <AppText variant="body" color="secondary" style={{ marginBottom: Spacing[2] }}>
            Amount Due (Server-Verified)
          </AppText>
          <AppText variant="heading2" style={{ marginBottom: Spacing[4] }}>{totalAmount}</AppText>
          
          <AppText variant="caption" color="tertiary">
            {serverPrice != null && Number(serverPrice.total_price) > 0
              ? `Calculated server court rate is ${formatCurrency(serverPrice.price_per_hour)}/hour for ${serverPrice.duration_minutes}m duration.`
              : (court?.price_per_hour != null && Number(court.price_per_hour) > 0
                ? `Court rate is ${formatCurrency(court.price_per_hour)}/hour. Price is calculated and confirmed by the server.` 
                : 'This booking is fully covered by membership or internal staff credit. No external payment required at this time.')}
          </AppText>
        </Card>
        {formError && (
          <View style={styles.errorBox}>
            <AppText variant="caption" color="error">{formError}</AppText>
          </View>
        )}
      </View>
    );
  };

  const renderStage4 = () => {
    const court = availableCourts.find(c => c.court_id === courtId);
    const slot = selectedCourtSlots.find(
      s => s.start_at === slotIso || new Date(s.start_at).getTime() === new Date(slotIso).getTime()
    );
    const selfPlayerName =
      profile?.full_name?.trim() ||
      user?.full_name?.trim() ||
      composeFullName(profile?.first_name, profile?.last_name) ||
      profile?.display_name ||
      'Player';
    const pName = mode === 'staff' 
      ? (playerId ? playerMembers.find(m => m.user_id === playerId)?.user_full_name : customerText.trim())
      : selfPlayerName;

    const confirmedCourtName = confirmedBooking?.court?.name || serverPrice?.court_name || court?.display_name || court?.court_name || 'Court';
    const confirmedStartIso = confirmedBooking?.start_at || slot?.start_at || slotIso;
    const confirmedEndIso =
      confirmedBooking?.end_at ||
      slot?.end_at ||
      (confirmedStartIso
        ? new Date(
            new Date(confirmedStartIso).getTime() +
              selectedDuration * 60 * 1000
          ).toISOString()
        : null);

    const confirmedTotal = confirmedBooking?.total_price != null
      ? `Total: ${formatCurrency(confirmedBooking.total_price)}`
      : (serverPrice != null
        ? `Total: ${formatCurrency(serverPrice.total_price)}`
        : (court?.price_per_hour != null
          ? `Total: ${formatCurrency(court.price_per_hour)}`
          : 'Free / Included'));

    return (
      <View style={styles.successContainer}>
        <View style={styles.successIcon}>
          <AppText variant="heading1" color="inverse">✓</AppText>
        </View>
        <AppText variant="heading2" style={{ marginBottom: Spacing[2] }}>Booking Confirmed!</AppText>
        <AppText variant="body" color="secondary" style={{ textAlign: 'center', marginBottom: Spacing[4] }}>
          {pName} has been confirmed for:
        </AppText>
        <Card style={styles.summaryCard}>
          <AppText variant="heading3">{confirmedCourtName}</AppText>
          <AppText variant="body" color="secondary">
            {new Date(dateStr + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}
          </AppText>
          <AppText variant="body" color="secondary">
            {confirmedStartIso && confirmedEndIso
              ? `${formatSlotLabel(confirmedStartIso)} – ${formatSlotLabel(confirmedEndIso)}`
              : ''}
          </AppText>
          <AppText variant="body" color="primary" bold style={{ marginTop: Spacing[1] }}>
            {confirmedTotal}
          </AppText>
        </Card>
      </View>
    );
  };

  const getActions = () => {
    switch (stage) {
      case 1:
        return [
          { label: 'Cancel', variant: 'secondary' as const, onPress: handleClose },
          { 
            label: isCalculatingPrice ? 'Calculating...' : 'Next \u2192 Summary', 
            variant: 'primary' as const, 
            onPress: handleNextToSummary,
            loading: isCalculatingPrice,
            disabled: isCalculatingPrice,
          }
        ];
      case 2:
        return [
          { label: 'Back', variant: 'secondary' as const, onPress: () => setStage(1) },
          { label: 'Continue to Checkout', variant: 'primary' as const, onPress: handleConfirmSummary }
        ];
      case 3:
        return [
          { label: 'Back', variant: 'secondary' as const, onPress: () => setStage(2), disabled: isSubmitting },
          { label: 'Continue to Checkout', variant: 'primary' as const, onPress: handleConfirmSummary }
        ];
      case 4:
        return [
          { label: 'Close', variant: 'primary' as const, onPress: handleClose }
        ];
    }
  };

  const renderHeader = () => (
    <View style={styles.headerContainer}>
      <View style={styles.headerTopRow}>
        <AppText variant="heading2" style={styles.headerTitle}>
          {stage === 4 ? 'Booking Confirmed' : 'New Booking'}
        </AppText>
        <TouchableOpacity
          onPress={handleClose}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          style={styles.closeButton}
        >
          <AppText style={styles.closeIcon}>✕</AppText>
        </TouchableOpacity>
      </View>
      {stage !== 4 && (
        <View style={styles.stepTitleRow}>
          <AppText variant="heading3" style={styles.stepTitle}>
            {stage === 1 ? 'Step 1 — Details' : 'Step 2 — Review'}
          </AppText>
        </View>
      )}
    </View>
  );

  const renderFooter = () => {
    if (stage === 4) {
      return (
        <View style={[styles.footerContainer, styles.footerContainerEnd]}>
          <Button label="Close" variant="primary" size="md" onPress={handleClose} style={styles.footerActionSingle} />
        </View>
      );
    }
    const actions = getActions();
    return (
      <View style={styles.footerContainer}>
        {actions.map((act) => (
          <Button 
            key={act.label} 
            label={act.label} 
            variant={act.variant} 
            size="md"
            onPress={act.onPress} 
            loading={'loading' in act ? act.loading : undefined}
            disabled={'disabled' in act ? act.disabled : undefined}
            style={styles.footerActionBtn}
          />
        ))}
      </View>
    );
  };

  const selectedCourtObj = availableCourts.find((c) => c.court_id === courtId);
  const selectedSlotObj = selectedCourtSlots.find(
    (s) => s.start_at === slotIso || new Date(s.start_at).getTime() === new Date(slotIso).getTime()
  );
  const resolvedStartAt = selectedSlotObj?.start_at || slotIso;
  const resolvedEndAt = resolvedStartAt
    ? new Date(new Date(resolvedStartAt).getTime() + selectedDuration * 60 * 1000).toISOString()
    : undefined;
  const formattedCourtDate = dateStr
    ? new Date(dateStr + 'T00:00:00').toLocaleDateString(undefined, {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
    : undefined;
  const formattedCourtTime =
    resolvedStartAt && resolvedEndAt
      ? `${formatSlotLabel(resolvedStartAt)} – ${formatSlotLabel(resolvedEndAt)}`
      : undefined;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={handleClose}
      statusBarTranslucent
    >
      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.keyboardView}
        >
          {renderHeader()}

          {stage !== 4 && (
            <View style={styles.progressRow}>
              {[1, 2, 3].map(s => (
                <View key={s} style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
                  <View style={[styles.progressBubble, stage >= s && styles.progressBubbleActive]}>
                    <AppText variant="caption" color={stage >= s ? 'inverse' : 'secondary'} bold>{s}</AppText>
                  </View>
                  {s !== 3 && <View style={[styles.progressLine, stage > s && styles.progressLineActive]} />}
                </View>
              ))}
            </View>
          )}

          <ScrollView 
            style={styles.bodyScroll}
            contentContainerStyle={styles.bodyContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {stage === 1 && renderStage1()}
            {stage === 2 && renderStage2()}
            {stage === 4 && renderStage4()}
          </ScrollView>

          {renderFooter()}
        </KeyboardAvoidingView>

        {showCheckout && (
          <CheckoutModal
            visible={showCheckout}
            onClose={() => {
              setShowCheckout(false);
              if (stage === 4 || confirmedBooking) {
                onSuccess();
              }
            }}
            showBackButton
            onBack={() => setShowCheckout(false)}
            clubId={clubId}
            purpose="court_booking"
            activityId={courtId}
            activityTitle={selectedCourtObj?.display_name || selectedCourtObj?.court_name || 'Court Reservation'}
            activitySubtitle={selectedCourtObj?.indoor_outdoor === 'indoor' ? 'Indoor Court' : 'Outdoor Court'}
            startAt={resolvedStartAt}
            endAt={resolvedEndAt}
            durationMinutes={selectedDuration}
            participantsInfo={playersCount ? `${playersCount} players` : undefined}
            summaryDetails={[
              {
                key: 'court',
                label: 'Court',
                value: selectedCourtObj?.display_name || selectedCourtObj?.court_name || 'Court',
                icon: 'map',
              },
              ...(formattedCourtDate
                ? [{ key: 'date', label: 'Date', value: formattedCourtDate, icon: 'calendar' as const }]
                : []),
              ...(formattedCourtTime
                ? [{ key: 'time', label: 'Time', value: formattedCourtTime, icon: 'clock' as const }]
                : []),
              {
                key: 'duration',
                label: 'Duration',
                value: `${selectedDuration} minutes`,
                icon: 'timer',
              },
              ...(playersCount
                ? [{ key: 'players', label: 'Players', value: `${playersCount} players`, icon: 'users' as const }]
                : []),
            ]}
            metadata={{
              notes: notes.trim(),
              staff_booking: mode === 'staff',
              player_id: playerId || undefined,
              guest_name: !playerId && customerText.trim() ? customerText.trim() : undefined,
              player_count: playersCount ? (playersCount === '5+' ? 5 : parseInt(playersCount, 10)) : null,
            }}
            onSuccess={(res) => {
              const regOrBooking = res.booking_or_registration;
              if (regOrBooking) {
                setConfirmedBooking(regOrBooking as any);
              }
              setStage(4);

              // ─── Direct Authoritative Cache Updates (0 ms UI lag) ───
              const bookingId = (regOrBooking as any)?.booking_id || res.payment?.id || `booking_${Date.now()}`;
              const courtObj = availableCourts.find((c) => c.court_id === courtId);
              const courtTitle = (regOrBooking as any)?.court_name || courtObj?.display_name || courtObj?.court_name || 'Court Reservation';
              const resolvedStartAt = (regOrBooking as any)?.start_at || slotIso;
              const resolvedEndAt = (regOrBooking as any)?.end_at || (slotIso ? new Date(new Date(slotIso).getTime() + selectedDuration * 60 * 1000).toISOString() : undefined);
              const paidAmount = typeof (regOrBooking as any)?.total_price === 'number' ? (regOrBooking as any).total_price : Number(res.payment?.amount || 0);
              const paidCurrency = (regOrBooking as any)?.currency || res.payment?.currency || 'USD';
              const resolvedClubName = (regOrBooking as any)?.club_name || res.payment?.club_name || 'Pickleball Club';

              // 1. Direct Cache Update: My Bookings
              const newBookingItem: PlayerBookingItem = {
                id: `court_${bookingId}`,
                activity_type: 'court',
                record_id: bookingId,
                activity_id: courtId || bookingId,
                title: courtTitle,
                description: notes.trim() || undefined,
                club_id: clubId || '',
                club_name: resolvedClubName,
                status: 'confirmed',
                status_label: 'Confirmed',
                start_at: resolvedStartAt,
                end_at: resolvedEndAt,
                location: courtTitle,
                price: paidAmount,
                currency: paidCurrency,
                image_url: (courtObj as any)?.image_url || (courtObj as any)?.photo_url || null,
                details: {
                  court_type: courtObj?.indoor_outdoor || 'indoor',
                  duration_minutes: selectedDuration,
                  notes: notes.trim() || null,
                },
                created_at: new Date().toISOString(),
              };

              queryClient.setQueriesData(
                { queryKey: ['player', 'my-bookings'] },
                (old: any) => {
                  if (!old) return old;
                  const existingItems = old.items || [];
                  if (existingItems.some((it: any) => it.record_id === bookingId || it.id === newBookingItem.id)) {
                    return old;
                  }
                  return {
                    ...old,
                    total: (old.total ?? existingItems.length) + 1,
                    items: [newBookingItem, ...existingItems],
                  };
                }
              );

              // 2. Direct Cache Update: Home Recent Activity
              const newActivityItem: PlayerActivityItem = {
                id: `activity_${bookingId}`,
                activity_type: 'booking_created',
                title: 'Court Booking',
                description: `Reserved ${courtTitle}`,
                timestamp: new Date().toISOString(),
                entity_type: 'booking',
                entity_id: bookingId,
              };

              queryClient.setQueryData(
                QUERY_KEYS.PLAYER_ACTIVITY,
                (old: PlayerActivityItem[] | undefined) => {
                  const list = old || [];
                  if (list.some((it) => it.entity_id === bookingId)) {
                    return list;
                  }
                  return [newActivityItem, ...list];
                }
              );

              // 3. Direct Cache Update: Court Availability Slots
              if (clubId) {
                queryClient.setQueriesData(
                  { queryKey: ['clubs', clubId, 'availability'] },
                  (old: any) => {
                    if (!old || !Array.isArray(old?.courts)) return old;
                    return {
                      ...old,
                      courts: old.courts.map((court: any) => {
                        if (court.court_id === courtId || court.id === courtId) {
                          return {
                            ...court,
                            slots: court.slots?.map((s: any) => {
                              if (s.start_at === resolvedStartAt) {
                                return { ...s, is_available: false, status: 'BOOKED' };
                              }
                              return s;
                            }),
                          };
                        }
                        return court;
                      }),
                    };
                  }
                );
              }

              // Background query invalidations for eventual server consistency
              queryClient.invalidateQueries({ queryKey: ['bookings'] });
              queryClient.invalidateQueries({ queryKey: ['player', 'my-bookings'] });
              queryClient.invalidateQueries({ queryKey: ['player', 'payments'] });
              queryClient.invalidateQueries({ queryKey: ['player', 'activity'] });
              queryClient.invalidateQueries({ queryKey: ['player', 'upcoming-activities'] });
              if (clubId) {
                queryClient.invalidateQueries({ queryKey: ['clubs', clubId, 'availability'] });
                queryClient.invalidateQueries({ queryKey: ['clubs', clubId, 'court-availability'] });
                queryClient.invalidateQueries({ queryKey: ['clubs', clubId, 'staff-bookings'] });
                queryClient.invalidateQueries({ queryKey: ['clubs', clubId, 'payments'] });
                queryClient.invalidateQueries({ queryKey: ['clubs', clubId, 'analytics'] });
              }
            }}
          />
        )}
      </SafeAreaView>
    </Modal>
  );
}

function SummaryRow({ label, value, isTotal }: { label: string, value: string, isTotal?: boolean }) {
  return (
    <View style={styles.summaryRow}>
      <AppText variant={isTotal ? 'body' : 'caption'} color="secondary" bold={isTotal} style={styles.summaryLabel}>{label}</AppText>
      <AppText variant={isTotal ? 'heading3' : 'body'} bold>{value}</AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: Colors.background.primary },
  keyboardView: { flex: 1 },
  bodyScroll: { flex: 1 },
  bodyContent: { paddingBottom: Spacing[8] },
  
  headerContainer: {
    paddingHorizontal: Spacing[4],
    paddingTop: Spacing[3],
    paddingBottom: Spacing[2],
    borderBottomWidth: 1,
    borderBottomColor: Colors.surface.border,
    backgroundColor: Colors.background.primary,
  },
  headerTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: Spacing[1] },
  headerTitle: { color: Colors.text.primary, fontWeight: '700', fontSize: 20 },
  closeButton: { width: 32, height: 32, borderRadius: 16, backgroundColor: Colors.surface.elevated, alignItems: 'center', justifyContent: 'center' },
  closeIcon: { fontSize: 16, color: Colors.text.secondary, fontWeight: '600' },
  stepTitleRow: { marginTop: Spacing[1] },
  stepTitle: { color: Colors.text.primary, fontWeight: '600', fontSize: 16 },

  footerContainer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: Spacing[4],
    gap: Spacing[3],
    borderTopWidth: 1,
    borderTopColor: Colors.surface.border,
    backgroundColor: Colors.background.primary,
  },
  footerContainerEnd: {
    justifyContent: 'flex-end',
  },
  footerActionBtn: {
    flexGrow: 0,
    flexShrink: 1,
    minWidth: 100,
    maxWidth: '65%',
  },
  footerActionSingle: {
    minWidth: 140,
  },

  progressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: Spacing[4],
    marginTop: Spacing[4],
    paddingHorizontal: Spacing[4],
  },
  progressBubble: {
    width: 24, height: 24, borderRadius: 12,
    backgroundColor: Colors.background.secondary,
    alignItems: 'center', justifyContent: 'center'
  },
  progressBubbleActive: {
    backgroundColor: Colors.brand.primary,
  },
  progressLine: {
    flex: 1, height: 2, backgroundColor: Colors.surface.border,
    marginHorizontal: 4,
  },
  progressLineActive: {
    backgroundColor: Colors.brand.primary,
  },
  formContainer: { gap: Spacing[4], paddingHorizontal: Spacing[4] },
  fieldSection: { marginBottom: Spacing[2], zIndex: 1 },
  fieldLabel: { marginBottom: Spacing[2] },
  dateHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: Spacing[2],
  },
  datePickerToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: Radius.sm,
    backgroundColor: '#F0FDFA',
    borderWidth: 1,
    borderColor: '#99F6E4',
  },
  datePickerToggleText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#0F766E',
  },
  selectedDateCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing[3],
    padding: Spacing[3],
    backgroundColor: '#F8FAFC',
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  selectedDateInfo: {
    flex: 1,
  },
  selectedDateMainText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
  },
  selectedDateSubText: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 1,
  },
  calendarContainer: {
    marginTop: Spacing[2],
    backgroundColor: '#FFFFFF',
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: Spacing[2],
  },
  timeGrid: {
    flexDirection: 'row', flexWrap: 'wrap', gap: Spacing[3]
  },
  timeBtn: { minWidth: 100 },
  timeBtnDisabled: { opacity: 0.5 },
  errorBox: {
    backgroundColor: Colors.status.errorBg,
    padding: Spacing[4], borderRadius: Radius.md,
    borderWidth: 1, borderColor: Colors.status.error,
    marginHorizontal: Spacing[4]
  },
  summaryCard: {
    marginHorizontal: Spacing[4],
    padding: Spacing[5],
    gap: Spacing[3],
    borderRadius: Radius.lg,
  },
  summaryRow: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'
  },
  summaryLabel: { width: 120 },
  divider: { height: 1, backgroundColor: Colors.surface.border, marginVertical: Spacing[3] },
  successContainer: {
    alignItems: 'center', paddingVertical: Spacing[8]
  },
  successIcon: {
    width: 64, height: 64, borderRadius: 32, backgroundColor: Colors.brand.primary,
    alignItems: 'center', justifyContent: 'center', marginBottom: Spacing[4]
  },
  suggestionsDropdown: {
    position: 'absolute',
    top: 68,
    left: Spacing[4],
    right: Spacing[4],
    backgroundColor: Colors.surface.elevated,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: Colors.surface.borderLight,
    maxHeight: 200,
    zIndex: 100,
    elevation: 5,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 12,
  },
  suggestionItem: {
    padding: Spacing[3],
    borderBottomWidth: 1,
    borderBottomColor: Colors.surface.borderLight,
  }
});
