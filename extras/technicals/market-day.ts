import { MARKET_TIME_ZONE } from '../../src/domain/market-data/market-calendar';

/** Calendar day (`YYYY-MM-DD`) of an instant in `timeZone` (default Cairo): the market session a bar belongs to. */
export function marketDayOf(date: Date, timeZone = MARKET_TIME_ZONE): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}
