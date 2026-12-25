/** The repeat editor's fields, read from a rule and written back. What it has no field for is kept as it was. Pure. */
export type RepeatFreq = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';

export interface RepeatFields {
  freq: RepeatFreq;
  interval: number;
  byDay: string[];
  /** Its last day (`YYYY-MM-DD`), or empty. */
  until: string;
  /** The rest of the rule ("the last Friday", "on the 1st and 15th"): it holds as long as the frequency does. */
  kept: string;
}

export function readRepeat(rrule: string | undefined): RepeatFields {
  const { FREQ, INTERVAL, BYDAY, UNTIL, ...rest } = Object.fromEntries(
    (rrule ?? 'FREQ=WEEKLY')
      .replace(/^RRULE:/i, '')
      .split(';')
      .map((kv) => kv.split('=') as [string, string]),
  ) as Record<string, string | undefined>;
  const freq = (FREQ ?? 'WEEKLY') as RepeatFreq;
  const weekly = freq === 'WEEKLY';
  const kept = Object.entries({ ...(weekly ? {} : { BYDAY }), ...rest })
    .filter(([k, v]) => k && v)
    .map(([k, v]) => `;${k}=${v}`)
    .join('');
  const day = /^(\d{4})(\d{2})(\d{2})/.exec(UNTIL ?? '');
  return { freq, interval: Number(INTERVAL ?? 1) || 1, byDay: weekly && BYDAY ? BYDAY.split(',') : [], until: day ? `${day[1]}-${day[2]}-${day[3]}` : '', kept };
}

/** `was`: the frequency `kept` belongs to. */
export function writeRepeat(f: RepeatFields, was: RepeatFreq = f.freq): string {
  return [
    `FREQ=${f.freq}`,
    f.interval > 1 ? `;INTERVAL=${f.interval}` : '',
    f.freq === 'WEEKLY' && f.byDay.length ? `;BYDAY=${f.byDay.join(',')}` : '',
    f.freq === was ? f.kept : '',
    f.until ? `;UNTIL=${f.until.replaceAll('-', '')}` : '',
  ].join('');
}
