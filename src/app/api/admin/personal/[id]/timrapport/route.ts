export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
import { NextResponse } from 'next/server';
import { requireOwner } from '@/lib/auth';
import { buildTimesheet, parseMonth, timesheetXlsx } from '@/lib/timrapport';

/**
 * Timrapport för en instruktör. ?month=2026-11&format=xlsx|json. Bara ägaren (underlag för lön).
 */
export async function GET(request: Request, { params }: { params: { id: string } }) {
  if (!(await requireOwner(request))) return NextResponse.json({ error: 'Bara ägaren kan ta ut timrapporter' }, { status: 403 });
  const url = new URL(request.url);
  const m = parseMonth(url.searchParams.get('month'));
  if (!m) return NextResponse.json({ error: 'Välj en månad' }, { status: 400 });

  const t = await buildTimesheet(Number(params.id), m.year, m.month);
  if (!t) return NextResponse.json({ error: 'Instruktören hittades inte' }, { status: 404 });
  if (url.searchParams.get('format') !== 'xlsx') return NextResponse.json(t);

  const file = await timesheetXlsx(t);
  const safe = t.name.replace(/[åäÅÄ]/g, 'a').replace(/[öÖ]/g, 'o').replace(/[éÉ]/g, 'e').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'instruktor';
  return new NextResponse(new Uint8Array(file), {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="timrapport-${safe}-${t.month}.xlsx"`,
      'Cache-Control': 'no-store',
    },
  });
}
