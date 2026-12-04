import { prisma } from './db';

/*
 * Betalningar som registreras för hand i admin (kontant, Swish utan referens, kort, gratis …).
 * Ägaren registrerar direkt. Övrig personal skapar en PendingPayment som räknas först när ägaren godkänt den.
 */

export interface ManualPaymentInput { amount: number; provider: string; transactionId: string | null; note: string }

/** Kontrollerar belopp och betalsätt från formuläret */
export function parseManualPayment(body: { amount?: unknown; provider?: unknown; transactionId?: unknown; note?: unknown }): ManualPaymentInput | { error: string } {
  const sum = Math.round(Number(body.amount));
  const provider = typeof body.provider === 'string' ? body.provider : '';
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 300) : '';
  if (!provider || !Number.isFinite(sum) || sum < 0) return { error: 'Belopp och betalningsmetod krävs' };
  // 0 kr = gratis plats, t.ex. omprov – anteckningen förklarar varför
  if (sum === 0 && (provider !== 'free' || !note)) return { error: 'Gratis plats (0 kr) kräver en anteckning om varför' };
  if (sum > 0 && provider === 'free') return { error: 'Gratis betyder 0 kr' };
  const tx = typeof body.transactionId === 'string' ? body.transactionId.trim() : '';
  return { amount: sum, provider, transactionId: tx || null, note };
}

/** Sparar betalningen och markerar bokningen som betald. Ev. väntande registrering tas bort. */
export async function saveManualPayment(bookingId: number, p: ManualPaymentInput, createdAt?: Date) {
  const [payment] = await prisma.$transaction([
    prisma.payment.create({
      data: { bookingId, amount: p.amount, provider: p.provider, status: 'Succeeded', transactionId: p.transactionId, note: p.note, ...(createdAt ? { createdAt } : {}) },
    }),
    prisma.booking.update({ where: { id: bookingId }, data: { status: 'Paid' } }),
    prisma.pendingPayment.deleteMany({ where: { bookingId } }),
  ]);
  return payment;
}

/** Betalning registrerad för hand (inte Swish/Stripe/Klarna med referens) – bara sådana får tas bort */
export function isManualPayment(p: { provider: string; transactionId: string | null }): boolean {
  const prov = p.provider.toLowerCase();
  return !p.transactionId && !['klarna', 'stripe', 'stripe_klarna'].includes(prov);
}
