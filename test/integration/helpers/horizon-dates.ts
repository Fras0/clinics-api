/**
 * Mondays on or after the UTC calendar day of `now`.
 * Booking and slot queries reject dates before today, so fixtures cannot stay
 * pinned to a single historical Monday.
 */
export function upcomingMonday(extraWeeks = 0, now: Date = new Date()): string {
  const day = now.getUTCDay();
  const daysUntilMonday = day === 1 ? 0 : (8 - day) % 7;
  const monday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  monday.setUTCDate(monday.getUTCDate() + daysUntilMonday + extraWeeks * 7);
  return monday.toISOString().slice(0, 10);
}
