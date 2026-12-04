import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { requireOwner } from '@/lib/auth';
import { isManualPayment } from '@/lib/manualPayment';

/**
 * Ägaren tar bort en betalning som registrerats för hand (fel belopp, dubbel, test).
 * Swish/Klarna/kort med referens tas inte bort – de återbetalas.
 * Bokningen blir obetald igen.
 */
export async function DELETE(request: Request, { params }: { params: { id: string } }) {
  if (!(await requireOwner(request))) return NextResponse.json({ error: 'Bara ägaren kan ta bort betalningar' }, { status: 403 });
  const payment = await prisma.payment.findUnique({ where: { id: Number(params.id) }, include: { booking: { select: { id: true, status: true } } } });
  if (!payment) return NextResponse.json({ error: 'Betalningen hittades inte' }, { status: 404 });
  if (!isManualPayment(payment)) {
    return NextResponse.json({ error: 'Betalningar via Swish, Klarna eller kort med referens kan inte tas bort – använd Återbetala.' }, { status: 400 });
  }
  if (payment.status !== 'Succeeded') return NextResponse.json({ error: 'Bara betalda betalningar kan tas bort' }, { status: 400 });

  await prisma.$transaction([
    prisma.payment.delete({ where: { id: payment.id } }),
    ...(payment.booking.status === 'Paid' ? [prisma.booking.update({ where: { id: payment.booking.id }, data: { status: 'Confirmed' } })] : []),
  ]);
  return NextResponse.json({ success: true });
}
