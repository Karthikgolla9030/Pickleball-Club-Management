/**
 * Formats club weekly operating schedules into clean, human-readable lines
 * without comma-clutter or ellipsis truncation.
 */
import type { Club, WeeklyOperatingHoursMap } from '@/types';
import { parseTimeString } from './timeUtils';

export interface FormattedScheduleLine {
  daysLabel: string;
  hoursLabel: string;
}

export const OPERATING_DAYS_OF_WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
export type OperatingDayKey = (typeof OPERATING_DAYS_OF_WEEK)[number];
export const DEFAULT_OPERATING_DAYS_STRING = 'Mon,Tue,Wed,Thu,Fri,Sat,Sun';

const ORDERED_DAYS: ReadonlyArray<{
  key: keyof WeeklyOperatingHoursMap;
  short: OperatingDayKey;
  full: string;
}> = [
  { key: 'monday', short: 'Mon', full: 'Monday' },
  { key: 'tuesday', short: 'Tue', full: 'Tuesday' },
  { key: 'wednesday', short: 'Wed', full: 'Wednesday' },
  { key: 'thursday', short: 'Thu', full: 'Thursday' },
  { key: 'friday', short: 'Fri', full: 'Friday' },
  { key: 'saturday', short: 'Sat', full: 'Saturday' },
  { key: 'sunday', short: 'Sun', full: 'Sunday' },
];

const DAY_ALIASES: Record<string, number> = {
  mon: 0,
  monday: 0,
  tue: 1,
  tues: 1,
  tuesday: 1,
  wed: 2,
  wednesday: 2,
  thu: 3,
  thur: 3,
  thurs: 3,
  thursday: 3,
  fri: 4,
  friday: 4,
  sat: 5,
  saturday: 5,
  sun: 6,
  sunday: 6,
};

function formatCompact12h(raw: string): string {
  const parsed = parseTimeString(raw);
  if (!parsed) return raw.trim();
  const mins = String(parsed.minute).padStart(2, '0');
  return `${parsed.hour12}:${mins} ${parsed.period}`;
}

export function formatOperatingHoursRange(
  openingTime?: string | null,
  closingTime?: string | null,
): string | null {
  if (!openingTime || !closingTime) return null;
  const openFormatted = formatCompact12h(openingTime);
  const closeFormatted = formatCompact12h(closingTime);
  if (!openFormatted || !closeFormatted) return null;
  return `${openFormatted} – ${closeFormatted}`;
}

/**
 * Formats an array of weekday indices (0=Mon .. 6=Sun) into compact ranges:
 * - [0,1,2,3,4,5,6] -> "Every day" (or custom fullWeekLabel)
 * - [0,1,2,3,4] -> "Mon – Fri" (or "Monday – Friday" when longNames is true)
 * - [0,1,2,4,5] -> "Mon – Wed, Fri – Sat"
 */
export function formatDayIndices(
  indices: number[],
  options?: { fullWeekLabel?: string; longNames?: boolean },
): string {
  const uniqueSorted = Array.from(new Set(indices))
    .filter((i) => i >= 0 && i <= 6)
    .sort((a, b) => a - b);

  if (uniqueSorted.length === 0) return '';
  if (uniqueSorted.length === 7) return options?.fullWeekLabel ?? 'Every day';

  const getName = (idx: number) =>
    options?.longNames ? ORDERED_DAYS[idx].full : ORDERED_DAYS[idx].short;

  const runs: string[] = [];
  let start = uniqueSorted[0];
  let prev = uniqueSorted[0];

  for (let i = 1; i <= uniqueSorted.length; i += 1) {
    const curr = uniqueSorted[i];
    if (curr === prev + 1) {
      prev = curr;
      continue;
    }
    const len = prev - start + 1;
    if (len >= 2) {
      runs.push(`${getName(start)} – ${getName(prev)}`);
    } else {
      runs.push(getName(start));
    }
    start = curr;
    prev = curr;
  }

  return runs.join(', ');
}

