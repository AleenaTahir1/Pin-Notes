// Reminder times: the quick choices in the ⋯ menu and how a reminder time is shown.

export type ReminderPreset = 'hour' | 'evening' | 'tomorrow';

/** Quick choices from `now`, as unix seconds. "This evening" only before 5 pm. */
export function reminderPresets(now: Date): { key: ReminderPreset; at: number }[] {
  const out: { key: ReminderPreset; at: number }[] = [];
  out.push({ key: 'hour', at: Math.floor(now.getTime() / 1000) + 3600 });
  if (now.getHours() < 17) {
    const evening = new Date(now);
    evening.setHours(18, 0, 0, 0);
    out.push({ key: 'evening', at: Math.floor(evening.getTime() / 1000) });
  }
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(9, 0, 0, 0);
  out.push({ key: 'tomorrow', at: Math.floor(tomorrow.getTime() / 1000) });
  return out;
}

const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** "Today 6:00 PM", "Tomorrow 9:00 AM", or "Mon 24 Nov 9:00 AM" (in the given language). */
export function formatReminder(at: number, now: Date, lang: 'en' | 'zh', words: { today: string; tomorrow: string }): string {
  const d = new Date(at * 1000);
  const locale = lang === 'zh' ? 'zh-CN' : 'en-GB';
  const time = d.toLocaleTimeString(lang === 'zh' ? 'zh-CN' : 'en-US', { hour: 'numeric', minute: '2-digit' });
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  if (sameDay(d, now)) return `${words.today} ${time}`;
  if (sameDay(d, tomorrow)) return `${words.tomorrow} ${time}`;
  const day = d.toLocaleDateString(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}),
  });
  return `${day} ${time}`;
}

/** Value for <input type="datetime-local"> (local time, minutes). */
export function toLocalInput(at: number): string {
  const d = new Date(at * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Unix seconds from an <input type="datetime-local"> value, or null. */
export function fromLocalInput(value: string): number | null {
  const t = new Date(value).getTime();
  return Number.isFinite(t) ? Math.floor(t / 1000) : null;
}

/** Short form for the notes list: "6:00 PM" today, "Tue 9:00 AM" this week, else "24 Nov". */
export function shortReminder(at: number, now: Date, lang: 'en' | 'zh'): string {
  const d = new Date(at * 1000);
  const timeLocale = lang === 'zh' ? 'zh-CN' : 'en-US';
  const time = d.toLocaleTimeString(timeLocale, { hour: 'numeric', minute: '2-digit' });
  if (sameDay(d, now)) return time;
  const days = (d.getTime() - now.getTime()) / 86_400_000;
  if (days > 0 && days < 6) return `${d.toLocaleDateString(lang === 'zh' ? 'zh-CN' : 'en-GB', { weekday: 'short' })} ${time}`;
  return d.toLocaleDateString(lang === 'zh' ? 'zh-CN' : 'en-GB', { day: 'numeric', month: 'short' });
}

