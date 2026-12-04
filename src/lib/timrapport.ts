import { prisma } from './db';

/*
 * Timrapport för en instruktör: varje dag i månaden med kursernas tider och timmar.
 * Timmar = summan av kurstiderna (överlappande kurser räknas var för sig). Inställda kurser räknas inte.
 */

const tz = { timeZone: 'Europe/Stockholm' } as const;
const hm = (d: Date) => d.toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit', ...tz });
const ymd = (d: Date) => d.toLocaleDateString('sv-SE', tz);

export interface TimesheetDay { date: string; weekday: string; weekend: boolean; times: string[]; hours: number }
export interface Timesheet { name: string; email: string; month: string; monthLabel: string; days: TimesheetDay[]; total: number; courses: number }

/** "2026-11" → giltig månad, annars null */
export function parseMonth(v: string | null): { year: number; month: number } | null {
  const m = /^(\d{4})-(\d{2})$/.exec(v ?? '');
  if (!m) return null;
  const year = Number(m[1]), month = Number(m[2]);
  return month >= 1 && month <= 12 ? { year, month } : null;
}

export async function buildTimesheet(userId: number, year: number, month: number): Promise<Timesheet | null> {
  const user = await prisma.user.findFirst({ where: { id: userId, role: 'instructor' }, select: { name: true, email: true } });
  if (!user) return null;

  // Marginal för svensk tid – dagen räknas med ymd() nedan
  const from = new Date(Date.UTC(year, month - 1, 1) - 3 * 3600_000);
  const to = new Date(Date.UTC(year, month, 1) + 3 * 3600_000);
  const sessions = await prisma.session.findMany({
    where: { assignedSchoolUsers: { some: { id: userId } }, status: { not: 'canceled' }, startTime: { gte: from, lt: to } },
    select: { startTime: true, endTime: true },
    orderBy: { startTime: 'asc' },
  });

  const key = `${year}-${String(month).padStart(2, '0')}`;
  const byDay = new Map<string, { times: string[]; minutes: number }>();
  let courses = 0;
  for (const s of sessions) {
    const day = ymd(s.startTime);
    if (!day.startsWith(key)) continue;
    const minutes = Math.max(0, Math.round((s.endTime.getTime() - s.startTime.getTime()) / 60_000));
    const d = byDay.get(day) ?? { times: [], minutes: 0 };
    d.times.push(`${hm(s.startTime)}–${hm(s.endTime)}`);
    d.minutes += minutes;
    byDay.set(day, d);
    courses++;
  }

  const days: TimesheetDay[] = [];
  const count = new Date(Date.UTC(year, month, 0)).getUTCDate();
  for (let i = 1; i <= count; i++) {
    const date = `${key}-${String(i).padStart(2, '0')}`;
    const noon = new Date(`${date}T12:00:00Z`);
    const dow = noon.getUTCDay();
    const d = byDay.get(date);
    days.push({
      date,
      weekday: noon.toLocaleDateString('sv-SE', { weekday: 'long', timeZone: 'UTC' }),
      weekend: dow === 0 || dow === 6,
      times: d?.times ?? [],
      hours: d ? Math.round((d.minutes / 60) * 100) / 100 : 0,
    });
  }
  const total = Math.round(days.reduce((s, d) => s + d.hours, 0) * 100) / 100;
  const label = new Date(Date.UTC(year, month - 1, 15)).toLocaleDateString('sv-SE', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  return { name: user.name, email: user.email, month: key, monthLabel: label.charAt(0).toUpperCase() + label.slice(1), days, total, courses };
}

/** Excel-fil som liknar ägarens mall: Datum, Dag, Tider, Timmar + summa. Helger i fetstil. */
export async function timesheetXlsx(t: Timesheet): Promise<Buffer> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Uppsala Halkbana';
  const ws = wb.addWorksheet(t.monthLabel.slice(0, 31), { pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 1 } });
  ws.columns = [{ width: 14 }, { width: 14 }, { width: 34 }, { width: 10 }];

  const thin = { style: 'thin' as const, color: { argb: 'FF000000' } };
  const border = { top: thin, left: thin, bottom: thin, right: thin };
  const blue = { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: 'FFBDD7EE' } };

  ws.addRow([`Timrapport – ${t.name}`]).font = { bold: true, size: 14 };
  ws.addRow([`${t.monthLabel} · Uppsala Halkbana`]).font = { color: { argb: 'FF555555' } };
  ws.addRow([]);

  const head = ws.addRow(['Datum', 'Dag', 'Tider', 'Timmar']);
  head.eachCell(c => { c.font = { bold: true }; c.fill = blue; c.border = border; c.alignment = { horizontal: 'center' }; });

  for (const d of t.days) {
    const row = ws.addRow([d.date, d.weekday, d.times.join(', '), d.hours]);
    row.eachCell({ includeEmpty: true }, (c, col) => {
      c.border = border;
      c.alignment = { horizontal: col === 3 ? 'left' : 'center' };
      if (d.weekend && col <= 2) c.font = { bold: true };
    });
  }

  const sum = ws.addRow(['Totalt', '', '', t.total]);
  ws.mergeCells(`A${sum.number}:C${sum.number}`);
  sum.eachCell({ includeEmpty: true }, c => { c.font = { bold: true }; c.fill = blue; c.border = border; c.alignment = { horizontal: 'center' }; });

  return Buffer.from(await wb.xlsx.writeBuffer());
}