function parseDayIndicesFromInput(
  operatingDays?: string | readonly string[] | null,
  fallbackToAll = true,
): number[] {
  const allIndices = [0, 1, 2, 3, 4, 5, 6];
  if (operatingDays === null || operatingDays === undefined) {
    return fallbackToAll ? allIndices : [];
  }

  const raw = Array.isArray(operatingDays)
    ? operatingDays.join(',')
    : String(operatingDays);

  const cleaned = raw.replace(/[\[\]"']/g, '').trim();
  if (!cleaned) {
    return fallbackToAll ? allIndices : [];
  }

  const normalizedLower = cleaned.toLowerCase();
  if (
    normalizedLower === 'every day' ||
    normalizedLower === 'everyday' ||
    normalizedLower === 'daily' ||
    normalizedLower === 'all week' ||
    normalizedLower === '7 days'
  ) {
    return allIndices;
  }
  if (normalizedLower === 'weekdays') {
    return [0, 1, 2, 3, 4];
  }
  if (normalizedLower === 'weekends') {
    return [5, 6];
  }

  const indices = new Set<number>();
  const tokens = cleaned
    .split(/[,&]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  for (const token of tokens) {
    // Support ranges like "Mon - Sun", "Monday – Friday", or "Mon to Fri"
    const rangeParts = token
      .split(/\s*(?:[-–—]+|\bto\b)\s*/i)
      .map((p) => p.trim())
      .filter(Boolean);

    if (rangeParts.length === 2) {
      const a = DAY_ALIASES[rangeParts[0].toLowerCase()];
      const b = DAY_ALIASES[rangeParts[1].toLowerCase()];
      if (a !== undefined && b !== undefined) {
        if (a <= b) {
          for (let d = a; d <= b; d += 1) indices.add(d);
        } else {
          for (let d = a; d <= 6; d += 1) indices.add(d);
          for (let d = 0; d <= b; d += 1) indices.add(d);
        }
        continue;
      }
    }
    const single = DAY_ALIASES[token.toLowerCase()];
    if (single !== undefined) {
      indices.add(single);
    }
  }

  if (indices.size === 0) {
    return fallbackToAll ? allIndices : [];
  }
  return Array.from(indices).sort((a, b) => a - b);
}

function parseDayIndicesFromString(operatingDays?: string | null): number[] {
  return parseDayIndicesFromInput(operatingDays, true);
}

/**
 * Parses operating days from a string ("Mon,Tue,Wed", "Monday - Sunday", etc.)
 * or array into canonical unique keys ordered Mon -> Sun.
 */
export function parseOperatingDays(
  rawDays?: string | readonly string[] | null,
  fallbackToAll = true,
): OperatingDayKey[] {
  return parseDayIndicesFromInput(rawDays, fallbackToAll).map(
    (idx) => ORDERED_DAYS[idx].short,
  );
}

/**
 * Serializes operating day selections into canonical comma-separated keys ("Mon,Tue,..."),
 * deduplicated and ordered Mon -> Sun.
 */
export function serializeOperatingDays(days: string | readonly string[]): string {
  return parseOperatingDays(days, false).join(',');
}

/**
 * Formats stored operating days into a clean, human-readable label.
 */
export function formatOperatingDaysSummary(
  rawDays?: string | readonly string[] | null,
  options?: {
    emptyLabel?: string;
    fullWeekLabel?: string;
    longNames?: boolean;
  },
): string {
  if (rawDays === null || rawDays === undefined) {
    return options?.emptyLabel ?? '';
  }
  const rawStr = Array.isArray(rawDays) ? rawDays.join(',') : String(rawDays);
  if (!rawStr.trim()) {
    return options?.emptyLabel ?? '';
  }
  if (/closed/i.test(rawStr)) {
    return 'Closed';
  }
  const indices = parseDayIndicesFromInput(rawDays, false);
  if (indices.length === 0) {
    return rawStr.trim();
  }
  return formatDayIndices(indices, {
    fullWeekLabel: options?.fullWeekLabel,
    longNames: options?.longNames,
  });
}

/**
 * Produces structured schedule lines from a Club's `operating_hours` map (if set)
 * or falls back cleanly to `operating_days` + `opening_time` / `closing_time`.
 * Groups identical hours across days and uses "Every day" when all 7 days match.
 */
export function formatClubOperatingSchedule(
  club: Pick<Club, 'operating_hours' | 'operating_days' | 'opening_time' | 'closing_time'>,
): FormattedScheduleLine[] {
  const fallbackHours = formatOperatingHoursRange(club.opening_time, club.closing_time);
  const weekly = club.operating_hours;

  if (weekly && typeof weekly === 'object') {
    const groups = new Map<string, { indices: number[]; hoursLabel: string }>();

    ORDERED_DAYS.forEach((dayMeta, idx) => {
      const cfg = weekly[dayMeta.key];
      if (!cfg) {
        if (fallbackHours) {
          const existing = groups.get(fallbackHours) ?? { indices: [], hoursLabel: fallbackHours };
          existing.indices.push(idx);
          groups.set(fallbackHours, existing);
        }
        return;
      }

      if (cfg.is_closed) {
        return;
      }

      const dayHours =
        formatOperatingHoursRange(cfg.open_time, cfg.close_time) ?? fallbackHours;
      if (!dayHours) return;

      const existing = groups.get(dayHours) ?? { indices: [], hoursLabel: dayHours };
      existing.indices.push(idx);
      groups.set(dayHours, existing);
    });

    if (groups.size > 0) {
      return Array.from(groups.values()).map((grp) => ({
        daysLabel: formatDayIndices(grp.indices),
        hoursLabel: grp.hoursLabel,
      }));
    }

    // All 7 days explicitly marked closed
    const anyConfigured = ORDERED_DAYS.some((d) => Boolean(weekly[d.key]));
    if (anyConfigured && ORDERED_DAYS.every((d) => weekly[d.key]?.is_closed)) {
      return [{ daysLabel: 'Closed', hoursLabel: 'See club details' }];
    }
  }

  const dayIndices = parseDayIndicesFromString(club.operating_days);
  const daysLabel = formatDayIndices(dayIndices) || 'Every day';
  const hoursLabel = fallbackHours || 'Hours not specified';
  return [{ daysLabel, hoursLabel }];
}
