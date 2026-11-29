import { prisma } from './db';
import { stockholmDay } from './kurser';

/*
 * Skydd mot dubbelbokning: samma person (elev-id eller personnummer) bokad på samma kurs (samma kursnamn)
 * samma dag på ett annat tillfälle. Händer t.ex. när eleven bokat och betalat själv och någon lägger till
 * eleven igen på kursdagen (två kurstyper med samma namn ger två "likadana" pass samma tid).
 */

const PROVIDER: Record<string, string> = { swish: 'Swish', card: 'kort', stripe: 'kort', stripe_klarna: 'Klarna', klarna: 'Klarna', cash: 'kontant', free: 'gratis' };
const tz = { timeZone: 'Europe/Stockholm' } as const;
const hm = (d: Date) => d.toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit', ...tz });
const sameTitle = (a: string, b: string) => a.trim().toLowerCase().replace(/\s+/g, ' ') === b.trim().toLowerCase().replace(/\s+/g, ' ');
const pnrKey = (p: string | null | undefined) => (p ?? '').replace(/\D/g, '').slice(-10);

export interface SameDayHit {
  bookingId: number;
  sessionId: number;
  courseTitle: string;
  startTime: string;
  time: string;
  paid: boolean;
  payment: { amount: number; provider: string; date: string } | null;
  /** Bokningen kan flyttas hit (inte incheckad, inte fakturerad) */
  canMove: boolean;
  /** Kort text till admin, t.ex. "Riskutbildning Del 2 BIL kl 09:00 – betald 1 650 kr (Swish 18 okt)" */
  text: string;
}

/**
 * Aktiva bokningar för samma person samma dag på samma kurs (annat tillfälle).
 * person: elev-id och/eller personnummer (valfritt format).
 */
export async function sameDayBookings(
  sessionId: number,
  person: { studentId?: number | null; personnummer?: string | null },
  excludeBookingId?: number,
): Promise<SameDayHit[]> {
  const key = pnrKey(person.personnummer);
  if (!person.studentId && key.length !== 10) return [];
  const session = await prisma.session.findUnique({ where: { id: sessionId }, select: { startTime: true, course: { select: { titleSv: true } } } });
  if (!session) return [];
  const day = stockholmDay(session.startTime);

  const bookings = await prisma.booking.findMany({
    where: {
      status: { not: 'Canceled' },
      sessionId: { not: sessionId },
      ...(excludeBookingId ? { id: { not: excludeBookingId } } : {}),
      session: { startTime: { gte: day.from, lt: day.to }, status: { not: 'canceled' } },
    },
    select: {
      id: true, studentId: true, personnummer: true, status: true, checkedInAt: true, invoiceId: true,
      session: { select: { id: true, startTime: true, course: { select: { titleSv: true } } } },
      payment: { select: { amount: true, provider: true, createdAt: true } },
    },
  });

  return bookings
    .filter(b => sameTitle(b.session.course.titleSv, session.course.titleSv))
    .filter(b => (person.studentId && b.studentId === person.studentId) || (key.length === 10 && pnrKey(b.personnummer) === key))
    .map(b => {
      const paid = !!b.payment || b.status === 'Paid';
      const payment = b.payment
        ? { amount: b.payment.amount, provider: PROVIDER[b.payment.provider.toLowerCase()] ?? b.payment.provider, date: b.payment.createdAt.toLocaleDateString('sv-SE', { day: 'numeric', month: 'short', ...tz }) }
        : null;
      const payText = payment ? `betald ${payment.amount.toLocaleString('sv-SE')} kr (${payment.provider} ${payment.date})` : paid ? 'betald' : 'inte betald';
      return {
        bookingId: b.id,
        sessionId: b.session.id,
        courseTitle: b.session.course.titleSv,
        startTime: b.session.startTime.toISOString(),
        time: hm(b.session.startTime),
        paid,
        payment,
        canMove: !b.checkedInAt && !b.invoiceId,
        text: `${b.session.course.titleSv} kl ${hm(b.session.startTime)} (bokning #${b.id}) – ${payText}`,
      };
    });
}

/** Feltext när någon försöker boka samma person igen */
export function sameDayMessage(name: string, hits: SameDayHit[]): string {
  return `${name} har redan en bokning samma dag: ${hits.map(h => h.text).join('; ')}. Flytta den befintliga bokningen hit i stället för att boka igen.`;
}
