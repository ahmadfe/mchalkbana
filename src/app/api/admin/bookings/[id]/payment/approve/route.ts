import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { requireOwner } from '@/lib/auth';
import { saveManualPayment } from '@/lib/manualPayment';

/**
 * Ägaren godkänner eller avvisar en betalning som personal registrerat.
 * Body: { action: 'approve' | 'reject' }
 */
export async function POST(request: Request, { params }: { params: { id: string } }) {
  if (!(await requireOwner(request))) return NextResponse.json({ error: 'Bara ägaren kan godkänna betalningar' }, { status: 403 });
  const bookingId = parseInt(params.id);
  const { action } = await request.json().catch(() => ({}));

  const pending = await prisma.pendingPayment.findUnique({
    where: { bookingId },
    include: { booking: { select: { status: true, payment: { select: { id: true } } } } },
  });
  if (!pending) return NextResponse.json({ error: 'Ingen betalning väntar på godkännande' }, { status: 404 });

  if (action === 'reject') {
    await prisma.pendingPayment.delete({ where: { id: pending.id } });
    return NextResponse.json({ success: true, message: 'Betalningen avvisades – bokningen är fortfarande obetald.' });
  }
  if (action !== 'approve') return NextResponse.json({ error: 'Okänd åtgärd' }, { status: 400 });

  if (pending.booking.payment) {
    await prisma.pendingPayment.delete({ where: { id: pending.id } });
    return NextResponse.json({ error: 'Bokningen är redan betald – den väntande betalningen togs bort' }, { status: 409 });
  }
  if (pending.booking.status === 'Canceled') {
    return NextResponse.json({ error: 'Bokningen är avbokad – avvisa betalningen i stället' }, { status: 400 });
  }

  const who = pending.createdByName ? `reg. av ${pending.createdByName}` : '';
  const note = [pending.note, who].filter(Boolean).join(' · ').slice(0, 300);
  // Betaldatum = när personalen tog emot pengarna
  const payment = await saveManualPayment(bookingId, { amount: pending.amount, provider: pending.provider, transactionId: pending.transactionId, note }, pending.createdAt);
  return NextResponse.json({ payment });
}
