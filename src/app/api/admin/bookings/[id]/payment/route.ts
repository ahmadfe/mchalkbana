import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { getAuthUserFromRequest } from '@/lib/auth';
import { isOwner } from '@/lib/owner';
import { sameDayBookings } from '@/lib/sameDay';
import { parseManualPayment, saveManualPayment } from '@/lib/manualPayment';

/**
 * Registrera betalning för hand. Ägaren: betalningen sparas direkt.
 * Övrig personal: sparas som "väntar på godkännande" – bokningen är obetald tills ägaren godkänner.
 */
export async function POST(request: Request, { params }: { params: { id: string } }) {
  const authUser = await getAuthUserFromRequest(request);
  if (!authUser || authUser.role !== 'admin') {
    return NextResponse.json({ error: 'Ej behörig' }, { status: 403 });
  }

  const bookingId = parseInt(params.id);
  const body = await request.json();
  const input = parseManualPayment(body);
  if ('error' in input) return NextResponse.json({ error: input.error }, { status: 400 });

  const booking = await prisma.booking.findUnique({
    where: { id: bookingId },
    include: { payment: true, pendingPayment: true },
  });
  if (!booking) return NextResponse.json({ error: 'Bokning hittades inte' }, { status: 404 });
  if (booking.status === 'Canceled') return NextResponse.json({ error: 'Bokningen är avbokad' }, { status: 400 });
  if (booking.payment) return NextResponse.json({ error: 'Betalning finns redan för denna bokning' }, { status: 400 });

  const owner = isOwner(authUser);
  if (!owner && booking.pendingPayment) {
    return NextResponse.json({ error: 'En betalning väntar redan på godkännande för den här bokningen' }, { status: 400 });
  }

  // Har samma person redan betalat på en annan bokning samma dag (samma kurs)? Fråga admin innan pengarna räknas två gånger.
  if (!body.confirmDuplicate) {
    const paidElsewhere = (await sameDayBookings(booking.sessionId, { studentId: booking.studentId, personnummer: booking.personnummer }, bookingId)).filter(h => h.paid);
    if (paidElsewhere.length) {
      return NextResponse.json({
        error: `${booking.guestName ?? 'Eleven'} har redan betalat på en annan bokning samma dag: ${paidElsewhere.map(h => h.text).join('; ')}.`,
        duplicatePayment: paidElsewhere,
      }, { status: 409 });
    }
  }

  if (owner) {
    const payment = await saveManualPayment(bookingId, input);
    return NextResponse.json({ payment });
  }

  const pending = await prisma.pendingPayment.create({
    data: {
      bookingId,
      amount: input.amount,
      provider: input.provider,
      transactionId: input.transactionId,
      note: input.note,
      createdById: authUser.userId,
      createdByName: authUser.name || authUser.email || '',
    },
  });
  return NextResponse.json({ pending, message: 'Betalningen är skickad för godkännande. Den räknas som betald när ägaren har godkänt den.' });
}
