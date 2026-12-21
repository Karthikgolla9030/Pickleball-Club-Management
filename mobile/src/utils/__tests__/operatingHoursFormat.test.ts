import {
  DEFAULT_OPERATING_DAYS_STRING,
  formatDayIndices,
  formatOperatingDaysSummary,
  OPERATING_DAYS_OF_WEEK,
  parseOperatingDays,
  serializeOperatingDays,
} from '../operatingHoursFormat';

function assert(condition: boolean, msg: string): void {
  if (!condition) {
    throw new Error(`Test failed: ${msg}`);
  }
}

export function runOperatingHoursFormatTests(): void {
  assert(
    OPERATING_DAYS_OF_WEEK.join(',') === DEFAULT_OPERATING_DAYS_STRING,
    'Canonical days constant matches default Mon..Sun string',
  );

  // Empty & null handling with fallbackToAll toggle
  assert(
    parseOperatingDays('', false).length === 0,
    'Empty string returns [] when fallbackToAll is false',
  );
  assert(
    parseOperatingDays(null, true).length === 7,
    'Null returns all 7 days when fallbackToAll is true',
  );

  // Canonical ordering & deduplication regardless of input order/aliases
  const unordered = parseOperatingDays(['Sunday', 'mon', 'Fri', 'Wed', 'Mon', 'tues'], false);
  assert(
    unordered.join(',') === 'Mon,Tue,Wed,Fri,Sun',
    `Expected Mon,Tue,Wed,Fri,Sun, got ${unordered.join(',')}`,
  );

  assert(
    serializeOperatingDays(['Sun', 'Wed', 'Mon', 'Wed']) === 'Mon,Wed,Sun',
    'serializeOperatingDays deduplicates and sorts Mon -> Sun',
  );

  // Ranges & keywords
  assert(
    parseOperatingDays('Monday - Sunday', false).length === 7,
    'Monday - Sunday parses to all 7 days',
  );
  assert(
    parseOperatingDays('Mon - Fri', false).join(',') === 'Mon,Tue,Wed,Thu,Fri',
    'Mon - Fri parses to weekdays',
  );
  assert(
    parseOperatingDays('Weekends', false).join(',') === 'Sat,Sun',
    'Weekends keyword parses to Sat,Sun',
  );
  assert(
    parseOperatingDays('["Mon","Thu","Sat"]', false).join(',') === 'Mon,Thu,Sat',
    'JSON array string parses cleanly',
  );
  assert(
    parseOperatingDays('Mon to Wed', false).join(',') === 'Mon,Tue,Wed',
    'Mon to Wed range parses cleanly without splitting on letters in day names',
  );

  // Formatting summaries
  assert(
    formatDayIndices([0, 1, 2, 3, 4, 5, 6]) === 'Every day',
    'All 7 days format to Every day',
  );
  assert(
    formatOperatingDaysSummary('Mon,Tue,Wed,Thu,Fri') === 'Mon – Fri',
    'Mon-Fri formats cleanly as compact range',
  );
  assert(
    formatOperatingDaysSummary('Mon,Tue,Wed,Thu,Fri', { longNames: true }) === 'Monday – Friday',
    'Mon-Fri longNames formats cleanly as Monday – Friday',
  );
  assert(
    formatOperatingDaysSummary('Mon,Wed,Fri') === 'Mon, Wed, Fri',
    'Non-contiguous days format as comma-separated short labels',
  );
  assert(
    formatOperatingDaysSummary('', { emptyLabel: 'Schedule not configured' }) ===
      'Schedule not configured',
    'Empty input respects emptyLabel',
  );
}

runOperatingHoursFormatTests();
console.log('operatingHoursFormat tests passed!');
